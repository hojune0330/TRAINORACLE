import { parseJournalEntryForWrite, parseJournalEntryList } from "./journal-schema"
import type { JournalEntry } from "./journal-schema"
import { readPlanBetaStateFromStorage, readArchivedOriginalPlans } from "./plan-beta-store"
import { hasCompleteCycleHistory } from "./plan-current-cycle-context"
import { cycleChange, resolveExecutionReplanSource } from "./execution-replan-source"
import { hasValueExcludedFromAnalysis, toAnalysisJournalEntry, toExportJournalEntry } from "./safe-export"
import type { AnalysisJournalEntry, SafeJournalEntry } from "./safe-export"
import { hasImportedField } from "./field-provenance"
import { canEditJournalEntry, keepsImportedObjectiveFacts, preserveJournalProvenance } from "./journal-edit-policy"
import { loadTombstones, recordTombstone, removeTombstone } from "./account/tombstone"
import { moveToTrash, takeFromTrash, prepareTrashRestore, JOURNAL_TRASH_STORAGE_KEY } from "./journal-trash"
import { JOURNAL_STORAGE_KEY, journalStorage, writeJournalEntries } from "./journal-local-storage"
import {
  hasPrivateMemoText,
  isPrivateMemoEntry,
  privateMemoRecord,
  removePrivateMemoWithJournalEntries,
  restorePrivateMemoRecordWithJournalShell,
  restorePrivateMemo,
  restorePrivateMemoShell,
  savePrivateMemoWithJournalShell,
  savePrivateMemosWithJournalShells,
} from "./private-memo-vault"
import { loadSessionRecoveryCode } from "./account/private-note-sync"
import { loadDecorationStateForFullBackup } from "./decorations"
import { calendarDecorationStateSchema, calendarDecorationsOwnedBy, createEmptyCalendarDecorationState } from "./calendar-decoration-schema"
import { calendarDecorationReadStatus, readCalendarDecorationStateSerialized } from "./calendar-decoration-store"
import { accountDecorationsEnabled } from "./account/account-decoration-service"
import { accountCalendarDecorationStatus } from "./account/account-calendar-decoration-service"
import {
  activeLocalAccount,
  assignJournalsToAccount,
  filterVisibleJournalEntries,
  isJournalOwnedBy,
  isJournalVisible,
  journalOwner,
  localJournalScopeGeneration,
  onLocalJournalScopeChange,
  reserveJournalOwnership,
  rollbackJournalOwnership,
  unboundJournalIds,
} from "./account/local-journal-ownership"
import { samePlannedSessionLink, type PlannedSessionLink } from "./planned-session-link"
import { readAccountJournalProjection, readCurrentConfirmedAccountJournalProjection, readAccountJournalPrivateEntry, accountJournalProjectionStatus, accountJournalBackupReady, isAccountJournalLocalCopyShadowed } from "./account/account-journal-projection"
import { accountJournalPreviewEnabled } from "./account/account-journal-api"
import { buildFileAnalysisReport } from "./import/file-analysis"
import type { FileAnalysisEntry } from "./import/file-analysis"
import { stringifyBackupJsonForExport } from "./restore/backup-json-stream"
import { isCanonicalJournalWritable } from "./canonical-journal-storage"
import { canonicalJournalRawStorage } from "./canonical-journal-access"
import { permanentlyEraseJournalOriginals } from "./journal-original-retention"
import { announceLocalJournalChange } from "./journal-change-events"

export { BackupJsonExportLimitError } from "./restore/backup-json-stream"

const privateMemoCache = new Map<string, { readonly recoveryCode: string; readonly memo: string }>()
let privateReadGeneration = 0

/** Erasure also revokes decryptions that were already in flight. */
export function clearJournalPrivateReadCache(): void {
  privateReadGeneration++
  privateMemoCache.clear()
}

/** Cutover guard for legacy writers; account-less local journals remain available. */
export function legacyJournalWritesBlocked(userId: string | null = activeLocalAccount()): boolean {
  try {
    return !isCanonicalJournalWritable(window.localStorage) || (accountJournalPreviewEnabled() && userId !== null)
  } catch { return true }
}

export type {
  EveningEntry,
  GoalPace,
  JournalEntry,
  JournalEntryBase,
  JournalKind,
  MemoPurpose,
  PostSessionEntry,
  RaceEntry,
} from "./journal-schema"

export type JournalExportOptions = {
  readonly includeRawMemos?: boolean
}

export class PrivateMemoUnlockRequiredError extends Error {
  readonly code = "PRIVATE_MEMO_UNLOCK_REQUIRED"

  constructor() {
    super("PRIVATE_MEMO_UNLOCK_REQUIRED")
    this.name = "PrivateMemoUnlockRequiredError"
  }
}

export function loadEntries(): JournalEntry[] {
  return projectVisibleEntries(loadJournalEntriesSnapshot().entries)
}

function projectVisibleEntries(entries: readonly JournalEntry[]): JournalEntry[] {
  const online = readAccountJournalProjection()
  const ids = new Set(online.map(entry => entry.id))
  return [...filterVisibleJournalEntries(entries).filter((entry) => !ids.has(entry.id)
    && !isAccountJournalLocalCopyShadowed(entry.id)), ...online]
}

