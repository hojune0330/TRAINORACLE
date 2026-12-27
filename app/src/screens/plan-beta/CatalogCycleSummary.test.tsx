import { cleanup, render, screen } from "@testing-library/react"
import { afterEach, describe, expect, it } from "vitest"
import type { CatalogCycleSuccessorSummary } from "../../domain/catalog-cycle-successor"
import { CatalogCycleSummary } from "./CatalogCycleSummary"

const summary: CatalogCycleSuccessorSummary = {
  status: "APPLIED", reason: "DETAILED_MAIN_SUCCESSOR", headline: "이전 기록을 반영한 새 계획안이에요.",
  responseStatus: "COMPLETE_RESPONSE", appliedCount: 1, maintainedCount: 0, reducedCount: 1, reviewCount: 0,
  requiresEnvironmentConfirmation: false, futureEnvironmentVerified: false,
  rows: [{ status: "REDUCED", reason: "REPEATED_ABOVE_REVIEWED_LOWER", explanation: "검토된 낮은 구성으로 제안해요.",
    purpose: "LT_INTENT", ordinal: 1, source: { day: 1, slot: "AM", catalogId: "P-LT-B" },
    target: { day: 2, slot: "PM", catalogId: "P-LT-B-480" }, sourceActualRpe: 9, sourceComparison: "ABOVE_RANGE",
    comparisons: [], repeatedAboveCount: 2, environmentRequirements: [], applied: true,
    sourceNotation: "2 × 10min @ RPE 6–7 · r60s Jog", targetNotation: "2 × 8min @ RPE 6–7 · r60s Jog" }],
}
const row = summary.rows[0]!
const decision = { scope: "MAIN_RESPONSE_V1", action: "KEEP", reason: "REPEATED_ABOVE",
  observation: "템포 훈련, 이틀 모두 10점으로 목표보다 힘들었어요.", next: "양은 그대로예요. 다음 본운동은 목표 힘든 정도에 맞춰 조금 천천히 시작해요." } as const

afterEach(cleanup)

describe("next-cycle explanation", () => {
  it("shows both sides once when the work really changed, without another fold", () => {
    const twice = { ...summary, rows: [row, { ...row, ordinal: 2, target: { ...row.target, day: 8 } }] }
    const { container } = render(<CatalogCycleSummary summary={twice} startDate="2026-10-01" />)
    expect(container.querySelector("details")).toBeNull()
    expect(screen.getAllByText("2 × 10min @ RPE 6–7 · r60s Jog")).toHaveLength(1)
    expect(screen.getAllByText("2 × 8min @ RPE 6–7 · r60s Jog")).toHaveLength(1)
  })

  it("says a verified change in plain words", () => {
    const before = { repetitions: 2, workSeconds: 1200, minRpe: 6, minWorkSeconds: 1200, fixedRepSeconds: 600, totalSeconds: 3020, maxRpe: 7, distanceM: null }
    render(<CatalogCycleSummary startDate="2026-10-01" summary={{ ...summary, decision: { ...decision, action: "REDUCE",
      before, proposed: { ...before, workSeconds: 960, minWorkSeconds: 960, fixedRepSeconds: 480, totalSeconds: 2780 } } }} />)
    expect(screen.getByRole("status")).toHaveTextContent("지난 훈련이 힘들어서 본운동을 줄여요.")
    expect(screen.getByText("10분씩 2회")).toBeVisible()
    expect(screen.getByText("8분씩 2회")).toBeVisible()
    expect(document.body).not.toHaveTextContent(/RPE|·/)
  })

  it("never repeats a workout that stayed the same", () => {
    const kept = { ...summary, decision, reducedCount: 0, maintainedCount: 2,
      rows: [{ ...row, status: "MAINTAINED" as const, targetNotation: row.sourceNotation }] }
    render(<CatalogCycleSummary summary={kept} startDate="2026-10-01" />)
    expect(screen.getByRole("region", { name: "이전 수행 반영" })).toHaveTextContent(/^양은 그대로예요. 조금 천천히 시작해요.$/)
  })

  it("does not treat one result as proof", () => {
    const seen = { ...row, status: "MAINTAINED" as const, targetNotation: row.sourceNotation }
    const once = { ...summary, decision: { ...decision, reason: "IN_RANGE" }, rows: [{ ...seen, comparisons: [{} as never] }] }
    const { rerender } = render(<CatalogCycleSummary summary={once} startDate="2026-10-01" />)
    expect(screen.getByRole("status")).toHaveTextContent("기록이 한 번뿐이라 같은 양이에요.")
    rerender(<CatalogCycleSummary summary={{ ...once, rows: [{ ...seen, comparisons: [{} as never, {} as never] }] }} startDate="2026-10-01" />)
    expect(screen.getByRole("status")).toHaveTextContent("목표에 맞았어요. 이번에도 같은 양이에요.")
  })

  it("does not invent a before/after prescription when no detail was applied", () => {
    render(<CatalogCycleSummary summary={{ ...summary, rows: [{ ...row, applied: false }] }} startDate="2026-10-01" />)
    expect(screen.queryByText("이전")).not.toBeInTheDocument()
    expect(screen.queryByText("이번")).not.toBeInTheDocument()
  })

  it("keeps a question and every day that needs checking in full view", () => {
    const explanation = "연결된 일지가 없어요. 그날의 기록을 확인해 주세요."
    const review = { ...row, status: "REVIEW_REQUIRED" as const, explanation, targetNotation: row.sourceNotation }
    render(<CatalogCycleSummary startDate="2026-10-01" summary={{ ...summary, reviewCount: 2,
      decision: { ...decision, action: "CHECK", nextQuestion: "어느 기록이 실제로 한 운동인가요?", next: "이 기록은 훈련량을 정할 때 뺐어요." },
      rows: [review, { ...review, ordinal: 2, target: { ...row.target, day: 8, slot: "AM" } }] }} />)
    expect(screen.getByRole("status")).toHaveTextContent(decision.observation + " 어느 기록이 실제로 한 운동인가요?")
    expect(screen.getByText("이 기록은 훈련량을 정할 때 뺐어요.")).toBeVisible()
    expect(screen.getAllByText(explanation, { exact: false })).toHaveLength(1)
    expect(screen.getByText("10월 2일 오후, 10월 8일 오전")).toBeVisible()
  })
})
