import { useRef } from "react"
import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"
import { nearestInDirection, useArrowChoices } from "./useArrowChoices"

const box = (left: number, top: number) => ({ left, top, right: left + 100, bottom: top + 60 })
/** Two rows of three, as the answers sit on a wide window. */
const grid = [box(0, 0), box(110, 0), box(220, 0), box(0, 70), box(110, 70), box(220, 70)]
/** Three stops winding upwards: the third stands straight above the first. */
const winding = [box(0, 400), box(200, 250), box(0, 100)]

describe("nearestInDirection", () => {
  it("walks a grid the way it looks", () => {
    expect(nearestInDirection(grid[1]!, grid, "right")).toBe(2)
    expect(nearestInDirection(grid[1]!, grid, "left")).toBe(0)
    expect(nearestInDirection(grid[1]!, grid, "down")).toBe(4)
    expect(nearestInDirection(grid[4]!, grid, "up")).toBe(1)
  })
  it("stops at the edge instead of wrapping onto another row", () => {
    expect(nearestInDirection(grid[2]!, grid, "right")).toBe(-1)
    expect(nearestInDirection(grid[0]!, grid, "left")).toBe(-1)
    expect(nearestInDirection(grid[5]!, grid, "down")).toBe(-1)
  })
})

function Screen({ onPick }: { readonly onPick: () => void }) {
  const region = useRef<HTMLElement>(null)
  useArrowChoices(region)
  return <main ref={region}>
    <div className="app-choice-group"><button data-at="0">가</button><button data-at="1" disabled>나</button><button data-at="2" onClick={onPick}>다</button></div>
    <div className="app-choice-group" role="tablist"><button data-at="3">탭1</button><button data-at="4">탭2</button></div>
    <div className="app-choice-group" data-arrow-path><button data-at="6">첫째</button><button data-at="7">둘째</button><button data-at="8">셋째</button></div>
    <input aria-label="메모" />
  </main>
}

afterEach(() => { cleanup(); vi.restoreAllMocks() })

describe("useArrowChoices", () => {
  const setup = () => {
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
      return [...grid, ...winding][Number(this.dataset.at ?? 0)] as DOMRect
    })
    vi.spyOn(HTMLElement.prototype, "getClientRects").mockReturnValue([{}] as unknown as DOMRectList)
    const onPick = vi.fn()
    render(<Screen onPick={onPick} />)
    return onPick
  }
  it("moves past a disabled answer without choosing anything", () => {
    const onPick = setup()
    screen.getByText("가").focus()
    expect(fireEvent.keyDown(document.activeElement!, { key: "ArrowRight" })).toBe(false)
    expect(screen.getByText("다")).toHaveFocus()
    expect(onPick).not.toHaveBeenCalled()
  })
  it("walks a winding path stop by stop without skipping the one off to the side", () => {
    setup()
    screen.getByText("첫째").focus()
    for (const [key, stop] of [["ArrowUp", "둘째"], ["ArrowUp", "셋째"], ["ArrowDown", "둘째"], ["ArrowDown", "첫째"], ["ArrowRight", "둘째"]] as const) {
      fireEvent.keyDown(document.activeElement!, { key })
      expect(screen.getByText(stop)).toHaveFocus()
    }
  })
  it("leaves the key alone at the edge, in text, with a modifier and in tab lists", () => {
    setup()
    const untouched = (element: HTMLElement, init: KeyboardEventInit) => {
      element.focus()
      expect(fireEvent.keyDown(element, init)).toBe(true)
      expect(element).toHaveFocus()
    }
    untouched(screen.getByText("다"), { key: "ArrowRight" })
    untouched(screen.getByLabelText("메모"), { key: "ArrowRight" })
    untouched(screen.getByText("가"), { key: "ArrowRight", ctrlKey: true })
    untouched(screen.getByText("탭1"), { key: "ArrowRight" })
  })
})
