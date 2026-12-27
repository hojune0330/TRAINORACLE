import { expect, test } from "@playwright/test"
import { enterPlanWithoutRecord } from "./plan-flow"
import { openPlanEntryTools } from "./plan-entry-options"
import { firstQuestion, openHomeWithOneRun } from "./home"

test.use({ serviceWorkers: "block" })

test.beforeEach(async ({ page, baseURL }) => {
  const appOrigin = new URL(baseURL!).origin
  await page.route("**/*", route => {
    const url = new URL(route.request().url())
    return url.origin === appOrigin
      ? route.continue() : route.abort()
  })
  await page.goto("/?app=1&uitest=1")
  await expect(page.getByRole("button", { name: "운동 내용도 기록하기", exact: true })).toBeVisible()
})

for (const width of [320, 375]) {
  test(`shows the primary action and plan entry without requiring a fixed first viewport at ${width}px`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height: width === 320 ? 568 : 667 })
    await page.evaluate(() => document.fonts.ready)
    // Every answer is on the first view without scrolling, and nothing competes with them.
    await expect(firstQuestion(page).getByRole("button")).toHaveCount(7)
    await expect(page.getByRole("textbox", { name: "오늘의 메모", exact: true })).toBeHidden()
    for (const name of ["운동 내용도 기록하기", "훈련 계획", "5km", "3000m"]) {
      const button = page.getByRole("button", { name, exact: true })
      await expect(button).toBeInViewport({ ratio: 1 })
      expect((await button.boundingBox())!.height).toBeGreaterThanOrEqual(44)
    }
    await expect(page.getByText("모든 데이터는 이 기기에만 저장돼요.")).toHaveCount(0)
    await page.screenshot({ path: testInfo.outputPath(`home-${width}.png`) })
    await page.getByRole("button", { name: "운동 내용도 기록하기", exact: true }).click()
    await expect(page.locator(".quick-log__paper")).toHaveCount(0)
    const outcomes = page.locator(".quick-log__choices").first().getByRole("button")
    await expect(outcomes).toHaveCount(5)
    for (const button of await outcomes.all()) {
      await expect(button).toBeInViewport({ ratio: 1 })
    }
    await page.screenshot({ path: testInfo.outputPath(`quick-${width}.png`) })
  })

  test(`shows seven event choices and puts previous answers in an editable summary at ${width}px`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height: width === 320 ? 568 : 667 })
    await page.getByRole("button", { name: "훈련 계획", exact: true }).click()
    const choices = page.getByRole("group", { name: "어떤 종목을 준비하세요?" })
    await expect(choices.getByRole("button")).toHaveCount(7)
    await expect(choices.getByRole("button").first()).toBeInViewport({ ratio: 1 })
    await expect(page.getByRole("button", { name: "개인 계획 파일 불러오기", exact: true })).toBeHidden()
    await expect(page.getByRole("group", { name: "계획 입력 방식", exact: true })).toBeHidden()
    await expect(page.getByText("내 경기 기록", { exact: true })).toBeHidden()
    await expect(page.getByText("훈련표 표기 읽기", { exact: true })).toBeHidden()
    await page.screenshot({ path: testInfo.outputPath(`plan-${width}.png`) })
    const tools = await openPlanEntryTools(page)
    await expect(tools.getByRole("button", { name: "내 경기 기록", exact: true })).toBeVisible()
    await expect(tools.getByRole("button", { name: "훈련표 표기 읽기", exact: true })).toBeVisible()
    await page.screenshot({ path: testInfo.outputPath(`plan-tools-${width}.png`) })
    await enterPlanWithoutRecord(page)
    await expect(page.getByText("10km 한 달 훈련표", { exact: true })).toHaveCount(0)
    const summary = page.getByRole("group", { name: "앞서 선택한 답 수정" })
    await expect(summary).toBeHidden()
    await page.getByText("고른 답").click()
    await expect(summary).toBeVisible()
    await summary.getByRole("button", { name: "목표 1500m 답 바꾸기", exact: true }).click()
    const revisedChoices = page.getByRole("group", { name: "계획 종목 선택" })
    await expect(revisedChoices).toBeVisible()
    await expect(revisedChoices.getByRole("button", { name: /^1500m\b/u })).toHaveAttribute("aria-pressed", "true")
  })
}

test("keeps empty analysis focused and opens examples and help with the keyboard", async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 375, height: 667 })
  await page.getByRole("navigation", { name: "주 탭" }).getByRole("button", { name: "오라클", exact: true }).click()
  const primaryRecord = page.getByRole("button", { name: "기록하기", exact: true })
  await expect(primaryRecord).toBeInViewport({ ratio: 1 })
  const primaryBounds = await primaryRecord.boundingBox()
  expect(primaryBounds!.width).toBeGreaterThanOrEqual(44)
  expect(primaryBounds!.height).toBeGreaterThanOrEqual(44)
  await page.screenshot({ path: testInfo.outputPath("analysis-initial-primary.png") })
  const record = page.getByRole("button", { name: "운동 기록 쓰기", exact: true })
  await record.scrollIntoViewIfNeeded()
  await expect(record).toBeInViewport({ ratio: 1 })
  await record.focus()
  await page.keyboard.press("Enter")
  await expect(page.getByRole("heading", { name: "무엇을 기록할까요?", exact: true })).toBeVisible()
  await page.getByRole("button", { name: "← 뒤로", exact: true }).click()
  await expect(page.getByRole("heading", { name: "첫 운동을 남겨 보세요", exact: true })).toBeVisible()
  await expect(record).toBeFocused()
  const example = page.getByRole("region", { name: "기간별 훈련 리포트" })
  const openExample = example.getByRole("button", { name: "예시 결과 보기", exact: true })
  await openExample.focus()
  await page.keyboard.press("Enter")
  await expect(example).toHaveAttribute("data-source", "example")
  await expect(example.getByRole("button", { name: "예시", exact: true })).toHaveAttribute("aria-pressed", "true")
  const summary = example.locator("summary", { hasText: "집계 기준" })
  const help = summary.locator("..")
  await expect(help).not.toHaveAttribute("open")
  await page.screenshot({ path: testInfo.outputPath("analysis-empty.png") })
  await summary.focus()
  await page.keyboard.press("Enter")
  await expect(help).toHaveAttribute("open")
  await expect(help).toContainText("월 누적 거리는 합계, 월별 변화는 운동 1회 또는 하루 기록의 중앙값이에요.")
  await page.keyboard.press("Enter")
  await expect(help).not.toHaveAttribute("open")
})

