import { expect, test, type Page } from "@playwright/test"
import { firstQuestion } from "./home"

test.use({ serviceWorkers: "block" })
test.beforeEach(async ({ page, baseURL }) => {
  const origin = new URL(baseURL!).origin
  await page.route("**/*", route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort())
})

const dock = (page: Page) => page.getByRole("navigation", { name: "주 탭" })
async function openPlanBasis(page: Page) {
  await page.goto("/?app=1&uitest=1")
  await dock(page).getByRole("button", { name: "훈련", exact: true }).click()
  await page.getByRole("button", { name: "5km", exact: true }).click()
  const choices = page.getByRole("group", { name: "5km 기록이 있나요?" })
  await expect(choices).toBeVisible()
  return choices
}

for (const [width, height, beside] of [[390, 844, false], [768, 1024, false], [740, 360, true], [1440, 900, true]] as const) {
  test(`${width}x${height} puts the menu ${beside ? "beside" : "below"} the content and keeps every tab in reach`, async ({ page }) => {
    await page.setViewportSize({ width, height })
    await page.goto("/?app=1&uitest=1")
    await expect(dock(page)).toBeVisible()
    const nav = (await dock(page).boundingBox())!
    const main = (await page.locator(".app-scroll-region").boundingBox())!
    if (beside) {
      expect(nav.x).toBe(0)
      expect(main.x).toBeGreaterThanOrEqual(nav.x + nav.width - 1)
      expect(main.height).toBeGreaterThanOrEqual(height - 1)
    } else expect(main.y + main.height).toBeLessThanOrEqual(nav.y + 1)
    for (const button of await dock(page).getByRole("button").all()) {
      const box = (await button.boundingBox())!
      expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(44)
      expect(box.y).toBeGreaterThanOrEqual(0)
      expect(box.y + box.height).toBeLessThanOrEqual(height + 0.5)
    }
  })
}

test("the menu stays at the same spot while tabs change the page width", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto("/?app=1&uitest=1")
  const first = await dock(page).boundingBox()
  for (const name of ["일지", "훈련", "오라클", "홈"]) {
    await dock(page).getByRole("button", { name, exact: true }).click()
    await expect(dock(page).getByRole("button", { name, exact: true })).toHaveAttribute("aria-current", "page")
    expect(await dock(page).boundingBox()).toEqual(first)
  }
})

test("lying down, a finished plan can be started without scrolling", async ({ page }) => {
  await page.setViewportSize({ width: 740, height: 360 })
  const choices = await openPlanBasis(page)
  await choices.getByRole("button", { name: "기록 없이" }).click()
  for (const name of [/훈련 계획에 맞춰 달려 본 경험/, /^3일/, /통증은 없고/]) await page.getByRole("button", { name }).first().click()
  await expect(page.getByRole("button", { name: "이 일정으로 시작", exact: true })).toBeInViewport({ ratio: 1 })
})

test("arrow keys walk the answers and only Enter picks one", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 })
  const choices = await openPlanBasis(page)
  await choices.getByRole("button", { name: "내 기록" }).focus()
  await page.keyboard.press("ArrowRight")
  await expect(choices.getByRole("button", { name: "목표만 있어요" })).toBeFocused()
  await page.keyboard.press("ArrowRight")
  await expect(choices.getByRole("button", { name: "기록 없이" })).toBeFocused()
  await expect(choices).toBeVisible()
  await page.keyboard.press("Enter")
  await expect(page.getByRole("heading", { name: "지금까지 어떻게 달려왔나요?" })).toBeVisible()
})

test("a held answer goes down without moving its neighbours, and stays still when motion is reduced", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "no-preference" })
  const choices = await openPlanBasis(page)
  const answer = choices.getByRole("button", { name: "내 기록" })
  const neighbour = choices.getByRole("button", { name: "목표만 있어요" })
  // The step slides in first; measure only once it has settled.
  await expect.poll(() => page.evaluate(() => document.getAnimations().filter(item => item.playState === "running").length)).toBe(0)
  const hold = async () => {
    const box = (await answer.boundingBox())!
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
    const rest = { answer: (await answer.boundingBox())!.y, neighbour: await neighbour.boundingBox() }
    await page.mouse.down()
    const held = { answer: (await answer.boundingBox())!.y, neighbour: await neighbour.boundingBox() }
    await page.mouse.move(1, 1)
    await page.mouse.up()
    expect(held.neighbour).toEqual(rest.neighbour)
    return held.answer - rest.answer
  }
  expect(await hold()).toBeCloseTo(3, 1)
  await page.emulateMedia({ reducedMotion: "reduce" })
  expect(await hold()).toBe(0)
  await expect(choices).toBeVisible()
})

for (const [width, height] of [[320, 568], [740, 360], [768, 1024], [1440, 900]] as const) {
  test(`the track map fits one ${width}x${height} view and arrow keys walk its stops`, async ({ page }) => {
    await page.setViewportSize({ width, height })
    await page.goto("/?app=1")
    const answers = firstQuestion(page).getByRole("button")
    await expect(answers).toHaveCount(3)
    for (const answer of await answers.all()) await expect(answer).toBeInViewport({ ratio: 1 })
    // Wherever the otter stands, no stop, label, question or otter lies over another.
    const overlaps = () => page.locator(".track-start__question, .track-start__answers button, .track-start__otter").evaluateAll(nodes => {
      const boxes = nodes.map(node => {
        const range = document.createRange()
        range.selectNodeContents(node)
        const { left, right, top, bottom } = (node.matches("p") ? range : node).getBoundingClientRect()
        // The picture has empty corners around the otter itself.
        const slack = node.matches(".track-start__otter") ? (right - left) * .14 : 0
        return { left: left + slack, right: right - slack, top: top + slack, bottom: bottom - slack }
      })
      return [boxes.length, ...boxes.flatMap((a, i) => boxes.slice(i + 1).flatMap((b, j) =>
        a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom ? [`${i} over ${i + j + 1}`] : []))]
    })
    for (const answer of await answers.all()) {
      await answer.focus()
      await expect.poll(overlaps).toEqual([5])
    }
    const region = page.locator(".app-scroll-region")
    await expect.poll(() => region.evaluate(el => el.scrollHeight - el.clientHeight)).toBe(0)
    await answers.first().focus()
    // The track climbs on a tall screen and runs sideways on a wide one; the otter goes along.
    const otter = page.locator(".track-start__otter")
    const before = (await otter.boundingBox())!
    await page.keyboard.press(width < 600 ? "ArrowUp" : "ArrowRight")
    await expect(answers.nth(1)).toBeFocused()
    await expect.poll(async () => { const now = (await otter.boundingBox())!; return Math.hypot(now.x - before.x, now.y - before.y) }).toBeGreaterThan(40)
    await page.keyboard.press("Enter")
    await expect(page.getByRole("heading", { name: "오늘 운동은 어떻게 됐나요?" })).toBeVisible()
  })
}
