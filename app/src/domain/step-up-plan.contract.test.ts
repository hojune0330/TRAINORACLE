import type { PlanSession } from "@impl/plan-generator/types"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { resolveCatalogBinding } from "@impl/prescription/catalog-session-binding"
import { initializeCanonicalJournalFixture } from "../test/canonical-journal-fixture"
import { setActiveLocalAccount } from "./account/local-journal-ownership"
import { linkedEvidence, missedTooHard, withSegments } from "./coach-observation.test-fixture"
import { readCatalogCycleDraftSource } from "./catalog-cycle-draft"
import { createStepUpReview, mainsInOrder, readCycleOutcome, type ClosedFrame } from "./step-up-plan"
import { replaceCandidateCatalogWorkout } from "./catalog-plan-binding"
import { startStepUp, type StepUpPolicy, type StepUpState } from "./step-up-states"
import { isoShift } from "./dates"
import { JOURNAL_STORAGE_KEY } from "./journal-storage-keys"
import { generatePlanFromDraft, selectPlanForActivation } from "./plan-beta-flow"
import { planBetaStateV3Schema, type PlanBetaIntake, type PlanBetaStateV3 } from "./plan-beta-schema"
import { loadPlanBetaState, savePlanBetaState } from "./plan-beta-store"
import { advancePeriodizationContext } from "./periodization-lineage"

vi.setConfig({ testTimeout: 300000 })

beforeEach(async () => { localStorage.clear(); sessionStorage.clear(); setActiveLocalAccount(null)
  await initializeCanonicalJournalFixture(); vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(new Date("2027-01-04T03:00:00Z")) })
afterEach(() => { vi.useRealTimers() })

// Proposed, not approved by the coach.
const policy: StepUpPolicy = { cleanBeforeTrial: 2, cleanToGraduate: 2, cooldownCycles: 1, undecidedLimit: 2 }
const intake = (startDate: string, trainingFocus: "LT_INTENT" | "VO2_INTENT"): PlanBetaIntake => ({ startDate, eventGroup: "FIVE_K", eventDistanceM: 5000,
  competitionDivision: "OPEN", experienceBand: "EXPERIENCED", availableDayCount: 5, requestedFrameLength: 9, trainingFocus,
  secondSessionMode: "SINGLE_SESSION_ONLY", trainingTimePreference: "EVENING", selectedDetailedTemplateRef: null,
  personalSchedule: { startDate, days: [1, 3, 4, 6, 8].map(d => ({ date: isoShift(startDate, d - 1), slot: "PM" as const })) } })
const work = (sessions: readonly PlanSession[]) => mainsInOrder(sessions).reduce((sum, s) => {
  const binding = s.prescription.kind === "RPE_TIME_RANGE" ? s.prescription.catalogWorkout : undefined
  const workout = binding && resolveCatalogBinding(binding)
  if (!workout) throw Error("Expected a reviewed workout")
  return sum + workout.steps.filter(x => x.phase === "main" && x.kind === "WORK").reduce((a, x) => a + x.seconds!.maximum, 0)
}, 0) / 60

/** What the athlete logs for a cycle: effort on the raised or first workout, on the other one, and on easy runs. */
type Log = { main?: number; other?: number; easy?: number; missed?: boolean; tooHardToFinish?: boolean
  dose?: "no-segments" | "omit-last" | "shorten" | "change-recovery" }
const good: Log = {}, hard: Log = { main: 9 }, missed: Log = { missed: true }

