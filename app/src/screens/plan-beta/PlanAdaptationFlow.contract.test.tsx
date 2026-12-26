import { initializeCanonicalJournalFixture } from "../../test/canonical-journal-fixture"
import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { AthleteRecord } from "../../domain/athlete-records"
import {
  createSelfReportedAthleteRecord,
  saveAthleteRecord,
} from "../../domain/athlete-records"
import { generatePlanFromDraft } from "../../domain/plan-beta-flow"
import { nextFrameWindow } from "../../domain/plan-schedule"
import { generateLegacyDetailedPlanFixture, restoreLegacyDetailedPlanFixture } from "../../domain/legacy-detailed-plan.test-fixture"
import { DETAILED_PRESCRIPTION_APPROVALS } from "../../domain/detailed-prescription-approvals"
import {
  savePlanBetaState,
  type PlanBetaState,
} from "../../domain/plan-beta-store"
import { saveSelectedPlanCandidate } from "./plan-selection"
import { PlanAdaptationFlow } from "./PlanAdaptationFlow"
import { PLAN_BETA_MUTATION_LOCK_NAME } from "../../domain/plan-mutation-lock"
import { createPlannedSessionLogDraft } from "../../domain/planned-session-link"
import { derivePlanCycleResponse } from "../../domain/plan-cycle-response"
import type { PostSessionEntry } from "../../domain/journal-schema"
import type { PlanSession } from "@impl/plan-generator/types"
import { PLAN_ADAPTATION_CONTEXT_STORAGE_KEY } from "../../domain/plan-adaptation-ui-context"
import { replacedReplanFixture } from "../../domain/execution-replan-lineage.test-fixture"
import type { PrepareNextFrameResult } from "../../domain/plan-adaptation-ui"
import { acceptPreparedNextFrameAdaptation, prepareNextFrameAdaptation, evaluateActivePlanAdaptationSafety } from "../../domain/plan-adaptation-ui"
import { stateFixture } from "../../domain/plan-beta-store.test-fixture"
import { planBetaStateV3Schema } from "../../domain/plan-beta-schema"
import { deriveCandidateId } from "@impl/plan-generator/candidate-identity"
import { setActiveLocalAccount } from "../../domain/account/local-journal-ownership"
import * as config from "../../domain/account/config"
import * as plans from "../../domain/account/account-plan-service"
import { rememberStorageConsentRevision } from "../../domain/account/storage-consent-revision"

const APPROVAL_5000 = DETAILED_PRESCRIPTION_APPROVALS.find(
  (approval) => approval.targetEventDistanceM === 5000,
)
if (APPROVAL_5000 === undefined) throw new TypeError("Expected approved 5000m fixture")
const TEMPLATE_5000 = {
  templateId: APPROVAL_5000.templateId,
  version: APPROVAL_5000.templateVersion,
  fingerprint: APPROVAL_5000.templateContentFingerprint,
} as const
const TEST_SYSTEM_TIME = new Date("2026-08-18T12:00:00.000Z")
let locksDescriptor: PropertyDescriptor | undefined

beforeEach(async () => {
  /* PB/SB recency and active-frame fixtures must not expire when the calendar advances. */
  vi.useFakeTimers({ toFake: ["Date"] })
  vi.setSystemTime(TEST_SYSTEM_TIME)
  window.localStorage.clear()
  window.sessionStorage.clear(); await initializeCanonicalJournalFixture()
  locksDescriptor = Object.getOwnPropertyDescriptor(navigator, "locks")
  Object.defineProperty(navigator, "locks", {
    configurable: true,
    value: {
      request: async (name: string, _options: unknown, callback: (lock: object | null) => unknown) => {
        expect(name).toBe(PLAN_BETA_MUTATION_LOCK_NAME)
        return callback({})
      },
    },
  })
})
afterEach(() => {
  if (locksDescriptor === undefined) Reflect.deleteProperty(navigator, "locks")
  else Object.defineProperty(navigator, "locks", locksDescriptor)
  cleanup()
  vi.restoreAllMocks()
  setActiveLocalAccount(null)
  vi.useRealTimers()
})

