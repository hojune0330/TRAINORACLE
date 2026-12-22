import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { GarminConnectionPanel } from "./GarminConnectionPanel"
import { GarminJournalPreview } from "./GarminActivityDetail"
import { GARMIN_VERSION, type GarminItem, type GarminTransport, type GarminResult } from "../domain/account/garmin-integration"
import { syntheticGarminOwner as owner, syntheticGarminItem as item, syntheticGarminStatus as status, syntheticGarminReceipt as receipt } from "./GarminConnectionPanel.test-fixtures"
import { activeLocalAccount, setActiveLocalAccount } from "../domain/account/local-journal-ownership"
import { rememberStorageConsentRevision } from "../domain/account/storage-consent-revision"
import { startVerifiedAccountScope } from "../domain/account/verified-account-scope"

beforeEach(() => { sessionStorage.clear(); setActiveLocalAccount(owner); rememberStorageConsentRevision(owner, 2) })
afterEach(() => { cleanup(); setActiveLocalAccount(null); vi.restoreAllMocks() })
const success = (data: Extract<GarminResult, { ok: true }>["data"]): GarminResult => ({ ok: true, data })
const experience = { saveMode: "AUTO" as const, preferenceRevision: 1, lastSavedAt: null, reviewRequiredCount: 0, reconnectRequired: false }
const saved: GarminItem = { ...item, state: "CONFIRMED", documentId: receipt.documentId, journalEntryId: receipt.journalEntryId, journalDate: receipt.date, savedAutomatically: true }

it("shows the first saved workout automatically and opens its exact journal", async () => {
  let rows: GarminItem[] = []
  const open = vi.fn(async () => "OPENED" as const), openImport = vi.fn()
  const transport: GarminTransport = async (_owner, request) => request.action === "status" ? success({ ...status, connection: { ...status.connection, lastSyncAt: null }, experience })
    : success({ schemaVersion: GARMIN_VERSION, items: rows, nextCursor: null })
  render(<GarminConnectionPanel ownerId={owner} configured featureEnabled transport={transport} onOpenJournalRecord={open} onOpenImport={openImport} />)
  await screen.findByText("아직 받은 운동이 없어요")
  expect(screen.getByText(/워치를 Garmin Connect 앱과 동기화/)).toBeVisible()
  expect(screen.queryByRole("checkbox", { name: /운동 범위를 확인/ })).toBeNull()
  fireEvent.click(screen.getByRole("button", { name: "이전 운동 한 번에 가져오기" }))
  expect(openImport).toHaveBeenCalledOnce()
  expect(screen.getByRole("link", { name: /Garmin Connect에서 확인/ })).toHaveAttribute("href", "https://connect.garmin.com/modern/activities")
  rows = [saved]
  await act(async () => window.dispatchEvent(new Event("focus")))
  fireEvent.click(await screen.findByRole("button", { name: "저장한 일지 열기" }))
  expect(open).toHaveBeenCalledWith(receipt.date, receipt.journalEntryId, expect.any(Function))
  expect(screen.queryByText("아직 받은 운동이 없어요")).toBeNull()
  expect(screen.getByLabelText("받은 운동 현황")).toHaveTextContent("받은 운동1개일지에 저장1개확인 필요0개")
  expect(screen.queryByRole("button", { name: "새 기록 확인" })).toBeNull()
})

it.each(["받은 운동", "저장된 운동"])("opens a confirmed workout and its journal, then returns to %s", async list => {
  const open = vi.fn(async () => "OPENED" as const)
  const other = { ...saved, inboxId: "other-activity", journalEntryId: "other-journal", documentId: "other-document" }
  const transport: GarminTransport = async (_owner, request) => request.action === "status"
    ? success({ ...status, pendingCount: 0, experience })
    : success({ schemaVersion: GARMIN_VERSION, items: [other, saved], nextCursor: null })
  render(<div className="app-scroll-region"><GarminConnectionPanel ownerId={owner} configured featureEnabled transport={transport} onOpenJournalRecord={open} /></div>)
  if (list === "저장된 운동") fireEvent.click(await screen.findByRole("button", { name: "저장된 운동 보기" }))
  expect(await screen.findByRole("heading", { name: list })).toBeVisible()
  const secondDetail = () => {
    const buttons = screen.getAllByRole("button", { name: "운동 상세 보기" })
    expect(buttons).toHaveLength(2)
    const second = buttons[1]
    if (!second) throw new Error("Missing second workout detail action")
    return second
  }
  fireEvent.click(secondDetail())
  expect(await screen.findByRole("heading", { name: "운동 상세" })).toBeVisible()
  await act(async () => { fireEvent.click(screen.getByRole("button", { name: "저장한 일지 열기" })) })
  expect(open).toHaveBeenCalledWith(receipt.date, receipt.journalEntryId, expect.any(Function))
  fireEvent.click(screen.getByRole("button", { name: "뒤로" }))
  await waitFor(() => expect(secondDetail()).toHaveFocus())
  expect(screen.getByRole("heading", { name: list })).toBeVisible()
  expect(screen.queryByRole("heading", { name: "운동 상세" })).toBeNull()
})

