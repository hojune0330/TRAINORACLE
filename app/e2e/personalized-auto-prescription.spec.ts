import { expect, test } from "@playwright/test"
import type { Locator, Page } from "@playwright/test"
import { completeDetailedPlan, completeQuickPlan, openPlanOptions, openPlanChanges } from "./plan-flow"
import { expectActivePlanHeading, openActiveSessionDetails, openMemo } from "./active-plan-flow"
import { undersizedInteractiveTargets } from "./touch-audit"

test.use({ serviceWorkers: "block" })
const appPath = process.env.PLAYWRIGHT_APP_PATH ?? "/"
const fiveKNotation = /5 × 1000m/u
// A row says what to run; the workout's own screen has the pace and the recovery.
const fiveKCardNotation = /1km씩 5회/u
const fiveKNumericNotation = /5 × 1km(?: · \d+(?:\.\d+)?초| @ \d+(?:\.\d+)?s)\/1km/u
const currentRecords = [
  {
    schemaVersion: 1,
    id: "e2e-pb-5k",
    purpose: "PERSONAL_BEST",
    eventDistanceM: 5000,
    performanceSeconds: 1110,
    achievedOn: "2026-05-10",
    seasonId: null,
    enteredBy: "ATHLETE",
    verificationState: "SELF_REPORTED",
    sourceRef: "athlete-record:e2e-pb-5k",
    savedAt: "2026-05-10T12:00:00.000Z",
  },
  {
    schemaVersion: 1,
    id: "e2e-sb-5k",
    purpose: "SEASON_BEST",
    eventDistanceM: 5000,
    performanceSeconds: 1140,
    achievedOn: "2026-04-20",
    seasonId: "2026",
    enteredBy: "ATHLETE",
    verificationState: "SELF_REPORTED",
    sourceRef: "athlete-record:e2e-sb-5k",
    savedAt: "2026-04-20T12:00:00.000Z",
  },
] as const

async function seedRecords(page: Page, records: unknown): Promise<void> {
  await page.addInitScript((seed) => {
    window.localStorage.setItem("trainoracle.athlete-records.v1", JSON.stringify(seed))
  }, records)
}

async function openPlan(page: Page): Promise<void> {
  await page.goto(`${appPath}?app=1`)
  await page.getByRole("navigation", { name: "주 탭" })
    .getByRole("button", { name: "훈련" })
    .click()
}

async function reachExperiencedFiveKCandidates(
  page: Page,
  divisionName: RegExp = /일반부/u,
): Promise<void> {
  await completeDetailedPlan(page, { division: divisionName, event: /^5000m\b/u, experience: /빠른 훈련과 쉬운 훈련을 나눠 꾸준히 해왔어요/u, days: /^3일/u, focus: /유산소 반복 훈련/u, template: /5000m 경기 페이스 상세 훈련 포함/u, time: /아침에 운동해요/u })
}

async function openWorkoutOptions(page: Page): Promise<void> {
  await openPlanChanges(page)
  const entry = page.getByRole("group", { name: "계획 확인·변경" })
    .getByRole("button", { name: "훈련 조절", exact: true })
  if (await entry.getAttribute("aria-expanded") !== "true") await entry.click()
  await expect(page.getByRole("region", { name: "훈련 조절", exact: true })).toBeVisible()
}

async function openCandidateDetails(page: Page, candidate: Locator): Promise<Locator> {
  await candidate.getByRole("button", { name: /훈련 내용 보기$/u }).filter({ hasText: fiveKCardNotation }).click()
  const reader = page.locator(".plan-day-reader[open]")
  await expect(reader).toBeVisible()
  await openMemo(reader)
  return reader
}

async function closeCandidateDetails(reader: Locator): Promise<void> {
  await reader.getByRole("button", { name: /^(?:달력|하루씩)으로 돌아가기$/u }).click()
  await expect(reader).toHaveCount(0)
}

