import { webcrypto } from "node:crypto"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { setAccountAuthState } from "./account-auth-state"
import { closeAccountDeletionBoundary } from "./account-deletion-boundary"
import { captureAccountPlanWrite, ensureAccountPlanHistory } from "./account-plan-domain"
import { markAccountJournalFullListConfirmed, resetAccountJournalProjection, setAccountJournalProjectionStatus } from "./account-journal-projection"
import { activeLocalAccount, setActiveLocalAccount } from "./local-journal-ownership"
import { loadAccountStorageConsent, saveAccountStorageConsent, STORAGE_CONSENT_VERSION, type StorageConsent } from "./storage-consent"
import { rememberStorageConsentRevision } from "./storage-consent-revision"
import { holdStorageTransmission, releaseStorageTransmissionHold } from "./storage-transmission-hold"
import { AUTH_SESSION_QUARANTINE_KEY } from "./auth-session-quarantine"
import { captureCoachAccess, captureCoachWrite, coachAccessCurrent, coachHistoryAllowed, subscribeCoachAccess } from "./coach-access"
import { requestVerifiedAccountScopeRefresh, startVerifiedAccountScope } from "./verified-account-scope"

const { enabled, rpc, service } = vi.hoisted(() => ({ enabled: vi.fn(), rpc: vi.fn(), service: vi.fn() }))
vi.mock("./config", () => ({ accountFeatureEnabled: enabled }))
vi.mock("./supabase-client", () => ({ supabase: async () => ({ rpc }) }))
vi.mock("./account-plan-service", async original => ({
  ...await original<typeof import("./account-plan-service")>(), accountPlanService: service,
}))

const owner = "11111111-1111-4111-8111-111111111111"
const consent: StorageConsent = { userId: owner, revision: 3, purposeVersion: STORAGE_CONSENT_VERSION, healthStorage: true,
  journalTextStorage: true, operationsReady: true, decidedAt: null, liveErasedAt: null, backupStatus: null }
const view = { status: "READY", confirmedDocument: {}, fingerprint: "confirmed", currentPlan: { kind: "read_only" },
  browserSupported: true, storageUnavailable: false, legacyPending: false, migrationRequired: false, historyStatus: "READY" }
