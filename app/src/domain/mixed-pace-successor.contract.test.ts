import { createElement } from "react"
import { cleanup, render, screen, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterAll, beforeAll, expect, it, vi } from "vitest"
import type { PlanGenerationSuccess, PlanSession } from "@impl/plan-generator/types"
import { PlanCandidates } from "../screens/plan-beta/PlanCandidates"
import { trainingDayLabel } from "../screens/plan-beta/labels"
import { dayLabel } from "../screens/plan-beta/workout-tiles"
import { resolveCatalogBinding } from "@impl/prescription/catalog-session-binding"
import { saveSelectedPlanCandidate, type CandidateSelection } from "../screens/plan-beta/plan-selection"
import { initializeCanonicalJournalFixture } from "../test/canonical-journal-fixture"
import { applyActivePlanEdit, prepareCurrentPaceUpdate } from "./active-plan-edit-store"
import { createSelfReportedAthleteRecord, saveAthleteRecord, loadAthleteRecords } from "./athlete-records"
import { createSegmentRecordReference } from "./catalog-pace-reference"
import { replaceCandidateCatalogWorkout } from "./catalog-plan-binding"
import { linkedEvidence } from "./coach-observation.test-fixture"
import { isoShift } from "./dates"
import { JOURNAL_STORAGE_KEY } from "./journal-storage-keys"
import { todayISO } from "./journal-store"
import { confirmCycleEdit, generatePlanFromDraft } from "./plan-beta-flow"
import { planBetaStateV3Schema } from "./plan-beta-schema"
import { loadVersionedPlanBetaState, readArchivedOriginalPlans } from "./plan-beta-store"
import { nextFrameWindow } from "./plan-schedule"

vi.mock("./plan-mutation-lock", () => ({ PLAN_BETA_MUTATION_LOCK_NAME: "mixed-pace-test",
  getPlanMutationLockManager: () => ({
    request: async (_name: string, _options: unknown, run: (lock: object) => unknown) => run({}),
  }),
}))

const startDate = "2026-10-02"
const draft = { eventGroup: "FIVE_K", eventDistanceM: 5000, competitionDivision: "OPEN",
  experienceBand: "EXPERIENCED", availableDayCount: 5, requestedFrameLength: 10,
  trainingFocus: "LT_INTENT", secondSessionMode: "SINGLE_SESSION_ONLY",
  trainingTimePreference: "MORNING", selectedDetailedTemplateRef: null } as const
const day = (date: string) => vi.setSystemTime(new Date(date + "T03:00:00Z"))
const reopen = () => planBetaStateV3Schema.parse(loadVersionedPlanBetaState())

function sources(sessions: readonly Pick<PlanSession, "prescription" | "role">[]) {
  return sessions.filter(s => s.role === "QUALITY").map(s => {
    const binding = s.prescription.kind === "RPE_TIME_RANGE" && s.prescription.catalogWorkout
    if (!binding) return null
    const resolved = resolveCatalogBinding(binding)
    if (!resolved) throw Error("Unresolvable catalog workout")
    return resolved.steps.find(step => step.referenceRecordId)?.referenceRecordId ?? null
  })
}

