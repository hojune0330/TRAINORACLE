import { createAccountDocumentBuffer, type AccountJournalConflictBuffer, type AccountJournalDraftView } from "./account-journal-draft-buffer"
import { accountJournalPreviewEnabled, requestAccountDocument, accountBodyPartMetadataSupported, checkAccountJournalBodyPartSupport, checkAccountJournalDetailSupport, checkAccountJournalLargeFileSupport, accountJournalCorrectionMaxBytes } from "./account-journal-api"
import { currentStorageConsentRevision, pinStorageOperationRevision } from "./storage-consent-revision"
import type { AccountJournalRequest } from "./account-journal-api"
import { accountJournalRecordSchema, accountJournalRecordVersion, validateAccountJournalRecordUpdate, correctAccountJournalImportedObservation, applyAccountJournalComparisonMutation, type AccountJournalRecord } from "./account-journal-record-schema"
import type { AccountJournalMutation, ConflictChoice } from "./account-journal-draft-buffer"
import type { FileObservationV1 } from "../import/file-observation"
import type { ComparisonRelationV1 } from "../import/comparison-relation"
import { activeLocalAccount, localJournalScopeGeneration, onLocalJournalScopeChange } from "./local-journal-ownership"
import { isAccountStoragePaused } from "./storage-consent"
import { flushAccountJournalDraft } from "./account-journal-sync"
import { putAccountJournalProjection, confirmAccountJournalProjection, markAccountJournalFullListConfirmed, removeAccountJournalProjection, resetAccountJournalProjection, setAccountJournalProjectionStatus, suppressAccountJournalLocalCopy } from "./account-journal-projection"
import type { JournalEntry, PostSessionEntry } from "../journal-schema"
import { markCurrentConfirmedAccountJournalProjection, currentConfirmedAccountJournalRevision } from "./account-journal-projection"
import { canEditJournalEntry, keepsImportedObjectiveFacts, preserveJournalProvenance } from "../journal-edit-policy"
import { samePlannedSessionLink } from "../planned-session-link"
import { isAccountJournalWriteRejection, type AccountJournalWriteRejection } from "./account-write-rejection"
import { accountDocumentFits, ACCOUNT_DOCUMENT_MAX_BYTES } from "./account-document-capacity"
import { accountFileDocumentFits, isFileDetailMutation, jsonBytes, compressFileJson, FILE_LOCAL_MUTATION_MAX_BYTES, FILE_CORRECTION_MAX_BYTES } from "./account-file-document-codec"

let buffer: AccountJournalConflictBuffer<AccountJournalRecord> | null = null
let owner: string | null = null
let generation = 0
let work: Promise<unknown> = Promise.resolve()
let hydration: Promise<boolean> | null = null
let unsubscribeScope: (() => void) | null = null
type LifecycleRequest = Extract<AccountJournalRequest<AccountJournalRecord>, { action: "delete" | "restore" }>
const lifecycleRequests = new Map<string, LifecycleRequest>()
// Only the unavailable historical source is terminal, never the current document.
const unavailableRestoreSources = new Set<string>()
const deleted = new Map<string, number>()
export function accountJournalDeletedDocuments() { return owner === activeLocalAccount() ? [...deleted].map(([documentId, revision]) => ({ documentId, revision })) : [] }
export function accountJournalRecordsEnabled() { return accountJournalPreviewEnabled() && activeLocalAccount() !== null }
export function accountBodyPartMetadataAvailable() { const id = activeLocalAccount(); return id !== null && accountJournalRecordsEnabled() && accountBodyPartMetadataSupported(id) }
export async function checkAccountBodyPartMetadataAvailable(): Promise<boolean> {
  const ctx = context()
  return ctx !== null && await checkAccountJournalBodyPartSupport(ctx.ownerId, ctx.current)
}