/** 동기화 전용. 기기 미연결 데이터와 다른 계정 데이터는 포함하지 않는다. */
export function loadEntriesOwnedBy(userId: string): JournalEntry[] {
  return loadJournalEntriesSnapshot().entries.filter((entry) => isJournalOwnedBy(entry.id, userId))
}

export function unboundDeviceJournalCount(): number {
  const entries = loadJournalEntriesSnapshot().entries
  return unboundJournalIds(entries.map((entry) => entry.id)).length
}

export function connectUnboundDeviceJournals(userId: string): { readonly ok: boolean; readonly total: number } {
  const entries = loadJournalEntriesSnapshot().entries
  const ids = unboundJournalIds(entries.map((entry) => entry.id))
  return { ok: assignJournalsToAccount(ids, userId), total: ids.length }
}

export type JournalEntriesStorageSnapshot = {
  readonly entries: JournalEntry[]
  readonly raw: string | null
  readonly readStatus: "complete" | "uncertain"
}

export type PlanSafetyJournalRead =
  | { readonly status: "complete"; readonly entries: readonly JournalEntry[] }
  | { readonly status: "uncertain" }

export function loadEntriesForPlanSafety(): PlanSafetyJournalRead {
  const snapshot = loadJournalEntriesSnapshot()
  const onlineStatus = accountJournalProjectionStatus()
  return snapshot.readStatus === "complete" && (onlineStatus === "IDLE" || onlineStatus === "READY")
    ? { status: "complete", entries: projectVisibleEntries(snapshot.entries) }
    : { status: "uncertain" }
}

export function loadJournalEntriesSnapshot(): JournalEntriesStorageSnapshot {
  const localStorage = journalStorage()
  if (localStorage === null) return { entries: [], raw: null, readStatus: "uncertain" }

  try {
    const raw = localStorage.getItem(JOURNAL_STORAGE_KEY)
    if (raw === null) return { entries: [], raw, readStatus: "complete" }
    const parsed: unknown = JSON.parse(raw)
    const entries = parseJournalEntryList(parsed)
    if (window.location.search.includes("uitest") && Array.isArray(parsed) && parsed.length > entries.length) {
      console.warn(`[JSTORE] dropped=${parsed.length - entries.length} loaded=${entries.length}`)
    }
    return {
      entries,
      raw,
      readStatus: Array.isArray(parsed) && parsed.length === entries.length
        ? "complete"
        : "uncertain",
    }
  } catch {
    // Retain opaque bytes for optimistic recovery; never parse/display them as
    // entries when the namespace/legacy proof is unavailable. Writers still gate.
    let raw: string | null = null
    try { raw = canonicalJournalRawStorage(localStorage).getItem(JOURNAL_STORAGE_KEY) } catch { /* Storage denied. */ }
    return { entries: [], raw, readStatus: "uncertain" }
  }
}

export function saveEntry(entry: unknown): { readonly ok: boolean; readonly total: number } {
  if (legacyJournalWritesBlocked()) return { ok: false, total: loadEntries().length }
  const snapshot = loadJournalEntriesSnapshot()
  if (snapshot.readStatus !== "complete") return { ok: false, total: loadEntries().length }
  const all = snapshot.entries
  const parsedEntry = parseJournalEntryForWrite(entry)
  if (parsedEntry === null) return { ok: false, total: all.length }
  if (hasPrivateMemoText(parsedEntry)) return { ok: false, total: all.length }
  if (hasDuplicatePlannedSessionLink(all, parsedEntry)) return { ok: false, total: loadEntries().length }

  const ownership = reserveJournalOwnership([parsedEntry.id], activeLocalAccount())
  if (!ownership.ok) return { ok: false, total: loadEntries().length }
  all.push(parsedEntry)
  const localStorage = journalStorage()
  if (localStorage === null) {
    rollbackJournalOwnership(ownership)
    return { ok: false, total: loadEntries().length }
  }
  const ok = writeJournalEntries(localStorage, all, snapshot.raw)
  if (!ok) rollbackJournalOwnership(ownership)
  return { ok, total: loadEntries().length }
}

export async function savePrivateEntry(entry: unknown): Promise<{ readonly ok: boolean; readonly total: number }> {
  if (legacyJournalWritesBlocked()) return { ok: false, total: loadEntries().length }
  const snapshot = loadJournalEntriesSnapshot()
  if (snapshot.readStatus !== "complete") return { ok: false, total: loadEntries().length }
  const all = snapshot.entries
  const parsedEntry = parseJournalEntryForWrite(entry)
  if (parsedEntry === null || !hasPrivateMemoText(parsedEntry)) return { ok: false, total: all.length }
  if (hasDuplicatePlannedSessionLink(all, parsedEntry)) return { ok: false, total: loadEntries().length }
  const localStorage = journalStorage()
  const recoveryCode = loadSessionRecoveryCode()
  if (localStorage === null || recoveryCode === null) return { ok: false, total: all.length }

  const ownership = reserveJournalOwnership([parsedEntry.id], activeLocalAccount())
  if (!ownership.ok) return { ok: false, total: loadEntries().length }
  const owner = activeLocalAccount(), generation = localJournalScopeGeneration(), readGeneration = privateReadGeneration
  const ok = await savePrivateMemoWithJournalShell(
    localStorage,
    [...all, parsedEntry],
    parsedEntry,
    recoveryCode,
    snapshot.raw,
    () => activeLocalAccount() === owner && localJournalScopeGeneration() === generation
      && privateReadGeneration === readGeneration && loadSessionRecoveryCode() === recoveryCode,
  )
  if (!ok) {
    rollbackJournalOwnership(ownership)
    return { ok: false, total: loadEntries().length }
  }
  privateMemoCache.set(parsedEntry.id, { recoveryCode, memo: parsedEntry.kind === "evening" ? parsedEntry.note : parsedEntry.memo })
  return { ok: true, total: loadEntries().length }
}

