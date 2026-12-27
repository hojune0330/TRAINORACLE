import { initializeCanonicalJournalFixture } from "../../test/canonical-journal-fixture"
import { webcrypto } from "node:crypto"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { createClient, type Session, type SupabaseClient } from "@supabase/supabase-js"
import { createAccountPlanCollectionClient } from "./account-plan-collection-api"
import { createConsentCheckedFetch, LOCAL_COLLECTION_SEND_GUARD_HEADER } from "./consent-checked-fetch"
import { TODAY } from "../prescription-quality-matrix.test-fixtures"
import { accountPlanPacketFixture } from "./account-plan.test-fixtures"
import { accountPlanEntry, accountPlanFingerprint, emptyAccountPlanDocument, materializeAccountPlan } from "./account-plan-document-schema"
import { joinAccountPlanCollection, type AccountPlanSnapshotPart, type AccountPlanProgressPart } from "./account-plan-collection-schema"
import { createAccountPlanCollectionService, type AccountPlanCollectionServiceInput } from "./account-plan-collection-service"
import { COLLECTION_OWNER, collectionMemoryBuffers, collectionServer } from "./account-plan-collection.test-support"
import { forgetStorageConsentRevision, rememberStorageConsentRevision } from "./storage-consent-revision"

beforeEach(async () => { vi.stubGlobal("crypto", webcrypto); localStorage.clear(); await initializeCanonicalJournalFixture(); vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(new Date(TODAY.getTime() + 120_000)) })
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks() })
const tick = async () => { await new Promise<void>(resolve => setTimeout(resolve, 0)) }
async function fixture(count = 3, version: 3 | 4 | 5 | 6 = 3) {
  const doc = emptyAccountPlanDocument()
  for (let i = 0; i < count; i++) {
    localStorage.clear(); await initializeCanonicalJournalFixture();
    const entry = accountPlanEntry(accountPlanPacketFixture(version, new Date(TODAY.getTime() + i * 1000)))
    if (i < count - 1) entry.archivedAt = new Date().toISOString()
    doc.data.plans.push(entry)
  }
  doc.data.currentPlanId = doc.data.plans.at(-1)?.planId ?? null
  return doc
}
function setup(server = collectionServer(), extra: Partial<AccountPlanCollectionServiceInput> = {}, stores = collectionMemoryBuffers()) {
  const service = createAccountPlanCollectionService({ runExclusive: async run => run(), ownerId: COLLECTION_OWNER, isCurrent: () => true,
    client: server.client, buffers: stores.dependencies, legacyBuffer: stores.legacy.buffer, yieldTask: tick, ...extra })
  return { service, server, stores }
}
it("reopens unavailable storage on retry without sending a write or assuming an empty account", async () => {
  vi.stubGlobal("indexedDB", undefined)
  const { service, server } = setup(undefined, { legacyBuffer: undefined })
  const read = vi.spyOn(server.client, "readIndex")
  expect(await service.hydrate()).toBe(false)
  expect(service.snapshot()).toMatchObject({ storageUnavailable: true, document: null })
  expect(read).not.toHaveBeenCalled()
  const open = vi.fn(() => { throw new Error("Draft database blocked") })
  vi.stubGlobal("indexedDB", { open })
  expect(await service.hydrate()).toBe(false)
  expect(open).toHaveBeenCalledTimes(1)
  expect(server.commits).toHaveLength(0)
  service.close()
})
const select = (packet = accountPlanPacketFixture(3)) => ({ kind: "SELECT" as const, packet,
  confirmsSelection: true as const, freshReview: () => true })

it.each(["service-yield", "buffer-read", "preparation-before-write", "before-external-commit"] as const)(
  "preserves the current plan when an archive review expires at %s", async phase => {
    const document = (await fixture(1))
    let reviewCurrent = true, invalidate = true, archiving = false
    const { service, server, stores } = setup(collectionServer(document), { yieldTask: async () => {
      if (phase === "service-yield" && archiving && invalidate) { reviewCurrent = false; invalidate = false }
    } })
    const read = vi.mocked(stores.manifests.buffer.read).getMockImplementation()!
    vi.mocked(stores.manifests.buffer.read).mockImplementation(async (...args) => {
      if (phase === "buffer-read" && archiving && invalidate) { reviewCurrent = false; invalidate = false }
      return read(...args)
    })
    const prepare = vi.mocked(stores.preparations.buffer.save).getMockImplementation()!
    vi.mocked(stores.preparations.buffer.save).mockImplementation(async (input, current, acceptsIntent) => {
      if (phase === "preparation-before-write" && invalidate) { reviewCurrent = false; invalidate = false }
      return prepare(input, current, acceptsIntent)
    })
    const readRemote = vi.mocked(server.client.readPart).getMockImplementation()!
    vi.mocked(server.client.readPart).mockImplementation(async (...args) => {
      const part = await readRemote(...args)
      if (phase === "before-external-commit" && archiving && args[1] === "PLAN_PROGRESS" && invalidate) {
        reviewCurrent = false; invalidate = false
      }
      return part
    })
    expect(await service.hydrate()).toBe(true)
    expect(await service.loadHistory()).toBe(true)
    const confirmed = service.snapshot().confirmedDocument
    const writesBefore = { manifests: structuredClone(stores.manifests.writes), parts: structuredClone(stores.parts.writes) }
    archiving = true
    const result = await service.mutate({ kind: "ARCHIVE", planId: document.data.currentPlanId!,
      freshReview: () => reviewCurrent }, service.snapshot().fingerprint!)
    expect(invalidate).toBe(false)
    expect(result).toBe(phase === "preparation-before-write" ? "REVIEW_REQUIRED" : "STALE")
    expect(service.snapshot().confirmedDocument).toEqual(confirmed)
    expect(service.snapshot().currentPlan?.planId).toBe(document.data.currentPlanId)
    expect(server.index()?.currentPlanId).toBe(document.data.currentPlanId)
    expect(server.commits).toHaveLength(0)
    expect(stores.preparations.rows.size).toBe(0)
    if (phase === "before-external-commit") {
      const pending = structuredClone([...stores.manifests.rows.values()][0]!.pending)
      expect(pending?.draft.next.currentPlanId).toBeNull()
      const next = pending!.draft.next, parts = [...stores.parts.rows.values()].map(row => row.draft)
      const archived = joinAccountPlanCollection({ index: next,
        snapshots: parts.filter((part): part is AccountPlanSnapshotPart => part.kind === "PLAN_SNAPSHOT"
          && next.plans.some(ref => ref.snapshotId === part.id)),
        progress: parts.filter((part): part is AccountPlanProgressPart => part.kind === "PLAN_PROGRESS"
          && next.plans.some(ref => ref.progressId === part.id)) })
      expect(archived?.data.plans[0]?.archivedAt).toEqual(expect.any(String))
      expect(archived?.data.plans[0]?.snapshot).toEqual(document.data.plans[0]!.snapshot)
      expect(service.snapshot().status).toBe("PENDING")
      expect(stores.manifests.buffer.ack).not.toHaveBeenCalled()
      expect([...stores.manifests.rows.values()][0]!.pending).toEqual(pending)
    } else {
      expect(stores.manifests.writes).toEqual(writesBefore.manifests)
      expect(stores.parts.writes).toEqual(writesBefore.parts)
    }
    service.close()
  },
)

