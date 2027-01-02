import type { PlanSession, PlannedEnergyIntent } from "@impl/plan-generator/types"
import { isValidCatalogSession } from "@impl/prescription/catalog-session-binding"
import { directReport, previousFrame } from "./accepted-main-change"
import { confirmedEffort, needsCyclePainReview } from "./cycle-effort"
import { eventMixAllowed, secondMainFocus } from "./event-main-mix"
import type { JournalEntry } from "./journal-schema"
import { startedTooFast } from "./next-work-adjustment"
import { parsePlanBetaState, type PlanBetaIntake, type PlanBetaStateV3 } from "./plan-beta-schema"
import type { PlanCycleResponse } from "./plan-cycle-response"
import { collectPlanJournalEvidence, type PlanJournalEvidence, type PlanJournalHistory } from "./plan-journal-evidence"
import { nextFrameWindow } from "./plan-schedule"

export const workNames: Record<PlannedEnergyIntent, string> = {
  BASE_INTENT: "이지런", RECOVERY_INTENT: "회복 운동", MIXED_INTENT: "리듬 전환",
  VO2_INTENT: "빠른 구간 반복", LT_INTENT: "빠른 속도 유지",
  GLY_INTENT: "짧은 거리 속도 유지", ATP_PC_INTENT: "순간 가속",
}

export type WorkPriority = {
  readonly purpose: PlanSession["plannedEnergyIntent"]
  readonly catalogId: string
  readonly calculation: string
  readonly previous: number
  readonly current: number
  readonly target: number
  readonly observedOn: string
  readonly previousOn: string
  readonly sourceDay: number
  readonly sourceSlot: "AM" | "PM"
  readonly samePurpose: boolean
}

export function automaticPair(intake: PlanBetaIntake) {
  return !!intake.eventMix && eventMixAllowed(intake) && !intake.thirdMainDay &&
    intake.secondSessionMode === "SINGLE_SESSION_ONLY" && !intake.personalSchedule?.otherTrainingDates
}

export function priorityNote(focus: WorkPriority) {
  const what = focus.samePurpose ? focus.sourceDay + "일 차 본운동" : workNames[focus.purpose] + " 훈련"
  return what + "은 목표가 최대 " + focus.target + "점이었어요. 지난번엔 " +
    focus.previous + "점, 이번엔 " + focus.current + "점으로 두 번 다 더 힘들었어요."
}

function comparableDays(intake: PlanBetaIntake) {
  return automaticPair(intake) || (intake.trainingFocus === "LT_INTENT" && !intake.eventMix &&
    !intake.firstQualityOnly && !intake.selectedDetailedTemplateRef && !intake.thirdMainDay &&
    intake.secondSessionMode === "SINGLE_SESSION_ONLY" && !intake.personalSchedule?.otherTrainingDates)
}

export function plainMain(session: PlanSession) {
  if (session.role !== "QUALITY" || session.prescription.kind !== "RPE_TIME_RANGE") return
  const binding = session.prescription.catalogWorkout
  if (!binding || binding.catalogId.endsWith("-LOWER") || binding.acceptedDurationSeconds !== undefined) return
  const inputs = binding.inputs
  if (inputs.confirmedRequirements.length || inputs.fiveK || inputs.segmentPaces.length ||
    inputs.segmentSeconds?.length || inputs.paceReferences?.length || inputs.recoverySeconds?.length ||
    inputs.longRunStop || !isValidCatalogSession(session)) return
  return binding
}

