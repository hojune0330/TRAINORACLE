import { cleanup, render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, describe, expect, it, vi } from "vitest"
import type { WorkoutCalculationInputs } from "@impl/prescription/all-workout-calculator"
import type { ActivePlanEditPreparation, ActivePlanEditProposal, ActivePlanEditTarget } from "../../domain/active-plan-edit"
import type { PlanBetaStateV3 } from "../../domain/plan-beta-schema"
import type { ActivePlanEditSelection } from "../../domain/active-plan-edit-store"
import { stateFixture } from "../../domain/plan-beta-store.test-fixture"
import { chooseTile, tileValues } from "../../test/workout-tiles"
import { ActivePlanSessionEditor } from "./ActivePlanSessionEditor"

vi.mock("./CatalogWorkoutPicker", () => ({
  CatalogWorkoutEditor: ({ onSelect, onDraftChange, onCancel, disabled }: {
    onSelect?: (id: string, inputs: WorkoutCalculationInputs, acceptLonger: boolean, acceptStronger: boolean) => void
    onDraftChange?: () => void
    onCancel?: () => void
    disabled?: boolean
  }) => <div>
    <input aria-label="카탈로그 편집 테스트 값" defaultValue="saved binding" onChange={() => onDraftChange?.()} />
    <button type="button" disabled={disabled} onClick={() => onSelect?.("catalog-fixture", {} as WorkoutCalculationInputs, false, false)}>구성 선택 저장</button>
    <button type="button" disabled={disabled} onClick={() => onDraftChange?.()}>구성 입력 변경</button>
    <button type="button" disabled={disabled} onClick={onCancel}>변경 취소</button>
  </div>,
}))

afterEach(cleanup)

function fixture(): PlanBetaStateV3 {
  const original = stateFixture()
  return { ...original, intake: { ...original.intake, startDate: "2026-10-01" } } as PlanBetaStateV3
}

function sourceOption(state: PlanBetaStateV3, options: Partial<ActivePlanEditTarget> = {}): ActivePlanEditTarget {
  const session = state.activePlan.sessions[0]!
  return {
    address: { day: session.day, slot: session.slot },
    date: "2026-10-01",
    role: session.role,
    actions: ["DURATION", "SWAP", "CATALOG"],
    swapTargets: [],
    ...options,
  }
}

function proposalFixture(state: PlanBetaStateV3): ActivePlanEditProposal {
  const source = state.activePlan.sessions[0]!
  return {
    policy: "ACTIVE_PLAN_EDIT_V1",
    action: "DURATION",
    proposalId: "proposal-fixture",
    baseStateFingerprint: "base-fixture",
    originalPlanId: state.activePlan.candidateId,
    newPlanId: "new-plan-fixture",
    createdAt: "2026-10-01T01:00:00.000Z",
    source: { day: source.day, slot: source.slot },
    target: null,
    before: state,
    after: state,
    beforeSessions: [source],
    afterSessions: [{ ...source, prescription: { ...source.prescription, durationMinutes: { minimum: 20, maximum: 25 } } }],
  } as unknown as ActivePlanEditProposal
}

const UNSTARTED = "이 훈련은 아직 시작하지 않았어요."
const TIME = "지금은 20~30분이에요. 길어도 몇 분까지 할까요?"
const PREVIEW = "이렇게 바뀌어요"
const NO_RISK = "지금 통증이나 몸 상태 이상이 없어요."

