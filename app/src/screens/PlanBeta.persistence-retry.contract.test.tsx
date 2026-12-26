import { initializeCanonicalJournalFixture } from "../test/canonical-journal-fixture"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import * as planStore from "../domain/plan-beta-store"
import { savePlanBetaState } from "../domain/plan-beta-store"
import { stateFixture } from "../domain/plan-beta-store.test-fixture"
import type { PlanBetaState } from "../domain/plan-beta-store"
import { PlanBeta } from "./PlanBeta"
import { PlanActiveState } from "./plan-beta/PlanActiveState"
import { PLAN_BETA_MUTATION_LOCK_NAME } from "../domain/plan-mutation-lock"
import { hasPendingBrowserBackLayer } from "../navigation/browserNavigation"

let locksDescriptor: PropertyDescriptor | undefined

async function openFirstProgress(user: ReturnType<typeof userEvent.setup>) {
  await user.click(await screen.findByRole("radio", { name: "하루씩" }))
  const list = screen.getByRole("region", { name: "날짜별 훈련 목록" })
  await user.click(within(list).getByRole("button", { name: /^7월 24일 금요일 오[전후] 훈련 내용 보기$/u }))
  const reader = within(await screen.findByRole("dialog", { name: "2026년 7월 24일 금요일" }))
  await user.click(reader.getByText("일지·진행 기록", { exact: true }))
  return reader
}

