import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import {
  captureCorosMcpCallback, corosMcpEndpoint, hasCorosMcpCallback, isCorosMcpCallbackReloadBlocked, prepareCorosMcpRedirect, requestCorosMcp, takeCorosMcpCallback,
} from "./coros-mcp-integration"
import bootSource from "../../main.tsx?raw"
import appShellSource from "../../AppShell.tsx?raw"
import { setActiveLocalAccount } from "./local-journal-ownership"
import { supabase } from "./supabase-client"

vi.mock("./config", () => ({
  accountConfig: () => ({ url: "https://example.supabase.co", anonKey: "test-opaque-public-key" }),
}))
vi.mock("./supabase-client", () => ({ supabase: vi.fn() }))

const owner = "938f9efa-7cea-467b-a9a6-54543a8b0a67"
const other = "a890874a-1891-4156-acce-6f6a7645d220"
const state = "x".repeat(43)
const connected = { connected: true, pending: false, reauthRequired: false, region: "us", generation: 2 }
const authUrl = "https://mcpus.coros.com/oauth2/authorize?" + new URLSearchParams({
  state, response_type: "code", code_challenge: "y".repeat(43), code_challenge_method: "S256",
  redirect_uri: "https://example.supabase.co/functions/v1/coros-oauth-callback",
  client_id: "fake-client", scope: "mcp.tools", resource: "https://mcpus.coros.com/mcp",
})
const consent = { userId: owner, revision: 4, purposeVersion: "2026-10-05", healthStorage: true,
  journalTextStorage: true, decidedAt: null, operationsReady: true, liveErasedAt: null, backupStatus: null }
const getSession = vi.fn(), rpc = vi.fn(), unsubscribe = vi.fn()
const onAuthStateChange = vi.fn(() => ({ data: { subscription: { unsubscribe } } }))
const perform = vi.fn()

