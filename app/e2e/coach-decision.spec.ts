import { expect, test, type Page } from "@playwright/test"
import type { PlanBetaStateV3 } from "../src/domain/plan-beta-schema"
import { enterPlanWithoutRecord, refinePlan } from "./plan-flow"
import { openActiveDayReader, openSessionRecords } from "./active-plan-flow"

async function openTraining(page: Page, day: number) {
  await page.clock.setFixedTime(new Date(2027, 0, 4 + day - 1, 18))
  await page.goto("/?app=1", { waitUntil: "domcontentloaded", timeout: 45000 })
  await page.getByRole("navigation", { name: "주 탭" }).getByRole("button", { name: "훈련", exact: true }).click()
}

async function chooseRunningPlan(page: Page) {
  await enterPlanWithoutRecord(page, "5000")
  // Separate deliberate answers even when two successive buttons share the same tap target.
  for (const name of [/훈련 계획에 맞춰 달려 본 경험/u, /^5일/u, /통증은 없고 몸 상태는 평소와 같아요/u]) {
    await page.getByRole("button", { name }).press("Enter")
  }
}

const read = (page: Page): Promise<PlanBetaStateV3> => page.evaluate(() =>
  JSON.parse(localStorage.getItem("trainoracle.plan-beta.v1") ?? "null"))
const mains = (state: PlanBetaStateV3) => state.activePlan.sessions.filter(s => s.role === "QUALITY")
const workouts = (state: PlanBetaStateV3) => mains(state).map(s =>
  s.prescription.kind === "RPE_TIME_RANGE" ? s.prescription.catalogWorkout?.catalogId : undefined)

async function openManualLog(page: Page) {
  const manual = page.getByRole("button", { name: "직접 기록하기", exact: true })
  const quick = page.getByTestId("entry-choice-quick-session")
  await expect(manual.or(quick)).toBeVisible()
  if (await manual.isVisible()) await manual.click()
  await quick.click()
}

async function logPlanned(page: Page, { day, slot, role }: PlanBetaStateV3["activePlan"]["sessions"][number], rpe: number,
  { direct = false, shortened = false, afterReduction = false } = {}) {
  await openTraining(page, day + (afterReduction ? 9 : 0))
  if (direct) {
    await expect(page.locator(".active-plan")).toBeVisible()
    await page.getByRole("navigation", { name: "주 탭" }).getByRole("button", { name: "기록하기", exact: true }).click()
    const planned = page.getByTestId("entry-choice-planned")
    await expect(planned.or(page.getByTestId("entry-choice-quick-session"))).toBeVisible()
    if (!shortened && await planned.isVisible()) {
      await planned.click()
    } else {
      await openManualLog(page)
      const choice = page.getByRole("region", { name: "훈련표에서 고르기" })
      await expect(page.getByRole("button", { name: "계획대로 마쳤어요" })).toHaveCount(0)
      await choice.getByRole("button", { name: /이 훈련 일지 쓰기/u }).click()
    }
    await expect(page.getByRole("region", { name: "기록할 훈련의 원래 계획" })).toBeVisible()
  } else {
    const reader = await openActiveDayReader(page, day - 1)
    const session = reader.locator(`[data-session-slot="${slot}"]`)
    await openSessionRecords(session)
    await session.getByRole("button", { name: "이 훈련 일지 쓰기" }).click()
  }
  await page.getByRole("button", { name: shortened ? /^일부만 했거나 (?:내용을 )?바꿨어요/u : "계획대로 마쳤어요" }).click()
  await page.getByRole("button", { name: slot === "AM" ? "오전" : "오후", exact: true }).click()
  await page.getByRole("button", { name: new RegExp("힘든 정도 " + rpe + "/10,") }).click()
  await page.getByRole("button", { name: "없어요", exact: true }).click()
  if (shortened) await page.getByRole("button", { name: "시간을 줄였어요" }).click()
  await page.getByRole("button", { name: "이대로 저장", exact: true }).click()
  const coaching = page.getByRole("region", { name: "이번 훈련 코칭" })
  if (role === "EASY") {
    await expect(coaching).toContainText(direct ? "2회가 목표보다 힘들었어요" : rpe + "점")
    await expect(coaching).toContainText(direct ? "평소보다 빨리 뛰었나요" : "목표")
  } else if (afterReduction) {
    await expect(coaching).toContainText(direct ? "지난번엔 두 번 다" : "양을 줄이고 처음")
    await expect(coaching).toContainText(direct ? "지금 양을 유지" : "목표에 맞았어요")
  } else {
    await expect(coaching).toContainText(shortened ? "시간을 줄였어요" : direct ? "이틀 모두 9점" : rpe + "점")
    await expect(coaching).toContainText(shortened ? "시간이 부족했나요" : direct ? "양을 줄일" : "목표는")
  }
  await page.getByRole("button", { name: "완료", exact: true }).click()
  await expect(page.locator(".active-plan")).toBeVisible()
}

