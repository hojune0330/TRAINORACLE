import { cleanup, render, screen, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, beforeEach, expect, it } from "vitest"
import { initializeCanonicalJournalFixture } from "../../test/canonical-journal-fixture"
import { createSelfReportedAthleteRecord, loadAthleteRecords, saveAthleteRecord } from "../../domain/athlete-records"
import { todayISO } from "../../domain/journal-store"
import { loadPlanBetaState } from "../../domain/plan-beta-store"
import { sessionUpperSeconds } from "../../domain/plan-schedule"
import { notationTime } from "../../domain/workout-notation"
import { isoShift } from "../../domain/dates"
import { generatePlanFromDraft } from "../../domain/plan-beta-flow"
import { InitialRecordPaceOffer } from "./InitialRecordPaceOffer"
import { PlanBeta } from "../PlanBeta"

beforeEach(async () => {
  localStorage.clear()
  sessionStorage.clear()
  await initializeCanonicalJournalFixture()
  for (const [id, purpose, performanceSeconds, achievedOn] of [
    ["prior-undated", "RECENT_RESULT", 3000, null],
    ["actual-hour", "RECENT_RESULT", 3600, todayISO()],
    ["other-goal", "RACE_GOAL", 2400, null],
  ] as const) {
    const record = createSelfReportedAthleteRecord({
      id, purpose, performanceSeconds, achievedOn, eventDistanceM: 10000, seasonId: null,
    }, new Date())
    expect(saveAthleteRecord(record).ok).toBe(true)
  }
})
afterEach(cleanup)

const region = () => screen.getByRole("region", { name: "최근 기록으로 페이스 추천" })
const apply = () => within(region()).getByRole("button", { name: "이 페이스로 계획안에 적용" })
const button = (name: string | RegExp) => screen.getByRole("button", { name })

it("shows each distinct prescription before committing a pace to days with unequal time limits", async () => {
  const user = userEvent.setup()
  const startDate = todayISO()
  const result = generatePlanFromDraft({ eventGroup: "TEN_K", eventDistanceM: 10000, competitionDivision: "OPEN",
    experienceBand: "EXPERIENCED", availableDayCount: "EVERY_DAY", requestedFrameLength: 9,
    trainingFocus: "MIXED_INTENT", secondSessionMode: "SINGLE_SESSION_ONLY",
    personalSchedule: { startDate, days: Array.from({ length: 9 }, (_, i) =>
      ({ date: isoShift(startDate, i), slot: "ANY", ...(i === 1 ? { maxMinutes: 53 } : {}) })) },
    trainingTimePreference: "MORNING", selectedDetailedTemplateRef: null, startDate }, "NO_KNOWN_RISK")
  if (result.kind !== "generated") throw Error(result.code)
  const applied: string[] = []
  render(<InitialRecordPaceOffer generated={result.generated} records={loadAthleteRecords()} intake={result.intake}
    disabled={false} onChange={plan => {
      for (const session of plan.candidates[0].sessions) if (session.role === "QUALITY" && session.prescription.kind === "RPE_TIME_RANGE")
        applied.push(session.prescription.catalogWorkout!.catalogId)
    }} quick={{ entry: { kind: "CURRENT_RECORD", eventDistanceM: 10000, performanceSeconds: 3600, achievedOn: startDate },
      browse: false, reviewId: "actual-hour", recordId: "actual-hour", onPreview: () => {} }} />)
  expect(region()).toHaveTextContent(/2일 차 오전.*7분씩 3회/)
  expect(region()).toHaveTextContent(/7일 차 오전.*1km씩 5회/)
  expect(applied).toEqual([])
  await user.click(apply())
  expect(applied).toEqual([expect.stringMatching(/-TIMED$/), expect.stringMatching(/-DISTANCE$/)])
})

