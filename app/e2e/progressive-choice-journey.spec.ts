import { expect, test, type Page, type Locator } from "@playwright/test"
import { completeQuickPlan } from "./plan-flow"

const personas = [
  { id: "small-phone-new-runner", width: 320, height: 740, seed: 17, event: "800m", reduced: false },
  { id: "commuter-short-visit", width: 375, height: 667, seed: 43, event: "5km", reduced: false },
  { id: "reduced-motion-returner", width: 390, height: 844, seed: 71, event: "10km", reduced: true },
  { id: "desktop-marathon-reader", width: 1280, height: 900, seed: 97, event: "마라톤", reduced: false },
] as const

async function noHorizontalOverflow(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true)
}

for (const persona of personas) {
  test.describe(persona.id, () => {
    test.use({ viewport: { width: persona.width, height: persona.height } })
    test.beforeEach(async ({ page }) => {
      // These tests use Playwright's disposable context, never the user's browser profile.
      await page.route("**/*", route => new URL(route.request().url()).hostname === "127.0.0.1"
        ? route.continue() : route.abort())
      if (persona.reduced) await page.emulateMedia({ reducedMotion: "reduce" })
      await page.goto("/?app=1&uitest=1")
      await expect(page.getByRole("navigation", { name: "주 탭" })).toBeVisible()
      await page.getByRole("navigation", { name: "주 탭" }).getByRole("button", { name: "홈", exact: true }).click()
    })

    test("opens Oracle details on demand and returns through each destination and seeded section order", async ({ page }, info) => {
      let actions = 0
      const click = async (locator: Locator) => { await locator.click(); actions++ }
      const nav = page.getByRole("navigation", { name: "주 탭" })
      await expect(page.getByRole("textbox", { name: "오늘의 메모", exact: true })).toBeInViewport()
      await click(nav.getByRole("button", { name: "오라클", exact: true }))
      await expect(page.getByRole("heading", { name: "첫 운동을 남겨 보세요", exact: true, level: 2 })).toBeVisible()
      await click(page.getByText("다른 분석 보기", { exact: true }))
      await expect(page.getByRole("button", { name: "훈련량", exact: true })).toBeVisible()
      await page.screenshot({ path: info.outputPath("oracle-first.png") })
      const sections = () => page.getByRole("navigation", { name: "오라클 메뉴" })
      await click(sections().getByRole("button", { name: "분석", exact: true }))
      await noHorizontalOverflow(page)

      await click(sections().getByRole("button", { name: "취향", exact: true }))
      await expect(page.getByRole("heading", { name: "나는 어떤 달리기를 좋아할까요?", exact: true })).toBeVisible()
      await expect(sections().getByRole("button", { name: "오라클 나가기", exact: true })).toBeVisible()
      await noHorizontalOverflow(page)
      await click(sections().getByRole("button", { name: "분석", exact: true }))
      await expect(sections()).toBeVisible()

      await click(sections().getByRole("button", { name: "읽을거리", exact: true }))
      await expect(page.getByRole("heading", { name: "주제 골라 읽기" })).toBeVisible()
      await noHorizontalOverflow(page)
      await click(sections().getByRole("button", { name: "분석", exact: true }))
      await expect(sections()).toBeVisible()

      let seed: number = persona.seed
      const choices = ["취향", "읽을거리", "분석"]
      for (let n = 0; n < 6; n++) {
        seed = (seed * 16807) % 2147483647
        const choice = choices[seed % choices.length]
        await click(sections().getByRole("button", { name: choice, exact: true }))
        await noHorizontalOverflow(page)
        if (choice !== "분석") {
          await click(sections().getByRole("button", { name: "분석", exact: true }))
          await expect(sections()).toBeVisible()
        }
      }
      await click(sections().getByRole("button", { name: "분석", exact: true }))
      await click(page.getByRole("button", { name: "훈련량", exact: true }))
      await expect(page.getByRole("button", { name: "훈련량", exact: true })).toHaveAttribute("aria-pressed", "true")
      await click(page.getByRole("button", { name: "훈련 요약", exact: true }))
      await click(sections()
        .getByRole("button", { name: "읽을거리", exact: true }))
      await expect(page.getByRole("radiogroup", { name: "읽을거리 주제" })).toBeVisible()
      await click(page.getByRole("radiogroup", { name: "읽을거리 주제" }).getByRole("radio", { name: "경기 기록", exact: true }))
      await expect(page.getByRole("button", { name: "최근 경기와 최고기록", exact: true })).toBeVisible()
      await click(sections().getByRole("button", { name: "오라클 나가기", exact: true }))
      await click(nav.getByRole("button", { name: "일지", exact: true }))
      await expect(page.getByRole("heading", { name: "지난 일지", exact: true })).toBeVisible()
      await click(page.getByRole("navigation", { name: "일지 메뉴" }).getByRole("button", { name: "일지 나가기", exact: true }))
      await click(nav.getByRole("button", { name: "홈", exact: true }))
      await expect(page.getByRole("textbox", { name: "오늘의 메모", exact: true })).toBeInViewport()
      await noHorizontalOverflow(page)
      await info.attach("synthetic-actions", { body: JSON.stringify({ persona, actions }), contentType: "application/json" })
    })

    test("generates a plan without a record and explicitly starts it", async ({ page }, info) => {
      const errors: string[] = []
      page.on("pageerror", error => errors.push(error.message))
      await page.getByRole("navigation", { name: "주 탭" }).getByRole("button", { name: "훈련", exact: true }).click()
      await completeQuickPlan(page, { event: persona.event })
      await page.getByText("일정 보고 바꾸기", { exact: true }).click()
      await expect(page.getByRole("region", { name: "이번 일정", exact: true })).toBeVisible()
      await page.getByText("다른 계획 보기", { exact: true }).click()
      await expect(page.getByRole("region", { name: "다른 계획 비교", exact: true })).toBeVisible()
      const scheduleSettings = page.getByRole("region", { name: "일정·운동 시간", exact: true })
      await expect(scheduleSettings).not.toBeVisible()
      const schedule = page.getByRole("group", { name: "계획 확인·변경" })
        .getByRole("button", { name: "일정·운동 시간", exact: true })
      await schedule.click()
      await expect(scheduleSettings).toBeVisible()
      await schedule.click()
      await expect(scheduleSettings).not.toBeVisible()
      await noHorizontalOverflow(page)
      await page.screenshot({ path: info.outputPath("plan-ready.png"), fullPage: true })
      await page.getByRole("button", { name: "이 일정으로 시작", exact: true }).click()
      await expect(page.getByRole("heading", { name: /9일 훈련 계획/u })).toBeVisible()
      await page.getByRole("navigation", { name: "주 탭" }).getByRole("button", { name: "홈", exact: true }).click()
      await page.getByRole("navigation", { name: "주 탭" }).getByRole("button", { name: "훈련", exact: true }).click()
      await expect(page.getByRole("heading", { name: /9일 훈련 계획/u })).toBeVisible()
      await noHorizontalOverflow(page)
      expect(errors).toEqual([])
    })

    test("saves a short journal and opens it from the calendar", async ({ page }, info) => {
      await page.getByRole("button", { name: "운동 내용도 기록하기", exact: true }).click()
      await page.getByRole("button", { name: "운동을 마쳤어요", exact: true }).click()
      await page.getByRole("button", { name: "오후", exact: true }).click()
      await page.getByRole("button", { name: /힘든 정도 6\/10,/u }).click()
      await page.getByRole("button", { name: "없어요", exact: true }).click()
      await expect(page.getByRole("heading", { name: "이 내용으로 남길까요?" })).toBeVisible()
      await noHorizontalOverflow(page)
      await page.getByRole("button", { name: "이대로 저장", exact: true }).click()
      await expect(page.getByRole("heading", { name: "오늘 기록을 남겼어요." })).toBeVisible()
      const stored = await page.evaluate(() => JSON.parse(localStorage.getItem("to-local-journal.journal.v2") ?? "[]"))
      expect(stored).toHaveLength(1)
      await page.getByRole("button", { name: "완료", exact: true }).click()
      await page.getByRole("navigation", { name: "주 탭" }).getByRole("button", { name: "일지", exact: true }).click()
      await expect(page.getByRole("heading", { name: "지난 일지", exact: true })).toBeVisible()
      await page.screenshot({ path: info.outputPath("journal-calendar.png") })
      await page.locator(`button[data-date="${stored[0].date}"]`).click()
      await expect(page.getByRole("region", { name: "이날 남긴 기록", exact: true })).toBeVisible()
      await expect(page.getByRole("button", { name: "일지·메모 원문 열기", exact: true })).toBeVisible()
      await page.getByRole("button", { name: /^(?:달력|하루씩)으로 돌아가기$/u, exact: true }).click()
      await page.getByRole("button", { name: "이전 달", exact: true }).click()
      await noHorizontalOverflow(page)
      await page.getByRole("button", { name: "다음 달", exact: true }).click()
      await expect(page.locator(`button[data-date="${stored[0].date}"]`)).toBeVisible()
      expect(await page.evaluate(() => JSON.parse(localStorage.getItem("to-local-journal.journal.v2") ?? "[]"))).toEqual(stored)
    })
  })
}
