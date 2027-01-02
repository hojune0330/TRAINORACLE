import { canonicalJsonFingerprint } from "../plan-generator/candidate-identity"
import type { WorkoutCatalogEntry } from "./all-workout-calculator"

/** The reviewed 60-minute long run, continued in five-minute steps. Same effort, no new structure.
 * A longer one is never drawn on its own: what the runner already does decides (app: long-run-history.ts). */
export const LONG_RUN_PARENT = "X-BASE-03"
export const LONG_RUN_STEP_MINUTES = 5
export const LONG_RUN_MINIMUM_MINUTES = 60
/** Where the offered lengths end, not a finding. How long a slower runner should go at most is undecided. */
export const LONG_RUN_MAXIMUM_MINUTES = 180
export const LONGEST_RUN_KM: Readonly<Record<number, number>> = { 21097.5: 21, 42195: 32 }

/** The visible stop is part of the prescription, not an estimate of distance covered. */
export type LongRunStop = { readonly version: 1; readonly maximumMeters: number }

export function validLongRunStop(stop: LongRunStop, id: string, canonicalDistanceM: number): boolean {
  const maximum = LONGEST_RUN_KM[canonicalDistanceM]
  return !!stop && Object.keys(stop).sort().join() === "maximumMeters,version" && stop.version === 1
    && (id === LONG_RUN_PARENT || isLongerRunId(id)) && !!maximum
    && Number.isSafeInteger(stop.maximumMeters) && stop.maximumMeters > 0
    && stop.maximumMeters % 100 === 0 && stop.maximumMeters <= maximum * 1000
}

export const longRunId = (minutes: number) => minutes === LONG_RUN_MINIMUM_MINUTES ? LONG_RUN_PARENT : `${LONG_RUN_PARENT}-${minutes}`
export const isLongerRunId = (id: string) => /^X-BASE-03-\d+$/u.test(id)

export function longRunEntries(parent: WorkoutCatalogEntry): WorkoutCatalogEntry[] {
  const node = parent.sequence?.main[0]
  if (parent.id !== LONG_RUN_PARENT || parent.hold || !parent.reviewRef || parent.sequence?.main.length !== 1
    || node?.kind !== "segment" || node.work.kind !== "duration" || node.work.durationSeconds !== LONG_RUN_MINIMUM_MINUTES * 60) return []
  const { fingerprint, version, reviewRef, ...base } = parent, { sequence, work } = { sequence: parent.sequence, work: node.work }
  const count = (LONG_RUN_MAXIMUM_MINUTES - LONG_RUN_MINIMUM_MINUTES) / LONG_RUN_STEP_MINUTES
  return Array.from({ length: count }, (_, index) => {
    const minutes = LONG_RUN_MINIMUM_MINUTES + (index + 1) * LONG_RUN_STEP_MINUTES, id = longRunId(minutes)
    const original = { ...base, id, sourceFingerprint: fingerprint,
      sequence: { ...sequence, id, main: [{ ...node, work: { ...work, durationSeconds: minutes * 60 } }] },
      explanation: { ...parent.explanation,
        limitations: [...parent.explanation.limitations, "최근 기록에 맞춰 길이만 늘린 구성이에요. 개인별 효과를 검증한 수치는 아니에요."] } }
    return { ...original, version, reviewRef, fingerprint: canonicalJsonFingerprint("trainoracle.all-workout-catalog.v1", original) }
  })
}
