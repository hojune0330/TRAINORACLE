import type { Page } from "@playwright/test"

/** Opens one "show more" line the way a person does, and leaves it alone when it is already open. */
export async function openFold(page: Page, title: "더보기" | "관리" | "더 적기" | "자세히 보기"): Promise<void> {
  const summary = page.locator("details:not([hidden]) > summary").filter({ hasText: new RegExp(`^\\s*${title}\\s*$`, "u") })
  await summary.waitFor()
  if (!await summary.evaluate(element => (element.parentElement as HTMLDetailsElement).open)) await summary.click()
}
