import { cleanup, render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { ArchivedPainQuestion } from "./ArchivedPainQuestion"

const pain = vi.hoisted(() => ({ signals: [] as { id: string; date: string }[], saves: true, answers: [] as [string[], string][] }))
vi.mock("../../domain/archived-pain-review", () => ({
  unansweredArchivedPain: () => pain.signals,
  answerArchivedPain: (signals: { id: string }[], answer: string) => {
    if (!pain.saves) return false
    const ids = signals.map(s => s.id)
    pain.answers.push([ids, answer])
    pain.signals = pain.signals.filter(s => !ids.includes(s.id))
    return true
  },
}))

const onCleared = vi.fn(), onStill = vi.fn()
beforeEach(() => {
  pain.signals = [{ id: "late", date: "2027-01-16" }, { id: "early", date: "2027-01-06" }]
  pain.saves = true; pain.answers = []
  onCleared.mockReset(); onStill.mockReset()
  render(<ArchivedPainQuestion onCleared={onCleared} onStill={onStill} />)
})
afterEach(cleanup)
const press = (name: string) => userEvent.click(screen.getByRole("button", { name }))

it("지금 괜찮다는 답은 남은 표시를 한 번에 푼다", async () => {
  expect(screen.getByRole("heading", { name: "1월 16일에 통증을 표시했어요" })).toHaveFocus()
  await press("지금은 괜찮아요")
  expect(pain.answers).toEqual([[["late", "early"], "RECOVERED"]])
  expect(onCleared).toHaveBeenCalledOnce()
})

it("잘못 눌렀다는 답은 그 날짜에만 쓰고 앞선 날짜를 이어서 묻는다", async () => {
  await press("잘못 눌렀어요")
  expect(pain.answers).toEqual([[["late"], "MISTAKE"]])
  expect(onCleared).not.toHaveBeenCalled()
  expect(screen.getByRole("heading", { name: "1월 6일에 통증을 표시했어요" })).toHaveFocus()
  await press("잘못 눌렀어요")
  expect(onCleared).toHaveBeenCalledOnce()
})

it("아직 아프거나 저장하지 못하면 계획으로 넘어가지 않는다", async () => {
  await press("아직 아파요")
  expect(onStill).toHaveBeenCalledOnce()
  expect(pain.answers).toEqual([])
  pain.saves = false
  await press("지금은 괜찮아요")
  expect(screen.getByRole("alert")).toHaveTextContent("답을 저장하지 못했어요")
  expect(onCleared).not.toHaveBeenCalled()
})
