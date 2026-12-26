import { initializeCanonicalJournalFixture } from "./test/canonical-journal-fixture"
import React from "react"
import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { getOracleTopic, ORACLE_TOPICS, type OracleTopicId } from "./domain/oracle-exploration"
import { setActiveLocalAccount } from "./domain/account/local-journal-ownership"
import * as athleteService from "./domain/account/account-athlete-record-service"
import * as oracleResults from "./domain/oracle-personal-result"
import { JOURNAL_STORAGE_KEY } from "./domain/journal-storage-keys"

vi.mock("./screens/Home", () => ({
  Home: ({ onOpenOracle }: { onOpenOracle: (topic: OracleTopicId) => void }) => (
    <section>
      <h1>홈 출발 화면</h1>
      <input aria-label="홈 화면 선택" defaultValue="" />
      <button type="button" onClick={() => onOpenOracle("level")}>홈 내 기록 분석</button>
    </section>
  ),
}))

vi.mock("./screens/LogEntry", () => ({
  LogEntry: () => <h1>새 일지 작성</h1>,
}))

vi.mock("./domain/oracle-personal-result", () => ({
  buildOraclePersonalResult: ({ topicId }: { topicId: OracleTopicId }) => ({
    status: "missing",
    headline: `${topicId} 개인 결과`,
    summary: "개인 기록이 아직 부족해요.",
    source: "계약 테스트 구조화 기록",
    rows: [],
    unit: "없음",
    detail: "테스트용 결과 설명입니다.",
    action: getOracleTopic(topicId).personalAction,
    actionLabel: "결과 행동",
    requiredInput: "필요한 구조화 기록",
    section: "summary",
    fingerprint: null,
  }),
}))

// Navigation tests isolate the deterministic example from personal source-read assertions.
vi.mock("./domain/oracle-demo-scenario", () => ({
  buildOracleDemoTopicResult: (topicId: OracleTopicId) => ({ status: "ready", headline: `${topicId} 가상 예시 결과`,
    summary: "동일한 가상 이력", source: "가상 예시 · 2026-04~2026-09", rows: [{ label: "가상 기록", value: 4, valueLabel: "4건" }],
    unit: "건", detail: "구조화 예시", action: "trends", actionLabel: "내 기록 보기", fingerprint: null }),
}))

vi.mock("./DeferredMobileScreens", async () => {
  const { OracleExplore } = await import("./screens/OracleExplore")
  return {
    DeferredMobileScreens: {
      OracleExplore,
      Trends: ({ onOpenOracle }: { onOpenOracle: (topic: OracleTopicId) => void }) => (
        <section>
          <h1>분석 출발 화면</h1>
          <input aria-label="분석 화면 선택" defaultValue="" />
          <button type="button" onClick={() => onOpenOracle("compare")}>분석 훈련 비교 예시</button>
        </section>
      ),
      AthleteRecords: ({ onBack, onSaved, backLabel = "계획으로" }: {
        onBack: () => void
        onSaved?: (() => void) | undefined
        backLabel?: string | undefined
      }) => <>
        <h1>내 종목 기록</h1>
        <button type="button" onClick={onBack}>{backLabel}</button>
        {onSaved && <button type="button" onClick={onSaved}>기록 저장 완료</button>}
      </>,
      JournalArchive: () => <h1>지난 일지</h1>,
      PlanBeta: () => <h1>내 훈련 계획</h1>,
      PlanProposalInbox: () => null,
    },
  }
})

import { AppShell } from "./AppShell"

beforeEach(async () => {
  setActiveLocalAccount(null)
  window.localStorage.clear()
  window.sessionStorage.clear()
  await initializeCanonicalJournalFixture()
  window.history.replaceState(null, "", "/?app=1")
})

afterEach(cleanup)

function mainTabs() {
  return within(screen.getByRole("navigation", { name: "주 탭" }))
}
function oracleTabs() { return within(screen.getByRole("navigation", { name: "오라클 메뉴" })) }

