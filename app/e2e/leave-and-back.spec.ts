import { expect, test, type Page } from "@playwright/test"

test.use({ serviceWorkers: "block" })

const tab = (page: Page, name: string) => page.getByRole("navigation", { name: "주 탭" }).getByRole("button", { name, exact: true })
const atHome = (page: Page) => page.getByRole("heading", { name: "훈련과 기록", exact: true })
const asking = (page: Page, name: string) => page.getByRole("dialog", { name })
/** The phone's own Back. Leaving the app shows up as the page the app was opened from. */
async function back(page: Page) { await page.evaluate(() => window.history.back()) }
async function open(page: Page) {
  await page.goto("about:blank")
  await page.goto("/?app=1&uitest=1")
  await expect(atHome(page)).toBeVisible()
}
/** Entries that show nothing would keep the app open for one more press. */
async function leavesInOneBack(page: Page) {
  await expect.poll(async () => {
    const url = page.url()
    return url === "about:blank" ? url : page.evaluate(() => JSON.stringify(history.state ?? {}))
  }).toBe("{}")
  await back(page)
  await expect.poll(() => page.url()).toBe("about:blank")
}

test.beforeEach(async ({ page }) => {
  // The browser's own box is never used while the app is open.
  page.on("dialog", dialog => { throw new Error(`Native dialog: ${dialog.message()}`) })
  await open(page)
})

test("the phone's Back asks before race-record input is lost, and keeps it on request", async ({ page }) => {
  await page.getByRole("button", { name: "더보기", exact: true }).click()
  await page.getByRole("button", { name: "경기 기록 관리", exact: true }).click()
  await page.getByRole("button", { name: "시간 입력" }).click()
  const minutes = page.getByLabel("기록 분", { exact: true })
  await minutes.fill("19")
  await back(page)
  const question = asking(page, "저장하지 않고 나갈까요?")
  await question.getByRole("button", { name: "계속 쓰기", exact: true }).click()
  await expect(question).toHaveCount(0)
  await expect(minutes).toHaveValue("19")
  await back(page)
  await question.getByRole("button", { name: "나가기", exact: true }).click()
  await expect(page.getByRole("heading", { name: "더보기", exact: true })).toBeVisible()
  await expect(minutes).toHaveCount(0)
  await back(page)
  await expect(atHome(page)).toBeVisible()
  await leavesInOneBack(page)
})

test("Back on the question itself keeps the input", async ({ page }) => {
  await page.getByRole("button", { name: "더보기", exact: true }).click()
  await page.getByRole("button", { name: "경기 기록 관리", exact: true }).click()
  await page.getByRole("button", { name: "시간 입력" }).click()
  const minutes = page.getByLabel("기록 분", { exact: true })
  await minutes.fill("19")
  await back(page)
  const question = asking(page, "저장하지 않고 나갈까요?")
  await expect(question).toBeVisible()
  await back(page)
  await expect(question).toHaveCount(0)
  await expect(minutes).toHaveValue("19")
})

test("a tab press asks once, stays when told to, then opens that tab", async ({ page }) => {
  await tab(page, "훈련").click()
  await page.getByRole("button", { name: "1500m", exact: true }).click()
  await page.getByRole("button", { name: "내 기록", exact: true }).click()
  const minutes = page.getByLabel("분", { exact: true })
  await minutes.fill("4")
  await tab(page, "홈").click()
  const question = asking(page, "계획을 저장하지 않고 나갈까요?")
  await question.getByRole("button", { name: "계속 쓰기", exact: true }).click()
  await expect(question).toHaveCount(0)
  await expect(minutes).toHaveValue("4")
  await tab(page, "홈").click()
  await question.getByRole("button", { name: "나가기", exact: true }).click()
  await expect(atHome(page)).toBeVisible()
  await leavesInOneBack(page)
})

test("moving between tabs leaves no silent Back presses at Home", async ({ page }) => {
  for (const name of ["일지", "훈련", "일지", "홈"]) {
    await tab(page, name).click()
    await expect(tab(page, name)).toHaveAttribute("aria-current", "page")
  }
  await expect(atHome(page)).toBeVisible()
  await leavesInOneBack(page)
})

test("closing a record form opened from another screen needs one Back per screen", async ({ page }) => {
  await tab(page, "훈련").click()
  await expect(tab(page, "훈련")).toHaveAttribute("aria-current", "page")
  await page.getByRole("navigation", { name: "주 탭" }).getByRole("button", { name: /기록/ }).click()
  await page.getByRole("button", { name: "← 뒤로", exact: true }).click()
  await expect(tab(page, "훈련")).toHaveAttribute("aria-current", "page")
  await back(page)
  await expect(atHome(page)).toBeVisible()
  await leavesInOneBack(page)
})
