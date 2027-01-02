import { evaluateD9ColloquialLayer } from "@impl/d9/evaluator"
import { unresolvedPlanMains } from "./plan-main-readiness"
import { nextFrameWindow, scheduleDayNumbers, scheduleProblem, unprotectedTrainingDate } from "./plan-schedule"
import { aboveReducedLimit } from "./cycle-effort"
import { retainedLimitBlocked, retainedLimitSource } from "./retained-cycle-limit"
import { fitsShorterWeek } from "./retained-main-schedule"
import { eventMixAllowed } from "./event-main-mix"
import { withSecondMain } from "./second-main-session"
import { carryMainOrder, selectPriorityWork } from "./cycle-blueprint"
import { reviewPriorityMethod } from "./priority-method"
import { loadTrainingCalendar, readPlanAthleteState } from "./plan-athlete-state"
import { carryLongRun } from "./long-run-plan"
import { isLongRun, longRunDays } from "./long-run"
import { mainDayChanges, nextPaceCue, proposeNextWork } from "./coach-decision"
import { previewCoachMethod, retainEasyChoice, type CoachMethod, type CoachMethodPreview } from "./coach-method"
import { captureCoachScope, coachScopeCurrent, coachWriteGuard, type CoachScope } from "./coach-scope"
import { spreadTrainingDays } from "./plan-training-days"
import { firstQualityOption, qualityChoiceMatches } from "./plan-quality-choice"
import { respectsWeekLimit } from "./plan-week-limit"
import { reviewSupportDays } from "./weekly-training-load"
import { decideThirdMain, thirdMainAllowed, thirdMainNeedsReview, type ThirdMainDecision } from "./third-main"
import { limitReplacementRun } from "./first-quality-replacement"
import { recentReviewSignal } from "./recent-pain-review"
import { assertNever } from "@impl/shared/assert-never"
import { bindDefaultCatalogSessions } from "@impl/prescription/catalog-session-binding"
import { MAIN_SPACING_DAYS } from "@impl/plan-generator/quality-days"
import { canonicalJsonFingerprint, firstQualityOnlyId, rebindCandidatePairIdentity, reservedDatesMatch, withReservedDates } from "@impl/plan-generator/candidate-identity"
import { createExplanationReceipt } from "./training-explanation-receipt"
import { pendingRecovery, readCatalogCycleDraftSource, type CatalogCycleDraftContext } from "./catalog-cycle-draft"
import { isCatalogEditOf, trackCyclePreview } from "./catalog-plan-binding"
import { cycleAdjustments } from "./next-work-adjustment"
import { keepEditedTimeLimit, keepsEasyDays, resolveCatalogCycleSuccessor, type CatalogCycleSuccessorSummary } from "./catalog-cycle-successor"
import { prepareAdjustedCycleSuccessor } from "./adjusted-cycle-successor"
import {
  generatePlanCandidates,
  generateSafetyReviewPreview,
  selectPlanCandidate,
} from "@impl/plan-generator/generator"
import type {
  JournalSource,
  PlanCandidate,
  PlanGenerationSuccess,
  PlanProfile,
  SupportedPlanEventDistanceM,
  PlanContinuityInput,
} from "@impl/plan-generator/types"
import type { RacePlacementState } from "@impl/plan-generator/race-placement"
import raceDateRetentionAuthority from "../../../reports/review/RACE_DATE_RETENTION_AUTHORITY.json" with { type: "json" }
import {
  createEvaluatorFailureSignal,
  mapD9ResultToRveSignal,
} from "@impl/rve/signal"
import { decideSafetyGate } from "@impl/safety-gate/gate"
import type { SafetyGateDecision } from "@impl/safety-gate/gate"
import { loadAthleteRecords } from "./athlete-records"
import {
  isoShift,
  isValidIsoDate,
} from "./dates"
import {
  type JournalEntry,
  type PostSessionEntry,
} from "./journal-schema"
import { loadEntriesForPlanSafety, todayISO } from "./journal-store"
import {
  loadPreviousContinuity,
  readArchivedOriginalPlans,
  readPlanBetaStateFromStorage,
} from "./plan-beta-store"
import { prepareAdjustedNextFrame, prepareAdjustedNextFrameV3, prepareMultiAdjustedNextFrameV3 } from "./adjusted-plan-continuity"
import { RETAINED_MULTI_ADJUSTED_EVIDENCE_V3 } from "./adjusted-plan-storage-v6"
import type { RetainedMultiAdjustedEvidenceV3 } from "./selected-multi-adjusted-plan-v3"
import { RETAINED_ADJUSTED_PLAN_EVIDENCE } from "./adjusted-plan-storage-schema"
import { RETAINED_ADJUSTED_PLAN_EVIDENCE_V3 } from "./adjusted-plan-storage-v5"
import type { RetainedAdjustedPlanEvidenceV3 } from "./selected-adjusted-plan-v3"
import type { RetainedAdjustedPlanEvidence } from "./selected-adjusted-plan-content"
import { localAccountScopeSnapshot, localAccountScopeIsCurrent } from "./account/local-account-scope"
import { divisionForGoal } from "../screens/plan-beta/plan-intake-navigation"
import { createPlanFormation } from "./plan-beta-formation"
import type {
  PlanBetaIntake,
  PlanBetaState,
  PlanBetaStateV3,
} from "./plan-beta-store"
import {
  detailedTemplateRefSchema,
  hasCanonicalJsonTree,
  sameStoredContent,
  planIntakeSchema,
} from "./plan-beta-schema"
import { resolveDetailedPrescriptionRuntimeAuthority } from "./detailed-prescription-runtime-authority"
import {
  bindDetailedPrescriptionCandidates,
  type CandidatePrescriptionBinding,
} from "./plan-candidate-prescription"
import { createInitialPeriodizationContext, cycleNumber } from "./periodization-lineage"
import type { PlanSessionTarget } from "./plan-session-target"
import type { VersionedStoredPlanSession } from "./plan-session-schema"

export type PlanCurrentCheck = "NO_KNOWN_RISK" | "REVIEW_REQUIRED"

export type PlanAthleteEvidence = {
  readonly storedRecordCount: number
  readonly goalRecordCount: number
  readonly recentJournalSessionCount: number
}

export type PlanSafetyEvaluation =
  | {
      readonly kind: "passed"
      readonly gate: Extract<SafetyGateDecision, { readonly kind: "passed" }>
      readonly journalSource: JournalSource
    }
  | {
      readonly kind: "blocked"
      readonly code: "RECENT_JOURNAL_REQUIRES_REVIEW" | "CURRENT_CHECK_REQUIRES_REVIEW" | "CYCLE_EVIDENCE_UNAVAILABLE"
    }

const CURRENT_CHECK_TEXT: Readonly<Record<PlanCurrentCheck, string>> = {
  NO_KNOWN_RISK: "통증은 없고 몸 상태는 평소와 같아요",
  REVIEW_REQUIRED: "통증·부상·몸 이상이 있거나 잘 모르겠어요",
}

export type PlanDraftGeneration =
  | {
      readonly kind: "generated"
      readonly generated: PlanGenerationSuccess
      readonly prescriptionBinding: Omit<CandidatePrescriptionBinding, "generated">
      readonly gate: SafetyGateDecision
      readonly intake: PlanBetaIntake
      readonly athleteEvidence: PlanAthleteEvidence
      readonly cycleDraft?: CatalogCycleDraftContext
      readonly cycleSummary?: CatalogCycleSuccessorSummary
      readonly methodPreview?: CoachMethodPreview
      /** Present only when the runner chose three hard days. */
      readonly thirdMain?: ThirdMainDecision
    }
  | {
      readonly kind: "preview_only"
      readonly code: "RACE_DATE_PERSISTENCE_NOT_AUTHORIZED"
      readonly racePlacement: Extract<RacePlacementState, { readonly kind: "TARGET_RACE_PREVIEW_ONLY_RETENTION_BLOCKED" }>
      readonly preview: {
        readonly eventDistanceM: SupportedPlanEventDistanceM
        readonly targetRaceDate: string
      }
      readonly candidates: readonly []
    }
  | {
      readonly kind: "rejected"
      readonly code: string
    }
  | {
      readonly kind: "blocked"
      readonly code: "RECENT_JOURNAL_REQUIRES_REVIEW" | "CURRENT_CHECK_REQUIRES_REVIEW"
    }

export type PlanSelection =
  | {
      readonly kind: "selected"
      readonly state: PlanBetaState
    }
  | {
      readonly kind: "rejected"
      readonly code: string
    }

