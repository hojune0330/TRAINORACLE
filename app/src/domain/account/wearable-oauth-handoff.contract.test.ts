import React from "react"
import { webcrypto } from "node:crypto"
import { act, cleanup, render, waitFor } from "@testing-library/react"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { GarminConnectionPanel } from "../../components/GarminConnectionPanel"
import { syntheticGarminOwner as owner, syntheticGarminStatus as status } from "../../components/GarminConnectionPanel.test-fixtures"
import { setActiveLocalAccount } from "./local-journal-ownership"
import { rememberStorageConsentRevision } from "./storage-consent-revision"
import { GARMIN_VERSION, pendingGarminState, readGarminCallback, rememberGarminAttempt } from "./garmin-integration"
import { captureExternalWearableReturn, depositWearableReturn, watchWearableReturn } from "./wearable-oauth-handoff"

const mocks = vi.hoisted(() => ({ auth: { getSession: vi.fn(), getUser: vi.fn(), onAuthStateChange: vi.fn() }, rpc: vi.fn() }))
vi.mock("./supabase-client", () => ({ supabase: async () => ({ auth: mocks.auth, rpc: mocks.rpc }) }))
vi.mock("./config", async importOriginal => ({ ...(await importOriginal<typeof import("./config")>()), accountConfig: () => ({ url: "https://company.example", anonKey: "synthetic-public-key" }) }))

const state = "x".repeat(43), code = "synthetic-one-time-code", key = "trainoracle.garmin.oauth.v1"
let mailbox = new Map<string, string>(), sends: Array<{ url: string; body: Record<string, string>; headers: Headers }>, stops: Array<() => void>

beforeEach(() => {
  vi.stubGlobal("crypto", webcrypto)
  vi.stubEnv("VITE_GARMIN_AUTHORIZATION_ORIGIN", "https://connect.garmin.com")
  vi.stubEnv("VITE_FEATURE_GARMIN_INTEGRATION", "true")
  vi.stubEnv("VITE_FEATURE_ACCOUNT_JOURNAL", "true")
  vi.stubEnv("VITE_GARMIN_INTEGRATION_URL", "https://company.example/api/garmin-integration")
  sessionStorage.clear(); localStorage.clear(); mailbox = new Map(); sends = []; stops = []
  setActiveLocalAccount(owner); rememberStorageConsentRevision(owner, 2)
  mocks.auth.getSession.mockResolvedValue({ data: { session: { user: { id: owner }, access_token: "synthetic-proof" } }, error: null })
  mocks.auth.getUser.mockResolvedValue({ data: { user: { id: owner } }, error: null })
  mocks.auth.onAuthStateChange.mockReturnValue({ data: { subscription: { unsubscribe: vi.fn() } } })
  mocks.rpc.mockImplementation((_method, payload) => ({ abortSignal: async (signal: AbortSignal) => ({ data: signal.aborted ? null : mailbox.get(payload.p_provider + ":" + payload.p_digest) ?? null, error: null }) }))
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input), body = JSON.parse(String(init?.body)) as Record<string, string>
    sends.push({ url, body, headers: new Headers(init?.headers) })
    if (url.endsWith("/deposit_wearable_oauth_return")) {
      if (!body.p_provider || !body.p_digest || !body.p_envelope) throw new Error("Missing return envelope fields")
      mailbox.set(body.p_provider + ":" + body.p_digest, body.p_envelope)
      return new Response(null, { status: 204 })
    }
    if (body.action === "complete") return new Response(JSON.stringify({ schemaVersion: GARMIN_VERSION, connection: status.connection }))
    if (body.action === "status") return new Response(JSON.stringify(status))
    return new Response(JSON.stringify({ schemaVersion: GARMIN_VERSION, items: [], nextCursor: null }))
  }))
})
afterEach(() => {
  stops.forEach(stop => stop()); cleanup(); readGarminCallback(owner); setActiveLocalAccount(null)
  sessionStorage.clear(); localStorage.clear(); window.history.replaceState(null, "", "/"); vi.unstubAllGlobals(); vi.unstubAllEnvs(); vi.clearAllMocks()
})

async function crossBrowserReturn(callbackCode: string | null = code) {
  expect(rememberGarminAttempt(owner, { schemaVersion: GARMIN_VERSION, state,
    authorizationUrl: `https://connect.garmin.com/oauth2Confirm?state=${state}&response_type=code&code_challenge_method=S256`,
    expiresAt: new Date(Date.now() + 300000).toISOString() })).toBe(true)
  const originalSession = sessionStorage.getItem(key)!, originalLocal = localStorage.getItem(key)!
  sessionStorage.removeItem(key); localStorage.removeItem(key)
  window.history.replaceState(null, "", `/?garmin_callback=1&${callbackCode === null ? "error=access_denied" : `code=${callbackCode}`}&state=${state}`)
  const captured = captureExternalWearableReturn(true)
  expect(captured).toEqual({ provider: "garmin", state, code: callbackCode })
  expect(window.location.search).toBe("")
  if (!captured || captured === "invalid") throw new Error("synthetic callback was invalid")
  await depositWearableReturn(captured)
  const deposit = sends[0]!.body
  expect(deposit.p_envelope).not.toContain(callbackCode ?? "access_denied")
  expect(deposit.p_digest).not.toBe(state)
  sessionStorage.setItem(key, originalSession); localStorage.setItem(key, originalLocal)
}

it("decrypts a separate browser return and sends one authenticated complete", async () => {
  await crossBrowserReturn()
  render(React.createElement(GarminConnectionPanel, { ownerId: owner, configured: true, featureEnabled: true }))
  await waitFor(() => expect(sends.filter(x => x.body.action === "complete")).toHaveLength(1))
  expect(sends.find(x => x.body.action === "complete")?.body).toEqual({ action: "complete", code, state })
  expect(sends.find(x => x.body.action === "complete")?.headers.get("Authorization")).toBe("Bearer synthetic-proof")
  await act(async () => { window.dispatchEvent(new Event("focus")); window.dispatchEvent(new Event("trainoracle:oauth-resume")) })
  expect(sends.filter(x => x.body.action === "complete")).toHaveLength(1)
  expect(mocks.auth.getUser).toHaveBeenCalledWith("synthetic-proof")
})

it("never dispatches a cancelled approval and cannot read it as a different provider", async () => {
  await crossBrowserReturn(null)
  const result = vi.fn()
  stops.push(watchWearableReturn("coros", () => state, result))
  render(React.createElement(GarminConnectionPanel, { ownerId: owner, configured: true, featureEnabled: true }))
  await waitFor(() => expect(localStorage.getItem(key)).toBeNull())
  expect(result).not.toHaveBeenCalled()
  expect(sends.filter(x => x.body.action === "complete")).toHaveLength(0)
})

it("does not release a pending return to a different owner or after attempt expiry", async () => {
  await crossBrowserReturn()
  expect(pendingGarminState("different-owner")).toBeNull()
  const result = vi.fn()
  stops.push(watchWearableReturn("garmin", () => pendingGarminState("different-owner"), result))
  const expired = JSON.stringify({ owner, state, expiresAt: new Date(Date.now() - 1).toISOString() })
  sessionStorage.setItem(key, expired); localStorage.setItem(key, expired)
  stops.push(watchWearableReturn("garmin", () => pendingGarminState(owner), result))
  await act(async () => { window.dispatchEvent(new Event("focus")) })
  expect(result).not.toHaveBeenCalled()
  expect(sends.filter(x => x.body.action === "complete")).toHaveLength(0)
})
