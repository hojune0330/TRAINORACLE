import { canonicalJsonFingerprint, rebindCandidatePairIdentity } from "@impl/plan-generator/candidate-identity"
import { isVerifiedPlanCandidate } from "@impl/plan-generator/adaptation"
import { isInitialCandidatePair } from "@impl/plan-generator/support-only-candidate-pair"
import type { PlanCandidate, PlanGenerationSuccess, PlanSession } from "@impl/plan-generator/types"
import { BINDABLE_WORKOUT_CATALOG, copyWorkoutCalculationInputs } from "@impl/prescription/all-workout-calculator"
import { bindCatalogSession, resolveCatalogBinding } from "@impl/prescription/catalog-session-binding"
import { bounded, reviewedLowerSession, shorterSessionWithin } from "./catalog-dose-options"
import type { CoachDecision } from "./coach-decision"
import { isCatalogEnvironmentRequirement } from "./catalog-schedule-conditions"
import { todayISO } from "./journal-store"
import { PLAN_CHANGE_REASONS, PLAN_EXECUTION_CHANGES } from "./journal-schema"
import { answeredReason, cycleAdjustments, nextWorkAdjustment, recoveryCheck, settledLater, type NextWorkAdjustment } from "./next-work-adjustment"
import { planBetaStateV3Schema, type PlanBetaIntake, type PlanBetaStateV3 } from "./plan-beta-schema"
import { retainedMainSchedule, type RetainedSchedule } from "./retained-main-schedule"
import { PLAN_CYCLE_RESPONSE_VERSION, planComparisonScope, type PlanCycleResponse } from "./plan-cycle-response"
import type { PlanJournalEvidenceRow } from "./plan-journal-evidence"
import type { MissingDoseField, RecoveryChange } from "./planned-repetition-evidence"
import { z } from "zod"
import { canReviewLowerMain, comparableEffort, confirmedEffort, groupCycleEffort, mainConfirmationGap, needsCyclePainReview, type CycleEffort } from "./cycle-effort"
import { createPlannedSessionLogDraft } from "./planned-session-link"
import { LOWER_AFTER_REPEATED_ABOVE } from "./repeated-above-policy"
import { notationDistance, notationTime, sessionWorkoutNotation } from "./workout-notation"
import { daySlotLimitMinutes, personalScheduleSchema, scheduleDayNumbers, sessionUpperSeconds, type PersonalSchedule } from "./plan-schedule"
import type { EditedTimeLimit } from "./catalog-cycle-draft"
import { sessionBlocks, type WorkoutBlock } from "./visual-training-guide"

export type CatalogCycleEvidenceStatus = "MISSING_RESPONSE" | "NO_LINKED_RESULTS" | "NO_COMPARABLE_RESULTS"
  | "SINGLE_SIGNAL" | "COMPLETE_RESPONSE" | "INCOMPLETE_RESPONSE" | "CONFLICTING_RESPONSE" | "RESPONSE_MISMATCH"
const allowedFields: readonly MissingDoseField[] = ["workDistance", "workTime", "recoveryDistance", "recoveryTime", "jogTime", "recoveryMode"]
type DisplayEvidence = {
  readonly recoveryChanges?: readonly RecoveryChange[]
  readonly missingDoseFields?: readonly MissingDoseField[]
  readonly missingAt?: Partial<Record<MissingDoseField, string>>
  readonly changedRecovery?: { readonly planned: number; readonly actual: number; readonly terminal?: true }
}
type DisplayComparison = PlanJournalEvidenceRow & DisplayEvidence

// Allow only gap labels and measured values. A summary must never carry arbitrary journal text.
const recoveryMode = z.enum(["JOG", "WALK", "STAND"])
const recoveryChangesSchema = z.array(z.object({
  position: z.string().max(36).regex(/^(?:마지막 반복 뒤|[1-9]\d{0,2}세트 뒤|(?:[1-9]\d{0,2}세트 )?(?:[1-9]\d{0,2}회 뒤|회복 [1-9]\d{0,2}번째))$/),
  planned: z.number().finite().positive().max(86400),
  actual: z.number().finite().nonnegative().max(86400),
  plannedMode: recoveryMode.optional(), actualMode: recoveryMode.optional(), terminal: z.literal(true).optional(),
}).refine(c => (c.position === "마지막 반복 뒤") === !!c.terminal &&
  (!c.actualMode || (c.plannedMode && c.actual > 0)) &&
  (c.planned !== c.actual || (c.actualMode && c.actualMode !== c.plannedMode)))).min(1).max(100)

function displayRecoveries(row: PlanJournalEvidenceRow) {
  const evidence = row.executionComparison
  if (row.adaptationEligibility !== "CONFIRMED" || !evidence?.changed || !evidence.recoveryChanges) return
  const parsed = recoveryChangesSchema.safeParse(evidence.recoveryChanges)
  if (!parsed.success) return
  const changes = parsed.data
  if (new Set(changes.map(c => c.position)).size !== changes.length ||
      changes.slice(0, -1).some(c => c.terminal)) return
  const first = changes.find(c => c.actual !== c.planned)
  const rest = evidence.changedRecovery
  if (first?.planned !== rest?.planned || first?.actual !== rest?.actual || first?.terminal !== rest?.terminal) return
  const mode = changes.find(c => c.actualMode && c.actualMode !== c.plannedMode)
  const prior = evidence.changedRecoveryMode
  if (mode?.plannedMode !== prior?.planned || mode?.actualMode !== prior?.actual ||
      mode?.planned !== prior?.plannedSeconds || mode?.actual !== prior?.actualSeconds) return
  return changes
}

