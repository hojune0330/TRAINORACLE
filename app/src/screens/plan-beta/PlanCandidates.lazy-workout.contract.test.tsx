import { initializeCanonicalJournalFixture } from "../../test/canonical-journal-fixture"
import React from "react"
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { PlanCandidates } from "./PlanCandidates"
import * as catalog from "./CatalogWorkoutPicker"
import * as methods from "./PlanMethodPicker"
import * as pace from "./PaceEvidenceFlow"
import * as templates from "./plan-template-options"
import * as store from "../../domain/plan-beta-store"
import { generatePlanFromDraft } from "../../domain/plan-beta-flow"
import { resolveDetailedPlanTemplateOptions } from "./plan-template-options"
import { setActiveLocalAccount } from "../../domain/account/local-journal-ownership"
import { defaultInstantCandidate } from "./instant-plan-projection"
import { projectInstantExecutionSteps } from "./instant-plan-today"
import { resolveCatalogBinding } from "@impl/prescription/catalog-session-binding"
import { formatTrainingSeconds } from "./labels"

beforeEach(async () => {
  localStorage.clear(); sessionStorage.clear(); await initializeCanonicalJournalFixture(); setActiveLocalAccount(null)
  vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(new Date("2026-09-05T00:00:00.000Z"))
})
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.useRealTimers(); setActiveLocalAccount(null) })

function fixture(detailed = false): React.ComponentProps<typeof PlanCandidates> {
  const result = generatePlanFromDraft({ eventGroup: "FIVE_K", eventDistanceM: 5000, competitionDivision: "OPEN",
    experienceBand: "EXPERIENCED", availableDayCount: 3, requestedFrameLength: 9, trainingFocus: "VO2_INTENT",
    secondSessionMode: "SINGLE_SESSION_ONLY", trainingTimePreference: "EVENING", selectedDetailedTemplateRef: null }, "NO_KNOWN_RISK")
  if (result.kind !== "generated") throw Error("Expected generated fixture")
  const option = resolveDetailedPlanTemplateOptions(result.intake)[0]
  if (!option) throw Error("Expected approved detailed option")
  return {
    generated: result.generated, intake: { ...result.intake, selectedDetailedTemplateRef: detailed ? option.ref : null },
    athleteEvidence: result.athleteEvidence, prescriptionBinding: result.prescriptionBinding,
    athleteRecords: [], selectedRecordId: null, comparisonRecordId: null, recordConfirmationPending: detailed,
    onSelectRecord: vi.fn(), onCompareRecord: vi.fn(), onConfirmRecord: vi.fn(), onChangeMethod: vi.fn(),
    onBack: vi.fn(), onSelect: vi.fn(), onCatalogChange: vi.fn(),
  }
}
const toggleWorkout = () => fireEvent.click(screen.getByRole("button", { name: "훈련 조절" }))

