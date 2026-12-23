/**
 * 스크롤 길이 계약 — 작업지시서 UX1 §0-B (원본 §5-3 은 폐기됐다).
 *
 * 오너가 말한 문제: "너무 아래로 스크롤 하거나 계속 한 화면에 텍스트가
 * 너무 많다거나 하면 피로감이 커지거든."
 *
 * 두 가지에 주의한다.
 *
 * 1) 스크롤은 document 가 아니라 <main class="app-scroll-region"> 에서
 *    일어난다 (AppShell.tsx). document 로 재면 scrollHeight === clientHeight
 *    가 나와서 "스크롤이 아예 없다" 는 잘못된 결론이 난다.
 *
 * 2) 상한을 화면 수(비율)로 걸지 않는다. 원본 지시서가 그렇게 했다가
 *    틀렸다. 지시서는 390x844(스크롤 영역 787px)에서 재고 이 검사는
 *    mobile-chromium(393x727, 스크롤 영역 670px)에서 돈다. 같은 1581px 가
 *    2.01 화면과 2.36 화면으로 갈리고, touch-narrow(511px)에서는 3.42 화면이
 *    된다. 분모가 기기마다 다르므로 비율은 상한이 될 수 없다.
 *    **줄여야 하는 것은 px 다.** 그래서 px 로 잠근다.
 *
 * 상한을 못 맞추면 상한을 올리지 말고 보고에 남긴다. 숫자를 고쳐서
 * 통과시키는 건 금지다. 단 자가 틀렸으면 자를 고친다 — 그게 여기서 한 일이고
 * 근거는 위에 적어 뒀다.
 */
import { expect, test } from "@playwright/test"
import type { Page } from "@playwright/test"
import { TOUCH_PROJECTS, openEntry, openEveningStage } from "./touch-audit"

const SCROLL_REGION = "main.app-scroll-region"

/** 손대기 전 실측값 (git worktree 로 HEAD 를 따로 빌드해서 쟀다). */
const BEFORE = {
  "mobile-chromium": { post: 1581, evening: 1685, race: 956 },
  "touch-narrow": { post: 1747, evening: 1700, race: 970 },
} as const

/**
 * 상한. 실측 after 값에 여유를 둔 값이다.
 * 목적은 "지금 줄인 만큼을 잠그는 것" — 다음 사람이 길이를 되돌리면 깨진다.
 *
 * 빈 상태 post 값은 자동 접기를 넣은 뒤 1250 → 1268px 로 18px **늘었다**.
 * 접기 단추(44px)가 예전 라벨보다 크기 때문이다. 숨기지 않고 적어 둔다.
 * 이 18px 을 치르고 얻는 것은 아래 FILLED_LIMIT 쪽이다.
 */
const LIMIT = {
  "mobile-chromium": { post: 1300, evening: 1300, race: 1000 },
  "touch-narrow": { post: 1350, evening: 1350, race: 1000 },
} as const

/**
 * 답을 채운 뒤의 상한. 빈 상태와 따로 잰다.
 *
 * 자동 접기(오너 결정 "건드릴 때")는 **답이 있을 때만** 이득이다. 빈 상태에서는
 * 오히려 44px 를 더 쓴다 — 접기 단추가 라벨보다 크기 때문이다. 그 값을
 * 치르고 얻는 것이 이 숫자다. 그러니 여기를 재지 않으면 접기가 이득인지
 * 손해인지 알 수 없다.
 */
const FILLED_LIMIT = {
  "mobile-chromium": 1200,
  "touch-narrow": 1220,
} as const