function displayEvidence(row: PlanJournalEvidenceRow): DisplayEvidence {
  const evidence = row.executionComparison
  if (row.role !== "QUALITY" || evidence?.kind !== "compared" || row.reportedChange ||
      row.comparison === "CONFLICTING_RESULT" || row.comparison === "NOT_PERFORMED" ||
      row.adaptationEligibility === "PAIN_SIGNAL" || evidence.changed !== (row.comparison === "CHANGED_SESSION")) return {}
  // A changed interval and an unrecorded recovery can belong to the same workout.
  let changedRecovery: DisplayEvidence["changedRecovery"]
  const rest = evidence.changedRecovery
  if (evidence.changed && rest) {
    const { planned, actual } = rest
    if (Number.isFinite(planned) && planned > 0 && planned <= 86400 &&
        Number.isFinite(actual) && actual >= 0 && actual <= 86400 && actual !== planned)
      changedRecovery = { planned, actual, ...(rest.terminal === true ? { terminal: true } : {}) }
  }
  const recoveryChanges = displayRecoveries(row)
  const recovery = { ...(changedRecovery ? { changedRecovery } : {}), ...(recoveryChanges ? { recoveryChanges } : {}) }
  const fields = evidence.missingDoseFields
  if (row.incompleteDose !== true || evidence.incompleteDose !== true ||
      (evidence.changed && row.adaptationEligibility !== "CONFIRMED") ||
      !Array.isArray(fields) || !fields.length || fields.length > allowedFields.length) return recovery
  const valid = allowedFields.filter(field => fields.includes(field))
  if (valid.length !== fields.length) return recovery
  const missingAt: Partial<Record<MissingDoseField, string>> = {}
  for (const field of valid) {
    const at = evidence.missingAt?.[field]
    const work = field === "workTime" || field === "workDistance"
    const format = work ? /^(?:[1-9]\d*세트 )?[1-9]\d*번째$/ : /^(?:마지막|[1-9]\d*세트 뒤|(?:[1-9]\d*세트 )?[1-9]\d*번째 뒤)$/
    if (typeof at === "string" && format.test(at)) missingAt[field] = at
  }
  return { ...recovery, missingDoseFields: valid, ...(Object.keys(missingAt).length ? { missingAt } : {}) }
}

export type CatalogCycleSuccessorRow = {
  readonly status: "MAINTAINED" | "REDUCED" | "RESTORED" | "REVIEW_REQUIRED"
  readonly reason: string
  readonly explanation: string
  readonly purpose: PlanSession["plannedEnergyIntent"]
  readonly ordinal: number
  readonly sourceNotation?: string
  readonly targetNotation?: string
  readonly targetCalculationFingerprint?: string
  readonly timeline?: { readonly before: readonly WorkoutBlock[]; readonly after: readonly WorkoutBlock[] }
  readonly source: { readonly day: number; readonly slot: "AM" | "PM"; readonly catalogId: string | null } | null
  readonly target: { readonly day: number; readonly slot: "AM" | "PM"; readonly catalogId: string | null }
  readonly sourceActualRpe: number | null
  readonly sourceComparison: PlanJournalEvidenceRow["comparison"] | "NO_LINKED_RESULT"
  readonly comparisons: readonly DisplayComparison[]
  readonly repeatedAboveCount: number
  readonly environmentRequirements: readonly string[]
  readonly applied: boolean
  /** Only after the athlete said the time was short. ASK means no limit is known yet. */
  readonly timeFit?: "ASK" | "FITS" | "SHORTENED" | "TOO_LONG"
}
export type CatalogCycleSuccessorSummary = {
  readonly weekMinutes?: number
  readonly performedDays?: readonly import("./plan-week-limit").DayTime[]
  readonly partialWeek?: import("./catalog-cycle-draft").PartialWeek
  readonly timeOnlyDays?: readonly number[]
  readonly priority?: import("./cycle-blueprint").PrioritySelection
  readonly priorityOffer?: import("./cycle-blueprint").PriorityOffer
  readonly eventOrder?: import("./cycle-blueprint").EventOrderOffer
  readonly restoredOrder?: string
  readonly acceptedWorkKey?: string
  readonly methodChoice?: import("./priority-method").MethodChoice
  readonly selectedMethod?: import("./priority-method").MethodChoice
  readonly adjustments?: readonly NextWorkAdjustment[]
  /** The speed sentence the saved workout will show. */
  readonly paceCue?: string
  /** Missed because it was too hard. The plan starts only after the athlete says the body is ready. */
  readonly recovery?: import("./catalog-cycle-draft").PendingRecovery
  /** Each hard day by date, once any of them is shortened. */
  readonly dayChanges?: readonly { readonly day: number; readonly slot: "AM" | "PM"; readonly when: string; readonly changed: boolean; readonly text: string }[]
  readonly supportOffer?: import("./weekly-training-load").SupportOffer
  /** A preview only. Undo by rebuilding the prior choice against the current journal. */
  readonly weekEdited?: true
  readonly decision?: CoachDecision
  readonly status: "MAINTAINED" | "APPLIED" | "REVIEW_REQUIRED" | "INCOMPATIBLE" | "NOT_APPLICABLE"
  readonly reason: string
  readonly headline: string
  readonly responseStatus: CatalogCycleEvidenceStatus
  readonly appliedCount: number
  // Includes applied REVIEW_REQUIRED rows whose exact previous detail was kept.
  readonly maintainedCount: number
  readonly restoredCount?: number
  readonly reducedCount: number
  // An attention count, not an exclusive action count; may overlap maintainedCount.
  readonly reviewCount: number
  readonly requiresEnvironmentConfirmation: boolean
  readonly futureEnvironmentVerified: false
  readonly rows: readonly CatalogCycleSuccessorRow[]
  readonly efforts?: readonly CycleEffort[]
  readonly removedEasyDay?: number
  readonly movedEasyDay?: { readonly from: number; readonly to: number }
  readonly painReview?: boolean
  readonly timeLimits?: readonly EditedTimeLimit[]
}
export type CatalogCycleSuccessorResult = {
  readonly generated: PlanGenerationSuccess
  readonly summary: CatalogCycleSuccessorSummary
}

const same = (a: unknown, b: unknown) => canonicalJsonFingerprint("catalog-cycle-comparison-v1", a)
  === canonicalJsonFingerprint("catalog-cycle-comparison-v1", b)
const copy = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T
const orderedMain = (sessions: readonly PlanSession[]) => sessions.filter(s => s.role === "QUALITY")
  .sort((a, b) => a.day - b.day || a.slot.localeCompare(b.slot))
const bindingOf = (s: PlanSession) => s.prescription.kind === "RPE_TIME_RANGE" ? s.prescription.catalogWorkout : undefined

