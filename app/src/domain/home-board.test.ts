import { describe, expect, it } from "vitest"
import { createElement } from "react"
import { render, within } from "@testing-library/react"
import { TrainingHome } from "../screens/home/TrainingHome"
import { TEAM_TRAINING_LABEL } from "./calendar-training-presentation"
import { homeCycle, homeWeek } from "./home-board"
import { buildTrainingHomeViewModel, homePlanWindow, trainingDayFor, type HomePlan } from "./home-view-model"
import { generatePlanFromDraft, selectPlanForActivation } from "./plan-beta-flow"
import { initializeCanonicalJournalFixture } from "../test/canonical-journal-fixture"
import type { JournalEntry, PostSessionEntry } from "./journal-schema"
import { projectStructuredJournalObservations } from "./journal-observation"

const session = (day: number, slot: "AM" | "PM", role: "EASY" | "QUALITY" | "REST") => ({ day, slot, role,
  plannedEnergyIntent: role === "EASY" ? "BASE_INTENT" : "RECOVERY_INTENT", prescription: { kind: "REST" } })
const plan = (days: number): HomePlan => ({ intake: { startDate: "2026-12-25" }, activePlan: { sessions: [
  session(1, "PM", "EASY"), session(1, "AM", "QUALITY"), session(2, "AM", "REST"), session(12, "AM", "EASY"), session(days, "AM", "REST"),
] as never } })

