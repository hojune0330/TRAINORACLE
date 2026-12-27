import { expect, test } from "@playwright/test"
import { stateFixture } from "../src/domain/plan-beta-store.test-fixture"
import { createPlannedSessionLogDraft } from "../src/domain/planned-session-link"

test("archives the original in the real plan flow and compares it from its journal", async ({ page }, testInfo) => {
  const state = stateFixture()
  state.progress = [{ sessionDay: 1, sessionSlot: "AM", state: "COMPLETED" }]
  const draft = createPlannedSessionLogDraft(state, state.activePlan.sessions[0]!, state.generatedAt)!
  const entry = {
    id: "synthetic-original-plan-e2e", kind: "post-session", date: draft.date, savedAt: state.generatedAt,
    syncState: "local", title: "Original plan comparison", system: "", memo: "",
    distanceKm: "3.2", durationMin: "", avgPace: "", rpe: 6,
    plannedSessionLink: draft.link, activitySlot: "AM", activityOutcome: "PARTIAL", planExecutionRelation: "MODIFIED",
    fieldProvenance: { distanceKm: { provenance: "EXPLICIT" }, rpe: { provenance: "EXPLICIT" } },
  }
  const errors: string[] = []
  page.on("pageerror", error => errors.push(error.message))
  await page.addInitScript(({ plan, journal }) => {
    if (localStorage.getItem("synthetic-original-plan-seeded")) return
    localStorage.setItem("trainoracle.plan-beta.v1", JSON.stringify(plan))
    localStorage.setItem("trainoracle.journal.v1", JSON.stringify([journal]))
    localStorage.setItem("synthetic-original-plan-seeded", "1")
  }, { plan: state, journal: entry })
  await page.goto("/?app=1")
  await page.getByRole("navigation", { name: "주 탭" }).getByRole("button", { name: "훈련", exact: true }).click()
  const activeBefore = JSON.stringify(state)
  await page.getByRole("button", { name: "다음 계획안 만들기" }).click()
  // The stored plan ended long ago, so the gap question comes first.
  await page.getByRole("button", { name: "비슷한 양으로 계속 뛰었어요", exact: true }).click()
  await page.getByRole("button", { name: /통증은 없고 몸 상태는 평소와 같아요/u }).click()
  const acceptPlan = page.getByRole("button", { name: "이 일정으로 시작", exact: true })
  await expect(acceptPlan).toBeVisible()
  expect(await page.evaluate(() => localStorage.getItem("trainoracle.plan-beta.v1"))).toBe(activeBefore)
  expect(await page.evaluate(() => localStorage.getItem("trainoracle.plan-beta.history.v1"))).toBeNull()
  await acceptPlan.click()
  await expect.poll(() => page.evaluate(() => localStorage.getItem("trainoracle.plan-beta.v1"))).not.toBe(activeBefore)
  const activeAfterBytes = await page.evaluate(() => localStorage.getItem("trainoracle.plan-beta.v1"))
  const activeAfter = JSON.parse(activeAfterBytes!)
  expect(activeAfter).toMatchObject({ version: 3, progress: [] })
  const snapshot = await page.evaluate(() => JSON.parse(localStorage.getItem("trainoracle.plan-beta.history.v1")!))
  expect(snapshot).toHaveLength(1)
  expect(snapshot[0]).toMatchObject({ version: 5, archiveReason: "MANUAL", originalPlan: state })
  expect(snapshot[0].originalPlan).toEqual(state)

  await page.reload()
  await page.getByRole("region", { name: "최근 하루 기록" }).getByRole("button", { name: /기록 1개 보기/u }).click()
  const journalEntry = page.getByRole("region", { name: /Original plan comparison/u })
  await expect(journalEntry).toContainText("3.2")
  await expect(journalEntry).toContainText("힘든 정도")
  await expect(journalEntry.getByText("시간", { exact: true })).toHaveCount(0)
  await expect(journalEntry.getByText("평균 페이스", { exact: true })).toHaveCount(0)
  const summary = page.getByText("계획과 비교", { exact: true })
  await summary.scrollIntoViewIfNeeded()
  if (testInfo.project.name === "desktop-chromium") {
    await summary.focus()
    await page.keyboard.press("Enter")
  } else await summary.click()
  await expect(page.getByText("그때 보관한 계획", { exact: true })).toBeVisible()
  expect((await summary.boundingBox())!.height).toBeGreaterThanOrEqual(44)
  const opener = page.getByRole("button", { name: "훈련 방법과 이유" })
  await opener.click()
  const reader = page.getByRole("dialog")
  await expect(reader.getByRole("article", { name: "훈련 메모 미리보기" })).toBeVisible()
  await expect(reader.getByRole("article", { name: "훈련 메모 미리보기" })).toContainText("당시 계획")
  await reader.getByRole("tab", { name: "주기·기록" }).click()
  await expect(reader.getByText("계획의 일부를 수행한 기록", { exact: true })).toBeVisible()
  await expect(reader.getByText("3.2km", { exact: true })).toBeVisible()
  await expect(reader.getByText(/^(?:실제 힘든 정도 )?6\/10 · 직접 입력$/u)).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  await page.screenshot({ path: testInfo.outputPath("archived-original-comparison.png") })
  await reader.getByRole("heading", { name: "실제 기록", exact: true }).scrollIntoViewIfNeeded()
  await page.screenshot({ path: testInfo.outputPath("archived-original-actual.png") })
  await page.evaluate(() => { document.documentElement.style.fontSize = "200%" })
  expect(await reader.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true)
  const clippedHeaderText = await reader.evaluate(element => {
    const bounds = element.getBoundingClientRect()
    return [...element.querySelectorAll(".session-explanation__header h2, .session-explanation__tabs button")].flatMap(node => {
      const range = document.createRange()
      range.selectNodeContents(node)
      return [...range.getClientRects()].filter(rect => rect.right > bounds.right + 1 || rect.left < bounds.left - 1)
        .map(rect => ({ text: node.textContent, left: rect.left, right: rect.right, availableRight: bounds.right }))
    })
  })
  expect(clippedHeaderText).toEqual([])
  await reader.getByRole("button", { name: "일지로 돌아가기" }).scrollIntoViewIfNeeded()
  await page.screenshot({ path: testInfo.outputPath("archived-original-200-percent.png") })
  await page.evaluate(() => { document.documentElement.style.fontSize = "" })
  await reader.getByRole("button", { name: "일지로 돌아가기" }).click()
  await expect(opener).toBeFocused()
  await expect(opener).toBeInViewport()
  await expect.poll(() => opener.evaluate(element => {
    const bounds = element.getBoundingClientRect()
    return element.contains(document.elementFromPoint(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2))
  }), { message: "Restored opener must be reachable above the app navigation" }).toBe(true)
  await page.screenshot({ path: testInfo.outputPath("archived-original-return.png") })
  await opener.click()
  await expect(reader).toBeVisible()
  await page.keyboard.press("Escape")
  await expect(reader).not.toBeVisible()
  await expect(opener).toBeFocused()
  await expect(opener).toBeInViewport()
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem("trainoracle.plan-beta.history.v1")!))).toEqual(snapshot)
  expect(await page.evaluate(() => localStorage.getItem("trainoracle.plan-beta.v1"))).toBe(activeAfterBytes)
  expect(errors).toEqual([])
})
