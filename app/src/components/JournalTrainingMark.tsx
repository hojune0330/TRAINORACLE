import type { ReactNode } from "react"
import { Check } from "lucide-react"
import type { CalendarTrainingMarkData } from "../domain/calendar-training-presentation"
import type { WorkoutShape } from "../domain/workout-shape"
import { CalendarTrainingMark } from "./CalendarTrainingMark"
import { WorkoutSign } from "./WorkoutPicture"

const felt = (effort: number): WorkoutShape => ({ bars: [{ part: "work", seconds: 1, effort }],
  amount: null, breaks: [], warmup: null, cooldown: null, complete: true })

/** One decimal is enough in a day cell, and a unit never breaks in the middle. */
function CellAmount({ amount }: { readonly amount: string }) {
  const [, value, unit] = /^([\d.]+)(\D+)$/u.exec(amount) ?? []
  return value === undefined ? <>{amount}</> : <><span>{Number(Number(value).toFixed(1))}</span><wbr /><span>{unit}</span></>
}

/** A saved record in a calendar: one block as high as it felt, and the amount that was written down.
 *  Beside planned workouts, which are blocks too, a check says that this one was done. */
export function JournalTrainingMark({ record, done, ...mark }: CalendarTrainingMarkData & { readonly done?: boolean }): ReactNode {
  const sign = done ? <Check size={18} aria-hidden="true" className="calendar-training-mark__done" />
    : record?.effort && <WorkoutSign shape={felt(record.effort)} />
  return <CalendarTrainingMark {...mark} {...(done && { done })} {...(sign && { sign })}>
    {record && <strong className="calendar-training-mark__amount">{record.amount ? <CellAmount amount={record.amount} /> : `힘듦 ${record.effort}`}</strong>}
  </CalendarTrainingMark>
}
