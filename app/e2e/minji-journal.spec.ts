import { expect, test } from "@playwright/test"
import { readFile } from "node:fs/promises"

test("previews, decorates and downloads the same example image without saving a journal", async ({ page }, testInfo) => {
  await page.goto("/?app=1")
  await page.getByRole("button", { name: "더보기", exact: true }).click()
  await page.getByRole("button", { name: "일지 예시 보기", exact: true }).click()
  const storage = await page.evaluate(() => JSON.stringify({ ...localStorage }))
  await expect(page.getByRole("button", { name: "내 일지 쓰기", exact: true })).toBeVisible()
  await page.getByRole("button", { name: "예시 꾸미고 공유해 보기" }).click()
  await expect(page.getByLabel("공유 카드 예시")).toHaveCount(0)
  const image = page.getByRole("img", { name: /예시 · 가상 기록/u })
  await expect(image).toBeVisible()
  await page.getByRole("button", { name: "분홍 종이", exact: true }).click()
  await page.getByRole("button", { name: "정사각", exact: true }).click()
  await page.getByRole("checkbox", { name: "날짜 넣기" }).check()
  await expect(image).toHaveAttribute("alt", /2025-03-02/u)
  await expect.poll(() => image.evaluate((img: HTMLImageElement) => [img.naturalWidth, img.naturalHeight])).toEqual([1080, 1080])
  const downloadPromise = page.waitForEvent("download")
  await page.getByRole("button", { name: "이미지 저장", exact: true }).click()
  const download = await downloadPromise
  expect(download.suggestedFilename()).toBe("trainoracle-example.png")
  const path = await download.path()
  expect(path).not.toBeNull()
  const png = await readFile(path!)
  expect(png.subarray(1, 4).toString()).toBe("PNG")
  expect(png.readUInt32BE(16)).toBe(1080)
  expect(png.readUInt32BE(20)).toBe(1080)
  await page.getByRole("button", { name: "공유 카드 닫기" }).click()
  await expect(page.getByRole("button", { name: "예시 꾸미고 공유해 보기" })).toBeFocused()
  await page.evaluate(() => {
    const sizes = [...document.querySelectorAll<HTMLElement>(".guide-screen *")].map(element => ({ element, size: parseFloat(getComputedStyle(element).fontSize) }))
    sizes.forEach(({ element, size }) => { element.style.fontSize = `${size * 2}px` })
  })
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  await page.screenshot({ path: testInfo.outputPath("journal-example-large-text.png"), fullPage: true })
  expect(await page.evaluate(() => JSON.stringify({ ...localStorage }))).toBe(storage)
})

async function swipeJournalLeft(page: import("@playwright/test").Page): Promise<void> {
  await page.locator(".minji-page").evaluate((element) => {
    const start = new Touch({ identifier: 1, target: element, clientX: 270, clientY: 260 })
    const move = new Touch({ identifier: 1, target: element, clientX: 170, clientY: 262 })
    const end = new Touch({ identifier: 1, target: element, clientX: 110, clientY: 263 })
    element.dispatchEvent(new TouchEvent("touchstart", { bubbles: true, cancelable: true, touches: [start], changedTouches: [start] }))
    element.dispatchEvent(new TouchEvent("touchmove", { bubbles: true, cancelable: true, touches: [move], changedTouches: [move] }))
    element.dispatchEvent(new TouchEvent("touchend", { bubbles: true, cancelable: true, touches: [], changedTouches: [end] }))
  })
}

async function expectDecoratedPaperAtReadableTop(page: import("@playwright/test").Page): Promise<void> {
  const readGeometry = () => page.evaluate(() => {
    const region = document.querySelector<HTMLElement>(".app-scroll-region")
    const header = document.querySelector<HTMLElement>(".minji-page__header")
    const headerLabel = header?.querySelector<HTMLElement>("span")
    const closeButton = header?.querySelector<HTMLElement>("button")
    const guideBack = document.querySelector<HTMLElement>(".guide-screen__back")
    const paper = document.querySelector<HTMLElement>(".minji-page > .decorated-journal-page")
    if (region === null || header === null || headerLabel === null || headerLabel === undefined
      || closeButton === null || closeButton === undefined || guideBack === null || paper === null) return null
    const regionTop = Math.round(region.getBoundingClientRect().top)
    return {
      closeButtonBottom: Math.round(closeButton.getBoundingClientRect().bottom),
      guideBackBottom: Math.round(guideBack.getBoundingClientRect().bottom),
      headerLabelBottom: Math.round(headerLabel.getBoundingClientRect().bottom),
      paperTop: Math.round(paper.getBoundingClientRect().top),
      regionTop,
    }
  })
  await expect.poll(async () => {
    const geometry = await readGeometry()
    if (geometry === null) return false
    const paperOffset = geometry.paperTop - geometry.regionTop
    return paperOffset >= 0
      && paperOffset <= 12
      && geometry.guideBackBottom <= geometry.regionTop
      && geometry.headerLabelBottom <= geometry.regionTop
      && geometry.closeButtonBottom <= geometry.regionTop
  }).toBe(true)
  const geometry = await readGeometry()
  expect(geometry).not.toBeNull()
  if (geometry === null) return
  expect(geometry.guideBackBottom).toBeLessThanOrEqual(geometry.regionTop)
  expect(geometry.headerLabelBottom).toBeLessThanOrEqual(geometry.regionTop)
  expect(geometry.closeButtonBottom).toBeLessThanOrEqual(geometry.regionTop)
  expect(geometry.paperTop).toBeGreaterThanOrEqual(geometry.regionTop)
  expect(geometry.paperTop).toBeLessThanOrEqual(geometry.regionTop + 12)
}

