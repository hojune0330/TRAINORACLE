import { useMemo, useState } from "react"
import type { PlanGenerationSuccess } from "@impl/plan-generator/types"
import type { PlanBetaIntake } from "../../domain/plan-beta-schema"
import { isoShift } from "../../domain/dates"
import { longRunDays } from "../../domain/long-run"
import { steadyDayOptions } from "../../domain/long-run-plan"
import { notationTime } from "../../domain/workout-notation"
import { dayLabel } from "./workout-tiles"

export function SteadyRunDay({ plan, intake, start, earliest, onChange }: {
  plan: PlanGenerationSuccess
  intake: PlanBetaIntake
  start: string
  earliest: number
  onChange: (value: PlanGenerationSuccess) => void
}) {
  const [day, setDay] = useState<number>()
  const [id, setId] = useState("")
  const days = longRunDays(plan.candidates[0].sessions, intake.requestedFrameLength, earliest).sort((a,b) => a - b)
  const options = useMemo(() => day ? steadyDayOptions(plan, intake, earliest, day) : [], [plan, intake, earliest, day])
  const choice = options.find(o => o.id === id)
  const time = (s: number) => notationTime(s, "PLAIN")
  const label = (d: number) => dayLabel(isoShift(start, d - 1))
  if (!days.length) return null
  return <details className="plan-candidate-disclosure plan-load">
    <summary>하루만 연속 달리기로 바꾸기</summary>
    <div className="plan-load__ask">
      <label>이지런 날짜
        <select value={day ?? ""} onChange={e => { setDay(Number(e.currentTarget.value) || undefined); setId("") }}>
          <option value="">날짜 선택</option>
          {days.map(d => <option value={d} key={d}>{label(d)}</option>)}
        </select>
      </label>
      {day && (options.length ? <>
        <p>최근에 편하게 이어 뛴 시간은요?</p>
        <div role="group" className="app-choice-group" aria-label="이어 뛴 시간">
          {options.map(o => <button type="button" key={o.id} className="app-choice-control" aria-pressed={id === o.id}
            onClick={() => setId(o.id)}>{time(o.seconds)}</button>)}
        </div>
      </> : <p role="status">이날은 더 짧게 바꿀 수 있는 연속 달리기가 없어요.</p>)}
      {choice && <>
        <p role="status">{label(choice.day)} {time(choice.before.seconds)} → {time(choice.seconds)}.
          {choice.before.walks > 0 && " 걷는 구간이 없어져요."} 힘든 정도는 {choice.rpe.minimum}~{choice.rpe.maximum}점이에요.</p>
        <button type="button" className="plan-load__confirm" onClick={() => onChange(choice.plan)}>
          {time(choice.seconds)} 연속 달리기로 바꾸기
        </button>
      </>}
    </div>
  </details>
}
