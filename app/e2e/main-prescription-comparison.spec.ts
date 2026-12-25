import { expect, test } from "@playwright/test"
import { completeDetailedPlan, openPlanChanges } from "./plan-flow"

test.use({ serviceWorkers: "block" })

test("compares actual MAIN values and refreshes the chosen record without claiming two methods", async ({ page }, testInfo) => {
  if (testInfo.project.name === "mobile-chromium") await page.setViewportSize({ width: 375, height: 667 })
  await page.clock.setFixedTime(new Date("2026-09-02T03:00:00.000Z"))
  const errors: string[] = []
  page.on("pageerror", (error) => errors.push(error.message))
  await page.addInitScript(() => {
    localStorage.setItem("trainoracle.athlete-records.v1", JSON.stringify([122, 123.5].map((seconds, index) => ({
      schemaVersion: 1, id: `00000000-0000-4000-8000-00000000000${index}`, purpose: "RECENT_RESULT",
      eventDistanceM: 800, performanceSeconds: seconds, achievedOn: `2026-08-1${index}`, seasonId: null,
      enteredBy: "ATHLETE", verificationState: "SELF_REPORTED", sourceRef: `athlete-record:00000000-0000-4000-8000-00000000000${index}`,
      savedAt: `2026-08-1${index}T12:00:00.000Z`,
    }))))
  })
  await page.goto("/?app=1")
  await page.getByRole("navigation", { name: "주 탭" }).getByRole("button", { name: "훈련" }).click()
  await completeDetailedPlan(page, { event: /^800m/u, division: /고등부/u,
    experience: /빠른 훈련과 쉬운 훈련을 나눠 꾸준히 해왔어요/u, focus: /고강도 반복 훈련/u,
    template: /800m 경기 페이스 상세 훈련 포함/u, time: /아침에 운동해요/u })
  await openPlanChanges(page)
  const purposeEntries = page.getByRole("group", { name: "계획 확인·변경" })
  const showPurpose = async (name: "훈련 조절" | "추천 근거") => {
    const entry = purposeEntries.getByRole("button", { name, exact: true })
    if (await entry.getAttribute("aria-expanded") !== "true") await entry.click()
    await expect(page.getByRole("region", { name, exact: true })).toBeVisible()
  }
  await showPurpose("추천 근거")
  const comparison = page.getByRole("region", { name: "두 계획 핵심 비교" })
  const summary = comparison.locator("summary").filter({ hasText: "본운동 방법 비교" })
  await expect(comparison.locator(".plan-main-comparison")).not.toHaveAttribute("open")
  await summary.focus()
  await summary.press("Enter")
  await expect(comparison.locator(".plan-main-comparison")).toHaveAttribute("open")
  await expect(comparison.getByText("카탈로그 상세 구성은 이 비교에서 공통 여부를 확인할 수 없어요.")).toBeVisible()
  await expect(comparison.getByText("각 일정의 ‘훈련 방법과 이유’에서 상세 구성을 확인해 주세요.")).toHaveCount(2)
  await expect(comparison).not.toContainText("반복 거리·운동 구간·횟수 미지정")
  await expect(comparison.getByText(/^800m 기록 기준 · 200m마다 목표 /u)).toHaveCount(0)
  await showPurpose("훈련 조절")
  await expect(page.getByRole("region", { name: "추천 근거", exact: true })).toBeHidden()
  const picker = page.getByRole("region", { name: "개인 페이스 기준 기록" })
  await picker.getByRole("button", { name: /2분 2초/u }).click()
  await picker.getByRole("button", { name: "이 기록으로 개인 페이스 적용" }).click()
  await expect(page.getByRole("heading", { name: "계획이 준비됐어요", exact: true })).toBeFocused()
  await showPurpose("추천 근거")
  await expect(comparison.getByText("800m 기록 기준 · 200m마다 목표 30.5초")).toBeVisible()
  await expect(comparison.getByText("1세트 × (10회 × 200m) · 총 10회")).toHaveCount(1)
  await expect(comparison.getByText(/반복 사이 60초 서서 쉬기 · 총 9번/u)).toHaveCount(1)
  await expect(comparison.getByText("같은 핵심 훈련을 날짜와 전체 일정만 다르게 배치한 계획이에요. 서로 다른 훈련 두 개가 아니에요.")).toBeVisible()
  await expect(comparison.locator(".plan-candidate-comparison__intro")).not.toContainText("같은 횟수와 RPE로")
  await showPurpose("훈련 조절")
  await picker.getByRole("group", { name: "기준 기록 선택" }).getByRole("button", { name: /2분 3.5초/u }).click()
  await picker.getByRole("button", { name: "이 기록으로 개인 페이스 적용" }).click()
  await showPurpose("추천 근거")
  await expect(comparison.getByText("800m 기록 기준 · 200m마다 목표 30.875초")).toBeVisible()
  await expect(comparison.getByText("800m 기록 기준 · 200m마다 목표 30.5초")).toHaveCount(0)
  const normalFont = await summary.evaluate((node) => parseFloat(getComputedStyle(node).fontSize))
  await page.evaluate(() => { document.documentElement.style.fontSize = "200%" })
  expect(await summary.evaluate((node) => parseFloat(getComputedStyle(node).fontSize))).toBeGreaterThanOrEqual(normalFont * 1.9)
  if ((page.viewportSize()?.width ?? 1440) <= 375) {
    await expect.poll(() => comparison.locator(".plan-candidate-comparison__options").evaluate((node) => getComputedStyle(node).gridTemplateColumns.split(" ").length)).toBe(1)
  }
  await expect.poll(() => comparison.evaluate((node) => {
    if (node.scrollWidth <= node.clientWidth + 1) return []
    const right = node.getBoundingClientRect().right
    return [{ className: node.className, width: node.clientWidth, scrollWidth: node.scrollWidth }, ...Array.from(node.querySelectorAll("*")).filter((child) => child.getBoundingClientRect().right > right + 1).map((child) => ({ tag: child.tagName, className: child.className, text: child.textContent, width: child.getBoundingClientRect().width }))]
  })).toEqual([])
  expect((await summary.boundingBox())!.height).toBeGreaterThanOrEqual(44)
  await summary.evaluate((node) => node.scrollIntoView({ behavior: "instant", block: "start" }))
  await page.screenshot({ path: testInfo.outputPath("main-comparison-200pct.png") })
  await summary.press("Enter")
  await expect(comparison.locator(".plan-main-comparison")).not.toHaveAttribute("open")
  expect(errors).toEqual([])
})
