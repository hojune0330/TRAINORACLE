import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { decideSafetyGate } from "@impl/safety-gate/gate"
import { evaluateD9ColloquialLayer } from "@impl/d9/evaluator"
import { mapD9ResultToRveSignal } from "@impl/rve/signal"
import { saveSelectedPlanCandidate } from "../screens/plan-beta/plan-selection"
import { initializeCanonicalJournalFixture } from "../test/canonical-journal-fixture"
import { applyActivePlanEdit, prepareCurrentActivePlanEdit } from "./active-plan-edit-store"
import { prepareActivePlanEdit } from "./active-plan-edit"
import { loadVersionedPlanBetaState } from "./plan-beta-store"
import { setActiveLocalAccount } from "./account/local-journal-ownership"
import { isoShift } from "./dates"
import { generateGoalTrainingProgram, validateGoalTrainingProgram } from "./goal-training-program"
import { linkedEvidence } from "./coach-observation.test-fixture"
import { JOURNAL_STORAGE_KEY } from "./journal-storage-keys"
import { generatePlanFromDraft, generateReplacementPlanFromDraft, selectPlanForActivation } from "./plan-beta-flow"
import { parsePlanBetaState, planBetaStateV3Schema, type PlanBetaIntake, type PlanBetaStateV3 } from "./plan-beta-schema"
import { archiveAndClearActivePlan, savePlanBetaState } from "./plan-beta-store"
import { spreadTrainingDays } from "./plan-training-days"

// Plans saved before 2026-12-25 put the second hard day on the last date.
const saved = vi.hoisted(() => ({ before: false }))
vi.mock("@impl/plan-generator/quality-days", async original => {
  const actual = await original<typeof import("@impl/plan-generator/quality-days")>()
  return { ...actual, plannedQualityDays: (...args: Parameters<typeof actual.plannedQualityDays>) => saved.before
    ? actual.previousQualityDays(args[0], args[1], args[2]) : actual.plannedQualityDays(...args) }
})

beforeEach(async () => {
  localStorage.clear(); sessionStorage.clear(); setActiveLocalAccount(null); saved.before = false
  await initializeCanonicalJournalFixture()
  vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(new Date("2027-01-04T03:00:00Z"))
})
afterEach(() => { vi.useRealTimers(); setActiveLocalAccount(null) })

type Frame = 7 | 9 | 9.5 | 10
type Days = readonly number[]
function intake(startDate: string, frame: Frame, days: Days, more: Partial<PlanBetaIntake> = {}): PlanBetaIntake {
  const every = days.length === Math.ceil(frame)
  return { startDate, eventGroup: "TEN_K", eventDistanceM: 10000, competitionDivision: "OPEN", experienceBand: "DEVELOPING",
    availableDayCount: every ? "EVERY_DAY" : days.length as 3 | 4 | 5 | 6, requestedFrameLength: frame,
    trainingFocus: "LT_INTENT", secondSessionMode: "SINGLE_SESSION_ONLY", trainingTimePreference: "MORNING",
    selectedDetailedTemplateRef: null,
    personalSchedule: { startDate, days: days.map(day => ({ date: isoShift(startDate, day - 1), slot: "AM" as const })) }, ...more }
}

async function next(input: PlanBetaIntake, predecessor?: PlanBetaStateV3) {
  vi.setSystemTime(new Date(input.startDate + "T03:00:00Z"))
  const plan = generatePlanFromDraft(input, "NO_KNOWN_RISK", undefined, undefined, undefined, predecessor)
  if (plan.kind !== "generated") throw Error(JSON.stringify(plan))
  const result = await saveSelectedPlanCandidate({ candidateId: plan.generated.candidates[0].candidateId, startDate: input.startDate! },
    plan.generated, plan.gate, plan.intake, plan.athleteEvidence, () => true, predecessor, plan.cycleDraft)
  if (result.kind !== "saved") throw Error(result.code)
  return planBetaStateV3Schema.parse(result.state)
}
const mains = (state: PlanBetaStateV3) => state.activePlan.sessions.filter(s => s.role === "QUALITY").map(s => s.day)
const dates = (state: PlanBetaStateV3) => mains(state).map(day => isoShift(state.intake.startDate!, day - 1))
const gaps = (all: readonly string[]) => all.slice(1).map((date, i) => (Date.parse(date) - Date.parse(all[i]!)) / 86400000)
const every = (frame: Frame) => spreadTrainingDays("EVERY_DAY", frame)

