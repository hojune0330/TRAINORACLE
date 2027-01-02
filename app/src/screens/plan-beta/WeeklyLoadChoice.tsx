import { useMemo, useState } from "react"
import type { PlanGenerationSuccess } from "@impl/plan-generator/types"
import { busiestWeek, fitSecondWeek, fitWeeklyMinutes } from "../../domain/weekly-training-load"
import type { VolumeContext } from "../../domain/cycle-volume-budget"
import { validWeekMinutes, weekLimit } from "../../domain/plan-week-limit"
import type { PlanBetaIntake } from "../../domain/plan-beta-schema"
import { notationTime } from "../../domain/workout-notation"
import { isoShift } from "../../domain/dates"

export function WeeklyLoadChoice({ plan, intake, start, previous, performedDays, priorityDay, alternative, initialMinutes, onCompareSecond, onApply }: VolumeContext & {
  plan: PlanGenerationSuccess
  intake: PlanBetaIntake
  start: string
  previous: number | undefined
  alternative?: boolean
  initialMinutes?: number | undefined
  onCompareSecond?: ((minutes: number) => void) | undefined
  onApply: (next: PlanGenerationSuccess) => void
}) {
  const [value, setValue] = useState((initialMinutes ?? previous)?.toString() ?? "")
  const [limit, setLimit] = useState(initialMinutes ?? previous)
  const valid = /^[1-9]\d{0,4}$/.test(value.trim()) && validWeekMinutes(Number(value))
  const current = weekLimit(plan)
  const sessions = plan.candidates[alternative ? 1 : 0].sessions
  const maximum = useMemo(() => busiestWeek(sessions, intake.requestedFrameLength), [sessions, intake])
  const pair = useMemo(() => maximum && limit && limit * 60 < maximum ? fitWeeklyMinutes(plan, intake, limit,
    { performedDays, priorityDay }) : null, [plan, intake, maximum, limit, performedDays, priorityDay])
  const second = useMemo(() => !pair && maximum && limit && limit * 60 < maximum
    ? fitSecondWeek(plan, intake, limit, { performedDays, priorityDay }) : null,
    [pair, plan, intake, maximum, limit, performedDays, priorityDay])
  const fit = pair ?? (alternative ? second : null)
  const proposal = alternative ? fit?.other : fit
  if (!maximum) return null
  const duration = (seconds: number) => notationTime(seconds, "PLAIN")
  return <details className="plan-candidate-disclosure plan-load" open={initialMinutes || (previous && previous * 60 < maximum) ? true : undefined}>
    <summary>{current ? "7일 최대 " + current + "분" : previous ? "지난 훈련 시간에 맞추기" : "일주일 훈련 시간 맞추기"}</summary>
    <div className="plan-load__ask">
      <p>{previous ? "지난 계획에서 가장 많이 뛴 7일은 " + previous + "분이에요. " : ""}
        이번 계획은 {intake.requestedFrameLength > 7 ? "가장 긴 7일이 " : "7일에 "}최대 {duration(maximum)}이에요.</p>
      <div className="plan-load__minutes">
        <label>7일 합계 <input inputMode="numeric" value={value} maxLength={5}
          onChange={e => { setValue(e.currentTarget.value); setLimit(undefined) }}
          onKeyDown={e => { if (e.key === "Enter") { e.preventDefault(); if (valid) setLimit(Number(value)) } }} /> 분</label>
        <button type="button" className="app-choice-control" disabled={!valid} onClick={() => setLimit(Number(value))}>비교</button>
      </div>
      {limit && <div role="status">
        {proposal ? <>
          <p>이지런 {proposal.changes.length}회를 줄이면 최대 {duration(proposal.after)}이에요.</p>
          {proposal.changes.map(change => <div key={change.day}>
            {isoShift(start, change.day - 1).slice(5).replace("-", "/")} {duration(change.from)} → {duration(change.to)}
          </div>)}
          {second && <p>이 시간에는 B안만 선택할 수 있어요.</p>}
        </> : second && onCompareSecond ? <>
          <p>A안은 이 시간에 맞지 않아요. B안은 최대 {duration(second.other.after)}까지 줄일 수 있어요.</p>
          <button type="button" className="app-choice-control" onClick={() => onCompareSecond(limit)}>B안과 비교하기</button>
        </> : <p>{limit * 60 >= maximum ? "이미 이 시간 안에 끝나요." :
          "이지런만 줄여서는 맞출 수 없어요. 운동할 날이나 훈련 횟수를 다시 골라 주세요."}</p>}
      </div>}
      {proposal && fit && <button type="button" className="plan-load__confirm" onClick={() => onApply(fit.plan)}>
        {duration(proposal.after)} 계획으로 바꾸기
      </button>}
    </div>
  </details>
}
