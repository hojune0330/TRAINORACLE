import type { PlanSession } from "@impl/plan-generator/types"
import type { CalculatedWorkout } from "@impl/prescription/all-workout-calculator"
import { isValidCatalogSession, resolveCatalogBinding } from "@impl/prescription/catalog-session-binding"
import { advancePeriodizationContext } from "./periodization-lineage"
import { catalogDosePreview, reviewedLowerSession } from "./catalog-dose-options"
import { canReviewLowerMain, confirmedEffort, groupCycleEffort, needsCyclePainReview } from "./cycle-effort"
import { hasImportedField } from "./field-provenance"
import type { JournalEntry } from "./journal-schema"
import type { PlanBetaStateV3 } from "./plan-beta-schema"
import { collectPlanJournalEvidence, type PlanJournalEvidenceRow, type PlanJournalHistory } from "./plan-journal-evidence"
import { toAnalysisJournalEntry } from "./safe-export"

export function previousFrame(state: PlanBetaStateV3, plans: readonly PlanBetaStateV3[]) {
  const current = state.periodization
  if (!current) return null
  const candidates = plans.filter(plan => {
    const previous = plan.periodization
    if (!previous || previous.programLineageId !== current.programLineageId) return false
    const advanced = advancePeriodizationContext(previous, current.frameStartedAt)
    return advanced?.macrocycleOrdinal === current.macrocycleOrdinal && advanced.frameOrdinal === current.frameOrdinal
      && advanced.startedAt === current.startedAt
  })
  const prior = candidates[0]
  // Use the same fallback as createPlannedSessionLogDraft for original plans.
  if (!prior || candidates.length !== 1 || !state.intake.startDate
      || (prior.intake.startDate ?? prior.generatedAt.slice(0, 10)) >= state.intake.startDate
      || prior.activePlan.eventDistanceM !== state.activePlan.eventDistanceM
      || prior.intake.experienceBand !== state.intake.experienceBand || prior.intake.trainingFocus !== state.intake.trainingFocus
      || prior.progress.some(p => p.state === "PAIN_CHECKIN")) return null
  return prior
}

function originalPlan(plan: PlanBetaStateV3) {
  return plan.activePlan.selectionActor === "SELF" && !plan.executionReplan && !plan.activePlanEdit &&
    !plan.catalogReplacement && !plan.activePlan.selectedDetailedTemplateRef &&
    !plan.progress.some(item => item.state === "PAIN_CHECKIN")
}

export function directReport(row: PlanJournalEvidenceRow, entries: readonly JournalEntry[], acceptedAt?: string) {
  const matches = entries.filter(e => e.kind === "post-session" &&
    (e.plannedSessionLink?.plannedSessionId === row.plannedSessionId ||
      (e.date === row.date && (e.activitySlot === row.slot || e.plannedSessionLink?.sessionSlot === row.slot))))
  const entry = matches[0]
  if (entry?.kind !== "post-session" || matches.length !== 1 || row.source !== "ACTIVE" || entry.date !== row.date ||
    entry.plannedSessionLink?.plannedSessionId !== row.plannedSessionId ||
    entries.some(other => other !== entry && other.id === entry.id) || !toAnalysisJournalEntry(entry) ||
    (acceptedAt && !(Date.parse(entry.savedAt) <= Date.parse(acceptedAt))) || entry.fileObservation ||
    entry.planExecutionChange || entry.planChangeReason || entry.comparisonRelations?.length || hasImportedField(entry.fieldProvenance) ||
    entry.fieldProvenance?.plannedSessionLink?.provenance !== "EXPLICIT" ||
    (entry.exerciseLog && entry.exerciseLog.source !== "SELF_REPORTED") ||
    (entry.objectiveDataState && entry.objectiveDataState !== "NONE" && entry.objectiveDataState !== "WAITING")) return
  return entry
}

