import { useLayoutEffect, useMemo, useRef } from "react"
import { ChevronDown, Shapes } from "lucide-react"
import type { PlanGenerationSuccess, PlanSession } from "@impl/plan-generator/types"
import { WorkoutTiles } from "../../components/WorkoutTiles"
import { availableCoachMethods, coachMethods, methodExample, planMethod, shortAlternatives, type CoachMethod, type CoachMethodPreview, type MethodChange } from "../../domain/coach-method"
import { catalogPicture, sessionPicture } from "../../domain/workout-shape"
import { explainScheduleProblem } from "../../domain/coach-plan-fit"
import { isoShift } from "../../domain/dates"
import { notationTime } from "../../domain/workout-notation"
import type { FirstMainChoice, FirstMainAnswer } from "../../domain/first-main-choice"
import type { PlanBetaIntake } from "../../domain/plan-beta-schema"

export type CoachChoice = {
  method?: CoachMethod
  onChoose: (method: CoachMethod, displayed?: PlanGenerationSuccess["candidates"][number]) => void
}

export function MethodMenu({ value, onChoose, disabled, profile, current }: {
  /** The session of the plan on screen that already follows `value`. */
  current?: PlanSession | undefined
  profile: Parameters<typeof availableCoachMethods>[0]
  value?: CoachMethod | undefined
  onChoose: CoachChoice["onChoose"]
  disabled?: boolean
}) {
  const { eventDistanceM, experienceBand } = profile
  const tiles = useMemo(() => {
    const runner = { ...(eventDistanceM !== undefined && { eventDistanceM }), ...(experienceBand !== undefined && { experienceBand }) }
    return availableCoachMethods(runner).map(key => {
      const example = methodExample(key, runner)
      return { value: key, name: coachMethods[key].label, shape: (current && key === value && sessionPicture(current)?.shape) || (example && catalogPicture(example)?.shape) }
    })
  }, [eventDistanceM, experienceBand, current, value])
  return <details className="coach-disclosure coach-method__menu">
    <summary><Shapes size={17} aria-hidden="true" /><span>훈련 방식 고르기</span><ChevronDown size={17} aria-hidden="true" /></summary>
    <WorkoutTiles label="원하는 훈련 방식" tiles={tiles} value={value} disabled={disabled} onChoose={key => onChoose(key as CoachMethod)} />
  </details>
}

export function CoachMethodChoice({ choice, intake, sessions, conflict, disabled }: {
  sessions: readonly PlanSession[]
  choice: CoachChoice
  intake: PlanBetaIntake
  conflict: boolean
  disabled: boolean
}) {
  const alternatives = conflict ? shortAlternatives(intake) : []
  const now = planMethod(sessions, intake.trainingFocus)
  return <div className="coach-method">
    {alternatives.includes("EASY") &&
      <button type="button" className="plan-text-action" disabled={disabled}
        onClick={() => choice.onChoose("EASY")}>대신 이지런 보기</button>}
    {alternatives.includes("WALK") && <button type="button" className="plan-text-action" disabled={disabled}
      onClick={() => choice.onChoose("WALK")}>걷는 계획 보기</button>}
    <MethodMenu profile={intake} value={choice.method ?? now?.method} current={now?.session} onChoose={choice.onChoose} disabled={disabled} />
  </div>
}

export function FirstMainReview({ choice, onChoose, onBack }: {
  choice: FirstMainChoice
  onChoose: (method: FirstMainAnswer["method"]) => void
  onBack: () => void
}) {
  const heading = useRef<HTMLHeadingElement>(null)
  useLayoutEffect(() => { heading.current?.focus() }, [choice])
  const days = choice.days.map(day => isoShift(choice.startDate, day - 1).slice(5).replace("-", "/"))
  const time = (seconds: number) => notationTime(seconds, "PLAIN")
  const tiles = choice.options.map(({ method, example, work }) => {
    const run = time(work.fixedRepSeconds)
    const rest = work.recovery
    const between = rest && time(rest.seconds) + (rest.mode === "JOG" ? " 조깅" : rest.mode === "WALK" ? " 걷기" : " 회복")
    return {
      value: method, shape: sessionPicture(example)?.shape,
      name: rest ? run + "씩 " + work.repetitions + "번" : run + " 연속",
      amount: (between ? "사이에 " + between : "중간에 쉬지 않아요") + "\n전체 " + time(work.totalSeconds),
      said: coachMethods[method].label,
    }
  })
  return <section className="coach-review first-main-review" aria-labelledby="first-main-title">
    <h1 id="first-main-title" tabIndex={-1} ref={heading}>어떻게 달릴까요?</h1>
    <WorkoutTiles label={days.join(", ") + (days.length > 1 ? "에 같은 방식으로 뛰어요" : " 본운동")}
      tiles={tiles} onChoose={key => {
        if (key === "TEMPO" || key === "CRUISE") onChoose(key)
      }} />
    <button type="button" className="plan-text-action" onClick={onBack}>훈련 조건 바꾸기</button>
  </section>
}