type PlanDraftInput = Omit<Partial<PlanBetaIntake>, "selectedDetailedTemplateRef"> & {
  readonly selectedDetailedTemplateRef?: unknown
  readonly targetRaceDate?: unknown
}

const PLAN_DRAFT_KEYS = new Set([
  "eventGroup", "eventDistanceM", "competitionDivision", "experienceBand",
  "availableDayCount", "requestedFrameLength", "trainingFocus", "secondSessionMode",
  "trainingTimePreference", "selectedDetailedTemplateRef", "startDate", "targetRaceDate", "personalSchedule",
  "firstQualityOnly", "recentTraining", "thirdMainDay", "eventMix",
])

/** Share one history snapshot across all proposed swaps. Saving gets a fresh check. */
export function activeEditScheduleCheck(state: PlanBetaStateV3) {
  const { intake, activePlan } = state
  let calendar: ReturnType<typeof loadTrainingCalendar> | undefined
  return (next: readonly VersionedStoredPlanSession[]) => {
    if (scheduleProblem(intake, next, "adjusted")) return false
    const mains = next.filter(s => s.role === "QUALITY")
    const moved = mains.filter(s => !activePlan.sessions.some(old => old.role === "QUALITY" && old.day === s.day))
    const runs = next.filter(isLongRun)
    const changedRun = runs.some(s => !activePlan.sessions.some(old => isLongRun(old) && old.day === s.day))
    if (!moved.length && !changedRun) return true
    if (!intake.startDate) return false
    calendar ??= loadTrainingCalendar(intake.startDate, state)
    if (!calendar.plans || calendar.disputed || runs.length > 1) return false
    const { earliestMain, earliestLong } = calendar
    if (moved.some(s => s.day < earliestMain ||
      mains.some(other => other !== s && Math.abs(other.day - s.day) < MAIN_SPACING_DAYS))) return false
    return runs.every(s => longRunDays(next, intake.requestedFrameLength, changedRun ? earliestLong : 1).includes(s.day))
  }
}

export function firstLongRunDayForDraft(start: string, previous?: PlanBetaStateV3 | null) {
  if (!isValidIsoDate(start)) return Infinity
  const calendar = loadTrainingCalendar(start, previous ?? undefined)
  return calendar.plans && !calendar.disputed ? calendar.earliestLong : Infinity
}

/** Runs before the plan starts. An unreadable journal gives nothing, so nothing gets longer. */
export function recentLongRuns(start?: string) {
  return readPlanAthleteState().recentLongRuns(start)
}

export function draftLongRunChoices(start: string, previous?: PlanBetaStateV3 | null) {
  const athlete = readPlanAthleteState(previous ?? undefined)
  const calendar = isValidIsoDate(start) ? athlete.calendar(start) : undefined
  return {
    earliest: calendar?.plans && !calendar.disputed ? calendar.earliestLong : Infinity,
    history: athlete.recentLongRuns(start),
  }
}

function thirdMainFor(intake: PlanBetaIntake, startDate: string, previous: PlanBetaStateV3 | undefined,
  calendar: ReturnType<typeof loadTrainingCalendar>, athlete: ReturnType<typeof readPlanAthleteState>) {
  if (!intake.thirdMainDay) return undefined
  const response = previous && athlete.cycle()?.response
  const reason = response?.decision?.reason
  const choice = decideThirdMain({ intake, startDate, plans: calendar.plans, hardDates: calendar.hard,
    lastPlanHard: reason === "REPEATED_ABOVE" || reason === "ABOVE_AT_LIMIT" })
  if (choice !== "THREE" || !previous) return choice
  if (!response || response.historyReadIncomplete || response.rejectedLinkCount ||
    response.conflictCount || response.duplicateCount) return "HISTORY_UNREADABLE" as const
  const mains = previous.activePlan.sessions.filter(s => s.role === "QUALITY")
  // Missing logs are not skipped workouts. A confirmed missed MAIN must
  // never be made up as an extra hard day in the next plan.
  if (mains.some(s => previous.progress.some(p => p.sessionDay === s.day && p.sessionSlot === s.slot &&
    (p.state === "SKIPPED" || p.state === "RESTED"))) || response.rows.some(r => r.role === "QUALITY" &&
    (r.comparison === "NOT_PERFORMED" || r.reportedChange || r.durationConflict))) return "MAIN_NOT_FINISHED" as const
  if (nextFrameWindow(previous, athlete.today).continuedKey) return "RETURN_REVIEW" as const
  if (mains.length < 3 && reason === "SUPPORT_ABOVE") return "EASY_TOO_HARD" as const
  return choice
}

function availabilityFor(intake: PlanBetaIntake): Pick<PlanProfile, "availableTrainingDays" | "availableTrainingSlots" | "firstQualityOnly"> {
  const schedule = intake.personalSchedule
  const days = schedule
    ? { availableTrainingDays: scheduleDayNumbers(schedule), availableTrainingSlots: schedule.days.map(day => day.slot) }
    : { availableTrainingDays: spreadTrainingDays(intake.availableDayCount, intake.requestedFrameLength) }
  return intake.firstQualityOnly ? { ...days, firstQualityOnly: true as const } : days
}

export function createBodyReviewPlanPreview(draft: Partial<PlanBetaIntake>, acknowledged: boolean) {
  if (acknowledged !== true || !hasCanonicalJsonTree(draft)
    || !Reflect.ownKeys(draft).every(key => typeof key === "string" && PLAN_DRAFT_KEYS.has(key))) return { kind: "unavailable" as const }
  const intake = completeIntake(draft)
  if (intake === null) return { kind: "unavailable" as const }
  const startDate = intake.personalSchedule?.startDate ?? todayISO()
  const availability = availabilityFor(intake)
  const preview = generateSafetyReviewPreview({
    kind: "PLAN_BETA_GENERATION_REQUEST",
    safetyGate: currentCheckGate("REVIEW_REQUIRED"),
    profile: {
      eventGroup: intake.eventGroup, eventDistanceM: intake.eventDistanceM,
      experienceBand: intake.experienceBand, ...availability,
      secondSessionMode: intake.secondSessionMode, trainingTimePreference: intake.trainingTimePreference,
    },
    formation: createPlanFormation(startDate, availability.availableTrainingDays, intake.experienceBand),
    requestedFrameLength: intake.requestedFrameLength,
    selectedEnergyIntent: intake.trainingFocus,
    selectedDetailedTemplateRef: null,
    journalSource: { kind: "NO_USABLE_JOURNAL" },
    selectionAuthority: "SELF",
  })
  if (preview.kind === "safety_review_preview" && scheduleProblem(intake, preview.sessions)) {
    return { kind: "unavailable" as const }
  }
  return preview.kind === "safety_review_preview" ? { ...preview, startDate } : preview
}

// Source-only contexts (including adjusted plans) cannot authorize a v3 preview.
type Preview = {
  readonly plan: PlanGenerationSuccess
  readonly startDate: string
  readonly scope: CoachScope
  readonly intake: string
  readonly day: string
  readonly shorterThan?: import("./plan-beta-store").PlanBetaStateV3
}
const issuedPreviews = new WeakMap<CatalogCycleDraftContext, Preview>()
const intakeKey = (value: PlanBetaIntake) => canonicalJsonFingerprint("coach-intake-v1", value)

function issuePreview(source: CatalogCycleDraftContext, preview: Preview) {
  const context = Object.freeze({ ...source })
  trackCyclePreview(preview.plan)
  issuedPreviews.set(context, preview)
  return context
}

export function forgetCyclePreview(context: CatalogCycleDraftContext | null) {
  if (context) issuedPreviews.delete(context)
}

export function matchesCyclePreview(context: CatalogCycleDraftContext, plan: PlanGenerationSuccess, intake: PlanBetaIntake) {
  const issued = issuedPreviews.get(context)
  return !!issued && issued.plan === plan && coachScopeCurrent(issued.scope) && issued.day === todayISO()
    && issued.intake === intakeKey(intake) && isCatalogEditOf(plan, plan)
}

export function captureCycleWrite(context: CatalogCycleDraftContext, plan: PlanGenerationSuccess, intake: PlanBetaIntake,
  startDate: string) {
  const issued = issuedPreviews.get(context)
  if (!issued || issued.startDate !== startDate || !matchesCyclePreview(context, plan, intake)) return null
  const guard = coachWriteGuard(issued.scope)
  return guard && (() => guard() && issuedPreviews.get(context) === issued && issued.day === todayISO()
    && issued.intake === intakeKey(intake) && isCatalogEditOf(plan, plan))
}

