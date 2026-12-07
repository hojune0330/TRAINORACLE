import { afterEach, describe, expect, it, vi } from "vitest"
import { hasNativeOAuthBridge, homeScreenConnectionNotice, homeScreenReturnNotice, isHomeScreenShortcut } from "./home-screen-connection"

const displayMode = (matches: boolean) => vi.fn((query: string) => ({
  matches: matches && query === "(display-mode: standalone)", media: query, onchange: null,
  addEventListener: () => undefined, removeEventListener: () => undefined, addListener: () => undefined,
  removeListener: () => undefined, dispatchEvent: () => false,
})) as unknown as typeof window.matchMedia

afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); delete (navigator as Navigator & { standalone?: boolean }).standalone })

describe("home screen connection guidance", () => {
  it("recognizes an installed web app but not a normal browser tab", () => {
    vi.stubGlobal("matchMedia", displayMode(false))
    expect(isHomeScreenShortcut()).toBe(false)
    vi.stubGlobal("matchMedia", displayMode(true))
    expect(isHomeScreenShortcut()).toBe(true)
  })
  it("recognizes the iOS standalone hint and tolerates a missing matchMedia", () => {
    vi.stubGlobal("matchMedia", displayMode(false))
    Object.defineProperty(navigator, "standalone", { configurable: true, value: true })
    expect(isHomeScreenShortcut()).toBe(true)
    delete (navigator as Navigator & { standalone?: boolean }).standalone
    vi.stubGlobal("matchMedia", vi.fn(() => { throw new Error("unsupported") }))
    expect(isHomeScreenShortcut()).toBe(false)
  })
  it("states the same browser-or-app guidance for panels and the return page", () => {
    expect(homeScreenConnectionNotice.title).toBe("브라우저나 앱에서 연결해 주세요")
    expect(homeScreenConnectionNotice.body).toContain("Safari나 Chrome 브라우저, 또는 TrainOracle 앱")
    expect(homeScreenReturnNotice).toContain("홈 화면 바로가기에서는 연결이 끝까지 이어지지 않을 수 있어요")
  })
  it("detects the native authorization bridge that needs no wake link", () => {
    expect(hasNativeOAuthBridge()).toBe(false)
    ;(window as Window & { trainOracleOAuth?: { openAuthorization(): Promise<void> } }).trainOracleOAuth = { openAuthorization: async () => undefined }
    expect(hasNativeOAuthBridge()).toBe(true)
    delete (window as Window & { trainOracleOAuth?: unknown }).trainOracleOAuth
  })
})
