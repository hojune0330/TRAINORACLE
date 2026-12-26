import { webcrypto } from "node:crypto"
import React from "react"
import { act, cleanup as cleanupViews, render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { initializeCanonicalJournalFixture } from "../../test/canonical-journal-fixture"
import { saveSelectedPlanCandidate } from "../../screens/plan-beta/plan-selection"
import { catalogCycleDraftSourceStillCurrent } from "../catalog-cycle-draft"
import { generatePlanFromDraft, matchesCyclePreview } from "../plan-beta-flow"
import { activePlanBetaStorageKey, readArchivedOriginalPlans, readPlanBetaStateFromStorage, savePlanProgressWithLock } from "../plan-beta-store"
import type { PlanBetaIntake, PlanBetaStateV3 } from "../plan-beta-schema"
import { isoShift } from "../dates"
import { FIELD_PROVENANCE } from "../field-provenance"
import type { PostSessionEntry } from "../journal-schema"
import { createPlannedSessionLogDraft } from "../planned-session-link"
import { setAccountAuthState } from "./account-auth-state"
import type { AccountJournalRequest } from "./account-journal-api"
import { accountJournalBackupReady, accountJournalProjectionStatus, currentConfirmedAccountJournalVersions,
  readAccountJournalProjection } from "./account-journal-projection"
import { accountJournalRecordSchema, type AccountJournalRecord } from "./account-journal-record-schema"
import { disposeAccountJournalRecords, hydrateAccountJournalRecords, persistAccountJournalRecord } from "./account-journal-record-service"
import type { AccountPlanCollectionPart } from "./account-plan-collection-buffer"
import type { AccountPlanCollectionCommit } from "./account-plan-collection-transfer"
import { createCollectionPreparationMemory } from "./account-plan-collection-preparation.test-support"
import { accountLowerDoseSelection, projectLowerDoseJournal, splitAccountPlanCollection,
  validateAccountPlanCollectionUpdate, validateLowerDoseJournalFacts } from "./account-plan-collection-schema"
import { COLLECTION_OWNER as owner, collectionMemoryStore, collectionServer } from "./account-plan-collection.test-support"
import { ensureAccountPlanHistory } from "./account-plan-domain"
import { accountPlanService, disposeAccountPlans } from "./account-plan-service"
import { captureCoachAccess, coachAccessCurrent, coachHistoryAllowed, subscribeCoachAccess } from "./coach-access"
import { activeLocalAccount, setActiveLocalAccount } from "./local-journal-ownership"
import { loadAccountStorageConsent, STORAGE_CONSENT_VERSION, type StorageConsent } from "./storage-consent"
import { requestVerifiedAccountScopeRefresh, startVerifiedAccountScope } from "./verified-account-scope"

// Only the host ports are doubles. In particular, use the real account singleton,
// projection, preview registry, selection lock, writer, outbox and transfer checks.
const ports = vi.hoisted(() => ({
  rpc: vi.fn(), invoke: vi.fn(), buffer: vi.fn(), preparation: vi.fn(),
}))
vi.mock("./config", () => ({ accountFeatureEnabled: () => true }))
// Lowering after two hard sessions is off in the product. Accounts can still hold
// plans that were lowered before, so these tests turn it on to build them.
vi.mock("../repeated-above-policy", () => ({ LOWER_AFTER_REPEATED_ABOVE: true }))
vi.mock("./supabase-client", () => ({ supabase: async () => ({
  rpc: ports.rpc, functions: { invoke: ports.invoke },
  auth: { getSession: async () => ({ data: { session: { user: { id: owner }, access_token: "synthetic-session" } }, error: null }) },
}) }))
vi.mock("./account-journal-draft-buffer", async original => ({
  ...await original<typeof import("./account-journal-draft-buffer")>(), createAccountDocumentBuffer: ports.buffer,
}))
vi.mock("./account-plan-collection-preparation", async original => ({
  ...await original<typeof import("./account-plan-collection-preparation")>(),
  createAccountPlanCollectionPreparationStore: ports.preparation,
}))

type JournalRow = { documentId: string; revision: number; document: AccountJournalRecord }
const originals = new Map<string, JournalRow>()
let server: ReturnType<typeof collectionServer>
const cleanup: (() => void)[] = []

function collection() {
  const service = accountPlanService()
  if (!service || !("loadHistory" in service)) throw Error("Expected an account collection")
  return service
}

function journalReply(request: AccountJournalRequest<AccountJournalRecord>) {
  if (request.action === "journalBodyPartSupport") return { kind: "journal-body-part-support", version: 1 }
  if (request.action === "list") {
    return { kind: "list", documents: structuredClone([...originals.values()]), nextCursor: null }
  }
  if (request.action !== "save") throw Error("Unexpected journal operation")
  const { documentId, operationId, expectedRevision } = request
  if ((originals.get(documentId)?.revision ?? 0) !== expectedRevision) throw Error("Stale journal")
  const document = accountJournalRecordSchema.parse(request.document)
  const revision = expectedRevision + 1
  originals.set(documentId, { documentId, revision, document: structuredClone(document) })
  return { kind: "saved", documentId, operationId, revision }
}

type PlanRequest =
  | { action: "readIndex" }
  | { action: "readPart"; partId: string; partKind: AccountPlanCollectionPart["kind"] }
  | { action: "receipt"; operationId: string }
  | { action: "stage"; ownerId: string; part: AccountPlanCollectionPart }
  | { action: "commit"; request: AccountPlanCollectionCommit }

async function planReply(body: PlanRequest) {
  const client = server.client
  switch (body.action) {
    case "readIndex": {
      const index = await client.readIndex()
      return index ? { kind: "index", ...index } : { kind: "missing" }
    }
    case "readPart": {
      const part = await client.readPart(owner, body.partKind, body.partId)
      return part ? { kind: "part", part } : { kind: "missing" }
    }
    case "receipt": {
      const receipt = await client.receipt(owner, body.operationId)
      return receipt ? { kind: "receipt", receipt } : { kind: "missing" }
    }
    case "stage":
      await client.stage(body.ownerId, body.part)
      return { kind: "staged" }
    case "commit": return client.commit(body.request)
  }
}

beforeEach(async () => {
  localStorage.clear()
  sessionStorage.clear()
  vi.stubEnv("VITE_FEATURE_ACCOUNT_JOURNAL", "true")
  vi.stubEnv("VITE_KILL_ACCOUNT_JOURNAL", "false")
  vi.stubEnv("VITE_ACCOUNT_JOURNAL_GATEWAY_URL", "")
  vi.stubGlobal("fetch", vi.fn(() => { throw Error("No network") }))
  vi.stubGlobal("crypto", webcrypto)
  // The journal uses Web Locks' two-argument overload, selection uses three.
  vi.stubGlobal("navigator", { onLine: true, locks: {
    request: async (_: string, options: unknown, run?: (lock: object) => unknown) =>
      typeof options === "function" ? options({}) : run!({}),
  } })
  await initializeCanonicalJournalFixture()
  vi.useFakeTimers({ toFake: ["Date"] })
  vi.setSystemTime(new Date("2027-01-04T03:00:00Z"))
  const consent: StorageConsent = { userId: owner, revision: 3, purposeVersion: STORAGE_CONSENT_VERSION,
    healthStorage: true, journalTextStorage: true, operationsReady: true, decidedAt: null, liveErasedAt: null, backupStatus: null }
  ports.rpc.mockResolvedValue({ data: consent, error: null })
  originals.clear()
  server = collectionServer()
  ports.invoke.mockImplementation(async (name, { body }) => {
    if (name === "account-plan-collection") return { data: await planReply(body), error: null }
    if (name !== "account-journal") throw Error("Unexpected service")
    // The empty account has no legacy plan document.
    if (body.action === "read") return { data: null, error: { context: new Response(null, { status: 404 }) } }
    return { data: journalReply(body), error: null }
  })
  ports.buffer.mockImplementation(() => collectionMemoryStore().buffer)
  ports.preparation.mockImplementation(() => createCollectionPreparationMemory().buffer)
  const invalidate = vi.fn(), ready = vi.fn()
  cleanup.push(subscribeCoachAccess(invalidate))
  await vi.waitFor(() => expect(invalidate).toHaveBeenCalled(), { timeout: 4000 })
  cleanup.push(startVerifiedAccountScope(ready, {
    onAuthChange: () => () => undefined,
    currentUser: async () => ({ id: owner, email: null, phone: null, provider: null }),
    loadPrivateProfileSetupStatus: async () => ({ ok: true, ready: true }),
    loadStorageConsent: loadAccountStorageConsent, setActiveLocalAccount, setAccountAuthState,
    isQuarantined: () => false, subscribeQuarantine: () => () => undefined,
  }))
  await vi.waitFor(() => expect(ready).toHaveBeenCalledWith("READY"))
  expect(await hydrateAccountJournalRecords()).toBe(true)
  expect(await collection().hydrate()).toBe(true)
  expect(collection().snapshot().status).toBe("EMPTY")
  expect(captureCoachAccess()).not.toBeNull()
})
afterEach(() => {
  for (const stop of cleanup.splice(0)) stop()
  disposeAccountPlans()
  disposeAccountJournalRecords()
  setActiveLocalAccount(null)
  setAccountAuthState("RESOLVING")
  localStorage.clear()
  sessionStorage.clear()
  vi.useRealTimers()
  expect(fetch).not.toHaveBeenCalled()
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

function generate(predecessor?: PlanBetaStateV3) {
  const startDate = predecessor ? "2027-01-11" : "2027-01-04"
  const draft: PlanBetaIntake = {
    startDate, eventGroup: "FIVE_K", eventDistanceM: 5000, competitionDivision: "OPEN",
    experienceBand: "DEVELOPING", availableDayCount: 4, requestedFrameLength: 7,
    trainingFocus: "VO2_INTENT", secondSessionMode: "SINGLE_SESSION_ONLY", trainingTimePreference: "EVENING",
    selectedDetailedTemplateRef: null,
    personalSchedule: { startDate, days: [1, 3, 4, 6].map(day => ({ date: isoShift(startDate, day - 1), slot: "PM", maxMinutes: 60 })) },
  }
  const plan = generatePlanFromDraft(draft, "NO_KNOWN_RISK", undefined, undefined, undefined, predecessor)
  if (plan.kind !== "generated") throw Error("Generate: " + plan.code)
  if (predecessor) expect(matchesCyclePreview(plan.cycleDraft!, plan.generated, plan.intake)).toBe(true)
  return plan
}

function choose(plan: ReturnType<typeof generate>, predecessor?: PlanBetaStateV3) {
  return saveSelectedPlanCandidate({ candidateId: plan.generated.candidates[0].candidateId, startDate: plan.intake.startDate! },
    plan.generated, plan.gate, plan.intake, plan.athleteEvidence, () => true, predecessor, plan.cycleDraft)
}

function currentPlan() {
  const read = readPlanBetaStateFromStorage()
  if (read.kind !== "loaded" || read.state.version !== 3) throw Error("Account plan: " + read.kind)
  return read.state
}

function observations(state: PlanBetaStateV3): PostSessionEntry[] {
  const savedAt = new Date().toISOString()
  return state.activePlan.sessions.filter(s => s.role === "QUALITY").map(s => {
    const draft = createPlannedSessionLogDraft(state, s, savedAt)!
    return { id: "cycle-" + draft.date + "-" + s.slot, kind: "post-session", date: draft.date, savedAt,
      syncState: "local", system: "", title: "", distanceKm: "", durationMin: "", avgPace: "", rpe: 9,
      memo: "", activityOutcome: "COMPLETED", planExecutionRelation: "AS_PLANNED", activitySlot: s.slot,
      painCheckStatus: "NO_SIGNAL_REPORTED", plannedSessionLink: draft.link,
      fieldProvenance: { rpe: { provenance: FIELD_PROVENANCE.explicit },
        activityOutcome: { provenance: FIELD_PROVENANCE.explicit }, activitySlot: { provenance: FIELD_PROVENANCE.explicit },
        painCheckStatus: { provenance: FIELD_PROVENANCE.explicit }, plannedSessionLink: { provenance: FIELD_PROVENANCE.explicit },
        planExecutionRelation: { provenance: FIELD_PROVENANCE.derived, derivationRuleId: "QUICK_PLAN_EXECUTION_RELATION_V2",
          derivedFrom: ["activityOutcome", "activitySlot", "plannedSessionLink"] } } }
  })
}

async function reopen() {
  const old = collection()
  disposeAccountPlans()
  disposeAccountJournalRecords()
  expect(await hydrateAccountJournalRecords()).toBe(true)
  expect(collection()).not.toBe(old)
  expect(await collection().hydrate()).toBe(true)
  expect(collection().snapshot()).toMatchObject({ status: "READY", historyStatus: "IDLE", historyLoaded: false })
  expect(accountJournalBackupReady()).toBe(true)
  return currentPlan()
}

async function firstWeek(withSignal = false) {
  const first = await choose(generate())
  if (first.kind !== "saved") throw Error("First week: " + first.code)
  expect(server.revision()).toBe(1)
  const state = currentPlan()
  vi.setSystemTime(new Date("2027-01-10T03:00:00Z"))
  for (const s of state.activePlan.sessions.filter(s => s.role !== "REST")) {
    const result = await savePlanProgressWithLock(state.activePlan.candidateId,
      { sessionDay: s.day, sessionSlot: s.slot, state: "COMPLETED" })
    if (result.kind !== "saved") throw Error("Progress: " + result.code)
  }
  const completed = currentPlan()
  expect(completed.progress).toHaveLength(4)
  const entries = observations(completed)
  expect(entries).toHaveLength(2)
  if (withSignal) entries[0] = { ...entries[0]!, painCheckStatus: "SIGNAL_REPORTED", painParts: { rKnee: 2 },
    fieldProvenance: { ...entries[0]!.fieldProvenance, painParts: { provenance: FIELD_PROVENANCE.explicit } } }
  for (const entry of entries) expect(await persistAccountJournalRecord(entry)).toEqual({ ok: true, storage: "ACCOUNT" })
  vi.setSystemTime(new Date("2027-01-11T03:00:00Z"))
  const predecessor = await reopen()
  expect(predecessor).toEqual(completed)
  expect(currentConfirmedAccountJournalVersions()).toHaveLength(2)
  return predecessor
}

it("keeps review-only planning after archiving the linked plan and reopening the account", async () => {
  await firstWeek(true)
  expect(await ensureAccountPlanHistory()).toBe(true)
  const view = collection().snapshot()
  expect(await collection().mutate({ kind: "ARCHIVE", planId: view.currentPlan!.planId }, view.fingerprint!)).toBe("ACCOUNT")
  const revision = server.revision()
  disposeAccountPlans()
  disposeAccountJournalRecords()
  expect(await hydrateAccountJournalRecords()).toBe(true)
  const { PlanBeta } = await import("../../screens/PlanBeta")
  const hydrate = vi.spyOn(collection(), "hydrate")
  const user = userEvent.setup()
  render(React.createElement(PlanBeta, {}))
  cleanup.unshift(cleanupViews)
  await act(async () => { expect(await hydrate.mock.results[0]?.value).toBe(true) })
  await act(async () => { expect(await ensureAccountPlanHistory()).toBe(true) })
  expect(collection().snapshot().currentPlan).toBeFalsy()
  expect(readArchivedOriginalPlans()).toMatchObject({ kind: "loaded", retainedPlans: 1 })
  expect(screen.getByRole("heading", { name: "지금 몸은 어때요?" })).toBeVisible()
  const archive = vi.spyOn(await import("../plan-beta-store"), "readArchivedOriginalPlans")
  archive.mockReturnValue({ kind: "unavailable" })
  await user.click(screen.getByRole("button", { name: /통증은 없고 몸 상태는 평소와 같아요/u }))
  expect(screen.getByRole("alert")).toHaveTextContent("수행 기록을 아직 확인하지 못했어요")
  expect(screen.queryByRole("checkbox", { name: /계획안은 미리보기/u })).toBeNull()
  expect(server.revision()).toBe(revision)
  archive.mockRestore()
  await user.click(screen.getByRole("button", { name: /통증은 없고 몸 상태는 평소와 같아요/u }))
  const confirm = await screen.findByRole("checkbox", { name: /계획안은 미리보기/u })
  expect(confirm).not.toBeChecked()
  const preview = screen.getByRole("button", { name: "계획안 만들기" })
  expect(preview).toBeDisabled()
  await user.click(confirm)
  await user.click(preview)
  expect(await screen.findByRole("heading", { name: "계획안을 만들었어요" })).toBeVisible()
  expect(screen.getByText(/01\/11 ~ 01\/17/u)).toBeVisible()
  expect(screen.queryByText(/01\/04 ~ 01\/10/u)).toBeNull()
  expect(screen.queryByRole("button", { name: "이 일정으로 시작" })).toBeNull()
  expect(collection().snapshot().currentPlan).toBeFalsy()
  expect(server.revision()).toBe(revision)
}, 45000)

it("selects an account successor after loading history and reopens it from the confirmed parts", async () => {
  const predecessor = await firstWeek()
  expect(Array.from(originals.values(), row => row.document.entry.syncState)).toEqual(["local", "local"])
  const projected = readAccountJournalProjection()
  expect(projected.map(entry => entry.syncState)).toEqual(["synced", "synced"])
  expect(await ensureAccountPlanHistory()).toBe(true)
  const before = collection().snapshot().confirmedDocument!
  const revision = server.revision()
  const plan = generate(predecessor)
  expect(plan.cycleSummary?.reducedCount).toBe(2)
  expect(await ensureAccountPlanHistory()).toBe(true)
  expect(matchesCyclePreview(plan.cycleDraft!, plan.generated, plan.intake)).toBe(true)
  const mutate = vi.spyOn(collection(), "mutate")
  const saved = await choose(plan, predecessor)
  if (saved.kind !== "saved") throw Error("Successor: " + saved.code)
  expect(mutate).toHaveBeenCalledOnce()
  expect(mutate.mock.calls[0]?.[0].kind).toBe("SELECT")
  expect(await mutate.mock.results[0]?.value).toBe("ACCOUNT")
  expect(server.revision()).toBe(revision + 1)
  expect(server.commits).toHaveLength(revision + 1)
  expect(server.commits.at(-1)?.journalGuard).toEqual(Array.from(originals.values(), ({ documentId, revision }) =>
    ({ documentId, revision })).sort((a, b) => a.documentId.localeCompare(b.documentId)))
  expect(localStorage.getItem(activePlanBetaStorageKey())).toBeNull()
  const next = await reopen()
  expect(readAccountJournalProjection()).toEqual(projected)
  expect(next).toEqual(saved.state)
  expect(next.activePlan.candidateId).toBe(plan.generated.candidates[0].candidateId)
  expect(next.progress).toEqual([])
  expect(await ensureAccountPlanHistory()).toBe(true)
  expect(readArchivedOriginalPlans()).toMatchObject({ kind: "loaded", plans: [predecessor] })
  const after = collection().snapshot().confirmedDocument!
  expect(validateAccountPlanCollectionUpdate(splitAccountPlanCollection(before), splitAccountPlanCollection(after))).toBe(true)
  expect(accountLowerDoseSelection(predecessor, next)).toEqual({ kind: "reduction", purposes: ["VO2_INTENT"] })
  const facts = Array.from(originals.values(), ({ document }) => {
    const fact = projectLowerDoseJournal(document)
    if (!fact?.entry) throw Error("Expected original linked evidence")
    return fact
  })
  expect(validateLowerDoseJournalFacts(before, next, ["VO2_INTENT"], facts, new Date())).toBe(true)
}, 30000)

it("rejects a synced display flag in a stored journal and never revives the preview on recovery", async () => {
  const predecessor = await firstWeek()
  expect(await ensureAccountPlanHistory()).toBe(true)
  const plan = generate(predecessor)
  const revision = server.revision()
  const [original] = [...originals.values()]
  if (!original) throw Error("Expected a saved journal")
  const document = { ...original.document, entry: { ...original.document.entry, syncState: "synced" as const } }
  expect(accountJournalRecordSchema.safeParse(document).success).toBe(false)
  expect(projectLowerDoseJournal(document)).toBeNull()
  originals.set(original.documentId, { ...original, document })
  expect(await hydrateAccountJournalRecords()).toBe(false)
  expect(accountJournalProjectionStatus()).toBe("FAILED")
  expect(currentConfirmedAccountJournalVersions()).toBeNull()
  expect(coachHistoryAllowed()).toBe(true)
  expect(captureCoachAccess()).toBeNull()
  expect(await choose(plan, predecessor)).toEqual({ kind: "rejected", code: "COACH_ACCESS_REQUIRED" })
  originals.set(original.documentId, original)
  expect(await hydrateAccountJournalRecords()).toBe(true)
  expect(captureCoachAccess()).not.toBeNull()
  expect(matchesCyclePreview(plan.cycleDraft!, plan.generated, plan.intake)).toBe(false)
  expect(await choose(plan, predecessor)).toEqual({ kind: "rejected", code: "CYCLE_EVIDENCE_CHANGED" })
  expect(server.commits).toHaveLength(revision)
  expect(currentPlan()).toEqual(predecessor)
}, 30000)

it.each(["after preview", "inside save"] as const)("first history read %s invalidates an earlier preview", async timing => {
  const predecessor = await firstWeek()
  const service = collection(), opening = service.snapshot()
  const revision = server.revision()
  const access = captureCoachAccess()!
  const plan = generate(predecessor)
  expect(plan.cycleSummary?.reducedCount).toBe(2)
  const matches = () => matchesCyclePreview(plan.cycleDraft!, plan.generated, plan.intake)
  const events: string[] = []
  cleanup.push(subscribeCoachAccess(() => {
    const view = service.snapshot()
    events.push(view.historyStatus + ":" + coachAccessCurrent(access))
  }))
  const mutate = vi.spyOn(service, "mutate")
  expect(coachAccessCurrent(access)).toBe(true)
  if (timing === "after preview") expect(await ensureAccountPlanHistory()).toBe(true)
  expect(matches()).toBe(timing === "inside save")
  const saved = await choose(plan, predecessor)
  expect(saved).toEqual({ kind: "rejected", code: timing === "after preview"
    ? "CYCLE_EVIDENCE_CHANGED" : "ACCOUNT_PLAN_REVIEW_REQUIRED" })
  expect(mutate).toHaveBeenCalledTimes(timing === "after preview" ? 0 : 1)
  expect(events[0]).toBe("LOADING:false")
  expect(events.at(-1)).toBe("READY:false")
  expect(service.snapshot().fingerprint).toBe(opening.fingerprint)
  expect(catalogCycleDraftSourceStillCurrent(predecessor, plan.cycleDraft!)).toBe(true)
  expect(matches()).toBe(false)
  expect(server.commits).toHaveLength(revision)
  expect(currentPlan()).toEqual(predecessor)
}, 30000)

function pause() {
  let release!: () => void
  const gate = new Promise<void>(resolve => { release = resolve })
  cleanup.push(release)
  return { gate, release }
}

function withdrawInOtherTab() {
  const key = "trainoracle.account.storage-withdrawal-pending." + owner
  act(() => {
    localStorage.setItem(key, "true")
    window.dispatchEvent(new StorageEvent("storage", { key, newValue: "true" }))
  })
  expect(coachHistoryAllowed()).toBe(false)
  expect(captureCoachAccess()).toBeNull()
  return key
}

// Pause only the real history loader's first part read, not the service or its events.
async function openShortcut(failRead = false) {
  const parts = collectionMemoryStore<AccountPlanCollectionPart>()
  const create = ports.buffer.getMockImplementation()!
  ports.buffer.mockImplementation((...args) => args[1] === "trainoracle-account-plan-collection-parts-v1"
    ? parts.buffer : create(...args))
  const predecessor = await firstWeek()
  ports.buffer.mockImplementation(create)
  const { PlanBeta } = await import("../../screens/PlanBeta")
  const service = collection(), revision = server.revision()
  const hydrate = vi.spyOn(service, "hydrate")
  const history = vi.spyOn(service, "loadHistory")
  const generateDraft = vi.spyOn(await import("../plan-beta-flow"), "generatePlanFromDraft")
  const select = vi.spyOn(await import("../../screens/plan-beta/plan-selection"), "saveSelectedPlanCandidate")
  const user = userEvent.setup()
  render(React.createElement(PlanBeta, {}))
  cleanup.unshift(cleanupViews)
  await act(async () => { expect(await hydrate.mock.results[0]?.value).toBe(true) })
  const button = await screen.findByRole("button", { name: "다음 계획안 만들기" }, { timeout: 5000 })
  expect(service.snapshot().historyStatus).toBe("IDLE")
  expect(history).not.toHaveBeenCalled()

  const { gate, release } = pause()
  const read = vi.mocked(parts.buffer.read)
  const actualRead = read.getMockImplementation()!
  read.mockImplementationOnce(async (...args) => {
    await gate
    if (failRead) throw Error("UNAVAILABLE")
    return actualRead(...args)
  })
  await user.click(button)
  expect(history).toHaveBeenCalledOnce()
  expect(service.snapshot()).toMatchObject({ historyStatus: "LOADING", historyLoaded: false })
  expect(screen.getByRole("region", { name: "이전 계획 확인" })).toHaveTextContent("과거 계획 불러오는 중 (0/1)")
  expect(screen.queryByRole("region", { name: "훈련 가능 일정" })).toBeNull()
  expect(screen.queryByRole("button", { name: "현재 계획으로 돌아가기" })).toBeNull()
  expect(screen.queryByRole("button", { name: /통증은 없고 몸 상태는 평소와 같아요/ })).toBeNull()
  expect(screen.queryByRole("button", { name: "이 일정으로 시작" })).toBeNull()
  expect(generateDraft).not.toHaveBeenCalled()
  expect(select).not.toHaveBeenCalled()
  expect(server.revision()).toBe(revision)
  return { user, predecessor, revision, service, history, generateDraft, select, release }
}

async function previewFromShortcut() {
  const context = await openShortcut()
  const { user, history, generateDraft, service, release, predecessor, revision } = context
  await act(async () => {
    release()
    expect(await history.mock.results[0]?.value).toBe(true)
  })
  expect(service.snapshot().historyStatus).toBe("READY")
  await user.click(await screen.findByRole("button", { name: "이 일정으로 정하기" }))
  expect(generateDraft).not.toHaveBeenCalled()
  await user.click(await screen.findByRole("button", { name: /통증은 없고 몸 상태는 평소와 같아요/ }))
  expect(generateDraft).toHaveBeenCalledOnce()
  expect(generateDraft.mock.calls[0]?.[5]).toEqual(predecessor)
  const result = generateDraft.mock.results[0]?.value
  if (result?.kind !== "generated") throw Error("Shortcut generation: " + result?.code)
  expect(result.cycleSummary?.reducedCount).toBe(2)
  const start = await screen.findByRole("button", { name: "이 일정으로 시작" })
  await user.click(screen.getByText("훈련 자세히"))
  const summary = screen.getByRole("region", { name: "이전 수행 반영" })
  if (!result.cycleSummary?.decision?.observation) throw Error("Expected a linked training observation")
  expect(summary).toBeVisible()
  expect(summary).toHaveTextContent("지난 훈련이 힘들어서 본운동을 줄여요.")
  expect(currentPlan()).toEqual(predecessor)
  expect(server.revision()).toBe(revision)
  return { ...context, result, start, observation: "지난 훈련이 힘들어서" }
}

it("PlanBeta shortcut loads history once, previews and saves the selected successor from ActivePlan", async () => {
  const { user, start, result, select, history, predecessor, revision } = await previewFromShortcut()
  await user.click(start)
  expect(select).toHaveBeenCalledOnce()
  expect(select.mock.calls[0]?.[1]).toBe(result.generated)
  expect(select.mock.calls[0]?.[7]).toBe(result.cycleDraft)
  await act(async () => {
    const saved = await select.mock.results[0]?.value
    if (saved?.kind !== "saved") throw Error("Shortcut save: " + saved?.code)
    expect(currentPlan()).toEqual(saved.state)
  })
  expect(await screen.findByRole("heading", { name: "7일 훈련 계획" })).toBeVisible()
  expect(screen.queryByRole("region", { name: "이전 수행 반영" })).toBeNull()
  expect(history).toHaveBeenCalledOnce()
  expect(server.commits).toHaveLength(revision + 1)
  expect(server.commits.at(-1)?.journalGuard).toHaveLength(2)
  expect(localStorage.getItem(activePlanBetaStorageKey())).toBeNull()
  cleanupViews()
  const next = await reopen()
  expect(next.activePlan.candidateId).toBe(result.generated.candidates[0].candidateId)
  expect(next.intake.startDate).toBe("2027-01-11")
  expect(accountLowerDoseSelection(predecessor, next)).toEqual({ kind: "reduction", purposes: ["VO2_INTENT"] })
  expect(await ensureAccountPlanHistory()).toBe(true)
  expect(readArchivedOriginalPlans()).toMatchObject({ kind: "loaded", plans: [predecessor] })
}, 45000)

it("PlanBeta shortcut ignores a late history response even if connectivity returned before completion", async () => {
  const { release, history, generateDraft, select, revision, predecessor } = await openShortcut()
  act(() => {
    Object.assign(navigator, { onLine: false })
    window.dispatchEvent(new Event("offline"))
  })
  expect(coachHistoryAllowed()).toBe(false)
  act(() => {
    Object.assign(navigator, { onLine: true })
    window.dispatchEvent(new Event("online"))
  })
  expect(coachHistoryAllowed()).toBe(true)
  await act(async () => {
    release()
    expect(await history.mock.results[0]?.value).toBe(true)
  })
  expect(captureCoachAccess()).not.toBeNull()
  expect(screen.getByRole("button", { name: "다음 계획안 만들기" })).toBeVisible()
  expect(screen.queryByRole("button", { name: "현재 계획으로 돌아가기" })).toBeNull()
  expect(screen.queryByRole("region", { name: "훈련 가능 일정" })).toBeNull()
  expect(generateDraft).not.toHaveBeenCalled()
  expect(select).not.toHaveBeenCalled()
  expect(currentPlan()).toEqual(predecessor)
  expect(server.revision()).toBe(revision)
}, 45000)

it("PlanBeta shortcut removes a preview on withdrawal and never restores it after the same owner returns", async () => {
  const { revision, result, start, predecessor, generateDraft, select, observation } = await previewFromShortcut()
  const assertRemoved = () => {
    expect(start.isConnected).toBe(false)
    expect(screen.queryByRole("button", { name: "이 일정으로 시작", hidden: true })).toBeNull()
    expect(document.querySelector('[aria-label="이전 수행 반영"]')).toBeNull()
    expect(document.body.textContent).not.toContain(observation)
    expect(matchesCyclePreview(result.cycleDraft!, result.generated, result.intake)).toBe(false)
  }
  const key = withdrawInOtherTab()
  assertRemoved()
  await act(async () => {
    localStorage.removeItem(key)
    window.dispatchEvent(new StorageEvent("storage", { key, oldValue: "true" }))
    requestVerifiedAccountScopeRefresh()
    await vi.waitFor(() => expect(activeLocalAccount()).toBe(owner))
    expect(await hydrateAccountJournalRecords()).toBe(true)
    expect(await collection().hydrate()).toBe(true)
  })
  act(() => {
    window.dispatchEvent(new Event("pageshow"))
    window.dispatchEvent(new Event("focus"))
  })
  expect(captureCoachAccess()).not.toBeNull()
  assertRemoved()
  expect(generateDraft).toHaveBeenCalledOnce()
  expect(select).not.toHaveBeenCalled()
  expect(currentPlan()).toEqual(predecessor)
  expect(server.revision()).toBe(revision)
}, 45000)

it("PlanBeta shortcut reports a failed first history read and can be retried without generating a plan", async () => {
  const { user, release, history, generateDraft, select, revision } = await openShortcut(true)
  await act(async () => {
    release()
    expect(await history.mock.results[0]?.value).toBe(false)
  })
  expect(screen.getByText(/과거 계획을 불러오지 못했어요/)).toBeVisible()
  expect(screen.getByRole("button", { name: "과거 계획 다시 불러오기" })).toBeEnabled()
  expect(screen.queryByRole("button", { name: "현재 계획으로 돌아가기" })).toBeNull()
  await user.click(screen.getByRole("button", { name: "다음 계획안 만들기" }))
  expect(history).toHaveBeenCalledTimes(2)
  await act(async () => { expect(await history.mock.results[1]?.value).toBe(true) })
  expect(await screen.findByRole("region", { name: "훈련 가능 일정" })).toBeVisible()
  expect(generateDraft).not.toHaveBeenCalled()
  expect(select).not.toHaveBeenCalled()
  expect(server.revision()).toBe(revision)
}, 45000)

it("PlanBeta shortcut hides the successor when consent is withdrawn during the pending receipt check", async () => {
  const { user, start, select, service, revision, observation } = await previewFromShortcut()
  const receipt = vi.mocked(server.client.receipt)
  const actual = receipt.getMockImplementation()!
  const { gate, release } = pause()
  const pending = vi.fn()
  receipt.mockImplementationOnce(async (...args) => {
    pending()
    await gate
    return actual(...args)
  })
  await user.click(start)
  await act(async () => { await vi.waitFor(() => expect(pending).toHaveBeenCalledOnce(), { timeout: 10000 }) })
  expect(select).toHaveBeenCalledOnce()
  expect(service.snapshot().status).toBe("PENDING")
  expect(coachHistoryAllowed()).toBe(true)
  withdrawInOtherTab()
  const stillShown = () => ({
    summary: screen.queryByRole("region", { name: "이전 수행 반영" }) !== null,
    observation: document.body.textContent?.includes(observation),
  })
  const afterWithdrawal = stillShown()
  const saved = await act(async () => {
    release()
    return await select.mock.results[0]!.value
  })
  if (saved.kind !== "rejected") throw Error("Unexpected selection after withdrawal")
  expect(server.commits).toHaveLength(revision)
  const hidden = { summary: false, observation: false }
  expect({ afterWithdrawal, afterRejection: stillShown() }, saved.code).toEqual({ afterWithdrawal: hidden, afterRejection: hidden })
}, 45000)