test("keeps saved results visible and does not turn missing RPE into a value", async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 375, height: 667 })
  await page.getByRole("button", { name: "운동 내용도 기록하기", exact: true }).click()
  await page.getByRole("button", { name: "운동을 마쳤어요", exact: true }).click()
  await expect(page.getByRole("region", { name: "현재까지 답한 내용" })).toHaveCount(0)
  await page.getByRole("button", { name: "오전", exact: true }).click()
  await page.getByRole("button", { name: "모르겠어요", exact: true }).click()
  await page.getByRole("button", { name: "없어요", exact: true }).click()
  await expect(page.getByRole("heading", { name: "이 내용으로 남길까요?" })).toBeVisible()
  // Every answer is shown once, right before saving.
  const check = page.getByRole("region", { name: "현재까지 답한 내용" })
  for (const answer of ["운동 완료", "오전", "입력 안 함", "불편한 곳 없음"]) await expect(check).toContainText(answer)
  await page.getByRole("button", { name: "이대로 저장", exact: true }).click()
  await expect(page.getByRole("heading", { name: "오늘 기록을 남겼어요.", exact: true })).toBeVisible()
  // The saved record is one tap away, so the finish screen does not repeat it.
  await expect(page.getByRole("region", { name: "현재까지 답한 내용" })).toHaveCount(0)
  await expect(page.getByRole("button", { name: "기록 보기", exact: true })).toBeVisible()
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem("to-local-journal.journal.v2") ?? "[]"))
  expect(saved).toHaveLength(1)
  expect(saved[0].fieldProvenance.rpe.provenance).toBe("MISSING")
  await page.screenshot({ path: testInfo.outputPath("quick-saved.png") })
  await page.getByRole("button", { name: "완료", exact: true }).click()
  await expect(page.getByRole("button", { name: "남긴 기록 1개", exact: true })).toBeVisible()
  await expect(page.getByRole("button", { name: "운동 내용도 기록하기", exact: true })).toBeVisible()
})

test("keeps learning content and its application limits available without a developer introduction", async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 375, height: 667 })
  await page.getByRole("button", { name: "더보기", exact: true }).click()
  await page.getByRole("button", { name: "훈련법 읽기", exact: true }).click()
  await expect(page.getByRole("heading", { name: "어떤 훈련이 궁금한가요?" })).toBeVisible()
  await page.screenshot({ path: testInfo.outputPath("learning.png") })
  await page.getByRole("button", { name: /크루즈 인터벌은 지속주와/u }).click()
  await expect(page.getByRole("heading", { name: "따라 하기 전에", exact: true })).toBeVisible()
  const source = page.locator("summary", { hasText: "자료 출처와 저장 안내" })
  await expect(source.locator("..")).not.toHaveAttribute("open")
  await source.click()
  await expect(page.getByRole("link", { name: /VDOT Threshold/u })).toBeVisible()
})

for (const home of ["empty", "one run"] as const) test(`wraps text at double size without horizontal clipping and respects reduced motion on a home with ${home}`, async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 375, height: 667 })
  if (home === "one run") await openHomeWithOneRun(page)
  await page.emulateMedia({ reducedMotion: "reduce" })
  await page.evaluate(() => {
    const nodes = [...document.querySelectorAll<HTMLElement>("body *")]
      .filter(el => !(el instanceof SVGElement) && getComputedStyle(el).fontSize)
    const sizes = nodes.map(el => parseFloat(getComputedStyle(el).fontSize))
    nodes.forEach((el, i) => el.style.setProperty("font-size", `${sizes[i]! * 2}px`, "important"))
  })
  expect(await page.locator(".app-scroll-region").evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true)
  for (const label of home === "empty" ? ["훈련 계획", "운동 내용도 기록하기", "마라톤", "3000m"] : ["훈련 계획", "훈련법 읽기", "일지 꾸미기"]) {
    const button = page.getByRole("button", { name: label, exact: true })
    expect(await button.evaluate(el => el.scrollWidth <= el.clientWidth && el.scrollHeight <= el.clientHeight)).toBe(true)
  }
  expect(await page.locator(".home-hub").evaluate(el =>
    el.getAnimations({ subtree: true }).filter(animation => animation.playState === "running").length,
  )).toBe(0)
  await page.screenshot({ path: testInfo.outputPath("home-double-text.png") })
})
