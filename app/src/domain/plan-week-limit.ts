import type { PlanGenerationSuccess, PlanSession } from "@impl/plan-generator/types"
import { sessionUpperSeconds } from "./plan-schedule"

export type DayTime = { day: number; seconds: number }

export function busiest(days: readonly DayTime[], length: number) {
  let peak = { start: 1, seconds: 0 }
  for (let start = 1; start <= Math.max(1, length - 6); start++) {
    const seconds = days.reduce((sum, t) => sum + (t.day >= start && t.day < start + 7 ? t.seconds : 0), 0)
    if (seconds > peak.seconds) peak = { start, seconds }
  }
  return peak
}

export function busiestWeek(sessions: readonly PlanSession[], length: number) {
  const times: DayTime[] = []
  for (const session of sessions) {
    const seconds = sessionUpperSeconds(session)
    if (seconds === null) return null
    times.push({ day: session.day, seconds })
  }
  return busiest(times, Math.ceil(length)).seconds
}

// This is an explicit preview constraint, not a new permanent athlete
// attribute. Once saved, the individual session bindings are authoritative.
const limits = new WeakMap<PlanGenerationSuccess, number>()
export const weekLimit = (plan: PlanGenerationSuccess) => limits.get(plan)
export const validWeekMinutes = (minutes: number) =>
  Number.isSafeInteger(minutes) && minutes > 0 && minutes <= 7 * 24 * 60

export function respectsWeekLimit(plan: PlanGenerationSuccess, minutes = weekLimit(plan)) {
  return minutes === undefined || (validWeekMinutes(minutes) && plan.candidates.every(c =>
    (busiestWeek(c.sessions, c.frame.projectionLengthDays ?? c.frame.lengthDays) ?? Infinity) <= minutes * 60))
}

export function carryWeekLimit(next: PlanGenerationSuccess, minutes: number | undefined) {
  if (minutes === undefined) return true
  const limit = Math.min(minutes, weekLimit(next) ?? minutes)
  if (!respectsWeekLimit(next, limit)) return false
  limits.set(next, limit)
  return true
}
