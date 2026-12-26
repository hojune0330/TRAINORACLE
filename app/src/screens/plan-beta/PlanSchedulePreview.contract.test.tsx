import { cleanup, fireEvent, render, screen, within, waitFor } from "@testing-library/react"
import { StrictMode, useState } from "react"
import userEvent from "@testing-library/user-event"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { PlanSession } from "@impl/plan-generator/types"
import { bindCatalogSession, resolveCatalogBinding } from "@impl/prescription/catalog-session-binding"
import { ALL_WORKOUT_CATALOG, type WorkoutCalculationInputs } from "@impl/prescription/all-workout-calculator"
import { formatPaceSeconds } from "@impl/prescription/record-pace"
import { formatTrainingSeconds, prescriptionLabel } from "./labels"
import { catalogWorkoutReader } from "../../domain/catalog-workout-reader"
import { setActiveLocalAccount } from "../../domain/account/local-journal-ownership"
import { PlanSchedulePreview, type PlanScheduleDay } from "./PlanSchedulePreview"

const sessions: readonly PlanSession[] = [
  {
    day: 1,
    slot: "AM",
    role: "QUALITY",
    plannedEnergyIntent: "LT_INTENT",
    prescription: {
      kind: "RPE_TIME_RANGE",
      rpe: { minimum: 5, maximum: 6 },
      durationMinutes: { minimum: 25, maximum: 40 },
    },
  },
  {
    day: 1,
    slot: "PM",
    role: "EASY",
    plannedEnergyIntent: "RECOVERY_INTENT",
    prescription: {
      kind: "RPE_TIME_RANGE",
      rpe: { minimum: 1, maximum: 2 },
      durationMinutes: { minimum: 15, maximum: 25 },
    },
  },
  {
    day: 2,
    slot: "AM",
    role: "REST",
    plannedEnergyIntent: "RECOVERY_INTENT",
    prescription: { kind: "REST" },
  },
]

const originalShowModal = Object.getOwnPropertyDescriptor(HTMLDialogElement.prototype, "showModal")
beforeEach(() => {
  // Reading preferences survive reopening within one scope; each case starts a new device scope.
  setActiveLocalAccount("plan-schedule-reading-reset"); setActiveLocalAccount(null)
  Object.defineProperty(HTMLDialogElement.prototype, "showModal", { configurable: true, value: function (this: HTMLDialogElement) { this.setAttribute("open", "") } })
})
afterEach(() => {
  cleanup()
  if (originalShowModal) Object.defineProperty(HTMLDialogElement.prototype, "showModal", originalShowModal)
  else Reflect.deleteProperty(HTMLDialogElement.prototype, "showModal")
})
afterEach(() => vi.useRealTimers())