async function expectPaceSource(page: Page, day: Locator, expected: RegExp): Promise<void> {
  await day.getByRole("button", { name: "이 훈련을 하는 이유", exact: true }).click()
  const explanation = page.locator(".session-explanation[open]")
  await explanation.locator("summary", { hasText: "페이스 계산 보기" }).click()
  await explanation.locator("summary", { hasText: "추천 기준" }).click()
  await expect(explanation.getByRole("definition").filter({ hasText: expected })).toBeVisible()
  await explanation.getByRole("button", { name: "훈련 일정으로 돌아가기" }).click()
  await expect(explanation).toHaveCount(0)
  await expect(day).toBeVisible()
}

async function assertViewportIntegrity(page: Page): Promise<void> {
  expect(await page.evaluate(() => ({
    documentFits: document.documentElement.scrollWidth <= document.documentElement.clientWidth,
    bodyFits: document.body.scrollWidth <= window.innerWidth,
  }))).toEqual({ documentFits: true, bodyFits: true })
}

async function assertKeyboardFocus(page: Page): Promise<void> {
  await page.locator(".plan-day-reader[open]").getByRole("button").first().focus()
  await page.keyboard.press("Tab")
  const focus = await page.evaluate(() => {
    const active = document.activeElement
    if (!(active instanceof HTMLElement)) return null
    const style = window.getComputedStyle(active)
    return {
      tag: active.tagName,
      text: active.textContent?.trim().slice(0, 80) ?? "",
      visible: style.outlineStyle !== "none" || style.boxShadow !== "none",
    }
  })
  expect(focus).not.toBeNull()
  expect(focus?.visible).toBe(true)
}

async function assertTouchTargets(page: Page, root = page.locator("body")): Promise<void> {
  expect(await undersizedInteractiveTargets(root)).toEqual([])
}

async function assertEvidenceHelpDoesNotOverlap(page: Page): Promise<void> {
  await openPlanChanges(page)
  await page.getByRole("group", { name: "계획 확인·변경" })
    .getByRole("button", { name: "추천 근거", exact: true }).click()
  const strip = page.locator(".plan-source-strip")
    .filter({ has: page.locator(".plan-source-strip__title") })
    .first()
  await expect(strip).toBeVisible()
  const geometry = await strip.evaluate((element) => {
    const title = element.querySelector<HTMLElement>(".plan-source-strip__title")
    const button = element.querySelector<HTMLElement>("strong button")
    const detail = element.querySelector<HTMLElement>("small")
    if (title === null || button === null || detail === null) return null
    const titleRect = title.getBoundingClientRect()
    const buttonRect = button.getBoundingClientRect()
    const detailRect = detail.getBoundingClientRect()
    const focusRect = {
      left: buttonRect.left - 2,
      right: buttonRect.right + 2,
      top: buttonRect.top - 2,
      bottom: buttonRect.bottom + 2,
    }
    const intersects = (rect: DOMRect) => !(
      focusRect.right <= rect.left
      || focusRect.left >= rect.right
      || focusRect.bottom <= rect.top
      || focusRect.top >= rect.bottom
    )
    return {
      titleOverlap: intersects(titleRect),
      detailOverlap: intersects(detailRect),
    }
  })
  expect(geometry).toEqual({ titleOverlap: false, detailOverlap: false })
}

async function bindFirstRecord(page: Page): Promise<void> {
  await openWorkoutOptions(page)
  const picker = page.getByRole("region", { name: "개인 페이스 기준 기록" })
  await picker.getByRole("button", { name: /개인 최고.*18분 30초/u }).click()
  await picker.getByText("다른 같은 종목 기록과 비교").click()
  await picker.getByRole("button", { name: /비교 기록.*시즌 최고.*19분/u }).click()
  await expect(picker.getByText(/기준 기록.*18분 30초/u)).toBeVisible()
  await expect(picker.getByText(/비교만.*19분/u)).toBeVisible()
  await picker.getByRole("button", { name: "이 기록으로 개인 페이스 적용" }).click()
  await expect(page.getByRole("heading", { name: "계획이 준비됐어요", exact: true })).toBeFocused()
  await openWorkoutOptions(page)
  await expect(picker.getByRole("status")).toHaveText("선택한 기록으로 상세 훈련 수치를 계산했어요.")
  await openPlanOptions(page, true)
}

