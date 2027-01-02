import React from "react"
import { unresolvedPlanMains } from "../../domain/plan-main-readiness"
import { formatPaceSeconds } from "@impl/prescription/record-pace"
import { resolveCatalogBinding } from "@impl/prescription/catalog-session-binding"
import { InitialRecordPaceOffer } from "./InitialRecordPaceOffer"
import { ArrowLeft, CalendarDays, BookOpen, Check, Gauge, SlidersHorizontal, ShieldCheck, Target, X } from "lucide-react"
import type {
  PlanGenerationSuccess,
} from "@impl/plan-generator/types"
import { TermHelp } from "../../components/TermHelp"
import { isValidIsoDate, isoShift } from "../../domain/dates"
import { todayISO } from "../../domain/journal-store"
import { useLocalToday } from "../../hooks/useLocalToday"
import type { PlanBetaIntake } from "../../domain/plan-beta-store"
import type { PlanAthleteEvidence } from "../../domain/plan-beta-flow"
import type { AthleteRecord } from "../../domain/athlete-records"
import type { CandidatePrescriptionBinding } from "../../domain/plan-candidate-prescription"
import { deriveRecordCurrentness } from "../../domain/pace-target-evidence"
import { DIVISION_LABELS } from "./plan-intake-meta"
import { CandidateSection } from "./CandidateSection"
import { PlanStrip, longestSession } from "../../components/WorkoutPicture"
import { courseDateLabel, planCourseDays } from "./PlanCourseMap"
import { PlanSchedulePreview } from "./PlanSchedulePreview"
import type { CandidateSelection } from "./plan-selection"
import { PaceEvidenceFlow } from "./PaceEvidenceFlow"
import { RecordQuestion } from "./RecordQuestion"
import { RacePlacementNotice } from "./RacePlacementNotice"
import { comparePlanMainWork } from "../../domain/plan-main-comparison"
import { MainWorkComparison } from "./MainWorkComparison"
import { PlanMethodPicker } from "./PlanMethodPicker"
import { PlanRefinePanel } from "./PlanRefinePanel"
import type { IntakeStep } from "./PlanIntake"
import { resolveDetailedPlanTemplateOptions } from "./plan-template-options"
import { listDetailedSessionTargets, type PlanSessionTarget, type CandidateSessionTargets } from "../../domain/plan-session-target"
import { PlanSessionTargetPicker } from "./PlanSessionTargetPicker"
import type { RepeatPreference } from "@impl/prescription/method-recommendation"
import { InstantPlanRecommendationView } from "../../components/instant-plan/InstantPlanRecommendationView"
import type { InstantPlanEntry } from "../../domain/instant-plan-contract"
import { formatRecordTime } from "../../domain/athlete-record-display"
import { defaultInstantCandidate, projectInstantRecommendation } from "./instant-plan-projection"
import { useActiveContentScroll } from "../../hooks/useActiveContentScroll"
import { sameDetailedTemplateReference } from "../../domain/plan-method-selection"
import { CatalogWorkoutPicker } from "./CatalogWorkoutPicker"
import { findCatalogConditionReview, type CatalogConditionRequest } from "../../domain/catalog-condition-review"
import { localAccountScopeIsCurrent, localAccountScopeSnapshot } from "../../domain/account/local-account-scope"
import { catalogScheduleConditions } from "../../domain/catalog-schedule-conditions"
import { describeProposal, explainScheduleProblem, reviewPlanFit } from "../../domain/coach-plan-fit"
import type { ScheduleProblem } from "../../domain/plan-schedule"
import { CatalogScheduleReview } from "./CatalogScheduleReview"
import { CatalogCycleSummary } from "./CatalogCycleSummary"
import { RecoveryQuestion } from "./RecoveryQuestion"
import { AlternativeReview, CoachMethodChoice, type CoachChoice } from "./CoachMethodChoice"
import { PlanLoadChoice, type MainCountChoice } from "./PlanLoadChoice"
import { WeeklyLoadChoice, type WeekRequest } from "./WeeklyLoadChoice"
import { secondOnly } from "../../domain/plan-week-limit"
import { ChoosePractice, CycleAllocation, EventOrderChoice, PriorityChoice } from "./CycleAllocation"
import { SteadyRunDay } from "./SteadyRunDay"
import { longRunStopFor, type LongRunHistory } from "../../domain/long-run-history"
import { addLongRun, longRunChoices, withoutLongRun } from "../../domain/long-run-plan"
import { isLongRun } from "../../domain/long-run"
import { thirdMainNeedsReview, type ThirdMainDecision } from "../../domain/third-main"
import { CoachSessionBrief, firstBriefSession } from "./CoachSessionBrief"
import { easyDayChanges, previewShorterEasyDays } from "../../domain/coach-method"
import { notationTime } from "../../domain/workout-notation"
import { applySupportChoice } from "../../domain/weekly-training-load"
import { PlanPrescriptionBasis } from "./PlanPrescriptionBasis"
import { planPrescriptionBasis } from "../../domain/plan-prescription-basis"
import { PlanPrescriptionSupply } from "./PlanPrescriptionSupply"
import { PlanCandidateOverview } from "./PlanCandidateOverview"
import { reviewInitialMainConditions } from "../../domain/initial-main-conditions"
import { recheckStoredDetailedPrescriptionAuthority } from "../../domain/plan-session-schema"
import type { SafetyGateDecision } from "@impl/safety-gate/gate"
import type { PendingRecovery } from "../../domain/catalog-cycle-draft"
import type { CatalogCycleSuccessorSummary } from "../../domain/catalog-cycle-successor"
import { InitialMainConditions } from "./InitialMainConditions"
import type { InitialMainConditionsProps } from "./InitialMainConditions"

export type InitialMainCandidateReview = Omit<InitialMainConditionsProps, "disabled" | "onPendingChange"> & {
  readonly applying: boolean
  readonly confirmed?: { readonly pairId: string; readonly startDate: string; readonly accountScope: string | null;
    readonly revision: number; readonly keys: readonly string[] } | null
}

const PURPOSE_ENTRIES = [
  { id: "schedule", label: "일정·운동 시간", icon: CalendarDays },
  { id: "workout", label: "훈련 조절", icon: SlidersHorizontal },
  { id: "basis", label: "추천 근거", icon: BookOpen },
] as const
type CandidatePurpose = typeof PURPOSE_ENTRIES[number]["id"]

