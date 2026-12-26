import { cleanup, render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, expect, it, vi } from "vitest"
import type { AthleteRecord } from "../../domain/athlete-records"
import { RecordQuestion } from "./RecordQuestion"

afterEach(cleanup)

const record = {
  schemaVersion: 1, id: "synthetic", purpose: "RECENT_RESULT", eventDistanceM: 800, performanceSeconds: 121.5,
  achievedOn: "2026-12-20", seasonId: null, enteredBy: "ATHLETE", verificationState: "SELF_REPORTED",
  sourceRef: "athlete-record:synthetic", savedAt: "2026-12-20T12:00:00Z",
} as AthleteRecord

it("shows the record with its date and runs only the answer that was pressed", async () => {
  const yes = vi.fn(), other = vi.fn(), user = userEvent.setup()
  render(<RecordQuestion record={record} answers={[{ label: "이 기록이 맞아요", onClick: yes }, { label: "다른 기록", onClick: other }]} />)
  const question = screen.getByRole("region", { name: "기준 기록 확인" })
  expect(question).toHaveTextContent("800m 2분 1.5초")
  expect(question).toHaveTextContent("2026년 12월 20일 최근 경기")
  await user.click(screen.getByRole("button", { name: "다른 기록" }))
  expect(other).toHaveBeenCalledOnce()
  expect(yes).not.toHaveBeenCalled()
  await user.click(screen.getByRole("button", { name: "이 기록이 맞아요" }))
  expect(yes).toHaveBeenCalledOnce()
})

it("never calls a goal the runner's current ability", () => {
  render(<RecordQuestion record={{ ...record, purpose: "RACE_GOAL", achievedOn: null } as AthleteRecord} answers={[]} />)
  expect(screen.getByRole("region", { name: "기준 기록 확인" })).toHaveTextContent("목표 기록이에요. 지금 실력은 아니에요.")
})