for (const viewport of [
  { name: "mobile-320x650", width: 320, height: 650 },
  { name: "mobile-375x667", width: 375, height: 667 },
  { name: "desktop-1440x900", width: 1440, height: 900 },
] as const) {
  test(`binds, selects, reloads, and rechecks the exact prescription at ${viewport.name}`, async ({ page }) => {
    await page.setViewportSize({ width: viewport.width, height: viewport.height })
    const browserErrors: string[] = []
    page.on("console", (message) => {
      if (message.type() === "error") browserErrors.push(message.text())
    })
    page.on("pageerror", (error) => browserErrors.push(error.message))
    await seedRecords(page, currentRecords)
    await openPlan(page)
    await reachExperiencedFiveKCandidates(page)
    await bindFirstRecord(page)

    const candidateA = page.getByRole("region", { name: "다른 계획 비교", exact: true }).locator(".plan-candidate").first()
    await expect(candidateA.getByText(fiveKCardNotation).first()).toBeVisible()
    const candidateReader = await openCandidateDetails(page, candidateA)
    if (viewport.width === 320) {
      await test.info().attach("candidate-reader-dom", { body: await candidateReader.ariaSnapshot(), contentType: "text/plain" })
    }
    await expect(candidateReader.getByText(fiveKNotation).first()).toBeVisible()
    const memo = candidateReader.getByRole("article", { name: "훈련 메모 미리보기" })
    await expect(memo).toContainText("1000m마다 3분 42초")
    await expect(memo).toContainText("2분 30초 조깅")
    await expectPaceSource(page, candidateReader, /개인 최고.*18분 30초.*2026-05-10/u)
    await assertViewportIntegrity(page)
    await assertTouchTargets(page, candidateReader)
    await assertKeyboardFocus(page)
    await candidateReader.screenshot({ path: test.info().outputPath(`${viewport.name}-candidate-prescription.png`) })
    await closeCandidateDetails(candidateReader)
    await assertTouchTargets(page)
    await assertEvidenceHelpDoesNotOverlap(page)
    await page.screenshot({
      path: test.info().outputPath(`${viewport.name}-candidates.png`),
      fullPage: true,
    })

    await openPlanOptions(page)
    await page.getByRole("button", { name: "이 일정으로 시작", exact: true }).click()
    await expectActivePlanHeading(page)
    const storedSequence = await page.evaluate(() => {
      const state = JSON.parse(localStorage.getItem("trainoracle.plan-beta.v1")!)
      const p = state.activePlan.sessions.find((s: { prescription: { kind: string } }) => s.prescription.kind === "PACE_TARGET").prescription
      if (p.sequence?.version !== 2) throw new Error("Expected stored V2 sequence")
      if (p.targetRepSeconds !== 222 || p.repetitionsPerSet !== 5 || p.repetitionDistanceM !== 1000
        || p.repetitionRecoverySeconds !== 150 || p.repetitionRecoveryMode !== "JOG") {
        throw new Error("Expected the exact confirmed 5K prescription")
      }
      return JSON.stringify(p.sequence)
    })
    await page.reload()
    await page.getByRole("navigation", { name: "주 탭" })
      .getByRole("button", { name: "훈련" })
      .click()
    const activeSession = await openActiveSessionDetails(page, fiveKNotation)
    await activeSession.getByRole("button", { name: "이 훈련을 하는 이유", exact: true }).click()
    const reader = page.locator(".session-explanation[open]")
    await reader.getByRole("tab", { name: "방법", exact: true }).click()
    const method = reader.getByRole("article", { name: "훈련 메모 미리보기" })
    await expect(method).toHaveAttribute("data-view", "core")
    await expect(method).toContainText("5 × 1000m")
    await expect(method).toContainText("1000m마다 3분 42초")
    await expect(method).toContainText("2분 30초 조깅")
    await expect(method.getByRole("term").filter({ hasText: /^(준비|정리)$/u })).toHaveCount(0)
    await reader.getByRole("button", { name: "자세히", exact: true }).click()
    await expect(method).toHaveAttribute("data-view", "method")
    await expect(method.getByText("준비", { exact: true })).toBeVisible()
    await expect(method.getByText("정리", { exact: true })).toBeVisible()
    await expect(method).toContainText("5 × 1000m")
    await expect(method).toContainText("1000m마다 3분 42초")
    await expect(method).toContainText("2분 30초 조깅")
    await method.scrollIntoViewIfNeeded()
    await page.screenshot({ path: test.info().outputPath(`${viewport.name}-stored-sequence.png`) })
    await reader.getByRole("button", { name: "훈련 일정으로 돌아가기" }).click()
    expect(await page.evaluate(() => {
      const state = JSON.parse(localStorage.getItem("trainoracle.plan-beta.v1")!)
      return JSON.stringify(state.activePlan.sessions.find((s: { prescription: { kind: string } }) => s.prescription.kind === "PACE_TARGET").prescription.sequence)
    })).toBe(storedSequence)
    await activeSession.getByText("시작 전 확인").click()
    await expect(page.getByRole("button", {
      name: "통증 없고 평소와 같음 · 다시 시작 확인",
    })).toHaveCount(0)
    await activeSession.getByRole("button", { name: "통증 없고 평소와 같음 · 시작 확인" }).click()
    await expect(activeSession.getByRole("status")).toContainText("시작할 수 있어요")
    await activeSession.getByRole("button", { name: "통증·이상 또는 잘 모르겠음" }).click()
    await expect(activeSession.getByRole("status")).toContainText("몸 상태가 괜찮은지 확인되지 않아 안내를 멈췄어요.")
    await assertViewportIntegrity(page)
    await assertTouchTargets(page)
    await page.screenshot({
      path: test.info().outputPath(`${viewport.name}-active.png`),
      fullPage: true,
    })
    expect(browserErrors).toEqual([])
  })
}