export function PlanCandidates({
  generated,
  intake,
  athleteEvidence,
  athleteRecords,
  selectedRecordId,
  comparisonRecordId,
  prescriptionBinding,
  recordConfirmationPending,
  onUseRecord,
  onSelectRecord,
  onCompareRecord,
  onConfirmRecord,
  onChangeMethod,
  detailedSessionTarget = null,
  onChangeSessionTarget,
  candidateSessionTargets = {},
  onChangeCandidateSessionTarget,
  onSelectionDetailsChange,
  onManageRecords,
  startDateValue,
  onStartDateChange,
  recordReturnCount,
  targetRaceDate,
  onRefine,
  onAddRecordDate,
  onBack,
  onSelect,
  adjustmentActions = {},
  instantEntry,
  saving = false,
  saveError,
  saveCode,
  onRetrySave,
  onCatalogChange,
  cycleSummary = null,
  recovery: currentRecovery,
  onRebuildCycle,
  onPriorityChange,
  coachChoice,
  loadChoice,
  onWeekChange,
  onReviewSchedule,
  onCloseDraft,
  initialMain,
  inputSummary,
  otherPlans,
  safetyGate,
  selectedCandidateKind: selectedCandidateKindProp,
  onSelectedCandidateKindChange,
}: {
  readonly generated: PlanGenerationSuccess
  readonly intake: PlanBetaIntake
  readonly athleteEvidence: PlanAthleteEvidence
  readonly athleteRecords: readonly AthleteRecord[]
  readonly selectedRecordId: string | null
  readonly comparisonRecordId: string | null
  readonly prescriptionBinding: Omit<CandidatePrescriptionBinding, "generated">
  readonly recordConfirmationPending: boolean
  /** Chooses a record and confirms it in one explicit answer. */
  readonly onUseRecord?: (recordId: string) => void
  readonly onSelectRecord: (recordId: string) => void
  readonly onCompareRecord: (recordId: string | null) => void
  readonly onConfirmRecord: () => void
  readonly onChangeMethod?: (reference: PlanBetaIntake["selectedDetailedTemplateRef"]) => void
  readonly detailedSessionTarget?: PlanSessionTarget | null
  readonly onChangeSessionTarget?: (target: PlanSessionTarget) => void
  readonly candidateSessionTargets?: CandidateSessionTargets
  readonly onChangeCandidateSessionTarget?: (kind: PlanGenerationSuccess["candidates"][number]["kind"], target: PlanSessionTarget) => void
  readonly onSelectionDetailsChange?: () => void
  readonly onManageRecords?: () => void
  readonly startDateValue?: string
  readonly onStartDateChange?: (value: string) => void
  readonly recordReturnCount?: number
  readonly targetRaceDate?: string
  /** 결과 화면에서 항목 하나를 열어 다듬기. 없으면 다듬기 패널을 숨긴다. */
  readonly onRefine?: (step: IntakeStep) => void
  /** Reopens the record entry at its date. Offered only for a record that has none. */
  readonly onAddRecordDate?: (() => void) | undefined
  readonly onBack: (problem?: ScheduleProblem) => void
  readonly onSelect: (selection: CandidateSelection) => void
  readonly adjustmentActions?: Readonly<Record<string, (() => void) | undefined>>
  readonly instantEntry?: InstantPlanEntry
  readonly saving?: boolean
  readonly saveError?: string | null
  readonly saveCode?: string | null
  readonly onRetrySave?: () => void
  readonly onCatalogChange?: (next: PlanGenerationSuccess) => void
  readonly cycleSummary?: CatalogCycleSuccessorSummary | null
  /** Outlives the summary, which goes away once the workouts are changed. */
  readonly recovery?: PendingRecovery | undefined
  readonly onRebuildCycle?: () => void
  readonly onPriorityChange?: ((key: string | undefined, kind: PlanGenerationSuccess["candidates"][number]["kind"]) => void) | undefined
  readonly coachChoice?: CoachChoice | undefined
  readonly onWeekChange?: ((next: PlanGenerationSuccess, kind: PlanGenerationSuccess["candidates"][number]["kind"]) => void) | undefined
  /** Hard days per plan and the long run. Absent while something else decides them. */
  readonly loadChoice?: {
    readonly earliestLongRun: number
    readonly longRunHistory?: LongRunHistory
    readonly onLongRunChange: (next: PlanGenerationSuccess) => void
    readonly canAdjustEasyDay?: boolean
    readonly thirdMain?: ThirdMainDecision | undefined
    readonly onMainCountChange?: MainCountChoice["onChange"]
  } | undefined
  readonly onReviewSchedule?: ((problem?: ScheduleProblem) => void) | undefined
  readonly onCloseDraft?: (() => void) | undefined
  readonly initialMain?: InitialMainCandidateReview
  readonly inputSummary?: React.ReactNode
  readonly otherPlans?: React.ReactNode
  readonly safetyGate?: SafetyGateDecision
  /** Optional controlled selection for parents that temporarily unmount this result view. */
  readonly selectedCandidateKind?: PlanGenerationSuccess["candidates"][number]["kind"]
  readonly onSelectedCandidateKindChange?: (kind: PlanGenerationSuccess["candidates"][number]["kind"]) => void
}) {
  const [purpose, setPurpose] = React.useState<CandidatePurpose | null>(null)
  const [workoutOpened, setWorkoutOpened] = React.useState(false)
  const preference = defaultInstantCandidate(generated)
  const fit = React.useMemo(() => reviewPlanFit(generated, intake, preference), [generated, intake, preference])
  const restricted = secondOnly(generated)
  const defaultCandidate = restricted ? generated.candidates[1] : fit.recommended ?? preference
  const [secondRequest, setSecondRequest] = React.useState<{
    plan: PlanGenerationSuccess; scope: string | null; request: WeekRequest
  } | null>(null)
  const [localSelectedCandidateKind, setLocalSelectedCandidateKind] = React.useState<PlanGenerationSuccess["candidates"][number]["kind"]>(defaultCandidate.kind)
  React.useEffect(() => { setLocalSelectedCandidateKind(defaultCandidate.kind) }, [generated.pairId, defaultCandidate.kind])
  const selectedCandidateKind = onSelectedCandidateKindChange !== undefined
    ? selectedCandidateKindProp ?? defaultCandidate.kind
    : localSelectedCandidateKind
  const applyCandidateKind = (kind: PlanGenerationSuccess["candidates"][number]["kind"]) => {
    if (onSelectedCandidateKindChange) onSelectedCandidateKindChange(kind)
    else setLocalSelectedCandidateKind(kind)
  }
  const purposeId = React.useId()
  const resultRef = React.useRef<HTMLElement>(null)
  const headingRef = React.useRef<HTMLHeadingElement>(null)
  const optionsRef = React.useRef<HTMLDivElement>(null)
  const [comparisonOpen, setComparisonOpen] = React.useState(false)
  const methodRef = React.useRef<HTMLDivElement>(null)
  const recordRef = React.useRef<HTMLDivElement>(null)
  const catalogRef = React.useRef<HTMLDivElement>(null)
  const dateRef = React.useRef<HTMLLabelElement>(null)
  const dateInputRef = React.useRef<HTMLInputElement>(null)
  const recoveryRef = React.useRef<HTMLElement>(null)
  const confirmationRequested = React.useRef(false)
  const [navigation, setNavigation] = React.useState<{ kind: "result" | "options" | "date" | "method" | "catalog" | "recovery" | "record"; revision: number } | null>(null)
  // Start stays the one decision; changing or studying the plan opens on request, or when the start is blocked.
  const [moreOpen, setMoreOpen] = React.useState(false)
  const [paceReview, setPaceReview] = React.useState<{ pair: PlanGenerationSuccess; scope: string; id: string } | null>(null)
  const reveal = React.useCallback((kind: "result" | "options" | "date" | "method" | "catalog" | "recovery" | "record") => {
    if (kind !== "result" && kind !== "recovery") setMoreOpen(true)
    if (kind === "date") setPurpose("schedule")
    else if (kind === "options") { setPurpose(null); setComparisonOpen(true) }
    else if (kind === "method" || kind === "catalog" || kind === "record") {
      setWorkoutOpened(true)
      setPurpose("workout")
    }
    else if (kind === "result") setPurpose(null)
    setNavigation(previous => ({ kind, revision: (previous?.revision ?? 0) + 1 }))
  }, [])
  useActiveContentScroll(navigation?.revision ?? null,
    navigation?.kind === "record" ? recordRef : navigation?.kind === "catalog" ? catalogRef : navigation?.kind === "recovery" ? recoveryRef : navigation?.kind === "method" ? methodRef : navigation?.kind === "options" ? optionsRef : navigation?.kind === "date" ? dateRef : resultRef,
    navigation?.kind === "record" ? recordRef : navigation?.kind === "catalog" ? catalogRef : navigation?.kind === "recovery" ? recoveryRef : navigation?.kind === "method" ? methodRef : navigation?.kind === "options" ? optionsRef : navigation?.kind === "date" ? dateInputRef : headingRef)
  React.useEffect(() => {
    if (saveError && !saving) reveal("recovery")
  }, [saveError, saveCode, saving, reveal])
  const [repeatPreference, setRepeatPreference] = React.useState<RepeatPreference>("NEUTRAL")
  const [singleTargetDraftPending, setTargetDraftPending] = React.useState(false)
  const [candidateTargetDrafts, setCandidateTargetDrafts] = React.useState<Partial<Record<PlanGenerationSuccess["candidates"][number]["kind"], boolean>>>({})
  const onCandidateTargetPending = React.useCallback((kind: PlanGenerationSuccess["candidates"][number]["kind"], pending: boolean) => {
    setCandidateTargetDrafts(previous => previous[kind] === pending ? previous : { ...previous, [kind]: pending })
  }, [])
  const targetDraftPending = singleTargetDraftPending || Object.values(candidateTargetDrafts).some(Boolean)
  const [methodDraftPending, setMethodDraftPending] = React.useState(false)
  const [catalogDraftPending, setCatalogDraftPending] = React.useState(false)
  const [initialMainPending, setInitialMainPending] = React.useState(false)
  const [conditionRequest, setConditionRequest] = React.useState<CatalogConditionRequest | null>(null)
  const [reviewedConditionContext, setReviewedConditionContext] = React.useState<string | null>(null)
  React.useEffect(() => {
    setRepeatPreference("NEUTRAL")
  }, [intake.eventGroup, intake.eventDistanceM, intake.trainingFocus, intake.experienceBand])
  const [localStartDate, setLocalStartDate] = React.useState(todayISO)
  const startDate = startDateValue ?? localStartDate
  const localToday = useLocalToday()
  const [expandedCandidateKind, setExpandedCandidateKind] = React.useState<PlanGenerationSuccess["candidates"][number]["kind"] | null>(
    null,
  )
  const isRealStartDate = isValidIsoDate(startDate)
  const hasValidStartDate = isRealStartDate && startDate >= localToday
  const detailedEvidencePending = intake.selectedDetailedTemplateRef !== null
    && prescriptionBinding.kind !== "bound"
  const selectionUnavailable = saving || saveCode?.startsWith("ACCOUNT_PLAN_") === true
  const accountScope = localAccountScopeSnapshot()
  const scheduleReviewScope = JSON.stringify([intake, startDate, accountScope])
  const [scheduleReview, setScheduleReview] = React.useState<{ scope: string; keys: readonly string[] }>({ scope: scheduleReviewScope, keys: [] })
  const initialMainActive = initialMain !== undefined && cycleSummary === null && initialMain.input.context.mode === "newplan"
    && initialMain.input.generated.pairId === generated.pairId
    && initialMain.input.context.startDate === startDate && initialMain.input.context.accountScope === accountScope
  const initialApplying = initialMainActive && initialMain.applying
  const initialSupplyReview = React.useMemo(() => initialMainActive ? reviewInitialMainConditions(initialMain.input) : null,
    [initialMainActive, initialMain?.input])
  const initialConfirmed = initialMainActive && initialMain.confirmed?.pairId === generated.pairId
    && initialMain.confirmed.startDate === startDate && initialMain.confirmed.accountScope === accountScope
    && initialMain.confirmed.revision === initialMain.input.context.revision ? initialMain.confirmed.keys : []
  const reviewedConditionKeys = [...new Set([...(scheduleReview.scope === scheduleReviewScope ? scheduleReview.keys : []), ...initialConfirmed])]
  const scheduleConditions = catalogScheduleConditions(generated, startDate, accountScope)
  const currentConditionIdentity = JSON.stringify(scheduleConditions.map(condition => condition.key))
  const initialConfirmedIdentity = JSON.stringify(initialConfirmed)
  React.useEffect(() => {
    const keys = JSON.parse(initialConfirmedIdentity) as string[]
    if (!keys.length) return
    setScheduleReview(previous => ({ scope: scheduleReviewScope,
      keys: [...new Set([...(previous.scope === scheduleReviewScope ? previous.keys : []), ...keys])] }))
  }, [scheduleReviewScope, initialConfirmedIdentity])
  React.useEffect(() => {
    const currentKeys = JSON.parse(currentConditionIdentity) as string[]
    setScheduleReview(previous => {
      if (previous.scope !== scheduleReviewScope) return { scope: scheduleReviewScope, keys: [] }
      const keys = previous.keys.filter(key => currentKeys.includes(key))
      return keys.length === previous.keys.length ? previous : { scope: scheduleReviewScope, keys }
    })
  }, [scheduleReviewScope, currentConditionIdentity])
  const unreviewedConditions = scheduleConditions.filter(condition => !reviewedConditionKeys.includes(condition.key))
  // A rejected review may be corrected; an in-flight/uncertain write must not fork.
  const canRevise = !saving && !initialApplying && (saveCode === undefined || saveCode === null
    || !saveCode.startsWith("ACCOUNT_PLAN_")
    || ["ACCOUNT_PLAN_STALE", "ACCOUNT_PLAN_EVIDENCE_REQUIRED", "ACCOUNT_PLAN_REVIEW_REQUIRED"].includes(saveCode))
  const selectedCandidate = restricted ? defaultCandidate :
    generated.candidates.find(candidate => candidate.kind === selectedCandidateKind) ?? defaultCandidate
  const issue = fit.options.find(o => o.candidate === selectedCandidate)?.problem
  const dateMismatch = intake.personalSchedule && intake.personalSchedule.startDate !== startDate
  const reviewThird = hasValidStartDate && !dateMismatch && thirdMainNeedsReview(intake, selectedCandidate.sessions, startDate)
  const changeCount = reviewThird && !selectedCandidate.sessions.some(isLongRun) ? loadChoice?.onMainCountChange : undefined
  const editSchedule = onReviewSchedule && (() => onReviewSchedule(dateMismatch ? undefined : issue ?? undefined))
  const alternative = !dateMismatch && isRealStartDate && fit.reason === "REVIEW_METHOD" ? fit.choice : undefined
  const scheduleMessage = dateMismatch
    ? "시작일이 바뀌었어요. 운동할 날짜를 다시 확인해 주세요."
    : reviewThird ? "이 시작일에는 최근 훈련 답변으로 본운동 3회를 정할 수 없어요."
    : issue && isRealStartDate ? [explainScheduleProblem(startDate, issue), alternative?.message].filter(Boolean).join(" ") : null
  const unresolvedMains = unresolvedPlanMains(selectedCandidate.sessions)
  const canReviewConfiguration = hasValidStartDate && !recordConfirmationPending && !detailedEvidencePending && !targetDraftPending && !methodDraftPending && !catalogDraftPending
    && !initialMainPending && !initialApplying && !selectionUnavailable && unreviewedConditions.length === 0
    && saveCode !== "CYCLE_EVIDENCE_CHANGED" && saveCode !== "LONG_RUN_EVIDENCE_CHANGED"
  const planReady = !scheduleMessage && unresolvedMains.length === 0 && canReviewConfiguration
  // The last hard workout was missed because it was too much. Only the athlete knows whether the body is ready.
  const askedRecovery = selectedCandidate.sessions.some(s => s.role === "QUALITY") ? currentRecovery ?? cycleSummary?.recovery : undefined
  const [recoveryAnswer, setRecoveryAnswer] = React.useState<{ key: string; ready: boolean } | null>(null)
  const answeredRecovery = askedRecovery && recoveryAnswer?.key === askedRecovery.key ? recoveryAnswer : null
  const awaitingRecovery = !!askedRecovery && !answeredRecovery?.ready
  const select = (candidateId: string) => onSelect({ candidateId, startDate, ...(answeredRecovery?.ready ? { recoveryConfirmed: answeredRecovery.key } : {}) })
  const canSelect = planReady && !awaitingRecovery
  const [switchReview, setSwitchReview] = React.useState<{
    readonly pair: PlanGenerationSuccess; readonly scope: string; readonly from: string
  } | null>(null)
  const other = generated.candidates.find(c => c !== selectedCandidate)!
  const changes = React.useMemo(() => easyDayChanges(selectedCandidate.sessions, other.sessions), [selectedCandidate, other])
  const maySwitch = !restricted && canReviewConfiguration && canRevise && !dateMismatch && hasValidStartDate &&
    !fit.options.find(o => o.candidate === other)?.problem
  const reviewing = switchReview?.pair === generated && switchReview.scope === scheduleReviewScope &&
    switchReview.from === selectedCandidate.candidateId && maySwitch && changes.length > 0
  React.useEffect(() => {
    if (switchReview && !reviewing) setSwitchReview(null)
  }, [switchReview, reviewing])
  const chooseCandidateKind = (kind: typeof selectedCandidateKind) => {
    if (!localAccountScopeIsCurrent(accountScope) || kind === selectedCandidate.kind) return
    if (!maySwitch || kind !== other.kind) return
    if (changes.length) setSwitchReview({ pair: generated, scope: scheduleReviewScope, from: selectedCandidate.candidateId })
    else applyCandidateKind(kind)
  }
  const shorter = React.useMemo(() => onReviewSchedule && onCatalogChange && issue?.kind === "TIME" &&
    !dateMismatch && !fit.recommended && !alternative && canReviewConfiguration && canRevise && !saveError
    ? previewShorterEasyDays(generated, intake) : undefined, [!!onReviewSchedule, !!onCatalogChange, issue, dateMismatch,
      fit.recommended, alternative, canReviewConfiguration, canRevise, saveError, generated, intake])
  const shorterAction = shorter?.changes.length && onCatalogChange ? {
    label: shorter.changes.every(c => c.seconds === shorter.changes[0]!.seconds)
      ? "이지런만 " + notationTime(shorter.changes[0]!.seconds, "PLAIN") + "으로 줄여 보기"
      : "이지런만 줄여 보기",
    onClick: () => { if (localAccountScopeIsCurrent(accountScope)) onCatalogChange(shorter.plan) },
  } : undefined
  const selectedRecord = athleteRecords.find((record) => record.id === selectedRecordId)
  const selectedEventLabel = selectedRecord === undefined
    ? "선택한 종목"
    : `${selectedRecord.eventDistanceM}m`
  const visibleDefaultSessions = selectedCandidate.sessions.filter(session => session.day >= 1
    && session.day <= Math.ceil(selectedCandidate.frame.projectionLengthDays ?? selectedCandidate.frame.lengthDays))
  const paceBasis = React.useMemo(() => planPrescriptionBasis(visibleDefaultSessions), [selectedCandidate])
  const showIntakeGoal = instantEntry?.kind === "GOAL_ONLY" && !paceBasis.usesRecord
  const verifiedDetailedSlots = React.useMemo(() => safetyGate === undefined ? [] : visibleDefaultSessions
    .filter(session => session.role === "QUALITY" && session.prescription.kind === "PACE_TARGET")
    .filter(session => recheckStoredDetailedPrescriptionAuthority({ operation: "START", prescription: session.prescription,
      evaluatedAt: new Date().toISOString(), safetyGate }).kind === "permitted")
    .map(session => ({ day: session.day, slot: session.slot as "AM" | "PM" })), [selectedCandidate, startDate, safetyGate])
  const projection = projectInstantRecommendation(selectedCandidate, startDate)
  const reason = projection && !scheduleMessage && describeProposal(selectedCandidate, fit, startDate)
  const recommendation = projection && reason ? { ...projection, reason } : projection
  // The plan already uses the record that was just entered. Only its confirmation is left.
  const awaitingRecord = recordConfirmationPending && prescriptionBinding.kind === "bound"
    && selectedCandidate.sessions.every(({ prescription: p }) => p.kind !== "PACE_TARGET" || p.selectedAnchor?.performanceSeconds === selectedRecord?.performanceSeconds)
    && !scheduleMessage && unresolvedMains.length === 0 && hasValidStartDate && !detailedEvidencePending && !targetDraftPending && !methodDraftPending && !catalogDraftPending
    && !initialMainPending && !initialApplying && !selectionUnavailable && unreviewedConditions.length === 0
  // Only a goal was given. The runner decides whether to train by feel or at that goal's speed.
  const goalRecord = detailedEvidencePending && !recordConfirmationPending && selectedRecordId === null && instantEntry?.kind === "GOAL_ONLY"
    && !scheduleMessage && hasValidStartDate && !targetDraftPending && !methodDraftPending && !catalogDraftPending
    && !initialMainPending && !initialApplying && !selectionUnavailable && unreviewedConditions.length === 0
    ? athleteRecords.find(record => record.purpose === "RACE_GOAL" && record.eventDistanceM === instantEntry.eventDistanceM
      && record.performanceSeconds === instantEntry.performanceSeconds) : undefined
  const settleRecord = (use: () => void) => { confirmationRequested.current = true; use() }
  const recordQuestion = saveError ? undefined : awaitingRecord && selectedRecord
    ? <RecordQuestion record={selectedRecord} answers={[
      { label: selectedRecord.purpose === "RACE_GOAL" ? "이 목표가 맞아요" : "이 기록이 맞아요", icon: Check, onClick: () => settleRecord(onConfirmRecord) },
      { label: "다른 기록", onClick: () => reveal("record") }]} />
    : goalRecord && onChangeMethod && onUseRecord ? <RecordQuestion record={goalRecord} answers={[
      { label: "힘든 정도로 연습", icon: Gauge, onClick: () => settleRecord(() => onChangeMethod(null)) },
      { label: "목표 속도로 연습", icon: Target, onClick: () => settleRecord(() => onUseRecord(goalRecord.id)) }]} /> : undefined
  const recoveryQuestion = !saveError && planReady && awaitingRecovery && askedRecovery
    ? <RecoveryQuestion missed={askedRecovery} notReady={answeredRecovery?.ready === false}
        onAnswer={ready => setRecoveryAnswer({ key: askedRecovery.key, ready })}
        onReviewSchedule={canRevise ? editSchedule : undefined} /> : undefined
  const brief = (planReady || awaitingRecord) && !saveError ? firstBriefSession(visibleDefaultSessions) : undefined
  const overview = recommendation && <PlanCandidateOverview compact recommendation={recommendation}
    candidate={selectedCandidate} startDate={startDate} />
  const instantAdjustment = recommendation === null ? undefined : adjustmentActions[recommendation.id]
  const frameDays = Math.ceil(selectedCandidate.frame.projectionLengthDays ?? selectedCandidate.frame.lengthDays)
  // The whole plan in one row, so nobody starts a schedule they have not seen.
  const strip = <PlanStrip sessions={visibleDefaultSessions} longest={longestSession(visibleDefaultSessions)}
    days={planCourseDays(visibleDefaultSessions, frameDays, startDate)
      .map(day => ({ day: day.day, name: courseDateLabel(day), label: String(day.date === null ? day.day : Number(day.date.slice(8))) }))} />
  const conditionContext = JSON.stringify([intake, startDate, accountScope])
  const canAdjustLoad = !instantAdjustment && !saveError && planReady && canRevise && !dateMismatch
  const reviewId = paceReview?.pair === generated && paceReview.scope === scheduleReviewScope ? paceReview.id : null
  const quickPace = canAdjustLoad && !cycleSummary && !targetRaceDate && !recordQuestion &&
    onCatalogChange && intake.selectedDetailedTemplateRef === null &&
    instantEntry && instantEntry.kind !== "NO_RECORD" && instantEntry.eventDistanceM === intake.eventDistanceM &&
    [10000, 21097, 42195].includes(intake.eventDistanceM) && intake.trainingFocus === "MIXED_INTENT"
    ? { entry: instantEntry, recordId: selectedRecordId, browse: moreOpen, reviewId,
        onPreview: (id: string | null) => {
          setPaceReview(id ? { pair: generated, scope: scheduleReviewScope, id } : null)
          reveal("result")
        } } : undefined
  const reviewingPace = !!quickPace?.reviewId
  const differentPaces = cycleSummary?.rows.some(row => row.reason === "DIFFERENT_PACE_REFERENCES")
  const paceOffer = onCatalogChange && intake.selectedDetailedTemplateRef === null &&
    <InitialRecordPaceOffer key={generated.pairId} generated={generated} records={athleteRecords}
      intake={intake} quick={quickPace} disabled={!canRevise || !canReviewConfiguration || !!dateMismatch}
      onChange={value => {
        if (reviewingPace) quickPace?.onPreview(null)
        onCatalogChange(value)
      }} />
  const showLoad = !!loadChoice && canAdjustLoad
  const earliestLongRun = loadChoice?.earliestLongRun ?? 1
  const longRunSession = visibleDefaultSessions.find(isLongRun), longRunDay = longRunSession?.day
  const longRunSeconds = longRunSession?.prescription.kind === "RPE_TIME_RANGE" ? longRunSession.prescription.durationMinutes.maximum * 60 : undefined
  const recovery = canAdjustLoad && onWeekChange && selectedCandidate === generated.candidates[0] &&
    cycleSummary?.supportOffer?.pairId === generated.pairId ? cycleSummary.supportOffer : undefined
  const showingSecond = selectedCandidate === generated.candidates[1]
  const priorityOffer = canAdjustLoad && canSelect && !recovery &&
    cycleSummary?.priorityOffer?.pairId === generated.pairId ? cycleSummary.priorityOffer : undefined
  const practice = canAdjustLoad && canSelect && !recovery &&
    cycleSummary?.methodChoice?.pairId === generated.pairId ? cycleSummary.methodChoice : undefined
  const eventOrder = canAdjustLoad && canSelect && !recovery && !cycleSummary?.weekEdited &&
    cycleSummary?.eventOrder?.pairId === generated.pairId ? cycleSummary.eventOrder : undefined
  const reviewLoad = canSelect && !saveError && cycleSummary?.decision?.reviewLoad &&
    !cycleSummary.painReview && !cycleSummary.reviewCount
  const showWeekFirst = (cycleSummary?.weekMinutes || cycleSummary?.partialWeek || reviewLoad) && !recovery && !priorityOffer
  const changePriority = (key?: string) => {
    if (localAccountScopeIsCurrent(accountScope)) onPriorityChange?.(key, selectedCandidate.kind)
  }
  const weekly = canAdjustLoad && onWeekChange &&
    intake.secondSessionMode === "SINGLE_SESSION_ONLY" && !intake.personalSchedule?.otherTrainingDates &&
    visibleDefaultSessions.some(s => s.role === "EASY" && s.plannedEnergyIntent === "BASE_INTENT" && !isLongRun(s))
    ? <WeeklyLoadChoice key={generated.pairId + accountScope + selectedCandidate.kind} plan={generated} intake={intake}
        alternative={showingSecond}
        request={secondRequest?.plan === generated && secondRequest.scope === accountScope ? secondRequest.request : undefined}
        onCompareSecond={maySwitch && !showingSecond ? request => {
          if (!localAccountScopeIsCurrent(accountScope)) return
          setSecondRequest({ plan: generated, scope: accountScope, request })
          chooseCandidateKind(other.kind)
        } : undefined}
        start={startDate} previous={cycleSummary?.weekMinutes}
        partialWeek={cycleSummary?.partialWeek} timeOnlyDays={cycleSummary?.timeOnlyDays} reviewLoad={reviewLoad}
        performedDays={cycleSummary?.performedDays} priorityDay={cycleSummary?.priority?.day}
        onApply={next => { if (localAccountScopeIsCurrent(accountScope)) onWeekChange(next, selectedCandidate.kind) }} /> : null
  const refreshRun = saveCode === "LONG_RUN_EVIDENCE_CHANGED"
  const withoutLong = React.useMemo(() => (showLoad || refreshRun) && longRunDay !== undefined ? withoutLongRun(generated) : null,
    [showLoad, refreshRun, longRunDay, generated])
  const reviewRun = !refreshRun ? undefined : withoutLong && loadChoice ? {
    label: "롱런 빼고 다시 보기", onClick: () => {
      if (!saving && localAccountScopeIsCurrent(accountScope)) loadChoice.onLongRunChange(withoutLong)
    },
  } : onRebuildCycle ? { label: "일지를 반영해 다시 만들기", onClick: onRebuildCycle } : undefined
  const longRunHistory = loadChoice?.longRunHistory
  // With a long run already in place, another length starts again from the plan without it.
  const longRunBase = withoutLong ?? generated
  const longRuns = React.useMemo(() => {
    if (!showLoad) return []
    const found = longRunChoices(longRunBase, intake, selectedCandidate.kind, earliestLongRun, longRunHistory)
    return longRunDay === undefined ? found : found.filter(o => o.day === longRunDay)
  }, [showLoad, longRunBase, intake, selectedCandidate.kind, earliestLongRun, longRunHistory, longRunDay])
  const longRunStop = longRunStopFor(intake.eventDistanceM, longRunHistory)
  const changeLongRun = (next: PlanGenerationSuccess | null) => {
    if (next && showLoad && localAccountScopeIsCurrent(accountScope)) loadChoice?.onLongRunChange(next)
  }
  const conditionReview = React.useMemo(() => !initialMainActive && onCatalogChange && instantAdjustment === undefined && reviewedConditionContext !== conditionContext && unreviewedConditions.length === 0
    ? findCatalogConditionReview(generated, intake) : null, [initialMainActive, generated, intake, onCatalogChange, instantAdjustment, reviewedConditionContext, conditionContext, unreviewedConditions.length])
  const detailedOptions = workoutOpened || intake.selectedDetailedTemplateRef !== null
    ? resolveDetailedPlanTemplateOptions(intake, undefined, undefined, repeatPreference, { anchor: selectedRecord })
    : []
  const selectedDetailedOption = detailedOptions.find(option => sameDetailedTemplateReference(option.ref, intake.selectedDetailedTemplateRef))
  const pacePrescription = selectedCandidate.sessions.find(session => session.prescription.kind === "PACE_TARGET")?.prescription
  const workoutSummary = selectedDetailedOption?.mainSummary && pacePrescription?.kind === "PACE_TARGET"
    ? `${selectedDetailedOption.mainSummary} · ${pacePrescription.repetitionDistanceM}m당 ${formatPaceSeconds(pacePrescription.targetRepSeconds)}`
    : selectedDetailedOption?.mainSummary
  const needsReview = recordConfirmationPending || detailedEvidencePending || targetDraftPending || methodDraftPending || !hasValidStartDate
  const canReviewMethodDraft = methodDraftPending && purpose !== "workout" && !recordConfirmationPending && !detailedEvidencePending
    && !targetDraftPending && !catalogDraftPending && !initialMainPending && !initialApplying
    && !selectionUnavailable && !saveError && (saveCode === undefined || saveCode === null)
    && hasValidStartDate && unreviewedConditions.length === 0
  const visiblePurpose = purpose
  React.useEffect(() => {
    if (!confirmationRequested.current || needsReview || selectionUnavailable) return
    confirmationRequested.current = false
    reveal("result")
  }, [needsReview, selectionUnavailable, reveal])

  const planControls = <>
    <div className="plan-purpose-entries app-choice-group" role="group" aria-label="계획 확인·변경">
      {PURPOSE_ENTRIES.map(({ id, label, icon: Icon }) => <button className="app-choice-control" key={id} type="button"
        id={`${purposeId}-${id}-entry`} aria-expanded={visiblePurpose === id} aria-controls={`${purposeId}-${id}`}
        onClick={() => {
          if (visiblePurpose === id) { setPurpose(null); return }
          if (id === "schedule") { reveal("date"); return }
          if (id === "workout") setWorkoutOpened(true)
          setPurpose(id)
        }}>
        <Icon size={18} aria-hidden="true" />{label}
      </button>)}
    </div>
    <section id={`${purposeId}-workout`} hidden={visiblePurpose !== "workout"} aria-labelledby={`${purposeId}-workout-entry`}>
      {workoutOpened && <>
        {instantAdjustment && <button type="button" className="plan-text-action" disabled={!canSelect} onClick={instantAdjustment}>처방 확인·조절</button>}
        {onCatalogChange && <div ref={catalogRef} tabIndex={-1}>
          <CatalogWorkoutPicker inline generated={generated} intake={intake} openRequest={navigation?.kind === "catalog" ? navigation.revision : null}
            conditionRequest={conditionRequest} startDate={startDate} reviewedConditionKeys={reviewedConditionKeys} records={athleteRecords}
            onChange={(next, reviewedAddress) => {
              if (!localAccountScopeIsCurrent(accountScope)) return
              if (reviewedAddress) {
                const applied = catalogScheduleConditions(next, startDate, accountScope)
                  .filter(condition => condition.day === reviewedAddress.day && condition.slot === reviewedAddress.slot)
                setScheduleReview(previous => ({ scope: scheduleReviewScope, keys: [...new Set([
                  ...(previous.scope === scheduleReviewScope ? previous.keys : []), ...applied.map(condition => condition.key),
                ])] }))
              }
              if (conditionReview && next.candidates.every(candidate => {
                const target = candidate.sessions.find(session => session.day === conditionReview.day && session.slot === conditionReview.slot)
                return target?.prescription.kind === "RPE_TIME_RANGE" && target.prescription.catalogWorkout !== undefined
              })) setReviewedConditionContext(conditionContext)
              onCatalogChange(next)
            }} onPendingChange={setCatalogDraftPending} disabled={saving || recordConfirmationPending || selectionUnavailable || initialMainPending || initialApplying} />
        </div>}
        {!recommendation && saveError && <p role="alert">{saveError}</p>}
        {!recommendation && reviewRun && <button type="button" className="plan-text-action"
          disabled={saving} onClick={reviewRun.onClick}>{reviewRun.label}</button>}
        {instantAdjustment === undefined && onChangeMethod !== undefined && detailedOptions.length > 0 && <div ref={methodRef} tabIndex={-1}>
          <PlanMethodPicker inline options={detailedOptions}
            openRequest={navigation?.kind === "method" ? navigation.revision : null}
            selected={intake.selectedDetailedTemplateRef}
            contextKey={JSON.stringify([intake, startDate, selectedRecordId, selectedRecord?.performanceSeconds, prescriptionBinding])}
            onPendingChange={setMethodDraftPending} onChange={onChangeMethod} repeatPreference={repeatPreference}
            onRepeatPreferenceChange={setRepeatPreference} />
        </div>}
        <fieldset disabled={selectionUnavailable || initialMainPending || initialApplying} style={{ border: 0, padding: 0, minWidth: 0 }}>
          {intake.selectedDetailedTemplateRef !== null
            && (intake.eventGroup === "FIVE_K" || intake.eventGroup === "MIDDLE_DISTANCE")
            && intake.experienceBand === "EXPERIENCED" && <>
            {onChangeSessionTarget !== undefined && Object.keys(candidateSessionTargets).length === 0 && <PlanSessionTargetPicker
              targets={listDetailedSessionTargets(generated)} selected={detailedSessionTarget}
              onPendingChange={setTargetDraftPending} startDate={startDate} onChange={onChangeSessionTarget} />}
            <div ref={recordRef} tabIndex={-1}><PaceEvidenceFlow records={athleteRecords} eventDistanceM={intake.eventDistanceM}
              selectedRecordId={selectedRecordId} comparisonRecordId={comparisonRecordId} binding={prescriptionBinding}
              onSelectRecord={onSelectRecord} onCompareRecord={onCompareRecord}
              onConfirm={() => { confirmationRequested.current = true; onConfirmRecord() }} onManageRecords={onManageRecords}
              onUseRpe={onChangeMethod === undefined ? undefined : () => onChangeMethod(null)} recordReturnCount={recordReturnCount} /></div>
          </>}
          {recordConfirmationPending && <p className="plan-start-date-error" role="alert">새로 고른 기준 기록을 확인한 뒤 계획을 선택해 주세요.</p>}
          {detailedEvidencePending && !recordConfirmationPending && <p className="plan-start-date-error" role="alert">
            같은 종목의 기록을 고르고 확인해 주세요. 기록이 없으면 ‘기록 없이 계획 받기’를 고르세요.
          </p>}
        </fieldset>
        {onRefine !== undefined && canRevise && <fieldset disabled={initialMainPending} className="plan-purpose-fields">
          <PlanRefinePanel purpose="workout" intake={intake} targetRaceDate={targetRaceDate} onRefine={onRefine}
            detailedTemplateAvailable={resolveDetailedPlanTemplateOptions(intake, undefined, undefined, repeatPreference).length > 0} />
        </fieldset>}
      </>}
    </section>
    <section id={`${purposeId}-schedule`} hidden={visiblePurpose !== "schedule"} aria-labelledby={`${purposeId}-schedule-entry`}>
      <fieldset disabled={selectionUnavailable || initialMainPending || initialApplying || catalogDraftPending} className="plan-purpose-fields">
        {!hasValidStartDate && <p className="plan-start-date-error" role="alert">{isRealStartDate ? "시작 날짜가 지났어요. 오늘 또는 이후 날짜를 다시 골라 주세요." : "실제 날짜를 고른 뒤 계획을 선택해 주세요."}</p>}
        <label ref={dateRef} className="plan-start-date" htmlFor="plan-start-date">
          <span>계획 시작 날짜</span>
          <input id="plan-start-date" ref={dateInputRef} type="date" min={localToday} value={startDate}
            aria-label="계획 시작 날짜" aria-describedby="plan-start-date-help" onChange={event => {
              if (event.target.value !== startDate) onSelectionDetailsChange?.()
              setLocalStartDate(event.target.value); onStartDateChange?.(event.target.value)
            }} />
          <small id="plan-start-date-help">오늘 또는 이후 날짜로 시작해요. 바꿀 수 있어요.</small>
        </label>
        {onRefine !== undefined && canRevise && <PlanRefinePanel purpose="schedule" intake={intake}
          targetRaceDate={targetRaceDate} onRefine={onRefine} detailedTemplateAvailable={false} />}
        {unreviewedConditions.length > 0 && <button type="button" className="plan-text-action" onClick={() => reveal("result")}>바뀐 날짜의 운동 환경 확인</button>}
      </fieldset>
    </section>
    <section id={`${purposeId}-basis`} hidden={visiblePurpose !== "basis"} aria-labelledby={`${purposeId}-basis-entry`}>
      <h2 className="sr-only">추천 근거</h2>
      {showIntakeGoal && <dl className="instant-plan__summary"><div>
        <dt>내 목표</dt><dd>{instantEntry.eventDistanceM}m {formatRecordTime(instantEntry.performanceSeconds)} · 목표 기록이며 현재 실력을 뜻하지 않아요.</dd>
      </div></dl>}
      {recommendation?.reason && <p>{recommendation.reason}</p>}
      <div className="plan-source-strip">
        <ShieldCheck aria-hidden="true" size={17} />
        <span>
          <strong>
            <span className="plan-source-strip__title">
              {paceBasis.usesRecord ? paceBasis.label
                : athleteEvidence.storedRecordCount + athleteEvidence.recentJournalSessionCount === 0
                ? "기준 기록 없이 만든 계획"
                : `경기 기록 ${athleteEvidence.storedRecordCount}개 · 최근 일지 ${athleteEvidence.recentJournalSessionCount}개 연결`}
            </span>
            <TermHelp term="plan-beta-basis" />
          </strong>
          <small>{cycleSummary?.rows.some(row => row.reason === "SHORTER_FOR_TIME")
            ? "시간이 모자랐던 기록과 새로 정한 시간에 맞춰 짧은 구성을 골랐어요. " + (cycleSummary.paceCue ?? "속도는 그대로예요.")
            : cycleSummary?.restoredOrder ? "두 본운동을 종목 기본 순서로 배치했어요."
            : cycleSummary?.selectedMethod?.restore ? "직접 고른 날만 이전 방식으로 돌아가요."
            : cycleSummary?.selectedMethod ? "직접 고른 날만 나눠 달려요. 힘든 정도는 그대로예요."
            : cycleSummary?.decision?.action === "REDUCE"
            ? "지난 계획과 연결된 본운동 기록으로 양을 줄였어요. 강도는 바꾸지 않았어요."
            : cycleSummary?.decision?.scope === "EASY_RESPONSE_V1"
            ? "가벼운 운동을 마친 뒤 남긴 점수와 그날의 목표를 비교했어요."
            : cycleSummary?.decision
            ? "지난 계획의 본운동과 일지를 비교했어요. 기록만으로 속도를 높이지 않았어요."
            : prescriptionBinding.kind === "bound"
            ? `선택하고 확인한 ${selectedEventLabel} 기록만 상세 페이스 계산에 사용 · 연결된 일지 값은 이번 계획 계산에 사용하지 않았어요`
            : paceBasis.usesRecord
            ? "선택한 페이스는 표시된 구간에만 적용했어요."
            : "확인한 기준 기록이 없어 개인 기록과 일지 수치는 이번 계획 계산에 사용하지 않았어요"}</small>
          {paceBasis.usesGoal
            ? <small>확인한 목표기록으로 페이스를 계산했어요. 달성한 기록이나 현재 실력을 뜻하지 않아요.</small>
            : athleteEvidence.goalRecordCount > 0 && <small>목표 기록 {athleteEvidence.goalRecordCount}개 포함 · 현재 수치 계산에는 사용하지 않았어요</small>}
          {intake.competitionDivision !== "NOT_PROVIDED" && <small>
            참가 부문: {DIVISION_LABELS[intake.competitionDivision].title} · 화면에만 표시하며 훈련 강도와 안전 판단에는 사용하지 않았어요
          </small>}
          {generated.candidates[0].continuityContext.kind === "PREVIOUS_FRAME_CONTEXT_RETAINED" && <small>
            지난 계획의 선택·진행 집계를 이어받음 · 자동 강도 상승 없음
          </small>}
        </span>
      </div>
      {generated.racePlacement.kind !== "NO_TARGET_RACE" && <RacePlacementNotice state={generated.racePlacement} />}
    </section>
    {initialMainActive && instantAdjustment === undefined && workoutOpened && <div hidden={visiblePurpose !== "workout"}><InitialMainConditions {...initialMain}
      disabled={!canRevise || selectionUnavailable || catalogDraftPending || methodDraftPending || targetDraftPending || recordConfirmationPending}
      onPendingChange={setInitialMainPending} /></div>}
    {!recommendation && <PlanPrescriptionBasis sessions={visibleDefaultSessions}
      confirmationPending={recordConfirmationPending || detailedEvidencePending} />}
    {saveCode === "CYCLE_EVIDENCE_CHANGED" && onRebuildCycle && <button type="button" className="plan-text-action"
      disabled={saving} onClick={onRebuildCycle}>일지를 반영해 다시 만들기</button>}
  </>

  const planSelection = restricted ? <p>정한 시간 안에 마칠 수 있는 B안만 보여요.</p>
    : <details className="plan-candidate-disclosure" open={comparisonOpen} onToggle={event => setComparisonOpen(event.currentTarget.open)}>
    <summary>다른 계획 보기</summary>
    {generated.racePlacement.kind !== "NO_TARGET_RACE" && <RacePlacementNotice state={generated.racePlacement} />}
    <CandidateComparison candidates={generated.candidates} supportChanges={changes.length > 0} />
    <div ref={optionsRef} tabIndex={-1} role="region" aria-label="다른 계획 비교" className="plan-candidate-list">
      {generated.candidates.map(candidate => <CandidateSection key={candidate.kind} candidate={candidate} longest={longestSession(generated.candidates.flatMap(c => c.sessions))}
        startDate={startDate} detailedTargets={intake.selectedDetailedTemplateRef === null ? [] : listDetailedSessionTargets(generated)}
        detailedTarget={candidateSessionTargets[candidate.kind] ?? detailedSessionTarget}
        onChangeSessionTarget={onChangeCandidateSessionTarget === undefined ? undefined : target => onChangeCandidateSessionTarget(candidate.kind, target)}
        onTargetPendingChange={onCandidateTargetPending}
        canSelect={canSelect && !fit.options.find(o => o.candidate === candidate)?.problem}
        recommended={candidate === fit.recommended} expanded={expandedCandidateKind === candidate.kind}
        onToggleSchedule={() => setExpandedCandidateKind(current => current === candidate.kind ? null : candidate.kind)}
        onSelect={() => { if (canSelect && !fit.options.find(o => o.candidate === candidate)?.problem
          && localAccountScopeIsCurrent(accountScope)) select(candidate.candidateId) }}
        onChoose={() => chooseCandidateKind(candidate.kind)} selectedCandidate={candidate.kind === selectedCandidateKind}
        onAdjust={adjustmentActions[candidate.candidateId] === undefined || (candidate === other && changes.length) ? undefined : () => {
          if (canSelect && localAccountScopeIsCurrent(accountScope)) adjustmentActions[candidate.candidateId]?.()
        }} />)}
    </div>
  </details>

  if (reviewing) return <AlternativeReview label={other.kind === "BALANCED" ? "A안" : "B안"}
    changes={changes} startDate={startDate}
    onCancel={() => { setSwitchReview(null); reveal(scheduleMessage ? "result" : "options") }}
    onAccept={() => {
      setSwitchReview(null)
      if (!localAccountScopeIsCurrent(accountScope)) return
      applyCandidateKind(other.kind)
      reveal("result")
    }} />

  return (
    <section ref={resultRef} className="plan-candidates" data-brief={!!brief} aria-labelledby="plan-candidates-title">
      <div className="plan-result-header">
      <button className="plan-back" type="button" onClick={() => onBack()} disabled={!canRevise || initialMainPending || catalogDraftPending} aria-label="질문 다시 보기" title="질문 다시 보기">
        <ArrowLeft aria-hidden="true" size={17} />
      </button>
      <div className="plan-heading-row">
        <h1 ref={headingRef} tabIndex={-1} id="plan-candidates-title">{reviewThird ? "본운동 횟수를 확인해 주세요" :
          scheduleMessage ? "운동 시간을 확인해 주세요" : "계획이 준비됐어요"}</h1>
        <TermHelp term="plan-option" />
      </div>
      {onCloseDraft && <button type="button" className="plan-back" onClick={onCloseDraft} disabled={saving}
        aria-label="현재 계획으로 돌아가기" title="현재 계획으로 돌아가기"><X size={19} aria-hidden /></button>}
      </div>
      {cycleSummary && (cycleSummary.painReview || !!cycleSummary.reviewCount || !recommendation && !scheduleMessage) &&
        <CatalogCycleSummary summary={cycleSummary} startDate={startDate} />}
      {differentPaces && onCatalogChange && <button type="button" className="plan-text-action"
        disabled={!canRevise || !canReviewConfiguration} onClick={() => reveal("catalog")}>날짜별 기준 기록 바꾸기</button>}
      {!scheduleMessage && fit.choice?.candidate === selectedCandidate &&
        <p className="instant-plan__hint">{fit.choice.message.replace("다른 안은", "이 안은")}</p>}
      {!recommendation && scheduleMessage && <p role="alert">{scheduleMessage}</p>}
      {instantEntry?.kind === "CURRENT_RECORD" && !paceBasis.usesRecord && intake.selectedDetailedTemplateRef === null
        && selectedRecord && deriveRecordCurrentness(selectedRecord, new Date()) !== "CURRENT" && (<>
        <p className="plan-copy" role="status">
          {selectedRecord.achievedOn === null ? "기록 날짜가 없어 개인 페이스는 넣지 않았어요."
            : "오래된 기록이라 개인 페이스는 넣지 않았어요. 기록은 보관해요."}
        </p>
        {selectedRecord.achievedOn === null && onAddRecordDate && canRevise && <button type="button"
          className="plan-text-action plan-record-date" onClick={onAddRecordDate}><CalendarDays size={18} aria-hidden="true" />기록 날짜 넣기</button>}
      </>)}
      {recommendation && <InstantPlanRecommendationView recommendation={recommendation}
        showSupportingDetails={false}
        moreOpen={moreOpen || needsReview && !recordQuestion}
        onMoreToggle={setMoreOpen}
        calendar={<PlanSchedulePreview
          presentation="prescription-calendar"
          startDate={startDate}
          frameLengthDays={selectedCandidate.frame.projectionLengthDays ?? selectedCandidate.frame.lengthDays}
          sessions={selectedCandidate.sessions}
          explanationContext={{ plan: selectedCandidate, kind: "CANDIDATE" }}
          showRpeGuide={false}
          detailsExpanded={false}
          allowMemoExport={false}
          timelineHeading="전체 훈련표"
        />}
        executionSummary={reviewingPace ? <></> : <>{brief ? <CoachSessionBrief brief={brief} startDate={startDate}
          cycleSummary={cycleSummary?.painReview || cycleSummary?.reviewCount ? null : cycleSummary} /> : <details className="instant-plan__disclosure" key={recommendation.id + startDate}>
          <summary>{planReady && !saveError ? workoutSummary ?? recommendation.title : "훈련 자세히"}</summary>
          <p>{recommendation.periodLabel}, {recommendation.sessionCount}회</p>
          {overview}
          {!scheduleMessage && cycleSummary && !cycleSummary.painReview && !cycleSummary.reviewCount &&
            <CatalogCycleSummary summary={cycleSummary} startDate={startDate} />}
        </details>}{strip}</>}
        periodInSummary
        beforeStart={<>
          {quickPace && !moreOpen && !reviewingPace && paceOffer}
          {priorityOffer && onPriorityChange && <PriorityChoice key={priorityOffer.key} offer={priorityOffer}
            start={startDate} sessions={visibleDefaultSessions} alternative={showingSecond} onChoose={changePriority} />}
          {recovery && <section className="plan-load" aria-label="지난 이지런에 맞춘 제안">
            <p>같은 이지런이 {recovery.count}번 힘들었어요. {isoShift(startDate, recovery.day - 1).slice(5).replace("-", "/")} 하루만 줄일까요?</p>
            <button type="button" className="app-choice-control" onClick={() => {
              if (!localAccountScopeIsCurrent(accountScope)) return
              const next = applySupportChoice(generated, intake, recovery)
              if (next) onWeekChange?.(next, selectedCandidate.kind)
            }}>{notationTime(recovery.from, "PLAIN")} → {notationTime(recovery.to, "PLAIN")} 이지런으로 바꾸기</button>
          </section>}
          {reviewLoad && <p role="status" className="plan-copy">두 번 다 목표보다 힘들었어요. 훈련량과 쉴 날을 함께 확인해요.</p>}
          {showWeekFirst && weekly}
        </>}
        methodChoice={!instantAdjustment && !saveError && <>
          {practice && onPriorityChange && <ChoosePractice key={practice.key} choice={practice} start={startDate}
            alternative={showingSecond} onChoose={changePriority} />}
          {eventOrder && onPriorityChange && <EventOrderChoice key={eventOrder.key} offer={eventOrder}
            start={startDate} alternative={showingSecond} onChoose={changePriority} />}
          {cycleSummary?.weekEdited && onPriorityChange && canAdjustLoad ?
            <button type="button" className="plan-text-action"
              onClick={() => changePriority(cycleSummary.acceptedWorkKey)}>
              주간 시간 조정 취소
            </button> : cycleSummary?.acceptedWorkKey && onPriorityChange && canAdjustLoad &&
            <button type="button" className="plan-text-action" onClick={() => changePriority()}>
              {cycleSummary.restoredOrder ? "지난 계획 순서로 돌아가기" :
                cycleSummary.selectedMethod?.restore ? "나눠 달리기로 돌아가기" :
                cycleSummary.selectedMethod?.kind === "INTERVAL" ? "원래 인터벌로 돌아가기" :
                cycleSummary.selectedMethod ? "원래 템포런으로 돌아가기" : "원래 순서로 돌아가기"}</button>}
          {shorterAction && <button type="button" className="plan-text-action"
            onClick={editSchedule}>운동할 날짜와 시간 바꾸기</button>}
          {coachChoice && <CoachMethodChoice
            choice={{ ...(selectedCandidate === generated.candidates[0] && coachChoice),
              onChoose: method => coachChoice.onChoose(method, selectedCandidate) }}
            intake={intake} sessions={selectedCandidate.sessions} conflict={!!scheduleMessage && issue?.kind === "TIME" && !dateMismatch}
            disabled={!canRevise || !canReviewConfiguration || !!dateMismatch} />}
        </>}
        choices={<>
          {!showWeekFirst && weekly}
          {weekly && !showingSecond && loadChoice?.canAdjustEasyDay && !longRunDay && <SteadyRunDay key={"steady:" + generated.pairId + accountScope}
            plan={generated} intake={intake} start={startDate} earliest={earliestLongRun}
            onChange={next => { if (localAccountScopeIsCurrent(accountScope)) onWeekChange?.(next, selectedCandidate.kind) }} />}
          {onReviewSchedule && !scheduleMessage && !instantAdjustment && !saveError &&
            <button type="button" className="plan-text-action" disabled={!canRevise || !canReviewConfiguration}
              onClick={editSchedule}>{intake.personalSchedule?.days.every(d => d.maxMinutes !== undefined)
                ? "운동할 날짜와 시간 바꾸기" : "하루 훈련 시간 정하기"}</button>}
          {showLoad && loadChoice && <PlanLoadChoice key={accountScope} startDate={startDate} disabled={!canReviewConfiguration}
            mains={loadChoice.onMainCountChange && { onChange: loadChoice.onMainCountChange, decision: loadChoice.thirdMain,
              answers: intake.recentTraining, count: visibleDefaultSessions.filter(s => s.role === "QUALITY").length }}
            longRun={{ day: longRunDay, options: longRuns, seconds: longRunSeconds,
              ...(longRunHistory && { recent: longRunHistory.longest,
                lastOutcome: longRunHistory.pain ? "PAIN" : longRunHistory.lastOutcome }),
              ...(longRunStop && { limitKm: longRunStop.maximumMeters / 1000 }),
              onAdd: option => changeLongRun(addLongRun(longRunBase, intake, option, earliestLongRun, longRunHistory)),
              onRemove: withoutLong ? () => changeLongRun(withoutLong) : undefined }} />}
        </>}
        afterStart={<>
          {!reviewingPace && (!quickPace || moreOpen) && paceOffer}
          {planControls}
          <details className="plan-candidate-disclosure"><summary>전체 구성·입력 정보</summary>
          {inputSummary}
          <CycleAllocation sessions={visibleDefaultSessions} days={frameDays} />
          <PlanPrescriptionSupply sessions={visibleDefaultSessions} prescriptionBinding={prescriptionBinding}
            confirmationPending={recordConfirmationPending || detailedEvidencePending} startDate={startDate}
            initialReview={initialSupplyReview ?? undefined} verifiedDetailedSlots={verifiedDetailedSlots} />
          <PlanPrescriptionBasis sessions={visibleDefaultSessions} inline
            confirmationPending={recordConfirmationPending || detailedEvidencePending} />
          </details>
          {planSelection}
        </>}
        recoveryRef={recoveryRef}
        blockedAction={reviewRun ?? (scheduleMessage && canRevise && canReviewConfiguration && !saveError
          ? reviewThird ? changeCount ? { label: "본운동 2회로 다시 짜기", onClick: () => changeCount({ thirdMainDay: false }) }
            : { label: "시작일 바꾸기", onClick: () => reveal("date") }
          : alternative ? { label: alternative.label, onClick: () => chooseCandidateKind(alternative.candidate.kind) }
          : fit.recommended && fit.recommended !== selectedCandidate
            ? { label: "시간에 맞는 계획 보기", onClick: () => chooseCandidateKind(fit.recommended!.kind) }
            : shorterAction ?? { label: "운동할 날짜와 시간 바꾸기",
              onClick: editSchedule ?? (() => onBack(dateMismatch ? undefined : issue ?? undefined)) }
          : !selectionUnavailable && !saveError && !initialApplying && unresolvedMains.length > 0
          && !catalogDraftPending && !initialMainPending && !methodDraftPending && !targetDraftPending && !recordConfirmationPending && !detailedEvidencePending
          ? { label: "필요한 항목 확인", onClick: () => reveal("catalog") }
          : canReviewMethodDraft
          ? { label: "변경한 훈련 확인", onClick: () => reveal("method") }
          : !selectionUnavailable && !saveError && !initialApplying && !catalogDraftPending && !initialMainPending
          && !methodDraftPending && !targetDraftPending && hasValidStartDate && unreviewedConditions.length === 0
          && intake.selectedDetailedTemplateRef !== null && intake.experienceBand === "EXPERIENCED"
          && (recordConfirmationPending || detailedEvidencePending)
           ? { label: "기준 기록 확인하기", onClick: () => reveal("record") } : undefined)}
        actionState={saving ? { kind: "SAVING" } : saveCode === "ACCOUNT_PLAN_PENDING" ? { kind: "PENDING", message: saveError ?? "계정 저장을 확인하고 있어요." }
          : selectionUnavailable || reviewRun ? { kind: "BLOCKED", message: saveError ?? "계정 저장 상태를 먼저 확인해 주세요." }
          : saveError ? { kind: "FAILED", message: saveError }
          : initialApplying ? { kind: "BLOCKED", message: "확인한 구성을 계획안에 반영하고 있어요." }
          : catalogDraftPending || initialMainPending ? { kind: "BLOCKED", message: "바꾼 훈련을 적용하거나 취소해 주세요." }
          : scheduleMessage ? { kind: "BLOCKED", message: !reviewThird && shorter?.changes.some(c => c.dropsWalk)
            ? scheduleMessage + " " + shorter.changes.filter(c => c.dropsWalk)
              .map(c => isoShift(startDate, c.day - 1).slice(5).replace("-", "/")).join(", ")
              + "에는 걷지 않고 이어 달려요." : scheduleMessage }
          : unreviewedConditions.length ? { kind: "BLOCKED", message: "새 날짜에 사용할 운동 환경을 확인해 주세요." }
          : unresolvedMains.length > 0 ? { kind: "BLOCKED", message: `준비가 필요한 훈련 ${unresolvedMains.length}개 · 확인 후 시작할 수 있어요.` }
          : needsReview ? { kind: "BLOCKED", message: !hasValidStartDate
            ? isRealStartDate ? "시작 날짜가 지났어요. 일정·운동 시간에서 오늘 또는 이후 날짜를 다시 골라 주세요."
              : "일정·운동 시간에서 시작 날짜를 골라 주세요."
            : "훈련 조절에서 기준 기록이나 변경한 내용을 확인해 주세요." } : { kind: "READY" }}
        question={reviewingPace ? paceOffer : recordQuestion ?? recoveryQuestion}
        startLabel={instantAdjustment ? "처방 훈련 확인" : differentPaces ? "날짜별 기준을 유지하고 시작" : "이 일정으로 시작"}
        onStart={() => {
          if (reviewingPace || !canSelect || !localAccountScopeIsCurrent(accountScope)) return
          const adjust = adjustmentActions[selectedCandidate.candidateId]
          if (adjust) adjust()
          else select(selectedCandidate.candidateId)
        }}
        onRetry={saveCode === "PLAN_STORAGE_WRITE_FAILED" && canSelect ? onRetrySave : undefined}
        scheduleReview={unreviewedConditions.length > 0 && <CatalogScheduleReview
          key={JSON.stringify(unreviewedConditions.map(condition => condition.key))}
          conditions={unreviewedConditions} disabled={selectionUnavailable || catalogDraftPending || initialMainPending || initialApplying || methodDraftPending || targetDraftPending || recordConfirmationPending}
          onConfirm={() => {
            if (selectionUnavailable || catalogDraftPending || initialMainPending || initialApplying || methodDraftPending || targetDraftPending || recordConfirmationPending
              || !localAccountScopeIsCurrent(accountScope)) return
            setScheduleReview({ scope: scheduleReviewScope, keys: scheduleConditions.map(condition => condition.key) })
            setReviewedConditionContext(conditionContext)
            onSelectionDetailsChange?.()
            reveal("result")
          }} />}
        workoutLabel={instantAdjustment ? "거리·시간·반복·회복을 확인하고 조절해요" : workoutSummary}
        workoutLabelTitle={instantAdjustment ? "상세 훈련" : undefined}
        conditionReviewLabel={conditionReview && hasValidStartDate
          ? `${isoShift(startDate, conditionReview.day - 1)} ${conditionReview.slot === "AM" ? "오전" : "오후"} · 공간 확인하고 상세 훈련 보기` : undefined}
        conditionReviewDisabled={!canReviewConfiguration}
        onReviewCondition={conditionReview ? () => {
          if (!canReviewConfiguration || !localAccountScopeIsCurrent(accountScope)) return
          setConditionRequest(previous => ({ ...conditionReview, startDate, accountScope, revision: (previous?.revision ?? 0) + 1 }))
          reveal("catalog")
        } : undefined}
        anchorLabel={prescriptionBinding.kind === "bound" && selectedRecord
          ? `${selectedEventLabel} ${formatRecordTime(selectedRecord.performanceSeconds)}${selectedRecord.purpose === "RACE_GOAL" ? " (목표)" : ""}` : undefined}
        goalLabel={showIntakeGoal ? `${instantEntry.eventDistanceM}m ${formatRecordTime(instantEntry.performanceSeconds)}` : undefined}
      />}
      {!recommendation && <>
        {planControls}
        {planSelection}
        {recoveryQuestion}
        <p className="instant-plan__hint">아직 저장 전이에요.</p>
        <button className="instant-plan__button" type="button" disabled={!canSelect}
          onClick={() => {
            if (!canSelect || !localAccountScopeIsCurrent(accountScope)) return
            select(selectedCandidate.candidateId)
          }}>이 일정으로 시작</button>
      </>}
      {otherPlans}
    </section>
  )
}

