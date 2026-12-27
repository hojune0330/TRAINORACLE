import { useId } from "react"
import type { ReactNode, Ref } from "react"
import type {
  InstantPlanActionState,
  InstantPlanDaySummary,
  InstantPlanRecommendation,
} from "../../domain/instant-plan-contract"
import { ChevronDown, SlidersHorizontal } from "lucide-react"
import "./instant-plan.css"
import { nextActionFeedback } from "../next-action"
import { RecommendationCalendar } from "./RecommendationCalendar"
import { IncompleteWorkoutNotice } from "./IncompleteWorkoutNotice"
import { AppHeading } from "../AppHeading"

export type InstantPlanRecommendationViewProps = {
  readonly recommendation: InstantPlanRecommendation
  readonly actionState: InstantPlanActionState
  readonly onStart: (id: string) => void
  readonly onShowAlternatives?: () => void
  readonly onEditSchedule?: () => void
  readonly onRetry?: () => void
  readonly recoveryRef?: Ref<HTMLElement>
  readonly anchorLabel?: string
  readonly goalLabel?: string
  readonly programPurposeLabel?: string
  readonly workoutLabel?: string
  readonly workoutLabelTitle?: string
  readonly onEditWorkout?: () => void
  readonly startLabel?: string
  readonly blockedAction?: { readonly label: string; readonly onClick: () => void }
  /** The one thing left to answer. It takes the place of the status and the start action. */
  readonly question?: ReactNode
  readonly conditionReviewLabel?: string
  readonly conditionReviewDisabled?: boolean
  readonly onReviewCondition?: () => void
  readonly scheduleReview?: ReactNode
  readonly showSupportingDetails?: boolean
  readonly beforeStart?: ReactNode
  /** What pressing the start action does. Shown beside it and read with it. */
  readonly startNote?: string
  /** The selected candidate's execution facts, before the full calendar. */
  readonly executionSummary?: ReactNode
  readonly afterStart?: ReactNode
  readonly methodChoice?: ReactNode
  /** Quick choices right above the schedule they change. */
  readonly choices?: ReactNode
  readonly periodInSummary?: boolean
  /** The selected candidate's prescription calendar, replacing the generic projection. */
  readonly calendar?: ReactNode
  /** With a toggle, everything that is not the start decision sits behind one line. */
  readonly moreOpen?: boolean
  readonly onMoreToggle?: (open: boolean) => void
}

const roleLabels: Record<InstantPlanDaySummary["sessions"][number]["role"], string> = {
  MAIN: "핵심 훈련",
  BASE: "기초 지구력",
  REC: "회복",
  OFF: "휴식",
  OTHER: "훈련",
}

