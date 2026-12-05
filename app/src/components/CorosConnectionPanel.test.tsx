import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { CorosConnectionPanel } from "./CorosConnectionPanel"
import { setActiveLocalAccount } from "../domain/account/local-journal-ownership"
import { captureCorosMcpCallback, prepareCorosMcpRedirect, type CorosTransport } from "../domain/account/coros-mcp-integration"
import { StrictMode } from "react"

vi.mock("../domain/account/config", () => ({
  accountConfig: () => ({ url: "https://example.supabase.co", anonKey: "test-opaque-public-key" }),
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
  setActiveLocalAccount(null)
  vi.unstubAllEnvs()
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
