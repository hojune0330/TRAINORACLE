/** Effort is a 1 to 10 answer, so its bar never fills up for a 5. */
export const effortPercent = (value: number): number => Math.min(100, Math.max(0, value * 10))

/** How long a bar is, or null when a bar would mislead: a longer time is a slower run. */
export function oracleBarPercent(unit: string, values: readonly number[]): ((value: number) => number) | null {
  if (unit === "초" || unit.startsWith("시간")) return null
  if (unit.startsWith("힘든 정도")) return effortPercent
  const highest = Math.max(...values, 0)
  return value => highest > 0 ? value / highest * 100 : 0
}
