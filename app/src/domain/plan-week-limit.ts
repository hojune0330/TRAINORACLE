import type { PlanGenerationSuccess, PlanSession } from "@impl/plan-generator/types"
import { sessionUpperSeconds } from "./plan-schedule"

export type DayTime = { day: number; seconds: number }

export function rollingSeconds(days: readonly DayTime[], length: number): number[] {
  return Array.from({ length: Math.max(1, Math.ceil(length) - 6) }, (_, i) =>
    days.reduce((sum, t) => sum + (t.day > i && t.day <= i + 7 ? t.seconds : 0), 0))
}

export function busiest(days: readonly DayTime[], length: number) {
  const totals = rollingSeconds(days, length)
  const seconds = Math.max(...totals)
  return { start: totals.indexOf(seconds) + 1, seconds }
}

export function sessionWindows(sessions: readonly PlanSession[], length: number) {
  const times: DayTime[] = []
  for (const session of sessions) {
    const seconds = sessionUpperSeconds(session)
    if (seconds === null) return null
    times.push({ day: session.day, seconds })
  }
  return rollingSeconds(times, length)
}

export function busiestWeek(sessions: readonly PlanSession[], length: number) {
  const times = sessionWindows(sessions, length)
  return times && Math.max(...times)
}

// This is an explicit preview constraint, not a new permanent athlete
// attribute. Once saved, the individual session bindings are authoritative.
const limits = new WeakMap<PlanGenerationSuccess, { minutes: number; secondOnly: boolean }>()
export const weekLimit = (plan: PlanGenerationSuccess) => limits.get(plan)?.minutes
export const secondOnly = (plan: PlanGenerationSuccess) => limits.get(plan)?.secondOnly === true
export const validWeekMinutes = (minutes: number) =>
  Number.isSafeInteger(minutes) && minutes > 0 && minutes <= 7 * 24 * 60

export function respectsWeekLimit(plan: PlanGenerationSuccess, minutes = weekLimit(plan),
  selected?: PlanGenerationSuccess["candidates"][number]) {
  const restricted = secondOnly(plan)
  if (restricted && selected !== plan.candidates[1]) return false
  const candidates = restricted ? [plan.candidates[1]] : plan.candidates
  return minutes === undefined || (validWeekMinutes(minutes) && candidates.every(c =>
    (busiestWeek(c.sessions, c.frame.projectionLengthDays ?? c.frame.lengthDays) ?? Infinity) <= minutes * 60))
}

export function carryWeekLimit(next: PlanGenerationSuccess, minutes: number | undefined, restrictToSecond = false) {
  if (minutes === undefined) return true
  const limit = Math.min(minutes, weekLimit(next) ?? minutes)
  const restricted = restrictToSecond || secondOnly(next)
  if (restricted) {
    const c = next.candidates[1]
    const peak = busiestWeek(c.sessions, c.frame.projectionLengthDays ?? c.frame.lengthDays)
    if (!validWeekMinutes(limit) || !peak || peak > limit * 60) return false
  } else if (!respectsWeekLimit(next, limit)) return false
  limits.set(next, { minutes: limit, secondOnly: restricted })
  return true
}

export function inheritWeekLimit(previous: PlanGenerationSuccess, next: PlanGenerationSuccess) {
  return carryWeekLimit(next, weekLimit(previous), secondOnly(previous))
}