test("quick running plan uses the athlete's actual answers, proposes a change and reopens only the selected dose", async ({ page }) => {
  test.setTimeout(90000)
  page.setDefaultTimeout(12000)
  const errors: string[] = []
  page.on("pageerror", err => errors.push(err.message))
  await openTraining(page, 1)
  await chooseRunningPlan(page)
  await page.getByRole("button", { name: "이 일정으로 시작", exact: true }).click()
  await expect(page.locator(".active-plan")).toBeVisible()
  const first = await read(page)
  expect(first.intake.trainingFocus).toBe("VO2_INTENT")
  expect(first.intake.requestedFrameLength).toBe(9)
  expect(mains(first).length).toBeGreaterThanOrEqual(2)
  for (const [index, session] of mains(first).entries()) await logPlanned(page, session, 9, { direct: index === 1 })
  await page.getByRole("navigation", { name: "주 탭" }).getByRole("button", { name: "기록하기", exact: true }).click()
  await expect(page.getByTestId("entry-choice-planned")).toHaveCount(0)
  await openManualLog(page)
  await expect(page.getByRole("heading", { name: /운동은 어떻게 됐나요/u })).toBeVisible()
  await expect(page.getByRole("region", { name: "훈련표에서 고르기" })).toHaveCount(0)
  await openTraining(page, 10)
  await page.getByRole("button", { name: "다음 계획안 만들기", exact: true }).click()
  await page.getByRole("button", { name: /통증은 없고 몸 상태는 평소와 같아요/u }).click()
  const feedback = page.getByRole("region", { name: "이전 수행 반영" })
  await expect(feedback).toContainText("목표보다 힘들었어요")
  await expect(feedback).toContainText("이틀 모두 9점")
  await expect(feedback).toContainText("줄여요")
  expect(workouts(await read(page))).toEqual(workouts(first))
  await page.getByRole("button", { name: "이 일정으로 시작", exact: true }).click()
  await expect(page.locator(".active-plan")).toBeVisible()
  await openTraining(page, 10)
  await expect(page.locator(".active-plan")).toBeVisible()
  const next = await read(page)
  expect(next.intake.startDate).toBe("2027-01-13")
  expect(workouts(next)).toEqual(workouts(first).map(id => id + "-LOWER"))
  for (const [index, session] of mains(next).entries()) await logPlanned(page, session, 7, { direct: index === 1, afterReduction: true })
  await openTraining(page, 19)
  await page.getByRole("button", { name: "다음 계획안 만들기", exact: true }).click()
  await page.getByRole("button", { name: /통증은 없고 몸 상태는 평소와 같아요/u }).click()
  await expect(feedback).toContainText("목표 범위 안")
  await expect(feedback).toContainText("양을 줄인 뒤엔 이틀 모두 7점")
  await page.getByRole("button", { name: "이 일정으로 시작", exact: true }).click()
  await expect(page.locator(".active-plan")).toBeVisible()
  await openTraining(page, 19)
  await expect(page.locator(".active-plan")).toBeVisible()
  const third = await read(page)
  expect(third.intake.startDate).toBe("2027-01-22")
  expect(workouts(third)).toEqual(workouts(next))
  expect(errors).toEqual([])
})

