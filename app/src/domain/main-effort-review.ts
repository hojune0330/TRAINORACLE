import type { CycleEffort } from "./cycle-effort"

// This describes the last cycle. It never authorizes a change to a workout.
export function readMainEffort(group: CycleEffort, sourceIds: readonly (string | null | undefined)[]) {
  const { planned, linked, comparable, confirmed, above, within, below } = group
  if (group.role !== "QUALITY" || planned < 2 || linked !== planned || comparable !== planned ||
      confirmed !== planned || above + within + below !== confirmed ||
      ![planned, above, within, below].every(n => Number.isSafeInteger(n) && n >= 0)) return null
  if (above >= 2) {
    // A missing or mixed source is not evidence that every option was exhausted.
    const atLimit = sourceIds.length === planned && sourceIds.every(id => id?.endsWith("-LOWER"))
    return atLimit ? "ABOVE_AT_LIMIT" : "REPEATED_ABOVE"
  }
  if (above === 1) return "ONE_ABOVE"
  if (within === planned) return "ALL_WITHIN"
  return below === planned ? "ALL_BELOW" : "SOME_BELOW"
}
