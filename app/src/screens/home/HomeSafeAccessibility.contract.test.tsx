import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { todayISO, type JournalEntry } from "../../domain/journal-store"
import { compactDate, isoShift } from "../../domain/dates"
import type { TrainingHomeViewModel } from "../../domain/home-view-model"
import { JOURNAL_STORAGE_KEY } from "../../domain/journal-storage-keys"
import { activePlanBetaStorageKey, savePlanBetaState } from "../../domain/plan-beta-store"
import { stateFixture } from "../../domain/plan-beta-store.test-fixture"
import { initializeCanonicalJournalFixture } from "../../test/canonical-journal-fixture"
import { Home } from "../Home"
import { TrainingHome } from "./TrainingHome"

const projection = vi.hoisted(() => ({ status: "IDLE" }))
vi.mock("../../domain/account/account-journal-projection", async importOriginal => ({
  ...await importOriginal<typeof import("../../domain/account/account-journal-projection")>(),
  accountJournalProjectionStatus: () => projection.status,
}))
const STORAGE_KEY = JOURNAL_STORAGE_KEY
const RECENT_ENTRY = {
  id: "recent-session", kind: "post-session", date: "2026-07-14",
  savedAt: "2026-07-14T08:00:00.000Z", syncState: "local", system: "lt",
  title: "시드 템포런", distanceKm: "8", durationMin: "40", avgPace: "5:00",
  rpe: 6, memo: "비공개 원문", memoPurpose: "PRIVATE_SELF_ONLY",
} satisfies JournalEntry
const EVENING = {
  id: "private-evening", kind: "evening", date: "2026-07-14",
  savedAt: "2026-07-14T21:00:00.000Z", syncState: "local",
  sleepH: 0, sleepQuality: 0, weightKg: "", restingHr: "",
  painParts: {}, mood: 0, note: "저녁 비공개 원문", memoPurpose: "PRIVATE_SELF_ONLY",
} satisfies JournalEntry
const TRAINING = {
  homeMode: "TRAINING", todayMessage: "아직 오늘 기록이 없어요.", todayRecordCount: 0,
  journalSummary: "아직 기록이 없어요", flowSummary: "", planSummary: "저장된 계획 · 3개 일정",
  analysisSummary: "기록이 쌓이면 변화를 볼 수 있어요", showMinjiPrompt: true, briefing: "",
  nextTraining: {
    date: "2026-07-14", laterSameDaySession: null,
    session: { day: 1, slot: "PM", role: "QUALITY", plannedEnergyIntent: "LT_INTENT",
      prescription: { kind: "RPE_TIME_RANGE", rpe: { minimum: 5, maximum: 6 },
        durationMinutes: { minimum: 25, maximum: 40 } } },
  },
} satisfies TrainingHomeViewModel

afterEach(cleanup)
beforeEach(async () => {
  projection.status = "IDLE"
  localStorage.clear()
  await initializeCanonicalJournalFixture()
  localStorage.setItem(STORAGE_KEY, JSON.stringify([RECENT_ENTRY]))
})

