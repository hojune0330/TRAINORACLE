import { cleanup, render, screen, within } from "@testing-library/react"
import { afterEach, expect, it, vi } from "vitest"
import { buildTrainingHomeViewModel, type HomePlan } from "../../domain/home-view-model"
import type { HomeWeek } from "../../domain/home-board"
import { CycleBars, WeekBoard, WorkoutHeadline } from "./HomeBoard"
import { TrainingHome } from "./TrainingHome"

afterEach(cleanup)
const TODAY = "2026-12-25"
const week = (totalKm: number | null, sessions: number, leftOut = 0): HomeWeek => ({ totalKm, sessions, leftOut,
  days: ["21", "22", "23", "24", "25", "26", "27"].map((day, index) => ({ date: `2026-12-${day}`, km: index === 1 ? totalKm : null, performed: index === 1 && sessions > 0 })) })

it("leads this week with a distance, a count or an honest blank, never with zero", () => {
  const view = render(<WeekBoard week={week(19.5, 3, 1)} today={TODAY} />)
  expect(screen.getByText("19.5km")).toBeVisible()
  expect(screen.getByText("훈련 3회")).toBeVisible()
  expect(screen.getByText("거리 합계에서 1회 제외")).toBeVisible()
  view.rerender(<WeekBoard week={week(null, 2)} today={TODAY} />)
  expect(screen.getByText("2회")).toBeVisible()
  expect(screen.getByRole("img", { name: /화요일 거리 없는 훈련, 수요일 기록 없음/ })).toBeVisible()
  view.rerender(<WeekBoard week={week(null, 0)} today={TODAY} />)
  expect(screen.getByText("기록 없음")).toBeVisible()
  expect(screen.queryByText(/^0/)).toBeNull()
  view.rerender(<WeekBoard week={null} today={TODAY} />)
  expect(screen.queryByText("이번 주")).toBeNull()
})

it("tells the cycle in words and marks a day only when all its sessions have a record", () => {
  render(<CycleBars today="2026-12-26" recorded={key => key === "1:AM" || key === "3:AM"} days={[
    { date: TODAY, work: [{ key: "1:AM", tone: "main" }, { key: "1:PM", tone: "base" }] },
    { date: "2026-12-26", work: [] },
    { date: "2026-12-27", work: [{ key: "3:AM", tone: "recovery" }] },
  ]} />)
  const bars = screen.getByRole("img", { name: "훈련 주기 3일. 12월 25일 주요 기록함 기본, 12월 26일 오늘 휴식, 12월 27일 회복 기록함" })
  const days = [...bars.children]
  expect(days.map(day => day.querySelectorAll("i").length)).toEqual([2, 0, 1])
  expect(days.map(day => day.querySelector("svg") !== null)).toEqual([false, false, true])
  expect(days.map(day => day.hasAttribute("data-current"))).toEqual([false, true, false])
})

it("keeps every part of a prescription that has no single amount", () => {
  render(<WorkoutHeadline name="중간에 걷는 조깅" notation="22분 · 힘든 정도 3–4/10 → 종료 뒤 2분 걷기 → 23분 · 힘든 정도 3–4/10" />)
  expect(within(screen.getByRole("list")).getAllByRole("listitem").map(item => item.textContent))
    .toEqual(["22분 · 힘든 정도 3–4/10", "종료 뒤 2분 걷기", "23분 · 힘든 정도 3–4/10"])
  expect(document.querySelector(".home-board__amount")).toBeNull()
})

it("keeps one filled button and names each session on a day with two", () => {
  const easy = (slot: "AM" | "PM") => ({ day: 1, slot, role: "EASY", plannedEnergyIntent: "BASE_INTENT",
    prescription: { kind: "RPE_TIME_RANGE", rpe: { minimum: 3, maximum: 4 }, durationMinutes: { minimum: 30, maximum: 40 } } })
  const plan = { intake: { startDate: TODAY }, activePlan: { sessions: [easy("AM"), easy("PM")] } } as unknown as HomePlan
  const record = (day: string) => ({ label: "수행 기록 있음", facts: null, performed: true, date: day })
  const home = (keys: string[]) => <TrainingHome model={buildTrainingHomeViewModel([], [], plan, TODAY)} sessionRecords={new Map(keys.map(key => [key, record(TODAY)]))}
    onWriteLog={vi.fn()} onOpenTrainingSession={vi.fn()} onWriteTrainingSession={vi.fn()} onOpenSessionRecord={vi.fn()} />
  const filled = () => [...document.querySelectorAll("[data-primary]")].map(button => button.textContent)
  const { rerender } = render(home([]))
  expect(filled()).toEqual(["오전 훈련 기록하기"])
  expect(screen.getByRole("button", { name: `${TODAY} 오후 훈련 상세` })).toHaveTextContent("오후 상세")
  rerender(home(["1:AM"]))
  expect(filled()).toEqual(["오후 훈련 기록하기"])
  expect(screen.getByRole("button", { name: "오전 훈련 기록 보기" })).toHaveTextContent("오전 기록 보기")
  rerender(home(["1:AM", "1:PM"]))
  expect(filled()).toEqual([])
  expect(screen.getByRole("button", { name: "운동 내용도 기록하기" })).toHaveTextContent("다른 운동 기록")
})
