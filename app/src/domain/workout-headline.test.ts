import { describe, expect, it } from "vitest"
import { workoutHeadline } from "./workout-headline"

describe("workoutHeadline", () => {
  it.each([
    ["45분 · 힘든 정도 3–4/10", "45분", ["힘든 정도 3–4/10"]],
    ["전체 45–60분 · 힘든 정도 3–4/10", "전체 45–60분", ["힘든 정도 3–4/10"]],
    ["6 × (2분 · 빠른 구간은 고르게 · 힘든 정도 6–7/10 → 종료 뒤 60초 조깅)", "6 × 2분", ["빠른 구간은 고르게", "힘든 정도 6–7/10", "종료 뒤 60초 조깅"]],
    ["5 × 1km · 252초/1km · 5K 경기 평균 페이스 · 반복 사이 2분 조깅", "5 × 1km", ["252초/1km", "5K 경기 평균 페이스", "반복 사이 2분 조깅"]],
    ["3 세트 × (6 × 400m) · 72초/400m", "3 세트 × (6 × 400m)", ["72초/400m"]],
  ])("leads with the one amount of %s", (notation, amount, facts) => {
    expect(workoutHeadline(notation)).toEqual({ amount, facts })
  })
  it.each([
    "22분 · 힘든 정도 3–4/10 → 종료 뒤 2분 걷기 → 23분 · 힘든 정도 3–4/10",
    "20분 · 힘든 정도 3/10 → 15분 · 힘든 정도 4/10",
    "2 세트 × (3 × (200m · 400m 경기 평균 페이스) → 종료 뒤 3분 걷기)",
    "훈련 내용 확인 필요",
  ])("never promotes one part of %s over the others", notation => {
    const { amount, facts } = workoutHeadline(notation)
    expect(amount).toBeNull()
    expect(facts.join(" → ")).toBe(notation)
  })
})