export function confirmCycleEdit(context: CatalogCycleDraftContext, previous: PlanGenerationSuccess,
  next: PlanGenerationSuccess, intake: PlanBetaIntake) {
  const issued = issuedPreviews.get(context)
  if (!issued || !matchesCyclePreview(context, previous, intake) || !isCatalogEditOf(next, previous)
    || (issued.shorterThan && !next.candidates.every(candidate => fitsShorterWeek(issued.shorterThan!, candidate)))) return null
  forgetCyclePreview(context)
  return issuePreview(context, { ...issued, plan: next })
}

export function generatePlanFromDraft(
  draft: PlanDraftInput,
  currentCheck: PlanCurrentCheck,
  prescriptionSelection?: unknown,
  detailedSessionTarget?: PlanSessionTarget,
  candidateSessionTargets?: import("./plan-session-target").CandidateSessionTargets,
  predecessor?: import("./plan-beta-store").PlanBetaStateV3,
  confirmedContinuation?: string | null,
  method?: CoachMethod,
  acceptedPriority?: string,
): PlanDraftGeneration {
  const scope = predecessor === undefined ? undefined : captureCoachScope()
  if (scope === null) return { kind: "rejected", code: "COACH_ACCESS_REQUIRED" }
  if (predecessor !== undefined) {
    const current = readPlanBetaStateFromStorage()
    if (current.kind !== "loaded" || !sameStoredContent(current.state, predecessor)) {
      return { kind: "rejected", code: "STALE_BASE" }
    }
  }
  if (predecessor && (!draft || !hasCanonicalJsonTree(draft))) return { kind: "rejected", code: "MALFORMED_INPUT" }
  const athlete = readPlanAthleteState(predecessor)
  const calendar = predecessor && nextFrameWindow(predecessor, athlete.today)
  const startDate = calendar && (draft.personalSchedule?.startDate ?? draft.startDate ?? calendar.earliest)
  if (calendar && (!startDate || !isValidIsoDate(startDate) || startDate < calendar.earliest)) {
    return { kind: "rejected", code: "CYCLE_START_OVERLAP" }
  }
  const result = generatePlanDraftWithContinuity(draft, currentCheck, prescriptionSelection,
    detailedSessionTarget, candidateSessionTargets, loadPreviousContinuity(predecessor), startDate, predecessor,
    predecessor?.periodization ? cycleNumber(predecessor.periodization) + 1 : 1, athlete)
  if (result.kind !== "generated") return result
  if (!athlete.current()) return { kind: "rejected", code: "CYCLE_EVIDENCE_UNAVAILABLE" }
  if (predecessor?.intake.trainingFocus !== result.intake.trainingFocus) {
    const code = archivedFocusReview(result.intake)
    if (code) return { kind: "rejected", code }
  }
  if (predecessor === undefined) {
    if (acceptedPriority !== undefined) return { kind: "rejected", code: "CYCLE_EVIDENCE_CHANGED" }
    if (!method || result.prescriptionBinding.kind === "bound" ||
        (prescriptionSelection && result.prescriptionBinding.code !== "PACE_TARGET_FALLBACK_NO_EXPLICIT_TEMPLATE") ||
        detailedSessionTarget || Object.keys(candidateSessionTargets ?? {}).length ||
        result.intake.selectedDetailedTemplateRef) return result
    const methodPreview = previewCoachMethod(result.generated, result.intake, method)
    return { ...result, methodPreview,
      generated: methodPreview.kind === "ready" ? methodPreview.plan : result.generated }
  }
  const evaluatedAt = athlete.evaluatedAt
  if (!scope || !coachScopeCurrent(scope)) return { kind: "rejected", code: "COACH_ACCESS_REQUIRED" }
  const source = athlete.cycle()
  if (source === null) return { kind: "rejected", code: "CYCLE_EVIDENCE_UNAVAILABLE" }
  const sameRunnerPlan = predecessor.intake.eventDistanceM === result.intake.eventDistanceM &&
    predecessor.intake.trainingFocus === result.intake.trainingFocus &&
    predecessor.intake.experienceBand === result.intake.experienceBand && !calendar?.continuedKey &&
    startDate === calendar?.earliest
  const sameWorkFrame = sameRunnerPlan && !source.timeLimits.length &&
    predecessor.intake.requestedFrameLength === result.intake.requestedFrameLength &&
    result.prescriptionBinding.kind !== "bound" && !detailedSessionTarget && !Object.keys(candidateSessionTargets ?? {}).length
  const generated = sameWorkFrame ? carryMainOrder(result.generated, result.intake, predecessor) : result.generated
  let next = resolveCatalogCycleSuccessor({ generated, predecessor,
    response: source.response, evaluatedAt, nextIntake: result.intake })
  for (const limit of source.timeLimits) {
    if (next.summary.status === "INCOMPATIBLE" && !keepsEasyDays(next.generated, predecessor, limit, result.intake)) {
      return { kind: "rejected", code: "CYCLE_TIME_LIMIT_REVIEW" }
    }
    const limited = keepEditedTimeLimit(next, predecessor, limit)
    if (!limited) return { kind: "rejected", code: "CYCLE_TIME_LIMIT_REVIEW" }
    next = limited
  }
  let summary = next.summary
  if (summary.painReview) return { kind: "blocked", code: "RECENT_JOURNAL_REQUIRES_REVIEW" }
  const assessment = source.response.decision
  if (assessment?.reason === "SOURCE") return { kind: "rejected", code: "CYCLE_EVIDENCE_UNAVAILABLE" }
  if (result.intake.trainingFocus === predecessor.intake.trainingFocus) {
    if (assessment?.reason === "ABOVE_AT_LIMIT") return { kind: "rejected", code: "CYCLE_MAIN_REVIEW" }
    // An additional available day is not consent to restore a longer workout
    // or to add a session after repeated excessive effort.
    const priorDays = predecessor.activePlan.sessions.filter(s => s.role !== "REST")
    const priorMethods = new Set(priorDays.map(s => s.prescription.kind === "RPE_TIME_RANGE"
      ? s.prescription.catalogWorkout?.catalogId : undefined))
    const knownEasyWeek = priorDays.length && !priorMethods.has(undefined) &&
      priorDays.every(s => s.role === "EASY" && s.plannedEnergyIntent === predecessor.intake.trainingFocus)
    const [balanced, conservative] = next.generated.candidates
    if (result.intake.requestedFrameLength === predecessor.intake.requestedFrameLength &&
        predecessor.intake.secondSessionMode === "SINGLE_SESSION_ONLY" &&
        balanced.sessions.filter(s => s.role !== "REST").length > priorDays.length) {
      if (assessment?.reason === "SUPPORT_ABOVE") return { kind: "rejected", code: "CYCLE_FREQUENCY_REVIEW" }
      const familiar = (candidate: PlanCandidate) => candidate.sessions.every(s => s.role === "REST" ||
        (s.prescription.kind === "RPE_TIME_RANGE" && priorMethods.has(s.prescription.catalogWorkout?.catalogId)))
      if (knownEasyWeek && (!familiar(balanced) || !familiar(conservative))) {
        // Keep the existing pair intact. Only B is selectable when A exceeds the new time budget.
        const fits = assessment?.reason === "EASY_WITHIN" && source.response.withinRangeCount === priorDays.length &&
          priorMethods.size === 1 && familiar(balanced) && result.intake.secondSessionMode === "SINGLE_SESSION_ONLY" &&
          scheduleProblem(result.intake, balanced.sessions)?.kind === "TIME" &&
          !scheduleProblem(result.intake, conservative.sessions) && fitsShorterWeek(predecessor, conservative)
        if (!fits) return { kind: "rejected", code: "CYCLE_FREQUENCY_REVIEW" }
      }
    }
    // A different calendar can remove a MAIN or turn it into an easy day. A
    // fresh draw is not evidence that a previously reduced dose can increase.
    const reduced = predecessor.activePlan.sessions.some(s => s.role === "QUALITY"
      && s.prescription.kind === "RPE_TIME_RANGE" && s.prescription.catalogWorkout?.catalogId.endsWith("-LOWER"))
    if ((reduced || assessment?.reason === "REPEATED_ABOVE") &&
        (summary.status === "INCOMPATIBLE" || summary.rows.some(row => !row.applied))) {
      return { kind: "rejected", code: "CYCLE_SCHEDULE_REVIEW" }
    }
  }
  // Never fill an unresolved carry-over with an unrelated freshly generated MAIN.
  const changedEasy = summary.removedEasyDay !== undefined || summary.movedEasyDay !== undefined
  // Rebind the surviving easy days before comparing either the individual
  // ceilings or the total. Dropping one day cannot fund longer runs on others.
  if (!source.timeLimits.length) {
    const retained = retainEasyChoice(next.generated, result.intake, predecessor, summary.status !== "INCOMPATIBLE")
    if (!retained) return { kind: "rejected", code: "CYCLE_SCHEDULE_REVIEW" }
    next = { ...next, generated: retained }
  }
  if (changedEasy && (!summary.rows.length || summary.rows.some(row => !row.applied)
    || !next.generated.candidates.every(candidate => fitsShorterWeek(predecessor, candidate)))) {
    return { kind: "rejected", code: "CYCLE_SCHEDULE_REVIEW" }
  }
  // Preserve the time-adjustment screen for a long option, but never carry
  // sessions to an unavailable date or slot. Selection checks the final total.
  if (summary.appliedCount && next.generated.candidates.some(candidate => {
    const issue = scheduleProblem(result.intake, candidate.sessions)
    return issue?.kind === "DATE" || issue?.kind === "SLOT"
  })) return { kind: "rejected", code: "PERSONAL_SCHEDULE_CONFLICT" }
  if (startDate && !changedEasy && !source.timeLimits.length && predecessor.activePlan.sessions.some(isLongRun)) {
    const dates = athlete.calendar(startDate)
    if (dates.plans && !dates.disputed) next = { ...next, generated: carryLongRun(
      next.generated, result.intake, startDate, predecessor, source.response, dates.earliestLong, athlete.recentLongRuns(startDate)) }
  }
  const loggedDays = source.performedDays?.length ?? (source.partialWeek
    ? source.partialWeek.recorded.length + source.partialWeek.unconfirmed.length : 0)
  const matchedDays = sameWorkFrame && !changedEasy && loggedDays > 0 &&
    summary.status !== "INCOMPATIBLE" && !summary.reviewCount &&
    next.generated.candidates.every(c => {
      const days = c.sessions.filter(s => s.role !== "REST")
      return days.length === loggedDays && days.every(s => predecessor.activePlan.sessions.some(
        prior => prior.day === s.day && prior.slot === s.slot && prior.role === s.role && isLongRun(prior) === isLongRun(s)))
    })
  const performedDays = matchedDays ? source.performedDays : undefined
  const practice = source.workPriority ?? source.priorPractice
  if (practice && sameWorkFrame && !changedEasy) {
    if (source.workPriority) next = selectPriorityWork(next, result.intake, source.workPriority,
      source.context.sourceFingerprint, source.timeOnlyDays ? undefined : performedDays, acceptedPriority)
    next = reviewPriorityMethod(next, result.intake, practice,
      source.context.sourceFingerprint, acceptedPriority, source.timeOnlyDays ? undefined : performedDays)
    summary = next.summary
  }
  if (source.eventOrder && generated !== result.generated && !changedEasy) {
    next = selectPriorityWork(next, result.intake, source.eventOrder,
      source.context.sourceFingerprint, undefined, acceptedPriority)
    summary = next.summary
  }
  const acceptedWorkKey = summary.selectedMethod?.key ?? summary.priority?.acceptedKey ?? summary.restoredOrder
  if (acceptedPriority !== acceptedWorkKey)
    return { kind: "rejected", code: "CYCLE_EVIDENCE_CHANGED" }
  const decision = proposeNextWork(source.response.decision, predecessor, summary, next.generated.candidates[0].sessions, startDate)
  if (!coachScopeCurrent(scope)) return { kind: "rejected", code: "COACH_ACCESS_REQUIRED" }
  if (!startDate || (calendar?.continuedKey && confirmedContinuation !== calendar.continuedKey)) {
    return { kind: "rejected", code: "CYCLE_GAP_REVIEW" }
  }
  const supportOffer = !calendar?.continuedKey && !changedEasy && summary.status !== "INCOMPATIBLE" &&
    !source.timeLimits.length && !summary.reviewCount && reviewSupportDays(predecessor, source.response, next.generated, result.intake)
  // A record-based workout is calculated again, not carried over. What the last one showed still applies to it,
  // but only for the same event and level: the saved plan reads its advice under the same condition.
  const { response } = source
  const adjustments = summary.adjustments ?? (result.intake.trainingFocus === predecessor.intake.trainingFocus
    && result.intake.eventDistanceM === predecessor.activePlan.eventDistanceM
    && result.intake.experienceBand === predecessor.intake.experienceBand
    ? cycleAdjustments(predecessor.activePlan.sessions, response.rows, !response.historyReadIncomplete && !response.rejectedLinkCount && !response.conflictCount)
      .filter(a => next.generated.candidates[0].sessions.some(s => s.role === "QUALITY" && s.plannedEnergyIntent === a.purpose)) : [])
  const upcoming = next.generated.candidates[0].sessions
  const cue = nextPaceCue(adjustments, upcoming), dayChanges = mainDayChanges(predecessor, summary, upcoming, startDate)
  const recovery = upcoming.some(s => s.role === "QUALITY") ? pendingRecovery(predecessor, startDate, source) : undefined
  return { ...result, generated: next.generated, cycleDraft: issuePreview(source.context, {
      plan: next.generated, scope, startDate, intake: intakeKey(result.intake), day: todayISO(evaluatedAt),
      ...(changedEasy ? { shorterThan: predecessor } : {}),
    }),
    cycleSummary: { ...summary, ...(decision ? { decision } : {}), ...(adjustments.length ? { adjustments } : {}),
      ...(acceptedWorkKey && { acceptedWorkKey }),
      ...(cue ? { paceCue: cue } : {}), ...(dayChanges ? { dayChanges } : {}),
      ...(recovery ? { recovery } : {}),
      ...(supportOffer && { supportOffer }),
      ...(matchedDays && source.partialWeek && { partialWeek: source.partialWeek }),
      ...(source.timeOnlyDays && (matchedDays || (source.weekMinutes && sameRunnerPlan)) &&
        { timeOnlyDays: source.timeOnlyDays }),
      ...(source.weekMinutes && sameRunnerPlan && { weekMinutes: source.weekMinutes,
        ...(performedDays && { performedDays }) }) } }
}

