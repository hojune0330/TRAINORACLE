import { useMemo, useState } from "react"
import type { PlanGenerationSuccess } from "@impl/plan-generator/types"
import { busiestWeek, fitSecondWeek, fitWeeklyMinutes, matchLoggedEasy } from "../../domain/weekly-training-load"
import type { PartialWeek } from "../../domain/catalog-cycle-draft"
import type { VolumeContext } from "../../domain/cycle-volume-budget"
import { rollingSeconds, sessionWindows, validWeekMinutes, weekLimit } from "../../domain/plan-week-limit"
import type { PlanBetaIntake } from "../../domain/plan-beta-schema"
import { notationTime } from "../../domain/workout-notation"
import { isoShift } from "../../domain/dates"

export type WeekRequest = { minutes: number; matchPerformed: boolean }

export function WeeklyLoadChoice({ plan, intake, start, previous, performedDays: fullWeek, partialWeek, timeOnlyDays, reviewLoad,
  priorityDay, alternative, request, onCompareSecond, onApply }: VolumeContext & {
  plan: PlanGenerationSuccess
  intake: PlanBetaIntake
  start: string
  previous: number | undefined
  partialWeek?: PartialWeek | undefined
  timeOnlyDays?: readonly number[] | undefined
  reviewLoad?: boolean | undefined
  alternative?: boolean
  request?: WeekRequest | undefined
  onCompareSecond?: ((request: WeekRequest) => void) | undefined
  onApply: (next: PlanGenerationSuccess) => void
}) {
  const current = weekLimit(plan)
  const performedDays = fullWeek ?? partialWeek?.recorded
  const [value, setValue] = useState((request?.minutes ?? current ?? previous)?.toString() ?? "")
  const [limit, setLimit] = useState(request?.minutes ?? (current ? undefined : previous))
  const [matchPerformed, setMatchPerformed] = useState(request?.matchPerformed ??
    (!!fullWeek && !current && intake.requestedFrameLength > 7))
  const compare = () => {
    setMatchPerformed(false)
    setLimit(Number(value))
  }
  const valid = /^[1-9]\d{0,4}$/.test(value.trim()) && validWeekMinutes(Number(value))
  const sessions = plan.candidates[alternative ? 1 : 0].sessions
  const single = useMemo(() => partialWeek && !current && !limit && !reviewLoad &&
    matchLoggedEasy(plan, intake, partialWeek.recorded, alternative ? 1 : 0),
    [partialWeek, current, limit, reviewLoad, plan, intake, alternative])
  const maximum = useMemo(() => busiestWeek(sessions, intake.requestedFrameLength), [sessions, intake])
  const [overA, overB] = useMemo(() => {
    if (!limit) return []
    const recorded = matchPerformed && fullWeek && rollingSeconds(fullWeek, intake.requestedFrameLength)
    return plan.candidates.map(c => sessionWindows(c.sessions, intake.requestedFrameLength)?.some((t, i) =>
      t > limit * 60 || (recorded && t > Math.round(recorded[i]!))))
  }, [plan, intake, limit, fullWeek, matchPerformed])
  const exceeds = alternative ? overB : overA
  const secondFits = !alternative && exceeds && overB === false && onCompareSecond
  const pair = useMemo(() => exceeds && limit ? fitWeeklyMinutes(plan, intake, limit,
    { performedDays, priorityDay, matchPerformed }) : null, [plan, intake, exceeds, limit, performedDays, priorityDay, matchPerformed])
  const second = useMemo(() => !pair && exceeds && limit
    && overB ? fitSecondWeek(plan, intake, limit, { performedDays, priorityDay, matchPerformed }) : null,
    [pair, plan, intake, exceeds, limit, performedDays, priorityDay, matchPerformed, overB])
  const fit = pair ?? (alternative ? second : null)
  const proposal = alternative ? fit?.other : fit
  const peer = alternative ? pair : pair?.other
  if (!maximum) return null
  const duration = (seconds: number) => notationTime(seconds, "PLAIN")
  const trainingDays = new Set(sessions.filter(s => s.role !== "REST").map(s => s.day)).size
  return <details className="plan-candidate-disclosure plan-load" open={request || (!current && previous && exceeds) ? true : undefined}>
    <summary>{current ? "7일 최대 " + current + "분" : reviewLoad ? "훈련량과 회복 확인" : partialWeek
      ? "지난 기록 " + partialWeek.recorded.length + "회로 시간 맞추기"
      : previous ? "지난 훈련 시간에 맞추기" : "일주일 훈련 시간 맞추기"}</summary>
    <div className="plan-load__ask">
      {reviewLoad && <p>이번 계획은 운동 {trainingDays}일, 쉬는 날 {Math.ceil(intake.requestedFrameLength) - trainingDays}일이에요.
        다음 본운동은 조금 천천히 시작해요.</p>}
      {partialWeek && <p>지난 계획 {partialWeek.unconfirmed.join(", ")}일 차 시간은 확인하지 못했어요.
        지난주 합계는 추정하지 않았어요.</p>}
      {timeOnlyDays && <p>{timeOnlyDays.join(", ")}일 차는 계획보다 짧게 기록했어요. 완료로 보지 않고 적어 둔 시간만 비교해요.</p>}
      {single && !value && <button type="button" className="app-choice-control" onClick={() => onApply(single.plan)}>
        {single.day}일 차 이지런만 {duration(single.from)} → {duration(single.to)}으로
      </button>}
      <p>{previous ? "지난 기록은 7일 최대 " + previous + "분이에요. " : ""}
        이번 계획은 7일 최대 {duration(maximum)}입니다.</p>
      <div className="plan-load__minutes">
        <label>7일 합계 <input inputMode="numeric" value={value} maxLength={5}
          onChange={e => { setValue(e.currentTarget.value); setLimit(undefined) }}
          onKeyDown={e => { if (e.key === "Enter") { e.preventDefault(); if (valid) compare() } }} /> 분</label>
        <button type="button" className="app-choice-control" disabled={!valid} onClick={compare}>비교</button>
      </div>
      {limit && <div role="status">
        {secondFits && <button type="button" className="app-choice-control"
          onClick={() => onCompareSecond({ minutes: limit, matchPerformed })}>
          이지런을 더 줄이지 않아도 되는 B안 보기
        </button>}
        {proposal ? <>
          <p>{matchPerformed && "지난 기록의 7일 구간에 맞춰 "}이지런 {proposal.changes.length}회를 줄이면 최대 {duration(proposal.after)}입니다.</p>
          {proposal.changes.map(change => <div key={change.day}>
            {isoShift(start, change.day - 1).slice(5).replace("-", "/")} {duration(change.from)} → {duration(change.to)}
          </div>)}
          {!!peer?.changes.length && <details>
            <summary>{alternative ? "A" : "B"}안도 달라져요</summary>
            {peer.changes.map(c => <div key={c.day}>{c.day}일 차 이지런 {duration(c.from)} → {duration(c.to)}</div>)}
          </details>}
          {second && <p>이 시간에는 B안만 선택할 수 있어요.</p>}
        </> : second && onCompareSecond ? <>
          <p>A안은 이 시간에 맞지 않아요. B안은 최대 {duration(second.other.after)}까지 줄일 수 있어요.</p>
          <button type="button" className="app-choice-control" onClick={() => onCompareSecond({ minutes: limit, matchPerformed })}>B안과 비교하기</button>
        </> : secondFits ? null : <p>{!exceeds ? "이미 이 시간 안에 끝나요." : matchPerformed
          ? "지난 기록과 같은 날짜 배분은 어려워요. 7일 합계로 비교해 보세요."
          : "이지런만 줄여서는 맞출 수 없어요. 운동할 날이나 훈련 횟수를 다시 골라 주세요."}</p>}
      </div>}
      {proposal && fit && <button type="button" className="plan-load__confirm" onClick={() => onApply(fit.plan)}>
        {duration(proposal.after)} 계획으로 바꾸기
      </button>}
    </div>
  </details>
}
