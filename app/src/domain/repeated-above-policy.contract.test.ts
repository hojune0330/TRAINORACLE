import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { divisionForGoal, eventGroupForDistance } from "../screens/plan-beta/plan-intake-navigation"
import { saveSelectedPlanCandidate } from "../screens/plan-beta/plan-selection"
import { initializeCanonicalJournalFixture } from "../test/canonical-journal-fixture"
import { setActiveLocalAccount } from "./account/local-journal-ownership"
import { linkedEvidence } from "./coach-observation.test-fixture"
import { dose } from "./coach-decision"
import { isoShift } from "./dates"
import type { PostSessionEntry } from "./journal-schema"
import { JOURNAL_STORAGE_KEY } from "./journal-storage-keys"
import { buildOraclePersonalResult } from "./oracle-personal-result"
import { generatePlanFromDraft } from "./plan-beta-flow"
import { planBetaStateV3Schema, type PlanBetaIntake, type PlanBetaStateV3 } from "./plan-beta-schema"
import { readPlanBetaStateFromStorage, savePlanBetaState } from "./plan-beta-store"
import { derivePlanCycleResponse } from "./plan-cycle-response"
import { LOWER_AFTER_REPEATED_ABOVE } from "./repeated-above-policy"

beforeEach(async () => {
  localStorage.clear(); sessionStorage.clear(); setActiveLocalAccount(null)
  await initializeCanonicalJournalFixture()
  vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(new Date("2027-01-04T03:00:00Z"))
})
afterEach(() => { vi.useRealTimers(); setActiveLocalAccount(null) })

function week(startDate: string, days = [1, 3, 4, 6]): PlanBetaIntake {
  return { startDate, eventGroup: "FIVE_K", eventDistanceM: 5000, competitionDivision: "OPEN",
    experienceBand: "DEVELOPING", availableDayCount: days.length as 3 | 4, requestedFrameLength: 7,
    trainingFocus: "VO2_INTENT", secondSessionMode: "SINGLE_SESSION_ONLY", trainingTimePreference: "EVENING",
    selectedDetailedTemplateRef: null,
    personalSchedule: { startDate, days: days.map(day => ({ date: isoShift(startDate, day - 1), slot: "PM", maxMinutes: 60 })) } }
}

/** Two confirmed main workouts, both reported above their target. */
async function hardWeek(rpe = 9) {
  const first = generatePlanFromDraft(week("2027-01-04"), "NO_KNOWN_RISK")
  if (first.kind !== "generated") throw Error(first.kind)
  const saved = await saveSelectedPlanCandidate({ candidateId: first.generated.candidates[0].candidateId, startDate: "2027-01-04" },
    first.generated, first.gate, first.intake, first.athleteEvidence, () => true)
  if (saved.kind !== "saved") throw Error(saved.code)
  const state = planBetaStateV3Schema.parse({ ...saved.state, progress: saved.state.activePlan.sessions
    .filter(s => s.role !== "REST").map(s => ({ sessionDay: s.day, sessionSlot: s.slot, state: "COMPLETED" })) })
  expect(savePlanBetaState(state).ok).toBe(true)
  vi.setSystemTime(new Date("2027-01-11T03:00:00Z"))
  const entries = linkedEvidence(state, rpe, "2027-01-10T03:00:00Z")
  localStorage.setItem(JOURNAL_STORAGE_KEY, JSON.stringify(entries))
  return { state, entries }
}
const next = (state: PlanBetaStateV3, days?: number[]) =>
  generatePlanFromDraft(week("2027-01-11", days), "NO_KNOWN_RISK", undefined, undefined, undefined, state)
const doses = (sessions: PlanBetaStateV3["activePlan"]["sessions"]) => sessions.filter(s => s.role === "QUALITY").map(dose)

