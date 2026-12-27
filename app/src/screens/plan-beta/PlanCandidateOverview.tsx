import { useId, useState, type ReactNode } from "react"
import type { PlanGenerationSuccess, PlanSession } from "@impl/plan-generator/types"
import { resolveCatalogBinding } from "@impl/prescription/catalog-session-binding"
import type { InstantPlanRecommendation } from "../../domain/instant-plan-contract"
import { isValidIsoDate, isoShift } from "../../domain/dates"
import { sessionPrimaryBasis } from "../../domain/prescription-basis"
import { projectInstantExecutionSteps } from "./instant-plan-today"
import { EXECUTION_STOP_CUE, formatTrainingSeconds, sessionExecutionSteps, sessionLabel, sessionSlotLabel } from "./labels"
import { sessionWorkoutNotation } from "../../domain/workout-notation"
import { CALENDAR_TRAINING_LABELS, plannedCalendarTone, TEAM_TRAINING_LABEL } from "../../domain/calendar-training-presentation"
import { PlanCourseMap, PlanCourseReaction, courseDateLabel, planCourseDays, sessionCalculationUnavailable, type PlanCourseDay } from "./PlanCourseMap"
import "./plan-candidate-overview.css"

export function PlanCandidateOverview({
  recommendation,
  candidate,
  startDate,
  days,
  inputSummary,
  supply,
  basis,
  controls,
  selection,
  compact = false,
}: {
  readonly recommendation: InstantPlanRecommendation
  readonly candidate: PlanGenerationSuccess["candidates"][number]
  readonly startDate: string
  readonly days?: readonly PlanCourseDay[]
  readonly inputSummary?: ReactNode
  readonly supply?: ReactNode
  readonly basis?: ReactNode
  readonly controls?: ReactNode
  readonly selection?: ReactNode
  readonly compact?: boolean
}) {
  const frameLength = Math.ceil(candidate.frame.projectionLengthDays ?? candidate.frame.lengthDays)
  const visibleSessions = candidate.sessions.filter(session => session.day >= 1 && session.day <= frameLength)
  const trainingDays = new Set(visibleSessions
    .filter(session => session.role !== "REST")
    .map(session => session.day)).size
  const qualitySessions = visibleSessions
    .filter(session => session.role === "QUALITY")
    .sort((a, b) => a.day - b.day || a.slot.localeCompare(b.slot))

  if (compact) return <section className="plan-candidate-overview" aria-label="선택한 계획 요약">
    {qualitySessions.length === 0 && <p>주요 훈련 없음 · 훈련 {recommendation.sessionCount}회</p>}
    <PlanCourse key={candidate.candidateId} days={days ?? planCourseDays(visibleSessions, frameLength, startDate)}
      firstMainDay={qualitySessions[0]?.day ?? null} />
  </section>

  return <section className="plan-candidate-overview" aria-label="선택한 계획 요약">
    <dl className="plan-candidate-overview__facts">
      <div><dt>기간</dt><dd>{recommendation.periodLabel}</dd></div>
      <div><dt>훈련하는 날</dt><dd>{trainingDays}일</dd></div>
      <div><dt>훈련 횟수</dt><dd>{recommendation.sessionCount}회</dd></div>
      <div><dt>총 훈련 시간</dt><dd>{recommendation.durationLabel}</dd></div>
    </dl>
    {inputSummary}
    {qualitySessions.length > 0 && <section className="plan-candidate-overview__quality" aria-labelledby="plan-candidate-overview-quality-title">
      <h3 id="plan-candidate-overview-quality-title">주요 훈련 구성</h3>
      <ol>
        {qualitySessions.map(session => {
          const { calculationUnavailable, guidanceOnly, mainSteps, otherSteps, totalInstruction } = projectMainSession(session)
          const date = isValidIsoDate(startDate) ? isoShift(startDate, session.day - 1) : null
          return <li key={`${session.day}-${session.slot}`}>
            <h4>{date ? `${date} · ` : `Day ${session.day} · `}{sessionSlotLabel(session.slot)} · {sessionLabel(session)}</h4>
            {calculationUnavailable && <p className="plan-candidate-overview__notice" role="alert">이 훈련의 계산을 확인하지 못했어요. 훈련 조절에서 구성을 다시 확인해 주세요.</p>}
            {guidanceOnly && <p className="plan-candidate-overview__notice">상세 구성 미정 · 전체 시간을 본운동 시간으로 사용하지 마세요.</p>}
            {mainSteps.length > 0 ? <dl>
              {mainSteps.map((step, index) => <div key={`${step.role}-${index}`}><dt>{step.label}</dt><dd>{step.instruction}</dd></div>)}
            </dl> : null}
            {!calculationUnavailable && !guidanceOnly && sessionPrimaryBasis(session) && <p className="plan-candidate-overview__basis">기준: {sessionPrimaryBasis(session)}</p>}
            {totalInstruction && <dl className="plan-candidate-overview__duration"><div><dt>총 시간</dt><dd>{totalInstruction}</dd></div></dl>}
            {otherSteps.length > 0 && <details className="plan-candidate-overview__support">
              <summary>준비·정리 방법</summary>
              <dl>{otherSteps.map((step, index) => <div key={`${step.role}-${index}`}><dt>{step.label}</dt><dd>{step.instruction}</dd></div>)}</dl>
            </details>}
          </li>
        })}
      </ol>
    </section>}
    {supply}
    {basis}
    {controls}
    {selection}
  </section>
}

