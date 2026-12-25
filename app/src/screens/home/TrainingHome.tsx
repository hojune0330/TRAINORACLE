import { BookOpen, CheckCircle2, ChevronDown, ChevronRight, LayoutGrid, Palette, PenLine, TrendingUp } from "lucide-react"
import { Fragment, useRef, useState, type ReactNode } from "react"
import { CategoryCard } from "../../components/CategoryCard"
import { CalendarRoleIcon } from "../../components/CalendarTrainingMark"
import { CategoryIcon } from "../../components/CategoryCard"
import { CategoryShortcuts, type CategoryShortcutItem } from "../../components/CategoryShortcuts"
import type { HomeSession, HomeTrainingDay, TrainingHomeViewModel } from "../../domain/home-view-model"
import { homeSessionKey, type HomeSessionRecord } from "../../domain/home-session-records"
import { AppHeading } from "../../components/AppHeading"
import type { OracleTopicId } from "../../domain/oracle-exploration"
import { WorkoutPeek } from "../../components/WorkoutPeek"
import { notationTime, sessionWorkoutNotation } from "../../domain/workout-notation"
import { workoutHeadline } from "../../domain/workout-headline"
import { resolveCatalogBinding } from "@impl/prescription/catalog-session-binding"
import { CALENDAR_TRAINING_LABELS, plannedCalendarTone } from "../../domain/calendar-training-presentation"
import { sessionLabel, sessionSlotLabel, PROGRESS_LABELS } from "../plan-beta/labels"
import type { LogEntryType } from "../log-entry/shared"
import type { CalendarReadiness } from "../../domain/calendar-context"
import type { HomeCycleDay, HomeWeek } from "../../domain/home-board"
import type { InstantPlanEntry } from "../../domain/instant-plan-contract"
import { CycleBars, EventChoices, ExampleBoard, HomeBoard, WeekBoard, WorkoutHeadline } from "./HomeBoard"
import type { AccountPlanStatus } from "../../domain/account/account-plan-service"
import "../../styles/home-hub.css"

export function nextTrainingPrescriptionLabel(session: HomeSession): string {
  const p = session.prescription
  if (p.kind === "RPE_TIME_RANGE" && p.catalogWorkout && !resolveCatalogBinding(p.catalogWorkout)) return "훈련 내용 확인 필요"
  return sessionWorkoutNotation(session, "PLAIN")
}

function HomeWorkout({ session }: { session: HomeSession }) {
  const p = session.prescription
  const calculation = p.kind === "RPE_TIME_RANGE" && p.catalogWorkout ? resolveCatalogBinding(p.catalogWorkout) : null
  const total = calculation?.totals.seconds
  const title = sessionLabel(session)
  const content = <p className="home-hub__training-main">{nextTrainingPrescriptionLabel(session)}</p>
  if (p.kind === "PACE_TARGET") {
    const count = p.setCount > 1 ? `${p.repetitionsPerSet}회씩 ${p.setCount}세트` : `${p.repetitionsPerSet}회`
    return <WorkoutPeek title={title} meta={count}>{content}</WorkoutPeek>
  }
  if (p.kind === "ADJUSTED_METHOD" || p.kind === "ADJUSTED_METHOD_V3") {
    return <WorkoutPeek title={title}>{content}</WorkoutPeek>
  }
  if (!total || calculation?.unavailable.length || calculation?.unresolved.length) {
    return <WorkoutHeadline name={title} notation={nextTrainingPrescriptionLabel(session)} />
  }
  return <WorkoutPeek title={title} meta={total.minimum === total.maximum ? notationTime(total.maximum, "PLAIN")
    : notationTime(total.minimum, "PLAIN") + "~" + notationTime(total.maximum, "PLAIN")}>
    {content}
  </WorkoutPeek>
}

function DayStamp({ date }: { date: string }) {
  return <time className="home-hub__date-a11y" dateTime={date}>{Number(date.slice(5, 7))}월 {Number(date.slice(8))}일</time>
}