// Updating only the unrun sessions can leave two speeds in the same training
// block. Carry the verified work, not an assumption that both are still wanted.
function reviewCarriedPaces(rows: readonly CatalogCycleSuccessorRow[], replacements: ReadonlyMap<string, PlanSession>) {
  const sources = rows.flatMap(row => {
    const session = replacements.get(`${row.target.day}:${row.target.slot}`)
    const refs = session && bindingOf(session)?.inputs.paceReferences
    const ref = refs?.[0]
    if (!ref || !refs?.every(r => r.recordId === ref.recordId && r.recordVersion === ref.recordVersion &&
      r.model === ref.model && r.kind === ref.kind && r.performanceSeconds === ref.performanceSeconds &&
      r.eventDistanceM === ref.eventDistanceM)) return []
    return [{ row, ref }]
  })
  return rows.map(row => {
    if (row.status !== "MAINTAINED") return row
    const ref = sources.find(item => item.row === row)?.ref
    if (!ref || !sources.some(other => other.row.purpose === row.purpose && other.ref.model === ref.model
      && other.ref.eventDistanceM === ref.eventDistanceM && (other.ref.kind !== ref.kind
        || other.ref.performanceSeconds !== ref.performanceSeconds))) return row
    const event = ref.eventDistanceM === 21097.5 ? "하프" : ref.eventDistanceM === 42195 ? "마라톤" : notationDistance(ref.eventDistanceM)
    return { ...row, status: "REVIEW_REQUIRED" as const, reason: "DIFFERENT_PACE_REFERENCES",
      explanation: `${event} ${ref.kind === "GOAL" ? "목표" : "기록"} ${notationTime(ref.performanceSeconds, "PLAIN")} 기준` }
  })
}

// A shorter session is not a change to the athlete's available time. Never
// squeeze a detailed workout into a shorter envelope or truncate its recovery.
export function keepEditedTimeLimit(next: CatalogCycleSuccessorResult, predecessor: PlanBetaStateV3, limit: EditedTimeLimit): CatalogCycleSuccessorResult | null {
  const { day, slot, minutes } = limit
  const matches = (s: Pick<PlanSession, "day" | "slot">) => s.day === day && s.slot === slot
  const old = predecessor.activePlan.sessions.find(matches)
  if (!old || old.role === "REST" || old.prescription.kind !== "RPE_TIME_RANGE" || old.prescription.catalogWorkout ||
      !minutes || minutes !== old.prescription.durationMinutes.maximum) return null
  const prescription = old.prescription
  const [first, second] = next.generated.candidates
  const targets = [first, second].map(c => c.sessions.find(matches))
  if (targets.some(s => !s || s.role !== old.role || s.plannedEnergyIntent !== old.plannedEnergyIntent ||
    s.prescription.kind !== "RPE_TIME_RANGE")) return null
  const seconds = targets.map(s => sessionUpperSeconds(s!))
  if (seconds.every(n => n !== null && n <= minutes * 60)) return next
  if (seconds.some(n => n === null || n < prescription.durationMinutes.minimum * 60)) return null
  if (old.role === "QUALITY" && !next.summary.rows.some(row => row.reason === "SOURCE_NOT_DETAILED"
      && row.source?.day === day && row.source.slot === slot && matches(row.target))) return null
  const limited = (candidate: PlanCandidate): PlanCandidate => {
    const range = prescription.durationMinutes
    const durationMinutes = old.role === "EASY" && candidate.kind === "CONSERVATIVE"
      ? { minimum: range.minimum, maximum: range.minimum } : range
    return { ...candidate, sessions: candidate.sessions.map(s => s.role !== "REST" && matches(s)
      ? { ...s, prescription: { ...prescription, durationMinutes } } : s) }
  }
  const pair = rebindCandidatePairIdentity([limited(first), limited(second)])
  if (!pair.every(isVerifiedPlanCandidate) || !isInitialCandidatePair(...pair)) return null
  const rows = next.summary.rows.map(row => !matches(row.target) ? row : {
    ...row, target: { day, slot, catalogId: null }, targetCalculationFingerprint: undefined,
    targetNotation: sessionWorkoutNotation(old), reason: "EDITED_TIME_LIMIT",
    explanation: `준비와 정리까지 ${minutes}분 안에 끝나는 본운동을 골라 주세요.`,
  })
  return { generated: { ...next.generated, candidates: pair, pairId: pair[0].pairId },
    summary: { ...next.summary, rows, timeLimits: [...(next.summary.timeLimits ?? []), limit] } }
}

function answeredExplanation(rows: readonly PlanJournalEvidenceRow[], adjustment: NextWorkAdjustment | undefined): string {
  if (recoveryCheck(rows)) return "벅차서 못 한 본운동이 있어요. 몸이 회복된 뒤에 시작해요."
  if (adjustment?.pace?.because === "TOO_HARD" && adjustment.time) return "지난 본운동은 벅찬 날도, 시간이 모자란 날도 있었어요. 속도를 늦추고 가능한 시간에 맞춰요."
  if (adjustment?.pace?.because === "TOO_HARD") return "지난 본운동이 벅찼어요. 양은 그대로 두고 속도부터 늦춰요."
  if (adjustment?.time) return "지난 본운동은 시간이 모자랐어요. 속도는 그대로 두고 가능한 시간에 맞춰요."
  return rows.some(r => r.comparison === "NOT_PERFORMED") ? "못 한 훈련은 다른 날에 몰아서 하지 않아요. 이전 구성을 이어 가요."
    : rows.some(r => answeredReason(r) && !settledLater(r, rows)) ? "다른 이유로 바꾼 훈련이라 이전 구성을 이어 가요."
    : "그 뒤의 본운동은 잘 마쳐서 이전 구성을 이어 가요."
}

function maintenanceExplanation(status: CatalogCycleEvidenceStatus, rows: readonly PlanJournalEvidenceRow[]): string {
  if (status === "RESPONSE_MISMATCH") return "기록이 이 계획과 맞는지 확인되지 않아 이전 구성을 유지했어요."
  if (status === "CONFLICTING_RESPONSE") return "같은 훈련의 기록이 서로 달라 이전 구성을 유지했어요. 기록을 확인해 주세요."
  if (status === "INCOMPLETE_RESPONSE") return "비교에 필요한 기록을 모두 확인하지 못해 이전 구성을 유지했어요."
  if (rows.length > 0 && rows.every(row => row.comparison === "CHANGED_SESSION"))
    return "계획과 다르게 수행한 기록만 있어요. 훈련량을 정하기 전에 달라진 내용을 확인해 주세요."
  if (rows.length > 0 && rows.every(row => row.comparison === "NOT_PERFORMED"))
    return "쉬거나 건너뛴 기록만 있어요. 다음 훈련량을 정하기 전에 그날 상황을 확인해 주세요."
  if (status === "NO_COMPARABLE_RESULTS") return "체감 강도를 비교할 수 있는 기록이 없어 다음 훈련량을 정하지 않았어요. 수행 기록을 확인해 주세요."
  if (status === "MISSING_RESPONSE" || status === "NO_LINKED_RESULTS") return "이 훈련에 연결된 수행 기록이 없어 이전 구성을 유지했어요."
  if (status === "SINGLE_SIGNAL") return "비교할 수 있는 수행 기록이 한 번뿐이라 이전 구성을 유지했어요."
  if (rows.filter(row => row.comparison === "ABOVE_RANGE").length >= 2)
    return "목표보다 힘들었지만 양은 그대로예요."
  return rows.some(row => row.comparison === "ABOVE_RANGE")
    ? "계획보다 높은 체감 강도가 반복되지는 않아 이전 구성을 유지했어요."
    : "기록한 체감 강도가 계획 범위 안이거나 낮아 구성을 유지했어요. 훈련량을 자동으로 늘리지는 않아요."
}

