import { expect, type Locator, type Page } from "@playwright/test"

type Root = Page | Locator
const group = (root: Root, label: string) => root.getByRole("group", { name: label, exact: true })

/** Every workout or day on offer is a picture with its name; the rest wait behind "모두 보기". */
export async function openAllTiles(root: Root, label: string) {
  const more = group(root, label).locator("xpath=..").getByRole("button", { name: /개 모두 보기$/u })
  if (await more.isVisible()) await more.click()
}
export const tile = (root: Root, label: string, value: string) => group(root, label).locator(`[data-value="${value}"]`)
export const chosenTile = (root: Root, label: string) => group(root, label).locator('[aria-pressed="true"]')
export async function chooseTile(root: Root, label: string, value: string) {
  // On the ready plan the methods wait behind one line below the start button.
  const line = root.locator("summary").filter({ hasText: /^훈련 방식 고르기$/u })
  if (!await group(root, label).isVisible() && await line.isVisible()) await line.click()
  await expect(group(root, label)).toBeVisible()
  if (!await tile(root, label, value).isVisible()) await openAllTiles(root, label)
  await tile(root, label, value).click()
}
export async function tileValues(root: Root, label: string) {
  await openAllTiles(root, label)
  return group(root, label).getByRole("button").evaluateAll(items => items.map(item => (item as HTMLElement).dataset["value"]!))
}