it.each(["repeat", "relogin", "denied", "revision", "epoch", "consent", "laterPage", "newRevision", "otherDocument", "otherInbox", "reviewRequired", "lostConsent", "missing"])("rechecks the server before resuming a saved graph after another tab signs in (%s)", async scenario => {
  const user = { id: owner, email: null, phone: null, provider: null }
  let notify!: () => void, resumed = false, checks = 0
  const stop = startVerifiedAccountScope(() => {}, {
    currentUser: async () => { checks++; return user },
    onAuthChange: (listener, options) => {
      notify = () => {
        if (scenario !== "relogin") options?.onRepeatedSignIn?.(owner)
        listener(user)
      }
      return () => {}
    },
    loadPrivateProfileSetupStatus: async () => ({ ok: true, ready: !(resumed && scenario === "denied") }),
    loadStorageConsent: async () => { if (resumed && scenario === "consent") rememberStorageConsentRevision(owner, 3) },
    setActiveLocalAccount, setAccountAuthState: () => {}, isQuarantined: () => false, subscribeQuarantine: () => () => {},
  })
  const newer = { ...saved, inboxId: "abcde000-0000-4000-8000-000000000020", documentId: "abcde000-0000-4000-8000-000000000021" }
  const paged = ["laterPage", "newRevision", "otherDocument", "otherInbox", "reviewRequired", "lostConsent", "missing", "epoch", "consent", "relogin"].includes(scenario)
  let reads = 0
  const transport: GarminTransport = async (_owner, request) => {
    if (request.action === "status") return success({ ...status, connection: resumed && scenario === "epoch" ? { ...status.connection, epoch: "abcde000-0000-4000-8000-000000000010" } : status.connection, pendingCount: 0, experience })
    if (request.action === "read") {
      reads++
      expect(request).toEqual({ action: "read", documentId: saved.documentId, experience: true })
      if (scenario === "missing") return { ok: false, code: "UNAVAILABLE" }
      if (scenario === "lostConsent") rememberStorageConsentRevision(owner, 3)
      return success({ schemaVersion: GARMIN_VERSION, item: {
        ...saved, revision: scenario === "newRevision" ? saved.revision + 1 : saved.revision,
        documentId: scenario === "otherDocument" ? newer.documentId : saved.documentId,
        inboxId: scenario === "otherInbox" ? newer.inboxId : saved.inboxId, reviewRequired: scenario === "reviewRequired",
      } })
    }
    if (resumed && paged && request.action === "inbox" && !request.cursor)
      return success({ schemaVersion: GARMIN_VERSION, items: [newer], nextCursor: newer.inboxId })
    return success({ schemaVersion: GARMIN_VERSION, items: [resumed && scenario === "revision" ? { ...saved, revision: saved.revision + 1 } : saved], nextCursor: null })
  }
  const panel = () => render(<div className="app-scroll-region"><GarminConnectionPanel ownerId={owner} configured featureEnabled transport={transport} /></div>)
  try {
    await waitFor(() => expect(activeLocalAccount()).toBe(owner))
    // Initial session lookup, identity check, profile check and consent check.
    expect(checks).toBe(4)
    const first = panel()
    fireEvent.click(await screen.findByRole("button", { name: "저장된 운동 보기" }))
    fireEvent.click(screen.getByRole("button", { name: "운동 상세 보기" }))
    fireEvent.click(screen.getByRole("tab", { name: "그래프" }))
    expect(screen.getByRole("tab", { name: "그래프" })).toHaveAttribute("aria-selected", "true")
    resumed = true
    act(() => { notify(); expect(activeLocalAccount()).toBeNull(); first.unmount() })
    expect(screen.queryByRole("tab", { name: "그래프" })).toBeNull()
    await waitFor(() => expect(checks).toBe(scenario === "denied" ? 5 : 7))
    if (scenario === "denied") { expect(activeLocalAccount()).toBeNull(); return }
    expect(activeLocalAccount()).toBe(owner)
    panel()
    if (scenario === "repeat" || scenario === "laterPage") {
      expect(await screen.findByRole("tab", { name: "그래프" })).toHaveAttribute("aria-selected", "true")
      fireEvent.click(screen.getByRole("button", { name: "뒤로" }))
      if (scenario === "laterPage") {
        expect(await screen.findAllByRole("button", { name: "운동 상세 보기" })).toHaveLength(2)
        fireEvent.click(screen.getByRole("button", { name: "받은 기록 20개 더 보기" }))
        await waitFor(() => expect(screen.queryByRole("button", { name: "받은 기록 20개 더 보기" })).toBeNull())
        expect(screen.getAllByRole("button", { name: "운동 상세 보기" })).toHaveLength(2)
      } else expect(await screen.findByRole("button", { name: "운동 상세 보기" })).toBeVisible()
      expect(screen.getByRole("heading", { name: "저장된 운동" })).toBeVisible()
    } else {
      expect(await screen.findByRole("button", { name: "운동 상세 보기" })).toBeVisible()
      expect(screen.queryByRole("tab", { name: "그래프" })).toBeNull()
    }
    expect(reads).toBe(paged && !["epoch", "consent", "relogin"].includes(scenario) ? 1 : 0)
  } finally { act(() => { stop() }) }
})