describe("active plan persistence retry", () => {
  beforeEach(async () => {
    window.localStorage.clear()
    window.sessionStorage.clear()
    await initializeCanonicalJournalFixture()
    locksDescriptor = Object.getOwnPropertyDescriptor(navigator, "locks")
    Object.defineProperty(navigator, "locks", {
      configurable: true,
      value: {
        request: async (name: string, _options: unknown, callback: (lock: object | null) => unknown) => {
          expect(name).toBe(PLAN_BETA_MUTATION_LOCK_NAME)
          return callback({})
        },
      },
    })
  })

  afterEach(async () => {
    cleanup()
    vi.restoreAllMocks()
    if (locksDescriptor === undefined) Reflect.deleteProperty(navigator, "locks")
    else Object.defineProperty(navigator, "locks", locksDescriptor)
    await waitFor(() => expect(hasPendingBrowserBackLayer()).toBe(false))
  })

  it("retries a failed completed-session save without losing the selected progress", async () => {
    // Given: an active plan exists and the next active-plan write is temporarily unavailable.
    expect(savePlanBetaState(stateFixture())).toEqual({ ok: true })
    const realSetItem = Storage.prototype.setItem
    let failNextPlanWrite = true
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(function (
      this: Storage,
      key: string,
      value: string,
    ) {
      if (key === "trainoracle.plan-beta.v1" && failNextPlanWrite) {
        failNextPlanWrite = false
        throw new DOMException("Storage is full", "QuotaExceededError")
      }
      return realSetItem.call(this, key, value)
    })
    const user = userEvent.setup()
    render(<PlanBeta />)

    // When: the athlete marks a session complete and the first write fails.
    const reader = await openFirstProgress(user)
    const firstProgress = reader.getByLabelText(/DAY 1.*진행 기록/u)
    await user.click(within(firstProgress).getByRole("button", { name: "완료" }))

    // Then: the choice remains pending and a direct retry preserves it once storage returns.
    expect(reader.getByRole("alert")).toHaveTextContent("계획을 이 기기에 저장하지 못했어요")
    expect(reader.getByRole("button", { name: "진행 상태 다시 저장하기" })).toBeVisible()
    expect(reader.getByText("예정", { selector: "em" })).toBeVisible()

    await user.click(reader.getByRole("button", { name: "진행 상태 다시 저장하기" }))

    expect(reader.getByText("완료", { selector: "em" })).toBeVisible()
    expect(window.localStorage.getItem("trainoracle.plan-beta.v1")).toContain("COMPLETED")
  })

  it("withholds progress retry when rollback could not be confirmed", async () => {
    const state = stateFixture()
    const onStateChange = vi.fn()
    vi.spyOn(planStore, "savePlanProgressWithLock").mockResolvedValue({
      kind: "failed",
      code: "PLAN_STORAGE_WRITE_FAILED",
      rollbackComplete: false,
    })
    const user = userEvent.setup()
    render(
      <PlanActiveState
        state={state}
        onStateChange={onStateChange}
        onPrepareNextFrame={vi.fn()}
      />,
    )

    const reader = await openFirstProgress(user)
    const firstProgress = reader.getByLabelText(/DAY 1.*진행 기록/u)
    await user.click(within(firstProgress).getByRole("button", { name: "완료" }))

    expect(reader.getByRole("alert")).toHaveTextContent("진행 기록 저장을 되돌렸는지 확인할 수 없어요")
    expect(screen.queryByRole("button", { name: "진행 상태 다시 저장하기" })).not.toBeInTheDocument()
    expect(onStateChange).not.toHaveBeenCalled()
  })

  it("shows a failed save and retry inside the enlarged workout instead of behind the dialog", async () => {
    const state = stateFixture()
    const save = vi.spyOn(planStore, "savePlanProgressWithLock").mockResolvedValue({
      kind: "failed", code: "PLAN_STORAGE_WRITE_FAILED", rollbackComplete: true,
    })
    const originalShowModal = Object.getOwnPropertyDescriptor(HTMLDialogElement.prototype, "showModal")
    Object.defineProperty(HTMLDialogElement.prototype, "showModal", {
      configurable: true, value: function (this: HTMLDialogElement) { this.setAttribute("open", "") },
    })
    try {
      const user = userEvent.setup()
      const onStateChange = vi.fn()
      render(<PlanActiveState state={state} onStateChange={onStateChange} onPrepareNextFrame={vi.fn()} />)
      await user.click(screen.getByRole("radio", { name: "달력" }))
      await user.click(screen.getByRole("button", { name: /년월과 날짜 이동/u }))
      fireEvent.change(screen.getByLabelText("년월 선택", { exact: true }), { target: { value: "2026-07" } })
      const calendar = screen.getByRole("grid", { name: "2026년 7월 달력" })
      await user.click(within(calendar).getByRole("button", { name: /^2026년 7월 24일 금요일/u }))
      const reader = within(await screen.findByRole("dialog", { name: "2026년 7월 24일 금요일" }))
      await user.click(reader.getByText("일지·진행 기록", { exact: true }))
      await user.click(within(reader.getByLabelText(/DAY 1.*진행 기록/u)).getByRole("button", { name: "완료" }))
      expect(await reader.findByRole("alert")).toHaveTextContent("계획을 이 기기에 저장하지 못했어요")
      await user.click(reader.getByRole("button", { name: "진행 상태 다시 저장하기" }))
      expect(save).toHaveBeenCalledTimes(2)
      expect(onStateChange).not.toHaveBeenCalled()
    } finally {
      if (originalShowModal) Object.defineProperty(HTMLDialogElement.prototype, "showModal", originalShowModal)
      else Reflect.deleteProperty(HTMLDialogElement.prototype, "showModal")
    }
  })

  it("withholds progress retry when the active-plan storage state cannot be read", async () => {
    const state = stateFixture()
    const onStateChange = vi.fn()
    vi.spyOn(planStore, "savePlanProgressWithLock").mockResolvedValue({
      kind: "rejected",
      code: "PLAN_STORAGE_STATE_UNCERTAIN",
    })
    const user = userEvent.setup()
    render(
      <PlanActiveState
        state={state}
        onStateChange={onStateChange}
        onPrepareNextFrame={vi.fn()}
      />,
    )

    const reader = await openFirstProgress(user)
    const firstProgress = reader.getByLabelText(/DAY 1.*진행 기록/u)
    await user.click(within(firstProgress).getByRole("button", { name: "완료" }))

    expect(reader.getByRole("alert")).toHaveTextContent("계획 저장 상태를 확인할 수 없어요")
    expect(screen.queryByRole("button", { name: "진행 상태 다시 저장하기" })).not.toBeInTheDocument()
    expect(onStateChange).not.toHaveBeenCalled()
  })

  it("defers next-frame history writes until selection and preserves the active plan on failure", async () => {
    // Given: an active plan exists and archiving cannot first write its history.
    expect(savePlanBetaState(completedStateFixture())).toEqual({ ok: true })
    const realSetItem = Storage.prototype.setItem
    let historyWritesBlocked = true
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(function (
      this: Storage,
      key: string,
      value: string,
    ) {
      if (key === "trainoracle.plan-beta.history.v1" && historyWritesBlocked) {
        throw new DOMException("Storage is full", "QuotaExceededError")
      }
      return realSetItem.call(this, key, value)
    })
    const user = userEvent.setup()
    render(<PlanBeta />)

    const active = localStorage.getItem("trainoracle.plan-beta.v1")
    await user.click(await screen.findByRole("button", { name: "다음 계획안 만들기" }))
    await user.click(screen.getByRole("button", { name: "비슷한 양으로 계속 뛰었어요" }))
    expect(screen.queryByRole("alert")).toBeNull()
    expect(localStorage.getItem("trainoracle.plan-beta.v1")).toBe(active)
    await user.click(screen.getByRole("button", { name: /통증은 없고 몸 상태는 평소와 같아요/u }))
    await user.click(await screen.findByRole("button", { name: "이 일정으로 시작" }))
    expect(screen.getByRole("alert")).toBeVisible()
    expect(localStorage.getItem("trainoracle.plan-beta.v1")).toBe(active)
    expect(localStorage.getItem("trainoracle.plan-beta.history.v1")).toBeNull()
    historyWritesBlocked = false
    await user.click(screen.getByRole("button", { name: "저장 다시 시도" }))
    expect(localStorage.getItem("trainoracle.plan-beta.v1")).not.toBe(active)
    expect(JSON.parse(localStorage.getItem("trainoracle.plan-beta.history.v1")!)[0].originalPlan).toEqual(JSON.parse(active!))
  })

  it("does not open a successor draft when the current storage cannot be read", async () => {
    const onPrepareNextFrame = vi.fn()
    vi.spyOn(planStore, "readPlanBetaStateFromStorage").mockReturnValue({ kind: "storage_error" })
    const user = userEvent.setup()
    render(
      <PlanActiveState
        state={completedStateFixture()}
        onStateChange={vi.fn()}
        onPrepareNextFrame={onPrepareNextFrame}
      />,
    )

    await user.click(screen.getByRole("button", { name: "다음 계획안 만들기" }))
    expect(screen.getByRole("alert")).toHaveTextContent("현재 계획이 바뀌었거나 읽을 수 없어요")
    expect(screen.queryByRole("button", { name: "다음 주기 다시 만들기" })).not.toBeInTheDocument()
    expect(onPrepareNextFrame).not.toHaveBeenCalled()
  })

  it("does not offer an archive retry for an invalid stored plan", async () => {
    const onPrepareNextFrame = vi.fn()
    vi.spyOn(planStore, "readPlanBetaStateFromStorage").mockReturnValue({ kind: "invalid" })
    const user = userEvent.setup()
    render(
      <PlanActiveState
        state={completedStateFixture()}
        onStateChange={vi.fn()}
        onPrepareNextFrame={onPrepareNextFrame}
      />,
    )

    await user.click(screen.getByRole("button", { name: "다음 계획안 만들기" }))

    expect(screen.getByRole("alert")).toHaveTextContent("현재 계획이 바뀌었거나 읽을 수 없어요")
    expect(screen.queryByRole("button", { name: "다음 주기 다시 만들기" })).not.toBeInTheDocument()
    expect(onPrepareNextFrame).not.toHaveBeenCalled()
  })
})

function completedStateFixture(): PlanBetaState {
  const state = stateFixture()
  return {
    ...state,
    progress: state.activePlan.sessions
      .filter((session) => session.role !== "REST")
      .map((session) => ({
        sessionDay: session.day,
        sessionSlot: session.slot,
        state: "COMPLETED" as const,
      })),
  }
}
