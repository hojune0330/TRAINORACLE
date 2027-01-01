import { cleanup, fireEvent, render, screen, within } from "@testing-library/react"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import type { PlanSession } from "@impl/plan-generator/types"
import { initializeCanonicalJournalFixture } from "../../test/canonical-journal-fixture"
import { generatePlanFromDraft } from "../../domain/plan-beta-flow"
import { sessionWorkoutNotation } from "../../domain/workout-notation"
import { projectInstantRecommendation } from "./instant-plan-projection"
import { sessionLabel } from "./labels"
import { PlanCandidateOverview } from "./PlanCandidateOverview"

beforeEach(async () => { await initializeCanonicalJournalFixture() })
afterEach(() => { cleanup(); vi.restoreAllMocks() })

function generated() {
  const result = generatePlanFromDraft({ eventGroup: "FIVE_K", eventDistanceM: 5000, competitionDivision: "OPEN",
    experienceBand: "EXPERIENCED", availableDayCount: 3, requestedFrameLength: 9, trainingFocus: "VO2_INTENT",
    secondSessionMode: "SINGLE_SESSION_ONLY", trainingTimePreference: "VARIES", selectedDetailedTemplateRef: null }, "NO_KNOWN_RISK")
  if (result.kind !== "generated") throw Error("Expected candidate fixture")
  return result.generated.candidates[0]
}

function show(sessions?: readonly PlanSession[], startDate = "2026-12-28") {
  const source = generated()
  const candidate = sessions ? { ...source, sessions } : source
  const original = JSON.stringify(candidate)
  const save = vi.spyOn(Storage.prototype, "setItem")
  render(<PlanCandidateOverview compact candidate={candidate} startDate={startDate}
    recommendation={projectInstantRecommendation(candidate, startDate)!} />)
  return { candidate, original, save, days: within(screen.getByRole("group", { name: "날짜별 훈련 미리보기" })).getAllByRole("button") }
}

it("shows every day of the frame with its real date and starts on the first main workout", () => {
  const { candidate, days } = show()
  expect(days).toHaveLength(9)
  // The frame crosses a year; dates must roll over rather than count past 31.
  expect(days[0]).toHaveAccessibleName(expect.stringContaining("12월 28일 월요일"))
  expect(days[8]).toHaveAccessibleName(expect.stringContaining("1월 5일 화요일"))
  const main = candidate.sessions.filter(session => session.role === "QUALITY").sort((a, b) => a.day - b.day)[0]!
  expect(days.map(day => day.getAttribute("aria-pressed"))).toEqual(days.map((_, index) => String(index + 1 === main.day)))
  expect(screen.getByRole("region", { name: "첫 주요 훈련" })).toHaveTextContent(sessionLabel(main))
  expect(projectInstantRecommendation(candidate, "2026-12-28")!.periodLabel).toBe("12월 28일 ~ 2027년 1월 5일")
})

it("previews another day with its stored prescription without saving or changing the candidate", () => {
  const { candidate, original, save, days } = show()
  const easy = candidate.sessions.find(session => session.role !== "REST" && session.role !== "QUALITY" && session.day <= 9)!
  fireEvent.click(days[easy.day - 1]!)
  expect(screen.queryByRole("region", { name: "첫 주요 훈련" })).toBeNull()
  expect(days[easy.day - 1]).toHaveAttribute("aria-pressed", "true")
  expect(days.filter(day => day.getAttribute("aria-pressed") === "true")).toHaveLength(1)
  expect(screen.getByText(sessionWorkoutNotation(easy, "PLAIN"))).toBeVisible()
  const rest = candidate.sessions.find(session => session.role === "REST" && session.day <= 9)!
  fireEvent.click(days[rest.day - 1]!)
  const panel = screen.getByRole("region", { name: "쉬는 날" })
  expect(panel).toHaveTextContent(/(오전|오후) 휴식/u)
  expect(panel).not.toHaveTextContent("휴식도 훈련 일정이에요.")
  expect(panel).not.toHaveTextContent(/분|힘든 정도/)
  expect(JSON.stringify(candidate)).toBe(original)
  expect(save).not.toHaveBeenCalled()
})

it("keeps both sessions of a two-session day separate", () => {
  const source = generated().sessions
  const main = source.find(session => session.role === "QUALITY")!
  const easy = source.find(session => session.role === "EASY")!
  const { days } = show([{ ...easy, day: 2, slot: "PM" }, { ...main, day: 2, slot: "AM" }])
  expect(days[1]).toHaveAccessibleName(expect.stringMatching(/오전 주요 .*, 오후 /))
  const headings = within(screen.getByRole("region", { name: "첫 주요 훈련" })).getAllByRole("heading", { level: 4 })
  expect(headings.map(heading => heading.textContent)).toEqual([
    expect.stringContaining("12월 29일 화요일 오전"), expect.stringContaining("12월 29일 화요일 오후")])
  // A day without a session is not presented as planned rest.
  fireEvent.click(days[0]!)
  expect(screen.getByRole("region", { name: "예정된 훈련 없음" })).toBeVisible()
})

it("marks an unreadable prescription on the map even while another day is open", () => {
  const source = generated().sessions
  const bound = source.find(session => session.role === "QUALITY" && session.prescription.kind === "RPE_TIME_RANGE" && session.prescription.catalogWorkout)
  if (!bound || bound.prescription.kind !== "RPE_TIME_RANGE" || !bound.prescription.catalogWorkout) throw Error("Expected a catalog MAIN")
  const broken = { ...bound, day: 5, prescription: { ...bound.prescription,
    catalogWorkout: { ...bound.prescription.catalogWorkout, calculationFingerprint: "invalid" } } } as PlanSession
  const { days } = show([{ ...bound, day: 1 }, broken])
  expect(days[0]).not.toHaveAccessibleName(expect.stringContaining("확인 필요"))
  expect(days[4]).toHaveAccessibleName(expect.stringContaining("확인 필요"))
  fireEvent.click(days[4]!)
  expect(screen.getByRole("alert")).toHaveTextContent("이 훈련의 계산을 확인하지 못했어요")
  expect(screen.queryByText("총 시간")).toBeNull()
})
