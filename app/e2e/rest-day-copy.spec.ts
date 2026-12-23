import { expect, test } from "@playwright/test"

test.use({ timezoneId: "Asia/Seoul" })
test("offers a rest-day path without requiring another workout entry", async ({ page }) => {
  // Exercise the KST/UTC date boundary instead of depending on the runner's wall clock.
  await page.clock.setFixedTime(new Date("2026-09-08T15:30:00.000Z"))
  await page.addInitScript(() => {
    const now = new Date()
    const date = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`
    window.localStorage.setItem("trainoracle.journal.v1", JSON.stringify([{
      id: "legacy-rest-copy",
      kind: "post-session",
      date,
      savedAt: now.toISOString(),
      syncState: "local",
      system: "easy",
      title: "legacy entry",
      distanceKm: "5",
      durationMin: "30",
      avgPace: "6:00",
      rpe: 3,
      memo: "",
    }]))
  })
  await page.goto("/?app=1")

  await expect(page.getByRole("button", { name: "남긴 기록 1개", exact: true })).toBeVisible()
  await expect(page.getByRole("button", { name: "운동 내용도 기록하기", exact: true })).toBeVisible()
  await expect(page.getByRole("button", { name: "컨디션·메모 기록하기" })).toHaveCount(0)
  await expect(page.getByText(/일만 더 쓰면/u)).toHaveCount(0)

  // 추가 기록은 완료 상태를 깨지 않고 보조 동작으로만 열 수 있다.
  await page.getByRole("navigation", { name: "주 탭" }).getByRole("button", { name: "기록하기", exact: true }).click()
  await page.getByRole("button", { name: /컨디션 메모.*수면, 몸 상태, 기분이나 메모/u }).click()
  await expect(page.getByRole("heading", { name: "무엇을 남길까요?" })).toBeVisible()
  await page.getByRole("button", { name: "수면", exact: true }).click()
  await expect(page.getByRole("heading", { name: "어젯밤 수면" })).toBeVisible()

  // The first Back returns to the form's question hub; the second leaves it.
  await expect(page.getByRole("navigation", { name: "주 탭" })).toHaveCount(0)
  await page.getByRole("button", { name: "← 뒤로", exact: true }).click()
  await expect(page.getByRole("heading", { name: "무엇을 남길까요?" })).toBeVisible()
  await page.getByRole("button", { name: "← 뒤로", exact: true }).click()
  await expect(page.getByRole("button", { name: /컨디션 메모.*수면, 몸 상태, 기분이나 메모/u })).toBeVisible()
  await expect(page.getByRole("heading", { name: "무엇을 기록할까요?", exact: true })).toBeVisible()
  await expect(page.locator(".app-tab-bar")).toHaveCount(0)
  await page.getByRole("button", { name: "← 뒤로", exact: true }).click()
  await expect(page.getByRole("button", { name: "남긴 기록 1개", exact: true })).toBeVisible()

  await page.getByRole("navigation", { name: "주 탭" }).getByRole("button", { name: "오라클" }).click()
  const distance = page.getByRole("region", { name: "기간별 훈련 리포트" })
  const detailMenu = page.getByRole("group", { name: "훈련 분석 자세히 보기" })
  await detailMenu.getByRole("button", { name: "훈련량", exact: true }).click()
  await expect(distance.getByRole("heading", { name: "이 기간에는 거리 값이 없어요", exact: true })).toBeVisible()
  await expect(distance.getByRole("status").filter({ hasText: /집계 제외 · 거리 1건/u })).toBeVisible()
  await detailMenu.getByRole("button", { name: "훈련 요약", exact: true }).click()
  await expect(distance).toContainText("저장한 일지는 있어요. 분석에 쓸 수 있는 값은 기록마다 달라요.")
  await expect(distance.getByRole("img")).toHaveCount(0)
  await expect(page.getByText(/준비가 됐|부상 위험|좋아졌|나빠졌/u)).toHaveCount(0)
})
