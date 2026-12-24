import { useEffect, type RefObject } from "react"

type Direction = "left" | "right" | "up" | "down"
type Box = Pick<DOMRect, "left" | "right" | "top" | "bottom">

const DIRECTIONS: Readonly<Record<string, Direction>> = {
  ArrowLeft: "left", ArrowRight: "right", ArrowUp: "up", ArrowDown: "down",
}
/** Groups whose answers can be walked like a game menu. */
const GROUPS = ".app-choice-group, .track-shortcuts, .home-hub__record-options, .category-card-grid, .more-screen__list--tools, .plan-course-map"
/** Widgets that already give the arrow keys a meaning of their own. */
const OWN_KEYS = "[role=tablist], [role=radiogroup], [role=grid], [role=slider], [role=menu], [role=listbox], [role=application], [data-arrow-keys=own], canvas"

/** The nearest box in one direction: distance along it first, sideways drift counted double. */
export function nearestInDirection(from: Box, boxes: readonly Box[], direction: Direction, sameRow = true): number {
  const centre = (box: Box) => ({ x: (box.left + box.right) / 2, y: (box.top + box.bottom) / 2 })
  const origin = centre(from)
  const horizontal = direction === "left" || direction === "right"
  const sign = direction === "right" || direction === "down" ? 1 : -1
  let best = -1
  let bestScore = Infinity
  boxes.forEach((box, index) => {
    const point = centre(box)
    const along = (horizontal ? point.x - origin.x : point.y - origin.y) * sign
    const across = Math.abs(horizontal ? point.y - origin.y : point.x - origin.x)
    // Sideways keys stay on their own row; otherwise Right could jump a line down.
    if (along < 1 || (sameRow && horizontal && (box.top >= from.bottom || box.bottom <= from.top))) return
    const score = along + across * 2
    if (score < bestScore) { bestScore = score; best = index }
  })
  return best
}

/** Arrow keys move the focus ring between answers; Enter or Space picks, as buttons already do. */
export function useArrowChoices(region: RefObject<HTMLElement>): void {
  useEffect(() => {
    const move = (event: KeyboardEvent) => {
      const direction = DIRECTIONS[event.key]
      if (!direction || event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
      const current = document.activeElement
      if (!(current instanceof HTMLButtonElement) || !region.current?.contains(current)) return
      const group = current.closest<HTMLElement>(GROUPS)
      if (!group || current.closest(OWN_KEYS)) return
      const shown = [...group.querySelectorAll<HTMLButtonElement>("button:enabled")].filter(button => button.getClientRects().length > 0)
      // Along a winding path only the stop before and the stop after can be reached.
      const path = group.hasAttribute("data-arrow-path")
      const at = shown.indexOf(current)
      const others = shown.filter((_, index) => path ? Math.abs(index - at) === 1 : index !== at)
      const next = others[nearestInDirection(current.getBoundingClientRect(), others.map(button => button.getBoundingClientRect()), direction, !path)]
      // At the edge the key keeps its normal meaning, so the page can still scroll.
      if (!next) return
      event.preventDefault()
      next.focus()
    }
    window.addEventListener("keydown", move)
    return () => window.removeEventListener("keydown", move)
  }, [region])
}
