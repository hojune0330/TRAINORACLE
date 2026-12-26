import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import { chooseTile } from "../../test/workout-tiles"
import { afterEach, expect, it, vi } from "vitest"
import { stateFixture } from "../../domain/plan-beta-store.test-fixture"
import type { PlanBetaStateV3 } from "../../domain/plan-beta-schema"
import { ActivePlanSessionEditor } from "./ActivePlanSessionEditor"

afterEach(cleanup)

it("hands a real catalog choice over for checking and never writes it by itself", () => {
  const source = stateFixture() as PlanBetaStateV3
  const state = { ...source, intake: { ...source.intake, startDate: "2026-10-02" } }
  const onPrepare = vi.fn(() => new Promise<never>(() => undefined)), onApply = vi.fn()
  render(<ActivePlanSessionEditor state={state} entriesReady intent="workout" contextKey="real-picker"
    sourceOptions={[{ address: { day: 1, slot: "AM" }, date: "2026-10-02", role: "EASY", actions: ["CATALOG"], swapTargets: [] }]}
    onRetryEntries={vi.fn()} onPrepare={onPrepare} onApply={onApply} onClose={vi.fn()} onApplied={vi.fn()} records={[]} />)
  const unstarted = screen.getByRole("checkbox", { name: "이 훈련은 아직 시작하지 않았어요." })
  expect(screen.queryByRole("button", { name: "이 구성으로 바꾸기" })).not.toBeInTheDocument()
  fireEvent.click(unstarted)
  chooseTile("훈련", "P-BASE-C")
  fireEvent.click(unstarted)
  expect(screen.queryByRole("button", { name: "이 구성으로 바꾸기" })).not.toBeInTheDocument()
  fireEvent.click(unstarted)
  chooseTile("훈련", "P-BASE-C")
  expect(onPrepare).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole("button", { name: "이 구성으로 바꾸기" }))
  expect(onPrepare).toHaveBeenCalledOnce()
  expect(onPrepare).toHaveBeenCalledWith(expect.objectContaining({ action: "CATALOG", catalogId: "P-BASE-C", unstartedConfirmed: true }))
  expect(screen.getByRole("button", { name: "이 구성으로 바꾸기" })).toBeDisabled()
  expect(onApply).not.toHaveBeenCalled()
})