export function archivedFocusReview(intake: PlanBetaIntake) {
  const archive = readArchivedOriginalPlans()
  if (archive.kind !== "loaded") return "CYCLE_EVIDENCE_UNAVAILABLE"
  if (!archive.plans.length) return null
  const scope = captureCoachScope()
  if (!scope) return "COACH_ACCESS_REQUIRED"
  const source = retainedLimitSource(archive.plans, intake.trainingFocus)
  if (!source) return null
  const read = loadEntriesForPlanSafety()
  if (read.status !== "complete") return "CYCLE_EVIDENCE_UNAVAILABLE"
  const today = todayISO()
  const blocked = retainedLimitBlocked(source, archive.plans, read.entries.filter(e => e.date <= today))
  if (!coachScopeCurrent(scope)) return "COACH_ACCESS_REQUIRED"
  return blocked ? "CYCLE_MAIN_REVIEW" : null
}

export function replacementReview(before: Extract<PlanBetaState, { version: 3 }>, intake: PlanBetaIntake) {
  if (!intake.startDate || unprotectedTrainingDate(before.intake.personalSchedule, intake.startDate, intake.personalSchedule)) {
    return "PERSONAL_SCHEDULE_CONFLICT"
  }
  if (before.progress.some(p => p.state === "PAIN_CHECKIN")) return "RECENT_JOURNAL_REQUIRES_REVIEW"
  const source = readCatalogCycleDraftSource(before)
  if (source?.response.painReview) return "RECENT_JOURNAL_REQUIRES_REVIEW"
  if (!source || source.response.historyReadIncomplete) return "CYCLE_EVIDENCE_UNAVAILABLE"
  if (before.intake.trainingFocus !== intake.trainingFocus) return archivedFocusReview(intake)
  if (!before.activePlan.sessions.some(s => s.role === "QUALITY" && s.prescription.kind === "RPE_TIME_RANGE"
    && s.prescription.catalogWorkout?.catalogId.endsWith("-LOWER"))) return null
  if (source.response.rejectedLinkCount) return "CYCLE_EVIDENCE_UNAVAILABLE"
  return aboveReducedLimit(before.activePlan.sessions, source.response.rows) ? "CYCLE_MAIN_REVIEW" : null
}

