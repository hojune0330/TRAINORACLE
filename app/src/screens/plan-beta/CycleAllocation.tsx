import type { PlanSession } from "@impl/plan-generator/types"
import { trainingAllocation, type EventOrderOffer, type PriorityOffer } from "../../domain/cycle-blueprint"
import { workNames } from "../../domain/event-work-priority"
import { busiestWeek } from "../../domain/plan-week-limit"
import type { MethodChoice } from "../../domain/priority-method"
import { isoShift } from "../../domain/dates"
import { notationTime } from "../../domain/workout-notation"
import { sessionLabel, trainingDayLabel } from "./labels"

const time = (seconds: number) => notationTime(seconds, "PLAIN")

export function ChoosePractice({ choice, start, alternative, onChoose }: {
  choice: MethodChoice
  alternative: boolean
  start: string
  onChoose: (key: string) => void
}) {
  const changes = choice.changes?.[alternative ? 1 : 0]
  const extra = choice.extraRecovery, keep = choice.keepEasy
  const shorter = changes?.reduce((sum, c) => sum + c.from - c.to, 0) ?? 0
  const name = choice.kind === "INTERVAL" ? "인터벌" : "템포런"
  return <details className="plan-candidate-disclosure plan-load">
    <summary>{choice.restore ? "이전 " + name + "과 비교하기" :
      choice.kind === "INTERVAL" ? "인터벌을 더 짧게 나누기" : "템포런 방식 바꾸기"}</summary>
    <div className="plan-load__ask">
      <p>{trainingDayLabel(start, choice.day, choice.slot)} 본운동</p>
      {choice.restore && <p>이전에는 {choice.restore.previous}점, 나눠 달린 이번엔 {choice.restore.current}점이었어요.</p>}
      <div>{choice.from} → {choice.to}<span>{choice.recovery}</span></div>
      <p>{choice.duration}</p>
      {extra && <p>회복에 {time(extra.jog + extra.pause)} 더 써요. 조깅 {time(extra.jog)}, 걷거나 쉬기 {time(extra.pause)}이에요.</p>}
      {changes && shorter > 0 && <>
        <p>주간 시간을 지키려면 {changes.length === 1 ? changes[0]!.day + "일 차 " : ""}이지런이 {time(shorter)} 줄어요.</p>
        {changes.map(c => <div key={c.day}>
          {isoShift(start, c.day - 1).slice(5).replace("-", "/")} 이지런 {time(c.from)} → {time(c.to)}
        </div>)}
      </>}
      {(!keep || shorter > 0) && <button type="button" className="plan-load__confirm" onClick={() => onChoose(choice.key)}>
        {choice.restore ? "이전 " + name + " 선택" : shorter > 0 ? "이지런을 줄여 시간 맞추기" : "나눠 달리기 선택"}
      </button>}
      {extra && keep && <>
        <p>이지런을 유지하면 7일 최대 {time(keep.peaks[alternative ? 1 : 0])}입니다.</p>
        <button type="button" className={shorter ? "app-choice-control" : "plan-load__confirm"} onClick={() => onChoose(keep.key)}>
          이지런 유지하고 회복 {time(extra.jog + extra.pause)} 추가
        </button>
      </>}
    </div>
  </details>
}

export function EventOrderChoice({ offer, alternative, start, onChoose }: {
  offer: EventOrderOffer
  alternative: boolean
  start: string
  onChoose: (key: string) => void
}) {
  const peak = offer.windows[alternative ? 1 : 0]
  if (!peak) return null
  return <details className="plan-candidate-disclosure plan-load">
    <summary>종목 기본 순서와 비교하기</summary>
    <div className="plan-load__ask">
      {offer.days.map(s => <div key={s.day}>{trainingDayLabel(start, s.day, s.slot)} {workNames[s.purpose]}</div>)}
      <p>운동량은 같고 두 날의 순서만 바뀌어요.</p>
      {peak.increases.map(w => <div key={w.firstDay}>
        {w.firstDay}~{w.firstDay + 6}일 차 <span>{time(w.before)} → {time(w.after)}</span>
      </div>)}
      {peak.before !== peak.after
        ? <p>7일 최대 합계는 {time(peak.before)} → {time(peak.after)}입니다.</p>
        : peak.increases.length > 0 && <p>7일 최대 합계는 그대로예요. ({time(peak.after)})</p>}
      <button type="button" className="plan-load__confirm" onClick={() => onChoose(offer.key)}>기본 순서 선택</button>
    </div>
  </details>
}

export function CycleAllocation({ sessions, days }: { sessions: readonly PlanSession[]; days: number }) {
  const parts = trainingAllocation(sessions)
  if (!parts || parts.length < 2) return null
  const total = parts.reduce((sum, part) => sum + part.seconds, 0)
  const peak = days > 7 ? busiestWeek(sessions, days) : null
  return <section className="cycle-allocation" aria-label="훈련 시간 배분">
    <p>{days}일 합계 최대 {time(total)}{peak ? <><br />가장 긴 7일은 {time(peak)}</> : null}</p>
    <dl>{parts.map(part => <div key={part.label}>
      <dt>{part.label}</dt>
      <dd><span aria-hidden="true" style={{ width: (100 * part.seconds / total) + "%" }} />{time(part.seconds)}</dd>
    </div>)}</dl>
  </section>
}

export function PriorityChoice({ offer, sessions, start, alternative, onChoose }: {
  offer: PriorityOffer
  alternative: boolean
  sessions: readonly PlanSession[]
  start: string
  onChoose: (key: string) => void
}) {
  const selection = offer.selection
  const chosen = sessions.find(s => s.role === "QUALITY" && s.plannedEnergyIntent === selection.purpose)
  if (!chosen) return null
  const name = sessionLabel(chosen, true)
  const changes = alternative ? offer.other.changes : selection.changes
  const peak = alternative ? offer.other.after : offer.peakSeconds
  return <section className="plan-load" aria-label="지난 두 계획에 맞춘 제안">
    <p>두 계획 모두 {name} 때만 목표보다 힘들었어요.</p>
    <details className="plan-candidate-disclosure">
      <summary>{workNames[selection.purpose]} 훈련부터 해볼까요?</summary>
      <div className="plan-load__ask">
        <p>{changes?.length ? "본운동 순서를 바꾸고 이지런을 줄여요." : "본운동 순서만 바꿔요."} 가장 긴 7일은 {time(peak)}예요.</p>
        {changes?.map(c => <div key={c.day}>
          {isoShift(start, c.day - 1).slice(5).replace("-", "/")} 이지런 {time(c.from)} → {time(c.to)}
        </div>)}
        <button className="plan-load__confirm" type="button" onClick={() => onChoose(offer.key)}>{name} 먼저 하기</button>
      </div>
    </details>
  </section>
}
