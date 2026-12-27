import { initializeCanonicalJournalFixture } from "../../test/canonical-journal-fixture"
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { PlanSession } from "@impl/plan-generator/types"
import { stateFixture } from "../../domain/plan-beta-store.test-fixture"
import { createPlannedSessionLogDraft } from "../../domain/planned-session-link"
import { collectSessionExplanationEvidence, type SessionExplanationEvidence } from "../../domain/session-explanation-evidence"
import type { PostSessionEntry } from "../../domain/journal-schema"
import { FIELD_PROVENANCE } from "../../domain/field-provenance"
import { createExplanationReceipt } from "../../domain/training-explanation-receipt"
import { SessionExplanationEntry } from "./SessionExplanation"
import { sessionExecutionSteps } from "./labels"
import { replacedReplanFixture } from "../../domain/execution-replan-lineage.test-fixture"
import * as calendarRead from "../../hooks/useCalendarEntries"
import * as historyRead from "../../hooks/usePlanEvidenceHistory"

const originalShowModal = Object.getOwnPropertyDescriptor(HTMLDialogElement.prototype, "showModal")
const originalScrollTo = Object.getOwnPropertyDescriptor(Element.prototype, "scrollTo")
beforeEach(async () => {
  await initializeCanonicalJournalFixture()
  Object.defineProperty(HTMLDialogElement.prototype, "showModal", { configurable: true, value: function (this: HTMLDialogElement) { this.setAttribute("open", "") } })
  Object.defineProperty(Element.prototype, "scrollTo", { configurable: true, value: vi.fn(function (this: Element, options: ScrollToOptions) { this.scrollTop = options.top ?? this.scrollTop }) })
})
afterEach(() => {
  cleanup()
  for (const [prototype, key, descriptor] of [[HTMLDialogElement.prototype, "showModal", originalShowModal], [Element.prototype, "scrollTo", originalScrollTo]] as const) {
    if (descriptor) Object.defineProperty(prototype, key, descriptor)
    else Reflect.deleteProperty(prototype, key)
  }
  vi.restoreAllMocks()
})

function scope(candidateId: string, generatedAt: string, rpe: number): SessionExplanationEvidence {
  return { candidateId, generatedAt, sessionId: `${candidateId}:${generatedAt}`, rows: [{ plannedSessionId: `${candidateId}:${generatedAt}`, currentPlannedSessionId: `${candidateId}:${generatedAt}`, source: "ACTIVE", date: generatedAt.slice(0, 10), day: 1, slot: "AM", role: "EASY", actualRpe: rpe, plannedRpe: { minimum: 2, maximum: 4 }, comparison: "WITHIN_RANGE" }] }
}

function paceSession(): PlanSession {
  return {
    day: 5,
    slot: "PM",
    role: "QUALITY",
    plannedEnergyIntent: "VO2_INTENT",
    prescription: {
      kind: "PACE_TARGET",
      notation: '5×1000m @5000m RP r150" JOG',
      templateId: "V2-SEED-05",
      templateVersion: "1.0.0",
      templateContentFingerprint: "sha256:ad4a8c436a5a6e7a9c81342d79b359d84b1b8ea1034f9589141429eea8d0e42a",
      setCount: 1,
      repetitionsPerSet: 5,
      repetitionDistanceM: 1000,
      targetEventDistanceM: 5000,
      targetRepSeconds: 222,
      selectedAnchor: { anchorId: "synthetic-record", kind: "RECENT_RESULT", purpose: "CURRENT_CAPABILITY", eventDistanceM: 5000, performanceSeconds: 1110, achievedAt: "2026-09-01", seasonId: null, enteredBy: "ATHLETE", verificationState: "SELF_REPORTED", freshnessState: "CURRENT", sourceRef: "athlete-record:synthetic-record", elapsedLabel: "2일 전" },
      displayRoundingPolicyVersion: "seconds-v1",
      repetitionRecoverySeconds: 150,
      repetitionRecoveryMode: "JOG",
      setRecoverySeconds: null,
      setRecoveryMode: "NOT_APPLICABLE",
      totals: { totalRepetitions: 5, qualityDistanceM: 5000, qualityDurationSeconds: null, repetitionRecoveryOccurrences: 4, repetitionRecoveryTotalSeconds: 600, setRecoveryOccurrences: 0, setRecoveryTotalSeconds: 0, plannedRecoverySeconds: 600, mainSessionTotalExcludingWarmupCooldown: null, uncomputableReasonCodes: ["WORK_DURATION_UNAVAILABLE"] },
      stopCodes: ["STOP_NEW_OR_WORSENING_PAIN", "STOP_DIZZINESS_OR_FAINTNESS", "STOP_CHEST_PAIN_OR_UNUSUAL_BREATHING", "STOP_LOSS_OF_CONTROLLED_FORM"],
      operationalComponents: {
        warmup: { easyDurationMinutes: 15, rpeMin: 2, rpeMax: 3, strides: { repetitions: 4, durationSeconds: 20, recoverySeconds: 40 } },
        cooldown: { easyDurationMinutes: 10, rpeMin: 1, rpeMax: 2 },
      },
    },
  } as unknown as PlanSession
}

