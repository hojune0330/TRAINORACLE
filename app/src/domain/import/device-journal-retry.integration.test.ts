import { webcrypto } from "node:crypto"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import type { AccountJournalRequest } from "../account/account-journal-api"
import { accountJournalRecordSchema, type AccountJournalRecord } from "../account/account-journal-record-schema"
import { accountJournalDocumentId, disposeAccountJournalRecords, hydrateAccountJournalRecords } from "../account/account-journal-record-service"
import { readCurrentConfirmedAccountJournalProjection } from "../account/account-journal-projection"
import { collectionMemoryStore, COLLECTION_OWNER as owner } from "../account/account-plan-collection.test-support"
import { setActiveLocalAccount } from "../account/local-journal-ownership"
import { currentStorageConsentRevision, pinStorageOperationRevision, rememberStorageConsentRevision } from "../account/storage-consent-revision"
import { STORAGE_CONSENT_VERSION, isAccountStoragePaused, loadAccountStorageConsent } from "../account/storage-consent"
import { checkDeviceRows, saveDeviceRows, type DeviceRow } from "./coros-journal"

const ports = vi.hoisted(() => ({ send: vi.fn(), create: vi.fn(), rpc: vi.fn() }))
vi.mock("../account/supabase-client", () => ({ supabase: async () => ({
  rpc: ports.rpc,
  auth: { getSession: async () => ({ data: { session: { user: { id: owner }, access_token: "synthetic-session" } } }) },
  functions: { invoke: ports.send },
}) }))
vi.mock("../account/account-journal-gateway-transport", () => ({
  accountJournalGatewayUrl: () => null, accountJournalTransportIdentity: () => "synthetic",
}))
vi.mock("../account/account-journal-draft-buffer", async original => ({
  ...await original<typeof import("../account/account-journal-draft-buffer")>(), createAccountDocumentBuffer: ports.create,
}))

function granted() {
  return { error: null, data: { userId: owner, purposeVersion: STORAGE_CONSENT_VERSION, revision: 7,
    operationsReady: true, healthStorage: true, journalTextStorage: true, decidedAt: first,
    liveErasedAt: null, backupStatus: null } }
}

const row: DeviceRow = { id: "synthetic", sport: "달리기", startedAt: "2026-01-01T10:00:00Z", distanceM: 1234 }
const live = () => true
const first = "2026-01-02T10:00:00.000Z"
const later = "2026-01-03T10:00:00.000Z"
const pending = { pending: 1, receipts: [], reasons: { failed: 0, conflict: 0, unconfirmed: 0 } }

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>(done => { resolve = done })
  return { promise, resolve }
}

function fixture(onList?: () => Promise<void>) {
  const { buffer } = collectionMemoryStore<AccountJournalRecord>()
  // The generic memory buffer lacks the consent pin written by the IndexedDB queue.
  const queue = buffer.queue
  buffer.queue = vi.fn(async (user: string, id: string, operation: string) => {
    pinStorageOperationRevision(user, operation)
    await queue(user, id, operation)
  })
  ports.create.mockReturnValue(buffer)
  const documents = new Map<string, { documentId: string; revision: number; document: AccountJournalRecord }>()
  const started = deferred<void>()
  const response = deferred<boolean>()
  const save = vi.fn(async (request: Extract<AccountJournalRequest<AccountJournalRecord>, { action: "save" }>) => {
    const { documentId, operationId, expectedRevision } = request
    const document = accountJournalRecordSchema.parse(request.document)
    started.resolve()
    if (!documents.has(documentId) && !await response.promise) return { data: null, error: new Error("Unavailable") }
    if (expectedRevision !== 0) throw Error("Unexpected revision")
    if (!documents.has(documentId)) documents.set(documentId, { documentId, revision: 1, document: structuredClone(document) })
    return { error: null, data: { kind: "saved", documentId, operationId, revision: 1 } }
  })
  ports.send.mockImplementation(async (name: string, { body: request }: { body: AccountJournalRequest<AccountJournalRecord> }) => {
    if (name !== "account-journal") throw Error("Unexpected service")
    if (request.action === "journalBodyPartSupport") return { error: null, data: { kind: "journal-body-part-support", version: 1 } }
    if (request.action === "list") {
      await onList?.()
      return { error: null, data: { kind: "list", documents: structuredClone([...documents.values()]), nextCursor: null } }
    }
    if (request.action === "save") return save(request)
    throw Error("Unexpected request")
  })
  return { buffer, documents, started: started.promise, respond: response.resolve, save }
}