/** The reviewed prescription projection shared by the full list and the course preview. */
function projectMainSession(session: PlanSession) {
  const binding = session.prescription.kind === "RPE_TIME_RANGE" ? session.prescription.catalogWorkout : undefined
  const calculated = binding ? resolveCatalogBinding(binding) : null
  const calculationUnavailable = Boolean(binding && !calculated)
  const guidanceOnly = session.prescription.kind === "RPE_TIME_RANGE" && !binding
  // The reviewed reader preserves each source's work/recovery order and
  // pace provenance. An unreadable binding is not a generic RPE plan.
  const steps = calculationUnavailable ? [] : calculated
    ? sessionExecutionSteps(session, true).map(step => ({ role: step.role, label: step.title, instruction: step.detail }))
    : projectInstantExecutionSteps(session)
  const mainSteps = steps.filter(step => step.role === "MAIN" || step.role === "RECOVERY")
  const otherSteps = steps.filter(step => step.role !== "MAIN" && step.role !== "RECOVERY" && step.role !== "TOTAL_DURATION")
  const total = calculated?.totals.seconds
  const totalInstruction = total
    ? `${formatTrainingSeconds(total.minimum)}${total.minimum === total.maximum ? "" : `~${formatTrainingSeconds(total.maximum)}`}`
    : steps.find(step => step.role === "TOTAL_DURATION")?.instruction
  return { calculationUnavailable, guidanceOnly, mainSteps, otherSteps, totalInstruction }
}

function PlanCourse({ days, firstMainDay }: {
  readonly days: readonly PlanCourseDay[]
  readonly firstMainDay: number | null
}) {
  const id = useId()
  const initialDay = firstMainDay ?? days.find(day => day.sessions.some(session => session.role !== "REST"))?.day ?? 1
  const [chosenDay, setChosenDay] = useState<number | null>(null)
  const selected = days.find(day => day.day === chosenDay) ?? days.find(day => day.day === initialDay)
  if (!selected) return null
  return <div className="plan-course">
    <PlanCourseMap days={days} selectedDay={selected.day} panelId={`${id}-panel`} onSelect={setChosenDay} />
    <section className="plan-course__panel" id={`${id}-panel`} aria-labelledby={`${id}-title`}>
      <PlanCourseReaction key={`art-${selected.day}`} day={selected} />
      <h3 id={`${id}-title`} aria-live="polite">{courseDayTitle(selected, firstMainDay)}</h3>
      <div className="plan-course__content" key={selected.day}>
        {selected.team ? <p>{courseDateLabel(selected)}</p>
          : selected.sessions.length === 0 ? <p>{courseDateLabel(selected)}에는 예정된 훈련이 없어요.</p>
          : selected.sessions.map(session => <PlanCourseSession key={session.slot} session={session} dateLabel={courseDateLabel(selected)} />)}
      </div>
    </section>
  </div>
}

