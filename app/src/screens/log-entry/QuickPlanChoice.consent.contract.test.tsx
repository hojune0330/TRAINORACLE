import React from "react"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react"
import { markAccountJournalFullListConfirmed, resetAccountJournalProjection, setAccountJournalProjectionStatus } from "../../domain/account/account-journal-projection"
import { setActiveLocalAccount } from "../../domain/account/local-journal-ownership"
import { setAccountAuthState } from "../../domain/account/account-auth-state"
import { createPlannedSessionLogDraft } from "../../domain/planned-session-link"
import { rememberStorageConsentRevision } from "../../domain/account/storage-consent-revision"
import { stateFixture } from "../../domain/plan-beta-store.test-fixture"
import { QuickSessionForm } from "./QuickSessionForm"

const { save, update, original, enabled, service } = vi.hoisted(() => ({
  save: vi.fn(), update: vi.fn(), original: vi.fn(), enabled: vi.fn(),
  service: { loadHistory: vi.fn(), mutate: vi.fn(), snapshot: () => ({
    status: "READY", historyStatus: "READY", browserSupported: true, confirmedDocument: {},
    fingerprint: "synthetic", currentPlan: { kind: "read_only" },
  }) },
}))
vi.mock("../../domain/account/config", () => ({ accountFeatureEnabled: () => true }))
vi.mock("../../domain/account/account-plan-service", async originalModule => ({
  ...await originalModule<typeof import("../../domain/account/account-plan-service")>(),
  accountPlansEnabled: enabled, accountPlanService: () => service,
}))
vi.mock("../../domain/plan-beta-store", async originalModule => ({
  ...await originalModule<typeof import("../../domain/plan-beta-store")>(),
  loadVersionedPlanBetaState: () => state,
}))
vi.mock("../../domain/journal-original-plan", () => ({ readJournalOriginalPlan: original }))
vi.mock("../../domain/journal-store", async originalModule => ({
  ...await originalModule<typeof import("../../domain/journal-store")>(),
  loadEntriesForPlanSafety: () => ({ status: "complete", entries: [] }),
  saveEntry: save, updateEntry: update,
}))

const state = stateFixture()
const date = state.generatedAt.slice(0, 10)
const owner = "11111111-1111-4111-8111-111111111111"
function admit(id: string) {
  rememberStorageConsentRevision(id, 1)
  setActiveLocalAccount(id)
  resetAccountJournalProjection(id)
  setAccountJournalProjectionStatus(id, "READY")
  markAccountJournalFullListConfirmed(id)
}
beforeEach(() => {
  vi.stubEnv("VITE_FEATURE_ACCOUNT_JOURNAL", "false")
  enabled.mockReturnValue(true)
  original.mockReturnValue({ session: state.activePlan.sessions[0] })
  save.mockReturnValue({ ok: true })
  update.mockReturnValue({ ok: true })
  admit(owner)
})
afterEach(() => {
  cleanup()
  setActiveLocalAccount(null)
  setAccountAuthState("RESOLVING")
  resetAccountJournalProjection(null)
  localStorage.clear()
  vi.unstubAllEnvs()
  vi.clearAllMocks()
})

const click = (name: string | RegExp) => fireEvent.click(screen.getByRole("button", { name }))
const context = () => screen.queryByLabelText("기록할 훈련의 원래 계획")
it("offers login or a separate log only to a confirmed guest, without linking the device plan", () => {
  setActiveLocalAccount(null)
  resetAccountJournalProjection(null)
  setAccountAuthState("RESOLVING")
  const onPlanLogin = vi.fn()
  const draft = createPlannedSessionLogDraft(state, state.activePlan.sessions[0]!, state.generatedAt)!
  render(<QuickSessionForm plannedSessionLink={draft.link} targetDate={draft.date} onPlanLogin={onPlanLogin} />)
  expect(screen.queryByText("일지만 남길까요?")).toBeNull()
  act(() => setAccountAuthState("FAILED"))
  expect(screen.queryByText("일지만 남길까요?")).toBeNull()
  act(() => setAccountAuthState("GUEST"))
  expect(screen.getByRole("heading", { name: "일지만 남길까요?" })).toBeVisible()
  expect(screen.queryByText("운동을 마쳤어요")).toBeNull()
  expect(screen.queryByText("계획대로 마쳤어요")).toBeNull()
  expect(screen.queryByText(/훈련 연결을 확인할 수 없어요/)).toBeNull()
  click("로그인")
  expect(onPlanLogin).toHaveBeenCalledOnce()
  expect(save).not.toHaveBeenCalled()
  click("계획과 따로 기록하기")
  click("오늘은 쉬었어요")
  click("이대로 저장")
  expect(save).toHaveBeenCalledOnce()
  expect(save.mock.calls[0]![0]).not.toHaveProperty("plannedSessionLink")
  expect(service.mutate).not.toHaveBeenCalled()
})

