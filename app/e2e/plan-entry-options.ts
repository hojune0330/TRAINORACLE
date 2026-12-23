import { expect, type Page } from "@playwright/test"

export async function openPlanEntryTools(page: Page) {
  const summary = page.getByText("경기 기록, 표기 도움말, 다른 프로그램", { exact: true })
  await expect(summary).toBeVisible()
  // Returning from record management preserves the mounted disclosure.
  const panel = page.locator("details").filter({ has: summary })
  if (await panel.getAttribute("open") === null) await summary.click()
  const tools = panel.getByRole("group", { name: "경기 기록과 훈련표 표기", exact: true })
  await expect(tools).toBeVisible()
  return tools
}