describe("session explanation review regressions", () => {
  it("keeps specialist information in named disclosures without a global expert choice", async () => {
    render(<SessionExplanationEntry session={paceSession()} initialTab="이유·근거" />)
    await userEvent.click(screen.getByRole("button", { name: "훈련 방법과 이유" }))
    expect(screen.queryByRole("checkbox", { name: "전문 보기" })).toBeNull()
    await userEvent.click(screen.getByText("구성·회복의 이유와 근거"))
    const termDetails = document.querySelector<HTMLDetailsElement>(".session-explanation__term")!
    await userEvent.click(termDetails.querySelector("summary")!)
    const pathway = screen.getByText("에너지 공급 과정 자세히").closest("details")!
    expect(pathway).not.toHaveAttribute("open")
    await userEvent.click(within(pathway).getByText("에너지 공급 과정 자세히"))
    expect(pathway.querySelector("p")).toBeVisible()
    const template = screen.getByText("템플릿 버전과 채택 결정").closest("details")!
    expect(template).not.toHaveAttribute("open")
    await userEvent.click(within(template).getByText("템플릿 버전과 채택 결정"))
    expect(template).toHaveTextContent("V2-SEED-05")
  })

  it("retries a failed evidence loader and preserves verified records until the retry succeeds", async () => {
    const state = stateFixture(), session = state.activePlan.sessions[0]!
    const context = { kind: "SAVED" as const, plan: state.activePlan, generatedAt: state.generatedAt }
    let fails = false
    const loader = vi.fn(() => { if (fails) throw Error("synthetic failure"); return scope(state.activePlan.candidateId, state.generatedAt, 3) })
    const view = render(<SessionExplanationEntry session={session} context={context} initialTab="주기·기록" loadEvidence={loader} />)
    await userEvent.click(screen.getByRole("button", { name: "훈련 방법과 이유" }))
    expect(screen.getByText(/실제 힘든 정도 3\/10/u)).toBeVisible()
    fails = true
    view.rerender(<SessionExplanationEntry session={session} context={context} initialTab="주기·기록" loadEvidence={() => loader()} />)
    expect(screen.getByRole("alert")).toHaveTextContent("앞서 확인한 기록")
    expect(screen.getByText(/실제 힘든 정도 3\/10/u)).toBeVisible()
    expect(screen.queryByText(/연결된 일지가 아직 없어요/u)).toBeNull()
    const calls = loader.mock.calls.length
    fails = false
    await userEvent.click(screen.getByRole("button", { name: "기록 다시 불러오기" }))
    expect(loader.mock.calls.length).toBeGreaterThan(calls)
    expect(screen.queryByRole("alert")).toBeNull()
    expect(screen.queryByRole("button", { name: "기록 다시 불러오기" })).toBeNull()
  })

  it("retries journal and plan reads instead of leaving a failed journal read in loading", async () => {
    const state = stateFixture(), session = state.activePlan.sessions[0]!
    let complete = false
    const journalRetry = vi.fn(() => { complete = true })
    vi.spyOn(calendarRead, "useCalendarSnapshot").mockImplementation(() => ({
      entries: [], owner: null, revision: complete ? 1 : 0, status: complete ? "READY" : "ERROR", retry: journalRetry,
    }))
    const originalHistory = historyRead.usePlanEvidenceHistory
    const historyRetry = vi.fn()
    vi.spyOn(historyRead, "usePlanEvidenceHistory").mockImplementation(active => {
      const value = originalHistory(active)
      return { ...value, journalReadComplete: complete, retry: () => { historyRetry(); value.retry() } }
    })
    const loader = vi.fn(() => ({ ...scope(state.activePlan.candidateId, state.generatedAt, 3), rows: [] }))
    render(<SessionExplanationEntry session={session} context={{ kind: "SAVED", plan: state.activePlan, generatedAt: state.generatedAt }}
      initialTab="주기·기록" loadEvidence={loader} />)
    await userEvent.click(screen.getByRole("button", { name: "훈련 방법과 이유" }))
    expect(screen.getByRole("alert")).toHaveTextContent("기록을 불러오지 못했어요.")
    expect(screen.queryByText("일지를 불러오고 있어요.")).toBeNull()
    expect(screen.queryByText(/연결된 일지가 아직 없어요/u)).toBeNull()
    await userEvent.click(screen.getByRole("button", { name: "기록 다시 불러오기" }))
    expect(journalRetry).toHaveBeenCalledOnce()
    expect(historyRetry).toHaveBeenCalledOnce()
    expect(loader.mock.calls.length).toBeGreaterThan(1)
    expect(screen.getByText("이 훈련과 연결된 일지가 아직 없어요.")).toBeVisible()
    expect(screen.queryByRole("alert")).toBeNull()
  })

  it("distinguishes a pending journal read from failure and does not label it empty", async () => {
    const state = stateFixture()
    vi.spyOn(calendarRead, "useCalendarSnapshot").mockReturnValue({ entries: [], owner: null, revision: 0, status: "LOADING" })
    const originalHistory = historyRead.usePlanEvidenceHistory
    vi.spyOn(historyRead, "usePlanEvidenceHistory").mockImplementation(active => ({ ...originalHistory(active), journalReadComplete: false }))
    render(<SessionExplanationEntry session={state.activePlan.sessions[0]!}
      context={{ kind: "SAVED", plan: state.activePlan, generatedAt: state.generatedAt }} initialTab="주기·기록" loadEvidence={() => null} />)
    await userEvent.click(screen.getByRole("button", { name: "훈련 방법과 이유" }))
    expect(screen.getByText("일지를 불러오고 있어요.")).toBeVisible()
    expect(screen.queryByRole("alert")).toBeNull()
    expect(screen.queryByRole("button", { name: "기록 다시 불러오기" })).toBeNull()
    expect(screen.queryByText(/연결된 일지가 아직 없어요/u)).toBeNull()
  })

  it("cancels only the portal explanation and returns focus inside its parent day reader", async () => {
    const parentCancel = vi.fn()
    const session = paceSession()
    const before = JSON.stringify(session)
    render(<dialog open aria-label="부모 날짜 읽기" onCancel={parentCancel}>
      <SessionExplanationEntry session={session} />
    </dialog>)
    const parent = screen.getByRole("dialog", { name: "부모 날짜 읽기" })
    const opener = screen.getByRole("button", { name: "훈련 방법과 이유" })
    await userEvent.click(opener)
    const explanation = document.querySelector<HTMLDialogElement>(".session-explanation")!
    expect(explanation).toBeVisible()
    const cancellation = new Event("cancel", { cancelable: true })
    fireEvent(explanation, cancellation)
    expect(cancellation.defaultPrevented).toBe(true)
    expect(parentCancel).not.toHaveBeenCalled()
    await waitFor(() => expect(document.querySelector(".session-explanation")).toBeNull())
    expect(parent).toHaveAttribute("open")
    expect(opener).toHaveFocus()
    expect(JSON.stringify(session)).toBe(before)
  })

  it.each(["ACTIVE", "ARCHIVED"] as const)("shows planned and actual slots for %s changed execution without claiming no journal", async source => {
    const f = replacedReplanFixture(), session = f.state.activePlan.sessions.find(s => s.day === 1)!
    const entry = { ...f.entries[0]!, activitySlot: "PM" as const, planExecutionRelation: "MODIFIED" as const,
      activityOutcome: "COMPLETED" as const, rpe: 3, fieldProvenance: { rpe: { provenance: FIELD_PROVENANCE.explicit } },
      plannedSessionLink: source === "ACTIVE" ? createPlannedSessionLogDraft(f.state, session, "2026-09-29T05:00:00.000Z")!.link : f.entries[0]!.plannedSessionLink }
    render(<SessionExplanationEntry session={session} initialTab="주기·기록"
      context={{ kind: "SAVED", plan: f.state.activePlan, generatedAt: f.state.generatedAt }}
      loadEvidence={() => collectSessionExplanationEvidence([entry], f.state, session, { kind: "loaded", plans: f.archivedPlans })} />)
    await userEvent.click(screen.getByRole("button", { name: "훈련 방법과 이유" }))
    expect(screen.getByText(/계획 오전 · 실제 오후/u)).toBeVisible()
    expect(screen.getByText(/^(?:실제 힘든 정도 )?3\/10 · 직접 입력$/u)).toBeVisible()
    expect(screen.getByText(/일부만 하거나 바꾼 훈련이라 원래 계획과 비교하지 않음/u)).toBeVisible()
    expect(screen.queryByText(/연결된 일지가 아직 없어요/u)).toBeNull()
    expect(screen.queryByText("직접 기록한 거리")).toBeNull()
    expect(screen.getByText("거리·시간·페이스 미기록")).not.toBeVisible()
    await userEvent.click(screen.getByText("어떤 기록을 비교하나요?"))
    expect(screen.getByText("거리·시간·페이스 미기록")).toBeVisible()
  })

  it("shows original journal measurements after later sessions change, and preserves unreadable-history state", async () => {
    const f = replacedReplanFixture(), session = f.state.activePlan.sessions.find(s => s.day === 1)!
    const entry = { ...f.entries[0]!, activityOutcome: "COMPLETED" as const, planExecutionRelation: "AS_PLANNED" as const,
      rpe: 3, fieldProvenance: { rpe: { provenance: FIELD_PROVENANCE.explicit } } }
    const context = { kind: "SAVED" as const, plan: f.state.activePlan, generatedAt: f.state.generatedAt }
    const load = () => collectSessionExplanationEvidence([entry], f.state, session, { kind: "loaded", plans: f.archivedPlans })
    const view = render(<SessionExplanationEntry session={session} context={context} initialTab="주기·기록" loadEvidence={load} />)
    await userEvent.click(screen.getByRole("button", { name: "훈련 방법과 이유" }))
    expect(screen.getByText(/^(?:실제 힘든 정도 )?3\/10 · 직접 입력$/u)).toBeVisible()
    expect(screen.queryByText(/연결된 일지가 아직 없어요/u)).toBeNull()
    view.rerender(<SessionExplanationEntry session={session} context={context} initialTab="주기·기록"
      loadEvidence={() => collectSessionExplanationEvidence([entry], f.state, session, { kind: "unavailable" })} />)
    expect(screen.getByText(/^(?:실제 힘든 정도 )?3\/10 · 직접 입력$/u)).toBeVisible()
    expect(screen.getByText("이전 계획을 불러오지 못했어요. 확인된 기록은 그대로 보여드려요.")).toBeVisible()
    expect(screen.queryByText(/연결된 일지가 아직 없어요/u)).toBeNull()
    view.rerender(<SessionExplanationEntry session={session} context={context} initialTab="주기·기록" loadEvidence={load} />)
    expect(screen.getByText(/^(?:실제 힘든 정도 )?3\/10 · 직접 입력$/u)).toBeVisible()
  })

  it("rejects a lineage row projected to a different current occurrence", async () => {
    const f = replacedReplanFixture(), session = f.state.activePlan.sessions.find(s => s.day === 1)!
    const evidence = collectSessionExplanationEvidence(f.entries, f.state, session, { kind: "loaded", plans: f.archivedPlans })!
    expect(evidence.rows).toHaveLength(1)
    render(<SessionExplanationEntry session={session} context={{ kind: "SAVED", plan: f.state.activePlan, generatedAt: f.state.generatedAt }}
      initialTab="주기·기록" loadEvidence={() => ({ ...evidence, rows: evidence.rows.map(row => ({ ...row, currentPlannedSessionId: "wrong-occurrence" })) })} />)
    await userEvent.click(screen.getByRole("button", { name: "훈련 방법과 이유" }))
    expect(screen.getByText("현재 훈련과 기록의 연결을 확인하지 못했어요.")).toBeVisible()
  })

  it("opens a linked journal directly on actual records without inventing missing evidence", async () => {
    const state = stateFixture()
    const session = state.activePlan.sessions[0]!
    const evidence = scope(state.activePlan.candidateId, state.generatedAt, 3)
    render(<SessionExplanationEntry session={session} context={{ plan: state.activePlan, kind: "SAVED", generatedAt: state.generatedAt }}
      initialTab="주기·기록" entryLabel="연결된 일지 기록 보기" showPurpose={false} loadEvidence={() => evidence} />)
    await userEvent.click(screen.getByRole("button", { name: "연결된 일지 기록 보기" }))
    expect(screen.getByRole("tab", { name: "주기·기록" })).toHaveAttribute("aria-selected", "true")
    expect(screen.getByText(/^(?:실제 힘든 정도 )?3\/10 · 직접 입력$/u)).toBeVisible()
    expect(screen.getByRole("heading", { name: "실제 기록" })).toBeVisible()
  })

  it.each(["LT_INTENT", "VO2_INTENT", "GLY_INTENT", "ATP_PC_INTENT", "MIXED_INTENT"] as const)("preserves %s performance and stopping guidance within one RPE flow", async (intent) => {
    const session: PlanSession = { day: 1, slot: "AM", role: "QUALITY", plannedEnergyIntent: intent, prescription: { kind: "RPE_TIME_RANGE", durationMinutes: { minimum: 30, maximum: 40 }, rpe: { minimum: 6, maximum: 7 } } }
    render(<SessionExplanationEntry session={session} />)
    await userEvent.click(screen.getByRole("button", { name: "훈련 방법과 이유" }))
    const reader = screen.getByRole("dialog")
    const flow = reader.querySelector(".session-explanation__sequence")!
    expect(reader.querySelectorAll(".session-explanation__sequence")).toHaveLength(1)
    expect(flow.children).toHaveLength(3)
    for (const step of sessionExecutionSteps(session)) expect(flow).toHaveTextContent(step.detail.replace(/\s+/gu, " "))
    expect(flow).toHaveTextContent("세션 시간 안내 (구간 미지정)")
    expect(flow).toHaveTextContent("반복 길이·횟수와 회복 초수는 이 계획에 저장되지 않았어요.")
    expect(reader.querySelector(".prescription-structure")).toBeNull()
  })

  it("reads one memo with exact execution and keeps record calculation in reasons", async () => {
    render(<SessionExplanationEntry session={paceSession()} date="2026-09-01" />)
    await userEvent.click(screen.getByRole("button", { name: "훈련 방법과 이유" }))

    const reader = screen.getByRole("dialog")
    const paper = within(reader).getByRole("article", { name: "훈련 메모 미리보기" })
    expect(reader.querySelector(".session-explanation__header")).toHaveTextContent("5일차, 2026.09.01 (화) 오후")
    expect(paper).not.toHaveTextContent("2026.09.01")
    expect(paper).toBeVisible()
    expect(paper).toHaveTextContent("5 × 1000m")
    expect(paper).toHaveTextContent("1000m마다 3분 42초")
    expect(paper).toHaveTextContent("2분 30초 조깅")
    expect(paper).toHaveAttribute("data-view", "core")
    expect(paper).not.toHaveTextContent("15분")

    expect(paper).toHaveTextContent("5000m 18:30")
    expect(paper).toHaveTextContent("통증, 어지럼, 호흡 곤란이 있거나 자세가 무너지면 멈추세요.")
    expect(reader.querySelector(".plan-detailed-prescription--sequence-lead")).toBeNull()
    expect(reader.querySelector(".prescription-structure")).toBeNull()
    await userEvent.click(within(reader).getByRole("button", { name: "자세히" }))
    expect(paper).toHaveAttribute("data-view", "method")
    expect(paper).toHaveTextContent("새 통증이나 심해지는 통증이 생기면 중단")
    expect(paper).toHaveTextContent("가슴 통증이나 평소와 다른 호흡 곤란이 생기면 중단")
    expect(paper).toHaveTextContent("15분")
    expect(paper).toHaveTextContent("4 × 20초")
    expect(paper).toHaveTextContent("40초 걷기/조깅")
    expect(paper).toHaveTextContent("10분")

    await userEvent.click(screen.getByRole("tab", { name: "이유·근거" }))
    await userEvent.click(screen.getByText("페이스 계산 보기"))
    expect(screen.getByText("기준: 5000m 최근 경기 18분 30초")).toBeVisible()
    await userEvent.click(screen.getByText("추천 기준"))
    expect(screen.getByText(/1000m당 약 3분 42초/u)).toBeVisible()
    expect(screen.getByText("1,110초 × 1000m ÷ 5000m")).toBeVisible()
  })

  it("keeps a legacy missing anchor readable and keeps read-only exports closed in the method tab", async () => {
    const session = paceSession()
    const missing = { ...session, prescription: { ...session.prescription, selectedAnchor: undefined } } as unknown as PlanSession
    render(<SessionExplanationEntry session={missing} allowMemoExport={false} />)
    await userEvent.click(screen.getByRole("button", { name: "훈련 방법과 이유" }))
    expect(screen.getByRole("article", { name: "훈련 메모 미리보기" })).toHaveTextContent("5 × 1000m")
    expect(screen.queryByRole("group", { name: "메모 가져가기" })).toBeNull()
    await userEvent.click(screen.getByRole("tab", { name: "이유·근거" }))
    await userEvent.click(screen.getByText("페이스 계산 보기"))
    expect(screen.getByText("저장된 기준 기록을 확인할 수 없어요. 새 기록으로 대신 계산하지 않았어요.")).toBeVisible()
  })

  it("does not turn unspecified QUALITY intervals into one repetition and zero recovery", async () => {
    const session: PlanSession = { day: 1, slot: "AM", role: "QUALITY", plannedEnergyIntent: "ATP_PC_INTENT", prescription: { kind: "RPE_TIME_RANGE", durationMinutes: { minimum: 30, maximum: 40 }, rpe: { minimum: 6, maximum: 7 } } }
    render(<SessionExplanationEntry session={session} />)
    await userEvent.click(screen.getByRole("button", { name: "훈련 방법과 이유" }))
    expect(screen.getByText("세션 시간 안내 (구간 미지정)")).toBeVisible()
    expect(document.querySelector(".prescription-structure")).toBeNull()
    expect(screen.getByRole("dialog").textContent).not.toMatch(/운동 구간 · 1회|본운동에 연결된 회복: 0초/u)
  })

  it("refreshes exact generation evidence without keeping the previous RPE", async () => {
    const state = stateFixture()
    const session = state.activePlan.sessions[0]!
    const context = { plan: state.activePlan, kind: "SAVED" as const, generatedAt: state.generatedAt }
    const current = scope(state.activePlan.candidateId, state.generatedAt, 3)
    const view = render(<SessionExplanationEntry session={session} context={context} loadEvidence={() => current} />)
    await userEvent.click(screen.getByRole("button", { name: "훈련 방법과 이유" }))
    await userEvent.click(screen.getByRole("tab", { name: "주기·기록" }))
    expect(screen.getByText(/^(?:실제 힘든 정도 )?3\/10 · 직접 입력$/u)).toBeVisible()
    const nextContext = { ...context, generatedAt: "2026-09-02T00:00:00.000Z" }
    const next = scope(state.activePlan.candidateId, nextContext.generatedAt, 6)
    view.rerender(<SessionExplanationEntry session={session} context={nextContext} loadEvidence={() => next} />)
    expect(screen.queryByText(/^(?:실제 힘든 정도 )?3\/10 · 직접 입력$/u)).toBeNull()
    expect(screen.getByText(/^(?:실제 힘든 정도 )?6\/10 · 직접 입력$/u)).toBeVisible()
    view.rerender(<SessionExplanationEntry session={session} context={nextContext} loadEvidence={() => current} />)
    expect(screen.queryByText(/^(?:실제 힘든 정도 )?3\/10 · 직접 입력$/u)).toBeNull()
    expect(screen.getByText("현재 훈련과 기록의 연결을 확인하지 못했어요.")).toBeVisible()
  })

  it.each(["absent", "failed"] as const)("distinguishes %s evidence access from zero linked journals", async (kind) => {
    const state = stateFixture()
    render(<SessionExplanationEntry session={state.activePlan.sessions[0]!}
      context={{ kind: "SAVED", plan: state.activePlan, generatedAt: state.generatedAt }}
      loadEvidence={kind === "absent" ? undefined : () => { throw new Error("unavailable") }} />)
    await userEvent.click(screen.getByRole("button", { name: "훈련 방법과 이유" }))
    await userEvent.click(screen.getByRole("tab", { name: "주기·기록" }))
    expect(screen.getByText(kind === "absent" ? "저장한 계획에서 연결된 일지를 확인할 수 있어요." : "기록을 불러오지 못했어요.")).toBeVisible()
    expect(screen.queryByText(/연결된 일지가 아직 없어요/u)).toBeNull()
  })

  it.each(["day", "slot", "role", "content"] as const)("rejects same-generation evidence for a different session %s", async (mismatch) => {
    const state = stateFixture()
    const session = state.activePlan.sessions[0]!
    const evidence = scope(state.activePlan.candidateId, state.generatedAt, 3)
    const changedSession: PlanSession = { ...session, role: "EASY", plannedEnergyIntent: "BASE_INTENT", prescription: { kind: "RPE_TIME_RANGE", durationMinutes: { minimum: 10, maximum: 15 }, rpe: { minimum: 1, maximum: 2 } } }
    const row = evidence.rows[0]!
    const wrongEvidence = { ...evidence, rows: [{ ...row,
      day: mismatch === "day" ? 2 : row.day,
      slot: mismatch === "slot" ? "PM" as const : row.slot,
      role: mismatch === "role" ? "QUALITY" as const : row.role,
    }] }
    render(<SessionExplanationEntry session={mismatch === "content" ? changedSession : session}
      context={{ kind: "SAVED", plan: state.activePlan, generatedAt: state.generatedAt }} loadEvidence={() => wrongEvidence} />)
    await userEvent.click(screen.getByRole("button", { name: "훈련 방법과 이유" }))
    await userEvent.click(screen.getByRole("tab", { name: "주기·기록" }))
    expect(screen.queryByText(/^(?:실제 힘든 정도 )?3\/10 · 직접 입력$/u)).toBeNull()
    expect(screen.getByText("현재 훈련과 기록의 연결을 확인하지 못했어요.")).toBeVisible()
    expect(screen.queryByText(/연결된 일지가 아직 없어요/u)).toBeNull()
  })

  it("restores each tab's scroll and does not reset a reselected tab", async () => {
    render(<SessionExplanationEntry session={paceSession()} />)
    await userEvent.click(screen.getByRole("button", { name: "훈련 방법과 이유" }))
    const panel = screen.getByRole("tabpanel")
    panel.scrollTop = 240
    await userEvent.click(screen.getByRole("tab", { name: "이유·근거" }))
    expect(Element.prototype.scrollTo).toHaveBeenLastCalledWith({ top: 0, behavior: "instant" })
    const termDetails = document.querySelector<HTMLDetailsElement>(".session-explanation__term")!
    await userEvent.click(termDetails.querySelector("summary")!)
    panel.scrollTop = 520
    await userEvent.click(screen.getByRole("tab", { name: "방법" }))
    expect(Element.prototype.scrollTo).toHaveBeenLastCalledWith({ top: 240, behavior: "instant" })
    panel.scrollTop = 240
    await userEvent.click(screen.getByRole("tab", { name: "이유·근거" }))
    expect(Element.prototype.scrollTo).toHaveBeenLastCalledWith({ top: 520, behavior: "instant" })
    expect(document.querySelector(".session-explanation__term")).toBe(termDetails)
    expect(termDetails.open).toBe(true)
    vi.mocked(Element.prototype.scrollTo).mockClear()
    await userEvent.click(screen.getByRole("tab", { name: "이유·근거" }))
    expect(Element.prototype.scrollTo).not.toHaveBeenCalled()
  })

  it("moves keyboard focus with the reason action and preserves roving tab navigation", async () => {
    render(<SessionExplanationEntry session={paceSession()} />)
    await userEvent.click(screen.getByRole("button", { name: "훈련 방법과 이유" }))
    screen.getByRole("button", { name: "이렇게 구성한 이유" }).focus()
    await userEvent.keyboard("{Enter}")
    expect(screen.getByRole("tab", { name: "이유·근거" })).toHaveFocus()
    expect(screen.getByRole("tabpanel")).toHaveAccessibleName("이유·근거")
    await userEvent.keyboard("{ArrowRight}")
    expect(screen.getByRole("tab", { name: "주기·기록" })).toHaveFocus()
    await userEvent.keyboard("{Home}{ArrowLeft}")
    expect(screen.getByRole("tab", { name: "주기·기록" })).toHaveFocus()
    expect(screen.getAllByRole("tab").filter(node => node.tabIndex === 0)).toHaveLength(1)
  })

  it("keeps glossary navigation in a separate tab without losing reader state or changing the prescription", async () => {
    const session = paceSession()
    const before = JSON.stringify(session)
    render(<SessionExplanationEntry session={session} />)
    const opener = screen.getByRole("button", { name: "훈련 방법과 이유" })
    await userEvent.click(opener)
    const metric = screen.getByRole("article", { name: "훈련 메모 미리보기" }).textContent
    expect(screen.queryByRole("checkbox", { name: "전문 보기" })).toBeNull()
    expect(screen.getByRole("article", { name: "훈련 메모 미리보기" })).toHaveTextContent(metric!)
    await userEvent.click(screen.getByRole("tab", { name: "이유·근거" }))
    const termDetails = document.querySelector<HTMLDetailsElement>(".session-explanation__term")!
    await userEvent.click(termDetails.querySelector("summary")!)
    const link = screen.getByRole("link", { name: "용어집에서 더 읽기 (새 탭)" })
    expect(link).toHaveAttribute("href", "?terms=1&term=vo2")
    expect(link).toHaveAttribute("target", "_blank")
    expect(link).toHaveAttribute("rel", "noopener noreferrer")
    // jsdom cannot open a browser tab; assert the retained reader on focus return.
    link.addEventListener("click", event => event.preventDefault(), { once: true })
    const panel = screen.getByRole("tabpanel")
    panel.scrollTop = 480
    await userEvent.click(link)
    fireEvent(window, new Event("blur"))
    fireEvent(window, new Event("focus"))
    expect(screen.getByRole("tab", { name: "이유·근거" })).toHaveAttribute("aria-selected", "true")
    expect(screen.queryByRole("checkbox", { name: "전문 보기" })).toBeNull()
    expect(termDetails.open).toBe(true)
    expect(panel.scrollTop).toBe(480)
    expect(link).toHaveFocus()
    fireEvent(screen.getByRole("dialog"), new Event("cancel", { cancelable: true }))
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
    expect(opener).toHaveFocus()
    expect(document.body.style.overflow).not.toBe("hidden")
    expect(JSON.stringify(session)).toBe(before)
  })

  it.each(["matching", "legacy"] as const)("preserves the %s explanation and method when journal lookup fails", async (kind) => {
    const state = stateFixture()
    const before = JSON.stringify(state)
    const receipt = kind === "matching" ? createExplanationReceipt(state.activePlan, state.generatedAt) : undefined
    render(<SessionExplanationEntry session={state.activePlan.sessions[0]!}
      context={{ kind: "SAVED", plan: state.activePlan, generatedAt: state.generatedAt, receipt }}
      loadEvidence={() => { throw new Error("synthetic lookup failure") }} />)
    await userEvent.click(screen.getByRole("button", { name: "훈련 방법과 이유" }))
    const method = screen.getByRole("article", { name: "훈련 메모 미리보기" })
    const originalMethod = method.textContent
    expect(method).toBeVisible()
    await userEvent.click(screen.getByRole("tab", { name: "이유·근거" }))
    if (kind === "legacy") expect(screen.getByText(/과거 선택 이유를 복원한 것은 아니에요/u)).toBeVisible()
    expect(screen.queryByText(/출시 예정/u)).toBeNull()
    await userEvent.click(screen.getByText("구성·회복의 이유와 근거"))
    if (kind === "matching") expect(screen.getByText("저장된 처방과 설명 버전이 일치해요.")).toBeVisible()
    for (const heading of ["목적", "에너지 공급", "거리·시간·강도·반복을 이렇게 정한 이유", "회복을 이렇게 넣은 이유", "이번 주기에서 맡는 역할", "기대와 한계", "실제로 사용한 내 정보", "연구·코칭 근거"]) {
      expect(screen.getByRole("heading", { name: heading })).toBeVisible()
    }
    await userEvent.click(screen.getByRole("tab", { name: "주기·기록" }))
    expect(screen.getByText("기록을 불러오지 못했어요.")).toBeVisible()
    await userEvent.click(screen.getByRole("tab", { name: "방법" }))
    expect(method).toBeVisible()
    expect(method.textContent).toBe(originalMethod)
    expect(JSON.stringify(state)).toBe(before)
  })

  it("collects the exact plan occurrence and never reads raw memo", () => {
    const state = stateFixture()
    const session = state.activePlan.sessions[0]!
    const draft = createPlannedSessionLogDraft(state, session, state.generatedAt)!
    const entry: PostSessionEntry = { id: "synthetic-journal", kind: "post-session", date: draft.date, savedAt: state.generatedAt, syncState: "local", system: "base", title: "", distanceKm: "", durationMin: "", avgPace: "", rpe: 3, memo: "", fieldProvenance: { rpe: { provenance: FIELD_PROVENANCE.explicit } }, plannedSessionLink: draft.link }
    Object.defineProperty(entry, "memo", { get: () => { throw new Error("raw memo read") } })
    expect(collectSessionExplanationEvidence([entry], state, session)?.rows[0]?.actualRpe).toBe(3)
    const next = { ...state, generatedAt: "2026-09-02T00:00:00.000Z" }
    expect(collectSessionExplanationEvidence([entry], next, session)?.rows).toEqual([])
    expect(collectSessionExplanationEvidence([entry], state, { ...session, slot: "PM" })).toBeNull()
  })
})
