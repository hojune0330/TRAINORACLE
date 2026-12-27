import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { saveSelectedPlanCandidate } from "../screens/plan-beta/plan-selection"
import { initializeCanonicalJournalFixture } from "../test/canonical-journal-fixture"
import { setActiveLocalAccount } from "./account/local-journal-ownership"
import { longRunOptions } from "./catalog-condition-review"
import { isoShift } from "./dates"
import { FIELD_PROVENANCE } from "./field-provenance"
import { isLongRun, longRunDays } from "./long-run"
import { addLongRun, earliestLongRunDay, steadyDayOptions, withoutLongRun } from "./long-run-plan"
import { firstLongRunDayForDraft, generatePlanFromDraft, selectPlanForActivation } from "./plan-beta-flow"
import { linkedEvidence, linkedRest } from "./coach-observation.test-fixture"
import { JOURNAL_STORAGE_KEY } from "./journal-storage-keys"
import { archiveAndClearActivePlan } from "./plan-beta-store"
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
  async function finishWithLongRun() {
    const input = intake("2027-01-04", 7, { trainingFocus: "BASE_INTENT" })
    const plan = draft(input)
    const offer = longRunOptions(plan.generated, input).find(o => o.day === 7)!
    const added = addLongRun(plan.generated, input, offer)!
    const result = await saveSelectedPlanCandidate({ candidateId: added.candidates[0].candidateId, startDate: input.startDate! },
      added, plan.gate, plan.intake, plan.athleteEvidence)
    if (result.kind !== "saved") throw Error(result.code)
    const state = planBetaStateV3Schema.parse(result.state)
    vi.setSystemTime(new Date("2027-01-11T03:00:00Z"))
    const entries = linkedEvidence(state, 3, "2027-01-10T09:00:00Z", "EASY")
    localStorage.setItem(JOURNAL_STORAGE_KEY, JSON.stringify(entries))
    return state
  }

  it("carries a confirmed 60 minutes, including when only the second option needs the longer envelope", async () => {
    const state = await finishWithLongRun()
    const input = intake("2027-01-11", 7, { trainingFocus: "BASE_INTENT" })
    const plan = draft(input, state)
    for (const option of plan.generated.candidates) {
      const runs = option.sessions.filter(isLongRun)
      expect(runs).toHaveLength(1)
      expect(runs[0]!.day).toBe(7)
      expect(runs[0]!.prescription).toMatchObject({ durationMinutes: { minimum: 60, maximum: 60 } })
    }
    const saved = await saveSelectedPlanCandidate({ candidateId: plan.generated.candidates[0].candidateId, startDate: input.startDate! },
      plan.generated, plan.gate, plan.intake, plan.athleteEvidence, () => true, state, plan.cycleDraft)
    expect(saved.kind).toBe("saved")
  })

  it("does not repeat a Sunday run when the runner actually logged only 40 of 60 minutes", async () => {
    const state = await finishWithLongRun()
    const next = intake("2027-01-11", 7, { trainingFocus: "BASE_INTENT" })
    const prior = linkedEvidence(state, 3, "2027-01-10T09:00:00Z", "EASY")
    const minutes = (value: string) => localStorage.setItem(JOURNAL_STORAGE_KEY, JSON.stringify(prior.map(entry =>
      entry.date === "2027-01-10" ? { ...entry, durationMin: value, fieldProvenance: {
        ...entry.fieldProvenance, durationMin: { provenance: FIELD_PROVENANCE.explicit },
      } } : entry)))
    minutes("40")
    expect(draft(next, state).generated.candidates.every(c => !c.sessions.some(isLongRun))).toBe(true)
    minutes("60")
    expect(draft(next, state).generated.candidates.every(c => c.sessions.some(isLongRun))).toBe(true)
  })

  it.each(["SKIPPED", "RESTED"] as const)("uses the linked Sunday %s only if the day is unambiguous", async outcome => {
    const state = await finishWithLongRun()
    const start = "2027-01-11"
    const entries = linkedEvidence(state, 3, "2027-01-10T09:00:00Z", "EASY")
    const done = entries.find(e => e.date === "2027-01-10")!
    const skipped = linkedRest(done, outcome)
    const write = (...last: unknown[]) => localStorage.setItem(JOURNAL_STORAGE_KEY,
      JSON.stringify([...entries.filter(e => e !== done), ...last]))
    const earliest = () => firstLongRunDayForDraft(start, state)
    expect(earliest()).toBe(6)
    write()
    expect(earliest()).toBe(6)
    write(skipped)
    expect(earliest()).toBe(1)
    const next = draft(intake(start, 7), state)
    expect(next.generated.candidates[0].sessions.some(isLongRun)).toBe(false)
    expect(firstLongRunDayForDraft(start, { ...state, progress: [
      { sessionDay: 7, sessionSlot: "AM", state: "COMPLETED" },
    ] })).toBe(Infinity)
    write(skipped, { ...done, id: "another" })
    expect(earliest()).toBeGreaterThanOrEqual(6)
    write({ ...skipped, date: "2027-01-09" })
    expect(earliest()).toBe(6)
    write(done)
    expect(earliest()).toBe(6)
  })

  it("falls back to Saturday when Sunday's actual time budget is too short", async () => {
    const state = await finishWithLongRun()
    const next = intake("2027-01-11", 7, { trainingFocus: "BASE_INTENT" })
    const schedule = next.personalSchedule!
    const adjusted = { ...next, personalSchedule: { ...schedule, days: schedule.days.map((d, i) =>
      i === 6 ? { ...d, maxMinutes: 50 } : d) } }
    const plan = draft(adjusted, state)
    expect(plan.generated.candidates[0].sessions.filter(isLongRun).map(s => s.day)).toEqual([6])
  })

  it("rechecks the archived long run on activation even if an old offer was created without it", async () => {
    const state = await finishWithLongRun()
    expect(archiveAndClearActivePlan(state).ok).toBe(true)
    const input = intake("2027-01-11", 7, { trainingFocus: "BASE_INTENT" })
    const plan = draft(input)
    const activate = (day: number) => {
      const offer = longRunOptions(plan.generated, input).find(o => o.day === day)!
      const edited = addLongRun(plan.generated, input, offer)!
      return selectPlanForActivation(edited.candidates[0].candidateId, edited, plan.gate, input, plan.athleteEvidence)
    }
    expect(activate(5)).toMatchObject({ kind: "rejected", code: "CYCLE_SCHEDULE_REVIEW" })
    expect(activate(6).kind).toBe("selected")
  })

  it("offers a reviewed continuous easy run for the chosen day, never treating it as a completed long run", async () => {
    const input = intake("2027-01-04", 7, { trainingFocus: "BASE_INTENT", experienceBand: "DEVELOPING" })
    const plan = draft(input)
    expect(longRunOptions(plan.generated, input)).toEqual([])
    const choice = steadyDayOptions(plan.generated, input, 1, 7).find(o => o.seconds === 30 * 60)
    expect(choice).toBeDefined()
    expect(choice!.plan.candidates[0].sessions.some(isLongRun)).toBe(false)
    expect(choice!.plan.candidates[0].sessions.filter(s => s.day !== 7)).toEqual(plan.generated.candidates[0].sessions.filter(s => s.day !== 7))
    const saved = await saveSelectedPlanCandidate({ candidateId: choice!.plan.candidates[0].candidateId, startDate: input.startDate! },
      choice!.plan, plan.gate, plan.intake, plan.athleteEvidence)
    expect(saved.kind).toBe("saved")
  })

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
