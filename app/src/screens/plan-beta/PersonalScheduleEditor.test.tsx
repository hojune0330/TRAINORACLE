import React from "react"
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react"
import { afterEach, expect, it, vi } from "vitest"
import { isoShift } from "../../domain/dates"
import { todayISO } from "../../domain/journal-store"
import { generatePlanFromDraft, selectPlanForActivation } from "../../domain/plan-beta-flow"
import { loadPlanBetaState } from "../../domain/plan-beta-store"
import { scheduleIntakeProblem, scheduleProblem } from "../../domain/plan-schedule"
import { initializeCanonicalJournalFixture } from "../../test/canonical-journal-fixture"
import { PlanBeta } from "../PlanBeta"
import { enterPlanWithoutRecord } from "./instant-plan.test-helper"
import { PrecisionPlanIntake, type PrecisionPlanIntakeProps } from "./PrecisionPlanIntake"
import { withQuickDefaults } from "./plan-intake-navigation"

afterEach(() => {
  cleanup()
  localStorage.clear()
  sessionStorage.clear()
})

const startDate = "2099-04-29"
const button = (name: string | RegExp) => screen.getByRole("button", { name })
const click = (name: string | RegExp) => fireEvent.click(button(name))
const change = (name: string | RegExp, value: string) => {
  const field = screen.getByLabelText(name)
  if (field.getAttribute("role") === "group") fireEvent.click(field.querySelector(`[data-value="${value}"]`)!)
  else fireEvent.change(field, { target: { value } })
}
const apply = "이 일정으로 정하기"
const slot = "선택한 날에 함께 적용 시간대"
const cap = "선택한 날에 함께 적용 하루 최대(분)"

function setup(draft: PrecisionPlanIntakeProps["draft"] = {}) {
  const onDraftChange = vi.fn<PrecisionPlanIntakeProps["onDraftChange"]>()
  const onComplete = vi.fn<PrecisionPlanIntakeProps["onComplete"]>()
  const onStartDateChange = vi.fn()
  function Flow() {
    const [date, setDate] = React.useState(startDate)
    const [value, setValue] = React.useState<PrecisionPlanIntakeProps["draft"]>({
      eventDistanceM: 5000, eventGroup: "FIVE_K", experienceBand: "DEVELOPING", ...draft,
    })
    const [origins, setOrigins] = React.useState<PrecisionPlanIntakeProps["origins"]>({})
    return <PrecisionPlanIntake draft={value} origins={origins} startDate={date} targetRaceDate=""
      onStartDateChange={next => { onStartDateChange(next); setDate(next) }}
      onDraftChange={(next, source) => { onDraftChange(next, source); setValue(next); setOrigins(source) }}
      onTargetRaceDateChange={vi.fn()} onEditEntry={vi.fn()} onManageRecords={vi.fn()}
      onOpenNotationReader={vi.fn()} onComplete={onComplete} onCancel={vi.fn()} />
  }
  render(<Flow />)
  click(/^훈련 일정$/)
  return { onDraftChange, onStartDateChange, onComplete }
}

it("passes only explicitly chosen dates, slots and limits through the precision review", () => {
  const { onDraftChange, onStartDateChange, onComplete } = setup()
  click("날짜와 시간 직접 고르기")
  change("시작 날짜", "2099-04-30")
  change("기간", "7")
  expect(within(screen.getByRole("group", { name: "운동할 날" })).queryAllByRole("button", { pressed: true })).toHaveLength(0)
  click(/5월 6일 /)
  click(/4월 30일 /)
  click(/5월 2일 /)
  expect(screen.getByLabelText(cap)).toHaveValue("")
  expect(button(apply)).toBeDisabled()
  change(slot, "AM")
  change(cap, "75")
  click("날짜별 설정")
  change("수정할 날짜", "2099-05-02")
  change(/5월 2일 .* 시간대/, "PM")
  change(/5월 2일 .* 하루 최대/, "42")
  expect(onDraftChange).not.toHaveBeenCalled()
  click(apply)
  expect(onStartDateChange).toHaveBeenCalledWith("2099-04-30")
  expect(onDraftChange).toHaveBeenCalledOnce()
  expect(onComplete).not.toHaveBeenCalled()
  click("선택한 조건")
  expect(screen.getByText(/05\/02 오후 최대 42분/)).toBeVisible()
  click("몸 상태 확인으로")
  const [draft, origins] = onComplete.mock.calls[0]!
  expect(draft.personalSchedule).toStrictEqual({ startDate: "2099-04-30", days: [
    { date: "2099-04-30", slot: "AM", maxMinutes: 75 },
    { date: "2099-05-02", slot: "PM", maxMinutes: 42 },
    { date: "2099-05-06", slot: "AM", maxMinutes: 75 },
  ] })
  expect(draft).toMatchObject({ startDate: "2099-04-30", availableDayCount: 3, requestedFrameLength: 7 })
  expect(draft).not.toHaveProperty("firstQualityOnly")
  expect(origins.personalSchedule).toBe("USER")
  expect(scheduleIntakeProblem(withQuickDefaults(draft))).toBeNull()
})

