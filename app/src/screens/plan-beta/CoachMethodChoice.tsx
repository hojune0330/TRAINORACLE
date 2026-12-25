import { useLayoutEffect, useRef } from "react"
import { ChevronDown } from "lucide-react"
import type { PlanGenerationSuccess } from "@impl/plan-generator/types"
import { availableCoachMethods, coachMethods, shortAlternatives, type CoachMethod, type CoachMethodPreview } from "../../domain/coach-method"
import { explainScheduleProblem } from "../../domain/coach-plan-fit"
import { notationTime } from "../../domain/workout-notation"
import type { PlanBetaIntake } from "../../domain/plan-beta-schema"
import type { LongRunOption } from "../../domain/catalog-condition-review"
import { isoShift } from "../../domain/dates"
import { sessionSlotLabel } from "./labels"

export type CoachChoice = {
  method?: CoachMethod
  onChoose: (method: CoachMethod, displayed?: PlanGenerationSuccess["candidates"][number]) => void
}

type LongRunMenu = {
  startDate: string
  options: LongRunOption[]
  onSelect: (option: LongRunOption) => void
}

export function MethodMenu({ value, onChoose, disabled, longRun, profile }: {
  profile: Parameters<typeof availableCoachMethods>[0]
  value?: CoachMethod | undefined
  onChoose: CoachChoice["onChoose"]
  disabled?: boolean
  longRun?: LongRunMenu | undefined
}) {
  return <label className="coach-method__select">
    <select aria-label="원하는 훈련 방식" value={value ?? ""} disabled={disabled}
      onChange={e => {
        const key = e.currentTarget.value
        const oneDay = longRun?.options.find(o => key === "LONG:" + o.day)
        if (oneDay) longRun?.onSelect(oneDay)
        else if (Object.hasOwn(coachMethods, key)) onChoose(key as CoachMethod)
      }}>
      <option disabled value="">훈련 방식 고르기</option>
      {availableCoachMethods(profile).map(key => <option value={key} key={key}>{coachMethods[key].label}</option>)}
      {longRun && longRun.options.length > 0 && <optgroup label="하루만 롱런">
        {longRun.options.map(o => <option key={o.day} value={"LONG:" + o.day}>
          {isoShift(longRun.startDate, o.day - 1).slice(5).replace("-", "/")} {sessionSlotLabel(o.slot)} {notationTime(o.seconds, "PLAIN")} 롱런
        </option>)}
      </optgroup>}
    </select>
    <ChevronDown aria-hidden size={16} />
  </label>
}

export function CoachMethodChoice({ choice, intake, conflict, disabled, longRun }: {
  choice: CoachChoice
  longRun?: LongRunMenu | undefined
  intake: PlanBetaIntake
  conflict: boolean
  disabled: boolean
}) {
  const alternatives = conflict ? shortAlternatives(intake) : []
  return <div className="coach-method">
    {alternatives.includes("EASY") &&
      <button type="button" className="plan-text-action" disabled={disabled}
        onClick={() => choice.onChoose("EASY")}>대신 이지런 보기</button>}
    {alternatives.includes("WALK") && <button type="button" className="plan-text-action" disabled={disabled}
      onClick={() => choice.onChoose("WALK")}>걷는 계획 보기</button>}
    <MethodMenu profile={intake} value={choice.method} onChoose={choice.onChoose} disabled={disabled} longRun={longRun} />
  </div>
}

export function CoachMethodReview({ preview, startDate, onCancel, onAccept, onEditSchedule }: {
  onEditSchedule?: (() => void) | undefined
  preview: Exclude<CoachMethodPreview, { kind: "ready" }>
  startDate: string
  onCancel: () => void
  onAccept: (key: string) => void
}) {
  const heading = useRef<HTMLHeadingElement>(null)
  useLayoutEffect(() => { heading.current?.focus() }, [preview])
  const label = coachMethods[preview.method].label
  const time = (sec: number) => notationTime(sec, "PLAIN")
  const rows = preview.kind === "review" ? preview.changes : []
  const groups = new Map<string, number>()
  for (const { from, to, dropsWalk, effort } of rows) {
    const showLongest = to.longest > from.longest
    const showRunning = to.totalRun > from.totalRun && (!showLongest || to.longest !== to.totalRun || from.longest !== from.totalRun)
    const description = [
      dropsWalk ? "걷는 구간이 빠져요." : "",
      showLongest ? "한 번에 " + time(from.longest) + " → " + time(to.longest) : "",
      showRunning ? "달리기 합계 " + time(from.totalRun) + " → " + time(to.totalRun) : "",
      effort && `힘든 정도 ${effort.previous.minimum}~${effort.previous.maximum} → ${effort.next.minimum}~${effort.next.maximum}`,
      from.seconds !== to.seconds && "전체 " + time(from.seconds) + " → " + time(to.seconds),
    ].filter(Boolean).join("\n")
    groups.set(description, (groups.get(description) ?? 0) + 1)
  }
  return <section className="coach-review" aria-labelledby="coach-review-heading">
    <h1 id="coach-review-heading" tabIndex={-1} ref={heading}>
      {preview.kind === "review" ? label + ", 이렇게 바뀌어요" : label + ", 지금은 고를 수 없어요"}
    </h1>
    {preview.kind === "time" && <p>{explainScheduleProblem(startDate, preview.problem)}</p>}
    {preview.kind === "unavailable" && <p>원래 계획은 그대로예요. 다른 방식을 골라 보세요.</p>}
    {[...groups].map(([description, count]) => <p key={description}>
      {count > 1 && <strong>{count}일 변경</strong>}{description}
    </p>)}
    {preview.kind === "review" && <button type="button" className="coach-review__confirm"
      onClick={() => onAccept(preview.key)}>이렇게 바꿔 보기</button>}
    {preview.kind === "time" && onEditSchedule && <button type="button" className="coach-review__confirm"
      onClick={onEditSchedule}>가능한 시간 바꾸기</button>}
    <button type="button" className="plan-text-action" onClick={onCancel}>원래 계획으로 돌아가기</button>
  </section>
}
