import { describe, expect, it } from "vitest"
import { homeCycle, homeWeek } from "./home-board"
import type { HomePlan } from "./home-view-model"
import type { JournalEntry, PostSessionEntry } from "./journal-schema"
import { projectStructuredJournalObservations } from "./journal-observation"

const session = (day: number, slot: "AM" | "PM", role: "EASY" | "QUALITY" | "REST") => ({ day, slot, role,
  plannedEnergyIntent: role === "EASY" ? "BASE_INTENT" : "RECOVERY_INTENT", prescription: { kind: "REST" } })
const plan = (days: number): HomePlan => ({ intake: { startDate: "2026-12-25" }, activePlan: { sessions: [
  session(1, "PM", "EASY"), session(1, "AM", "QUALITY"), session(2, "AM", "REST"), session(12, "AM", "EASY"), session(days, "AM", "REST"),
] as never } })

describe("homeCycle", () => {
  it("lists planned work by day, morning first, and leaves rest days empty", () => {
    const days = homeCycle(plan(20), "2026-12-26")!
    expect(days.map(day => day.date)).toEqual(["2026-12-25", "2026-12-26", "2026-12-27", "2026-12-28", "2026-12-29", "2026-12-30", "2026-12-31", "2027-01-01", "2027-01-02", "2027-01-03"])
    expect(days[0]!.work).toEqual([{ key: "1:AM", tone: "main", shape: null }, { key: "1:PM", tone: "base", shape: null }])
    expect(days.slice(1).every(day => day.work.length === 0)).toBe(true)
  })
  it.each([["2026-12-20", "2026-12-25", 10], ["2027-01-03", "2026-12-25", 10], ["2027-01-04", "2027-01-04", 10], ["2027-01-14", "2027-01-14", 3]])(
    "shows the stretch that holds %s", (today, first, length) => {
      const days = homeCycle(plan(23), today)!
      expect([days[0]!.date, days.length]).toEqual([first, length])
    })
  it("shows nothing for a finished plan, a plan without a start or no plan", () => {
    expect(homeCycle(plan(20), "2027-01-14")).toBeNull()
    expect(homeCycle({ ...plan(20), intake: {} }, "2026-12-25")).toBeNull()
    expect(homeCycle(null, "2026-12-25")).toBeNull()
  })
})

const run = (id: string, date: string, distanceKm: string, explicit = true): PostSessionEntry => ({ id, date, savedAt: `${date}T09:00:00.000Z`, syncState: "local",
  kind: "post-session", system: "", title: "", distanceKm, durationMin: "", avgPace: "", rpe: 0, memo: "", activityOutcome: "COMPLETED",
  ...(explicit ? { fieldProvenance: { distanceKm: { provenance: "EXPLICIT" } } } : {}) } as PostSessionEntry)
const week = (entries: JournalEntry[]) => homeWeek(projectStructuredJournalObservations(entries), entries, "2026-12-25")

describe("homeWeek", () => {
  it("adds this week's distances and names every day", () => {
    const result = week([run("old", "2026-12-20", "30"), run("a", "2026-12-22", "6"), run("b", "2026-12-24", "8.5"), run("c", "2026-12-24", "1")])
    expect(result).toMatchObject({ totalKm: 15.5, sessions: 3, leftOut: 0 })
    expect(result.days.map(day => day.km)).toEqual([null, 6, null, 9.5, null, null, null])
    expect(result.days[0]!.date).toBe("2026-12-21")
  })
  it("counts a session without a usable distance and says it is not in the total", () => {
    const result = week([run("a", "2026-12-22", "6"), run("b", "2026-12-23", "")])
    expect(result).toMatchObject({ totalKm: 6, sessions: 2, leftOut: 1 })
    expect(result.days[2]).toEqual({ date: "2026-12-23", km: null, performed: true })
  })
  it("never turns missing distances into zero, or rest into training", () => {
    expect(week([run("a", "2026-12-22", "")])).toMatchObject({ totalKm: null, sessions: 1 })
    expect(week([{ ...run("a", "2026-12-22", ""), activityOutcome: "RESTED" } as JournalEntry])).toMatchObject({ totalKm: null, sessions: 0 })
    expect(week([])).toMatchObject({ totalKm: null, sessions: 0 })
  })
})
