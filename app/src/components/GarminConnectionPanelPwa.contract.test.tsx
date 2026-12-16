import { cleanup, render, screen } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { GarminConnectionPanel } from "./GarminConnectionPanel"
import { GARMIN_VERSION, type GarminResult, type GarminTransport } from "../domain/account/garmin-integration"
import { homeScreenConnectionNotice } from "../domain/account/home-screen-connection"
import { setActiveLocalAccount } from "../domain/account/local-journal-ownership"
import { rememberStorageConsentRevision } from "../domain/account/storage-consent-revision"
import { syntheticGarminOwner as owner, syntheticGarminStatus as status } from "./GarminConnectionPanel.test-fixtures"

const displayMode = (matches: boolean) => vi.fn((query: string) => ({
  matches: matches && query === "(display-mode: standalone)", media: query, onchange: null,
  addEventListener: () => undefined, removeEventListener: () => undefined, addListener: () => undefined,
  removeListener: () => undefined, dispatchEvent: () => false,
})) as unknown as typeof window.matchMedia
const pendingTransport: GarminTransport = async (_owner, request) => {
  if (request.action === "status") return { ok: true, data: { ...status, pendingCount: 0, connection: { ...status.connection, state: "PENDING" } } as Extract<GarminResult, { ok: true }> ["data"] }
  return { ok: true, data: { schemaVersion: GARMIN_VERSION, connection: { ...status.connection, state: "PENDING" } } }
}

beforeEach(() => { sessionStorage.clear(); setActiveLocalAccount(owner); rememberStorageConsentRevision(owner, 2) })
afterEach(() => { cleanup(); setActiveLocalAccount(null); sessionStorage.clear(); vi.unstubAllGlobals(); vi.restoreAllMocks() })

describe("home screen shortcut guidance", () => {
  it("tells a standalone shortcut user to connect from a browser or the app", async () => {
    vi.stubGlobal("matchMedia", displayMode(true))
    render(<GarminConnectionPanel ownerId={owner} configured featureEnabled transport={pendingTransport} />)
    expect(await screen.findByText(homeScreenConnectionNotice.title)).toBeVisible()
    expect(screen.getByText(homeScreenConnectionNotice.body)).toBeVisible()
  })
  it("offers a retry for a pending request without shortcut guidance in a normal browser", async () => {
    vi.stubGlobal("matchMedia", displayMode(false))
    render(<GarminConnectionPanel ownerId={owner} configured featureEnabled transport={pendingTransport} />)
    expect(await screen.findByText("Garmin 다시 연결")).toBeVisible()
    expect(screen.queryByText(homeScreenConnectionNotice.title)).toBeNull()
  })
  it("keeps the first connection action in a normal browser with no prior attempt", async () => {
    vi.stubGlobal("matchMedia", displayMode(false))
    const disconnected: GarminTransport = async () => ({
      ok: true, data: { ...status, pendingCount: 0, connection: { ...status.connection, state: "DISCONNECTED" } },
    })
    render(<GarminConnectionPanel ownerId={owner} configured featureEnabled transport={disconnected} />)
    expect(await screen.findByText("Garmin 연결 시작")).toBeVisible()
    expect(screen.queryByText(homeScreenConnectionNotice.title)).toBeNull()
  })
  it("does not nag a standalone user whose connection is already active", async () => {
    vi.stubGlobal("matchMedia", displayMode(true))
    const transport: GarminTransport = async (_owner, request) => request.action === "status"
      ? { ok: true, data: status } : { ok: true, data: { schemaVersion: GARMIN_VERSION, items: [], nextCursor: null } }
    render(<GarminConnectionPanel ownerId={owner} configured featureEnabled transport={transport} />)
    expect(await screen.findByText("연결됨")).toBeVisible()
    expect(screen.queryByText(homeScreenConnectionNotice.title)).toBeNull()
  })
})
