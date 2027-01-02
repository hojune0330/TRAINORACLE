import { canonicalJsonFingerprint } from "@impl/plan-generator/candidate-identity"
import type { CatalogCycleSuccessorResult } from "./catalog-cycle-successor"
import { replaceCandidateCatalogWorkout } from "./catalog-plan-binding"
import { alternative, earlierMethod } from "./practice-contrast"
import { plainMain, type PriorPractice, type WorkPriority } from "./event-work-priority"
import type { PlanBetaIntake } from "./plan-beta-schema"
import { scheduleProblem } from "./plan-schedule"
import { weekLimit, type DayTime } from "./plan-week-limit"
import { sessionBlocks } from "./visual-training-guide"
import { fitEventSeconds, fitsWindows, planWindows, type WeekAdjustment } from "./weekly-training-load"
import { sessionWorkoutNotation } from "./workout-notation"

type Changes = WeekAdjustment["changes"]
export type MethodChoice = {
  readonly kind: "TEMPO" | "INTERVAL"
  readonly pairId: string
  readonly key: string
  readonly day: number
  readonly slot: "AM" | "PM"
  readonly from: string
  readonly to: string
  readonly recovery: string
  readonly duration: string
  readonly changes?: readonly [Changes, Changes]
  readonly extraRecovery?: { readonly jog: number; readonly pause: number }
  readonly keepEasy?: { readonly key: string; readonly peaks: readonly [number, number] }
  readonly keptEasy?: true
  readonly restore?: { readonly previous: number; readonly current: number }
}
/** The runner can request a different method for the exact workout they
 * struggled with. Never substitute a lower-dose child or change both days. */
export function reviewPriorityMethod(next: CatalogCycleSuccessorResult, intake: PlanBetaIntake,
  request: WorkPriority | PriorPractice, sourceKey: string, accepted?: string, performedDays?: readonly DayTime[]): CatalogCycleSuccessorResult {
  const { generated, summary } = next
  const prior = "origin" in request ? request : undefined
  const priority = "origin" in request ? request.origin : request
  const calculation = prior?.splitCalculation ?? priority.calculation
  const sourceDay = prior?.splitDay ?? priority.sourceDay
  if ((priority.purpose !== "LT_INTENT" && priority.purpose !== "VO2_INTENT") || !!intake.eventMix === priority.samePurpose ||
    intake.thirdMainDay || intake.secondSessionMode !== "SINGLE_SESSION_ONLY" ||
    intake.personalSchedule?.otherTrainingDates || intake.firstQualityOnly || intake.selectedDetailedTemplateRef ||
    summary.priority?.changes || summary.status !== "MAINTAINED" || summary.painReview || summary.reviewCount ||
    summary.adjustments?.length || summary.requiresEnvironmentConfirmation || summary.timeLimits?.length ||
    summary.rows.length !== 2 || summary.rows.some(r => !r.applied || r.timeFit || !r.source ||
      r.source.catalogId !== r.target.catalogId)) return next
  const row = summary.rows.find(r => r.purpose === priority.purpose && r.source?.day === sourceDay &&
    r.source.slot === priority.sourceSlot && r.targetCalculationFingerprint === calculation &&
    (prior ? r.sourceComparison === "WITHIN_RANGE" || r.sourceComparison === "BELOW_RANGE"
      : r.sourceComparison === "ABOVE_RANGE"))
  if (!row || ((prior || priority.samePurpose) && row.target.day !== sourceDay)) return next
  const { day, slot } = row.target
  const sessions = generated.candidates.map(c => c.sessions.find(s => s.day === day && s.slot === slot))
  const session = sessions[0]
  if (session?.role !== "QUALITY" ||
      !sessions.every(s => s && plainMain(s)?.calculationFingerprint === calculation)) return next
  const option = prior ? earlierMethod(session, intake, prior) : alternative(session, intake)
  if (!option) return next
  const { session: replacement, ...display } = option
  const target = plainMain(replacement)
  if (!target) return next
  const proposed = replaceCandidateCatalogWorkout(generated, { day, slot }, target.catalogId, target.inputs)
  if (!proposed || proposed.candidates.some(c => scheduleProblem(intake, c.sessions))) return next
  const before = planWindows(generated, intake.requestedFrameLength)
  const after = planWindows(proposed, intake.requestedFrameLength)
  if (!before || !after) return next
  // Restoring an old template is an explicit choice, not an instruction to
  // shorten another run. Rebinding already enforces any chosen hard cap.
  const adjusted = prior || fitsWindows(after, before) ? undefined : fitEventSeconds(proposed, intake, before, {
    priorityDay: day, ...(performedDays && { performedDays }) })
  // Keeping the easy run needs a separate, explicit choice of the longer
  // clock time. A hard calendar limit is never waived by that choice.
  const confirm = (id: string) => canonicalJsonFingerprint("cycle-method-selection-v3", {
    sourceKey, intake, before: generated.pairId, after: id, day, slot })
  const keepEasy = adjusted !== undefined && option.kind === "INTERVAL" && weekLimit(generated) === undefined
    ? { key: confirm(proposed.pairId), peaks: [Math.max(...after[0]), Math.max(...after[1])] as const } : undefined
  if (adjusted === null && !keepEasy) return next
  const keptEasy = keepEasy !== undefined && accepted === keepEasy.key
  const plan = keptEasy ? proposed : adjusted?.plan ?? proposed
  const key = confirm(plan.pairId)
  const methodChoice: MethodChoice = { pairId: generated.pairId, key, day, slot, ...display,
    ...(keptEasy ? { keptEasy: true } : {
      ...(adjusted && { changes: [adjusted.changes, adjusted.other.changes] as const }),
      ...(keepEasy && { keepEasy }) }) }
  if (key !== accepted) return { generated, summary: { ...summary, methodChoice } }

  const { priorityOffer: _unselected, priority: _oldRecipe, ...rest } = summary
  const splitTempo = !prior && option.kind === "TEMPO"
  const explanation = prior ? "직접 선택한 이전 방식이에요. " + methodChoice.duration
    : methodChoice.to + "로 나눴어요. " + methodChoice.duration
  return { generated: plan, summary: { ...rest, status: "APPLIED", selectedMethod: methodChoice,
    maintainedCount: summary.maintainedCount - Number(splitTempo || !!prior),
    ...(prior && { restoredCount: 1 }),
    reducedCount: summary.reducedCount + Number(splitTempo), headline: explanation,
    rows: summary.rows.map(r => r !== row ? r : { ...r, status: prior ? "RESTORED" : splitTempo ? "REDUCED" : "MAINTAINED",
      reason: prior ? "RESTORED_METHOD" : splitTempo ? "CHOSEN_SPLIT" : "CHOSEN_INTERVAL", explanation,
      target: { ...r.target, catalogId: target.catalogId }, targetNotation: sessionWorkoutNotation(replacement),
      timeline: { before: sessionBlocks(session), after: sessionBlocks(replacement) },
      targetCalculationFingerprint: target.calculationFingerprint }) } }
}