/**
 * 홈 화면. 지금까지 이 검사에는 홈이 **한 줄도 없었다** — 기록 작성 화면만 재고
 * 있었다. 그런데 실측해 보니 첫 화면인 홈이 내가 이미 줄여 둔 기록 화면보다
 * 더 길었다: 1727px = 2.58 화면.
 *
 * 원인의 절반은 `engagement-strip` 하나였다(688px). 기록이 0건인 첫 실행에서
 * `0P` / `0일` / `0일` / `사용 가능 0P` 를 성취 점수판 레이아웃에 채워 넣고,
 * 그 아래 꾸미기 상점(439px)까지 펼쳐 놨다.
 *
 * 그건 길이 문제이기 전에 계약 위반이다 —
 * ANALYSIS_AND_VISUALIZATION_DATA_CONTRACT §17 L546-557:
 * "Empty and error states should be useful and honest.
 *  They must not be styled as success."
 *
 * 그래서 빈 상태에서는 점수판을 접고 규칙 한 줄만 남겼다. 86px 이 됐다.
 * 재촉 문구로 채우지 않은 것은 JOURNAL_DELIGHT_AND_DECORATION_SPEC L460
 * `missed_day_shame_copy: forbidden` 때문이다.
 *
 * 아래 before 값은 짐작이 아니다. 이 커밋 직전 상태를 따로 빌드해서 같은
 * 두 뷰포트로 실측했다. 처음엔 touch-narrow 를 2109 로 어림잡아 적었는데
 * 실측은 1838 이었다. 틀린 값을 남기면 상한이 헐거워지므로 실측으로 바꿨다.
 *
 * mobile-chromium 1727 → 1129px (−598px, 2.58 → 1.68 화면)
 * touch-narrow    1838 → 1154px (−684px, 3.60 → 2.26 화면)
 * engagement-strip 단독: 688 → 86px (mobile), 771 → 86px (narrow)
 */
const HOME_BEFORE = {
  "mobile-chromium": 1727,
  "touch-narrow": 1838,
} as const

const HOME_LIMIT = {
  "mobile-chromium": 1200,
  "touch-narrow": 1250,
} as const

type TouchProject = keyof typeof LIMIT

function limitsFor(projectName: string) {
  test.skip(!TOUCH_PROJECTS.has(projectName), "스크롤 길이는 터치 화면 크기에서만 의미가 있다")
  return {
    before: BEFORE[projectName as TouchProject],
    limit: LIMIT[projectName as TouchProject],
  }
}

async function scrollHeightPx(page: Page) {
  await page.locator(SCROLL_REGION).waitFor()
  await page.evaluate(() => document.fonts.ready.then(() => undefined))
  return page.evaluate(() => {
    const region = document.querySelector("main.app-scroll-region")
    if (!region) throw new Error("scroll region not found — AppShell 구조가 바뀌었는지 확인")
    return region.scrollHeight
  })
}

test("WELCOME은 빈 꾸미기·성취 점수판을 숨기고 유용한 기록 습관 규칙은 남긴다", async ({ page }, testInfo) => {
  limitsFor(testInfo.project.name)
  const project = testInfo.project.name as TouchProject
  await page.goto("/?app=1")

  const height = await scrollHeightPx(page)
  console.log(`[SCROLL] ${project} home-empty before=${HOME_BEFORE[project]} after=${height} limit=${HOME_LIMIT[project]}`)
  expect(height).toBeLessThanOrEqual(HOME_LIMIT[project])
  expect(height).toBeLessThan(HOME_BEFORE[project])

  await expect(page.getByRole("navigation", { name: "홈 바로가기" })).toBeVisible()
  await page.getByRole("button", { name: "일지 꾸미기" }).click()
  const editor = page.getByRole("dialog", { name: "일지 꾸미기", exact: true })
  await expect(editor).toBeVisible()
  await editor.getByRole("button", { name: "꾸미기 재료 도구" }).click()
  await editor.getByText("포인트와 활동 보상", { exact: true }).click()
  const strip = editor.getByLabel("기록 습관")
  await expect(strip).toBeVisible()
  await expect(strip.getByText("누적 획득 · BETA")).toHaveCount(0)
  await expect(strip.getByText("기록 연속")).toHaveCount(0)
  await expect(strip.getByText("함께한 날")).toHaveCount(0)
  const rules = strip.locator("summary", { hasText: "포인트는 어떻게 쌓이나요?" })
  await expect(rules).toBeVisible()
  await expect(rules.locator("..")).not.toHaveAttribute("open")

  await rules.click()
  await expect(strip.getByText(/몸 상태·회복 체크/u)).toBeVisible()
})

