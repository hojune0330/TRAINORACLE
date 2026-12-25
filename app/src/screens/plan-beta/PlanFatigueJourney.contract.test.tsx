import { initializeCanonicalJournalFixture } from "../../test/canonical-journal-fixture"
import type React from "react"
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { PlanBeta } from "../PlanBeta"
import { generatePlanFromDraft } from "../../domain/plan-beta-flow"
import { loadPlanBetaState } from "../../domain/plan-beta-store"
import { PlanCandidates } from "./PlanCandidates"
import { planPrescriptionBasis } from "../../domain/plan-prescription-basis"

beforeEach(async () => {
  localStorage.clear(); sessionStorage.clear(); await initializeCanonicalJournalFixture()
  vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(new Date("2026-10-06T12:00:00Z"))
})
afterEach(() => { cleanup(); vi.useRealTimers() })

function candidateProps(): React.ComponentProps<typeof PlanCandidates> {
  const result = generatePlanFromDraft({
    eventGroup: "FIVE_K", eventDistanceM: 5000, competitionDivision: "NOT_PROVIDED",
    experienceBand: "EXPERIENCED", availableDayCount: 5, requestedFrameLength: 9,
    trainingFocus: "ATP_PC_INTENT", secondSessionMode: "SINGLE_SESSION_ONLY",
    trainingTimePreference: "EVENING", selectedDetailedTemplateRef: null,
  }, "NO_KNOWN_RISK")
  if (result.kind !== "generated") throw Error("Expected generated fixture")
  return {
    generated: result.generated, intake: result.intake, athleteEvidence: result.athleteEvidence,
    prescriptionBinding: result.prescriptionBinding, athleteRecords: [], selectedRecordId: null,
    comparisonRecordId: null, recordConfirmationPending: false, startDateValue: "2026-10-07",
    onSelectRecord: vi.fn(), onCompareRecord: vi.fn(), onConfirmRecord: vi.fn(), onBack: vi.fn(),
    onSelect: vi.fn(), onCatalogChange: vi.fn(), onRefine: vi.fn(), onStartDateChange: vi.fn(),
  }
}

