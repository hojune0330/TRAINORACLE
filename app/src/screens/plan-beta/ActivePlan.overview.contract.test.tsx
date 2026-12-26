import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, describe, expect, it, vi } from "vitest"
import type { PlanSession } from "@impl/plan-generator/types"
import { stateFixture } from "../../domain/plan-beta-store.test-fixture"
import { ActivePlan } from "./ActivePlan"

afterEach(cleanup)
afterEach(() => vi.useRealTimers())

const callbacks = {
  onProgress: vi.fn(),
  onNextFrame: vi.fn(),
  onActivateNextFrame: vi.fn(),
  onCheckDetailedExecution: vi.fn(),
}

function overviewState() {
  const state = stateFixture()
  if (state.version !== 3) throw new Error("Expected a version 3 fixture")
  const qualitySession: PlanSession = {
    day: 3,
    slot: "AM",
    role: "QUALITY",
    plannedEnergyIntent: "LT_INTENT",
    prescription: {
      kind: "RPE_TIME_RANGE",
      rpe: { minimum: 6, maximum: 7 },
      durationMinutes: { minimum: 30, maximum: 40 },
    },
  }
  const easySession: PlanSession = {
    day: 3,
    slot: "PM",
    role: "EASY",
    plannedEnergyIntent: "RECOVERY_INTENT",
    prescription: {
      kind: "RPE_TIME_RANGE",
      rpe: { minimum: 1, maximum: 2 },
      durationMinutes: { minimum: 15, maximum: 20 },
    },
  }
  return {
    ...state,
    intake: {
      ...state.intake,
      startDate: "2026-08-27",
      secondSessionMode: "RECOVERY_PM_ALLOWED" as const,
    },
    activePlan: {
      ...state.activePlan,
      sessions: [qualitySession, easySession],
    },
  }
}