it("requires a fresh explicit archive review after reopen without replacing the durable operation", async () => {
  const document = (await fixture(1)), { service, server, stores } = setup(collectionServer(document))
  expect(await service.hydrate()).toBe(true)
  server.failStages(true)
  expect(await service.mutate({ kind: "ARCHIVE", planId: document.data.currentPlanId!, freshReview: () => true },
    service.snapshot().fingerprint!)).toBe("PENDING")
  const pending = structuredClone([...stores.manifests.rows.values()][0]!.pending)
  service.close(); server.failStages(false)
  const reopened = setup(server, {}, stores).service
  expect(await reopened.hydrate()).toBe(false)
  expect(await reopened.retry()).toBe("PENDING")
  expect(await reopened.retry(() => false)).toBe("PENDING")
  expect(server.commits).toHaveLength(0)
  expect(server.index()?.currentPlanId).toBe(document.data.currentPlanId)
  expect(reopened.snapshot().currentPlan?.planId).toBe(document.data.currentPlanId)
  expect([...stores.manifests.rows.values()][0]!.pending).toEqual(pending)
  expect(pending?.draft.operation?.archiveReviewRequired).toBe(true)
  expect(await reopened.retry(() => true)).toBe("ACCOUNT")
  expect(server.commits).toHaveLength(1)
  expect(server.commits[0]!.operationId).toBe(pending!.operationId)
  expect(server.commits[0]).not.toHaveProperty("archiveReviewRequired")
  expect(reopened.snapshot().currentPlan).toBeNull()
  reopened.close()
})

it("retains a reviewed archive when its explicit retry expires during the transport wait", async () => {
  const document = (await fixture(1)), { service, server, stores } = setup(collectionServer(document))
  expect(await service.hydrate()).toBe(true)
  server.failStages(true)
  expect(await service.mutate({ kind: "ARCHIVE", planId: document.data.currentPlanId!, freshReview: () => true },
    service.snapshot().fingerprint!)).toBe("PENDING")
  const pending = structuredClone([...stores.manifests.rows.values()][0]!.pending)
  service.close(); server.failStages(false)
  const reopened = setup(server, {}, stores).service
  expect(await reopened.hydrate()).toBe(false)
  let fresh = true, invalidate = true
  const commit = vi.mocked(server.client.commit).getMockImplementation()!
  vi.mocked(server.client.commit).mockImplementation(async (request, beforeSend) => {
    await tick()
    if (invalidate) { fresh = false; invalidate = false }
    if (beforeSend?.() === false) throw Error("STALE")
    return commit(request)
  })
  expect(await reopened.retry(() => fresh)).toBe("PENDING")
  expect(server.commits).toHaveLength(0)
  expect(server.index()?.currentPlanId).toBe(document.data.currentPlanId)
  expect(reopened.snapshot().currentPlan?.planId).toBe(document.data.currentPlanId)
  expect([...stores.manifests.rows.values()][0]!.pending).toEqual(pending)
  expect(stores.manifests.buffer.ack).not.toHaveBeenCalled()
  expect(await reopened.retry(() => false)).toBe("PENDING")
  expect(server.client.commit).toHaveBeenCalledTimes(1)
  fresh = true
  expect(await reopened.retry(() => fresh)).toBe("ACCOUNT")
  expect(server.commits).toHaveLength(1)
  expect(server.commits[0]!.operationId).toBe(pending!.operationId)
  expect(server.commits[0]).not.toHaveProperty("archiveReviewRequired")
  reopened.close()
})

it.each(["service-yield", "buffer-read", "preparation-before-write"] as const)(
  "declines a selection invalidated at %s before creating a durable pending operation", async phase => {
    const packet = accountPlanPacketFixture(3)
    let reviewed = false, reviewCurrent = true, invalidate = true
    const { service, server, stores } = setup(undefined, { yieldTask: async () => {
      if (phase === "service-yield" && reviewed && invalidate) { reviewCurrent = false; invalidate = false }
    } })
    const read = vi.mocked(stores.manifests.buffer.read).getMockImplementation()!
    vi.mocked(stores.manifests.buffer.read).mockImplementation(async (...args) => {
      if (phase === "buffer-read" && reviewed && invalidate) { reviewCurrent = false; invalidate = false }
      return read(...args)
    })
    const prepare = vi.mocked(stores.preparations.buffer.save).getMockImplementation()!
    vi.mocked(stores.preparations.buffer.save).mockImplementation(async (input, current, acceptsIntent) => {
      if (phase === "preparation-before-write" && invalidate) { reviewCurrent = false; invalidate = false }
      return prepare(input, current, acceptsIntent)
    })
    expect(await service.hydrate()).toBe(true)
    const result = await service.mutate({ ...select(packet), freshReview: () => { reviewed = true; return reviewCurrent } },
      service.snapshot().fingerprint!)
    expect(result).toBe("REVIEW_REQUIRED")
    expect(service.snapshot()).toMatchObject({ status: "EMPTY", currentPlan: null })
    expect(stores.preparations.rows.size).toBe(0)
    expect(stores.manifests.writes).toHaveLength(0)
    expect(stores.parts.writes).toHaveLength(0)
    expect(server.commits).toHaveLength(0)
    // A fresh explicit selection can proceed immediately; the stale review did not occupy the queue.
    reviewCurrent = true
    expect(await service.mutate(select(packet), service.snapshot().fingerprint!)).toBe("ACCOUNT")
    expect(server.commits).toHaveLength(1)
    service.close()
  },
)