// A same-recipe comparison describes the athlete's own scores, not a second
// dose signal. Compare the same occurrence in adjacent frames, never the best
// older run or the previous score from a different workout.
export function repeatReadback(state: PlanBetaStateV3, prior: PlanBetaStateV3, row: PlanJournalEvidenceRow,
  entries: readonly JournalEntry[], history: PlanJournalHistory) {
  const start = state.intake.startDate
  if (!start || !originalPlan(state) || !originalPlan(prior) || !confirmedEffort(row)
    || history.kind !== "loaded" || !directReport(row, entries)) return
  const easy = row.role === "EASY"
  if (easy && [state, prior].some(p => p.activePlan.sessions.some(s => s.role === "QUALITY"))) return
  const matchingRole = (plan: PlanBetaStateV3) => plan.activePlan.sessions.filter(s => s.role === row.role)
    .sort((a, b) => a.day - b.day || a.slot.localeCompare(b.slot))
  const now = matchingRole(state), old = matchingRole(prior)
  const ordinal = now.findIndex(s => s.day === row.day && s.slot === row.slot)
  const current = now[ordinal], source = old[ordinal]
  if (now.length !== old.length || !current || !source || current.slot !== source.slot
    || source.plannedEnergyIntent !== current.plannedEnergyIntent
    || current.prescription.kind !== "RPE_TIME_RANGE" || source.prescription.kind !== "RPE_TIME_RANGE"
    || !isValidCatalogSession(current) || !isValidCatalogSession(source)) return
  const a = source.prescription.catalogWorkout, b = current.prescription.catalogWorkout
  if (!a || !b || a.catalogId !== b.catalogId || a.catalogFingerprint !== b.catalogFingerprint
    || a.calculationFingerprint !== b.calculationFingerprint || a.inputs.fiveK || a.inputs.paceReferences?.length
    || a.inputs.confirmedRequirements.length || current.prescription.rpe.minimum !== source.prescription.rpe.minimum
    || current.prescription.rpe.maximum !== source.prescription.rpe.maximum) return
  const previous = collectPlanJournalEvidence(entries.filter(entry => entry.date < start), prior, history)
  if (previous.historyReadIncomplete || previous.rejectedLinkCount || previous.conflictCount || previous.duplicateCount
    || needsCyclePainReview(prior.progress, previous.rows)) return
  const priorRow = previous.rows.find(r => r.role === row.role && r.day === source.day && r.slot === source.slot)
  if (!priorRow || !confirmedEffort(priorRow) || !directReport(priorRow, entries)
    || priorRow.actualRpe === null || row.actualRpe === null) return
  return { priorDate: priorRow.date, currentDate: row.date, previous: priorRow.actualRpe, current: row.actualRpe,
    note: (easy ? "같은 운동에서 " : "같은 본운동을 했을 때 ") + "힘든 정도는 " + priorRow.date.slice(5).replace("-", "/") + "에 "
      + priorRow.actualRpe + "점, 이번에는 " + row.actualRpe + "점이었어요." }
}

function duration(seconds: number) {
  const whole = Math.floor(seconds / 60)
  return [whole ? whole + "분" : "", seconds % 60 ? seconds % 60 + "초" : ""].filter(Boolean).join(" ")
}

function mainWork(workout: CalculatedWorkout) {
  const work = catalogDosePreview(workout)?.work
  const runs = workout.steps.filter(step => step.phase === "main" && step.kind === "WORK")
  if (!work || runs.some(run => run.modality !== "RUN")) return null
  const first = runs[0]?.seconds?.minimum
  const each = first && runs.every(run => run.seconds?.minimum === first && run.seconds.maximum === first)
    ? first : undefined
  return { ...work, each }
}

function workloadChange(before: NonNullable<ReturnType<typeof mainWork>>, after: NonNullable<ReturnType<typeof mainWork>>) {
  if (before.count > after.count) return `한 번의 훈련에서 반복 횟수를 ${before.count}회에서 ${after.count}회로 줄였어요.`
  if (before.minimum !== before.maximum || after.minimum !== after.maximum || before.count !== after.count) return null
  const uniform = before.count > 1 && before.each && after.each
  const from = uniform ? before.each! : before.maximum
  const to = uniform ? after.each! : after.maximum
  if (!Number.isInteger(from) || !Number.isInteger(to) || to <= 0 || from <= to) return null
  const label = before.count === 1 ? "본운동은" : uniform ? `${after.count}회는 그대로예요. 한 번에` : "본운동에서 뛰는 시간은 총"
  return `${label} ${duration(from)}에서 ${duration(to)}${to % 60 ? "로" : "으로"} 줄었어요.`
}

