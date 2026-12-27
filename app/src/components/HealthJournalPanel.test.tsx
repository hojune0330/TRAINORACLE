// @vitest-environment-options {"url":"https://localhost/"}
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { HealthJournalPanel, useHealthWorkoutPicker } from "./HealthJournalPanel"

const state = vi.hoisted(() => ({
  owner: "synthetic", revision: 2, generation: 1, held: false, deleted: false, paused: false,
  save: vi.fn(), check: vi.fn(), open: vi.fn(), present: vi.fn(),
  persist: vi.fn(), confirmed: vi.fn(), consent: vi.fn(),
}))
vi.mock("../domain/account/local-journal-ownership", () => ({
  activeLocalAccount: () => state.owner, localJournalScopeGeneration: () => state.generation,
  onLocalJournalScopeChange: () => () => {},
}))
vi.mock("../domain/account/account-deletion-boundary", () => ({
  accountDeletionBoundaryState: () => state.deleted ? "CLOSED" : "OPEN",
  onAccountDeletionBoundaryChange: () => () => {},
}))
vi.mock("../domain/account/storage-transmission-hold", () => ({ isStorageTransmissionHeld: () => state.held }))
vi.mock("../domain/account/account-journal-api", () => ({ accountJournalConfigured: () => true }))
vi.mock("../domain/account/storage-consent-revision", () => ({ currentStorageConsentRevision: () => state.revision }))
vi.mock("../domain/account/storage-consent", () => ({
  isAccountStoragePaused: () => state.paused, loadAccountStorageConsent: state.consent,
}))
vi.mock("../domain/account/account-journal-record-service", () => ({
  accountJournalDocumentId: () => "synthetic-new", accountJournalImportStatus: () => "NONE",
  accountJournalRecordsEnabled: () => true, persistAccountJournalRecord: state.persist,
  refreshAccountJournalRecordsForImport: () => true,
}))
vi.mock("../domain/account/account-journal-projection", () => ({
  readAccountJournalProjection: () => [], readCurrentConfirmedAccountJournalProjection: state.confirmed,
}))
vi.mock("../domain/import/account-import", () => ({ isAccountImportDeleted: () => false }))
vi.mock("../domain/import/coros-journal", () => ({ saveDeviceRows: state.save, checkDeviceRows: state.check }))
// jsdom cannot produce trusted clicks. Only the test button translates detail=1.
vi.mock("./RecordUI", () => ({
  RecordAction: ({ children, disabled, onClick }: {
    children: React.ReactNode; disabled: boolean; onClick: (event: { isTrusted: boolean }) => void
  }) => <button disabled={disabled} onClick={e => onClick({ isTrusted: e.detail === 1 })}>{children}</button>,
}))

const row = { id: "test-row", sport: "걷기", durationS: 600, startedAt: new Date(Date.now() - 86400000).toISOString() }
const review = { rowId: row.id, matches: [{ date: "2026-01-01", durationMin: "10", distanceKm: "" }] }
const empty = { receipts: [], pending: 0, reasons: {} }
const similar = { ...empty, reasons: { similar: 1 }, reviews: [review] }
const saved = { ...empty, receipts: [{ date: "2026-01-01", id: "test-entry" }] }
const choose = "이 기기의 운동 보기"
const save = "동의하고 계정 일지에 저장"
const confirm = "다른 운동이에요, 저장"
const check = "저장 상태 확인"
const open = "일지 열기"
async function click(name: string, detail = 1) {
  await act(async () => { fireEvent.click(screen.getByRole("button", { name }), { detail }) })
}
function TestPanel() {
  const api = useHealthWorkoutPicker()
  return <HealthJournalPanel api={api} ownerId="synthetic" onOpenJournalRecord={state.open} />
}
beforeEach(() => {
  vi.resetAllMocks()
  Object.assign(state, { owner: "synthetic", revision: 2, generation: 1, held: false, deleted: false, paused: false })
  state.present.mockResolvedValue(row)
  vi.stubGlobal("trainOracleWorkoutPicker", { platform: "android", present: state.present })
  render(<TestPanel />)
})
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks() })

it("retries only a pre-write failure without picking again, even when the failed read paused storage", async () => {
  state.save.mockResolvedValueOnce({ ...empty, notStarted: true }).mockResolvedValueOnce(null)
  await click(choose)
  state.paused = true
  await click(save)
  await click(save)
  expect(state.present).toHaveBeenCalledTimes(1)
  state.check.mockResolvedValueOnce({ ...empty, notStarted: true }).mockResolvedValueOnce(similar)
  await click(check)
  await click(check)
  expect(screen.getByText(check)).toBeEnabled()
  expect(state.save).toHaveBeenCalledTimes(2)
})

it("keeps the chosen comparison until a write starts and shows a new one if the journal changed", async () => {
  const updated = { ...review, matches: [{ ...review.matches[0]!, durationMin: "10.2" }] }
  state.save.mockResolvedValueOnce(similar).mockResolvedValueOnce({ ...empty, notStarted: true })
    .mockResolvedValueOnce({ ...similar, reviews: [updated] }).mockResolvedValueOnce(saved)
  await click(choose)
  await click(save)
  await click(confirm)
  expect(screen.getByText(confirm)).toBeEnabled()
  await click(confirm)
  expect(state.save.mock.calls[2][5]).toBe(review)
  expect(screen.getByText(/10분 12초/)).toBeVisible()
  await click(confirm)
  expect(state.save.mock.calls[3][5]).toBe(updated)
  expect(screen.getByText(open)).toBeVisible()
  expect(state.present).toHaveBeenCalledTimes(1)
})