it("preserves the exact durable operation when review changes after preparation commit before acknowledgement", async () => {
  const packet = accountPlanPacketFixture(3), { service, server, stores } = setup(undefined, { yieldTask: async () => {} })
  let reviewCurrent = true, operationId = ""
  const prepare = vi.mocked(stores.preparations.buffer.save).getMockImplementation()!
  vi.mocked(stores.preparations.buffer.save).mockImplementationOnce(async (input, current, acceptsIntent) => {
    await prepare(input, current, acceptsIntent)
    operationId = input.transfer.operationId
    reviewCurrent = false
    // The native preparation store rechecks its guard when the write transaction completes.
    if (!current()) throw Error("STALE")
  })
  expect(await service.hydrate()).toBe(true)
  expect(await service.mutate({ ...select(packet), freshReview: () => reviewCurrent }, service.snapshot().fingerprint!)).toBe("PENDING")
  const pending = structuredClone([...stores.manifests.rows.values()][0]!.pending)
  expect(pending?.operationId).toBe(operationId)
  expect(service.snapshot()).toMatchObject({ status: "PENDING", currentPlan: null })
  expect(server.commits).toHaveLength(0)
  expect(await service.retry()).toBe("PENDING")
  expect([...stores.manifests.rows.values()][0]!.pending).toEqual(pending)
  expect(await service.retry(() => true)).toBe("ACCOUNT")
  expect(server.commits).toHaveLength(1)
  expect(server.commits[0]!.operationId).toBe(operationId)
  service.close()
})

it.each(["missing", "rejected"])("production lock %s never falls back to uncoordinated client or storage work", async mode => {
  vi.stubGlobal("navigator", mode === "missing" ? {} : { locks: { request: vi.fn(async () => { throw Error("Denied") }) } })
  const { service, server, stores } = setup(undefined, { runExclusive: undefined })
  expect(await service.hydrate()).toBe(false)
  expect(service.snapshot()).toMatchObject({ status: "FAILED", browserSupported: false, confirmedDocument: null })
  expect(server.client.readIndex).not.toHaveBeenCalled()
  expect(stores.manifests.writes).toHaveLength(0)
  expect(stores.parts.writes).toHaveLength(0)
  expect(stores.preparations.rows.size).toBe(0)
})

it("hydrates exactly the current two parts out of 18 and exposes an explicit partial confirmed projection", async () => {
  const doc = (await fixture(18)), { service, server } = setup(collectionServer(doc))
  expect(await service.hydrate()).toBe(true)
  expect(server.client.readPart).toHaveBeenCalledTimes(2)
  expect(server.client.readLegacy).not.toHaveBeenCalled()
  expect(service.snapshot()).toMatchObject({ status: "READY", historyLoaded: false, totalPlans: 18,
    migrationRequired: false, capacity: { limit: 100, plans: 18, partByteLimit: 500_000 } })
  expect(service.snapshot().confirmedDocument?.data.plans).toEqual([doc.data.plans[17]])
  expect(service.snapshot().currentPlan).toMatchObject({ executionAuthority: "NONE", kind: "read_only" })
  const historyPlan = await service.loadPlan(doc.data.plans[0]!.planId)
  expect(historyPlan).toEqual(doc.data.plans[0])
  expect(service.snapshot().historyLoaded).toBe(false)
  expect(service.snapshot().document?.data.plans).toHaveLength(1)
})

it("an index without a current pointer never scans archived parts on hydrate", async () => {
  const doc = (await fixture()); doc.data.plans.at(-1)!.archivedAt = new Date().toISOString(); doc.data.currentPlanId = null
  const { service, server } = setup(collectionServer(doc))
  expect(await service.hydrate()).toBe(true)
  expect(server.client.readPart).not.toHaveBeenCalled()
  expect(service.snapshot()).toMatchObject({ status: "READY", historyLoaded: false, totalPlans: 3, currentPlan: null })
  expect(service.snapshot().confirmedDocument?.data.plans).toEqual([])
})

it("stores V2 only as collection history and never promotes it to the current plan", async () => {
  const { service, server } = setup()
  expect(await service.hydrate()).toBe(true)
  const packet = accountPlanPacketFixture(2)
  expect(await service.mutate({ kind: "SAVE_HISTORY", packet }, service.snapshot().fingerprint!)).toBe("ACCOUNT")
  expect(service.snapshot().currentPlan).toBeNull()
  expect(service.snapshot().document?.data.plans[0]?.archivedAt).not.toBeNull()
  expect(await service.loadHistory()).toBe(true)
  expect(service.snapshot().confirmedDocument?.data.plans[0]?.archivedAt).not.toBeNull()
  expect(await service.mutate({ kind: "SELECT", packet, confirmsSelection: true, freshReview: () => true },
    service.snapshot().fingerprint!)).toBe("REVIEW_REQUIRED")
  expect(server.index()?.currentPlanId).toBeNull()
})

it("repairs a previously stored non-current V2 entry into visible history", async () => {
  const packet = accountPlanPacketFixture(2), document = emptyAccountPlanDocument()
  document.data.plans.push(accountPlanEntry(packet))
  const { service, server } = setup(collectionServer(document))
  expect(await service.hydrate()).toBe(true)
  expect(service.snapshot().document?.data.plans[0]?.archivedAt == null).toBe(true)
  expect(await service.mutate({ kind: "SAVE_HISTORY", packet }, service.snapshot().fingerprint!)).toBe("ACCOUNT")
  expect(service.snapshot().document?.data.plans[0]?.archivedAt).toEqual(expect.any(String))
  expect(server.index()?.currentPlanId).toBeNull()
})

it("deduplicates history requests, yields per entry and keeps READY/current visible throughout", async () => {
  const doc = (await fixture()), states: ReturnType<ReturnType<typeof createAccountPlanCollectionService>["snapshot"]>[] = []
  const { service, server } = setup(collectionServer(doc), { changed: () => { states.push(service.snapshot()) } })
  await service.hydrate()
  const first = service.loadHistory(), second = service.loadHistory()
  expect(first).toBe(second)
  expect(await first).toBe(true)
  expect(server.client.readPart).toHaveBeenCalledTimes(6)
  expect(states.filter(s => s.historyStatus === "LOADING")).not.toHaveLength(0)
  for (const state of states.filter(s => s.historyStatus === "LOADING")) {
    expect(state.status).toBe("READY"); expect(state.currentPlan?.planId).toBe(doc.data.currentPlanId)
  }
  expect(service.snapshot().confirmedDocument).toEqual(doc)
  expect(service.snapshot().historyLoaded).toBe(true)
})

