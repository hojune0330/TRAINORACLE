import { expect, type Locator, type Page } from "@playwright/test"

/** The event question an empty Home asks. The plan screen asks the same words, so this one is tied to Home. */
export function firstQuestion(page: Page): Locator {
  return page.locator(".home-hub").getByRole("group", { name: "어떤 종목을 준비하세요?", exact: true })
}

/** One old run turns the first question into the working home with its memo and shortcuts. */
export async function openHomeWithOneRun(page: Page): Promise<void> {
  await page.addInitScript(() => {
    if (localStorage.getItem("one-old-run-seeded")) return
    localStorage.clear()
    localStorage.setItem("one-old-run-seeded", "yes")
    localStorage.setItem("trainoracle.journal.v1", JSON.stringify([{
      id: "synthetic-old-run", kind: "post-session", date: "2026-07-01", savedAt: "2026-07-01T09:00:00.000Z",
      syncState: "local", system: "base", title: "합성 테스트 기록", distanceKm: "5", durationMin: "30",
      avgPace: "6:00", rpe: 4, memo: "", memoPurpose: "PRIVATE_SELF_ONLY",
    }]))
  })
  await page.goto("/?app=1&uitest=1")
  await expect(page.getByRole("region", { name: "최근 하루 기록" })).toBeVisible()
}
