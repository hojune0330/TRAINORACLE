import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { initializeCanonicalJournalFixture } from "../test/canonical-journal-fixture"
import { applyActivePlanEdit, prepareCurrentActivePlanEdit } from "./active-plan-edit-store"
import { createSelfReportedAthleteRecord, saveAthleteRecord } from "./athlete-records"
import { DETAILED_PRESCRIPTION_APPROVALS } from "./detailed-prescription-approvals"
import { isoShift } from "./dates"
import { todayISO } from "./journal-store"
import { generatePlanFromDraft } from "./plan-beta-flow"
import { planBetaStateV3Schema, type PlanBetaStateV3 } from "./plan-beta-schema"
import { loadVersionedPlanBetaState } from "./plan-beta-store"
import { linkedEvidence } from "./coach-observation.test-fixture"
import { JOURNAL_STORAGE_KEY } from "./journal-storage-keys"
import { savePlanBetaState } from "./plan-beta-store"
import { nextFrameWindow, sessionUpperSeconds } from "./plan-schedule"
import { saveSelectedPlanCandidate } from "../screens/plan-beta/plan-selection"

vi.mock("./plan-mutation-lock", () => ({ PLAN_BETA_MUTATION_LOCK_NAME: "test-plan-lock", getPlanMutationLockManager: () => ({
  request: async (_name: string, _options: unknown, run: (lock: object) => unknown) => run({}),
}) }))

const START = "2026-10-02"
const EVENTS = [
  { eventDistanceM: 800, seconds: 124.25, templateId: "MD-800-01", trainingFocus: "GLY_INTENT" },
  { eventDistanceM: 1500, seconds: 245.75, templateId: "MD-1500-01", trainingFocus: "MIXED_INTENT" },
  { eventDistanceM: 3000, seconds: 548.5, templateId: "MD-3000-01", trainingFocus: "VO2_INTENT" },
] as const
const day = (value: string) => vi.setSystemTime(new Date(value + "T03:00:00Z"))

function draftFor(event: (typeof EVENTS)[number], startDate: string, more: object = {}) {
  const approval = DETAILED_PRESCRIPTION_APPROVALS.find(row => row.templateId === event.templateId)!
  return { eventGroup: "MIDDLE_DISTANCE" as const, eventDistanceM: event.eventDistanceM, competitionDivision: "OPEN" as const,
    experienceBand: "EXPERIENCED" as const, availableDayCount: 3 as const, requestedFrameLength: 9 as const,
    trainingFocus: event.trainingFocus, secondSessionMode: "SINGLE_SESSION_ONLY" as const, trainingTimePreference: "VARIES" as const,
    selectedDetailedTemplateRef: { templateId: approval.templateId, version: approval.templateVersion,
      fingerprint: approval.templateContentFingerprint }, startDate, ...more }
}

/** Save a plan paced by the runner's record, then let the runner cut the first easy day. */
async function cutPlan(event: (typeof EVENTS)[number], maximumMinutes: number | null, more: object = {}) {
  const record = createSelfReportedAthleteRecord({ id: "mine", purpose: "RECENT_RESULT", eventDistanceM: event.eventDistanceM,
    performanceSeconds: event.seconds, achievedOn: "2026-09-25", seasonId: null }, new Date())!
  expect(saveAthleteRecord(record, new Date())).toMatchObject({ ok: true })
  const plan = generatePlanFromDraft(draftFor(event, START, more), "NO_KNOWN_RISK", { selectedRecordId: "mine" })
  if (plan.kind !== "generated") throw Error(JSON.stringify(plan))
  expect(plan.prescriptionBinding.kind).toBe("bound")
  const saved = await saveSelectedPlanCandidate({ candidateId: plan.generated.candidates[0].candidateId, startDate: START },
    plan.generated, plan.gate, plan.intake, plan.athleteEvidence, () => true)
  if (saved.kind !== "saved") throw Error(saved.code)
  const state = planBetaStateV3Schema.parse(saved.state)
  const easy = state.activePlan.sessions.find(s => s.role === "EASY")!
  if (maximumMinutes === null) return { before: state, at: { day: easy.day, slot: easy.slot } }
  const edit = await prepareCurrentActivePlanEdit({ source: { day: easy.day, slot: easy.slot }, action: "DURATION",
    maximumMinutes, unstartedConfirmed: true, noFixedFutureCommitments: true })
  if (edit.kind !== "ready") throw Error(JSON.stringify(edit))
  expect((await applyActivePlanEdit(edit.proposal, true)).kind).toBe("applied")
  return { before: loadVersionedPlanBetaState() as PlanBetaStateV3, at: { day: easy.day, slot: easy.slot } }
}

