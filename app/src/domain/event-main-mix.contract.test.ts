import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { saveSelectedPlanCandidate } from "../screens/plan-beta/plan-selection"
import { refreshNoRecordFocus } from "../screens/plan-beta/instant-plan-intake"
import { withQuickDefaults } from "../screens/plan-beta/plan-intake-navigation"
import { initializeCanonicalJournalFixture } from "../test/canonical-journal-fixture"
import { setActiveLocalAccount } from "./account/local-journal-ownership"
import { longRunOptions } from "./catalog-condition-review"
import { linkedEvidence } from "./coach-observation.test-fixture"
import { assessMainResponse } from "./coach-decision"
import { readCatalogCycleDraftSource } from "./catalog-cycle-draft"
import { withOwnFocus } from "./event-main-mix"
import { JOURNAL_STORAGE_KEY } from "./journal-storage-keys"
import { generatePlanFromDraft } from "./plan-beta-flow"
import { readPlanCycleFeedback } from "./plan-cycle-response"
import { planBetaStateV3Schema, planIntakeSchema, type PlanBetaIntake, type PlanBetaStateV3 } from "./plan-beta-schema"

const START = "2027-01-04"
const group = (m: number) => m <= 3000 ? "MIDDLE_DISTANCE" : m === 5000 ? "FIVE_K" : m === 10000 ? "TEN_K" : "GENERAL_ENDURANCE"
beforeEach(async () => {
  localStorage.clear(); sessionStorage.clear(); setActiveLocalAccount(null)
  await initializeCanonicalJournalFixture()
  vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(new Date(`${START}T03:00:00Z`))
})
afterEach(() => { vi.useRealTimers(); setActiveLocalAccount(null) })

const quick = (event: number, experienceBand: PlanBetaIntake["experienceBand"] = "EXPERIENCED", more: Partial<PlanBetaIntake> = {}) =>
  withQuickDefaults(refreshNoRecordFocus({ eventDistanceM: event as PlanBetaIntake["eventDistanceM"], eventGroup: group(event),
    experienceBand, availableDayCount: 5, ...more }))
function draft(input: Partial<PlanBetaIntake>, start = START, predecessor?: PlanBetaStateV3) {
  vi.setSystemTime(new Date(`${start}T03:00:00Z`))
  const plan = generatePlanFromDraft({ ...input, startDate: start }, "NO_KNOWN_RISK", undefined, undefined, undefined, predecessor)
  if (plan.kind !== "generated") throw Error(JSON.stringify(plan))
  return plan
}
const mains = (sessions: readonly { role: string; plannedEnergyIntent: string }[]) =>
  sessions.filter(s => s.role === "QUALITY").map(s => s.plannedEnergyIntent.replace("_INTENT", ""))
const both = (plan: ReturnType<typeof draft>) => plan.generated.candidates.map(c => mains(c.sessions))