it("failed history reads preserve the confirmed current and are retryable without empty-history substitution", async () => {
  const doc = (await fixture()), { service, server } = setup(collectionServer(doc))
  await service.hydrate(); const before = service.snapshot().confirmedDocument
  const id = server.index()!.plans[0]!.snapshotId, lost = server.parts.get(id)!
  server.parts.delete(id)
  expect(await service.loadHistory()).toBe(false)
  expect(service.snapshot()).toMatchObject({ status: "READY", historyStatus: "FAILED", historyLoaded: false, totalPlans: 3 })
  expect(service.snapshot().confirmedDocument).toEqual(before)
  server.parts.set(id, lost)
  expect(await service.loadHistory()).toBe(true)
})

it("history validates the whole fingerprint without a second physical read pass", async () => {
  const doc = (await fixture()), { service, stores } = setup(collectionServer(doc))
  await service.hydrate()
  vi.mocked(stores.parts.buffer.read).mockClear()
  expect(await service.loadHistory()).toBe(true)
  // Each part is read once and checked once when staging; no third read for final join.
  expect(stores.parts.buffer.read).toHaveBeenCalledTimes(doc.data.plans.length * 4)
  expect(service.snapshot().historyProgress).toEqual({ loaded: 3, total: 3 })
  expect(service.snapshot().document).toEqual(doc)
})

it("history rejects an invented whole-document fingerprint despite valid individual entries", async () => {
  const doc = (await fixture()), server = collectionServer(doc), original = server.index()!
  vi.mocked(server.client.readIndex).mockResolvedValue({ revision: 1,
    index: { ...original, documentFingerprint: `sha256:${"0".repeat(64)}` } })
  const { service } = setup(server)
  expect(await service.hydrate()).toBe(true)
  const before = service.snapshot().confirmedDocument
  expect(await service.loadHistory()).toBe(false)
  expect(service.snapshot()).toMatchObject({ historyLoaded: false, historyStatus: "FAILED" })
  expect(service.snapshot().confirmedDocument).toEqual(before)
})

it("cancelled history preserves current and ignores a late failed response before retry", async () => {
  const doc = (await fixture()), { service, server } = setup(collectionServer(doc))
  await service.hydrate()
  const before = service.snapshot().confirmedDocument
  let reject!: (error: unknown) => void, entered!: () => void
  const started = new Promise<void>(resolve => { entered = resolve })
  vi.mocked(server.client.readPart).mockImplementationOnce(() => {
    entered(); return new Promise((_resolve, fail) => { reject = fail })
  })
  const pending = service.loadHistory()
  await started
  service.cancelHistory()
  expect(service.snapshot()).toMatchObject({ historyStatus: "IDLE", historyLoaded: false,
    historyProgress: { loaded: 0, total: 3 } })
  const retry = service.loadHistory()
  expect(retry).not.toBe(pending)
  expect(await pending).toBe(false)
  expect(service.snapshot().confirmedDocument).toEqual(before)
  // Retry must finish while the cancelled transport is still unresolved.
  expect(await retry).toBe(true)
  reject(Error("UNAVAILABLE"))
  await tick()
  expect(service.snapshot().document).toEqual(doc)
})

it("cancel during a yielded history pass cannot publish a complete history or change the current plan", async () => {
  const doc = (await fixture())
  let cancel = false
  const { service } = setup(collectionServer(doc), { yieldTask: async () => {
    if (cancel) service.cancelHistory()
    await tick()
  } })
  await service.hydrate(); const before = service.snapshot().confirmedDocument
  cancel = true
  expect(await service.loadHistory()).toBe(false)
  expect(service.snapshot()).toMatchObject({ historyStatus: "IDLE", historyLoaded: false })
  expect(service.snapshot().confirmedDocument).toEqual(before)
  cancel = false
  expect(await service.loadHistory()).toBe(true)
})

it("never treats failed index or legacy reads as an empty baseline", async () => {
  const { service, server } = setup()
  vi.mocked(server.client.readIndex).mockRejectedValueOnce({ code: "AUTH_REQUIRED" })
  expect(await service.hydrate()).toBe(false)
  expect(service.snapshot()).toMatchObject({ status: "AUTH_REQUIRED", document: null })
  vi.mocked(server.client.readLegacy).mockRejectedValueOnce({ code: "UNAVAILABLE" })
  expect(await service.hydrate()).toBe(false)
  expect(service.snapshot().document).toBeNull()
  expect(server.commits).toHaveLength(0)
})

it("preserves legacy view until explicit exact migration, without a monolithic write", async () => {
  const doc = (await fixture()), { service, server } = setup()
  server.setLegacy(doc, 7)
  expect(await service.hydrate()).toBe(true)
  expect(service.snapshot()).toMatchObject({ migrationRequired: true, historyLoaded: true, totalPlans: 3 })
  expect(service.snapshot().document).toEqual(doc)
  expect(server.commits).toHaveLength(0)
  expect(await service.mutate({ kind: "ARCHIVE", planId: doc.data.currentPlanId! }, service.snapshot().fingerprint!)).toBe("STALE")
  expect(await service.migrateLegacy()).toBe("ACCOUNT")
  expect(server.commits[0]?.legacy).toMatchObject({ revision: 7, fingerprint: accountPlanFingerprint(doc) })
  expect(service.snapshot().confirmedDocument).toEqual(doc)
  expect(service.snapshot().migrationRequired).toBe(false)
})

it("a changed legacy revision conflicts and preserves the staged exact migration", async () => {
  const doc = (await fixture()), { service, server, stores } = setup()
  server.setLegacy(doc, 1); await service.hydrate(); server.setLegacy(doc, 2)
  expect(await service.migrateLegacy()).toBe("CONFLICT")
  expect(service.snapshot().confirmedDocument).toEqual(doc)
  expect([...stores.manifests.rows.values()][0]?.pending?.draft.operation?.legacy?.revision).toBe(1)
  expect(server.revision()).toBe(0)
})

it("selection, progress and archive preserve existing rules and update current only after a receipt", async () => {
  rememberStorageConsentRevision(COLLECTION_OWNER, 3)
  const { service, server } = setup()
  await service.hydrate()
  expect(await service.mutate(select(), service.snapshot().fingerprint!)).toBe("ACCOUNT")
  const packet = service.snapshot().currentPlan!.packet!
  Reflect.set(packet.state, "progress", [{ sessionDay: 1, sessionSlot: "AM", state: "COMPLETED" }])
  expect(await service.mutate({ kind: "PROGRESS", packet }, service.snapshot().fingerprint!)).toBe("ACCOUNT")
  expect(service.snapshot().confirmedDocument?.data.plans[0]?.progress).toHaveLength(1)
  expect(server.client.stage).toHaveBeenCalledTimes(3)
  const id = service.snapshot().currentPlan!.planId
  expect(await service.mutate({ kind: "ARCHIVE", planId: id }, service.snapshot().fingerprint!)).toBe("ACCOUNT")
  expect(service.snapshot().currentPlan).toBeNull()
  expect(vi.mocked(server.client.stage).mock.calls.map(call => call[2])).toEqual([3, 3, 3, 3])
  expect(server.commits).toHaveLength(3)
  expect(await service.mutate(select(), service.snapshot().fingerprint!)).toBe("INVALID")
})