/** Compare actual workout results, not the original envelopes of the two plans. */
function compareCatalogWork(candidates: PlanGenerationSuccess["candidates"]) {
  const [a, b] = candidates.map(({ sessions }) => sessions.filter(s => s.role !== "REST").map(s => {
    const p = s.prescription
    const result = p.kind === "RPE_TIME_RANGE" && p.catalogWorkout && resolveCatalogBinding(p.catalogWorkout)
    return { role: s.role, key: result && JSON.stringify([s.day, s.slot, s.role, s.plannedEnergyIntent,
      result.catalogFingerprint, result.steps, result.totals]) }
  }))
  const same = (left: typeof a, right: typeof b) => !!left?.length && left.length === right?.length &&
    left.every((entry, index) => !!entry.key && entry.key === right[index]?.key)
  return { all: same(a, b), mains: same(a?.filter(s => s.role === "QUALITY"), b?.filter(s => s.role === "QUALITY")) }
}

function CandidateComparison({
  candidates, supportChanges,
}: {
  readonly candidates: PlanGenerationSuccess["candidates"]
  readonly supportChanges: boolean
}) {
  const comparison = comparePlanMainWork(candidates[0], candidates[1])
  const catalog = React.useMemo(() => compareCatalogWork(candidates), [candidates])

  return (
    <section className="plan-candidate-comparison" aria-label="두 계획 핵심 비교">
      <p className="plan-candidate-comparison__intro">
        {catalog.all ? "두 안의 일정과 훈련이 같아요."
          : catalog.mains && supportChanges ? "본운동은 같아요. 이지런 구성이 달라요."
          : comparison.easyDurationOnly || catalog.mains ? "본운동은 같고 쉬운 훈련 시간만 달라요."
          : comparison.hasUnsupportedCatalog ? "본운동도 다를 수 있어요. 일정을 펼쳐 확인해 주세요."
          : comparison.sameMainValues ? "본운동은 같아요." : "일정이나 본운동이 달라요."}
      </p>
      {!comparison.hasUnsupportedCatalog && <MainWorkComparison comparison={comparison} />}
    </section>
  )
}
