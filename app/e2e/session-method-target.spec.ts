import { expect, test } from "@playwright/test"
import { completeDetailedPlan, openPlanOptions, openPlanChanges } from "./plan-flow"
import { expectActivePlanHeading } from "./active-plan-flow"

test.use({ serviceWorkers: "block" })

async function openWorkoutOptions(page: import("@playwright/test").Page): Promise<void> {
  await openPlanChanges(page)
  const entry = page.getByRole("group", { name: "계획 확인·변경" })
    .getByRole("button", { name: "훈련 조절", exact: true })
  if (await entry.getAttribute("aria-expanded") !== "true") await entry.click()
  await expect(page.getByRole("region", { name: "훈련 조절", exact: true })).toBeVisible()
}

for (const mode of ["shared", "candidate-only", "candidate-B"] as const) test(`${mode}: selects a later MAIN, confirms pace, saves and reloads the exact slot`, async ({ page }) => {
  const errors: string[] = []
  page.on("pageerror", error => errors.push(error.message))
  await page.addInitScript(() => {
    if (localStorage.getItem("trainoracle.athlete-records.v1")) return
    const now = new Date().toISOString()
    localStorage.setItem("trainoracle.athlete-records.v1", JSON.stringify([{
      schemaVersion: 1, id: "e2e-target-record", purpose: "PERSONAL_BEST", eventDistanceM: 5000,
      performanceSeconds: 1111, achievedOn: now.slice(0, 10), seasonId: null,
      enteredBy: "ATHLETE", verificationState: "SELF_REPORTED", sourceRef: "athlete-record:e2e-target-record", savedAt: now,
    }]))
  })
  await page.goto(`${process.env.PLAYWRIGHT_APP_PATH ?? "/"}?app=1`)
  await page.getByRole("navigation", { name: "주 탭" }).getByRole("button", { name: "훈련" }).click()
  await completeDetailedPlan(page, { event: /^5000m\b/u, division: /일반부/u, experience: /빠른 훈련과 쉬운 훈련을 나눠 꾸준히 해왔어요/u, days: /^매일/u, focus: /유산소 반복 훈련/u, template: /5000m 경기 페이스 상세 훈련 포함/u, time: /아침에 운동해요/u, twice: true })
  await openWorkoutOptions(page)
  const method = page.getByRole("region", { name: "처방 확인·조절", exact: true })
  await method.getByText("추천에 참고한 이력", { exact: true }).click()
  await expect(method.getByText(/전체 종목을 합쳐 최근 18개 계획/u)).toBeVisible()
  await expect(method.getByText(/실제 훈련 날짜와 연속 관찰 기간/u)).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  await page.screenshot({ path: test.info().outputPath("method-history-coverage.png") })
  await openPlanOptions(page)
  await page.getByRole("button", { name: "이 훈련을 개인 페이스로 받기" }).last().click()
  await expect(page.getByText("이 계획안의 상세 훈련 위치만 이 날짜로 옮겨요.", { exact: false })).toBeVisible()
  await page.getByRole("button", { name: "변경 취소" }).click()
  await expect(page.getByRole("button", { name: "이 날짜에 적용" })).toHaveCount(0)
  if (mode !== "shared") {
    if (mode === "candidate-B") await page.getByRole("button", { name: "계획안 B 일정 펼치기" }).click()
    await page.getByRole("button", { name: "이 훈련을 개인 페이스로 받기" }).last().click()
    await page.getByRole("button", { name: "이 날짜에 적용" }).click()
    await expect(page.locator("summary").filter({ hasText: "상세 훈련을 적용할 날" })).toHaveCount(0)
    if (mode === "candidate-B") await expect(page.getByRole("button", { name: "계획안 B 일정 접기" })).toBeVisible()
  } else {
    await openWorkoutOptions(page)
    await page.locator("summary").filter({ hasText: "상세 훈련을 적용할 날" }).click()
    const slots = page.getByRole("group", { name: "개인 페이스로 안내받을 주요 훈련" })
    const choices = slots.getByRole("radio")
    expect(await choices.count()).toBeGreaterThan(1)
    const last = choices.last()
    await last.check()
    await expect(last).toBeChecked()
    await page.getByRole("button", { name: "이 날짜에 적용" }).click()
    await slots.scrollIntoViewIfNeeded()
    await page.screenshot({ path: test.info().outputPath("session-target.png") })
    if (test.info().project.name === "touch-narrow") {
      await page.evaluate(() => { document.documentElement.style.fontSize = "200%" })
      await slots.scrollIntoViewIfNeeded()
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
      await page.screenshot({ path: test.info().outputPath("session-target-large-text.png") })
      await page.evaluate(() => { document.documentElement.style.fontSize = "" })
    }
  }
  await openWorkoutOptions(page)
  const evidence = page.getByRole("region", { name: "개인 페이스 기준 기록" })
  await evidence.getByRole("button", { name: /개인 최고.*18분 31초/u }).click()
  await evidence.getByRole("button", { name: "이 기록으로 개인 페이스 적용" }).click()
  await expect(page.getByRole("heading", { name: "계획이 준비됐어요", exact: true })).toBeFocused()
  await openWorkoutOptions(page)
  await expect(evidence.getByRole("status")).toBeVisible()
  await expect(evidence.getByRole("status")).toHaveText("선택한 기록으로 상세 훈련 수치를 계산했어요.")
  await openPlanOptions(page)
  if (mode === "candidate-B") await page.getByRole("button", { name: "B안 선택", exact: true }).click()
  await page.getByRole("button", { name: "이 일정으로 시작", exact: true }).click()
  await expectActivePlanHeading(page)
  const read = () => page.evaluate(() => {
    const value = localStorage.getItem("trainoracle.plan-beta.v1")
    if (value === null) throw new Error("Expected stored plan")
    const state = JSON.parse(value)
    const main = state.activePlan.sessions.filter((s: { role: string }) => s.role === "QUALITY")
    const detail = main.filter((s: { prescription: { kind: string } }) => s.prescription.kind === "PACE_TARGET")
    return { detailCount: detail.length, day: detail[0]?.day, slot: detail[0]?.slot,
      lastMainDay: main.at(-1)?.day, seconds: detail[0]?.prescription.targetRepSeconds, state: value }
  })
  const stored = await read()
  expect(stored.detailCount).toBe(1)
  expect(stored.day).toBe(stored.lastMainDay)
  expect(stored.seconds).toBe(222.2)
  await page.reload()
  expect(await read()).toEqual(stored)
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  expect(errors).toEqual([])
})