beforeEach(async () => {
  ports.rpc.mockReset().mockImplementation(async name => {
    if (name !== "get_account_storage_consent") throw Error("Unexpected RPC")
    return granted()
  })
  vi.stubEnv("VITE_FEATURE_ACCOUNT_JOURNAL", "true")
  vi.stubEnv("VITE_KILL_ACCOUNT_JOURNAL", "false")
  vi.stubGlobal("crypto", webcrypto)
  vi.stubGlobal("navigator", {})
  vi.stubGlobal("fetch", vi.fn(() => { throw Error("Network forbidden") }))
  vi.useFakeTimers({ toFake: ["Date"] })
  vi.setSystemTime(new Date(first))
  setActiveLocalAccount(owner)
  expect((await loadAccountStorageConsent(owner)).ok).toBe(true)
  ports.rpc.mockClear()
})
afterEach(() => {
  disposeAccountJournalRecords()
  setActiveLocalAccount(null)
  localStorage.clear()
  vi.useRealTimers()
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

it.each(["COROS", "HEALTHKIT", "HEALTH_CONNECT"] as const)(
  "%s keeps one pending write across retries and reopens one synced entry", async source => {
    const { buffer, documents, started, respond, save } = fixture()
    const submit = () => saveDeviceRows(source, owner, 7, [row], live)
    const check = () => checkDeviceRows(source, owner, 7, [row], live)
    let settled = false
    const result = submit().finally(() => { settled = true })
    await Promise.race([started, result])
    expect(save).toHaveBeenCalledTimes(1)
    expect(settled).toBe(false)
    expect(readCurrentConfirmedAccountJournalProjection()).toEqual([])
    respond(false)
    expect(await result).toMatchObject(pending)
    const snapshot = await buffer.list(owner)
    expect(snapshot).toMatchObject([{ state: "PENDING", draft: { entry: { savedAt: first } } }])
    const original = structuredClone(save.mock.calls[0]![0])
    const { documentId, document } = original
    vi.setSystemTime(new Date(later))
    expect(await submit()).toMatchObject(pending)
    const write = vi.spyOn(Storage.prototype, "setItem")
    for (let i = 0; i < 3; i++) expect(await check()).toMatchObject(pending)
    expect(write).not.toHaveBeenCalled()
    expect(await buffer.list(owner)).toEqual(snapshot)
    expect(buffer.ack).not.toHaveBeenCalled()
    expect(save).toHaveBeenCalledTimes(1)

    // The remote commit becomes visible before normal sync recovers its lost receipt.
    documents.set(documentId, { documentId, revision: 1, document: structuredClone(document) })
    const receipt = { pending: 0, receipts: [{ id: document.entry.id, date: document.entry.date }] }
    expect(await check()).toMatchObject(receipt)
    expect(await buffer.list(owner)).toEqual(snapshot)
    expect(save).toHaveBeenCalledTimes(1)
    expect(await hydrateAccountJournalRecords()).toBe(true)
    expect(save.mock.calls[1]![0]).toEqual(original)
    expect(await buffer.list(owner)).toMatchObject([{ state: "DRAFT_ACKNOWLEDGED", pending: null }])
    disposeAccountJournalRecords()
    expect(await hydrateAccountJournalRecords()).toBe(true)
    expect(await submit()).toMatchObject(receipt)
    expect(readCurrentConfirmedAccountJournalProjection()).toMatchObject([
      { id: document.entry.id, savedAt: first, distanceKm: "1.234", syncState: "synced" },
    ])
    expect(documents.size).toBe(1)
    expect(buffer.saveDraft).toHaveBeenCalledTimes(1)
    expect(buffer.queue).toHaveBeenCalledTimes(1)
    expect(save).toHaveBeenCalledTimes(2)
  })

it("rejects stale consent on both retry and status without sending another request", async () => {
  const { respond, buffer } = fixture()
  respond(false)
  const submit = () => saveDeviceRows("HEALTH_CONNECT", owner, 7, [row], live)
  expect(await submit()).toMatchObject(pending)
  const before = await buffer.list(owner)
  rememberStorageConsentRevision(owner, 8)
  ports.send.mockClear()
  expect(await submit()).toBeNull()
  expect(await checkDeviceRows("HEALTH_CONNECT", owner, 7, [row], live)).toBeNull()
  expect(ports.send).not.toHaveBeenCalled()
  expect(await buffer.list(owner)).toEqual(before)
})

it.each(["account", "consent"])("discards a late save result after a %s change", async boundary => {
  const { started, respond, save } = fixture()
  const result = saveDeviceRows("HEALTHKIT", owner, 7, [row], live)
  await Promise.race([started, result])
  expect(save).toHaveBeenCalledTimes(1)
  if (boundary === "account") {
    setActiveLocalAccount("22222222-2222-4222-8222-222222222222")
    setActiveLocalAccount(owner)
  } else rememberStorageConsentRevision(owner, 8)
  respond(true)
  expect(await result).toBeNull()
  expect(readCurrentConfirmedAccountJournalProjection()).toEqual([])
})

it("rechecks consent after an offline lookup without reselecting the workout", async () => {
  const { respond, save } = fixture()
  respond(true)
  const submit = () => saveDeviceRows("HEALTH_CONNECT", owner, 7, [row], live)
  ports.rpc.mockRejectedValueOnce(Error("Offline"))
  const offline = await submit()
  expect(isAccountStoragePaused(owner)).toBe(true)
  expect(save).not.toHaveBeenCalled()
  const online = await submit()
  expect(offline).toMatchObject({ notStarted: true })
  expect(online?.receipts).toHaveLength(1)
  expect(ports.rpc).toHaveBeenCalledTimes(2)
  expect(save).toHaveBeenCalledTimes(1)
})

it("does not start the batch when the last workout's local queue cannot be read", async () => {
  const { buffer, respond, save, documents } = fixture()
  respond(true)
  const other = { ...row, id: "second", distanceM: 3456 }
  const id = await accountJournalDocumentId(owner, "coros:v1:" + other.id)
  const documentId = await accountJournalDocumentId(owner, id)
  const read = buffer.read
  let offline = true
  buffer.read = vi.fn(async (user, doc) => {
    if (doc === documentId && offline) throw Error("Queue unavailable")
    return read(user, doc)
  })
  const submit = () => saveDeviceRows("COROS", owner, 7, [row, other], live)
  const interrupted = await submit()
  expect(save).not.toHaveBeenCalled()
  expect(buffer.queue).not.toHaveBeenCalled()
  expect(interrupted).toMatchObject({ notStarted: true, receipts: [] })
  offline = false
  expect((await submit())?.receipts).toHaveLength(2)
  expect(save).toHaveBeenCalledTimes(2)
  expect(documents.size).toBe(2)
})

it("does not publish records from a list response that crossed a consent change", async () => {
  const arrived = deferred<void>(), resume = deferred<void>()
  let delay = false
  const { respond, save } = fixture(async () => {
    if (delay) { arrived.resolve(); await resume.promise }
  })
  respond(true)
  expect((await saveDeviceRows("HEALTHKIT", owner, 7, [row], live))?.receipts).toHaveLength(1)
  disposeAccountJournalRecords()
  ports.create.mockReturnValue(collectionMemoryStore<AccountJournalRecord>().buffer)
  delay = true
  const result = checkDeviceRows("HEALTHKIT", owner, 7, [row], live)
  await Promise.race([arrived.promise, result])
  rememberStorageConsentRevision(owner, 8)
  resume.resolve()
  expect(await result).toBeNull()
  expect(readCurrentConfirmedAccountJournalProjection()).toEqual([])
  expect(save).toHaveBeenCalledTimes(1)
})

it("does not let an old consent read restore a previous revision", async () => {
  const { respond, save } = fixture()
  respond(true)
  const arrived = deferred<void>(), resume = deferred<void>()
  ports.rpc.mockImplementationOnce(async () => { arrived.resolve(); await resume.promise; return granted() })
  const result = saveDeviceRows("HEALTHKIT", owner, 7, [row], live)
  await Promise.race([arrived.promise, result])
  rememberStorageConsentRevision(owner, 8)
  resume.resolve()
  expect(await result).toBeNull()
  expect(currentStorageConsentRevision(owner)).toBe(8)
  expect(save).not.toHaveBeenCalled()
})
