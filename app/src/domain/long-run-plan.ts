import type { PlanGenerationSuccess, PlanSession } from "@impl/plan-generator/types"
import { longRunOptions, type LongRunOption } from "./catalog-condition-review"
import { replaceCandidateCatalogWorkout, restoreCandidateEasyRun } from "./catalog-plan-binding"
import { longRunOutcome } from "./long-run-evidence"
import { runningShape } from "./coach-method"
import { scheduleProblem } from "./plan-schedule"
import { isoShift } from "./dates"
import { longRunLengths, longRunStopFor, type LongRunHistory } from "./long-run-history"
import { isLongRun, LONG_RUN_SPACING_DAYS, longRunDays } from "./long-run"
import type { PlanBetaIntake, PlanBetaStateV3 } from "./plan-beta-schema"
import type { PlanCycleResponse } from "./plan-cycle-response"

const bindingOf = (session: PlanSession | undefined) =>
  session?.prescription.kind === "RPE_TIME_RANGE" ? session.prescription.catalogWorkout : undefined
const slotOf = (session: PlanSession) => session.slot === "PM" ? "PM" as const : "AM" as const

// Shorter steady runs are normal easy days, not evidence for a long run.
// A change from run/walk to continuous always needs review on this date.
export function steadyDayOptions(plan: PlanGenerationSuccess, intake: PlanBetaIntake, earliest: number, day: number) {
  const [a, b] = plan.candidates
  if (intake.secondSessionMode !== "SINGLE_SESSION_ONLY" || intake.personalSchedule?.otherTrainingDates ||
    intake.firstQualityOnly || intake.selectedDetailedTemplateRef || intake.trainingFocus === "RECOVERY_INTENT" ||
    !longRunDays(a.sessions, intake.requestedFrameLength, earliest).includes(day) ||
    a.sessions.some(isLongRun) || a.selectedEnergyIntent !== intake.trainingFocus) return []
  const source = a.sessions.find(s => s.day === day)
  const other = b.sessions.find(s => s.day === day)
  if (!source || !other || source.slot !== other.slot ||
    [source, other].some(s => s.role !== "EASY" || s.plannedEnergyIntent !== "BASE_INTENT" ||
      !bindingOf(s) || bindingOf(s)?.acceptedDurationSeconds || bindingOf(s)?.inputs.confirmedRequirements.length)) return []
  const before = runningShape(source), companion = runningShape(other)
  if (!before?.totalRun || !companion || source.prescription.kind !== "RPE_TIME_RANGE") return []
  const rpe = source.prescription.rpe
  const inputs = { eventDistanceM: intake.eventDistanceM, experience: intake.experienceBand,
    availableSeconds: null, confirmedRequirements: [], fiveK: null, segmentPaces: [] }
  const address = { day, slot: slotOf(source) }
  return ["P-BASE-C-1200", "P-BASE-C-1500", "P-BASE-C", "X-BASE-01"].flatMap(id => {
    if (id === bindingOf(source)?.catalogId) return []
    const next = replaceCandidateCatalogWorkout(plan, address, id, inputs, false, "BALANCED_EASY_ONLY")
      ?? replaceCandidateCatalogWorkout(plan, address, id, inputs)
    const updated = next?.candidates[0].sessions.find(s => s.day === day)
    const run = updated && runningShape(updated)
    const alternative = next?.candidates[1].sessions.find(s => s.day === day)
    const second = alternative && runningShape(alternative)
    if (!second || second.totalRun > companion.totalRun || second.seconds > companion.seconds ||
      (alternative !== other && (second.walks < companion.walks || second.longest > companion.longest))) return []
    if (!next || !run?.continuous || run.seconds > before.seconds || run.totalRun > before.totalRun ||
      updated?.prescription.kind !== "RPE_TIME_RANGE" || updated.prescription.rpe.maximum > rpe.maximum ||
      updated.prescription.rpe.minimum > rpe.minimum || scheduleProblem(intake, next.candidates[0].sessions)) return []
    return [{ id, day, plan: next, seconds: run.seconds, before, rpe: updated.prescription.rpe }]
  })
}

/** First day of a plan starting on `startDate` that is far enough from the last long run. */
export function earliestLongRunDay(previous: PlanBetaStateV3 | null | undefined, startDate: string): number {
  if (!previous) return 1
  const from = previous.intake.startDate ?? previous.generatedAt.slice(0, 10)
  const last = previous.activePlan.sessions.filter(isLongRun).map(s => isoShift(from, s.day - 1)).sort().at(-1)
  if (!last) return 1
  let day = 1
  while (day < 11 && isoShift(startDate, day - 1) < isoShift(last, LONG_RUN_SPACING_DAYS)) day += 1
  return day
}

/** The next plan keeps the long run only when the last one was really done, at
 * the planned effort or easier. Never a longer one, and shorter when recent runs no longer reach it. */
