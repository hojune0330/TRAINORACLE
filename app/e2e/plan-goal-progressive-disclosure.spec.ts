import { expect, test } from "@playwright/test"
import { enterPlanWithoutRecord, openPlanOptions, refinePlan } from "./plan-flow"
import { openActiveSessionDetails } from "./active-plan-flow"

test.use({ serviceWorkers: "block" })

test("shows the seven initial plan events from 800m through marathon", async ({ page }, testInfo) => {
  // Given: a new athlete has opened the plan flow.
  await page.goto("/?app=1")
  await page.getByRole("navigation", { name: "주 탭" }).getByRole("button", { name: "훈련", exact: true }).click()
  const choices = page.getByRole("group", { name: "어떤 종목을 준비하세요?" }).getByRole("button")
  await expect(choices).toHaveText(["5km", "10km", "하프 마라톤", "마라톤", "800m", "1500m", "3000m"])
  await page.screenshot({
    path: testInfo.outputPath("supported-plan-events.png"),
    fullPage: true,
  })
})

test("creates a mobile marathon beta plan without inventing pace numbers", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 650 })
  await page.goto("/?app=1")
  await page.getByRole("navigation", { name: "주 탭" }).getByRole("button", { name: "훈련", exact: true }).click()
  await enterPlanWithoutRecord(page, /^마라톤/u)
  await expect(page.getByRole("button", { name: /일반부/u })).toHaveCount(0)
  await page.getByRole("button", { name: /훈련 계획에 맞춰 달려 본 경험/u }).click()
  // A deliberate keyboard choice is separate from the preceding same-position
  // pointer activation, which the intake protects against as a double tap.
  await page.getByRole("button", { name: /^5일/u }).press("Enter")
  await page.getByRole("button", { name: /통증은 없고 몸 상태는 평소와 같아요/u }).click()
  await refinePlan(page, "훈련 종류", /기초 지구력/u)
  await openPlanOptions(page, true)

  await expect(page.getByRole("heading", { name: "계획이 준비됐어요" })).toBeVisible()
  await expect(page.getByRole("region", { name: "마라톤 · 9일 훈련", exact: true })).toBeVisible()
  const candidateA = page.getByRole("article", { name: "계획 A" })
  await candidateA.getByText("계획안 A 세부 정보", { exact: true }).click()
  // No main workout: the first picture is the easy run itself.
  await expect(page.getByRole("region", { name: "이번 훈련", exact: true }).getByRole("heading", { name: /^이지런/u })).toBeVisible()
  await expect(page.getByRole("heading", { name: "첫 주요 훈련", exact: true })).toHaveCount(0)
  await expect(page.getByText(/@(?:10km|하프|마라톤).*RP/u)).toHaveCount(0)
  await expect.poll(() => page.locator(".app-scroll-region").evaluate(
    (element) => element.scrollWidth <= element.clientWidth,
  )).toBe(true)
  await page.getByRole("button", { name: "이 일정으로 시작", exact: true }).click()
  await openActiveSessionDetails(page)
  await page.getByRole("button", { name: "이 훈련을 하는 이유", exact: true }).first().click()
  const reader = page.locator(".session-explanation[open]")
  await reader.getByRole("tab", { name: "이유·근거" }).click()
  await reader.getByText("이번 주기에서 맡는 역할", { exact: true }).click()
  await expect(reader.getByRole("paragraph").filter({ hasText: /대상 종목은 42195m/u })).toBeAttached()
  await reader.getByText("근거와 설명 버전", { exact: true }).click()
  await expect(reader.getByRole("paragraph").filter({ hasText: /^설명 버전 /u })).toBeVisible()
  await expect(reader.getByText("저장된 훈련 구성에 연결된 설명이에요.", { exact: true })).toBeVisible()
  // A catalog's time/RPE guidance is not an invented personal race-pace calculation.
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem("trainoracle.plan-beta.v1")!).activePlan)
  expect(saved.sessions.some((session: { prescription: { kind: string } }) => session.prescription.kind === "PACE_TARGET")).toBe(false)
  const catalogBindings = saved.sessions.flatMap((session: { prescription: { catalogWorkout?: { inputs: { fiveK: unknown; segmentPaces: unknown[]; paceReferences?: unknown[] } } } }) => session.prescription.catalogWorkout ? [session.prescription.catalogWorkout] : [])
  expect(catalogBindings.length).toBeGreaterThan(0)
  for (const binding of catalogBindings) {
    expect(binding.inputs.fiveK).toBeNull()
    expect(binding.inputs.segmentPaces).toEqual([])
    expect(binding.inputs.paceReferences ?? []).toEqual([])
  }
  await reader.getByRole("tab", { name: "주기·기록" }).click()
  await expect(reader.getByText(/미기록을 0이나 훈련 실패로 계산하지 않아요/u)).toBeAttached()
  await reader.getByRole("button", { name: "훈련 일정으로 돌아가기" }).click()
})
