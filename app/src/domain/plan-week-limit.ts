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
type WeekLimit = {
  readonly minutes: number
  readonly secondOnly: boolean
  readonly windows?: readonly number[]
}

const limits = new WeakMap<PlanGenerationSuccess, WeekLimit>()
export const weekLimit = (plan: PlanGenerationSuccess) => limits.get(plan)?.minutes
export const secondOnly = (plan: PlanGenerationSuccess) => limits.get(plan)?.secondOnly === true
export const validWeekMinutes = (minutes: number) =>
  Number.isSafeInteger(minutes) && minutes > 0 && minutes <= 7 * 24 * 60

function withinLimits(plan: PlanGenerationSuccess, limit: WeekLimit) {
  if (!validWeekMinutes(limit.minutes)) return false
  const candidates = limit.secondOnly ? [plan.candidates[1]] : plan.candidates
  return candidates.every(c => {
    const windows = sessionWindows(c.sessions, c.frame.projectionLengthDays ?? c.frame.lengthDays)
    return windows && (!limit.windows || windows.length === limit.windows.length) &&
      windows.every((t, i) => t <= limit.minutes * 60 && (!limit.windows || t <= limit.windows[i]!))
  })
}

export function respectsWeekLimit(plan: PlanGenerationSuccess, minutes = weekLimit(plan),
  selected?: PlanGenerationSuccess["candidates"][number]) {
  const limit = limits.get(plan)
  if (limit?.secondOnly && selected !== plan.candidates[1]) return false
  return minutes === undefined || withinLimits(plan, { secondOnly: false, ...limit,
    minutes: Math.min(minutes, limit?.minutes ?? minutes) })
}

export function carryWeekLimit(next: PlanGenerationSuccess, minutes: number | undefined,
  restrictToSecond = false, windows?: readonly number[]) {
  if (minutes === undefined) return true
  const previous = limits.get(next)
  const retained = windows?.map((v, i) => Math.min(v, previous?.windows?.[i] ?? Infinity)) ?? previous?.windows
  const limit = { minutes: Math.min(minutes, previous?.minutes ?? minutes),
    secondOnly: restrictToSecond || secondOnly(next), ...(retained && { windows: retained }) }
  if (!withinLimits(next, limit)) return false
  limits.set(next, limit)
  return true
}

export function inheritWeekLimit(previous: PlanGenerationSuccess, next: PlanGenerationSuccess) {
  const cap = limits.get(previous)
  return !cap || carryWeekLimit(next, cap.minutes, cap.secondOnly, cap.windows)
}