describe("batch2 purpose-first plan journey", () => {
  it("retires a failed save when the runner chooses the other plan", async () => {
    render(<PlanBeta />)
    for (const name of ["800m", "기록 없이", /훈련 계획에 맞춰 달려 본 경험/, /^5일/, /통증은 없고 몸 상태는 평소와 같아요/]) {
      fireEvent.click(await screen.findByRole("button", { name }))
    }
    const start = await screen.findByRole("button", { name: "이 일정으로 시작" })
    const original = Storage.prototype.setItem
    const write = vi.spyOn(Storage.prototype, "setItem").mockImplementation(function (this: Storage, key, value) {
      if (key === "trainoracle.plan-beta.v1") throw new Error("QuotaExceededError")
      return original.call(this, key, value)
    })
    try {
      fireEvent.click(start)
      expect(await screen.findByRole("button", { name: "저장 다시 시도" })).toBeVisible()
    } finally {
      write.mockRestore()
    }
    fireEvent.click(screen.getByText("일정 보고 바꾸기"))
    fireEvent.click(screen.getByText("다른 계획 보기"))
    const other = screen.getByRole("button", { name: /^[AB]안 선택$/ })
    const expectedKind = other.textContent?.startsWith("B") ? "CONSERVATIVE" : "BALANCED"
    fireEvent.click(other)
    expect(screen.queryByRole("button", { name: "저장 다시 시도" })).toBeNull()
    expect(loadPlanBetaState()).toBeNull()
    fireEvent.click(screen.getByRole("button", { name: "이 일정으로 시작" }))
    await waitFor(() => expect(loadPlanBetaState()?.activePlan.candidateKind).toBe(expectedKind))
  })

  it("keeps import at entry, not every question or the result, without losing explicit activation", async () => {
    render(<PlanBeta />)
    expect(screen.getByRole("button", { name: "개인 계획 파일 불러오기" })).not.toBeVisible()
    fireEvent.click(screen.getByText("다른 방법"))
    expect(screen.getByRole("button", { name: "개인 계획 파일 불러오기" })).toBeVisible()
    fireEvent.click(screen.getByRole("button", { name: "800m" }))
    fireEvent.click(screen.getByRole("button", { name: "기록 없이" }))
    expect(await screen.findByRole("heading", { name: "지금까지 어떻게 달려왔나요?" })).toBeVisible()
    expect(screen.queryByRole("button", { name: "개인 계획 파일 불러오기" })).toBeNull()
    expect(screen.queryByText(/일 달력 보기/)).toBeNull()
    fireEvent.click(screen.getByRole("button", { name: /달리기를 막 시작했어요/ }))
    fireEvent.click(screen.getByRole("button", { name: "3일" }))
    expect(screen.getByRole("heading", { name: "지금 몸은 어때요?" })).toBeVisible()
    expect(screen.queryByRole("button", { name: "개인 계획 파일 불러오기" })).toBeNull()
    fireEvent.click(screen.getByRole("button", { name: /통증은 없고 몸 상태는 평소와 같아요/ }))
    expect(await screen.findByRole("heading", { name: "계획이 준비됐어요" })).toBeVisible()
    expect(screen.getByRole("button", { name: "개인 계획 파일 불러오기" })).not.toBeVisible()
    fireEvent.click(screen.getByText("다른 훈련표와 파일"))
    expect(screen.getByRole("button", { name: "개인 계획 파일 불러오기" })).toBeVisible()
    expect(screen.getByRole("button", { name: "이 일정으로 시작" })).toBeEnabled()
    expect(loadPlanBetaState()).toBeNull()
  })

  it("exposes three purpose entries and keeps each refinement reachable without stacked wrappers", async () => {
    const props = candidateProps(), original = JSON.stringify(props.generated)
    render(<PlanCandidates {...props} />)
    fireEvent.click(screen.getByText("일정 보고 바꾸기"))
    const entries = within(screen.getByRole("group", { name: "계획 확인·변경" }))
    const notice = screen.getByRole("note", { name: "훈련 구성 확인" })
    expect(within(notice).getByText("이 시간 내내 강하게 뛰지 마세요.")).toBeVisible()
    expect(notice.compareDocumentPosition(screen.getByRole("button", { name: "필요한 항목 확인" })) & Node.DOCUMENT_POSITION_FOLLOWING).not.toBe(0)
    const incomplete = screen.getByText(/상세 구성 미정.*전체 시간을 본운동 시간으로 사용하지 마세요/)
    expect(incomplete).not.toBeVisible()
    fireEvent.click(screen.getByText("훈련 자세히"))
    expect(incomplete).toBeVisible()
    const basis = screen.getByText(
      planPrescriptionBasis(props.generated.candidates.find(candidate => candidate.kind === "BALANCED")!.sessions).label,
      { exact: true },
    )
    expect(basis).not.toBeVisible()
    fireEvent.click(screen.getByText("전체 구성·입력 정보", { selector: "summary" }))
    expect(basis).toBeVisible()
    expect(entries.getAllByRole("button").map(button => button.textContent)).toEqual(["일정·운동 시간", "훈련 조절", "추천 근거"])
    for (const label of ["일정·훈련 바꾸기", "기록·시작일·다른 일정 확인", "계획 다듬기", "추천 이유·계획 기준", "추천 이유"]) {
      expect(screen.queryByText(label, { selector: "summary" })).toBeNull()
    }
    fireEvent.click(entries.getByRole("button", { name: "일정·운동 시간" }))
    const schedule = within(screen.getByRole("region", { name: "일정·운동 시간" }))
    const startDate = schedule.getByLabelText("계획 시작 날짜")
    expect(startDate).toBeVisible()
    await waitFor(() => expect(startDate).toHaveFocus())
    for (const label of ["운동할 날", "달력 길이", "시간대", "하루 두 번", "대회 날짜"]) {
      expect(schedule.getByRole("button", { name: new RegExp(`^${label} 바꾸기`) })).toBeVisible()
    }
    fireEvent.change(screen.getByLabelText("계획 시작 날짜"), { target: { value: "2026-10-08" } })
    expect(props.onStartDateChange).toHaveBeenCalledWith("2026-10-08")
    const comparison = within(screen.getByRole("region", { name: "다른 계획 비교" }))
    expect(comparison.getByRole("button", { name: "계획안 A 일정 펼치기" })).not.toBeVisible()
    fireEvent.click(screen.getByText("다른 계획 보기", { selector: "summary" }))
    expect(comparison.getByRole("button", { name: "계획안 A 일정 펼치기" })).toBeVisible()
    fireEvent.click(entries.getByRole("button", { name: "훈련 조절" }))
    expect(screen.queryByRole("region", { name: "일정·운동 시간" })).toBeNull()
    const workout = within(screen.getByRole("region", { name: "훈련 조절" }))
    expect(workout.getByRole("combobox", { name: "바꿀 일정" })).toBeVisible()
    for (const label of ["목표", "경험", "훈련 종류", "참가 부문"]) {
      expect(workout.getByRole("button", { name: new RegExp(`^${label} 바꾸기`) })).toBeVisible()
    }
    fireEvent.click(workout.getByRole("button", { name: /^경험 바꾸기/ }))
    expect(props.onRefine).toHaveBeenCalledWith("experience")
    fireEvent.click(entries.getByRole("button", { name: "추천 근거" }))
    expect(screen.getByRole("heading", { name: "추천 근거" })).toBeVisible()
    expect(incomplete).toBeVisible()
    expect(basis).toBeVisible()
    expect(screen.queryByText("무엇을 기준으로 만든 훈련인가요?", { selector: "summary" })).toBeNull()
    expect(JSON.stringify(props.generated)).toBe(original)
    expect(props.onSelect).not.toHaveBeenCalled()
    expect(props.onCatalogChange).not.toHaveBeenCalled()
  })

  it("keeps uncommitted workout conditions and the activation block across purpose switches", () => {
    const props = candidateProps()
    render(<PlanCandidates {...props} />)
    fireEvent.click(screen.getByRole("button", { name: /공간 확인하고 상세 훈련 보기/ }))
    fireEvent.click(screen.getByRole("checkbox", { name: "가속하고 속도를 줄일 충분한 공간이 있어요" }))
    const start = screen.getByRole("button", { name: "이 일정으로 시작" })
    expect(start).toBeDisabled()
    fireEvent.click(screen.getByRole("button", { name: "추천 근거" }))
    expect(start).toBeDisabled()
    expect(screen.getByRole("alert")).toHaveTextContent("바꾼 훈련을 적용하거나 취소")
    fireEvent.click(screen.getByRole("button", { name: "훈련 조절" }))
    expect(screen.getByRole("checkbox", { name: "가속하고 속도를 줄일 충분한 공간이 있어요" })).toBeChecked()
    fireEvent.click(screen.getByRole("button", { name: "변경 취소" }))
    expect(start).toBeEnabled()
    expect(props.onSelect).not.toHaveBeenCalled()
    expect(props.onCatalogChange).not.toHaveBeenCalled()
  })
})