it("preserves automatic placement when cancelled and discards unconfirmed edits", () => {
  const { onDraftChange, onComplete, onStartDateChange } = setup({ availableDayCount: 4 })
  click("날짜와 시간 직접 고르기")
  change("시작 날짜", isoShift(startDate, 2))
  click("매일")
  click("취소")
  expect(onDraftChange).not.toHaveBeenCalled()
  expect(onStartDateChange).not.toHaveBeenCalled()
  expect(screen.getByLabelText("계획 시작 날짜")).toHaveValue(startDate)
  click("선택한 조건")
  click("몸 상태 확인으로")
  expect(onComplete.mock.calls[0]![0]).not.toHaveProperty("personalSchedule")
})

const dates = () => within(screen.getByRole("group", { name: "운동할 날" })).getAllByRole("button")

const external = "외부 훈련일 추가"
const reserved = {
  startDate, requestedFrameLength: 7, availableDayCount: 3, secondSessionMode: "RECOVERY_PM_ALLOWED",
  personalSchedule: { startDate, otherTrainingDates: [startDate, "2099-05-05"], days: [
    { date: "2099-04-30", slot: "ANY", maxMinutes: 70, amMaxMinutes: 45, pmMaxMinutes: 25 },
    { date: "2099-05-02", slot: "PM", maxMinutes: 40 },
    { date: "2099-05-04", slot: "AM" },
  ] },
} satisfies PrecisionPlanIntakeProps["draft"]

it("keeps external dates and split limits on reapplying the original schedule", () => {
  const { onDraftChange, onComplete } = setup(reserved)
  click("날짜와 시간 직접 고르기")
  click(apply)
  expect(onDraftChange.mock.calls[0]![0]).toMatchObject(reserved)
  click("선택한 조건")
  expect(screen.getByText(/04\/29, 05\/05/)).toBeVisible()
  expect(screen.getByText(/오전 최대 45분,? 오후 최대 25분/)).toBeVisible()
  click("몸 상태 확인으로")
  expect(onComplete.mock.calls[0]![0].personalSchedule).toStrictEqual(reserved.personalSchedule)
})

it("separates app days from external dates and reports missing slots and invalid limits", () => {
  const { onDraftChange } = setup({ requestedFrameLength: 7 })
  click("날짜와 시간 직접 고르기")
  const choices = dates()
  fireEvent.click(choices[1]!)
  fireEvent.click(choices[3]!)
  const chooser = screen.getByLabelText(external)
  expect(within(chooser).getByRole("button", { name: "2099-04-30 외부 훈련 추가" })).toBeDisabled()
  change(external, "2099-05-05")
  change(external, startDate)
  expect(screen.getByRole("alert")).toHaveTextContent("팀 훈련일은 비워 뒀어요. 운동할 날을 하루 더 골라 주세요.")
  expect(button(apply)).toBeDisabled()
  expect(choices[0]).toBeDisabled()
  expect(choices[0]).toHaveAttribute("aria-pressed", "false")
  fireEvent.click(choices[5]!)
  expect(screen.getByRole("alert")).toHaveTextContent(/4월 30일.*시간대/)
  change(slot, "PM")
  click("날짜별 설정")
  expect(within(screen.getByLabelText("수정할 날짜")).getAllByRole("button")).toHaveLength(3)
  change(/4월 30일 .* 시간대/, "BOTH")
  for (const period of ["오전", "오후"]) {
    const field = new RegExp("4월 30일 .* " + period + " 최대")
    change(field, "0")
    expect(screen.getByLabelText(field)).toBeInvalid()
    expect(screen.getByRole("alert")).toHaveTextContent(period + " 한도")
    expect(button(apply)).toBeDisabled()
    change(field, period === "오전" ? "45" : "25")
  }
  expect(screen.queryByRole("alert")).toBeNull()
  click(apply)
  const [next] = onDraftChange.mock.calls[0]!
  expect(next.availableDayCount).toBe(3)
  expect(next.personalSchedule).toStrictEqual({ startDate, otherTrainingDates: [startDate, "2099-05-05"], days: [
    { date: "2099-04-30", slot: "ANY", amMaxMinutes: 45, pmMaxMinutes: 25 },
    { date: "2099-05-02", slot: "PM" },
    { date: "2099-05-04", slot: "PM" },
  ] })
  expect(scheduleIntakeProblem(next)).toBeNull()
})

