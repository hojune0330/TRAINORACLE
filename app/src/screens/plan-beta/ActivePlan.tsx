import React from "react"
import { PlanProgressHold } from "./useAccountPlanRuntime"
import { useHostedCoachGuest } from "../../hooks/useCoachingRead"
import {
  AlertTriangle,
  Check,
  ChevronDown,
  ChevronRight,
  CircleCheck,
  CircleMinus,
  HeartPulse,
  Info,
  RefreshCw,
  Pencil,
  SlidersHorizontal,
  Gauge,
  OctagonAlert,
  Smile,
} from "lucide-react"
import { InfoDisclosure } from "../../components/InfoDisclosure"
import { CategoryCard, CategoryDisclosure, CategoryIcon } from "../../components/CategoryCard"
import { CALENDAR_TRAINING_LABELS, plannedCalendarTone } from "../../domain/calendar-training-presentation"
import type { LucideIcon } from "lucide-react"
import type { PlanProgressState } from "@impl/plan-generator/types"
import type { PlanSession } from "@impl/plan-generator/types"
import type {
  PlanBetaState,
  StoredPlanProgress,
} from "../../domain/plan-beta-store"
import { readArchivedOriginalPlans } from "../../domain/plan-beta-store"
import { TermHelp } from "../../components/TermHelp"
import {
  twoADayTrainingDayCount,
  ENERGY_INTENT_LABELS,
  PROGRESS_LABELS,
  sessionSlotLabel,
} from "./labels"
import { carriedAdjustment, carriedCue } from "../../domain/carried-adjustment"
import { PlanRpeGuide, PlanSchedulePreview, type PlanReaderRequest } from "./PlanSchedulePreview"
import { CycleAllocation } from "./CycleAllocation"
import { DIVISION_LABELS } from "./plan-intake-meta"
import { eventDistanceLabel } from "./plan-intake-navigation"
import type { PlanCurrentCheck } from "../../domain/plan-beta-flow"
import type { StoredPaceTargetPrescription } from "../../domain/plan-session-schema"
import { PlanAdaptationFlow } from "./PlanAdaptationFlow"
import { RecoveryQuestion } from "./RecoveryQuestion"
import { pendingRecovery } from "../../domain/catalog-cycle-draft"
import "./ActivePlan.css"
import "./plan-next.css"
import { loadEntries, loadEntriesForPlanSafety, type PostSessionEntry } from "../../domain/journal-store"
import { collectSessionExplanationEvidence } from "../../domain/session-explanation-evidence"
import { captureCoachScope } from "../../domain/coach-scope"
import { isValidIsoDate, isoShift, isoToDate } from "../../domain/dates"
import { isPlanFrameCompletionEligible } from "../../domain/plan-successor-activation"
import { PERIODIZATION_PHASE_LABELS } from "../../domain/periodization-lineage"
import type { PlanCloudPersistenceState } from "../../domain/account/plan-cloud-backup"
import type { PlannedSessionLogDraft } from "../../domain/planned-session-link"
import { resolveCurrentPlannedSession, samePlannedSessionLink } from "../../domain/planned-session-link"
import { journalResultLabel } from "../../domain/journal-plan-progress"
import { PlanPrescriptionBasis } from "./PlanPrescriptionBasis"
import { InstantPlanTodayView, instantPlanUnavailableMessage } from "../../components/instant-plan/InstantPlanTodayView"
import { WorkoutBoardButton } from "../../components/WorkoutPicture"
import { sessionPicture } from "../../domain/workout-shape"
import { IncompleteWorkoutNotice } from "../../components/instant-plan/IncompleteWorkoutNotice"
import { instantSessionId } from "./instant-plan-today"
import { projectCurrentInstantToday } from "./instant-plan-today-context"
import { useLocalToday } from "../../hooks/useLocalToday"
import { SessionExplanationEntry } from "./SessionExplanation"
import { useCalendarEntries } from "../../hooks/useCalendarEntries"
import { EasyTrainingTimes } from "./EasyTrainingTimes"
import { usePlanScheduleView } from "../../hooks/usePlanScheduleView"
import type { InstantPlanUnavailableReason } from "../../domain/instant-plan-contract"

const PROGRESS_ACTIONS: readonly {
  readonly state: PlanProgressState
  readonly icon: LucideIcon
}[] = [
  { state: "COMPLETED", icon: Check },
  { state: "RESTED", icon: CircleMinus },
  { state: "SKIPPED", icon: RefreshCw },
  { state: "PAIN_CHECKIN", icon: HeartPulse },
]