/** The integration boundary owns eligibility, recommendation selection and saving. */
export function InstantPlanRecommendationView({
  recommendation,
  actionState,
  onStart,
  onShowAlternatives,
  onEditSchedule,
  onRetry,
  recoveryRef,
  anchorLabel,
  goalLabel,
  programPurposeLabel,
  workoutLabel,
  workoutLabelTitle,
  onEditWorkout,
  startLabel,
  blockedAction,
  question,
  conditionReviewLabel,
  conditionReviewDisabled,
  onReviewCondition,
  scheduleReview,
  showSupportingDetails = true,
  beforeStart,
  startNote,
  executionSummary,
  afterStart,
  methodChoice,
  choices,
  periodInSummary,
  calendar,
  moreOpen,
  onMoreToggle,
}: InstantPlanRecommendationViewProps) {
  const headingId = useId()
  const actionStatusId = useId()
  const actionRecoveryId = useId()
  const startNoteId = useId()
  const saving = actionState.kind === "SAVING"
  const waiting = saving || actionState.kind === "PENDING"
  const ready = actionState.kind === "READY"
  const status = saving
    ? "계획을 저장하고 있어요. 저장이 확인될 때까지 기다려 주세요."
    : actionState.kind === "READY" ? null : actionState.message
  const startAction = <div className="instant-plan__actions instant-plan__start-action">
    <button
      {...nextActionFeedback}
      className={`instant-plan__button${actionState.kind === "BLOCKED" && blockedAction ? " next-action" : ""}`}
      type="button"
      disabled={!ready && !(actionState.kind === "BLOCKED" && blockedAction)}
      aria-describedby={[status !== null && actionStatusId, startNote && startNoteId].filter(Boolean).join(" ") || undefined}
      onClick={() => {
        if (ready) onStart(recommendation.id)
        else if (actionState.kind === "BLOCKED") blockedAction?.onClick()
      }}
    >{saving ? "저장 중" : actionState.kind === "BLOCKED" && blockedAction ? blockedAction.label : startLabel ?? "이 일정으로 시작"}</button>
  </div>

  return (
    <section className="instant-plan instant-plan--recommendation" aria-labelledby={periodInSummary ? undefined : headingId}
      aria-label={periodInSummary ? recommendation.title : undefined}>
      {!periodInSummary && <AppHeading as="h2" accent id={headingId} className="instant-plan__heading">{recommendation.title}</AppHeading>}
      {recommendation.source.kind === "CREATOR" && (
        <p className="instant-plan__source">
          {recommendation.creatorLabel || "선택한 제작자 프로그램"}
        </p>
      )}
      {!periodInSummary && <p className="instant-plan__hint"><span>{recommendation.periodLabel}</span>, 훈련 <span>{recommendation.sessionCount}회</span></p>}
      {question}
      {anchorLabel && !question && <p className="instant-plan__source"><span>기준 기록</span> <span>{anchorLabel}</span></p>}
      {!showSupportingDetails && goalLabel && !anchorLabel && !question && <p className="instant-plan__source">
        <span>내 목표</span> <span>{goalLabel}</span>. <span>목표는 지금 실력이 아니에요.</span></p>}
      {recommendation.guidanceNotice && <IncompleteWorkoutNotice detail={recommendation.guidanceNotice} />}
      {conditionReviewLabel && onReviewCondition && <button className="instant-plan__secondary"
        type="button" disabled={conditionReviewDisabled ?? !ready} onClick={onReviewCondition}>{conditionReviewLabel}</button>}

      {status !== null && !question && (
        <section
          id={actionRecoveryId}
          className="instant-plan__save-recovery"
          aria-label="계획 저장 상태"
          ref={recoveryRef}
          tabIndex={-1}
        >
          <p
            id={actionStatusId}
            className={actionState.kind === "FAILED" || actionState.kind === "BLOCKED" ? "instant-plan__error" : "instant-plan__status"}
            role={actionState.kind === "FAILED" || actionState.kind === "BLOCKED" ? "alert" : "status"}
          >{status}</p>
          {actionState.kind === "FAILED" && onRetry && (
            <div className="instant-plan__save-recovery-actions">
              <button className="instant-plan__secondary" type="button" onClick={onRetry}>저장 다시 시도</button>
            </div>
          )}
        </section>
      )}
      {scheduleReview}
      {executionSummary ?? <dl className="instant-plan__summary">
        <div><dt>첫 훈련</dt><dd>{recommendation.firstSessionLabel}</dd></div>
        {workoutLabel && <div><dt>{workoutLabelTitle ?? "처방 훈련"}</dt><dd>{workoutLabel}</dd></div>}
      </dl>}
      {beforeStart}
      {/* Full prescription calendars can be long lists. Required facts stay above
          the action; browsing every date is not another acceptance requirement. */}
      <div className="instant-plan__decision">
      {!question && startAction}
      {startNote && !question && <p id={startNoteId} className="instant-plan__hint instant-plan__start-note">{startNote}</p>}
      {onEditWorkout && <div className="instant-plan__actions">
        <button className="instant-plan__secondary" type="button" disabled={waiting} onClick={onEditWorkout}>
          훈련 조절
        </button>
      </div>}
      </div>
      {methodChoice}
      <MoreDetails open={moreOpen} onToggle={onMoreToggle}>
      {choices}
      {!onMoreToggle && afterStart}
      <section aria-label="이번 일정">
        {!onMoreToggle && <h3>이번 일정</h3>}
        {calendar ?? (recommendation.days.length === 0 ? (
          <p className="instant-plan__status">표시할 일정이 없어요.</p>
        ) : (
          <RecommendationCalendar identity={recommendation.id} days={recommendation.days} />
        ))}
      </section>
      {/* The row says "see the schedule, then change it", so the schedule comes first. */}
      {onMoreToggle && afterStart}
      </MoreDetails>
      {showSupportingDetails && <details className="instant-plan__disclosure">
        <summary>전체 훈련 시간·목표</summary>
        <InstantPlanRecommendationFacts recommendation={recommendation} goalLabel={goalLabel} programPurposeLabel={programPurposeLabel} />
      </details>}
      {showSupportingDetails && (onEditSchedule || onShowAlternatives) && <details className="instant-plan__disclosure">
        <summary>일정·훈련 바꾸기</summary>
        <div className="instant-plan__actions">
        {onEditSchedule && (
          <button className="instant-plan__secondary" type="button" disabled={waiting} onClick={onEditSchedule}>
            시작일·훈련일 바꾸기
          </button>
        )}
        {onShowAlternatives && (
          <button className="instant-plan__secondary" type="button" disabled={waiting} onClick={onShowAlternatives}>
            다른 계획 보기
          </button>
        )}
        </div>
      </details>}

      {showSupportingDetails && recommendation.days.length > 0 && (
        <details className="instant-plan__disclosure">
          <summary>전체 훈련 내용</summary>
          <ol className="instant-plan__sessions">
            {recommendation.days.map(day => (
              <li className="instant-plan__day" key={day.date}>
                <h4><time dateTime={day.date}>{day.date}</time> · {day.dayLabel}</h4>
                {day.sessions.length === 0 ? <p>상세 훈련 없음</p> : (
                  <ul className="instant-plan__sessions">
                    {day.sessions.map(session => (
                      <li key={session.id}>
                        {session.slotLabel} · {roleLabels[session.role]} · {session.title}
                        {session.notation && <p>{session.notation}</p>}
                      </li>
                    ))}
                  </ul>
                )}
              </li>
            ))}
          </ol>
        </details>
      )}
      {showSupportingDetails && recommendation.reason && (
        <details className="instant-plan__disclosure">
          <summary>추천 이유</summary>
          <p>{recommendation.reason}</p>
        </details>
      )}
    </section>
  )
}