describe("plan schedule preview", () => {
  it("shows one reader date and keeps the time slot visible for single and double sessions", () => {
    const props = { startDate: "2026-08-17", frameLengthDays: 7 as const, showRpeGuide: false,
      readerRequest: { day: 1, slot: "PM" as const, sequence: 1 } }
    const view = render(<PlanSchedulePreview {...props} sessions={sessions} />)
    const reader = screen.getByRole("dialog", { name: "2026년 8월 17일 월요일" })
    expect(within(reader).getByRole("navigation", { name: "오전·오후 바로가기" })).toBeVisible()
    expect(within(reader).getByRole("article", { name: "훈련 메모 미리보기" }).querySelector("header")).toBeNull()
    view.rerender(<PlanSchedulePreview {...props} sessions={[sessions[1]!]} />)
    expect(within(reader).queryByRole("navigation", { name: "오전·오후 바로가기" })).toBeNull()
    expect(within(reader).getByRole("heading", { name: "2026년 8월 17일 월요일" })).toBeVisible()
    expect(reader.querySelector(".plan-day-card__session")).toHaveTextContent("오후")
    expect(within(reader).getByRole("article", { name: "훈련 메모 미리보기" }).querySelector("header")).toBeNull()
  })

  it("returns focus to the current daily rail after advancing the reader date, never the inert old card", async () => {
    const user = userEvent.setup()
    const original = JSON.stringify(sessions)
    render(<PlanSchedulePreview startDate="2026-08-17" frameLengthDays={7} sessions={sessions}
      presentation="prescription-calendar" scheduleView="list" onScheduleViewChange={vi.fn()}
      focusSession={{ day: 1, slot: "AM" }} />)
    const opener = screen.getByRole("button", { name: "8월 17일 월요일 오전 훈련 내용 보기" })
    await user.click(opener)
    const reader = screen.getByRole("dialog")
    await user.click(within(reader).getByRole("button", { name: "크게 보기 다음 날짜" }))
    const oldCard = opener.closest("li")!
    expect(oldCard.inert).toBe(true)
    await user.click(within(reader).getByRole("button", { name: "하루씩으로 돌아가기" }))
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
    expect(screen.getByRole("button", { name: "8월 18일 화요일 선택" })).toHaveFocus()
    expect(JSON.stringify(sessions)).toBe(original)
  })

  it("shares a controlled date across the calendar and daily rail with one inline detail, including rest", async () => {
    const user = userEvent.setup()
    const changed = vi.fn()
    function Preview() {
      const [selectedDate, selectDate] = useState("2026-08-17")
      const [view, setView] = useState<"calendar" | "list">("calendar")
      return <PlanSchedulePreview startDate="2026-08-17" frameLengthDays={7} sessions={sessions}
        presentation="prescription-calendar" embedded showRpeGuide={false} detailsExpanded={false}
        selectedDate={selectedDate} onSelectedDateChange={date => { changed(date); selectDate(date) }}
        scheduleView={view} onScheduleViewChange={setView}
        renderSelectedDay={day => <section aria-label="날짜 상세"><time>{day.date}</time>
          <span>{day.sessions.map(session => session.role).join(" · ") || "훈련 예정 없음"}</span>
        </section>} />
    }
    const result = render(<Preview />)
    expect(screen.getAllByRole("region", { name: "날짜 상세" })).toHaveLength(1)
    expect(screen.getByRole("region", { name: "날짜 상세" })).toHaveTextContent("QUALITY · EASY")
    expect(screen.queryByText("7일 훈련 일정")).not.toBeInTheDocument()
    expect(screen.queryByRole("button", { name: "이날 훈련 보기" })).not.toBeInTheDocument()
    await user.click(result.container.querySelector<HTMLButtonElement>('button[data-date="2026-08-18"]')!)
    expect(changed).toHaveBeenLastCalledWith("2026-08-18")
    expect(screen.getByRole("region", { name: "날짜 상세" })).toHaveTextContent("REST")
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument()
    expect(screen.queryByRole("list", { name: "날짜별 계획 미리보기" })).not.toBeInTheDocument()
    await user.click(screen.getByRole("radio", { name: "하루씩" }))
    expect(screen.getByRole("button", { name: "8월 18일 화요일 선택" })).toHaveAttribute("aria-pressed", "true")
    await user.click(screen.getByRole("button", { name: "다음 날짜" }))
    expect(screen.getByRole("region", { name: "날짜 상세" })).toHaveTextContent("2026-08-19훈련 예정 없음")
    await user.click(screen.getByRole("radio", { name: "달력" }))
    expect(result.container.querySelector('button[data-date="2026-08-19"]')).toHaveAttribute("data-selected", "true")
    expect(screen.getAllByRole("region", { name: "날짜 상세" })).toHaveLength(1)
  })

  it("does not reset an inline detail or scroll again when the selected date is tapped again", async () => {
    const user = userEvent.setup()
    const changed = vi.fn()
    function Detail() {
      const [expanded, setExpanded] = useState(false)
      return <button type="button" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>구간 확인</button>
    }
    render(<PlanSchedulePreview startDate="2026-08-17" frameLengthDays={7} sessions={sessions}
      presentation="prescription-calendar" embedded showRpeGuide={false}
      selectedDate="2026-08-17" onSelectedDateChange={changed}
      scheduleView="list" onScheduleViewChange={vi.fn()} renderSelectedDay={() => <Detail />} />)
    const rail = screen.getByRole("group", { name: "훈련 날짜 선택" })
    const scroll = vi.fn()
    Object.defineProperty(rail, "scrollTo", { configurable: true, value: scroll })
    await user.click(screen.getByRole("button", { name: "구간 확인" }))
    await user.click(screen.getByRole("button", { name: "8월 17일 월요일 선택" }))
    expect(changed).not.toHaveBeenCalled()
    expect(scroll).not.toHaveBeenCalled()
    expect(screen.getByRole("button", { name: "구간 확인" })).toHaveAttribute("aria-expanded", "true")
  })

  it("follows external date changes without substituting another date outside the plan", () => {
    const onChange = vi.fn()
    const detail = vi.fn((day: PlanScheduleDay) => <section aria-label="날짜 상세">{day.date}</section>)
    const props = { startDate: "2026-08-29", frameLengthDays: 7 as const, sessions,
      presentation: "prescription-calendar" as const, embedded: true, showRpeGuide: false,
      onSelectedDateChange: onChange, renderSelectedDay: detail,
      scheduleView: "calendar" as const, onScheduleViewChange: vi.fn() }
    const view = render(<PlanSchedulePreview {...props} selectedDate="2026-08-29" />)
    view.rerender(<PlanSchedulePreview {...props} selectedDate="2026-09-01" />)
    expect(screen.getByRole("grid", { name: "2026년 9월 달력" })).toBeInTheDocument()
    expect(screen.getByRole("region", { name: "날짜 상세" })).toHaveTextContent("2026-09-01")
    detail.mockClear()
    view.rerender(<PlanSchedulePreview {...props} selectedDate="2026-09-05" />)
    expect(detail).not.toHaveBeenCalled()
    expect(screen.queryByRole("region", { name: "날짜 상세" })).not.toBeInTheDocument()
    expect(screen.getByRole("status")).toHaveTextContent("9월 5일 토요일에는 이 계획의 일정이 없어요.")
    expect(onChange).not.toHaveBeenCalled()
  })

  it("reveals the existing selected rail date on an explicit Today action, not a data rerender", () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date("2026-08-17T12:00:00"))
    const view = render(<PlanSchedulePreview startDate="2026-08-17" sessions={sessions} presentation="prescription-calendar" />)
    fireEvent.click(screen.getByRole("radio", { name: "하루씩" }))
    const rail = screen.getByRole("group", { name: "훈련 날짜 선택" })
    expect(rail.querySelector('[aria-current="date"]')).toHaveTextContent("월")
    expect(rail).not.toHaveTextContent("오늘")
    const scroll = vi.fn()
    Object.defineProperty(rail, "scrollTo", { configurable: true, value: scroll })
    const bounds = vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
      return new DOMRect(this === rail ? 0 : 500, 0, this === rail ? 300 : 80, 44)
    })
    fireEvent.click(screen.getByRole("button", { name: /^오늘$/ }))
    expect(scroll).toHaveBeenCalledOnce()
    view.rerender(<PlanSchedulePreview startDate="2026-08-17" sessions={[...sessions]} presentation="prescription-calendar" />)
    expect(scroll).toHaveBeenCalledOnce()
    bounds.mockImplementation(function (this: Element) { return new DOMRect(this === rail ? 0 : 10, 0, this === rail ? 300 : 80, 44) })
    fireEvent.click(screen.getByRole("button", { name: /^오늘$/ }))
    expect(scroll).toHaveBeenCalledOnce()
    bounds.mockRestore()
  })
  it("keeps explicit rest quiet and shows program boundaries without inventing rest for empty dates", () => {
    render(<PlanSchedulePreview startDate="2026-08-17" sessions={sessions}
      presentation="prescription-calendar" dayAnnotations={{ "2026-08-17": "1주기 시작", "2026-08-18": "대회 날짜" }} />)
    const calendar = screen.getByRole("grid", { name: "2026년 8월 달력" })
    const rest = calendar.querySelector<HTMLButtonElement>('button[data-date="2026-08-18"]')!
    expect(rest).toHaveAccessibleName(expect.stringContaining("대회 날짜"))
    expect(rest.querySelector('.calendar-training-mark[data-tone="off"]')).toHaveTextContent("휴식")
    expect(rest.querySelector('.calendar-training-mark:not([data-tone="off"])')).toBeNull()
    const empty = calendar.querySelector<HTMLButtonElement>('button[data-date="2026-08-19"]')!
    expect(empty.querySelector(".prescription-calendar__rest")).toBeNull()
    expect(empty).toHaveTextContent("예정 없음")
  })

  it("projects all 29 program dates without widening a source frame or inventing missing rest", async () => {
    const user = userEvent.setup()
    const projected = [sessions[0]!, { ...sessions[0]!, day: 29 }]
    const original = JSON.stringify(projected)
    render(<PlanSchedulePreview startDate="2026-10-11" sessions={projected}
      presentation="prescription-calendar" showRpeGuide={false}
      programProjection={{ kind: "THREE_CYCLE_PROGRAM", calendarDayCount: 29 }} />)
    expect(screen.getByRole("region", { name: "한 달 훈련표 · 9.5일 × 3" })).toBeInTheDocument()
    await user.click(screen.getByRole("radio", { name: "하루씩" }))
    const list = screen.getByRole("list", { name: "날짜별 계획 미리보기" })
    expect(list.children).toHaveLength(29)
    expect(within(list).getByRole("button", { name: /^11월 8일 일요일 오[전후] 훈련 내용 보기$/u })).toBeVisible()
    expect(list.children[1]).toHaveTextContent("예정 없음")
    expect(list.children[1]).not.toHaveTextContent("휴식일")
    expect(JSON.stringify(projected)).toBe(original)
  })

  it("keeps the standard presentation by default for existing callers", () => {
    render(<PlanSchedulePreview startDate="2026-08-17" sessions={sessions} />)

    expect(screen.getByText("9.5일 훈련 일정")).toBeVisible()
    expect(screen.getByText("08/17 ~ 08/26")).toBeVisible()
    expect(screen.queryByRole("radiogroup", { name: "계획 일정 보기" })).not.toBeInTheDocument()
  })

  it("shows each workout name and exact core amount in a seven-column prescription calendar", async () => {
    const user = userEvent.setup()
    const original = JSON.stringify(sessions)
    render(<PlanSchedulePreview startDate="2026-08-17" frameLengthDays={7} sessions={sessions}
      presentation="prescription-calendar" detailsExpanded={false} />)

    const calendar = screen.getByRole("grid", { name: "2026년 8월 달력" })
    expect(calendar.querySelectorAll("thead th")).toHaveLength(7)
    expect(calendar.querySelectorAll("tbody tr:first-child td")).toHaveLength(7)

    const firstPlanDate = calendar.querySelector<HTMLButtonElement>('button[data-date="2026-08-17"]')
    expect(firstPlanDate).not.toBeNull()
    expect(screen.getByRole("button", { name: "이날 훈련 보기" })).toBeVisible()
    expect(within(firstPlanDate!).getByText("템포 훈련")).toBeVisible()
    expect(within(firstPlanDate!).getByText("전체 25–40분 · 힘든 정도 5–6/10")).toBeVisible()
    expect(firstPlanDate).toBeVisible()
    expect(firstPlanDate).toHaveAttribute("aria-label", expect.stringContaining("전체 25–40분 · 힘든 정도 5–6/10"))
    expect(firstPlanDate).toHaveAttribute("aria-label", expect.stringContaining("전체 15–25분 · 힘든 정도 1–2/10"))

    await user.click(firstPlanDate!)
    const reader = screen.getByRole("dialog", { name: "2026년 8월 17일 월요일" })
    expect(within(reader).getByRole("group", { name: "8월 17일 월요일 오전 세션" })).toHaveTextContent(
      "전체 25–40분 · 힘든 정도 5–6/10",
    )
    expect(within(reader).getByRole("group", { name: "8월 17일 월요일 오후 세션" })).toHaveTextContent(
      "15–25분 · 힘든 정도 1–2/10",
    )
    expect(JSON.stringify(sessions)).toBe(original)
  })

  it("offers daily slides with unchanged prescriptions and reader actions", async () => {
    const user = userEvent.setup()
    const original = JSON.stringify(sessions)
    render(<PlanSchedulePreview startDate="2026-08-17" frameLengthDays={7} sessions={sessions}
      presentation="prescription-calendar" detailsExpanded={false}
      sessionProgress={session => session.day === 1 ? "COMPLETED" : undefined}
      renderSessionAction={session => session.day === 1 ? <button type="button">이 훈련 일지 쓰기</button> : null}
      renderSessionFooter={() => <button type="button">진행 기록 자세히</button>} />)

    await user.click(screen.getByRole("radio", { name: "하루씩" }))

    expect(screen.getByRole("radio", { name: "하루씩" })).toHaveAttribute("aria-checked", "true")
    expect(screen.getByRole("list", { name: "날짜별 계획 미리보기" })).toHaveAttribute("data-display-mode", "swipe")
    await user.click(screen.getByRole("button", { name: "8월 17일 월요일 선택" }))
    expect(screen.getByRole("button", { name: "이전 날짜" })).toBeDisabled()
    await user.click(screen.getByRole("button", { name: "다음 날짜" }))
    expect(screen.getByRole("button", { name: "8월 18일 화요일 선택" })).toHaveAttribute("aria-pressed", "true")
    await user.click(screen.getByRole("button", { name: "8월 23일 일요일 선택" }))
    expect(screen.getByRole("button", { name: "다음 날짜" })).toBeDisabled()
    await user.click(screen.getByRole("button", { name: "8월 17일 월요일 선택" }))
    expect(screen.queryByRole("grid", { name: "2026년 8월 달력" })).not.toBeInTheDocument()
    expect(screen.getByRole("list", { name: "날짜별 계획 미리보기" })).toBeVisible()
    const summary = screen.getByRole("group", { name: "8월 17일 월요일 오전 세션" })
    expect(summary).toHaveTextContent(
      "전체 25–40분 · 힘든 정도 5–6/10",
    )
    expect(summary).toHaveTextContent("완료")
    expect(within(summary).getByRole("button", { name: "이 훈련 일지 쓰기" })).toBeVisible()
    expect(within(summary).queryByRole("button", { name: /설명 보기/u })).not.toBeInTheDocument()
    expect(within(summary).queryByRole("button", { name: /크게 보기/u })).not.toBeInTheDocument()
    expect(within(summary).queryByText("오전 훈련 방법과 기록")).not.toBeInTheDocument()
    expect(within(summary).queryByRole("button", { name: "훈련 방법과 이유" })).not.toBeInTheDocument()
    expect(within(summary).queryByRole("button", { name: "진행 기록 자세히" })).not.toBeInTheDocument()
    const restSummary = screen.getByRole("group", { name: "8월 18일 화요일 오전 세션" })
    expect(restSummary).toHaveTextContent("휴식")
    expect(restSummary).not.toHaveTextContent("훈련 없음")
    const emptyDay = screen.getByRole("group", { name: "8월 19일 수요일 · 비움" })
    expect(emptyDay).toHaveTextContent("예정 없음")
    expect(emptyDay).not.toHaveTextContent("휴식")

    const dateButton = screen.getByRole("button", { name: "8월 17일 월요일 전체 처방 보기" })
    await user.click(dateButton)
    const reader = screen.getByRole("dialog", { name: "2026년 8월 17일 월요일" })
    expect(within(reader).getByRole("group", { name: "8월 17일 월요일 오전 세션" })).toHaveTextContent(
      "전체 25–40분 · 힘든 정도 5–6/10",
    )
    expect(within(reader).getByRole("group", { name: "8월 17일 월요일 오후 세션" })).toHaveTextContent(
      "15–25분 · 힘든 정도 1–2/10",
    )
    expect(within(reader).getAllByRole("button", { name: "훈련 방법과 이유" })).toHaveLength(1)
    expect(within(reader).getByRole("button", { name: "이 훈련을 하는 이유" })).toBeVisible()
    const readerMorning = within(reader).getByRole("group", { name: "8월 17일 월요일 오전 세션" })
    await user.click(within(readerMorning).getByText("일지·진행 기록"))
    expect(within(readerMorning).getByRole("button", { name: "진행 기록 자세히" })).toBeVisible()
    await user.click(within(reader).getByRole("button", { name: "하루씩으로 돌아가기" }))
    await waitFor(() => expect(dateButton).toHaveFocus())
    expect(JSON.stringify(sessions)).toBe(original)
  })

  it("opens the full prescription before recording from a dated summary", async () => {
    const user = userEvent.setup()
    const write = vi.fn()
    const original = JSON.stringify(sessions)
    render(<PlanSchedulePreview startDate="2026-08-17" sessions={sessions}
      presentation="prescription-calendar" detailsExpanded={false}
      readerNotice={<p role="status">몸 상태를 먼저 확인해 주세요</p>}
      renderSessionAction={session => session.role === "REST" ? null : <button type="button" onClick={() => write(session)}>이 훈련 일지 쓰기</button>} />)
    await user.click(screen.getByRole("radio", { name: "하루씩" }))
    const summary = screen.getByRole("group", { name: "8월 17일 월요일 오전 세션" })
    const open = within(summary).getByRole("button", { name: "8월 17일 월요일 오전 훈련 내용 보기" })
    const summaryWrite = within(summary).getByRole("button", { name: "이 훈련 일지 쓰기" })
    expect(summary).toHaveTextContent("주요")
    expect(summary).toHaveTextContent("전체 25–40분 · 힘든 정도 5–6/10")
    expect(open.compareDocumentPosition(summaryWrite) & Node.DOCUMENT_POSITION_FOLLOWING).not.toBe(0)
    await user.click(open)
    expect(write).not.toHaveBeenCalled()
    const reader = screen.getByRole("dialog", { name: "2026년 8월 17일 월요일" })
    expect(within(reader).getByRole("status")).toHaveTextContent("몸 상태를 먼저 확인해 주세요")
    const morning = within(reader).getByRole("group", { name: "8월 17일 월요일 오전 세션" })
    const prescription = within(morning).getByText("표시된 총 시간 안에서 걷거나 천천히 달리며 몸이 부드럽게 움직이는지 확인하세요.")
    const record = within(morning).getByRole("button", { name: "이 훈련 일지 쓰기" })
    expect(prescription).toBeVisible()
    expect(prescription.compareDocumentPosition(record) & Node.DOCUMENT_POSITION_FOLLOWING).not.toBe(0)
    expect(within(morning).queryByRole("button", { name: /훈련 내용 보기/u })).not.toBeInTheDocument()
    await user.click(record)
    expect(write).toHaveBeenCalledExactlyOnceWith(sessions[0])
    expect(JSON.stringify(sessions)).toBe(original)
  })

  it("shows concise catalog work and exact plain work before opening content or recording in day summaries", async () => {
    const inputs: WorkoutCalculationInputs = {
      eventDistanceM: 10000, experience: "EXPERIENCED", availableSeconds: null,
      confirmedRequirements: [], fiveK: null, segmentPaces: [],
    }
    const catalog = bindCatalogSession({ ...sessions[0]!, slot: "PM" }, "P-LT-B-480", inputs, true)
    if (!catalog) throw Error("Expected the verified long cruise interval fixture")
    const reading = catalogWorkoutReader(catalog)
    if (!reading) throw Error("Expected the verified catalog reading")
    expect(reading.summary).toContain("8분씩 2번")
    const plain = { day: 1, slot: "AM", role: "QUALITY", plannedEnergyIntent: "LT_INTENT", prescription: {
      kind: "PACE_TARGET", setCount: 1, repetitionsPerSet: 5, repetitionDistanceM: 1000,
      targetRepSeconds: 300, targetEventDistanceM: 5000, repetitionRecoverySeconds: 60,
      repetitionRecoveryMode: "JOG", setRecoverySeconds: null, setRecoveryMode: "NOT_APPLICABLE",
    } } as unknown as PlanSession
    const projected = [plain, catalog]
    const original = JSON.stringify(projected)
    const write = vi.fn()
    render(<PlanSchedulePreview startDate="2026-08-17" sessions={projected}
      presentation="prescription-calendar" detailsExpanded={false}
      renderSessionAction={session => <button type="button" onClick={() => write(session)}>이 훈련 일지 쓰기</button>} />)
    await userEvent.setup().click(screen.getByRole("radio", { name: "하루씩" }))
    for (const [session, slot, expected] of [[plain, "오전", prescriptionLabel(plain, true)], [catalog, "오후", "8분씩 2회"]] as const) {
      const summary = screen.getByRole("group", { name: `8월 17일 월요일 ${slot} 세션` })
      const main = within(summary).getByText(expected)
      const open = within(summary).getByRole("button", { name: `8월 17일 월요일 ${slot} 훈련 내용 보기` })
      const record = within(summary).getByRole("button", { name: "이 훈련 일지 쓰기" })
      expect(main).toBeVisible()
      expect(main.closest("details")).toBeNull()
      expect(open).toContainElement(main)
      expect(open).toHaveClass(session === plain ? "category-card" : "plan-day-board")
      expect(open.querySelector("button")).toBeNull()
      expect(open.compareDocumentPosition(record) & Node.DOCUMENT_POSITION_FOLLOWING).not.toBe(0)
      expect(main).toHaveTextContent(session === plain ? "5 × 1km" : "8분씩 2회")
      expect(main).not.toHaveTextContent("본운동 체감 노력 제안")
    }
    expect(write).not.toHaveBeenCalled()
    expect(JSON.stringify(projected)).toBe(original)
  })

  it("retains the full catalog effort explanation when opening a concise day summary", async () => {
    const inputs: WorkoutCalculationInputs = {
      eventDistanceM: 10000, experience: "EXPERIENCED", availableSeconds: null,
      confirmedRequirements: [], fiveK: null, segmentPaces: [],
    }
    const catalog = bindCatalogSession(sessions[0]!, "P-LT-B-480", inputs, true)
    if (!catalog) throw Error("Expected the verified long cruise interval fixture")
    const reading = catalogWorkoutReader(catalog)
    if (!reading) throw Error("Expected the verified catalog reading")
    const original = JSON.stringify(catalog)
    const user = userEvent.setup()
    render(<PlanSchedulePreview startDate="2026-08-17" sessions={[catalog]}
      presentation="prescription-calendar" detailsExpanded={false} />)
    await user.click(screen.getByRole("radio", { name: "하루씩" }))
    expect(screen.getByText("8분씩 2회")).toBeVisible()
    expect(screen.queryByText(reading.phases.main)).not.toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "8월 17일 월요일 오전 훈련 내용 보기" }))
    const reader = screen.getByRole("dialog", { name: "2026년 8월 17일 월요일" })
    expect(within(reader).getByRole("img", { name: "힘든 정도 목표 6~7" })).toBeVisible()
    await user.click(within(reader).getByText("메모로 보기"))
    expect(within(reader).getByText(reading.phases.main)).toBeVisible()
    expect(within(reader).getByText(reading.phases.main)).toHaveTextContent("고르게 유지 · 힘든 정도(RPE) 6–7/10")
    expect(within(reader).getByRole("article", { name: "훈련 메모 미리보기" })).not.toHaveTextContent("15분")
    const warmup = within(reader).getByRole("article", { name: "훈련 메모 미리보기" })
    expect(warmup).toHaveAttribute("data-view", "core")
    expect(warmup).not.toHaveTextContent(/통증.*어지럼.*자세 무너짐/)
    expect(warmup).not.toHaveTextContent("15분")
    expect(warmup).not.toHaveTextContent(reading.phases.cooldown)
    expect(reader).not.toHaveTextContent("기준: 체감 강도 기준")
    await user.click(within(reader).getByRole("button", { name: "자세히" }))
    expect(warmup).toHaveAttribute("data-view", "method")
    expect(warmup).toHaveTextContent("15분")
    expect(warmup).toHaveTextContent("힘든 정도(RPE) 2–3/10")
    expect(warmup).toHaveTextContent("20초 가속 달리기 4번 (전력질주 아님) · 사이 40초 걷기 · 마지막 뒤 1분 걷기")
    expect(within(reader).getByText(reading.phases.cooldown, { exact: false })).toBeVisible()
    expect(reader.querySelector(".training-instruction-cards")).toBeNull()
    await user.click(within(warmup).getByText("이 훈련의 이유"))
    expect(warmup).toHaveTextContent("기준: 체감 강도 기준 · 경기 기록 환산 아님")
    expect(reader).toHaveTextContent("통증·어지럼·자세 무너짐")
    expect(JSON.stringify(catalog)).toBe(original)
  })

  it("keeps easy navigation to one verified total, without changing the full workout or slot", async () => {
    const source = ALL_WORKOUT_CATALOG.find(entry => entry.id === "X-BASE-09")!
    const catalog = bindCatalogSession({ day: 1, slot: "AM", role: "EASY", plannedEnergyIntent: "BASE_INTENT",
      prescription: { kind: "RPE_TIME_RANGE", rpe: { minimum: 3, maximum: 4 }, durationMinutes: { minimum: 60, maximum: 60 } },
    }, source.id, {
      eventDistanceM: 10000, experience: source.experience[0] as WorkoutCalculationInputs["experience"], availableSeconds: null,
      confirmedRequirements: [], fiveK: null, segmentPaces: [],
    }, true)
    if (!catalog) throw Error("Expected the verified Split Easy fixture")
    const original = JSON.stringify(catalog)
    const user = userEvent.setup()
    render(<PlanSchedulePreview startDate="2026-08-17" sessions={[catalog]}
      presentation="prescription-calendar" detailsExpanded={false} sessionProgress={() => undefined} />)
    await user.click(screen.getByRole("radio", { name: "하루씩" }))
    const summary = screen.getByRole("group", { name: "8월 17일 월요일 오전 세션" })
    expect(within(summary).getAllByText("총 47분")).toHaveLength(1)
    expect(summary).toHaveTextContent(/오전.*중간에 걷는 조깅.*22, 23분.*사이 2분 걷기/u)
    expect(summary).not.toHaveTextContent(/RPE|예정/)
    // One session has one way in: its own board.
    expect(screen.queryByRole("button", { name: "8월 17일 월요일 전체 처방 보기" })).toBeNull()
    await user.click(within(summary).getByRole("button", { name: "8월 17일 월요일 오전 훈련 내용 보기" }))
    const reader = screen.getByRole("dialog", { name: "2026년 8월 17일 월요일" })
    expect(within(reader).getByRole("heading", { level: 3, name: "중간에 걷는 조깅 22, 23분" })).toBeVisible()
    expect(within(reader).getByRole("img", { name: "힘든 정도 목표 3~4" })).toBeVisible()
    await user.click(within(reader).getByText("메모로 보기"))
    expect(reader).toHaveTextContent(/22분.*2분 걷기.*23분/)
    expect(within(reader).getByRole("article", { name: "훈련 메모 미리보기" })).toHaveAttribute("data-view", "core")
    expect(within(reader).getByRole("button", { name: "훈련 표기", pressed: false })).toBeVisible()
    await user.click(within(reader).getByRole("button", { name: "자세히" }))
    expect(within(reader).getByRole("article", { name: "훈련 메모 미리보기" })).toHaveAttribute("data-view", "method")
    await user.click(within(reader).getByRole("button", { name: "훈련 표기" }))
    expect(within(reader).getByRole("article", { name: "훈련 메모 미리보기" })).toHaveTextContent("RPE 3–4")
    expect(within(reader).getByText("중간 걷기 조깅 · Split Easy")).toBeVisible()
    expect(JSON.stringify(catalog)).toBe(original)
  })

  it("keeps unresolved catalog time visible instead of shortening it to a valid-looking total", async () => {
    const source = ALL_WORKOUT_CATALOG.find(entry => entry.id === "X-BASE-09")!
    const catalog = bindCatalogSession({ day: 1, slot: "AM", role: "EASY", plannedEnergyIntent: "BASE_INTENT",
      prescription: { kind: "RPE_TIME_RANGE", rpe: { minimum: 3, maximum: 4 }, durationMinutes: { minimum: 60, maximum: 60 } },
    }, source.id, {
      eventDistanceM: 10000, experience: source.experience[0] as WorkoutCalculationInputs["experience"], availableSeconds: null,
      confirmedRequirements: [], fiveK: null, segmentPaces: [],
    }, true)
    if (!catalog || catalog.role !== "EASY" || catalog.prescription.kind !== "RPE_TIME_RANGE" || !catalog.prescription.catalogWorkout) throw Error("Expected EASY catalog binding")
    const invalid: PlanSession = { ...catalog, prescription: { ...catalog.prescription, catalogWorkout: {
      ...catalog.prescription.catalogWorkout, calculationFingerprint: "invalid-synthetic-fingerprint",
    } } }
    render(<PlanSchedulePreview startDate="2026-08-17" sessions={[invalid]}
      presentation="prescription-calendar" detailsExpanded={false} />)
    await userEvent.setup().click(screen.getByRole("radio", { name: "하루씩" }))
    const summary = screen.getByRole("group", { name: "8월 17일 월요일 오전 세션" })
    expect(summary).toHaveTextContent("시간 확인 필요")
    expect(summary).not.toHaveTextContent("전체 47분")
  })

  it("starts narrow viewports in list mode and leaves later view changes to the user", async () => {
    const originalMatchMedia = Object.getOwnPropertyDescriptor(window, "matchMedia")
    const matchMedia = vi.fn((query: string) => ({
      matches: query === "(max-width: 767px)", media: query,
      addEventListener: vi.fn(), removeEventListener: vi.fn(),
    }))
    Object.defineProperty(window, "matchMedia", { configurable: true, value: matchMedia })
    try {
      const user = userEvent.setup()
      render(<PlanSchedulePreview startDate="2026-08-17" frameLengthDays={7} sessions={sessions}
        presentation="prescription-calendar" detailsExpanded={false} />)

      expect(screen.getByRole("radio", { name: "하루씩" })).toHaveAttribute("aria-checked", "true")
      expect(screen.queryByRole("grid", { name: "2026년 8월 달력" })).not.toBeInTheDocument()
      matchMedia.mockImplementation((query: string) => ({
        matches: false, media: query, addEventListener: vi.fn(), removeEventListener: vi.fn(),
      }))
      expect(screen.getByRole("radio", { name: "하루씩" })).toHaveAttribute("aria-checked", "true")

      await user.click(screen.getByRole("radio", { name: "달력" }))
      expect(screen.getByRole("radio", { name: "달력" })).toHaveAttribute("aria-checked", "true")
      expect(screen.getByRole("grid", { name: "2026년 8월 달력" })).toBeVisible()
    } finally {
      if (originalMatchMedia) Object.defineProperty(window, "matchMedia", originalMatchMedia)
      else Reflect.deleteProperty(window, "matchMedia")
    }
  })

  it("shows validated catalog totals and formatted pace without mutating prescriptions", () => {
    const source = { ...(sessions[0]! as Extract<PlanSession, { readonly role: "QUALITY" }>), plannedEnergyIntent: "VO2_INTENT" as const }
    const inputs: WorkoutCalculationInputs = {
      eventDistanceM: 5000, experience: "EXPERIENCED", availableSeconds: null,
      confirmedRequirements: [], fiveK: null, segmentPaces: [],
    }
    const bound = bindCatalogSession(source, "X-VO2-08", inputs, true)
    expect(bound?.prescription.kind).toBe("RPE_TIME_RANGE")
    if (!bound || bound.prescription.kind !== "RPE_TIME_RANGE" || !bound.prescription.catalogWorkout) throw Error("binding failed")
    const calculation = resolveCatalogBinding(bound.prescription.catalogWorkout)
    expect(calculation?.totals.seconds).not.toBeNull()
    const total = calculation!.totals.seconds!
    const catalogLabel = `전체 ${formatTrainingSeconds(total.minimum)}${total.minimum === total.maximum ? "" : ` ~ ${formatTrainingSeconds(total.maximum)}`}`
    const catalogBefore = JSON.stringify(bound)
    const { rerender } = render(<PlanSchedulePreview startDate="2026-08-17" frameLengthDays={7} sessions={[bound]}
      presentation="prescription-calendar" detailsExpanded={false} />)
    const catalogDate = screen.getByRole("grid", { name: "2026년 8월 달력" })
      .querySelector<HTMLButtonElement>('button[data-date="2026-08-17"]')!
    expect(within(catalogDate).getByText(catalogLabel)).toBeVisible()
    expect(catalogDate).not.toHaveTextContent("힘든 정도")
    expect(JSON.stringify(bound)).toBe(catalogBefore)

    const pacePrescription = {
      kind: "PACE_TARGET", setCount: 1, repetitionsPerSet: 5, repetitionDistanceM: 1000,
      targetRepSeconds: 300, targetEventDistanceM: 5000, repetitionRecoverySeconds: 60,
      repetitionRecoveryMode: "JOG", setRecoverySeconds: null, setRecoveryMode: "NOT_APPLICABLE",
    }
    const paceSession = { day: 1, slot: "AM", role: "QUALITY", plannedEnergyIntent: "LT_INTENT",
      prescription: pacePrescription } as unknown as PlanSession
    const paceBefore = JSON.stringify(paceSession)
    rerender(<PlanSchedulePreview startDate="2026-08-17" frameLengthDays={7} sessions={[paceSession]}
      presentation="prescription-calendar" detailsExpanded={false} />)
    const paceDate = screen.getByRole("grid", { name: "2026년 8월 달력" })
      .querySelector<HTMLButtonElement>('button[data-date="2026-08-17"]')!
    expect(within(paceDate).getByText(`5 × 1km · 1km당 ${formatPaceSeconds(300)}`)).toBeVisible()
    expect(JSON.stringify(paceSession)).toBe(paceBefore)
  })

  it("keeps a returned journal slot open when StrictMode replays initialization", async () => {
    render(<StrictMode><PlanSchedulePreview startDate="2026-08-17" frameLengthDays={9}
      sessions={sessions} displayMode="swipe" detailsExpanded={false}
      focusSession={{ day: 1, slot: "PM" }} /></StrictMode>)
    await waitFor(() => expect(screen.getByRole("group", { name: /오후 세션 · 일지에서 돌아온 세션/u })).toBeVisible())
    expect(screen.getByRole("button", { name: "날짜별 카드 접기" })).toHaveAttribute("aria-expanded", "true")
  })
  it("opens an ended saved plan at its last calendar day even when it has no workout", () => {
    vi.useFakeTimers({ toFake: ["Date"] })
    vi.setSystemTime(new Date("2026-09-30T12:00:00+09:00"))
    render(<PlanSchedulePreview startDate="2026-08-17" frameLengthDays={9} sessions={sessions} displayMode="swipe" />)
    expect(screen.getByRole("button", { name: "다음 날짜" })).toBeDisabled()
    expect(screen.getByText("9/9")).toBeVisible()
    expect(document.querySelector('[data-date="2026-08-25"]')).toHaveAttribute("data-selected", "true")
  })
  it("keeps the actual date and AM/PM overview visible when instructions collapse", () => {
    const { rerender } = render(<PlanSchedulePreview startDate="2026-08-17" frameLengthDays={9}
      sessions={sessions} detailsExpanded={false} detailsId="schedule-details" />)
    expect(screen.getByLabelText("9일 훈련 일정")).toBeVisible()
    expect(screen.getByRole("button", { name: "2026년 8월 17일 월요일 · 오전 주요 훈련 LT · 오후 회복 운동" })).toBeVisible()
    expect(document.getElementById("schedule-details")).not.toBeVisible()
    expect(screen.queryByLabelText("힘든 정도 쉽게 보기")).not.toBeInTheDocument()
    rerender(<PlanSchedulePreview startDate="2026-08-17" frameLengthDays={9}
      sessions={sessions} detailsExpanded detailsId="schedule-details" />)
    expect(document.getElementById("schedule-details")).toBeVisible()
    expect(screen.getByRole("group", { name: "8월 17일 월요일 오후 세션" })).toBeVisible()
  })

  it("projects only days 1-7 from a full canonical session list", () => {
    const dayEightSession: PlanSession = {
      day: 8,
      slot: "AM",
      role: "EASY",
      plannedEnergyIntent: "BASE_INTENT",
      prescription: {
        kind: "RPE_TIME_RANGE",
        rpe: { minimum: 3, maximum: 4 },
        durationMinutes: { minimum: 30, maximum: 45 },
      },
    }

    render(
      <PlanSchedulePreview
        startDate="2026-08-17"
        frameLengthDays={7}
        sessions={[...sessions, dayEightSession]}
      />,
    )

    expect(screen.getByLabelText("7일 훈련 일정")).toBeVisible()
    expect(screen.getByRole("group", { name: /8월 23일 일요일/u })).toBeVisible()
    expect(screen.queryByRole("group", { name: /8월 24일 월요일/u })).not.toBeInTheDocument()
  })

  it("shows a chosen date as two separate same-day training slots", () => {
    render(<PlanSchedulePreview startDate="2026-08-17" sessions={sessions} />)

    const flow = screen.getByLabelText("9.5일 훈련 일정")
    expect(flow).toContainElement(screen.getByRole("button", {
      name: "2026년 8월 17일 월요일 · 오전 주요 훈련 LT · 오후 회복 운동",
    }))
    expect(screen.getByRole("button", {
      name: "2026년 8월 17일 월요일 · 오전 주요 훈련 LT · 오후 회복 운동",
    })).toHaveTextContent("오전주요오후회복")

    const restFlowDay = screen.getByRole("button", {
      name: /8월 18일.*훈련 없음/u,
    })
    expect(restFlowDay).toHaveTextContent("휴식")

    const firstDay = screen.getByRole("group", {
      name: "8월 17일 월요일 · 훈련 2개",
    })
    expect(firstDay).toHaveTextContent("오전")
    expect(firstDay).toHaveTextContent("오후")
    expect(screen.getByRole("group", { name: "8월 17일 월요일 오전 세션" })).toBeVisible()
    expect(screen.getByRole("group", { name: "8월 17일 월요일 오후 세션" })).toBeVisible()
    expect(firstDay).toHaveTextContent("지속 페이스")
    expect(firstDay).toHaveTextContent("회복 운동")

    expect(screen.getByRole("group", {
      name: "8월 18일 화요일 · 휴식",
    })).toHaveTextContent("휴식")
  })

  it("keeps morning and afternoon in one swipe card and orders morning first", async () => {
    vi.useFakeTimers({ toFake: ["Date"] })
    vi.setSystemTime(new Date("2026-08-17T12:00:00+09:00"))
    const user = userEvent.setup()
    render(
      <PlanSchedulePreview
        startDate="2026-08-17"
        sessions={[sessions[1]!, sessions[0]!, sessions[2]!]}
        displayMode="swipe"
        timelineHeading="날짜별 훈련"
      />,
    )

    const firstDay = screen.getByRole("group", {
      name: "8월 17일 월요일 · 훈련 2개",
    })
    const morning = screen.getByRole("group", { name: "8월 17일 월요일 오전 세션" })
    const afternoon = screen.getByRole("group", { name: "8월 17일 월요일 오후 세션" })

    expect(firstDay).toContainElement(morning)
    expect(firstDay).toContainElement(afternoon)
    expect(morning.compareDocumentPosition(afternoon) & Node.DOCUMENT_POSITION_FOLLOWING).not.toBe(0)
    expect(within(firstDay).queryByText("본운동")).not.toBeInTheDocument()

    await user.click(within(morning).getByRole("button", { name: "8월 17일 월요일 오전 훈련 내용 보기" }))
    const reader = screen.getByRole("dialog", { name: "2026년 8월 17일 월요일" })
    expect(within(reader).getByText("본운동")).toBeVisible()
    await user.click(within(reader).getByRole("button", { name: "달력으로 돌아가기" }))
    expect(screen.getByRole("button", { name: "이전 날짜" })).toBeDisabled()
    expect(screen.getByRole("button", { name: "다음 날짜" })).toBeEnabled()
    expect(screen.getByText("1/10")).toBeVisible()
  })

  it("returns a linked journal to its exact DAY and AM/PM session", () => {
    render(
      <PlanSchedulePreview
        startDate="2026-08-17"
        sessions={sessions}
        displayMode="swipe"
        focusSession={{ day: 1, slot: "PM" }}
      />,
    )

    expect(screen.getByRole("group", {
      name: "8월 17일 월요일 오후 세션 · 일지에서 돌아온 세션",
    })).toHaveAttribute("data-returned-session", "true")
    expect(screen.getByText("1/10")).toBeVisible()
  })

  it("presents notation, plain execution, and optional RPE detail in order", async () => {
    const user = userEvent.setup()
    render(<PlanSchedulePreview startDate="2026-08-17" sessions={sessions.slice(0, 1)} />)

    const session = screen.getByRole("group", { name: "8월 17일 월요일 오전 세션" })
    expect(session).toHaveTextContent("전체 25–40min @ RPE 5–6")
    expect(within(session).queryByText("본운동")).not.toBeInTheDocument()
    await user.click(within(session).getByRole("button", { name: "8월 17일 월요일 오전 훈련 내용 보기" }))
    const reader = screen.getByRole("dialog", { name: "2026년 8월 17일 월요일" })
    expect(reader).toHaveTextContent("본운동")
    expect(reader).toHaveTextContent(/숨은 차지만.*짧은 문장이 가능/u)
    await user.click(within(reader).getByRole("button", { name: "달력으로 돌아가기" }))

    const rpeHelp = screen.getByRole("button", { name: "운동 자각도 RPE 설명 보기" })
    await user.click(rpeHelp)
    expect(screen.getByText(/내 몸의 느낌으로 매기는 1~10점/u)).toBeVisible()
    expect(screen.getByRole("link", { name: "왜 이런 이름인가요?" })).toHaveAttribute(
      "href",
      "?terms=1&term=rpe",
    )
  })

  it("opens beginner explanations from the legend and the dated session badge", async () => {
    const user = userEvent.setup()
    render(<PlanSchedulePreview startDate="2026-08-17" sessions={sessions} />)

    await user.click(screen.getByText("약어"))
    await user.click(screen.getByRole("button", { name: "주요 훈련 MAIN 일정표 구분 설명 보기" }))
    expect(screen.getByText(/준비 목표를 가장 직접적으로 다루는 훈련/u)).toBeVisible()

    await user.click(screen.getByRole("button", { name: "주요 훈련 MAIN, 지속 페이스 LT 훈련 설명 보기" }))
    expect(screen.getByText(/조금 힘든 느낌을 비교적 일정하게 유지/u)).toBeVisible()

    await user.click(screen.getByRole("button", { name: "회복 운동 REC 일정표 구분 설명 보기" }))
    expect(screen.getByText(/빠른 걷기.*아주 가벼운 조깅.*느린 자전거/u)).toBeVisible()
  })

  it("marks only today's date while the frame is being followed", () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date("2026-08-17T12:00:00"))
    render(<PlanSchedulePreview startDate="2026-08-17" sessions={sessions} />)

    const today = screen.getByRole("button", {
      name: "2026년 8월 17일 월요일 · 오전 주요 훈련 LT · 오후 회복 운동",
    })
    expect(today).toHaveAttribute("aria-current", "date")
    expect(screen.getByRole("button", {
      name: "2026년 8월 24일 월요일 · 예정 훈련 없음",
    })).not.toHaveAttribute("aria-current")
  })

  it("opens collapsed AM/PM details from a date without changing the plan", async () => {
    const user = userEvent.setup()
    const original = JSON.stringify(sessions)
    render(<PlanSchedulePreview startDate="2026-08-17" sessions={sessions} detailsExpanded={false} />)
    await user.click(screen.getByRole("button", { name: /2026년 8월 17일 월요일 · 오전/u }))
    const reader = screen.getByRole("dialog", { name: "2026년 8월 17일 월요일" })
    expect(within(reader).getByRole("group", { name: "8월 17일 월요일 오전 세션" })).toBeVisible()
    expect(within(reader).getByRole("group", { name: "8월 17일 월요일 오후 세션" })).toBeVisible()
    expect(JSON.stringify(sessions)).toBe(original)
    await user.click(within(reader).getByRole("button", { name: "달력으로 돌아가기" }))
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
  })

  it("opens a session in a large reader and preserves the exact journal action and next-date limits", async () => {
    const user = userEvent.setup()
    const write = vi.fn()
    const original = JSON.stringify(sessions)
    render(<PlanSchedulePreview startDate="2026-08-17" sessions={sessions} frameLengthDays={7}
      readerNotice={<p role="status">몸 상태를 먼저 확인해 주세요</p>}
      renderSessionAction={session => <button onClick={() => write(session)}>일지 쓰기 {session.slot}</button>}
      renderSessionFooter={() => <span>명시적으로 진행 선택</span>} />)
    const opener = screen.getByRole("button", { name: "8월 17일 월요일 오후 훈련 내용 보기" })
    await user.click(opener)
    const reader = screen.getByRole("dialog")
    expect(within(reader).getByRole("status")).toHaveTextContent("몸 상태를 먼저 확인해 주세요")
    expect(within(reader).getByRole("button", { name: "크게 보기 이전 날짜" })).toBeEnabled()
    const afternoon = within(reader).getByRole("group", { name: "8월 17일 월요일 오후 세션" })
    expect(within(afternoon).getByText("일지·진행 기록").closest("details")).not.toHaveAttribute("open")
    expect(within(afternoon).getByRole("button", { name: "일지 쓰기 PM" }).closest("details")).toBeNull()
    await user.click(within(reader).getByRole("button", { name: "일지 쓰기 PM" }))
    expect(write).toHaveBeenCalledExactlyOnceWith(sessions[1])
    expect(JSON.stringify(sessions)).toBe(original)
    await user.click(within(reader).getByRole("button", { name: "크게 보기 다음 날짜" }))
    expect(screen.getByRole("dialog")).toHaveAccessibleName("2026년 8월 18일 화요일")
    expect(within(reader).queryByRole("button", { name: "일지 쓰기 PM" })).toBeNull()
    await user.click(within(reader).getByRole("button", { name: "달력으로 돌아가기" }))
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
    expect(opener).toHaveFocus()
  })

  it("shows no scheduled event, not a rest prescription, when today is outside the plan", async () => {
    const user = userEvent.setup()
    render(<PlanSchedulePreview startDate="2025-08-17" sessions={sessions} />)
    await user.click(screen.getByRole("button", { name: "오늘" }))
    expect(screen.getByRole("status")).toHaveTextContent("이 계획의 일정이 없어요")
    expect(screen.queryByRole("group", { name: "8월 17일 일요일 오전 세션" })).toBeNull()
  })

  it("opens the requested slot's progress controls without saving or changing prescription", () => {
    const write = vi.fn()
    render(<PlanSchedulePreview startDate="2026-08-17" sessions={sessions}
      readerRequest={{ day: 1, slot: "PM", sequence: 1, section: "records" }}
      renderSessionFooter={session => <button onClick={() => write(session)}>진행 기록 {session.slot}</button>} />)
    const reader = screen.getByRole("dialog")
    expect(within(reader).getByRole("button", { name: "진행 기록 PM" })).toBeVisible()
    expect(within(reader).getByText("진행 기록 AM")).not.toBeVisible()
    expect(within(reader).getByText("진행 기록 PM").closest("details")).toHaveAttribute("open")
    expect(within(reader).getByRole("button", { name: "오후" })).toHaveAttribute("aria-current", "location")
    expect(write).not.toHaveBeenCalled()
  })

  it("projects explicit outcomes only and offers a way back from months outside the plan", async () => {
    const user = userEvent.setup()
    render(<PlanSchedulePreview startDate="2026-08-17" sessions={sessions}
      sessionProgress={session => session.day === 1 && session.slot === "AM" ? "RESTED" : undefined} />)
    const day = screen.getByRole("button", { name: /2026년 8월 17일 월요일 · 오전/ })
    expect(day).toHaveAccessibleName(/오전 주요 훈련 LT · 휴식 · 오후 회복 운동/)
    expect(day).not.toHaveAccessibleName(/완료/)
    await user.click(screen.getByRole("button", { name: "다음 달" }))
    await user.click(screen.getByRole("button", { name: /2026년 9월 15일/ }))
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "달력으로 돌아가기" }))
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
    expect(screen.getByRole("status")).toHaveTextContent("이 계획의 일정이 없어요")
    await user.click(screen.getByRole("button", { name: "계획 시작일로" }))
    expect(screen.getByRole("grid", { name: "2026년 8월 달력" })).toBeVisible()
    expect(screen.getByRole("button", { name: /2026년 8월 17일 월요일 · 오전/ })).toHaveAttribute("data-selected", "true")
    expect(screen.queryByText(/에는 이 계획의 일정이 없어요/)).toBeNull()
    expect(screen.queryByRole("dialog")).toBeNull()
  })

  it("does not reopen a dismissed reader when the same plan data refreshes", async () => {
    const request = { day: 1, slot: "PM", sequence: 1, section: "records" } as const
    const { rerender } = render(<PlanSchedulePreview startDate="2026-08-17" sessions={sessions} readerRequest={request} />)
    await userEvent.setup().click(within(screen.getByRole("dialog")).getByRole("button", { name: "달력으로 돌아가기" }))
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
    rerender(<PlanSchedulePreview startDate="2026-08-17" sessions={[...sessions]} readerRequest={request} />)
    expect(screen.queryByRole("dialog")).toBeNull()
    rerender(<PlanSchedulePreview startDate="2026-08-17" sessions={sessions} readerRequest={{ ...request, sequence: 2 }} />)
    expect(screen.getByRole("dialog")).toBeVisible()
  })
})
