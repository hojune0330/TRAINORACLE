import { cleanup, fireEvent, render, screen, within } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"
import type { InstantPlanActionState, InstantPlanRecommendation } from "../../domain/instant-plan-contract"
import { InstantPlanRecommendationView } from "./InstantPlanRecommendationView"

afterEach(cleanup)

// Display-only synthetic values, not an approved training recipe.
const recommendation: InstantPlanRecommendation = {
  id: "personal-candidate-1",
  title: "표시 시험 프로그램",
  reason: "선택한 기록과 일정으로 준비한 후보예요.",
  periodLabel: "2026-09-21 ~ 2026-09-29 · 9일",
  sessionCount: 2,
  durationLabel: "보통 35분 · 가장 긴 훈련 50분",
  firstSessionLabel: "2026-09-21 오전 · 준비 훈련",
  source: { kind: "GENERAL" },
  days: [
    { date: "2026-09-21", dayLabel: "1일차", sessions: [
      { id: "s-am", slotLabel: "오전", title: "준비 훈련", role: "BASE" },
      { id: "s-pm", slotLabel: "오후", title: "주요 반복 훈련", role: "MAIN" },
    ] },
    { date: "2026-09-22", dayLabel: "2일차", sessions: [
      { id: "s-rest", slotLabel: "하루", title: "계획된 휴식", role: "OFF" },
    ] },
  ],
}

