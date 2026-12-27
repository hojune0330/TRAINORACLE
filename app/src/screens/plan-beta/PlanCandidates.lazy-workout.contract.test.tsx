import { initializeCanonicalJournalFixture } from "../../test/canonical-journal-fixture"
import React from "react"
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react"
import { chooseTile, chosenTile, tileValues } from "../../test/workout-tiles"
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
import { resolveCatalogBinding } from "@impl/prescription/catalog-session-binding"
import { notationTime } from "../../domain/workout-notation"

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
  it("previews the selected date in place and shares it with the full schedule without accepting a plan", () => {
    const props = fixture()
    const [a, b] = props.generated.candidates
    const sessions = [
      { ...a.sessions.find(s => s.role === "REST")!, day: 1 },
      { ...a.sessions.find(s => s.role === "EASY")!, day: 2, slot: "PM" as const },
      { ...a.sessions.find(s => s.role === "EASY")!, day: 2, slot: "AM" as const },
      { ...a.sessions.find(s => s.role === "QUALITY")!, day: 3 },
    ]
    const generated = { ...props.generated, candidates: [{ ...a, sessions }, { ...b, sessions }] as const }
    const input = { ...props, generated, startDateValue: "2026-09-20" }
    const view = render(<PlanCandidates {...input} />)
    const board = () => within(screen.getByRole("region", { name: "이번 훈련" }))
    const calendar = screen.getByRole("region", { name: "이번 일정" })
    const dates = screen.getByRole("toolbar", { name: "훈련 날짜 선택" })
    const day = (name: RegExp) => within(dates).getByRole("button", { name })
    expect(dates).toAppearBefore(screen.getByRole("region", { name: "이번 훈련" }))
    expect(day(/9월 20일.*휴식/)).toHaveAttribute("aria-pressed", "false")
    expect(day(/9월 21일/)).toHaveAttribute("aria-pressed", "true")
    const jump = screen.getByRole("button", { name: "주요 훈련" })
    expect(screen.getByText("9월 20일 ~ 9월 28일").parentElement).toBe(dates.previousElementSibling)
    expect(jump.parentElement).toBe(dates.previousElementSibling)
    fireEvent.click(jump)
    expect(board().getByText("주요 훈련")).toBeVisible()
    expect(day(/9월 22일/)).toHaveAttribute("aria-pressed", "true")
    fireEvent.click(screen.getByRole("button", { name: "첫 훈련" }))
    expect(day(/9월 21일/)).toHaveAttribute("aria-pressed", "true")
    fireEvent.keyDown(day(/9월 21일/), { key: "ArrowLeft" })
    expect(dates.nextElementSibling).toBe(screen.getByRole("region", { name: "이번 훈련" }))
    expect(board().getByRole("heading", { name: "휴식" })).toBeVisible()
    expect(board().queryByText("훈련 자세히")).toBeNull()
    fireEvent.keyDown(day(/9월 20일/), { key: "ArrowRight" })
    expect(day(/9월 21일/)).toHaveAttribute("aria-pressed", "true")
    expect(dates.nextElementSibling).toBe(screen.getByRole("region", { name: "이번 훈련" }))
    expect(board().getByText("9월 21일 오전")).toAppearBefore(board().getByText("9월 21일 오후"))
    expect(calendar).not.toBeVisible()
    fireEvent.click(screen.getByText("일정 보고 바꾸기"))
    expect(calendar.querySelector("button[data-date='2026-09-21']")).toHaveAttribute("data-selected", "true")
    fireEvent.click(within(calendar).getByText("하루씩"))
    fireEvent.click(within(calendar).getByRole("button", { name: "이전 날짜" }))
    expect(day(/9월 20일/)).toHaveAttribute("aria-pressed", "true")
    expect(board().getByRole("heading", { name: "휴식" })).toBeVisible()
    expect(props.onSelect).not.toHaveBeenCalled()
    expect(props.onConfirmRecord).not.toHaveBeenCalled()

    const revised = { ...input, generated: { ...generated, pairId: "revised" } }
    fireEvent.click(day(/9월 22일/))
    view.rerender(<PlanCandidates {...revised} />)
    expect(day(/9월 21일/)).toHaveAttribute("aria-pressed", "true")
    fireEvent.click(day(/9월 22일/))
    act(() => { setActiveLocalAccount("synthetic-preview"); setActiveLocalAccount(null) })
    view.rerender(<PlanCandidates {...revised} />)
    expect(day(/9월 21일/)).toHaveAttribute("aria-pressed", "true")
    view.rerender(<PlanCandidates {...revised} recordConfirmationPending />)
    expect(screen.queryByRole("toolbar", { name: "훈련 날짜 선택" })).toBeNull()
    expect(screen.queryByRole("button", { name: "주요 훈련" })).toBeNull()
    expect(screen.queryByRole("region", { name: "이번 훈련" })).toBeNull()
    expect(screen.getByText("훈련 자세히")).toAppearBefore(view.container.querySelector(".plan-strip")!)
  })

  it("keeps a chosen method in view and omits the shortcut when the first day is the main day", () => {
    const props = fixture()
    const [a, b] = props.generated.candidates
    const main = a.sessions.find(s => s.role === "QUALITY")!
    const rest = a.sessions.find(s => s.role === "REST")!
    const sessions = [{ ...rest, day: 1 }, { ...main, day: 2 }]
    const generated = { ...props.generated, candidates: [{ ...a, sessions }, { ...b, sessions }] as const }
    const view = render(<PlanCandidates {...props} generated={generated} startDateValue="2026-09-20"
      coachChoice={{ method: "INTERVAL", onChoose: vi.fn() }} />)
    const dates = within(screen.getByRole("toolbar", { name: "훈련 날짜 선택" }))
    expect(dates.getByRole("button", { name: /9월 21일/ })).toHaveAttribute("aria-pressed", "true")
    expect(screen.queryByRole("button", { name: /^(첫날|첫 훈련|주요 훈련)$/ })).toBeNull()

    const first = [{ ...main, day: 1 }, { ...rest, day: 2 }]
    view.rerender(<PlanCandidates {...props} startDateValue="2026-09-20" generated={{ ...generated,
      candidates: [{ ...a, sessions: first }, { ...b, sessions: first }] }} />)
    expect(dates.getByRole("button", { name: /9월 20일/ })).toHaveAttribute("aria-pressed", "true")
    expect(screen.queryByRole("button", { name: /^(첫날|주요 훈련)$/ })).toBeNull()
    expect(props.onSelect).not.toHaveBeenCalled()
  })

  it("starts on the first easy day and opens the dated main workout in one tap", () => {
    const props = fixture()
    const sessions = defaultInstantCandidate(props.generated).sessions
    const easy = sessions.find(session => session.role === "EASY")
    const workout = sessions.find(session => session.role === "QUALITY")
    if (!easy || !workout) throw Error("Expected an easy and a main workout in the generated fixture")
    // Display-only rearrangement of existing prescriptions; no new training dose.
    const firstWorkout = { ...workout, day: 3, slot: "PM" as const }
    const candidates = props.generated.candidates
    const withDisplayedSessions = (candidate: typeof candidates[number]) => ({
      ...candidate, sessions: [{ ...easy, day: 1, slot: "AM" as const }, firstWorkout],
    })
    const generated = { ...props.generated, candidates: [
      withDisplayedSessions(candidates[0]), withDisplayedSessions(candidates[1]),
    ] as const }
    render(<PlanCandidates {...props} generated={generated} startDateValue="2026-09-20" />)
    const brief = screen.getByRole("region", { name: "이번 훈련" })
    expect(within(brief).getByText("9월 20일 오전")).toBeVisible()
    fireEvent.click(screen.getByRole("button", { name: "주요 훈련" }))
    expect(within(brief).getAllByText("9월 22일 오후")).toHaveLength(1)
    expect(within(brief).getByText("9월 22일 오후")).toBeVisible()
    expect(within(brief).getByText(/^총 [0-9]/)).toBeVisible()
    expect(within(brief).getByText(/통증이나 어지럼/)).not.toBeVisible()
    const open = within(brief).getByText("훈련 자세히")
    expect(open.closest("details")?.open).toBe(false)
    fireEvent.click(open)
    // One tap opens everything. Nothing is folded a second time.
    expect(brief.querySelectorAll("details")).toHaveLength(1)
    expect(within(brief).getByText(/통증이나 어지럼/)).toBeVisible()
    const first = screen.getByRole("region", { name: "선택한 계획 요약" })
    expect(first).not.toHaveTextContent("2026-09-22")
    expect(first).not.toHaveTextContent("오늘")
    expect(first).not.toHaveTextContent(/RPE|·/)
    const calculation = firstWorkout.prescription.kind === "RPE_TIME_RANGE" && firstWorkout.prescription.catalogWorkout
      ? resolveCatalogBinding(firstWorkout.prescription.catalogWorkout) : null
    const seconds = calculation?.totals.seconds
    if (!seconds) throw Error("Expected a verified catalog duration")
    const expected = notationTime(seconds.minimum, "PLAIN") + (seconds.minimum === seconds.maximum ? "" : "~" + notationTime(seconds.maximum, "PLAIN"))
    const total = within(brief).getByText("총 " + expected)
    expect(total).toBeVisible()
    expect(total.closest("details")).toBeNull()
    expect(within(first).queryByText("총 시간")).toBeNull()
    fireEvent.click(screen.getByText("일정 보고 바꾸기"))
    const calendar = screen.getByRole("region", { name: "이번 일정" })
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
    expect(overview).toHaveTextContent("훈련 0회")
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
    const choice = screen.getByRole("group", { name: "훈련" }), before = chosenTile("훈련")
    const alternative = tileValues("훈련").find(id => id !== before)
    if (!alternative) throw Error("Expected another approved catalog choice")
    chooseTile("훈련", alternative)
    expect(screen.getByRole("button", { name: "이 일정으로 시작" })).toBeDisabled()
    toggleWorkout()
    expect(choice).not.toBeVisible()
    expect(choice).toBeInTheDocument()
    toggleWorkout()
    expect(screen.getByRole("group", { name: "훈련" })).toBe(choice)
    expect(chosenTile("훈련")).toBe(alternative)
    expect(screen.getByRole("button", { name: "이 일정으로 시작" })).toBeDisabled()
    expect(props.onCatalogChange).not.toHaveBeenCalled()
    expect(props.onSelect).not.toHaveBeenCalled()
  })
})
