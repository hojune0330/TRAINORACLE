import { expect, type Locator, type Page } from "@playwright/test"

export const TOUCH_PROJECTS = new Set(["mobile-chromium", "touch-narrow"])

export type TouchTarget = {
  readonly name: string
  readonly locator: Locator
  readonly count?: number
  readonly heightOnly?: boolean
}

export function meetsTouchContract(width: number, height: number) {
  return width >= 44 && height >= 44
}

export async function undersizedInteractiveTargets(root: Locator) {
  return root.evaluate(container => [...container.querySelectorAll<HTMLElement>(
    "button, input, select, summary, a[href], [role='button']",
  )].flatMap(element => {
    // Native radio/checkbox labels activate the control; measure that real hit area.
    const label = element instanceof HTMLInputElement && ["radio", "checkbox"].includes(element.type)
      ? [...element.labels ?? []].find(candidate => candidate.control === element
        && candidate.checkVisibility({ visibilityProperty: true, opacityProperty: true })
        && getComputedStyle(candidate).pointerEvents !== "none")
      : undefined
    if (!label && !element.checkVisibility({ visibilityProperty: true, opacityProperty: true })) return []
    const rect = (label ?? element).getBoundingClientRect()
    if (rect.width === 0 || rect.height === 0) return []
    return rect.width >= 44 && rect.height >= 44 ? [] : [{
      label: element.getAttribute("aria-label") || (label ?? element).textContent?.trim().slice(0, 60) || element.tagName,
      width: rect.width,
      height: rect.height,
    }]
  }))
}

const entryNames = {
  quick: /빠르게 기록.*거리, 시간, 힘든 정도/u,
  detail: /자세히 기록.*운동별로 자세히/u,
  evening: /컨디션 메모.*수면, 몸 상태, 기분이나 메모/u,
  race: /대회 기록.*경기 결과와 전후 컨디션/u,
}

export async function openEntry(page: Page, kind: keyof typeof entryNames) {
  await page.goto("/?app=1")
  await page.getByRole("navigation", { name: "주 탭" }).getByRole("button", { name: "기록하기" }).click()
  if (kind !== "evening") {
    await page.getByRole("button", { name: "직접 기록하기", exact: true }).click()
    await expect(page.getByRole("heading", { name: "어떻게 기록할까요?", exact: true })).toBeVisible()
  }
  await page.getByRole("button", { name: entryNames[kind] }).click()
}

export async function openEveningStage(page: Page, stage: "수면" | "몸 상태" | "메모 쓰기" | "체중·심박") {
  await openEntry(page, "evening")
  await expect(page.getByRole("heading", { name: "무엇을 남길까요?", exact: true })).toBeVisible()
  await page.getByRole("button", { name: stage, exact: true }).click()
}

export async function expectMinimumTouchHeight(target: Locator) {
  const box = await target.boundingBox()
  expect(box).not.toBeNull()
  expect(box?.height ?? 0).toBeGreaterThanOrEqual(44)
}

export async function expectMinimumTouchSize(target: Locator) {
  const box = await target.boundingBox()
  expect(box).not.toBeNull()
  expect(meetsTouchContract(box?.width ?? 0, box?.height ?? 0)).toBe(true)
}

export async function auditTouchTargets(page: Page, targets: readonly TouchTarget[]) {
  const viewportWidth = await page.evaluate(() => document.documentElement.clientWidth)
  for (const target of targets) {
    const expectedCount = target.count ?? 1
    await expect(target.locator, `${target.name} count`).toHaveCount(expectedCount)
    for (let index = 0; index < expectedCount; index += 1) {
      const item = target.locator.nth(index)
      await item.scrollIntoViewIfNeeded()
      const box = await item.boundingBox()
      expect(box, `${target.name}[${index}] box`).not.toBeNull()
      if (!box) continue
      console.log(`[TOUCH] name=${target.name}[${index}] width=${box.width} height=${box.height} x=${box.x} right=${box.x + box.width}`)
      expect(box.height, `${target.name}[${index}] height`).toBeGreaterThanOrEqual(44)
      if (!target.heightOnly) expect(box.width, `${target.name}[${index}] width`).toBeGreaterThanOrEqual(44)
      expect(box.x, `${target.name}[${index}] left clipping`).toBeGreaterThanOrEqual(0)
      expect(box.x + box.width, `${target.name}[${index}] right clipping`).toBeLessThanOrEqual(viewportWidth + 0.5)
    }
  }
}

export async function expectNoHorizontalOverflow(page: Page) {
  const dimensions = await page.evaluate(() => ({
    clientWidth: document.documentElement.clientWidth,
    scrollWidth: document.documentElement.scrollWidth,
  }))
  expect(dimensions.scrollWidth).toBeLessThanOrEqual(dimensions.clientWidth)
}

export async function expectSaveAboveNavigation(page: Page) {
  const save = page.getByRole("button", { name: /^저장/u })
  const navigation = page.getByRole("navigation", { name: "주 탭" })
  await save.scrollIntoViewIfNeeded()
  const saveBox = await save.boundingBox()
  const navigationBox = await navigation.boundingBox()
  expect(saveBox).not.toBeNull()
  expect(navigationBox).not.toBeNull()
  expect((saveBox?.y ?? 0) + (saveBox?.height ?? 0)).toBeLessThanOrEqual((navigationBox?.y ?? 0) + 0.5)
}

export async function seedTouchAuditEntries(page: Page) {
  await page.addInitScript(() => {
    if (localStorage.getItem("to-local-journal.migration.v1") !== null) return
    const dateAt = (daysBack: number) => {
      const value = new Date()
      value.setDate(value.getDate() - daysBack)
      return value.toLocaleDateString("en-CA")
    }
    const date = dateAt(0)
    const savedAt = new Date().toISOString()
    localStorage.setItem("trainoracle.journal.v1", JSON.stringify([
      ...[21, 14, 7, 0].map((daysBack, index) => ({
        id: `__touch_audit_session_${index}__`, kind: "post-session", date: dateAt(daysBack), savedAt,
        syncState: "local", system: "lt", title: "터치 감사 템포런",
        distanceKm: String(5 * (2 ** index)), durationMin: "40", avgPace: "5'00", rpe: 6, memo: "",
        fieldProvenance: {
          distanceKm: { provenance: "EXPLICIT" }, durationMin: { provenance: "EXPLICIT" },
          avgPace: { provenance: "EXPLICIT" }, rpe: { provenance: "EXPLICIT" },
        },
      })),
      {
        id: "__touch_audit_evening__", kind: "evening", date, savedAt,
        syncState: "local", sleepH: 7.5, sleepQuality: 4, weightKg: "62.0",
        restingHr: "48", painParts: { "왼 무릎": 4 }, mood: 4,
        note: "터치 감사 컨디션", memoPurpose: "PRIVATE_SELF_ONLY",
        fieldProvenance: {
          sleepH: { provenance: "EXPLICIT" }, sleepQuality: { provenance: "EXPLICIT" },
          weightKg: { provenance: "EXPLICIT" }, restingHr: { provenance: "EXPLICIT" },
          painParts: { provenance: "EXPLICIT" }, mood: { provenance: "EXPLICIT" },
        },
      },
    ]))
  })
}
