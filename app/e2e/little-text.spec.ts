import { expect, test, type Page } from "@playwright/test"

// Each first screen asks one thing. These budgets stop explanations from growing back.
async function visibleText(page: Page): Promise<string> {
  return page.locator(".app-scroll-region").evaluate(root => {
    const shown = (node: Element) => {
      const box = node.getBoundingClientRect()
      return box.width > 1 && box.height > 1 && getComputedStyle(node).visibility !== "hidden"
        && !node.closest("[hidden], .sr-only, [inert], details:not([open]) > :not(summary)")
    }
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
    const text: string[] = []
    while (walker.nextNode()) {
      const value = walker.currentNode.textContent?.trim()
      if (value && shown(walker.currentNode.parentElement!)) text.push(value)
    }
    return text.join("")
  })
}

async function expectAtMost(page: Page, limit: number) {
  // A loading screen is short too, so wait for the real one before counting.
  await expect(page.getByText(/(준비하고|불러오고|확인하고) 있어요/u)).toHaveCount(0)
  const text = await visibleText(page)
  expect(text.length, text).toBeGreaterThan(5)
  expect(text.length, text).toBeLessThanOrEqual(limit)
}

test.beforeEach(async ({ page }) => {
  await page.goto("/?app=1")
  await expect(page.getByRole("heading", { level: 1 })).toBeAttached()
})

test("home and More name their actions without explaining them", async ({ page }) => {
  await expect(page.getByRole("button", { name: "운동 내용도 기록하기" })).toBeVisible()
  // The example, its ten day numbers and seven event names; no sentence but the question.
  await expectAtMost(page, 90)
  await page.getByRole("button", { name: "더보기", exact: true }).click()
  await expect(page.getByRole("button", { name: "게임 라운지" })).toBeVisible()
  await expectAtMost(page, 130)
  await page.getByRole("button", { name: "게임 라운지" }).click()
  await expect(page.getByRole("heading", { name: "게임 라운지" })).toBeVisible()
  await expect(page.getByRole("button", { name: /러닝 투어/u })).toBeVisible()
  await expectAtMost(page, 80)
})

test("choosing how to record shows a question and its answers only", async ({ page }) => {
  await page.getByRole("navigation", { name: "주 탭" }).getByRole("button", { name: /기록/u }).click()
  const direct = page.getByRole("button", { name: /^직접 기록하기/u })
  await expect(direct).toBeVisible()
  await expectAtMost(page, 45)
  await direct.click()
  const quick = page.getByTestId("entry-choice-quick-session")
  await expect(quick).toBeVisible()
  await expectAtMost(page, 45)
  await quick.click()
  await expect(page.getByRole("button", { name: "운동을 마쳤어요" })).toBeVisible()
  await expectAtMost(page, 80)
})

test("starting a plan shows a question and its answers only", async ({ page }) => {
  await page.getByRole("navigation", { name: "주 탭" }).getByRole("button", { name: "훈련", exact: true }).click()
  const event = page.getByRole("button", { name: "5km", exact: true })
  await expect(event).toBeVisible()
  await expectAtMost(page, 60)
  await event.click()
  await expect(page.getByRole("button", { name: "기록 없이" })).toBeVisible()
  await expectAtMost(page, 45)
})
