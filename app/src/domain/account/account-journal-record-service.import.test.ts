import { webcrypto } from "node:crypto"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import type { AccountJournalDraftView } from "./account-journal-draft-buffer"
import type { AccountJournalRecord } from "./account-journal-record-schema"
import { pinStorageOperationRevision, rememberStorageConsentRevision } from "./storage-consent-revision"
import { setActiveLocalAccount } from "./local-journal-ownership"
import { corosEntry } from "../import/coros-journal"
import * as service from "./account-journal-record-service"

const mocks = vi.hoisted(() => ({
  send: vi.fn(), create: vi.fn(), paused: false,
}))
vi.mock("../import/account-import", () => ({}))
vi.mock("./account-journal-api", () => ({
  accountJournalPreviewEnabled: () => true, requestAccountDocument: mocks.send,
  checkAccountJournalBodyPartSupport: async () => true,
}))
vi.mock("./storage-consent", () => ({ isAccountStoragePaused: () => mocks.paused }))
vi.mock("./account-journal-draft-buffer", () => ({ createAccountDocumentBuffer: mocks.create }))

const owner = "11111111-1111-4111-8111-111111111111"
const other = "22222222-2222-4222-8222-222222222222"
type View = AccountJournalDraftView<AccountJournalRecord>
let view: View | null
const read = vi.fn(async (user: string, id: string) =>
  view?.ownerId === user && view.documentId === id ? structuredClone(view) : null)
const saveDraft = vi.fn(async (ownerId: string, documentId: string, draft: AccountJournalRecord) => {
  view = { ownerId, documentId, draft, serverRevision: 0, localSequence: 1, acknowledgedSequence: 0,
    state: "LOCAL_CHANGES", pending: null, blocked: null, remoteDraft: null }
})
const queue = vi.fn(async (user: string, _id: string, operationId: string) => {
  pinStorageOperationRevision(user, operationId)
  view!.state = "PENDING"
  view!.pending = { operationId, expectedRevision: 0, sequence: 1, draft: structuredClone(view!.draft) }
})
beforeEach(async () => {
  vi.stubGlobal("crypto", webcrypto)
  vi.stubGlobal("navigator", {})
  view = null
  mocks.paused = false
  setActiveLocalAccount(owner)
  rememberStorageConsentRevision(owner, 7)
  mocks.create.mockReturnValue({ read, saveDraft, queue, list: async () => view ? [view] : [], close() {} })
  mocks.send.mockImplementation(async (_owner, request) => request.action === "list"
    ? { ok: true, data: { kind: "list", documents: [] } } : { ok: false, code: "UNAVAILABLE" })
  expect(await service.refreshAccountJournalRecordsForImport()).toBe(true)
})
afterEach(() => {
  vi.unstubAllGlobals()
  service.disposeAccountJournalRecords()
  setActiveLocalAccount(null)
  localStorage.clear()
})

async function pendingDevice() {
  const id = await service.accountJournalDocumentId(owner, "coros:v1:synthetic")
  const entry = corosEntry({ id: "synthetic", sport: "달리기", startedAt: "2026-01-01T10:00:00Z", distanceM: 1234 }, id)!
  const base = { revision: 0, contentFingerprint: null }
  expect(await service.persistAccountJournalRecord(entry, undefined, undefined, base)).toEqual({ ok: true, storage: "PENDING" })
  return { retry: { ...entry, savedAt: "2026-01-03T10:00:00.000Z" }, base }
}

it("recognizes a pending device creation without weakening ordinary save or replaying it", async () => {
  const { retry, base } = await pendingDevice()
  expect(await service.persistAccountJournalRecord(retry, undefined, undefined, base)).toEqual({ ok: false, storage: "FAILED" })
  expect(await service.refreshAccountJournalRecordsForImport()).toBe(true)
  const snapshot = structuredClone(view)
  const write = vi.spyOn(Storage.prototype, "setItem")
  mocks.send.mockClear()
  expect(await service.accountJournalImportStatus(owner, retry)).toBe("PENDING")
  expect(await service.accountJournalImportStatus(owner, { ...retry, syncState: "synced" })).toBe("PENDING")
  expect(await service.accountJournalImportStatus(owner, { ...retry, id: crypto.randomUUID() })).toBe("NONE")
  expect(view).toEqual(snapshot)
  expect(saveDraft).toHaveBeenCalledTimes(1)
  expect(queue).toHaveBeenCalledTimes(1)
  expect(write).not.toHaveBeenCalled()
  expect(mocks.send).not.toHaveBeenCalled()
})

it("holds changed content, later edits, refused operations, tombstones and conflicts", async () => {
  const { retry } = await pendingDevice()
  const original = structuredClone(view!)
  const status = () => service.accountJournalImportStatus(owner, retry)
  expect(await service.accountJournalImportStatus(owner, { ...retry, distanceKm: "2" })).toBe("CONFLICT")
  expect(await service.accountJournalImportStatus(owner, { ...retry, memo: "changed" })).toBe("CONFLICT")
  view!.pending!.draft = { ...view!.pending!.draft, entry: { ...retry, durationMin: "1" } }
  expect(await status()).toBe("CONFLICT")
  for (const patch of [
    { localSequence: 2 }, { serverRevision: 1 }, { remoteDeleted: true }, { resolvedDeletion: 2 },
    { state: "CONFLICT" }, { state: "LOCAL_CHANGES", pending: null },
    { pending: { ...original.pending!, expectedRevision: 1 } },
    { pending: { ...original.pending!, rejection: "UPGRADE_REQUIRED" } },
    { pending: { ...original.pending!, writePurpose: "MIGRATION" } },
  ] satisfies Partial<View>[]) {
    view = { ...original, ...patch }
    expect(await status()).toBe("CONFLICT")
  }
  view = { ...original, state: "DRAFT_ACKNOWLEDGED", pending: null, serverRevision: 1, acknowledgedSequence: 1 }
  expect(await status()).toBe("NONE")
})

it("fails closed on stale pins, paused storage, unreadable buffers and scope changes during read", async () => {
  const { retry } = await pendingDevice()
  const status = () => service.accountJournalImportStatus(owner, retry)
  read.mockClear()
  expect(await service.accountJournalImportStatus(other, retry)).toBe("UNAVAILABLE")
  mocks.paused = true
  expect(await status()).toBe("UNAVAILABLE")
  expect(read).not.toHaveBeenCalled()
  mocks.paused = false
  read.mockRejectedValueOnce(new Error("unreadable"))
  expect(await status()).toBe("UNAVAILABLE")
  rememberStorageConsentRevision(owner, 8)
  expect(await status()).toBe("UNAVAILABLE")
  rememberStorageConsentRevision(owner, 7)
  read.mockImplementationOnce(async () => {
    setActiveLocalAccount(other)
    setActiveLocalAccount(owner)
    return view
  })
  expect(await status()).toBe("UNAVAILABLE")
})
