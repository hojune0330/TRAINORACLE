import type { ReactNode } from "react"
import { CalendarDays, ChevronDown } from "lucide-react"
import type { PlanSession } from "@impl/plan-generator/types"
import type { InstantPlanRecommendation } from "../../domain/instant-plan-contract"
import { dose } from "../../domain/coach-decision"
import { compactWorkoutName, notationTime, sessionWorkoutName } from "../../domain/workout-notation"
import { isValidIsoDate, isoShift } from "../../domain/dates"
import { resolveCatalogBinding } from "@impl/prescription/catalog-session-binding"
import { EXECUTION_STOP_CUE, sessionExecutionSteps, sessionSlotLabel } from "./labels"
import { InfoDisclosure } from "../../components/InfoDisclosure"
import { companionStampUrl } from "../../domain/training-companions"
import "./coach-brief.css"

const time = (seconds: number) => notationTime(seconds, "PLAIN")

export function firstBriefSession(sessions: readonly PlanSession[]) {
  const session = sessions.find(s => s.role === "QUALITY") ??
    sessions.find(s => s.prescription.kind === "RPE_TIME_RANGE" && s.prescription.catalogWorkout?.catalogId === "X-BASE-03") ??
    sessions.find(s => s.role === "EASY")
  if (!session || session.prescription.kind !== "RPE_TIME_RANGE" || !session.prescription.catalogWorkout) return
  const result = resolveCatalogBinding(session.prescription.catalogWorkout)
  if (!result?.totals.seconds || result.unresolved.length || result.unavailable.length) return
  const main = result.steps.filter(s => s.phase === "main" && s.kind === "WORK")
  const pose = main.every(s => s.modality === "WALK") ? "walk" : main.some(s => s.modality === "RUN") ? "run" : null
  return { session, total: result.totals.seconds, effort: session.prescription.rpe, pose } as const
}

export function CoachSessionBrief({ brief, recommendation, startDate, schedule, children }: {
  brief: NonNullable<ReturnType<typeof firstBriefSession>>
  recommendation: InstantPlanRecommendation
  startDate: string
  schedule: ReactNode
  children: ReactNode
}) {
  const { session, total, effort } = brief
  const steps = sessionExecutionSteps(session, true).filter(step => step.role !== "TOTAL_DURATION")
  const work = steps.filter(step => step.role === "MAIN" || step.role === "RECOVERY")
  const support = steps.filter(step => !work.includes(step))
  const stopCue = steps.some(step => step.detail.endsWith(EXECUTION_STOP_CUE))
  const copy = (line: string) => line.endsWith(EXECUTION_STOP_CUE) ? line.slice(0, -EXECUTION_STOP_CUE.length).trimEnd() : line
  const main = dose(session)
  const name = compactWorkoutName(sessionWorkoutName(session))
  const duration = total.minimum === total.maximum ? time(total.maximum) : time(total.minimum) + "~" + time(total.maximum)
  const rpe = effort.minimum === effort.maximum ? effort.maximum : effort.minimum + "~" + effort.maximum
  const repeat = main?.fixedRepSeconds && main.repetitions > 1 && main.recovery
    ? (name?.includes(time(main.fixedRepSeconds)) ? "" : time(main.fixedRepSeconds) + "씩 ") + main.repetitions + "회" : ""
  const mode = main?.recovery?.mode
  const recovery = mode === "JOG" ? "조깅" : mode === "WALK" ? "걷기" : undefined
  const when = isValidIsoDate(startDate) ? isoShift(startDate, session.day - 1).slice(5).replace("-", "/") : session.day + "일 차"
  return <section aria-label="이번 훈련" className="coach-brief">
    <div className="coach-brief__work">
      <div>
        <h3>{name}{repeat && <strong> {repeat}</strong>}</h3>
        <div className="coach-brief__time">
          {main?.recovery && recovery && <span>사이 {time(main.recovery.seconds)} {recovery}</span>}
          <span>총 {duration}</span>
        </div>
      </div>
      {brief.pose && <img alt="" width="68" height="68" draggable={false}
        src={companionStampUrl({ animal: "otter", pose: brief.pose })} />}
    </div>
    <details className="coach-disclosure" key={recommendation.id + startDate}>
      <summary>
        <CalendarDays size={17} aria-hidden="true" />
        <span>훈련 자세히</span>
        <ChevronDown size={17} aria-hidden="true" />
      </summary>
      {work.length > 0 ? work.map((step, i) => <p key={i}>{copy(step.detail)}</p>)
        : <p>힘든 정도 {rpe}/10</p>}
      {(support.length > 0 || stopCue && session.role === "QUALITY") && <InfoDisclosure purpose="actions"
        title={support.length === 0 ? "주의사항" : session.role === "QUALITY" ? "준비와 정리, 주의사항" : "준비와 정리"}>
        {support.map((step, i) => <p key={i}>{step.title}: {copy(step.detail)}</p>)}
        {stopCue && session.role === "QUALITY" && <p>통증이나 어지럼이 있거나 자세가 무너지면 멈추세요.</p>}
      </InfoDisclosure>}
      <InfoDisclosure purpose="actions" title="날짜별 훈련">
        <p>{recommendation.periodLabel}, {recommendation.sessionCount}회</p>
        {session.role !== "QUALITY" && <p>{when} {sessionSlotLabel(session.slot)}</p>}
        {schedule}
      </InfoDisclosure>
      {children}
    </details>
  </section>
}