/** An explicit new start. It neither clears the active plan nor continues a completed frame. */
export function generateReplacementPlanFromDraft(
  draft: PlanDraftInput,
  currentCheck: PlanCurrentCheck,
  prescriptionSelection?: unknown,
): PlanDraftGeneration {
  const startDate = draft.startDate
  if (typeof startDate !== "string" || !isValidIsoDate(startDate) || startDate < todayISO()) {
    return { kind: "rejected", code: "INVALID_START_DATE" }
  }
  const scope = captureCoachScope()
  if (!scope) return { kind: "rejected", code: "COACH_ACCESS_REQUIRED" }
  const before = readPlanBetaStateFromStorage()
  if (before.kind !== "loaded" || before.state.version !== 3) return { kind: "rejected", code: "STALE_BASE" }
  const result = generatePlanDraftWithContinuity(draft, currentCheck, prescriptionSelection,
    undefined, undefined, undefined, startDate, before.state)
  if (result.kind !== "generated") return result
  const intake = { ...result.intake, startDate }
  const code = replacementReview(before.state, intake)
  if (!coachScopeCurrent(scope)) return { kind: "rejected", code: "COACH_ACCESS_REQUIRED" }
  if (code === "RECENT_JOURNAL_REQUIRES_REVIEW") return { kind: "blocked", code }
  return code ? { kind: "rejected", code } : { ...result, intake }
}

/** A preview leaves the predecessor active. Its distinct result cannot be
 * mistaken for an already accepted successor by the existing save flow. */
export function generateAdjustedNextFrameFromDraft(input: {
  readonly draft: PlanDraftInput
  readonly currentCheck: PlanCurrentCheck
  readonly expectedPredecessorFingerprint: string
  readonly prescriptionSelection?: unknown
  readonly detailedSessionTarget?: PlanSessionTarget
  readonly candidateSessionTargets?: import("./plan-session-target").CandidateSessionTargets
}, retained: readonly RetainedAdjustedPlanEvidence[] = RETAINED_ADJUSTED_PLAN_EVIDENCE) {
  const reject = (code: string) => ({ kind: "rejected" as const, code })
  try {
    if (!hasCanonicalJsonTree(input) || !Reflect.ownKeys(input).every(key => typeof key === "string" &&
      ["draft", "currentCheck", "expectedPredecessorFingerprint", "prescriptionSelection", "detailedSessionTarget", "candidateSessionTargets"].includes(key))) {
      return reject("MALFORMED_INPUT")
    }
    const account = localAccountScopeSnapshot()
    const previous = readPlanBetaStateFromStorage(retained)
    if (previous.kind !== "adjusted_loaded") return reject("ADJUSTED_PREDECESSOR_UNAVAILABLE")
    const evaluatedAt = new Date()
    const nextStartDate = input.draft.startDate ?? todayISO(evaluatedAt)
    const prepared = prepareAdjustedNextFrame({ previous: previous.state,
      expectedFingerprint: input.expectedPredecessorFingerprint, nextStartDate,
      currentCheck: input.currentCheck }, retained, evaluatedAt)
    if (prepared.kind !== "prepared") return prepared
    const athlete = readPlanAthleteState(previous.state, evaluatedAt, { version: 4, retained })
    const draft = generatePlanDraftWithContinuity({ ...input.draft, startDate: nextStartDate },
      input.currentCheck, input.prescriptionSelection, input.detailedSessionTarget,
      input.candidateSessionTargets, prepared.context.continuity, nextStartDate, undefined,
      cycleNumber(prepared.context.periodization), athlete)
    if (draft.kind !== "generated") return draft
    if (draft.intake.eventDistanceM !== previous.state.selection.activePlan.eventDistanceM) return reject("SUCCESSOR_EVENT_CHANGED")
    const current = readPlanBetaStateFromStorage(retained)
    if (!localAccountScopeIsCurrent(account) || current.kind !== "adjusted_loaded"
      || current.state.contentFingerprint !== previous.state.contentFingerprint) return reject("STALE_BASE")
    const source = athlete.cycle()
    const journal = athlete.journal()
    if (!source || journal.status !== "complete") return reject("CYCLE_EVIDENCE_UNAVAILABLE")
    const detailedContinuity = draft.generated.candidates.map(candidate => prepareAdjustedCycleSuccessor({
      previous: previous.state, evidence: { version: 4, retained }, candidate, nextStartDate,
      currentCheck: input.currentCheck, expectedPredecessorFingerprint: previous.state.contentFingerprint,
      entries: journal.entries, evaluatedAt }))
    if (detailedContinuity.some(p => p.kind !== "prepared")) return reject("INCOMPATIBLE_ADJUSTED_SUCCESSOR_SCOPE")
    return { kind: "adjusted_next_frame_draft" as const,
      draft: { ...draft, intake: { ...draft.intake, startDate: nextStartDate } }, continuity: prepared.context,
      cycleDraft: source.context, cycleResponse: source.response, detailedContinuity,
      requiredNextGate: "REVIEWED_SUCCESSOR_TRANSACTION" as const }
  } catch { return reject("INVALID_CONTINUITY_INPUT") }
}

/** V3 history feeds the same generator, but cannot enter the legacy successor writer. */
export function generateAdjustedNextFrameV3FromDraft(input: Parameters<typeof generateAdjustedNextFrameFromDraft>[0],
  retained: readonly RetainedAdjustedPlanEvidenceV3[] = RETAINED_ADJUSTED_PLAN_EVIDENCE_V3) {
  const reject = (code: string) => ({ kind: "rejected" as const, code })
  try {
    if (!hasCanonicalJsonTree(input) || !Reflect.ownKeys(input).every(key => typeof key === "string" &&
      ["draft", "currentCheck", "expectedPredecessorFingerprint", "prescriptionSelection", "detailedSessionTarget", "candidateSessionTargets"].includes(key))) {
      return reject("MALFORMED_INPUT")
    }
    const account = localAccountScopeSnapshot(), previous = readPlanBetaStateFromStorage([], retained)
    if (previous.kind !== "adjusted_v3_loaded") return reject("ADJUSTED_PREDECESSOR_UNAVAILABLE")
    const at = new Date(), nextStartDate = input.draft.startDate ?? todayISO(at)
    const prepared = prepareAdjustedNextFrameV3({ previous: previous.state,
      expectedFingerprint: input.expectedPredecessorFingerprint, nextStartDate,
      currentCheck: input.currentCheck }, retained, at)
    if (prepared.kind !== "prepared") return prepared
    const athlete = readPlanAthleteState(previous.state, at, { version: 5, retained })
    const draft = generatePlanDraftWithContinuity({ ...input.draft, startDate: nextStartDate },
      input.currentCheck, input.prescriptionSelection, input.detailedSessionTarget,
      input.candidateSessionTargets, prepared.context.continuity, nextStartDate, undefined,
      cycleNumber(prepared.context.periodization), athlete)
    if (draft.kind !== "generated") return draft
    if (draft.intake.eventDistanceM !== previous.state.selection.activePlan.eventDistanceM) return reject("SUCCESSOR_EVENT_CHANGED")
    const current = readPlanBetaStateFromStorage([], retained)
    if (!localAccountScopeIsCurrent(account) || current.kind !== "adjusted_v3_loaded"
      || current.state.contentFingerprint !== previous.state.contentFingerprint) return reject("STALE_BASE")
    const source = athlete.cycle()
    const journal = athlete.journal()
    if (!source || journal.status !== "complete") return reject("CYCLE_EVIDENCE_UNAVAILABLE")
    const detailedContinuity = draft.generated.candidates.map(candidate => prepareAdjustedCycleSuccessor({
      previous: previous.state, evidence: { version: 5, retained }, candidate, nextStartDate,
      currentCheck: input.currentCheck, expectedPredecessorFingerprint: previous.state.contentFingerprint,
      entries: journal.entries, evaluatedAt: at }))
    if (detailedContinuity.some(p => p.kind !== "prepared")) return reject("INCOMPATIBLE_ADJUSTED_SUCCESSOR_SCOPE")
    return { kind: "adjusted_next_frame_v3_draft" as const,
      draft: { ...draft, intake: { ...draft.intake, startDate: nextStartDate } }, continuity: prepared.context,
      cycleDraft: source.context, cycleResponse: source.response, detailedContinuity,
      requiredNextGate: "REVIEWED_SUCCESSOR_V3_TRANSACTION" as const }
  } catch { return reject("INVALID_CONTINUITY_INPUT") }
}