it.each(["withdrawal", "regrant"])("stops staging on consent %s and never upgrades the pending operation", async change => {
  const doc = await fixture(1)
  rememberStorageConsentRevision(COLLECTION_OWNER, 3)
  const { service, server, stores } = setup(collectionServer(doc))
  expect(await service.hydrate()).toBe(true)
  const stage = vi.mocked(server.client.stage).getMockImplementation()!
  vi.mocked(server.client.stage).mockImplementationOnce(async (...args) => {
    await stage(...args)
    if (change === "withdrawal") forgetStorageConsentRevision(COLLECTION_OWNER)
    else rememberStorageConsentRevision(COLLECTION_OWNER, 4)
  })
  const next = select(accountPlanPacketFixture(3, new Date(TODAY.getTime() + 1000)))
  const result = await service.mutate(next, service.snapshot().fingerprint!)
  expect(server.client.stage).toHaveBeenCalledTimes(1)
  expect(server.client.commit).not.toHaveBeenCalled()
  expect(result).toBe("PENDING")
  expect(service.snapshot().currentPlan?.planId).toBe(doc.data.currentPlanId)
  const pending = structuredClone([...stores.manifests.rows.values()][0]!.pending)
  expect(pending).not.toBeNull()
  service.close()

  rememberStorageConsentRevision(COLLECTION_OWNER, 5)
  const reopened = setup(server, {}, stores).service
  expect(await reopened.hydrate()).toBe(false)
  expect(await reopened.retry(() => true)).toBe("PENDING")
  expect(server.client.stage).toHaveBeenCalledTimes(1)
  expect(server.client.commit).not.toHaveBeenCalled()
  expect(stores.manifests.buffer.ack).not.toHaveBeenCalled()
  expect([...stores.manifests.rows.values()][0]!.pending).toEqual(pending)
  expect(reopened.snapshot().currentPlan?.planId).toBe(doc.data.currentPlanId)
  reopened.close()
})

it.each(["unchanged", "switch", "aba", "consent"] as const)(
  "rechecks the last progress part in the assembled SDK consent path: %s", async change => {
    const doc = await fixture(1), server = collectionServer(doc)
    const origin = "https://collection-stage.invalid"
    const token = `x.${btoa(JSON.stringify({ sub: COLLECTION_OWNER }))}.x`
    let owner = COLLECTION_OWNER, epoch = 0
    rememberStorageConsentRevision(COLLECTION_OWNER, 3)
    const consent = { userId: COLLECTION_OWNER, revision: 3, purposeVersion: "2026-10-05",
      healthStorage: true, journalTextStorage: true, operationsReady: true }
    // The previous snapshot is already stored. Only the last progress part needs a write.
    const receiver = vi.fn<typeof fetch>(async (_url, init) => {
      const body = JSON.parse(String(init?.body))
      if (body.action !== "stage") throw Error("Unexpected collection request")
      await server.client.stage(body.ownerId, body.part)
      return Response.json({ kind: "staged" })
    })
    const consentBody = vi.fn(async () => {
      await tick()
      if (change === "switch" || change === "aba") {
        owner = "22222222-2222-4222-8222-222222222222"
        epoch++
        if (change === "aba") { owner = COLLECTION_OWNER; epoch++ }
      } else if (change === "consent") rememberStorageConsentRevision(COLLECTION_OWNER, 4)
      return consent
    })
    const transport = vi.fn<typeof fetch>(async (url, init) => {
      if (String(url) === origin + "/functions/v1/account-plan-collection") return receiver(url, init)
      if (String(url) !== origin + "/rest/v1/rpc/get_account_storage_consent") throw Error("Unexpected request")
      const response = Response.json(consent)
      vi.spyOn(response, "json").mockImplementation(consentBody)
      return response
    })
    const sdk = createClient(origin, "synthetic-anon", {
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false, storageKey: `progress-${change}` },
      global: { fetch: createConsentCheckedFetch(origin, transport) },
    })
    await sdk.auth.initialize()
    vi.spyOn(sdk.auth, "getSession").mockResolvedValue({ data: { session: {
      user: { id: COLLECTION_OWNER }, access_token: token,
    } as Session }, error: null })
    const api = createAccountPlanCollectionClient(COLLECTION_OWNER, () => true, { client: async () => sdk, owner: () => owner })
    const { service, stores } = setup(server, { client: { ...server.client, stage: api.stage },
      isCurrent: () => owner === COLLECTION_OWNER, epoch: () => epoch })
    expect(await service.hydrate()).toBe(true)
    const packet = service.snapshot().currentPlan!.packet!
    Reflect.set(packet.state, "progress", [{ sessionDay: 1, sessionSlot: "AM", state: "COMPLETED" }])
    const result = await service.mutate({ kind: "PROGRESS", packet }, service.snapshot().fingerprint!)
    expect(consentBody).toHaveBeenCalledOnce()
    expect(transport.mock.calls.every(([, init]) => !new Headers(init?.headers).has(LOCAL_COLLECTION_SEND_GUARD_HEADER))).toBe(true)
    if (change === "unchanged") {
      expect(receiver).toHaveBeenCalledOnce()
      expect(new Headers(receiver.mock.calls[0]![1]?.headers).get("x-trainoracle-storage-revision")).toBe("3")
      expect(result).toBe("ACCOUNT")
      expect(server.commits).toHaveLength(1)
    } else {
      expect(receiver).not.toHaveBeenCalled()
      expect(server.client.commit).not.toHaveBeenCalled()
      expect(stores.manifests.buffer.ack).not.toHaveBeenCalled()
      expect(result).toBe(change === "consent" ? "PENDING" : "STALE")
    }
    service.close()
  },
)