it("does not replace a review opened while a passive inbox request is in flight", async () => {
  let resolve!: (result: GarminResult) => void
  let inboxCalls = 0
  const transport: GarminTransport = async (_owner, request) => request.action === "status" ? success(status)
    : ++inboxCalls === 1 ? success({ schemaVersion: GARMIN_VERSION, items: [item], nextCursor: null }) : new Promise(done => { resolve = done })
  render(<GarminConnectionPanel ownerId={owner} configured featureEnabled transport={transport} />)
  await screen.findByRole("button", { name: "기록 확인" })
  await act(async () => window.dispatchEvent(new Event("focus")))
  await waitFor(() => expect(resolve).toBeTypeOf("function"))
  fireEvent.click(screen.getByRole("button", { name: "기록 확인" }))
  fireEvent.click(screen.getByRole("checkbox", { name: "이 운동의 시작 시각과 수치를 확인했어요" }))
  await act(async () => resolve(success({ schemaVersion: GARMIN_VERSION, items: [{ ...item, revision: 2 }], nextCursor: null })))
  expect(screen.getByRole("checkbox", { name: "이 운동의 시작 시각과 수치를 확인했어요" })).toBeChecked()
  expect(screen.getByRole("button", { name: "새 기록 확인" })).toBeVisible()
})

it("does not mistake a TrainOracle login failure for Garmin revocation", async () => {
  const login = vi.fn()
  render(<GarminConnectionPanel ownerId={owner} configured featureEnabled transport={async () => ({ ok: false, code: "AUTH_REQUIRED" })} onOpenAccount={login} />)
  fireEvent.click(await screen.findByRole("button", { name: "TrainOracle 로그인 확인" }))
  expect(login).toHaveBeenCalledOnce()
  expect(screen.queryByRole("button", { name: "Garmin 다시 연결" })).toBeNull()
})

it.each([null, 3600])("explains an UNKNOWN duration only after a verified non-null auto-save source (%s)", async seconds => {
  const record = { ...saved, observation: { ...item.observation!, durationSeconds: seconds } }
  const transport = vi.fn<GarminTransport>(async () => success({ schemaVersion: GARMIN_VERSION, item: record }))
  render(<GarminJournalPreview ownerId={owner} documentId={receipt.documentId} durationMissing transport={transport} />)
  await screen.findByText("운동 상세", { selector: "summary" })
  expect(transport).toHaveBeenCalledTimes(1)
  if (seconds === null) expect(screen.queryByText("시간 기준 확인 필요")).toBeNull()
  else {
    expect(screen.getByText("시간 기준 확인 필요")).toBeVisible()
    fireEvent.click(screen.getByRole("button", { name: "Garmin 원본 시간 보기" }))
    expect(await screen.findByRole("heading", { name: "운동 상세" })).toBeVisible()
    expect(screen.getByText("1시간 0분 0초", { selector: "dd" })).toBeVisible()
  }
})

it("does not explain a missing journal time from an unverified or revised source", async () => {
  render(<GarminJournalPreview ownerId={owner} documentId={receipt.documentId} durationMissing transport={async () => success({ schemaVersion: GARMIN_VERSION, item: { ...saved, state: "CONFLICT" } })} />)
  await screen.findByText("원본 확인을 완료하지 못했어요")
  expect(screen.queryByText("시간 기준 확인 필요")).toBeNull()
})

it("restores the app scroll region when returning from a workout review", async () => {
  render(<div className="app-scroll-region"><GarminConnectionPanel ownerId={owner} configured featureEnabled transport={async (_owner, request) => request.action === "status" ? success(status) : success({ schemaVersion: GARMIN_VERSION, items: [item], nextCursor: null })} /></div>)
  const region = document.querySelector(".app-scroll-region")!
  await screen.findByRole("button", { name: "기록 확인" })
  region.scrollTop = 280
  fireEvent.click(screen.getByRole("button", { name: "기록 확인" }))
  region.scrollTop = 20
  await act(async () => { window.history.back(); await new Promise(resolve => setTimeout(resolve, 40)) })
  await waitFor(() => expect(region.scrollTop).toBe(280))
})