test("an explicit base week carries difficult easy runs into the review without issuing a main dose", async ({ page }) => {
  test.setTimeout(90000)
  page.setDefaultTimeout(12000)
  await openTraining(page, 1)
  await chooseRunningPlan(page)
  const more = page.getByText("일정 보고 바꾸기", { exact: true })
  if (await more.isVisible()) await more.click()
  await refinePlan(page, "훈련 종류", /기초 지구력/u)
  await page.getByRole("button", { name: "이 일정으로 시작", exact: true }).click()
  await expect(page.locator(".active-plan")).toBeVisible()
  const first = await read(page)
  expect(first.intake.trainingFocus).toBe("BASE_INTENT")
  expect(mains(first)).toHaveLength(0)
  const easy = first.activePlan.sessions.filter(s => s.role === "EASY")
  await logPlanned(page, easy[0]!, 8)
  await logPlanned(page, easy[1]!, 8, { direct: true })
  await logPlanned(page, easy[2]!, 3)
  await openTraining(page, 10)
  await page.getByRole("button", { name: "다음 계획안 만들기", exact: true }).click()
  await page.getByRole("button", { name: /통증은 없고 몸 상태는 평소와 같아요/u }).click()
  const feedback = page.getByRole("region", { name: "이전 수행 반영" })
  await expect(feedback).toContainText("평소보다 빨리 뛰었나요")
  const secondDate = String(easy[1]!.day + 3).padStart(2, "0")
  await expect(feedback).toContainText("01/" + secondDate)
  await expect(feedback).not.toContainText(/MAIN|줄여요/u)
  expect((await read(page)).activePlan.candidateId).toBe(first.activePlan.candidateId)
})

test("a shorter run opens the actual availability editor instead of reducing the dose from two ratings", async ({ page }) => {
  test.setTimeout(90000)
  page.setDefaultTimeout(12000)
  await openTraining(page, 1)
  await chooseRunningPlan(page)
  await page.getByRole("button", { name: "이 일정으로 시작", exact: true }).click()
  await expect(page.locator(".active-plan")).toBeVisible()
  const first = await read(page)
  const [early, late] = mains(first)
  await logPlanned(page, early!, 9)
  await logPlanned(page, late!, 9, { direct: true, shortened: true })
  await openTraining(page, 10)
  await page.getByRole("button", { name: "다음 계획안 만들기", exact: true }).click()
  await page.getByRole("button", { name: "다음에 가능한 시간 바꾸기" }).click()
  const editor = page.getByRole("region", { name: "훈련 가능 일정" })
  await expect(editor.locator('button[aria-pressed="true"]')).toHaveCount(5)
  await editor.getByRole("textbox", { name: /하루 최대/u }).fill("45")
  await editor.getByRole("button", { name: "이 일정으로 정하기" }).click()
  await page.getByRole("button", { name: /통증은 없고 몸 상태는 평소와 같아요/u }).click()
  await expect(page.getByRole("region", { name: "이전 수행 반영" })).not.toContainText(/2회 중 2회|이틀 모두 9점/u)
  await page.getByRole("button", { name: "이 일정으로 시작", exact: true }).click()
  await expect(page.locator(".active-plan")).toBeVisible()
  await openTraining(page, 10)
  await expect(page.locator(".active-plan")).toBeVisible()
  const next = await read(page)
  expect(next.intake.personalSchedule?.days.map(d => d.maxMinutes)).toEqual([45, 45, 45, 45, 45])
  expect(workouts(next)).toEqual(workouts(first))
})