/** Inactive trial overlay: advance the context just like the UI, but do not enable the UI path. */
function season(logs: readonly Log[], focus: "LT_INTENT" | "VO2_INTENT" = "VO2_INTENT") {
  const minutes: number[] = [], phases: string[] = [], outcomes: string[] = []
  const history: ClosedFrame[] = [], review = createStepUpReview(policy)
  let start = "2027-01-04", plan: PlanBetaStateV3 | undefined, pastApproval: string | undefined
  for (const log of logs) {
    vi.setSystemTime(new Date(start + "T03:00:00Z"))
    if (plan) {
      history.push({ plan, response: readCatalogCycleDraftSource(plan)!.response })
      const result = review.reviewRecordedCycle(history, start)
      if (!result) throw Error("Cycle history no longer matches")
      expect(review.reviewRecordedCycle(history, start)).toBe(result)
      outcomes.push(result)
    }
    const draft = generatePlanFromDraft(intake(start, focus), "NO_KNOWN_RISK", undefined, undefined, undefined, plan)
    if (draft.kind !== "generated") throw Error(JSON.stringify(draft))
    const held = review.preview(history, draft.generated, draft.intake)
    if (!held) throw Error("Cannot restore the confirmed amount")
    let approval = held.offer?.approval
    if (pastApproval) expect(review.preview(history, draft.generated, draft.intake, pastApproval)).toBeNull()
    if (approval) {
      const corrected = history.map((f, i) => i ? f : { ...f, response: { ...f.response, painReview: true as const } })
      expect(review.preview(corrected, draft.generated, draft.intake, approval)).toBeNull()
      expect(review.preview(history, draft.generated, draft.intake, "other")).toBeNull()
      const renewed = review.preview(history, draft.generated, draft.intake)?.offer
      if (!renewed) throw Error("No current offer")
      expect(renewed.approval).not.toBe(approval)
      expect(review.preview(history, draft.generated, draft.intake, approval)).toBeNull()
      approval = review.preview(history, draft.generated, draft.intake)!.offer!.approval
      pastApproval = approval
    }
    const preview = review.preview(history, draft.generated, draft.intake, approval)
    if (!preview) throw Error("Cannot apply the offer")
    const next = preview.generated
    const selected = selectPlanForActivation(next.candidates[0].candidateId, next, draft.gate, { ...draft.intake, startDate: start })
    if (selected.kind !== "selected") throw Error(selected.code)
    const previous = plan?.periodization
    const selectedPlan = planBetaStateV3Schema.parse(selected.state)
    const periodization = previous ? advancePeriodizationContext(previous, selectedPlan.generatedAt) : selectedPlan.periodization
    if (!periodization) throw Error("Missing or invalid cycle lineage")
    expect(savePlanBetaState({ ...selectedPlan, periodization }).ok).toBe(true)
    plan = planBetaStateV3Schema.parse(loadPlanBetaState())
    expect(plan.periodization).toEqual(periodization)
    expect(plan.periodization!.frameOrdinal).toBe(minutes.length + 1)
    minutes.push(work(plan.activePlan.sessions)); phases.push(preview.phase)
    const savedAt = isoShift(start, 8) + "T12:00:00Z", middle = focus === "VO2_INTENT" ? 8 : 7
    const active = plan
    const [first, ...others] = linkedEvidence(active, log.main ?? middle, savedAt).map(e => withSegments(active, e, log.dose))
    const firstLog = log.tooHardToFinish ? missedTooHard(first!) : first!
    localStorage.setItem(JOURNAL_STORAGE_KEY, JSON.stringify(log.missed ? []
      : [firstLog, ...others.map(e => ({ ...e, rpe: log.other ?? middle })), ...linkedEvidence(plan, log.easy ?? 3, savedAt, "EASY")]))
    start = isoShift(start, 9)
  }
  return { minutes, phases, outcomes }
}

