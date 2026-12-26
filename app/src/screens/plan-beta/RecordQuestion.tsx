import type { LucideIcon } from "lucide-react"
import { nextActionFeedback } from "../../components/next-action"
import type { AthleteRecord } from "../../domain/athlete-records"
import { formatRecordTime, recordPurposeLabel } from "../../domain/athlete-record-display"
import "./record-question.css"

type Answer = { readonly label: string; readonly icon?: LucideIcon; readonly onClick: () => void }

/**
 * One look and one tap settle which record the plan uses, in place of a trip through the full record
 * list. A goal is named as a goal, never as what the runner can do today.
 */
export function RecordQuestion({ record, answers }: { readonly record: AthleteRecord; readonly answers: readonly Answer[] }) {
  const [year, month, day] = record.achievedOn?.split("-").map(Number) ?? []
  return <section className="record-question" aria-label="기준 기록 확인">
    <p><strong>{record.eventDistanceM}m {formatRecordTime(record.performanceSeconds)}</strong>
      <span>{record.purpose === "RACE_GOAL" ? "목표 기록이에요. 지금 실력은 아니에요."
        : [year && `${year}년 ${month}월 ${day}일`, recordPurposeLabel(record.purpose)].filter(Boolean).join(" ")}</span></p>
    <div>{answers.map(({ label, icon: Icon, onClick }, index) => <button key={label} type="button" onClick={onClick}
      {...(index === 0 && nextActionFeedback)} className={index === 0 ? "instant-plan__button next-action" : "instant-plan__secondary"}>
      {Icon && <Icon size={18} aria-hidden="true" />}{label}</button>)}</div>
  </section>
}
