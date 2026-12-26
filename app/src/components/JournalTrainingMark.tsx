import type { ReactNode } from "react"
import type { CalendarTrainingMarkData } from "../domain/calendar-training-presentation"
import type { WorkoutShape } from "../domain/workout-shape"
import { CalendarTrainingMark } from "./CalendarTrainingMark"
import { WorkoutSign } from "./WorkoutPicture"

const felt = (effort: number): WorkoutShape => ({ bars: [{ part: "work", seconds: 1, effort }],
  amount: null, breaks: [], warmup: null, cooldown: null, complete: true })

/** A saved record in a calendar: one block as high as it felt, and the amount that was written down. */
export function JournalTrainingMark({ record, ...mark }: CalendarTrainingMarkData): ReactNode {
  return <CalendarTrainingMark {...mark} {...(record?.effort && { sign: <WorkoutSign shape={felt(record.effort)} /> })}>
    {record && <strong className="calendar-training-mark__amount">{record.amount ?? `${record.effort}점`}</strong>}
  </CalendarTrainingMark>
}
