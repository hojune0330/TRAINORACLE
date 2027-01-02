import type { PlanSession } from "@impl/plan-generator/types"
import { trainingAllocation, type PriorityOffer } from "../../domain/cycle-blueprint"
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
  return <details className="plan-candidate-disclosure plan-load">
    <summary>{choice.kind === "INTERVAL" ? "인터벌을 더 짧게 나누기" : "템포런 방식 바꾸기"}</summary>
    <div className="plan-load__ask">
      <p>{trainingDayLabel(start, choice.day, choice.slot)} 본운동</p>
      <div>{choice.from} → {choice.to}<span>{choice.recovery}</span></div>
      <p>{choice.duration}</p>
      {changes?.map(c => <div key={c.day}>
        {isoShift(start, c.day - 1).slice(5).replace("-", "/")} 이지런 {time(c.from)} → {time(c.to)}
      </div>)}
      <button type="button" className="plan-load__confirm" onClick={() => onChoose(choice.key)}>나눠 달리기 선택</button>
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