it.each(["last readback", "commit send"])("blocks a consent change at %s even without a selection review", async phase => {
  rememberStorageConsentRevision(COLLECTION_OWNER, 3)
  const { service, server, stores } = setup()
  expect(await service.hydrate()).toBe(true)
  const read = vi.mocked(server.client.readPart).getMockImplementation()!
  vi.mocked(server.client.readPart).mockImplementation(async (...args) => {
    const part = await read(...args)
    if (phase === "last readback" && args[1] === "PLAN_PROGRESS" && part) rememberStorageConsentRevision(COLLECTION_OWNER, 4)
    return part
  })
  const commit = vi.mocked(server.client.commit).getMockImplementation()!
  vi.mocked(server.client.commit).mockImplementation(async (request, beforeSend) => {
    await tick()
    if (phase === "commit send") rememberStorageConsentRevision(COLLECTION_OWNER, 4)
    if (beforeSend?.() === false) throw Error("STALE")
    return commit(request)
  })
  const result = await service.mutate({ kind: "SAVE_HISTORY", packet: accountPlanPacketFixture(3) }, service.snapshot().fingerprint!)
  expect(server.client.stage).toHaveBeenCalledTimes(2)
  expect(server.client.commit).toHaveBeenCalledTimes(phase === "last readback" ? 0 : 1)
  expect(server.commits).toHaveLength(0)
  expect(result).toBe("PENDING")
  expect(stores.manifests.buffer.ack).not.toHaveBeenCalled()
  expect(service.snapshot().confirmedDocument).toEqual(emptyAccountPlanDocument())
  service.close()
})

it.each(["SELECT", "SAVE_HISTORY"] as const)("does not publish %s when consent changes during ACK", async kind => {
  rememberStorageConsentRevision(COLLECTION_OWNER, 3)
  const { service, server, stores } = setup()
  expect(await service.hydrate()).toBe(true)
  const ack = vi.mocked(stores.manifests.buffer.ack).getMockImplementation()!
  vi.mocked(stores.manifests.buffer.ack).mockImplementationOnce(async (...args) => {
    const saved = await ack(...args)
    rememberStorageConsentRevision(COLLECTION_OWNER, 4)
    return saved
  })
  const packet = accountPlanPacketFixture(3)
  const result = await service.mutate(kind === "SELECT" ? select(packet) : { kind, packet }, service.snapshot().fingerprint!)
  expect([...stores.manifests.rows.values()][0]).toMatchObject({ state: "DRAFT_ACKNOWLEDGED", pending: null })
  expect(result).toBe("STALE")
  expect(service.snapshot()).toMatchObject({ status: "IDLE", confirmedDocument: null, currentPlan: null, totalPlans: 0 })
  expect(await service.retry(() => true)).toBe("STALE")
  expect(await service.hydrate()).toBe(true)
  expect(service.snapshot().totalPlans).toBe(1)
  expect(service.snapshot().currentPlan?.planId ?? null).toBe(kind === "SELECT" ? server.index()!.currentPlanId : null)
  expect(server.client.readIndex).toHaveBeenCalledTimes(2)
  expect(server.client.stage).toHaveBeenCalledTimes(2)
  expect(server.client.commit).toHaveBeenCalledOnce()
  expect(stores.manifests.buffer.ack).toHaveBeenCalledOnce()
  service.close()
})

it.each(["ACK", "observe", "observe ABA", "unchanged"] as const)(
  "rechecks a recovered receipt before publishing a newer index: %s", async phase => {
    rememberStorageConsentRevision(COLLECTION_OWNER, 3)
    let epoch = 0
    const { service, server, stores } = setup(undefined, { epoch: () => epoch })
    expect(await service.hydrate()).toBe(true)
    server.loseResponse()
    expect(await service.mutate(select(), service.snapshot().fingerprint!)).toBe("PENDING")
    server.seed(emptyAccountPlanDocument())
    const ack = vi.mocked(stores.manifests.buffer.ack).getMockImplementation()!
    vi.mocked(stores.manifests.buffer.ack).mockImplementationOnce(async (...args) => {
      const saved = await ack(...args)
      if (phase === "ACK") rememberStorageConsentRevision(COLLECTION_OWNER, 4)
      return saved
    })
    const observe = vi.mocked(stores.manifests.buffer.importRemote).getMockImplementation()!
    vi.mocked(stores.manifests.buffer.importRemote).mockImplementationOnce(async (...args) => {
      const saved = await observe(...args)
      if (phase === "observe") rememberStorageConsentRevision(COLLECTION_OWNER, 4)
      if (phase === "observe ABA") epoch += 2
      return saved
    })
    expect(await service.hydrate()).toBe(phase === "unchanged")
    expect(stores.manifests.buffer.ack).toHaveBeenCalledOnce()
    expect(stores.manifests.buffer.importRemote).toHaveBeenCalledTimes(phase === "ACK" ? 0 : 1)
    expect([...stores.manifests.rows.values()][0]).toMatchObject({ state: "DRAFT_ACKNOWLEDGED", pending: null })
    expect(service.snapshot()).toMatchObject({ status: phase === "unchanged" ? "EMPTY" : "IDLE",
      confirmedDocument: phase === "unchanged" ? emptyAccountPlanDocument() : null, currentPlan: null })
    service.close()
    const reopened = setup(server, {}, stores).service
    expect(await reopened.hydrate()).toBe(true)
    expect(reopened.snapshot().status).toBe("EMPTY")
    expect(server.client.stage).toHaveBeenCalledTimes(2)
    expect(server.client.commit).toHaveBeenCalledOnce()
    reopened.close()
  },
)

it("receipt loss leaves a stable segmented operation across reopen and retry, without optimistic confirmation", async () => {
  const { service, server, stores } = setup()
  await service.hydrate(); server.loseResponse()
  expect(await service.mutate(select(), service.snapshot().fingerprint!)).toBe("PENDING")
  expect(service.snapshot().currentPlan).toBeNull()
  expect(service.snapshot().confirmedDocument).toEqual(emptyAccountPlanDocument())
  const pending = structuredClone([...stores.manifests.rows.values()][0]!.pending)
  expect(pending).not.toBeNull()
  expect(stores.manifests.buffer.ack).not.toHaveBeenCalled()
  service.close()
  const reopened = setup(server, {}, stores).service
  expect(await reopened.hydrate()).toBe(true)
  expect(reopened.snapshot().currentPlan).toMatchObject({ kind: "read_only", executionAuthority: "NONE" })
  expect(server.commits).toHaveLength(1)
  expect(server.client.receipt).toHaveBeenLastCalledWith(COLLECTION_OWNER, pending!.operationId)
  expect([...stores.manifests.rows.values()][0]!.pending).toBeNull()
})