export function ActivePlan({
  state,
  cloudPersistence = "DEVICE_ONLY",
  onRetryCloudBackup,
  onProgress,
  writingProgress = false,
  pendingPain = null,
  onNextFrame,
  onActivateNextFrame,
  onCheckDetailedExecution,
  showCreatedCelebration = false,
  onCreatedCelebrationConsumed,
  onWriteSessionLog,
  returnToSession,
  executionMessage,
  executionBlocked: failedCheck = false,
  executionUnavailableReason,
  onReloadForExecution,
  saveNotice,
  onEditPlan,
  onManagePaceRecords,
  onEditSession,
}: {
  readonly state: PlanBetaState
  readonly cloudPersistence?: PlanCloudPersistenceState
  readonly onRetryCloudBackup?: () => void
  readonly onProgress: (progress: StoredPlanProgress) => void
  readonly writingProgress?: boolean
  readonly pendingPain?: StoredPlanProgress | null
  readonly onNextFrame: () => void
  readonly onActivateNextFrame: (currentCheck: PlanCurrentCheck, recoveryConfirmed?: string) => void
  readonly onCheckDetailedExecution: (
    prescription: StoredPaceTargetPrescription,
    operation: "START" | "RESTART",
    currentCheck: PlanCurrentCheck,
  ) => void
  readonly showCreatedCelebration?: boolean
  readonly onCreatedCelebrationConsumed?: () => void
  readonly onWriteSessionLog?: (session: PlanSession) => void
  readonly returnToSession?: PlannedSessionLogDraft["link"]
  readonly executionMessage?: string | null
  readonly executionBlocked?: boolean
  readonly executionUnavailableReason?: InstantPlanUnavailableReason
  readonly onReloadForExecution?: () => void
  readonly saveNotice?: React.ReactNode
  readonly onEditPlan?: () => void
  readonly onManagePaceRecords?: () => void
  readonly onEditSession?: (session: PlanSession) => void
}) {
  const [hasPendingSuccessor, setHasPendingSuccessor] = React.useState(false)
  const progressHold = React.useContext(PlanProgressHold)
  const guest = useHostedCoachGuest()
  const [readerRequest, setReaderRequest] = React.useState<PlanReaderRequest>()
  const calendarEntries = useCalendarEntries()
  const today = useLocalToday()
  const [showActivationCheck, setShowActivationCheck] = React.useState(false)
  // Read when the athlete is about to start, so a corrected journal asks again.
  const recovery = React.useMemo(() => {
    if (!showActivationCheck || state.version !== 3) return
    try { return pendingRecovery(state, today) } catch { return }
  }, [showActivationCheck, state, today, calendarEntries])
  const [recoveryAnswer, setRecoveryAnswer] = React.useState<{ key: string; ready: boolean } | null>(null)
  const answeredRecovery = recovery && recoveryAnswer?.key === recovery.key ? recoveryAnswer : null
  const [showCreated, setShowCreated] = React.useState(false)
  const createdCelebrationConsumed = React.useRef(false)
  const scheduleAnchor = React.useRef<HTMLDivElement>(null)
  const periodId = React.useId(), nextPlanId = React.useId()
  const checkedToday = projectCurrentInstantToday(state)
  // A date reader can show a different session while today's guidance is on hold.
  const planHold = checkedToday.unavailableReason === "PAIN_PROGRESS" ||
    checkedToday.unavailableReason === "JOURNAL_REVIEW" || checkedToday.unavailableReason === "JOURNAL_UNREADABLE"
  const executionBlocked = planHold || failedCheck || !!pendingPain
  const todayView = failedCheck && !planHold
    ? { ...checkedToday, state: "UNAVAILABLE" as const, unavailableReason: executionUnavailableReason ?? "EXECUTION_REVIEW", sessions: [] }
    : checkedToday
  const todayIds = new Set(checkedToday.sessions.map(session => session.id))
  const todayDetailedSessions = state.activePlan.sessions.filter(session => todayIds.has(instantSessionId(session))
    && session.prescription.kind === "PACE_TARGET")
  const showSchedule = () => {
    const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false
    scheduleAnchor.current?.scrollIntoView?.({ block: "start", behavior: reduced ? "auto" : "smooth" })
    scheduleAnchor.current?.focus({ preventScroll: true })
  }
  const { activePlan } = state
  const explanationContext = {
    plan: activePlan,
    kind: "SAVED" as const,
    generatedAt: state.generatedAt,
    receipt: state.version === 3 ? state.explanationReceipt : undefined,
    frameOrdinal: state.version === 3 ? state.periodization?.frameOrdinal : undefined,
  }
  const loadSessionEvidence = (session: PlanSession) => {
    if (!captureCoachScope()) return null
    const journal = loadEntriesForPlanSafety()
    return journal.status === "complete" ? collectSessionExplanationEvidence(journal.entries, state, session, readArchivedOriginalPlans(), today) : null
  }
  const sessionCue = (session: PlanSession) => {
    if (state.version !== 3 || executionBlocked || session.role !== "QUALITY" || !captureCoachScope()) return
    const journal = loadEntriesForPlanSafety()
    return journal.status === "complete"
      ? carriedCue(carriedAdjustment(state, session, journal.entries, readArchivedOriginalPlans()), session) : undefined
  }
  const recorded = new Map(
    state.progress.map((progress) => [
      `${progress.sessionDay}:${progress.sessionSlot}`,
      progress.state,
    ]),
  )
  const linkedResults = new Map<string, PostSessionEntry[]>()
  const journalRead = loadEntriesForPlanSafety()
  if (journalRead.status === "complete") for (const entry of journalRead.entries) {
    if (entry.kind !== "post-session" || !entry.plannedSessionLink || entry.date !== entry.plannedSessionLink.plannedDate) continue
    const session = resolveCurrentPlannedSession(state, entry.plannedSessionLink)
    if (!session) continue
    const key = `${session.day}:${session.slot}`
    linkedResults.set(key, [...(linkedResults.get(key) ?? []), entry])
  }
  const frameLengthDays = "projectionLengthDays" in activePlan.frame
    ? activePlan.frame.projectionLengthDays ?? activePlan.frame.lengthDays
    : activePlan.frame.lengthDays
  const detailedPrescription = activePlan.sessions
    .map((session) => session.prescription)
    .find((prescription): prescription is StoredPaceTargetPrescription => (
      prescription.kind === "PACE_TARGET"
    ))
  const frameComplete = isPlanFrameCompletionEligible(state, today)
  const startDate = state.intake.startDate ?? state.generatedAt.slice(0, 10)
  const scheduleIdentity = `active-plan:${state.generatedAt}:${activePlan.candidateId}:${startDate}:${frameLengthDays}`
  const scheduleView = usePlanScheduleView(scheduleIdentity)
  const showTodayContext = scheduleView.view === "calendar"
    || !["SCHEDULED", "PARTLY_RECORDED", "RECORDED", "REST"].includes(todayView.state)
  const frameDayCount = Math.ceil(frameLengthDays)
  const focusLabel = ENERGY_INTENT_LABELS[activePlan.selectedEnergyIntent].title
  const visibleSessions = activePlan.sessions.filter(session => session.day >= 1 && session.day <= frameDayCount)
  const painProgress = state.progress.find(progress => progress.state === "PAIN_CHECKIN"
    && visibleSessions.some(session => session.day === progress.sessionDay && session.slot === progress.sessionSlot))
  const retryRead = onReloadForExecution && (todayView.unavailableReason === "EXECUTION_REVIEW" ||
    todayView.unavailableReason === "PAIN_PROGRESS" && !painProgress)
    ? { label: "저장된 계획 다시 확인", onClick: onReloadForExecution } : null
  const unavailableAction = retryRead ?? (todayView.unavailableReason === "PAIN_PROGRESS" && painProgress ? {
    label: "통증 기록 보기", onClick: () => setReaderRequest(previous => ({ day: painProgress.sessionDay,
      slot: painProgress.sessionSlot, section: "records", preserveSelection: true, sequence: (previous?.sequence ?? 0) + 1 })),
  } : isValidIsoDate(startDate) && visibleSessions.length > 0 ? { label: "일정 보기", onClick: showSchedule } : undefined)
  const doubleDays = twoADayTrainingDayCount(visibleSessions)
  const trainingCount = visibleSessions.filter(session => session.role !== "REST").length
  const returnedSession = returnToSession === undefined
    ? null
    : resolveCurrentPlannedSession(state, returnToSession)
  const returnedJournal = returnedSession === null || returnToSession === undefined
    ? undefined
    : loadEntries().find((entry): entry is PostSessionEntry => entry.kind === "post-session"
      && entry.date === returnToSession.plannedDate
      && samePlannedSessionLink(entry.plannedSessionLink, returnToSession))

  React.useEffect(() => {
    if (!returnedSession) return
    setReaderRequest(previous => ({ day: returnedSession.day, slot: returnedSession.slot,
      section: "records", returnFocusToCalendar: true, sequence: (previous?.sequence ?? 0) + 1 }))
  }, [returnToSession])

  React.useEffect(() => {
    if (!showCreatedCelebration) {
      createdCelebrationConsumed.current = false
      return
    }
    setShowCreated(true)
    if (!createdCelebrationConsumed.current) {
      createdCelebrationConsumed.current = true
      onCreatedCelebrationConsumed?.()
    }
  }, [showCreatedCelebration, onCreatedCelebrationConsumed])

  React.useEffect(() => {
    if (!showCreated) return
    const dismiss = () => setShowCreated(false)
    const timeout = window.setTimeout(dismiss, 3_000)
    window.addEventListener("pointerdown", dismiss, { once: true, capture: true })
    window.addEventListener("keydown", dismiss, { once: true, capture: true })
    window.addEventListener("scroll", dismiss, { once: true, capture: true })
    return () => {
      window.clearTimeout(timeout)
      window.removeEventListener("pointerdown", dismiss, true)
      window.removeEventListener("keydown", dismiss, true)
      window.removeEventListener("scroll", dismiss, true)
    }
  }, [showCreated])

  const periodEnded = isValidIsoDate(startDate) && today > isoShift(startDate, frameDayCount - 1)
  const showNextPlan = frameComplete && !pendingPain
  const nextPlan = <section className="next-plan" aria-labelledby={nextPlanId}>
    <h2 id={nextPlanId}>{periodEnded ? "계획 기간이 끝났어요" : "모든 훈련을 기록했어요"}</h2>
    {hasPendingSuccessor && showActivationCheck && recovery && !answeredRecovery?.ready
      ? <RecoveryQuestion missed={recovery} notReady={answeredRecovery?.ready === false}
          onAnswer={ready => setRecoveryAnswer({ key: recovery.key, ready })} />
      : hasPendingSuccessor && showActivationCheck ? <div className="active-plan__start-check">
      <div role="group" aria-label="다음 계획 시작 전 몸 상태 확인">
        <p>지금 몸은 어때요?</p>
        <button type="button" onClick={() => onActivateNextFrame("NO_KNOWN_RISK", ...(answeredRecovery ? [answeredRecovery.key] : []))}>
          <Smile size={20} aria-hidden="true" />아픈 곳 없고 평소와 같아요
        </button>
        <button type="button" onClick={() => onActivateNextFrame("REVIEW_REQUIRED")}>
          <OctagonAlert size={20} aria-hidden="true" />아프거나 잘 모르겠어요
        </button>
      </div>
    </div> : hasPendingSuccessor ? <button className="instant-plan__button active-plan__next-primary" type="button" onClick={() => setShowActivationCheck(true)}>
      선택한 다음 계획 시작하기
    </button> : activePlan.selectionActor !== "SELF" ? <p>지도자가 고른 계획이에요. 다음 계획은 지도자와 함께 정해 주세요.</p>
      : <button className="instant-plan__button active-plan__next-primary" type="button" onClick={onNextFrame}>다음 계획안 만들기</button>}
  </section>

  return (
    <section className="active-plan" aria-labelledby="active-plan-title">
      {showCreated && (
        <div
          className="active-plan__created-toast"
          role="status"
          aria-live="polite"
          aria-atomic="true"
        >
          <CircleCheck aria-hidden="true" size={22} />
          <span>
            <strong>훈련 계획이 완성됐어요</strong>
          </span>
        </div>
      )}
      <div className="active-plan__edit-heading active-plan__category-heading">
        <CategoryIcon category="training" />
        <h1 id="active-plan-title" tabIndex={-1} aria-describedby={periodId}>{frameLengthDays}일 훈련 계획</h1>
      </div>
      {state.version === 3 && state.activePlanEdit && !executionMessage && <p className="active-plan__journal-return" role="status">수정한 계획이에요. 이전 계획과 일지는 보관되어 있어요.</p>}
      {showNextPlan && nextPlan}
      {state.version === 3 && state.executionReplan && <details className="plan-detailed-options">
        <summary>수행 기록을 확인하고 바꾼 일정</summary>
        <p>오늘과 이미 기록한 훈련은 그대로 두었어요. 이전 계획은 해당 일지에서 확인할 수 있어요.</p>
        <p>{state.executionReplan.action === "REDUCE" ? "운동 시간을 기존 범위의 짧은 쪽으로 조정했어요."
          : state.executionReplan.action === "REPLACE" ? "주요 훈련을 이 계획에 있던 저강도 운동으로 바꿨어요."
            : "훈련을 뒤의 운동 날짜로 옮기고 원래 날짜는 휴식으로 두었어요."}</p>
      </details>}
      {(cloudPersistence === "FAILED" || cloudPersistence === "SAVING" || cloudPersistence === "CHECKING") && (
        <div className="active-plan__storage-status" role={cloudPersistence === "FAILED" ? "alert" : "status"}>
          <p>{cloudPersistenceLabel(cloudPersistence)}</p>
          {cloudPersistence === "FAILED" && onRetryCloudBackup !== undefined && (
            <button className="plan-source-strip__retry" type="button" onClick={onRetryCloudBackup}>계정에 다시 저장</button>
          )}
        </div>
      )}
      {!pendingPain && todayDetailedSessions.length > 0 && <section className="active-plan__start-check" aria-label="오늘 상세 훈련 시작 전 확인">
        {todayDetailedSessions.map(session => session.prescription.kind === "PACE_TARGET" && <div key={instantSessionId(session)}
          role="group" aria-labelledby={`start-check-${session.slot}`}>
          <p id={`start-check-${session.slot}`}>{sessionSlotLabel(session.slot)} 훈련 전, 몸은 어때요?</p>
          {!executionBlocked && (todayView.state === "SCHEDULED" || todayView.state === "PARTLY_RECORDED")
            && todayView.sessions.some(item => item.id === instantSessionId(session) && !item.recorded)
            && <button type="button"
            onClick={() => { if (session.prescription.kind === "PACE_TARGET") onCheckDetailedExecution(session.prescription, "START", "NO_KNOWN_RISK") }}>
            <Smile size={20} aria-hidden="true" />아픈 곳 없고 평소와 같아요
          </button>}
          <button type="button"
            onClick={() => { if (session.prescription.kind === "PACE_TARGET") onCheckDetailedExecution(session.prescription, "START", "REVIEW_REQUIRED") }}>
            <OctagonAlert size={20} aria-hidden="true" />아프거나 잘 모르겠어요
          </button>
        </div>)}
      </section>}
      {executionMessage && !executionBlocked && <div className="plan-execution-status" role="status">{executionMessage}</div>}
      {pendingPain && saveNotice}
      {!pendingPain && showTodayContext && !(frameComplete && todayView.state === "COMPLETED") && <InstantPlanTodayView today={scheduleView.view === "list" ? { ...todayView, sessions: [] } : todayView}
        compact dateContext="embedded" navigationCards={scheduleView.view === "calendar"}
        onContinue={todayView.state === "UNAVAILABLE" ? undefined : showSchedule} unavailableAction={unavailableAction} changeScheduleLabel="휴식·건너뜀 기록"
        compactSessionSummary={id => activePlan.sessions.find(item => instantSessionId(item) === id)?.role === "EASY"}
        sessionBoard={(id, button) => {
          const session = activePlan.sessions.find(item => instantSessionId(item) === id)
          return session && session.role !== "REST" && sessionPicture(session)
            ? <WorkoutBoardButton session={session} slot={sessionSlotLabel(session.slot)} {...button} /> : null
        }}
        sessionRoleLabel={id => {
          const session = activePlan.sessions.find(item => instantSessionId(item) === id)
          return session ? CALENDAR_TRAINING_LABELS[plannedCalendarTone(session)] : undefined
        }}
        onViewSession={id => {
          const session = activePlan.sessions.find(item => instantSessionId(item) === id)
          if (session) setReaderRequest(previous => ({ day: session.day, slot: session.slot, sequence: (previous?.sequence ?? 0) + 1 }))
        }}
        onChangeSchedule={id => {
          const session = activePlan.sessions.find(item => instantSessionId(item) === id)
          if (session) setReaderRequest(previous => ({ day: session.day, slot: session.slot, section: "records", sequence: (previous?.sequence ?? 0) + 1 }))
        }}
        onRecordSession={onWriteSessionLog === undefined ? undefined : id => {
          const session = activePlan.sessions.find(item => instantSessionId(item) === id)
          if (session && session.role !== "REST") onWriteSessionLog(session)
        }} />}
      <PlanPrescriptionBasis sessions={visibleSessions} noticePlacement="only" />
      <div ref={scheduleAnchor} tabIndex={-1} aria-label="전체 일정과 기록">
      <PlanSchedulePreview
        presentation="prescription-calendar"
        embedded
        scheduleView={scheduleView.view}
        onScheduleViewChange={scheduleView.selectView}
        journalEntries={calendarEntries}
        journalEntriesComplete={journalRead.status === "complete"}
        readerRequest={readerRequest}
        sessionProgress={session => recorded.get(`${session.day}:${session.slot}`)}
        startDate={startDate}
        frameLengthDays={frameLengthDays}
        sessions={activePlan.sessions}
        explanationContext={explanationContext}
        loadEvidence={loadSessionEvidence}
        sessionCue={sessionCue}
        focusSession={returnedSession ?? undefined}
        showRpeGuide={false}
        showGuidance={false}
        displayMode="swipe"
        detailsExpanded={false}
        readerNotice={saveNotice || executionMessage || executionBlocked || progressHold ? <>
          {saveNotice}
          {progressHold && !pendingPain && <p role="status">{progressHold}</p>}
          {!pendingPain && (executionMessage || executionBlocked) && <div role="status" className={executionBlocked ? "active-plan__stopped" : undefined}>
            <p>{executionBlocked ? instantPlanUnavailableMessage(todayView.unavailableReason) : executionMessage}</p>
          </div>}
          {!pendingPain && retryRead && <button type="button" className="plan-text-action" onClick={retryRead.onClick}>{retryRead.label}</button>}
        </> : undefined}
        renderAfterSchedule={(
          <>
            <div className="active-plan__tools category-card-grid">
              {onEditPlan && <CategoryCard category="training" icon={SlidersHorizontal} title="계획 수정" data-plan-edit-button onClick={onEditPlan} />}
            </div>
            {showNextPlan && <PlanAdaptationFlow state={state} onPendingChange={setHasPendingSuccessor} onPrepareNextFrame={onNextFrame} />}
            <InfoDisclosure purpose="actions" title="더보기" className="active-plan__more">
            <div className="active-plan__tools category-card-grid">
              <CategoryDisclosure category="training" icon={Gauge} title="페이스·훈련 구성">
                {onManagePaceRecords && <button type="button" className="plan-text-action" onClick={onManagePaceRecords}>기준 기록·페이스 바꾸기</button>}
                <PlanPrescriptionBasis sessions={visibleSessions} inline noticePlacement="outside" />
                <h2 className="sr-only">훈련 구성·시간</h2>
                <ul className="active-plan__build-summary" aria-label="계획 구성 요약">
                  <li>{eventDistanceLabel(activePlan.eventDistanceM ?? state.intake.eventDistanceM)}</li>
                  <li>{focusLabel}<TermHelp term={ENERGY_INTENT_LABELS[activePlan.selectedEnergyIntent].term} /></li>
                  <li>{doubleDays > 0 ? `하루 2회 운동하는 날 ${doubleDays}일` : `예정된 운동 ${trainingCount}회`}</li>
                </ul>
                {state.version === 3 && <CycleAllocation sessions={visibleSessions} days={frameDayCount} />}
                <EasyTrainingTimes sessions={visibleSessions} />
                {state.version === 3 && state.periodization !== undefined && (
                  <section className="periodization-direction" aria-labelledby="periodization-direction-title">
                    <div>
                      <p id="periodization-direction-title">24주 훈련 방향</p>
                      <strong>{PERIODIZATION_PHASE_LABELS[state.periodization.phase]}</strong>
                      <span>{state.periodization.frameOrdinal}/18번째 계획</span>
                    </div>
                    <div className="periodization-direction__track" role="progressbar" aria-label="24주 훈련 방향 진행 위치"
                      aria-valuemin={1} aria-valuemax={18} aria-valuenow={state.periodization.frameOrdinal}>
                      {Array.from({ length: 18 }, (_, index) => (
                        <span key={index} className={index + 1 <= state.periodization!.frameOrdinal ? "is-reached" : undefined} aria-hidden="true" />
                      ))}
                    </div>
                    <p className="periodization-direction__boundary">방향만 보여줘요. 강도나 양을 자동으로 올리지는 않아요.</p>
                  </section>
                )}
              </CategoryDisclosure>
            </div>
            <details className="active-plan__information">
              <summary>
                <span><Info aria-hidden="true" size={17} />유의사항</span>
                <ChevronDown aria-hidden="true" size={18} />
              </summary>
              <div className="active-plan__information-body">
                <p id={periodId} className="active-plan__date-range">계획 기간 <span>{planDateRangeLabel(startDate, frameDayCount)}</span></p>
                <p className="active-plan__carryover-warning">
                  못 한 훈련을 다음 날에 몰아서 하지 마세요.
                </p>
                <div className="plan-source-strip">
                  <Info aria-hidden="true" size={17} />
                  <span>
                    <strong>
                      <span className="plan-source-strip__title">
                        {activePlan.sourceMode === "PROFILE_ONLY"
                          ? "내가 고른 조건으로 만든 베타 계획"
                          : "최근 일지를 확인한 베타 계획"}
                      </span>
                      <TermHelp term="plan-beta-basis" />
                    </strong>
                    <small>{cloudPersistenceLabel(cloudPersistence)}. 의료 판단은 아니에요.</small>
                    {state.athleteEvidence !== undefined && (
                      <small>
                        경기 기록 {state.athleteEvidence.storedRecordCount}개, 최근 일지 {state.athleteEvidence.recentJournalSessionCount}개를 봤어요.
                        {detailedPrescription && ` 페이스는 ${detailedPrescription.targetEventDistanceM}m 기록으로 정했어요.`}
                        {" "}일지 개수로 훈련량이나 강도를 정하지 않아요.
                      </small>
                    )}
                    {state.intake.competitionDivision !== undefined
                      && state.intake.competitionDivision !== "NOT_PROVIDED" && (
                      <small>
                        참가 부문 {DIVISION_LABELS[state.intake.competitionDivision].title}. 훈련을 정하는 데는 쓰지 않았어요.
                      </small>
                    )}
                  </span>
                </div>
                <PlanRpeGuide />
              </div>
            </details>
            </InfoDisclosure>
          </>
        )}
        renderSessionAction={(session, leave) => {
          const guidance = checkedToday.sessions.find(item => item.id === instantSessionId(session))?.guidanceNotice
          const hasLinkedJournal = !recorded.has(`${session.day}:${session.slot}`) && linkedResults.has(`${session.day}:${session.slot}`)
          const canWrite = onWriteSessionLog !== undefined && session.role !== "REST"
          if (!guidance && !hasLinkedJournal && !canWrite) return undefined
          return <>
            {guidance && <IncompleteWorkoutNotice detail={guidance} />}
            {hasLinkedJournal && <p className="plan-caption">남긴 기록 있음</p>}
            {canWrite && <button className="active-plan__journal-action" type="button" onClick={() => leave ? leave(() => onWriteSessionLog(session)) : onWriteSessionLog(session)}>
              <Pencil size={16} aria-hidden="true" />이 훈련 일지 쓰기
            </button>}
            {canWrite && guest && <p className="plan-caption">로그인 전에는 일지만 따로 남길 수 있어요.</p>}
          </>
        }}
        renderSessionFooter={(session) => {
          const current = recorded.get(`${session.day}:${session.slot}`)
          const results = linkedResults.get(`${session.day}:${session.slot}`) ?? []
          const resultLabels = [...new Set(results.map(journalResultLabel))]
          const journalLabel = resultLabels.length > 1 ? "여러 수행 기록 확인 필요" : resultLabels[0]
          const detailedPrescription = session.prescription.kind === "PACE_TARGET"
            ? session.prescription
            : null
          const isReturnedSession = returnedSession !== null
            && session.day === returnedSession.day
            && session.slot === returnedSession.slot
          const canMarkReturnedSessionCompleted = isReturnedSession
            && current === undefined
            && returnedJournal?.activityOutcome === "COMPLETED"
            && returnedJournal.activitySlot === session.slot
            && returnedJournal.painCheckStatus === "NO_SIGNAL_REPORTED"
          return (
            <>
              {detailedPrescription !== null && !executionBlocked && (
                <details className="active-plan__execution-check">
                  <summary>
                    {current === undefined
                      ? "시작 전 확인"
                      : current === "PAIN_CHECKIN"
                        ? "통증 기록 후 확인"
                        : "기록 후 몸 상태 확인"}
                  </summary>
                  {current === undefined ? (
                    <button
                      className="active-plan__execution-primary"
                      type="button"
                      onClick={() => onCheckDetailedExecution(
                        detailedPrescription,
                        "START",
                        "NO_KNOWN_RISK",
                      )}
                    >
                      통증 없고 평소와 같음 · 시작 확인
                    </button>
                  ) : (
                    <p className="active-plan__execution-note">
                      이미 결과를 기록한 세션은 다시 시작하지 않아요. 몸 상태가 이상하면 아래에서 확인해 주세요.
                    </p>
                  )}
                  <button
                    className="active-plan__execution-review"
                    type="button"
                    onClick={() => onCheckDetailedExecution(
                      detailedPrescription,
                      "START",
                      "REVIEW_REQUIRED",
                    )}
                  >
                    <AlertTriangle aria-hidden="true" size={16} />
                    통증·이상 또는 잘 모르겠음
                  </button>
                </details>
              )}
              <em className={current === undefined && journalLabel ? "active-plan__status" : "sr-only"}>
                {current === undefined ? journalLabel ?? "예정" : PROGRESS_LABELS[current]}
              </em>
              {current !== undefined && journalLabel && <small>{journalLabel}</small>}
              {journalRead.status !== "complete" ? <p role="status">일지를 모두 읽지 못해 연결된 기록을 확인할 수 없어요.</p>
                : results.length > 0 ? <SessionExplanationEntry session={session} date={isoShift(startDate, session.day - 1)} context={explanationContext} loadEvidence={loadSessionEvidence}
                  initialTab="주기·기록" entryLabel="연결된 일지 기록 보기" showPurpose={false} returnLabel="훈련과 일지로 돌아가기" />
                : null}
              {onEditSession && session.role !== "REST" && current === undefined
                && isoShift(startDate, session.day - 1) >= today && session.day <= frameDayCount && (
                <button type="button" className="plan-text-action" onClick={() => onEditSession(session)}>
                  <Pencil aria-hidden="true" size={16} />이 훈련 수정
                </button>
              )}
              {isReturnedSession && returnedJournal !== undefined && (
                <p className="active-plan__journal-return" role="status">
                  일지를 연결했어요. 수행 결과와 계획을 함께 확인할 수 있어요.
                </p>
              )}
              <div
                className="active-plan__actions"
                role="group"
                aria-label={`DAY ${session.day} ${sessionSlotLabel(session.slot)} 진행 기록`}
              >
                {actionsForRole(session.role).map(({ state: progressState, icon: Icon }) => (
                  <button
                    type="button"
                    key={progressState}
                    className={canMarkReturnedSessionCompleted && progressState === "COMPLETED"
                      ? "active-plan__journal-progress-action"
                      : undefined}
                    aria-pressed={current === progressState}
                    data-state={progressState}
                    disabled={!!progressHold || writingProgress || !!pendingPain && (pendingPain.sessionDay !== session.day || pendingPain.sessionSlot !== session.slot)}
                    onClick={() => onProgress({
                      sessionDay: session.day,
                      sessionSlot: session.slot,
                      state: progressState,
                    })}
                  >
                    <Icon aria-hidden="true" size={15} />
                    {canMarkReturnedSessionCompleted && progressState === "COMPLETED"
                      ? "계획에도 완료 표시"
                      : PROGRESS_LABELS[progressState]}
                  </button>
                ))}
              </div>
            </>
          )
        }}
      />
      </div>
    </section>
  )
}

