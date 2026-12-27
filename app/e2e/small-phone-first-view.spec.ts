import { expect, test, type Locator, type Page } from "@playwright/test"
import { firstQuestion } from "./home"
import { completeQuickPlan, enterPlanWithoutRecord, openPlanChanges } from "./plan-flow"

// The smallest supported phone. Primary actions must be reachable before any scrolling.
test.use({ serviceWorkers: "block", viewport: { width: 320, height: 568 } })

test.beforeEach(async ({ page }) => {
  await page.route("**/*", route => ["127.0.0.1", "localhost"].includes(new URL(route.request().url()).hostname)
    ? route.continue() : route.abort())
  await page.goto("/?app=1&uitest=1")
  await page.getByRole("navigation", { name: "주 탭" }).getByRole("button", { name: "훈련", exact: true }).click()
})

const storedPlan = (page: Page) => page.evaluate(() => localStorage.getItem("trainoracle.plan-beta.v1"))
const scrollRegion = (page: Page) => page.locator(".app-scroll-region").first()

/** Fully visible, and not hidden behind the bottom tabs. */
async function expectReachable(page: Page, target: Locator) {
  await expect(target).toBeInViewport({ ratio: 1 })
  const tabs = page.getByRole("navigation", { name: "주 탭" })
  if (!await tabs.count()) return
  const [box, bar] = [await target.boundingBox(), await tabs.boundingBox()]
  expect(box!.y + box!.height).toBeLessThanOrEqual(bar!.y)
}

test("keeps Back and every answer reachable on each plan question", async ({ page }) => {
  await enterPlanWithoutRecord(page, "5km")
  const answer = async (question: string, choices: readonly (string | RegExp)[], pick: string | RegExp) => {
    await expect(page.getByRole("heading", { name: question })).toBeVisible()
    await page.waitForTimeout(450) // the settling scroll and the double-tap guard
    await expectReachable(page, page.getByRole("button", { name: "이전", exact: true }))
    await expectReachable(page, page.getByRole("button", { name: "직접 설정", exact: true }))
    for (const choice of choices) await expectReachable(page, page.getByRole("button", { name: choice, exact: typeof choice === "string" }))
    await page.getByRole("button", { name: pick, exact: typeof pick === "string" }).click()
  }
  const experience = /훈련 계획에 맞춰 달려 본 경험/u
  await answer("지금까지 어떻게 달려왔나요?", [/달리기를 막 시작했어요/u, experience, /빠른 훈련과 쉬운 훈련을 나눠/u], experience)
  const days = ["3일", "4일", "5일", "6일", "매일"]
  await expect(page.getByRole("button", { name: "3일", exact: true })).toBeVisible()
  for (const day of days) {
    // One line each: a wrapped "3 / 일" makes the button taller than one line of text plus padding.
    expect(await page.getByRole("button", { name: day, exact: true }).evaluate(element => {
      const range = document.createRange(); range.selectNodeContents(element)
      return new Set([...range.getClientRects()].map(rect => Math.round(rect.top))).size
    })).toBe(1)
  }
  await answer("이번 9일 중 며칠 훈련할까요?", days, "3일")
  const well = /통증은 없고 몸 상태는 평소와 같아요/u
  await answer("지금 몸은 어때요?", [well, /통증.*부상.*몸 이상이 있거나/u], well)
  await expect(page.getByRole("button", { name: "이 일정으로 시작", exact: true })).toBeEnabled()
  expect(await storedPlan(page)).toBeNull()
})

