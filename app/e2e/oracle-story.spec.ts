import { expect, test, type Page } from "@playwright/test"
import { openFold } from "./fold"
import { readFile } from "node:fs/promises"

test.use({ serviceWorkers: "block" })

async function openOracle(page: Page) {
  await page.goto("/?app=1&uitest=1")
  await page.getByRole("navigation", { name: "주 탭" }).getByRole("button", { name: "오라클", exact: true }).click()
  const report = page.getByRole("region", { name: "기간별 훈련 리포트", exact: true })
  await expect(report).toBeVisible()
  await expect(report).toHaveAttribute("data-source", "my")
  await expect(report).toHaveAttribute("data-view", "summary")
  return report
}

async function openReportSettings(report: Awaited<ReturnType<typeof openOracle>>) {
  let settings = report.locator("details.oracle-entry-settings")
  if (await report.locator("details.oracle-report__more").count()) {
    await openFold(report.page(), "자세히 보기")
    settings = report.locator(".oracle-report__period-controls")
  } else {
    const toggle = settings.getByText("최근 3개월", { exact: true })
    await expect(toggle).toBeVisible()
    await expect(settings).toHaveJSProperty("open", false)
    await toggle.click()
    await expect(settings).toHaveJSProperty("open", true)
  }
  await expect(settings.getByRole("button", { name: "내 기록", exact: true })).toHaveAttribute("aria-pressed", "true")
  await expect(settings.getByRole("button", { name: "3개월", exact: true })).toHaveAttribute("aria-pressed", "true")
  return settings
}
const journalBytes = (page: Page) => page.evaluate(() => Object.fromEntries(Object.entries(localStorage).filter(([key]) => /journal/.test(key))))

test("four example stories retain view and period without journal writes; PNG is 1080 by 1350", async ({ page }, info) => {
  const report = await openOracle(page)
  const start = report.getByRole("region", { name: "첫 운동 기록", exact: true })
  await expect(start).toBeVisible()
  const before = await journalBytes(page)
  await start.getByRole("button", { name: "예시 결과 보기", exact: true }).click()
  await expect(report).toHaveAttribute("data-source", "example")
  await expect(report.getByRole("button", { name: "예시", exact: true })).toHaveAttribute("aria-pressed", "true")
  const observations = new Set<string>()
  for (const scenario of ["첫 5km", "10km 준비", "트랙 훈련 1500m", "다시 시작"]) {
    await page.getByRole("group", { name: "예시 상황" }).getByRole("button", { name: scenario, exact: true }).click()
    for (const months of [3, 6]) {
      await page.getByRole("button", { name: `${months}개월`, exact: true }).click()
      await expect(page.getByRole("button", { name: `${months}개월`, exact: true })).toHaveAttribute("aria-pressed", "true")
      await expect(page.getByRole("button", { name: scenario, exact: true })).toHaveAttribute("aria-pressed", "true")
      observations.add((await page.locator(".oracle-report__observation h2").innerText()).trim())
      await page.getByRole("button", { name: "훈련량", exact: true }).click()
      const month = page.getByRole("group", { name: "근거를 볼 월 선택" }).getByRole("button").last()
      // Expanding the period and revisiting a view preserve in-range evidence.
      // Reach the desired open state without toggling a restored selection off.
      if (await month.getAttribute("aria-pressed") !== "true") await month.click()
      await expect(month).toHaveAttribute("aria-pressed", "true")
      const day = page.locator(".oracle-report__days > details").first()
      await expect(day).toBeVisible()
      if (await day.getAttribute("open") === null) await day.locator("summary").first().click()
      await expect(day).toHaveAttribute("open", "")
      const example = day.getByRole("button", { name: /예시 기록 보기/ }).first()
      if (await example.getAttribute("aria-expanded") !== "true") await example.click()
      await expect(example).toHaveAttribute("aria-expanded", "true")
      await expect(day).toContainText("가상 기록")
      await page.getByRole("button", { name: "훈련 요약", exact: true }).click()
      await expect(page.getByRole("button", { name: `${months}개월`, exact: true })).toHaveAttribute("aria-pressed", "true")
    }
  }
  expect(observations.size).toBeGreaterThanOrEqual(3)
  expect(await journalBytes(page)).toEqual(before)
  await page.getByRole("button", { name: "한 장으로 남기기", exact: true }).click()
  const dialog = page.getByRole("dialog", { name: "한 장으로 남기기" })
  await expect(dialog.getByRole("img")).toBeVisible()
  const downloaded = page.waitForEvent("download")
  await dialog.getByRole("button", { name: "이미지 저장", exact: true }).click()
  const download = await downloaded
  const file = info.outputPath("oracle-story.png")
  await download.saveAs(file)
  const bytes = await readFile(file)
  expect(bytes.subarray(1, 4).toString()).toBe("PNG")
  expect(bytes.readUInt32BE(16)).toBe(1080)
  expect(bytes.readUInt32BE(20)).toBe(1350)
  await page.keyboard.press("Escape")
  await expect(dialog).not.toBeVisible()
  await expect(page.getByRole("button", { name: "한 장으로 남기기", exact: true })).toBeFocused()
  expect(await journalBytes(page)).toEqual(before)
})