// This is a contrast between two workouts, not a physiological assessment.
// Match the recipe rather than its ordinal: a previous choice can change order.
function observations(plan: PlanBetaStateV3, evidence: PlanJournalEvidence, entries: readonly JournalEntry[]) {
  if (!comparableDays(plan.intake) || plan.activePlan.selectionActor !== "SELF" ||
    plan.activePlanEdit || plan.catalogReplacement || plan.executionReplan ||
    evidence.historyReadIncomplete || evidence.rejectedLinkCount || evidence.conflictCount || evidence.duplicateCount ||
    needsCyclePainReview(plan.progress, evidence.rows)) return
  const mains = plan.activePlan.sessions.filter(s => s.role === "QUALITY")
  const rows = evidence.rows.filter(r => r.role === "QUALITY")
  if (mains.length !== 2 || rows.length !== 2 || rows[0]!.date === rows[1]!.date) return
  if (plan.intake.eventMix
    ? ![plan.intake.trainingFocus, secondMainFocus(plan.intake)].every(p => mains.some(s => s.plannedEnergyIntent === p))
    : !mains.every(s => s.plannedEnergyIntent === "LT_INTENT")) return
  const samples = []
  for (const session of mains) {
    const binding = plainMain(session)
    const row = rows.find(r => r.day === session.day && r.slot === session.slot)
    if (!binding || !row || !confirmedEffort(row) || row.actualRpe === null || !row.plannedRpe ||
        row.reportedChange || row.durationConflict || row.mainRecoveryConflict || startedTooFast(row) ||
        directReport(row, entries)?.planExecutionRelation !== "AS_PLANNED") return
    samples.push({ session, purpose: session.plannedEnergyIntent, day: session.day, slot: row.slot, catalogId: binding.catalogId,
      calculation: binding.calculationFingerprint, score: row.actualRpe, target: row.plannedRpe.maximum,
      date: row.date, above: row.comparison === "ABOVE_RANGE" })
  }
  return samples
}

/** An isolated high score, a gap in logging, or difficulty on both days
 * cannot identify one workout to prioritise. No cross-event comparisons. */
export function compareMainWork(state: PlanBetaStateV3, response: PlanCycleResponse,
  entries: readonly JournalEntry[], history: PlanJournalHistory) {
  const start = state.intake.startDate
  if (!start || !comparableDays(state.intake) || state.periodization?.source !== "ROLLED_FORWARD" ||
      history.kind !== "loaded" || response.painReview) return
  const current = observations(state, response, entries)
  if (!current || current.every(s => s.above)) return
  const prior = previousFrame(state, history.plans.map(parsePlanBetaState).filter((p): p is PlanBetaStateV3 => p?.version === 3))
  if (!prior || prior.intake.requestedFrameLength !== state.intake.requestedFrameLength ||
      prior.intake.eventMix !== state.intake.eventMix || nextFrameWindow(prior, start).continuedKey) return
  const old = observations(prior, collectPlanJournalEvidence(entries.filter(entry => entry.date < start), prior, history), entries)
  // Two identical threshold sessions describe different days, not two abilities.
  const samePurpose = !state.intake.eventMix
  if (!old || old.filter(s => s.above).length !== 1) return
  const earlier = old.find(s => s.above)!, companion = old.find(s => !s.above)!
  const match = (previous: typeof earlier) => current.find(s => s.purpose === previous.purpose &&
    s.slot === previous.slot && (!samePurpose || s.day === previous.day) && s.target === previous.target)
  const hard = match(earlier), other = match(companion)
  if (!hard || !other || hard === other || other.above || other.catalogId !== companion.catalogId ||
      other.calculation !== companion.calculation) return
  return { earlier, hard, samePurpose }
}

export type WorkComparison = NonNullable<ReturnType<typeof compareMainWork>>

export function readWorkPriority({ earlier, hard, samePurpose }: WorkComparison): WorkPriority | undefined {
  if (!hard.above || earlier.catalogId !== hard.catalogId || earlier.calculation !== hard.calculation) return
  return { purpose: hard.purpose, catalogId: hard.catalogId, calculation: hard.calculation,
    sourceDay: hard.day, sourceSlot: hard.slot, samePurpose,
    previous: earlier.score, current: hard.score, target: hard.target, observedOn: hard.date, previousOn: earlier.date }
}