test("shows the plan, its total time and the start action together before anything is saved", async ({ page }, info) => {
  await completeQuickPlan(page, { event: "5km" })
  const start = page.getByRole("button", { name: "이 일정으로 시작", exact: true })
  await expect(start).toBeEnabled()
  await page.waitForTimeout(400)
  await expectReachable(page, start)
  const brief = page.getByRole("region", { name: "이번 훈련", exact: true })
  await expectReachable(page, brief.getByRole("heading", { name: "이지런 45분", level: 3 }))
  const strip = page.getByRole("toolbar", { name: "훈련 날짜 선택" })
  await expectReachable(page, strip.getByRole("button", { pressed: true }))
  await page.getByRole("button", { name: "주요 훈련", exact: true }).click()
  await expectReachable(page, brief.getByRole("heading", { name: /2분 인터벌/, level: 3 }))
  await expectReachable(page, brief.getByText("사이 1분 조깅", { exact: true }))
  await expectReachable(page, brief.getByText("총 40분 20초", { exact: true }))
  await expectReachable(page, start)
  await expect.poll(() => strip.evaluate(rail => {
    const { left, right } = rail.getBoundingClientRect()
    const visible = [...rail.querySelectorAll("small")].map(label => label.getBoundingClientRect())
      .filter(box => box.left < right && box.right > left)
    return visible.length === 5 && visible.every(box => box.left >= left && box.right <= right)
  })).toBe(true)
  await page.screenshot({ path: info.outputPath("plan-preview.png") })

  // Enlarged text may use more rows, but the board never spills.
  const spilled = () => brief.evaluate(element => [...element.querySelectorAll<HTMLElement>(".workout-board, .workout-board__title, .workout-board__facts")]
    .filter(part => part.scrollWidth > part.clientWidth + 1).length)
  expect(await spilled()).toBe(0)
  await brief.evaluate(element => {
    const nodes = [element, ...element.querySelectorAll<HTMLElement>("*")].filter(node => !(node instanceof SVGElement)) as HTMLElement[]
    const sizes = nodes.map(node => parseFloat(getComputedStyle(node).fontSize))
    nodes.forEach((node, index) => node.style.setProperty("font-size", `${sizes[index]! * 2}px`, "important"))
  })
  expect(await spilled()).toBe(0)
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  await page.screenshot({ path: info.outputPath("plan-preview-double-text.png") })
  // The full calendar still has its own date controls.
  await openPlanChanges(page)
  const days = page.getByRole("group", { name: "훈련 날짜 선택", exact: true }).getByRole("button")
  await expect(days).toHaveCount(9)
  for (const day of await days.all()) {
    const box = await day.boundingBox()
    expect(box!.width).toBeGreaterThanOrEqual(44)
    expect(box!.height).toBeGreaterThanOrEqual(44)
  }
  await days.nth(1).click()
  await expect(days.nth(1)).toHaveAttribute("aria-pressed", "true")
  expect(await storedPlan(page)).toBeNull()
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)

  await start.click()
  await expect.poll(() => storedPlan(page)).not.toBeNull()
})

test("opens the quick log at its top and keeps Back and Save on screen", async ({ page }, info) => {
  await completeQuickPlan(page, { event: "5km" })
  await page.getByRole("button", { name: "이 일정으로 시작", exact: true }).click()
  const today = page.getByRole("button", { name: /오전 훈련 내용 보기/u }).first()
  await expect(today).toBeVisible()
  await scrollRegion(page).evaluate(element => { element.scrollTop = 160 })
  const origin = await scrollRegion(page).evaluate(element => element.scrollTop)
  expect(origin).toBeGreaterThan(60)
  // A plain DOM click keeps the reading position that the reader will remember.
  await today.evaluate(element => { (element as HTMLElement).focus({ preventScroll: true }); (element as HTMLElement).click() })
  await page.getByRole("dialog").getByRole("button", { name: "이 훈련 일지 쓰기", exact: true }).click()

  const back = page.getByRole("button", { name: "← 뒤로" })
  const answer = async (question: string, name: string | RegExp) => {
    await expect(page.getByRole("heading", { name: question })).toBeInViewport({ ratio: 1 })
    await page.waitForTimeout(450) // the settling scroll and the double-tap guard
    await expect(back).toBeInViewport({ ratio: 1 })
    await page.getByRole("button", { name, exact: typeof name === "string" }).click()
  }
  await answer("오늘 운동은 어떻게 됐나요?", "계획대로 마쳤어요")
  await answer("언제 했나요?", "오전")
  await answer("얼마나 힘들었나요?", /^힘든 정도 4\/10,/u)
  await answer("불편하거나 아픈 곳이 있나요?", "없어요")

  await expect(page.getByRole("heading", { name: "이 내용으로 남길까요?" })).toBeInViewport({ ratio: 1 })
  await page.waitForTimeout(450)
  await expect(back).toBeInViewport({ ratio: 1 })
  const save = page.getByRole("button", { name: "이대로 저장", exact: true })
  await expect(save).toBeInViewport({ ratio: 1 })
  expect((await save.boundingBox())!.height).toBeGreaterThanOrEqual(52)
  await expect(page.getByRole("checkbox", { name: "계획에도 완료 표시" })).not.toBeChecked()
  const flag = await page.locator(".run-progress__track > svg").boundingBox()
  expect(flag!.x + flag!.width).toBeLessThanOrEqual(320 - 16)
  await page.screenshot({ path: info.outputPath("quick-log-review.png") })
  await save.click()
  await expect(page.getByRole("region", { name: "오늘 기록을 남겼어요.", exact: true })).toBeVisible()
})

