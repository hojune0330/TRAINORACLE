import React from "react"
import { resolveCatalogBinding } from "@impl/prescription/catalog-session-binding"
import type { PlanSession } from "@impl/plan-generator/types"
import type { GoalTrainingProgramPreview } from "../../domain/goal-training-program"
import { tenKGoalPaceLabel } from "../../domain/goal-program-calendar"
import { sessionPicture } from "../../domain/workout-shape"
import { WorkoutBoard } from "../../components/WorkoutPicture"
import { WorkoutBrief } from "./WorkoutBrief"
import { dayLabel } from "./workout-tiles"
import { EXPERIENCE_LABELS, sessionSlotLabel } from "./labels"
import { projectInstantExecutionSteps } from "./instant-plan-today"
import "./goal-program-preview.css"

type ProgramDisplay = Pick<GoalTrainingProgramPreview, "window" | "days" | "inputs" | "goalMinutes">
export type ScheduleOrigin = "DEFAULT" | "USER" | "RESTORED_ORIGIN_UNKNOWN"
const shortDate = (date: string) => date.slice(5).replace("-", "/")

/** Actual source days; defaults never become a personal recommendation. */
export function GoalProgramPreviewOverview({ source, disabled = false, onEditSchedule, onEditBasis,
  scheduleOrigin = "RESTORED_ORIGIN_UNKNOWN", status = "시작 전 미리보기" }: {
  source: ProgramDisplay; disabled?: boolean; onEditSchedule?: () => void; onEditBasis?: () => void
  scheduleOrigin?: ScheduleOrigin; status?: string
}) {
  const workouts = source.days.filter(day => day.session.role !== "REST")
  const quality = workouts.filter(day => day.session.role === "QUALITY").length
  const easy = workouts.filter(day => day.session.role === "EASY").length
  const rest = source.days.filter(day => day.session.role === "REST").length
  return <section className="goal-preview" aria-label="계획 구성">
    <div className="goal-preview__topline"><span>{status}</span><strong>훈련 {workouts.length}회</strong></div>
    {(onEditSchedule || onEditBasis) && <div className="goal-preview__edits">
    {onEditSchedule && <button type="button" data-goal-edit="schedule" className="goal-preview__edit" onClick={onEditSchedule} disabled={disabled}>훈련 횟수 바꾸기</button>}
    {onEditBasis && <button type="button" data-goal-edit="basis" className="goal-preview__edit" onClick={onEditBasis} disabled={disabled}>훈련 방식 바꾸기</button>}
    </div>}
    <details className="goal-program__details goal-preview__reason"><summary>계획을 만든 기준</summary>
      <dl className="goal-preview__facts">{([
        ["기간", `${shortDate(source.window.startDate)} ~ ${shortDate(source.window.endDate)}`],
        ["구성", `주요 ${quality}회, 쉬운 훈련 ${easy}회, 휴식 ${rest}일`],
        ["훈련일", `9.5일마다 ${source.inputs.availableDayCount === "EVERY_DAY" ? "매일" : source.inputs.availableDayCount + "일"}`],
        ["기준", source.inputs.goalPaceConfirmed ? `목표 속도 1km ${tenKGoalPaceLabel(source.goalMinutes).replace("/km", "")}` : "시간과 힘든 정도"],
        ["경험", EXPERIENCE_LABELS[source.inputs.experienceBand].title],
      ] as const).map(([label, text]) => <div key={label}><dt>{label}</dt><dd>{text}</dd></div>)}</dl>
      <p>{scheduleOrigin === "DEFAULT" ? "3일은 훈련일 기본값이에요. 개인에게 필요한 횟수를 계산한 값은 아니에요." : scheduleOrigin === "USER" ? "훈련할 날 수는 직접 선택한 값이에요." : "훈련일이 직접 선택인지 기본값인지는 확인할 수 없어요."}</p>
      <p>10km {source.goalMinutes}분은 입력한 목표예요. 지금 실력을 계산한 값은 아니에요.</p>
    </details>
    {source.window.deadline && <p className="goal-preview__deadline">대회 {dayLabel(source.window.deadline)}. {workouts.some(d => d.date === source.window.deadline)
      ? "대회와 훈련이 겹쳐요. 훈련표를 다시 확인해 주세요."
      : "강한 훈련은 대회 3일 전까지만 넣어요. 훈련량은 자동으로 줄이지 않아요."}</p>}
  </section>
}

/** Shared read-only prescription for preview and saved programs. Not a training timer. */
export function GoalProgramSession({ session, date, label }: { session: PlanSession; date: string; label: string }) {
  const binding = session.prescription.kind === "RPE_TIME_RANGE" ? session.prescription.catalogWorkout : undefined
  const calculation = React.useMemo(() => binding ? resolveCatalogBinding(binding) : null, [binding])
  if (session.role === "REST") return <section className="goal-preview__session" aria-label="선택한 날짜의 휴식">
    <WorkoutBoard session={session} heading={3} when={dayLabel(date)} />
  </section>
  const damaged = binding !== undefined && calculation === null, drawn = !damaged && sessionPicture(session) !== null
  return <section className="goal-preview__session" aria-label="선택한 훈련 구간">
    {!damaged && <WorkoutBoard session={session} heading={3} when={`${label} ${dayLabel(date)} ${sessionSlotLabel(session.slot)}`} />}
    {damaged ? <p role="alert">이 훈련의 구간을 확인하지 못했어요. 확인되지 않은 시간이나 속도는 표시하지 않아요.</p> : drawn ? <div className="coach-brief__detail">
      <WorkoutBrief session={session} />
    </div> : <>
      {session.prescription.kind === "RPE_TIME_RANGE" && session.role === "QUALITY" && <p>총시간 내내 강하게 뛰지 마세요. 반복과 회복은 따로 정해 주세요.</p>}
      {projectInstantExecutionSteps(session).map((step, index) => <p key={index}><strong>{step.label}</strong> · {step.instruction}</p>)}
    </>}
  </section>
}