it("keeps the amount after two hard days and offers a slower start instead", async () => {
  expect(LOWER_AFTER_REPEATED_ABOVE).toBe(false)
  const { state, entries } = await hardWeek()
  const plan = next(state)
  if (plan.kind !== "generated") throw Error(JSON.stringify(plan))
  expect(plan.cycleSummary).toMatchObject({ status: "MAINTAINED", reducedCount: 0, reviewCount: 0, maintainedCount: 2,
    decision: { action: "KEEP", reason: "REPEATED_ABOVE" } })
  for (const candidate of plan.generated.candidates) {
    expect(doses(candidate.sessions)).toEqual(doses(state.activePlan.sessions))
  }
  // The athlete still sees what happened, and the only cue is pace.
  expect(plan.cycleSummary?.decision?.observation).toContain("목표보다 힘들었어요")
  expect(plan.cycleSummary?.decision?.next).toContain("천천히")
  expect(plan.cycleSummary?.rows.every(row => row.repeatedAboveCount === 2)).toBe(true)
  expect(JSON.stringify(plan.cycleSummary)).not.toMatch(/줄[이여]|적은 구성/u)

  const response = derivePlanCycleResponse(entries, state, { kind: "loaded", plans: [] }, "2027-01-11")
  expect(response).toMatchObject({ signal: "REPEATED_HIGHER_EFFORT", recommendation: "MAINTAIN_AND_REVIEW",
    decision: { action: "KEEP", reason: "REPEATED_ABOVE" } })
  const oracle = buildOraclePersonalResult({ topicId: "focus", planState: state, today: "2027-01-11", entries,
    planHistory: { kind: "loaded", plans: [] } })
  expect(oracle.action).toBe("plan")
  expect(JSON.stringify([response.coachingNote, oracle.headline, oracle.summary])).not.toMatch(/줄[이여]/u)
})

it("still puts pain before any next plan", async () => {
  const { state, entries } = await hardWeek()
  localStorage.setItem(JOURNAL_STORAGE_KEY, JSON.stringify([{ ...entries[0], painCheckStatus: "SIGNAL_REPORTED" }, entries[1]]))
  expect(next(state)).toEqual({ kind: "blocked", code: "RECENT_JOURNAL_REQUIRES_REVIEW" })
})

it("does not fill a changed week with an unrelated workout after two hard days", async () => {
  const { state } = await hardWeek()
  expect(next(state, [1, 3, 4])).toEqual({ kind: "rejected", code: "CYCLE_SCHEDULE_REVIEW" })
})

it.each([800, 1500, 3000, 5000, 10000, 21097, 42195] as const)(
  "keeps %im going at the same amount through six weeks that all stay hard", async eventDistanceM => {
    const eventGroup = eventGroupForDistance(eventDistanceM)
    const journal: PostSessionEntry[] = []
    let prior: PlanBetaStateV3 | undefined
    for (let frame = 0; frame < 6; frame++) {
      const start = isoShift("2027-01-04", frame * 7)
      vi.setSystemTime(new Date(start + "T03:00:00Z"))
      const plan = generatePlanFromDraft({ ...week(start), eventGroup, eventDistanceM, competitionDivision: divisionForGoal(eventGroup),
        trainingFocus: eventDistanceM <= 1500 ? "MIXED_INTENT" : eventDistanceM <= 5000 ? "VO2_INTENT" : "LT_INTENT" },
        "NO_KNOWN_RISK", undefined, undefined, undefined, prior)
      if (plan.kind !== "generated") throw Error(JSON.stringify({ frame, plan }))
      if (prior) {
        expect(plan.cycleSummary).toMatchObject({ reducedCount: 0, decision: { action: "KEEP", reason: "REPEATED_ABOVE" } })
        expect(doses(plan.generated.candidates[0].sessions)).toEqual(doses(prior.activePlan.sessions))
      }
      const saved = await saveSelectedPlanCandidate({ candidateId: plan.generated.candidates[0].candidateId, startDate: start },
        plan.generated, plan.gate, plan.intake, plan.athleteEvidence, () => true, prior, plan.cycleDraft)
      if (saved.kind !== "saved") throw Error(JSON.stringify({ frame, code: saved.code }))
      const active = planBetaStateV3Schema.parse({ ...saved.state, progress: saved.state.activePlan.sessions
        .filter(s => s.role !== "REST").map(s => ({ sessionDay: s.day, sessionSlot: s.slot, state: "COMPLETED" })) })
      expect(savePlanBetaState(active).ok).toBe(true)
      const reopened = readPlanBetaStateFromStorage()
      if (reopened.kind !== "loaded" || reopened.state.version !== 3) throw Error(reopened.kind)
      prior = reopened.state
      const mains = prior.activePlan.sessions.filter(s => s.role === "QUALITY")
      linkedEvidence(prior, 9, isoShift(start, 6) + "T03:00:00Z").forEach((report, index) => {
        const target = mains[index]!.prescription
        if (target.kind !== "RPE_TIME_RANGE") throw Error(target.kind)
        journal.push({ ...report, rpe: target.rpe.maximum + 1 })
      })
      localStorage.setItem(JOURNAL_STORAGE_KEY, JSON.stringify(journal))
    }
  }, 90000)