function hasDuplicatePlannedSessionLink(
  entries: readonly JournalEntry[],
  candidate: JournalEntry,
): boolean {
  if (candidate.kind !== "post-session" || candidate.plannedSessionLink === undefined) return false
  return plannedSessionAlreadyLogged(entries, candidate.plannedSessionLink)
}

export function plannedSessionAlreadyLogged(entries: readonly JournalEntry[], link: PlannedSessionLink): boolean {
  const generation = localJournalScopeGeneration()
  const links = entries.flatMap(entry => entry.kind === "post-session" && entry.plannedSessionLink
    && isJournalVisible(entry.id) ? [entry.plannedSessionLink] : [])
  if (links.some(other => other.plannedSessionId === link.plannedSessionId)) return true
  const peers = links.filter(other => other.plannedDate === link.plannedDate && other.sessionDay === link.sessionDay
    && other.sessionSlot === link.sessionSlot && other.sessionContentFingerprint === link.sessionContentFingerprint)
  if (!peers.length) return false
  const read = readPlanBetaStateFromStorage()
  if (generation !== localJournalScopeGeneration()) return true
  if (read.kind !== "loaded") return read.kind === "storage_error" || read.kind === "invalid"
  const state = read.state
  if (state.version !== 3 || !cycleChange(state)) return false
  const history = readArchivedOriginalPlans()
  if (generation !== localJournalScopeGeneration() || history.kind !== "loaded"
    || !hasCompleteCycleHistory(state, history)) return true
  // A corrected actual date does not release the original planned occurrence.
  return !!resolveExecutionReplanSource(state, link, history.plans)
    && peers.some(other => resolveExecutionReplanSource(state, other, history.plans))
}

export async function updatePrivateEntry(
  entry: unknown,
  expectedSavedAt: string,
): Promise<{ readonly ok: boolean; readonly total: number }> {
  if (legacyJournalWritesBlocked()) return { ok: false, total: loadEntries().length }
  const snapshot = loadJournalEntriesSnapshot()
  if (snapshot.readStatus !== "complete") return { ok: false, total: loadEntries().length }
  const entries = snapshot.entries
  const nextEntry = parseJournalEntryForWrite(entry)
  if (nextEntry === null || !hasPrivateMemoText(nextEntry)) return { ok: false, total: entries.length }
  if (!isJournalVisible(nextEntry.id)) return { ok: false, total: loadEntries().length }
  const matchingEntries = entries.filter((current) => current.id === nextEntry.id)
  if (matchingEntries.length !== 1) return { ok: false, total: entries.length }
  const previous = matchingEntries[0]
  if (previous === undefined
    || !canEditJournalEntry(previous)
    || !keepsImportedObjectiveFacts(previous, nextEntry)
    || previous.savedAt !== expectedSavedAt
    || previous.kind !== nextEntry.kind
    || previous.date !== nextEntry.date
    || (previous.kind === "post-session" && nextEntry.kind === "post-session"
      && !samePlannedSessionLink(previous.plannedSessionLink, nextEntry.plannedSessionLink))
    || !isNewerSavedAt(previous.savedAt, nextEntry.savedAt)) {
    return { ok: false, total: entries.length }
  }
  const localStorage = journalStorage()
  const recoveryCode = loadSessionRecoveryCode()
  if (localStorage === null || recoveryCode === null) return { ok: false, total: entries.length }

  const preservedEntry = preserveJournalProvenance(previous, nextEntry)
  const nextEntries = entries.map((current) => current.id === nextEntry.id ? preservedEntry : current)
  const owner = activeLocalAccount(), generation = localJournalScopeGeneration(), readGeneration = privateReadGeneration
  const ok = await savePrivateMemoWithJournalShell(
    localStorage,
    nextEntries,
    preservedEntry,
    recoveryCode,
    snapshot.raw,
    () => activeLocalAccount() === owner && localJournalScopeGeneration() === generation
      && privateReadGeneration === readGeneration && loadSessionRecoveryCode() === recoveryCode,
  )
  if (!ok) return { ok: false, total: entries.length }
  privateMemoCache.set(nextEntry.id, { recoveryCode, memo: nextEntry.kind === "evening" ? nextEntry.note : nextEntry.memo })
  return { ok: true, total: entries.length }
}

