import { expect, test } from "@playwright/test"
import { mkdir } from "node:fs/promises"
import { resolve } from "node:path"

test.beforeEach(({}, testInfo) => {
  test.skip(
    !["touch-narrow", "desktop-chromium"].includes(testInfo.project.name),
    "mobile and desktop decoration contract",
  )
})

test("routes the home decoration card into the real journal editor with points", async ({ page, baseURL }, testInfo) => {
  const isDesktop = testInfo.project.name === "desktop-chromium"
  const reviewCaptureDir = process.env.DECORATION_REVIEW_CAPTURE_DIR
    ? resolve(process.cwd(), process.env.DECORATION_REVIEW_CAPTURE_DIR)
    : null
  if (reviewCaptureDir !== null && !isDesktop) {
    await page.setViewportSize({ width: 375, height: 812 })
    await mkdir(reviewCaptureDir, { recursive: true })
  }
  const consoleErrors: string[] = []
  page.on("console", (message) => {
    if (message.type() === "error") consoleErrors.push(message.text())
  })
  page.on("pageerror", (error) => consoleErrors.push(error.message))
  const allowedOrigin = new URL("/", baseURL).origin
  await page.route("**/*", (route) => {
    if (new URL(route.request().url()).origin === allowedOrigin) return route.continue()
    return route.abort()
  })

  await page.addInitScript(() => {
    if (window.localStorage.getItem("to-local-journal.migration.v1") !== null) return
    const now = new Date()
    const iso = (d: Date) => [
      d.getFullYear(),
      String(d.getMonth() + 1).padStart(2, "0"),
      String(d.getDate()).padStart(2, "0"),
    ].join("-")
    const date = iso(now)
    const yesterday = new Date(now)
    yesterday.setDate(yesterday.getDate() - 1)
    window.localStorage.setItem("trainoracle.journal.v1", JSON.stringify([{
      id: "decoration-unified-entry",
      kind: "post-session",
      date,
      savedAt: `${date}T09:00:00.000Z`,
      syncState: "local",
      system: "base",
      title: "꾸미기 화면 점검",
      distanceKm: "5",
      durationMin: "30",
      avgPace: "6:00",
      rpe: 4,
      memo: "",
      fieldProvenance: {
        distanceKm: { provenance: "EXPLICIT" },
        durationMin: { provenance: "EXPLICIT" },
        avgPace: { provenance: "EXPLICIT" },
        rpe: { provenance: "EXPLICIT" },
      },
    }]))
    /* 일지 2일 = 8P — 결승선 스티커(8P) 구매를 실제 편집기 서랍에서 검증한다. */
    window.localStorage.setItem("trainoracle.engagement.v2", JSON.stringify({
      version: 2,
      visitDates: [],
      journalDates: [date, iso(yesterday)],
      pointMeaning: "NON_ECONOMIC_NON_TRANSFERABLE_BETA",
    }))
  })

  await page.goto("/?app=1")
  /* 홈의 통합 꾸미기 진입은 실제 오늘 일지 편집기를 바로 연다. */
  await page.getByRole("navigation", { name: "홈 바로가기" }).getByRole("button", { name: "일지 꾸미기", exact: true }).click()
  const editor = page.getByRole("dialog", { name: "일지 꾸미기", exact: true })
  await expect(editor).toBeVisible()
  await expect(editor.getByRole("heading", { name: "일지 꾸미기", level: 1 })).toBeVisible()
  await expect(editor.getByText("이 일지 꾸미기", { exact: true })).toHaveCount(0)
  await expect(editor.getByRole("button", { name: "일지", exact: true })).toHaveAttribute("aria-pressed", "true")
  await expect(page.getByText("꾸미기 화면 점검")).toBeVisible()

  await expect(page.locator(".journal-decoration-toolbar")).toHaveAttribute("data-open", "false")
  await page.getByRole("button", { name: "모든 꾸미기 도구" }).click()
  await expect(page.locator(".journal-decoration-toolbar")).toHaveAttribute("data-open", "true")
  await expect(page.locator(".journal-decoration-toolbar")).toHaveCSS("transform", "matrix(1, 0, 0, 1, 0, 0)")

  const drawerGeometry = await page.evaluate(() => {
    const drawer = document.querySelector<HTMLElement>(".journal-decoration-toolbar")
    const pageFrame = document.querySelector<HTMLElement>(".decorated-journal-page")
    const navigation = document.querySelector<HTMLElement>(".app-tab-bar")
    if (drawer === null || pageFrame === null || navigation === null) return null
    const drawerRect = drawer.getBoundingClientRect()
    const pageRect = pageFrame.getBoundingClientRect()
    return {
      drawerTop: drawerRect.top,
      drawerBottom: drawerRect.bottom,
      paperStartsAboveDrawer: pageRect.top < drawerRect.top,
      paperVisibleHeight: Math.max(0, Math.min(pageRect.bottom, drawerRect.top) - pageRect.top),
      paperDrawerOverlap: pageRect.right - drawerRect.left,
      paperVisibleWidth: Math.min(pageRect.right, drawerRect.left) - pageRect.left,
      navigationHidden: getComputedStyle(navigation).visibility === "hidden",
      pageFits: document.documentElement.scrollWidth <= window.innerWidth,
      viewportHeight: window.innerHeight,
    }
  })
  expect(drawerGeometry).not.toBeNull()
  if (isDesktop) {
    expect(drawerGeometry?.drawerTop ?? 0).toBeGreaterThanOrEqual(50)
    expect(drawerGeometry?.drawerBottom ?? 900).toBeLessThanOrEqual(850)
    expect(drawerGeometry?.paperDrawerOverlap ?? 1).toBeLessThanOrEqual(0)
    expect(drawerGeometry?.paperVisibleWidth ?? 0).toBeGreaterThan(400)
  } else {
    expect(drawerGeometry?.drawerTop ?? 0).toBeGreaterThan(0)
    expect(drawerGeometry?.drawerBottom ?? 568).toBeLessThanOrEqual((drawerGeometry?.viewportHeight ?? 568) - 58)
    expect(drawerGeometry?.paperStartsAboveDrawer).toBe(true)
    expect(drawerGeometry?.paperVisibleHeight ?? 0).toBeGreaterThan(160)
  }
  expect(drawerGeometry?.navigationHidden).toBe(true)
  expect(drawerGeometry?.pageFits).toBe(true)
  const drawerCollapse = editor.getByRole("button", { name: "재료 서랍 접기" })
  await expect(drawerCollapse).toHaveAttribute("aria-expanded", "true")
  const drawerCollapseBox = await drawerCollapse.boundingBox()
  expect(drawerCollapseBox?.width ?? 0).toBeGreaterThanOrEqual(68)
  expect(drawerCollapseBox?.height ?? 0).toBeGreaterThanOrEqual(44)
  if (reviewCaptureDir !== null && !isDesktop) {
    await page.screenshot({ path: resolve(reviewCaptureDir, "journal-decoration-drawer-open-375.png"), animations: "disabled" })
  }

  /* 포인트 구매는 타일 선택 뒤 같은 자리의 확인 행에서 한 번 더 확인한다. */
  await expect(page.getByText("베타 포인트 · 사용 가능 8P")).toBeVisible()
  await page.getByRole("button", { name: "결승선 스티커 8P로 받기" }).click()
  const purchaseConfirmation = page.getByRole("group", { name: "결승선 스티커 받기 확인" })
  await expect(purchaseConfirmation).toBeVisible()
  await expect(purchaseConfirmation.getByText("8P를 사용해 받을까요?")).toBeVisible()
  await purchaseConfirmation.getByRole("button", { name: "8P로 받기" }).click()
  await expect(page.getByText("받았어요. 0P가 남았어요.")).toBeVisible()
  await expect(page.getByRole("button", { name: "결승선 스티커 8P로 받기" })).toHaveCount(0)
  await expect(page.getByRole("button", { name: "결승선 스티커 붙이기" })).toBeVisible()
  await expect(page.getByText("베타 포인트 · 사용 가능 0P")).toBeVisible()
  if (reviewCaptureDir !== null && !isDesktop) {
    await drawerCollapse.click()
    await expect(page.locator(".journal-decoration-toolbar")).toHaveAttribute("data-open", "false")
    await page.screenshot({ path: resolve(reviewCaptureDir, "journal-decoration-canvas-visible-375.png"), animations: "disabled" })
  }

  /* 편집기 열림 상태는 일회성 UI 상태 — 새로고침 뒤에는 저절로 열리지 않는다. */
  await page.reload()
  await page.getByRole("button", { name: /기록 1개 보기/u }).click()
  await expect(page.getByRole("dialog", { name: "일지 꾸미기", exact: true })).toHaveCount(0)
  await expect(page.getByRole("button", { name: "일지 꾸미기 열기" })).toBeVisible()

  expect(consoleErrors).toEqual([])
})