async function select() {
  render(<QuickSessionForm targetDate={date} />)
  fireEvent.click(await screen.findByRole("button", { name: /이 훈련 일지 쓰기/ }))
  expect(context()).toBeVisible()
}
function withdraw() {
  act(() => { window.dispatchEvent(new StorageEvent("storage", {
    key: "trainoracle.account.storage-withdrawal-pending." + owner, newValue: "1",
  })) })
}
function review() {
  click("계획대로 마쳤어요")
  click("오전")
  click(/^힘든 정도 6/)
  click("없어요")
}
it("removes the selected prescription and planned answers on withdrawal", async () => {
  await select()
  original.mockClear()
  withdraw()
  expect(context()).toBeNull()
  expect(screen.queryByText("계획대로 마쳤어요")).toBeNull()
  expect(original).not.toHaveBeenCalled()
  expect(screen.getByText("운동을 마쳤어요")).toBeVisible()
})
it("never revives a selected workout after an account round trip", async () => {
  await select()
  act(() => admit("22222222-2222-4222-8222-222222222222"))
  expect(context()).toBeNull()
  act(() => admit(owner))
  expect(context()).toBeNull()
  expect(screen.queryByText("계획대로 마쳤어요")).toBeNull()
  expect(save).not.toHaveBeenCalled()
})
it("requires explicit separation and keeps the ordinary answers", async () => {
  await select()
  review()
  const progress = screen.getByRole("checkbox", { name: "계획에도 완료 표시" })
  expect(progress).not.toBeChecked()
  fireEvent.click(progress)
  expect(progress).toBeChecked()
  expect(screen.getByRole("button", { name: "저장하고 계획에 완료 표시" })).toBeEnabled()
  withdraw()
  expect(context()).toBeNull()
  expect(screen.queryByRole("checkbox")).toBeNull()
  expect(screen.getByRole("button", { name: "이대로 저장" })).toBeDisabled()
  expect(save).not.toHaveBeenCalled()
  expect(service.mutate).not.toHaveBeenCalled()
  click("계획과 따로 기록하기")
  click("이대로 저장")
  expect(save).toHaveBeenCalledOnce()
  expect(save.mock.calls[0]![0]).toMatchObject({ activitySlot: "AM", rpe: 6, painCheckStatus: "NO_SIGNAL_REPORTED" })
  expect(save.mock.calls[0]![0]).not.toHaveProperty("plannedSessionLink")
  expect(service.mutate).not.toHaveBeenCalled()
})
it("allows an intentional unlinked journal even after access is lost", async () => {
  await select()
  click("계획과 따로 기록하기")
  withdraw()
  click("오늘은 쉬었어요")
  click("이대로 저장")
  expect(save).toHaveBeenCalledOnce()
  expect(save.mock.calls[0]![0]).not.toHaveProperty("plannedSessionLink")
})
it("rechecks access even before a change notification arrives", async () => {
  await select()
  review()
  enabled.mockReturnValue(false)
  click("이대로 저장")
  expect(save).not.toHaveBeenCalled()
  expect(screen.getByRole("button", { name: "이대로 저장" })).toBeDisabled()
  expect(screen.getByRole("button", { name: "계획과 따로 기록하기" })).toBeVisible()
})
it("hides partial-change coaching questions and drops their answers on separation", async () => {
  await select()
  click("일부만 했거나 바꿨어요")
  click("오후")
  click(/^힘든 정도 6/)
  click("없어요")
  const question = screen.getByRole("group", { name: "무엇이 달랐나요?" })
  const change = within(question).getByRole("button", { name: "시간을 줄였어요" })
  fireEvent.click(change)
  expect(change).toHaveAttribute("aria-pressed", "true")
  withdraw()
  expect(screen.queryByText(/^무엇이 달랐나요/)).toBeNull()
  expect(screen.getByRole("button", { name: "이대로 저장" })).toBeDisabled()
  expect(save).not.toHaveBeenCalled()
  click("계획과 따로 기록하기")
  click("이대로 저장")
  expect(save).toHaveBeenCalledOnce()
  expect(service.mutate).not.toHaveBeenCalled()
  const entry = save.mock.calls[0]![0]
  expect(entry).toMatchObject({ activityOutcome: "PARTIAL", activitySlot: "PM", rpe: 6 })
  expect(entry).not.toHaveProperty("planExecutionChange")
  expect(entry).not.toHaveProperty("plannedSessionLink")
})
it("retains an already saved link on correction without displaying the prescription", async () => {
  await select()
  review()
  click("이대로 저장")
  const entry = save.mock.calls[0]![0]
  expect(entry.plannedSessionLink).toBeDefined()
  withdraw()
  click("방금 기록 수정")
  expect(context()).toBeNull()
  click("오늘은 쉬었어요")
  click("이대로 저장")
  expect(update.mock.calls[0]![0]).toMatchObject({ id: entry.id, plannedSessionLink: entry.plannedSessionLink, activityOutcome: "RESTED" })
})
