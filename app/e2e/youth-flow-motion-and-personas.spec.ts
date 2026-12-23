import { expect, test } from "@playwright/test"
import { completeDetailedPlan, enterPlanWithoutRecord, openPlanOptions, openPlanChanges } from "./plan-flow"

test.use({ serviceWorkers: "block" })

async function resetLocalState(page: import("@playwright/test").Page): Promise<void> {
  await page.addInitScript(() => window.localStorage.clear())
}

async function expectActiveQuestionAtReadingPosition(page: import("@playwright/test").Page): Promise<void> {
  await expect.poll(() => page.locator(".plan-intake h1").evaluate((element) => {
    const scrollRegion = element.closest<HTMLElement>(".app-scroll-region")
    if (scrollRegion === null) return false

    const titleRect = element.getBoundingClientRect()
    const regionRect = scrollRegion.getBoundingClientRect()
    const intake = element.closest(".plan-intake")
    const title = intake?.querySelector("h1")
    const firstChoice = intake?.querySelector(".plan-choice-list button")
    if (title === null || title === undefined || firstChoice === null || firstChoice === undefined) return false
    const choiceRect = firstChoice.getBoundingClientRect()

    return titleRect.top >= regionRect.top
      && titleRect.bottom <= regionRect.bottom
      && (scrollRegion.scrollHeight <= scrollRegion.clientHeight + 1
        || titleRect.top - regionRect.top <= 64)
      && document.activeElement === title
      && choiceRect.top >= regionRect.top
      && choiceRect.bottom <= regionRect.bottom
      && scrollRegion.scrollWidth <= scrollRegion.clientWidth + 1
      && document.documentElement.scrollWidth <= window.innerWidth + 1
  })).toBe(true)
}

test("moves from a choice to the next question and gives a clear journal save confirmation", async ({ page }, testInfo) => {
  await resetLocalState(page)
  await page.goto("/?app=1")
  await page.getByRole("navigation", { name: "주 탭" }).getByRole("button", { name: "훈련" }).click()

  await expect(page.getByRole("heading", { name: "어떤 종목을 준비하세요?" })).toBeVisible()
  await enterPlanWithoutRecord(page)
  await expect(page.getByRole("heading", { name: "지금까지 어떻게 달려왔나요?" })).toBeVisible()
  await expectActiveQuestionAtReadingPosition(page)
  const nextAnimation = await page.locator(".plan-intake").evaluate((element) => getComputedStyle(element).animationName)
  expect(nextAnimation).toBe(testInfo.project.name === "reduced-motion" ? "none" : "flow-stage-enter")
  const activePlanBefore = await page.evaluate(() => window.localStorage.getItem("trainoracle.plan-beta.v1"))
  expect(activePlanBefore).toBeNull()

  await page.getByRole("navigation", { name: "주 탭" }).getByRole("button", { name: "기록하기" }).click()
  await expect(page.getByRole("heading", { name: "무엇을 기록할까요?" })).toBeVisible()
  await page.getByRole("button", { name: "직접 기록하기", exact: true }).click()
  await page.getByRole("button", { name: /^자세히 기록$/u }).click()
  await expect(page.getByRole("heading", { name: "훈련 후 · 기록" })).toBeVisible()
  await page.getByRole("button", { name: "지금 입력 확인", exact: true }).click()
  await page.getByRole("button", { name: "거리와 시간 수정", exact: true }).click()
  await page.getByRole("textbox", { name: "거리 (km)" }).fill("8")
  await page.getByRole("button", { name: "입력 확인으로", exact: true }).click()
  await page.getByRole("button", { name: /^저장/u }).click()

  const receipt = page.locator(".journal-save-result")
  await expect(receipt).toBeVisible()
  await expect(receipt).toHaveAttribute("data-storage-state", "confirmed")
  await expect(receipt.locator(".journal-save-result__mark .lucide-check")).toHaveCount(1)
  await expect(receipt).toContainText("저장")
  const savedEntries = await page.evaluate(() => {
    const raw = window.localStorage.getItem("to-local-journal.journal.v2")
    return raw === null ? [] : JSON.parse(raw)
  })
  expect(savedEntries).toHaveLength(1)
  expect(savedEntries[0]).toMatchObject({ kind: "post-session", distanceKm: "8" })
  expect(await page.evaluate(() => window.localStorage.getItem("trainoracle.plan-beta.v1"))).toBe(activePlanBefore)
})