/** Everything that is not the start decision. Without a toggle the content stays open as before. */
function MoreDetails({ open, onToggle, children }: { readonly open: boolean | undefined; readonly onToggle: ((open: boolean) => void) | undefined; readonly children: ReactNode }) {
  if (!onToggle) return <>{children}</>
  return <details className="instant-plan__disclosure instant-plan__more coach-disclosure" open={open}
    onToggle={event => { if (event.target === event.currentTarget) onToggle(event.currentTarget.open) }}>
    <summary><SlidersHorizontal size={17} aria-hidden="true" />일정 보고 바꾸기<ChevronDown size={17} aria-hidden="true" /></summary>
    {children}
  </details>
}

export function InstantPlanRecommendationFacts({ recommendation, goalLabel, programPurposeLabel }: Pick<InstantPlanRecommendationViewProps, "recommendation" | "goalLabel" | "programPurposeLabel">) {
  return <>
    <dl className="instant-plan__summary">
      <div className="instant-plan__burden"><dt>훈련 횟수</dt><dd>{recommendation.sessionCount}회</dd></div>
      <div className="instant-plan__burden"><dt>훈련 시간</dt><dd>{recommendation.durationLabel}</dd></div>
      {goalLabel && <div><dt>내 목표</dt><dd>{goalLabel}</dd></div>}
      {programPurposeLabel && <div><dt>이 계획의 목적</dt><dd>{programPurposeLabel}</dd></div>}
    </dl>
    {goalLabel && <p className="instant-plan__hint">목표 기록은 현재 능력이나 이 기간 안의 달성 보장을 뜻하지 않아요.</p>}
  </>
}