describe("active plan session editor", () => {
  it("asks whether the workout is unstarted, shows the change, and applies only after the current safety check", async () => {
    const user = userEvent.setup()
    const state = fixture()
    const proposal = proposalFixture(state)
    const option = sourceOption(state)
    const onPrepare = vi.fn(async (_selection: ActivePlanEditSelection) => ({
      kind: "ready" as const,
      proposal,
      permittedTargets: [option],
    }))
    const onApply = vi.fn(async () => ({ kind: "applied" as const, state }))
    const onApplied = vi.fn()
    const onClose = vi.fn()

    render(<ActivePlanSessionEditor state={state} sourceOptions={[option]} entriesReady intent="workout" contextKey="guest:plan-1"
      onRetryEntries={vi.fn()} onPrepare={onPrepare} onApply={onApply} onClose={onClose} onApplied={onApplied} records={[]} />)

    const editor = screen.getByRole("region", { name: "훈련 내용 바꾸기" })
    // Nothing can be changed before the runner says the workout has not started.
    expect(within(editor).queryByRole("group", { name: TIME })).not.toBeInTheDocument()
    await user.click(within(editor).getByRole("checkbox", { name: UNSTARTED }))
    // Only shorter than now.
    expect(tileValues(TIME, editor)).toEqual(["20", "25"])
    chooseTile(TIME, "25", editor)

    expect(await screen.findByRole("heading", { name: PREVIEW })).toHaveFocus()
    expect(onPrepare).toHaveBeenCalledOnce()
    expect(onPrepare).toHaveBeenCalledWith(expect.objectContaining({ action: "DURATION", unstartedConfirmed: true, noFixedFutureCommitments: false, maximumMinutes: 25 }))
    const change = editor.querySelector(".plan-change")!
    expect(change.querySelector(".plan-change__before")).toHaveTextContent("20~30분")
    expect(change.querySelector(".workout-board")).toHaveTextContent("20~25분")
    expect(change.querySelector(".workout-board")).toHaveTextContent(/힘든 정도 \d/u)
    expect(change).not.toHaveTextContent(/RPE| min| @ |일차/u)
    const applyButton = screen.getByRole("button", { name: "이렇게 바꾸기" })
    expect(applyButton).toBeDisabled()
    expect(onApply).not.toHaveBeenCalled()

    await user.click(screen.getByRole("checkbox", { name: NO_RISK }))
    await user.click(applyButton)
    await waitFor(() => expect(onApply).toHaveBeenCalledWith(proposal, true))
    expect(onApplied).toHaveBeenCalledWith(state)
    expect(onClose).toHaveBeenCalledOnce()
  })

  it("trades two days only after one answer for both days and their other plans", async () => {
    const user = userEvent.setup()
    const state = fixture()
    const source = state.activePlan.sessions[0]!
    const destination = {
      day: 2,
      slot: source.slot,
      role: "REST" as const,
      plannedEnergyIntent: "RECOVERY_INTENT" as const,
      prescription: { kind: "REST" as const },
    }
    const stateWithTarget = {
      ...state,
      activePlan: { ...state.activePlan, sessions: [...state.activePlan.sessions, destination] },
    } as PlanBetaStateV3
    const stuck = { ...sourceOption(stateWithTarget), address: { day: 3, slot: source.slot } }
    const option = sourceOption(stateWithTarget, { swapTargets: [{ day: 2, slot: source.slot }] })
    const proposal = { ...proposalFixture(stateWithTarget), action: "SWAP", target: { day: 2, slot: source.slot },
      beforeSessions: [source, destination], afterSessions: [{ ...destination, day: source.day }, { ...source, day: 2 }] } as unknown as ActivePlanEditProposal
    const onPrepare = vi.fn(async (_selection: ActivePlanEditSelection): Promise<ActivePlanEditPreparation> => ({ kind: "blocked", reasonCode: "SCHEDULE_GATE_FAILED",
      message: "주요 훈련 사이가 너무 가까워요.", permittedTargets: [option] }))

    render(<ActivePlanSessionEditor state={stateWithTarget} sourceOptions={[stuck, option]} entriesReady intent="schedule" contextKey="guest:plan-2"
      onRetryEntries={vi.fn()} onPrepare={onPrepare} onApply={vi.fn()} onClose={vi.fn()} onApplied={vi.fn()} records={[]} />)

    const editor = screen.getByRole("region", { name: "훈련 날짜 바꾸기" })
    // A workout that has no day to trade with is not offered.
    expect(tileValues("옮길 훈련", editor)).toEqual(["1:AM"])
    expect(within(editor).queryByRole("group", { name: "서로 바꿀 날" })).not.toBeInTheDocument()
    const both = within(editor).getByRole("checkbox", { name: "바꿀 두 날 모두 아직 시작하지 않았고, 다른 일정이 없어요." })
    await user.click(both)
    expect(onPrepare).not.toHaveBeenCalled()
    chooseTile("서로 바꿀 날", "2:AM", editor)
    expect(await within(editor).findByText("주요 훈련 사이가 너무 가까워요.")).toBeVisible()
    expect(onPrepare).toHaveBeenLastCalledWith({
      source: { day: 1, slot: "AM" },
      action: "SWAP",
      target: { day: 2, slot: "AM" },
      unstartedConfirmed: true,
      noFixedFutureCommitments: true,
    })

    // Taking the answer back takes the chosen day back as well.
    await user.click(both)
    expect(within(editor).queryByRole("group", { name: "서로 바꿀 날" })).not.toBeInTheDocument()
    await user.click(both)
    onPrepare.mockResolvedValueOnce({ kind: "ready", proposal, permittedTargets: [option] })
    chooseTile("서로 바꿀 날", "2:AM", editor)
    await screen.findByRole("heading", { name: PREVIEW })
    const rows = [...editor.querySelectorAll(".plan-swap li")]
    expect(rows).toHaveLength(2)
    expect(rows[0]).toHaveTextContent(/^10\/1 목 오전/u)
    expect(rows[0]).toHaveTextContent(/휴식$/u)
    expect(rows[1]).toHaveTextContent(/^10\/2 금 오전/u)
    expect(rows[1]).toHaveTextContent("20~30분")
  })

  it("keeps browsing and closing read only and drops the change when the context changes", async () => {
    const user = userEvent.setup()
    const state = fixture()
    const option = sourceOption(state)
    const proposal = proposalFixture(state)
    const onPrepare = vi.fn(async () => ({ kind: "ready" as const, proposal, permittedTargets: [option] }))
    const onApply = vi.fn()
    const onClose = vi.fn()
    const before = JSON.stringify(state)
    const props = { state, sourceOptions: [option], entriesReady: true, intent: "workout" as const, onRetryEntries: vi.fn(),
      onPrepare, onApply, onClose, onApplied: vi.fn(), records: [] as const }
    const view = render(<ActivePlanSessionEditor {...props} contextKey="guest:plan-a" />)

    await user.click(screen.getByRole("checkbox", { name: UNSTARTED }))
    chooseTile(TIME, "25")
    expect(await screen.findByRole("heading", { name: PREVIEW })).toBeVisible()
    view.rerender(<ActivePlanSessionEditor {...props} contextKey="account:plan-b" />)
    expect(screen.queryByRole("heading", { name: PREVIEW })).not.toBeInTheDocument()
    expect(screen.getByRole("checkbox", { name: UNSTARTED })).not.toBeChecked()
    await user.click(screen.getByRole("button", { name: "닫기" }))
    expect(onClose).toHaveBeenCalledOnce()
    expect(onApply).not.toHaveBeenCalled()
    expect(JSON.stringify(state)).toBe(before)
  })

  it("ignores an answer for an old context and lets the runner go on", async () => {
    const user = userEvent.setup()
    const state = fixture()
    const option = sourceOption(state)
    let answer!: (value: ActivePlanEditPreparation) => void
    const onPrepare = vi.fn(() => new Promise<ActivePlanEditPreparation>(resolve => { answer = resolve }))
    const props = { state, sourceOptions: [option], entriesReady: true, intent: "workout" as const, onRetryEntries: vi.fn(),
      onPrepare, onApply: vi.fn(), onClose: vi.fn(), onApplied: vi.fn(), records: [] as const }
    const view = render(<ActivePlanSessionEditor {...props} contextKey="guest:old" />)
    await user.click(screen.getByRole("checkbox", { name: UNSTARTED }))
    chooseTile(TIME, "25")
    expect(screen.getByRole("checkbox", { name: UNSTARTED })).toBeDisabled()
    view.rerender(<ActivePlanSessionEditor {...props} contextKey="guest:new" />)
    answer({ kind: "ready", proposal: proposalFixture(state), permittedTargets: [option] })
    await waitFor(() => expect(screen.getByRole("checkbox", { name: UNSTARTED })).toBeEnabled())
    expect(screen.queryByRole("heading", { name: PREVIEW })).not.toBeInTheDocument()
  })

  it("prepares the same choice again after the plan could not be read", async () => {
    const user = userEvent.setup()
    const state = fixture()
    const option = sourceOption(state)
    const onPrepare = vi.fn(async (_selection: ActivePlanEditSelection): Promise<ActivePlanEditPreparation> => ({ kind: "ready", proposal: proposalFixture(state), permittedTargets: [option] }))
    onPrepare.mockRejectedValueOnce(new Error("offline"))
    render(<ActivePlanSessionEditor state={state} sourceOptions={[option]} entriesReady intent="workout" contextKey="guest:retry"
      onRetryEntries={vi.fn()} onPrepare={onPrepare} onApply={vi.fn()} onClose={vi.fn()} onApplied={vi.fn()} records={[]} />)
    await user.click(screen.getByRole("checkbox", { name: UNSTARTED }))
    chooseTile(TIME, "20")
    expect(await screen.findByRole("alert")).toHaveTextContent("현재 계획을 확인하지 못했어요.")
    await user.click(screen.getByRole("button", { name: "다시 확인하기" }))
    expect(await screen.findByRole("heading", { name: PREVIEW })).toBeVisible()
    expect(onPrepare.mock.calls[1]).toEqual(onPrepare.mock.calls[0])
  })

  it("shows a chosen workout at once and drops the change when its details change", async () => {
    const user = userEvent.setup()
    const state = fixture()
    const option = sourceOption(state)
    const proposal = proposalFixture(state)
    const onPrepare = vi.fn(async (_selection: ActivePlanEditSelection) => ({ kind: "ready" as const, proposal, permittedTargets: [option] }))
    const onApply = vi.fn()

    render(<ActivePlanSessionEditor state={state} sourceOptions={[option]} entriesReady intent="workout" contextKey="guest:catalog"
      onRetryEntries={vi.fn()} onPrepare={onPrepare} onApply={onApply} onClose={vi.fn()} onApplied={vi.fn()} records={[]} />)
    await user.click(screen.getByRole("checkbox", { name: UNSTARTED }))
    await user.click(screen.getByRole("button", { name: "다른 훈련으로" }))
    await user.click(screen.getByRole("button", { name: "구성 선택 저장" }))
    expect(await screen.findByRole("heading", { name: PREVIEW })).toBeVisible()
    expect(onPrepare).toHaveBeenCalledOnce()
    expect(onPrepare).toHaveBeenCalledWith(expect.objectContaining({ action: "CATALOG", catalogId: "catalog-fixture", unstartedConfirmed: true }))
    // One screen at a time: the choices wait behind the change.
    expect(screen.queryByRole("button", { name: "구성 선택 저장" })).not.toBeInTheDocument()

    await user.click(screen.getByRole("button", { name: "다시 고르기" }))
    expect(screen.queryByRole("heading", { name: PREVIEW })).not.toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "구성 입력 변경" }))
    expect(screen.queryByRole("button", { name: "이렇게 바꾸기" })).not.toBeInTheDocument()
    expect(onPrepare).toHaveBeenCalledOnce()
    expect(onApply).not.toHaveBeenCalled()
  })

  it("resets the embedded catalog draft when its cancel action is used", async () => {
    const user = userEvent.setup()
    const state = fixture()
    const option = sourceOption(state)
    const onPrepare = vi.fn()

    render(<ActivePlanSessionEditor state={state} sourceOptions={[option]} entriesReady intent="workout" contextKey="guest:catalog-cancel"
      onRetryEntries={vi.fn()} onPrepare={onPrepare} onApply={vi.fn()} onClose={vi.fn()} onApplied={vi.fn()} records={[]} />)
    await user.click(screen.getByRole("checkbox", { name: UNSTARTED }))
    await user.click(screen.getByRole("button", { name: "다른 훈련으로" }))
    const draftInput = screen.getByRole("textbox", { name: "카탈로그 편집 테스트 값" })
    await user.clear(draftInput)
    await user.type(draftInput, "changed draft")
    await user.click(screen.getByRole("button", { name: "변경 취소" }))

    expect(screen.getByRole("textbox", { name: "카탈로그 편집 테스트 값" })).toHaveValue("saved binding")
    expect(onPrepare).not.toHaveBeenCalled()
  })

  it("locks apply after an uncertain save until a fresh read context is supplied", async () => {
    const user = userEvent.setup()
    const state = fixture()
    const option = sourceOption(state)
    const proposal = proposalFixture(state)
    const onRetryEntries = vi.fn()
    const onApply = vi.fn(async () => ({ kind: "uncertain" as const, message: "결과 미확인" }))
    const props = { state, sourceOptions: [option], entriesReady: true, intent: "workout" as const, onRetryEntries,
      onPrepare: vi.fn(async () => ({ kind: "ready" as const, proposal, permittedTargets: [option] })),
      onApply, onClose: vi.fn(), onApplied: vi.fn(), records: [] as const }
    const view = render(<ActivePlanSessionEditor {...props} contextKey="guest:uncertain" />)

    await user.click(screen.getByRole("checkbox", { name: UNSTARTED }))
    chooseTile(TIME, "25")
    await user.click(await screen.findByRole("checkbox", { name: NO_RISK }))
    await user.click(screen.getByRole("button", { name: "이렇게 바꾸기" }))
    expect(await screen.findByText("저장 결과를 확인하지 못했어요. 다시 적용하지 말고 현재 계획을 읽어 주세요.")).toBeVisible()
    expect(screen.queryByRole("button", { name: "이렇게 바꾸기" })).not.toBeInTheDocument()
    expect(screen.getByRole("button", { name: "현재 계획 다시 읽기" })).toBeVisible()
    await user.click(screen.getByRole("button", { name: "현재 계획 다시 읽기" }))
    expect(onRetryEntries).toHaveBeenCalledOnce()

    view.rerender(<ActivePlanSessionEditor {...props} contextKey="guest:uncertain-refreshed" />)
    expect(screen.getByRole("checkbox", { name: UNSTARTED })).toBeVisible()
    expect(screen.queryByRole("button", { name: "현재 계획 다시 읽기" })).not.toBeInTheDocument()
  })
})