const snapshot = vi.fn<() => Record<string, unknown>>()
const cleanup: (() => void)[] = []
beforeEach(() => {
  vi.stubEnv("VITE_FEATURE_ACCOUNT_JOURNAL", "true")
  vi.stubEnv("VITE_KILL_ACCOUNT_JOURNAL", "false")
  enabled.mockReturnValue(true)
  rpc.mockResolvedValue({ data: consent, error: null })
  snapshot.mockReturnValue(view)
  service.mockReturnValue({ snapshot, loadHistory: vi.fn(), mutate: vi.fn() })
})
afterEach(() => {
  for (const stop of cleanup.splice(0)) stop()
  setActiveLocalAccount(null)
  setAccountAuthState("RESOLVING")
  resetAccountJournalProjection(null)
  releaseStorageTransmissionHold(owner)
  localStorage.clear()
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

async function listen(waitForSetup = true) {
  const invalidate = vi.fn()
  const stop = subscribeCoachAccess(invalidate)
  cleanup.push(stop)
  if (waitForSetup) await vi.waitFor(() => expect(invalidate).toHaveBeenCalled(), { timeout: 4000 })
  return { invalidate, stop }
}
async function admit(full = true) {
  await loadAccountStorageConsent(owner)
  setActiveLocalAccount(owner)
  resetAccountJournalProjection(owner)
  setAccountJournalProjectionStatus(owner, "READY")
  if (full) markAccountJournalFullListConfirmed(owner)
}
function capture() {
  const access = captureCoachAccess()
  expect(access).not.toBeNull()
  return access!
}

it("does not authorize device-only, guest, unresolved or failed auth or start a read", async () => {
  enabled.mockReturnValue(false)
  const disabled = await listen(false)
  expect(coachHistoryAllowed()).toBe(false)
  expect(captureCoachAccess()).toBeNull()
  expect(disabled.invalidate).not.toHaveBeenCalled()
  enabled.mockReturnValue(true)
  await listen()
  for (const state of ["GUEST", "RESOLVING", "FAILED"] as const) {
    setAccountAuthState(state)
    expect(coachHistoryAllowed()).toBe(false)
    expect(captureCoachAccess()).toBeNull()
  }
  expect(rpc).not.toHaveBeenCalled()
  expect(service).not.toHaveBeenCalled()
})

it("allows a history request without touching a plan snapshot or waiting for the journal list", async () => {
  await admit(false)
  expect(coachHistoryAllowed()).toBe(false)
  const { stop } = await listen()
  expect(coachHistoryAllowed()).toBe(true)
  expect(captureCoachAccess()).toBeNull()
  setAccountJournalProjectionStatus(owner, "LOADING")
  expect(coachHistoryAllowed()).toBe(true)
  expect(captureCoachAccess()).toBeNull()
  expect(service).not.toHaveBeenCalled()
  expect(snapshot).not.toHaveBeenCalled()
  stop()
  expect(coachHistoryAllowed()).toBe(false)
})

it("does not grant publication or a write when only plan history retry is authorized", async () => {
  await listen()
  await admit()
  const access = capture()
  for (const changed of [{ historyStatus: "LOADING" }, { historyStatus: "FAILED" },
    { status: "LOADING", confirmedDocument: null, fingerprint: null }]) {
    snapshot.mockReturnValue({ ...view, ...changed })
    window.dispatchEvent(new Event("trainoracle:account-plan-changed"))
    snapshot.mockClear()
    expect(coachHistoryAllowed()).toBe(true)
    expect(snapshot).not.toHaveBeenCalled()
    expect(captureCoachAccess()).toBeNull()
    expect(captureCoachWrite(access)).toBeNull()
  }
})

it("pins the consent generation even when no coach result has been issued", async () => {
  await listen()
  await admit(false)
  expect(coachHistoryAllowed()).toBe(true)
  rememberStorageConsentRevision(owner, 4)
  expect(coachHistoryAllowed()).toBe(false)
  window.dispatchEvent(new StorageEvent("storage", { key: "trainoracle.storage-consent-revision.v1:" + owner }))
  rememberStorageConsentRevision(owner, consent.revision)
  expect(coachHistoryAllowed()).toBe(false)
  setActiveLocalAccount(null)
  expect(coachHistoryAllowed()).toBe(false)
  await admit(false)
  expect(coachHistoryAllowed()).toBe(true)
  expect(captureCoachAccess()).toBeNull()
})

it("requires this generation's full list, not a single READY receipt; never trusts cloned handles", async () => {
  await listen()
  await admit(false)
  expect(captureCoachAccess()).toBeNull()
  expect(service).not.toHaveBeenCalled()
  markAccountJournalFullListConfirmed(owner)
  const access = capture()
  expect(coachAccessCurrent(access)).toBe(true)
  expect(coachAccessCurrent({ ...access })).toBe(false)
  expect(JSON.stringify(access)).toBe("{}")
  setActiveLocalAccount(null)
  setActiveLocalAccount(owner)
  expect(captureCoachAccess()).toBeNull()
  markAccountJournalFullListConfirmed(owner)
  expect(coachAccessCurrent(access)).toBe(false)
  expect(coachAccessCurrent(capture())).toBe(true)
})

it("observes the actual verified-scope and list completion order without reading any entries", async () => {
  const { invalidate } = await listen()
  const ready = vi.fn()
  const close = startVerifiedAccountScope(ready, {
    onAuthChange: () => () => undefined,
    currentUser: async () => ({ id: owner, email: null, phone: null, provider: null }),
    loadPrivateProfileSetupStatus: async () => ({ ok: true, ready: true }),
    loadStorageConsent: loadAccountStorageConsent, setActiveLocalAccount, setAccountAuthState,
    isQuarantined: () => false, subscribeQuarantine: () => () => undefined,
  })
  cleanup.push(close)
  expect(captureCoachAccess()).toBeNull()
  await vi.waitFor(() => expect(ready).toHaveBeenCalledWith("READY"))
  expect(coachHistoryAllowed()).toBe(true)
  expect(captureCoachAccess()).toBeNull()
  expect(service).not.toHaveBeenCalled()
  resetAccountJournalProjection(owner)
  invalidate.mockImplementation(() => captureCoachAccess())
  // account-journal-record-service.hydrate notifies immediately before marking the list complete.
  setAccountJournalProjectionStatus(owner, "READY")
  markAccountJournalFullListConfirmed(owner)
  await Promise.resolve()
  expect(invalidate).toHaveLastReturnedWith(expect.any(Object))
  const access = capture()
  requestVerifiedAccountScopeRefresh()
  expect(coachHistoryAllowed()).toBe(false)
  expect(coachAccessCurrent(access)).toBe(false)
  expect(captureCoachAccess()).toBeNull()
})

it("rejects a positive cached revision without active storage consent or journal capability", async () => {
  await listen()
  for (const flag of ["healthStorage", "journalTextStorage", "operationsReady"]) {
    rpc.mockResolvedValueOnce({ data: { ...consent, [flag]: false }, error: null })
    await admit()
    expect(coachHistoryAllowed()).toBe(false)
    expect(captureCoachAccess()).toBeNull()
  }
  await admit()
  vi.stubEnv("VITE_KILL_ACCOUNT_JOURNAL", "true")
  expect(coachHistoryAllowed()).toBe(false)
  expect(captureCoachAccess()).toBeNull()
  expect(service).not.toHaveBeenCalled()
})

it("denies before withdrawal resolves, through failure and after regrant for an old handle", async () => {
  await listen()
  await admit()
  const access = capture()
  snapshot.mockClear()
  const response = saveAccountStorageConsent(consent, false, false)
  expect(coachHistoryAllowed()).toBe(false)
  expect(coachAccessCurrent(access)).toBe(false)
  expect(captureCoachAccess()).toBeNull()
  expect(await response).toMatchObject({ ok: false })
  expect(captureCoachAccess()).toBeNull()
  expect(snapshot).not.toHaveBeenCalled()
  releaseStorageTransmissionHold(owner)
  await admit()
  expect(coachAccessCurrent(access)).toBe(false)
  expect(coachAccessCurrent(capture())).toBe(true)
})

it("distinguishes an empty confirmed collection from unavailable or non-writable plans", async () => {
  await listen()
  await admit()
  snapshot.mockReturnValue({ ...view, status: "EMPTY", currentPlan: null })
  const access = capture()
  expect(coachAccessCurrent(access)).toBe(true)
  for (const changed of [{ status: "PENDING" }, { status: "CONFLICT" }, { status: "FAILED" },
    { status: "LOADING" }, { status: "AUTH_REQUIRED" }, { browserSupported: false }, { historyStatus: "FAILED" },
    { storageUnavailable: true }, { migrationRequired: true }, { legacyPending: true }, { confirmedDocument: null },
    { fingerprint: null }, { currentPlan: { kind: "evidence_required" } }]) {
    snapshot.mockReturnValue({ ...view, ...changed })
    expect(captureCoachAccess(), JSON.stringify(changed)).toBeNull()
    expect(coachAccessCurrent(access)).toBe(false)
  }
  service.mockReturnValue({ snapshot: () => view })
  expect(captureCoachAccess()).toBeNull()
})

async function setupCollection(beforeCommit?: () => void) {
  vi.stubGlobal("crypto", webcrypto)
  await listen()
  await admit()
  const { createAccountPlanCollectionService } = await import("./account-plan-collection-service")
  const { collectionMemoryBuffers, collectionServer } = await import("./account-plan-collection.test-support")
  const stores = collectionMemoryBuffers(), server = collectionServer()
  const collection = createAccountPlanCollectionService({
    ownerId: owner, isCurrent: () => activeLocalAccount() === owner,
    changed: () => window.dispatchEvent(new Event("trainoracle:account-plan-changed")),
    client: { ...server.client, async commit(request, beforeSend) {
      beforeCommit?.()
      if (!beforeSend?.()) throw Error("STALE")
      return server.client.commit(request)
    } },
    buffers: stores.dependencies, legacyBuffer: stores.legacy.buffer, runExclusive: run => run(),
  })
  cleanup.push(collection.close)
  service.mockReturnValue(collection)
  return { collection, server }
}

it("waits for the real collection service to confirm EMPTY without initiating a read or write", async () => {
  const { collection, server } = await setupCollection()
  expect(captureCoachAccess()).toBeNull()
  expect(server.client.readIndex).not.toHaveBeenCalled()
  expect(await collection.hydrate()).toBe(true)
  expect(collection.snapshot().status).toBe("EMPTY")
  const access = capture()
  expect(coachAccessCurrent(access)).toBe(true)
  expect(server.client.readIndex).toHaveBeenCalledOnce()
  expect(server.commits).toHaveLength(0)
  collection.close()
  expect(coachAccessCurrent(access)).toBe(false)
})

it("can retry failed collection history while journals are loading, but cannot publish until both are ready", async () => {
  const { collection, server } = await setupCollection()
  const { stateFixture } = await import("../plan-beta-store.test-fixture")
  const { accountPlanEntry, emptyAccountPlanDocument } = await import("./account-plan-document-schema")
  const state = stateFixture()
  if (state.version !== 3) throw Error("Expected a v3 plan")
  const doc = emptyAccountPlanDocument()
  doc.data.plans.push({ ...accountPlanEntry({ state, evidence: null }), archivedAt: new Date().toISOString() })
  server.seed(doc)
  resetAccountJournalProjection(owner)
  const observed: string[] = []
  cleanup.push(subscribeCoachAccess(() => {
    observed.push(collection.snapshot().historyStatus + ":" + coachHistoryAllowed())
  }))
  expect(coachHistoryAllowed()).toBe(true)
  expect(await collection.hydrate()).toBe(true)
  vi.mocked(server.client.readPart).mockRejectedValueOnce(Error("UNAVAILABLE"))
  expect(await ensureAccountPlanHistory()).toBe(false)
  expect(observed).toContain("LOADING:true")
  expect(observed.at(-1)).toBe("FAILED:true")
  expect(captureCoachAccess()).toBeNull()
  expect(coachHistoryAllowed()).toBe(true)
  expect(await ensureAccountPlanHistory()).toBe(true)
  expect(collection.snapshot().confirmedDocument).toEqual(doc)
  expect(captureCoachAccess()).toBeNull()
  setAccountJournalProjectionStatus(owner, "READY")
  markAccountJournalFullListConfirmed(owner)
  expect(coachAccessCurrent(capture())).toBe(true)
  expect(server.commits).toHaveLength(0)
})

it.each(["read", "write", "journal-before-send"] as const)("real collection SELECT and flush: %s", async mode => {
  const beforeCommit = vi.fn(() => {
    if (mode === "journal-before-send") window.dispatchEvent(new Event("trainoracle:account-journals-changed"))
  })
  const { collection, server } = await setupCollection(beforeCommit)
  const { stateFixture } = await import("../plan-beta-store.test-fixture")
  const state = stateFixture()
  if (state.version !== 3) throw Error("Expected a v3 plan")
  expect(await collection.hydrate()).toBe(true)
  const access = capture()
  const review = mode === "read" ? () => coachAccessCurrent(access) : captureCoachWrite(access)
  if (!review) throw Error("Expected a write review")
  const reviews: string[] = []
  const pendingReads: boolean[] = []
  const result = await collection.mutate({
    kind: "SELECT", packet: { state, evidence: null }, confirmsSelection: true,
    freshReview: () => {
      const status = collection.snapshot().status
      if (status === "PENDING") pendingReads.push(coachAccessCurrent(access) || captureCoachAccess() !== null
        || captureCoachWrite(access) !== null)
      const allowed = review()
      reviews.push(status + ":" + allowed)
      return allowed
    },
  }, collection.snapshot().fingerprint!)
  expect(reviews).toContain("EMPTY:true")
  expect(pendingReads.length).toBeGreaterThan(0)
  expect(pendingReads).not.toContain(true)
  expect(beforeCommit).toHaveBeenCalledTimes(mode === "read" ? 0 : 1)
  if (mode !== "read") expect(reviews).toContain("PENDING:true")
  if (mode !== "write") expect(reviews).toContain("PENDING:false")
  expect(result).toBe(mode === "write" ? "ACCOUNT" : "PENDING")
  expect(server.commits).toHaveLength(mode === "write" ? 1 : 0)
  expect(review()).toBe(false)
  expect(coachAccessCurrent(access)).toBe(false)
  if (mode === "write") expect(coachAccessCurrent(capture())).toBe(true)
})

it("replaces a confirmed plan through the account writer only after history is ready", async () => {
  const { collection, server } = await setupCollection()
  const { stateFixture } = await import("../plan-beta-store.test-fixture")
  const { accountPlanEntry, emptyAccountPlanDocument } = await import("./account-plan-document-schema")
  const state = stateFixture()
  if (state.version !== 3) throw Error("Expected a v3 plan")
  const doc = emptyAccountPlanDocument()
  const previous = accountPlanEntry({ state, evidence: null })
  doc.data.plans.push(previous)
  doc.data.currentPlanId = previous.planId
  server.seed(doc)
  expect(await collection.hydrate()).toBe(true)
  const early = captureCoachWrite(capture())!
  expect(early()).toBe(true)
  expect(await ensureAccountPlanHistory()).toBe(true)
  expect(early()).toBe(false)
  const review = captureCoachWrite(capture())!
  const writer = captureAccountPlanWrite("synthetic-plan")
  const next = { ...state, generatedAt: new Date(Date.parse(state.generatedAt) + 1000).toISOString() }
  expect(await writer?.save(next, [], review)).toBeNull()
  expect(server.commits).toHaveLength(1)
  expect(server.commits[0]?.journalGuard).toEqual([])
  expect(collection.snapshot().currentPlan?.planId).toBe(accountPlanEntry({ state: next, evidence: null }).planId)
  expect(collection.snapshot().confirmedDocument?.data.plans.find(row => row.planId === previous.planId)?.archivedAt)
    .toEqual(expect.any(String))
  expect(review()).toBe(false)
})

function publishPlan(status: string, fingerprint = view.fingerprint) {
  snapshot.mockReturnValue({ ...view, status, fingerprint })
  window.dispatchEvent(new Event("trainoracle:account-plan-changed"))
}

it("binds only a live access and the latest reviewed write to one observed pending transition", async () => {
  await listen()
  await admit()
  const access = capture()
  expect(captureCoachWrite({ ...access })).toBeNull()
  const unreviewed = captureCoachWrite(access)!
  publishPlan("PENDING")
  expect(unreviewed()).toBe(false)
  expect(captureCoachWrite(access)).toBeNull()
  publishPlan("READY")
  const next = capture()
  const old = captureCoachWrite(next)!
  expect(old()).toBe(true)
  const review = captureCoachWrite(next)!
  expect(old()).toBe(false)
  expect(review()).toBe(true)
  publishPlan("PENDING")
  expect(review()).toBe(true)
  expect(review()).toBe(true)
  expect(coachAccessCurrent(next)).toBe(false)
  expect(captureCoachWrite(next)).toBeNull()
  publishPlan("PENDING")
  expect(review()).toBe(false)
  publishPlan("READY")
  expect(review()).toBe(false)
})

it("does not adopt a changed confirmed base or a silent pending state", async () => {
  await listen()
  await admit()
  const access = capture()
  snapshot.mockReturnValue({ ...view, fingerprint: "different" })
  expect(captureCoachWrite(access)).toBeNull()
  snapshot.mockReturnValue(view)
  const review = captureCoachWrite(capture())!
  expect(review()).toBe(true)
  publishPlan("PENDING", "different")
  snapshot.mockReturnValue({ ...view, status: "PENDING" })
  expect(review()).toBe(false)
  publishPlan("READY")
  const silent = captureCoachWrite(capture())!
  expect(silent()).toBe(true)
  snapshot.mockReturnValue({ ...view, status: "PENDING" })
  expect(silent()).toBe(false)
  publishPlan("PENDING")
  expect(silent()).toBe(false)
})

it.each(["scope", "auth", "consent", "withdraw", "quarantine", "offline", "journal", "service",
  "fingerprint", "conflict", "unsubscribe"] as const)("revokes a pending write permanently on %s", async reason => {
  const { stop } = await listen()
  await admit()
  const original = service()
  const review = captureCoachWrite(capture())!
  expect(review()).toBe(true)
  publishPlan("PENDING")
  expect(review()).toBe(true)
  switch (reason) {
    case "scope":
      setActiveLocalAccount(null)
      setActiveLocalAccount(owner)
      markAccountJournalFullListConfirmed(owner)
      break
    case "auth": setAccountAuthState("RESOLVING"); break
    case "consent": rememberStorageConsentRevision(owner, 4); break
    case "withdraw": holdStorageTransmission(owner); break
    case "quarantine": localStorage.setItem(AUTH_SESSION_QUARANTINE_KEY, "unverified"); break
    case "offline": window.dispatchEvent(new Event("offline")); break
    case "journal": window.dispatchEvent(new Event("trainoracle:account-journals-changed")); break
    case "service": service.mockReturnValue({ ...original }); break
    case "fingerprint": snapshot.mockReturnValue({ ...view, status: "PENDING", fingerprint: "new" }); break
    case "conflict": publishPlan("CONFLICT"); break
    case "unsubscribe": stop(); break
  }
  expect(review()).toBe(false)
  releaseStorageTransmissionHold(owner)
  localStorage.removeItem(AUTH_SESSION_QUARANTINE_KEY)
  rememberStorageConsentRevision(owner, consent.revision)
  service.mockReturnValue(original)
  snapshot.mockReturnValue({ ...view, status: "PENDING" })
  expect(review()).toBe(false)
})

it("invalidates without reading payloads on a cross-tab consent change; requires scope recheck", async () => {
  const { invalidate } = await listen()
  await admit()
  const access = capture()
  invalidate.mockClear()
  rememberStorageConsentRevision(owner, 4)
  expect(captureCoachAccess()).toBeNull()
  window.dispatchEvent(new StorageEvent("storage", { key: "trainoracle.storage-consent-revision.v1:" + owner }))
  expect(invalidate).toHaveBeenCalledOnce()
  expect(coachAccessCurrent(access)).toBe(false)
  expect(captureCoachAccess()).toBeNull()
  rememberStorageConsentRevision(owner, 3)
  expect(captureCoachAccess()).toBeNull()
  setActiveLocalAccount(null)
  await admit()
  expect(coachAccessCurrent(capture())).toBe(true)
})

it("stops on quarantine, unreadable storage, offline state or terminal owner deletion", async () => {
  await listen()
  await admit()
  const access = capture()
  localStorage.setItem(AUTH_SESSION_QUARANTINE_KEY, "unverified")
  expect(coachHistoryAllowed()).toBe(false)
  expect(coachAccessCurrent(access)).toBe(false)
  localStorage.removeItem(AUTH_SESSION_QUARANTINE_KEY)
  const read = vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => { throw Error("unavailable") })
  expect(coachHistoryAllowed()).toBe(false)
  expect(captureCoachAccess()).toBeNull()
  read.mockRestore()
  const online = vi.spyOn(navigator, "onLine", "get").mockReturnValue(false)
  expect(coachHistoryAllowed()).toBe(false)
  expect(captureCoachAccess()).toBeNull()
  online.mockRestore()
  expect(activeLocalAccount()).toBe(owner)
  const other = "a2222222-2222-4222-8222-222222222222"
  setActiveLocalAccount(other)
  resetAccountJournalProjection(other)
  markAccountJournalFullListConfirmed(other)
  setAccountJournalProjectionStatus(other, "READY")
  rpc.mockResolvedValueOnce({ data: { ...consent, userId: other }, error: null })
  await loadAccountStorageConsent(other)
  const otherAccess = capture()
  closeAccountDeletionBoundary(other, "2026-01-01T00:00:00.000Z")
  expect(coachHistoryAllowed()).toBe(false)
  expect(coachAccessCurrent(otherAccess)).toBe(false)
  expect(captureCoachAccess()).toBeNull()
})

it("drops late setup and cleans up subscriptions, including concurrent readers", async () => {
  const late = vi.fn()
  subscribeCoachAccess(late)()
  await vi.dynamicImportSettled()
  expect(late).not.toHaveBeenCalled()
  await admit()
  const first = await listen(), second = await listen(false)
  const access = capture()
  first.stop()
  first.invalidate.mockClear()
  window.dispatchEvent(new Event("trainoracle:account-plan-changed"))
  expect(first.invalidate).not.toHaveBeenCalled()
  expect(second.invalidate).toHaveBeenCalledOnce()
  expect(coachAccessCurrent(access)).toBe(false)
  const next = capture()
  second.stop()
  window.dispatchEvent(new Event("trainoracle:account-journals-changed"))
  await Promise.resolve()
  expect(second.invalidate).toHaveBeenCalledOnce()
  expect(coachAccessCurrent(next)).toBe(false)
  expect(captureCoachAccess()).toBeNull()
})

it("does not start watchers, access storage or create an account service on import", async () => {
  vi.resetModules()
  const watch = vi.spyOn(window, "addEventListener")
  const read = vi.spyOn(Storage.prototype, "getItem")
  const write = vi.spyOn(Storage.prototype, "setItem")
  await import("./coach-access")
  expect(watch).not.toHaveBeenCalled()
  expect(read).not.toHaveBeenCalled()
  expect(write).not.toHaveBeenCalled()
  expect(service).not.toHaveBeenCalled()
  expect(rpc).not.toHaveBeenCalled()
})