test("a high-school athlete can make a ten-day two-a-day plan without prior records", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== "mobile-chromium", "375px release persona")
  await resetLocalState(page)
  await page.goto("/?app=1")
  await page.getByRole("navigation", { name: "주 탭" }).getByRole("button", { name: "훈련" }).click()
  await completeDetailedPlan(page, { frame: /^10일 계획 받기/u, event: /^1500m/u, division: /고등부/u, experience: /빠른 훈련과 쉬운 훈련을 나눠 꾸준히 해왔어요/u, days: /^매일/u, focus: /지속 페이스 훈련/u, time: /날마다 달라요/u, twice: true })

  await expect(page.getByRole("heading", { name: "계획이 준비됐어요" })).toBeVisible()
  await expect(page.getByRole("group", { name: /훈련 2개/u }).first()).toBeVisible()
  await expect(page.getByLabel("10일 훈련 일정").first()).toContainText(/MAIN|REC|BASE/u)
  await openPlanChanges(page)
  await page.getByRole("group", { name: "계획 확인·변경" })
    .getByRole("button", { name: "추천 근거", exact: true }).click()
  await openPlanOptions(page)
  await page.getByText("계획안 A 세부 정보", { exact: true }).click()
  await expect(page.locator(".plan-candidate-explanation").first()).toContainText("훈련 목표 · 지속 페이스 훈련")
  expect(await page.locator("body").evaluate((body) => body.scrollWidth <= window.innerWidth)).toBe(true)
})

test("a self-directed runner with no journal can still reach an RPE plan", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== "mobile-chromium", "375px release persona")
  await resetLocalState(page)
  await page.goto("/?app=1")
  await page.getByRole("navigation", { name: "주 탭" }).getByRole("button", { name: "훈련" }).click()
  await completeDetailedPlan(page, { frame: /^7일만 먼저 받기/u, event: /^5000m/u, division: /일반부/u, experience: /훈련 계획에 맞춰 달려 본 경험이 있어요/u, days: /^3일/u, focus: /기초 지구력/u, time: /저녁에 운동해요/u })

  await expect(page.getByRole("heading", { name: "계획이 준비됐어요" })).toBeVisible()
  await openPlanOptions(page)
  await page.getByText("계획안 A 세부 정보", { exact: true }).click()
  const summary = page.getByRole("region", { name: "선택한 계획 요약", exact: true })
  await expect(summary.getByText("주요 훈련 없음 · 훈련 3회", { exact: true })).toBeVisible()
  await expect(summary.getByRole("heading", { name: "첫 주요 훈련", exact: true })).toHaveCount(0)
  const configuration = page.locator(".plan-candidate-disclosure").filter({
    has: page.locator("summary", { hasText: /^전체 구성·입력 정보$/u }),
  })
  await configuration.locator(":scope > summary").click()
  await expect(configuration.getByText("시간·힘든 정도로 훈련", { exact: true })).toBeVisible()
  await expect(page.getByText(/내 기록으로 페이스 계산|목표기록으로 페이스 계산|직접 정한 페이스·구간 시간/u)).toHaveCount(0)
  await openPlanChanges(page)
  await page.getByRole("group", { name: "계획 확인·변경" })
    .getByRole("button", { name: "추천 근거", exact: true }).click()
  await expect(page.getByText("기준 기록 없이 만든 계획")).toBeVisible()
  await expect(page.getByText(/확인한 기준 기록이 없어 개인 기록과 일지 수치는 이번 계획 계산에 사용하지 않았어요/u)).toBeVisible()
  expect(await page.evaluate(() => localStorage.getItem("trainoracle.plan-beta.v1"))).toBeNull()
})
