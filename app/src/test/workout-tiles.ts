import { fireEvent, within } from "@testing-library/react"

const tiles = (label: string, root: HTMLElement) =>
  within(within(root).getByRole("group", { name: label })).getAllByRole<HTMLButtonElement>("button")

/** Every value on offer, including the ones behind "모두 보기". */
export function tileValues(label: string, root = document.body) {
  const picker = within(root).getByRole("group", { name: label }).parentElement!
  const more = within(picker).queryByRole("button", { name: /개 모두 보기$/u })
  if (more) fireEvent.click(more)
  return tiles(label, root).map(tile => tile.dataset["value"]!)
}
export const chosenTile = (label: string, root = document.body) =>
  tiles(label, root).find(tile => tile.getAttribute("aria-pressed") === "true")?.dataset["value"]
export const tileOf = (label: string, value: string, root = document.body) =>
  tiles(label, root).find(tile => tile.dataset["value"] === value)
export function chooseTile(label: string, value: string, root = document.body) {
  if (!tileOf(label, value, root)) tileValues(label, root)
  const tile = tileOf(label, value, root)
  if (!tile) throw Error(`no ${label} tile for ${value}`)
  fireEvent.click(tile)
}