export async function loadEntriesWithPrivateMemos(): Promise<JournalEntry[]> {
  const owner = activeLocalAccount()
  const readGeneration = privateReadGeneration
  let revoked = false
  const unsubscribe = onLocalJournalScopeChange(() => {
    if (activeLocalAccount() !== owner) revoked = true
  })
  const current = () => !revoked && activeLocalAccount() === owner && privateReadGeneration === readGeneration
  try {
    const entries = loadEntries().map(entry => readAccountJournalPrivateEntry(entry.id) ?? entry)
    const localStorage = journalStorage()
    const recoveryCode = loadSessionRecoveryCode()
    if (localStorage === null || recoveryCode === null) return current() ? entries : []

    const restored: JournalEntry[] = []
    const cache = new Map<string, { recoveryCode: string; memo: string }>()
    for (const entry of entries) {
      if (!current()) return []
      const online = readAccountJournalPrivateEntry(entry.id)
      if (online !== null) { restored.push(online); continue }
      const next = await restorePrivateMemo(localStorage, entry, recoveryCode)
      if (!current()) return []
      if (next !== entry && hasPrivateMemoText(next)) {
        cache.set(entry.id, { recoveryCode, memo: next.kind === "evening" ? next.note : next.memo })
      }
      restored.push(next)
    }
    if (!current()) return []
    // A later decryption can revoke the entire read, including earlier cache writes.
    for (const [id, value] of cache) privateMemoCache.set(id, value)
    return restored
  } finally {
    unsubscribe()
  }
}

export function loadAnalysisEntries(): AnalysisJournalEntry[] {
  const entries: AnalysisJournalEntry[] = []
  for (const entry of loadEntries()) {
    const projected = toAnalysisJournalEntry(entry)
    if (projected !== null) entries.push(projected)
  }
  return entries
}

export function entriesForDate(date: string): JournalEntry[] {
  return loadEntries().filter((entry) => entry.date === date)
}

/**
 * 현재 화면 범위의 전체 교체 — 백업 복원·파일 가져오기용.
 * 다른 계정의 숨은 항목은 보존하고, 새 항목은 자동으로 계정에 귀속하지 않는다.
 * 계정 동기화 결과에는 `replaceEntriesOwnedBy`를 사용한다.
 */
export function replaceAllEntries(entries: readonly unknown[]): { readonly ok: boolean; readonly total: number } {
  if (legacyJournalWritesBlocked()) return { ok: false, total: loadEntries().length }
  const parsed = parseJournalEntryList(entries)
  const snapshot = loadJournalEntriesSnapshot()
  if (snapshot.readStatus !== "complete") return { ok: false, total: loadEntries().length }
  const localStorage = journalStorage()
  const hidden = snapshot.entries.filter((entry) => !isJournalVisible(entry.id))
  const hiddenIds = new Set(hidden.map((entry) => entry.id))
  if (parsed.some((entry) => hiddenIds.has(entry.id))) return { ok: false, total: loadEntries().length }
  if (localStorage === null) return { ok: false, total: loadEntries().length }
  const ok = writeJournalEntries(localStorage, [...hidden, ...parsed], snapshot.raw)
  return { ok, total: ok ? parsed.length : loadEntries().length }
}

/** 계정 동기화 병합 결과를 반영하되 다른 계정·기기 미연결 일지는 그대로 보존한다. */
export function replaceEntriesOwnedBy(
  userId: string,
  entries: readonly unknown[],
): { readonly ok: boolean; readonly total: number } {
  if (legacyJournalWritesBlocked(userId)) return { ok: false, total: loadEntriesOwnedBy(userId).length }
  const parsed = parseJournalEntryList(entries)
  const snapshot = loadJournalEntriesSnapshot()
  if (snapshot.readStatus !== "complete") return { ok: false, total: loadEntriesOwnedBy(userId).length }
  const preserved = snapshot.entries.filter((entry) => !isJournalOwnedBy(entry.id, userId))
  const preservedIds = new Set(preserved.map((entry) => entry.id))
  if (parsed.some((entry) => preservedIds.has(entry.id))) return { ok: false, total: loadEntriesOwnedBy(userId).length }
  const ownership = reserveJournalOwnership(parsed.map((entry) => entry.id), userId)
  if (!ownership.ok) return { ok: false, total: loadEntriesOwnedBy(userId).length }
  const localStorage = journalStorage()
  const ok = localStorage !== null && writeJournalEntries(localStorage, [...preserved, ...parsed], snapshot.raw)
  if (!ok) rollbackJournalOwnership(ownership)
  return { ok, total: ok ? parsed.length : loadEntriesOwnedBy(userId).length }
}

