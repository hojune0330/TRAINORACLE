import { expect, test } from "@playwright/test"

test.use({ serviceWorkers: "block" })
test.beforeEach(async ({ page, baseURL }) => {
  const origin = new URL(baseURL!).origin
  await page.route("**/*", route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort())
  await page.goto("/?app=1&uitest=1")
  await page.evaluate(() => { localStorage.clear(); sessionStorage.clear() })
  await page.reload()
})

test("analysis has a clear reading start and meaningful choices on a narrow phone", async ({ page }, info) => {
  await page.setViewportSize({ width: 375, height: 812 })
  await page.getByRole("navigation", { name: "주 탭" }).getByRole("button", { name: "오라클", exact: true }).click()
  const title = page.getByRole("heading", { name: "내 훈련", exact: true, level: 2 })
  await expect(title).toBeVisible()
  await expect(title).toHaveCSS("font-size", "24px")
  await expect(page.getByRole("navigation", { name: "오라클 메뉴" })).toBeVisible()
  await expect(page.locator('.trends-hub__guide img')).toHaveCount(0)
  const choice = page.getByRole("group", { name: "훈련 분석 자세히 보기" }).getByRole("button", { name: "훈련량", exact: true })
  await expect(choice).toHaveAccessibleDescription("달린 거리 합계")
  expect((await choice.boundingBox())!.height).toBeGreaterThanOrEqual(44)
  expect(await page.locator('.app-scroll-region').evaluate(node => node.scrollWidth <= node.clientWidth)).toBe(true)
  await page.screenshot({ path: info.outputPath("analysis-375.png"), fullPage: true })
  await choice.click()
  const report = page.getByRole("region", { name: "기간별 훈련 리포트" })
  await expect(report).toHaveAttribute("data-view", "distance")
  await expect(report.getByRole("heading", { name: "아직 이 기간에 남긴 기록이 없어요", exact: true })).toBeVisible()
})

test("pace title and event actions fit at 320px and input keeps its original value on Back", async ({ page }, info) => {
  await page.setViewportSize({ width: 320, height: 740 })
  await page.getByRole("button", { name: "더보기", exact: true }).click()
  await page.getByRole("button", { name: "페이스 계산기", exact: true }).click()
  const title = page.getByRole("heading", { name: "어떤 종목의 기록인가요?", exact: true })
  await expect(title).toBeFocused()
  await expect(title).toHaveCSS("font-size", "24px")
  await expect(page.getByText("계산 미리보기 · 기록·계획 변경 없음")).toBeVisible()
  await expect(page.getByRole("group", { name: "직접 입력할 종목" }).getByRole("button")).toHaveCount(7)
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  await page.screenshot({ path: info.outputPath("pace-320.png"), fullPage: true })
  await page.getByRole("button", { name: "800m", exact: true }).click()
  await page.getByRole("textbox", { name: "분", exact: true }).fill("2")
  await page.getByRole("textbox", { name: "초", exact: true }).fill("1.5")
  await page.getByRole("button", { name: "페이스 보기", exact: true }).click()
  await expect(page.getByText("0:30.4", { exact: true })).toBeVisible()
  await page.goBack()
  await expect(page.getByRole("textbox", { name: "초", exact: true })).toHaveValue("1.5")
})

test("record result retains its numbers and actions when artwork fails and text is enlarged", async ({ page }, info) => {
  await page.setViewportSize({ width: 320, height: 740 })
  await page.emulateMedia({ reducedMotion: "reduce" })
  // Home now uses the same image. Start a fresh document with the fault in place.
  const blocked = page.waitForEvent("requestfailed", request => request.url().endsWith("/record-stopwatch-v3.webp"))
  await page.route("**/record-stopwatch-v3.webp", route => route.abort())
  await page.reload()
  await page.getByRole("button", { name: "더보기", exact: true }).click()
  await page.getByRole("button", { name: "최고기록으로 풀이하기", exact: true }).click()
  await expect(page.getByRole("heading", { name: "어떤 기록을 살펴볼까요?" })).toBeFocused()
  await page.getByRole("button", { name: "5000m", exact: true }).click()
  await page.getByRole("textbox", { name: "최고기록" }).fill("20:30")
  await page.getByRole("button", { name: "나의 러닝 풀이 보기", exact: true }).click()
  await expect(page.getByRole("heading", { name: "내 5000m 기록 요약" })).toBeFocused()
  await blocked
  await expect(page.locator('.record-reading__signature img')).toHaveCount(0)
  expect((await page.locator('.record-reading__signature > div').boundingBox())!.width).toBeGreaterThan(200)
  await expect(page.getByText("4분 6초", { exact: true })).toBeVisible()
  await expect(page.getByText("최고기록을 나눈 값이며, 오늘의 훈련 목표는 아니에요.")).toBeVisible()
  await page.evaluate(() => {
    const elements = [...document.querySelectorAll<HTMLElement>('.record-reading h1, .record-reading p, .record-reading button, .record-reading strong, .record-reading small, .record-reading span, .record-reading dt, .record-reading dd')]
      .map(element => ({ element, size: parseFloat(getComputedStyle(element).fontSize) }))
    for (const { element, size } of elements) element.style.fontSize = `${size * 2}px`
  })
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  await page.screenshot({ path: info.outputPath("record-large-text-320.png"), fullPage: true })
  await page.getByRole("group", { name: "풀이 내용" }).getByRole("button", { name: "400m 평균", exact: true }).click()
  await expect(page.getByRole("heading", { name: "400m 평균 시간" })).toBeFocused()
})