async function replay(change = false) {
  vi.useFakeTimers({ toFake: ["Date"] })
  day(startDate)
  localStorage.clear()
  await initializeCanonicalJournalFixture()
  // Same synthetic records as pace-plan-update.test.ts.
  const a = createSelfReportedAthleteRecord({ id: "pace-old", purpose: "RECENT_RESULT", eventDistanceM: 5000,
    performanceSeconds: 1200, achievedOn: "2026-09-20", seasonId: null }, new Date())!
  expect(saveAthleteRecord(a, new Date())).toMatchObject({ ok: true })
  const first = generatePlanFromDraft({ ...draft, startDate }, "NO_KNOWN_RISK")
  if (first.kind !== "generated") throw Error(first.kind)
  let generated = first.generated
  const quality = generated.candidates[0].sessions.filter(s => s.role === "QUALITY")
  expect(quality).toHaveLength(2)
  for (const session of quality) {
    const bound = replaceCandidateCatalogWorkout(generated, session, "P-LT-C", {
      eventDistanceM: 5000, experience: "EXPERIENCED", availableSeconds: null,
      confirmedRequirements: [], fiveK: null, segmentPaces: [],
      paceReferences: [createSegmentRecordReference("part-0", a, startDate, "FIVE_K_THRESHOLD_V1")],
    }, true)
    if (!bound) throw Error("LT binding failed")
    generated = bound
  }
  const saved = await saveSelectedPlanCandidate({ candidateId: generated.candidates[0].candidateId, startDate },
    generated, first.gate, first.intake, first.athleteEvidence)
  if (saved.kind !== "saved") throw Error(saved.code)
  const original = reopen()
  expect(sources(original.activePlan.sessions)).toEqual([a.id, a.id])

  day(isoShift(startDate, quality[0]!.day))
  const completed = linkedEvidence(original, 6, new Date().toISOString())[0]!
  localStorage.setItem(JOURNAL_STORAGE_KEY, JSON.stringify([completed]))
  const b = createSelfReportedAthleteRecord({ id: "pace-new", purpose: "RECENT_RESULT", eventDistanceM: 5000,
    performanceSeconds: 1100, achievedOn: "2026-10-01", seasonId: null }, new Date())!
  expect(saveAthleteRecord(b, new Date())).toMatchObject({ ok: true })
  const update = await prepareCurrentPaceUpdate(b)
  if (update.kind !== "ready") throw Error(update.reasonCode)
  expect(await applyActivePlanEdit(update.proposal, true)).toMatchObject({ kind: "applied" })
  const previous = reopen()
  expect(sources(previous.activePlan.sessions)).toEqual([a.id, b.id])

  const nextDate = isoShift(startDate, draft.requestedFrameLength)
  day(nextDate)
  const logs = JSON.stringify([completed, linkedEvidence(previous, 6, new Date().toISOString())[1]!])
  localStorage.setItem(JOURNAL_STORAGE_KEY, logs)
  const next = generatePlanFromDraft({ ...draft, startDate: nextDate }, "NO_KNOWN_RISK", undefined, undefined,
    undefined, previous, nextFrameWindow(previous, todayISO()).continuedKey)
  if (next.kind !== "generated") throw Error(next.code)
  const candidate = next.generated.candidates[0]
  const summary = next.cycleSummary
  if (!summary) throw Error("Missing cycle summary")
  const user = userEvent.setup()
  const select = vi.fn<(selection: CandidateSelection) => void>()
  const edit = vi.fn<(pair: PlanGenerationSuccess) => void>()
  const props = {
    generated: next.generated, intake: next.intake, athleteEvidence: next.athleteEvidence,
    athleteRecords: loadAthleteRecords(new Date()), selectedRecordId: null, comparisonRecordId: null,
    prescriptionBinding: next.prescriptionBinding, recordConfirmationPending: false,
    onSelectRecord: vi.fn(), onCompareRecord: vi.fn(), onConfirmRecord: vi.fn(), onBack: vi.fn(),
    onSelect: select, onCatalogChange: edit, startDateValue: nextDate, cycleSummary: summary,
    safetyGate: next.gate,
  }
  const view = render(createElement(PlanCandidates, props))
  const review = screen.getByRole("region", { name: "이전 수행 반영" })
  const message = review.textContent
  const dates = candidate.sessions.filter(s => s.role === "QUALITY")
  for (const [i, session] of dates.entries()) {
    const label = trainingDayLabel(nextDate, session.day, session.slot)
    const row = within(review).getByText(label).closest("p")!
    expect(row).toBeVisible()
    expect(row.textContent).toContain(i === 0 ? "5km 기록 20분 기준" : "5km 기록 18분 20초 기준")
  }
  const preview = sources(candidate.sessions)
  let pair = next.generated
  let context = next.cycleDraft
  if (change) {
    await user.click(screen.getByRole("button", { name: "날짜별 기준 기록 바꾸기" }))
    const picker = within(screen.getByRole("region", { name: "다른 훈련으로 바꾸기" }))
    const date = dayLabel(isoShift(nextDate, dates[0]!.day - 1))
    await user.click(picker.getByRole("button", { name: new RegExp(date) }))
    const toggle = picker.getByText("기록으로 구간 페이스 정하기")
    await user.click(toggle)
    const record = within(toggle.closest("details")!).getByRole("combobox")
    expect(record).toHaveValue(a.id)
    expect(record).toHaveDisplayValue(/20분.*2026-09-20/)
    await user.selectOptions(record, within(record).getByRole("option", { name: /18분 20초/ }))
    expect(record).toHaveValue(b.id)
    expect(edit).not.toHaveBeenCalled()
    expect(screen.queryByRole("button", { name: "날짜별 기준을 유지하고 시작" })?.matches(":enabled")).not.toBe(true)
    await user.click(picker.getByRole("button", { name: "이 구성으로 바꾸기" }))
    expect(edit).toHaveBeenCalledTimes(1)
    pair = edit.mock.calls[0]![0]
    expect(sources(pair.candidates[0].sessions)).toEqual([b.id, b.id])
    const confirmed = context && confirmCycleEdit(context, next.generated, pair, next.intake)
    if (!confirmed) throw Error("Cycle edit rejected")
    context = confirmed
    view.rerender(createElement(PlanCandidates, { ...props, generated: pair, cycleSummary: null }))
  }
  await user.click(screen.getByRole("button", { name: change ? "이 일정으로 시작" : "날짜별 기준을 유지하고 시작" }))
  expect(select).toHaveBeenCalledTimes(1)
  expect(select.mock.calls[0]![0].startDate).toBe(nextDate)
  expect(edit).toHaveBeenCalledTimes(change ? 1 : 0)
  cleanup()
  expect(reopen()).toEqual(previous)
  const result = await saveSelectedPlanCandidate(select.mock.calls[0]![0],
    pair, next.gate, next.intake, next.athleteEvidence, () => true, previous, context)
  if (result.kind !== "saved") throw Error(result.code)
  const reopened = reopen()
  expect(reopened.intake.startDate).toBe(nextDate)
  expect(localStorage.getItem(JOURNAL_STORAGE_KEY)).toBe(logs)
  expect(loadAthleteRecords(new Date())).toEqual(expect.arrayContaining([a, b]))
  const history = readArchivedOriginalPlans()
  if (history.kind !== "loaded") throw Error(history.kind)
  expect(history.plans).toContainEqual(previous)
  expect(reopened.activePlan.sessions.filter(s => s.role === "QUALITY").map(s => [s.day, s.slot]))
    .toEqual(dates.map(s => [s.day, s.slot]))
  return { summary, message, preview, stored: sources(reopened.activePlan.sessions) }
}

