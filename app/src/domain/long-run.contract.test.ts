import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { saveSelectedPlanCandidate } from "../screens/plan-beta/plan-selection"
import { initializeCanonicalJournalFixture } from "../test/canonical-journal-fixture"
import { setActiveLocalAccount } from "./account/local-journal-ownership"
import { longRunOptions } from "./catalog-condition-review"
import { isoShift } from "./dates"
import { isLongRun, longRunDays } from "./long-run"
import { addLongRun, earliestLongRunDay, withoutLongRun } from "./long-run-plan"
import { generatePlanFromDraft } from "./plan-beta-flow"
import { planBetaStateV3Schema, type PlanBetaIntake, type PlanBetaStateV3 } from "./plan-beta-schema"
import { scheduleProblem } from "./plan-schedule"
import { spreadTrainingDays } from "./plan-training-days"

beforeEach(async () => {
  localStorage.clear(); sessionStorage.clear(); setActiveLocalAccount(null)
  await initializeCanonicalJournalFixture()
  vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(new Date("2027-01-04T03:00:00Z"))
})
afterEach(() => { vi.useRealTimers(); setActiveLocalAccount(null) })

type Frame = 7 | 9 | 9.5 | 10
function intake(startDate: string, frame: Frame, more: Partial<PlanBetaIntake> = {}): PlanBetaIntake {
  return { startDate, eventGroup: "TEN_K", eventDistanceM: 10000, competitionDivision: "OPEN", experienceBand: "EXPERIENCED",
    availableDayCount: "EVERY_DAY", requestedFrameLength: frame, trainingFocus: "LT_INTENT",
    secondSessionMode: "SINGLE_SESSION_ONLY", trainingTimePreference: "MORNING", selectedDetailedTemplateRef: null,
    personalSchedule: { startDate, days: spreadTrainingDays("EVERY_DAY", frame).map(day => ({ date: isoShift(startDate, day - 1), slot: "AM" as const })) },
    ...more }
}
function draft(input: PlanBetaIntake, predecessor?: PlanBetaStateV3) {
  vi.setSystemTime(new Date(input.startDate + "T03:00:00Z"))
  const plan = generatePlanFromDraft(input, "NO_KNOWN_RISK", undefined, undefined, undefined, predecessor)
  if (plan.kind !== "generated") throw Error(JSON.stringify(plan))
  return plan
}
const row = (day: number, role: "QUALITY" | "EASY" | "REST") => ({ day, slot: "AM" as const, role, prescription: {} })
const week = (mains: number[], length: number) => Array.from({ length }, (_, i) => row(i + 1, mains.includes(i + 1) ? "QUALITY" : "EASY"))

describe("the long run", () => {
  it("keeps two days before the next hard day, also across the plan boundary", () => {
    expect(longRunDays(week([2, 7], 9), 9)).toEqual([4, 5, 3, 8, 9])
    for (const frame of [7, 9, 9.5, 10] as const) for (let a = 1; a <= 4; a++) for (let b = a + 3; b <= Math.floor(frame); b++) {
      for (const day of longRunDays(week([a, b], Math.ceil(frame)), frame)) {
        for (const main of [a, b, Math.floor(frame) + a]) if (main > day) expect(main - day).toBeGreaterThanOrEqual(2)
        expect([a, b]).not.toContain(day)
      }
    }
  })

  it("is offered next to hard days, is added once, and can be taken out again", () => {
    const input = intake("2027-01-04", 9), plan = draft(input)
    const options = longRunOptions(plan.generated, input)
    expect(options.length).toBeGreaterThan(0)
    const added = addLongRun(plan.generated, input, options[0]!)!
    const sessions = added.candidates[0].sessions
    expect(sessions.filter(isLongRun).map(s => s.day)).toEqual([options[0]!.day])
    expect(sessions.filter(s => s.role === "QUALITY")).toEqual(plan.generated.candidates[0].sessions.filter(s => s.role === "QUALITY"))
    expect(scheduleProblem(input, sessions)).toBeFalsy()
    // One is enough: nothing more is offered while the plan holds one.
    expect(longRunOptions(added, input)).toEqual([])
    const removed = withoutLongRun(added)!
    expect(removed.candidates[0].sessions.filter(isLongRun)).toEqual([])
    expect(longRunOptions(removed, input).map(o => o.day)).toEqual(options.map(o => o.day))
    // Each plan gets its own easy run back, not the other plan's.
    expect(removed.candidates.map(c => c.sessions)).toEqual(plan.generated.candidates.map(c => c.sessions))
  })

  it("is not offered for recovery, for a first plan of one hard day, or beside other training", () => {
    const input = intake("2027-01-04", 9), { generated } = draft(input)
    expect(longRunOptions(generated, { ...input, trainingFocus: "RECOVERY_INTENT" })).toEqual([])
    expect(longRunOptions(generated, { ...input, firstQualityOnly: true } as PlanBetaIntake)).toEqual([])
    expect(longRunOptions(generated, { ...input, personalSchedule: { ...input.personalSchedule!, otherTrainingDates: ["2027-01-06"] } })).toEqual([])
  })

  it("refuses an offer that no longer matches the plan", () => {
    const input = intake("2027-01-04", 9), { generated } = draft(input)
    const offer = longRunOptions(generated, input)[0]!
    expect(addLongRun(generated, input, { ...offer, seconds: offer.seconds + 60 })).toBeNull()
    expect(addLongRun(generated, input, { ...offer, day: 2 })).toBeNull()
    expect(addLongRun(generated, input, offer, offer.day + 1)?.candidates[0].sessions.some(isLongRun) ?? false).toBe(false)
  })

  it("stays six days away from the last one and is not repeated without a record", async () => {
    const input = intake("2027-01-04", 9), plan = draft(input)
    const options = longRunOptions(plan.generated, input), last = options.reduce((a, b) => a.day > b.day ? a : b)
    const added = addLongRun(plan.generated, input, last)!
    const result = await saveSelectedPlanCandidate({ candidateId: added.candidates[0].candidateId, startDate: input.startDate! },
      added, plan.gate, plan.intake, plan.athleteEvidence, () => true, undefined, plan.cycleDraft)
    if (result.kind !== "saved") throw Error(result.code)
    const state = planBetaStateV3Schema.parse(result.state)
    const earliest = earliestLongRunDay(state, "2027-01-13")
    expect((Date.parse(isoShift("2027-01-13", earliest - 1)) - Date.parse(isoShift("2027-01-04", last.day - 1))) / 86400000).toBeGreaterThanOrEqual(6)
    expect(earliestLongRunDay(null, "2027-01-13")).toBe(1)
    const next = draft(intake("2027-01-13", 9), state)
    expect(next.generated.candidates[0].sessions.some(isLongRun)).toBe(false)
  })
})