function lowerReviewExplanation(catalogId: string): string {
  const why = catalogId === "P-LT-C-LOWER" || catalogId === "P-LT-B-480-LOWER"
    ? "이미 달리는 시간을 한 단계 줄였어요. 이번에는 더 줄이지 않았어요."
    : catalogId.endsWith("-LOWER") ? "이미 반복을 한 단계 줄였어요. 여기서 더 줄이는 안은 없어요."
    : "지금보다 양이 적은 훈련을 찾지 못했어요."
  return "목표보다 힘든 날이 반복됐어요. " + why + " 같은 방식으로 계속할지 확인해 주세요."
}

// Dropping an optional recovery must not restart a MAIN that stayed in place.
// A moved jog counts only on an explicitly PM-only date, never from a preference.
function onlyRemovedAfternoonRecovery(next: readonly PlanSession[], previous: readonly PlanSession[],
  requestedAfternoons: ReadonlySet<number>) {
  if (next.length >= previous.length) return false
  const key = (s: PlanSession) => s.day + ":" + s.slot
  const remaining = new Map(previous.map(s => [key(s), s]))
  if (remaining.size !== previous.length) return false
  for (const session of next) {
    const before = remaining.get(key(session))
    if (session.slot === "PM" && session.role === "EASY" && session.plannedEnergyIntent === "BASE_INTENT"
        && before?.role === "EASY" && before.plannedEnergyIntent === "RECOVERY_INTENT"
        && requestedAfternoons.has(session.day)) {
      const am = remaining.get(session.day + ":AM")
      if (am?.role !== "EASY" || am.plannedEnergyIntent !== "BASE_INTENT"
        || next.some(s => s.day === session.day && s.slot === "AM")) return false
      remaining.delete(key(am))
      remaining.delete(key(before))
      continue
    }
    if (!before || before.role !== session.role || before.plannedEnergyIntent !== session.plannedEnergyIntent)
      return false
    remaining.delete(key(session))
  }
  return [...remaining.values()].every(s =>
    s.slot === "PM" && s.role === "EASY" && s.plannedEnergyIntent === "RECOVERY_INTENT"
    && next.some(am => am.day === s.day && am.slot === "AM" && am.role !== "REST"))
}

function sameMainContext(candidate: PlanCandidate, predecessor: PlanBetaStateV3): boolean {
  return candidate.selectedDetailedTemplateRef === null && predecessor.activePlan.selectedDetailedTemplateRef === null
    && samePlanContext(candidate, predecessor)
}

function samePlanContext(candidate: PlanCandidate, predecessor: PlanBetaStateV3): boolean {
  const active = predecessor.activePlan
  const frame = active.frame
  return "formationKind" in frame && candidate.eventGroup === predecessor.intake.eventGroup && candidate.eventDistanceM === active.eventDistanceM
    && candidate.candidateId.includes(`:${predecessor.intake.experienceBand.toLowerCase()}:`)
    && candidate.selectedEnergyIntent === active.selectedEnergyIntent && predecessor.intake.trainingFocus === active.selectedEnergyIntent
    && same(candidate.frame, frame)
}

function compatibleSchedule(candidate: PlanCandidate, predecessor: PlanBetaStateV3, requestedAfternoons: ReadonlySet<number>,
  thirdMain: boolean): boolean {
  const active = predecessor.activePlan
  const counts = (sessions: readonly PlanSession[]) => sessions.reduce<Record<string, number>>((result, s) => {
    const key = `${s.role}:${s.plannedEnergyIntent}`
    result[key] = (result[key] ?? 0) + 1
    return result
  }, {})
  // The third hard day takes over one easy day, and a lighter plan gives it back.
  const onlyThirdMain = () => {
    const main = `QUALITY:${active.selectedEnergyIntent}`, easy = "EASY:BASE_INTENT"
    const before = counts(active.sessions), after = counts(candidate.sessions)
    const step = (after[main] ?? 0) - (before[main] ?? 0)
    return Math.abs(step) === 1 && Math.max(after[main] ?? 0, before[main] ?? 0) === 3
      && (before[easy] ?? 0) - (after[easy] ?? 0) === step
      && Object.keys({ ...before, ...after }).every(key => key === main || key === easy || before[key] === after[key])
  }
  return (candidate.sessions.length === active.sessions.length
      ? same(counts(candidate.sessions), counts(active.sessions)) || (thirdMain && onlyThirdMain())
      : predecessor.intake.secondSessionMode === "RECOVERY_PM_ALLOWED"
        && onlyRemovedAfternoonRecovery(candidate.sessions, active.sessions, requestedAfternoons))
    && active.candidateId.includes(`:${candidate.mainExposureLedger.countedExposureIds.join("-")}:`)
    && new Set(candidate.sessions.map(s => s.day)).size === new Set(active.sessions.map(s => s.day)).size
}

/** A plan built on the athlete's own record cannot hand its MAIN over here, so the
 * comparison is INCOMPATIBLE. A cut on an easy day does not depend on that MAIN and
 * must still hold, as long as both plans have the same purpose, frame and number of days. */
export function keepsEasyDays(generated: PlanGenerationSuccess, predecessor: PlanBetaStateV3, limit: EditedTimeLimit,
  nextIntake?: PlanBetaIntake): boolean {
  const old = predecessor.activePlan.sessions.find(s => s.day === limit.day && s.slot === limit.slot)
  const thirdMain = !!nextIntake?.thirdMainDay || !!predecessor.intake.thirdMainDay
  return old?.role === "EASY" && generated.candidates.every(candidate => samePlanContext(candidate, predecessor)
    && compatibleSchedule(candidate, predecessor, new Set(), thirdMain))
}

