import type { PlanSession } from "@impl/plan-generator/types"
import { canonicalPaceDistance } from "@impl/prescription/record-pace"
import { isLongRun } from "./long-run"
import type { PlanBetaIntake } from "./plan-beta-schema"
import { daySlotLimitMinutes } from "./plan-schedule"
import type { DayTime } from "./plan-week-limit"

export type EasyDose = { id: string; seconds: number }
export type EasyDay = { day: number; slot: "AM" | "PM"; choices: EasyDose[] }
export type VolumeContext = {
  readonly performedDays?: readonly DayTime[]
  readonly matchPerformed?: boolean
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
    const seconds = a.choices[0]!.seconds - b.choices[0]!.seconds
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
  days: readonly EasyDay[], required: readonly number[], context: VolumeContext,
  primary?: ReadonlyMap<number, EasyDose>): Map<number, EasyDose> | null {
  const covers = (day: number, index: number) => day > index && day <= index + 7
  const sorted = days.slice().sort(dayOrder(sessions, intake, context))
  const performed = new Map(context.performedDays?.map(d => [d.day, d.seconds]))
  let states: Budget[] = [{ remaining: [...required], removed: 0, mismatch: 0, edited: 0, picks: [] }]
  for (const day of sorted) {
    const best = new Map<string, Budget>()
    const logged = performed.get(day.day)
    const daily = intake.personalSchedule && daySlotLimitMinutes(intake.personalSchedule, day.day, day.slot)
    const ceiling = Math.min(primary?.get(day.day)?.seconds ?? Infinity, (daily ?? Infinity) * 60)
    const firstAllowed = day.choices.findIndex(choice => choice.seconds <= ceiling)
    if (firstAllowed < 0) return null
    for (const state of states) {
      for (const [index, choice] of day.choices.entries()) {
        if (index < firstAllowed) continue
        const cut = day.choices[0]!.seconds - choice.seconds
        const remaining = state.remaining.map((n, i) => covers(day.day, i) ? Math.max(0, n - cut) : n)
        if (index > firstAllowed && remaining.every((n, i) => n === state.remaining[i])) break
        const option = { remaining, removed: state.removed + cut,
          mismatch: state.mismatch + (logged === undefined ? 0 : Math.abs(choice.seconds - logged)),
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
  const changes = new Map<number, EasyDose>()
  for (const [i, index] of match.picks.entries()) {
    if (index) changes.set(sorted[i]!.day, sorted[i]!.choices[index]!)
  }
  return changes
}
