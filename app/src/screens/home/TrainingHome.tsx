import { CheckCircle2, ChevronDown, ChevronRight, LayoutGrid, PenLine } from "lucide-react"
import { useId, useRef, useState, type ReactNode } from "react"
import { TrackStart } from "../../components/TrackStart"
import { ContextualIllustration } from "../../components/ContextualIllustration"
import { CategoryCard } from "../../components/CategoryCard"
import { CompanionMotion } from "../../components/CompanionMotion"
import { CalendarRoleIcon } from "../../components/CalendarTrainingMark"
import { CategoryShortcuts, type CategoryShortcutItem } from "../../components/CategoryShortcuts"
import type { HomeSession, TrainingHomeViewModel } from "../../domain/home-view-model"
import { homeSessionKey, type HomeSessionRecord } from "../../domain/home-session-records"
import { AppHeading } from "../../components/AppHeading"
import type { OracleTopicId } from "../../domain/oracle-exploration"
import { sessionWorkoutNotation } from "../../domain/workout-notation"
import { resolveCatalogBinding } from "@impl/prescription/catalog-session-binding"
import { CALENDAR_TRAINING_LABELS, plannedCalendarTone } from "../../domain/calendar-training-presentation"
import { sessionLabel, sessionSlotLabel, PROGRESS_LABELS } from "../plan-beta/labels"
import type { LogEntryType } from "../log-entry/shared"
import type { CalendarReadiness } from "../../domain/calendar-context"
import { HomeIdentityArtwork } from "./HomeIntroduction"
import type { AccountPlanStatus } from "../../domain/account/account-plan-service"
import "../../styles/home-hub.css"

export function nextTrainingPrescriptionLabel(session: HomeSession): string {
  const p = session.prescription
  if (p.kind === "RPE_TIME_RANGE" && p.catalogWorkout && !resolveCatalogBinding(p.catalogWorkout)) return "훈련 내용 확인 필요"
  return sessionWorkoutNotation(session, "PLAIN")
}

