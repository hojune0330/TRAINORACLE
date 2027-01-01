import type { PlanSession } from "@impl/plan-generator/types"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { resolveCatalogBinding } from "@impl/prescription/catalog-session-binding"
import { initializeCanonicalJournalFixture } from "../test/canonical-journal-fixture"
import { setActiveLocalAccount } from "./account/local-journal-ownership"
import { linkedEvidence, missedTooHard } from "./coach-observation.test-fixture"
import { readCatalogCycleDraftSource } from "./catalog-cycle-draft"
import { applyStepUpState, mainsInOrder, readCycleOutcome, stepUpOffer } from "./step-up-plan"
import { acceptTrial, finishCycle, startStepUp, type StepUpPolicy, type StepUpState } from "./step-up-states"
import { isoShift } from "./dates"
import { JOURNAL_STORAGE_KEY } from "./journal-storage-keys"
import { generatePlanFromDraft, selectPlanForActivation } from "./plan-beta-flow"
import { planBetaStateV3Schema, type PlanBetaIntake, type PlanBetaStateV3 } from "./plan-beta-schema"
import { savePlanBetaState } from "./plan-beta-store"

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
type Log = { main?: number; other?: number; easy?: number; missed?: boolean; tooHardToFinish?: boolean }
const good: Log = {}, hard: Log = { main: 9 }, missed: Log = { missed: true }

/** Real generation, selection, saving and journal reading, cycle after cycle. Synthetic, not evidence of an effect. */
function season(logs: readonly Log[], focus: "LT_INTENT" | "VO2_INTENT" = "VO2_INTENT") {
  const minutes: number[] = [], phases: string[] = []
  let start = "2027-01-04", plan: PlanBetaStateV3 | undefined, step: StepUpState | undefined
  for (const log of logs) {
    vi.setSystemTime(new Date(start + "T03:00:00Z"))
    if (plan && step) step = finishCycle(step, readCycleOutcome(plan, readCatalogCycleDraftSource(plan)!.response, step), policy)
    const draft = generatePlanFromDraft(intake(start, focus), "NO_KNOWN_RISK", undefined, undefined, undefined, plan)
    if (draft.kind !== "generated") throw Error(JSON.stringify(draft))
    step ??= startStepUp(mainsInOrder(draft.generated.candidates[0].sessions).map(s =>
      (s.prescription as { catalogWorkout: { catalogId: string } }).catalogWorkout.catalogId))
    const held = applyStepUpState(draft.generated, step)
    if (!held) throw Error("Cannot restore the confirmed amount")
    const offer = stepUpOffer(step, held.candidates[0].sessions, policy)
    if (offer) step = acceptTrial(step, offer.key, offer.toId, policy)
    const next = applyStepUpState(held, step)
    if (!next) throw Error("Cannot apply the offer")
    const selected = selectPlanForActivation(next.candidates[0].candidateId, next, draft.gate, { ...draft.intake, startDate: start })
    if (selected.kind !== "selected") throw Error(selected.code)
    plan = planBetaStateV3Schema.parse(selected.state)
    expect(savePlanBetaState(plan).ok).toBe(true)
    minutes.push(work(plan.activePlan.sessions)); phases.push(step.phase.kind)
    const savedAt = isoShift(start, 8) + "T12:00:00Z", middle = focus === "VO2_INTENT" ? 8 : 7
    const [first, ...others] = linkedEvidence(plan, log.main ?? middle, savedAt)
    const firstLog = log.tooHardToFinish ? missedTooHard(first!) : first!
    localStorage.setItem(JOURNAL_STORAGE_KEY, JSON.stringify(log.missed ? []
      : [firstLog, ...others.map(e => ({ ...e, rpe: log.other ?? middle })), ...linkedEvidence(plan, log.easy ?? 3, savedAt, "EASY")]))
    start = isoShift(start, 9)
  }
  return { minutes, phases }
}

describe("step-ups through the real plan engine", () => {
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
    for (const log of [{ easy: 6 }, { other: 9 }]) expect(season([good, good, log, good]).phases.at(-1)).toBe("TRIAL")
  })
  it("stops where no reviewed workout is left", () => {
    expect(season(Array(8).fill(good), "LT_INTENT").minutes).toEqual([36, 36, 40, 40, 40, 40, 40, 40])
  })
})