it("retains the last external date when shortening a frame and omits the key after explicit removal", () => {
  const { onDraftChange } = setup({ requestedFrameLength: 9.5 })
  click("날짜와 시간 직접 고르기")
  for (const day of dates().slice(0, 3)) fireEvent.click(day)
  change(slot, "AM")
  change(cap, "45")
  change(external, "2099-05-08")
  change("기간", "9")
  expect(screen.getByRole("alert")).toHaveTextContent("2099-05-08")
  expect(button(apply)).toBeDisabled()
  change("기간", "10")
  expect(dates()[9]).toBeDisabled()
  click("2099-05-08 외부 훈련 해제")
  expect(dates()[9]).toBeEnabled()
  click(apply)
  expect(onDraftChange.mock.calls[0]![0].personalSchedule).toStrictEqual({ startDate,
    days: [0, 1, 2].map(i => ({ date: isoShift(startDate, i), slot: "AM", maxMinutes: 45 })) })
})

it("leaves three app days with seven external dates and requires a morning on the tenth day", () => {
  const { onDraftChange } = setup({ requestedFrameLength: 10 })
  click("날짜와 시간 직접 고르기")
  const team = [1, 2, 3, 5, 6, 7, 8].map(i => isoShift(startDate, i))
  for (const date of team) change(external, date)
  for (const free of within(screen.getByLabelText(external)).getAllByRole("button", { pressed: false })) expect(free).toBeDisabled()
  const choices = dates().filter(day => !day.hasAttribute("disabled"))
  expect(choices).toHaveLength(3)
  for (const day of choices) fireEvent.click(day)
  change(slot, "PM")
  expect(screen.getByRole("alert")).toHaveTextContent(/마지막 날.*오전/)
  expect(button(apply)).toBeDisabled()
  click("날짜별 설정")
  change("수정할 날짜", "2099-05-08")
  change(/5월 8일 .* 시간대/, "AM")
  click(apply)
  const [draft] = onDraftChange.mock.calls[0]!
  expect(draft.personalSchedule).toStrictEqual({ startDate, otherTrainingDates: team, days: [
    { date: startDate, slot: "PM" }, { date: "2099-05-03", slot: "PM" }, { date: "2099-05-08", slot: "AM" },
  ] })
  expect(scheduleIntakeProblem(draft)).toBeNull()
})

it("keeps displaced external dates until explicitly removed, even after clearing app days", () => {
  const { onDraftChange } = setup(reserved)
  click("날짜와 시간 직접 고르기")
  change("시작 날짜", "2099-04-30")
  expect(button(apply)).toBeDisabled()
  expect(screen.getByRole("alert")).toHaveTextContent(/기간 밖.*외부 훈련/)
  change("시작 날짜", startDate)
  expect(dates()[0]).toBeDisabled()
  expect(button("매일")).toBeDisabled()
  click("운동일 해제")
  expect(dates()[0]).toBeDisabled()
  expect(dates()[6]).toBeDisabled()
  click("취소")
  expect(onDraftChange).not.toHaveBeenCalled()
  click("날짜와 시간 직접 고르기")
  change("시작 날짜", "2099-04-30")
  click("2099-04-29 외부 훈련 해제")
  click(apply)
  expect(onDraftChange.mock.calls[0]![0].personalSchedule).toStrictEqual({
    ...reserved.personalSchedule, startDate: "2099-04-30", otherTrainingDates: ["2099-05-05"],
  })
})