function nextPlan(before: PlanBetaStateV3, event: (typeof EVENTS)[number], more: object = {}, selection?: object) {
  const startDate = isoShift(before.intake.startDate!, 10)
  day(startDate)
  return generatePlanFromDraft(draftFor(event, startDate, more), "NO_KNOWN_RISK", selection, undefined, undefined, before,
    nextFrameWindow(before, todayISO()).continuedKey)
}

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"] })
  day(START)
  localStorage.clear()
  await initializeCanonicalJournalFixture()
})
afterEach(() => { vi.useRealTimers(); localStorage.clear() })

describe("an easy day the runner made shorter in a plan paced by a record", () => {
  it.each(EVENTS.flatMap(event => [40, 55].map(minutes => ({ ...event, minutes }))))(
    "gives a next $eventDistanceM m plan that stays within $minutes minutes", async ({ minutes, ...event }) => {
      const { before, at } = await cutPlan(event as (typeof EVENTS)[number], minutes)
      for (const selection of [undefined, { selectedRecordId: "mine" }]) {
        const next = nextPlan(before, event as (typeof EVENTS)[number], {}, selection)
        if (next.kind !== "generated") throw Error(JSON.stringify(next))
        for (const candidate of next.generated.candidates) {
          const same = candidate.sessions.find(s => s.day === at.day && s.slot === at.slot)!
          expect(same.role).toBe("EASY")
          expect(sessionUpperSeconds(same)).toBeLessThanOrEqual(minutes * 60)
        }
      }
    })

  it("keeps the limit in the plan after the next one", async () => {
    const event = EVENTS[0], { before, at } = await cutPlan(event, 40)
    const plan = nextPlan(before, event, {}, { selectedRecordId: "mine" })
    if (plan.kind !== "generated") throw Error(JSON.stringify(plan))
    const saved = await saveSelectedPlanCandidate({ candidateId: plan.generated.candidates[0].candidateId,
      startDate: isoShift(START, 10) }, plan.generated, plan.gate, plan.intake, plan.athleteEvidence, () => true, before, plan.cycleDraft)
    if (saved.kind !== "saved") throw Error(saved.code)
    const third = nextPlan(planBetaStateV3Schema.parse(saved.state), event)
    if (third.kind !== "generated") throw Error(JSON.stringify(third))
    for (const candidate of third.generated.candidates) {
      expect(sessionUpperSeconds(candidate.sessions.find(s => s.day === at.day && s.slot === at.slot)!)).toBeLessThanOrEqual(40 * 60)
    }
  })

  it.each(["journal pain", "pain on the plan", "too hard twice", "unreadable journal"] as const)(
    "holds the next plan after %s exactly as it would without the cut", async signal => {
      const outcome = async (minutes: number | null) => {
        localStorage.clear()
        await initializeCanonicalJournalFixture()
        day(START)
        const days = { availableDayCount: 5 }
        let { before } = await cutPlan(EVENTS[0], minutes, days)
        const entries = linkedEvidence(before, signal === "too hard twice" ? 10 : 7, "2026-10-11T03:00:00Z")
        expect(entries.length).toBeGreaterThan(0)
        if (signal === "journal pain") entries[0] = { ...entries[0]!, painCheckStatus: "SIGNAL_REPORTED" }
        if (signal === "pain on the plan") {
          const main = before.activePlan.sessions.find(s => s.role === "QUALITY")!
          before = planBetaStateV3Schema.parse({ ...before, progress: [{ sessionDay: main.day, sessionSlot: main.slot, state: "PAIN_CHECKIN" }] })
          expect(savePlanBetaState(before).ok).toBe(true)
        }
        localStorage.setItem(JOURNAL_STORAGE_KEY, signal === "unreadable journal" ? "{broken" : JSON.stringify(entries))
        const next = nextPlan(before, EVENTS[0], days, { selectedRecordId: "mine" })
        return next.kind === "generated" ? next.kind : next
      }
      const cut = await outcome(40)
      expect(cut).toEqual(await outcome(null))
      // Two sessions that felt too hard do not hold a plan or cut its volume (14.14).
      if (signal === "too hard twice") expect(cut).toBe("generated")
      else expect(cut).not.toBe("generated")
    })

  it.each([["purpose", { trainingFocus: "LT_INTENT", selectedDetailedTemplateRef: null }], ["days", { availableDayCount: 5 }]])(
    "still asks when the next plan has another %s", async (_name, more) => {
      const { before } = await cutPlan(EVENTS[0], 40)
      expect(nextPlan(before, EVENTS[0], more)).toEqual({ kind: "rejected", code: "CYCLE_TIME_LIMIT_REVIEW" })
    })
})