test("returns to the sample on draft back, but to where the studio was opened after decorating the first saved entry", async ({ page }) => {
  await page.goto("/?app=1")
  const button = (name: string | RegExp) => page.getByRole("button", { name, exact: typeof name === "string" })
  await button("더보기").click()
  await button("일지 꾸미기").click()
  // The papers stay folded until asked for, and stay open after coming back.
  await page.getByText("종이", { exact: true }).click()
  await button("새벽 러닝 미리보기").click()
  await button("오늘 일지 쓰기").click()
  await expect(button("운동을 마쳤어요")).toBeVisible()
  await page.goBack()
  await expect(button("새벽 러닝 미리보기")).toHaveAttribute("aria-pressed", "true")

  await button("오늘 일지 쓰기").click()
  await button("운동을 마쳤어요").click()
  // Both first answers have the same center. Choose a distinct point, not a double tap.
  await button("오전").click({ position: { x: 38, y: 24 } })
  await button(/힘든 정도 4\/10/).click()
  await button("없어요").click()
  await button("이대로 저장").click()
  const saved = page.getByRole("region", { name: "오늘 기록을 남겼어요.", exact: true })
  const actions = saved.getByRole("button", { name: "내용 추가\u00b7수정", exact: true })
  await expect(actions).toHaveAttribute("aria-expanded", "false")
  await actions.click()
  await expect(actions).toHaveAttribute("aria-expanded", "true")
  await saved.getByRole("button", { name: "일지 꾸미기", exact: true }).click()
  await expect(page.getByRole("dialog", { name: "일지 꾸미기", exact: true })).toBeVisible()
  await button("맑은 날 바로 붙이기").click()
  await expect(page.getByTestId("journal-decoration-item-0")).toBeVisible()
  await button("꾸미기 완료").click()
  await expect(button("일지 꾸미기 열기")).toBeVisible()
  await button(/나가기/).click()
  await expect(page.getByRole("heading", { name: "더보기", level: 1 })).toBeVisible()
  await button("홈으로 돌아가기").click()
  // The first entry has replaced the first question with the working home.
  await expect(page.getByRole("region", { name: "최근 하루 기록" })).toBeVisible()
  await button("일지 꾸미기").click()
  await expect(page.getByTestId("journal-decoration-item-0")).toBeVisible()
  await expect(page.getByText("예시 일지", { exact: true })).toHaveCount(0)
})

test("steps back one screen at a time: the log, the studio, 더보기, then home", async ({ page }) => {
  await page.goto("/?app=1")
  const button = (name: string) => page.getByRole("button", { name, exact: true })
  await button("더보기").click()
  await button("일지 꾸미기").click()
  await button("오늘 일지 쓰기").click()
  await expect(button("운동을 마쳤어요")).toBeVisible()
  await page.goBack()
  await expect(button("오늘 일지 쓰기")).toBeVisible()
  await page.goBack()
  await expect(page.getByRole("heading", { name: "더보기", level: 1 })).toBeVisible()
  await page.goBack()
  await expect(page.getByRole("group", { name: "어떤 종목을 준비하세요?" })).toBeVisible()
})