test("logs today's planned session from Home and comes back to its record", async ({ page }, info) => {
  await completeQuickPlan(page, { event: "5km" })
  await page.getByRole("button", { name: "이 일정으로 시작", exact: true }).click()
  await expect.poll(() => storedPlan(page)).not.toBeNull()
  const home = page.getByRole("navigation", { name: "주 탭" }).getByRole("button", { name: "홈", exact: true })
  await home.click()
  const today = page.getByRole("article", { name: "오늘 훈련" })
  const log = today.getByRole("button", { name: "오전 훈련 기록하기", exact: true })
  await expectReachable(page, log)
  expect((await log.boundingBox())!.height).toBeGreaterThanOrEqual(52)
  await expect(today.getByRole("button", { name: "오전 훈련 기록 보기" })).toHaveCount(0)
  const before = await storedPlan(page)

  // Opening the log saves nothing, and Back returns to Home rather than the plan reader.
  await log.click()
  await expect(page.getByRole("heading", { name: "오늘 운동은 어떻게 됐나요?" })).toBeInViewport({ ratio: 1 })
  await page.goBack()
  await expectReachable(page, log)

  await log.click()
  const answer = async (name: string | RegExp) => {
    await page.waitForTimeout(450) // the settling scroll and the double-tap guard
    await page.getByRole("button", { name, exact: typeof name === "string" }).click()
  }
  for (const name of ["계획대로 마쳤어요", "오전", /^힘든 정도 4\/10,/u, "없어요", "이대로 저장"]) await answer(name)
  await page.getByRole("region", { name: "오늘 기록을 남겼어요.", exact: true }).getByRole("button", { name: "완료", exact: true }).click()

  await expect(today.getByText("수행 기록 있음")).toBeVisible()
  await expectReachable(page, today.getByRole("button", { name: "오전 훈련 기록 보기", exact: true }))
  await expect(log).toHaveCount(0)
  // The result screen already showed this receipt.
  await expect(page.locator(".saved-toast")).toHaveCount(0)
  // A log never marks the plan as done by itself.
  expect(await storedPlan(page)).toBe(before)
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  await page.screenshot({ path: info.outputPath("home-after-log.png") })
  await today.getByRole("button", { name: "오전 훈련 기록 보기", exact: true }).click()
  await expect(page.getByRole("region", { name: /^훈련 · 계획대로 완료/u })).toBeVisible()
  await page.getByRole("button", { name: "홈으로 돌아가기", exact: true }).click()
  await expect(today).toBeVisible()
})