export function generateMultiAdjustedNextFrameV3FromDraft(input: Parameters<typeof generateAdjustedNextFrameFromDraft>[0],
  retained: readonly RetainedMultiAdjustedEvidenceV3[] = RETAINED_MULTI_ADJUSTED_EVIDENCE_V3) {
  const reject = (code: string) => ({ kind: "rejected" as const, code })
  try {
    if (!hasCanonicalJsonTree(input) || !Reflect.ownKeys(input).every(key => typeof key === "string" &&
      ["draft", "currentCheck", "expectedPredecessorFingerprint", "prescriptionSelection", "detailedSessionTarget", "candidateSessionTargets"].includes(key))) return reject("MALFORMED_INPUT")
    const account = localAccountScopeSnapshot(), previous = readPlanBetaStateFromStorage([], [], retained)
    if (previous.kind !== "multi_adjusted_v3_loaded") return reject("ADJUSTED_PREDECESSOR_UNAVAILABLE")
    const at = new Date(), nextStartDate = input.draft.startDate ?? todayISO(at)
    const prepared = prepareMultiAdjustedNextFrameV3({ previous: previous.state,
      expectedFingerprint: input.expectedPredecessorFingerprint, nextStartDate,
      currentCheck: input.currentCheck }, retained, at)
    if (prepared.kind !== "prepared") return prepared
    const athlete = readPlanAthleteState(previous.state, at, { version: 6, retained })
    const draft = generatePlanDraftWithContinuity({ ...input.draft, startDate: nextStartDate },
      input.currentCheck, input.prescriptionSelection, input.detailedSessionTarget,
      input.candidateSessionTargets, prepared.context.continuity, nextStartDate, undefined,
      cycleNumber(prepared.context.periodization), athlete)
    if (draft.kind !== "generated") return draft
    if (draft.intake.eventDistanceM !== previous.state.selection.activePlan.eventDistanceM) return reject("SUCCESSOR_EVENT_CHANGED")
    const current = readPlanBetaStateFromStorage([], [], retained)
    if (!localAccountScopeIsCurrent(account) || current.kind !== "multi_adjusted_v3_loaded"
      || current.state.contentFingerprint !== previous.state.contentFingerprint) return reject("STALE_BASE")
    const source = athlete.cycle()
    const journal = athlete.journal()
    if (!source || journal.status !== "complete") return reject("CYCLE_EVIDENCE_UNAVAILABLE")
    const detailedContinuity = draft.generated.candidates.map(candidate => prepareAdjustedCycleSuccessor({
      previous: previous.state, evidence: { version: 6, retained }, candidate, nextStartDate,
      currentCheck: input.currentCheck, expectedPredecessorFingerprint: previous.state.contentFingerprint,
      entries: journal.entries, evaluatedAt: at }))
    if (detailedContinuity.some(p => p.kind !== "prepared")) return reject("INCOMPATIBLE_ADJUSTED_SUCCESSOR_SCOPE")
    return { kind: "multi_adjusted_next_frame_v3_draft" as const,
      draft: { ...draft, intake: { ...draft.intake, startDate: nextStartDate } }, continuity: prepared.context,
      cycleDraft: source.context, cycleResponse: source.response, detailedContinuity,
      requiredNextGate: "REVIEWED_MULTI_SUCCESSOR_V3_TRANSACTION" as const }
  } catch { return reject("INVALID_CONTINUITY_INPUT") }
}

function generatePlanDraftWithContinuity(
  draft: PlanDraftInput,
  currentCheck: PlanCurrentCheck,
  prescriptionSelection: unknown,
  detailedSessionTarget: PlanSessionTarget | undefined,
  candidateSessionTargets: import("./plan-session-target").CandidateSessionTargets | undefined,
  continuity: PlanContinuityInput | undefined,
  formationStartDate?: string,
  previous?: import("./plan-beta-store").PlanBetaStateV3,
  cycle = 1,
  athlete = readPlanAthleteState(previous),
): PlanDraftGeneration {
  if (!hasCanonicalJsonTree(draft)
      || !Reflect.ownKeys(draft).every((key) => typeof key === "string" && PLAN_DRAFT_KEYS.has(key))) {
    return { kind: "rejected", code: "MALFORMED_INPUT" }
  }
  const normalizedTemplateRef = normalizeDraftTemplateRef(draft.selectedDetailedTemplateRef)
  if (normalizedTemplateRef.kind === "malformed") {
    return { kind: "rejected", code: "MINIMUM_PROFILE_INCOMPLETE" }
  }
  const evaluatedAt = athlete.evaluatedAt
  const intake = completeIntake({
    ...draft,
    selectedDetailedTemplateRef: normalizedTemplateRef.value,
  })
  if (intake === null || (intake.firstQualityOnly && (draft.targetRaceDate !== undefined
    || normalizedTemplateRef.kind === "incomplete" || prescriptionSelection != null
    || detailedSessionTarget != null || Object.keys(candidateSessionTargets ?? {}).length > 0))) {
    return { kind: "rejected", code: "MINIMUM_PROFILE_INCOMPLETE" }
  }
  const safety = evaluateAthleteSafety(currentCheck, evaluatedAt, athlete.journal)
  if (safety.kind === "blocked") return safety.code === "CYCLE_EVIDENCE_UNAVAILABLE"
    ? { kind: "rejected", code: safety.code } : { kind: "blocked", code: safety.code }
  const safetyGate = safety.gate
  const authority = resolveDetailedPrescriptionRuntimeAuthority({
    selectedTemplateRef: intake.selectedDetailedTemplateRef,
    targetEventDistanceM: intake.eventDistanceM,
    selectedEnergyIntent: intake.trainingFocus,
    evaluatedAt: evaluatedAt.toISOString(),
  })
  const authorityFallback = intake.selectedDetailedTemplateRef !== null
    && authority.kind === "fallback"
  const effectiveIntake = authorityFallback
    ? { ...intake, selectedDetailedTemplateRef: null }
    : intake
  if (intake.personalSchedule && formationStartDate && intake.personalSchedule.startDate !== formationStartDate) {
    return { kind: "rejected", code: "PERSONAL_SCHEDULE_CONFLICT" }
  }
  const planStart = formationStartDate ?? intake.personalSchedule?.startDate ?? intake.startDate ?? todayISO(evaluatedAt)
  const availability = availabilityFor(effectiveIntake)
  const calendar = athlete.calendar(planStart)
  const needsMain = effectiveIntake.trainingFocus !== "BASE_INTENT" && effectiveIntake.trainingFocus !== "RECOVERY_INTENT"
  if (needsMain && calendar.disputed) return { kind: "rejected", code: "CYCLE_EXECUTION_CONFLICT" }
  const earliest = needsMain && calendar.earliestMain > 1 ? calendar.earliestMain : undefined
  if (earliest && !availability.availableTrainingDays.some(day => day >= earliest)) {
    return { kind: "rejected", code: "CYCLE_SCHEDULE_REVIEW" }
  }
  // A saved first-only choice is checked against its own dates alone, so its day cannot move.
  const onlyDay = effectiveIntake.firstQualityOnly && firstQualityOption(effectiveIntake)?.[0]
  if (earliest && onlyDay && onlyDay < earliest) return { kind: "rejected", code: "CYCLE_SCHEDULE_REVIEW" }
  let thirdMain = thirdMainFor(effectiveIntake, planStart, previous, calendar, athlete)
  const athleteEvidence = summarizeAthleteEvidence(safety.journalSource, evaluatedAt)
  const request = {
    kind: "PLAN_BETA_GENERATION_REQUEST",
    safetyGate,
    profile: {
      eventGroup: effectiveIntake.eventGroup,
      eventDistanceM: effectiveIntake.eventDistanceM,
      experienceBand: effectiveIntake.experienceBand,
      ...availability,
      ...(earliest === undefined || effectiveIntake.firstQualityOnly ? {} : { earliestMainDay: earliest }),
      ...(thirdMain === "THREE" ? { thirdMainDay: true as const } : {}),
      secondSessionMode: effectiveIntake.secondSessionMode,
      trainingTimePreference: effectiveIntake.trainingTimePreference,
    },
    formation: createPlanFormation(
      planStart,
      availability.availableTrainingDays,
      effectiveIntake.experienceBand,
    ),
    requestedFrameLength: effectiveIntake.requestedFrameLength,
    selectedEnergyIntent: effectiveIntake.trainingFocus,
    selectedDetailedTemplateRef: effectiveIntake.selectedDetailedTemplateRef,
    ...(draft.targetRaceDate === undefined ? {} : { targetRaceDate: draft.targetRaceDate }),
    journalSource: safety.journalSource,
    selectionAuthority: "SELF",
    continuity,
  } as const
  const drawn = generatePlanCandidates(request)
  const result = drawn.kind === "generated" && effectiveIntake.eventMix ? { ...drawn, candidates: [
    { ...drawn.candidates[0], sessions: withSecondMain(drawn.candidates[0].sessions, effectiveIntake) },
    { ...drawn.candidates[1], sessions: withSecondMain(drawn.candidates[1].sessions, effectiveIntake) },
  ] as const } : drawn

  switch (result.kind) {
    case "generated":
      {
        const binding = normalizedTemplateRef.kind === "incomplete"
          ? {
              kind: "fallback" as const,
              code: "PACE_TARGET_FALLBACK_INCOMPLETE_TEMPLATE_REF" as const,
              generated: result,
            }
          : authorityFallback
          ? {
              kind: "fallback" as const,
              code: "PACE_TARGET_FALLBACK_AUTHORITY_OR_COMPONENT" as const,
              generated: result,
            }
          : bindDetailedPrescriptionCandidates(
              result,
              effectiveIntake,
              safetyGate,
              prescriptionSelection,
              evaluatedAt,
              detailedSessionTarget,
              candidateSessionTargets,
            )
      const sourceCandidates = binding.generated.candidates
      const schedule = intake.personalSchedule
      const firstDayLimits = schedule && !continuity && !formationStartDate && !schedule.otherTrainingDates
        && !intake.firstQualityOnly && intake.secondSessionMode === "SINGLE_SESSION_ONLY"
        && !intake.selectedDetailedTemplateRef && (!prescriptionSelection ||
          binding.code === "PACE_TARGET_FALLBACK_NO_EXPLICIT_TEMPLATE") && !detailedSessionTarget
        && Object.keys(candidateSessionTargets ?? {}).length === 0
        ? new Map(scheduleDayNumbers(schedule).flatMap((day, index) => {
          const minutes = schedule.days[index]?.maxMinutes
          return minutes === undefined ? [] : [[day, minutes * 60] as const]
        })) : undefined
      let bound = sourceCandidates.map(candidate => ({ ...candidate,
        sessions: bindDefaultCatalogSessions(candidate.sessions, effectiveIntake.eventDistanceM, effectiveIntake.experienceBand, cycle, firstDayLimits),
      }))
      if (intake.firstQualityOnly) {
        // Compare against the exact original pair, not another runner or a fixed time limit.
        const { firstQualityOnly: _choice, ...profile } = request.profile
        const original = generatePlanCandidates({ ...request, profile })
        if (original.kind !== "generated") return { kind: "rejected", code: "PERSONAL_SCHEDULE_CONFLICT" }
        const limited = bound.map((candidate, index) =>
          limitReplacementRun(candidate, original.candidates[index]!, intake, cycle))
        if (!limited[0] || !limited[1]) return { kind: "rejected", code: "PERSONAL_SCHEDULE_CONFLICT" }
        bound = [limited[0], limited[1]]
      }
      if (schedule?.otherTrainingDates) bound = bound.map(candidate => withReservedDates(candidate, schedule))
      const candidates = rebindCandidatePairIdentity([bound[0]!, bound[1]!])
      if (thirdMain === "THREE" && candidates[0].sessions.filter(s => s.role === "QUALITY").length < 3) thirdMain = "NO_ROOM"
      return {
        kind: "generated",
        generated: { ...binding.generated, candidates, pairId: candidates[0].pairId },
        prescriptionBinding: { kind: binding.kind, code: binding.code },
        gate: safetyGate,
        // The preview can fall back, but the athlete's requested method must remain
        // visible and require an explicit switch before an RPE-only plan is saved.
        intake,
        athleteEvidence,
        ...(thirdMain ? { thirdMain } : {}),
      }
      }
    case "needs_review_with_reason":
      return { kind: "rejected", code: "FORMATION_REVIEW_REQUIRED" }
    case "preview_only":
      if (!raceDatePersistenceIsDisabled()) {
        return { kind: "rejected", code: "RACE_DATE_AUTHORITY_NOT_IMPLEMENTED" }
      }
      return {
        kind: "preview_only",
        code: result.code,
        racePlacement: result.racePlacement,
        preview: result.preview,
        candidates: result.candidates,
      }
    case "blocked":
    case "rejected":
      return { kind: "rejected", code: result.code }
    default:
      return assertNever(result)
  }
}