type TrainingHomeProps = {
  readonly model: TrainingHomeViewModel
  readonly onWriteLog?: (entryType?: LogEntryType) => void
  readonly onOpenArchive?: () => void
  readonly onOpenToday?: () => void
  readonly onOpenGuide?: () => void
  readonly onOpenPlan?: () => void
  /** Opens the plan questions with the event already answered. */
  readonly onStartPlan?: (eventDistanceM: InstantPlanEntry["eventDistanceM"]) => void
  /** The stretch of the plan around today, drawn as bars. */
  readonly cycle?: readonly HomeCycleDay[] | null
  /** This week from the athlete's own journal. Absent while the journal cannot be read. */
  readonly week?: HomeWeek | null
  readonly onOpenTrends?: () => void
  readonly onOpenOracle?: (topic: OracleTopicId) => void
  readonly onOpenMore?: () => void
  readonly onOpenContent?: () => void
  readonly onOpenRewards?: () => void
  readonly onOpenNextTraining?: () => void
  readonly onOpenTrainingSession?: (session: HomeSession) => void
  /** Opens the quick log already linked to this planned session. Nothing is saved by opening it. */
  readonly onWriteTrainingSession?: (session: HomeSession) => void
  readonly sessionRecords?: ReadonlyMap<string, HomeSessionRecord>
  readonly onOpenSessionRecord?: (record: HomeSessionRecord) => void
  readonly safetyNotice?: ReactNode
  readonly announcement?: ReactNode
  readonly oraclePreview?: ReactNode
  readonly oraclePreviewLabel?: string
  readonly recordStart?: ReactNode
  readonly accountEntry?: ReactNode
  readonly recentJournal?: ReactNode
  readonly installSuggestion?: ReactNode
  readonly inlineMemo?: ReactNode
  /** An unfinished or just saved memo stays on screen even when the app is otherwise empty. */
  readonly memoInUse?: boolean
  /** Account facts and connection problems are never hidden behind the first question. */
  readonly keepRecordStart?: boolean
  readonly planReadiness?: AccountPlanStatus | "ERROR" | "EVIDENCE_REQUIRED"
  readonly journalReadiness?: CalendarReadiness
  readonly introductionAllowed?: boolean
  readonly introductionReady?: boolean
}

