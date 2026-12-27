import { expect, it, vi } from "vitest"
import { initializeCanonicalJournalFixture } from "../test/canonical-journal-fixture"
import { generatePlanFromDraft } from "./plan-beta-flow"
import { sessionUpperSeconds } from "./plan-schedule"
import { busiestWeek, fitWeeklyMinutes } from "./weekly-training-load"

it.each([9, 10] as const)("shortens one shared easy run for overlapping weeks in %i days", async length => {
  await initializeCanonicalJournalFixture()
  vi.useFakeTimers({ toFake: ["Date"] })
  vi.setSystemTime(new Date("2027-01-04T03:00:00Z"))
  try {
    const draft = generatePlanFromDraft({
      startDate: "2027-01-04", eventGroup: "TEN_K", eventDistanceM: 10000, competitionDivision: "OPEN",
      experienceBand: "EXPERIENCED", availableDayCount: "EVERY_DAY", requestedFrameLength: length,
      trainingFocus: "BASE_INTENT", secondSessionMode: "SINGLE_SESSION_ONLY", trainingTimePreference: "MORNING",
      selectedDetailedTemplateRef: null,
    }, "NO_KNOWN_RISK")
    if (draft.kind !== "generated") throw Error(draft.code)
    const { generated, intake } = draft
    const sessions = generated.candidates[0].sessions
    const limit = Math.floor(busiestWeek(sessions, length)! / 60) - 1
    const result = fitWeeklyMinutes(generated, intake, limit)
    expect(result?.changes).toEqual([{ day: length - 6, from: 47 * 60, to: 38 * 60 }])
    expect(result!.after).toBe(320 * 60)
    expect(busiestWeek(sessions, length)).toBe(329 * 60)
    for (const [index, candidate] of result!.plan.candidates.entries()) {
      const unchanged = (s: { day: number }) => s.day !== result!.changes[0]!.day
      expect(candidate.sessions.filter(unchanged)).toEqual(generated.candidates[index]!.sessions.filter(unchanged))
      for (let start = 1; start <= length - 6; start++) {
        const week = candidate.sessions.filter(s => s.day >= start && s.day < start + 7)
        const total = week.reduce((sum, s) => sum + (sessionUpperSeconds(s) ?? Infinity), 0)
        expect(total).toBeLessThanOrEqual(limit * 60)
      }
    }
  } finally {
    vi.useRealTimers()
  }
})
