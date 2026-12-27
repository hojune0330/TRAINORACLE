import { TriangleAlert, UsersRound } from "lucide-react"
import type { PlanSession } from "@impl/plan-generator/types"
import { resolveCatalogBinding } from "@impl/prescription/catalog-session-binding"
import { SessionSign, longestSession } from "../../components/WorkoutPicture"
import { CALENDAR_TRAINING_LABELS, plannedCalendarTone, TEAM_TRAINING_LABEL } from "../../domain/calendar-training-presentation"
import { isOtherTrainingDate, type PersonalSchedule } from "../../domain/plan-schedule"
import { isValidIsoDate, isoShift, isoToDate } from "../../domain/dates"
import { sessionLabel, sessionSlotLabel } from "./labels"
import "./plan-course-map.css"

const WEEKDAYS = ["일", "월", "화", "수", "목", "금", "토"] as const

export type PlanCourseDay = {
  readonly day: number
  readonly date: string | null
  readonly team?: true
  readonly sessions: readonly PlanSession[]
}

/** Read-only grouping of the candidate's own sessions. No dose, order or date is changed. */
export function planCourseDays(sessions: readonly PlanSession[], length: number, startDate: string, schedule?: PersonalSchedule): readonly PlanCourseDay[] {
  const dated = isValidIsoDate(startDate)
  return Array.from({ length }, (_, index) => {
    const date = dated ? isoShift(startDate, index) : null
    const day = index + 1
    // Keep the date but never expose a stored REST placeholder as a recommendation or an action.
    if (date && isOtherTrainingDate(schedule, date)) return { date, day, team: true, sessions: [] }
    return { day, date, sessions: sessions.filter(session => session.day === day).sort((a, b) => a.slot.localeCompare(b.slot)) }
  })
}

export function stripDay(day: PlanCourseDay) {
  return { day: day.day, name: courseDateLabel(day), label: String(day.date === null ? day.day : Number(day.date.slice(8))),
    ...(day.team && { team: true as const }) }
}

export function courseDateLabel({ date, day }: Pick<PlanCourseDay, "date" | "day">): string {
  if (date === null) return `${day}일째`
  const value = isoToDate(date)
  return `${value.getMonth() + 1}월 ${value.getDate()}일 ${WEEKDAYS[value.getDay()]}요일`
}

export function sessionCalculationUnavailable({ prescription }: PlanSession): boolean {
  return prescription.kind === "RPE_TIME_RANGE" && prescription.catalogWorkout !== undefined
    && !resolveCatalogBinding(prescription.catalogWorkout)
}

function dayDescription(day: PlanCourseDay): string {
  if (day.team) return `${courseDateLabel(day)}, ${TEAM_TRAINING_LABEL}`
  if (day.sessions.length === 0) return `${courseDateLabel(day)}, 예정된 훈련 없음`
  return [courseDateLabel(day), ...day.sessions.map(session => {
    const label = CALENDAR_TRAINING_LABELS[plannedCalendarTone(session)]
    if (session.role === "REST") return `${sessionSlotLabel(session.slot)} ${label}`
    return `${sessionSlotLabel(session.slot)} ${label} ${sessionLabel(session)}${sessionCalculationUnavailable(session) ? " 확인 필요" : ""}`
  })].join(", ")
}

/** The whole frame at a glance. Choosing a day only previews it; it never saves or edits. */
export function PlanCourseMap({ days, selectedDay, panelId, onSelect }: {
  readonly days: readonly PlanCourseDay[]
  readonly selectedDay: number
  readonly panelId: string
  readonly onSelect: (day: number) => void
}) {
  const longest = longestSession(days.flatMap(day => day.sessions))
  return <div className="plan-course-map" role="group" aria-label="날짜별 훈련 미리보기" data-length={days.length}>
    {days.map(day => <button key={day.day} type="button" className="plan-course-map__day"
      aria-pressed={day.day === selectedDay} aria-controls={panelId} aria-label={dayDescription(day)}
      onClick={() => onSelect(day.day)}>
      <span className="plan-course-map__date">{day.date === null ? `${day.day}일째`
        : <>{WEEKDAYS[isoToDate(day.date).getDay()]} <strong>{Number(day.date.slice(8))}</strong></>}</span>
      {day.team ? <UsersRound size={18} aria-hidden="true" />
        : day.sessions.length === 0 ? <span className="plan-course-map__role" data-tone="unknown">없음</span>
        : day.sessions.map(session => {
          const tone = plannedCalendarTone(session)
          return <span key={session.slot} className="plan-course-map__role" data-tone={tone}>
            {sessionCalculationUnavailable(session) ? <TriangleAlert size={14} aria-hidden="true" /> : <SessionSign session={session} longest={longest} />}
            {tone === "off" ? null : CALENDAR_TRAINING_LABELS[tone]}
          </span>
        })}
    </button>)}
  </div>
}

/** A visual reaction to the chosen day. It is not a health, safety or completion signal. */
export function PlanCourseReaction({ day }: { readonly day: PlanCourseDay }) {
  if (day.team) return <UsersRound className="plan-course-reaction" size={36} aria-hidden="true" />
  const tones = day.sessions.map(plannedCalendarTone)
  const scene = tones.includes("main") ? "track-day-otter.webp"
    : tones.every(tone => tone === "off") ? "preference-refresh-v1.webp" : "running-shoe-v2.webp"
  return <img className="plan-course-reaction" data-scene={tones.includes("main") ? "run" : undefined}
    src={`${import.meta.env.BASE_URL || "/"}illustrations/${scene}`} alt="" aria-hidden="true" width={56} height={56}
    onError={event => { event.currentTarget.hidden = true }} />
}