export function carryLongRun(generated: PlanGenerationSuccess, intake: PlanBetaIntake, startDate: string | undefined,
  previous: PlanBetaStateV3, response: PlanCycleResponse, earliest?: number, history?: LongRunHistory): PlanGenerationSuccess {
  const session = previous.activePlan.sessions.find(isLongRun) as PlanSession | undefined
  const binding = bindingOf(session)
  if (!session || session.prescription.kind !== "RPE_TIME_RANGE" || !binding || !startDate || previous.activePlan.selectionActor !== "SELF"
    || previous.intake.eventDistanceM !== intake.eventDistanceM || previous.intake.experienceBand !== intake.experienceBand
    || intake.trainingFocus === "RECOVERY_INTENT" || intake.personalSchedule?.otherTrainingDates
    || response.painReview || response.historyReadIncomplete || response.rejectedLinkCount ||
    response.conflictCount || response.duplicateCount) return generated
  const row = response.rows.find(r => r.day === session.day && r.slot === session.slot && r.role === "EASY")
  if (!row || longRunOutcome(row) !== "FINISHED") return generated
  // A previous 60-minute session may have fit A's envelope but not B's. The
  // proof is the completed session, not an override flag from one envelope.
  const firstDay = earliest ?? earliestLongRunDay(previous, startDate)
  const usualDay = new Date(row.date + "T00:00:00Z").getUTCDay()
  const familiar = (o: LongRunOption) =>
    new Date(isoShift(startDate, o.day - 1) + "T00:00:00Z").getUTCDay() === usualDay
      ? (o.slot === row.slot ? 2 : 1) : 0
  const before = session.prescription.durationMinutes.maximum
  if (history?.pain || (history?.lastOutcome && history.lastOutcome !== "FINISHED")) return generated
  if (binding.inputs.longRunStop && !longRunStopFor(intake.eventDistanceM, history, previous)) return generated
  const minutes = Math.max(...longRunLengths(intake.eventDistanceM, history)
    .filter(m => m <= before))
  if (!Number.isFinite(minutes)) return generated
  for (const candidate of generated.candidates) {
    // Spacing and actual availability come first. Among safe dates, a
    // runner's Sunday morning should not drift to Saturday every cycle.
    const offer = longRunOptions(generated, intake, candidate.kind, firstDay, minutes)
      .sort((a, b) => familiar(b) - familiar(a)).find(o =>
      minutes < before || (o.catalogId === binding.catalogId && o.catalogFingerprint === binding.catalogFingerprint))
    if (offer) return addLongRun(generated, intake, offer, firstDay, history, previous) ?? generated
  }
  return generated
}

/** Every length the recent runs allow, on every day with room for it. */
export function longRunChoices(generated: PlanGenerationSuccess, intake: PlanBetaIntake, kind: LongRunOption["candidateKind"],
  earliest: number, history?: LongRunHistory): LongRunOption[] {
  return longRunLengths(intake.eventDistanceM, history).flatMap(minutes => longRunOptions(generated, intake, kind, earliest, minutes))
}

/** Applies exactly the offer the runner confirmed: recent experience and the full duration.
 * The length is checked against the recorded runs again here, not only on the screen. */
export function addLongRun(generated: PlanGenerationSuccess, intake: PlanBetaIntake, offer: LongRunOption, earliest = 1,
  history?: LongRunHistory, carryFrom?: PlanBetaStateV3) {
  if (!longRunLengths(intake.eventDistanceM, history).includes(offer.seconds / 60)) return null
  const longRunStop = longRunStopFor(intake.eventDistanceM, history, carryFrom)
  const option = longRunOptions(generated, intake, offer.candidateKind, earliest, offer.seconds / 60).find(o => o.day === offer.day && o.slot === offer.slot
    && o.pairId === offer.pairId && o.catalogFingerprint === offer.catalogFingerprint && o.seconds === offer.seconds)
  return option ? replaceCandidateCatalogWorkout(generated, option, option.catalogId, { eventDistanceM: intake.eventDistanceM,
    experience: intake.experienceBand, availableSeconds: null, confirmedRequirements: ["RECENT_LONG_RUN_BASELINE"], fiveK: null,
    segmentPaces: [], ...(longRunStop && { longRunStop }) }, true) : null
}

/** Put an ordinary easy run back, the same one the plan already uses on another day. */
export function withoutLongRun(generated: PlanGenerationSuccess): PlanGenerationSuccess | null {
  const session = generated.candidates[0].sessions.find(isLongRun)
  return session ? restoreCandidateEasyRun(generated, { day: session.day, slot: slotOf(session) }, ordinaryEasyRun) : null
}

function ordinaryEasyRun(session: PlanSession): boolean {
  const binding = bindingOf(session)
  return !!binding && session.plannedEnergyIntent === "BASE_INTENT" && !isLongRun(session)
    && !binding.acceptedDurationSeconds && !binding.inputs.confirmedRequirements.length
}