function storageSnapshot(storage: Storage) {
  return Object.fromEntries(Array.from({ length: storage.length }, (_, index) => {
    const key = storage.key(index)!
    return [key, storage.getItem(key)]
  }))
}

describe("AppShell oracle exploration navigation", () => {
  it("opens the personal empty result from Home and shows examples only after explicit selection", async () => {
    const user = userEvent.setup()
    render(<AppShell />)
    await user.click(screen.getByRole("button", { name: "홈 내 기록 분석" }))
    expect(screen.getByRole("button", { name: "내 기록" })).toHaveAttribute("aria-pressed", "true")
    expect(screen.getByRole("heading", { name: "level 개인 결과" })).toBeVisible()
    expect(screen.queryByRole("heading", { name: "level 가상 예시 결과" })).toBeNull()
    await user.click(screen.getByRole("button", { name: "예시" }))
    expect(screen.getByRole("heading", { name: "level 가상 예시 결과" })).toBeVisible()
    expect(screen.getByText("내 기록을 분석한 결과가 아니에요")).toBeVisible()
  })
  it.each(["LOADING", "FAILED"] as const)("uses the actual athlete-record recovery boundary for a %s level read", async status => {
    const user = userEvent.setup()
    vi.spyOn(athleteService, "accountAthleteRecordsEnabled").mockReturnValue(true)
    vi.spyOn(athleteService, "readAccountAthleteRecordsState").mockReturnValue({
      status, ownerId: "account-a", records: [], confirmed: false, documentId: null, serverRevision: null,
    })
    render(<AppShell />)
    act(() => setActiveLocalAccount("account-a"))
    await user.click(screen.getByRole("button", { name: "홈 내 기록 분석" }))

    expect(screen.queryByRole("button", { name: "다시 확인" })).toBeNull()
    if (status === "LOADING") {
      expect(screen.getByRole("status")).toHaveTextContent("계정의 경기 기록을 불러오고 있어요.")
      expect(screen.queryByRole("button", { name: "경기 기록 확인" })).toBeNull()
      return
    }

    expect(screen.getByRole("alert")).toHaveTextContent("계정의 경기 기록을 확인하지 못했어요.")
    for (let attempt = 0; attempt < 2; attempt += 1) {
      await user.click(screen.getByRole("button", { name: "경기 기록 확인" }))
      expect(screen.getByRole("heading", { name: "내 종목 기록" })).toBeVisible()
      await user.click(screen.getByRole("button", { name: "오라클로" }))
      expect(screen.getByRole("alert")).toHaveTextContent("계정의 경기 기록을 확인하지 못했어요.")
      expect(screen.queryByRole("button", { name: "다시 확인" })).toBeNull()
      expect(screen.queryByText("level 개인 결과")).toBeNull()
    }
  })

  it("refreshes an open level result after online records arrive without navigation", async () => {
    const user = userEvent.setup()
    vi.spyOn(athleteService, "accountAthleteRecordsEnabled").mockReturnValue(true)
    const read = vi.spyOn(athleteService, "readAccountAthleteRecordsState").mockReturnValue({
      status: "LOADING", ownerId: "account-a", records: [], confirmed: false, documentId: null, serverRevision: null,
    })
    const build = vi.spyOn(oracleResults, "buildOraclePersonalResult")
    render(<AppShell />)
    act(() => setActiveLocalAccount("account-a"))
    await user.click(screen.getByRole("button", { name: "홈 내 기록 분석" }))
    expect(screen.getByText("계정의 경기 기록을 불러오고 있어요.")).toBeVisible()
    const record = { schemaVersion: 1 as const, id: "late", purpose: "PERSONAL_BEST" as const, eventDistanceM: 5000,
      performanceSeconds: 1000, achievedOn: "2024-03-10", seasonId: null, enteredBy: "ATHLETE" as const,
      verificationState: "SELF_REPORTED" as const, sourceRef: "athlete-record:late", savedAt: "2026-07-27T03:00:00.000Z" }
    read.mockReturnValue({ status: "READY", ownerId: "account-a", records: [record], confirmed: true, documentId: "synthetic", serverRevision: 1 })
    act(() => window.dispatchEvent(new Event(athleteService.ACCOUNT_ATHLETE_RECORD_EVENT)))
    expect(screen.queryByText("계정의 경기 기록을 불러오고 있어요.")).toBeNull()
    expect(build).toHaveBeenLastCalledWith(expect.objectContaining({ athleteRecords: [record] }))
    expect(screen.getByRole("combobox", { name: "살펴볼 주제" })).toBeVisible()
  })
  it.each([
    { origin: "홈", heading: "홈 출발 화면", openLabel: "홈 내 기록 분석", topic: "level", next: "focus" },
    { origin: "분석", heading: "분석 출발 화면", openLabel: "분석 훈련 비교 예시", topic: "compare", next: "change" },
  ] as const)("opens from $origin and browser Back restores the previous topic then the untouched origin", async ({ origin, heading, openLabel, topic, next }) => {
    const user = userEvent.setup()
    const tabLabel = origin === "분석" ? "오라클" : origin
    render(<AppShell />)
    if (origin === "분석") await user.click(mainTabs().getByRole("button", { name: "오라클" }))
    if (origin === "분석") await user.type(screen.getByRole("textbox", { name: `${origin} 화면 선택` }), "선택 유지")

    await user.click(screen.getByRole("button", { name: openLabel }))
    if (origin === "홈") await user.click(screen.getByRole("button", { name: "예시" }))

    expect(screen.getByRole("heading", { name: `${topic} 가상 예시 결과` })).toBeVisible()
    expect(screen.getByText("내 기록을 분석한 결과가 아니에요")).toBeVisible()
    expect(screen.queryByRole("heading", { name: heading })).not.toBeInTheDocument()
    expect(window.location.search).toBe("?app=1")
    expect(oracleTabs().getAllByRole("button").map(button => button.textContent)).toEqual([
      "나가기", "분석", "취향", "읽을거리",
    ])
    expect(oracleTabs().getByRole("button", { name: "분석" })).toHaveAttribute("aria-current", "page")

    await user.selectOptions(screen.getByRole("combobox", { name: "살펴볼 주제" }), next)
    expect(screen.getByRole("heading", { name: `${next} 가상 예시 결과` })).toBeVisible()

    act(() => window.history.back())
    await waitFor(() => expect(screen.getByRole("combobox", { name: "살펴볼 주제" })).toHaveValue(topic))
    expect(screen.getByRole("heading", { name: `${topic} 가상 예시 결과` })).toBeVisible()

    act(() => window.history.back())
    await waitFor(() => expect(screen.getByRole("heading", { name: heading })).toBeVisible())
    if (origin === "분석") expect(screen.getByRole("textbox", { name: `${origin} 화면 선택` })).toHaveValue("선택 유지")
    else await waitFor(() => expect(screen.getByRole("button", { name: openLabel })).toHaveFocus())
    expect(screen.queryByRole("combobox", { name: "살펴볼 주제" })).not.toBeInTheDocument()
    expect((origin === "분석" ? oracleTabs() : mainTabs()).getByRole("button", { name: origin === "분석" ? "분석" : tabLabel })).toHaveAttribute("aria-current", "page")
  })

  it.each([
    { topicId: "level", action: "records", heading: "내 종목 기록", tab: "훈련" },
    { topicId: "focus", action: "journal", heading: "지난 일지", tab: "일지" },
    { topicId: "priority", action: "plan", heading: "내 훈련 계획", tab: "훈련" },
    { topicId: "mix", action: "trends", heading: "분석 출발 화면", tab: "오라클" },
  ] as const)("routes the $action personal action to its actual destination", async ({ topicId, action, heading, tab }) => {
    const user = userEvent.setup()
    render(<AppShell />)
    await user.click(screen.getByRole("button", { name: "홈 내 기록 분석" }))
    await user.selectOptions(screen.getByRole("combobox", { name: "살펴볼 주제" }), topicId)
    const topic = getOracleTopic(topicId)
    expect(topic.personalAction).toBe(action)

    await user.click(screen.getByRole("button", { name: "결과 행동" }))

    expect(screen.getByRole("heading", { name: heading })).toBeVisible()
    expect(screen.queryByRole("combobox", { name: "살펴볼 주제" })).not.toBeInTheDocument()
    expect(screen.queryByRole("heading", { name: "새 일지 작성" })).not.toBeInTheDocument()
    const destinationNav = tab === "일지" ? within(screen.getByRole("navigation", { name: "일지 메뉴" })) : tab === "오라클" ? oracleTabs() : mainTabs()
    expect(destinationNav.getByRole("button", { name: tab === "오라클" ? "분석" : tab })).toHaveAttribute("aria-current", "page")
  })

  it("keeps active domain reselect a no-op and exits a directly targeted example to Home", async () => {
    const user = userEvent.setup()
    render(<AppShell />)
    await user.click(screen.getByRole("button", { name: "홈 내 기록 분석" }))

    await user.click(oracleTabs().getByRole("button", { name: "분석" }))
    expect(screen.getByRole("combobox", { name: "살펴볼 주제" })).toBeVisible()
    await user.click(oracleTabs().getByRole("button", { name: "오라클 나가기" }))
    await waitFor(() => expect(screen.getByRole("heading", { name: "홈 출발 화면" })).toBeVisible())
    expect(screen.queryByRole("combobox", { name: "살펴볼 주제" })).not.toBeInTheDocument()
    expect(mainTabs().getByRole("button", { name: "홈" })).toHaveAttribute("aria-current", "page")
  })

  it("returns to the original topic after athlete-records save", async () => {
    const user = userEvent.setup()
    render(<AppShell />)
    await user.click(screen.getByRole("button", { name: "홈 내 기록 분석" }))
    await user.click(screen.getByRole("button", { name: "결과 행동" }))
    expect(screen.getByRole("heading", { name: "내 종목 기록" })).toBeVisible()

    await user.click(screen.getByRole("button", { name: "기록 저장 완료" }))
    expect(screen.getByRole("heading", { name: "level 개인 결과" })).toBeVisible()
    expect(screen.getByRole("button", { name: "결과 행동" })).toBeVisible()
  })

  it("does not carry a personal-result mode across account scope changes", async () => {
    const user = userEvent.setup()
    render(<AppShell />)
    await user.click(screen.getByRole("button", { name: "홈 내 기록 분석" }))
    await user.click(screen.getByRole("button", { name: "결과 행동" }))
    expect(screen.getByRole("heading", { name: "내 종목 기록" })).toBeVisible()
    expect(screen.getByRole("button", { name: "오라클로" })).toBeVisible()
    expect(screen.getByRole("button", { name: "기록 저장 완료" })).toBeVisible()

    act(() => setActiveLocalAccount("different-account"))
    expect(screen.queryByRole("button", { name: "기록 저장 완료" })).not.toBeInTheDocument()
    expect(screen.queryByRole("button", { name: "오라클로" })).not.toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "계획으로" }))
    await waitFor(() => expect(screen.getByRole("heading", { name: "내 훈련 계획" })).toBeVisible())
    expect(screen.queryByRole("heading", { name: "level 개인 결과" })).not.toBeInTheDocument()
    expect(screen.queryByRole("button", { name: "결과 행동" })).not.toBeInTheDocument()
  })

  it("does not reopen an abandoned topic over another tab after browser Back", async () => {
    const user = userEvent.setup()
    render(<AppShell />)
    await user.click(screen.getByRole("button", { name: "홈 내 기록 분석" }))
    await user.selectOptions(screen.getByRole("combobox", { name: "살펴볼 주제" }), "focus")
    await user.click(oracleTabs().getByRole("button", { name: "오라클 나가기" }))
    await screen.findByRole("heading", { name: "홈 출발 화면" })
    await user.click(mainTabs().getByRole("button", { name: "훈련" }))
    expect(screen.getByRole("heading", { name: "내 훈련 계획" })).toBeVisible()

    // Back leaves the plan for Home, and neither this step nor the next one brings the topic back.
    for (let step = 0; step < 2; step += 1) {
      const popped = new Promise<void>(resolve => {
        window.addEventListener("popstate", () => resolve(), { once: true })
      })
      await act(async () => {
        window.history.back()
        await popped
      })
      expect(screen.getByRole("heading", { name: "홈 출발 화면" })).toBeVisible()
      expect(screen.queryByRole("combobox", { name: "살펴볼 주제" })).not.toBeInTheDocument()
    }
  })

  it.each(["mix", "compare", "change", "focus", "priority"] as const)("keeps the %s example action in read-status mode while journal reading fails", async topicId => {
    const user = userEvent.setup()
    const originalRead = Storage.prototype.getItem
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(function(this: Storage, key: string) {
      if (key === JOURNAL_STORAGE_KEY) throw new Error("synthetic journal read failure")
      return originalRead.call(this, key)
    })
    render(<AppShell />)
    await user.click(screen.getByRole("button", { name: "홈 내 기록 분석" }))
    await user.selectOptions(screen.getByRole("combobox", { name: "살펴볼 주제" }), topicId)
    await user.click(screen.getByRole("button", { name: "예시" }))
    expect(screen.getByRole("heading", { name: `${topicId} 가상 예시 결과` })).toBeVisible()
    expect(screen.queryByRole("button", { name: "결과 행동" })).toBeNull()

    await user.click(screen.getByRole("button", { name: "내 기록 확인" }))
    expect(screen.getByText("기록을 모두 확인하지 못했어요. 다시 확인한 뒤 결과를 볼 수 있어요.")).toBeVisible()
    expect(screen.queryByRole("button", { name: "결과 행동" })).toBeNull()
    expect(screen.queryByRole("heading", { name: /^(새 일지 작성|내 훈련 계획|지난 일지)$/u })).toBeNull()
  })

  it("browses every sample and follows its next topic without writing personal storage", async () => {
    const user = userEvent.setup()
    window.localStorage.setItem("oracle-contract-existing-data", "keep-local")
    window.sessionStorage.setItem("oracle-contract-existing-data", "keep-session")
    render(<AppShell />)
    const localBefore = storageSnapshot(window.localStorage)
    const sessionBefore = storageSnapshot(window.sessionStorage)
    const write = vi.spyOn(Storage.prototype, "setItem")
    const remove = vi.spyOn(Storage.prototype, "removeItem")
    const clear = vi.spyOn(Storage.prototype, "clear")

    await user.click(screen.getByRole("button", { name: "홈 내 기록 분석" }))
    await user.click(screen.getByRole("button", { name: "예시" }))
    for (const topic of ORACLE_TOPICS) {
      await user.selectOptions(screen.getByRole("combobox", { name: "살펴볼 주제" }), topic.id)
      expect(screen.getByRole("heading", { name: `${topic.id} 가상 예시 결과` })).toBeVisible()
      expect(screen.getByText("내 기록을 분석한 결과가 아니에요")).toBeVisible()
    }
    const lastTopic = ORACLE_TOPICS[ORACLE_TOPICS.length - 1]!
    await user.click(screen.getByRole("button", { name: new RegExp(lastTopic.nextLabel) }))
    expect(screen.getByRole("combobox", { name: "살펴볼 주제" })).toHaveValue(lastTopic.nextId)
    await user.click(oracleTabs().getByRole("button", { name: "오라클 나가기" }))

    expect(await screen.findByRole("heading", { name: "홈 출발 화면" })).toBeVisible()
    expect(write.mock.calls.filter(([key]) => key !== "__to_probe__")).toHaveLength(0)
    expect(remove.mock.calls.filter(([key]) => key !== "__to_probe__")).toHaveLength(0)
    expect(clear).not.toHaveBeenCalled()
    expect(storageSnapshot(window.localStorage)).toEqual(localBefore)
    expect(storageSnapshot(window.sessionStorage)).toEqual(sessionBefore)
  })
})