describe("two hard days for the event", () => {
  it.each([
    [800, "EXPERIENCED", ["MIXED", "GLY"]], [800, "DEVELOPING", ["MIXED", "VO2"]], [1500, "EXPERIENCED", ["MIXED", "VO2"]],
    [3000, "DEVELOPING", ["VO2", "LT"]], [5000, "EXPERIENCED", ["VO2", "LT"]], [10000, "EXPERIENCED", ["LT", "VO2"]],
    [21097, "EXPERIENCED", ["LT", "LT"]], [42195, "DEVELOPING", ["LT", "LT"]],
  ] as const)("%s m, %s", (event, experience, expected) => {
    const plan = draft(quick(event, experience))
    expect(both(plan)).toEqual([expected, expected])
    for (const session of plan.generated.candidates[0].sessions.filter(s => s.role === "QUALITY"))
      expect(session.prescription).toMatchObject({ kind: "RPE_TIME_RANGE", catalogWorkout: { catalogId: expect.any(String) } })
  })

  it("keeps the days, the count and the easy runs", () => {
    const input = quick(5000), plan = draft(input), same = draft(withOwnFocus(input, "VO2_INTENT"))
    const shape = (p: typeof plan) => p.generated.candidates.map(c => c.sessions.map(s => [s.day, s.slot, s.role]))
    expect(shape(plan)).toEqual(shape(same))
    const easy = (p: typeof plan) => p.generated.candidates.map(c => c.sessions.filter(s => s.role === "EASY"))
    expect(easy(plan)).toEqual(easy(same))
  })

  it("leaves beginners and single hard days alone", () => {
    expect(quick(5000, "NEW_TO_RUNNING").eventMix).toBeUndefined()
    expect(both(draft(quick(5000, "EXPERIENCED", { availableDayCount: 3 })))[0]).toEqual(["VO2"])
  })

  it("follows the runner's own purpose, even when it is the default one", () => {
    const own = withOwnFocus(quick(10000), "LT_INTENT")
    expect(both(draft(own))[0]).toEqual(["LT", "LT"])
    expect(refreshNoRecordFocus(own, "USER").eventMix).toBeUndefined()
  })

  it("lapses when the event or purpose no longer fits, and is refused in a stored plan", () => {
    const plan = draft({ ...quick(5000), eventDistanceM: 42195, eventGroup: "GENERAL_ENDURANCE", trainingFocus: "LT_INTENT" })
    expect(plan.intake.eventMix).toBeUndefined()
    const { intake } = draft(quick(5000))
    expect(planIntakeSchema.safeParse(intake).success).toBe(true)
    expect(planIntakeSchema.safeParse({ ...intake, trainingFocus: "LT_INTENT" }).success).toBe(false)
  })

  it("still offers a long run", () => {
    const plan = draft(quick(10000, "EXPERIENCED", { availableDayCount: "EVERY_DAY" }))
    expect(longRunOptions(plan.generated, plan.intake).length).toBeGreaterThan(0)
  })

  async function saved() {
    const plan = draft(quick(5000))
    const result = await saveSelectedPlanCandidate({ candidateId: plan.generated.candidates[0].candidateId, startDate: START },
      plan.generated, plan.gate, plan.intake, plan.athleteEvidence)
    if (result.kind !== "saved") throw Error(result.code)
    return planBetaStateV3Schema.parse(result.state)
  }
  const after = (rpe: number, state: PlanBetaStateV3) => {
    const entries = linkedEvidence(state, rpe, "2027-01-13T09:00:00Z")
    localStorage.setItem(JOURNAL_STORAGE_KEY, JSON.stringify(entries))
    vi.setSystemTime(new Date("2027-01-13T10:00:00Z"))
    return { entries, response: readCatalogCycleDraftSource(state)!.response }
  }

  it("is saved and carried into the next plan with the same workouts on both days", async () => {
    const state = await saved()
    after(7, state)
    const next = draft(state.intake, "2027-01-13", state)
    expect(both(next)).toEqual([["VO2", "LT"], ["VO2", "LT"]])
    const ids = (sessions: readonly { role: string; prescription: unknown }[]) => sessions.filter(s => s.role === "QUALITY")
      .map(s => (s.prescription as { catalogWorkout: { catalogId: string } }).catalogWorkout.catalogId)
    expect(ids(next.generated.candidates[0].sessions)).toEqual(ids(state.activePlan.sessions))
  })

  it("counts two kinds of hard day together when both felt too hard", async () => {
    const state = await saved(), { entries, response } = after(10, state)
    expect(assessMainResponse(state, response, entries)).toMatchObject({ action: "KEEP", reason: "REPEATED_ABOVE",
      observation: "본운동, 이틀 모두 10점으로 목표보다 힘들었어요." })
  })

  it("still answers after the first of the two", async () => {
    const state = await saved(), { entries } = after(9, state)
    vi.setSystemTime(new Date("2027-01-06T10:00:00Z"))
    const first = entries.slice(0, 1).map(e => ({ ...e, savedAt: "2027-01-06T09:00:00Z" }))
    expect(first[0]!.date).toBe("2027-01-06")
    expect(readPlanCycleFeedback(first, state, undefined, "2027-01-06").response.decision)
      .toMatchObject({ reason: "FIRST_EFFORT", observation: expect.stringContaining("9점") })
  })
})