async function enterGoal() {
  const user = userEvent.setup()
  render(<PlanBeta />)
  await user.click(button("10km"))
  await user.click(button("목표만 있어요"))
  await user.click(button("50분 목표"))
  await user.click(button(/빠른 훈련과 쉬운 훈련을 나눠 꾸준히 해왔어요/))
  await user.click(button(/^매일/))
  await user.click(button(/통증은 없고 몸 상태는 평소와 같아요/))
  expect(button(/목표 페이스로 보기/)).toHaveTextContent("1km 5분")
  expect(loadAthleteRecords()).toHaveLength(4)
  return user
}

async function checkApplied(user: ReturnType<typeof userEvent.setup>, kind: "GOAL" | "ACTUAL") {
  const goal = kind === "GOAL"
  const records = loadAthleteRecords()
  await user.click(apply())
  expect(loadPlanBetaState()).toBeNull()
  expect(screen.getByRole("region", { name: "이번 훈련" })).toHaveTextContent(goal ? "1km당 4분" : "1km당 6분")
  const original = /10000m 50분|10km 목표기록 50분|목표 페이스로 보기 \(1km 5분/
  expect.soft(screen.queryAllByText(original).filter(node => node.closest("option") === null)).toHaveLength(0)
  await user.click(screen.getByText("일정 보고 바꾸기"))
  await user.click(button("추천 근거"))
  const basis = screen.getByRole("region", { name: "추천 근거" })
  expect.soft(basis).not.toHaveTextContent(original)
  if (goal) expect.soft(basis).not.toHaveTextContent("선택한 경기 기록의 평균 속도")
  expect(basis).toHaveTextContent(goal ? "목표기록으로 페이스 계산" : "내 기록으로 페이스 계산")
  expect(basis).toHaveTextContent(goal ? "선택한 목표기록으로 페이스를 계산했어요." : "선택한 실제 기록으로 페이스를 계산했어요.")
  const reason = basis.textContent
  await user.click(button("이 일정으로 시작"))
  const sessions = loadPlanBetaState()!.activePlan.sessions
  const firstQuality = sessions.find(s => s.role === "QUALITY")!
  const seconds = sessionUpperSeconds(firstQuality)!
  expect(seconds).toBeGreaterThan(0)
  expect(reason).toContain("준비부터 정리까지 최대 " + notationTime(Math.ceil(seconds), "PLAIN") + " 걸려요.")
  const refs = sessions.flatMap(s => s.prescription.kind === "RPE_TIME_RANGE"
    ? s.prescription.catalogWorkout?.inputs.paceReferences ?? [] : [])
  expect(refs.length).toBeGreaterThan(0)
  for (const ref of refs) expect(ref).toMatchObject({
    kind, recordId: goal ? "other-goal" : "actual-hour", eventDistanceM: 10000,
    performanceSeconds: goal ? 2400 : 3600, achievedOn: goal ? null : todayISO(),
  })
  expect(loadAthleteRecords()).toEqual(records)
}

it("previews only the entered goal until a different goal is explicitly selected", async () => {
  const user = await enterGoal()
  await user.click(button(/목표 페이스로 보기/))
  expect(region()).toHaveTextContent("목표기록 50분")
  await user.click(within(region()).getByText("기준 바꾸기"))
  await user.selectOptions(within(region()).getByRole("combobox"), "other-goal")
  expect(region()).toHaveTextContent("목표기록 40분")
  await checkApplied(user, "GOAL")
}, 25000)

it("requires a choice in details and rejects an undated result before switching to the dated actual", async () => {
  const user = await enterGoal()
  await user.click(screen.getByText("일정 보고 바꾸기"))
  await user.click(button("훈련 조절"))
  expect(apply()).toBeDisabled()
  await user.click(within(region()).getByText("기준 바꾸기"))
  const select = within(region()).getByRole("combobox")
  expect(select).toHaveDisplayValue("직접 선택")
  await user.selectOptions(select, "prior-undated")
  expect(apply()).toBeDisabled()
  expect(within(region()).getByRole("status")).toHaveTextContent("날짜가 없어")
  await user.selectOptions(select, "actual-hour")
  expect(apply()).toBeEnabled()
  await checkApplied(user, "ACTUAL")
}, 25000)