test("offers today's planned session first in the record chooser and steps back to it", async ({ page }, info) => {
  const record = page.getByRole("navigation", { name: "주 탭" }).getByRole("button", { name: "기록하기", exact: true })
  const planned = page.getByTestId("entry-choice-planned")
  await record.click()
  await expect(page.getByRole("heading", { name: "무엇을 기록할까요?" })).toBeVisible()
  await expect(planned).toHaveCount(0) // no plan yet
  await page.getByRole("button", { name: "← 뒤로" }).click()

  await completeQuickPlan(page, { event: "5km" })
  await page.getByRole("button", { name: "이 일정으로 시작", exact: true }).click()
  await expect.poll(() => storedPlan(page)).not.toBeNull()
  await record.click()
  await expect(planned).toContainText("오늘 훈련 기록")
  for (const choice of [planned, page.getByRole("button", { name: "운동 가져오기", exact: true }),
    page.getByRole("button", { name: "직접 기록하기", exact: true }), page.getByTestId("entry-choice-evening")]) await expectReachable(page, choice)
  await page.screenshot({ path: info.outputPath("chooser-with-plan.png") })

  await planned.click()
  const question = page.getByRole("heading", { name: "오늘 운동은 어떻게 됐나요?" })
  await expect(question).toBeInViewport({ ratio: 1 })
  await expect(page.getByRole("button", { name: "계획대로 마쳤어요", exact: true })).toBeVisible()
  await page.getByRole("button", { name: "← 뒤로" }).click()
  await expectReachable(page, planned)

  await planned.click()
  for (const name of ["계획대로 마쳤어요", "오전", /^힘든 정도 4\/10,/u, "없어요", "이대로 저장"]) {
    await page.waitForTimeout(450) // the settling scroll and the double-tap guard
    await page.getByRole("button", { name, exact: typeof name === "string" }).click()
  }
  await page.getByRole("region", { name: "오늘 기록을 남겼어요.", exact: true }).getByRole("button", { name: "완료", exact: true }).click()
  await record.click()
  await expect(page.getByRole("heading", { name: "무엇을 기록할까요?" })).toBeVisible()
  await expect(planned).toHaveCount(0) // already logged
})

test("tells an empty month from an empty journal and closes a day from Home with the phone's Back", async ({ page }, info) => {
  const tab = (name: string) => page.getByRole("navigation", { name: "주 탭" }).getByRole("button", { name, exact: true })
  await tab("일지").click()
  await expectReachable(page, page.getByText("아직 남긴 일지가 없어요.", { exact: true }))
  await page.evaluate(() => {
    const day = new Date(); day.setMonth(day.getMonth() - 1, 12)
    const date = `${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, "0")}-12`
    localStorage.setItem("to-local-journal.journal.v2", JSON.stringify([{ id: "synthetic", kind: "post-session", date,
      savedAt: `${date}T08:00:00.000Z`, syncState: "local", system: "base", title: "", distanceKm: "6", durationMin: "40", avgPace: "", rpe: 4, memo: "" }]))
  })
  await page.reload()
  await tab("일지").click()
  await page.getByRole("button", { name: "다음 달", exact: true }).click()
  await expectReachable(page, page.getByText(/^\d+월에 남긴 일지가 없어요\.$/u))
  await expect(page.getByText("아직 남긴 일지가 없어요.", { exact: true })).toHaveCount(0)
  await page.screenshot({ path: info.outputPath("month-empty.png") })

  await tab("홈").click()
  await expect(page.getByRole("heading", { name: "최근 기록", exact: true })).toBeVisible()
  const record = page.locator(".app-scroll-region").getByRole("button", { name: /기록 1개 보기/u }).first()
  // Home is short enough to show the record at once, so move it before checking that Back restores the place.
  await scrollRegion(page).evaluate(element => { element.scrollTop = 40 })
  const origin = await scrollRegion(page).evaluate(element => element.scrollTop)
  expect(origin).toBeGreaterThan(0)
  const reader = page.getByRole("button", { name: "홈으로 돌아가기", exact: true })
  await record.click()
  await expect(reader).toBeVisible()
  await page.goBack()
  await expect(reader).toHaveCount(0)
  await expect.poll(() => scrollRegion(page).evaluate(element => element.scrollTop)).toBe(origin)
  await expect(record).toBeFocused()

  // Leaving the open day for a log or a tab is a second step, so Back returns to the day first.
  for (const [next, landed] of [["기록하기", page.getByRole("button", { name: "운동 가져오기", exact: true })],
    ["일지", page.getByRole("heading", { name: "지난 일지", exact: true })]] as const) {
    // A fresh document each time: entries left by earlier steps would hide a lost one.
    await page.goto(`/?app=1&uitest=1&fresh=${encodeURIComponent(next)}`)
    await record.click()
    await expect(reader).toBeVisible()
    await tab(next).click()
    await expect(landed).toBeVisible()
    await page.waitForTimeout(450) // a wrongly consumed history entry is popped only after the screen changed
    await page.goBack()
    await expect(reader).toBeVisible()
  }
  await page.goBack()
  await expect(reader).toHaveCount(0)
  await expect(record).toBeVisible()
})

