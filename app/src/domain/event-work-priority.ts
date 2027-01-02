import type { PlanSession, PlannedEnergyIntent } from "@impl/plan-generator/types"
import { ALL_WORKOUT_CATALOG } from "@impl/prescription/all-workout-calculator"
import { isValidCatalogSession } from "@impl/prescription/catalog-session-binding"
import { directReport, previousFrame } from "./accepted-main-change"
import { confirmedEffort, matchedMainDose, needsCyclePainReview } from "./cycle-effort"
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
      date: row.date, above: row.comparison === "ABOVE_RANGE", exact: matchedMainDose(row) })
  }
  return samples
}

function priorObservations(state: PlanBetaStateV3, plans: readonly PlanBetaStateV3[], entries: readonly JournalEntry[],
  history: PlanJournalHistory) {
  const start = state.intake.startDate
  if (!start || state.periodization?.source !== "ROLLED_FORWARD") return
  const prior = previousFrame(state, plans)
  if (!prior || prior.intake.requestedFrameLength !== state.intake.requestedFrameLength ||
      prior.intake.eventMix !== state.intake.eventMix || nextFrameWindow(prior, start).continuedKey) return
  const old = observations(prior, collectPlanJournalEvidence(entries.filter(entry => entry.date < start), prior, history), entries)
  if (old) return { plan: prior, samples: old }
}

type Samples = NonNullable<ReturnType<typeof observations>>
function contrast(old: Samples, current: Samples, samePurpose: boolean) {
  // Two identical threshold sessions describe different days, not two abilities.
  if (old.filter(s => s.above).length !== 1) return
  const earlier = old.find(s => s.above)!, companion = old.find(s => !s.above)!
  const match = (previous: typeof earlier) => current.find(s => s.purpose === previous.purpose &&
    s.slot === previous.slot && (!samePurpose || s.day === previous.day) && s.target === previous.target)
  const hard = match(earlier), other = match(companion)
  if (!hard || !other || hard === other || other.above || other.catalogId !== companion.catalogId ||
      other.calculation !== companion.calculation) return
  return { earlier, hard, samePurpose }
}

/** An isolated high score, a gap in logging, or difficulty on both days
 * cannot identify one workout to prioritise. No cross-event comparisons. */
export function compareMainWork(state: PlanBetaStateV3, response: PlanCycleResponse,
  entries: readonly JournalEntry[], history: PlanJournalHistory) {
  if (history.kind !== "loaded" || response.painReview || state.periodization?.source !== "ROLLED_FORWARD") return
  const current = observations(state, response, entries)
  if (!current || current.every(s => s.above)) return
  const plans = history.plans.map(parsePlanBetaState).filter((p): p is PlanBetaStateV3 => p?.version === 3)
  const old = priorObservations(state, plans, entries, history)
  return old && contrast(old.samples, current, !state.intake.eventMix)
}

export type EventOrderTarget = Pick<WorkPriority, "purpose" | "catalogId" | "calculation"> & { restoreOrder: true }

// A main-only summary can be in range even when an easy day was too hard.
// An absent log is unknown; a reported interruption is evidence, not a gap.
function stableForReturn(response: PlanCycleResponse) {
  return !response.painReview && response.decision?.action === "KEEP" &&
    (response.decision.reason === "IN_RANGE" || response.decision.reason === "NOT_ABOVE") &&
    !response.rows.some(r => r.comparison === "ABOVE_RANGE" || r.comparison === "CHANGED_SESSION" ||
      r.comparison === "NOT_PERFORMED" || r.comparison === "CONFLICTING_RESULT" || r.incompleteDose)
}

/** An order preference is independent of choosing a harder recipe. */
export function originalOrderTarget(state: PlanBetaStateV3, response: PlanCycleResponse,
  entries: readonly JournalEntry[]): EventOrderTarget | undefined {
  if (!automaticPair(state.intake) || state.periodization?.source !== "ROLLED_FORWARD" || !stableForReturn(response)) return
  const pair = observations(state, response, entries)?.sort((a, b) => a.day - b.day)
  if (!pair || !pair.every(s => s.exact) || pair[1]?.purpose !== state.intake.trainingFocus) return
  const { purpose, catalogId, calculation } = pair[1]
  return { purpose, catalogId, calculation, restoreOrder: true }
}

/** Walk back only through uninterrupted repeats of this exact pair. Never
 * skip an intervening change to find a more flattering older comparison. */
export function beforePractice(state: PlanBetaStateV3, response: PlanCycleResponse,
  entries: readonly JournalEntry[], history: PlanJournalHistory) {
  if (history.kind !== "loaded" || state.periodization?.source !== "ROLLED_FORWARD" || !stableForReturn(response) ||
      !response.rows.some(matchedMainDose)) return
  const current = observations(state, response, entries)
  if (!current || current.some(s => s.above)) return
  // Ordinary repeats never need a lineage walk. Only these two structures
  // have an inverse in alternative(); replay still verifies both recipes.
  const eligible = new Set(current.filter(s => s.exact && ALL_WORKOUT_CATALOG.some(c => c.id === s.catalogId &&
    (c.methodGroup === "VO2:CLUSTERED_INTERVALS" || c.methodGroup === "LT:LONG_SPLIT"))).map(s => s.day))
  if (!eligible.size) return
  const plans = history.plans.map(parsePlanBetaState).filter((p): p is PlanBetaStateV3 => p?.version === 3)
  const samePurpose = !state.intake.eventMix
  let cursor = state
  while (cursor.periodization?.source === "ROLLED_FORWARD") {
    const prior = priorObservations(cursor, plans, entries, history)
    if (!prior) return
    if (prior.samples.every(s => !s.above && current.some(c => c.day === s.day && c.slot === s.slot &&
        c.purpose === s.purpose && c.calculation === s.calculation && c.catalogId === s.catalogId))) {
      for (const s of prior.samples) if (!s.exact) eligible.delete(s.day)
      if (!eligible.size) return
      cursor = prior.plan
      continue
    }
    const pair = contrast(prior.samples, current, samePurpose)
    if (!pair || !eligible.has(pair.hard.day) ||
        pair.earlier.calculation === pair.hard.calculation) return
    const older = priorObservations(prior.plan, plans, entries, history)
    const repeated = older && contrast(older.samples, prior.samples, samePurpose)
    const origin = repeated && readWorkPriority(repeated)
    if (origin) return { origin, splitDay: pair.hard.day, splitId: pair.hard.catalogId, splitCalculation: pair.hard.calculation,
      observedOn: pair.hard.date, score: pair.hard.score }
    return
  }
}

export type PriorPractice = NonNullable<ReturnType<typeof beforePractice>>
export type WorkComparison = NonNullable<ReturnType<typeof compareMainWork>>

export function readWorkPriority({ earlier, hard, samePurpose }: WorkComparison): WorkPriority | undefined {
  if (!hard.above || earlier.catalogId !== hard.catalogId || earlier.calculation !== hard.calculation) return
  return { purpose: hard.purpose, catalogId: hard.catalogId, calculation: hard.calculation,
    sourceDay: hard.day, sourceSlot: hard.slot, samePurpose,
    previous: earlier.score, current: hard.score, target: hard.target, observedOn: hard.date, previousOn: earlier.date }
}