test("exact personal evidence returns to selected month and day", async ({ page }) => {
  await page.clock.setFixedTime(new Date(2026, 8, 27, 12))
  await page.addInitScript(() => localStorage.setItem("trainoracle.journal.v1", JSON.stringify([
    { id: "oracle-story-exact", kind: "post-session", date: "2026-09-24", savedAt: "2026-09-24T08:00:00Z", syncState: "local", system: "base", title: "", memo: "", distanceKm: "5", durationMin: "30", avgPace: "6:00", rpe: 4,
      fieldProvenance: { system: { provenance: "EXPLICIT" }, distanceKm: { provenance: "EXPLICIT" }, durationMin: { provenance: "EXPLICIT" }, rpe: { provenance: "EXPLICIT" } } },
  ])))
  const report = await openOracle(page)
  const facts = report.getByLabel("기간 핵심 수치", { exact: true })
  await openFold(page, "자세히 보기")
  await expect(facts).toBeVisible()
  await expect(facts).toContainText("5 km")
  const before = await journalBytes(page)
  const settings = await openReportSettings(report)
  const sixMonths = settings.getByRole("button", { name: "6개월", exact: true })
  await sixMonths.click()
  await expect(sixMonths).toHaveAttribute("aria-pressed", "true")
  await expect(report).toHaveAttribute("data-source", "my")
  await page.getByRole("button", { name: "훈련량", exact: true }).click()
  await page.getByRole("button", { name: "9월 근거 보기", exact: true }).click()
  const day = page.locator(".oracle-report__days details").first()
  await day.locator("summary").first().click()
  const opener = day.getByRole("button", { name: "2026-09-24 운동 일지 보기" })
  await opener.click()
  await expect(page.locator(".oracle-report")).not.toBeVisible()
  await page.goBack()
  await expect(page.getByRole("button", { name: "6개월", exact: true })).toHaveAttribute("aria-pressed", "true")
  await expect(page.getByRole("button", { name: "9월 근거 보기", exact: true })).toHaveAttribute("aria-pressed", "true")
  await expect(opener).toBeVisible()
  await expect(opener).toBeFocused()
  expect(await journalBytes(page)).toEqual(before)
})

test("responsive story controls remain reachable at narrow widths, large text and reduced motion", async ({ page }, info) => {
  await page.emulateMedia({ reducedMotion: "reduce" })
  const report = await openOracle(page)
  await expect(report.getByRole("region", { name: "첫 운동 기록", exact: true })).toBeVisible()
  await expect(report.locator("details.oracle-entry-settings")).toHaveCount(0)
  await report.getByRole("button", { name: "예시 결과 보기", exact: true }).click()
  await expect(report).toHaveAttribute("data-source", "example")
  await expect(report.getByRole("group", { name: "예시 상황" })).toBeVisible()
  for (const width of [320, 375, 430, 1440]) {
    await page.setViewportSize({ width, height: 900 })
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true)
    for (const box of await page.locator(".oracle-report__controls button, .oracle-report__scenarios button, .oracle-report__months button").evaluateAll(nodes => nodes.map(node => ({ width: node.getBoundingClientRect().width, height: node.getBoundingClientRect().height })))) {
      expect(box.width).toBeGreaterThanOrEqual(43.9); expect(box.height).toBeGreaterThanOrEqual(43.9)
    }
    await page.screenshot({ path: info.outputPath(`oracle-story-${width}.png`), fullPage: true })
  }
  await page.setViewportSize({ width: 375, height: 900 })
  await page.locator(".oracle-report").evaluate(root => {
    const rows = [root, ...root.querySelectorAll<HTMLElement>("*")].map(element => ({ element: element as HTMLElement, size: parseFloat(getComputedStyle(element).fontSize) }))
    rows.forEach(({ element, size }) => { element.style.fontSize = `${size * 2}px` })
  })
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true)
  await expect(page.getByRole("button", { name: "다시 시작", exact: true })).toBeVisible()
  await page.screenshot({ path: info.outputPath("oracle-story-200-percent-text.png"), fullPage: true })
})