export async function replaceEntriesOwnedByWithPrivateMemos(
  userId: string,
  entries: readonly JournalEntry[],
  privateEntries: readonly JournalEntry[],
  recoveryCode: string,
): Promise<{ readonly ok: boolean; readonly total: number }> {
  if (legacyJournalWritesBlocked(userId)) return { ok: false, total: loadEntriesOwnedBy(userId).length }
  const snapshot = loadJournalEntriesSnapshot()
  if (snapshot.readStatus !== "complete") return { ok: false, total: loadEntriesOwnedBy(userId).length }
  const preserved = snapshot.entries.filter((entry) => !isJournalOwnedBy(entry.id, userId))
  const preservedIds = new Set(preserved.map((entry) => entry.id))
  if (entries.some((entry) => preservedIds.has(entry.id))) return { ok: false, total: loadEntriesOwnedBy(userId).length }
  const ownership = reserveJournalOwnership(entries.map((entry) => entry.id), userId)
  if (!ownership.ok) return { ok: false, total: loadEntriesOwnedBy(userId).length }
  const localStorage = journalStorage()
  const persisted = localStorage === null
    ? null
    : await savePrivateMemosWithJournalShells(
      localStorage,
      [...preserved, ...entries],
      privateEntries,
      recoveryCode,
    )
  if (persisted === null) rollbackJournalOwnership(ownership)
  return { ok: persisted !== null, total: persisted === null ? loadEntriesOwnedBy(userId).length : entries.length }
}

export type DeleteEntryResult = {
  readonly ok: boolean
  readonly total: number
  /**
   * 휴지통에 보관됐는지. false면 30일 되돌리기를 쓸 수 없다 —
   * UI는 이 값에 따라 안내 문구를 달리 해야 한다(있는데 없다고,
   * 없는데 있다고 말하지 않기 위해).
   */
  readonly trashed: boolean
}

/**
 * 일지 삭제.
 *
 * 삭제 기록(tombstone)을 함께 남긴다. 그렇게 하지 않으면 계정 동기화를 쓰는
 * 사용자에게 지운 일지가 다음 동기화에서 되살아난다(서버 사본이 "한쪽에만
 * 있는 항목"으로 판정되기 때문). 지우고 싶어서 지운 기록이 말없이 돌아오는
 * 것은 삭제권 위반이므로, 계정 기능을 쓰지 않는 사용자에게도 항상 남긴다.
 * tombstone에는 id와 시각만 담기며 날짜·수치·메모는 담기지 않는다.
 *
 * 지운 일지는 **휴지통에 30일 보관**된다(소유자 결정). 순서가 중요하다:
 *  1. 먼저 휴지통에 넣는다. 2. 그다음 본문에서 지운다.
 * 거꾸로 하면 그 사이에 저장이 실패했을 때 일지가 완전히 사라진다.
 * 본문 삭제가 실패하면 휴지통 항목을 되돌려 놓는다(중복 방지).
 *
 * 휴지통 보관에 실패해도 **삭제는 진행한다.** 사용자는 지우기를 요청했고,
 * "되돌릴 준비가 안 돼서 못 지웠어요"는 삭제권을 막는 것이다. 대신 결과에
 * `trashed: false`를 실어 보내 UI가 사실대로 말하게 한다.
 */
export function deleteEntry(id: string): DeleteEntryResult {
  if (legacyJournalWritesBlocked()) return { ok: false, total: loadEntries().length, trashed: false }
  const snapshot = loadJournalEntriesSnapshot()
  if (snapshot.readStatus !== "complete") return { ok: false, total: loadEntries().length, trashed: false }
  const all = snapshot.entries
  if (!isJournalVisible(id)) return { ok: false, total: loadEntries().length, trashed: false }
  const matches = all.filter((entry) => entry.id === id)
  if (matches.length !== 1) return { ok: false, total: all.length, trashed: false }
  const [target] = matches
  if (target === undefined) return { ok: false, total: all.length, trashed: false }

  const remaining = all.filter((entry) => entry.id !== id)
  const localStorage = journalStorage()
  if (localStorage === null) return { ok: false, total: all.length, trashed: false }

  if (!recordTombstone(id)) return { ok: false, total: all.length, trashed: false }

  const record = isPrivateMemoEntry(target) ? privateMemoRecord(localStorage, target.id) : null
  const trashed = moveToTrash(target, undefined, record ?? undefined)

  const ok = isPrivateMemoEntry(target)
    ? removePrivateMemoWithJournalEntries(localStorage, remaining, target.id, snapshot.raw)
    : writeJournalEntries(localStorage, remaining, snapshot.raw)
  if (!ok) {
    // 본문에 그대로 남아 있는데 휴지통에도 있으면 되돌리기가 사본을 하나 더
    // 만든다. 넣었던 것을 빼서 상태를 원래대로 돌린다.
    if (trashed) takeFromTrash(id)
    removeTombstone(id)
    return { ok: false, total: all.length, trashed: false }
  }

  return { ok: true, total: remaining.length, trashed }
}

export type RestoreDeletedResult = {
  readonly ok: boolean
  /** 복구된 일지의 새 id — 원래 id와 다르다(아래 설명) */
  readonly restoredId: string | null
  readonly total: number
  /** The restored record is saved; never retry restoration as if it failed. */
  readonly cleanupPending?: boolean
}