test("opens Minji's diary as a readable page stack", async ({ page }, testInfo) => {
  const errors: string[] = []
  const writeRequests: string[] = []
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text())
  })
  page.on("pageerror", (error) => errors.push(error.message))
  page.on("request", (request) => {
    if (request.method() !== "GET" || request.resourceType() === "fetch" || request.resourceType() === "xhr") {
      writeRequests.push(`${request.method()} ${request.url()}`)
    }
  })

  await page.goto("/")
  await page.getByRole("button", { name: "더보기", exact: true }).click()
  await expect(page.getByRole("heading", { name: "배우기", exact: true })).toBeVisible()
  await page.getByRole("button", { name: "일지 예시 보기", exact: true }).click()
  const storageBefore = await page.evaluate(() => JSON.stringify({ ...window.localStorage }))

  await expect(page.getByLabel("공유 카드 예시")).toBeVisible()
  const previewGeometry = await page.evaluate(() => {
    const preview = document.querySelector<HTMLElement>(".journal-share-preview")
    const list = document.querySelector<HTMLElement>(".minji-index__stack")
    if (preview === null || list === null) return null
    const previewRect = preview.getBoundingClientRect()
    const listRect = list.getBoundingClientRect()
    return { previewBottom: previewRect.bottom, listTop: listRect.top }
  })
  expect(previewGeometry).not.toBeNull()
  expect(previewGeometry?.previewBottom).toBeLessThanOrEqual(previewGeometry?.listTop ?? 0)
  const pageButton = page.getByRole("button", { name: /첫날.*4\.6km를 달린 첫 기록/u })
  await pageButton.click()
  await expect(page.getByRole("heading", { name: "4.6km를 달린 첫 기록" })).toBeFocused()
  expect(await page.evaluate(() => window.scrollY)).toBe(0)
  await expectDecoratedPaperAtReadableTop(page)
  await expect(page.getByTestId("journal-decoration-item-0")).toBeVisible()
  await expect(page.getByText("시간 30분", { exact: true })).toBeVisible()
  await expect(page.getByText("이 페이지에 쓴 꾸미기", { exact: true })).toBeVisible()
  for (let pageNumber = 2; pageNumber <= 6; pageNumber += 1) {
    if (pageNumber === 2) await swipeJournalLeft(page)
    else await page.getByRole("button", { name: "다음 일지" }).click()
    await expect(page.getByText(`${pageNumber} / 6`).first()).toBeVisible()
    expect(await page.evaluate(() => window.scrollY)).toBe(0)
    await expectDecoratedPaperAtReadableTop(page)
    if (pageNumber === 2) {
      await expect(page.getByRole("heading", { name: "3주째" })).toBeVisible()
      await expect(page.getByText("훈련 4일", { exact: true })).toBeVisible()
      await expect(page.getByText("휴식 3일", { exact: true })).toBeVisible()
    }
    if (pageNumber === 5) {
      await expect(page.getByRole("heading", { name: "강도 비교" })).toBeVisible()
      await expect(page.getByText("예전 힘든 정도 9/10")).toBeVisible()
      await expect(page.getByText("오늘 힘든 정도 6/10")).toBeVisible()
    }
    if (pageNumber === 4) {
      await expect(page.getByText("오른쪽 무릎은 2025년 9월 7일부터 걷거나 계단을 내려갈 때 불편했어요.")).toBeVisible()
      await expect(page.getByText("통증 2/5", { exact: true })).toBeVisible()
      await expect(page.getByText("이 기록은 진단이나 운동 허가가 아니에요. 계속 불편하면 어른이나 전문가와 상의해요.")).toBeVisible()
    }
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
  await page.screenshot({ path: testInfo.outputPath("minji-diary-page.png"), fullPage: true })

  await page.getByRole("button", { name: "민지의 일지 닫기" }).click()
  const storageAfter = await page.evaluate(() => JSON.stringify({ ...window.localStorage }))
  expect(storageAfter).toBe(storageBefore)
  expect(writeRequests).toEqual([])
  expect(errors).toEqual([])
})
