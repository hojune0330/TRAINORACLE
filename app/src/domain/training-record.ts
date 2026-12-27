import { cumulativeDistance } from "./cumulative-distance"
import { isoShift } from "./dates"
import { projectStructuredJournalObservations } from "./journal-observation"
import type { JournalEntry, PostSessionEntry } from "./journal-schema"
import { HARD_DAY_STEPS, RECENT_TRAINING_DAYS, SUSTAINED_MONTH_STEPS, WEEKLY_KM_STEPS, type RecentTraining } from "./recent-training"

const WEEKS = RECENT_TRAINING_DAYS / 7
/** Fewer written weeks than this say more about the journal than about the training. */
const WRITTEN_WEEKS = 11
/** Most runs must carry both a distance and an effort before their total is believed. */
const COMPLETE_SHARE = 0.8

export type TrainingRecord = {
  readonly weeklyKm: number
  /** Average hard days in ten days over the whole three months. */
  readonly hardDays: number
  /** The same facts in the steps the question uses. */
  readonly answer: RecentTraining
}

const hard = (e: PostSessionEntry) => e.plannedSessionLink?.plannedRole === "QUALITY" || e.rpe >= 7
  || e.rpeBand === "RPE_7_8" || e.rpeBand === "RPE_9_10"
const effortKnown = (e: PostSessionEntry) => e.rpe > 0 || (e.rpeBand !== undefined && e.rpeBand !== "UNKNOWN") || hard(e)
const highest = <T extends number>(steps: readonly T[], value: number) => steps.filter(step => step <= value).at(-1) ?? steps[0]!

/** What the journal shows for one stretch of three months, or null when it holds too little to say. */
function readStretch(entries: readonly JournalEntry[], end: string) {
  const start = isoShift(end, 1 - RECENT_TRAINING_DAYS)
  const inside = entries.filter(e => e.date >= start && e.date <= end)
  const done = inside.filter((e): e is PostSessionEntry => e.kind === "post-session"
    && e.activityOutcome !== "RESTED" && e.activityOutcome !== "SKIPPED")
  // Strength work without a distance is not a run with a missing distance.
  const runs = done.filter(e => e.distanceKm.trim() !== "" || !e.exerciseLog)
  const observations = projectStructuredJournalObservations(runs)
  const measured = new Set(observations.filter(o => (o.distanceKm ?? 0) > 0).map(o => o.sourceRef.sourceId))
  const written = Array.from({ length: WEEKS }, (_, i) => {
    const from = isoShift(start, i * 7), to = isoShift(from, 6)
    return runs.some(e => measured.has(e.id) && e.date >= from && e.date <= to)
  }).filter(Boolean).length
  if (written < WRITTEN_WEEKS || runs.filter(e => measured.has(e.id) && effortKnown(e)).length < runs.length * COMPLETE_SHARE) return null
  const { totalKm, conflictingSourceCount } = cumulativeDistance(observations,
    { kind: "CALENDAR_REPORT_RANGE", startDate: start, endDate: end, precision: "LOCAL_DATE" })
  if (totalKm === null || conflictingSourceCount) return null
  const races = inside.filter(e => e.kind === "race" && e.stage === "post")
  const hardDates = new Set([...runs.filter(hard), ...races].map(e => e.date))
  return { weeklyKm: totalKm / WEEKS, hardDays: hardDates.size / RECENT_TRAINING_DAYS * 10 }
}

/** Three months of written training in place of the runner's own estimate. The average over the
 * whole stretch counts, never a number of sessions, and a thin journal gives no answer. */
export function readTrainingRecord(entries: readonly JournalEntry[], today: string): TrainingRecord | null {
  // Today is still being written.
  const end = isoShift(today, -1), recent = readStretch(entries, end)
  if (!recent) return null
  const before = readStretch(entries, isoShift(end, -RECENT_TRAINING_DAYS))
  const kept = (value: typeof before) => !!value && Math.round(value.hardDays) >= Math.round(recent.hardDays)
    && highest(WEEKLY_KM_STEPS, value.weeklyKm) >= highest(WEEKLY_KM_STEPS, recent.weeklyKm)
  return { ...recent, answer: {
    weeklyKm: highest(WEEKLY_KM_STEPS, recent.weeklyKm),
    hardDays: highest(HARD_DAY_STEPS, Math.round(recent.hardDays)),
    months: kept(before) ? SUSTAINED_MONTH_STEPS[2] : SUSTAINED_MONTH_STEPS[1],
    answeredOn: today,
  } }
}
