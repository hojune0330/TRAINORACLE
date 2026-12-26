import { expect, test } from "@playwright/test"
import { openFold } from "./fold"
import { firstQuestion, openHomeWithOneRun } from "./home"

test.use({ serviceWorkers: "block" })

test.beforeEach(async ({ page, baseURL }) => {
  const appOrigin = new URL(baseURL!).origin
  await page.route("**/*", route => new URL(route.request().url()).origin === appOrigin
    ? route.continue() : route.abort())
})

test("explains the first free beta places without implying that account sync is open", async ({ page }) => {
  // Given: a new athlete is using the public local-journal app.
  await page.goto("/")
  await page.getByRole("button", { name: "더보기", exact: true }).click()
  await expect(page.getByRole("heading", { name: "배우기", exact: true })).toBeVisible()

  // When: the athlete opens the plain-language FAQ and expands the free-beta answer.
  await page.getByRole("button", { name: "훈련 용어집·도움말" }).click()
  await page.getByRole("button", { name: "앱 이용 안내", exact: true }).click()
  await expect(page.getByTestId("beta-price-notice")).toHaveText(
    "TrainOracle 베타는 현재 무료입니다. 서비스 운영을 위해 나중에 월 구독이나 광고가 포함된 선택 상품이 생길 수 있습니다. 가격이나 무료 기능이 바뀌기 전에는 앱에서 먼저 알려드립니다.",
  )
  await page.getByText("지금 무료인가요?").click()

  // Then: capacity and the current local-only boundary are both visible.
  await expect(page.getByText(/첫 200명에게 열리는 무료 베타/u)).toBeVisible()
  await expect(page.getByText(/지금은 로그인 없이 이 기기에서 일지를 쓸 수 있어요/u)).toBeVisible()

  await page.getByText("지금 무엇을 할 수 있나요?").click()
  await expect(page.getByText(/오늘의 일지, 달력과 9.5일 보기, 지난 일지, 백업·복원, 꾸미기를 사용할 수 있어요/u)).toBeVisible()
  await page.getByText("아직 준비 중인 기능은 무엇인가요?").click()
  await expect(page.getByText(/계정 동기화, 코치 연결, 사용자가 확인하지 않은 자동 계획 변경은 아직 열지 않았어요/u)).toBeVisible()
  await expect(page.getByRole("region", { name: "궁금한 점을 쉽게 풀어드려요", exact: true })
    .getByText(/문의 게시판은 지금 준비 중이에요. 열리면 앱 안에서 알려드릴게요./u)).toBeVisible()
  await expect(page.getByText(/문의 게시판은 지금 사용할 수 있어요/u)).toHaveCount(0)
})

test("keeps the welcome home clear and usable on narrow phones", async ({ page }, testInfo) => {
  for (const viewport of [{ width: 320, height: 568 }, { width: 375, height: 667 }]) {
    await page.setViewportSize(viewport)
    await page.goto("/")

    await expect(page.getByRole("heading", {
      name: "훈련과 기록",
    })).toBeVisible()
    await expect(page.getByText("모든 데이터는 이 기기에만 저장돼요.")).toHaveCount(0)
    await expect(page.getByRole("navigation", { name: "주 탭" })).toBeVisible()
    // One question, its seven answers and one other start, all on the first view. The rest waits in the tabs and More.
    const answers = firstQuestion(page).getByRole("button")
    await expect(answers).toHaveText(["5km", "10km", "하프", "마라톤", "800m", "1500m", "3000m"])
    for (const answer of await answers.all()) {
      await expect(answer).toBeInViewport({ ratio: 1 })
      expect((await answer.boundingBox())!.height).toBeGreaterThanOrEqual(44)
    }
    const record = page.getByRole("button", { name: "운동 내용도 기록하기", exact: true })
    await expect(record).toBeInViewport({ ratio: 1 })
    expect((await record.boundingBox())!.height).toBeGreaterThanOrEqual(52)
    const region = page.locator(".app-scroll-region")
    await expect(region.locator("button:visible, a[href]:visible, summary:visible, textarea:visible")).toHaveCount(10)
    expect(await region.evaluate(el => el.scrollHeight <= el.clientHeight)).toBe(true)
    await expect(page.getByRole("region", { name: "오라클 · 예시 결과", exact: true })).toHaveCount(0)
    await expect(page.getByRole("button", { name: "일지 예시 보기", exact: true })).toHaveCount(0)
    await expect(page.getByRole("region", { name: "더 살펴보기", exact: true })).toHaveCount(0)
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
    await page.screenshot({
      path: testInfo.outputPath(`first-screen-${viewport.width}x${viewport.height}.png`),
      fullPage: true,
    })
  }

  await page.getByRole("button", { name: "운동 내용도 기록하기", exact: true }).click()
  await expect(page.getByRole("heading", { name: "오늘 운동은 어떻게 됐나요?" })).toBeVisible()
  await expect(page.getByRole("button", { name: "← 뒤로" })).toBeInViewport()
  await page.getByRole("button", { name: "← 뒤로", exact: true }).click()
  await expect(firstQuestion(page)).toBeVisible()
})