describe("next-frame adaptation flow", () => {
  it.each(["incomplete", "pain", "coach"])("does not offer the ordinary next-frame shortcut for %s", async kind => {
    vi.setSystemTime(new Date("2026-10-10T03:00:00.000Z"))
    const source = planBetaStateV3Schema.parse(stateFixture())
    if (kind === "coach") {
      const plan = source.activePlan
      if (!("formationKind" in plan.frame)) throw Error("Expected V3 frame")
      plan.selectionActor = "COACH"
      plan.candidateId = deriveCandidateId(plan.candidateId, { kind: plan.candidateKind,
        eventDistanceM: plan.eventDistanceM, selectedDetailedTemplateRef: plan.selectedDetailedTemplateRef,
        selectedEnergyIntent: plan.selectedEnergyIntent, sourceMode: plan.sourceMode,
        selectionAuthority: "COACH_REQUIRED", frame: plan.frame, sessions: plan.sessions })
    }
    const state = planBetaStateV3Schema.parse({ ...source,
      activePlan: { ...source.activePlan, selectionActor: kind === "coach" ? "COACH" : "SELF" },
      progress: kind === "incomplete" ? [] : [{ sessionDay: 1, sessionSlot: "AM", state: kind === "pain" ? "PAIN_CHECKIN" : "COMPLETED" }],
    })
    const next = vi.fn(), user = userEvent.setup()
    render(<PlanAdaptationFlow state={state} onPrepareNextFrame={next} onLoadPending={async () => null} />)
    await user.click(await screen.findByRole("button", { name: "이번 주기 기록 확인" }))
    expect(await screen.findByRole("heading", { name: "이번 주기 기록 요약" })).toBeVisible()
    expect(screen.queryByRole("button", { name: /다음 주기 계획 만들기/ })).toBeNull()
    expect(next).not.toHaveBeenCalled()
  })

  it("reloads pending in the new account even if the current state object stays identical", async () => {
    vi.spyOn(config, "accountFeatureEnabled").mockReturnValue(true)
    vi.spyOn(plans, "accountPlansEnabled").mockReturnValue(true)
    const a = "11111111-1111-4111-8111-111111111111", b = "22222222-2222-4222-8222-222222222222"
    rememberStorageConsentRevision(a, 1)
    setActiveLocalAccount(a)
    const state = stateFixture(), user = userEvent.setup()
    let resolve!: (value: null) => void
    const load = vi.fn().mockImplementationOnce(() => new Promise<null>(done => { resolve = done })).mockResolvedValue(null)
    render(<PlanAdaptationFlow state={state} onLoadPending={load} />)
    expect(screen.getByRole("button", { name: "이번 주기 기록 확인" })).toBeDisabled()
    await waitFor(() => expect(load).toHaveBeenCalledOnce())
    await act(async () => setActiveLocalAccount(b))
    expect(load).toHaveBeenCalledOnce()
    expect(screen.getByRole("button", { name: "이번 주기 기록 확인" })).toBeDisabled()
    await act(async () => {
      rememberStorageConsentRevision(b, 1)
      window.dispatchEvent(new Event(plans.ACCOUNT_PLAN_EVENT))
    })
    await waitFor(() => expect(load).toHaveBeenCalledTimes(2))
    await waitFor(() => expect(screen.getByRole("button", { name: "이번 주기 기록 확인" })).toBeEnabled())
    await act(async () => resolve(null))
    await user.click(screen.getByRole("button", { name: "이번 주기 기록 확인" }))
    expect(await screen.findByRole("heading", { name: "이번 주기 기록 요약" })).toBeVisible()
  })

  it("rechecks a successor accepted elsewhere at entry and at final ordinary selection", async () => {
    const initial = await createBoundActivePlan()
    const state = planBetaStateV3Schema.parse({ ...initial.state,
      progress: initial.state.activePlan.sessions.map(session => ({ sessionDay: session.day, sessionSlot: session.slot, state: "COMPLETED" })),
    })
    savePlanBetaState(state)
    vi.setSystemTime(new Date("2026-08-30T12:00:00.000Z"))
    const { earliest, continuedKey } = nextFrameWindow(state, "2026-08-30")
    const draft = { ...state.intake, startDate: earliest }
    expect(continuedKey).toBeTruthy()
    expect(generatePlanFromDraft(draft, "NO_KNOWN_RISK", undefined, undefined, undefined, state))
      .toMatchObject({ kind: "rejected", code: "CYCLE_GAP_REVIEW" })
    const generated = generatePlanFromDraft(draft, "NO_KNOWN_RISK", undefined, undefined, undefined, state, continuedKey)
    if (generated.kind !== "generated") throw Error("Expected ordinary next draft: " + generated.code)
    const safety = evaluateActivePlanAdaptationSafety(state, "NO_KNOWN_RISK", new Date())
    const result = await prepareNextFrameAdaptation({ state, reason: "EXPLICIT_REQUEST", record: null,
      safety, operationAt: new Date().toISOString() })
    if (result.kind !== "ready") throw Error(`Expected registered successor: ${result.code}`)
    localStorage.removeItem(PLAN_ADAPTATION_CONTEXT_STORAGE_KEY)
    const next = vi.fn(), user = userEvent.setup()
    render(<PlanAdaptationFlow state={state} onPrepareNextFrame={next} />)
    await openAdaptation(user)
    const action = await screen.findByRole("button", { name: /다음 주기 계획 만들기/ })
    expect((await acceptPreparedNextFrameAdaptation({ prepared: result.prepared, predecessorState: state,
      safety, operationAt: new Date().toISOString() })).kind).toBe("accepted")
    const before = Object.fromEntries(Object.entries(localStorage))
    await user.click(action)
    expect(await screen.findByRole("status")).toHaveTextContent("다음 주기에 사용할 계획안을 저장했어요")
    expect(next).not.toHaveBeenCalled()
    expect(await saveSelectedPlanCandidate({ candidateId: generated.generated.candidates[0].candidateId, startDate: "2026-08-30" },
      generated.generated, generated.gate, generated.intake, generated.athleteEvidence, () => true, state, generated.cycleDraft))
      .toEqual({ kind: "rejected", code: "PENDING_SUCCESSOR_EXISTS" })
    expect(Object.fromEntries(Object.entries(localStorage))).toEqual(before)
  })

  it("keeps archived same-cycle evidence visible in the real read-only flow and recovers after lookup fails", async () => {
    vi.setSystemTime(new Date("2026-10-10T03:00:00Z"))
    const f = replacedReplanFixture(), user = userEvent.setup()
    const entries = [{ ...f.entries[0]!, activityOutcome: "COMPLETED" as const, planExecutionRelation: "AS_PLANNED" as const,
      rpe: 3, fieldProvenance: { rpe: { provenance: "EXPLICIT" as const } } }]
    const props = { state: f.state, onLoadEntries: () => entries, onLoadPending: async () => null }
    const view = render(<PlanAdaptationFlow {...props} onLoadHistory={() => ({ kind: "unavailable" })} />)
    await user.click(screen.getByRole("button", { name: "이번 주기 기록 확인" }))
    expect(await screen.findByText("이전 계획의 기록 연결을 확인하지 못했어요")).toBeVisible()
    expect(screen.queryByText("현재 계획과 연결해 비교할 일지가 없어요")).toBeNull()
    view.rerender(<PlanAdaptationFlow {...props} onLoadHistory={() => ({ kind: "loaded", plans: f.archivedPlans })} />)
    expect(within(screen.getByRole("list", { name: /비교$/u })).getAllByRole("listitem")).toHaveLength(1)
    expect(screen.getByText("변경 전 계획의 같은 훈련 기준")).toBeVisible()
    expect(screen.getByRole("img", { name: /^힘든 정도 목표 .+, 이날 3$/u })).toBeVisible()
    expect(screen.queryByRole("button", { name: "이 다음 계획 선택하기" })).toBeNull()
  })

  it("does not offer a PB/SB route without an approved record-triggered transform", async () => {
    const user = userEvent.setup()
    const { state } = await createBoundActivePlan()
    render(<PlanAdaptationFlow state={state} />)
    await openAdaptation(user)
    expect(screen.queryByRole("button", { name: /최근 기록이 좋아졌어요/u })).not.toBeInTheDocument()
    expect(screen.getByRole("button", { name: /다음 계획을 조정하고 싶어요/u })).toBeEnabled()
  })

  it("recovers from preparation errors without leaving the user waiting", async () => {
    const user = userEvent.setup()
    const { state } = await createBoundActivePlan()
    const onPrepare = vi.fn(async () => { throw Error("synthetic preparation failure") })
    render(<PlanAdaptationFlow state={state} onPrepare={onPrepare} />)
    await openAdaptation(user)
    await chooseReduction(user)
    expect(await screen.findByRole("status")).toHaveTextContent("다음 계획안을 불러오지 못했어요")
    expect(screen.queryByText("다음 계획안을 확인하고 있어요.")).not.toBeInTheDocument()
    expect(screen.getByRole("button", { name: "기록 확인·다음 계획 조정" })).toBeEnabled()
  })

  it("ignores a late preparation response after going back and prevents double submissions", async () => {
    const user = userEvent.setup()
    const { state } = await createBoundActivePlan()
    let resolve!: (result: PrepareNextFrameResult) => void
    const onPrepare = vi.fn(() => new Promise<PrepareNextFrameResult>(done => { resolve = done }))
    render(<PlanAdaptationFlow state={state} onPrepare={onPrepare} />)
    await openAdaptation(user)
    await user.click(screen.getByRole("button", { name: /다음 계획을 조정하고 싶어요/u }))
    await user.click(screen.getByRole("button", { name: /통증은 없고 몸 상태는 평소와 같아요/u }))
    await user.dblClick(screen.getByRole("button", { name: /훈련량을 조금 줄인 다음 계획/u }))
    expect(onPrepare).toHaveBeenCalledTimes(1)
    await user.click(screen.getByRole("button", { name: "이전 단계" }))
    await act(async () => resolve({ kind: "unavailable", code: "TEST_LATE_RESPONSE" }))
    expect(screen.getByRole("heading", { name: "현재 몸 상태를 확인해 주세요" })).toBeVisible()
    expect(screen.queryByText(/다음 계획안을 만들지 못했어요/u)).not.toBeInTheDocument()
  })

  it("does not show an old preparation response after the current plan changes", async () => {
    const user = userEvent.setup()
    const { state } = await createBoundActivePlan()
    let resolve!: (result: PrepareNextFrameResult) => void
    const onPrepare = vi.fn(() => new Promise<PrepareNextFrameResult>(done => { resolve = done }))
    const view = render(<PlanAdaptationFlow state={state} onPrepare={onPrepare} />)
    await openAdaptation(user)
    await chooseReduction(user)
    view.rerender(<PlanAdaptationFlow state={{ ...state, generatedAt: "2026-08-19T00:00:00.000Z" }} onPrepare={onPrepare} />)
    await act(async () => resolve({ kind: "unavailable", code: "TEST_LATE_RESPONSE" }))
    expect(screen.queryByRole("heading", { name: "다음 계획 조정" })).not.toBeInTheDocument()
    await waitFor(() => expect(screen.getByRole("button", { name: "기록 확인·다음 계획 조정" })).toBeEnabled())
  })

  it("does not claim successful or failed storage when acceptance throws", async () => {
    const user = userEvent.setup()
    const { state } = await createBoundActivePlan()
    render(<PlanAdaptationFlow state={state} onAccept={async () => { throw Error("synthetic unknown acknowledgement") }} />)
    await openAdaptation(user)
    await chooseReduction(user)
    await user.click(await screen.findByRole("button", { name: "이 다음 계획 선택하기" }))
    expect(await screen.findByRole("status")).toHaveTextContent("저장됐는지 확인하지 못했어요")
    expect(screen.getByRole("button", { name: "기록 확인·다음 계획 조정" })).toBeEnabled()
  })

  it("reloads the saved pending plan on reopening after a lost acceptance response", async () => {
    const user = userEvent.setup()
    const { state } = await createBoundActivePlan()
    render(<PlanAdaptationFlow state={state} onAccept={async request => {
      expect((await acceptPreparedNextFrameAdaptation(request)).kind).toBe("accepted")
      throw Error("synthetic lost response after saved result")
    }} />)
    await openAdaptation(user)
    await chooseAndAcceptReduction(user)
    expect(await screen.findByRole("status")).toHaveTextContent("저장됐는지 확인하지 못했어요")
    await user.click(screen.getByRole("button", { name: "현재 계획으로 돌아가기" }))
    await openAdaptation(user)
    expect(await screen.findByRole("status")).toHaveTextContent("다음 주기에 사용할 계획안을 저장했어요")
    expect(screen.queryByRole("heading", { name: "조정 이유를 선택해 주세요" })).not.toBeInTheDocument()
  })

  it("does not treat a pending storage read failure as absence and retries on reopening", async () => {
    const user = userEvent.setup()
    const { state } = await createBoundActivePlan()
    const first = render(<PlanAdaptationFlow state={state} />)
    await openAdaptation(user)
    await chooseAndAcceptReduction(user)
    await screen.findByRole("status")
    first.unmount()
    const read = Storage.prototype.getItem
    let fail = true
    const spy = vi.spyOn(Storage.prototype, "getItem").mockImplementation(function (this: Storage, key) {
      if (fail && key === "trainoracle.plan-beta.adaptation.v1") throw Error("synthetic read failure")
      return read.call(this, key)
    })
    try {
      render(<PlanAdaptationFlow state={state} />)
      await openAdaptation(user)
      expect(await screen.findByRole("status")).toHaveTextContent("선택해 둔 다음 계획을 확인하지 못했어요")
      expect(screen.queryByRole("heading", { name: "조정 이유를 선택해 주세요" })).not.toBeInTheDocument()
      fail = false
      await user.click(screen.getByRole("button", { name: "현재 계획으로 돌아가기" }))
      await openAdaptation(user)
      expect(await screen.findByRole("status")).toHaveTextContent("다음 주기에 사용할 계획안을 저장했어요")
    } finally { spy.mockRestore() }
  })

  it("releases the new plan summary while obsolete preparation is still unresolved", async () => {
    const user = userEvent.setup()
    const { state } = await createBoundActivePlan()
    let resolve!: (result: PrepareNextFrameResult) => void
    const onPrepare = vi.fn(() => new Promise<PrepareNextFrameResult>(done => { resolve = done }))
    const view = render(<PlanAdaptationFlow state={state} onPrepare={onPrepare} />)
    await openAdaptation(user)
    await chooseReduction(user)
    const changed = replacedReplanFixture().state
    view.rerender(<PlanAdaptationFlow state={changed} onPrepare={onPrepare} />)
    await openAdaptation(user)
    expect(screen.getByRole("heading", { name: "이번 주기 기록 요약" })).toBeVisible()
    await act(async () => resolve({ kind: "unavailable", code: "TEST_OBSOLETE" }))
    expect(screen.getByRole("heading", { name: "이번 주기 기록 요약" })).toBeVisible()
  })

  it("does not let an obsolete request completion unlock a newer request", async () => {
    const user = userEvent.setup()
    const { state } = await createBoundActivePlan()
    const resolve: Array<(result: PrepareNextFrameResult) => void> = []
    const onPrepare = vi.fn(() => new Promise<PrepareNextFrameResult>(done => { resolve.push(done) }))
    const view = render(<PlanAdaptationFlow state={state} onPrepare={onPrepare} />)
    await openAdaptation(user)
    await chooseReduction(user)
    view.rerender(<PlanAdaptationFlow state={{ ...state, generatedAt: "2026-08-18T11:00:00.000Z" }} onPrepare={onPrepare} />)
    await openAdaptation(user)
    await chooseReduction(user)
    expect(onPrepare).toHaveBeenCalledTimes(2)
    await act(async () => resolve[0]!({ kind: "unavailable", code: "TEST_OBSOLETE" }))
    expect(screen.getByRole("button", { name: /훈련량을 조금 줄인 다음 계획/u })).toBeDisabled()
    await act(async () => resolve[1]!({ kind: "unavailable", code: "TEST_CURRENT" }))
    expect(await screen.findByRole("status")).toHaveTextContent("현재 조건에 맞는 다음 계획안을 만들지 못했어요")
  })

  it("explains missing comparison context before asking questions and keeps cycle evidence accessible", async () => {
    const user = userEvent.setup()
    const { state } = await createBoundActivePlan()
    window.localStorage.removeItem(PLAN_ADAPTATION_CONTEXT_STORAGE_KEY)
    const onPrepare = vi.fn()
    render(<PlanAdaptationFlow state={state} onPrepare={onPrepare} onLoadEntries={() => []} />)
    await openAdaptation(user)
    expect(screen.getByText(/비교할 다음 계획안을 불러오지 못했어요/u)).toBeVisible()
    expect(screen.queryByRole("button", { name: /최근 기록이 좋아졌어요/u })).not.toBeInTheDocument()
    expect(screen.queryByRole("button", { name: /다음 계획을 조정하고 싶어요/u })).not.toBeInTheDocument()
    expect(screen.getByRole("heading", { name: "이번 주기 기록 요약" })).toBeVisible()
    expect(onPrepare).not.toHaveBeenCalled()
  })

  it("does not promise a next-frame transform after manual replacements", async () => {
    const user = userEvent.setup()
    const { state } = replacedReplanFixture()
    const before = JSON.stringify(state)
    const onPrepare = vi.fn()
    render(<PlanAdaptationFlow state={state} onPrepare={onPrepare} onLoadEntries={() => []} />)
    await openAdaptation(user)
    expect(screen.getByText(/바꾼 훈련을 반영한 다음 주기 조정은 아직 지원하지 않아요/u)).toBeVisible()
    expect(screen.queryByRole("button", { name: /다음 계획을 조정하고 싶어요/u })).not.toBeInTheDocument()
    expect(screen.getByRole("heading", { name: "이번 주기 기록 요약" })).toBeVisible()
    expect(onPrepare).not.toHaveBeenCalled()
    expect(JSON.stringify(state)).toBe(before)
  })

  it("shows detailed-session RPE as an observation without inventing a planned RPE", async () => {
    const { state } = await createBoundActivePlan()
    const session = state.activePlan.sessions.find(item => item.prescription.kind === "PACE_TARGET")
    if (session === undefined) throw new Error("detailed fixture missing")
    const result = derivePlanCycleResponse([cycleEntry(state, session, 7)], state)
    expect(result).toMatchObject({ signal: "NO_COMPARABLE_RESULTS", comparableRpeCount: 0 })
    expect(result.rows[0]).toMatchObject({ actualRpe: 7, plannedRpe: null, comparison: "NO_PLANNED_RPE" })
  })

  it("shows repeated higher-effort evidence without offering less training, and still needs an explicit request", async () => {
    const user = userEvent.setup()
    const { state } = await createBoundActivePlan()
    const sessions = state.activePlan.sessions.filter(item => item.prescription.kind === "RPE_TIME_RANGE").slice(0, 2)
    expect(sessions).toHaveLength(2)
    const entries = sessions.map(session => cycleEntry(state, session, 9))
    vi.setSystemTime(new Date(entries[1]!.date + "T03:00:00Z"))
    const onPrepare = vi.fn(async () => ({ kind: "unavailable" as const, code: "TEST_ONLY" }))
    const before = JSON.stringify(state)
    render(<PlanAdaptationFlow state={state} onLoadEntries={() => entries} onPrepare={onPrepare} />)
    await openAdaptation(user)
    await user.click(screen.getByRole("button", { name: /이번 주기 수행 기록을 볼래요/u }))
    expect(screen.getByText("반복 기록의 힘든 정도가 계획보다 높았어요")).toBeVisible()
    expect(screen.getAllByText("계획보다 높음")).toHaveLength(2)
    expect(onPrepare).not.toHaveBeenCalled()
    expect(screen.queryByRole("button", { name: /훈련량을 줄인 계획안 확인/u })).toBeNull()
    expect(screen.getByRole("button", { name: /현재 기준 유지/u })).toBeVisible()
    await user.click(screen.getByRole("button", { name: "이전 단계" }))
    await user.click(screen.getByRole("button", { name: /다음 계획을 조정하고 싶어요/u }))
    expect(screen.getByRole("heading", { name: "현재 몸 상태를 확인해 주세요" })).toBeVisible()
    expect(onPrepare).not.toHaveBeenCalled()
    await user.click(screen.getByRole("button", { name: /통증은 없고 몸 상태는 평소와 같아요/u }))
    await user.click(screen.getByRole("button", { name: /훈련량을 조금 줄인 다음 계획/u }))
    await waitFor(() => expect(onPrepare).toHaveBeenCalledTimes(1))
    expect(onPrepare).toHaveBeenCalledWith(expect.objectContaining({ reason: "EXPLICIT_REQUEST", state }))
    expect(JSON.stringify(state)).toBe(before)
  })
  it("shows linked-cycle evidence without reading private text or increasing training", async () => {
    const user = userEvent.setup()
    const { state } = await createBoundActivePlan()
    render(<PlanAdaptationFlow state={state} onLoadEntries={() => []} />)

    await openAdaptation(user)
    await user.click(screen.getByRole("button", { name: /이번 주기 수행 기록을 볼래요/u }))

    expect(screen.getByRole("heading", { name: "이번 주기 기록 요약" })).toBeVisible()
    expect(screen.getByText("현재 계획과 연결해 비교할 일지가 없어요")).toBeVisible()
    expect(screen.getByText("비밀 메모는 읽지 않아요. 이 결과만으로 훈련량을 늘리지 않아요.")).toBeVisible()
    expect(screen.getByText(/이 결과만으로 훈련량을 늘리지 않/u)).toBeVisible()
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument()
  })

  it("uses one decision per step, offers no raw text field, and keeps a no-op unchanged", async () => {
    const user = userEvent.setup()
    const { state } = await createBoundActivePlan()
    render(<PlanAdaptationFlow state={state} />)

    await openAdaptation(user)
    expect(screen.getByRole("heading", { name: "조정 이유를 선택해 주세요" })).toBeVisible()
    expect(screen.queryByText("훈련량을 조금 줄인 다음 계획")).not.toBeInTheDocument()
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument()

    await user.click(screen.getByRole("button", { name: /다음 계획을 조정하고 싶어요/u }))
    expect(screen.getByRole("heading", { name: "현재 몸 상태를 확인해 주세요" })).toBeVisible()
    expect(screen.queryByText("훈련량을 조금 줄인 다음 계획")).not.toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: /통증은 없고 몸 상태는 평소와 같아요/u }))
    expect(screen.getByRole("heading", { name: "다음 계획의 기준을 선택해 주세요" })).toBeVisible()
    expect(screen.queryByText("최근 기록이 좋아졌어요")).not.toBeInTheDocument()
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument()

    await user.click(screen.getByRole("button", { name: /현재 계획과 같은 기준 유지/u }))
    expect(screen.getByRole("status")).toHaveTextContent("새 계획안은 만들지 않았고 현재 계획도 그대로")
  })

  it("shows only strictly eligible same-event PB/SB records before the volume choice", async () => {
    const user = userEvent.setup()
    const { state } = await createBoundActivePlan("CONSERVATIVE")
    const now = new Date("2026-08-18T12:00:00.000Z")
    const scopedState = { ...state, generatedAt: "2026-08-10T12:00:00.000Z" }
    const records = [
      athleteRecord("same-day", 5000, "2026-08-10", now),
      athleteRecord("eligible", 5000, "2026-08-11", now),
      athleteRecord("wrong-event", 1500, "2026-08-11", now),
    ]
    render(<PlanAdaptationFlow state={scopedState} onLoadRecords={() => records} />)

    await openAdaptation(user)
    await user.click(screen.getByRole("button", { name: /최근 기록이 좋아졌어요/u }))

    expect(screen.getByRole("button", { name: /5000m.*2026-08-11/u })).toBeVisible()
    expect(screen.queryByText("2026-08-10 달성", { exact: false })).not.toBeInTheDocument()
    expect(screen.queryByText("1500m", { exact: false })).not.toBeInTheDocument()

    await user.click(screen.getByRole("button", { name: /5000m.*2026-08-11/u }))
    expect(screen.getByRole("heading", { name: "현재 몸 상태를 확인해 주세요" })).toBeVisible()
    await user.click(screen.getByRole("button", { name: /통증은 없고 몸 상태는 평소와 같아요/u }))
    expect(screen.getByRole("heading", { name: "다음 계획의 기준을 선택해 주세요" })).toBeVisible()
  })

  it("reviews only changed sessions and accepts a SELF proposal without a second schedule", async () => {
    const user = userEvent.setup()
    const { state } = await createBoundActivePlan()
    render(<PlanAdaptationFlow state={state} />)

    await openAdaptation(user)
    await user.click(screen.getByRole("button", { name: /다음 계획을 조정하고 싶어요/u }))
    await user.click(screen.getByRole("button", { name: /통증은 없고 몸 상태는 평소와 같아요/u }))
    await user.click(screen.getByRole("button", { name: /훈련량을 조금 줄인 다음 계획/u }))

    const changedSection = (await screen.findByRole("heading", { name: "바뀌는 것" })).parentElement
    if (changedSection === null) throw new Error("Changed-session section missing")
    const changedSessions = within(changedSection).getAllByRole("listitem")
    expect(changedSessions).toHaveLength(3)
    expect(within(changedSection).getByText(/1일째 오전 이지런/u)).toBeVisible()
    expect(within(changedSection).getByText(/5일째 오전 이지런/u)).toBeVisible()
    expect(within(changedSection).getByText(/7일째 오전 이지런/u)).toBeVisible()
    expect(within(changedSection).queryByText(/9일째/u)).not.toBeInTheDocument()
    const metadataTokens = [...changedSection.querySelectorAll(".plan-adaptation__metadata-token")]
      .map((token) => token.textContent)
    expect(metadataTokens).toContain("35min")
    for (const session of changedSessions) {
      expect(session).toHaveTextContent(/전체 35–60min @ RPE 3–4 → 전체 35min @ RPE 3–4/u)
    }
    const unchangedSection = screen.getByRole("heading", { name: "그대로인 것" }).parentElement
    if (unchangedSection === null) throw new Error("Unchanged-session section missing")
    expect(within(unchangedSection).getByText(/훈련 날짜와 종류, 지금 계획과 진행 기록은 그대로/u)).toBeVisible()
    expect(screen.getByRole("heading", { name: "이유와 기록 출처" })).toBeVisible()
    expect(screen.getByRole("heading", { name: "불확실한 점" })).toBeVisible()
    expect(screen.queryByRole("list", { name: "날짜별 계획 미리보기" })).not.toBeInTheDocument()

    await user.click(screen.getByRole("button", { name: "이 다음 계획 선택하기" }))
    expect(await screen.findByRole("status")).toHaveTextContent("현재 계획과 진행 기록은 그대로예요")
  })

  it("keeps coach-required context read-only until an authenticated coach connection exists", async () => {
    const user = userEvent.setup()
    const { state } = await createBoundActivePlan()
    render(
      <PlanAdaptationFlow
        state={state}
        onPrepare={async () => ({ kind: "unavailable", code: "COACH_CONNECTION_REQUIRED" })}
      />,
    )

    await openAdaptation(user)
    await user.click(screen.getByRole("button", { name: /다음 계획을 조정하고 싶어요/u }))
    await user.click(screen.getByRole("button", { name: /통증은 없고 몸 상태는 평소와 같아요/u }))
    await user.click(screen.getByRole("button", { name: /훈련량을 조금 줄인 다음 계획/u }))

    expect(await screen.findByRole("status")).toHaveTextContent("인증된 지도자 연결이 없어")
    expect(screen.queryByRole("button", { name: "이 다음 계획 선택하기" })).not.toBeInTheDocument()
  })

  it("uses real D9 and active-plan hold results without blaming the athlete", async () => {
    const user = userEvent.setup()
    const { state } = await createBoundActivePlan()
    const firstSession = state.activePlan.sessions[0]
    if (firstSession === undefined) throw new Error("Expected an active session")
    const heldState: PlanBetaState = {
      ...state,
      progress: [{
        sessionDay: firstSession.day,
        sessionSlot: firstSession.slot,
        state: "PAIN_CHECKIN",
      }],
    }
    const firstRender = render(<PlanAdaptationFlow state={state} />)

    await openAdaptation(user)
    await user.click(screen.getByRole("button", { name: /다음 계획을 조정하고 싶어요/u }))
    await user.click(screen.getByRole("button", { name: /통증·부상·몸 이상이 있거나 잘 모르겠어요/u }))

    expect(await screen.findByRole("status")).toHaveTextContent("현재 안전 상태를 먼저 확인해야 해서")
    firstRender.unmount()
    render(<PlanAdaptationFlow state={heldState} />)
    await openAdaptation(user)
    await user.click(screen.getByRole("button", { name: /다음 계획을 조정하고 싶어요/u }))
    await user.click(screen.getByRole("button", { name: /통증은 없고 몸 상태는 평소와 같아요/u }))
    await user.click(screen.getByRole("button", { name: /훈련량을 조금 줄인 다음 계획/u }))

    await waitFor(() => {
      expect(screen.getByRole("status")).toHaveTextContent("안전 상태를 다시 확인해야 해서")
    })
    expect(screen.queryByRole("button", { name: "이 다음 계획 선택하기" })).not.toBeInTheDocument()
  })

  it("ignores an old pending envelope when a later frame reuses the candidate ID", async () => {
    const user = userEvent.setup()
    const fixture = await createBoundActivePlan()
    const stateA = { ...fixture.state, generatedAt: "2026-08-01T00:00:00.000Z" }
    expect(savePlanBetaState(stateA)).toEqual({ ok: true })
    const firstRender = render(<PlanAdaptationFlow state={stateA} />)

    await openAdaptation(user)
    await chooseAndAcceptReduction(user)
    expect(await screen.findByRole("status")).toHaveTextContent("현재 계획과 진행 기록은 그대로예요")
    firstRender.unmount()

    const sameFrameReload = render(<PlanAdaptationFlow state={stateA} />)
    await openAdaptation(user)
    expect(await screen.findByRole("status")).toHaveTextContent("다음 주기에 사용할 계획안을 저장했어요")
    sameFrameReload.unmount()

    const laterFrame = { ...stateA, generatedAt: "2026-08-02T00:00:00.000Z" }
    expect(laterFrame.activePlan.candidateId).toBe(stateA.activePlan.candidateId)
    expect(savePlanBetaState(laterFrame)).toEqual({ ok: true })
    const activeBytes = window.localStorage.getItem("trainoracle.plan-beta.v1")
    const laterRender = render(<PlanAdaptationFlow state={laterFrame} />)

    await openAdaptation(user)
    expect(screen.getByRole("heading", { name: "조정 이유를 선택해 주세요" })).toBeVisible()
    expect(screen.queryByText(/다음 주기에 사용할 계획안을 저장했어요/u)).not.toBeInTheDocument()
    await chooseAndAcceptReduction(user)
    expect(await screen.findByRole("status")).toHaveTextContent("현재 계획과 진행 기록은 그대로예요")
    expect(window.localStorage.getItem("trainoracle.plan-beta.v1")).toBe(activeBytes)
    laterRender.unmount()

    render(<PlanAdaptationFlow state={laterFrame} />)
    await openAdaptation(user)
    expect(await screen.findByRole("status")).toHaveTextContent("다음 주기에 사용할 계획안을 저장했어요")
    expect(window.localStorage.getItem("trainoracle.plan-beta.v1")).toBe(activeBytes)
  })
})

