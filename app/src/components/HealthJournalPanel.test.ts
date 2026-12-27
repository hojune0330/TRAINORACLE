import { expect, it } from "vitest"
import { parseHealthSelection } from "./HealthJournalPanel"

const row = { id: "session-1", startedAt: new Date(Date.now() - 3600000).toISOString(), sport: "달리기", durationS: 1200 }
it("only accepts the selected platform's bounded workout summary", () => {
  expect(parseHealthSelection(row, "android")).toEqual(row)
  expect(parseHealthSelection({ ...row, distanceM: 3000 }, "ios")?.distanceM).toBe(3000)
  expect(parseHealthSelection({ ...row, distanceM: 3000 }, "android")).toBeNull()
  expect(parseHealthSelection({ ...row, sport: "자전거" }, "ios")).toBeNull()
})
it("rejects extra fields, whole lists and invalid times", () => {
  for (const value of [[row], null, {}, { ...row, location: [0, 0] }, { ...row, heartRate: 132 },
    { ...row, durationS: 0 }, { ...row, startedAt: "2000-01-01T00:00:00Z" }]) {
    expect(parseHealthSelection(value, "ios")).toBeNull()
    expect(parseHealthSelection(value, "android")).toBeNull()
  }
})
