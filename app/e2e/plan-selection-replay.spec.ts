import { expect, test, type Page } from "@playwright/test"
import { completeDetailedPlan, completeQuickPlan } from "./plan-flow"
import { expectActivePlanHeading, openActivePlanCards } from "./active-plan-flow"

test.use({ serviceWorkers: "block" })

const mainTab = (page: Page, name: "홈" | "훈련") =>
  page.getByRole("navigation", { name: "주 탭" }).getByRole("button", { name, exact: true })
const startPlan = (page: Page) => page.getByRole("button", { name: "이 일정으로 시작", exact: true })

function snapshot(page: Page) {
  return page.evaluate(() => ({
    plan: localStorage.getItem("trainoracle.plan-beta.v1"),
    context: localStorage.getItem("trainoracle.plan-adaptation-context.v1"),
  }))
}

async function prepare(page: Page, mode: "quick" | "detailed", startDate?: string) {
  await page.bringToFront()
  await page.goto(`${process.env.PLAYWRIGHT_APP_PATH ?? "/"}?app=1`)
  await mainTab(page, "훈련").click()
  const answers = { event: /^5000m/u, experience: /빠른 훈련과 쉬운 훈련을 나눠 꾸준히 해왔어요/u, days: /^3일/u }
  if (mode === "detailed") {
    await completeDetailedPlan(page, {
      ...answers, division: /일반부/u, focus: /유산소 반복 훈련/u, time: /저녁에 운동해요/u, twice: true,
    })
  } else {
    await completeQuickPlan(page, answers)
    if (startDate) {
      await page.getByText("일정 보고 바꾸기", { exact: true }).click()
      await page.getByRole("button", { name: /^일정.운동 시간$/u }).click()
    }
  }
  if (startDate) {
    const date = page.getByLabel("계획 시작 날짜", { exact: true })
    await date.fill(startDate)
    await expect(date).toHaveValue(startDate)
  } else {
    const dates = page.getByRole("toolbar", { name: "훈련 날짜 선택" })
    await expect(dates.getByRole("button", { name: /^9월 10일 목요일 /u, pressed: true })).toBeVisible()
  }
  await expect(startPlan(page)).toBeEnabled()
}

test("a selected plan reopens from Home with its start date and both sessions", async ({ page }) => {
  await page.clock.setFixedTime(new Date("2026-09-06T03:00:00Z"))
  await prepare(page, "detailed", "2026-09-10")
  await startPlan(page).click()
  await expectActivePlanHeading(page)
  const saved = await snapshot(page)
  expect(saved.plan).not.toBeNull()
  expect(saved.context).not.toBeNull()
  expect(JSON.parse(saved.plan!).intake).toMatchObject({ eventDistanceM: 5000, startDate: "2026-09-10" })

  await mainTab(page, "홈").click()
  await expect(mainTab(page, "홈")).toHaveAttribute("aria-current", "page")
  const board = page.getByRole("region", { name: "훈련 계획", exact: true })
  const nextDate = board.getByRole("article", { name: "오늘 훈련" }).locator("p").filter({ hasText: "다음 훈련" }).locator("time")
  await expect(nextDate).toBeVisible()
  await expect(nextDate).toHaveAttribute("datetime", "2026-09-10")
  await board.getByRole("button", { name: "훈련 계획", exact: true }).click()
  await expectActivePlanHeading(page)
  await openActivePlanCards(page)
  const schedule = page.getByRole("list", { name: "날짜별 계획 미리보기", exact: true })
  for (const slot of ["오전", "오후"]) {
    await expect(schedule.getByRole("button", { name: `9월 10일 목요일 ${slot} 훈련 내용 보기`, exact: true })).toBeVisible()
  }
  expect(await snapshot(page)).toEqual(saved)
})

for (const changedDate of [false, true]) test(`two real tabs: ${changedDate ? "reject changed date" : "acknowledge identical selection"}`, async ({ page, context }) => {
  await page.clock.setFixedTime(new Date("2026-09-10T03:00:00Z"))
  const other = await context.newPage()
  const errors: string[] = []
  for (const tab of [page, other]) tab.on("pageerror", error => errors.push(error.message))
  // Both tabs see today's suggestion. Only the conflicting plan needs a date edit.
  const firstDate = changedDate ? "2026-09-11" : "2026-09-10"
  await test.step("Prepare first tab", () => prepare(page, "quick", changedDate ? firstDate : undefined))
  await test.step("Prepare second tab", () => prepare(other, "quick"))
  expect(await page.evaluate(() => typeof navigator.locks?.request)).toBe("function")
  await page.bringToFront()
  await startPlan(page).click()
  await expectActivePlanHeading(page)
  const before = await snapshot(page)
  expect(before.plan).not.toBeNull()
  expect(before.context).not.toBeNull()
  expect(JSON.parse(before.plan!).intake.startDate).toBe(firstDate)
  await other.clock.setFixedTime(new Date("2026-09-10T03:01:00Z"))
  await other.bringToFront()
  await startPlan(other).click()
  if (changedDate) {
    await expect(other.getByRole("alert")).toBeVisible()
    await expect(startPlan(other)).toBeVisible()
  } else {
    await expectActivePlanHeading(other)
    await other.reload()
    await mainTab(other, "훈련").click()
    await expectActivePlanHeading(other)
  }
  expect(await snapshot(page)).toEqual(before)
  expect(errors).toEqual([])
  await other.close()
})