describe("step-ups through the real plan engine", () => {
  it.each(["no-segments", "omit-last", "shorten", "change-recovery"] as const)(
    "does not graduate a trial or hold with %s", dose => {
      const { minutes, phases } = season([good, good, { dose }, { dose }, good])
      expect(phases.slice(2)).toEqual(["TRIAL", "HOLD", "BASELINE"])
      expect(minutes.at(-1)).toBe(16)
    })
  it("does not use a different prescription, a past link or another trial to graduate", () => {
    const start = "2027-01-04"
    const draft = generatePlanFromDraft(intake(start, "VO2_INTENT"), "NO_KNOWN_RISK")
    if (draft.kind !== "generated") throw Error("No draft")
    const state = startStepUp(["P-VO2-2-4", "P-VO2-2-4"])
    const trial: StepUpState = { items: state.items,
      phase: { kind: "TRIAL", key: "MAIN_1", trialId: "P-VO2-2-5", clean: 0, undecided: 0 } }
    const held = draft.generated
    const first = mainsInOrder(held.candidates[0].sessions)[0]!
    const binding = first.prescription.kind === "RPE_TIME_RANGE" && first.prescription.catalogWorkout
    if (!binding) throw Error("Missing first workout")
    const raised = replaceCandidateCatalogWorkout(held, first, "P-VO2-2-5",
      { ...binding.inputs, availableSeconds: null }, true)!
    for (const next of [held, raised]) for (const candidate of next.candidates) {
      const selected = selectPlanForActivation(candidate.candidateId, next, draft.gate, { ...draft.intake, startDate: start })
      if (selected.kind !== "selected") throw Error(selected.code)
      const plan = planBetaStateV3Schema.parse(selected.state)
      expect(savePlanBetaState(plan).ok).toBe(true)
      const entries = linkedEvidence(plan, 8, "2027-01-12T12:00:00Z").map(e => withSegments(plan, e, undefined))
      localStorage.setItem(JOURNAL_STORAGE_KEY, JSON.stringify(entries))
      vi.setSystemTime(new Date("2027-01-13T03:00:00Z"))
      const response = readCatalogCycleDraftSource(plan)!.response
      expect(readCycleOutcome(plan, response, trial)).toBe(next === held ? "MISSING" : "CLEAN")
      const stale = response.rows.map(row => ({ ...row, plannedSessionId: "previous" }))
      expect(readCycleOutcome(plan, { ...response, rows: stale }, trial)).toBe("MISSING")
      expect(readCycleOutcome(plan, { ...response, rows: stale, painReview: true }, trial)).toBe("PAIN")
      vi.setSystemTime(new Date("2027-01-04T03:00:00Z"))
    }
  })
  it("tries one reviewed step, confirms it, then moves to the next workout", () => {
    const { minutes, phases } = season(Array(10).fill(good))
    expect(minutes).toEqual([16, 16, 18, 18, 18, 18, 20, 20, 20, 20])
    expect(phases).toEqual(["BASELINE", "BASELINE", "TRIAL", "TRIAL", "BASELINE", "BASELINE", "TRIAL", "TRIAL", "BASELINE", "BASELINE"])
  })
  it("brings the confirmed amount back after overload and does not bounce straight up again", () => {
    const { minutes, phases } = season([good, good, hard, good, good, good, good])
    expect(minutes).toEqual([16, 16, 18, 16, 16, 16, 18])
    expect(phases.slice(2, 6)).toEqual(["TRIAL", "COOLDOWN", "BASELINE", "BASELINE"])
  })
  it("reads a workout abandoned as too hard as overload", () => {
    expect(season([good, good, { tooHardToFinish: true }, good]).phases.at(-1)).toBe("COOLDOWN")
  })
  it("keeps the trial through one missing cycle and gives it up after two", () => {
    const { minutes, phases } = season([good, good, missed, missed, good])
    expect(minutes).toEqual([16, 16, 18, 18, 16])
    expect(phases).toEqual(["BASELINE", "BASELINE", "TRIAL", "HOLD", "BASELINE"])
  })
  it("does not blame the raised workout for hard easy runs or for the other workout", () => {
    for (const log of [{ easy: 6 }, { other: 9 }]) {
      const result = season([good, good, log, good])
      expect(result.outcomes.at(-1)).toBe("OTHER_HARD")
      expect(result.phases.at(-1)).toBe("TRIAL")
    }
  })
  it("stops where no reviewed workout is left", () => {
    expect(season(Array(8).fill(good), "LT_INTENT").minutes).toEqual([36, 36, 40, 40, 40, 40, 40, 40])
  })
})
