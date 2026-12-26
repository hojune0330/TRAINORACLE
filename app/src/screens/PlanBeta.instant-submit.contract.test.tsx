import { act, cleanup, fireEvent, render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { PlanBeta } from "./PlanBeta"
import * as recordSave from "../domain/account/instant-plan-record-save"
import * as planBetaFlow from "../domain/plan-beta-flow"
import { loadPlanBetaState } from "../domain/plan-beta-store"
import type { InstantPlanEntry } from "../domain/instant-plan-contract"
import { initializeCanonicalJournalFixture } from "../test/canonical-journal-fixture"

const currentEntry: InstantPlanEntry = { kind: "CURRENT_RECORD", eventDistanceM: 1500, performanceSeconds: 263.4, achievedOn: null }

beforeEach(() => { localStorage.clear(); sessionStorage.clear() })
afterEach(() => { cleanup(); vi.useRealTimers(); vi.restoreAllMocks() })

async function enterRecord() {
  const user = userEvent.setup()
  await user.click(screen.getByRole("button", { name: "1500m" }))
  await user.click(screen.getByRole("button", { name: "내 기록" }))
  await user.type(screen.getByLabelText("분"), "4")
  await user.type(screen.getByLabelText("초"), "23.4")
  return user
}

describe("instant plan record submission recovery", () => {
  it("accepts today's current record after a dirty entry form remains open across local midnight", async () => {
    vi.useFakeTimers({ toFake: ["Date"] })
    vi.setSystemTime(new Date(2026, 9, 7, 23, 59))
    render(<PlanBeta />)
    const user = await enterRecord()
    await user.click(screen.getByText("기록 날짜 추가"))
    expect(screen.getByLabelText("기록 달성일")).toHaveAttribute("max", "2026-10-07")
    vi.setSystemTime(new Date(2026, 9, 8, 0, 1))
    fireEvent.change(screen.getByLabelText("기록 달성일"), { target: { value: "2026-10-08" } })
    await user.click(screen.getByRole("button", { name: "기록 저장하고 계속" }))
    expect(screen.queryByText("달성일은 오늘 또는 이전 날짜로 입력해 주세요.")).not.toBeInTheDocument()
    expect(await screen.findByRole("button", { name: /훈련 계획에 맞춰 달려 본 경험/u })).toBeVisible()
    expect(loadPlanBetaState()).toBeNull()
  })

  it("shows the pending preparation and prevents duplicate submission without activating a plan", async () => {
    let complete!: (result: recordSave.AccountInstantPlanEntryResult) => void
    const prepare = vi.spyOn(recordSave, "prepareAccountInstantPlanEntry")
      .mockImplementation(() => new Promise(resolve => { complete = resolve }))
    render(<PlanBeta />)
    const user = await enterRecord()
    await user.dblClick(screen.getByRole("button", { name: "기록 저장하고 계속" }))
    expect(prepare).toHaveBeenCalledTimes(1)
    expect(screen.getByRole("button", { name: "계획 준비 중…" })).toBeDisabled()
    expect(loadPlanBetaState()).toBeNull()
    await act(async () => { complete({ kind: "pending" }) })
    expect(screen.getByRole("alert")).toHaveTextContent("기록 전송을 기다리고 있어요")
    expect(screen.getByRole("button", { name: "기록 저장하고 계속" })).toBeEnabled()
    expect(screen.getByLabelText("초")).toHaveValue("23.4")
    expect(loadPlanBetaState()).toBeNull()
  })

  it("distinguishes an acknowledged record with a failed device copy and keeps the entry for recovery", async () => {
    const prepare = vi.spyOn(recordSave, "prepareAccountInstantPlanEntry")
      .mockResolvedValue({ kind: "cache_failed", entry: currentEntry, recordId: "confirmed-record" })
    render(<PlanBeta />)
    const user = await enterRecord()
    await user.click(screen.getByRole("button", { name: "기록 저장하고 계속" }))
    expect(screen.getByRole("alert")).toHaveTextContent(
      "계정에 기록은 저장됐지만 이 기기의 기록 사본을 준비하지 못했어요. 내 경기 기록에서 확인한 뒤 다시 시도해 주세요.")
    expect(screen.getByLabelText("분")).toHaveValue("4")
    expect(screen.getByLabelText("초")).toHaveValue("23.4")
    expect(screen.getByRole("button", { name: "기록 저장하고 계속" })).toBeEnabled()
    expect(loadPlanBetaState()).toBeNull()
    expect(screen.getByRole("button", { name: "내 경기 기록" })).toBeVisible()
    await user.click(screen.getByRole("button", { name: "기록 저장하고 계속" }))
    expect(prepare).toHaveBeenCalledTimes(2)
    expect(screen.queryByRole("button", { name: /빠른 훈련과 쉬운 훈련을 나눠 꾸준히 해왔어요/u })).not.toBeInTheDocument()
    expect(loadPlanBetaState()).toBeNull()
  })

  it("releases the submission lock after an unexpected rejected preparation and retries the same entry", async () => {
    const prepare = vi.spyOn(recordSave, "prepareAccountInstantPlanEntry")
      .mockRejectedValueOnce(new Error("unexpected preparation rejection"))
      .mockResolvedValue({ kind: "ready", entry: currentEntry, recordId: "confirmed-record" })
    render(<PlanBeta />)
    const user = await enterRecord()
    await user.click(screen.getByRole("button", { name: "기록 저장하고 계속" }))
    expect(screen.getByRole("alert")).toHaveTextContent("입력은 그대로 남아 있어요")
    expect(screen.getByRole("button", { name: "기록 저장하고 계속" })).toBeEnabled()
    expect(screen.getByLabelText("분")).toHaveValue("4")
    expect(screen.getByLabelText("초")).toHaveValue("23.4")
    expect(loadPlanBetaState()).toBeNull()
    await user.click(screen.getByRole("button", { name: "기록 저장하고 계속" }))
    expect(prepare).toHaveBeenCalledTimes(2)
    expect(prepare.mock.calls[1]).toEqual(prepare.mock.calls[0])
    expect(screen.getByRole("button", { name: /빠른 훈련과 쉬운 훈련을 나눠 꾸준히 해왔어요/u })).toBeVisible()
    expect(loadPlanBetaState()).toBeNull()
  })

  it("does not require pace confirmation for a current record without a bound detailed prescription", async () => {
    await initializeCanonicalJournalFixture()
    const generate = vi.spyOn(planBetaFlow, "generatePlanFromDraft")
    render(<PlanBeta />)
    const user = await enterRecord()
    await user.click(screen.getByRole("button", { name: "기록 저장하고 계속" }))
    await user.click(await screen.findByRole("button", { name: /훈련 계획에 맞춰 달려 본 경험/u }))
    await user.click(screen.getByRole("button", { name: /^3일/u }))
    await user.click(screen.getByRole("button", { name: /통증은 없고 몸 상태는 평소와 같아요/u }))

    expect(generate).toHaveBeenCalledTimes(1)
    expect(generate.mock.results[0]?.value).toMatchObject({
      kind: "generated",
      prescriptionBinding: { kind: "fallback" },
    })
    expect(await screen.findByRole("heading", { name: "계획이 준비됐어요" })).toBeVisible()
    expect(screen.queryByText("기준 확인이 아직 끝나지 않았어요. 확인을 마치기 전에는 계획을 시작할 수 없어요."))
      .not.toBeInTheDocument()
    const start = screen.getByRole("button", { name: "이 일정으로 시작" })
    expect(start).toBeEnabled()
    expect(loadPlanBetaState()).toBeNull()
    await user.click(start)
    expect(loadPlanBetaState()).not.toBeNull()
  })

  it("keeps current-record confirmation required when a bound generation succeeds on retry", async () => {
    await initializeCanonicalJournalFixture()
    vi.useFakeTimers({ toFake: ["Date"] })
    vi.setSystemTime(new Date(2026, 9, 22, 12))
    const generate = vi.spyOn(planBetaFlow, "generatePlanFromDraft")
      .mockImplementationOnce(() => { throw new Error("synthetic generation failure") })
    render(<PlanBeta />)
    const user = await enterRecord()
    await user.click(screen.getByText("기록 날짜 추가"))
    fireEvent.change(screen.getByLabelText("기록 달성일"), { target: { value: "2026-10-22" } })
    await user.click(screen.getByRole("button", { name: "기록 저장하고 계속" }))
    await user.click(await screen.findByRole("button", { name: /빠른 훈련과 쉬운 훈련을 나눠 꾸준히 해왔어요/u }))
    await user.click(screen.getByRole("button", { name: /^3일/u }))
    await user.click(screen.getByRole("button", { name: /통증은 없고 몸 상태는 평소와 같아요/u }))
    await user.click(screen.getByRole("button", { name: "다시 시도" }))
    expect(generate.mock.results[1]?.value).toMatchObject({
      kind: "generated", prescriptionBinding: { kind: "bound" },
    })
    expect(screen.getByRole("button", { name: "이 기록이 맞아요" })).toBeVisible()
    expect(screen.queryByRole("button", { name: "이 일정으로 시작" })).toBeNull()
    expect(loadPlanBetaState()).toBeNull()
  })
})