function cycleEntry(state: PlanBetaState, session: PlanSession, rpe: number): PostSessionEntry {
  const draft = createPlannedSessionLogDraft(state, session, new Date().toISOString())
  if (draft === null) throw new Error("cycle entry link missing")
  return {
    id: `cycle-${session.day}-${session.slot}`, kind: "post-session", date: draft.date,
    savedAt: new Date().toISOString(), syncState: "local", system: "", title: "",
    distanceKm: "", durationMin: "", avgPace: "", memo: "", rpe,
    fieldProvenance: { rpe: { provenance: "EXPLICIT" } }, plannedSessionLink: draft.link,
  }
}

async function openAdaptation(user: ReturnType<typeof userEvent.setup>): Promise<void> {
  const action = screen.getByRole("button", { name: /^(기록 확인·다음 계획 조정|선택한 다음 계획 보기|이번 주기 기록 확인)$/u })
  await waitFor(() => expect(action).toBeEnabled())
  await user.click(action)
  await waitFor(() => expect(action).toHaveAttribute("aria-expanded", "true"))
}

async function chooseAndAcceptReduction(user: ReturnType<typeof userEvent.setup>): Promise<void> {
  await chooseReduction(user)
  await user.click(await screen.findByRole("button", { name: "이 다음 계획 선택하기" }))
}