export function CoachMethodReview({ preview, startDate, onCancel, onAccept, onEditSchedule, onAlternative }: {
  onEditSchedule?: (() => void) | undefined
  onAlternative: (method: CoachMethod) => void
  preview: Exclude<CoachMethodPreview, { kind: "ready" }>
  startDate: string
  onCancel: () => void
  onAccept: (key: string) => void
}) {
  const heading = useRef<HTMLHeadingElement>(null)
  useLayoutEffect(() => { heading.current?.focus() }, [preview])
  const label = coachMethods[preview.method].label
  const alternative = preview.kind === "time" && preview.alternative
  return <section className="coach-review" aria-labelledby="coach-review-heading">
    <h1 id="coach-review-heading" tabIndex={-1} ref={heading}>
      {preview.kind === "review" ? label + ", 이렇게 바뀌어요" : label + ", 지금은 고를 수 없어요"}
    </h1>
    {preview.kind === "time" && <p>{explainScheduleProblem(startDate, preview.problem)}</p>}
    {alternative && <button type="button" className="plan-text-action"
      onClick={() => onAlternative(alternative.method)}>
      {alternative.days.map(day => isoShift(startDate, day - 1).slice(5).replace("-", "/")).join(", ")}{" "}
      {coachMethods[alternative.method].label} {notationTime(alternative.seconds, "PLAIN")} 보기
    </button>}
    {preview.kind === "unavailable" && <p>원래 계획은 그대로예요. 다른 방식을 골라 보세요.</p>}
    {preview.kind === "review" && <ChangeSummary rows={preview.changes} startDate={startDate} />}
    {preview.kind === "review" && <button type="button" className="coach-review__confirm"
      onClick={() => onAccept(preview.key)}>이렇게 바꿔 보기</button>}
    {preview.kind === "time" && onEditSchedule && <button type="button" className="coach-review__confirm"
      onClick={onEditSchedule}>가능한 시간 바꾸기</button>}
    <button type="button" className="plan-text-action" onClick={onCancel}>원래 계획으로 돌아가기</button>
  </section>
}

export function AlternativeReview({ label, changes, startDate, onCancel, onAccept }: {
  label: string
  changes: readonly MethodChange[]
  startDate: string
  onCancel: () => void
  onAccept: () => void
}) {
  const heading = useRef<HTMLHeadingElement>(null)
  useLayoutEffect(() => { heading.current?.focus() }, [])
  return <section className="coach-review" aria-labelledby="coach-review-heading">
    <h1 id="coach-review-heading" tabIndex={-1} ref={heading}>{label}으로 바꾸면</h1>
    <ChangeSummary rows={changes} startDate={startDate} />
    <button type="button" className="coach-review__confirm" onClick={onAccept}>확인하고 {label} 선택</button>
    <button type="button" className="plan-text-action" onClick={onCancel}>원래 계획으로 돌아가기</button>
  </section>
}

function ChangeSummary({ rows, startDate }: { rows: readonly MethodChange[]; startDate: string }) {
  const time = (sec: number) => notationTime(sec, "PLAIN")
  const groups = new Map<string, string[]>()
  for (const { from, to, dropsWalk, effort, day, slot, shorterEasy } of rows) {
    const showLongest = to.longest > from.longest
    const showRunning = to.totalRun > from.totalRun && (!showLongest || to.longest !== to.totalRun || from.longest !== from.totalRun)
    const description = [
      dropsWalk ? to.walks ? `걷기 ${from.walks}회 → ${to.walks}회` : "걷는 구간이 빠져요." : "",
      showLongest ? "한 번에 " + time(from.longest) + " → " + time(to.longest) : "",
      showRunning ? "달리기 합계 " + time(from.totalRun) + " → " + time(to.totalRun) : "",
      effort && `힘든 정도 ${effort.previous.minimum}~${effort.previous.maximum} → ${effort.next.minimum}~${effort.next.maximum}`,
      from.seconds !== to.seconds && (shorterEasy ? "이지런 " : "전체 ") + time(from.seconds) + " → " + time(to.seconds),
    ].filter(Boolean).join("\n")
    const dates = groups.get(description) ?? []
    const when = isoShift(startDate, day - 1).slice(5).replace("-", "/")
    dates.push(when + (rows.some(row => row.day === day && row.slot !== slot) ? slot === "AM" ? " 오전" : " 오후" : ""))
    groups.set(description, dates)
  }
  return <>{[...groups].map(([description, dates]) => <p key={description}>
    <strong>{dates.join(", ")}</strong> {description}
  </p>)}</>
}