describe("hard days across consecutive plans", () => {
  it.each([7, 9, 9.5, 10] as const)("keeps at least three days for someone free every day over three %s-day plans", async frame => {
    const all: string[] = []
    let state: PlanBetaStateV3 | undefined, start = "2027-01-04"
    for (let cycle = 0; cycle < 3; cycle++) {
      state = await next(intake(start, frame, every(frame)), state)
      all.push(...dates(state))
      start = isoShift(start, Math.ceil(frame))
    }
    expect(all).toHaveLength(6)
    expect(Math.min(...gaps(all))).toBeGreaterThanOrEqual(3)
  })

  it("starts the first hard day later when the last plan ended with one", async () => {
    const first = await next(intake("2027-01-04", 7, [1, 3, 5, 7]))
    expect(mains(first)).toEqual([3, 7])
    const second = await next(intake("2027-01-11", 7, every(7)), first)
    expect(mains(second)).toEqual([3, 6])
    expect(gaps([...dates(first), ...dates(second)])).toEqual([4, 3, 3])
    // The plan after that returns to its usual dates.
    expect(mains(await next(intake("2027-01-18", 7, every(7)), second))).toEqual([2, 6])
  })

  const restart = (state: PlanBetaStateV3, on: string, days = every(7)) => {
    vi.setSystemTime(new Date(on + "T09:00:00Z"))
    expect(savePlanBetaState(state).ok).toBe(true)
    const plan = generateReplacementPlanFromDraft(intake(on, 7, days), "NO_KNOWN_RISK")
    if (plan.kind !== "generated") throw Error(JSON.stringify(plan))
    return plan.generated.candidates[0].sessions.filter(s => s.role === "QUALITY").map(s => s.day)
  }

  it("waits three days when today's hard session is done and the runner starts over today", async () => {
    const first = await next(intake("2027-01-04", 7, every(7)))
    expect(mains(first)[0]).toBe(2)
    const done = { ...first, progress: [{ sessionDay: 2, sessionSlot: "AM" as const, state: "COMPLETED" as const }] }
    expect(restart(done, "2027-01-05")[0]).toBe(4)
  })

  it("asks for other dates instead of squeezing a hard day into the last unavailable gap", async () => {
    const first = await next(intake("2027-01-04", 7, every(7)))
    vi.setSystemTime(new Date("2027-01-05T09:00:00Z"))
    const done = { ...first, progress: [{ sessionDay: 2, sessionSlot: "AM" as const, state: "COMPLETED" as const }] }
    expect(savePlanBetaState(done).ok).toBe(true)
    const limited = intake("2027-01-05", 7, [1, 2, 3])
    expect(generateReplacementPlanFromDraft(limited, "NO_KNOWN_RISK")).toMatchObject({
      kind: "rejected", code: "CYCLE_SCHEDULE_REVIEW",
    })
    expect(generateReplacementPlanFromDraft({ ...limited, trainingFocus: "BASE_INTENT" }, "NO_KNOWN_RISK").kind).toBe("generated")
    expect(restart(done, "2027-01-05", [1, 2, 4])).toEqual([4])
  })

  it("does not lose the last hard day when starting without an active predecessor", async () => {
    const first = await next(intake("2027-01-04", 7, every(7)))
    vi.setSystemTime(new Date("2027-01-06T03:00:00Z"))
    expect(archiveAndClearActivePlan(first).ok).toBe(true)
    const second = await next(intake("2027-01-06", 7, every(7)))
    expect(dates(second)[0]).toBe("2027-01-08")
  })

  it("reads the same from the journal alone, and does not wait for a session that was not done", async () => {
    const first = await next(intake("2027-01-04", 7, every(7)))
    expect(restart(first, "2027-01-05")[0]).toBe(2)
    const entry = linkedEvidence(first, 7, "2027-01-05T08:00:00Z").find(e => e.plannedSessionLink?.sessionDay === 2)!
    localStorage.setItem(JOURNAL_STORAGE_KEY, JSON.stringify([entry]))
    expect(restart(first, "2027-01-05")[0]).toBe(4)
  })

  it("remembers the last hard day after starting over twice", async () => {
    const first = await next(intake("2027-01-04", 7, every(7)))
    vi.setSystemTime(new Date("2027-01-06T03:00:00Z"))
    expect(archiveAndClearActivePlan(first).ok).toBe(true)
    // A plan that starts on the same day holds no hard day of its own before it.
    const second = await next(intake("2027-01-06", 7, every(7)))
    expect(second.intake.startDate).toBe("2027-01-06")
    expect(restart(second, "2027-01-06")[0]).toBe(3)
    expect(dates(first)[0]).toBe("2027-01-05")
  })

  const swap = (day: number, target: number) => ({
    action: "SWAP" as const, source: { day, slot: "AM" as const }, target: { day: target, slot: "AM" as const },
    noFixedFutureCommitments: true, unstartedConfirmed: true,
  })

  it("does not move a saved main into the gap after an archived main, even through a stale edit", async () => {
    const first = await next(intake("2027-01-04", 7, every(7)))
    vi.setSystemTime(new Date("2027-01-06T03:00:00Z"))
    const done = planBetaStateV3Schema.parse({ ...first, progress: [{ sessionDay: 2, sessionSlot: "AM", state: "COMPLETED" }] })
    expect(savePlanBetaState(done).ok).toBe(true)
    expect(archiveAndClearActivePlan(done).ok).toBe(true)
    const second = await next(intake("2027-01-06", 7, every(7)))
    expect(dates(second)[0]).toBe("2027-01-08")
    const stale = prepareActivePlanEdit({ ...swap(3, 1), state: second, entries: [], today: "2027-01-06",
      now: new Date().toISOString(), timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone })
    if (stale.kind !== "ready") throw Error(stale.reasonCode)
    expect((await applyActivePlanEdit(stale.proposal, true)).kind).toBe("blocked")
    for (const day of [1, 2]) {
      const edit = await prepareCurrentActivePlanEdit(swap(3, day))
      expect(edit.kind).toBe("blocked")
      expect(edit.permittedTargets.find(t => t.address.day === 3)?.swapTargets).not.toContainEqual({ day, slot: "AM" })
    }
    expect(loadVersionedPlanBetaState()).toEqual(second)
    expect((await prepareCurrentActivePlanEdit(swap(6, 7))).kind).toBe("ready")
  })

  it("uses corrected progress for an unchanged workout across a later edit, not its old completion mark", async () => {
    const first = await next(intake("2027-01-04", 7, every(7)))
    vi.setSystemTime(new Date("2027-01-05T09:00:00Z"))
    const done = planBetaStateV3Schema.parse({ ...first, progress: [{ sessionDay: 2, sessionSlot: "AM", state: "COMPLETED" }] })
    expect(savePlanBetaState(done).ok).toBe(true)
    const edit = await prepareCurrentActivePlanEdit(swap(6, 7))
    if (edit.kind !== "ready") throw Error(edit.reasonCode)
    const applied = await applyActivePlanEdit(edit.proposal, true)
    if (applied.kind !== "applied") throw Error(applied.message)
    expect(restart(applied.state, "2027-01-05")[0]).toBe(4)
    const corrected = planBetaStateV3Schema.parse({ ...applied.state, progress: [{ sessionDay: 2, sessionSlot: "AM", state: "SKIPPED" }] })
    expect(restart(corrected, "2027-01-05")[0]).toBe(2)
    expect(loadVersionedPlanBetaState()).toEqual(corrected)
  })

  it("asks for other dates when the only hard day of a first-only plan would come too soon", async () => {
    const first = await next(intake("2027-01-04", 7, every(7)))
    vi.setSystemTime(new Date("2027-01-06T03:00:00Z"))
    expect(savePlanBetaState(first).ok).toBe(true)
    const plan = (days: Days) => generateReplacementPlanFromDraft(intake("2027-01-06", 7, days, { firstQualityOnly: true }), "NO_KNOWN_RISK")
    expect(plan(every(7))).toEqual({ kind: "rejected", code: "CYCLE_SCHEDULE_REVIEW" })
    expect(plan([1, 3, 5, 7]).kind).toBe("generated")
  })

  it("does not wait for a hard day the athlete skipped", async () => {
    const first = await next(intake("2027-01-04", 7, [1, 3, 5, 7]))
    const skipped = planBetaStateV3Schema.parse({ ...first,
      progress: [{ sessionDay: 7, sessionSlot: "AM", state: "SKIPPED" }] })
    expect(savePlanBetaState(skipped).ok).toBe(true)
    expect(mains(await next(intake("2027-01-11", 7, every(7)), skipped))).toEqual([2, 6])
  })

  it("leaves three days after a plan saved with the previous dates", async () => {
    saved.before = true
    const old = await next(intake("2027-01-04", 10, every(10)))
    expect(mains(old)).toEqual([2, 10])
    saved.before = false
    expect(parsePlanBetaState(JSON.parse(JSON.stringify(old)))).not.toBeNull()
    const following = await next(intake("2027-01-14", 10, every(10)), old)
    expect(mains(following)).toEqual([3, 8])
    expect(gaps([...dates(old), ...dates(following)])).toEqual([8, 3, 5])
  })

  it.each(["MORNING", "EVENING"] as const)("still opens a first-only plan saved with the previous dates (%s)", async trainingTimePreference => {
    saved.before = true
    const { personalSchedule: _none, ...plain } = intake("2027-01-04", 9, every(9), { trainingTimePreference, firstQualityOnly: true })
    const draft = generatePlanFromDraft(plain, "NO_KNOWN_RISK")
    if (draft.kind !== "generated") throw Error(JSON.stringify(draft))
    const old = selectPlanForActivation(draft.generated.candidates[0].candidateId, draft.generated, draft.gate, draft.intake, draft.athleteEvidence)
    saved.before = false
    if (old.kind !== "selected") throw Error(old.code)
    expect(parsePlanBetaState(JSON.parse(JSON.stringify(old.state)))).not.toBeNull()
    // Neither layout allows a hard day that was moved by hand.
    const moved = JSON.parse(JSON.stringify(old.state)) as PlanBetaStateV3
    const quality = moved.activePlan.sessions.find(s => s.role === "QUALITY")!
    Object.assign(quality, { day: 4 })
    expect(parsePlanBetaState(moved)).toBeNull()
  })

  it.each([6, "EVERY_DAY"] as const)("still opens a goal program saved with the previous dates (%s)", availableDayCount => {
    const safetyGate = decideSafetyGate(mapD9ResultToRveSignal(evaluateD9ColloquialLayer("통증은 없고 몸 상태는 평소와 같아요")))
    const make = () => {
      const result = generateGoalTrainingProgram({ goalMinutes: 45, dateChoice: { kind: "START", startDate: "2027-01-04" },
        today: "2027-01-04", generatedAt: "2027-01-04T00:00:00.000Z", experienceBand: "DEVELOPING", availableDayCount,
        trainingTimePreference: "MORNING", longerDurationConfirmed: true, safetyGate })
      if (result.kind !== "ready") throw Error(JSON.stringify(result))
      return JSON.parse(JSON.stringify(result.program)) as typeof result.program
    }
    const hard = (program: ReturnType<typeof make>) => program.days.filter(d => d.session.role === "QUALITY").map(d => d.date)
    saved.before = true
    const old = make()
    saved.before = false
    const current = make()
    expect(Math.min(...gaps(hard(old)))).toBeLessThan(3)
    expect(Math.min(...gaps(hard(current)))).toBeGreaterThanOrEqual(3)
    expect(hard(current)).toHaveLength(hard(old).length)
    expect(validateGoalTrainingProgram(old)).toEqual({ kind: "valid", program: old })
    expect(validateGoalTrainingProgram(current)).toEqual({ kind: "valid", program: current })
    const mixed = { ...current, frames: [old.frames[0], ...current.frames.slice(1)] }
    expect(validateGoalTrainingProgram(mixed).kind).toBe("invalid")
  })
})