function evidenceFor(response: PlanCycleResponse | null | undefined, predecessor: PlanBetaStateV3, day: string, canCompare: boolean): {
  status: CatalogCycleEvidenceStatus; rows: readonly PlanJournalEvidenceRow[]; linkedPain?: boolean
} {
  if (!response) return { status: "MISSING_RESPONSE", rows: [] }
  if (response.version !== PLAN_CYCLE_RESPONSE_VERSION || !Array.isArray(response.rows))
    return { status: "RESPONSE_MISMATCH", rows: [] }
  const linkedSession = (row: PlanJournalEvidenceRow) => {
    if (!row || row.date > day || typeof row.plannedSessionId !== "string" || !row.plannedSessionId) return null
    const session = predecessor.activePlan.sessions.find(s => s.day === row.day && s.slot === row.slot)
    if (!session) return null
    const link = createPlannedSessionLogDraft(predecessor, session, predecessor.generatedAt)
    if (!link || row.currentPlannedSessionId !== link.link.plannedSessionId || row.date !== link.date || row.role !== session.role
      || !["ACTIVE", "ARCHIVED"].includes(row.source)
      || row.source === "ACTIVE" && row.plannedSessionId !== link.link.plannedSessionId) return null
    return session
  }
  // Reject the entire comparison, but check independently linked signals even after the first bad row.
  const mismatch = () => ({ status: "RESPONSE_MISMATCH" as const, rows: [],
    linkedPain: response.rows.some(row => row?.adaptationEligibility === "PAIN_SIGNAL" && linkedSession(row) !== null) })
  if (!canCompare) return mismatch()
  const rows: PlanJournalEvidenceRow[] = []
  const occurrences = new Set<string>()
  const sourceIds = new Set<string>()
  for (const row of response.rows) {
    const session = linkedSession(row)
    if (!session || sourceIds.has(row.plannedSessionId)) return mismatch()
    sourceIds.add(row.plannedSessionId)
    if (!same(row.plannedRpe, session.prescription.kind === "RPE_TIME_RANGE" ? session.prescription.rpe : null)) return mismatch()
    const key = `${row.date}:${row.day}:${row.slot}`
    if (occurrences.has(key)) return mismatch()
    occurrences.add(key)
    const comparable = ["WITHIN_RANGE", "ABOVE_RANGE", "BELOW_RANGE"].includes(row.comparison)
    if (row.mainRecoveryConflict !== undefined && (row.mainRecoveryConflict !== true || row.role !== "QUALITY"
      || row.comparison !== "CHANGED_SESSION" || row.adaptationEligibility === "CONFIRMED" || row.reportedChange)) return mismatch()
    if (row.durationConflict !== undefined && (row.durationConflict !== true || (row.role !== "QUALITY" && row.role !== "EASY")
      || row.comparison !== "CHANGED_SESSION" || row.adaptationEligibility === "CONFIRMED" || row.reportedChange)) return mismatch()
    const progress = predecessor.progress.find(p => p.sessionDay === row.day && p.sessionSlot === row.slot)?.state
    if (comparable && (progress === "SKIPPED" || progress === "RESTED"
      || row.executionComparison?.kind === "unavailable" || row.executionComparison?.changed
      || row.executionComparison?.incompleteDose && !row.incompleteDose)) return mismatch()
    if (!["WITHIN_RANGE", "ABOVE_RANGE", "BELOW_RANGE", "RPE_MISSING", "NO_PLANNED_RPE", "NOT_PERFORMED", "CHANGED_SESSION", "CONFLICTING_RESULT"]
      .includes(row.comparison) || row.actualRpe !== null && (!Number.isInteger(row.actualRpe) || row.actualRpe < 1 || row.actualRpe > 10)) return mismatch()
    if (comparable && (row.actualRpe === null || !Number.isInteger(row.actualRpe) || row.actualRpe < 1 || row.actualRpe > 10
      || !row.plannedRpe || row.comparison !== (row.actualRpe > row.plannedRpe.maximum ? "ABOVE_RANGE"
        : row.actualRpe < row.plannedRpe.minimum ? "BELOW_RANGE" : "WITHIN_RANGE"))) return mismatch()
    // Project only structured evidence. Never read the response's headline/evidence or extra text.
    const reportedKind = row.reportedKind
    rows.push({ plannedSessionId: row.plannedSessionId, currentPlannedSessionId: row.currentPlannedSessionId,
      source: row.source, date: row.date, day: row.day, slot: row.slot, role: row.role,
      actualRpe: row.actualRpe, plannedRpe: row.plannedRpe === null ? null : { ...row.plannedRpe }, comparison: row.comparison,
      ...(row.incompleteDose === true ? { incompleteDose: true } : {}),
      ...(row.mainRecoveryConflict ? { mainRecoveryConflict: true as const } : {}),
      ...(row.durationConflict ? { durationConflict: true as const } : {}),
      ...(row.comparison === "CHANGED_SESSION" && row.reportedChange === true ? { reportedChange: true } : {}),
      ...(row.comparison === "CHANGED_SESSION" && row.reportedChange === true
        && predecessor.activePlan.selectionActor === "SELF" && row.adaptationEligibility === "UNCONFIRMED"
        && progress !== "PAIN_CHECKIN" && progress !== "RESTED" && progress !== "SKIPPED"
        && (reportedKind === "LIGHT_ACTIVITY" || PLAN_EXECUTION_CHANGES.some(kind => kind === reportedKind))
        ? { reportedKind } : {}),
      ...(PLAN_CHANGE_REASONS.some(reason => reason === row.statedReason) && predecessor.activePlan.selectionActor === "SELF"
        && progress !== "PAIN_CHECKIN" && row.adaptationEligibility === "UNCONFIRMED"
        && (row.comparison === "NOT_PERFORMED" ? progress !== "COMPLETED"
          : row.comparison === "CHANGED_SESSION" && row.reportedChange === true && progress !== "RESTED" && progress !== "SKIPPED")
        ? { statedReason: row.statedReason } : {}),
      ...displayEvidence(row),
      adaptationEligibility: row.adaptationEligibility === "CONFIRMED" || row.adaptationEligibility === "PAIN_SIGNAL"
        ? row.adaptationEligibility : "UNCONFIRMED" })
  }
  const confirmed = rows.filter(confirmedEffort)
  const counted = rows.filter(planComparisonScope(predecessor).include)
  const within = counted.filter(r => r.comparison === "WITHIN_RANGE").length
  const above = counted.filter(r => r.comparison === "ABOVE_RANGE").length
  const below = counted.filter(r => r.comparison === "BELOW_RANGE").length
  const comparable = rows.filter(comparableEffort).length
  if (response.linkedResultCount !== rows.length || response.withinRangeCount !== within || response.higherThanRangeCount !== above
    || response.lowerThanRangeCount !== below || response.comparableRpeCount !== comparable || response.unknownCount !== rows.length - comparable
    || response.conflictCount !== rows.filter(r => r.comparison === "CONFLICTING_RESULT").length
    || response.archivedResultCount !== rows.filter(r => r.source === "ARCHIVED").length
    || ![response.duplicateCount, response.rejectedLinkCount].every(n => Number.isInteger(n) && n >= 0)
    || typeof response.historyReadIncomplete !== "boolean") return mismatch()
  const status: CatalogCycleEvidenceStatus = response.conflictCount > 0 ? "CONFLICTING_RESPONSE"
    : response.historyReadIncomplete || response.rejectedLinkCount > 0 ? "INCOMPLETE_RESPONSE"
      : rows.length === 0 ? "NO_LINKED_RESULTS" : comparable === 0 ? "NO_COMPARABLE_RESULTS"
        : confirmed.length !== rows.length ? "INCOMPLETE_RESPONSE" : confirmed.length === 1 ? "SINGLE_SIGNAL" : "COMPLETE_RESPONSE"
  return { status, rows }
}