test("keeps youth and adult 5K eligibility and dose identical", async ({ browser }) => {
  const storedDoses: unknown[] = []

  for (const divisionName of [/중등부/u, /일반부/u]) {
    const context = await browser.newContext({ serviceWorkers: "block" })
    const page = await context.newPage()
    await seedRecords(page, currentRecords)
    await openPlan(page)
    await reachExperiencedFiveKCandidates(page, divisionName)
    await openPlanChanges(page)
    await page.getByRole("group", { name: "계획 확인·변경" })
      .getByRole("button", { name: "추천 근거", exact: true }).click()
    await expect(page.getByText(new RegExp(`참가 부문: ${divisionName.source}`, "u"))).toBeVisible()
    await bindFirstRecord(page)
    const candidateA = page.getByRole("region", { name: "다른 계획 비교", exact: true }).locator(".plan-candidate").first()
    await expect(candidateA.getByText(fiveKCardNotation).first()).toBeVisible()
    const candidateReader = await openCandidateDetails(page, candidateA)
    await expect(candidateReader.getByText(fiveKNotation).first()).toBeVisible()
    await closeCandidateDetails(candidateReader)
    await page.getByRole("button", { name: /이 일정으로 시작/u }).click()
    await expectActivePlanHeading(page)

    storedDoses.push(await page.evaluate(() => {
      const raw = window.localStorage.getItem("trainoracle.plan-beta.v1")
      if (raw === null) throw new Error("Expected an active plan snapshot")
      const stored = JSON.parse(raw) as {
        readonly activePlan: {
          readonly selectedEnergyIntent: string
          readonly frame: unknown
          readonly sessions: unknown
        }
      }
      return {
        selectedEnergyIntent: stored.activePlan.selectedEnergyIntent,
        frame: stored.activePlan.frame,
        sessions: stored.activePlan.sessions,
      }
    }))

    await page.reload()
    await page.getByRole("navigation", { name: "주 탭" })
      .getByRole("button", { name: "훈련" })
      .click()
    await openActiveSessionDetails(page, fiveKNotation)
    await context.close()
  }

  expect(storedDoses).toHaveLength(2)
  expect(storedDoses[0]).toEqual(storedDoses[1])
})