it("confirms exactly one original review, then only checks after a lost response", async () => {
  state.save.mockResolvedValueOnce(similar).mockRejectedValueOnce(new Error())
  await click(choose)
  await click(save)
  expect(screen.queryByText(save)).toBeNull()
  await click(confirm, 0)
  expect(state.save).toHaveBeenCalledTimes(1)
  await click(confirm)
  expect(state.save.mock.calls[1][5]).toBe(review)
  expect(state.save.mock.calls[1][3]).toEqual([row])
  state.check.mockResolvedValue(similar)
  await click(check)
  expect(state.check.mock.calls[0]).toHaveLength(5)
  expect(screen.getByText(check)).toBeEnabled()
  expect(state.save).toHaveBeenCalledTimes(2)
})

it("uses the real import proof once and reconciles a lost write without resending", async () => {
  const domain = await vi.importActual<typeof import("../domain/import/coros-journal")>("../domain/import/coros-journal")
  state.save.mockImplementation(domain.saveDeviceRows)
  state.check.mockImplementation(domain.checkDeviceRows)
  state.consent.mockResolvedValueOnce({ ok: false }).mockResolvedValue({
    ok: true, consent: { operationsReady: true, healthStorage: true, journalTextStorage: true, revision: state.revision },
  })
  const existing = { ...domain.corosEntry({ ...row, sport: "걷기" }, "synthetic-other", "HEALTH_CONNECT"),
    syncState: "synced", memo: "hidden-note", title: "hidden-title" }
  state.confirmed.mockReturnValue([existing])
  state.persist.mockRejectedValueOnce(new Error("lost"))
  await click(choose)
  await click(save)
  await click(save)
  expect(state.persist).not.toHaveBeenCalled()
  expect(screen.queryByText(/hidden-note|hidden-title|synthetic-other/)).toBeNull()
  await click(confirm)
  expect(state.persist).toHaveBeenCalledTimes(1)
  await click(check)
  state.confirmed.mockReturnValue([existing, { ...existing, id: "synthetic-new" }])
  await click(check)
  expect(screen.getByText(open)).toBeEnabled()
  expect(state.persist).toHaveBeenCalledTimes(1)
  expect(state.present).toHaveBeenCalledTimes(1)
})

it("discards a review on cancel", async () => {
  state.save.mockResolvedValue(similar)
  await click(choose)
  await click(save)
  await click("취소")
  expect(screen.getByText(choose)).toBeEnabled()
  expect(state.save).toHaveBeenCalledTimes(1)
})

it("announces both unavailable and rejected opens without exposing errors", async () => {
  state.save.mockResolvedValue(saved)
  state.open.mockResolvedValueOnce("UNAVAILABLE").mockRejectedValueOnce(new Error("private"))
  await click(choose)
  await click(save)
  for (let i = 0; i < 2; i++) {
    await click(open)
    expect(screen.getByRole("status")).toHaveTextContent("일지를 열지 못했어요")
    expect(screen.queryByText(/private/)).toBeNull()
  }
})

const losses = { owner: "other", generation: 3, revision: 4, held: true, deleted: true }
for (const [key, value] of Object.entries({ ...losses, paused: true })) {
  it("blocks open at click after a change to " + key, async () => {
    state.save.mockResolvedValue(saved)
    await click(choose)
    await click(save)
    Object.assign(state, { [key]: value })
    await click(open)
    expect(state.open).not.toHaveBeenCalled()
    expect(screen.queryByText(open)).toBeNull()
  })
  it("rejects a delayed open after a change to " + key, async () => {
    let finish!: (result: string) => void
    state.open.mockImplementation(() => new Promise(resolve => { finish = resolve }))
    state.save.mockResolvedValue(saved)
    await click(choose)
    await click(save)
    await click(open)
    const current = state.open.mock.calls[0][2]
    expect(current()).toBe(true)
    expect(screen.getByText(open)).toBeDisabled()
    Object.assign(state, { [key]: value })
    expect(current()).toBe(false)
    await act(async () => finish("UNAVAILABLE"))
    expect(screen.queryByRole("status")).toBeNull()
    expect(screen.queryByText(open)).toBeNull()
  })
  if (key !== "paused") it("invalidates confirmation after a change to " + key, async () => {
    state.save.mockResolvedValue(similar)
    await click(choose)
    await click(save)
    Object.assign(state, { [key]: value })
    await click(confirm)
    expect(state.save).toHaveBeenCalledTimes(1)
    expect(screen.queryByText(confirm)).toBeNull()
    expect(screen.queryByText(/선택한 운동:/)).toBeNull()
  })
}

it("preserves a draft review guard only until the next selection and rejects hidden or untrusted opens", async () => {
  state.save.mockResolvedValue(saved)
  state.open.mockResolvedValue("DRAFT_REVIEW")
  await click(choose)
  await click(save)
  await click(open, 0)
  const visibility = vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden")
  await click(open)
  expect(state.open).not.toHaveBeenCalled()
  visibility.mockRestore()
  await click(open)
  const current = state.open.mock.calls[0][2]
  expect(current()).toBe(true)
  await click(choose)
  expect(current()).toBe(false)
})

it.each([
  { ...similar, pending: 1 },
  { ...similar, reviews: [{ ...review, rowId: "another" }] },
  { ...similar, reasons: { similar: 1, deleted: 1 } },
  { ...similar, reasons: { similar: 1, conflict: 1 } },
  { ...similar, reasons: { similar: 1, unconfirmed: 1 } },
])("never confirms a blocked or mismatched review %#", async result => {
  state.save.mockResolvedValue(result)
  await click(choose)
  await click(save)
  expect(screen.queryByText(confirm)).toBeNull()
  expect(state.save).toHaveBeenCalledTimes(1)
})
