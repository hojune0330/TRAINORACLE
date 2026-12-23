import { expect, test } from "@playwright/test"

const RELEASE_QA_PROJECTS = new Set(["desktop-chromium", "touch-narrow"])

test("keeps the local diary usable after the network goes offline", async ({ context, page }, testInfo) => {
  test.skip(!RELEASE_QA_PROJECTS.has(testInfo.project.name), "Release QA uses desktop and 320px")

  // Given: the static shell has been installed and controlled once online.
  await page.goto("/?app=1&uitest=1&pwa-test=1")
  await expect.poll(async () => page.evaluate(async () => {
    const registration = await navigator.serviceWorker.getRegistration()
    return registration?.active?.state ?? "missing"
  }), { message: "the release shell service worker should activate" }).toBe("activated")
  await page.reload()
  await expect.poll(() => page.evaluate(() => navigator.serviceWorker.controller?.state ?? "missing"), {
    message: "the release shell should be controlled before going offline",
  }).toBe("activated")
  await expect(page.getByRole("navigation", { name: "주 탭" })).toBeVisible()

  // When: the athlete loses the network and records a completed session.
  await context.setOffline(true)
  await page.reload({ waitUntil: "domcontentloaded" })
  await page.getByRole("navigation", { name: "주 탭" }).getByRole("button", { name: "기록하기" }).click()
  await page.getByRole("button", { name: "직접 기록하기", exact: true }).click()
  await page.getByRole("button", { name: /자세히 기록.*운동별로 자세히/u }).click()
  await page.getByRole("button", { name: "지금 입력 확인", exact: true }).click()
  await page.getByRole("button", { name: "거리와 시간 수정", exact: true }).click()
  await page.getByRole("textbox", { name: "거리 (km)" }).fill("3.2")
  await page.getByRole("textbox", { name: "시간 (분)" }).fill("18")
  await page.getByRole("button", { name: "입력 확인으로", exact: true }).click()
  await page.getByRole("button", { name: "운동 강도 수정", exact: true }).click()
  await page.getByRole("button", { name: "5", exact: true }).click()
  await page.getByRole("button", { name: "입력 확인으로", exact: true }).click()
  await page.getByRole("button", { name: /^저장/u }).click()

  // Then: the honest receipt and the local record survive without a server.
  await expect(page.locator(".journal-save-result")).toContainText("3.2 km")
  await expect.poll(async () => page.evaluate(() => {
    const journal = window.localStorage.getItem("to-local-journal.journal.v2")
    return journal?.includes('"distanceKm":"3.2"') ?? false
  })).toBe(true)
})

test("moves through every main tab by keyboard at 320px", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== "touch-narrow", "Keyboard and 320px are checked together")

  // Given: the athlete starts on the narrow app surface.
  await page.goto("/?app=1&uitest=1")
  const tabs = page.getByRole("navigation", { name: "주 탭" }).getByRole("button")
  await expect(tabs).toHaveCount(5)
  await tabs.first().focus()

  // When: focus moves only with the keyboard to the Analysis tab.
  for (let index = 0; index < 4; index += 1) {
    await expect(tabs.nth(index)).toBeFocused()
    await page.keyboard.press("Tab")
  }
  await expect(tabs.nth(4)).toBeFocused()
  await page.keyboard.press("Enter")

  // Then: Analysis opens and the viewport remains intact.
  await expect(page.getByRole("heading", { name: "오라클", exact: true, level: 1 })).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
})
