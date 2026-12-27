import { expect, it } from "vitest"
import type { HomeSession } from "./home-view-model"
import type { PostSessionEntry } from "./journal-schema"
import { homeSessionRecords } from "./home-session-records"
import { createPlannedSessionLogDraft, type PlannedSessionLinkState } from "./planned-session-link"

const today = "2026-10-27"
const session = { day: 1, slot: "AM", role: "EASY", plannedEnergyIntent: "BASE_INTENT",
  prescription: { kind: "RPE_TIME_RANGE", rpe: { minimum: 3, maximum: 4 }, durationMinutes: { minimum: 20, maximum: 30 } } } as unknown as HomeSession
const plan: PlannedSessionLinkState<HomeSession> = { intake: { startDate: today }, generatedAt: "2026-10-27T00:00:00.000Z", activePlan: { candidateId: "synthetic", sessions: [session] } }
const link = createPlannedSessionLogDraft(plan, session, "2026-10-27T01:00:00.000Z")!.link
const entry = (change: Partial<PostSessionEntry> = {}) => ({ id: "one", kind: "post-session", date: today, savedAt: "2026-10-27T02:00:00.000Z",
  distanceKm: "8", durationMin: "42", painParts: {}, activityOutcome: "COMPLETED", plannedSessionLink: link, ...change }) as unknown as PostSessionEntry
const read = (...entries: PostSessionEntry[]) => homeSessionRecords(entries, plan, today).get("1:AM")

it("shows the logged numbers of the linked session and points at that entry", () => {
  expect(read(entry())).toEqual({ label: "수행 기록 있음", facts: "8 km, 42분", performed: true, date: today, entryId: "one" })
  expect(read(entry({ distanceKm: "", durationMin: "" }))?.facts).toBeNull()
})

it("ignores a log that is unlinked, on another day, or linked to a different plan", () => {
  const { plannedSessionLink: _link, ...unlinked } = entry()
  expect(read(unlinked as PostSessionEntry)).toBeUndefined()
  expect(read(entry({ date: "2026-10-26" }))).toBeUndefined()
  const other = createPlannedSessionLogDraft({ ...plan, activePlan: { ...plan.activePlan, candidateId: "older" } }, session, "2026-10-27T01:00:00.000Z")!.link
  expect(read(entry({ plannedSessionLink: other }))).toBeUndefined()
})

it("does not count a log written today for a session planned on another day", () => {
  const later = { ...session, day: 2 } as HomeSession
  const twoDays = { ...plan, activePlan: { ...plan.activePlan, sessions: [session, later] } }
  const ahead = createPlannedSessionLogDraft(twoDays, later, "2026-10-27T01:00:00.000Z")!.link
  expect(homeSessionRecords([entry({ plannedSessionLink: ahead })], twoDays, today).size).toBe(0)
})

it("never treats rest, a skip or a body warning as a performed session", () => {
  expect(read(entry({ activityOutcome: "RESTED" }))).toMatchObject({ label: "휴식 기록 있음", performed: false })
  expect(read(entry({ activityOutcome: "SKIPPED" }))).toMatchObject({ label: "건너뛴 기록 있음", performed: false })
  expect(read(entry({ painCheckStatus: "SIGNAL_REPORTED" }))).toMatchObject({ label: "몸 상태 확인 기록 있음", performed: false })
})

it("opens the day instead of picking one when several logs claim the session", () => {
  const record = read(entry(), entry({ id: "two", activityOutcome: "PARTIAL" }))
  expect(record).toEqual({ label: "여러 수행 기록 확인 필요", facts: "기록 2개", performed: true, date: today })
})
