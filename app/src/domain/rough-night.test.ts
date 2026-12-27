import { expect, it } from "vitest"
import type { EveningEntry } from "./journal-schema"
import { stateFixture } from "./plan-beta-store.test-fixture"
import type { PlanBetaStateV3 } from "./plan-beta-schema"
import { isoShift } from "./dates"
import { mainAfterRoughNight, sleptBadly } from "./rough-night"

const start = "2027-01-04"
const fixture = stateFixture()
const run = fixture.activePlan.sessions.find(s => s.role !== "REST")!
type Session = PlanBetaStateV3["activePlan"]["sessions"][number]
const time = (minimum: number, maximum: number, low: number, high: number) => ({ kind: "RPE_TIME_RANGE", rpe: { minimum: low, maximum: high }, durationMinutes: { minimum, maximum } })
const main = { ...run, role: "QUALITY", prescription: time(40, 50, 6, 7) } as Session
const easy = { ...run, day: main.day + 1, role: "EASY", prescription: time(20, 30, 2, 3) } as Session
const state = { ...fixture, intake: { ...fixture.intake, startDate: start },
  activePlan: { ...fixture.activePlan, sessions: [main, easy] } } as PlanBetaStateV3
const today = isoShift(start, main.day - 1)
const night = (sleepQuality: number, more: Partial<EveningEntry> = {}): EveningEntry => ({ kind: "evening", id: "night", date: today,
  savedAt: today + "T00:00:00.000Z", syncState: "local", sleepH: 4, sleepQuality, weightKg: "", restingHr: "", painParts: {}, mood: 0, note: "",
  fieldProvenance: { sleepQuality: { provenance: "EXPLICIT" } }, ...more })
const none = () => false

it("잠이 나빴다고 직접 적은 날의 본운동만 바꿀 수 있다고 알린다", () => {
  expect(mainAfterRoughNight(state, [night(2)], today, none)).toEqual(main)
  expect(mainAfterRoughNight(state, [night(1)], today, none)).toEqual(main)
  for (const quality of [0, 3, 5]) expect(mainAfterRoughNight(state, [night(quality)], today, none)).toBeUndefined()
  expect(mainAfterRoughNight(state, [night(1)], isoShift(today, 1), none)).toBeUndefined()
  expect(mainAfterRoughNight(state, [night(1, { fieldProvenance: {} })], today, none)).toBeUndefined()
})

it("이미 기록한 훈련과 지도자가 고른 계획은 건드리지 않고, 고친 수면 기록을 따른다", () => {
  expect(mainAfterRoughNight(state, [night(1)], today, () => true)).toBeUndefined()
  const coached = { ...state, activePlan: { ...state.activePlan, selectionActor: "COACH" } } as unknown as PlanBetaStateV3
  expect(mainAfterRoughNight(coached, [night(1)], today, none)).toBeUndefined()
  expect(sleptBadly([night(1), night(4, { id: "later", savedAt: today + "T01:00:00.000Z" })], today)).toBe(false)
})

it("대신 할 이지런이 계획에 없으면 권하지 않는다", () => {
  const bare = { ...state, activePlan: { ...state.activePlan, sessions: [main] } } as PlanBetaStateV3
  expect(mainAfterRoughNight(bare, [night(1)], today, none)).toBeUndefined()
})