function courseDayTitle(day: PlanCourseDay, firstMainDay: number | null): string {
  if (day.team) return TEAM_TRAINING_LABEL
  if (day.day === firstMainDay) return "첫 주요 훈련"
  const active = day.sessions.filter(session => session.role !== "REST")
  if (active.length > 1) return "하루 두 번 훈련"
  if (active.length === 0) return day.sessions.length === 0 ? "예정된 훈련 없음" : "쉬는 날"
  const tone = plannedCalendarTone(active[0]!)
  return tone === "unknown" ? CALENDAR_TRAINING_LABELS[tone] : `${CALENDAR_TRAINING_LABELS[tone]} 훈련`
}

function PlanCourseSession({ session, dateLabel }: { readonly session: PlanSession; readonly dateLabel: string }) {
  const heading = <h4>{dateLabel} {sessionSlotLabel(session.slot)} <strong>{session.role === "REST" ? CALENDAR_TRAINING_LABELS.off : sessionLabel(session)}</strong></h4>
  if (session.role !== "QUALITY") return <div className="plan-course__session">
    {heading}
    {session.role === "REST" ? <p>휴식도 훈련 일정이에요.</p> : sessionCalculationUnavailable(session)
      ? <p role="alert">훈련 내용 확인 필요</p> : <p>{sessionWorkoutNotation(session, "PLAIN")}</p>}
  </div>
  const { calculationUnavailable, guidanceOnly, mainSteps, otherSteps, totalInstruction } = projectMainSession(session)
  const basis = !calculationUnavailable && !guidanceOnly ? sessionPrimaryBasis(session) : null
  // When to stop is never folded away: it leaves the steps and stays in sight.
  const hasStopCue = [...mainSteps, ...otherSteps].some(step => step.instruction.endsWith(EXECUTION_STOP_CUE))
  return <div className="plan-course__session" data-role="main">
    {heading}
    {calculationUnavailable && <p className="plan-candidate-overview__notice" role="alert">이 훈련의 계산을 확인하지 못했어요. 훈련 조절에서 구성을 다시 확인해 주세요.</p>}
    {guidanceOnly && <p className="plan-candidate-overview__notice">상세 구성 미정 · 전체 시간을 본운동 시간으로 사용하지 마세요.</p>}
    {(totalInstruction || mainSteps.length > 0 || otherSteps.length > 0) && <div className="plan-course__foot">
      {totalInstruction && <dl><div><dt>총 시간</dt><dd>{totalInstruction}</dd></div></dl>}
      {(mainSteps.length > 0 || otherSteps.length > 0) && <details>
        <summary>훈련 방법</summary>
        {mainSteps.length > 0 && <dl className="plan-course__steps">
          {mainSteps.map((step, index) => <div key={`${step.role}-${index}`}><dt>{step.label}</dt>{" "}<dd>{withoutStopCue(step.instruction)}</dd></div>)}
        </dl>}
        {basis && <p className="plan-candidate-overview__basis">기준: {basis}</p>}
        {otherSteps.length > 0 && <dl>{otherSteps.map((step, index) => <div key={`${step.role}-${index}`}><dt>{step.label}</dt><dd>{withoutStopCue(step.instruction)}</dd></div>)}</dl>}
      </details>}
    </div>}
    {hasStopCue && <p className="plan-candidate-overview__basis">{EXECUTION_STOP_CUE}</p>}
  </div>
}

function withoutStopCue(instruction: string): string {
  return instruction.endsWith(EXECUTION_STOP_CUE) ? instruction.slice(0, -EXECUTION_STOP_CUE.length).trimEnd() : instruction
}
