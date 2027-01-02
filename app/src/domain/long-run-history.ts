import { LONGEST_RUN_KM, LONG_RUN_MAXIMUM_MINUTES, LONG_RUN_MINIMUM_MINUTES, LONG_RUN_STEP_MINUTES,
  type LongRunStop } from "@impl/prescription/catalog-longer-runs"
import { canonicalPaceDistance } from "@impl/prescription/record-pace"
import type { PlanSession } from "@impl/plan-generator/types"
import { journalHasPainSignal } from "./body-part-metadata"
import { isoShift } from "./dates"
import { ambiguousRunSources } from "./plan-journal-evidence"
import type { JournalEntry } from "./journal-schema"
import { linkedLongRuns, type LongRunOutcome } from "./long-run-evidence"
import { isLongRun } from "./long-run"
import { parseDistanceKm, parseDurationMin } from "./numeric-input"
import type { PlanBetaStateV3 } from "./plan-beta-schema"

// Sources: BJSM 2025 cohort of 5,205 runners (PMC12421110) for the 30 days and the 10%;
// it is observational, measures distance, and says increases under 10% are not proven safe either.
// Fokkema 2020 (PMC7496388) and a review of 92 marathon plans (PMC11065819) behind the two distances.
export const LONG_RUN_LOOKBACK_DAYS = 30
export const LONG_RUN_INCREASE = 1.1
/** Chosen for this product from those studies, not a limit any of them measured. Other events keep 60 minutes. */
export { LONGEST_RUN_KM }
/** The study warns about one 10% step after another. Two runs at the same length first is this product's choice. */
export const RUNS_BEFORE_LONGER = 2
const EASY_RPE = 4

export type LongRunHistory = {
  /** Longest run by distance in the 30 days before the plan. */
  readonly longest: { readonly km: number; readonly minutes: number }
  /** Comfortable, pain-free runs, in minutes. */
  readonly easyMinutes: readonly number[]
  readonly pain: boolean
  readonly lastOutcome?: LongRunOutcome
}

/** Runs with both a distance and a time. Races, other sports and walking-pace outings do not count. */
export function longRunHistory(entries: readonly JournalEntry[], startDate: string,
  readOriginals?: () => readonly PlanBetaStateV3[] | null): LongRunHistory | undefined {
  const from = isoShift(startDate, -LONG_RUN_LOOKBACK_DAYS)
  const recent = entries.filter(e => e.date >= from && e.date < startDate)
  const ambiguous = ambiguousRunSources(recent)
  const linked = linkedLongRuns(recent, ambiguous, readOriginals)
  const attempts = [...linked.values()].sort((a, b) => b.day.localeCompare(a.day) || b.slot.localeCompare(a.slot))
  const latest = attempts[0]
  const runs = recent.flatMap(entry => {
    if (entry.kind !== "post-session" || ambiguous.has(entry.id)) return []
    // Older standalone logs have no outcome. Never treat an explicit change or
    // an unresolved import as proof of completing the requested run.
    if (entry.activityOutcome !== "COMPLETED" && (entry.activityOutcome !== undefined || entry.plannedSessionLink)) return []
    if (entry.planExecutionRelation === "MODIFIED" || entry.objectiveDataState === "CONFLICT" ||
      entry.objectiveDataState === "REVIEW_REQUIRED" || entry.objectiveDataState === "WAITING") return []
    const link = entry.plannedSessionLink
    const result = link && linked.get(link.plannedSessionId)?.outcome
    if (link && result !== "FINISHED" && result !== "ABOVE_TARGET" && result !== "DISTANCE_FIRST") return []
    const km = parseDistanceKm(entry.distanceKm), minutes = parseDurationMin(entry.durationMin)
    if (!km || !minutes || minutes / km < 2.5 || minutes / km > 10) return []
    return [{ date: entry.date, slot: entry.activitySlot, km, minutes,
      easy: (!link || result === "FINISHED") && entry.rpeBand === undefined &&
        (!entry.fieldProvenance || entry.fieldProvenance.rpe?.provenance === "EXPLICIT") &&
        entry.rpe >= 1 && entry.rpe <= EASY_RPE }]
  })
  const longest = [...runs].sort((a, b) => b.km - a.km || a.minutes - b.minutes)[0]
  // Two copies of one observation are not two successful outings. Keep
  // separately identified AM/PM sessions, but do not count unassigned copies.
  const proofs = new Map<string, Set<string>>()
  const easyMinutes: number[] = []
  for (const run of runs) {
    if (!run.easy) continue
    const key = [run.date, run.km, run.minutes].join("/")
    const slots = proofs.get(key) ?? new Set<string>()
    const slot = run.slot === "AM" || run.slot === "PM" ? run.slot : undefined
    if (!proofs.has(key) || (slot && !slots.has(slot) && slots.size === 1)) easyMinutes.push(run.minutes)
    if (slot) slots.add(slot)
    proofs.set(key, slots)
  }
  return longest && { longest: { km: longest.km, minutes: longest.minutes }, easyMinutes,
    ...(latest && { lastOutcome: latest.outcome }),
    pain: attempts.some(r => r.outcome === "PAIN") || recent.some(e => e.kind !== "race" && journalHasPainSignal(e)) }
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
  // Older comfortable runs cannot overrule the latest linked attempt.
  const settled = (!history.lastOutcome || history.lastOutcome === "FINISHED")
    && history.easyMinutes.filter(m => m >= now).length >= RUNS_BEFORE_LONGER
  const longer = step(Math.min(minutes * LONG_RUN_INCREASE, ceiling))
  return [...new Set([LONG_RUN_MINIMUM_MINUTES, now, ...(settled ? [longer] : [])])].sort((a, b) => a - b)
}

/** The distance not to pass on that day, whatever the pace. */
export function longRunDistanceLimit(eventDistanceM: number, history: LongRunHistory | undefined): number | undefined {
  const cap = LONGEST_RUN_KM[canonicalPaceDistance(eventDistanceM)]
  return history && cap ? Math.floor(Math.min(history.longest.km * LONG_RUN_INCREASE, cap) * 10 + 1e-9) / 10 : undefined
}

/** Persist only the limit shown for this plan. Do not copy a runner's history into a workout. */
export function longRunStopFor(eventDistanceM: number, history: LongRunHistory | undefined,
  carryFrom?: PlanBetaStateV3 | null): LongRunStop | undefined {
  if (!history || history.longest.minutes < LONG_RUN_MINIMUM_MINUTES) return undefined
  const limitKm = longRunDistanceLimit(eventDistanceM, history)
  if (!limitKm) return undefined
  const current = Math.round(limitKm * 1000)
  // Matching the duration of a carried run is not consent to run farther.
  const previous = carryFrom?.activePlan.sessions.find(isLongRun) as PlanSession | undefined
  const old = previous?.prescription.kind === "RPE_TIME_RANGE"
    ? previous.prescription.catalogWorkout?.inputs.longRunStop : undefined
  return { version: 1, maximumMeters: old ? Math.min(current, old.maximumMeters) : current }
}
