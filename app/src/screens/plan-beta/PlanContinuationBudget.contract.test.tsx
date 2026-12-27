import { cleanup, render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { initializeCanonicalJournalFixture } from "../../test/canonical-journal-fixture"
import { linkedEvidence } from "../../domain/coach-observation.test-fixture"
import { isoShift } from "../../domain/dates"
import { FIELD_PROVENANCE } from "../../domain/field-provenance"
import { JOURNAL_STORAGE_KEY } from "../../domain/journal-storage-keys"
import { replaceAllEntries } from "../../domain/journal-store"
import { generatePlanFromDraft } from "../../domain/plan-beta-flow"
import { planBetaStateV3Schema, type PlanBetaStateV3 } from "../../domain/plan-beta-schema"
import { readArchivedOriginalPlans, readPlanBetaStateFromStorage, savePlanBetaState } from "../../domain/plan-beta-store"
import { fitWeeklyMinutes } from "../../domain/weekly-training-load"
import { PlanBeta } from "../PlanBeta"
import { saveSelectedPlanCandidate } from "./plan-selection"

vi.setConfig({ testTimeout: 20_000 })

const start = "2027-01-04"
// The recorded totals cover the full run/walk session. A lower budget for the next
// cycle is a separate choice, not a short run labelled as completed.
const cycles = [
  { length: 7, days: [1, 4, 7], minutes: [47, 47, 47], peak: 141, budget: 115, adjusted: 114 },
  { length: 9, days: [1, 5, 9], minutes: [47, 47, 49], peak: 96, budget: 77, adjusted: 76 },
  { length: 10, days: [1, 4, 7, 10], minutes: [47, 47, 47, 49], peak: 143, budget: 116, adjusted: 114 },
] as const
type Cycle = typeof cycles[number]

beforeEach(async () => {
  localStorage.clear()
  sessionStorage.clear()
  await initializeCanonicalJournalFixture()
  vi.useFakeTimers({ toFake: ["Date"] })
  vi.setSystemTime(new Date(start + "T03:00:00Z"))
  vi.stubGlobal("fetch", () => { throw Error("Unexpected network request") })
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

function storedPlan() {
  const read = readPlanBetaStateFromStorage()
  if (read.kind !== "loaded") throw Error(read.kind)
  return planBetaStateV3Schema.parse(read.state)
}

function schedule(state: PlanBetaStateV3) {
  return state.activePlan.sessions.filter(s => s.role !== "REST").map(s => {
    if (s.role !== "EASY" || s.prescription.kind !== "RPE_TIME_RANGE") throw Error("Expected an easy run")
    return [s.day, s.slot, s.prescription.durationMinutes.maximum]
  })
}

async function openContinuation(cycle: Cycle, evidence: "hard" | "in-range" | "unknown" | "without-time" | "conflict" | "shorter-plan" = "hard") {
  const draft = generatePlanFromDraft({
    startDate: start, eventGroup: "TEN_K", eventDistanceM: 10000, competitionDivision: "OPEN",
    experienceBand: "EXPERIENCED", availableDayCount: cycle.days.length, requestedFrameLength: cycle.length,
    trainingFocus: "BASE_INTENT", secondSessionMode: "SINGLE_SESSION_ONLY", trainingTimePreference: "MORNING",
    selectedDetailedTemplateRef: null,
  }, "NO_KNOWN_RISK")
  if (draft.kind !== "generated") throw Error(draft.code)
  const source = evidence === "shorter-plan" ? fitWeeklyMinutes(draft.generated, draft.intake, 132)?.plan : draft.generated
  if (!source) throw Error("Expected a reduced first week")
  const saved = await saveSelectedPlanCandidate({
    candidateId: source.candidates[0].candidateId, startDate: start,
  }, source, draft.gate, draft.intake, draft.athleteEvidence, () => true)
  if (saved.kind !== "saved") throw Error(saved.code)
  const previous = planBetaStateV3Schema.parse({ ...saved.state,
    progress: cycle.days.map(sessionDay => ({ sessionDay, sessionSlot: "AM", state: "COMPLETED" })),
  })
  expect(schedule(previous)).toEqual(cycle.days.map(day => [day, "AM", evidence === "shorter-plan" && day === 1 ? 38 : 47]))
  expect(savePlanBetaState(previous).ok).toBe(true)
  const nextStart = isoShift(start, cycle.length)
  vi.setSystemTime(new Date(nextStart + "T03:00:00Z"))
  const rpe = evidence === "in-range" ? 3 : 7
  const minutes = evidence === "shorter-plan" ? [38, 47, 47] : evidence === "conflict" ? [35, 40, 40] : cycle.minutes
  const rows = linkedEvidence(previous, rpe, isoShift(nextStart, -1) + "T09:00:00Z", "EASY")
    .map((row, index) => ({
      ...row, savedAt: row.date + "T09:00:00Z",
      ...(evidence !== "without-time" && {
        durationMin: String(minutes[index]),
        fieldProvenance: { ...row.fieldProvenance, durationMin: { provenance: FIELD_PROVENANCE.explicit } },
      }),
      // Keep one confirmed day. A matching slot and high RPE on the others are not proof of execution.
      ...(evidence === "unknown" && index > 0 && { planExecutionRelation: "UNKNOWN" as const }),
    }))
  expect(replaceAllEntries(rows)).toEqual({ ok: true, total: cycle.days.length })

  const user = userEvent.setup()
  render(<PlanBeta />)
  await user.click(await screen.findByRole("button", { name: "다음 계획안 만들기" }, { timeout: 10_000 }))
  await user.click(await screen.findByRole("button", { name: /통증은 없고 몸 상태는 평소와 같아요/u }))
  expect(await screen.findByRole("button", { name: "이 일정으로 시작" })).toBeEnabled()

  async function accept(expectedMinutes: readonly number[]) {
    expect(storedPlan()).toEqual(previous)
    await user.click(screen.getByRole("button", { name: "이 일정으로 시작" }))
    await waitFor(() => expect(storedPlan().intake.startDate).toBe(nextStart), { timeout: 5_000 })
    expect(schedule(storedPlan())).toEqual(cycle.days.map((day, i) => [day, "AM", expectedMinutes[i]]))
    expect(readArchivedOriginalPlans()).toMatchObject({ kind: "loaded", plans: [previous] })
  }
  return { user, accept, rows, previous }
}

const offerName = "지난 이지런에 맞춘 제안"

function expectBeforeStart(element: HTMLElement) {
  expect(element).toBeVisible()
  const startButton = screen.getByRole("button", { name: "이 일정으로 시작" })
  expect(element.compareDocumentPosition(startButton) & Node.DOCUMENT_POSITION_FOLLOWING).not.toBe(0)
}

async function revealWeeklyChoice(user: ReturnType<typeof userEvent.setup>) {
  expectBeforeStart(screen.getByRole("region", { name: offerName }))
  const more = screen.getByText("일정 보고 바꾸기", { selector: "summary" })
  expect(more).toBeVisible()
  expect(more.closest("details")).not.toHaveAttribute("open")
  expect(screen.getByText("지난 훈련 시간에 맞추기")).not.toBeVisible()
  await user.click(more)
  expect(screen.getByText("지난 훈련 시간에 맞추기")).toBeVisible()
}

async function compareBudget(user: ReturnType<typeof userEvent.setup>, cycle: Cycle) {
  await user.click(screen.getByText("지난 훈련 시간에 맞추기"))
  const input = screen.getByRole("textbox", { name: /7일 합계/u })
  expect(input).toHaveValue(String(cycle.peak))
  expect(screen.getByText(new RegExp("가장 많이 뛴 7일은 " + cycle.peak + "분", "u"))).toBeVisible()
  expect(screen.getByText("이미 이 시간 안에 끝나요.")).toBeVisible()
  await user.clear(input)
  await user.type(input, String(cycle.budget))
  await user.click(screen.getByRole("button", { name: "비교" }))
  return input
}

describe.each(cycles)("$length-day continuation through PlanBeta", cycle => {
  it("shows only the easy offer up front and saves the weekly choice through schedule review", async () => {
    const { user, accept } = await openContinuation(cycle)
    await revealWeeklyChoice(user)
    await compareBudget(user, cycle)
    const apply = screen.getByRole("button", { name: cycle.adjusted + "분 계획으로 바꾸기" })
    expect(apply).toBeVisible()
    await user.click(apply)
    expect(screen.getByText("7일 최대 " + cycle.budget + "분")).toBeVisible()
    await accept(cycle.days.map(() => 38))
  })

  it("shows the weekly adjustment before Start when there is no easy-day offer", async () => {
    const { user, accept } = await openContinuation(cycle, "in-range")
    expect(screen.queryByRole("region", { name: offerName })).toBeNull()
    expectBeforeStart(screen.getByText("지난 훈련 시간에 맞추기"))
    const input = await compareBudget(user, cycle)
    expectBeforeStart(input)
    const apply = screen.getByRole("button", { name: cycle.adjusted + "분 계획으로 바꾸기" })
    expectBeforeStart(apply)
    await user.click(apply)
    await accept(cycle.days.map(() => 38))
  })

  it("changes only the offered easy day, without also applying the weekly budget", async () => {
    const { user, accept } = await openContinuation(cycle)
    const offer = screen.getByRole("region", { name: offerName })
    expectBeforeStart(offer)
    expect(offer).toHaveTextContent("같은 이지런이 " + cycle.days.length + "번 힘들었어요")
    expect(offer).toHaveTextContent(isoShift(start, cycle.length).slice(5).replace("-", "/") + " 하루만")
    await user.click(within(offer).getByRole("button", { name: /47분.*38분 이지런으로 바꾸기/u }))
    expect(screen.queryByRole("region", { name: offerName })).toBeNull()
    await accept(cycle.days.map((_, index) => index === 0 ? 38 : 47))
  })
})

it("keeps both adjustments optional after comparing a lower weekly budget", async () => {
  const { user, accept } = await openContinuation(cycles[0])
  await revealWeeklyChoice(user)
  await compareBudget(user, cycles[0])
  expect(screen.getByRole("button", { name: "114분 계획으로 바꾸기" })).toBeVisible()
  await accept([47, 47, 47])
})

it("keeps a previously shortened day without counting it as another hard 47-minute run", async () => {
  const { user, accept } = await openContinuation(cycles[0], "shorter-plan")
  await revealWeeklyChoice(user)
  expect(screen.getByRole("region", { name: offerName })).toHaveTextContent("같은 이지런이 2번 힘들었어요")
  await user.click(screen.getByText("지난 훈련 시간에 맞추기"))
  expect(screen.getByRole("textbox", { name: /7일 합계/u })).toHaveValue("132")
  expect(screen.getByText("이미 이 시간 안에 끝나요.")).toBeVisible()
  expect(screen.queryByRole("button", { name: "132분 계획으로 바꾸기" })).toBeNull()
  await accept([38, 47, 47])
})

it("does not suggest either adjustment from shorter totals marked as completed", async () => {
  const { user } = await openContinuation(cycles[0], "conflict")
  await user.click(screen.getByText("일정 보고 바꾸기", { selector: "summary" }))
  expect(screen.queryByRole("region", { name: offerName })).toBeNull()
  expect(screen.queryByText("지난 훈련 시간에 맞추기")).toBeNull()
  expect(screen.queryByRole("button", { name: "114분 계획으로 바꾸기" })).toBeNull()
})

it("does not use UNKNOWN completions for a weekly total or a repeated-easy offer", async () => {
  const { user, accept } = await openContinuation(cycles[0], "unknown")
  await user.click(screen.getByText("일정 보고 바꾸기", { selector: "summary" }))
  expect(screen.queryByText("지난 훈련 시간에 맞추기")).toBeNull()
  expect(screen.queryByText(/지난 계획에서 가장 많이 뛴 7일/u)).toBeNull()
  expect(screen.queryByRole("region", { name: offerName })).toBeNull()
  expect(screen.queryByRole("button", { name: /이지런으로 바꾸기/u })).toBeNull()
  await accept([47, 47, 47])
})

it("rejects an accepted easy-day edit if execution becomes UNKNOWN before save, even without weekly minutes", async () => {
  const { user, previous, rows } = await openContinuation(cycles[0], "without-time")
  const offer = screen.getByRole("region", { name: offerName })
  expectBeforeStart(offer)
  expect(screen.queryByText("지난 훈련 시간에 맞추기")).toBeNull()
  await user.click(within(offer).getByRole("button", { name: /47분.*38분 이지런으로 바꾸기/u }))
  expect(screen.queryByRole("region", { name: offerName })).toBeNull()
  // Simulate a write in another tab before the storage event reaches this preview.
  localStorage.setItem(JOURNAL_STORAGE_KEY, JSON.stringify(rows.map(row => ({ ...row, planExecutionRelation: "UNKNOWN" }))))
  await user.click(screen.getByRole("button", { name: "이 일정으로 시작" }))
  expect(await screen.findByRole("button", { name: /통증은 없고 몸 상태는 평소와 같아요/u })).toBeVisible()
  expect(screen.queryByRole("button", { name: "이 일정으로 시작" })).toBeNull()
  expect(storedPlan()).toEqual(previous)
  expect(readArchivedOriginalPlans()).toMatchObject({ kind: "loaded", plans: [] })
})