test("WELCOME keeps its height and readable actions with a reserved scrollbar gutter", async ({ page, baseURL }, testInfo) => {
  await page.setViewportSize({ width: 320, height: 568 })
  const origin = new URL(baseURL!).origin
  await page.route("**/*", route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort())
  await page.goto("/?app=1")
  const originalHeight = await scrollHeightPx(page)
  expect(originalHeight).toBeLessThanOrEqual(HOME_LIMIT["touch-narrow"])

  // Reserve only the missing width: overlay and classic scrollbars both leave
  // at least 15px unavailable, without changing the original 320px viewport.
  // This reproduces constrained content width, not the CI runner's actual OS.
  const existingGutter = await page.locator(SCROLL_REGION).evaluate(el => (el as HTMLElement).offsetWidth - el.clientWidth)
  await page.addStyleTag({ content: `${SCROLL_REGION} { padding-right: ${Math.max(0, 15 - existingGutter)}px; box-sizing: border-box; }` })
  const height = await scrollHeightPx(page)
  console.log(`[SCROLL-GUTTER] ${testInfo.project.name} original=${originalHeight} reserved=${height} existingGutter=${existingGutter}`)
  expect(height).toBeLessThanOrEqual(HOME_LIMIT["touch-narrow"])
  expect(await page.evaluate(() => innerWidth)).toBe(320)
  const region = page.locator(SCROLL_REGION)
  expect(await region.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true)
  // Keyboard order follows the plan and both recording actions before the memo.
  const first = page.getByRole("button", { name: "훈련 계획", exact: true })
  const second = page.getByRole("textbox", { name: "오늘의 메모", exact: true })
  await expect(first).toBeVisible()
  await expect(second).toBeVisible()
  const firstBox = await first.boundingBox()
  const secondBox = await second.boundingBox()
  expect(firstBox).not.toBeNull()
  expect(secondBox).not.toBeNull()
  expect(firstBox!.height).toBeGreaterThanOrEqual(44)
  expect(secondBox!.height).toBeGreaterThanOrEqual(44)
  expect(firstBox!.width).toBeGreaterThanOrEqual(44)
  expect(secondBox!.width).toBeGreaterThanOrEqual(44)
  expect(secondBox!.y).toBeGreaterThanOrEqual(firstBox!.y + firstBox!.height)
  const tabToMemo = async () => {
    await first.focus()
    for (const name of ["운동 가져오기", "운동 내용도 기록하기"]) {
      await page.keyboard.press("Tab")
      await expect(page.getByRole("button", { name, exact: true })).toBeFocused()
    }
    await page.keyboard.press("Tab")
    await expect(second).toBeFocused()
  }
  await tabToMemo()
  expect(await second.evaluate(el => el.matches(":focus-visible"))).toBe(true)
  expect(await second.evaluate(el => parseFloat(getComputedStyle(el).outlineWidth))).toBeGreaterThan(0)
  await expect(second).toBeInViewport({ ratio: 1 })
  await page.screenshot({ path: testInfo.outputPath("home-gutter-320.png"), animations: "disabled" })

  const actions = page.locator(".home-hub button:visible, .home-hub summary:visible")
  const labels = await actions.allTextContents()
  expect(labels.length).toBeGreaterThanOrEqual(5)
  // Icon-only close controls have a real accessible name, not visible text.
  for (const action of await actions.all()) await expect(action).toHaveAccessibleName(/\S/u)
  const firstSize = await first.evaluate(el => parseFloat(getComputedStyle(el).fontSize))
  await page.evaluate(() => {
    const nodes = [...document.querySelectorAll<HTMLElement>(".home-hub, .home-hub *")].filter(el => el instanceof HTMLElement)
    const sizes = nodes.map(el => parseFloat(getComputedStyle(el).fontSize))
    nodes.forEach((el, index) => el.style.setProperty("font-size", `${sizes[index]! * 2}px`, "important"))
  })
  expect(await first.evaluate(el => parseFloat(getComputedStyle(el).fontSize))).toBe(firstSize * 2)
  expect(await actions.allTextContents()).toEqual(labels)
  expect(await region.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true)
  await tabToMemo()
  expect(await second.evaluate(el => el.matches(":focus-visible"))).toBe(true)
  expect(await second.evaluate(el => parseFloat(getComputedStyle(el).outlineWidth))).toBeGreaterThan(0)
  // At 200% text, vertical scrolling is allowed; every action remains readable.
  for (const action of await actions.all()) {
    await action.evaluate(el => el.scrollIntoView({ block: "center", inline: "nearest", behavior: "instant" }))
    await expect(action).toBeInViewport({ ratio: 1 })
    const geometry = await action.evaluate(el => {
      const box = el.getBoundingClientRect()
      const range = document.createRange()
      range.selectNodeContents(el)
      const rects = [...range.getClientRects()].filter(rect => rect.width > 0 && rect.height > 0)
      return { width: box.width, height: box.height, fits: el.scrollWidth <= el.clientWidth && el.scrollHeight <= el.clientHeight,
        rects: rects.map(rect => ({ left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom })), viewportHeight: innerHeight, viewportWidth: innerWidth }
    })
    expect(geometry.width).toBeGreaterThanOrEqual(44)
    expect(geometry.height).toBeGreaterThanOrEqual(44)
    expect(geometry.fits).toBe(true)
    expect(geometry.rects.length).toBeGreaterThan(0)
    for (const rect of geometry.rects) {
      expect(rect.left).toBeGreaterThanOrEqual(0)
      expect(rect.right).toBeLessThanOrEqual(geometry.viewportWidth)
      expect(rect.top).toBeGreaterThanOrEqual(0)
      expect(rect.bottom).toBeLessThanOrEqual(geometry.viewportHeight)
    }
  }
  await second.scrollIntoViewIfNeeded()
  await page.screenshot({ path: testInfo.outputPath("home-gutter-320-double-text.png"), animations: "disabled" })
})