type TrainingHomeProps = {
  readonly model: TrainingHomeViewModel
  readonly onWriteLog?: (entryType?: LogEntryType) => void
  readonly onOpenArchive?: () => void
  readonly onOpenToday?: () => void
  readonly onOpenGuide?: () => void
  readonly onOpenPlan?: () => void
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
  model, onWriteLog, onOpenArchive, onOpenToday, onOpenPlan,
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
  const compactTitle = model.hasPlan
  const homeTitle = <AppHeading ref={title} tabIndex={-1} id="home-hub-title" variant="hero" accent className="sr-only">훈련과 기록</AppHeading>
  const analysisEntry = onOpenOracle && <button type="button" className="category-shortcut" data-category="oracle" aria-label="경기 기록 비교" onClick={() => onOpenOracle("level")}>
    <ContextualIllustration image="analysis-lens" className="category-shortcut__illustration" />
    <span className="category-shortcut__label">기록 비교</span>
  </button>
  const shortcuts: CategoryShortcutItem[] = []
  if (onOpenContent) shortcuts.push({ id: "training-guide", category: "training", illustration: "plan-notebook", label: "훈련법", accessibleLabel: "훈련법 읽기", onClick: onOpenContent })
  if (onOpenRewards) shortcuts.push({ id: "decoration", category: "journal", illustration: "decorating-kit-v2", label: "꾸미기", accessibleLabel: "일지 꾸미기", onClick: onOpenRewards })

  return (
    <div className="home-hub" data-start={start ? "ready" : undefined}>
      <header className="home-hub__header">
        <div className="home-hub__identity"><HomeIdentityArtwork /><div className="home-hub__identity-copy">
          <div className="home-hub__brand">TRAINORACLE</div>
          {compactTitle && homeTitle}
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

      {start ? <TrackStart onStart={start} onRecord={onWriteLog && (() => onWriteLog("quick-session"))} onDecorate={onOpenRewards}>어디로 갈까요?</TrackStart>
        : !compactTitle && <section className="home-hub__intro" aria-labelledby="home-hub-title">{homeTitle}</section>}

      {!start && <DatedTraining model={model} readiness={planReadiness} onOpenPlan={onOpenPlan} onOpenSession={onOpenTrainingSession}
        onWriteSession={onWriteTrainingSession} records={sessionRecords} onOpenRecord={onOpenSessionRecord} />}
      <section className="home-hub__work-area" aria-labelledby="home-record-title">
        <div className="home-hub__section-heading"><AppHeading as="h2" variant="section" id="home-record-title" className="sr-only">오늘의 기록</AppHeading>
          {journalReadiness === "READY" && model.todayRecordCount > 0 && <button type="button" onClick={onOpenToday}>남긴 기록 {model.todayRecordCount}개<ChevronRight aria-hidden="true" size={16} /></button>}
        </div>
        {journalReadiness === "READY" && model.briefing !== "" && <p className="home-hub__briefing" aria-label="오늘 기록 요약">{model.briefing}</p>}
        {(!start || keepRecordStart) && <div className="home-hub__record-options">
          {!start && onWriteLog && <button type="button" className="home-hub__workout-entry track-control" data-category="record"
            aria-label="운동 내용도 기록하기" onClick={() => onWriteLog("quick-session")}>
            <ContextualIllustration image="record-stopwatch" />
            <span>운동 기록하기</span>
            <ChevronRight size={16} aria-hidden="true" />
          </button>}
          {recordStart}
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

function DatedTraining({ model, readiness, onOpenPlan, onOpenSession, onWriteSession, records, onOpenRecord }: {
  model: TrainingHomeViewModel
  readiness: NonNullable<TrainingHomeProps["planReadiness"]>
  onOpenPlan?: () => void
  onOpenSession?: ((session: HomeSession) => void) | undefined
  onWriteSession?: ((session: HomeSession) => void) | undefined
  records?: ReadonlyMap<string, HomeSessionRecord> | undefined
  onOpenRecord?: ((record: HomeSessionRecord) => void) | undefined
}) {
  const id = useId()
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
  return <section className="home-hub__training" aria-labelledby={`${id}-heading`}>
    <AppHeading as="h2" variant="section" id={`${id}-heading`}>
      {onOpenPlan ? <button className="home-hub__plan-entry" type="button" onClick={onOpenPlan}>훈련 계획<ChevronRight aria-hidden="true" size={16} /></button> : "훈련 계획"}
    </AppHeading>
    {readiness !== "READY" && readiness !== "EMPTY" ? <p role={readiness === "IDLE" || readiness === "LOADING" || readiness === "PENDING" || readiness === "EVIDENCE_REQUIRED" ? "status" : "alert"}>{notices[readiness]}</p>
      : model.hasPlan === false ? null
      : <div className="home-hub__training-days">{model.trainingDays?.map((day, index) => {
        const today = index === 0
        const work = day.sessions.filter(({ session }) => session.role !== "REST")
        const recorded = work.flatMap(({ session }) => records?.get(homeSessionKey(session)) ?? [])
        const finished = today && work.length > 0 && recorded.length === work.length
        // One main action per day: the first session that still has no journal.
        const next = today ? work.find(({ session }) => !records?.has(homeSessionKey(session)))?.session : undefined
        const heading = <h3>{today ? "오늘" : "내일"}<time dateTime={day.date}>{Number(day.date.slice(5, 7))}월 {Number(day.date.slice(8))}일</time></h3>
        const slots = day.sessions.length === 0 ? <p className="home-hub__training-empty">예정된 훈련이 없어요.</p>
          : day.sessions.map(({ session, progress }) => {
            const record = today && session.role !== "REST" ? records?.get(homeSessionKey(session)) : undefined
            const slot = sessionSlotLabel(session.slot)
            return <div className={`home-hub__training-slot${session.role === "REST" ? " home-hub__training-slot--rest" : ""}`} key={homeSessionKey(session)}>
              <div className="home-hub__training-meta"><TrainingRole session={session} />{progress !== null && <strong>{PROGRESS_LABELS[progress as keyof typeof PROGRESS_LABELS] ?? `진행 상태 · ${progress}`}</strong>}</div>
              {session.role !== "REST" && <><h4>{sessionLabel(session)}</h4><p className="home-hub__training-main">{nextTrainingPrescriptionLabel(session)}</p></>}
              {record && <p className="home-hub__session-record"><CheckCircle2 size={18} aria-hidden="true" /><span>{record.label}{record.facts && <strong>{record.facts}</strong>}</span></p>}
              {session.role !== "REST" && <div className="home-hub__session-actions">
                {record && onOpenRecord && <button type="button" className="home-hub__session-log" aria-label={`${slot} 훈련 기록 보기`} onClick={() => onOpenRecord(record)}>기록 보기<ChevronRight size={18} aria-hidden="true" /></button>}
                {today && !record && onWriteSession && <button type="button" className="home-hub__session-log" data-primary={session === next || undefined}
                  aria-label={`${slot} 훈련 기록하기`} onClick={() => onWriteSession(session)}><PenLine size={18} aria-hidden="true" />훈련 기록하기</button>}
                {onOpenSession && <button type="button" className="home-hub__text-action" aria-label={`${day.date} ${slot} 훈련 상세`} onClick={() => onOpenSession(session)}>훈련 상세<ChevronRight size={16} aria-hidden="true" /></button>}
              </div>}
            </div>
          })
        const todayHasWork = model.trainingDays?.[0]?.sessions.some(({ session }) => session.role !== "REST") ?? false
        return <article className="home-hub__training-day" key={day.date} aria-label={`${today ? "오늘" : "내일"} 훈련`}>
          {today && (finished && recorded.every(record => record.performed)
            ? <span className="home-hub__today-art home-hub__today-art--done"><CompanionMotion motion="nod" autoPlay size={64} /></span>
            : <ContextualIllustration className="home-hub__today-art" size="medium"
              image={!day.sessions.length ? "plan-notebook" : work.length > 0 ? "running-shoe" : "preference-refresh"} />)}
          {/* Today leads. Tomorrow opens by itself only when today asks for nothing. */}
          {today || work.length === 0 ? <>{heading}{slots}</>
            : <details className="home-hub__next-day" open={!todayHasWork}>
              <summary>{heading}<span className="home-hub__next-day-roles">{day.sessions.map(({ session }) => <TrainingRole key={homeSessionKey(session)} session={session} />)}</span><ChevronDown size={18} aria-hidden="true" /></summary>
              {slots}
            </details>}
        </article>
      })}</div>}
  </section>
}

function TrainingRole({ session }: { readonly session: HomeSession }) {
  const tone = plannedCalendarTone(session)
  return <span className="home-hub__training-role" data-tone={tone}><CalendarRoleIcon tone={tone} />{sessionSlotLabel(session.slot)} · {CALENDAR_TRAINING_LABELS[tone]}</span>
}
