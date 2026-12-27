import { expect, it } from "vitest"
import type { JournalEntry, PostSessionEntry } from "./journal-schema"
import { isoShift } from "./dates"
import { carriesThreeHardDays } from "./recent-training"
import { readTrainingRecord } from "./training-record"

const today = "2027-04-05"
const run = (daysAgo: number, distanceKm: string, rpe: number, more: Partial<PostSessionEntry> = {}): JournalEntry => {
  const date = isoShift(today, -daysAgo)
  return { id: `run-${daysAgo}-${more.id ?? ""}`, kind: "post-session", date, savedAt: date + "T09:00:00.000Z", syncState: "local",
    activityOutcome: "COMPLETED", activitySlot: "AM", system: "", title: "", memo: "", distanceKm, durationMin: "50", avgPace: "", rpe,
    fieldProvenance: { distanceKm: { provenance: "EXPLICIT" }, rpe: { provenance: "EXPLICIT" } }, ...more } as JournalEntry
}
/** Five runs in ten days: three hard, two easy. */
const season = (days: number, km = "14", hardAt: readonly number[] = [1, 4, 7]) => Array.from({ length: days }, (_, i) => i + 1)
  .filter(d => [1, 2, 4, 5, 7].includes(d % 10)).map(d => run(d, km, hardAt.includes(d % 10) ? 7 : 3))

it("석 달 기록의 평균으로 답한다", () => {
  const record = readTrainingRecord(season(95), today)!
  expect(record.weeklyKm).toBeGreaterThan(45)
  expect(record.hardDays).toBeCloseTo(3, 0)
  expect(record.answer).toEqual({ weeklyKm: 40, hardDays: 3, months: 3, answeredOn: today })
  expect(carriesThreeHardDays(record.answer)).toBe(true)
  expect(readTrainingRecord(season(190), today)!.answer.months).toBe(6)
})

it("가볍게 달린 석 달은 가볍다고 말한다", () => {
  expect(carriesThreeHardDays(readTrainingRecord(season(95, "8"), today)!.answer)).toBe(false)
  expect(readTrainingRecord(season(95, "14", [1]), today)!.answer.hardDays).toBe(1)
})

it("기록이 모자라면 판단하지 않는다", () => {
  expect(readTrainingRecord([], today)).toBeNull()
  // A busy month is not three months, however many sessions it holds.
  expect(readTrainingRecord(Array.from({ length: 40 }, (_, i) => run(i + 1, "14", 7)), today)).toBeNull()
  expect(readTrainingRecord(season(95).map((e, i) => i % 3 ? e : { ...e, distanceKm: "" } as JournalEntry), today)).toBeNull()
  expect(readTrainingRecord(season(95).map((e, i) => i % 3 ? e : { ...e, rpe: 0 } as JournalEntry), today)).toBeNull()
})

it("쉰 날과 거리 없는 근력 운동은 달리기로 세지 않는다", () => {
  const base = readTrainingRecord(season(95), today)
  const rests = Array.from({ length: 20 }, (_, i) => run(i * 4 + 3, "", 0, { id: "rest", activityOutcome: "RESTED" }))
  const strength = Array.from({ length: 20 }, (_, i) => run(i * 4 + 3, "", 0, { id: "gym", exerciseLog: {} as never }))
  expect(readTrainingRecord([...season(95), ...rests, ...strength], today)).toEqual(base)
})
