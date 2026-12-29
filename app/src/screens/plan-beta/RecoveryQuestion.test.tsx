import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, expect, it, vi } from "vitest"
import type { CatalogCycleSuccessorSummary } from "../../domain/catalog-cycle-successor"
import { generatePlanFromDraft } from "../../domain/plan-beta-flow"
import { initializeCanonicalJournalFixture } from "../../test/canonical-journal-fixture"
import { PlanCandidates } from "./PlanCandidates"
import { RecoveryQuestion } from "./RecoveryQuestion"

afterEach(() => { cleanup(); vi.useRealTimers() })
const missed = { key: "asked-now", observedOn: "2027-01-11", slot: "PM" } as const

it("offers recovered and not yet as two different answers", () => {
  const onAnswer = vi.fn()
  render(<RecoveryQuestion missed={missed} notReady={false} onAnswer={onAnswer} />)
  expect(screen.getByRole("status")).toHaveTextContent("지금은 몸이 회복됐나요?1월 11일 본운동은 벅차서 못 했어요.")
  fireEvent.click(screen.getByRole("button", { name: "아직 벅차요" }))
  fireEvent.click(screen.getByRole("button", { name: "회복했어요" }))
  expect(onAnswer.mock.calls).toEqual([[false], [true]])
})

it("keeps the plan waiting after not yet, and leaves a way to answer again or move the date", () => {
  const onAnswer = vi.fn(), onReviewSchedule = vi.fn()
  render(<RecoveryQuestion missed={missed} notReady onAnswer={onAnswer} onReviewSchedule={onReviewSchedule} />)
  expect(screen.getByRole("status")).toHaveTextContent("아직 시작하지 않아요")
  fireEvent.click(screen.getByRole("button", { name: "날짜 바꾸기" }))
  fireEvent.click(screen.getByRole("button", { name: "이제 회복했어요" }))
  expect(onReviewSchedule).toHaveBeenCalledOnce()
  expect(onAnswer).toHaveBeenCalledWith(true)
})

it("starts the plan only after the athlete says the body is ready", async () => {
  localStorage.clear(); sessionStorage.clear(); await initializeCanonicalJournalFixture()
  vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(new Date("2027-01-13T03:00:00Z"))
  const result = generatePlanFromDraft({ startDate: "2027-01-13", eventGroup: "FIVE_K", eventDistanceM: 5000, competitionDivision: "OPEN",
    experienceBand: "EXPERIENCED", availableDayCount: 3, requestedFrameLength: 9, trainingFocus: "LT_INTENT",
    secondSessionMode: "SINGLE_SESSION_ONLY", trainingTimePreference: "EVENING", selectedDetailedTemplateRef: null }, "NO_KNOWN_RISK")
  if (result.kind !== "generated") throw Error(result.kind)
  const cycleSummary: CatalogCycleSuccessorSummary = { status: "MAINTAINED", reason: "DETAILED_MAIN_SUCCESSOR", headline: "", responseStatus: "COMPLETE_RESPONSE",
    appliedCount: 0, maintainedCount: 0, reducedCount: 0, reviewCount: 0, requiresEnvironmentConfirmation: false, futureEnvironmentVerified: false, rows: [], recovery: missed }
  const onSelect = vi.fn(), start = () => screen.queryByRole("button", { name: "이 일정으로 시작" })
  render(<PlanCandidates generated={result.generated} intake={result.intake} athleteEvidence={result.athleteEvidence} prescriptionBinding={result.prescriptionBinding}
    athleteRecords={[]} selectedRecordId={null} comparisonRecordId={null} recordConfirmationPending={false} startDateValue="2027-01-13" cycleSummary={cycleSummary}
    onSelectRecord={vi.fn()} onCompareRecord={vi.fn()} onConfirmRecord={vi.fn()} onChangeMethod={vi.fn()} onBack={vi.fn()} onSelect={onSelect} />)
  expect(start()).toBeNull()
  for (const other of screen.queryAllByRole("button", { name: /선택|시작/, hidden: true })) fireEvent.click(other)
  expect(onSelect).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole("button", { name: "아직 벅차요" }))
  expect(start()).toBeNull()
  fireEvent.click(screen.getByRole("button", { name: "이제 회복했어요" }))
  expect(screen.queryByLabelText("회복 확인")).toBeNull()
  fireEvent.click(start()!)
  expect(onSelect).toHaveBeenCalledOnce()
  expect(onSelect.mock.calls[0]![0]).toMatchObject({ startDate: "2027-01-13", recoveryConfirmed: "asked-now" })
})
