import { initializeCanonicalJournalFixture } from "../../test/canonical-journal-fixture"
import React from "react"
import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import { beforeEach, afterEach, expect, it, vi } from "vitest"
import { generatePlanFromDraft } from "../../domain/plan-beta-flow"
import { draftFor, RUNTIME_CASES } from "../../domain/prescription-quality-matrix.test-fixtures"
import { listDetailedSessionTargets } from "../../domain/plan-session-target"
import { CandidateSection } from "./CandidateSection"

beforeEach(async () => {
  await initializeCanonicalJournalFixture()
})

afterEach(cleanup)

it("keeps time choices compact and reveals the real schedule on request", () => {
  const result = generatePlanFromDraft(draftFor(RUNTIME_CASES[3]!), "NO_KNOWN_RISK")
  if (result.kind !== "generated") throw Error("Expected candidate fixture")
  const props = { candidate: result.generated.candidates[0], startDate: "2026-09-07", canSelect: true,
    onToggleSchedule: vi.fn(), onSelect: vi.fn() }
  const view = render(<CandidateSection {...props} expanded={false} />)
  const candidate = result.generated.candidates[0]
  const days = Math.ceil(candidate.frame.projectionLengthDays ?? candidate.frame.lengthDays)
  const flow = screen.getByLabelText(`${days}일 훈련 일정`)
  const explanation = screen.getByText("계획안 A 세부 정보").closest("details")!
  expect(flow).not.toBeVisible()
  expect(flow.compareDocumentPosition(explanation) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  expect(explanation.open).toBe(false)
  expect(explanation.querySelector(".plan-session-legend")).toHaveTextContent("훈련 목표")
  expect(explanation.textContent?.match(/훈련 목표/gu)).toHaveLength(1)
  expect(explanation).not.toHaveTextContent("5000m · 5km")
  expect(screen.getByRole("button", { name: "계획안 A 일정 펼치기" })).toHaveAttribute("aria-expanded", "false")
  fireEvent.click(screen.getByRole("button", { name: "계획안 A 일정 펼치기" }))
  expect(props.onToggleSchedule).toHaveBeenCalledOnce()
  view.rerender(<CandidateSection {...props} expanded />)
  expect(flow).toBeVisible()
  // One short row per day, rest days too, and no role codes.
  expect(flow.querySelectorAll("li")).toHaveLength(days)
  expect(flow.textContent).not.toMatch(/BASE|OFF|MAIN|RPE/u)
  expect(screen.getByRole("button", { name: "계획안 A 일정 접기" })).toHaveAttribute("aria-expanded", "true")
})

it("only offers adjustment through an explicit available action and respects pending selection", () => {
  const result = generatePlanFromDraft(draftFor(RUNTIME_CASES[3]!), "NO_KNOWN_RISK")
  if (result.kind !== "generated") throw Error("Expected candidate fixture")
  const props = { candidate: result.generated.candidates[0], startDate: "2026-09-07",
    canSelect: true, expanded: false, onToggleSchedule: vi.fn(), onSelect: vi.fn() }
  const view = render(<CandidateSection {...props} />)
  expect(screen.queryByRole("button", { name: "훈련 구성 조정하기" })).toBeNull()
  const adjust = vi.fn()
  view.rerender(<CandidateSection {...props} onAdjust={adjust} />)
  fireEvent.click(screen.getByRole("button", { name: "훈련 구성 조정하기" }))
  expect(adjust).toHaveBeenCalledOnce()
  expect(props.onSelect).not.toHaveBeenCalled()
  view.rerender(<CandidateSection {...props} onAdjust={adjust} canSelect={false} />)
  expect(screen.getByRole("button", { name: "훈련 구성 조정하기" })).toBeDisabled()
})

it("uses an explicit apply/cancel transaction on the exact schedule slot", () => {
  const result = generatePlanFromDraft(draftFor(RUNTIME_CASES[3]!), "NO_KNOWN_RISK")
  if (result.kind !== "generated") throw new Error("Expected candidate fixture")
  const targets = listDetailedSessionTargets(result.generated)
  expect(targets.length).toBeGreaterThan(1)
  const candidate = result.generated.candidates[0]
  const before = JSON.stringify(candidate)
  const onChange = vi.fn()
  const props = { candidate, startDate: "2026-09-06", canSelect: true, expanded: true,
    onToggleSchedule: vi.fn(), onSelect: vi.fn(), detailedTargets: targets,
    onChangeSessionTarget: onChange }
  const view = render(<CandidateSection {...props} />)
  const choose = () => fireEvent.click(screen.getAllByRole("button", { name: "이 훈련을 개인 페이스로 받기" }).at(-1)!)
  const acceptPlan = screen.getByRole("button", { name: "계획 A로 시작" })
  expect(acceptPlan).toBeEnabled()
  choose()
  expect(acceptPlan).toBeDisabled()
  expect(onChange).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole("button", { name: "변경 취소" }))
  expect(acceptPlan).toBeEnabled()
  expect(JSON.stringify(candidate)).toBe(before)
  choose()
  fireEvent.click(screen.getByRole("button", { name: "이 날짜에 적용" }))
  expect(onChange).toHaveBeenCalledExactlyOnceWith(targets.at(-1))
  expect(JSON.stringify(candidate)).toBe(before)
  choose()
  view.rerender(<CandidateSection {...props} startDate="2026-09-07" />)
  expect(screen.queryByRole("button", { name: "이 날짜에 적용" })).not.toBeInTheDocument()
})