export function TrainingHome({
  model, onWriteLog, onOpenArchive, onOpenToday, onOpenPlan, onStartPlan, cycle = null, week = null,
  onOpenOracle, onOpenMore, onOpenContent, onOpenRewards, onOpenTrainingSession, onWriteTrainingSession, sessionRecords, onOpenSessionRecord,
  safetyNotice, announcement, accountEntry, recentJournal, installSuggestion, inlineMemo, memoInUse = false, keepRecordStart = false, recordStart, planReadiness = "READY",
  journalReadiness = "READY",
}: TrainingHomeProps) {
  // The model requests the first-record example only when no dated journal is visible.
  const hasJournalHistory = !model.showMinjiPrompt
  const welcome = model.homeMode === "WELCOME"
  const title = useRef<HTMLHeadingElement>(null)
  const start = welcome && !model.hasPlan && (planReadiness === "READY" || planReadiness === "EMPTY") && journalReadiness === "READY" && !safetyNotice && onOpenPlan
  // Once touched, the memo never disappears under the person writing it.
  const [memoTouched, setMemoTouched] = useState(false)
  const memoHidden = Boolean(start) && !memoInUse && !memoTouched
  const trainingShown = !start && model.hasPlan !== false && (planReadiness === "READY" || planReadiness === "EMPTY")
  // Never two filled buttons: on a training day the planned session owns the main action.
  const plannedToday = trainingShown && onWriteTrainingSession && model.trainingDays?.[0]?.sessions.some(({ session }) => session.role !== "REST")
  const homeTitle = <AppHeading ref={title} tabIndex={-1} id="home-hub-title" variant="hero" accent className="sr-only">훈련과 기록</AppHeading>
  const analysisEntry = onOpenOracle && <button type="button" className="category-shortcut" data-category="oracle" aria-label="경기 기록 비교" onClick={() => onOpenOracle("level")}>
    <CategoryIcon category="oracle" icon={TrendingUp} />
    <span className="category-shortcut__label">기록 비교</span>
  </button>
  const shortcuts: CategoryShortcutItem[] = []
  if (onOpenContent) shortcuts.push({ id: "training-guide", category: "training", icon: BookOpen, label: "훈련법", accessibleLabel: "훈련법 읽기", onClick: onOpenContent })
  if (onOpenRewards) shortcuts.push({ id: "decoration", category: "journal", icon: Palette, label: "꾸미기", accessibleLabel: "일지 꾸미기", onClick: onOpenRewards })

  return (
    <div className="home-hub" data-start={start ? "ready" : undefined}>
      <header className="home-hub__header">
        <div className="home-hub__identity"><div className="home-hub__identity-copy">
          <div className="home-hub__brand">TRAINORACLE</div>
        </div>
        </div>
        <div className="home-hub__header-actions">
          {accountEntry}
          <button className="home-hub__more" data-install-shortcut-return="home" type="button" onClick={onOpenMore} aria-label="더보기" title="전체 메뉴">
            <LayoutGrid aria-hidden="true" size={21} />
          </button>
        </div>
      </header>
      {safetyNotice}
      {homeTitle}

      {start ? <><ExampleBoard onOpenPlan={start} /><EventChoices onChoose={onStartPlan ?? (() => start())} /></>
        : model.hasPlan === false && (planReadiness === "READY" || planReadiness === "EMPTY")
          ? <WeekBoard week={journalReadiness === "READY" ? week : null} today={model.trainingDays?.[0]?.date ?? ""} onOpenPlan={onOpenPlan} />
          : <DatedTraining model={model} readiness={planReadiness} cycle={cycle} onOpenPlan={onOpenPlan} onOpenSession={onOpenTrainingSession}
            onWriteSession={onWriteTrainingSession} records={sessionRecords} onOpenRecord={onOpenSessionRecord} />}
      <section className="home-hub__work-area" aria-labelledby="home-record-title">
        <div className="home-hub__section-heading"><AppHeading as="h2" variant="section" id="home-record-title" className="sr-only">오늘의 기록</AppHeading>
          {journalReadiness === "READY" && model.todayRecordCount > 0 && <button type="button" onClick={onOpenToday}>남긴 기록 {model.todayRecordCount}개<ChevronRight aria-hidden="true" size={16} /></button>}
        </div>
        {journalReadiness === "READY" && model.briefing !== "" && <p className="home-hub__briefing" aria-label="오늘 기록 요약">{model.briefing}</p>}
        {<div className="home-hub__record-options">
          {onWriteLog && <button type="button" className="home-hub__workout-entry track-control" data-category="record" data-primary={(!start && !plannedToday) || undefined}
            aria-label="운동 내용도 기록하기" onClick={() => onWriteLog("quick-session")}>
            <PenLine size={20} aria-hidden="true" />
            <span>{plannedToday ? "다른 운동 기록" : "운동 기록하기"}</span>
          </button>}
          {(!start || keepRecordStart) && recordStart}
        </div>}
        <div hidden={memoHidden} onFocusCapture={() => setMemoTouched(true)}>{inlineMemo}</div>
      </section>

      {model.homeMode !== "WELCOME" && hasJournalHistory && <section className="home-hub__summary">
        {!recentJournal && <div className="home-hub__section-heading">
          <AppHeading as="h2" variant="section" id="home-hub-summary-title">최근 하루 기록</AppHeading>
          {onOpenArchive && <button type="button" onClick={onOpenArchive}>전체 기록 보기<ChevronRight aria-hidden="true" size={16} /></button>}
        </div>}
        {recentJournal}
        {!recentJournal && <CategoryCard variant="row" category="journal" title="최근 기록" description={model.journalSummary} onClick={onOpenArchive} />}
      </section>}

      {!start && (analysisEntry || shortcuts.length > 0) && <div className="track-shortcuts">
        {analysisEntry}
        <CategoryShortcuts className="home-hub__shortcuts" label="홈 바로가기" items={shortcuts} />
      </div>}

      {!start && (announcement || installSuggestion) && <aside className="home-hub__announcements" aria-label="소식과 설치 안내">{announcement}{installSuggestion}</aside>}

    </div>
  )
}