test("returns from editing or adding on a day opened from Home to that day, then to Home", async ({ page }) => {
  await page.evaluate(() => {
    const day = new Date(), date = `${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, "0")}-${String(day.getDate()).padStart(2, "0")}`
    localStorage.setItem("to-local-journal.journal.v2", JSON.stringify([{ id: "synthetic", kind: "post-session", date,
      savedAt: `${date}T00:10:00.000Z`, syncState: "local", system: "base", title: "", distanceKm: "6", durationMin: "40", avgPace: "", rpe: 4, memo: "" }]))
  })
  const reader = page.getByRole("button", { name: "홈으로 돌아가기", exact: true })
  for (const [action, form] of [["훈련 기록 수정", "입력 확인"], ["이 날짜에 일지 더 쓰기", "무엇을 기록할까요?"]] as const) {
    for (const leave of ["phone", "screen"] as const) {
      // A fresh document each time: entries left by earlier steps would hide a lost one.
      await page.goto(`/?app=1&uitest=1&fresh=${encodeURIComponent(action + leave)}`)
      await page.locator(".app-scroll-region").getByRole("button", { name: /기록 1개/u }).first().click()
      await expect(reader).toBeVisible()
      await page.getByText("추가·수정", { exact: true }).click()
      await page.getByRole("button", { name: action, exact: true }).click()
      const heading = page.getByRole("heading", { name: form })
      await expect(heading).toBeVisible()
      await page.waitForTimeout(450)
      if (leave === "phone") await page.goBack()
      else await page.getByRole("button", { name: "← 뒤로", exact: true }).click()
      await expect(heading).toHaveCount(0)
      await expect(reader).toBeVisible()
      await page.goBack()
      await expect(reader).toHaveCount(0)
      await expect(page.getByRole("heading", { name: "최근 기록", exact: true })).toBeVisible()
    }
  }
})

test("shows this month beside last month first and links a month to its records", async ({ page }, info) => {
  await page.clock.setFixedTime(new Date(2026, 8, 15, 12))
  await page.evaluate(() => localStorage.setItem("to-local-journal.journal.v2", JSON.stringify([["2026-09-10", "12"], ["2026-08-15", "8"], ["2026-08-28", "20"]].map(([date, distanceKm]) => ({
    id: `synthetic-${date}`, kind: "post-session", date, savedAt: `${date}T00:10:00.000Z`, syncState: "local", system: "base", title: "", distanceKm, durationMin: "", avgPace: "", rpe: 0, memo: "",
    fieldProvenance: { distanceKm: { provenance: "EXPLICIT" } } })))))
  await page.goto("/?app=1&uitest=1&fresh=analysis")
  await page.getByRole("navigation", { name: "주 탭" }).getByRole("button", { name: "오라클", exact: true }).click()
  await expectReachable(page, page.getByText("12 km", { exact: true }).first())
  await expectReachable(page, page.getByText("8월 15일까지는 8 km, 지금은 4 km 더 달렸어요.", { exact: true }))
  await page.screenshot({ path: info.outputPath("analysis.png") })
  const month = page.getByRole("button", { name: "8월 근거 보기", exact: true })
  // At twice the text size the row keeps its bar, value and arrow inside.
  const inside = () => month.evaluate(element => element.scrollWidth <= element.clientWidth + 1
    && element.querySelector(".oracle-report__track")!.getBoundingClientRect().width >= 20)
  expect(await inside()).toBe(true)
  await month.evaluate(element => { element.style.setProperty("font-size", `${parseFloat(getComputedStyle(element).fontSize) * 2}px`, "important") })
  expect(await inside()).toBe(true)
  await month.evaluate(element => { element.style.removeProperty("font-size") })
  expect((await month.boundingBox())!.height).toBeGreaterThanOrEqual(44)
  await month.click()
  await page.getByRole("button", { name: "8월 기록 2건 보기", exact: true }).click()
  await expect(page.getByRole("heading", { name: "8월 근거", exact: true })).toBeInViewport()
  await page.getByRole("button", { name: "2026-08-28 운동 일지 보기", exact: true }).click()
  await expect(page.locator(".oracle-report")).not.toBeVisible()
  await page.goBack()
  await expect(month).toHaveAttribute("aria-pressed", "true")
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
})

