import { act, cleanup, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { JournalEntry } from "../../domain/journal-schema"
import { setActiveLocalAccount } from "../../domain/account/local-journal-ownership"
import { resetAccountJournalProjection, setAccountJournalProjectionStatus } from "../../domain/account/account-journal-projection"
import { setAccountAuthState } from "../../domain/account/account-auth-state"
import { JOURNAL_STORAGE_KEY } from "../../domain/journal-storage-keys"
import { initializeCanonicalJournalFixture } from "../../test/canonical-journal-fixture"
import { EntryChooser } from "./EntryChooser"

vi.mock("../../domain/account/config", async importOriginal => ({
  ...await importOriginal<typeof import("../../domain/account/config")>(),
  accountFeatureEnabled: () => true,
}))

const STORAGE_KEY = JOURNAL_STORAGE_KEY
const DATE = "2026-10-12"
const ENTRY = {
  id: "synthetic-chooser-entry", kind: "post-session", date: "2026-10-11", savedAt: "2026-10-11T01:00:00Z",
  syncState: "local", system: "base", title: "", distanceKm: "3", durationMin: "20", avgPace: "", rpe: 3, memo: "",
} satisfies JournalEntry
const guide = () => document.querySelector('img[src$="mari-journal-guide.webp"]')

beforeEach(async () => {
  localStorage.clear(); setActiveLocalAccount(null); resetAccountJournalProjection(null); setAccountAuthState("GUEST")
  await initializeCanonicalJournalFixture()
  vi.useFakeTimers(); vi.setSystemTime(new Date("2026-10-12T12:00:00Z"))
})
afterEach(() => {
  cleanup(); vi.restoreAllMocks(); vi.useRealTimers()
  setActiveLocalAccount(null); resetAccountJournalProjection(null); setAccountAuthState("RESOLVING"); localStorage.clear()
})

describe("entry chooser confirmed-first journal guard", () => {
  it("offers the first-journal guide only after a confirmed empty read and keeps all entry destinations", async () => {
    vi.useRealTimers()
    const pick = vi.fn(), openImport = vi.fn()
    render(<EntryChooser targetDate={DATE} onPick={pick} onOpenImport={openImport} />)
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1)
    expect(screen.getByRole("heading", { level: 1, name: "새 일지" })).toBeVisible()
    const prompt = screen.getByRole("heading", { level: 2, name: "무엇을 기록할까요?" })
    expect(prompt).toHaveClass("app-heading--screen", "app-heading--accent")
    expect(prompt).toHaveFocus()
    expect(screen.queryByText(/첫 일지예요/)).toBeNull()
    expect(guide()).not.toBeNull()
    expect(screen.getAllByRole("button").slice(1).map(button => button.querySelector(".category-card__title")?.textContent))
      .toEqual(["운동 가져오기", "직접 기록하기", "컨디션 메모"])
    fireEvent.click(screen.getByTestId("entry-choice-evening"))
    expect(pick).toHaveBeenCalledWith("evening")
    fireEvent.click(screen.getByRole("button", { name: "운동 가져오기" }))
    expect(openImport).toHaveBeenCalledOnce()
    expect(screen.getByRole("button", { name: "운동 가져오기" })).toBeVisible()
    fireEvent.click(screen.getByRole("button", { name: "직접 기록하기" }))
    expect(screen.getByRole("heading", { name: "어떻게 기록할까요?" })).toHaveFocus()
    for (const type of ["quick-session", "post-session", "race"]) {
      fireEvent.click(screen.getByTestId(`entry-choice-${type}`))
      expect(pick).toHaveBeenLastCalledWith(type)
    }
    window.history.back()
    expect(await screen.findByRole("button", { name: "직접 기록하기" })).toHaveFocus()
  })

  it("returns from manual choices before leaving the chooser", async () => {
    vi.useRealTimers()
    const back = vi.fn()
    render(<EntryChooser onBack={back} onOpenImport={vi.fn()} />)
    fireEvent.click(screen.getByRole("button", { name: "직접 기록하기" }))
    fireEvent.click(screen.getByRole("button", { name: /뒤로/ }))
    expect(await screen.findByRole("button", { name: "직접 기록하기" })).toHaveFocus()
    expect(back).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole("button", { name: /뒤로/ }))
    expect(back).toHaveBeenCalledOnce()
  })

  it.each(["malformed", "read-failure"] as const)("does not present %s local storage as the first journal", failure => {
    if (failure === "malformed") localStorage.setItem(STORAGE_KEY, "{")
    else {
      const read = Storage.prototype.getItem
      vi.spyOn(Storage.prototype, "getItem").mockImplementation(function (this: Storage, key: string) {
        if (key === STORAGE_KEY) throw new Error("synthetic unreadable journal")
        return read.call(this, key)
      })
    }
    const pick = vi.fn()
    render(<EntryChooser targetDate={DATE} onPick={pick} />)
    expect(screen.getByRole("alert")).toHaveTextContent("기록을 불러오지 못했어요")
    expect(screen.queryByText(/첫 일지예요/)).toBeNull()
    expect(guide()).toBeNull()
    fireEvent.click(screen.getByTestId("entry-choice-quick-session"))
    expect(pick).toHaveBeenCalledWith("quick-session")
  })

  it("does not call an unconfirmed target date empty when another valid entry survives a partial local read", () => {
    localStorage.setItem(STORAGE_KEY, JSON.stringify([ENTRY, { kind: "synthetic-invalid" }]))
    render(<EntryChooser targetDate={DATE} />)
    expect(screen.getByRole("status")).toHaveTextContent("기록의 최신 상태를 확인하지 못했어요")
    expect(screen.queryByText(/첫 일지예요/)).toBeNull()
    expect(guide()).toBeNull()
  })

  it("keeps LOADING distinct from first and refreshes only when the existing snapshot becomes READY", () => {
    const owner = "synthetic-chooser-owner"
    setActiveLocalAccount(owner); resetAccountJournalProjection(owner)
    const pick = vi.fn(), openImport = vi.fn()
    render(<EntryChooser targetDate={DATE} onPick={pick} onOpenImport={openImport} />)
    expect(screen.getByRole("status")).toHaveTextContent("기록을 불러오는 중이에요")
    expect(screen.queryByText(/첫 일지예요/)).toBeNull()
    expect(guide()).toBeNull()
    fireEvent.click(screen.getByTestId("entry-choice-evening"))
    fireEvent.click(screen.getByRole("button", { name: "운동 가져오기" }))
    expect(pick).toHaveBeenCalledWith("evening")
    expect(openImport).toHaveBeenCalledOnce()
    act(() => { setAccountJournalProjectionStatus(owner, "READY") })
    expect(screen.queryByText(/첫 일지예요/)).toBeNull()
    expect(guide()).not.toBeNull()
    expect(screen.queryByRole("status")).toBeNull()
  })

  it("counts a visible existing journal without repeating a first-journal guide", () => {
    localStorage.setItem(STORAGE_KEY, JSON.stringify([{ ...ENTRY, date: DATE }]))
    render(<EntryChooser targetDate={DATE} />)
    expect(screen.queryByText(/첫 일지예요/)).toBeNull()
    expect(guide()).toBeNull()
    expect(screen.getByText(/일지 1개/)).toBeVisible()
  })

  it("names another day in Korean and leaves today's date out", () => {
    vi.setSystemTime(new Date(`${DATE}T12:00:00`))
    const { container } = render(<EntryChooser targetDate={DATE} />)
    expect(container.querySelector(".entry-chooser__date")).toBeNull()
    cleanup()
    vi.setSystemTime(new Date("2026-10-31T12:00:00"))
    render(<EntryChooser targetDate="2026-10-12" />)
    expect(screen.getByText("10월 12일 월요일")).toBeVisible()
  })
})