function cloudPersistenceLabel(state: PlanCloudPersistenceState): string {
  switch (state) {
    case "CHECKING":
      return "이 기기에 저장됨 · 계정 저장 상태 확인 중"
    case "SAVING":
      return "이 기기에 저장됨 · 계정에 저장 중"
    case "SAVED":
      return "이 기기와 로그인한 계정에 저장"
    case "FAILED":
      return "이 기기에 저장됨 · 계정에는 저장하지 못했어요"
    case "DEVICE_ONLY":
      return "이 기기에만 저장"
  }
}

function actionsForRole(
  role: "REST" | "EASY" | "QUALITY",
): readonly (typeof PROGRESS_ACTIONS)[number][] {
  if (role !== "REST") return PROGRESS_ACTIONS
  return PROGRESS_ACTIONS.filter(({ state }) => state !== "COMPLETED")
}

const SHORT_WEEKDAYS = ["일", "월", "화", "수", "목", "금", "토"] as const

function planDateRangeLabel(startDate: string, dayCount: number): string {
  if (!isValidIsoDate(startDate)) return `${dayCount}일 일정`
  return `${planDateLabel(startDate)} - ${planDateLabel(isoShift(startDate, dayCount - 1))}`
}

function planDateLabel(iso: string): string {
  const date = isoToDate(iso)
  return `${date.getMonth() + 1}월 ${date.getDate()}일(${SHORT_WEEKDAYS[date.getDay()]})`
}
