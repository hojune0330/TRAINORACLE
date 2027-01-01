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

  describe("with a recorded long run", () => {
    const of = (minutes: number, day = 5) => ({ ...offer(day), seconds: minutes * 60, catalogId: minutes === 60 ? "X-BASE-03" : `X-BASE-03-${minutes}` }) as LongRunOption
    const recent = { km: 14, minutes: 82 }

    it("starts from the length already run, and the longer step is a separate tap", () => {
      const onAdd = vi.fn()
      render(<PlanLoadChoice startDate="2027-01-04" disabled={false}
        longRun={{ options: [of(90), of(60), of(80)], recent, limitKm: 15.4, onAdd }} />)
      press("8일 금")
      const sizes = within(screen.getByRole("group", { name: "롱런 시간" }))
      expect(sizes.getAllByRole("button").map(b => [b.textContent, b.getAttribute("aria-pressed")]))
        .toEqual([["60분", "false"], ["80분", "true"], ["90분", "false"]])
      expect(screen.getByText("최근 한 달 가장 긴 달리기는 14km, 82분이에요.")).toBeTruthy()
      expect(screen.getByText("빨리 가게 되더라도 15.4km까지만 달려요.")).toBeTruthy()
      press("90분")
      expect(screen.getByText(/90분은 최근보다 조금 더 길어요/)).toBeTruthy()
      expect(onAdd).not.toHaveBeenCalled()
      press("네, 넣을게요")
      expect(onAdd).toHaveBeenCalledExactlyOnceWith(of(90))
    })

    it("still asks when the journal only holds shorter runs", () => {
      render(<PlanLoadChoice startDate="2027-01-04" disabled={false} longRun={{ options: [of(60)], recent: { km: 7, minutes: 42 }, limitKm: 7.7, onAdd: vi.fn() }} />)
      press("8일 금")
      expect(screen.queryByRole("group", { name: "롱런 시간" })).toBeNull()
      expect(screen.getByText(/최근에도 이만큼 달려 봤나요/)).toBeTruthy()
      expect(screen.queryByText(/까지만 달려요/)).toBeNull()
    })

    it("changes the length of a long run that is already in the plan", () => {
      const onAdd = vi.fn()
      render(<PlanLoadChoice startDate="2027-01-04" disabled={false} longRun={{ day: 5, seconds: 4800, options: [of(60), of(80)], recent, onAdd, onRemove: vi.fn() }} />)
      press("롱런 시간 바꾸기")
      expect(screen.getByRole("button", { name: "80분" }).getAttribute("aria-pressed")).toBe("true")
      press("60분"); press("네, 넣을게요")
      expect(onAdd).toHaveBeenCalledExactlyOnceWith(of(60))
    })
  })
})
