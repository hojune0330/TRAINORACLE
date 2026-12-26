import { cleanup, fireEvent, render, screen, within } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { LongRunOption } from "../../domain/catalog-condition-review"
import type { RecentTraining } from "../../domain/recent-training"
import { PlanLoadChoice } from "./PlanLoadChoice"

beforeEach(() => { vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(new Date("2027-01-04T03:00:00Z")) })
afterEach(() => { cleanup(); vi.useRealTimers() })
const press = (name: string | RegExp) => fireEvent.click(screen.getByRole("button", { name }))
const proven: RecentTraining = { weeklyKm: 40, hardDays: 3, months: 3, answeredOn: "2027-01-04" }
const offer = (day: number) => ({ day, slot: "AM", seconds: 3600, candidateKind: "BALANCED", pairId: "pair", catalogId: "X-BASE-03", catalogFingerprint: "f" }) as unknown as LongRunOption

describe("PlanLoadChoice", () => {
  it("asks three short questions only when a third hard day is wanted", () => {
    const onChange = vi.fn()
    render(<PlanLoadChoice startDate="2027-01-04" disabled={false} mains={{ count: 2, onChange }} />)
    expect(screen.queryByText("최근 석 달은 어땠나요?")).toBeNull()
    press("3번")
    expect(onChange).not.toHaveBeenCalled()
    expect((screen.getByRole("button", { name: "확인" }) as HTMLButtonElement).disabled).toBe(true)
    press("40~59"); press("3번 이상"); press("석 달 이상"); press("확인")
    expect(onChange).toHaveBeenCalledExactlyOnceWith({ thirdMainDay: true, recentTraining: proven })
    expect(document.activeElement).toBe(screen.getByRole("region", { name: "훈련량 고르기" }))
  })

  it("keeps two and says why when the last three months were lighter", () => {
    const onChange = vi.fn()
    render(<PlanLoadChoice startDate="2027-01-04" disabled={false} mains={{ count: 2, onChange }} />)
    press("3번"); press("40 미만"); press("3번 이상"); press("반년 이상"); press("확인")
    expect(onChange).toHaveBeenCalledWith({ thirdMainDay: false, recentTraining: { ...proven, weeklyKm: 0, months: 6 } })
    expect(screen.getByRole("status").textContent).toContain("아직은 2번이 알맞아요")
  })

  it("does not ask again while the answer is fresh, and asks when it is old", () => {
    const onChange = vi.fn()
    const { rerender } = render(<PlanLoadChoice startDate="2027-01-13" disabled={false} mains={{ count: 2, answers: proven, onChange }} />)
    press("3번")
    expect(onChange).toHaveBeenCalledExactlyOnceWith({ thirdMainDay: true, recentTraining: proven })
    rerender(<PlanLoadChoice startDate="2027-06-01" disabled={false} mains={{ count: 2, answers: proven, decision: "ASK_AGAIN", onChange }} />)
    press("3번")
    expect(onChange).toHaveBeenCalledOnce()
    expect(screen.getByText("최근 석 달은 어땠나요?")).toBeTruthy()
  })

  it("explains a lighter plan and does not let it be overridden", () => {
    render(<PlanLoadChoice startDate="2027-01-22" disabled={false} mains={{ count: 2, answers: proven, decision: "LIGHTER", onChange: vi.fn() }} />)
    expect(screen.getByRole("status").textContent).toContain("이번엔 2번으로 쉬어 가요")
    expect((screen.getByRole("button", { name: "3번" }) as HTMLButtonElement).disabled).toBe(true)
  })

  it("lets the runner end the wish for three during a lighter plan", () => {
    const onChange = vi.fn()
    render(<PlanLoadChoice startDate="2027-01-22" disabled={false} mains={{ count: 2, answers: proven, decision: "LIGHTER", onChange }} />)
    press("2번")
    expect(onChange).toHaveBeenCalledExactlyOnceWith({ thirdMainDay: false, recentTraining: proven })
  })

  it("adds a long run only after the runner says they have done one", () => {
    const onAdd = vi.fn(), late = offer(5)
    render(<PlanLoadChoice startDate="2027-01-04" disabled={false} longRun={{ options: [late, offer(4)], onAdd }} />)
    const row = within(screen.getByRole("group", { name: "롱런" }))
    expect(row.getAllByRole("button").map(b => b.textContent)).toEqual(["없음", "7일 목", "8일 금"])
    press("8일 금")
    expect(onAdd).not.toHaveBeenCalled()
    press("아직이에요")
    expect(screen.queryByRole("group", { name: "롱런 확인" })).toBeNull()
    press("8일 금"); press("네, 넣을게요")
    expect(onAdd).toHaveBeenCalledExactlyOnceWith(late)
  })

  it("takes the long run out again", () => {
    const onRemove = vi.fn()
    render(<PlanLoadChoice startDate="2027-01-04" disabled={false} longRun={{ day: 5, options: [], onAdd: vi.fn(), onRemove }} />)
    expect(screen.getByRole("button", { name: "8일 금" }).getAttribute("aria-pressed")).toBe("true")
    press("없음")
    expect(onRemove).toHaveBeenCalledOnce()
  })
})
