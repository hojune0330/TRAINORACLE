import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { defaultInstantCandidate } from "../screens/plan-beta/instant-plan-projection"
import { QUICK_INTAKE_DEFAULTS } from "../screens/plan-beta/plan-intake-navigation"
import { saveSelectedPlanCandidate } from "../screens/plan-beta/plan-selection"
import { initializeCanonicalJournalFixture } from "../test/canonical-journal-fixture"
import { linkedEvidence } from "./coach-observation.test-fixture"
import { reviewPlanFit } from "./coach-plan-fit"
import { isoShift } from "./dates"
import { FIELD_PROVENANCE } from "./field-provenance"
import { JOURNAL_STORAGE_KEY } from "./journal-storage-keys"
import { generatePlanFromDraft, type PlanDraftGeneration } from "./plan-beta-flow"
import { planBetaStateV3Schema, type PlanBetaIntake, type PlanBetaStateV3 } from "./plan-beta-schema"
import { readPlanBetaStateFromStorage, savePlanBetaState } from "./plan-beta-store"
import { sessionUpperSeconds } from "./plan-schedule"
import { fitWeeklyMinutes } from "./weekly-training-load"

const start = "2027-01-04"
type Draft = Extract<PlanDraftGeneration, { kind: "generated" }>

beforeEach(async () => {
  localStorage.clear()
  sessionStorage.clear()
  await initializeCanonicalJournalFixture()
  vi.useFakeTimers({ toFake: ["Date"] })
  vi.setSystemTime(new Date(start + "T03:00:00Z"))
})
afterEach(() => { vi.useRealTimers() })

function schedule(length: 7 | 9, startDate: string, days: number[]): PlanBetaIntake {
  return {
    ...QUICK_INTAKE_DEFAULTS, eventGroup: "FIVE_K", eventDistanceM: 5000, experienceBand: "DEVELOPING",
    requestedFrameLength: length, availableDayCount: days.length as 4 | 5, trainingTimePreference: "MORNING",
    startDate, personalSchedule: { startDate, days: days.map(day => ({
      date: isoShift(startDate, day - 1), slot: "AM", maxMinutes: 60,
    })) },
  }
}

function reopen() {
  const read = readPlanBetaStateFromStorage()
  if (read.kind !== "loaded") throw Error(read.kind)
  return planBetaStateV3Schema.parse(read.state)
}

async function save(draft: Draft, startDate: string, plan = draft.generated, previous?: PlanBetaStateV3) {
  const preferred = defaultInstantCandidate(plan)
  const selected = reviewPlanFit(plan, draft.intake, preferred).recommended ?? preferred
  const result = await saveSelectedPlanCandidate({ candidateId: selected.candidateId, startDate },
    plan, draft.gate, draft.intake, draft.athleteEvidence, () => true, previous, draft.cycleDraft)
  if (result.kind !== "saved") throw Error(result.code)
  const stored = reopen()
  expect(stored.activePlan.sessions).toEqual(selected.sessions)
  return stored
}

function finish(plan: PlanBetaStateV3, nextDate: string) {
  vi.setSystemTime(new Date(nextDate + "T03:00:00Z"))
  const runs = plan.activePlan.sessions.filter(s => s.role !== "REST")
  const completed = planBetaStateV3Schema.parse({ ...plan, progress: runs.map(s => ({
    sessionDay: s.day, sessionSlot: s.slot, state: "COMPLETED",
  })) })
  expect(savePlanBetaState(completed).ok).toBe(true)
  const at = nextDate + "T01:00:00Z"
  const entries = [...linkedEvidence(completed, 3, at, "EASY"), ...linkedEvidence(completed, 6, at)]
    .map(row => {
      const session = runs.find(s => isoShift(start, s.day - 1) === row.date)!
      return { ...row, durationMin: String(Math.ceil(sessionUpperSeconds(session)! / 6) / 10),
        fieldProvenance: { ...row.fieldProvenance, durationMin: { provenance: FIELD_PROVENANCE.explicit } } }
    })
  expect(entries).toHaveLength(5)
  localStorage.setItem(JOURNAL_STORAGE_KEY, JSON.stringify(entries))
  return reopen()
}

it.each([7, 9] as const)("keeps the selected easy ceiling when day 3 is removed from a %i-day frame", async length => {
  const days = length === 7 ? [1, 2, 3, 4, 6] : [1, 2, 3, 5, 7]
  const first = generatePlanFromDraft(schedule(length, start, days), "NO_KNOWN_RISK")
  if (first.kind !== "generated") throw Error(first.code)
  const shorter = fitWeeklyMinutes(first.generated, first.intake, 220)
  if (!shorter) throw Error("Expected an available weekly adjustment")
  expect(shorter.changes).toEqual([{ day: 1, from: 2700, to: 1800 }])
  const nextDate = isoShift(start, length)
  const previous = finish(await save(first, start, shorter.plan), nextDate)
  const prior = previous.activePlan.sessions
  expect(sessionUpperSeconds(prior.find(s => s.day === 1)!)).toBe(1800)
  expect(prior.find(s => s.day === 3)?.role).toBe("EASY")
  const mains = prior.filter(s => s.role === "QUALITY")
  expect(mains).toHaveLength(2)

  const follow = (dates: number[]) => generatePlanFromDraft(schedule(length, nextDate, dates),
    "NO_KNOWN_RISK", undefined, undefined, undefined, previous)
  const unchanged = follow(days)
  if (unchanged.kind !== "generated") throw Error(unchanged.code)
  expect(unchanged.cycleSummary?.decision?.reason).toBe("IN_RANGE")
  expect(sessionUpperSeconds(unchanged.generated.candidates[0].sessions.find(s => s.day === 1)!)).toBe(1800)

  const kept = days.filter(day => day !== 3)
  const next = follow(kept)
  expect(reopen()).toEqual(previous)
  if (length === 9 && next.kind === "rejected") {
    expect(next.code).toBe("CYCLE_SCHEDULE_REVIEW")
    return
  }
  if (next.kind !== "generated") throw Error(next.code)
  if (length === 7) expect(next.cycleSummary?.removedEasyDay).toBe(3)
  for (const candidate of next.generated.candidates) {
    const easy = candidate.sessions.find(s => s.day === 1)!
    expect(easy).toMatchObject({ role: "EASY", slot: "AM", plannedEnergyIntent: "BASE_INTENT" })
    expect.soft(sessionUpperSeconds(easy), candidate.kind).toBeLessThanOrEqual(1800)
    expect(candidate.sessions.filter(s => s.role === "QUALITY")).toEqual(mains)
    expect(candidate.sessions.filter(s => s.role !== "REST").map(s => s.day)).toEqual(kept)
  }
  const stored = await save(next, nextDate, next.generated, previous)
  expect(stored.intake.personalSchedule).toEqual(schedule(length, nextDate, kept).personalSchedule)
  expect(stored.activePlan.sessions.filter(s => s.role === "QUALITY")).toEqual(mains)
  expect(stored.activePlan.sessions.find(s => s.day === 3)?.role).toBe("REST")
  expect(sessionUpperSeconds(stored.activePlan.sessions.find(s => s.day === 1)!)).toBeLessThanOrEqual(1800)
}, 30_000)
