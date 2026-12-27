import { describe, expect, it } from "vitest"
import type { JournalEntry } from "./journal-schema"
import { monthToDateDistance } from "./oracle-month-to-date"
import { buildOracleReport } from "./oracle-report"

const run = (date: string, distanceKm: string, patch: Partial<Extract<JournalEntry, { kind: "post-session" }>> = {}): JournalEntry => ({
  id: `run-${date}`, kind: "post-session", date, savedAt: `${date}T08:00:00Z`, syncState: "local", system: "base", title: "", memo: "",
  distanceKm, durationMin: "", avgPace: "", rpe: 0, fieldProvenance: { distanceKm: { provenance: "EXPLICIT" } }, ...patch,
})
const compare = (today: string, entries: readonly JournalEntry[]) => monthToDateDistance(buildOracleReport({ source: "my", months: 3, today, entries }))

describe("this month beside the same dates last month", () => {
  it("leaves out last month's later dates and matches the report's own month total", () => {
    const entries = [run("2026-12-02", "5.5"), run("2026-12-23", "4"), run("2026-11-23", "7"), run("2026-11-24", "30"), run("2026-10-10", "9")]
    expect(compare("2026-12-23", entries)).toEqual({ month: 12, day: 23, currentKm: 9.5, previousMonth: 11, previousDay: 23, previousKm: 7 })
    const report = buildOracleReport({ source: "my", months: 3, today: "2026-12-23", entries })
    expect(monthToDateDistance(report)!.currentKm).toBe(report.monthly.at(-1)!.distance.totalKm)
  })

  it("stops at the last day of a shorter month and crosses the year", () => {
    expect(compare("2027-03-31", [run("2027-03-31", "3"), run("2027-02-28", "4")])).toMatchObject({ previousMonth: 2, previousDay: 28, previousKm: 4 })
    expect(compare("2027-01-05", [run("2027-01-01", "3"), run("2026-12-05", "6"), run("2026-12-06", "8")])).toMatchObject({ month: 1, previousMonth: 12, previousKm: 6 })
  })

  it("keeps a missing month missing and says nothing when neither has distance", () => {
    expect(compare("2026-12-23", [run("2026-12-02", "5")])).toMatchObject({ currentKm: 5, previousKm: null })
    expect(compare("2026-12-23", [run("2026-11-02", "5")])).toMatchObject({ currentKm: null, previousKm: 5 })
    expect(compare("2026-12-23", [run("2026-11-28", "5"), run("2026-10-02", "5")])).toBeNull()
    expect(compare("2026-12-23", [])).toBeNull()
  })

  it("does not count a distance the report rejected", () => {
    expect(compare("2026-12-23", [run("2026-12-02", "5"), run("2026-12-03", "9", { fieldProvenance: {} })])).toMatchObject({ currentKm: 5 })
    const report = buildOracleReport({ source: "my", months: 3, today: "2026-12-23", entries: [run("2026-12-02", "5"), run("2026-12-03", "9")] })
    const evidence = report.evidence.map(item => item.date === "2026-12-03" ? { ...item, distanceIncluded: false } : item)
    expect(monthToDateDistance({ ...report, evidence })).toMatchObject({ currentKm: 5 })
  })
})