it("requires confirmation before discarding external dates and caps for automatic placement", () => {
  const { onDraftChange } = setup(reserved)
  click("자동 배치로 전환")
  expect(onDraftChange).not.toHaveBeenCalled()
  expect(screen.getByRole("alert")).toHaveTextContent(/외부 훈련일.*시간 한도/)
  click("직접 일정 유지")
  expect(onDraftChange).not.toHaveBeenCalled()
  click("자동 배치로 전환")
  click("직접 일정 해제하고 자동 배치")
  const [automatic] = onDraftChange.mock.calls[0]!
  expect(automatic).not.toHaveProperty("personalSchedule")
  expect(automatic).not.toHaveProperty("secondSessionMode")
})

it.each([7, 9, 9.5, 10] as const)("keeps exact dates and slots in both engine options for %s days", async frame => {
  await initializeCanonicalJournalFixture()
  const { onComplete } = setup({ requestedFrameLength: frame, trainingFocus: "BASE_INTENT" })
  click("날짜와 시간 직접 고르기")
  const choices = dates()
  expect(choices).toHaveLength(Math.ceil(frame))
  const offsets = frame > 9 ? [0, 3, 6, 9] : [0, 3, 6]
  for (const offset of offsets) fireEvent.click(choices[offset]!)
  change(slot, "AM")
  change(cap, "120")
  click("날짜별 설정")
  change("수정할 날짜", "2099-05-02")
  change(/5월 2일 .* 시간대/, "PM")
  if (frame > 9) {
    change("수정할 날짜", "2099-05-08")
    const last = screen.getByLabelText(/5월 8일 .* 시간대/)
    expect(within(last).queryByRole("button", { name: "오후" })).toBeNull()
  }
  click(apply)
  click("선택한 조건")
  click("몸 상태 확인으로")
  const input = withQuickDefaults(onComplete.mock.calls[0]![0])
  const result = generatePlanFromDraft(input, "NO_KNOWN_RISK")
  if (result.kind !== "generated") throw Error(result.code)
  expect(result.intake.personalSchedule).toStrictEqual(input.personalSchedule)
  expect(result.generated.candidates).toHaveLength(2)
  for (const candidate of result.generated.candidates) {
    const actual = candidate.sessions.filter(s => s.role !== "REST").map(s => [isoShift(startDate, s.day - 1), s.slot])
    expect(actual).toEqual(offsets.map(i => [isoShift(startDate, i), i === 3 ? "PM" : "AM"]))
    expect(scheduleProblem(result.intake, candidate.sessions)).toBeNull()
  }
})

it("blocks selection when the editor's daily limit is shorter than the actual sessions", async () => {
  await initializeCanonicalJournalFixture()
  const { onDraftChange } = setup({ requestedFrameLength: 7, trainingFocus: "BASE_INTENT" })
  click("날짜와 시간 직접 고르기")
  click("매일")
  change(slot, "PM")
  change(cap, "1")
  click(apply)
  const result = generatePlanFromDraft(withQuickDefaults(onDraftChange.mock.calls[0]![0]), "NO_KNOWN_RISK")
  if (result.kind !== "generated") throw Error(result.code)
  for (const candidate of result.generated.candidates) {
    expect(scheduleProblem(result.intake, candidate.sessions)).toMatchObject({ kind: "TIME", limitSeconds: 60 })
    expect(selectPlanForActivation(candidate.candidateId, result.generated, result.gate, result.intake))
      .toMatchObject({ kind: "rejected", code: "PERSONAL_SCHEDULE_CONFLICT" })
  }
})

