import { cleanup, render, screen, waitFor } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"
import { homeScreenReturnNotice } from "../domain/account/home-screen-connection"

const hasPending = vi.fn(() => false)
vi.mock("../domain/account/wearable-oauth-handoff", () => ({
  depositWearableReturn: vi.fn(async () => undefined),
  canFinishWearableReturnHere: vi.fn(async () => false),
  hasPendingWearableReturn: () => hasPending(),
  wearableWakeUrl: "io.trainoracle.app://oauth/return",
}))

const { WearableOAuthReturn } = await import("./WearableOAuthReturn")
const result = { provider: "garmin" as const, state: "x".repeat(43), code: "synthetic-code" }
const displayMode = (matches: boolean) => vi.fn((query: string) => ({
  matches: matches && query === "(display-mode: standalone)", media: query, onchange: null,
  addEventListener: () => undefined, removeEventListener: () => undefined, addListener: () => undefined,
  removeListener: () => undefined, dispatchEvent: () => false,
})) as unknown as typeof window.matchMedia

afterEach(() => { cleanup(); hasPending.mockReturnValue(false); vi.unstubAllGlobals(); vi.restoreAllMocks() })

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
    hasPending.mockReturnValue(true)
    render(<WearableOAuthReturn result={result} />)
    expect(await screen.findByRole("link", { name: "이 브라우저에서 확인" })).toHaveAttribute("href", "/")
    expect(screen.queryByRole("link", { name: "설치한 앱 열기" })).toBeNull()
  })
})