describe("deferred workout editors on a candidate result", () => {
  it("puts the dated QUALITY workout and its existing total-time notation ahead of the full calendar", () => {
    const props = fixture()
    const sessions = defaultInstantCandidate(props.generated).sessions
    const rest = sessions.find(session => session.role === "REST")
    const workout = sessions.find(session => session.role === "QUALITY")
    if (!rest || !workout) throw Error("Expected a rest and a workout in the generated fixture")
    // Display-only rearrangement of existing prescriptions; no new training dose.
    const firstWorkout = { ...workout, day: 3, slot: "PM" as const }
    const candidates = props.generated.candidates
    const withDisplayedSessions = (candidate: typeof candidates[number]) => ({
      ...candidate, sessions: [{ ...rest, day: 1 }, firstWorkout],
    })
    const generated = { ...props.generated, candidates: [
      withDisplayedSessions(candidates[0]), withDisplayedSessions(candidates[1]),
    ] as const }
    render(<PlanCandidates {...props} generated={generated} startDateValue="2026-09-20" />)
    const brief = screen.getByRole("region", { name: "이번 훈련" })
    expect(within(brief).getByText(/9월 22일 화요일 오후/)).not.toBeVisible()
    expect(within(brief).getByText(/^총 [0-9]/)).toBeVisible()
    expect(within(brief).getByText(/통증이나 어지럼/)).not.toBeVisible()
    const open = within(brief).getByText("훈련 자세히")
    expect(open.closest("details")?.open).toBe(false)
    fireEvent.click(open)
    expect(within(brief).getByText(/통증이나 어지럼/)).not.toBeVisible()
    fireEvent.click(within(brief).getByText("준비와 정리, 주의사항"))
    expect(within(brief).getByText(/통증이나 어지럼/)).toBeVisible()
    expect(within(brief).getByRole("region", { name: "첫 주요 훈련" })).not.toBeVisible()
    const dates = within(brief).getByRole("button", { name: "날짜별 훈련" })
    fireEvent.click(dates)
    expect(within(brief).getByRole("heading", { name: /9월 22일 화요일 오후/ })).toBeVisible()
    const first = screen.getByRole("region", { name: "첫 주요 훈련" })
    expect(first).toHaveTextContent("9월 22일 화요일 오후")
    expect(first).not.toHaveTextContent("오늘")
    const total = projectInstantExecutionSteps(firstWorkout).find(step => step.role === "TOTAL_DURATION")
    if (!total) throw Error("Expected the existing total-time projection")
    const calculation = firstWorkout.prescription.kind === "RPE_TIME_RANGE" && firstWorkout.prescription.catalogWorkout
      ? resolveCatalogBinding(firstWorkout.prescription.catalogWorkout) : null
    const seconds = calculation?.totals.seconds
    const expectedTotal = seconds
      ? `${formatTrainingSeconds(seconds.minimum)}${seconds.minimum === seconds.maximum ? "" : `~${formatTrainingSeconds(seconds.maximum)}`}`
      : total.instruction
    const visibleTotal = within(first).getByText(expectedTotal)
    expect(visibleTotal).toBeVisible()
    expect(visibleTotal.closest("details")).toBe(dates.closest("details"))
    fireEvent.click(screen.getByText("일정 보고 바꾸기"))
    const calendar = screen.getByRole("region", { name: "이번 일정" })
    expect(calendar).toBeVisible()
    expect(first.compareDocumentPosition(calendar)).toBe(Node.DOCUMENT_POSITION_FOLLOWING)
    expect(calendar.querySelectorAll('[data-in-range="true"] button[data-date]')).toHaveLength(9)
    expect(props.onSelect).not.toHaveBeenCalled()
  })

  it.each([false, true])("does not invent a first workout for rest-only or empty sessions (%s)", empty => {
    const props = fixture()
    const candidates = props.generated.candidates
    const withDisplayedSessions = (candidate: typeof candidates[number]) => ({
      ...candidate, sessions: empty ? [] : candidate.sessions.filter(session => session.role === "REST"),
    })
    const generated = { ...props.generated, candidates: [
      withDisplayedSessions(candidates[0]), withDisplayedSessions(candidates[1]),
    ] as const }
    render(<PlanCandidates {...props} generated={generated} />)
    expect(screen.queryByRole("region", { name: "첫 주요 훈련" })).toBeNull()
    const overview = screen.getByRole("region", { name: "선택한 계획 요약" })
    expect(overview).toHaveTextContent("주요 훈련 없음 · 훈련 0회")
    fireEvent.click(screen.getByText("일정 보고 바꾸기"))
    expect(screen.getByRole("region", { name: "이번 일정" })).toBeVisible()
    expect(props.onSelect).not.toHaveBeenCalled()
  })

  it("does not mount unused catalog and method editors before opening workout controls", () => {
    const catalogRender = vi.spyOn(catalog, "CatalogWorkoutPicker")
    const methodRender = vi.spyOn(methods, "PlanMethodPicker")
    const props = fixture()
    const resolve = vi.spyOn(templates, "resolveDetailedPlanTemplateOptions")
    const history = vi.spyOn(store, "loadPlanMethodHistorySnapshot")
    render(<PlanCandidates {...props} />)
    expect(catalogRender).not.toHaveBeenCalled()
    expect(methodRender).not.toHaveBeenCalled()
    expect(resolve).not.toHaveBeenCalled()
    expect(history).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole("button", { name: "일정·운동 시간" }))
    expect(screen.getByLabelText("계획 시작 날짜")).toBeEnabled()
    expect(catalogRender).not.toHaveBeenCalled()
    expect(methodRender).not.toHaveBeenCalled()
    expect(resolve).not.toHaveBeenCalled()
    expect(history).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole("button", { name: "이 일정으로 시작" }))
    expect(props.onSelect).toHaveBeenCalledTimes(1)
  })

  it("mounts record evidence on the existing review action without confirming or selecting silently", () => {
    const methodRender = vi.spyOn(methods, "PlanMethodPicker")
    const paceRender = vi.spyOn(pace, "PaceEvidenceFlow")
    const props = fixture(true)
    render(<PlanCandidates {...props} />)
    expect(methodRender).not.toHaveBeenCalled()
    expect(paceRender).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole("button", { name: "기준 기록 확인하기" }))
    expect(screen.getByRole("region", { name: "개인 페이스 기준 기록" })).toBeVisible()
    expect(methodRender).toHaveBeenCalled()
    expect(paceRender).toHaveBeenCalled()
    expect(props.onConfirmRecord).not.toHaveBeenCalled()
    expect(props.onSelect).not.toHaveBeenCalled()
  })

  it("reveals the same hidden method draft without starting or applying it through the blocked action", () => {
    const props = fixture()
    render(<PlanCandidates {...props} />)
    toggleWorkout()
    fireEvent.click(screen.getByRole("button", { name: "기록으로 페이스 받기" }))
    const apply = screen.getByRole("button", { name: "이 훈련으로 변경" })
    expect(screen.getByRole("button", { name: "이 일정으로 시작" })).toBeDisabled()
    toggleWorkout()
    expect(apply).not.toBeVisible()
    expect(apply).toBeInTheDocument()
    const review = screen.getByRole("button", { name: "변경한 훈련 확인" })
    expect(review).toBeEnabled()
    expect(screen.queryByRole("button", { name: "이 일정으로 시작" })).not.toBeInTheDocument()
    expect(review).toBeVisible()
    fireEvent.click(review)
    expect(screen.getByRole("button", { name: "이 훈련으로 변경" })).toBe(apply)
    expect(screen.getByRole("region", { name: "훈련 미리보기" })).toBeVisible()
    expect(props.onChangeMethod).not.toHaveBeenCalled()
    expect(props.onSelect).not.toHaveBeenCalled()
    const start = screen.getByRole("button", { name: "이 일정으로 시작" })
    expect(start).toBeDisabled()
    fireEvent.click(start)
    expect(props.onChangeMethod).not.toHaveBeenCalled()
    expect(props.onSelect).not.toHaveBeenCalled()
    fireEvent.click(apply)
    expect(props.onChangeMethod).toHaveBeenCalledTimes(1)
    expect(props.onSelect).not.toHaveBeenCalled()
  })

  it("keeps a changed catalog choice mounted and unaccepted through collapse and reopen", () => {
    const props = fixture()
    render(<PlanCandidates {...props} />)
    toggleWorkout()
    const choice = screen.getByRole("combobox", { name: "훈련 구성" }) as HTMLSelectElement
    const alternative = [...choice.options].find(option => option.value !== choice.value)
    if (!alternative) throw Error("Expected another approved catalog choice")
    fireEvent.change(choice, { target: { value: alternative.value } })
    expect(screen.getByRole("button", { name: "이 일정으로 시작" })).toBeDisabled()
    toggleWorkout()
    expect(choice).not.toBeVisible()
    expect(choice).toBeInTheDocument()
    toggleWorkout()
    expect(screen.getByRole("combobox", { name: "훈련 구성" })).toBe(choice)
    expect(choice).toHaveValue(alternative.value)
    expect(screen.getByRole("button", { name: "이 일정으로 시작" })).toBeDisabled()
    expect(props.onCatalogChange).not.toHaveBeenCalled()
    expect(props.onSelect).not.toHaveBeenCalled()
  })
})
