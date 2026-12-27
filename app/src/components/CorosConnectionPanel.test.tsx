import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { CorosConnectionPanel } from "./CorosConnectionPanel"
import { setActiveLocalAccount } from "../domain/account/local-journal-ownership"
import { captureCorosMcpCallback, prepareCorosMcpRedirect, type CorosTransport } from "../domain/account/coros-mcp-integration"
import { armWearableReturn, openWearableAuthorization, watchWearableReturn } from "../domain/account/wearable-oauth-handoff"
import { StrictMode } from "react"
import { saveCorosRows, checkDeviceRows } from "../domain/import/coros-journal"

vi.mock("../domain/import/coros-journal", () => ({ saveCorosRows: vi.fn(), checkDeviceRows: vi.fn() }))
const reasons = { deleted: 0, similar: 0, incomplete: 0, failed: 0, conflict: 0, unconfirmed: 0 }

vi.mock("../domain/account/config", () => ({
  accountConfig: () => ({ url: "https://example.supabase.co", anonKey: "test-opaque-public-key" }),
}))

vi.mock("../domain/account/wearable-oauth-handoff", async importOriginal => ({
  ...await importOriginal<typeof import("../domain/account/wearable-oauth-handoff")>(),
  armWearableReturn: vi.fn(async () => {}),
  openWearableAuthorization: vi.fn(async () => {}),
  watchWearableReturn: vi.fn(() => () => {}),
}))

const owner = "938f9efa-7cea-467b-a9a6-54543a8b0a67"
const state = "x".repeat(43)
const authUrl = "https://mcpus.coros.com/oauth2/authorize?" + new URLSearchParams({
  state, response_type: "code", code_challenge: "y".repeat(43), code_challenge_method: "S256",
  redirect_uri: "https://example.supabase.co/functions/v1/coros-oauth-callback",
  client_id: "fake-client", scope: "mcp.tools", resource: "https://mcpus.coros.com/mcp",
})
const disconnected = { connected: false, pending: false, reauthRequired: false, region: null, generation: 0 }
const connected = { connected: true, pending: false, reauthRequired: false, region: "us" as const, generation: 1 }
const transport = vi.fn<CorosTransport>()
const navigate = vi.fn<(url: string) => void>()

beforeEach(() => {
  vi.stubEnv("VITE_FEATURE_COROS_MCP", "true")
  vi.stubEnv("VITE_KILL_COROS_MCP", "false")
  setActiveLocalAccount(owner)
})
afterEach(() => {
  cleanup()
  window.history.replaceState(null, "", "/")
  sessionStorage.clear()
  localStorage.removeItem("trainoracle.coros-connect.v1")
  setActiveLocalAccount(null)
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
})