beforeEach(() => {
  vi.stubEnv("VITE_FEATURE_COROS_MCP", "true")
  vi.stubEnv("VITE_KILL_COROS_MCP", "false")
  vi.stubGlobal("fetch", perform)
  vi.mocked(supabase).mockResolvedValue({ auth: { getSession, onAuthStateChange }, rpc } as unknown as Awaited<ReturnType<typeof supabase>>)
  getSession.mockResolvedValue({ data: { session: { user: { id: owner }, access_token: "test-token" } }, error: null })
  rpc.mockResolvedValue({ data: consent, error: null })
  setActiveLocalAccount(owner)
})
afterEach(() => {
  takeCorosMcpCallback(owner)
  window.history.replaceState(null, "", "/")
  sessionStorage.clear()
  localStorage.removeItem("trainoracle.coros-connect.v1")
  setActiveLocalAccount(null)
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

describe("COROS preview gate and provider OAuth return", () => {
  it("captures the wearable return before general app authentication and routes it to Connections", () => {
    const begin = bootSource.indexOf("captureCorosMcpCallback()")
    expect(begin).toBeGreaterThan(-1)
    expect(begin).toBeLessThan(bootSource.indexOf("!capturePasswordAuthCallbackFromUrl()"))
    expect(appShellSource).toContain("hasGarminCallback() || hasCorosMcpCallback()")
    expect(appShellSource).toContain('hasWearableCallback() ? "connections" : "tools"')
  })
  it("fails closed by default and strips callback data before other auth, even with the feature off", async () => {
    vi.stubEnv("VITE_FEATURE_COROS_MCP", "")
    expect(corosMcpEndpoint()).toBeNull()
    window.history.replaceState(null, "", "/?coros_callback=1&code=also-remove#state=" + state + "&code=no-store")
    captureCorosMcpCallback()
    expect(location.search).toBe("")
    expect(location.hash).toBe("")
    expect(hasCorosMcpCallback()).toBe(false)
    expect(await requestCorosMcp(owner, { action: "status" }, new AbortController().signal)).toEqual({ ok: false, error: "DISABLED" })
    expect(perform).not.toHaveBeenCalled()
  })

  it("only redirects to the selected COROS region with the exact project callback and PKCE", () => {
    const bad = authUrl.replace("mcpus.coros.com/oauth2", "mcpeu.coros.com/oauth2")
    expect(prepareCorosMcpRedirect({ authorizationUrl: bad, owner, region: "us", revision: 4 })).toBeNull()
    expect(prepareCorosMcpRedirect({ authorizationUrl: authUrl + "&state=" + state, owner, region: "us", revision: 4 })).toBeNull()
    expect(prepareCorosMcpRedirect({ authorizationUrl: authUrl, owner, region: "us", revision: 4 })).toBe(authUrl)
  })

  it("holds only a single same-tab, same-owner return in memory and strips its data", () => {
    const input = { authorizationUrl: authUrl, owner, region: "us" as const, revision: 4 }
    expect(prepareCorosMcpRedirect(input)).toBe(authUrl)
    const callback = "/?coros_callback=1#state=" + state + "&code=test-code"
    window.history.replaceState(null, "", callback)
    captureCorosMcpCallback()
    expect(hasCorosMcpCallback()).toBe(true)
    expect(isCorosMcpCallbackReloadBlocked()).toBe(true)
    expect(location.hash).toBe("")
    expect(JSON.stringify(sessionStorage)).not.toContain("test-code")
    expect(takeCorosMcpCallback(other)).toBeNull()
    expect(isCorosMcpCallbackReloadBlocked()).toBe(false)
    expect(takeCorosMcpCallback(owner)).toBeNull()

    window.history.replaceState(null, "", callback)
    captureCorosMcpCallback()
    expect(takeCorosMcpCallback(owner)).toEqual({ request: { action: "complete", state, code: "test-code" }, revision: 4 })
    window.history.replaceState(null, "", callback)
    captureCorosMcpCallback()
    expect(takeCorosMcpCallback(owner)).toBeNull()
  })

  it("rejects a malformed or denied callback as appropriate, not as a successful connection", () => {
    prepareCorosMcpRedirect({ authorizationUrl: authUrl, owner, region: "us", revision: 4 })
    window.history.replaceState(null, "", "/?coros_callback=1#state=" + state + "&error=access_denied&code=unexpected")
    captureCorosMcpCallback()
    expect(takeCorosMcpCallback(owner)).toBeNull()

    window.history.replaceState(null, "", "/?coros_callback=1#state=" + state + "&error=access_denied")
    captureCorosMcpCallback()
    expect(takeCorosMcpCallback(owner)?.request).toEqual({ action: "complete", state, error: "access_denied" })
  })
})

describe("authenticated COROS transport", () => {
  it("never sends an Edge request when the JWT owner or current storage-consent receipt does not match", async () => {
    getSession.mockResolvedValueOnce({ data: { session: { user: { id: other }, access_token: "test-token" } }, error: null })
    expect(await requestCorosMcp(owner, { action: "status" }, new AbortController().signal)).toEqual({ ok: false, error: "AUTH_REQUIRED" })
    rpc.mockResolvedValueOnce({ data: { ...consent, healthStorage: false }, error: null })
    expect(await requestCorosMcp(owner, { action: "sync" }, new AbortController().signal)).toEqual({ ok: false, error: "STORAGE_CONSENT_REQUIRED" })
    expect(perform).not.toHaveBeenCalled()
  })

  it("does not release a preview response after an account scope change", async () => {
    perform.mockImplementationOnce(async () => {
      setActiveLocalAccount(other)
      return Response.json({ records: [{ id: "scope-owned-run", sport: "달리기" }] })
    })
    expect(await requestCorosMcp(owner, { action: "sync" }, new AbortController().signal)).toEqual({ ok: false, error: "STALE" })
  })

  it("does not borrow renewed consent for a pending OAuth callback", async () => {
    expect(await requestCorosMcp(owner, { action: "complete", state, code: "test-code" }, new AbortController().signal,
      revision => revision === 3)).toEqual({ ok: false, error: "CALLBACK_INVALID" })
    expect(perform).not.toHaveBeenCalled()
  })

  it("sends the scoped bearer and consent revision, never owner-supplied account metadata", async () => {
    perform.mockResolvedValueOnce(Response.json({ provider: "COROS_MCP", revocation: "unsupported", ...connected }))
    expect(await requestCorosMcp(owner, { action: "status" }, new AbortController().signal)).toEqual({ ok: true, revision: 4, data: connected })
    expect(perform).toHaveBeenCalledWith("https://example.supabase.co/functions/v1/coros-mcp", expect.objectContaining({
      body: '{"action":"status"}',
      headers: expect.objectContaining({ Authorization: "Bearer test-token", "x-trainoracle-storage-revision": "4" }),
      cache: "no-store",
    }))
    expect(unsubscribe).toHaveBeenCalledOnce()
  })

  it("accepts the exact server projection for a real-shaped Korean activity", async () => {
    const records = [{ id: "active-record-001", sport: "달리기", startedAt: "2026-12-05T11:19:00.000Z", distanceM: 6600.5, durationS: 2300 }]
    perform.mockResolvedValueOnce(Response.json({ records }))
    expect(await requestCorosMcp(owner, { action: "sync" }, new AbortController().signal)).toEqual({ ok: true, revision: 4, data: { records } })
  })

  it("never substitutes zero exercise records for unsupported output", async () => {
    perform.mockResolvedValueOnce(Response.json({ error: "UNSUPPORTED_FORMAT" }, { status: 422 }))
    expect(await requestCorosMcp(owner, { action: "sync" }, new AbortController().signal)).toEqual({ ok: false, error: "UNSUPPORTED_FORMAT" })
    perform.mockResolvedValueOnce(Response.json({ records: [{ sport: "running" }] }))
    expect(await requestCorosMcp(owner, { action: "sync" }, new AbortController().signal)).toEqual({ ok: false, error: "UNAVAILABLE" })
  })
})
