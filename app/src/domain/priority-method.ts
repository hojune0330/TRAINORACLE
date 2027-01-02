import { canonicalJsonFingerprint } from "@impl/plan-generator/candidate-identity"
import { firstTempoContrast, preferredInitialMains } from "@impl/prescription/catalog-session-binding"
import type { CatalogCycleSuccessorResult } from "./catalog-cycle-successor"
import { replaceCandidateCatalogWorkout } from "./catalog-plan-binding"
import { dose } from "./coach-decision"
import { plainMain, type WorkPriority } from "./event-work-priority"
import type { PlanBetaIntake } from "./plan-beta-schema"
import { scheduleProblem } from "./plan-schedule"
import { notationTime, sessionWorkoutNotation } from "./workout-notation"

export type MethodChoice = {
  readonly pairId: string
  readonly key: string
  readonly day: number
  readonly slot: "AM" | "PM"
  readonly from: string
  readonly to: string
  readonly recovery: string
}

/** The runner can request a different method for the exact workout they
 * struggled with. Never substitute a lower-dose child or change both days. */
export function reviewPriorityMethod(next: CatalogCycleSuccessorResult, intake: PlanBetaIntake,
  priority: WorkPriority, sourceKey: string, accepted?: string): CatalogCycleSuccessorResult {
  const { generated, summary } = next
  if (priority.purpose !== "LT_INTENT" || !!intake.eventMix === priority.samePurpose ||
    intake.thirdMainDay || intake.secondSessionMode !== "SINGLE_SESSION_ONLY" ||
    intake.personalSchedule?.otherTrainingDates || intake.firstQualityOnly || intake.selectedDetailedTemplateRef ||
    summary.priority?.changes || summary.status !== "MAINTAINED" || summary.painReview || summary.reviewCount ||
    summary.adjustments?.length || summary.requiresEnvironmentConfirmation || summary.timeLimits?.length ||
    summary.rows.length !== 2 || summary.rows.some(r => !r.applied || r.timeFit || !r.source ||
      r.source.catalogId !== r.target.catalogId)) return next
  const row = summary.rows.find(r => r.purpose === priority.purpose && r.source?.day === priority.sourceDay &&
    r.targetCalculationFingerprint === priority.calculation && r.sourceComparison === "ABOVE_RANGE")
  if (!row || (priority.samePurpose && row.target.day !== priority.sourceDay)) return next
  const { day, slot } = row.target
  const sessions = generated.candidates.map(c => c.sessions.find(s => s.day === day && s.slot === slot))
  const session = sessions[0]
  if (session?.role !== "QUALITY" ||
      !sessions.every(s => s && plainMain(s)?.calculationFingerprint === priority.calculation)) return next
  const original = plainMain(session)!
  const options = firstTempoContrast(preferredInitialMains({ ...session,
    prescription: { kind: "RPE_TIME_RANGE", ...original.originalEnvelope } }, intake.eventDistanceM, intake.experienceBand))
  if (!options || plainMain(options.TEMPO)?.calculationFingerprint !== priority.calculation) return next
  const split = plainMain(options.CRUISE)
  const before = dose(session), after = dose(options.CRUISE)
  if (!split || !before?.fixedRepSeconds || !after?.fixedRepSeconds || after.recovery?.mode !== "JOG" ||
      after.workSeconds >= before.workSeconds || after.totalSeconds > before.totalSeconds) return next
  const plan = replaceCandidateCatalogWorkout(generated, { day, slot }, split.catalogId, split.inputs)
  if (!plan || plan.candidates.some(c => scheduleProblem(intake, c.sessions))) return next
  const key = canonicalJsonFingerprint("cycle-method-selection-v1", {
    sourceKey, intake, before: generated.pairId, after: plan.pairId, day, slot })
  const methodChoice: MethodChoice = { pairId: generated.pairId, key, day, slot,
    from: notationTime(before.workSeconds, "PLAIN") + " 이어 달리기",
    to: notationTime(after.fixedRepSeconds, "PLAIN") + "씩 " + after.repetitions + "회",
    recovery: "사이 " + notationTime(after.recovery.seconds, "PLAIN") + " 조깅" }
  if (key !== accepted) return { generated, summary: { ...summary, methodChoice } }

  const { priorityOffer: _unselected, priority: _oldRecipe, ...rest } = summary
  const explanation = methodChoice.to + "로 나눴어요. 중간에 " + notationTime(after.recovery.seconds, "PLAIN") + " 조깅해요."
  return { generated: plan, summary: { ...rest, status: "APPLIED", selectedMethod: methodChoice,
    maintainedCount: summary.maintainedCount - 1, reducedCount: summary.reducedCount + 1, headline: explanation,
    rows: summary.rows.map(r => r !== row ? r : { ...r, status: "REDUCED", reason: "CHOSEN_SPLIT", explanation,
      target: { ...r.target, catalogId: split.catalogId }, targetNotation: sessionWorkoutNotation(options.CRUISE),
      targetCalculationFingerprint: split.calculationFingerprint }) } }
}
