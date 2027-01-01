import { LONG_RUN_MAXIMUM_MINUTES, LONG_RUN_MINIMUM_MINUTES, LONG_RUN_STEP_MINUTES } from "@impl/prescription/catalog-longer-runs"
import { canonicalPaceDistance } from "@impl/prescription/record-pace"
import { journalHasPainSignal } from "./body-part-metadata"
import { isoShift } from "./dates"
import { parseFileObservation } from "./import/file-observation"
import type { JournalEntry } from "./journal-schema"
import { parseDistanceKm, parseDurationMin } from "./numeric-input"

// Sources: BJSM 2025 cohort of 5,205 runners (PMC12421110) for the 30 days and the 10%;
// it is observational, measures distance, and says increases under 10% are not proven safe either.
// Fokkema 2020 (PMC7496388) and a review of 92 marathon plans (PMC11065819) behind the two distances.
export const LONG_RUN_LOOKBACK_DAYS = 30
export const LONG_RUN_INCREASE = 1.1
/** Chosen for this product from those studies, not a limit any of them measured. Other events keep 60 minutes. */
export const LONGEST_RUN_KM: Readonly<Record<number, number>> = { 21097.5: 21, 42195: 32 }
/** The study warns about one 10% step after another. Two runs at the same length first is this product's choice. */
export const RUNS_BEFORE_LONGER = 2
const EASY_RPE = 4

export type LongRunHistory = {
  /** Longest run by distance in the 30 days before the plan. */
  readonly longest: { readonly km: number; readonly minutes: number }
  /** Comfortable, pain-free runs, in minutes. */
  readonly easyMinutes: readonly number[]
  readonly pain: boolean
}

/** Runs with both a distance and a time. Races, other sports and walking-pace outings do not count. */
export function longRunHistory(entries: readonly JournalEntry[], startDate: string): LongRunHistory | undefined {
  const from = isoShift(startDate, -LONG_RUN_LOOKBACK_DAYS)
  const recent = entries.filter(e => e.date >= from && e.date < startDate)
  const runs = recent.flatMap(entry => {
    if (entry.kind !== "post-session" || entry.activityOutcome === "RESTED" || entry.activityOutcome === "SKIPPED") return []
    const sport = entry.fileObservation && parseFileObservation(entry.fileObservation)?.sport
    if (sport && sport !== "RUNNING" && sport !== "UNKNOWN") return []
    const km = parseDistanceKm(entry.distanceKm), minutes = parseDurationMin(entry.durationMin)
    if (!km || !minutes || minutes / km < 2.5 || minutes / km > 10) return []
    return [{ km, minutes, easy: entry.rpe >= 1 && entry.rpe <= EASY_RPE }]
  })
  const longest = [...runs].sort((a, b) => b.km - a.km || a.minutes - b.minutes)[0]
  return longest && { longest: { km: longest.km, minutes: longest.minutes }, easyMinutes: runs.filter(r => r.easy).map(r => r.minutes),
    pain: recent.some(e => e.kind !== "race" && journalHasPainSignal(e)) }
}

const step = (minutes: number) => Math.floor((minutes + 1e-9) / LONG_RUN_STEP_MINUTES) * LONG_RUN_STEP_MINUTES

/** Lengths a runner may choose, in minutes. Always the reviewed 60; then what they already run; then one longer step.
 * Distance limits become time only through the runner's own longest run, never through an assumed pace. */
export function longRunLengths(eventDistanceM: number, history: LongRunHistory | undefined): readonly number[] {
  const cap = LONGEST_RUN_KM[canonicalPaceDistance(eventDistanceM)]
  if (!cap || !history || history.pain) return [LONG_RUN_MINIMUM_MINUTES]
  const { km, minutes } = history.longest
  const ceiling = Math.min(LONG_RUN_MAXIMUM_MINUTES, minutes * cap / km)
  const now = step(Math.min(minutes, ceiling))
  if (now < LONG_RUN_MINIMUM_MINUTES) return [LONG_RUN_MINIMUM_MINUTES]
  const settled = history.easyMinutes.filter(m => m >= now).length >= RUNS_BEFORE_LONGER
  const longer = step(Math.min(minutes * LONG_RUN_INCREASE, ceiling))
  return [...new Set([LONG_RUN_MINIMUM_MINUTES, now, ...(settled ? [longer] : [])])].sort((a, b) => a - b)
}

/** The distance not to pass on that day, whatever the pace. */
export function longRunDistanceLimit(eventDistanceM: number, history: LongRunHistory | undefined): number | undefined {
  const cap = LONGEST_RUN_KM[canonicalPaceDistance(eventDistanceM)]
  return history && cap ? Math.floor(Math.min(history.longest.km * LONG_RUN_INCREASE, cap) * 10 + 1e-9) / 10 : undefined
}