/** New-draft projection only. The caller supplies a freshly derived response, owns
 * safety/readiness, asks future environment questions and explicitly accepts via CAS. */
export function resolveCatalogCycleSuccessor(input: {
  readonly generated: PlanGenerationSuccess
  readonly predecessor: PlanBetaStateV3
  readonly nextSchedule?: PersonalSchedule | undefined
  readonly nextIntake?: PlanBetaIntake | undefined
  readonly response: PlanCycleResponse | null | undefined
  readonly evaluatedAt: Date
}): CatalogCycleSuccessorResult {
  const { generated, predecessor, evaluatedAt } = input
  let efforts: ReturnType<typeof groupCycleEffort> = []
  let painReview = false
  let adjustments: readonly NextWorkAdjustment[] = []
  let retained: RetainedSchedule | null = null
  const finish = (next: PlanGenerationSuccess, rows: readonly CatalogCycleSuccessorRow[], responseStatus: CatalogCycleEvidenceStatus,
    reason = "DETAILED_MAIN_SUCCESSOR", incompatible = false): CatalogCycleSuccessorResult => {
    const maintainedCount = rows.filter(r => r.applied && r.status !== "REDUCED").length
    const reducedCount = rows.filter(r => r.applied && r.status === "REDUCED").length
    const reviewCount = rows.filter(r => r.status === "REVIEW_REQUIRED").length
    const noMain = !incompatible && rows.length === 0
    const sharedExplanation = rows.length > 0 && rows.every(row => row.applied && row.explanation === rows[0]!.explanation)
      ? rows[0]!.explanation : null
    return { generated: copy(next), summary: { status: incompatible ? "INCOMPATIBLE" : noMain ? "NOT_APPLICABLE" : reviewCount ? "REVIEW_REQUIRED"
      : reducedCount ? "APPLIED" : "MAINTAINED", reason: noMain ? "NO_MAIN_SESSIONS" : reason, responseStatus,
      efforts: efforts.map(g => g.effort), painReview,
      ...retained,
      ...(adjustments.length && !painReview ? { adjustments } : {}),
      headline: painReview ? "통증을 남긴 기록이 있어요. 다음 훈련 전에 몸 상태를 먼저 확인해 주세요."
        : incompatible ? "이전 계획과 새 계획의 조건이 달라 상세 훈련을 이어오지 않았어요."
        : noMain ? "이번 계획은 가벼운 운동으로 구성했어요. 운동 후 힘든 정도를 남겨 주세요."
        : sharedExplanation ? sharedExplanation
        : reviewCount ? maintainedCount + reducedCount === 0 ? "이전 상세 훈련을 이어오지 못했어요. 다음 계획안을 다시 확인해 주세요."
          : reducedCount > 0 ? "반복된 RPE를 반영해 훈련량이 적은 구성을 제안해요. 일부 훈련은 다시 확인해 주세요."
            : "확인된 이전 상세 훈련은 유지했어요. 일부 훈련은 다시 확인해 주세요."
          : rows.some(r => r.timeFit === "SHORTENED") ? "정한 시간에 맞춰 더 짧은 구성을 제안해요."
          : reducedCount ? "반복된 RPE를 반영해 훈련량이 적은 구성을 제안해요."
            : "이전 상세 훈련을 유지했어요. 실제 기록만으로 훈련을 늘리지 않아요.",
      appliedCount: maintainedCount + reducedCount, maintainedCount, reducedCount, reviewCount,
      requiresEnvironmentConfirmation: rows.some(r => r.environmentRequirements.length > 0),
      futureEnvironmentVerified: false, rows: copy(rows) } }
  }
  if (!Number.isFinite(evaluatedAt.getTime()) || !planBetaStateV3Schema.safeParse(predecessor).success)
    return finish(generated, [], "RESPONSE_MISMATCH", "INVALID_PREDECESSOR_OR_DATE", true)
  const day = todayISO(evaluatedAt)
  const nextSchedule = input.nextIntake?.personalSchedule ?? input.nextSchedule
  const schedule = nextSchedule && personalScheduleSchema.safeParse(nextSchedule)
  const requestedAfternoons = new Set(schedule?.success
    ? scheduleDayNumbers(schedule.data).filter((_, i) => schedule.data.days[i]?.slot === "PM") : [])
  const thirdMain = !!input.nextIntake?.thirdMainDay || !!predecessor.intake.thirdMainDay
  const verified = generated.candidates.every(isVerifiedPlanCandidate) && isInitialCandidatePair(...generated.candidates)
    && generated.pairId === generated.candidates[0].pairId && generated.candidates.every(c => sameMainContext(c, predecessor))
  const unchanged = verified && generated.candidates.every(c => compatibleSchedule(c, predecessor, requestedAfternoons, thirdMain))
  if (verified && !unchanged) retained = retainedMainSchedule(predecessor, input.nextIntake, generated.candidates)
  const canCompare = unchanged || retained !== null
  const evidence = evidenceFor(input.response, predecessor, day, canCompare)
  if (!canCompare) {
    // Section 14.5: carry only verified past or current pain, never a comparison across scopes.
    const progress = predecessor.progress.filter(p => {
      if (p.state !== "PAIN_CHECKIN") return false
      const session = predecessor.activePlan.sessions.find(s => s.day === p.sessionDay && s.slot === p.sessionSlot)
      const link = session && createPlannedSessionLogDraft(predecessor, session, predecessor.generatedAt)
      return !!link && link.date <= day
    })
    painReview = evidence.linkedPain === true || needsCyclePainReview(progress, evidence.rows)
    return finish(generated, [], "RESPONSE_MISMATCH", "INCOMPATIBLE_SCOPE", true)
  }
  // Rebuild from verified occurrences. Never trust a caller-provided summary.
  // A basic MAIN can explain a legacy score, never certify a detailed workout.
  const { isDetailed } = planComparisonScope(predecessor)
  efforts = groupCycleEffort(predecessor.activePlan.sessions,
    evidence.rows.filter(r => r.role !== "QUALITY" || isDetailed(r)))
  painReview = evidence.linkedPain === true || needsCyclePainReview(predecessor.progress, evidence.rows)
  const reliable = !painReview && !!input.response && !input.response.historyReadIncomplete && !input.response.rejectedLinkCount
    && !input.response.conflictCount && evidence.status !== "RESPONSE_MISMATCH"
  adjustments = cycleAdjustments(predecessor.activePlan.sessions, evidence.rows, reliable)
  const rows: CatalogCycleSuccessorRow[] = [], replacements = new Map<string, PlanSession>()
  const previous = orderedMain(predecessor.activePlan.sessions), ordinals = new Map<string, number>()
  for (const target of orderedMain(generated.candidates[0].sessions)) {
    const purpose = target.plannedEnergyIntent, ordinal = (ordinals.get(purpose) ?? 0) + 1
    ordinals.set(purpose, ordinal)
    const samePurpose = previous.filter(s => s.plannedEnergyIntent === purpose)
    // A newly opened third hard day repeats the first one. It never brings in untried work.
    const source = samePurpose[ordinal - 1] ?? (thirdMain && ordinal === 3 ? samePurpose[0] : undefined)
    const binding = source ? bindingOf(source) : undefined
    const group = efforts.find(g => g.effort.role === "QUALITY" && g.effort.purpose === purpose)
    const comparisons = group?.observations ?? []
    const direct = comparisons.find(r => r.day === source?.day && r.slot === source?.slot)
    const above = group?.effort.above ?? 0
    const purposeStatus: CatalogCycleEvidenceStatus = evidence.status === "RESPONSE_MISMATCH" || !input.response
      ? evidence.status : input.response.historyReadIncomplete || input.response.rejectedLinkCount > 0 ? "INCOMPLETE_RESPONSE"
        : comparisons.some(r => r.comparison === "CONFLICTING_RESULT") ? "CONFLICTING_RESPONSE"
          : comparisons.length > 0 && group?.effort.comparable === 0 ? "NO_COMPARABLE_RESULTS"
          : group && group.effort.confirmed !== comparisons.length ? "INCOMPLETE_RESPONSE"
            : comparisons.length === 0 ? "NO_LINKED_RESULTS" : comparisons.length === 1 ? "SINGLE_SIGNAL"
              : group && comparisons.length < group.effort.planned ? "INCOMPLETE_RESPONSE" : "COMPLETE_RESPONSE"
    const row = (status: CatalogCycleSuccessorRow["status"], reason: string, explanation: string, replacement?: PlanSession,
      timeFit?: CatalogCycleSuccessorRow["timeFit"]) => {
      rows.push({ status, reason, explanation, purpose, ordinal,
        ...(status === "REDUCED" && source && replacement
          ? { timeline: { before: sessionBlocks(source), after: sessionBlocks(replacement) } } : {}),
        sourceNotation: source ? sessionWorkoutNotation(source) : undefined,
        targetNotation: sessionWorkoutNotation(replacement ?? target),
        targetCalculationFingerprint: bindingOf(replacement ?? target)?.calculationFingerprint,
        source: source ? { day: source.day, slot: source.slot, catalogId: binding?.catalogId ?? null } : null,
        target: { day: target.day, slot: target.slot, catalogId: bindingOf(replacement ?? target)?.catalogId ?? null },
        sourceActualRpe: direct?.actualRpe ?? null, sourceComparison: direct?.comparison ?? "NO_LINKED_RESULT",
        comparisons, repeatedAboveCount: above,
        environmentRequirements: bindingOf(replacement ?? target)?.inputs.confirmedRequirements.filter(isCatalogEnvironmentRequirement) ?? [],
        applied: replacement !== undefined, ...(timeFit ? { timeFit } : {}) })
    }
    if (!source || !binding) {
      row("REVIEW_REQUIRED", "SOURCE_NOT_DETAILED", "이전 상세 훈련을 확인하지 못해 다음 계획안에 이어오지 않았어요.")
      continue
    }
    const prior = resolveCatalogBinding(binding), entry = BINDABLE_WORKOUT_CATALOG.find(e => e.id === binding.catalogId)
    // Replay the exact original before rebinding onto a new address. Its envelope
    // is the source envelope, never the newly generated draft's provisional cap.
    const replay = bindCatalogSession(source, binding.catalogId, copyWorkoutCalculationInputs(binding.inputs), binding.acceptedDurationSeconds !== undefined)
    if (!prior || !entry?.reviewRef || prior.unresolved.length || !replay || !same(replay, source)) {
      row("REVIEW_REQUIRED", "UNRESOLVABLE_SOURCE", "이전 훈련의 원본 구성과 계산값을 다시 확인할 수 없어요.")
      continue
    }
    const inputs = copyWorkoutCalculationInputs(binding.inputs)
    // A segment confirmation belongs to its original snapshot. Never backdate
    // it when the device clock or the date of a replay precedes that confirmation.
    if ((inputs.fiveK && inputs.fiveK.evaluatedAt > day) || inputs.paceReferences?.some(ref => ref.evaluatedOn > day)) {
      row("REVIEW_REQUIRED", "INVALID_RECORD_DATE", "기준 기록의 확인 날짜가 맞지 않아 상세 훈련을 이어오지 않았어요.")
      continue
    }
    // Match deriveRecordCurrentness's completed months without redating the original confirmation.
    const expired = inputs.paceReferences?.some(ref => {
      if (ref.kind !== "ACTUAL" || !ref.achievedOn) return false
      const achieved = new Date(ref.achievedOn)
      const months = (evaluatedAt.getFullYear() - achieved.getUTCFullYear()) * 12
        + evaluatedAt.getMonth() - achieved.getUTCMonth() - (evaluatedAt.getDate() < achieved.getUTCDate() ? 1 : 0)
      return months > 18
    })
    const freshInputs = { ...inputs, fiveK: inputs.fiveK ? { ...inputs.fiveK, evaluatedAt: day } : null }
    const base: PlanSession = { ...target, prescription: source.prescription }
    const maintained = expired ? null : bindCatalogSession(base, binding.catalogId, freshInputs, binding.acceptedDurationSeconds !== undefined)
    const current = maintained && bindingOf(maintained) ? resolveCatalogBinding(bindingOf(maintained)!) : null
    if (!maintained || !current || !bounded(current, prior)) {
      row("REVIEW_REQUIRED", "STALE_OR_UNRESOLVABLE_REFERENCE", "기준 기록이 오래됐거나 계산값을 확인할 수 없어 상세 훈련을 이어오지 않았어요.")
      continue
    }
    let chosen = maintained, reduced = false
    const gap = (purposeStatus === "INCOMPLETE_RESPONSE" || purposeStatus === "NO_COMPARABLE_RESULTS")
      && !input.response?.historyReadIncomplete && !input.response?.rejectedLinkCount
      ? mainConfirmationGap(comparisons) : null
    const explained = reliable && comparisons.some(answeredReason) && comparisons.every(r => confirmedEffort(r) || answeredReason(r))
    const missing = explained || purposeStatus === "SINGLE_SIGNAL" || purposeStatus === "NO_LINKED_RESULTS"
      ? samePurpose.filter(s => bindingOf(s) && !comparisons.some(r => r.day === s.day && r.slot === s.slot))
      : []
    const mayReduce = LOWER_AFTER_REPEATED_ABOVE && !painReview && purposeStatus === "COMPLETE_RESPONSE" && group && canReviewLowerMain(group.effort)
    if (mayReduce) {
      const lower = reviewedLowerSession(base, current, prior)
      if (lower) { chosen = lower.session; reduced = true }
    }
    // Every report is either finished work or a cause the athlete named, so there is nothing left to ask.
    const answered = explained && comparisons.length === group?.effort.planned
    const adjustment = answered ? nextWorkAdjustment(purpose, comparisons, true) : undefined
    let timeFit: CatalogCycleSuccessorRow["timeFit"]
    if (adjustment?.time && !reduced) {
      const minutes = schedule?.success ? daySlotLimitMinutes(schedule.data, target.day, target.slot) : undefined
      const shorter = minutes !== undefined && current.totals.seconds!.maximum > minutes * 60
        ? shorterSessionWithin(base, current, prior, minutes * 60) : undefined
      timeFit = minutes === undefined ? "ASK" : current.totals.seconds!.maximum <= minutes * 60 ? "FITS" : shorter ? "SHORTENED" : "TOO_LONG"
      if (shorter) chosen = shorter.session
    }
    replacements.set(`${target.day}:${target.slot}`, chosen)
    if (painReview) row("REVIEW_REQUIRED", "ADAPTATION_PAIN_SIGNAL",
      "통증을 남긴 기록이 있어요. 훈련량은 바꾸지 않았어요. 몸 상태를 먼저 확인해 주세요.", chosen)
    else if (missing.length) {
      const when = missing.map(s => `${s.day}일 차 ${s.slot === "AM" ? "오전" : "오후"}`).join(", ")
      row("REVIEW_REQUIRED", purposeStatus,
        `${when} 본운동에 연결된 일지가 없어요. 이전 구성은 남겨 뒀지만 같은 양을 권하는 건 아니에요. 그날의 기록을 확인해 주세요.`, chosen)
    }
    else if (gap) row("REVIEW_REQUIRED", "ADAPTATION_UNCONFIRMED", gap, chosen)
    else if (answered) row(timeFit === "SHORTENED" ? "REDUCED" : "MAINTAINED", timeFit === "SHORTENED" ? "SHORTER_FOR_TIME" : "REASON_ANSWERED",
      answeredExplanation(comparisons, adjustment), chosen, timeFit)
    else if (mayReduce && !reduced) row("REVIEW_REQUIRED", "NO_REVIEWED_LOWER_CONFIGURATION",
      lowerReviewExplanation(binding.catalogId), chosen)
    else if (["CONFLICTING_RESPONSE", "INCOMPLETE_RESPONSE", "RESPONSE_MISMATCH", "NO_COMPARABLE_RESULTS"].includes(purposeStatus))
      row("REVIEW_REQUIRED", purposeStatus, maintenanceExplanation(purposeStatus, comparisons), chosen)
    else row(reduced ? "REDUCED" : "MAINTAINED", reduced ? "REPEATED_ABOVE_REVIEWED_LOWER" : purposeStatus,
      reduced ? `같은 목적에서 계획보다 높은 체감 강도가 ${above}회 기록돼, 양이 적은 같은 방식의 훈련을 제안해요.`
        : maintenanceExplanation(purposeStatus, comparisons), chosen)
  }
  const first = generated.candidates[0], second = generated.candidates[1]
  const replace = (candidate: PlanCandidate): PlanCandidate => ({ ...candidate, sessions: candidate.sessions.map(s =>
    s.role === "QUALITY" ? replacements.get(`${s.day}:${s.slot}`) ?? s : s) })
  const pair = rebindCandidatePairIdentity([replace(first), replace(second)])
  if (!pair.every(isVerifiedPlanCandidate) || !isInitialCandidatePair(...pair))
    return finish(generated, rows.map(r => ({ ...r, status: "REVIEW_REQUIRED", applied: false,
      target: { ...r.target, catalogId: bindingOf(first.sessions.find(s => s.day === r.target.day && s.slot === r.target.slot)!)?.catalogId ?? null },
      reason: "INVALID_REBOUND_PAIR",
      explanation: "새 계획안의 구성 확인을 통과하지 못해 상세 훈련 변경을 적용하지 않았어요." })), evidence.status, "INVALID_REBOUND_PAIR")
  return finish({ ...generated, candidates: pair, pairId: pair[0].pairId }, reviewCarriedPaces(rows, replacements), evidence.status)
}