// The caller supplies only the immediately preceding frame of this program.
// Reconstruct a visible difference, not a historical claim about who chose it.
export function reducedMainReadback(state: PlanBetaStateV3, prior: PlanBetaStateV3,
  address: Pick<PlanSession, "day" | "slot">, entries: readonly JournalEntry[], history: PlanJournalHistory) {
  const start = state.intake.startDate
  if (!start || history.kind !== "loaded" || ("missingOriginals" in history && history.missingOriginals)
    || !originalPlan(state) || !originalPlan(prior) || state.periodization?.source !== "ROLLED_FORWARD"
    || state.periodization.programLineageId !== prior.periodization?.programLineageId) return null
  const target = state.activePlan.sessions.find(s => s.day === address.day && s.slot === address.slot)
  if (!target || target.role !== "QUALITY" || target.prescription.kind !== "RPE_TIME_RANGE") return null
  const current = target.prescription.catalogWorkout
  if (!current) return null
  const purpose = target.plannedEnergyIntent
  const ordered = (plan: PlanBetaStateV3) => plan.activePlan.sessions
    .filter(s => s.role === "QUALITY" && s.plannedEnergyIntent === purpose)
    .sort((a, b) => a.day - b.day || a.slot.localeCompare(b.slot))
  const old = ordered(prior)
  const mains = ordered(state)
  const source = old[mains.indexOf(target)]
  if (!source || old.length !== mains.length || source.slot !== target.slot ||
    source.prescription.kind !== "RPE_TIME_RANGE") return null
  const original = source.prescription.catalogWorkout
  if (!original || original.catalogId === current.catalogId || original.inputs.fiveK ||
    original.inputs.paceReferences?.length || original.inputs.confirmedRequirements.length ||
    !isValidCatalogSession(source) || !isValidCatalogSession(target)) return null
  const calculation = resolveCatalogBinding(original)
  const lower = calculation && reviewedLowerSession(source, calculation)
  if (!calculation || !lower || lower.calculation.fingerprint !== current.calculationFingerprint ||
    lower.calculation.catalogFingerprint !== current.catalogFingerprint || lower.calculation.catalogId !== current.catalogId) return null
  const before = mainWork(calculation), after = mainWork(lower.calculation)
  if (!before || !after) return null
  const change = workloadChange(before, after)
  if (!change) return null

  // Current results must not enter the earlier frame's decision. A correction
  // after the plan was chosen cannot explain that earlier choice.
  const evidence = collectPlanJournalEvidence(entries.filter(e => e.date < start), prior, history)
  if (evidence.historyReadIncomplete || evidence.conflictCount || evidence.rejectedLinkCount || evidence.duplicateCount ||
    needsCyclePainReview(prior.progress, evidence.rows)) return null
  const group = groupCycleEffort(old, evidence.rows)[0]
  if (!group || !canReviewLowerMain(group.effort)) return null
  const confirmed = group.observations.map(row => {
    const entry = directReport(row, entries, state.generatedAt)
    if (!entry) return null
    return { row, entryId: entry.id, savedAt: entry.savedAt }
  })
  if (confirmed.some(item => !item)) return null
  const lastHigh = confirmed.filter(item => item?.row.comparison === "ABOVE_RANGE").at(-1)
  if (!lastHigh) return null
  return {
    change, reps: after.count, previousAbove: group.effort.above, sessions: group.effort.confirmed,
    reason: `지난 계획에서 본운동 ${group.effort.above}번이 목표보다 힘들었어요. ${change}`,
    date: lastHigh.row.date, entryId: lastHigh.entryId, savedAt: lastHigh.savedAt,
  }
}
