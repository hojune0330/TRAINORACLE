import type { OracleReport } from "./oracle-report"

export type MonthToDateDistance = {
  readonly month: number
  readonly day: number
  /** null means no distance was recorded, never zero kilometres. */
  readonly currentKm: number | null
  readonly previousMonth: number
  readonly previousDay: number
  readonly previousKm: number | null
}

/** The current month beside the same dates of the month before. It counts only
 * distance the common report already accepted, and states no cause or progress. */
export function monthToDateDistance(report: Pick<OracleReport, "period" | "monthly" | "evidence">): MonthToDateDistance | null {
  const [previous, current] = report.monthly.slice(-2)
  if (!previous || !current) return null
  const day = Number(report.period.endDate.slice(8, 10))
  const previousDay = Math.min(day, Number(previous.endDate.slice(8, 10)))
  const total = (start: string, end: string): number | null => {
    const counted = new Map(report.evidence.flatMap(item => item.distanceIncluded && item.metrics.DISTANCE_KM !== undefined
      && item.date >= start && item.date <= end ? [[JSON.stringify(item.sourceRef), item.metrics.DISTANCE_KM] as const] : []))
    return counted.size === 0 ? null : Math.round([...counted.values()].reduce((sum, value) => sum + value, 0) * 10) / 10
  }
  const currentKm = total(current.startDate, report.period.endDate)
  const previousKm = total(previous.startDate, `${previous.label}-${String(previousDay).padStart(2, "0")}`)
  if (currentKm === null && previousKm === null) return null
  return { month: Number(current.label.slice(5)), day, currentKm, previousMonth: Number(previous.label.slice(5)), previousDay, previousKm }
}