describe("InstantPlanRecommendationView", () => {
  it("keeps the calendar and changes behind one line, and never starts by opening it", () => {
    const onStart = vi.fn()
    const onMoreToggle = vi.fn()
    const props = { recommendation, onStart, onMoreToggle, showSupportingDetails: false, actionState: { kind: "READY" } as const,
      choices: <button type="button">하루 훈련 시간 정하기</button>,
      afterStart: <button type="button">다른 계획 보기</button> }
    const { rerender } = render(<InstantPlanRecommendationView {...props} moreOpen={false} />)
    const more = screen.getByText("일정 보고 바꾸기")
    expect(screen.getByRole("button", { name: "이 일정으로 시작" })).toAppearBefore(more)
    expect(screen.getByRole("region", { name: "이번 일정" })).not.toBeVisible()
    expect(screen.getByText("다른 계획 보기")).not.toBeVisible()
    fireEvent.click(more)
    expect(onStart).not.toHaveBeenCalled()
    rerender(<InstantPlanRecommendationView {...props} moreOpen />)
    expect(screen.getByRole("region", { name: "이번 일정" })).toBeVisible()
    expect(screen.getByRole("region", { name: "이번 일정" })).toAppearBefore(screen.getByText("하루 훈련 시간 정하기"))
    expect(screen.getByText("하루 훈련 시간 정하기")).toAppearBefore(screen.getByText("다른 계획 보기"))
    expect(screen.getByRole("button", { name: "다른 계획 보기" })).toBeVisible()
  })

  it("puts the first workout and required execution summary before the full calendar", () => {
    render(<InstantPlanRecommendationView recommendation={recommendation} actionState={{ kind: "READY" }}
      onStart={vi.fn()} beforeStart={<p>합성 훈련의 총 시간 35분</p>} />)
    const schedule = screen.getByRole("region", { name: "이번 일정" })
    expect(screen.getByText(recommendation.firstSessionLabel).compareDocumentPosition(schedule))
      .toBe(Node.DOCUMENT_POSITION_FOLLOWING)
    expect(screen.getByText("합성 훈련의 총 시간 35분").compareDocumentPosition(schedule))
      .toBe(Node.DOCUMENT_POSITION_FOLLOWING)
    expect(within(schedule).getByRole("button", { name: /2026년 9월 21일 월요일/ })).toBeVisible()
  })

  it("uses the selected prescription calendar once and keeps the generic fallback for other callers", () => {
    const { rerender } = render(<InstantPlanRecommendationView recommendation={recommendation}
      actionState={{ kind: "READY" }} onStart={vi.fn()}
      calendar={<p>선택한 처방의 실제 달력</p>} />)
    const schedule = screen.getByRole("region", { name: "이번 일정" })
    expect(within(schedule).getAllByText("선택한 처방의 실제 달력")).toHaveLength(1)
    expect(within(schedule).queryByRole("button", { name: /2026년 9월 21일 월요일/ })).not.toBeInTheDocument()
    rerender(<InstantPlanRecommendationView recommendation={recommendation}
      actionState={{ kind: "READY" }} onStart={vi.fn()} />)
    expect(within(schedule).queryByText("선택한 처방의 실제 달력")).not.toBeInTheDocument()
    expect(within(schedule).getByRole("button", { name: /2026년 9월 21일 월요일/ })).toBeVisible()
  })

  it("offers one explicit start after required facts but before a long prescription calendar", () => {
    const onStart = vi.fn()
    render(<InstantPlanRecommendationView recommendation={recommendation}
      actionState={{ kind: "READY" }} onStart={onStart}
      beforeStart={<p>합성 시간·적용 기준</p>}
      calendar={<p>전체 날짜별 처방 목록</p>} />)
    const action = screen.getByRole("button", { name: "이 일정으로 시작" })
    expect(screen.getAllByRole("button", { name: "이 일정으로 시작" })).toHaveLength(1)
    expect(screen.getByText("합성 시간·적용 기준").compareDocumentPosition(action))
      .toBe(Node.DOCUMENT_POSITION_FOLLOWING)
    expect(action.compareDocumentPosition(screen.getByRole("region", { name: "이번 일정" })))
      .toBe(Node.DOCUMENT_POSITION_FOLLOWING)
    expect(onStart).not.toHaveBeenCalled()
    fireEvent.click(action)
    expect(onStart).toHaveBeenCalledExactlyOnceWith(recommendation.id)
  })

  it("shows the exact prescription in a day reader and the optional full contents", () => {
    const notation = "2 sets x (10 x 400m) · r60s · R3min"
    const days = recommendation.days.map(day => ({ ...day,
      sessions: day.sessions.map(session => ({ ...session, notation })) }))
    render(<InstantPlanRecommendationView recommendation={{ ...recommendation, days }} actionState={{ kind: "READY" }} onStart={vi.fn()} />)
    fireEvent.click(screen.getByRole("button", { name: /2026년 9월 21일 월요일/ }))
    expect(screen.getAllByText(notation).some(node => node.closest("dialog"))).toBe(true)
    fireEvent.click(screen.getByText("전체 훈련 내용"))
    expect(screen.getAllByText(notation).filter(node => node.closest("details[open]")).length).toBeGreaterThan(0)
  })
  it("shows incomplete prescription coverage before the start action", () => {
    const guidanceNotice = "주요 훈련 2회는 시간·체감 강도 안내예요. 반복·회복 구성은 아직 정하지 않았어요."
    render(<InstantPlanRecommendationView recommendation={{ ...recommendation, guidanceNotice }} actionState={{ kind: "READY" }} onStart={vi.fn()} />)
    const notice = screen.getByRole("note")
    expect(notice).toBeVisible()
    expect(screen.getByText("이 시간 내내 강하게 뛰지 마세요.")).toBeVisible()
    expect(screen.getByText(guidanceNotice)).not.toBeVisible()
    expect(notice.compareDocumentPosition(screen.getByRole("button", { name: "이 일정으로 시작" })))
      .toBe(Node.DOCUMENT_POSITION_FOLLOWING)
    fireEvent.click(screen.getByRole("button", { name: "반복·휴식이 아직 없어요" }))
    expect(screen.getByText(guidanceNotice)).toBeVisible()
  })
  it("shows the commitment and compact dated AM/PM roles before one explicit start", () => {
    const onStart = vi.fn()
    render(<InstantPlanRecommendationView recommendation={recommendation} actionState={{ kind: "READY" }} onStart={onStart} />)
    expect(screen.getByRole("heading", { level: 2 })).toHaveTextContent(recommendation.title)
    expect(screen.getByRole("heading", { level: 2 })).toHaveClass("app-heading--screen", "app-heading--accent")
    expect(screen.getByText(recommendation.periodLabel)).toBeVisible()
    expect(screen.getAllByText("2회").some(node => !node.closest("details"))).toBe(true)
    expect(screen.getByText(recommendation.durationLabel)).not.toBeVisible()
    fireEvent.click(screen.getByText("전체 훈련 시간·목표"))
    expect(screen.getByText(recommendation.durationLabel)).toBeVisible()
    expect(screen.getByText(recommendation.firstSessionLabel)).toBeVisible()
    const schedule = screen.getByRole("region", { name: "이번 일정" })
    expect(screen.getByRole("button", { name: "이 일정으로 시작" }).compareDocumentPosition(schedule))
      .toBe(Node.DOCUMENT_POSITION_FOLLOWING)
    expect(within(schedule).getByRole("button", { name: /2026년 9월 21일 월요일/ })).toBeVisible()
    expect(within(schedule).getByRole("button", { name: /2026년 9월 22일 화요일/ })).toBeVisible()
    expect(within(schedule).getByText("오전")).toBeVisible()
    expect(within(schedule).getByText("오후")).toBeVisible()
    const trainingDay = within(schedule).getByRole("button", { name: /2026년 9월 21일 월요일/ })
    expect(within(trainingDay).getByText("주요")).toBeVisible()
    expect(within(trainingDay).getByText("기본")).toBeVisible()
    expect(within(within(schedule).getByRole("button", { name: /2026년 9월 22일 화요일/ })).getByText("휴식")).toBeVisible()
    expect(within(schedule).queryByText(/주요 반복 훈련|계획된 휴식/)).not.toBeInTheDocument()
    expect(onStart).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole("button", { name: "이 일정으로 시작" }))
    expect(onStart).toHaveBeenCalledExactlyOnceWith("personal-candidate-1")
  })

  it("keeps nine days compact while full session titles and the reason remain accessible on demand", () => {
    const days: InstantPlanRecommendation["days"] = Array.from({ length: 9 }, (_, index) => ({
      date: `2026-09-${21 + index}`,
      dayLabel: `${index + 1}일차`,
      sessions: [{ id: `session-${index}`, slotLabel: "오전", role: "BASE" as const, title: `긴 훈련 제목 ${index + 1}: 준비와 상세 반복 안내` }],
    }))
    render(<InstantPlanRecommendationView recommendation={{ ...recommendation, days }} actionState={{ kind: "READY" }} onStart={vi.fn()} />)
    const schedule = screen.getByRole("region", { name: "이번 일정" })
    const trainingDays = within(schedule).getAllByRole("button", { name: /오전 기초 지구력/ })
    expect(trainingDays).toHaveLength(9)
    for (const day of trainingDays) expect(within(day).getByText("기본")).toBeVisible()
    expect(within(schedule).getByRole("button", { name: /2026년 9월 29일 화요일/ })).toBeVisible()
    expect(within(schedule).queryByText(/긴 훈련 제목/)).not.toBeInTheDocument()
    const titles = screen.getAllByText(/긴 훈련 제목/)
    expect(titles).toHaveLength(9)
    for (const title of titles) expect(title).not.toBeVisible()
    const summary = screen.getByText("전체 훈련 내용")
    expect(summary.closest("details")).not.toHaveAttribute("open")
    expect(screen.getByRole("button", { name: "이 일정으로 시작" })).toBeVisible()
    fireEvent.click(summary)
    for (const title of titles) expect(title).toBeVisible()
    expect(screen.getByText(recommendation.reason)).not.toBeVisible()
    fireEvent.click(screen.getByText("추천 이유"))
    expect(screen.getByText(recommendation.reason)).toBeVisible()
  })

  it("keeps current evidence, goal, and actual program purpose separately labelled", () => {
    render(<InstantPlanRecommendationView
      recommendation={recommendation} actionState={{ kind: "READY" }} onStart={vi.fn()}
      anchorLabel="5km 25:00 · 2026-09-10" goalLabel="5km 22:00" programPurposeLabel="검토된 시작 단계"
    />)
    expect(screen.getByText("기준 기록").nextElementSibling).toHaveTextContent("5km 25:00 · 2026-09-10")
    fireEvent.click(screen.getByText("전체 훈련 시간·목표"))
    expect(screen.getByText("내 목표").nextElementSibling).toHaveTextContent("5km 22:00")
    expect(screen.getByText("이 계획의 목적").nextElementSibling).toHaveTextContent("검토된 시작 단계")
    expect(screen.getByText(/목표 기록은 현재 능력/)).toBeVisible()
  })

  it("does not invent a current record for a goal-only result", () => {
    render(<InstantPlanRecommendationView recommendation={recommendation} actionState={{ kind: "READY" }} onStart={vi.fn()} goalLabel="5km 22:00" />)
    expect(screen.queryByText("기준 기록")).not.toBeInTheDocument()
    expect(screen.getByText("내 목표").nextElementSibling).toHaveTextContent("5km 22:00")
  })

  it("preserves creator identity but starts the personal candidate, not its source ID", () => {
    const onStart = vi.fn()
    render(<InstantPlanRecommendationView recommendation={{ ...recommendation,
      source: { kind: "CREATOR", programId: "creator-original", version: "1.0" },
      creatorLabel: "시험 제작자의 프로그램 · 같은 구성, 개인 페이스",
    }} actionState={{ kind: "READY" }} onStart={onStart} />)
    expect(screen.getByText("시험 제작자의 프로그램 · 같은 구성, 개인 페이스")).toBeVisible()
    fireEvent.click(screen.getByRole("button", { name: "이 일정으로 시작" }))
    expect(onStart).toHaveBeenCalledExactlyOnceWith(recommendation.id)
  })

  it.each<InstantPlanActionState>([
    { kind: "SAVING" },
    { kind: "PENDING", message: "계정 저장 확인을 기다리고 있어요." },
    { kind: "FAILED", message: "저장하지 못했어요. 다시 시도해 주세요." },
    { kind: "BLOCKED", message: "계획의 적용 조건을 다시 확인해 주세요." },
  ])("keeps the result and prevents start during $kind", actionState => {
    const onStart = vi.fn()
    const onRetry = vi.fn()
    render(<InstantPlanRecommendationView recommendation={recommendation} actionState={actionState} onStart={onStart} onRetry={onRetry} />)
    const start = screen.getByRole("button", { name: actionState.kind === "SAVING" ? "저장 중" : "이 일정으로 시작" })
    expect(start).toBeDisabled()
    fireEvent.click(start)
    expect(onStart).not.toHaveBeenCalled()
    expect(screen.getByText(recommendation.periodLabel)).toBeVisible()
    expect(within(screen.getByRole("button", { name: /2026년 9월 21일 월요일/ })).getByText("주요")).toBeVisible()
    expect(screen.getByText(/주요 반복 훈련/)).not.toBeVisible()
    const status = screen.getByRole(actionState.kind === "FAILED" || actionState.kind === "BLOCKED" ? "alert" : "status")
    expect(status).toBeVisible()
    if ("message" in actionState) expect(status).toHaveTextContent(actionState.message)
    expect(screen.queryByText(/시작됐어요|저장 완료/)).not.toBeInTheDocument()
    if (actionState.kind === "FAILED") {
      const recovery = screen.getByRole("region", { name: "계획 저장 상태" })
      expect(within(recovery).getByRole("alert")).toHaveTextContent(actionState.message)
      fireEvent.click(within(recovery).getByRole("button", { name: "저장 다시 시도" }))
      expect(onRetry).toHaveBeenCalledTimes(1)
    } else {
      expect(screen.queryByRole("button", { name: "저장 다시 시도" })).not.toBeInTheDocument()
    }
  })

  it("offers optional controls only when their existing handlers are available", () => {
    const onEditSchedule = vi.fn()
    const onShowAlternatives = vi.fn()
    const { rerender } = render(<InstantPlanRecommendationView recommendation={recommendation} actionState={{ kind: "READY" }} onStart={vi.fn()} />)
    expect(screen.queryByRole("button", { name: "시작일·훈련일 바꾸기" })).not.toBeInTheDocument()
    expect(screen.queryByRole("button", { name: "다른 계획 보기" })).not.toBeInTheDocument()
    rerender(<InstantPlanRecommendationView recommendation={recommendation} actionState={{ kind: "READY" }} onStart={vi.fn()}
      onEditSchedule={onEditSchedule} onShowAlternatives={onShowAlternatives} />)
    expect(screen.getByRole("button", { name: "다른 계획 보기" })).not.toBeVisible()
    fireEvent.click(screen.getByText("일정·훈련 바꾸기"))
    fireEvent.click(screen.getByRole("button", { name: "시작일·훈련일 바꾸기" }))
    fireEvent.click(screen.getByRole("button", { name: "다른 계획 보기" }))
    expect(onEditSchedule).toHaveBeenCalledTimes(1)
    expect(onShowAlternatives).toHaveBeenCalledTimes(1)
    rerender(<InstantPlanRecommendationView recommendation={recommendation} actionState={{ kind: "PENDING", message: "확인 중" }} onStart={vi.fn()}
      onEditSchedule={onEditSchedule} onShowAlternatives={onShowAlternatives} />)
    expect(screen.getByRole("button", { name: "시작일·훈련일 바꾸기" })).toBeDisabled()
    expect(screen.getByRole("button", { name: "다른 계획 보기" })).toBeDisabled()
  })

  it("keeps editing separate from supporting explanations and preserves the pending-save guard", () => {
    const onEditWorkout = vi.fn()
    const onStart = vi.fn()
    const { rerender } = render(<InstantPlanRecommendationView recommendation={recommendation}
      actionState={{ kind: "READY" }} onStart={onStart} onEditWorkout={onEditWorkout} showSupportingDetails={false} />)
    const edit = screen.getByRole("button", { name: "훈련 조절" })
    expect(edit).toBeVisible()
    expect(edit.closest("details")).toBeNull()
    expect(screen.queryByText("추천 이유")).not.toBeInTheDocument()
    expect(onEditWorkout).not.toHaveBeenCalled()
    fireEvent.click(edit)
    expect(onEditWorkout).toHaveBeenCalledTimes(1)
    expect(onStart).not.toHaveBeenCalled()
    rerender(<InstantPlanRecommendationView recommendation={recommendation}
      actionState={{ kind: "PENDING", message: "저장 확인 중" }} onStart={onStart} onEditWorkout={onEditWorkout} showSupportingDetails={false} />)
    expect(screen.getByRole("button", { name: "훈련 조절" })).toBeDisabled()
    fireEvent.click(screen.getByRole("button", { name: "훈련 조절" }))
    expect(onEditWorkout).toHaveBeenCalledTimes(1)
    expect(screen.getByRole("status")).toHaveTextContent("저장 확인 중")
  })

  it("does not label a missing session projection as a prescribed rest day", () => {
    render(<InstantPlanRecommendationView recommendation={{ ...recommendation, days: [
      { date: "2026-09-21", dayLabel: "1일차", sessions: [] },
    ] }} actionState={{ kind: "BLOCKED", message: "일정을 확인해 주세요." }} onStart={vi.fn()} />)
    expect(screen.getByText("등록된 훈련 없음")).toBeVisible()
    expect(within(screen.getByRole("button", { name: /2026년 9월 21일 월요일/ })).queryByText("휴식")).not.toBeInTheDocument()
  })
})