it.each(["INVALID", "INVALID_RESPONSE"])("a %s response after commit remains pending until receipt recovery", async code => {
  const { service, server, stores } = setup()
  await service.hydrate()
  const commit = vi.mocked(server.client.commit).getMockImplementation()!
  vi.mocked(server.client.commit).mockImplementationOnce(async request => {
    await commit(request)
    throw { code }
  })
  expect(await service.mutate(select(), service.snapshot().fingerprint!)).toBe("PENDING")
  expect(service.snapshot().status).toBe("PENDING")
  expect(service.snapshot().currentPlan).toBeNull()
  expect(stores.manifests.buffer.ack).not.toHaveBeenCalled()
  expect([...stores.manifests.rows.values()][0]!.pending).not.toBeNull()
  expect(server.commits).toHaveLength(1)
  service.close()
  const reopened = setup(server, {}, stores).service
  expect(await reopened.hydrate()).toBe(true)
  expect(reopened.snapshot().status).toBe("READY")
  expect(server.commits).toHaveLength(1)
  expect([...stores.manifests.rows.values()][0]!.pending).toBeNull()
})

it("malformed commit ACK through the real API parser remains pending and recovers without recommit", async () => {
  const server = collectionServer()
  const invoke = vi.fn(async (_name, options) => {
    expect(options.body.action).toBe("commit")
    await server.client.commit(options.body.request)
    return { data: { kind: "committed", receipt: null }, error: null }
  })
  const client = createAccountPlanCollectionClient(COLLECTION_OWNER, () => true, {
    owner: () => COLLECTION_OWNER,
    client: async () => ({ auth: { getSession: async () => ({ data: { session: {
      access_token: "synthetic-only", user: { id: COLLECTION_OWNER },
    } }, error: null }) }, functions: { invoke } }) as unknown as SupabaseClient,
  })
  const { service, stores } = setup(server, { client: { ...server.client, commit: request => client.commit(request) } })
  await service.hydrate()
  expect(await service.mutate(select(), service.snapshot().fingerprint!)).toBe("PENDING")
  expect(service.snapshot().status).toBe("PENDING")
  expect(service.snapshot().currentPlan).toBeNull()
  expect([...stores.manifests.rows.values()][0]!.pending).not.toBeNull()
  expect(server.commits).toHaveLength(1)
  expect(await service.hydrate()).toBe(true)
  expect(service.snapshot().status).toBe("READY")
  expect(invoke).toHaveBeenCalledOnce()
  expect(server.commits).toHaveLength(1)
})

it("an unsent selection needs fresh review after reopen and cannot trust transported evidence", async () => {
  const { service, server, stores } = setup()
  await service.hydrate(); server.failStages(true)
  expect(await service.mutate(select(), service.snapshot().fingerprint!)).toBe("PENDING")
  server.failStages(false); service.close()
  const reopened = setup(server, {}, stores).service
  expect(await reopened.hydrate()).toBe(false)
  expect(await reopened.retry()).toBe("PENDING")
  expect(server.commits).toHaveLength(0)
  expect(await reopened.retry(() => true)).toBe("ACCOUNT")
  const independent = setup(collectionServer((await fixture(1, 6)))).service
  await independent.hydrate()
  expect(independent.snapshot().currentPlan).toMatchObject({ kind: "evidence_required", executionAuthority: "NONE" })
})

it("two-device conflict retains both manifests and all parts when the user chooses server current", async () => {
  const server = collectionServer(), a = setup(server), b = setup(server)
  await a.service.hydrate(); await b.service.hydrate()
  expect(await a.service.mutate(select(), a.service.snapshot().fingerprint!)).toBe("ACCOUNT")
  const alternative = accountPlanPacketFixture(3, new Date(TODAY.getTime() + 1000))
  expect(await b.service.mutate(select(alternative), b.service.snapshot().fingerprint!)).toBe("CONFLICT")
  const pending = structuredClone([...b.stores.manifests.rows.values()][0]!.pending)
  const partCount = b.stores.parts.rows.size
  expect(await b.service.useServerCurrent(b.service.snapshot().fingerprint!)).toBe("ACCOUNT")
  expect(b.service.snapshot().currentPlan?.planId).toBe(a.service.snapshot().currentPlan?.planId)
  const archived = [...b.stores.manifests.archives.values()].flat()
  expect(archived).toHaveLength(1)
  expect(archived[0]!.pending).toEqual(pending)
  expect(b.stores.parts.rows.size).toBeGreaterThanOrEqual(partCount)
  expect(b.service.snapshot().historyLoaded).toBe(false)
})

it("a clean second device restores the exact online current plan and history without local carryover", async () => {
  const server = collectionServer(), first = setup(server)
  await first.service.hydrate()
  const historyPacket = accountPlanPacketFixture(2)
  const currentPacket = accountPlanPacketFixture(3, new Date(TODAY.getTime() + 1000))
  expect(await first.service.mutate({ kind: "SAVE_HISTORY", packet: historyPacket },
    first.service.snapshot().fingerprint!)).toBe("ACCOUNT")
  expect(await first.service.mutate(select(currentPacket), first.service.snapshot().fingerprint!)).toBe("ACCOUNT")
  expect(await first.service.loadHistory()).toBe(true)
  const expected = structuredClone(first.service.snapshot().confirmedDocument)
  const expectedCurrent = first.service.snapshot().currentPlan?.planId
  first.service.close()

  const cleanStores = collectionMemoryBuffers()
  expect(cleanStores.manifests.rows.size).toBe(0)
  expect(cleanStores.parts.rows.size).toBe(0)
  expect(cleanStores.legacy.rows.size).toBe(0)
  const second = setup(server, {}, cleanStores).service
  expect(await second.hydrate()).toBe(true)
  expect(second.snapshot().currentPlan?.planId).toBe(expectedCurrent)
  expect(second.snapshot().historyLoaded).toBe(false)
  expect(second.snapshot().confirmedDocument?.data.plans).toHaveLength(1)
  expect(await second.loadHistory()).toBe(true)
  expect(second.snapshot().confirmedDocument).toEqual(expected)
})

it("captures caller input before queued awaits and refuses stale rendered fingerprints", async () => {
  const { service } = setup()
  await service.hydrate()
  const command = select(), packet = structuredClone(command.packet), fingerprint = service.snapshot().fingerprint!
  const pending = service.mutate(command, fingerprint)
  Reflect.set(command.packet.state, "progress", [{ sessionDay: 1, sessionSlot: "AM", state: "COMPLETED" }])
  expect(await pending).toBe("ACCOUNT")
  expect(service.snapshot().currentPlan!.packet).toEqual(packet)
  expect(await service.mutate({ kind: "SAVE_HISTORY", packet }, fingerprint)).toBe("STALE")
})