/**
 * 휴지통에서 일지를 되돌린다.
 *
 * **새 id로 복구한다.** 원래 id를 그대로 쓰면 삭제 기록과 충돌한다:
 *  - 로컬 tombstone만 지우면, 다음 동기화에서 서버 tombstone이 내려와
 *    복구한 일지를 **또 지운다**(tombstone은 머지에서 항상 이긴다).
 *  - 서버 tombstone까지 지우면, 다른 기기에서 이미 반영된 삭제가 풀려
 *    그 기기의 사본이 되살아난다 — 지운 적 없는 일지가 늘어난다.
 * 새 id를 쓰면 오래된 id는 계속 "지워진 id"로 남고, 복구본은 새 기록으로
 * 취급된다. 사용자가 보는 내용(날짜·수치·메모)은 완전히 같다.
 *
 * 복구할 새 id를 휴지통 원본에 먼저 기록한다. 저장을 확인한 뒤 원본을 정리한다.
 * 중간에 앱이 종료되면 같은 id로 이어서 복구하며 원본을 먼저 없애지 않는다.
 */
export function restoreDeletedEntry(id: string): RestoreDeletedResult {
  if (legacyJournalWritesBlocked()) return { ok: false, restoredId: null, total: loadEntries().length }
  if (!isJournalVisible(id)) return { ok: false, restoredId: null, total: loadEntries().length }
  const snapshot = loadJournalEntriesSnapshot()
  if (snapshot.readStatus !== "complete") return { ok: false, restoredId: null, total: loadEntries().length }
  const prepared = prepareTrashRestore(id, newEntryId())
  if (prepared === null) return { ok: false, restoredId: null, total: snapshot.entries.length }
  const taken = prepared.item
  const restored = parseJournalEntryForWrite({ ...taken.entry, id: taken.restoredId, syncState: "local" })
  const owner = journalOwner(taken.entry.id)
  if (restored === null || owner === undefined || loadTombstones().some(item => item.id === restored.id)) {
    return { ok: false, restoredId: null, total: loadEntries().length }
  }
  const localStorage = journalStorage()
  if (localStorage === null) return { ok: false, restoredId: null, total: snapshot.entries.length }
  const destinationOwner = journalOwner(restored.id)
  if (destinationOwner === undefined || destinationOwner !== null && destinationOwner !== owner) {
    return { ok: false, restoredId: null, total: snapshot.entries.length }
  }
  const existing = snapshot.entries.filter(entry => entry.id === restored.id)
  const existingMemo = privateMemoRecord(localStorage, restored.id)
  const memoMatches = taken.privateMemo === undefined ? existingMemo === null
    : existingMemo !== null && JSON.stringify(existingMemo) === JSON.stringify(taken.privateMemo)
  if (existing.length > 0) {
    // An already saved or subsequently edited/owned destination is never overwritten.
    if (existing.length !== 1 || journalOwner(restored.id) !== owner || !memoMatches
      || JSON.stringify(existing[0]) !== JSON.stringify(restored)) {
      return { ok: false, restoredId: null, total: snapshot.entries.length }
    }
    const cleaned = permanentlyEraseJournalOriginals(localStorage, [taken])
    announceLocalJournalChange()
    return { ok: true, restoredId: restored.id, total: snapshot.entries.length,
      ...(!cleaned ? { cleanupPending: true } : {}) }
  }
  // A crash after vault persistence may leave the exact ciphertext at the reserved
  // id. Reusing it is safe; any different ciphertext remains untouched.
  if (existingMemo !== null && !memoMatches) return { ok: false, restoredId: null, total: snapshot.entries.length }
  try {
    if (localStorage.getItem(JOURNAL_TRASH_STORAGE_KEY) !== prepared.raw) {
      return { ok: false, restoredId: null, total: snapshot.entries.length }
    }
  } catch { return { ok: false, restoredId: null, total: snapshot.entries.length } }
  const ownership = reserveJournalOwnership([restored.id], owner)
  if (!ownership.ok) return { ok: false, restoredId: null, total: snapshot.entries.length }
  const next = [...snapshot.entries, restored]
  const ok = taken.privateMemo === undefined
    ? writeJournalEntries(localStorage, next, snapshot.raw)
    : restorePrivateMemoRecordWithJournalShell(
      localStorage,
      next,
      taken.entry.id,
      restored.id,
      taken.privateMemo,
      snapshot.raw,
    )
  if (!ok) {
    rollbackJournalOwnership(ownership)
    // The original trash item, its ciphertext and reserved id are still present.
    return { ok: false, restoredId: null, total: next.length - 1 }
  }
  const cleaned = permanentlyEraseJournalOriginals(localStorage, [taken])
  announceLocalJournalChange()
  return { ok: true, restoredId: restored.id, total: next.length, ...(!cleaned ? { cleanupPending: true } : {}) }
}