test("requires reconfirmation after replacing the selected record", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 667 })
  await seedRecords(page, currentRecords)
  await openPlan(page)
  await reachExperiencedFiveKCandidates(page)
  await openWorkoutOptions(page)
  const picker = page.getByRole("region", { name: "개인 페이스 기준 기록" })
  await picker.getByRole("button", { name: /개인 최고.*18분 30초/u }).click()
  await picker.getByRole("button", { name: "이 기록으로 개인 페이스 적용" }).click()
  await expect(page.getByRole("heading", { name: "계획이 준비됐어요", exact: true })).toBeFocused()
  await openPlanOptions(page, true)
  const originalCandidateA = page.getByRole("region", { name: "다른 계획 비교", exact: true }).locator(".plan-candidate").first()
  await expect(originalCandidateA.getByText(fiveKCardNotation).first()).toBeVisible()
  const originalReader = await openCandidateDetails(page, originalCandidateA)
  await expect(originalReader.getByText(fiveKNotation).first()).toBeVisible()
  await closeCandidateDetails(originalReader)

  await openWorkoutOptions(page)
  await picker.getByRole("button", { name: /^시즌 최고.*19분/u }).click()
  // A catalog's uncalculated pattern may remain, but no confirmed numeric
  // prescription or previous record's target may survive this change.
  await expect(page.locator(".plan-detailed-prescription")).toHaveCount(0)
  await expect(page.getByText(fiveKNumericNotation)).toHaveCount(0)
  await expect(page.getByText("새로 고른 기준 기록을 확인한 뒤 계획을 선택해 주세요.")).toBeVisible()
  await openPlanOptions(page)
  await expect(page.getByRole("button", { name: "A안 선택됨", exact: true })).toBeDisabled()

  await openWorkoutOptions(page)
  await picker.getByRole("button", { name: "이 기록으로 개인 페이스 적용" }).click()
  await expect(page.getByRole("heading", { name: "계획이 준비됐어요", exact: true })).toBeFocused()
  await openPlanOptions(page, true)
  await expect(page.getByRole("button", { name: "A안 선택됨", exact: true })).toBeEnabled()
  const candidateA = page.getByRole("region", { name: "다른 계획 비교", exact: true }).locator(".plan-candidate").first()
  const candidateReader = await openCandidateDetails(page, candidateA)
  await expectPaceSource(page, candidateReader, /시즌 최고.*5000m.*19분.*2026-04-20/u)
  await closeCandidateDetails(candidateReader)
})
test("keeps stale evidence RPE-only", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 667 })
  await seedRecords(page, [{
    ...currentRecords[0],
    id: "e2e-stale-5k",
    achievedOn: "2024-01-01",
    sourceRef: "athlete-record:e2e-stale-5k",
  }])
  await openPlan(page)
  await reachExperiencedFiveKCandidates(page)
  await openWorkoutOptions(page)
  const picker = page.getByRole("region", { name: "개인 페이스 기준 기록" })
  await picker.getByRole("button", { name: /개인 최고.*18분 30초/u }).click()
  await picker.getByRole("button", { name: "이 기록으로 개인 페이스 적용" }).click()
  await openWorkoutOptions(page)
  await expect(picker).toContainText("선택한 기록일이 현재 기준 범위를 벗어났어요")
  await expect(page.locator(".plan-detailed-prescription")).toHaveCount(0)
  await expect(page.getByText(fiveKNumericNotation)).toHaveCount(0)
  await page.screenshot({ path: test.info().outputPath("mobile-375x667-stale.png"), fullPage: true })
})

test("keeps missing evidence RPE-only", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 667 })
  await openPlan(page)
  await reachExperiencedFiveKCandidates(page)
  await openWorkoutOptions(page)
  await page.getByRole("button", { name: "기준 기록 확인하기", exact: true }).click()
  await expect(page.getByText(/이 종목에서 지금 선택할 수 있는 경기 기록이 없어요/u)).toBeVisible()
  await expect(page.locator(".plan-detailed-prescription")).toHaveCount(0)
  await expect(page.getByText(fiveKNumericNotation)).toHaveCount(0)
})

test("D9 blocks before candidates", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 667 })
  await seedRecords(page, currentRecords)
  await openPlan(page)
  await completeQuickPlan(page, { event: /^5000m\b/u, experience: /빠른 훈련과 쉬운 훈련을 나눠 꾸준히 해왔어요/u, review: true })
  await expect(page.getByRole("heading", { name: "계획안은 먼저 만들 수 있어요" })).toBeVisible()
  await expect(page.getByText("선택 가능한 계획 2가지")).toHaveCount(0)
  await page.screenshot({ path: test.info().outputPath("mobile-375x667-d9-blocked.png"), fullPage: true })
  await assertViewportIntegrity(page)
})