it.each([7, 9, 9.5, 10] as const)("requires an explicit daily choice across a %s day projection", frame => {
  const { onDraftChange } = setup({ requestedFrameLength: frame, availableDayCount: "EVERY_DAY" })
  click("날짜와 시간 직접 고르기")
  expect(button(apply)).toBeDisabled()
  click("매일")
  expect(button(apply)).toBeDisabled()
  change(slot, "AM")
  click(apply)
  const [draft] = onDraftChange.mock.calls[0]!
  expect(draft.availableDayCount).toBe("EVERY_DAY")
  expect(draft.personalSchedule?.days).toStrictEqual(Array.from({ length: Math.ceil(frame) }, (_, i) =>
    ({ date: isoShift(startDate, i), slot: "AM" })))
})

it("rejects invalid dates, partial weeks over six days and non-integer or out-of-range limits", () => {
  const { onDraftChange } = setup({ requestedFrameLength: 9 })
  click("날짜와 시간 직접 고르기")
  change("시작 날짜", "2000-01-01")
  expect(button(apply)).toBeDisabled()
  change("시작 날짜", startDate)
  const choices = dates()
  for (const date of choices.slice(0, 7)) fireEvent.click(date)
  change(slot, "PM")
  expect(button(apply)).toBeDisabled()
  fireEvent.click(choices[6]!)
  for (const value of ["0", "1.5", "-1", "1e2", "1441", " "]) {
    change(cap, value)
    expect(button(apply)).toBeDisabled()
  }
  change(cap, "1440")
  click(apply)
  expect(onDraftChange).toHaveBeenCalledOnce()
  expect(onDraftChange.mock.calls[0]![0].availableDayCount).toBe(6)
})

it("keeps limits on their original calendar dates when moving the frame", () => {
  const { onDraftChange } = setup({ requestedFrameLength: 7 })
  click("날짜와 시간 직접 고르기")
  for (const date of dates().slice(0, 3)) fireEvent.click(date)
  change(slot, "AM")
  change(cap, "55")
  change("시작 날짜", "2099-04-30")
  click(/5월 3일 /)
  expect(button(apply)).toBeDisabled()
  click("2099-04-29 선택 해제")
  expect(button(apply)).toBeDisabled()
  click("날짜별 설정")
  change("수정할 날짜", "2099-05-03")
  change(/5월 3일 .* 시간대/, "PM")
  click(apply)
  expect(onDraftChange.mock.calls[0]![0].personalSchedule?.days).toStrictEqual([
    { date: "2099-04-30", slot: "AM", maxMinutes: 55 },
    { date: "2099-05-01", slot: "AM", maxMinutes: 55 },
    { date: "2099-05-03", slot: "PM" },
  ])
})

it("distinguishes a flexible single from a double and restores both limits after a temporary slot change", () => {
  const { onDraftChange } = setup()
  click("날짜와 시간 직접 고르기")
  for (const date of dates().slice(0, 3)) fireEvent.click(date)
  change(slot, "ANY")
  click("날짜별 설정")
  change(/4월 29일 .* 시간대/, "BOTH")
  expect(button(apply)).toBeDisabled()
  change(slot, "AM")
  change(/4월 29일 .* 시간대/, "BOTH")
  change(/4월 29일 .* 오전 최대/, "35")
  change(/4월 29일 .* 오후 최대/, "20")
  change(/4월 29일 .* 시간대/, "PM")
  expect(screen.getByLabelText(/4월 29일 .* 하루 최대/)).toHaveValue("20")
  change(/4월 29일 .* 시간대/, "BOTH")
  click(apply)
  const [draft] = onDraftChange.mock.calls[0]!
  expect(draft.secondSessionMode).toBe("RECOVERY_PM_ALLOWED")
  expect(draft.personalSchedule?.days).toStrictEqual([
    { date: startDate, slot: "ANY", amMaxMinutes: 35, pmMaxMinutes: 20 },
    { date: "2099-04-30", slot: "AM" },
    { date: "2099-05-01", slot: "AM" },
  ])
  click("선택한 조건")
  click("직접 고른 일정 설정으로 이동")
  click("날짜와 시간 직접 고르기")
  change(cap, "90")
  click("취소")
  expect(onDraftChange).toHaveBeenCalledOnce()
  click("자동 배치로 전환")
  expect(onDraftChange).toHaveBeenCalledOnce()
  expect(screen.getByRole("alert")).toHaveTextContent("시간 한도")
  click("직접 일정 해제하고 자동 배치")
  const [automatic, origins] = onDraftChange.mock.calls[1]!
  expect(automatic).not.toHaveProperty("personalSchedule")
  expect(origins).not.toHaveProperty("personalSchedule")
  expect(withQuickDefaults(automatic).secondSessionMode).toBe("SINGLE_SESSION_ONLY")
})

