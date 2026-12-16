import { cleanup, render, screen, waitFor } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"
import { homeScreenReturnNotice } from "../domain/account/home-screen-connection"

vi.mock("../domain/account/wearable-oauth-handoff", async importOriginal => ({
  ...await importOriginal<typeof import("../domain/account/wearable-oauth-handoff")>(),
  depositWearableReturn: vi.fn(async () => undefined),
  canFinishWearableReturnHere: vi.fn(async () => false),
}))

const { WearableOAuthReturn } = await import("./WearableOAuthReturn")
const result = { provider: "garmin" as const, state: "x".repeat(43), code: "synthetic-code" }
const displayMode = (matches: boolean) => vi.fn((query: string) => ({
  matches: matches && query === "(display-mode: standalone)", media: query, onchange: null,
  addEventListener: () => undefined, removeEventListener: () => undefined, addListener: () => undefined,
  removeListener: () => undefined, dispatchEvent: () => false,
})) as unknown as typeof window.matchMedia

const garmin = "trainoracle.garmin.oauth.v1", coros = "trainoracle.coros-connect.v1"
const save = (key: string, state: string, offset = 120000) =>
  localStorage.setItem(key, JSON.stringify({ state, owner: "synthetic", expiresAt: Date.now() + offset }))
afterEach(() => {
  cleanup()
  for (const key of [garmin, coros]) { localStorage.removeItem(key); sessionStorage.removeItem(key) }
  vi.unstubAllGlobals(); vi.restoreAllMocks()
})

describe("wearable return page", () => {
  it("offers the wake link to a normal mobile browser", async () => {
    vi.stubGlobal("matchMedia", displayMode(false))
    render(<WearableOAuthReturn result={result} />)
    expect(await screen.findByRole("link", { name: "설치한 앱 열기" })).toHaveAttribute("href", "io.trainoracle.app://oauth/return")
    expect(screen.queryByText(homeScreenReturnNotice)).toBeNull()
  })
  it("asks a home-screen shortcut user to start again in a browser or the app and hides the wake link", async () => {
    vi.stubGlobal("matchMedia", displayMode(true))
    render(<WearableOAuthReturn result={result} />)
    expect(await screen.findByText(homeScreenReturnNotice)).toBeVisible()
    await waitFor(() => expect(screen.queryByRole("link", { name: "설치한 앱 열기" })).toBeNull())
  })
  it("points the same browser at its own pending result instead of the app scheme", async () => {
    vi.stubGlobal("matchMedia", displayMode(false))
    save(garmin, result.state)
    render(<WearableOAuthReturn result={result} />)
    expect(await screen.findByRole("link", { name: "이 브라우저에서 확인" })).toHaveAttribute("href", "/")
    expect(screen.queryByRole("link", { name: "설치한 앱 열기" })).toBeNull()
  })
  it.each([
    [garmin, "y".repeat(43), 120000],
    [coros, result.state, 120000],
    [garmin, result.state, -1000],
  ] as const)("keeps the app return available for an unrelated or expired %s request", async (key, state, offset) => {
    vi.stubGlobal("matchMedia", displayMode(false))
    save(key, state, offset)
    render(<WearableOAuthReturn result={result} />)
    const link = await screen.findByRole("link", { name: "설치한 앱 열기" })
    expect(link).toHaveAttribute("href", "io.trainoracle.app://oauth/return")
    expect(screen.queryByRole("link", { name: "이 브라우저에서 확인" })).toBeNull()
    expect(screen.getByText(/계속 대기 중이면/)).toBeVisible()
  })
  it("distinguishes cancellation from waiting for account confirmation", async () => {
    render(<WearableOAuthReturn result={{ ...result, code: null }} />)
    expect(await screen.findByText(/승인을 취소했어요/)).toBeVisible()
    expect(screen.queryByText(/연결됨/)).toBeNull()
  })
})