test("keeps the working home clear and usable on narrow phones once a run exists", async ({ page }, testInfo) => {
  for (const viewport of [{ width: 320, height: 568 }, { width: 375, height: 667 }]) {
    await page.setViewportSize(viewport)
    await openHomeWithOneRun(page)
    const homeMemo = page.getByRole("textbox", { name: "오늘의 메모", exact: true })
    await expect(homeMemo).toHaveAttribute("placeholder", "오늘의 메모 쓰기")
    await expect(page.getByRole("radio", { name: "나만의 메모" })).toBeHidden()
    await homeMemo.click()
    await expect(page.getByRole("radio", { name: "나만의 메모" })).toBeVisible()
    await expect(homeMemo).toHaveAttribute("placeholder", "오늘 몸은 어땠나요?")
    await expect(homeMemo).toHaveValue("")
    await expect(homeMemo).toBeInViewport({ ratio: 1 })
    const writeWorkout = page.getByRole("button", { name: "운동 내용도 기록하기", exact: true })
    await writeWorkout.scrollIntoViewIfNeeded()
    await expect(writeWorkout).toBeInViewport({ ratio: 1 })
    expect((await writeWorkout.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44)
    await expect(page.getByRole("region", { name: "오라클 · 예시 결과", exact: true })).toHaveCount(0)
    await expect(page.getByRole("button", { name: "일지 예시 보기", exact: true })).toHaveCount(0)
    await expect(page.getByRole("region", { name: "더 살펴보기", exact: true })).toHaveCount(0)
    await expect(page.getByRole("navigation", { name: "홈 바로가기" })).toBeVisible()
    const services = page.getByRole("navigation", { name: "홈 바로가기" })
    for (const name of ["훈련법 읽기", "일지 꾸미기"]) {
      await expect(services.getByRole("button", { name })).toBeVisible()
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
    await page.screenshot({
      path: testInfo.outputPath(`working-home-${viewport.width}x${viewport.height}.png`),
      fullPage: true,
    })
  }

  await page.getByRole("button", { name: "운동 내용도 기록하기", exact: true }).click()
  await expect(page.getByRole("heading", { name: "오늘 운동은 어떻게 됐나요?" })).toBeVisible()
  await expect(page.getByRole("button", { name: "← 뒤로" })).toBeInViewport()
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
  // Active recording hides the main tabs; leave the blank task before reopening the chooser.
  await expect(page.getByRole("navigation", { name: "주 탭" })).toHaveCount(0)
  await page.getByRole("button", { name: "← 뒤로", exact: true }).click()
  await expect(page.getByRole("button", { name: "운동 내용도 기록하기", exact: true })).toBeVisible()
  await page.getByRole("navigation", { name: "주 탭" }).getByRole("button", { name: "기록하기" }).click()
  const heading = page.getByRole("heading", { name: "무엇을 기록할까요?" })
  await expect(heading).toBeFocused()
  await expect(page.getByRole("button", { name: /^컨디션 메모$/u })).toBeInViewport()
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
  await expect(page.getByRole("button", { name: "← 뒤로" })).toBeInViewport()
  await page.screenshot({ path: testInfo.outputPath("record-choice-375x667.png"), fullPage: true })
  await page.getByRole("button", { name: "직접 기록하기", exact: true }).click()
  await expect(page.getByRole("heading", { name: "어떻게 기록할까요?" })).toBeFocused()
  await expect(page.getByRole("button", { name: /^대회 기록$/u })).toBeInViewport()
  await expect(page.getByRole("button", { name: "← 뒤로" })).toBeInViewport()
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
})

test("shows a returning athlete's latest entry before the decoration studio", async ({ page }, testInfo) => {
  // Given: a returning athlete has one local post-session journal entry.
  await page.addInitScript(() => {
    localStorage.setItem("trainoracle.journal.v1", JSON.stringify([{
      id: "home-order-entry",
      kind: "post-session",
      date: "2026-08-10",
      savedAt: "2026-08-10T09:00:00.000Z",
      syncState: "local",
      system: "lt",
      title: "아침 템포런",
      distanceKm: "8",
      durationMin: "40",
      avgPace: "5:00",
      rpe: 6,
      memo: "",
      memoPurpose: "PRIVATE_SELF_ONLY",
    }]))
  })
  await page.setViewportSize({ width: 320, height: 568 })
  await page.goto("/")
  const recentEntry = page.getByRole("button", { name: /2026년 8월 10일 기록 1개 보기.*훈련 1/u })
  await expect(page.getByRole("navigation", { name: "홈 바로가기" })).toBeVisible()
  const services = page.getByRole("navigation", { name: "홈 바로가기" })
  // 과거 날짜를 뒤늦게 넣은 기록에는 포인트를 소급 지급하지 않는다.
  const decorationEntry = services.getByRole("button", { name: "일지 꾸미기" })

  // When: the athlete opens the first home screen.
  await expect(recentEntry).toBeVisible()
  await expect(recentEntry).toContainText("8월 10일 · 훈련")
  await expect(recentEntry).toHaveAccessibleName("2026년 8월 10일 기록 1개 보기 · 훈련 1, 8km")
  await expect(decorationEntry).toBeVisible()

  // Then: the latest journal appears before decoration, with no horizontal overflow.
  const recentTop = await recentEntry.evaluate((element) => element.getBoundingClientRect().top)
  const servicesTop = await services.evaluate((element) => element.getBoundingClientRect().top)
  const decorationTop = await decorationEntry.evaluate((element) => element.getBoundingClientRect().top)
  expect(recentTop).toBeLessThan(servicesTop)
  expect(recentTop).toBeLessThan(decorationTop)
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
  await page.screenshot({ path: testInfo.outputPath("returning-home-record-first-320x568.png"), fullPage: true })
})

test("shows a truthful closed feedback screen when its release switch is off", async ({ page }) => {
  await page.goto("/?feedback=1")
  await expect(page.getByRole("heading", { name: "문의 게시판", exact: true })).toBeVisible()
  await expect(page.getByText("문의 게시판을 지금 사용할 수 없어요.")).toBeVisible()
  await expect(page.getByText(/GitHub/u)).toHaveCount(0)
})

test("opens the closed feedback state from the More entry", async ({ page }) => {
  await page.goto("/")

  await page.getByRole("button", { name: "더보기", exact: true }).click()
  await openFold(page, "관리")
  await page.getByRole("button", { name: "앱 정보·개인정보·문의" }).click()
  await expect(page.getByRole("button", { name: "문의 게시판", exact: true })).toContainText("준비 중")

  await page.getByRole("button", { name: "문의 게시판", exact: true }).click()
  await expect(page.getByText("문의 게시판을 지금 사용할 수 없어요.")).toBeVisible()
})