test("기록이 하나 생기면 꾸미기 진입 뒤 포인트 보관함을 확인할 수 있다", async ({ page }, testInfo) => {
  limitsFor(testInfo.project.name)
  await page.addInitScript(() => {
    const day = new Date()
    const date = [
      day.getFullYear(),
      String(day.getMonth() + 1).padStart(2, "0"),
      String(day.getDate()).padStart(2, "0"),
    ].join("-")
    window.localStorage.setItem("trainoracle.journal.v1", JSON.stringify([{
      id: "home-strip-1",
      kind: "post-session",
      date,
      savedAt: `${date}T09:00:00.000Z`,
      syncState: "local",
      system: "base",
      title: "strip",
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
  })
  await page.goto("/?app=1")

  await expect(page.getByRole("navigation", { name: "홈 바로가기" })).toBeVisible()
  await page.getByRole("button", { name: "일지 꾸미기" }).click()
  const editor = page.getByRole("dialog", { name: "일지 꾸미기", exact: true })
  await expect(editor).toBeVisible()
  await editor.getByRole("button", { name: "꾸미기 재료 도구" }).click()
  await editor.getByText("포인트와 활동 보상", { exact: true }).click()
  const strip = editor.getByLabel("기록 습관")
  await expect(strip.getByText("남긴 기록 1건", { exact: true })).toBeVisible()
  await expect(strip.getByLabel("식물 상태: 새싹이 자라고 있어요")).toBeVisible()
  await expect(strip.getByText("기록한 날", { exact: true })).toBeVisible()
  await expect(strip.getByText("1일", { exact: true })).toBeVisible()
  await expect(editor.getByText("베타 포인트 · 사용 가능 4P", { exact: true })).toBeVisible()
  await expect(editor.getByRole("button", { name: "일지", exact: true })).toHaveAttribute("aria-pressed", "true")
})

test("훈련 후 일지가 빈 상태에서 길지 않다", async ({ page }, testInfo) => {
  const { before, limit } = limitsFor(testInfo.project.name)
  await openEntry(page, /자세히 기록.*운동별로 자세히/u)
  const height = await scrollHeightPx(page)
  console.log(`[SCROLL] ${testInfo.project.name} post-empty before=${before.post} after=${height} limit=${limit.post}`)
  expect(height).toBeLessThanOrEqual(limit.post)
  // 줄었다는 것 자체도 잠근다. 상한만 두면 원래도 통과하는 값이 섞인다.
  expect(height).toBeLessThan(before.post)
  await page.getByRole("button", { name: "지금 입력 확인", exact: true }).click()
  await page.getByRole("button", { name: "실제로 한 운동 수정", exact: true }).click()
  const exerciseToggle = page.getByRole("button", { name: "운동 내용 추가·수정", exact: true })
  await expect(exerciseToggle).toHaveAttribute("aria-expanded", "false")
  await exerciseToggle.click()
  await page.getByRole("button", { name: "운동 추가", exact: true }).click()
  await page.getByRole("textbox", { name: "운동 이름", exact: true }).fill("합성 반복 훈련")
  await exerciseToggle.click()
  await expect(page.getByRole("textbox", { name: "운동 이름", exact: true })).toBeHidden()
  await exerciseToggle.click()
  await expect(page.getByRole("textbox", { name: "운동 이름", exact: true })).toHaveValue("합성 반복 훈련")
})

test("컨디션·메모가 빈 상태에서 길지 않다", async ({ page }, testInfo) => {
  const { before, limit } = limitsFor(testInfo.project.name)
  await openEntry(page, /컨디션·메모/u)
  const height = await scrollHeightPx(page)
  console.log(`[SCROLL] ${testInfo.project.name} evening-empty before=${before.evening} after=${height} limit=${limit.evening}`)
  expect(height).toBeLessThanOrEqual(limit.evening)
  expect(height).toBeLessThan(before.evening)
})

test("RPE 를 채우고 다음으로 넘어가면 화면이 더 짧아진다", async ({ page }, testInfo) => {
  limitsFor(testInfo.project.name)
  await openEntry(page, /자세히 기록.*운동별로 자세히/u)
  await page.getByRole("button", { name: "지금 입력 확인", exact: true }).click()
  await page.getByRole("button", { name: "운동 강도 수정", exact: true }).click()
  const emptyHeight = await scrollHeightPx(page)
  const body = page.locator(".task-flow__body")
  const emptyContentHeight = (await body.boundingBox())!.height

  // 사람이 하는 순서대로 한다. RPE 를 고르고 다음 구획을 건드린다.
  await page.getByRole("button", { name: /^8$/u }).click()
  const afterAnswer = await scrollHeightPx(page)
  // 답을 넣은 것만으로 접히지 않는다. 방금 누른 값을 확인할 시간을 준다.
  const effort = page.getByRole("button", { name: /힘든 정도 · 1~10/u })
  await expect(effort).toHaveAttribute("aria-expanded", "true")

  await page.getByRole("button", { name: "예상 강도 7" }).click()
  await expect(effort).toHaveAttribute("aria-expanded", "false")
  await expect(effort).toContainText("8/10")
  const filledHeight = await scrollHeightPx(page)
  const filledContentHeight = (await body.boundingBox())!.height

  const limit = FILLED_LIMIT[testInfo.project.name as TouchProject]
  console.log(`[SCROLL] ${testInfo.project.name} post-filled empty=${emptyHeight} answered=${afterAnswer} filled=${filledHeight} limit=${limit}`)
  // 단계별 화면은 scrollHeight가 뷰포트보다 작아질 수 없다. 실제 내용의
  // 길이 감소와 스크롤 길이의 비증가를 함께 재고 기존 상한은 그대로 둔다.
  expect(filledContentHeight).toBeLessThan(emptyContentHeight)
  expect(filledHeight).toBeLessThanOrEqual(emptyHeight)
  expect(filledHeight).toBeLessThanOrEqual(limit)
})

test("경기 일지는 나빠지지 않는다", async ({ page }, testInfo) => {
  const { before, limit } = limitsFor(testInfo.project.name)
  await openEntry(page, /경기 기록.*경기 전후 기록·컨디션/u)
  const height = await scrollHeightPx(page)
  console.log(`[SCROLL] ${testInfo.project.name} race before=${before.race} after=${height} limit=${limit.race}`)
  // 손대지 않은 화면이다. 회귀만 막는다.
  expect(height).toBeLessThanOrEqual(limit.race)
})

test("접어도 값은 사라지지 않는다 — 객관 기록을 펼쳤다 접었다 해도 입력이 남는다", async ({ page }, testInfo) => {
  limitsFor(testInfo.project.name)
  await openEntry(page, /자세히 기록.*운동별로 자세히/u)
  await page.getByRole("button", { name: "지금 입력 확인", exact: true }).click()
  await page.getByRole("button", { name: "운동 강도 수정", exact: true }).click()
  const section = page.getByRole("button", { name: /객관 기록 · \d+개/u })

  await section.click()
  await page.getByRole("spinbutton", { name: "반복 횟수" }).fill("6")
  await section.click()
  await expect(section).toHaveAttribute("aria-expanded", "false")
  await section.click()
  // 접기는 보기 방식일 뿐이다. 값을 지우지 않는다.
  await expect(page.getByRole("spinbutton", { name: "반복 횟수" })).toHaveValue("6")
})

test("몸 상태는 부위 그룹과 좌우 선택으로 열고 닫아도 입력이 남는다", async ({ page }, testInfo) => {
  limitsFor(testInfo.project.name)
  await openEveningStage(page, "몸 상태")
  const picker = page.getByRole("group", { name: "몸 부위 선택" })
  for (const name of ["무릎", "종아리", "허벅지 뒤", "발", "정강이", "허리"]) {
    await expect(picker.getByRole("button", { name, exact: true })).toBeVisible()
  }
  await picker.getByRole("button", { name: "무릎", exact: true }).click()
  await page.getByRole("button", { name: "오른 무릎", exact: true }).click()
  await page.getByRole("button", { name: "오른 무릎 통증 1단계", exact: true }).click()
  await page.getByRole("button", { name: "입력 완료", exact: true }).click()
  await expect(page.getByRole("dialog")).toHaveCount(0)
  await expect(page.getByRole("button", { name: "오른 무릎, 통증 1/5", exact: true })).toBeVisible()
})

test("사람이 닫은 몸 상태 창은 다시 열리지 않고 선택과 복귀를 보존한다", async ({ page }, testInfo) => {
  limitsFor(testInfo.project.name)
  await openEveningStage(page, "몸 상태")
  const opener = page.getByRole("group", { name: "몸 부위 선택" }).getByRole("button", { name: "무릎", exact: true })
  await opener.click()
  await page.getByRole("button", { name: "오른 무릎", exact: true }).click()
  await page.getByRole("button", { name: "오른 무릎 통증 1단계", exact: true }).click()
  await page.getByRole("button", { name: "입력 완료", exact: true }).click()
  const selected = page.getByRole("button", { name: "오른 무릎, 통증 1/5", exact: true })
  await selected.click()
  await expect(page.getByRole("button", { name: "오른 무릎 통증 1단계", exact: true })).toHaveAttribute("aria-pressed", "true")
  await page.getByRole("button", { name: "몸 상태 입력 닫기", exact: true }).click()
  await expect(page.getByRole("dialog")).toHaveCount(0)
  await expect(selected).toBeFocused()
  await page.getByRole("button", { name: "입력 확인", exact: true }).click()
  await expect(page.getByRole("dialog")).toHaveCount(0)
  await expect(page.getByRole("button", { name: "몸 상태 수정", exact: true })).toBeVisible()
})