export async function accountJournalDocumentId(ownerId: string, entryId: string) {
  const bytes = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify(["trainoracle.journal.record.v1", ownerId, entryId]))))
  bytes[6] = (bytes[6]! & 15) | 80; bytes[8] = (bytes[8]! & 63) | 128
  const h = [...bytes.slice(0, 16)].map(value => value.toString(16).padStart(2, "0")).join("")
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`
}

function context() {
  const userId = activeLocalAccount()
  if (!accountJournalRecordsEnabled() || !userId) return null
  if (owner !== userId || !buffer) {
    buffer?.close(); generation += 1; owner = userId; deleted.clear(); lifecycleRequests.clear(); unavailableRestoreSources.clear()
    work = Promise.resolve(); hydration = null
    buffer = createAccountDocumentBuffer(accountJournalRecordSchema, "trainoracle-account-journal-records-v1")
    resetAccountJournalProjection(userId)
  }
  unsubscribeScope ??= onLocalJournalScopeChange(() => {
    if (owner !== activeLocalAccount()) disposeAccountJournalRecords()
  })
  const epoch = generation
  const consentRevision = currentStorageConsentRevision(userId)
  return { ownerId: userId, buffer, current: () => generation === epoch && activeLocalAccount() === userId
    && accountJournalRecordsEnabled() && currentStorageConsentRevision(userId) === consentRevision }
}
export function disposeAccountJournalRecords() {
  unsubscribeScope?.(); unsubscribeScope = null
  generation += 1; buffer?.close(); buffer = null; owner = null; lifecycleRequests.clear(); deleted.clear(); unavailableRestoreSources.clear()
  work = Promise.resolve(); hydration = null; resetAccountJournalProjection(null)
}

type Context = NonNullable<ReturnType<typeof context>>
type View = AccountJournalDraftView<AccountJournalRecord>
const failedSave = { ok: false as const, storage: "FAILED" as const }
type SaveResult = typeof failedSave | { ok: false; storage: "FAILED"; rejection: AccountJournalWriteRejection }
  | { ok: true; storage: "ACCOUNT" | "PENDING" | "CONFLICT" }

// One queue coordinates hydration and mutations. The same named browser lock
// covers other tabs; buffer CAS remains the fallback when Web Locks is absent.
function serialize<T>(ctx: Context, action: () => Promise<T>, fallback: T): Promise<T> {
  const run = work.catch(() => undefined).then(async () => {
    const execute = () => ctx.current() ? action() : Promise.resolve(fallback)
    return globalThis.navigator?.locks
      ? navigator.locks.request(`trainoracle-account-record-service:${ctx.ownerId}`, execute)
      : execute()
  }).catch(() => fallback)
  work = run
  return run
}

function sameValue(left: unknown, right: unknown): boolean {
  if (Object.is(left, right)) return true
  if (!left || !right || typeof left !== "object" || typeof right !== "object"
    || Array.isArray(left) !== Array.isArray(right)) return false
  const a = left as Record<string, unknown>, b = right as Record<string, unknown>
  const keys = Object.keys(a).filter(key => a[key] !== undefined).sort()
  const other = Object.keys(b).filter(key => b[key] !== undefined).sort()
  return keys.length === other.length && keys.every((key, index) => key === other[index] && sameValue(a[key], b[key]))
}

type ImportStatus = "PENDING" | "CONFLICT" | "NONE" | "UNAVAILABLE"

/** Device imports only, after consent and passive refresh. Never initialize or flush the store here. */
export async function accountJournalImportStatus(ownerId: string, entry: PostSessionEntry): Promise<ImportStatus> {
  try {
    if (!buffer || owner !== ownerId || activeLocalAccount() !== ownerId) return "UNAVAILABLE"
    const epoch = generation, scope = localJournalScopeGeneration()
    const revision = currentStorageConsentRevision(ownerId)
    const current = () => generation === epoch && localJournalScopeGeneration() === scope
      && activeLocalAccount() === ownerId && accountJournalRecordsEnabled() && !isAccountStoragePaused(ownerId)
      && revision > 0 && currentStorageConsentRevision(ownerId) === revision
    if (!current()) return "UNAVAILABLE"
    const ctx = { ownerId, buffer, current }
    const candidate = structuredClone(entry)
    const matches = (stored: JournalEntry) => sameValue(stored,
      { ...candidate, savedAt: stored.savedAt, syncState: stored.syncState })
    return serialize<ImportStatus>(ctx, async () => {
      const documentId = await accountJournalDocumentId(ownerId, candidate.id)
      if (!current()) return "UNAVAILABLE"
      if (lifecycleRequests.has(documentId) || deleted.has(documentId)) return "CONFLICT"
      const view = await ctx.buffer.read(ownerId, documentId)
      if (!current()) return "UNAVAILABLE"
      if (!view) return "NONE"
      if (view.ownerId !== ownerId || view.documentId !== documentId) return "UNAVAILABLE"
      if (view.blocked || view.remoteDeleted || view.resolvedDeletion || !matches(view.draft.entry)) return "CONFLICT"
      const pending = view.pending
      if (!pending && view.state === "DRAFT_ACKNOWLEDGED") return "NONE"
      if (!pending || view.state !== "PENDING" || view.serverRevision !== 0 || pending.expectedRevision !== 0
        || pending.rejection || pending.mutation || pending.originalDraft || pending.writePurpose || view.writePurpose
        || pending.sequence !== view.localSequence || !matches(pending.draft.entry)) return "CONFLICT"
      // Read the existing operation pin only. Pinning here could grant an old job a new revision.
      return currentStorageConsentRevision(`${ownerId}:${pending.operationId}`) === revision ? "PENDING" : "UNAVAILABLE"
    }, "UNAVAILABLE")
  } catch { return "UNAVAILABLE" }
}

function publish(ctx: Context, view: View) {
  if (!ctx.current()) return
  if (view.resolvedDeletion) {
    deleted.set(view.documentId, view.resolvedDeletion)
    removeAccountJournalProjection(ctx.ownerId, view.draft.entry.id)
    return
  }
  if (view.blocked) setAccountJournalProjectionStatus(ctx.ownerId, "CONFLICT")
  else if (view.pending?.rejection) setAccountJournalProjectionStatus(ctx.ownerId, "REJECTED")
  else if (view.state !== "DRAFT_ACKNOWLEDGED") setAccountJournalProjectionStatus(ctx.ownerId, "PENDING")
  if (view.pending?.mutation && view.pending.originalDraft) {
    if (deleted.has(view.documentId) || view.remoteDeleted) return
    const confirmed = view.remoteDraft ?? view.pending.originalDraft
    putAccountJournalProjection(ctx.ownerId, { ...confirmed.entry, syncState: "synced" }, true)
    return
  }
  putAccountJournalProjection(ctx.ownerId, { ...view.draft.entry,
    syncState: view.state === "DRAFT_ACKNOWLEDGED" ? "synced" : "local" }, view.state === "DRAFT_ACKNOWLEDGED")
}

function retainedStatus(views: View[]) {
  return views.some(view => view.blocked) ? "CONFLICT" : views.some(view => view.pending?.rejection) ? "REJECTED"
    : views.some(view => view.state !== "DRAFT_ACKNOWLEDGED") ? "PENDING" : "READY"
}

function markCurrent(ctx: Context, document: AccountJournalRecord, revision: number) {
  if (ctx.current()) markCurrentConfirmedAccountJournalProjection(ctx.ownerId, { ...document.entry, syncState: "synced" }, revision)
}

function flush(ctx: Context, documentId: string) {
  return flushAccountJournalDraft(ctx.buffer, ctx.ownerId, documentId,
    async request => {
      if (request.action === "save" && request.document.version === 4
        && !await checkAccountJournalBodyPartSupport(ctx.ownerId, ctx.current)) return { ok: false, code: "UNAVAILABLE" }
      if ((request.action === "save" && request.document.version === 5
        || request.action === "correctImportedObservation" && !!request.replacementObservation.detail)
        && !await checkAccountJournalDetailSupport(ctx.ownerId, ctx.current)) return { ok: false, code: "UNAVAILABLE" }
      // The pending command survives reload, while authenticated capabilities
      // intentionally do not. Negotiate again without changing its operation,
      // pinned consent revision, expected revision, or original payload.
      if (isFileDetailMutation(request) && jsonBytes(request) > ACCOUNT_DOCUMENT_MAX_BYTES
        && !await checkAccountJournalLargeFileSupport(ctx.ownerId, ctx.current)) return { ok: false, code: "UNAVAILABLE" }
      return requestAccountDocument(ctx.ownerId, request, ctx.current, accountJournalRecordSchema)
    }, ctx.current,
    (document, revision) => markCurrent(ctx, document, revision))
}

async function applyTombstone(ctx: Context, documentId: string, revision: number) {
  const cached = await ctx.buffer.read(ctx.ownerId, documentId)
  if (!ctx.current()) return false
  if (cached?.resolvedDeletion === revision) { publish(ctx, cached); return true }
  if (cached && revision <= cached.serverRevision) throw new Error("Stale remote revision")
  if (revision < (deleted.get(documentId) ?? 0)) throw new Error("Stale remote revision")
  deleted.set(documentId, revision)
  if (cached) suppressAccountJournalLocalCopy(ctx.ownerId, cached.draft.entry.id)
  else {
    // After reload the encrypted clean cache may already be gone. Match only
    // explicitly owned legacy IDs, never delete or rewrite the device backup.
    const store = await import("../journal-store")
    const ids = store.loadEntriesOwnedBy(ctx.ownerId).map(entry => entry.id)
    for (const id of ids) {
      if (await accountJournalDocumentId(ctx.ownerId, id) !== documentId) continue
      if (!ctx.current()) return false
      suppressAccountJournalLocalCopy(ctx.ownerId, id)
    }
  }
  if (!ctx.current()) return false
  if (cached && cached.state !== "DRAFT_ACKNOWLEDGED") {
    removeAccountJournalProjection(ctx.ownerId, cached.draft.entry.id)
    // Preserve dirty ciphertext, including drafts not yet queued, as a durable
    // conflict. Never send a save to resurrect a server tombstone.
    if (!cached.blocked) {
      if (!cached.pending) await ctx.buffer.queue(ctx.ownerId, documentId, crypto.randomUUID())
      const pending = (await ctx.buffer.read(ctx.ownerId, documentId))?.pending
      if (pending) await ctx.buffer.conflict(ctx.ownerId, documentId, pending.operationId, revision)
    }
    const retained = await ctx.buffer.read(ctx.ownerId, documentId)
    if (retained) publish(ctx, retained)
    return false
  }
  if (cached) {
    await ctx.buffer.acceptCleanDeletion(ctx.ownerId, documentId, revision, cached.localSequence)
    if (ctx.current()) removeAccountJournalProjection(ctx.ownerId, cached.draft.entry.id)
  }
  return ctx.current()
}

export type AccountJournalConflictReview = {
  ownerId: string; documentId: string; localSequence: number; remoteRevision: number
  local: AccountJournalRecord; remote: AccountJournalRecord | null
}

/** Reads current authenticated server data; a blocked receipt is never a remote body. */
async function fetchConflict(ctx: Context, documentId: string) {
  const result = await requestAccountDocument(ctx.ownerId, { action: "read", documentId }, ctx.current, accountJournalRecordSchema)
  if (!result.ok || !ctx.current()) return null
  const data = result.data
  if ((data.kind !== "document" && data.kind !== "deleted") || data.documentId !== documentId) return null
  if (data.kind === "document" && (documentId !== await accountJournalDocumentId(ctx.ownerId, data.document.entry.id)
    || !ctx.current())) return null
  if (data.kind === "document") markCurrent(ctx, data.document, data.revision)
  return { revision: data.revision, document: data.kind === "document" ? data.document : null }
}

export async function listAccountJournalConflicts() {
  const ctx = context()
  if (!ctx) return []
  return serialize(ctx, async () => {
    const views = await ctx.buffer.list(ctx.ownerId)
    return ctx.current() ? views.filter(view => view.blocked).map(view => ({
      ownerId: ctx.ownerId, documentId: view.documentId, date: view.draft.entry.date,
    })) : []
  }, [])
}

export async function listAccountJournalRecoveryRecords() {
  const ctx = context()
  if (!ctx) return []
  return serialize(ctx, async () => {
    const views = await ctx.buffer.list(ctx.ownerId)
    return ctx.current() ? views.filter(view => view.recoverableVersions).map(view => ({
      ownerId: ctx.ownerId, documentId: view.documentId, date: view.draft.entry.date, count: view.recoverableVersions!,
    })) : []
  }, [])
}

export async function readAccountJournalConflictArchive(ownerId: string, documentId: string) {
  const ctx = context()
  if (!ctx || ctx.ownerId !== ownerId) return null
  return serialize(ctx, async () => {
    const versions = await ctx.buffer.readConflictArchive(ownerId, documentId, ctx.current)
    for (const version of versions) {
      for (const document of [version.local, version.remote, version.pending?.draft]) {
        if (document && await accountJournalDocumentId(ownerId, document.entry.id) !== documentId) return null
      }
    }
    return ctx.current() ? versions : null
  }, null)
}

export async function reviewAccountJournalConflict(documentId: string): Promise<AccountJournalConflictReview | null> {
  const ctx = context()
  if (!ctx) return null
  return serialize<AccountJournalConflictReview | null>(ctx, async () => {
    const local = await ctx.buffer.read(ctx.ownerId, documentId)
    if (!local?.blocked || !ctx.current()) return null
    const remote = await fetchConflict(ctx, documentId)
    if (!remote || !ctx.current()) return null
    await ctx.buffer.captureConflict(ctx.ownerId, documentId, remote.document, remote.revision, local.localSequence, ctx.current)
    if (!ctx.current()) return null
    return { ownerId: ctx.ownerId, documentId, localSequence: local.localSequence,
      remoteRevision: remote.revision, local: local.draft, remote: remote.document }
  }, null)
}

export async function resolveAccountJournalConflict(review: AccountJournalConflictReview, choice: ConflictChoice): Promise<"ACCOUNT" | "PENDING" | "REVIEW_REQUIRED" | "FAILED"> {
  const ctx = context()
  if (!ctx || ctx.ownerId !== review.ownerId) return "FAILED"
  return serialize<"ACCOUNT" | "PENDING" | "REVIEW_REQUIRED" | "FAILED">(ctx, async () => {
    const local = await ctx.buffer.read(ctx.ownerId, review.documentId)
    if (!local?.blocked || local.localSequence !== review.localSequence || !sameValue(local.draft, review.local)) return "REVIEW_REQUIRED"
    const remote = await fetchConflict(ctx, review.documentId)
    if (!remote || !ctx.current()) return "FAILED"
    if (remote.revision !== review.remoteRevision || !sameValue(remote.document, review.remote)) return "REVIEW_REQUIRED"
    if ((choice === "DELETE") !== (remote.document === null)) return "FAILED"
    if (choice === "LOCAL" && (!remote.document || !validateAccountJournalRecordUpdate(remote.document, local.draft))) return "FAILED"
    // Re-capture then resolve with IDB CAS. An intervening tab edit cannot disappear.
    await ctx.buffer.captureConflict(ctx.ownerId, review.documentId, remote.document, remote.revision, review.localSequence, ctx.current)
    if (!ctx.current()) return "FAILED"
    await ctx.buffer.resolveConflict(ctx.ownerId, review.documentId, choice, remote.revision, review.localSequence, ctx.current)
    if (!ctx.current()) return "FAILED"
    let state: "ACCOUNT" | "PENDING" | "REVIEW_REQUIRED" | "FAILED" = "ACCOUNT"
    if (choice === "LOCAL") {
      deleted.delete(review.documentId)
      const flushed = await flush(ctx, review.documentId)
      state = isAccountJournalWriteRejection(flushed) ? "FAILED" : flushed === "SAVED" ? "ACCOUNT" : flushed === "CONFLICT" ? "REVIEW_REQUIRED" : "PENDING"
    }
    const latest = await ctx.buffer.read(ctx.ownerId, review.documentId)
    if (!latest || !ctx.current()) return "FAILED"
    publish(ctx, latest)
    const retained = await ctx.buffer.list(ctx.ownerId)
    if (!ctx.current()) return "FAILED"
    setAccountJournalProjectionStatus(ctx.ownerId, retainedStatus(retained))
    return state
  }, "FAILED")
}

async function reconcileDocument(ctx: Context, documentId: string) {
  const result = await requestAccountDocument(ctx.ownerId, { action: "read", documentId }, ctx.current, accountJournalRecordSchema)
  if (!result.ok || !ctx.current()) return null
  const data = result.data
  if (data.kind === "deleted") return { data, clean: await applyTombstone(ctx, documentId, data.revision) }
  if (data.kind !== "document" || documentId !== await accountJournalDocumentId(ctx.ownerId, data.document.entry.id) || !ctx.current()) return null
  if (data.revision <= (deleted.get(documentId) ?? 0)) return null
  const imported = await ctx.buffer.importRemote(ctx.ownerId, documentId, data.document, data.revision)
  markCurrent(ctx, data.document, data.revision)
  const view = await ctx.buffer.read(ctx.ownerId, documentId)
  if (!view || !ctx.current()) return null
  deleted.delete(documentId); publish(ctx, view)
  return { data, clean: imported !== "CONFLICT" && view.state === "DRAFT_ACKNOWLEDGED" }
}

export type AccountJournalWriteBase = {
  entry: JournalEntry | null
  revision: number
  contentFingerprint: string | null
}

/** Full private content identity; transport acknowledgement alone is not content. */
export async function accountJournalEntryFingerprint(entry: JournalEntry): Promise<string> {
  function stable(value: unknown): unknown {
    if (Array.isArray(value)) return value.map(stable)
    if (value && typeof value === "object") return Object.fromEntries(Object.entries(value)
      .filter(([, item]) => item !== undefined).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)
      .map(([key, item]) => [key, stable(item)]))
    return value
  }
  const { syncState: _syncState, ...content } = entry
  const bytes = new TextEncoder().encode(JSON.stringify(stable(content)))
  try {
    const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes))
    return `sha256:${[...digest].map(value => value.toString(16).padStart(2, "0")).join("")}`
  } finally { bytes.fill(0) }
}

export async function readAccountJournalWriteBase(entryId: string): Promise<AccountJournalWriteBase | null> {
  let ctx: ReturnType<typeof context>
  try { ctx = context() } catch { return null }
  if (!ctx) return null
  const current = ctx
  return serialize<AccountJournalWriteBase | null>(current, async () => {
    const documentId = await accountJournalDocumentId(current.ownerId, entryId)
    if (!current.current() || lifecycleRequests.has(documentId) || deleted.has(documentId)) return null
    let view = await current.buffer.read(current.ownerId, documentId)
    // A pending command must replay its receipt before importing a newer server base.
    if (view && (view.blocked || view.pending || view.resolvedDeletion || view.state !== "DRAFT_ACKNOWLEDGED")) return null
    if (!view || currentConfirmedAccountJournalRevision(entryId) !== view.serverRevision) {
      const remote = await requestAccountDocument(current.ownerId, { action: "read", documentId }, current.current, accountJournalRecordSchema)
      if (!current.current()) return null
      if (!remote.ok) return !view && remote.code === "NOT_FOUND" ? { entry: null, revision: 0, contentFingerprint: null } : null
      if (remote.data.kind === "deleted") { await applyTombstone(current, documentId, remote.data.revision); return null }
      if (remote.data.kind !== "document" || remote.data.documentId !== documentId || remote.data.document.entry.id !== entryId) return null
      await current.buffer.importRemote(current.ownerId, documentId, remote.data.document, remote.data.revision)
      markCurrent(current, remote.data.document, remote.data.revision)
      view = await current.buffer.read(current.ownerId, documentId)
    }
    if (!view || view.blocked || view.pending || view.resolvedDeletion || view.state !== "DRAFT_ACKNOWLEDGED"
      || currentConfirmedAccountJournalRevision(entryId) !== view.serverRevision) return null
    const contentFingerprint = await accountJournalEntryFingerprint(view.draft.entry)
    if (!current.current()) return null
    return { entry: structuredClone(view.draft.entry), revision: view.serverRevision, contentFingerprint }
  }, null)
}

export async function persistAccountJournalRecord(entry: JournalEntry, expectedSavedAt?: string, writePurpose?: "MIGRATION" | "FILE_OBSERVATION",
  expectedBase?: Pick<AccountJournalWriteBase, "revision" | "contentFingerprint">): Promise<SaveResult> {
  let ctx: ReturnType<typeof context>
  try { ctx = context() } catch { return failedSave }
  if (!ctx) return failedSave
  const current = ctx
  return serialize<SaveResult>(current, async () => {
    let durable = false
    try {
      // The codec still requires a genuine local write. Migration normalizes only
      // its legacy transport metadata before calling this boundary.
      const version = accountJournalRecordVersion(entry)
      let document = accountJournalRecordSchema.parse({ version, state: "FINALIZED", kind: "JOURNAL", entry })
      // Reject before creating a durable outbox item that can never be sent.
      if (!accountDocumentFits(document)) return { ...failedSave, rejection: "DOCUMENT_CAPACITY_EXCEEDED" }
      if (jsonBytes(document) > ACCOUNT_DOCUMENT_MAX_BYTES) {
        if (!await accountFileDocumentFits(document)) return { ...failedSave, rejection: "DOCUMENT_CAPACITY_EXCEEDED" }
        if (!current.current() || !await checkAccountJournalLargeFileSupport(current.ownerId, current.current)) return failedSave
      }
      const documentId = await accountJournalDocumentId(current.ownerId, document.entry.id)
      if (!current.current() || lifecycleRequests.has(documentId) || deleted.has(documentId)) return failedSave
      const old = await current.buffer.read(current.ownerId, documentId)
      if (old && old.draft.version > document.version) document = accountJournalRecordSchema.parse({ ...document, version: old.draft.version })
      if (document.version === 4 && !await checkAccountJournalBodyPartSupport(current.ownerId, current.current)) return failedSave
      if (document.version === 5 && !await checkAccountJournalDetailSupport(current.ownerId, current.current)) return failedSave
      if (!current.current()) return failedSave
      if (old?.pending?.mutation) return failedSave
      if (expectedBase !== undefined) {
        if (!expectedBase || !Number.isSafeInteger(expectedBase.revision) || expectedBase.revision < 0
          || (expectedBase.revision === 0 ? expectedBase.contentFingerprint !== null
            : typeof expectedBase.contentFingerprint !== "string" || !/^sha256:[a-f0-9]{64}$/.test(expectedBase.contentFingerprint))) return failedSave
        if (old?.blocked || old?.resolvedDeletion) return failedSave
        const oldFingerprint = old ? await accountJournalEntryFingerprint(old.draft.entry) : null
        const matchesBase = old ? old.state === "DRAFT_ACKNOWLEDGED" && old.serverRevision === expectedBase.revision
          && oldFingerprint === expectedBase.contentFingerprint : expectedBase.revision === 0
        const exactBody = old && oldFingerprint === await accountJournalEntryFingerprint(document.entry)
        const exactPurpose = old && (old.state === "DRAFT_ACKNOWLEDGED"
          ? old.acknowledgedWritePurpose ?? old.writePurpose : old.writePurpose) === writePurpose
        if (exactBody && !exactPurpose) return failedSave
        const retry = old && exactBody && exactPurpose && (old.state === "DRAFT_ACKNOWLEDGED"
          ? old.serverRevision === expectedBase.revision + 1
          : old.pending && old.pending.expectedRevision === expectedBase.revision
            && old.pending.sequence === old.localSequence && old.pending.writePurpose === writePurpose
            && await accountJournalEntryFingerprint(old.pending.draft.entry) === oldFingerprint)
        if (!matchesBase && !retry) return failedSave
        if (!current.current()) return failedSave
      }
      if (writePurpose && old?.pending && old.pending.writePurpose !== writePurpose) return failedSave
      if (old && writePurpose === "FILE_OBSERVATION" && !sameValue(old.draft, document)) {
        if (!validateAccountJournalRecordUpdate(old.draft, document, writePurpose)) return failedSave
      } else if (old && expectedSavedAt !== undefined && writePurpose !== "FILE_OBSERVATION") {
        const previous = old.draft.entry, next = document.entry
        if (!canEditJournalEntry(previous) || !keepsImportedObjectiveFacts(previous, next)
          || previous.kind !== next.kind || previous.date !== next.date
          || (previous.kind === "post-session" && next.kind === "post-session"
            && !samePlannedSessionLink(previous.plannedSessionLink, next.plannedSessionLink))) return failedSave
        document = accountJournalRecordSchema.parse({ ...document, entry: preserveJournalProvenance(previous, next) })
      }
      // Identical retries resume the durable snapshot even when the caller still
      // holds the pre-save savedAt. Key order is not content or revision identity.
      if (!old || !sameValue(old.draft, document)) {
        if (expectedSavedAt === undefined ? old !== null : old?.draft.entry.savedAt !== expectedSavedAt) return failedSave
        if (old) {
          const previousTime = Date.parse(old.draft.entry.savedAt), nextTime = Date.parse(document.entry.savedAt)
          if (!Number.isFinite(nextTime) || (Number.isFinite(previousTime) && nextTime <= previousTime)) return failedSave
        }
        await current.buffer.saveDraft(current.ownerId, documentId, document, old?.localSequence ?? 0, writePurpose)
      } else if (writePurpose && old.writePurpose !== writePurpose
        && !(old.state === "DRAFT_ACKNOWLEDGED" && old.acknowledgedWritePurpose === writePurpose)) {
        await current.buffer.saveDraft(current.ownerId, documentId, document, old.localSequence, writePurpose)
      }
      durable = true
      if (!current.current()) return failedSave
      const local = await current.buffer.read(current.ownerId, documentId)
      if (local) publish(current, local)
      const result = await flush(current, documentId)
      if (!current.current()) return failedSave
      const confirmed = await current.buffer.read(current.ownerId, documentId)
      if (confirmed) publish(current, confirmed)
      const retained = await current.buffer.list(current.ownerId)
      if (!current.current()) return failedSave
      setAccountJournalProjectionStatus(current.ownerId, retainedStatus(retained))
      if (isAccountJournalWriteRejection(result)) return { ok: false, storage: "FAILED", rejection: result }
      return { ok: true, storage: result === "SAVED" ? "ACCOUNT" : result === "CONFLICT" ? "CONFLICT" : "PENDING" }
    } catch {
      return durable && current.current() ? { ok: true, storage: "PENDING" } : failedSave
    }
  }, failedSave)
}

async function flushObservationCorrection(ctx: Context, documentId: string): Promise<SaveResult> {
  const result = await flush(ctx, documentId)
  if (!ctx.current()) return failedSave
  const view = await ctx.buffer.read(ctx.ownerId, documentId)
  if (!ctx.current()) return failedSave
  if (view) publish(ctx, view)
  const retained = await ctx.buffer.list(ctx.ownerId)
  if (!ctx.current()) return failedSave
  setAccountJournalProjectionStatus(ctx.ownerId, retainedStatus(retained))
  if (isAccountJournalWriteRejection(result)) return { ok: false, storage: "FAILED", rejection: result }
  return { ok: true, storage: result === "SAVED" ? "ACCOUNT" : result === "CONFLICT" ? "CONFLICT" : "PENDING" }
}

/** An immutable encrypted command, not an ordinary edit with a fabricated savedAt. */
export async function correctAccountJournalFileObservation(entryId: string, replacementObservation: FileObservationV1,
  expectedBase: Pick<AccountJournalWriteBase, "revision" | "contentFingerprint">,
  confirmedChangedFields: readonly string[]): Promise<SaveResult> {
  let ctx: ReturnType<typeof context>, replacement: FileObservationV1, base: typeof expectedBase, fields: string[]
  try {
    ctx = context(); replacement = structuredClone(replacementObservation)
    base = structuredClone(expectedBase); fields = [...confirmedChangedFields].sort()
  } catch { return failedSave }
  if (!ctx || !Number.isSafeInteger(base?.revision) || base.revision < 1 || typeof base.contentFingerprint !== "string") return failedSave
  const current = ctx
  return serialize<SaveResult>(current, async () => {
    let durable = false
    try {
      const documentId = await accountJournalDocumentId(current.ownerId, entryId)
      if (!current.current() || lifecycleRequests.has(documentId) || deleted.has(documentId)) return failedSave
      const view = await current.buffer.read(current.ownerId, documentId)
      if (!view || !current.current() || view.blocked || view.resolvedDeletion) return failedSave
      const original = view.pending?.mutation ? view.pending.originalDraft : view.draft
      if (!original || original.entry.id !== entryId || original.entry.kind !== "post-session" || !original.entry.fileObservation
        || view.serverRevision !== base.revision || await accountJournalEntryFingerprint(original.entry) !== base.contentFingerprint) return failedSave
      if (jsonBytes(original) > FILE_CORRECTION_MAX_BYTES || jsonBytes(replacement) > FILE_CORRECTION_MAX_BYTES) {
        if (!await checkAccountJournalLargeFileSupport(current.ownerId, current.current) || !current.current()) return failedSave
      }
      if (jsonBytes(original) > accountJournalCorrectionMaxBytes(current.ownerId) || jsonBytes(replacement) > accountJournalCorrectionMaxBytes(current.ownerId))
        return { ...failedSave, rejection: "DOCUMENT_CAPACITY_EXCEEDED" }
      const mutation = { action: "correctImportedObservation" as const,
        previousContentRevisionFingerprint: original.entry.fileObservation.contentRevisionFingerprint,
        replacementObservation: replacement, confirmedChangedFields: fields }
      const proposal = correctAccountJournalImportedObservation(original, mutation.previousContentRevisionFingerprint, replacement, fields)
      if (!proposal || !current.current()) return failedSave
      if (jsonBytes(proposal) > accountJournalCorrectionMaxBytes(current.ownerId)) return { ...failedSave, rejection: "DOCUMENT_CAPACITY_EXCEEDED" }
      if (!accountDocumentFits(proposal)) return { ...failedSave, rejection: "DOCUMENT_CAPACITY_EXCEEDED" }
      if (jsonBytes(proposal) > ACCOUNT_DOCUMENT_MAX_BYTES) {
        if (!await accountFileDocumentFits(proposal)) return { ...failedSave, rejection: "DOCUMENT_CAPACITY_EXCEEDED" }
        if (!current.current() || !await checkAccountJournalLargeFileSupport(current.ownerId, current.current)) return failedSave
      }
      if (jsonBytes({ mutation, original }) > ACCOUNT_DOCUMENT_MAX_BYTES) {
        try { await compressFileJson({ mutation, original }, FILE_LOCAL_MUTATION_MAX_BYTES) }
        catch { return { ...failedSave, rejection: "DOCUMENT_CAPACITY_EXCEEDED" } }
        if (!current.current()) return failedSave
      }
      if (view.pending) {
        if (!sameValue(view.pending.mutation, mutation) || !sameValue(view.pending.draft, proposal)) return failedSave
      } else {
        if (view.state !== "DRAFT_ACKNOWLEDGED" || !current.buffer.saveMutation) return failedSave
        await current.buffer.saveMutation(current.ownerId, documentId, proposal, mutation as AccountJournalMutation,
          crypto.randomUUID(), view.localSequence, base.revision, current.current)
      }
      durable = true
      if (!current.current()) return failedSave
      const queued = await current.buffer.read(current.ownerId, documentId)
      if (queued) publish(current, queued)
      return await flushObservationCorrection(current, documentId)
    } catch { return durable && current.current() ? { ok: true, storage: "PENDING" } : failedSave }
  }, failedSave)
}

/** Resumes the exact encrypted request after reload; never allocates a second nonce. */
export async function retryAccountJournalFileObservation(entryId: string): Promise<SaveResult> {
  let ctx: ReturnType<typeof context>
  try { ctx = context() } catch { return failedSave }
  if (!ctx) return failedSave
  const current = ctx
  return serialize<SaveResult>(current, async () => {
    const documentId = await accountJournalDocumentId(current.ownerId, entryId)
    if (!current.current() || lifecycleRequests.has(documentId) || deleted.has(documentId)) return failedSave
    const view = await current.buffer.read(current.ownerId, documentId)
    if (!current.current() || view?.pending?.mutation?.action !== "correctImportedObservation" || view.blocked || view.resolvedDeletion) return failedSave
    return flushObservationCorrection(current, documentId)
  }, failedSave)
}

/** Explicitly selected file only: replay its durable save, never another edit or mutation. */
export async function retryAccountJournalFileImport(entryId: string, observation: FileObservationV1): Promise<SaveResult> {
  let ctx: ReturnType<typeof context>, selected: FileObservationV1
  try { ctx = context(); selected = structuredClone(observation) } catch { return failedSave }
  if (!ctx) return failedSave
  const current = ctx
  const normalized = (value: FileObservationV1) => ({ ...value,
    confirmation: value.confirmation ?? { durationMeaning: null, sport: null } })
  return serialize<SaveResult>(current, async () => {
    const documentId = await accountJournalDocumentId(current.ownerId, entryId)
    if (!current.current() || lifecycleRequests.has(documentId) || deleted.has(documentId)) return failedSave
    const view = await current.buffer.read(current.ownerId, documentId)
    if (!current.current() || !view?.pending || view.blocked || view.resolvedDeletion
      || view.pending.mutation || view.pending.writePurpose !== "FILE_OBSERVATION"
      || view.pending.sequence !== view.localSequence || !sameValue(view.pending.draft, view.draft)
      || view.draft.entry.kind !== "post-session" || !view.draft.entry.fileObservation
      || !sameValue(normalized(view.draft.entry.fileObservation), normalized(selected))) return failedSave
    return flushObservationCorrection(current, documentId)
  }, failedSave)
}

type ComparisonMutation = Exclude<AccountJournalMutation, { action: "correctImportedObservation" }>
type WriteBase = Pick<AccountJournalWriteBase, "revision" | "contentFingerprint">

async function persistComparisonMutation(entryId: string, expectedBase: WriteBase,
  create: (pending?: ComparisonMutation) => ComparisonMutation | null): Promise<SaveResult> {
  let ctx: ReturnType<typeof context>, base: WriteBase
  try { ctx = context(); base = structuredClone(expectedBase) } catch { return failedSave }
  if (!ctx || !Number.isSafeInteger(base?.revision) || base.revision < 1 || typeof base.contentFingerprint !== "string") return failedSave
  const current = ctx
  return serialize<SaveResult>(current, async () => {
    let durable = false
    try {
      const documentId = await accountJournalDocumentId(current.ownerId, entryId)
      if (!current.current() || lifecycleRequests.has(documentId) || deleted.has(documentId)) return failedSave
      const view = await current.buffer.read(current.ownerId, documentId)
      if (!current.current() || !view || view.blocked || view.resolvedDeletion
        || view.pending && (!view.pending.mutation || view.pending.mutation.action === "correctImportedObservation")) return failedSave
      const original = view.pending?.mutation ? view.pending.originalDraft : view.draft
      if (!original || original.entry.id !== entryId || view.serverRevision !== base.revision
        || await accountJournalEntryFingerprint(original.entry) !== base.contentFingerprint) return failedSave
      const mutation = create(view.pending?.mutation as ComparisonMutation | undefined)
      if (!mutation || !current.current()) return failedSave
      if (!view.pending && mutation.action === "confirmComparisonRelation" && original.entry.kind === "post-session"
        && (original.entry.comparisonRelations?.length ?? 0) >= 32) {
        return { ok: false, storage: "FAILED", rejection: "COMPARISON_CAPACITY_EXCEEDED" }
      }
      const operationId = view.pending?.operationId ?? crypto.randomUUID()
      const proposal = applyAccountJournalComparisonMutation(original, { ...mutation, documentId, operationId, expectedRevision: base.revision })
      if (!proposal) return failedSave
      if (view.pending) {
        if (!sameValue(view.pending.mutation, mutation) || !sameValue(view.pending.draft, proposal)) return failedSave
      } else {
        if (view.state !== "DRAFT_ACKNOWLEDGED" || !current.buffer.saveMutation) return failedSave
        await current.buffer.saveMutation(current.ownerId, documentId, proposal, mutation, operationId,
          view.localSequence, base.revision, current.current)
      }
      durable = true
      if (!current.current()) return failedSave
      const queued = await current.buffer.read(current.ownerId, documentId)
      if (queued) publish(current, queued)
      return await flushObservationCorrection(current, documentId)
    } catch { return durable && current.current() ? { ok: true, storage: "PENDING" } : failedSave }
  }, failedSave)
}

export async function confirmAccountJournalComparison(entryId: string, relation: ComparisonRelationV1, expectedBase: WriteBase): Promise<SaveResult> {
  let snapshot: ComparisonRelationV1
  try { snapshot = structuredClone(relation) } catch { return failedSave }
  return persistComparisonMutation(entryId, expectedBase, () => ({ action: "confirmComparisonRelation", relation: snapshot }))
}

export async function releaseAccountJournalComparison(entryId: string, relationId: string, expectedBase: WriteBase): Promise<SaveResult> {
  return persistComparisonMutation(entryId, expectedBase, pending => pending
    ? pending.action === "releaseComparisonRelation" && pending.relationId === relationId ? pending : null
    : { action: "releaseComparisonRelation", relationId, releasedAt: new Date().toISOString() })
}

export async function retryAccountJournalComparison(entryId: string): Promise<SaveResult> {
  let ctx: ReturnType<typeof context>
  try { ctx = context() } catch { return failedSave }
  if (!ctx) return failedSave
  const current = ctx
  return serialize<SaveResult>(current, async () => {
    const documentId = await accountJournalDocumentId(current.ownerId, entryId)
    if (!current.current() || lifecycleRequests.has(documentId) || deleted.has(documentId)) return failedSave
    const view = await current.buffer.read(current.ownerId, documentId)
    if (!current.current() || !view?.pending?.mutation || view.pending.mutation.action === "correctImportedObservation"
      || view.blocked || view.resolvedDeletion) return failedSave
    return flushObservationCorrection(current, documentId)
  }, failedSave)
}

export async function hydrateAccountJournalRecords() {
  let ctx: ReturnType<typeof context>
  try { ctx = context() } catch { return false }
  if (!ctx) return false
  if (hydration) return hydration
  const current = ctx
  const run = serialize(current, () => hydrate(current), false)
  hydration = run
  try { return await run } finally { if (hydration === run) hydration = null }
}

let importRefresh: { owner: string; current: () => boolean; promise: Promise<boolean> } | null = null

/** Coalesce passive refresh only; explicit import review still requires a new read. */
export async function refreshAccountJournalRecordsInBackground(): Promise<boolean> {
  let ctx: ReturnType<typeof context>
  try { ctx = context() } catch { return false }
  if (!ctx) return false
  const current = ctx
  if (importRefresh?.owner === current.ownerId && importRefresh.current()) return importRefresh.promise
  const promise = serialize(current, () => hydrate(current, false), false)
  const flight = { owner: current.ownerId, current: current.current, promise }
  importRefresh = flight
  try { return await promise } finally { if (importRefresh === flight) importRefresh = null }
}

/** A fresh import review never sends the account's unrelated durable outbox. */
export async function refreshAccountJournalRecordsForImport(): Promise<boolean> {
  let ctx: ReturnType<typeof context>
  try { ctx = context() } catch { return false }
  if (!ctx) return false
  const current = ctx
  return serialize(current, () => hydrate(current, false), false)
}

/**
 * Export-time freshness gate. Unlike the runtime hydration entry point, this
 * always queues a new authenticated list read after any work already in
 * flight. That prevents an export click from merely reusing a hydration that
 * began before the click. The shared queue and context generation preserve
 * dirty local drafts and revoke an A -> B -> A account-switch response.
 */
export async function refreshAccountJournalRecordsForExport(): Promise<boolean> {
  if (!accountJournalRecordsEnabled()) return true
  let ctx: ReturnType<typeof context>
  try { ctx = context() } catch { return false }
  if (!ctx) return false
  const current = ctx
  // Revoke the previous completeness proof immediately, even while this read
  // is waiting behind another hydration or mutation in the service queue.
  setAccountJournalProjectionStatus(current.ownerId, "LOADING")
  return serialize(current, () => hydrate(current), false)
}

async function hydrate(ctx: Context, replayPending = true) {
  try {
    await checkAccountJournalBodyPartSupport(ctx.ownerId, ctx.current)
    if (!ctx.current()) return false
    setAccountJournalProjectionStatus(ctx.ownerId, "LOADING")
    const local = await ctx.buffer.list(ctx.ownerId)
    for (const item of local) {
      if (!ctx.current()) return false
      publish(ctx, item)
    }
    const documents: { documentId: string; document: AccountJournalRecord; revision: number }[] = []
    const tombstones: { documentId: string; revision: number }[] = []
    let cursor: string | undefined
    const seen = new Set<string>()
    do {
      const result = await requestAccountDocument(ctx.ownerId, { action: "list", collection: "JOURNAL", ...(cursor ? { cursor } : {}) }, ctx.current, accountJournalRecordSchema)
      if (!result.ok || result.data.kind !== "list" || !ctx.current()) throw new Error("Unavailable")
      documents.push(...result.data.documents)
      tombstones.push(...result.data.deletedDocuments ?? [])
      cursor = result.data.nextCursor ?? undefined
      if (cursor && seen.has(cursor)) throw new Error("Repeated cursor")
      if (cursor) seen.add(cursor)
    } while (cursor)
    // Discover deletions before replay. Pending save receipts must replay before
    // importing live snapshots, or a lost success receipt looks like a conflict.
    const ids = new Set<string>()
    for (const item of [...documents, ...tombstones]) {
      if (ids.has(item.documentId)) throw new Error("Repeated document")
      ids.add(item.documentId)
    }
    for (const item of documents) {
      if (item.documentId !== await accountJournalDocumentId(ctx.ownerId, item.document.entry.id)) throw new Error("Invalid identity")
    }
    for (const item of tombstones) {
      if (!ctx.current()) return false
      await applyTombstone(ctx, item.documentId, item.revision)
    }
    for (const item of replayPending ? local : []) {
      if (!ctx.current()) return false
      if (!deleted.has(item.documentId) && !lifecycleRequests.has(item.documentId)
        && !item.blocked && item.state !== "DRAFT_ACKNOWLEDGED") {
        const flushed = await flush(ctx, item.documentId)
        const view = await ctx.buffer.read(ctx.ownerId, item.documentId)
        if (view) publish(ctx, view)
        if (isAccountJournalWriteRejection(flushed)) break
      }
    }
    for (const item of documents) {
      if (!ctx.current()) return false
      if (item.revision <= (deleted.get(item.documentId) ?? 0)) throw new Error("Stale remote revision")
      const before = await ctx.buffer.read(ctx.ownerId, item.documentId)
      if (!ctx.current()) return false
      if (!replayPending && before && before.state !== "DRAFT_ACKNOWLEDGED") {
        if (item.revision < before.serverRevision) throw new Error("Stale remote revision")
        // A newer list body can be the result of a lost ACK. Keep the immutable
        // pending operation until explicit selected replay (or normal autosync).
        markCurrent(ctx, item.document, item.revision)
        if (!ctx.current()) return false
        confirmAccountJournalProjection(ctx.ownerId, { ...item.document.entry, syncState: "synced" })
        publish(ctx, before)
        continue
      }
      // The replay above may already have acknowledged a newer revision.
      if (!before || item.revision >= before.serverRevision) {
        await ctx.buffer.importRemote(ctx.ownerId, item.documentId, item.document, item.revision)
        markCurrent(ctx, item.document, item.revision)
      } else if (currentConfirmedAccountJournalRevision(before.draft.entry.id) !== before.serverRevision) {
        throw new Error("Stale remote revision")
      }
      const view = await ctx.buffer.read(ctx.ownerId, item.documentId)
      if (!ctx.current()) return false
      if (view && view.state !== "DRAFT_ACKNOWLEDGED" && item.revision >= view.serverRevision) {
        confirmAccountJournalProjection(ctx.ownerId, { ...item.document.entry, syncState: "synced" })
      }
      if (view) publish(ctx, view)
      deleted.delete(item.documentId)
    }
    const retained = await ctx.buffer.list(ctx.ownerId)
    if (!ctx.current()) return false
    setAccountJournalProjectionStatus(ctx.ownerId, retainedStatus(retained))
    markAccountJournalFullListConfirmed(ctx.ownerId)
    return true
  } catch { if (ctx.current()) setAccountJournalProjectionStatus(ctx.ownerId, "FAILED"); return false }
}

export async function accountJournalRecordHistory(documentId: string, targetRevision?: number) {
  const ctx = context()
  if (!ctx) return null
  const versions: { revision: number; document: AccountJournalRecord; replacedAt: string; expiresAt: string; reason: "replaced" | "trash" }[] = []
  let beforeRevision: number | undefined
  do {
    const result = await requestAccountDocument(ctx.ownerId, { action: "history", documentId, collection: "JOURNAL",
      ...(beforeRevision === undefined ? {} : { beforeRevision }), ...(targetRevision === undefined || beforeRevision !== undefined ? {} : { targetRevision }) }, ctx.current, accountJournalRecordSchema)
    if (!result.ok || result.data.kind !== "history" || !ctx.current()) return null
    for (const version of result.data.versions) {
      if (versions.some(old => old.revision === version.revision)
        || await accountJournalDocumentId(ctx.ownerId, version.document.entry.id) !== documentId || !ctx.current()) return null
      versions.push(version)
    }
    const next = targetRevision !== undefined && result.data.versions.some(version => version.revision === targetRevision)
      ? undefined : result.data.nextRevision ?? undefined
    if (next !== undefined && (beforeRevision !== undefined && next >= beforeRevision
      || result.data.versions.at(-1)?.revision !== next)) return null
    beforeRevision = next
  } while (beforeRevision !== undefined)
  return { kind: "history" as const, documentId, versions }
}

export async function deleteAccountJournalRecord(entryId: string) {
  const ctx = context()
  if (!ctx) return false
  const storageRevision = currentStorageConsentRevision(ctx.ownerId)
  return serialize(ctx, async () => {
    const documentId = await accountJournalDocumentId(ctx.ownerId, entryId)
    let view = await ctx.buffer.read(ctx.ownerId, documentId)
    if ((view && view.state !== "DRAFT_ACKNOWLEDGED") || !ctx.current()) return false
    let request = lifecycleRequests.get(documentId)
    if (request && request.action !== "delete") return false
    if (!request) {
      const reviewedRevision = view?.serverRevision
      const remote = await reconcileDocument(ctx, documentId)
      if (!remote?.clean || !ctx.current()) return false
      if (remote.data.kind === "deleted") return true
      // Reconcile a newer remote edit for review; do not silently delete it.
      if (reviewedRevision === undefined || remote.data.revision !== reviewedRevision) return false
      view = await ctx.buffer.read(ctx.ownerId, documentId)
      if (!view || view.state !== "DRAFT_ACKNOWLEDGED" || !ctx.current()) return false
      request = { action: "delete", documentId, operationId: crypto.randomUUID(), expectedRevision: view.serverRevision }
      pinStorageOperationRevision(ctx.ownerId, request.operationId, storageRevision)
      lifecycleRequests.set(documentId, request)
    }
    const result = await requestAccountDocument(ctx.ownerId, request, ctx.current, accountJournalRecordSchema)
    if (ctx.current() && (result.ok ? result.data.kind === "conflict" : result.code === "CONFLICT")) {
      lifecycleRequests.delete(documentId)
      await reconcileDocument(ctx, documentId)
      return false
    }
    if (!result.ok || result.data.kind !== "deleted" || !ctx.current()) return false
    const clean = await applyTombstone(ctx, documentId, result.data.revision)
    if (!ctx.current()) return false
    lifecycleRequests.delete(documentId)
    return clean
  }, false)
}

export type AccountJournalRestoreResult = { readonly ok: true } | {
  readonly ok: false
  readonly code: "SOURCE_UNAVAILABLE" | "REMOTE_CHANGED" | "CONFLICT" | "FAILED" | "STALE_RESPONSE"
}

export async function restoreAccountJournalVersionResult(documentId: string, sourceRevision: number, expectedRevision: number): Promise<AccountJournalRestoreResult> {
  const ctx = context()
  const failed = { ok: false, code: "FAILED" } as const
  const stale = { ok: false, code: "STALE_RESPONSE" } as const
  if (!ctx) return failed
  const sourceKey = JSON.stringify([documentId, sourceRevision])
  const storageRevision = currentStorageConsentRevision(ctx.ownerId)
  return serialize<AccountJournalRestoreResult>(ctx, async () => {
    if (unavailableRestoreSources.has(sourceKey)) return { ok: false, code: "SOURCE_UNAVAILABLE" }
    const sourceUnavailable = (): AccountJournalRestoreResult => {
      unavailableRestoreSources.add(sourceKey)
      lifecycleRequests.delete(documentId)
      return { ok: false, code: "SOURCE_UNAVAILABLE" }
    }
    const cached = await ctx.buffer.read(ctx.ownerId, documentId)
    if (!ctx.current()) return stale
    if (cached && cached.state !== "DRAFT_ACKNOWLEDGED") return failed
    let request = lifecycleRequests.get(documentId)
    if (request && (request.action !== "restore" || request.sourceRevision !== sourceRevision || request.expectedRevision !== expectedRevision)) return { ok: false, code: "CONFLICT" }
    if (!request) {
      // A reload loses in-memory operation IDs. Always reconcile the server base
      // before creating a fresh lifecycle operation, never guess from the cache.
      const remote = await reconcileDocument(ctx, documentId)
      if (!ctx.current()) return stale
      if (!remote?.clean) return failed
      if (remote.data.revision !== expectedRevision) return { ok: false, code: "REMOTE_CHANGED" }
      const history = await accountJournalRecordHistory(documentId, sourceRevision)
      if (!ctx.current()) return stale
      if (!history) return failed
      if (!history.versions.some(version => version.revision === sourceRevision)) return sourceUnavailable()
      request = { action: "restore", documentId, sourceRevision, expectedRevision, operationId: crypto.randomUUID() }
      pinStorageOperationRevision(ctx.ownerId, request.operationId, storageRevision)
      lifecycleRequests.set(documentId, request)
    }
    const result = await requestAccountDocument(ctx.ownerId, request, ctx.current, accountJournalRecordSchema)
    if (!ctx.current()) return stale
    if (result.ok ? result.data.kind === "source_unavailable" : result.code === "SOURCE_UNAVAILABLE") return sourceUnavailable()
    if (result.ok ? result.data.kind === "conflict" : result.code === "CONFLICT") {
      lifecycleRequests.delete(documentId)
      await reconcileDocument(ctx, documentId)
      if (!ctx.current()) return stale
      return { ok: false, code: result.ok && result.data.kind === "conflict"
        && result.data.currentRevision !== expectedRevision ? "REMOTE_CHANGED" : "CONFLICT" }
    }
    if (!result.ok || result.data.kind !== "restored") return failed
    const restored = await reconcileDocument(ctx, documentId)
    if (!ctx.current()) return stale
    if (!restored) return failed
    lifecycleRequests.delete(documentId)
    return restored.clean && restored.data.kind === "document" && restored.data.revision === result.data.revision ? { ok: true } : failed
  }, failed)
}

/** Preserve the existing deletion-undo and browser-harness boolean contract. */
export async function restoreAccountJournalVersion(documentId: string, sourceRevision: number, expectedRevision: number): Promise<boolean> {
  return (await restoreAccountJournalVersionResult(documentId, sourceRevision, expectedRevision)).ok
}

export async function readAccountJournalRecordVersion(entryId: string) {
  const ctx = context()
  if (!ctx) return null
  const documentId = await accountJournalDocumentId(ctx.ownerId, entryId)
  const result = await requestAccountDocument(ctx.ownerId, { action: "read", documentId }, ctx.current, accountJournalRecordSchema)
  return result.ok && (result.data.kind === "document" || result.data.kind === "deleted") ? { documentId, revision: result.data.revision } : null
}

export async function undoAccountJournalDeletion(entryId: string) {
  const ctx = context()
  if (!ctx) return false
  const documentId = await accountJournalDocumentId(ctx.ownerId, entryId)
  const revision = deleted.get(documentId)
  return revision !== undefined && revision > 1 ? restoreAccountJournalVersion(documentId, revision - 1, revision) : false
}

/** Only journals already explicitly assigned to this account; never delete device originals. */
export async function migrateOwnedAccountJournals() {
  const ctx = context()
  if (!ctx) return { saved: 0, pending: 0, attention: 0, ok: false }
  const result = { saved: 0, pending: 0, attention: 0, ok: true }
  try {
    const store = await import("../journal-store")
    const owned = store.loadEntriesOwnedBy(ctx.ownerId)
    const unlocked = await store.loadEntriesWithPrivateMemos()
    for (const source of owned) {
      if (!ctx.current()) return { ...result, ok: false }
      const entry: JournalEntry = { ...(source.memoPurpose === "PRIVATE_SELF_ONLY"
        ? unlocked.find(item => item.id === source.id) ?? source : source), syncState: "local" }
      const raw = entry.kind === "evening" ? entry.note : entry.memo
      if (entry.memoPurpose === "PRIVATE_SELF_ONLY" && raw === "") { result.attention += 1; continue }
      const saved = await persistAccountJournalRecord(entry, undefined, "MIGRATION")
      if (!saved.ok || saved.storage === "CONFLICT") result.attention += 1
      else if (saved.storage === "ACCOUNT") result.saved += 1
      else result.pending += 1
      if (!saved.ok && "rejection" in saved) return { ...result, ok: false }
    }
    return result
  } catch { return { ...result, ok: false } }
}