function DatedTraining({ model, readiness, cycle, onOpenPlan, onOpenSession, onWriteSession, records, onOpenRecord }: {
  model: TrainingHomeViewModel
  readiness: NonNullable<TrainingHomeProps["planReadiness"]>
  cycle: readonly HomeCycleDay[] | null
  onOpenPlan?: () => void
  onOpenSession?: ((session: HomeSession) => void) | undefined
  onWriteSession?: ((session: HomeSession) => void) | undefined
  records?: ReadonlyMap<string, HomeSessionRecord> | undefined
  onOpenRecord?: ((record: HomeSessionRecord) => void) | undefined
}) {
  const notices: Partial<Record<NonNullable<TrainingHomeProps["planReadiness"]>, string>> = {
    EVIDENCE_REQUIRED: "보관한 계획의 출처 확인이 필요해요. 원본과 진행 기록을 먼저 확인해 주세요.",
    IDLE: "훈련 계획을 확인하고 있어요.", LOADING: "훈련 계획을 확인하고 있어요.",
    PENDING: "계획의 계정 저장을 기다리고 있어요. 아직 계정 저장이 완료되지 않았어요.",
    CONFLICT: "다른 기기의 계획 수정과 겹쳤어요. 계획에서 사용할 내용을 확인해 주세요.",
    AUTH_REQUIRED: "계획을 확인하려면 다시 로그인해 주세요.",
    INVALID: "보관한 계획을 확인할 수 없어요. 계획에서 원본을 확인해 주세요.",
    REJECTED: "계정에 계획을 저장하지 못했어요. 계획에서 보관 상태를 확인해 주세요.",
    FAILED: "계획을 불러오지 못했어요. 훈련 계획에서 다시 확인해 주세요.",
    ERROR: "저장된 계획을 확인하지 못했어요. 훈련 계획에서 다시 확인해 주세요.",
  }
  if (readiness !== "READY" && readiness !== "EMPTY") return <HomeBoard onOpenPlan={onOpenPlan}>
    <p className="home-board__notice" role={readiness === "IDLE" || readiness === "LOADING" || readiness === "PENDING" || readiness === "EVIDENCE_REQUIRED" ? "status" : "alert"}>{notices[readiness]}</p>
  </HomeBoard>
  const [today, tomorrow] = model.trainingDays ?? []
  const work = (day: HomeTrainingDay | undefined) => day?.sessions.filter(({ session }) => session.role !== "REST") ?? []
  const recordOf = (session: HomeSession) => records?.get(homeSessionKey(session))
  const todayWork = work(today)
  // One main action per day: the first session that still has no journal.
  const next = todayWork.find(({ session }) => !recordOf(session))?.session
  const later = todayWork.length === 0 ? model.nextTraining : null
  const slots = (day: HomeTrainingDay) => day.sessions.map(({ session, progress }) => {
    const record = day === today && session.role !== "REST" ? recordOf(session) : undefined
    return <div className={`home-hub__training-slot${session.role === "REST" ? " home-hub__training-slot--rest" : ""}`} key={homeSessionKey(session)}>
      <div className="home-hub__training-meta"><TrainingRole session={session} />{progress !== null && <strong>{PROGRESS_LABELS[progress as keyof typeof PROGRESS_LABELS] ?? `진행 상태 ${progress}`}</strong>}</div>
      {session.role !== "REST" && <HomeWorkout session={session} />}
      {record && <p className="home-hub__session-record" data-performed={record.performed}>{record.performed && <CheckCircle2 size={18} aria-hidden="true" />}<span>{record.label}{record.facts && <strong>{record.facts}</strong>}</span></p>}
    </div>
  })
  const detail = (day: HomeTrainingDay, session: HomeSession, label = "훈련 상세") => onOpenSession && <button type="button" className="home-hub__text-action" aria-label={`${day.date} ${sessionSlotLabel(session.slot)} 훈련 상세`}
    onClick={() => onOpenSession(session)}>{label}</button>
  return <HomeBoard onOpenPlan={onOpenPlan}>
    <div className="home-hub__training-days">
      {today && <article className="home-hub__training-day" aria-label="오늘 훈련">
        <h3 className="home-board__when">오늘<DayStamp date={today.date} /></h3>
        <div className="home-board__body">
          <div data-slots={todayWork.length}>
            {today.sessions.length === 0 ? <p className="home-hub__training-empty">예정된 훈련이 없어요.</p>
              : <>{todayWork.length === 0 && <p className="home-board__amount">휴식</p>}{slots(today)}</>}
            {later && <p className="home-board__later">다음 훈련<DayDate date={later.date} /><span>{sessionLabel(later.session)} {workoutHeadline(nextTrainingPrescriptionLabel(later.session)).amount}</span></p>}
          </div>
          {cycle && <CycleBars days={cycle} today={today.date} recorded={key => records?.has(key) ?? false} />}
        </div>
        {todayWork.length > 0 && (onWriteSession || onOpenSession || onOpenRecord) && <div className="home-board__actions">{todayWork.map(({ session }) => {
          const record = recordOf(session), slot = sessionSlotLabel(session.slot), shown = todayWork.length > 1 ? `${slot} ` : ""
          return <div className="home-hub__session-actions" key={homeSessionKey(session)}>
            {record && onOpenRecord && <button type="button" className="home-hub__session-log" aria-label={`${slot} 훈련 기록 보기`} onClick={() => onOpenRecord(record)}>{shown}기록 보기</button>}
            {!record && onWriteSession && <button type="button" className="home-hub__session-log" data-primary={session === next || undefined}
              aria-label={`${slot} 훈련 기록하기`} onClick={() => onWriteSession(session)}>{shown}훈련 기록하기</button>}
            {detail(today, session, shown ? `${shown}상세` : undefined)}
          </div>
        })}</div>}
      </article>}
      {/* Today leads. Tomorrow opens by itself only when today asks for nothing. */}
      {tomorrow && (today?.sessions.length || tomorrow.sessions.length) ? <article className="home-hub__training-day home-hub__training-day--next" aria-label="내일 훈련">
        {work(tomorrow).length === 0 ? <><h3>내일<DayStamp date={tomorrow.date} /></h3>{tomorrow.sessions.length === 0 ? <p className="home-hub__training-empty">예정된 훈련이 없어요.</p> : slots(tomorrow)}</>
          : <details className="home-hub__next-day" open={todayWork.length === 0}>
            <summary><h3>내일<DayStamp date={tomorrow.date} /></h3><span className="home-hub__next-day-roles">{tomorrow.sessions.map(({ session }) => <TrainingRole key={homeSessionKey(session)} session={session} />)}</span><ChevronDown size={18} aria-hidden="true" /></summary>
            {slots(tomorrow)}
            <div className="home-hub__session-actions">{work(tomorrow).map(({ session }) => <Fragment key={homeSessionKey(session)}>{detail(tomorrow, session)}</Fragment>)}</div>
          </details>}
      </article> : null}
    </div>
  </HomeBoard>
}

function DayDate({ date }: { readonly date: string }) {
  return <time dateTime={date}>{Number(date.slice(5, 7))}월 {Number(date.slice(8))}일</time>
}

function TrainingRole({ session }: { readonly session: HomeSession }) {
  const tone = plannedCalendarTone(session)
  return <span className="home-hub__training-role" data-tone={tone}><CalendarRoleIcon tone={tone} />{sessionSlotLabel(session.slot)} · {CALENDAR_TRAINING_LABELS[tone]}</span>
}
