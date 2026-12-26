import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { plannedQualityDays } from "@impl/plan-generator/quality-days"
import { saveSelectedPlanCandidate } from "../screens/plan-beta/plan-selection"
import { initializeCanonicalJournalFixture } from "../test/canonical-journal-fixture"
import { setActiveLocalAccount } from "./account/local-journal-ownership"
import { isoShift } from "./dates"
import { generatePlanFromDraft, generateReplacementPlanFromDraft } from "./plan-beta-flow"
import { linkedEvidence } from "./coach-observation.test-fixture"
import { JOURNAL_STORAGE_KEY } from "./journal-storage-keys"
import { parsePlanBetaState, planBetaStateV3Schema, planIntakeSchema, type PlanBetaIntake, type PlanBetaStateV3 } from "./plan-beta-schema"
import { savePlanBetaState } from "./plan-beta-store"
import { spreadTrainingDays } from "./plan-training-days"
import type { RecentTraining } from "./recent-training"
import { decideThirdMain, hardDatesBefore, thirdMainDays } from "./third-main"

beforeEach(async () => {
  localStorage.clear(); sessionStorage.clear(); setActiveLocalAccount(null)
  await initializeCanonicalJournalFixture()
  vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(new Date("2027-01-04T03:00:00Z"))
})
afterEach(() => { vi.useRealTimers(); setActiveLocalAccount(null) })

type Frame = 7 | 9 | 9.5 | 10
const proven: RecentTraining = { weeklyKm: 40, hardDays: 3, months: 3, answeredOn: "2027-01-04" }
function intake(startDate: string, frame: Frame, more: Partial<PlanBetaIntake> = {}, days = spreadTrainingDays("EVERY_DAY", frame)): PlanBetaIntake {
  return { startDate, eventGroup: "TEN_K", eventDistanceM: 10000, competitionDivision: "OPEN", experienceBand: "EXPERIENCED",
    availableDayCount: days.length === Math.ceil(frame) ? "EVERY_DAY" : days.length as 3 | 4 | 5 | 6, requestedFrameLength: frame,
    trainingFocus: "LT_INTENT", secondSessionMode: "SINGLE_SESSION_ONLY", trainingTimePreference: "MORNING",
    selectedDetailedTemplateRef: null,
    personalSchedule: { startDate, days: days.map(day => ({ date: isoShift(startDate, day - 1), slot: "AM" as const })) }, ...more }
}
const wish = { thirdMainDay: true as const, recentTraining: proven }

function draft(input: PlanBetaIntake, predecessor?: PlanBetaStateV3) {
  vi.setSystemTime(new Date(input.startDate + "T03:00:00Z"))
  const plan = generatePlanFromDraft(input, "NO_KNOWN_RISK", undefined, undefined, undefined, predecessor)
  if (plan.kind !== "generated") throw Error(JSON.stringify(plan))
  return plan
}
async function next(input: PlanBetaIntake, predecessor?: PlanBetaStateV3) {
  const plan = draft(input, predecessor)
  const result = await saveSelectedPlanCandidate({ candidateId: plan.generated.candidates[0].candidateId, startDate: input.startDate! },
    plan.generated, plan.gate, plan.intake, plan.athleteEvidence, () => true, predecessor, plan.cycleDraft)
  if (result.kind !== "saved") throw Error(result.code)
  return { state: planBetaStateV3Schema.parse(result.state), plan }
}
const mains = (state: PlanBetaStateV3) => state.activePlan.sessions.filter(s => s.role === "QUALITY").map(s => s.day)
const dates = (state: PlanBetaStateV3) => mains(state).map(day => isoShift(state.intake.startDate!, day - 1))
const between = (from: string, to: string) => (Date.parse(to) - Date.parse(from)) / 86400000

