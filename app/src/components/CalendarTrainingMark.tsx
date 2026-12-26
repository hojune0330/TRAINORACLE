import type { ReactNode } from "react"
import type { CalendarTrainingMarkData } from "../domain/calendar-training-presentation"
import { Flag, Target, Footprints, Leaf, Moon, MoveUpRight, NotebookPen, Activity } from "lucide-react"

const ROLE_ICONS = { race: Flag, main: Target, base: Footprints, recovery: Leaf, off: Moon, neural: MoveUpRight, journal: NotebookPen, unknown: Activity }

export function CalendarRoleIcon({ tone }: Pick<CalendarTrainingMarkData, "tone">) {
  const Icon = ROLE_ICONS[tone]
  return <Icon size={16} aria-hidden="true" className="calendar-role-icon" />
}

export function CalendarTrainingMark({ tone, label, slot, componentCue, recordCount, sign, done, children }: CalendarTrainingMarkData & {
  /** A finished record standing beside planned workouts. */
  readonly done?: boolean
  /** The session's own picture. The role icon stands in for it when there is none. */
  readonly sign?: ReactNode; readonly children?: ReactNode
}) {
  return <span className="calendar-training-mark" data-tone={tone} data-sign={sign ? true : undefined} data-done={done || undefined} data-record-count={recordCount && recordCount > 1 ? recordCount : undefined}>
    {sign ?? <CalendarRoleIcon tone={tone} />}
    {slot && <span className="calendar-training-mark__slot">{slot}</span>}
    <span className="calendar-training-mark__label">{sign ? <span className="calendar-training-mark__role">{label}</span> : label}{children}</span>
    {componentCue && <span className="calendar-training-mark__cue">{componentCue}</span>}
    {recordCount !== undefined && recordCount > 1 && <span className="calendar-training-mark__count">기록 {recordCount}개</span>}
  </span>
}