type PlanReviewHint =
  | { readonly kind: "current" }
  | { readonly kind: "uncertain" }
  | { readonly kind: "journal"; readonly date: string; readonly item: "body" | "memo" }

// The blocked screen discards the answer. Never reconstruct it from a missing journal hint.
export function readPlanReviewHint(
  currentCheck: PlanCurrentCheck | null,
  evaluatedAt: Date = new Date(),
): PlanReviewHint | null {
  if (currentCheck !== null && !isCurrentCheck(currentCheck)) return { kind: "current" }
  const journal = loadEntriesForPlanSafety()
  if (journal.status === "uncertain") return { kind: "uncertain" }
  const hint = recentJournalReview(journal.entries, evaluatedAt)
  if (hint?.kind === "uncertain") return hint
  if (hint) return isValidIsoDate(hint.date) ? hint : { kind: "uncertain" }
  return currentCheck !== null && currentCheckGate(currentCheck).kind === "blocked"
    ? { kind: "current" } : null
}

function isCurrentCheck(value: unknown): value is PlanCurrentCheck {
  return value === "NO_KNOWN_RISK" || value === "REVIEW_REQUIRED"
}

export function evaluatePlanSafety(
  currentCheck: PlanCurrentCheck,
  evaluatedAt: Date = new Date(),
  /** Told when this very read failed. Reading again to find out why could give a different answer. */
  onJournalUnread?: () => void,
): PlanSafetyEvaluation {
  return evaluateAthleteSafety(currentCheck, evaluatedAt, loadEntriesForPlanSafety, onJournalUnread)
}

function evaluateAthleteSafety(currentCheck: PlanCurrentCheck, evaluatedAt: Date,
  readJournal: typeof loadEntriesForPlanSafety, onJournalUnread?: () => void): PlanSafetyEvaluation {
  if (!isCurrentCheck(currentCheck)) {
    return { kind: "blocked", code: "CURRENT_CHECK_REQUIRES_REVIEW" }
  }
  const journal = readJournal()
  const review = journal.status === "complete" ? recentJournalReview(journal.entries, evaluatedAt) : null
  if (journal.status === "uncertain") onJournalUnread?.()
  if (review?.kind === "uncertain") return { kind: "blocked", code: "CYCLE_EVIDENCE_UNAVAILABLE" }
  if (journal.status === "uncertain" || review !== null) {
    return { kind: "blocked", code: "RECENT_JOURNAL_REQUIRES_REVIEW" }
  }

  const gate = currentCheckGate(currentCheck)
  return gate.kind === "blocked"
    ? { kind: "blocked", code: "CURRENT_CHECK_REQUIRES_REVIEW" }
    : {
        kind: "passed",
        gate,
        journalSource: structuredJournalSource(journal.entries, evaluatedAt),
      }
}