it.each(["close", "epoch"])("blocks late responses across %s ABA and performs no durable or server write", async mode => {
  let epoch = 0
  const { service, server, stores } = setup(collectionServer((await fixture())), { epoch: () => epoch })
  const read = server.client.readIndex
  vi.mocked(server.client.readIndex).mockImplementationOnce(async () => {
    const response = { index: server.index()!, revision: 1 }
    if (mode === "close") service.close(); else epoch += 2
    return response
  })
  expect(await service.hydrate()).toBe(false)
  expect(service.snapshot()).toMatchObject({ status: "IDLE", currentPlan: null, document: null })
  expect(stores.parts.writes).toHaveLength(0); expect(stores.manifests.writes).toHaveLength(0)
  expect(server.commits).toHaveLength(0); expect(read).toHaveBeenCalledTimes(1)
})

it("imports 18 real V6 frames beyond 500k using bounded part records and a compact manifest", async () => {
  const doc = (await fixture(18, 6)), packets = doc.data.plans.map(materializeAccountPlan)
  const { service, server, stores } = setup(undefined, { online: () => false })
  await service.hydrate()
  expect(new TextEncoder().encode(JSON.stringify(doc)).byteLength).toBeGreaterThan(500_000)
  expect(await service.importHistory(packets, service.snapshot().fingerprint!, () => true)).toBe("PENDING")
  expect(server.commits).toHaveLength(0)
  expect(stores.parts.writes).toHaveLength(36)
  for (const part of stores.parts.writes) expect(new TextEncoder().encode(JSON.stringify(part)).byteLength).toBeLessThanOrEqual(500_000)
  expect(stores.manifests.writes).toHaveLength(1)
  const manifest = stores.manifests.writes[0]!
  expect(Object.keys(manifest)).toEqual(["version", "previous", "next", "operation"])
  expect(new TextEncoder().encode(JSON.stringify(manifest)).byteLength).toBeLessThan(20_000)
  expect(service.snapshot().confirmedDocument).toEqual(emptyAccountPlanDocument())
  service.close()
  const reopened = setup(server, {}, stores).service
  expect(await reopened.hydrate()).toBe(true)
  expect(reopened.snapshot().document?.data.plans).toHaveLength(18)
  expect(reopened.snapshot().capacity).toMatchObject({ limit: 100, plans: 18, exceeded: false })
}, 120_000)

it("mutating a lazy collection loads all references and retains every historical plan", async () => {
  const doc = (await fixture(4)), { service } = setup(collectionServer(doc))
  await service.hydrate()
  expect(await service.mutate({ kind: "ARCHIVE", planId: doc.data.currentPlanId! }, service.snapshot().fingerprint!)).toBe("ACCOUNT")
  expect(service.snapshot().confirmedDocument?.data.plans).toHaveLength(4)
  expect(service.snapshot().historyLoaded).toBe(true)
})

it("deduplicates simultaneous runtime hydration requests", async () => {
  const { service, server } = setup(collectionServer((await fixture())))
  const one = service.hydrate(), two = service.hydrate()
  expect(one).toBe(two)
  expect(await one).toBe(true)
  expect(server.client.readIndex).toHaveBeenCalledTimes(1)
  expect(server.client.readPart).toHaveBeenCalledTimes(2)
})

it("does not ACK a mismatched commit receipt and leaves the confirmed pointer unchanged", async () => {
  const { service, server, stores } = setup()
  await service.hydrate()
  vi.mocked(server.client.commit).mockResolvedValueOnce({ kind: "committed", receipt: {
    ownerId: COLLECTION_OWNER, operationId: crypto.randomUUID(), revision: 1,
    indexFingerprint: accountPlanFingerprint({}), requestFingerprint: accountPlanFingerprint({}),
  } })
  expect(await service.mutate(select(), service.snapshot().fingerprint!)).toBe("PENDING")
  expect(service.snapshot().currentPlan).toBeNull()
  expect(stores.manifests.buffer.ack).not.toHaveBeenCalled()
  expect([...stores.manifests.rows.values()][0]!.pending).not.toBeNull()
})

it("refuses forged persisted receipts before confirmation and keeps local work", async () => {
  const { service, server, stores } = setup()
  await service.hydrate(); server.failStages(true)
  expect(await service.mutate(select(), service.snapshot().fingerprint!)).toBe("PENDING")
  const op = [...stores.manifests.rows.values()][0]!.pending!.operationId
  server.receipts.set(op, { ownerId: COLLECTION_OWNER, operationId: op, revision: 1,
    indexFingerprint: accountPlanFingerprint({}), requestFingerprint: accountPlanFingerprint({}) })
  expect(await service.retry(() => true)).toBe("INVALID")
  expect(stores.manifests.buffer.ack).not.toHaveBeenCalled()
  expect(service.snapshot().currentPlan).toBeNull()
})

it("returns API rejection codes compatibly without dropping the durable operation", async () => {
  const { service, server, stores } = setup()
  await service.hydrate()
  vi.mocked(server.client.stage).mockRejectedValueOnce({ code: "REJECTED" })
  expect(await service.mutate(select(), service.snapshot().fingerprint!)).toBe("REJECTED")
  expect(service.snapshot().status).toBe("REJECTED")
  expect([...stores.manifests.rows.values()][0]!.pending).not.toBeNull()
  expect(stores.manifests.buffer.ack).not.toHaveBeenCalled()
})

it("does not send imports after their caller guard is cancelled during durable staging", async () => {
  let active = true
  const stores = collectionMemoryBuffers(), original = stores.manifests.buffer.queue
  const queue = vi.mocked(original).getMockImplementation()!
  vi.mocked(original).mockImplementation(async (...args) => { await queue(...args); active = false })
  const { service, server } = setup(undefined, {}, stores)
  await service.hydrate()
  expect(await service.importHistory([accountPlanPacketFixture(3)], service.snapshot().fingerprint!, () => active)).toBe("STALE")
  expect(server.client.receipt).not.toHaveBeenCalled()
  expect(server.commits).toHaveLength(0)
  expect([...stores.manifests.rows.values()][0]!.pending).not.toBeNull()
})

it("the 101st plan is a structural CAPACITY error, never an eviction", async () => {
  const doc = (await fixture(100)), { service, server } = setup(collectionServer(doc))
  await service.hydrate()
  const packet = accountPlanPacketFixture(3, new Date(TODAY.getTime() + 100_000))
  expect(await service.mutate({ kind: "SAVE_HISTORY", packet }, service.snapshot().fingerprint!)).toBe("CAPACITY")
  expect(service.snapshot().totalPlans).toBe(100)
  expect(service.snapshot().document?.data.plans).toHaveLength(100)
  expect(server.commits).toHaveLength(0)
}, 30_000)
