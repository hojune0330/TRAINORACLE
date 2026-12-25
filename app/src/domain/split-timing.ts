import type { SplitAverages } from "./planned-repetition-evidence"

// Keep raw lap times for evidence. Words and differences use the tenths the runner sees.
const ticks = (seconds: number) => Math.round((seconds + Number.EPSILON * seconds) * 10)
export const splitTime = (seconds: number) => ticks(seconds) / 10
export const splitDelta = (time: number, reference: number) => (ticks(time) - ticks(reference)) / 10

export function displayedSplits(s: SplitAverages) {
  return { ...s, first: splitTime(s.first), last: splitTime(s.last), targetSeconds: splitTime(s.targetSeconds) }
}

export function orderedTimes(s: SplitAverages) {
  const times = s.repSeconds
  if (!times || s.half < 2 || times.length !== 2 * s.half + Number(s.middleSeconds !== undefined) ||
      !times.every(t => t > 0 && Number.isFinite(t))) return
  const mean = (part: number[]) => part.reduce((sum, n) => sum + n, 0) / s.half
  if (splitDelta(mean(times.slice(0, s.half)), s.first) || splitDelta(mean(times.slice(-s.half)), s.last) ||
      (s.middleSeconds !== undefined && times[s.half] !== s.middleSeconds)) return
  return times.map(splitTime)
}