describe("COROS connection UI", () => {
  it("has no COROS controls or network requests with the preview flag disabled", () => {
    vi.stubEnv("VITE_FEATURE_COROS_MCP", "false")
    render(<CorosConnectionPanel ownerId={owner} transport={transport} navigate={navigate} />)
    expect(screen.queryByRole("region", { name: "코로스" })).not.toBeInTheDocument()
    expect(transport).not.toHaveBeenCalled()
  })

  it("requires an explicit region and checked consent before navigating to COROS", async () => {
    transport.mockResolvedValueOnce({ ok: true, data: disconnected, revision: 4 })
      .mockResolvedValueOnce({ ok: true, data: { ...disconnected, pending: true, region: "us", generation: 1, authorizationUrl: authUrl }, revision: 4 })
    render(<CorosConnectionPanel ownerId={owner} transport={transport} navigate={navigate} />)
    const connect = await screen.findByRole("button", { name: "코로스 연결" })
    expect(connect).toBeDisabled()
    fireEvent.change(screen.getByRole("combobox", { name: "코로스 계정 지역" }), { target: { value: "us" } })
    expect(connect).toBeDisabled()
    fireEvent.click(screen.getByRole("checkbox", { name: /최근 운동을 불러오는 데 동의/ }))
    fireEvent.click(connect)
    await waitFor(() => expect(navigate).toHaveBeenCalledWith(authUrl))
    expect(transport.mock.calls[1]?.[1]).toEqual({ action: "connect", region: "us", consent: true })
  })

  it("finishes a same-tab OAuth callback once in StrictMode and does not sync automatically", async () => {
    prepareCorosMcpRedirect({ authorizationUrl: authUrl, region: "us", revision: 4, owner })
    window.history.replaceState(null, "", "/?coros_callback=1#state=" + state + "&code=test-code")
    captureCorosMcpCallback()
    transport.mockResolvedValueOnce({ ok: true, data: connected, revision: 4 })
    render(<StrictMode><CorosConnectionPanel ownerId={owner} transport={transport} navigate={navigate} /></StrictMode>)
    expect(await screen.findByRole("button", { name: "최근 운동 불러오기" })).toBeEnabled()
    expect(transport).toHaveBeenCalledOnce()
    expect(transport.mock.calls[0]?.[1]).toEqual({ action: "complete", state, code: "test-code" })
    expect(transport.mock.calls[0]?.[3]?.(5)).toBe(false)
  })

  it("arms the default browser handoff and completes a matching return during a status request", async () => {
    transport.mockResolvedValueOnce({ ok: true, data: disconnected, revision: 4 })
      .mockResolvedValueOnce({ ok: true, data: { ...disconnected, pending: true, authorizationUrl: authUrl }, revision: 4 })
      .mockImplementationOnce(() => new Promise(() => {}))
      .mockResolvedValueOnce({ ok: true, data: connected, revision: 4 })
    render(<CorosConnectionPanel ownerId={owner} transport={transport} />)
    const connect = await screen.findByRole("button", { name: "코로스 연결" })
    fireEvent.change(screen.getByRole("combobox", { name: "코로스 계정 지역" }), { target: { value: "us" } })
    fireEvent.click(screen.getByRole("checkbox", { name: /최근 운동을 불러오는 데 동의/ }))
    fireEvent.click(connect)
    await waitFor(() => expect(openWearableAuthorization).toHaveBeenCalledWith(authUrl))
    expect(armWearableReturn).toHaveBeenCalledWith("coros", state, expect.any(Number))
    expect(vi.mocked(armWearableReturn).mock.invocationCallOrder[0]).toBeLessThan(vi.mocked(openWearableAuthorization).mock.invocationCallOrder[0]!)

    const refresh = await screen.findByRole("button", { name: "현재 상태 확인" })
    await waitFor(() => expect(refresh).toBeEnabled())
    fireEvent.click(refresh)
    const statusSignal = transport.mock.calls[2]?.[2]
    const [, getState, receive] = vi.mocked(watchWearableReturn).mock.lastCall!
    expect(getState()).toBe(state)
    act(() => receive("z".repeat(43), "wrong-state"))
    expect(transport).toHaveBeenCalledTimes(3)
    act(() => receive(state, "test-return-code"))
    expect(statusSignal?.aborted).toBe(true)
    expect(await screen.findByText("코로스 계정을 연결했어요. 이제 운동을 불러올 수 있어요.")).toBeVisible()
    act(() => receive(state, "replayed-code"))
    expect(transport.mock.calls[3]?.[1]).toEqual({ action: "complete", state, code: "test-return-code" })
    expect(transport.mock.calls[3]?.[3]?.(5)).toBe(false)
    expect(transport).toHaveBeenCalledTimes(4)
    expect(JSON.stringify(sessionStorage)).not.toContain("test-return-code")
    expect(JSON.stringify(localStorage)).not.toContain("test-return-code")
  })

  it("does not use an expired browser return or transfer a live attempt across an account change", async () => {
    transport.mockResolvedValueOnce({ ok: true, data: disconnected, revision: 4 })
    const now = Date.now()
    const clock = vi.spyOn(Date, "now").mockReturnValue(now)
    prepareCorosMcpRedirect({ authorizationUrl: authUrl, region: "us", revision: 4, owner })
    render(<CorosConnectionPanel ownerId={owner} transport={transport} navigate={navigate} />)
    await screen.findByRole("button", { name: "코로스 연결" })
    const [, getState, receive] = vi.mocked(watchWearableReturn).mock.lastCall!
    expect(getState()).toBe(state)
    clock.mockReturnValue(now + 5 * 60 * 1000)
    expect(getState()).toBeNull()
    act(() => receive(state, null))
    expect(transport).toHaveBeenCalledTimes(1)

    clock.mockReturnValue(now)
    act(() => setActiveLocalAccount("a890874a-1891-4156-acce-6f6a7645d220"))
    expect(getState()).toBeNull()
    act(() => receive(state, "wrong-account-code"))
    expect(transport).toHaveBeenCalledTimes(1)
  })

  it("refreshes only after opt-in, throttles returns and pins the consent revision", async () => {
    const record = { id: "run", sport: "달리기", distanceM: 3500 } as const
    transport.mockResolvedValueOnce({ ok: true, data: connected, revision: 4 })
      .mockResolvedValueOnce({ ok: true, data: { records: [record, record] }, revision: 4 })
      .mockResolvedValueOnce({ ok: true, data: { records: [] }, revision: 4 })
    render(<CorosConnectionPanel ownerId={owner} transport={transport} />)
    fireEvent.click(await screen.findByRole("button", { name: "최근 운동 불러오기" }))
    const toggle = await screen.findByRole("checkbox", { name: /돌아오면/ })
    expect(screen.getAllByText("3.5 km")).toHaveLength(1)
    const now = Date.now()
    const clock = vi.spyOn(Date, "now").mockReturnValue(now + 70000)
    vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible")
    const resume = () => fireEvent(document, new Event("visibilitychange"))
    resume()
    expect(transport).toHaveBeenCalledTimes(2)
    fireEvent.click(toggle)
    clock.mockReturnValue(now + 2000)
    resume()
    expect(transport).toHaveBeenCalledTimes(2)
    clock.mockReturnValue(now + 70000)
    resume()
    resume()
    expect(await screen.findByText(/운동을 찾지 못했어요/)).toBeVisible()
    expect(transport).toHaveBeenCalledTimes(3)
    const guard = transport.mock.calls[2]?.[3]
    expect(guard?.(4)).toBe(true)
    expect(guard?.(5)).toBe(false)
    expect(screen.queryByText("3.5 km")).toBeNull()
  })

  it("saves only on request and opens the confirmed entry", async () => {
    const run = { id: "sample", sport: "달리기", startedAt: "2026-12-17T01:00:00Z", distanceM: 3000 } as const
    transport.mockResolvedValueOnce({ ok: true, data: connected, revision: 4 })
      .mockResolvedValueOnce({ ok: true, data: { records: [run] }, revision: 4 })
    const open = vi.fn(async () => "OPENED" as const)
    vi.mocked(saveCorosRows).mockResolvedValueOnce({ receipts: [{ id: "confirmed", date: "2026-12-17" }], pending: 0, reasons })
    render(<CorosConnectionPanel ownerId={owner} transport={transport} onOpenJournalRecord={open} />)
    fireEvent.click(await screen.findByRole("button", { name: "최근 운동 불러오기" }))
    const save = await screen.findByRole("button", { name: "새 운동을 일지에 저장" })
    expect(saveCorosRows).not.toHaveBeenCalled()
    fireEvent.click(save)
    fireEvent.click(await screen.findByRole("button", { name: /일지 열기/ }))
    expect(saveCorosRows).toHaveBeenCalledWith(owner, 4, [run], expect.any(Function))
    expect(open).toHaveBeenCalledWith("2026-12-17", "confirmed", expect.any(Function))
  })

  it("checks a delayed receipt without resubmitting the workout", async () => {
    const run = { id: "sample", sport: "달리기", startedAt: "2026-12-17T01:00:00Z", distanceM: 3000 } as const
    transport.mockResolvedValueOnce({ ok: true, data: connected, revision: 4 })
      .mockResolvedValueOnce({ ok: true, data: { records: [run] }, revision: 4 })
    vi.mocked(saveCorosRows).mockResolvedValueOnce({ receipts: [], pending: 1, reasons })
    vi.mocked(checkDeviceRows).mockResolvedValueOnce({ receipts: [{ id: "confirmed", date: "2026-12-17" }], pending: 0, reasons })
    render(<CorosConnectionPanel ownerId={owner} transport={transport} onOpenJournalRecord={vi.fn()} />)
    fireEvent.click(await screen.findByRole("button", { name: "최근 운동 불러오기" }))
    fireEvent.click(await screen.findByRole("button", { name: "새 운동을 일지에 저장" }))
    const check = await screen.findByRole("button", { name: "저장 상태 확인" })
    const writes = vi.mocked(saveCorosRows).mock.calls.length
    expect(screen.queryByRole("button", { name: /일지 열기/ })).toBeNull()
    fireEvent.click(check)
    await screen.findByRole("button", { name: /일지 열기/ })
    expect(saveCorosRows).toHaveBeenCalledTimes(writes)
    expect(checkDeviceRows).toHaveBeenCalledWith("COROS", owner, 4, [run], expect.any(Function))
  })

  it("shows the bounded manual preview without saving to the diary", async () => {
    transport.mockResolvedValueOnce({ ok: true, data: connected, revision: 4 })
      .mockResolvedValueOnce({ ok: true, data: { records: [{ id: "unique", sport: "달리기", distanceM: 3500 }] }, revision: 4 })
    render(<CorosConnectionPanel ownerId={owner} transport={transport} navigate={navigate} />)
    fireEvent.click(await screen.findByRole("button", { name: "최근 운동 불러오기" }))
    expect(await screen.findByText("3.5 km")).toBeVisible()
    expect(screen.queryByRole("button", { name: /저장/ })).not.toBeInTheDocument()
    expect(transport.mock.calls.map(call => call[1].action)).toEqual(["status", "sync"])
  })
})
