import { plannedCalendarTone, type CalendarTrainingTone } from "./calendar-training-presentation"
import { connectedWeeklyFacts } from "./connected-weekly-facts"
import { cumulativeDistance } from "./cumulative-distance"
import { isoShift, weekStartOf } from "./dates"
import { homeSessionKey } from "./home-session-records"
import { homePlanWindow, type HomePlan } from "./home-view-model"
import { isOtherTrainingDate } from "./plan-schedule"
import type { StructuredJournalObservation } from "./journal-observation"
import type { JournalEntry } from "./journal-schema"
import { sessionPicture, type WorkoutShape } from "./workout-shape"

export type HomeCycleDay = {
  readonly date: string
  readonly teamTraining?: boolean
  /** App workouts only. Team dates have neither a workout nor prescribed rest. */
  readonly work: readonly { readonly key: string; readonly tone: CalendarTrainingTone; readonly shape: WorkoutShape | null }[]
}

const CYCLE_DAYS = 10

/** The ten-day stretch of the plan that holds today, or its first one before the start. Null once the plan is over. */
export function homeCycle(plan: HomePlan | null, today: string): readonly HomeCycleDay[] | null {
  const range = homePlanWindow(plan)
  if (!plan || !range || range.endDate < today) return null
  const { startDate: start, dayCount: last } = range
  let from = 1
  while (isoShift(start, from - 1 + CYCLE_DAYS) <= today) from += CYCLE_DAYS
  return Array.from({ length: Math.min(CYCLE_DAYS, last - from + 1) }, (_, index) => {
    const date = isoShift(start, from + index - 1)
    if (isOtherTrainingDate(plan.intake.personalSchedule, date)) return { date, teamTraining: true, work: [] }
    const work = plan.activePlan.sessions
      .filter(session => session.day === from + index && session.role !== "REST")
      .sort((a, b) => a.slot.localeCompare(b.slot))
      .map(session => ({ key: homeSessionKey(session), tone: plannedCalendarTone(session), shape: sessionPicture(session)?.shape ?? null }))
    return { date, work }
  })
}

export type HomeWeek = {
  /** Null when no record this week has a usable distance; never shown as zero. */
  readonly totalKm: number | null
  readonly sessions: number
  /** Sessions whose distance is not part of the total. */
  readonly leftOut: number
  readonly days: readonly { readonly date: string; readonly km: number | null; readonly performed: boolean }[]
}

/** Monday to Sunday: sessions counted like the weekly facts, distance summed like the analysis screens. */
export function homeWeek(observations: readonly StructuredJournalObservation[], entries: readonly JournalEntry[], today: string): HomeWeek {
  const start = weekStartOf(today)
  const range = (startDate: string, endDate: string) =>
    cumulativeDistance(observations, { kind: "WEEK_TO_DATE", startDate, endDate, precision: "LOCAL_DATE" })
  const records = connectedWeeklyFacts(entries, today)?.current.records ?? []
  const total = range(start, today)
  return {
    totalKm: total.totalKm,
    sessions: records.length,
    leftOut: Math.max(0, records.length - total.includedSourceCount),
    days: Array.from({ length: 7 }, (_, index) => {
      const date = isoShift(start, index)
      return { date, km: date > today ? null : range(date, date).totalKm, performed: records.some(record => record.date === date) }
    }),
  }
}