describe("a third hard day", () => {
  it("counts today's sixth hard day from the linked journal even without a second progress mark", async () => {
    const one = await next(intake("2027-01-04", 9, wish))
    const two = await next(intake("2027-01-13", 9, wish), one.state)
    const today = dates(two.state).at(-1)!
    const at = today + "T09:00:00Z"
    vi.setSystemTime(new Date(at))
    localStorage.setItem(JOURNAL_STORAGE_KEY, JSON.stringify(linkedEvidence(two.state, 6, at)))
    const plan = generateReplacementPlanFromDraft(intake(today, 10, wish), "NO_KNOWN_RISK")
    if (plan.kind !== "generated") throw Error(plan.code)
    expect(plan.thirdMain).toBe("LIGHTER")
    expect(plan.generated.candidates[0].sessions.filter(s => s.role === "QUALITY")).toHaveLength(2)
    for (const state of ["SKIPPED", "RESTED"] as const) {
      const conflict = planBetaStateV3Schema.parse({ ...two.state,
        progress: [{ sessionDay: mains(two.state).at(-1), sessionSlot: "AM", state }] })
      expect(savePlanBetaState(conflict).ok).toBe(true)
      expect(generateReplacementPlanFromDraft(intake(today, 10, wish), "NO_KNOWN_RISK"))
        .toMatchObject({ kind: "rejected", code: "CYCLE_EXECUTION_CONFLICT" })
    }
    expect(savePlanBetaState(two.state).ok).toBe(true)
    expect(generateReplacementPlanFromDraft(intake(today, 10, wish), "NO_KNOWN_RISK"))
      .toMatchObject({ kind: "generated", thirdMain: "LIGHTER" })
  })

  it("never appears without the runner's own choice", async () => {
    const { thirdMainDay: _none, ...answered } = { ...intake("2027-01-04", 9), ...wish }
    const { state, plan } = await next(answered)
    expect(mains(state)).toEqual([2, 7])
    expect(plan.thirdMain).toBeUndefined()
    expect(state.intake.recentTraining).toEqual(proven)
  })

  it.each([
    [9, [2, 5, 8]], [9.5, [2, 5, 8]], [10, [2, 5, 9]],
  ] as const)("spreads three over a %s-day plan", async (frame, expected) => {
    const { state, plan } = await next(intake("2027-01-04", frame, wish))
    expect(plan.thirdMain).toBe("THREE")
    const days = mains(state)
    expect(days).toHaveLength(3)
    expect(Math.min(days[1]! - days[0]!, days[2]! - days[1]!, Math.floor(frame) + days[0]! - days[2]!)).toBeGreaterThanOrEqual(3)
    expect(days[0]).toBe(expected[0])
    expect(parsePlanBetaState(JSON.parse(JSON.stringify(state)))).toEqual(state)
  })

  it.each([
    ["too little distance", { weeklyKm: 0 }], ["too few hard days", { hardDays: 2 }], ["too short a stretch", { months: 0 }],
  ] as const)("does not accept %s", (_name, change) => {
    const input = intake("2027-01-04", 9, { ...wish, recentTraining: { ...proven, ...change } as RecentTraining })
    expect(planIntakeSchema.safeParse(input).success).toBe(false)
    // The plan itself still comes, with the usual two.
    const plan = draft(input)
    expect(plan.intake.thirdMainDay).toBeUndefined()
    expect(plan.generated.candidates[0].sessions.filter(s => s.role === "QUALITY")).toHaveLength(2)
  })

  it("needs a nine- or ten-day plan, an experienced runner and enough days", () => {
    expect(thirdMainDays(intake("2027-01-04", 9))).toEqual([2, 5, 8])
    expect(thirdMainDays(intake("2027-01-04", 7))).toBeNull()
    expect(thirdMainDays(intake("2027-01-04", 9, { experienceBand: "DEVELOPING" }))).toBeNull()
    expect(thirdMainDays(intake("2027-01-04", 9, { trainingFocus: "BASE_INTENT" }))).toBeNull()
    expect(thirdMainDays(intake("2027-01-04", 9, {}, [1, 3, 5, 7, 9]))).toBeNull()
    const reserved = intake("2027-01-04", 9, {}, [1, 2, 4, 5, 7, 8])
    expect(thirdMainDays(reserved)).toEqual([2, 5, 8])
    expect(thirdMainDays({ ...reserved, personalSchedule: { ...reserved.personalSchedule!, otherTrainingDates: ["2027-01-06"] } })).toBeNull()
  })

  it.each(["2026-10-01", "2099-01-01"])("asks again when the answer from %s is too far from the start", answeredOn => {
    const old = { ...proven, answeredOn }
    const plan = draft(intake("2027-01-04", 9, { ...wish, recentTraining: old }))
    expect(plan.thirdMain).toBe("ASK_AGAIN")
    expect(plan.generated.candidates[0].sessions.filter(s => s.role === "QUALITY")).toHaveLength(2)
  })

  it.each([9, 9.5, 10] as const)("follows two such plans with a lighter one, for three months of %s-day plans", async frame => {
    const all: string[] = [], counts: number[] = []
    let state: PlanBetaStateV3 | undefined, start = "2027-01-04"
    for (let cycle = 0; cycle < 9; cycle++) {
      const made = await next(intake(start, frame, wish), state)
      if (state) expect(made.plan.cycleSummary?.status).not.toBe("INCOMPATIBLE")
      state = made.state
      expect(state.intake.thirdMainDay).toBe(true)
      expect(made.plan.thirdMain).toBe(mains(state).length === 3 ? "THREE" : "LIGHTER")
      counts.push(mains(state).length); all.push(...dates(state))
      start = isoShift(start, Math.ceil(frame))
    }
    expect(counts).toEqual([3, 3, 2, 3, 3, 2, 3, 3, 2])
    expect(Math.min(...all.slice(1).map((date, i) => between(all[i]!, date)))).toBeGreaterThanOrEqual(3)
    const most = (days: number) => Math.max(...all.map(from => all.filter(d => d >= from && between(from, d) < days).length))
    expect(most(10)).toBeLessThanOrEqual(4)
    expect(most(21)).toBeLessThanOrEqual(7)
    expect(most(42)).toBeLessThanOrEqual(14)
    expect(most(91)).toBeLessThanOrEqual(27)
  }, 60000)

  it("keeps the same work when the third day opens and closes", async () => {
    const names = (state: PlanBetaStateV3) => new Set(state.activePlan.sessions.filter(s => s.role === "QUALITY").map(s =>
      s.prescription.kind === "RPE_TIME_RANGE" ? s.prescription.catalogWorkout?.catalogId : undefined))
    const two = (await next(intake("2027-01-04", 9))).state
    const three = await next(intake("2027-01-13", 9, wish), two)
    expect(three.plan.cycleSummary?.status).not.toBe("INCOMPATIBLE")
    expect(mains(three.state)).toEqual([2, 5, 8])
    expect([...names(three.state)].every(name => names(two).has(name))).toBe(true)
    const back = await next(intake("2027-01-22", 9, { recentTraining: proven }), three.state)
    expect(mains(back.state)).toEqual([2, 7])
    expect([...names(back.state)].every(name => names(three.state).has(name))).toBe(true)
  })

  it("does not add a day after two hard days felt too hard, and does not take one away for it", () => {
    const base = { intake: intake("2027-01-13", 9, wish), startDate: "2027-01-13" }
    const plan = (count: number) => ({ generatedAt: "2027-01-04T00:00:00.000Z", intake: intake("2027-01-04", 9), progress: [],
      activePlan: { frame: { lengthDays: 9 }, sessions: [2, 5, 8].slice(0, count).map(day => ({ day, slot: "AM", role: "QUALITY" })) },
    }) as unknown as PlanBetaStateV3
    expect(decideThirdMain({ ...base, plans: [plan(2)], lastPlanHard: true })).toBe("LAST_PLAN_HARD")
    expect(decideThirdMain({ ...base, plans: [plan(2)], lastPlanHard: false })).toBe("THREE")
    expect(decideThirdMain({ ...base, plans: [plan(3)], lastPlanHard: true })).toBe("THREE")
    expect(decideThirdMain({ ...base, plans: null, lastPlanHard: false })).toBe("HISTORY_UNREADABLE")
  })

  it("does not count skipped days or the rest of a replaced plan", async () => {
    const { state } = await next(intake("2027-01-04", 9, wish))
    expect(hardDatesBefore([state], "2027-01-13")).toEqual(["2027-01-05", "2027-01-08", "2027-01-11"])
    const skipped = planBetaStateV3Schema.parse({ ...state, progress: [{ sessionDay: 5, sessionSlot: "AM", state: "SKIPPED" }] })
    expect(savePlanBetaState(skipped).ok).toBe(true)
    expect(hardDatesBefore([skipped], "2027-01-13")).toEqual(["2027-01-05", "2027-01-11"])
    const upcoming = draft(intake("2027-01-13", 9, wish), skipped)
    expect(upcoming.thirdMain).toBe("MAIN_NOT_FINISHED")
    expect(upcoming.generated.candidates[0].sessions.filter(s => s.role === "QUALITY")).toHaveLength(2)
    const replaced = { ...state, generatedAt: "2027-01-07T00:00:00.000Z", intake: { ...state.intake, startDate: "2027-01-07" } } as PlanBetaStateV3
    expect(hardDatesBefore([state, replaced], "2027-01-16")).toEqual(["2027-01-05", "2027-01-08", "2027-01-11", "2027-01-14"])
  })

  it("stays under every upper limit with skipped days, breaks and mixed plan lengths", () => {
    let seed = 20261225
    const random = () => (seed = (seed * 48271) % 2147483647) / 2147483647
    const pick = <T,>(values: readonly T[]) => values[Math.floor(random() * values.length)]!
    const limits = [[10, 4], [21, 7], [42, 14], [91, 30]] as const
    const seen = new Set<string | undefined>(), highest = new Map<number, number>()
    for (let run = 0; run < 300; run++) {
      const plans: PlanBetaStateV3[] = []
      let start = "2027-01-04"
      for (let cycle = 0; cycle < 12; cycle++) {
        const frame = pick([9, 9.5, 10] as const), length = Math.ceil(frame)
        const days = spreadTrainingDays(pick(["EVERY_DAY", 6] as const), frame)
        const input = intake(start, frame, random() < 0.9 ? { thirdMainDay: true, recentTraining: { ...proven, answeredOn: start } } : {}, days)
        const last = hardDatesBefore(plans, start).at(-1)
        const earliest = last ? Math.max(1, 4 - between(last, start)) : 1
        const decision = decideThirdMain({ intake: input, startDate: start, plans, lastPlanHard: random() < 0.1 })
        seen.add(decision)
        const mainDays = plannedQualityDays(days, "EXPERIENCED", "LT_INTENT", frame, earliest, decision === "THREE")
        plans.push({ generatedAt: start + "T00:00:00.000Z", intake: input,
          activePlan: { frame: { lengthDays: frame }, sessions: mainDays.map(day => ({ day, slot: "AM", role: "QUALITY" })) },
          progress: mainDays.filter(() => random() < 0.15).map(day => ({ sessionDay: day, sessionSlot: "AM", state: "SKIPPED" })),
        } as unknown as PlanBetaStateV3)
        // Usually the next day, sometimes after a break, sometimes replaced early.
        start = isoShift(start, random() < 0.1 ? 4 : length + (random() < 0.1 ? 5 : 0))
      }
      const hard = hardDatesBefore(plans, "2028-01-01")
      for (const [window, limit] of limits) {
        const most = Math.max(...hard.map(from => hard.filter(date => date >= from && between(from, date) < window).length))
        highest.set(window, Math.max(highest.get(window) ?? 0, most))
        expect(most, `${run}: ${window} days ${hard.join()}`).toBeLessThanOrEqual(limit)
      }
    }
    expect(seen).toContain("THREE"); expect(seen).toContain("LIGHTER")
    expect(highest.get(21)).toBeGreaterThanOrEqual(6)
  })

  it("lapses quietly when the next calendar has no room", () => {
    const plan = draft({ ...intake("2027-01-04", 9, wish), ...intake("2027-01-04", 7), ...wish })
    expect(plan.intake.thirdMainDay).toBeUndefined()
    expect(plan.intake.recentTraining).toEqual(proven)
  })
})