let evidence: Awaited<ReturnType<typeof replay>>
beforeAll(async () => { evidence = await replay() }, 20000)
afterAll(() => { cleanup(); vi.useRealTimers(); localStorage.clear() })

it("preserves both completed LT sessions and their explicit records through successor storage", () => {
  expect(evidence.summary.responseStatus).toBe("COMPLETE_RESPONSE")
  expect(evidence.summary.rows.map(row => row.purpose)).toEqual(["LT_INTENT", "LT_INTENT"])
  expect(evidence.summary.rows[0]!.sourceNotation).not.toEqual(evidence.summary.rows[1]!.sourceNotation)
  expect(evidence.stored).toEqual(evidence.preview)
})

it("names both references before accepting a successor without rewriting either one", () => {
  expect(evidence.preview).toEqual(["pace-old", "pace-new"])
  expect(evidence.summary).toMatchObject({
    status: "REVIEW_REQUIRED", maintainedCount: 2, reviewCount: 2,
    decision: { action: "CHECK" },
  })
  expect(evidence.message).toContain("서로 다른 기록")
  expect(evidence.message).toContain("5km 기록 20분 기준")
  expect(evidence.message).toContain("5km 기록 18분 20초 기준")
  expect(evidence.message).not.toContain("이번에도 같은 양이에요")
})

it("changes the first LT record through PlanCandidates and reopens both dates", async () => {
  const changed = await replay(true)
  expect(changed.preview).toEqual(["pace-old", "pace-new"])
  expect(changed.stored).toEqual(["pace-new", "pace-new"])
}, 20000)
