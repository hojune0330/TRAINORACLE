import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { setActiveLocalAccount } from "../../domain/account/local-journal-ownership"
import { createEmptyDecorationState, loadDecorationState, saveDecorationState } from "../../domain/decorations"
import { JournalDecorationSurface } from "./JournalDecorationSurface"

beforeEach(() => {
  localStorage.clear()
  setActiveLocalAccount(null)
})

afterEach(() => {
  cleanup()
  localStorage.clear()
  setActiveLocalAccount(null)
})

function renderOpenStudio() {
  return render(
    <JournalDecorationSurface date="2026-10-02" previewMonth="2026-10" initiallyOpen hasEntries>
      <article>일지 본문</article>
    </JournalDecorationSurface>,
  )
}

describe("JournalDecorationSurface calendar decoration flow", () => {
  it("keeps the empty journal shortcut reachable outside the locked page", async () => {
    const write = vi.fn()
    render(<JournalDecorationSurface date="2026-10-02" initiallyOpen emptyStudio hasEntries={false} onWriteToday={write}>
      <article>일지 본문</article>
    </JournalDecorationSurface>)
    const shortcut = await screen.findByRole("button", { name: "달력부터 꾸미기" })
    expect(screen.getByRole("article", { hidden: true }).closest("[inert]")).not.toBeNull()
    expect(shortcut.closest("[inert]")).toBeNull()
    const stored = localStorage.getItem("trainoracle.decorations.v3")
    fireEvent.click(screen.getByRole("button", { name: /예시 그림 바꾸기/ }))
    expect(screen.getByRole("button", { name: /현재 달리는 고양이/ })).toBeVisible()
    const papers = screen.getByText("종이")
    expect(screen.getByRole("button", { name: /예시 그림 바꾸기/ })).toAppearBefore(papers)
    expect(papers.closest("details")).not.toHaveAttribute("open")
    fireEvent.click(papers)
    const preview = screen.getByRole("button", { name: "새벽 러닝 미리보기" })
    fireEvent.click(preview)
    expect(preview).toHaveAttribute("aria-pressed", "true")
    fireEvent.click(papers)
    expect(preview).not.toBeVisible()
    expect(papers.closest("summary")).toHaveTextContent("새벽 러닝")
    expect(localStorage.getItem("trainoracle.decorations.v3")).toEqual(stored)
    expect(localStorage.getItem("to-local-journal.journal.v2")).toBeNull()
    fireEvent.click(screen.getByRole("button", { name: "오늘 일지 쓰기" }))
    expect(write).toHaveBeenCalledTimes(1)
    fireEvent.click(shortcut)
    expect(await screen.findByRole("heading", { name: "달력 꾸미기" })).toBeVisible()
    expect(screen.queryByRole("button", { name: "달력부터 꾸미기" })).toBeNull()
  })

  it("drops the obsolete undo stack when another window has saved a newer page", async () => {
    renderOpenStudio()
    fireEvent.click(await screen.findByRole("button", { name: "맑은 날 바로 붙이기" }))
    await screen.findByTestId("journal-decoration-item-0")
    const saved = loadDecorationState()
    const latest = { ...createEmptyDecorationState(), pages: saved.pages.map(page => ({ ...page, date: "2026-10-03" })) }
    expect(saveDecorationState(latest).ok).toBe(true)
    fireEvent.click(screen.getByRole("button", { name: "꾸미기 되돌리기" }))
    await waitFor(() => expect(screen.queryByRole("button", { name: "꾸미기 되돌리기" })).toBeNull())
    expect(screen.queryByRole("button", { name: "꾸미기 다시 실행" })).toBeNull()
    expect(screen.queryByTestId("journal-decoration-item-0")).toBeNull()
    expect(screen.getByRole("status")).toHaveTextContent("다른 화면")
    fireEvent.click(screen.getByRole("button", { name: "맑은 날 바로 붙이기" }))
    await screen.findByTestId("journal-decoration-item-0")
    expect(loadDecorationState().pages).toEqual(expect.arrayContaining(latest.pages))
  })

  it("uses the normal undo and redo history for quick stickers without opening the drawer", async () => {
    renderOpenStudio()
    fireEvent.click(await screen.findByRole("button", { name: "맑은 날 바로 붙이기" }))
    expect(await screen.findByTestId("journal-decoration-item-0")).toHaveAttribute("data-selected", "true")
    expect(screen.queryByRole("button", { name: "재료 서랍 접기" })).toBeNull()
    fireEvent.click(screen.getByRole("button", { name: "꾸미기 되돌리기" }))
    await waitFor(() => expect(screen.queryByTestId("journal-decoration-item-0")).toBeNull())
    fireEvent.click(screen.getByRole("button", { name: "꾸미기 다시 실행" }))
    expect(await screen.findByTestId("journal-decoration-item-0")).toBeVisible()
  })

  it("tries a locked sticker, text color and native emoji without buying or saving anything", async () => {
    const { container } = render(
      <JournalDecorationSurface date="2026-10-02" initiallyOpen emptyStudio hasEntries={false}>
        <article>일지 본문</article>
      </JournalDecorationSurface>,
    )
    const materials = await screen.findByRole("button", { name: "꾸미기 재료 도구" })
    const stored = localStorage.getItem("trainoracle.decorations.v3")
    fireEvent.click(materials)
    fireEvent.click(screen.getByRole("button", { name: "결승선 스티커 예시에 적용" }))
    expect(screen.getByAltText("결승선 스티커")).toBeVisible()
    fireEvent.click(screen.getByRole("button", { name: "글자색 도구" }))
    fireEvent.click(screen.getByRole("button", { name: "다홍 색" }))
    expect(screen.queryByRole("textbox")).toBeNull()
    fireEvent.click(screen.getByRole("button", { name: "이모지 스티커 도구" }))
    fireEvent.click(screen.getByRole("button", { name: "비 이모지 예시에 붙이기" }))
    expect(container.querySelector("span.studio-start__sun")?.textContent).toBeTruthy()
    expect(container.querySelector("img.studio-start__sun")).toBeNull()
    expect(screen.getByText("한 바퀴 더 뛰고 싶었다.")).toHaveStyle({ color: "rgb(179, 55, 46)" })
    expect(localStorage.getItem("trainoracle.decorations.v3")).toEqual(stored)
    expect(localStorage.getItem("to-local-journal.journal.v2")).toBeNull()
  })

  it("preselects ink for a new sticker and edits a selected sticker only on confirmation", async () => {
    renderOpenStudio()
    const colors = await screen.findByRole("button", { name: "글자색 도구" })
    fireEvent.click(colors)
    fireEvent.click(screen.getByRole("button", { name: "초록 색" }))
    expect(screen.getByRole("button", { name: "초록 색" })).toHaveAttribute("aria-pressed", "true")
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "첫 완주" } })
    fireEvent.click(screen.getByRole("button", { name: "붙이기" }))
    await screen.findByTestId("journal-decoration-item-0")
    fireEvent.click(colors)
    fireEvent.click(screen.getByRole("button", { name: "보라 색" }))
    expect(screen.getByRole("textbox")).toHaveValue("첫 완주")
    fireEvent.click(screen.getByRole("button", { name: "글 스티커 입력 닫기" }))
    expect(loadDecorationState().pages[0]?.items[0]).toMatchObject({ text: "첫 완주", inkId: "TEXT_INK_GREEN" })
    fireEvent.click(colors)
    fireEvent.click(screen.getByRole("button", { name: "보라 색" }))
    fireEvent.click(screen.getByRole("button", { name: "고치기" }))
    await waitFor(() => expect(screen.queryByRole("textbox")).toBeNull())
    expect(loadDecorationState().pages[0]?.items).toEqual([expect.objectContaining({ text: "첫 완주", inkId: "TEXT_INK_VIOLET" })])
  })

  it("keeps the writing sheet open while composing Korean and restores the tool on cancel", async () => {
    renderOpenStudio()
    const write = await screen.findByRole("button", { name: "글 스티커 도구" })
    fireEvent.click(write)
    const field = await screen.findByRole("textbox", { name: /글 스티커 내용/ })
    fireEvent.change(field, { target: { value: "마지막 한 바퀴" } })
    fireEvent.keyDown(field, { key: "Enter", isComposing: true })
    expect(field).toBeInTheDocument()
    expect(write.closest("[inert]")).not.toBeNull()
    fireEvent.click(screen.getByRole("button", { name: "글 스티커 입력 닫기" }))
    expect(write).toHaveFocus()
    expect(screen.queryByTestId("journal-decoration-item-0")).toBeNull()
  })

  it("keeps the small decorating guide outside the paper and removes it during material editing or calendar editing", async () => {
    const view = renderOpenStudio()
    expect(await screen.findByRole("heading", { level: 1, name: "일지 꾸미기" })).toHaveClass("app-heading--screen")
    expect(screen.queryByText("이 일지 꾸미기")).toBeNull()
    const illustration = () => view.container.querySelector('img[src$="decorating-kit-v2.webp"]')
    expect(illustration()).toHaveAttribute("width", "64")
    expect(illustration()?.closest(".journal-decoration-unified__header")).not.toBeNull()
    fireEvent.click(screen.getByRole("button", { name: "꾸미기 재료 도구" }))
    expect(illustration()).toBeNull()
    fireEvent.click(screen.getByRole("button", { name: /^달력$/u }))
    expect(screen.getByRole("dialog", { name: "달력 꾸미기" })).toBeVisible()
    expect(await screen.findByRole("heading", { level: 2, name: "여백 배치" })).toBeVisible()
    expect(screen.getByRole("button", { name: "모든 달에 적용" })).toBeVisible()
    expect(screen.queryByText("모든 달에 공통으로 적용돼요.")).toBeNull()
    expect(illustration()).toBeNull()
    expect(await screen.findByRole("button", { name: "재료 서랍 열기" })).toBeEnabled()
  })
  it.each(["일지", "취소"])("offers all three choices for a dirty calendar when pressing %s", async (exit) => {
    renderOpenStudio()
    fireEvent.click(screen.getByRole("button", { name: /^달력$/u }))
    fireEvent.click(await screen.findByRole("button", { name: "재료 서랍 열기" }))
    fireEvent.click(screen.getByRole("button", { name: /^테마$/u }))
    fireEvent.click(await screen.findByRole("button", { name: /모눈 연습장 적용하기/u }))

    fireEvent.click(screen.getByRole("button", { name: exit }))
    const dialog = await screen.findByRole("alertdialog", { name: "달력 변경을 적용할까요?" })
    expect(dialog).toBeVisible()
    expect(dialog).toHaveAccessibleDescription("변경을 버려도 구매한 재료는 남아요.")
    expect(screen.getByRole("button", { name: "적용하고 나가기" })).toBeEnabled()
    expect(screen.getByRole("button", { name: "계속 편집" })).toBeEnabled()
    expect(screen.getByRole("button", { name: "변경 버리기" })).toBeEnabled()

    fireEvent.click(screen.getByRole("button", { name: "계속 편집" }))
    expect(screen.queryByRole("alertdialog")).toBeNull()
    expect(screen.getByRole("button", { name: /^달력$/u })).toHaveAttribute("aria-pressed", "true")

    fireEvent.click(screen.getByRole("button", { name: /^일지$/u }))
    fireEvent.click(await screen.findByRole("button", { name: "변경 버리기" }))
    expect(await screen.findByRole("button", { name: /^일지$/u })).toHaveAttribute("aria-pressed", "true")
    expect(screen.queryByRole("alertdialog")).toBeNull()
  })

  it("applies the calendar draft before switching targets", async () => {
    renderOpenStudio()
    fireEvent.click(screen.getByRole("button", { name: /^달력$/u }))
    fireEvent.click(await screen.findByRole("button", { name: "재료 서랍 열기" }))
    fireEvent.click(screen.getByRole("button", { name: /^테마$/u }))
    fireEvent.click(await screen.findByRole("button", { name: /모눈 연습장 적용하기/u }))
    fireEvent.click(screen.getByRole("button", { name: /^일지$/u }))
    fireEvent.click(await screen.findByRole("button", { name: "적용하고 나가기" }))

    await waitFor(() => expect(screen.getByRole("button", { name: /^일지$/u })).toHaveAttribute("aria-pressed", "true"))
    expect(screen.queryByRole("alertdialog")).toBeNull()
  })

  it("resets the calendar editing session on owner change without leaking its draft", async () => {
    renderOpenStudio()
    fireEvent.click(screen.getByRole("button", { name: /^달력$/u }))
    fireEvent.click(await screen.findByRole("button", { name: "재료 서랍 열기" }))
    fireEvent.click(screen.getByRole("button", { name: /^테마$/u }))
    fireEvent.click(await screen.findByRole("button", { name: /모눈 연습장 적용하기/u }))

    setActiveLocalAccount("synthetic-calendar-owner-b")

    await waitFor(() => expect(screen.getByRole("button", { name: /^일지$/u })).toHaveAttribute("aria-pressed", "true"))
    expect(screen.queryByRole("alertdialog")).toBeNull()
  })
})