it("does not reuse a schedule when the parent start date no longer matches", () => {
  const { onComplete } = setup({ requestedFrameLength: 7, availableDayCount: 3,
    personalSchedule: { startDate: "2099-04-30", days: [1, 2, 3].map(i => ({ date: isoShift(startDate, i), slot: "AM" })) },
  })
  click("선택한 조건")
  expect(screen.getByRole("alert")).toHaveTextContent("시작 날짜")
  expect(button("몸 상태 확인으로")).toBeDisabled()
  expect(onComplete).not.toHaveBeenCalled()
})

it.each([false, true])("preserves app and external dates through local start (change candidate date: %s)", async changeStart => {
  await initializeCanonicalJournalFixture()
  const start = isoShift(todayISO(), 2)
  const confirmedStart = changeStart ? isoShift(start, 1) : start
  const view = render(<PlanBeta />)
  click("직접 설정")
  await enterPlanWithoutRecord("1500m")
  click(/빠른 훈련과 쉬운 훈련을 나눠 꾸준히 해왔어요/)
  click("날짜 없이 계속")
  click("날짜와 시간 직접 고르기")
  change("시작 날짜", start)
  change("기간", "7")
  const days = dates()
  for (const i of [1, 3, 6]) fireEvent.click(days[i]!)
  change(external, isoShift(start, 5))
  change(external, isoShift(start, 2))
  change(slot, "PM")
  change(cap, "120")
  click(apply)
  click("선택한 조건")
  click("몸 상태 확인으로")
  expect(screen.queryByRole("button", { name: "이 일정으로 시작" })).toBeNull()
  expect(loadPlanBetaState()).toBeNull()
  click(/통증은 없고 몸 상태는 평소와 같아요/)
  expect(loadPlanBetaState()).toBeNull()
  if (changeStart) {
    click(/^일정.*운동 시간$/)
    change("계획 시작 날짜", isoShift(start, 3))
    expect(button("이 일정으로 계속")).toBeDisabled()
    expect(screen.getByText(/시작 날짜가 .*바뀌었어요/)).toHaveTextContent(isoShift(start, 3))
    click("날짜와 시간 직접 고르기")
    expect(button(apply)).toBeDisabled()
    expect(button(isoShift(start, 2) + " 외부 훈련 해제")).toBeVisible()
    expect(button(isoShift(start, 1) + " 선택 해제")).toBeVisible()
    change("시작 날짜", confirmedStart)
    expect(screen.getByLabelText(cap)).toHaveValue("120")
    expect(within(screen.getByLabelText(slot)).getByRole("button", { pressed: true })).toHaveTextContent("오후")
    click(apply)
    click("선택한 조건")
    click("몸 상태 확인으로")
    expect(loadPlanBetaState()).toBeNull()
    click(/통증은 없고 몸 상태는 평소와 같아요/)
  }
  click("이 일정으로 시작")
  expect(await screen.findByRole("heading", { name: "7일 훈련 계획" }, { timeout: 10000 })).toBeVisible()
  view.unmount()
  render(<PlanBeta />)
  expect(await screen.findByRole("heading", { name: "7일 훈련 계획" })).toBeVisible()
  const state = loadPlanBetaState()
  expect(state?.intake).toMatchObject({
    startDate: confirmedStart, requestedFrameLength: 7, availableDayCount: 3,
    personalSchedule: { startDate: confirmedStart, otherTrainingDates: [isoShift(start, 2), isoShift(start, 5)],
      days: [1, 3, 6].map(i => ({ date: isoShift(start, i), slot: "PM", maxMinutes: 120 })) },
  })
  expect(state?.activePlan.sessions.filter(s => s.role !== "REST").map(s => [isoShift(confirmedStart, s.day - 1), s.slot]))
    .toEqual([1, 3, 6].map(i => [isoShift(start, i), "PM"]))
}, 20000)