export function selectPlanForActivation(
  candidateId: string,
  generated: PlanGenerationSuccess,
  gate: SafetyGateDecision,
  intake: PlanBetaIntake,
  athleteEvidence: PlanAthleteEvidence = {
    storedRecordCount: 0,
    goalRecordCount: 0,
    recentJournalSessionCount: 0,
  },
  evaluatedAt: Date = new Date(),
): PlanSelection {
  const result = selectPlanCandidate({
    kind: "PLAN_BETA_SELECTION_REQUEST",
    generatedPlan: generated,
    selectedCandidateId: candidateId,
    actor: "SELF",
    safetyGate: gate,
  })
  if (result.kind !== "selected") {
    return { kind: "rejected", code: result.code }
  }

  const canonicalCandidate = generated.candidates.find(
    (candidate) => candidate.candidateId === result.activePlan.candidateId,
  )
  if (canonicalCandidate === undefined) {
    return { kind: "rejected", code: "CANDIDATE_NOT_FOUND" }
  }
  if (thirdMainNeedsReview(intake, canonicalCandidate.sessions, intake.startDate ?? todayISO(evaluatedAt))) {
    return { kind: "rejected", code: "THIRD_MAIN_REVIEW" }
  }
  if (!respectsWeekLimit(generated, undefined, canonicalCandidate) || (intake.personalSchedule && !planIntakeSchema.safeParse(intake).success)
    || !reservedDatesMatch(canonicalCandidate.candidateId, intake.personalSchedule)
    || firstQualityOnlyId(canonicalCandidate.candidateId) !== (intake.firstQualityOnly === true)
    || (intake.firstQualityOnly && (!planIntakeSchema.safeParse(intake).success
      || !qualityChoiceMatches(intake, canonicalCandidate.sessions)))) {
    return { kind: "rejected", code: "PERSONAL_SCHEDULE_CONFLICT" }
  }
  if (intake.personalSchedule && (intake.startDate !== intake.personalSchedule.startDate
    || scheduleProblem(intake, canonicalCandidate.sessions))) {
    return { kind: "rejected", code: "PERSONAL_SCHEDULE_CONFLICT" }
  }
  if (unresolvedPlanMains(canonicalCandidate.sessions).length > 0) {
    return { kind: "rejected", code: "MAIN_CONFIGURATION_REQUIRED" }
  }
  if (intake.startDate && isValidIsoDate(intake.startDate) &&
    canonicalCandidate.sessions.some(s => s.role === "QUALITY" || isLongRun(s))) {
    const calendar = loadTrainingCalendar(intake.startDate)
    if (calendar.disputed) return { kind: "rejected", code: "CYCLE_EXECUTION_CONFLICT" }
    const sessions = canonicalCandidate.sessions
    const runs = sessions.filter(isLongRun)
    if (runs.length && !calendar.plans) return { kind: "rejected", code: "CYCLE_EVIDENCE_UNAVAILABLE" }
    if (sessions.some(s => s.role === "QUALITY" && s.day < calendar.earliestMain) ||
      runs.length > 1 || runs.some(s => !longRunDays(sessions, intake.requestedFrameLength, calendar.earliestLong).includes(s.day))) {
      return { kind: "rejected", code: "CYCLE_SCHEDULE_REVIEW" }
    }
  }
  const detailedReferences = canonicalCandidate.sessions.flatMap(session => session.prescription.kind === "PACE_TARGET"
    ? [{
        templateId: session.prescription.templateId,
        version: session.prescription.templateVersion,
        fingerprint: session.prescription.templateContentFingerprint,
      }]
    : [])
  const authorityReferences = detailedReferences.length === 0 && canonicalCandidate.selectedDetailedTemplateRef !== null
    ? [canonicalCandidate.selectedDetailedTemplateRef]
    : detailedReferences
  for (const selectedTemplateRef of authorityReferences) {
    const authority = resolveDetailedPrescriptionRuntimeAuthority({
      selectedTemplateRef,
      targetEventDistanceM: canonicalCandidate.eventDistanceM,
      selectedEnergyIntent: canonicalCandidate.selectedEnergyIntent,
      evaluatedAt: evaluatedAt.toISOString(),
    })
    if (authority.kind !== "authorized") {
      return { kind: "rejected", code: "DETAILED_TEMPLATE_AUTHORITY_UNAVAILABLE" }
    }
  }

  const generatedAt = evaluatedAt.toISOString()
  const periodization = createInitialPeriodizationContext(
    result.activePlan.candidateId,
    generatedAt,
  )
  if (periodization === null) {
    return { kind: "rejected", code: "INVALID_SELECTION_REQUEST" }
  }

  return {
    kind: "selected",
    state: {
      version: 3,
      intake,
      activePlan: result.activePlan,
      progress: [],
      generatedAt,
      periodization,
      athleteEvidence,
      explanationReceipt: createExplanationReceipt(result.activePlan, generatedAt),
    },
  }
}

function completeIntake(
  draft: Partial<PlanBetaIntake>,
): PlanBetaIntake | null {
  const {
    eventGroup,
    eventDistanceM,
    competitionDivision,
    experienceBand,
    availableDayCount,
    requestedFrameLength,
    trainingFocus,
    secondSessionMode,
    trainingTimePreference,
    selectedDetailedTemplateRef,
  } = draft
  if (
    eventGroup === undefined
    || eventDistanceM === undefined
    || experienceBand === undefined
    || availableDayCount === undefined
    || requestedFrameLength === undefined
    || trainingFocus === undefined
    || secondSessionMode === undefined
    || trainingTimePreference === undefined
  ) {
    return null
  }
  const normalizedCompetitionDivision = competitionDivision ?? divisionForGoal(eventGroup)
  if (normalizedCompetitionDivision === undefined) return null
  const parsed = planIntakeSchema.safeParse({
    eventGroup,
    eventDistanceM,
    competitionDivision: normalizedCompetitionDivision,
    experienceBand,
    availableDayCount,
    requestedFrameLength,
    trainingFocus,
    secondSessionMode,
    trainingTimePreference,
    selectedDetailedTemplateRef: selectedDetailedTemplateRef ?? null,
    ...(Object.hasOwn(draft, "firstQualityOnly") ? { firstQualityOnly: draft.firstQualityOnly } : {}),
    ...(draft.recentTraining === undefined ? {} : { recentTraining: draft.recentTraining }),
    ...(draft.personalSchedule === undefined ? {} : {
      personalSchedule: draft.personalSchedule,
      startDate: draft.startDate ?? draft.personalSchedule?.startDate,
    }),
  })
  if (!parsed.success) return null
  // A changed calendar can make the choice impossible. It lapses; the plan does not.
  // The same goes for a changed event, purpose or method.
  const third = draft.thirdMainDay === true && thirdMainAllowed(parsed.data)
  const mix = draft.eventMix === true && eventMixAllowed(parsed.data)
  return third || mix ? planIntakeSchema.parse({ ...parsed.data, ...(third && { thirdMainDay: true }), ...(mix && { eventMix: true }) }) : parsed.data
}

function normalizeDraftTemplateRef(value: unknown):
  | { readonly kind: "complete"; readonly value: PlanBetaIntake["selectedDetailedTemplateRef"] }
  | { readonly kind: "incomplete"; readonly value: null }
  | { readonly kind: "malformed" } {
  if (value === undefined || value === null) return { kind: "complete", value: null }
  if (typeof value !== "object" || Array.isArray(value)) return { kind: "malformed" }
  const keys = Reflect.ownKeys(value)
  const allowedKeys = new Set(["templateId", "version", "fingerprint"])
  if (!keys.every((key) => typeof key === "string" && allowedKeys.has(key))) {
    return { kind: "malformed" }
  }
  if (keys.length < allowedKeys.size) return { kind: "incomplete", value: null }
  const parsed = detailedTemplateRefSchema.safeParse(value)
  return parsed.success
    ? { kind: "complete", value: parsed.data }
    : { kind: "malformed" }
}

function raceDatePersistenceIsDisabled(): boolean {
  return raceDateRetentionAuthority.schemaVersion === 1
    && raceDateRetentionAuthority.kind === "TRAINORACLE_RACE_DATE_RETENTION_AUTHORITY"
    && raceDateRetentionAuthority.status === "NOT_AUTHORIZED"
    && raceDateRetentionAuthority.policy === "RACE_DATE_PERSISTENCE_DISABLED_UNTIL_GOVERNANCE_RECEIPT"
    && raceDateRetentionAuthority.receipt === null
}

function currentCheckGate(currentCheck: PlanCurrentCheck): SafetyGateDecision {
  try {
    const d9 = evaluateD9ColloquialLayer(CURRENT_CHECK_TEXT[currentCheck])
    return decideSafetyGate(mapD9ResultToRveSignal(d9))
  } catch {
    return decideSafetyGate(createEvaluatorFailureSignal("exception"))
  }
}

export function recentJournalReview(
  entries: readonly JournalEntry[],
  evaluatedAt: Date,
): Extract<PlanReviewHint, { kind: "journal" | "uncertain" }> | null {
  return recentReviewSignal(entries, todayISO(evaluatedAt), () => {
    const scope = captureCoachScope()
    if (!scope) return null
    const archive = readArchivedOriginalPlans()
    return archive.kind === "loaded" && coachScopeCurrent(scope) ? archive : null
  })
}

function structuredJournalSource(
  entries: readonly JournalEntry[],
  evaluatedAt: Date,
): JournalSource {
  const today = todayISO(evaluatedAt)
  const from = isoShift(today, -13)
  const sessions = entries.filter(
    (entry): entry is PostSessionEntry =>
      entry.kind === "post-session"
      && entry.activityOutcome !== "RESTED"
      && entry.activityOutcome !== "SKIPPED"
      && isValidIsoDate(entry.date)
      && entry.date >= from
      && entry.date <= today,
  )
  if (sessions.length < 2) return { kind: "NO_USABLE_JOURNAL" } as const

  return {
    kind: "RECENT_JOURNAL_CONTEXT",
    eligibleSessionCount: sessions.length,
  } as const
}

function summarizeAthleteEvidence(
  journalSource: JournalSource,
  evaluatedAt: Date,
): PlanAthleteEvidence {
  const records = loadAthleteRecords(evaluatedAt)
  return {
    storedRecordCount: records.length,
    goalRecordCount: records.filter((record) => record.purpose === "RACE_GOAL").length,
    recentJournalSessionCount: journalSource.kind === "RECENT_JOURNAL_CONTEXT"
      ? journalSource.eligibleSessionCount
      : 0,
  }
}