async function chooseReduction(user: ReturnType<typeof userEvent.setup>): Promise<void> {
  await user.click(screen.getByRole("button", { name: /다음 계획을 조정하고 싶어요/u }))
  await user.click(screen.getByRole("button", { name: /통증은 없고 몸 상태는 평소와 같아요/u }))
  await user.click(screen.getByRole("button", { name: /훈련량을 조금 줄인 다음 계획/u }))
}

async function createBoundActivePlan(kind: "BALANCED" | "CONSERVATIVE" = "BALANCED"): Promise<{ readonly state: PlanBetaState }> {
  const now = new Date()
  const anchor = athleteRecord("00000000-0000-4000-8000-000000000010", 5000, "2026-08-01", now)
  saveAthleteRecord(anchor, now)
  const generated = generateLegacyDetailedPlanFixture({
    eventGroup: "FIVE_K",
    eventDistanceM: 5000,
    competitionDivision: "OPEN",
    experienceBand: "EXPERIENCED",
    availableDayCount: 5,
    requestedFrameLength: 9,
    trainingFocus: "VO2_INTENT",
    secondSessionMode: "SINGLE_SESSION_ONLY",
    trainingTimePreference: "MORNING",
    selectedDetailedTemplateRef: TEMPLATE_5000,
  }, "NO_KNOWN_RISK", { selectedRecordId: anchor.id })
  if (generated.kind !== "generated") throw new Error(`Expected generated plan, got ${generated.kind}`)
  return { state: restoreLegacyDetailedPlanFixture(generated, "2026-08-18", kind) }
}

function athleteRecord(
  id: string,
  eventDistanceM: number,
  achievedOn: string,
  now: Date,
): AthleteRecord {
  const record = createSelfReportedAthleteRecord({
    id,
    purpose: "PERSONAL_BEST",
    eventDistanceM,
    performanceSeconds: eventDistanceM === 5000 ? 1_020 : 260,
    achievedOn,
    seasonId: null,
  }, now)
  if (record === null) throw new Error(`Invalid athlete record fixture: ${id}`)
  return record
}