describe("home hub destinations and information", () => {
  it("groups several kinds of journal into one dated destination without exposing private text", () => {
    localStorage.setItem(STORAGE_KEY, JSON.stringify([
      RECENT_ENTRY, { ...RECENT_ENTRY, id: "pm-session" }, EVENING,
      { ...RECENT_ENTRY, id: "older", date: "2026-07-13" },
    ]))
    const onOpenDay = vi.fn(), onOpenArchive = vi.fn()
    render(<Home onOpenDay={onOpenDay} onOpenArchive={onOpenArchive} />)
    const day = screen.getByRole("button", { name: "2026년 7월 14일 기록 3개 보기 · 훈련 2 · 컨디션·메모 1" })
    expect(day).toHaveTextContent("7월 14일 · 기록 3개")
    expect(day).not.toHaveAccessibleDescription()
    fireEvent.click(day)
    fireEvent.click(screen.getByRole("button", { name: "전체 일지" }))
    expect(onOpenDay).toHaveBeenCalledWith("2026-07-14")
    expect(onOpenArchive).toHaveBeenCalledOnce()
    expect(screen.queryAllByRole("button", { name: /기록 3개 보기/ })).toHaveLength(1)
    expect(document.body.textContent).not.toContain("비공개 원문")
    expect(screen.queryByRole("button", { name: /비공개 원문/ })).toBeNull()
  })

  it("keeps imported provenance on a grouped day without implying every entry is account-saved", () => {
    localStorage.setItem(STORAGE_KEY, JSON.stringify([{
      ...RECENT_ENTRY,
      fieldProvenance: { distanceKm: { provenance: "DERIVED", derivedFrom: ["import:activity-file"], derivationRuleId: "import.activity-file.v1" } },
    }]))
    render(<Home />)
    const day = screen.getByRole("button", { name: /2026년 7월 14일 기록 1개 보기/ })
    expect(day).toHaveTextContent("가져온 기록 포함")
    expect(day).toHaveAccessibleDescription("가져온 기록 포함")
    expect(day).not.toHaveTextContent("계정 보관")
  })

  it("keeps learning and decorating visible while detailed rewards and graphs leave home", () => {
    const learn = vi.fn(), decorate = vi.fn(), openOracle = vi.fn()
    render(<Home onWriteLog={vi.fn()} onOpenContent={learn} onOpenRewards={decorate} onOpenOracle={openOracle} />)
    expect(screen.getByRole("button", { name: "운동 내용도 기록하기" })).toBeVisible()
    expect(screen.getByRole("textbox", { name: "오늘의 메모" })).toBeVisible()
    expect(screen.queryByRole("button", { name: /훈련 계획 받기/ })).toBeNull()
    const analysis = screen.getByRole("button", { name: "경기 기록 비교" })
    const recent = screen.getByRole("region", { name: "최근 하루 기록" })
    expect(recent.compareDocumentPosition(analysis) & Node.DOCUMENT_POSITION_FOLLOWING).not.toBe(0)
    fireEvent.click(analysis)
    expect(openOracle).toHaveBeenCalledWith("level")
    expect(screen.queryByRole("button", { name: /훈련량·변화 보기/ })).toBeNull()
    const learning = screen.getByRole("button", { name: "훈련법 읽기" })
    const decorating = screen.getByRole("button", { name: "일지 꾸미기" })
    expect(learning).toBeVisible(); expect(learning.closest("details")).toBeNull()
    expect(decorating).toBeVisible(); expect(decorating.closest("details")).toBeNull()
    fireEvent.click(learning)
    fireEvent.click(decorating)
    expect(learn).toHaveBeenCalledOnce()
    expect(decorate).toHaveBeenCalledOnce()
    expect(screen.queryByRole("region", { name: "기록 습관" })).toBeNull()
    expect(screen.queryByText(/꾸미기 보관함/)).toBeNull()
    expect(document.querySelector(".energy-ledger")).toBeNull()
  })

  it("keeps another recording action after today's first entry without marking all training complete", () => {
    const today = todayISO()
    localStorage.setItem(STORAGE_KEY, JSON.stringify([{ ...RECENT_ENTRY, date: today, savedAt: today + "T08:00:00.000Z" }]))
    const onOpenDay = vi.fn(), onWriteLog = vi.fn()
    render(<Home onOpenDay={onOpenDay} onWriteLog={onWriteLog} />)
    expect(screen.getByRole("button", { name: "남긴 기록 1개" })).toBeVisible()
    expect(screen.getByRole("button", { name: "운동 내용도 기록하기" })).toBeVisible()
    expect(screen.getByRole("textbox", { name: "오늘의 메모" })).toBeVisible()
    expect(screen.queryByRole("region", { name: "오늘의 기분 몸 상태 날씨" })).toBeNull()
    expect(screen.queryByText("오늘 훈련을 모두 마쳤어요")).toBeNull()
    fireEvent.click(screen.getByRole("button", { name: "남긴 기록 1개" }))
    fireEvent.click(screen.getByRole("button", { name: "운동 내용도 기록하기" }))
    expect(onOpenDay).toHaveBeenCalledWith(today)
    expect(onWriteLog).toHaveBeenCalledWith("quick-session")
  })

  it("preserves the exact saved next training and the optional same-day follow-up", () => {
    const openNext = vi.fn(), openPlan = vi.fn()
    const model = { ...TRAINING, trainingDays: [{ date: "2026-07-14", sessions: [{ session: TRAINING.nextTraining.session, progress: null }] }], nextTraining: { ...TRAINING.nextTraining, laterSameDaySession: {
      ...TRAINING.nextTraining.session, role: "EASY", plannedEnergyIntent: "RECOVERY_INTENT",
    } } } satisfies TrainingHomeViewModel
    render(<TrainingHome model={model} onOpenNextTraining={openNext} onOpenPlan={openPlan} />)
    const next = screen.getByRole("article", { name: "오늘 훈련" })
    expect(next).toHaveTextContent(/오후.*템포 훈련/s)
    // Legacy quality instructions stay explicit; the redundant footer is removed.
    expect(next).toHaveTextContent(/전체 25–40분\s*힘든 정도 5–6\/10/)
    expect(next).not.toHaveTextContent("오후 훈련도 있어요")
    expect(model.nextTraining.laterSameDaySession).not.toBeNull()
    expect(model.nextTraining.session.prescription).toEqual(TRAINING.nextTraining.session.prescription)
    fireEvent.click(screen.getByRole("button", { name: "훈련 계획" }))
    expect(openNext).not.toHaveBeenCalled()
    expect(openPlan).toHaveBeenCalledOnce()
  })

  it("keeps explicit pain above the primary task and rejects imported derived pain as before", () => {
    const pain = { ...EVENING, memoPurpose: undefined, note: "", date: todayISO(), painParts: { knee: 5 } }
    localStorage.setItem(STORAGE_KEY, JSON.stringify([{ ...pain, fieldProvenance: {
      painParts: { provenance: "DERIVED", derivedFrom: ["import:activity-file"], derivationRuleId: "import.activity-file.v1" },
    } }]))
    const view = render(<Home />)
    expect(screen.queryByTestId("home-pain-review")).toBeNull()
    view.unmount()
    localStorage.setItem(STORAGE_KEY, JSON.stringify([{ ...pain, fieldProvenance: { painParts: { provenance: "EXPLICIT" } } }]))
    render(<Home />)
    const notice = screen.getByTestId("home-pain-review")
    expect(notice).toBeVisible()
    expect(notice.closest("details")).toBeNull()
    expect(notice.compareDocumentPosition(screen.getByRole("heading", { name: "훈련과 기록" })) & Node.DOCUMENT_POSITION_FOLLOWING).not.toBe(0)
  })

  it.each([[1, false], [30, false], [0, true], [-13, true], [-14, false]] as const)("includes only observed dates in the recent fourteen-day pain notice (offset %i)", (offset, visible) => {
    const pain = { ...EVENING, date: isoShift(todayISO(), offset), note: "", memoPurpose: undefined,
      painParts: { knee: 4 }, fieldProvenance: { painParts: { provenance: "EXPLICIT" } } }
    const original = JSON.stringify([pain])
    localStorage.setItem(STORAGE_KEY, original)
    render(<Home />)
    expect(screen.queryByTestId("home-pain-review") !== null).toBe(visible)
    expect(localStorage.getItem(STORAGE_KEY)).toBe(original)
  })

  it.each([
    [0, 4, "EXPLICIT", true],
    [-1, 4, "EXPLICIT", true],
    [-13, 4, "EXPLICIT", true],
    [-14, 4, "EXPLICIT", false],
    [1, 4, "EXPLICIT", false],
    [0, 3, "EXPLICIT", false],
    [0, 4, "DERIVED", false],
  ] as const)("checks post-session pain on day %i at level %i from %s", (offset, level, source, visible) => {
    const date = isoShift(todayISO(), offset)
    const session = {
      ...RECENT_ENTRY, date, savedAt: `${date}T08:00:00.000Z`,
      painCheckStatus: "SIGNAL_REPORTED", painParts: { rKnee: level },
      fieldProvenance: {
        painCheckStatus: { provenance: "EXPLICIT" },
        painParts: source === "EXPLICIT" ? { provenance: source } : {
          provenance: source, derivedFrom: ["import:activity-file"], derivationRuleId: "import.activity-file.v1",
        },
      },
    } satisfies JournalEntry
    const original = JSON.stringify([session])
    localStorage.setItem(STORAGE_KEY, original)
    const { container } = render(<Home />)
    expect(container.innerHTML).not.toContain(session.memo)
    expect(localStorage.getItem(STORAGE_KEY)).toBe(original)
    const notice = screen.queryByTestId("home-pain-review")
    if (!visible) {
      expect(notice).toBeNull()
      return
    }
    expect(notice).toBeVisible()
    expect(notice).toHaveAttribute("role", "alert")
    expect(notice).toHaveTextContent(compactDate(date))
    expect(notice).toHaveTextContent("통증 4 이상")
  })

  it.each(["PAIN_CHECKIN", "RESTED", "COMPLETED", "SKIPPED"] as const)(
    "shows the ordinary plan's previous-day %s reminder only for a pain check", state => {
      const yesterday = isoShift(todayISO(), -1)
      const plan = { ...stateFixture(), generatedAt: yesterday + "T00:00:00.000Z",
        progress: [{ sessionDay: 1, sessionSlot: "AM", state }] }
      expect(savePlanBetaState(plan).ok).toBe(true)
      const original = localStorage.getItem(activePlanBetaStorageKey())
      render(<Home />)
      const notice = screen.queryByText(/계획에 통증 확인 기록이 있어요/u)
      if (state === "PAIN_CHECKIN") {
        expect(notice).toBeVisible()
        expect(notice).toHaveAttribute("role", "alert")
        expect(notice?.closest("details")).toBeNull()
        expect(notice!.compareDocumentPosition(screen.getByRole("heading", { name: "훈련과 기록" })) & Node.DOCUMENT_POSITION_FOLLOWING).not.toBe(0)
      } else expect(notice).toBeNull()
      expect(screen.queryByTestId("home-pain-review")).toBeNull()
      expect(localStorage.getItem(activePlanBetaStorageKey())).toBe(original)
    },
  )

  it.each(["PENDING", "FAILED", "REJECTED", "CONFLICT"])("exposes %s storage state with a direct account action", status => {
    projection.status = status
    const onOpenAccount = vi.fn()
    render(<Home onOpenAccount={onOpenAccount} />)
    const action = screen.getByRole("button", { name: "계정 저장 상태 확인" })
    expect(action.closest("details")).toBeNull()
    fireEvent.click(action)
    expect(onOpenAccount).toHaveBeenCalledOnce()
  })

  it("offers a clear first record, plan, and honestly named example without empty data panels", async () => {
    localStorage.clear()
    await initializeCanonicalJournalFixture()
    const onWriteLog = vi.fn(), onOpenPlan = vi.fn(), onOpenGuide = vi.fn()
    render(<Home onWriteLog={onWriteLog} onOpenPlan={onOpenPlan} onOpenGuide={onOpenGuide} />)
    fireEvent.click(screen.getByRole("button", { name: "운동 내용도 기록하기" }))
    fireEvent.click(screen.getByRole("button", { name: "훈련 계획" }))
    expect(screen.queryByRole("button", { name: "일지 예시 보기" })).toBeNull()
    expect(onWriteLog).toHaveBeenCalledWith("quick-session")
    expect(onOpenPlan).toHaveBeenCalledOnce()
    expect(onOpenGuide).not.toHaveBeenCalled()
    expect(screen.queryByRole("region", { name: "최근 하루 기록" })).toBeNull()
    expect(screen.queryByRole("region", { name: "기록 습관" })).toBeNull()
  })

  it("keeps one named journal action without mounting or overwriting legacy daily context", () => {
    const legacy = JSON.stringify({ "2026-07-14": { date: "2026-07-14", mood: "GOOD", body: "NORMAL", weather: "SUNNY" } })
    localStorage.setItem("trainoracle.daily-context.v1", legacy)
    const write = vi.fn()
    render(<Home onWriteLog={write} />)
    expect(screen.getByRole("textbox", { name: "오늘의 메모" })).toBeVisible()
    expect(write).not.toHaveBeenCalled()
    expect(screen.queryByRole("region", { name: "오늘의 기분 몸 상태 날씨" })).toBeNull()
    expect(localStorage.getItem("trainoracle.daily-context.v1")).toBe(legacy)
  })
})
