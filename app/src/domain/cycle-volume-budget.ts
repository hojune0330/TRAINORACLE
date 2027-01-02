import type { PlanSession } from "@impl/plan-generator/types"
import { canonicalPaceDistance } from "@impl/prescription/record-pace"
import { isLongRun } from "./long-run"
import type { PlanBetaIntake } from "./plan-beta-schema"
import { sessionUpperSeconds } from "./plan-schedule"
import type { DayTime } from "./plan-week-limit"

export type EasyChoice = { a: { id: string; seconds: number }; b: { id: string; seconds: number } }
export type EasyDay = { day: number; slot: "AM" | "PM"; choices: EasyChoice[] }
export type VolumeContext = {
  readonly performedDays?: readonly DayTime[]
  readonly priorityDay?: number
}

type Budget = {
  remaining: number[]
  removed: number
  mismatch: number
  edited: number
  picks: number[]
}

// Ties only. Prefer to leave room before the chosen quality session. For
// endurance events protect the long outing and use a shorter support day.
// Neither the event nor an observation is a multiplier for training volume.
function dayOrder(sessions: readonly PlanSession[], intake: PlanBetaIntake, context: VolumeContext) {
  const event = canonicalPaceDistance(intake.eventDistanceM)
  const distance = event === 21097.5 || event === 42195
  const target = context.priorityDay ?? (distance ? sessions.find(isLongRun)?.day : undefined) ??
    sessions.find(s => s.role === "QUALITY" && s.plannedEnergyIntent === intake.trainingFocus)?.day
  const order = (d: EasyDay) => target === undefined ? d.day : d.day < target ? target - d.day : d.day
  return (a: EasyDay, b: EasyDay) => {
    const seconds = a.choices[0]!.a.seconds - b.choices[0]!.a.seconds
    return (distance ? seconds : -seconds) || order(a) - order(b) || a.day - b.day
  }
}

function better(x: Budget, y: Budget) {
  if (x.removed !== y.removed) return x.removed < y.removed
  if (x.mismatch !== y.mismatch) return x.mismatch < y.mismatch
  if (x.edited !== y.edited) return x.edited < y.edited
  const different = x.picks.findIndex((p, i) => p !== y.picks[i])
  return different >= 0 && x.picks[different]! > y.picks[different]!
}

/** Solve every overlapping 7-day limit together, not just the largest one
 * at each step. The calendar has at most four windows. For equal remaining
 * overages only the best partial allocation can improve the final result. */
export function allocateEasyDays(sessions: readonly PlanSession[], intake: PlanBetaIntake,
  days: readonly EasyDay[], limitSeconds: number, context: VolumeContext): Map<number, EasyChoice> | null {
  const length = Math.ceil(intake.requestedFrameLength)
  const windows = Array<number>(Math.max(1, length - 6)).fill(0)
  const covers = (day: number, index: number) => day > index && day <= index + 7
  for (const session of sessions) {
    const seconds = sessionUpperSeconds(session)
    if (seconds === null) return null
    for (const [i, value] of windows.entries()) if (covers(session.day, i)) windows[i] = value + seconds
  }
  const required = windows.map(time => Math.max(0, time - limitSeconds))
  const sorted = days.slice().sort(dayOrder(sessions, intake, context))
  const performed = new Map(context.performedDays?.map(d => [d.day, d.seconds]))
  let states: Budget[] = [{ remaining: required, removed: 0, mismatch: 0, edited: 0, picks: [] }]
  for (const day of sorted) {
    const best = new Map<string, Budget>()
    const logged = performed.get(day.day)
    for (const state of states) {
      for (const [index, { a }] of day.choices.entries()) {
        const cut = day.choices[0]!.a.seconds - a.seconds
        const remaining = state.remaining.map((n, i) => covers(day.day, i) ? Math.max(0, n - cut) : n)
        if (index && remaining.every((n, i) => n === state.remaining[i])) continue
        const option = { remaining, removed: state.removed + cut,
          mismatch: state.mismatch + (logged === undefined ? 0 : Math.abs(a.seconds - logged)),
          edited: state.edited + (index ? 1 : 0), picks: [...state.picks, index] }
        const key = remaining.join(",")
        const other = best.get(key)
        if (!other || better(option, other)) best.set(key, option)
      }
    }
    states = [...best.values()]
  }
  const match = states.find(state => state.remaining.every(n => n === 0))
  if (!match) return null
  const changes = new Map<number, EasyChoice>()
  for (const [i, index] of match.picks.entries()) {
    if (index) changes.set(sorted[i]!.day, sorted[i]!.choices[index]!)
  }
  return changes
}