export function exportEntriesJSON(options: JournalExportOptions = {}): string {
  const localSnapshot = loadJournalEntriesSnapshot()
  if (localSnapshot.readStatus !== "complete"
    || localSnapshot.entries.some((entry) => journalOwner(entry.id) === undefined)
    || (accountJournalPreviewEnabled() && activeLocalAccount() !== null && !accountJournalBackupReady())) {
    throw new Error("JOURNAL_BACKUP_NOT_READY")
  }
  if (options.includeRawMemos === true) {
    const entries = entriesForOwnerFullBackup()
    const decorations = loadDecorationStateForFullBackup()
    const accountCalendar = accountDecorationsEnabled() && !!activeLocalAccount()
    const calendarUnsupported = accountCalendar && accountCalendarDecorationStatus() === "UNSUPPORTED"
    if (!calendarUnsupported && accountCalendar && !["READY", "EMPTY"].includes(accountCalendarDecorationStatus())) {
      throw new Error("CALENDAR_BACKUP_NOT_READY")
    }
    const localCalendarStatus = accountCalendar ? null : calendarDecorationReadStatus()
    if (localCalendarStatus !== null && !["READY", "EMPTY"].includes(localCalendarStatus)) throw new Error("CALENDAR_BACKUP_NOT_READY")
    const rawCalendar = readCalendarDecorationStateSerialized()
    // A failed read must not masquerade as a genuinely absent local calendar.
    if (localCalendarStatus === "READY" && rawCalendar === null) throw new Error("CALENDAR_BACKUP_NOT_READY")
    const calendar = calendarUnsupported ? undefined : rawCalendar === null ? createEmptyCalendarDecorationState() : (() => {
      try {
        const parsed = calendarDecorationStateSchema.safeParse(JSON.parse(rawCalendar))
        if (parsed.success) return parsed.data
      } catch { /* Keep the unknown original; never export a replacement as its contents. */ }
      throw new Error("CALENDAR_BACKUP_NOT_READY")
    })()
    // Keep device-only storage corruption and any last-moment account projection
    // change from producing a v5 file that the restore boundary must reject.
    if (calendar !== undefined && !calendarDecorationsOwnedBy(calendar, decorations)) {
      throw new Error("CALENDAR_BACKUP_NOT_READY")
    }
    return stringifyBackupJsonForExport({
      app: "TRAINORACLE",
      format: entries.some(entry => entry.kind === "post-session" && (entry.fileObservation?.detail !== undefined || entry.fileObservation?.format === "fit")) ? "trainoracle.journal.full-backup.v7"
        : entries.some(entry => entry.bodyPartMetadata !== undefined) ? "trainoracle.journal.full-backup.v6"
        : calendarUnsupported ? "trainoracle.journal.full-backup.v4" : "trainoracle.journal.full-backup.v5",
      exportMode: "OWNER_FULL_BACKUP",
      exportedAt: new Date().toISOString(),
      entries,
      decorations,
      ...(calendar === undefined ? { excludedSections: ["calendarDecorations"] } : { calendarDecorations: calendar }),
    })
  }

  const entries: SafeJournalEntry[] = []
  for (const entry of loadEntries()) {
    const projected = toExportJournalEntry(entry)
    if (projected !== null) entries.push(projected)
  }
  return stringifyBackupJsonForExport({
    app: "TRAINORACLE",
    format: "trainoracle.journal.v1",
    exportedAt: new Date().toISOString(),
    entries,
  })
}

function entriesForOwnerFullBackup(): JournalEntry[] {
  const recoveryCode = loadSessionRecoveryCode()
  const entries = loadEntries()
  return entries.map((entry) => {
    const online = readAccountJournalPrivateEntry(entry.id)
    if (online !== null) return online
    if (recoveryCode === null) {
      if (isPrivateMemoEntry(entry)) throw new PrivateMemoUnlockRequiredError()
      return entry
    }
    const cached = privateMemoCache.get(entry.id)
    if (isPrivateMemoEntry(entry) && (cached === undefined || cached.recoveryCode !== recoveryCode)) {
      throw new PrivateMemoUnlockRequiredError()
    }
    if (cached === undefined || cached.recoveryCode !== recoveryCode) return entry
    return restorePrivateMemoShell(entry, cached.memo)
  })
}

export type SafeExportSummary = {
  /** 이 기기에 있는 일지 전체 개수 */
  readonly total: number
  /** 안전 백업 파일에 들어가는 개수 */
  readonly included: number
  /** 안전 백업에서 빠지는 개수 — 수치 없이 메모만 쓴 일지 */
  readonly skipped: number
}

/**
 * 안전 백업에 무엇이 들어가고 무엇이 빠지는지 미리 센다.
 *
 * 왜 필요한가 (실제 결함 F-3):
 *  안전 백업은 메모 원문을 제외한다. 그래서 **수치를 하나도 안 쓰고 메모만 남긴
 *  일지는 남을 내용이 없어 파일에서 통째로 빠진다**(`toExportJournalEntry`가
 *  null을 돌려준다). 그런데 화면에는 아무 말도 없었다. 사용자는 "내 일지
 *  데이터 내려받기"를 누르고 전부 받았다고 믿는데, 실제로는 일부가 없다.
 *  나중에 이 파일로 복원하면 그 일지들은 돌아오지 않는다 — 조용한 데이터 손실.
 *
 *  고치는 방향은 두 갈래였다: (가) 메모만 있는 일지도 안전 파일에 넣기,
 *  (나) 빠진 개수를 알려주기. (가)는 안전 백업의 약속("메모 원문 제외")을
 *  깨므로 택하지 않았다 — 메모만 있는 일지는 메모를 빼면 빈 껍데기라 넣을
 *  내용 자체가 없다. 소유자 결정은 (나) **안내**다. 빠진다는 사실을 말하고,
 *  전부 받는 방법(메모 포함 파일)을 같은 자리에서 안내한다.
 */