describe("active plan first-view overview", () => {
  it("shows exact same-day prescription amounts in the calendar and keeps notes secondary in list view", async () => {
    vi.useFakeTimers({ toFake: ["Date"] })
    vi.setSystemTime(new Date("2026-08-27T00:00:00.000Z"))
    const state = overviewState()
    const original = JSON.stringify(state)
    render(<ActivePlan state={state} {...callbacks} />)
    await userEvent.setup().click(screen.getByRole("radio", { name: "달력" }))

    expect(screen.getByRole("heading", { level: 1, name: "9일 훈련 계획" })).toBeVisible()
    const period = screen.getByText("8월 27일(목) - 9월 4일(금)")
    expect(period).not.toBeVisible()
    await userEvent.setup().click(screen.getByRole("button", { name: "더보기" }))
    await userEvent.setup().click(screen.getByText("유의사항"))
    expect(period).toBeVisible()
    await userEvent.setup().click(screen.getByText("유의사항"))
    expect(screen.getByText("훈련 구성·시간")).not.toBeVisible()
    await userEvent.setup().click(screen.getByRole("button", { name: "페이스·훈련 구성" }))
    const buildSummary = screen.getByRole("list", { name: "계획 구성 요약" })
    const summaryItems = within(buildSummary).getAllByRole("listitem")
    expect(summaryItems[0]).toHaveTextContent("5000m")
    expect(summaryItems).toHaveLength(3)
    expect(summaryItems[1]).toHaveTextContent("지속 페이스 훈련")
    expect(summaryItems[2]).toHaveTextContent("하루 2회 운동하는 날 1일")
    expect(within(buildSummary).getByRole("button", { name: "지속 페이스 LT 설명 보기" })).toBeVisible()

    const flow = screen.getByLabelText("9일 훈련 일정")
    const information = screen.getByText("유의사항").closest("details")
    const trainingDate = flow.querySelector<HTMLButtonElement>('button[data-date="2026-08-29"]')
    expect(trainingDate).not.toBeNull()
    expect(within(trainingDate!).getByText("템포 훈련")).toBeVisible()
    expect(within(trainingDate!).getByText("전체 30–40분 · 힘든 정도 6–7/10")).toBeVisible()
    expect(within(trainingDate!).getByText("회복 운동")).toBeVisible()
    expect(within(trainingDate!).getByText("전체 15–20분 · 힘든 정도 1–2/10")).toBeVisible()
    expect(screen.queryByRole("list", { name: "날짜별 계획 미리보기" })).toBeNull()
    await userEvent.setup().click(screen.getByRole("radio", { name: "하루씩" }))
    await userEvent.setup().click(screen.getByRole("button", { name: "8월 29일 토요일 선택" }))
    const timeline = screen.getByRole("list", { name: "날짜별 계획 미리보기" })
    const trainingDay = screen.getByRole("group", {
      name: "8월 29일 토요일 · 훈련 2개",
    })

    expect(trainingDay).toHaveTextContent(/오전.*템포 훈련.*오후.*회복 운동/u)
    expect(within(trainingDay).queryByRole("button", { name: /훈련 설명 보기/u })).not.toBeInTheDocument()
    expect(trainingDay).toHaveTextContent("전체 30–40분 · 힘든 정도 6–7/10")
    // An easy run is one block, so it is drawn with its span and effort.
    expect(trainingDay).toHaveTextContent(/15~20분.*힘든 정도 1~2/u)
    expect(flow.compareDocumentPosition(timeline) & Node.DOCUMENT_POSITION_FOLLOWING).not.toBe(0)
    expect(timeline.compareDocumentPosition(information as Node) & Node.DOCUMENT_POSITION_FOLLOWING).not.toBe(0)
    expect(information).not.toHaveAttribute("open")
    expect(screen.getByText("산책처럼 편해요")).not.toBeVisible()
    expect(within(trainingDay).queryByText("본운동")).not.toBeInTheDocument()
    await userEvent.setup().click(within(trainingDay).getByRole("button", { name: "8월 29일 토요일 전체 처방 보기" }))
    const reader = screen.getByRole("dialog")
    const readerInstruction = within(reader).getByText("본운동")
    expect(readerInstruction).toBeVisible()
    expect(readerInstruction.closest("details")).toBeNull()
    expect(JSON.stringify(state)).toBe(original)
  })

  it("shows a one-shot creation confirmation and removes it automatically", () => {
    vi.useFakeTimers()
    render(
      <ActivePlan
        state={overviewState()}
        showCreatedCelebration
        {...callbacks}
      />,
    )

    expect(screen.getByText("훈련 계획이 완성됐어요")).toBeVisible()
    act(() => vi.advanceTimersByTime(3_000))
    expect(screen.queryByText("훈련 계획이 완성됐어요")).not.toBeInTheDocument()
  })

  it("consumes the creation signal while keeping its visible toast on the original timer", () => {
    vi.useFakeTimers()
    const onCreatedCelebrationConsumed = vi.fn()
    const state = overviewState()
    const view = render(<ActivePlan state={state} showCreatedCelebration
      onCreatedCelebrationConsumed={onCreatedCelebrationConsumed} {...callbacks} />)

    expect(screen.getByText("훈련 계획이 완성됐어요")).toBeVisible()
    expect(onCreatedCelebrationConsumed).toHaveBeenCalledOnce()
    view.rerender(<ActivePlan state={state} showCreatedCelebration={false}
      onCreatedCelebrationConsumed={onCreatedCelebrationConsumed} {...callbacks} />)

    expect(screen.getByText("훈련 계획이 완성됐어요")).toBeVisible()
    act(() => vi.advanceTimersByTime(2_999))
    expect(screen.getByText("훈련 계획이 완성됐어요")).toBeVisible()
    act(() => vi.advanceTimersByTime(1))
    expect(screen.queryByText("훈련 계획이 완성됐어요")).not.toBeInTheDocument()
  })

  it("does not claim two workouts per day just because the setting allows them", async () => {
    const state = overviewState()
    render(<ActivePlan state={{ ...state, activePlan: { ...state.activePlan, sessions: [state.activePlan.sessions[0]!] } }} {...callbacks} />)
    await userEvent.setup().click(screen.getByRole("button", { name: "페이스·훈련 구성" }))
    expect(screen.getByRole("list", { name: "계획 구성 요약" })).toHaveTextContent("예정된 운동 1회")
    expect(screen.getByRole("list", { name: "계획 구성 요약" })).not.toHaveTextContent("하루 2회")
  })

  it("does not celebrate an already stored plan opened later", () => {
    render(<ActivePlan state={overviewState()} {...callbacks} />)
    expect(screen.queryByText("훈련 계획이 완성됐어요")).not.toBeInTheDocument()
  })

  it.each(["pointerdown", "keydown", "scroll"])("clears its decorative toast on %s without hiding failed account storage", event => {
    render(<ActivePlan state={overviewState()} showCreatedCelebration cloudPersistence="FAILED" {...callbacks} />)
    expect(screen.getByText("훈련 계획이 완성됐어요")).toBeVisible()
    fireEvent(window, new Event(event))
    expect(screen.queryByText("훈련 계획이 완성됐어요")).not.toBeInTheDocument()
    expect(screen.getByRole("alert")).toBeVisible()
  })

  it("states whether the plan is device-only or also saved to the signed-in account", () => {
    const { rerender } = render(
      <ActivePlan state={overviewState()} cloudPersistence="DEVICE_ONLY" {...callbacks} />,
    )

    expect(screen.getByText(/이 기기에만 저장/u)).toBeInTheDocument()

    rerender(<ActivePlan state={overviewState()} cloudPersistence="SAVED" {...callbacks} />)
    expect(screen.getByText(/이 기기와 로그인한 계정에 저장/u)).toBeInTheDocument()
  })

  it("offers an explicit retry after a cloud backup failure", async () => {
    const retry = vi.fn()
    const user = userEvent.setup()
    render(
      <ActivePlan
        state={overviewState()}
        cloudPersistence="FAILED"
        onRetryCloudBackup={retry}
        {...callbacks}
      />,
    )

    expect(screen.getByRole("alert")).toHaveTextContent("계정에는 저장하지 못했어요")
    expect(screen.getByRole("alert").closest("details")).toBeNull()
    expect(screen.getByRole("button", { name: "계정에 다시 저장" })).toBeVisible()
    await user.click(screen.getByRole("button", { name: "계정에 다시 저장" }))
    expect(retry).toHaveBeenCalledTimes(1)
  })
})