test("leaves room to pick a sticker while the page stays in view", async ({ page }, info) => {
  await page.evaluate(() => {
    const day = new Date(), date = `${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, "0")}-${String(day.getDate()).padStart(2, "0")}`
    localStorage.setItem("to-local-journal.journal.v2", JSON.stringify([{ id: "synthetic", kind: "post-session", date,
      savedAt: `${date}T00:10:00.000Z`, syncState: "local", system: "base", title: "", distanceKm: "6", durationMin: "40", avgPace: "", rpe: 4, memo: "" }]))
  })
  await page.goto("/?app=1&uitest=1&fresh=decorate")
  await page.getByRole("button", { name: "일지 꾸미기", exact: true }).click()
  const editor = page.getByRole("dialog", { name: "일지 꾸미기", exact: true })
  await editor.getByRole("button", { name: "꾸미기 재료 도구" }).click()
  const drawer = editor.getByRole("region", { name: "꾸미기 재료 서랍" })
  const tile = drawer.locator(".journal-decoration-toolbar__material-tile img").first()
  await expect(tile).toBeInViewport({ ratio: 1 })
  // Visible inside the scrolling catalog, not merely inside the window.
  const shown = await tile.evaluate(element => {
    const box = element.getBoundingClientRect(), frame = element.closest(".journal-decoration-reward-scroll")!.getBoundingClientRect()
    return Math.min(box.bottom, frame.bottom) - Math.max(box.top, frame.top) - box.height
  })
  expect(shown).toBeGreaterThanOrEqual(-1)
  const [page_, panel] = [await editor.locator(".decorated-journal-page").first().boundingBox(), await drawer.boundingBox()]
  expect(panel!.y - page_!.y).toBeGreaterThan(150)
  await page.screenshot({ path: info.outputPath("materials.png") })
  await drawer.getByText("포인트와 활동 보상", { exact: true }).click()
  await expect(drawer.getByRole("region", { name: "기록 습관" })).toBeVisible()
})

test("keeps a file problem and the save action on screen while importing", async ({ page }, info) => {
  await page.getByRole("navigation", { name: "주 탭" }).getByRole("button", { name: "기록하기", exact: true }).click()
  await page.getByRole("button", { name: "운동 가져오기", exact: true }).click()
  await page.getByRole("button", { name: "파일 가져오기", exact: true }).click()
  const file = page.getByLabel("가져올 운동 파일 선택", { exact: true })
  const choose = (name: string, body: string) => file.setInputFiles({ name, mimeType: "application/octet-stream", buffer: Buffer.from(body, "utf-8") })
  const failure = page.getByTestId("import-failure")
  await expectReachable(page, page.getByRole("button", { name: /바로 선택/u }))
  await choose("broken.fit", "not a workout")
  await expect(failure).toBeInViewport({ ratio: 1 })
  // Also when the page was scrolled to the format notes before choosing again.
  await scrollRegion(page).evaluate(element => { element.scrollTop = element.scrollHeight })
  await choose("broken.tcx", "still not a workout")
  await expect(failure).toBeInViewport({ ratio: 1 })
  await page.screenshot({ path: info.outputPath("import-failure.png") })

  const lap = (day: number) => `<Activity Sport="Running"><Id>2026-09-0${day}T06:00:00Z</Id><Lap StartTime="2026-09-0${day}T06:00:00Z"><TotalTimeSeconds>1800</TotalTimeSeconds><DistanceMeters>${day}000</DistanceMeters></Lap></Activity>`
  await choose("five.tcx", `<?xml version="1.0"?><TrainingCenterDatabase><Activities>${[1, 2, 3, 4, 5].map(lap).join("")}</Activities></TrainingCenterDatabase>`)
  await expect(page.getByTestId("import-draft-row")).toHaveCount(5)
  await expect(failure).toHaveCount(0)
  const save = page.getByRole("button", { name: "고른 5건 일지에 저장", exact: true })
  await page.waitForTimeout(400)
  await expect(save).toBeInViewport({ ratio: 1 })
  expect((await save.boundingBox())!.height).toBeGreaterThanOrEqual(52)
  for (const preview of await page.getByRole("button", { name: "저장 전 상세 보기", exact: true }).all()) expect((await preview.boundingBox())!.height).toBeGreaterThanOrEqual(44)
  await page.getByTestId("import-draft-row").last().scrollIntoViewIfNeeded()
  await expect(save).toBeInViewport({ ratio: 1 })
  await page.screenshot({ path: info.outputPath("import-review.png") })
  expect(await page.evaluate(() => localStorage.getItem("to-local-journal.journal.v2"))).toBeNull()
  await save.click()
  await expect(page.getByTestId("import-saved")).toContainText("새 일지 5건 저장")
})