export function safeExportSummary(): SafeExportSummary {
  const entries = loadEntries()
  let included = 0
  for (const entry of entries) {
    if (toExportJournalEntry(entry) !== null) included += 1
  }
  return { total: entries.length, included, skipped: entries.length - included }
}

export type AnalysisExclusionSummary = {
  /** 이 기기에 있는 일지 전체 개수 */
  readonly total: number
  /** 적은 수치가 추이·분석에 실제로 반영되는 일지 개수 */
  readonly included: number
  /**
   * 수치를 적었는데 **가져온 값(DERIVED)이라서** 분석에서 빠진 일지 개수.
   * 원인이 분명하므로 화면에서 이유까지 말해 줄 수 있다.
   */
  readonly excludedImported: number
  /**
   * 수치를 적었는데 **출처 정보가 없어서** 분석에서 빠진 일지 개수.
   *
   * 왜 따로 세는가: `isEligibleForAnalysis`는 출처 맵이 아예 없으면 false를
   * 돌려준다. 그래서 출처 기록이 도입되기 **전에 저장된 일지**와, 출처가 빠진
   * 백업 파일로 복원한 일지도 분석에서 빠진다. 원인이 가져오기와 전혀 다르므로
   * "가져온 기록이라서 빠졌어요"라고 뭉쳐 말하면 **거짓 설명**이 된다.
   * 사용자가 할 수 있는 조치도 다르다(가져온 값은 직접 다시 적어야 하고,
   * 이쪽은 앱이 해결해야 할 몫이다).
   */
  readonly excludedNoProvenance: number
}

/**
 * 추이 화면에서 무엇이 반영되고 무엇이 빠지는지 센다 (Q1 안내용).
 *
 * 계산은 이미 옳다 — 가져온 값은 `loadAnalysisEntries()` 경로에서 제외된다.
 * 이 함수는 **빠진다는 사실을 화면이 말할 수 있게** 개수를 제공할 뿐이며,
 * 어떤 수치도 분석에 새로 넣지 않는다.
 */
export function analysisExclusionSummary(
  entries: readonly JournalEntry[] = loadEntries(),
  confirmed: readonly FileAnalysisEntry[] = readCurrentConfirmedAccountJournalProjection(),
  asOfDate?: string,
): AnalysisExclusionSummary {
  const dates = confirmed.map(entry => entry.date).sort()
  const fileReport = buildFileAnalysisReport(confirmed, {
    startDate: dates[0] ?? asOfDate ?? todayISO(), endDate: dates.at(-1) ?? asOfDate ?? todayISO(), sourceContext: "ACCOUNT_CONFIRMED",
  })
  const includedFileIds = new Set(fileReport.observations.map(item => item.journalEntryId))
  let included = 0
  let excludedImported = 0
  let excludedNoProvenance = 0
  for (const entry of entries) {
    if (toAnalysisJournalEntry(entry) !== null || includedFileIds.has(entry.id)) included += 1
    if (includedFileIds.has(entry.id)) continue
    if (!hasValueExcludedFromAnalysis(entry)) continue
    // 원인을 뭉치지 않는다. 가져온 필드가 하나라도 있으면 가져오기가 원인이고,
    // 출처 맵 자체가 없으면 구버전·복원이 원인이다.
    if (hasImportedField(entry.fieldProvenance)) excludedImported += 1
    else if (entry.fieldProvenance === undefined) excludedNoProvenance += 1
  }
  return { total: entries.length, included, excludedImported, excludedNoProvenance }
}

export function recentEntries(limit = 10): JournalEntry[] {
  return loadEntries()
    .slice()
    .sort((left, right) => (left.savedAt < right.savedAt ? 1 : -1))
    .slice(0, limit)
}

export function localOnlyCount(): number {
  return loadEntries().filter((entry) => entry.syncState === "local").length
}

function isNewerSavedAt(previousSavedAt: string, nextSavedAt: string): boolean {
  const previousTime = Date.parse(previousSavedAt)
  const nextTime = Date.parse(nextSavedAt)
  return Number.isFinite(nextTime) && (!Number.isFinite(previousTime) || nextTime > previousTime)
}

export function newEntryId(): string {
  try {
    return crypto.randomUUID()
  } catch {
    return `e_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`
  }
}

export function todayISO(date: Date = new Date()): string {
  const padded = (value: number) => String(value).padStart(2, "0")
  return `${date.getFullYear()}-${padded(date.getMonth() + 1)}-${padded(date.getDate())}`
}

export { nextJournalSavedAt, updateEntry, updateEntryPreservingMemo } from "./journal-update"
export type { UpdateEntryResult } from "./journal-update"

export const LOCAL_SAVE_NOTICE = "이 기기에 저장됐어요"
export const SYNC_UPSELL_NOTICE = "온라인 보관·기기 이동은 계정 연동 후에 할 수 있어요"
