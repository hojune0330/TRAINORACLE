import { expect, test } from "@playwright/test"
import { stateFixture } from "../src/domain/plan-beta-store.test-fixture"
import { openActiveDayReader, openSessionRecords } from "./active-plan-flow"

test("links one explicitly selected plan session to its journal without copying planned intensity", async ({ page }, testInfo) => {
  const browserErrors: string[] = []
  page.on("pageerror", error => browserErrors.push(error.message))
  page.on("console", message => { if (message.type() === "error") browserErrors.push(message.text()) })
  await page.setViewportSize(testInfo.project.name === "mobile-chromium"
    ? { width: 375, height: 667 }
    : { width: 1440, height: 900 })
  const state = stateFixture()
  await page.clock.setFixedTime(new Date(2026, 7, 2, 12))
  await page.addInitScript((plan) => {
    window.localStorage.setItem("trainoracle.plan-beta.v1", JSON.stringify(plan))
  }, state)

  await page.goto("/?app=1")
  await page.getByRole("navigation", { name: "주 탭" }).getByRole("button", { name: "훈련", exact: true }).click()
  const day = await openActiveDayReader(page)
  const morning = day.locator('[data-session-slot="AM"]')
  await openSessionRecords(morning)
  await morning.getByRole("button", { name: "이 훈련 일지 쓰기" }).click()

  await expect(page.getByText("오전 계획", { exact: true })).toBeVisible()
  await page.getByRole("button", { name: "계획대로 마쳤어요" }).click()
  await page.getByRole("button", { name: "오전" }).click()
  await page.getByRole("button", { name: /힘든 정도 6\/10,/u }).click()
  await page.getByRole("button", { name: "없어요" }).click()
  await expect(page.getByRole("heading", { name: "이 내용으로 남길까요?" })).toBeVisible()
  await page.getByRole("button", { name: "이대로 저장", exact: true }).click()
  await page.getByRole("button", { name: "완료", exact: true }).click()

  await expect(page.getByRole("heading", { name: "9일 훈련 계획" })).toBeVisible()
  const stored = await page.evaluate(() => ({
    journal: JSON.parse(window.localStorage.getItem("to-local-journal.journal.v2") ?? "[]"),
    plan: JSON.parse(window.localStorage.getItem("trainoracle.plan-beta.v1") ?? "null"),
  }))
  expect(stored.journal).toHaveLength(1)
  expect(stored.journal[0].title).toBe("계획대로 완료")
  expect(stored.journal[0].system).toBe("")
  expect(stored.journal[0].planExecutionRelation).toBe("AS_PLANNED")
  expect(stored.journal[0].plannedSessionLink.plannedSessionId).toMatch(/^sha256:[a-f0-9]{64}$/u)
  expect(JSON.stringify(stored.journal[0].plannedSessionLink)).not.toContain(state.activePlan.candidateId)
  expect(stored.plan.progress).toEqual([])

  const returnedSession = page.getByRole("dialog").getByRole("group", { name: /오전 세션 · 일지에서 돌아온 세션/u })
  await expect(returnedSession).toBeVisible()
  await expect(returnedSession).toBeInViewport()
  await openSessionRecords(returnedSession)
  await returnedSession.getByRole("button", { name: "계획에도 완료 표시", exact: true }).click()
  await expect.poll(() => page.evaluate(() => JSON.parse(
    window.localStorage.getItem("trainoracle.plan-beta.v1") ?? "null",
  )?.progress)).toEqual([{ sessionDay: 1, sessionSlot: "AM", state: "COMPLETED" }])
  await page.getByRole("dialog").getByRole("button", { name: /^(?:달력|하루씩)으로 돌아가기$/u }).click()
  const beforeReview = await page.evaluate(() => window.localStorage.getItem("trainoracle.plan-beta.v1"))
  // The elapsed frame's review lives inside the next-plan disclosure, which opens by itself.
  await expect(page.getByRole("button", { name: "다음 계획 시작하기", exact: true })).toHaveAttribute("aria-expanded", "true")
  await expect(page.getByRole("button", { name: "기록 확인·다음 계획 조정", exact: true })).toHaveCount(0)
  await page.getByRole("button", { name: "이번 주기 기록 확인", exact: true }).click()
  await expect(page.getByRole("heading", { name: "이번 주기 기록 요약", exact: true })).toBeVisible()
  await expect(page.getByText("계획 RPE와 비교할 수 있는 기록은 1건이에요")).toBeVisible()
  const disclosure = page.getByText("훈련별 비교 근거 1건")
  await disclosure.click()
  await expect(page.getByText("계획의 힘든 정도 2–4/10 · 실제 힘든 정도 6/10 · 직접 입력", { exact: true })).toBeVisible()
  await expect(page.getByText("계획보다 높음", { exact: true })).toBeVisible()
  expect((await disclosure.boundingBox())?.height).toBeGreaterThanOrEqual(44)
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
  expect(await page.evaluate(() => window.localStorage.getItem("trainoracle.plan-beta.v1"))).toBe(beforeReview)
  await page.evaluate(() => document.fonts.ready)
  if (process.env.CAPTURE_PLAN_QA === "1") {
    await expect(page.locator(".saved-toast")).toHaveCount(0, { timeout: 7_000 })
    await page.locator(".plan-adaptation__evidence").scrollIntoViewIfNeeded()
    await page.screenshot({ path: testInfo.outputPath("cycle-evidence.png") })
  }
  expect(browserErrors).toEqual([])
})