describe("homeCycle", () => {
  it("ends the nine-day beginner 5 km plan on January 12, not on the stored tenth rest day", async () => {
    await initializeCanonicalJournalFixture()
    const startDate = "2027-01-04"
    const result = generatePlanFromDraft({
      eventGroup: "FIVE_K", eventDistanceM: 5000, competitionDivision: "OPEN", experienceBand: "NEW_TO_RUNNING",
      availableDayCount: 3, requestedFrameLength: 9, trainingFocus: "VO2_INTENT", startDate,
      secondSessionMode: "SINGLE_SESSION_ONLY", trainingTimePreference: "MORNING", selectedDetailedTemplateRef: null,
    }, "NO_KNOWN_RISK")
    if (result.kind !== "generated") throw Error(result.code)
    const activePlan = result.generated.candidates[0]
    const selection = selectPlanForActivation(activePlan.candidateId, result.generated, result.gate, { ...result.intake, startDate })
    if (selection.kind !== "selected") throw Error(selection.code)
    const saved = selection.state
    expect(saved.intake.startDate).toBe(startDate)
    expect(saved.activePlan.sessions.some(s => s.day === 10 && s.role === "REST")).toBe(true)
    expect(homePlanWindow(saved)?.endDate).toBe("2027-01-12")
    expect(buildTrainingHomeViewModel([], [], saved, "2027-01-12").trainingDays?.[1]?.sessions).toEqual([])
    const reopened = buildTrainingHomeViewModel([], [], saved, "2027-01-13")
    expect.soft(reopened.trainingDays?.[0]?.sessions).toEqual([])
    expect.soft(homeCycle(saved, "2027-01-12")?.at(-1)?.date).toBe("2027-01-12")
    expect.soft(homeCycle(saved, "2027-01-13")).toBeNull()
    expect(trainingDayFor(saved, "2027-01-12").sessions).not.toHaveLength(0)
  })

  it("keeps the final date of a 9.5-day frame and the completed workout on it", () => {
    const frame = { formationKind: "LOCAL_CIVIL_9_5", lengthDays: 9.5, slotCount: 19, continuity: { kind: "STANDARD_FRAME" } } as const
    const easy = { day: 10, slot: "AM", role: "EASY", plannedEnergyIntent: "BASE_INTENT",
      prescription: { kind: "RPE_TIME_RANGE", rpe: { minimum: 3, maximum: 4 }, durationMinutes: { minimum: 30, maximum: 45 } } } as const
    const saved = { intake: { startDate: "2027-01-04" }, activePlan: { frame, sessions: [easy] },
      progress: [{ sessionDay: 10, sessionSlot: "AM" as const, state: "COMPLETED" }] }
    expect(homePlanWindow(saved)?.endDate).toBe("2027-01-13")
    expect(homeCycle(saved, "2027-01-13")).toHaveLength(10)
    expect(trainingDayFor(saved, "2027-01-13").sessions[0]?.progress).toBe("COMPLETED")
    expect(buildTrainingHomeViewModel([], [], saved, "2027-01-13").nextTraining).toBeNull()
    expect(homeCycle(saved, "2027-01-14")).toBeNull()
    const shorter = { intake: saved.intake, activePlan: { frame: { ...frame, projectionLengthDays: 9 }, sessions: [easy] } }
    expect(buildTrainingHomeViewModel([], [], shorter, "2027-01-12").nextTraining).toBeNull()
  })

  it("keeps Tuesday team training visible today and tomorrow without an app session or record", async () => {
    await initializeCanonicalJournalFixture()
    const startDate = "2027-01-04"
    const personalSchedule = { startDate, days: [startDate, "2027-01-06", "2027-01-08"].map(date => ({ date, slot: "AM" as const })),
      otherTrainingDates: ["2027-01-05"] }
    const result = generatePlanFromDraft({
      eventGroup: "TEN_K", eventDistanceM: 10000, competitionDivision: "OPEN", experienceBand: "DEVELOPING",
      availableDayCount: 3, requestedFrameLength: 7, trainingFocus: "LT_INTENT", startDate, personalSchedule,
      secondSessionMode: "SINGLE_SESSION_ONLY", trainingTimePreference: "MORNING", selectedDetailedTemplateRef: null,
    }, "NO_KNOWN_RISK")
    if (result.kind !== "generated") throw Error(result.code)
    const selection = selectPlanForActivation(result.generated.candidates[0].candidateId, result.generated, result.gate, result.intake)
    if (selection.kind !== "selected") throw Error(selection.code)
    const saved = selection.state
    const before = JSON.stringify(saved)
    const tuesday = "2027-01-05"
    const cycle = homeCycle(saved, tuesday)!
    expect.soft(cycle.map(day => day.date)).toEqual([startDate, tuesday, "2027-01-06", "2027-01-07", "2027-01-08", "2027-01-09", "2027-01-10"])
    expect(cycle.filter(day => day.work.length).map(day => day.date)).toEqual(personalSchedule.days.map(day => day.date))
    const model = buildTrainingHomeViewModel([], [], saved, tuesday)
    expect(model.planSummary).toContain("6개 일정")
    expect(model.trainingDays?.[0]?.sessions).toEqual([])
    expect(model.nextTraining?.date).toBe("2027-01-06")
    expect(model.todayRecordCount).toBe(0)
    const view = render(createElement(TrainingHome, { model, cycle, onWriteTrainingSession: () => {} }))
    const today = within(view.getByRole("article", { name: "오늘 훈련" }))
    expect(today.getByText(TEAM_TRAINING_LABEL)).toBeVisible()
    expect(today.getByText(TEAM_TRAINING_LABEL).querySelector(".lucide-users-round")).not.toBeNull()
    expect(today.queryByText(/예정된 훈련이 없어요|휴식/)).toBeNull()
    expect(today.queryByRole("button")).toBeNull()
    const graph = today.getByRole("img", { name: /훈련 주기 7일.*1월 5일 화요일 오늘 팀 훈련, 1월 6일 수요일/ })
    expect(graph.children).toHaveLength(7)
    expect([...graph.querySelectorAll(".home-bars__label")].map(el => el.textContent)).toEqual(["4", "5", "6", "7", "8", "9", "10"])
    expect([...graph.querySelectorAll(".home-bars__weekday")].map(el => el.textContent)).toEqual(["월", "화", "수", "목", "금", "토", "일"])
    const team = graph.children[1]!
    expect(team).toHaveTextContent("오늘")
    expect(team).toHaveAttribute("data-current", "true")
    expect(team.querySelector(".lucide-users-round")).not.toBeNull()
    expect(team.querySelector(".lucide-moon, .lucide-check, i, .workout-sign")).toBeNull()
    view.rerender(createElement(TrainingHome, { model: buildTrainingHomeViewModel([], [], saved, startDate), cycle }))
    const tomorrow = within(view.getByRole("article", { name: "내일 훈련" }))
    expect(tomorrow.getByText(TEAM_TRAINING_LABEL)).toBeVisible()
    expect(tomorrow.queryByText(/예정된 훈련이 없어요|휴식/)).toBeNull()
    expect(JSON.stringify(saved)).toBe(before)
    view.unmount()
  })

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