// Leaving the app can land on an earlier document that shows Home too, so ask whether this one survived.
const markDocument = (page: Page) => page.evaluate(() => { document.documentElement.dataset.sameDocument = "yes" })
const sameDocument = (page: Page) => page.evaluate(() => document.documentElement.dataset.sameDocument === "yes")

for (const route of ["더보기", "훈련"] as const) {
  test(`the phone's Back returns Home from ${route} instead of leaving the app`, async ({ page }) => {
    await page.goto("/?app=1")
    await markDocument(page)
    const home = firstQuestion(page)
    await expect(home).toBeVisible()
    if (route === "더보기") {
      await page.getByRole("button", { name: "더보기", exact: true }).click()
      await expect(page.getByRole("heading", { name: "더보기", level: 1 })).toBeVisible()
    } else {
      await page.getByRole("navigation", { name: "주 탭" }).getByRole("button", { name: "훈련", exact: true }).click()
      await expect(page.getByRole("heading", { name: "어떤 종목을 준비하세요?" })).toBeVisible()
    }
    await page.goBack()
    await expect(home).toBeVisible()
    await page.waitForTimeout(450)
    expect(await sameDocument(page)).toBe(true)
  })
}

test("asks one thing at a time and keeps everything else behind one line", async ({ page }) => {
  await page.goto("/?app=1")
  const main = page.locator(".app-scroll-region")
  const choices = () => main.locator("button:visible, a[href]:visible, summary:visible").count()
  await page.getByRole("navigation", { name: "주 탭" }).getByRole("button", { name: "훈련", exact: true }).click()
  await expect(page.getByRole("heading", { name: "어떤 종목을 준비하세요?" })).toBeVisible()
  // Seven events and one way to everything else.
  expect(await choices()).toBe(8)
  await page.getByText("다른 방법", { exact: true }).click()
  for (const name of ["직접 설정", "내 경기 기록", "훈련표 표기 읽기", "개인 계획 파일 불러오기"]) {
    await expect(main.getByRole("button", { name, exact: true })).toBeVisible()
  }

  await page.goto("/?app=1")
  await page.getByRole("navigation", { name: "주 탭" }).getByRole("button", { name: "오라클", exact: true }).click()
  await expect(page.getByRole("button", { name: "운동 기록 쓰기", exact: true })).toBeVisible()
  await expect(page.getByRole("button", { name: "훈련량", exact: true })).toBeHidden()
  await page.getByRole("button", { name: "다른 분석 보기", exact: true }).click()
  for (const name of ["훈련량", "최고기록 남기기", "몸 상태·회복 기록", "페이스 계산"]) {
    await expect(page.getByRole("button", { name, exact: true })).toBeVisible()
  }
})

for (const leave of ["screen", "phone"] as const) {
  test(`returns to the plan by the ${leave}'s Back when a record is opened before the plan has settled`, async ({ page }) => {
    await page.goto("/?app=1")
    await markDocument(page)
    const tabs = page.getByRole("navigation", { name: "주 탭" })
    const question = page.getByRole("heading", { name: "어떤 종목을 준비하세요?" })
    await tabs.getByRole("button", { name: "훈련", exact: true }).click()
    await tabs.getByRole("button", { name: /기록/u }).click()
    const chooser = page.getByRole("heading", { name: "무엇을 기록할까요?" })
    await expect(chooser).toBeVisible()
    await page.waitForTimeout(450) // a wrongly consumed history entry is popped only after the screen changed
    await expect(chooser).toBeVisible()
    if (leave === "screen") await page.getByRole("button", { name: "← 뒤로", exact: true }).click()
    else await page.goBack()
    await expect(question).toBeVisible()
    await page.waitForTimeout(450)
    await expect(question).toBeVisible()
    await page.goBack()
    await expect(firstQuestion(page)).toBeVisible()
    expect(await sameDocument(page)).toBe(true)
  })
}
