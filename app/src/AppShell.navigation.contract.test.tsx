import { useState } from "react"
import { useTaskFlowBack } from "./hooks/useTaskFlowBack"
import { initializeCanonicalJournalFixture } from "./test/canonical-journal-fixture"
import { act, cleanup, render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"
import { AppShell } from "./AppShell"
import { registerUnsavedDraftGuard } from "./domain/unsaved-draft-navigation"
import { setActiveLocalAccount } from "./domain/account/local-journal-ownership"
import { enterPlanWithoutRecord } from "./screens/plan-beta/instant-plan.test-helper"
import { PLAN_BETA_STORAGE_KEY } from "./domain/plan-beta-store"
import { hasPendingBrowserBackLayer } from "./navigation/browserNavigation"
import * as verifiedAccountScope from "./domain/account/verified-account-scope"

vi.mock("./screens/Account", () => ({
  Account: ({ onBack, initialAuthMode }: { onBack?: () => void; initialAuthMode?: string }) => {
    const [settings, setSettings] = useState(false)
    useTaskFlowBack({ enabled: settings, onBack: () => setSettings(false) })
    return <>
      <h1>합성 계정 화면</h1>
      <span data-testid="account-entry-mode">{initialAuthMode}</span>
      {settings && <h2>합성 워치 설정</h2>}
      <button type="button" onClick={() => setSettings(true)}>워치 설정 열기</button>
      <button type="button" onClick={() => setActiveLocalAccount("synthetic-connection-owner")}>합성 로그인 완료</button>
      <button type="button" onClick={onBack}>계정 화면 닫기</button>
    </>
  },
}))

// Transform lazy destinations outside the 1s interaction query timeout. Real
// loading, focus and scroll remain covered by the isolated browser paths.
beforeAll(async () => { await Promise.all([
  import("./screens/PlanBeta"), import("./screens/More"),
  import("./screens/ImportActivities"), import("./screens/AthleteRecords"),
  import("./screens/Trends"), import("./screens/OracleProfileV2"),
]) }, 60000)

beforeEach(async () => {
  window.localStorage.clear()
  window.sessionStorage.clear()
  await initializeCanonicalJournalFixture()
  window.history.replaceState(null, "", "/?app=1")
})

afterEach(async () => {
  cleanup()
  await Promise.resolve()
  // Unmounting a native Back layer consumes its entry asynchronously. Do not
  // let that queued POP navigate the following test's fresh application.
  await waitFor(() => expect(hasPendingBrowserBackLayer()).toBe(false), { timeout: 5000 })
  vi.unstubAllEnvs()
})

describe("AppShell origin-preserving navigation", { timeout: 15000 }, () => {
  it.each(["기록 보관", "백업·복원·휴지통", "앱 정보·개인정보·문의"])("restores %s's More opener and scroll across keyed reader remounts", async name => {
    const user = userEvent.setup()
    render(<AppShell />)
    await user.click(screen.getByRole("button", { name: "더보기" }))
    const opener = await screen.findByRole("button", { name })
    const region = document.querySelector<HTMLElement>(".app-scroll-region")!
    region.scrollTop = 280
    await user.click(opener)
    expect(await screen.findByRole("heading", { name, level: 1 })).toBeVisible()
    act(() => window.history.back())
    await waitFor(() => expect(screen.getByRole("button", { name })).toHaveFocus())
    expect(region.scrollTop).toBe(280)
  })
  it.each(["browser", "button"])("returns %s Back from watch import to its More opener and position", async kind => {
    const user = userEvent.setup()
    render(<AppShell />)
    await user.click(screen.getByRole("button", { name: "더보기" }))
    const region = document.querySelector<HTMLElement>(".app-scroll-region")!
    region.scrollTop = 280
    await user.click(await screen.findByRole("button", { name: "운동 가져오기" }))
    expect(await screen.findByRole("heading", { name: "운동 가져오기" })).toBeVisible()
    if (kind === "browser") act(() => window.history.back())
    else await user.click(screen.getByRole("button", { name: "뒤로" }))
    await waitFor(() => expect(screen.getByRole("heading", { name: "더보기" })).toBeVisible())
    await waitFor(() => expect(screen.getByRole("button", { name: "운동 가져오기" })).toHaveFocus())
    expect(region.scrollTop).toBe(280)
  })
  it("returns native Back from training vocabulary and articles through their list to More", async () => {
    const user = userEvent.setup()
    render(<AppShell />)
    await user.click(screen.getByRole("button", { name: "더보기" }))
    await user.click(await screen.findByRole("button", { name: "훈련법 읽기" }))
    await user.click(await screen.findByRole("button", { name: "훈련 용어부터 보기" }))
    expect(screen.getByRole("heading", { name: "훈련 용어집" })).toBeVisible()
    act(() => window.history.back())
    await waitFor(() => expect(screen.getByRole("heading", { name: "어떤 훈련이 궁금한가요?" })).toBeVisible())
    await user.click(screen.getByRole("button", { name: /크루즈 인터벌은 지속주와/u }))
    expect(screen.getByRole("heading", { name: "크루즈 인터벌은 지속주와 무엇이 다를까요?" })).toBeVisible()
    act(() => window.history.back())
    await waitFor(() => expect(screen.getByRole("heading", { name: "어떤 훈련이 궁금한가요?" })).toBeVisible())
    act(() => window.history.back())
    await waitFor(() => expect(screen.getByRole("heading", { name: "더보기" })).toBeVisible())
  })
  it("does not resume a delayed draft decision after the owner lifetime has changed", async () => {
    const user = userEvent.setup()
    render(<AppShell />)
    let unsafe = true
    let resume: (() => void) | undefined
    const unregister = registerUnsavedDraftGuard({
      isUnsafe: () => unsafe,
      onBlocked: () => undefined,
      requestNavigation: callback => { resume = callback },
    })
    try {
      await user.click(screen.getByRole("button", { name: "기록하기" }))
      expect(resume).toBeTypeOf("function")
      act(() => {
        setActiveLocalAccount("navigation-decision-account")
        setActiveLocalAccount(null)
        unsafe = false
        resume?.()
      })
      expect(screen.queryByRole("heading", { name: "무엇을 기록할까요?" })).toBeNull()
      expect(screen.getByRole("button", { name: "홈" })).toHaveAttribute("aria-current", "page")
    } finally { unregister(); setActiveLocalAccount(null) }
  })

  it("opens record management and watch import directly from More and returns there", async () => {
    const user = userEvent.setup()
    render(<AppShell />)
    await user.click(screen.getByRole("button", { name: "더보기" }))
    await user.click(await screen.findByRole("button", { name: "경기 기록 추가·수정" }))
    await user.click(await screen.findByRole("button", { name: "더보기로" }))
    expect(await screen.findByRole("heading", { name: "더보기" })).toBeVisible()
    await user.click(screen.getByRole("button", { name: "운동 가져오기" }))
    expect(await screen.findByRole("heading", { name: "운동 가져오기" })).toBeVisible()
    await user.click(screen.getByRole("button", { name: "뒤로" }))
    expect(await screen.findByRole("heading", { name: "더보기" })).toBeVisible()
  })
  it.each([
    [false, "button", "more"], [true, "button", "more"], [true, "browser", "more"], [true, "button", "record"],
  ] as const)("returns connection login to automatic import after owner change=%s using %s Back from %s", async (ownerChanged, backKind, entry) => {
    for (const [name, value] of Object.entries({
      VITE_ACCOUNT_PUBLIC_ENABLED: "true", VITE_KILL_ACCOUNT: "false",
      VITE_SUPABASE_URL: "https://synthetic.supabase.co", VITE_SUPABASE_ANON_KEY: "sb_publishable_synthetic_navigation_0000",
      VITE_PRIVACY_POLICY_URL: "https://example.test/privacy", VITE_PRIVACY_POLICY_VERSION: "2026-11-04",
      VITE_TERMS_OF_SERVICE_URL: "https://example.test/terms", VITE_TERMS_OF_SERVICE_VERSION: "2026-11-04",
    })) vi.stubEnv(name, value)
    const scope = vi.spyOn(verifiedAccountScope, "startVerifiedAccountScope").mockImplementation(() => () => undefined)
    const network = vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("synthetic navigation does not use the network"))
    try {
      const user = userEvent.setup()
      render(<AppShell />)
      await user.click(screen.getByRole("button", { name: entry === "more" ? "더보기" : "기록하기" }))
      await user.click(await screen.findByRole("button", { name: "운동 가져오기" }))
      await user.click(await screen.findByRole("button", { name: "로그인하고 연결" }))
      expect(await screen.findByRole("heading", { name: "합성 계정 화면" })).toBeVisible()
      if (ownerChanged) await user.click(screen.getByRole("button", { name: "합성 로그인 완료" }))
      if (backKind === "browser") act(() => window.history.back())
      else await user.click(screen.getByRole("button", { name: "계정 화면 닫기" }))
      expect(await screen.findByRole("heading", { name: "운동 가져오기" })).toBeVisible()
      expect(screen.getByRole("button", { name: "자동연동" })).toHaveAttribute("aria-pressed", "true")
      expect(screen.queryByRole("heading", { name: "합성 계정 화면" })).toBeNull()
    } finally {
      cleanup(); setActiveLocalAccount(null); scope.mockRestore(); network.mockRestore()
    }
  })
  it("opens Oracle reading directly from More and keeps the correct return destination", async () => {
    vi.stubEnv("VITE_FEATURE_ORACLE_V2", "true")
    const user = userEvent.setup()
    render(<AppShell />)
    await user.click(screen.getByRole("button", { name: "더보기" }))
    await user.click(await screen.findByRole("button", { name: "오라클 읽을거리" }))
    expect(await screen.findByRole("heading", { name: "주제 골라 읽기" }, { timeout: 10000 })).toBeVisible()
    expect(await screen.findByRole("radiogroup", { name: "읽을거리 주제" }, { timeout: 10000 })).toBeVisible()
    await user.click(screen.getByRole("button", { name: "오라클 나가기" }))
    expect(await screen.findByRole("heading", { name: "더보기" })).toBeVisible()
  })
  it("opens existing training reading directly from V1 Oracle and returns to the same hub", async () => {
    vi.stubEnv("VITE_FEATURE_ORACLE_V2", "false")
    const user = userEvent.setup()
    render(<AppShell />)
    await user.click(screen.getByRole("button", { name: "오라클" }))
    await user.click(await screen.findByRole("button", { name: "읽을거리" }, { timeout: 10000 }))
    expect(await screen.findByRole("heading", { name: "어떤 훈련이 궁금한가요?" })).toBeVisible()
    await user.click(screen.getByRole("button", { name: "이전 화면" }))
    expect(await screen.findByRole("button", { name: "분석" })).toHaveAttribute("aria-current", "page")
    expect(screen.getByRole("button", { name: "읽을거리" })).toBeVisible()
    expect(screen.getByRole("navigation", { name: "오라클 메뉴" })).toBeVisible()
  })
  it("returns the shared Oracle menu to the same analysis and honors an unfinished-draft guard", async () => {
    vi.stubEnv("VITE_FEATURE_ORACLE_V2", "true")
    const user = userEvent.setup()
    render(<AppShell />)
    await user.click(screen.getByRole("button", { name: "오라클" }))
    await user.click(await screen.findByRole("button", { name: "훈련량" }))
    const region = document.querySelector<HTMLElement>(".app-scroll-region")!
    region.scrollTop = 180
    await user.click(screen.getByRole("button", { name: "취향" }))
    expect(await screen.findByRole("heading", { name: "나는 어떤 달리기를 좋아할까요?" })).toBeVisible()
    expect(screen.getByRole("button", { name: "취향" })).toHaveAttribute("aria-current", "page")
    expect(screen.getByRole("navigation", { name: "오라클 메뉴" })).toBeVisible()
    const blocked = vi.fn()
    const unregister = registerUnsavedDraftGuard({ isUnsafe: () => true, onBlocked: blocked })
    try {
      await user.click(screen.getByRole("button", { name: "분석" }))
      expect(blocked).toHaveBeenCalledOnce()
      expect(screen.getByRole("button", { name: "취향" })).toHaveAttribute("aria-current", "page")
      await user.click(screen.getByRole("button", { name: "오라클 나가기" }))
      expect(blocked).toHaveBeenCalledTimes(2)
      expect(screen.getByRole("button", { name: "취향" })).toHaveAttribute("aria-current", "page")
    } finally { unregister() }
    await user.click(screen.getByRole("button", { name: "읽을거리" }))
    expect(screen.getByRole("button", { name: "읽을거리" })).toHaveAttribute("aria-current", "page")
    await user.click(screen.getByRole("button", { name: "분석" }))
    await waitFor(() => expect(screen.getByRole("button", { name: "분석" })).toHaveAttribute("aria-current", "page"))
    expect(screen.getByRole("button", { name: "훈련량" })).toHaveAttribute("aria-pressed", "true")
    await waitFor(() => expect(region.scrollTop).toBe(180))
  })
  it("can reach My Training from a directly opened Oracle library without returning to More", async () => {
    vi.stubEnv("VITE_FEATURE_ORACLE_V2", "true")
    const user = userEvent.setup()
    render(<AppShell />)
    await user.click(screen.getByRole("button", { name: "더보기" }))
    await user.click(await screen.findByRole("button", { name: "오라클 읽을거리" }))
    expect(await screen.findByRole("heading", { name: "주제 골라 읽기" })).toBeVisible()
    expect(screen.getByRole("navigation", { name: "오라클 메뉴" })).toBeVisible()
    await user.click(screen.getByRole("button", { name: "분석" }))
    expect(await screen.findByRole("button", { name: "분석" })).toHaveAttribute("aria-current", "page")
    expect(screen.getByRole("navigation", { name: "오라클 메뉴" })).toBeVisible()
    expect(screen.queryByRole("heading", { name: "더보기" })).toBeNull()
  })
  it("keeps the selected training step mounted while recording and returns without a reset", async () => {
    const user = userEvent.setup()
    render(<AppShell />)
    await user.click(screen.getByRole("button", { name: "훈련" }))
    await screen.findByRole("heading", { name: "어떤 종목을 준비하세요?" }, { timeout: 10000 })
    await enterPlanWithoutRecord()
    expect(await screen.findByRole("heading", { name: "지금까지 어떻게 달려왔나요?" })).toBeVisible()
    await user.click(screen.getByRole("button", { name: "기록하기" }))
    expect(await screen.findByRole("heading", { name: "무엇을 기록할까요?" })).toBeVisible()
    expect(screen.queryByRole("navigation")).toBeNull()
    await user.click(screen.getByRole("button", { name: "← 뒤로" }))
    expect(await screen.findByRole("heading", { name: "지금까지 어떻게 달려왔나요?" })).toBeVisible()
    await waitFor(() => expect(screen.getByRole("button", { name: "기록하기" })).toHaveFocus())
  })

  it("returns browser Back from recording to the same Oracle analysis selection", async () => {
    const user = userEvent.setup()
    render(<AppShell />)
    await user.click(screen.getByRole("button", { name: "오라클" }))
    await user.click(await screen.findByRole("button", { name: "훈련량" }))
    expect(screen.getByRole("button", { name: "훈련량" })).toHaveAttribute("aria-pressed", "true")
    await user.click(screen.getByRole("button", { name: "오라클에서 기록하기" }))
    expect(await screen.findByRole("heading", { name: "무엇을 기록할까요?" })).toBeVisible()
    act(() => window.history.back())
    await waitFor(() => expect(screen.getByRole("button", { name: "훈련량" })).toHaveAttribute("aria-pressed", "true"))
    expect(screen.getByRole("button", { name: "분석" })).toHaveAttribute("aria-current", "page")
    expect(screen.getByRole("navigation", { name: "오라클 메뉴" })).toBeVisible()
    expect(screen.queryByRole("heading", { name: "무엇을 기록할까요?" })).toBeNull()
    await waitFor(() => expect(screen.getByRole("button", { name: "오라클에서 기록하기" })).toHaveFocus())
    expect(screen.getByRole("button", { name: "훈련량" })).toHaveAttribute("aria-pressed", "true")
  })

  it("returns from a directly opened glossary term to the exact plan step", async () => {
    const user = userEvent.setup()
    render(<AppShell />)

    await user.click(screen.getByRole("button", { name: "훈련" }))
    await screen.findByRole("heading", { name: "어떤 종목을 준비하세요?" }, { timeout: 10000 })
    await enterPlanWithoutRecord()
    expect(await screen.findByRole("heading", { name: "지금까지 어떻게 달려왔나요?" })).toBeVisible()

    await user.click(screen.getByRole("button", { name: /훈련 경험 설명 보기/u }))
    await user.click(screen.getByRole("link", { name: "왜 이런 이름인가요?" }))

    expect(await screen.findByRole("heading", { name: "훈련 경험" })).toBeVisible()
    expect(window.location.search).toBe("?app=1")
    expect(screen.queryByRole("button", { name: "훈련" })).not.toBeInTheDocument()

    await user.click(screen.getByRole("button", { name: "이전 화면" }))
    expect(await screen.findByRole("heading", { name: "지금까지 어떻게 달려왔나요?" })).toBeVisible()
  })

  it("lets the browser Back action close glossary help without resetting the underlying plan", async () => {
    const user = userEvent.setup()
    render(<AppShell />)

    await user.click(screen.getByRole("button", { name: "훈련" }))
    await screen.findByRole("heading", { name: "어떤 종목을 준비하세요?" }, { timeout: 10000 })
    await enterPlanWithoutRecord()
    await user.click(screen.getByRole("button", { name: /훈련 경험 설명 보기/u }))
    await user.click(screen.getByRole("link", { name: "왜 이런 이름인가요?" }))
    expect(await screen.findByRole("heading", { name: "훈련 경험" })).toBeVisible()

    act(() => window.history.back())

    await waitFor(() => expect(screen.getByRole("heading", {
      name: "지금까지 어떻게 달려왔나요?",
    })).toBeVisible())
  })

  it("opens non-destructive glossary help without treating it as leaving a draft", async () => {
    const user = userEvent.setup()
    render(<AppShell />)
    await user.click(screen.getByRole("button", { name: "훈련" }))
    await screen.findByRole("heading", { name: "어떤 종목을 준비하세요?" }, { timeout: 10000 })
    await enterPlanWithoutRecord()

    const blocked = vi.fn()
    const unregister = registerUnsavedDraftGuard({ isUnsafe: () => true, onBlocked: blocked })
    try {
      await user.click(screen.getByRole("button", { name: /훈련 경험 설명 보기/u }))
      await user.click(screen.getByRole("link", { name: "왜 이런 이름인가요?" }))
      expect(await screen.findByRole("heading", { name: "훈련 경험" })).toBeVisible()
      expect(blocked).not.toHaveBeenCalled()
    } finally {
      unregister()
    }
  })

  it("returns training content to More and feedback to its originating submenu instead of Home", async () => {
    const user = userEvent.setup()
    render(<AppShell />)

    await user.click(screen.getByRole("button", { name: "더보기" }))
    const readingOpener = await screen.findByRole("button", { name: "훈련법 읽기" })
    const region = document.querySelector<HTMLElement>(".app-scroll-region")!
    region.scrollTop = 280
    await user.click(readingOpener)
    expect(await screen.findByRole("heading", { name: "어떤 훈련이 궁금한가요?" })).toBeVisible()
    await user.click(screen.getByRole("button", { name: "이전 화면" }))
    expect(await screen.findByRole("heading", { name: "더보기" })).toBeVisible()
    await waitFor(() => expect(screen.getByRole("button", { name: "훈련법 읽기" })).toHaveFocus())
    expect(region.scrollTop).toBe(280)
    await user.click(await screen.findByRole("button", { name: "앱 정보·개인정보·문의" }))
    await user.click(screen.getByRole("button", { name: "문의 게시판" }))
    expect(await screen.findByRole("heading", { name: "문의 게시판" })).toBeVisible()
    await user.click(screen.getByRole("button", { name: "이전 화면으로 돌아가기" }))
    expect(await screen.findByRole("heading", { name: "앱 정보·개인정보·문의" })).toBeVisible()
    await user.click(screen.getByRole("button", { name: "더보기로 돌아가기" }))
    expect(await screen.findByRole("heading", { name: "더보기" })).toBeVisible()
  })

  it("returns backup restore and watch import to the screen that opened them", async () => {
    const user = userEvent.setup()
    render(<AppShell />)

    await user.click(screen.getByRole("button", { name: "더보기" }))
    await user.click(await screen.findByRole("button", { name: "백업·복원·휴지통" }))
    await user.click(await screen.findByRole("button", { name: "백업 복원" }))
    expect(await screen.findByRole("heading", { name: "내려받은 백업 되돌리기" })).toBeVisible()
    await user.click(screen.getByRole("button", { name: "뒤로" }))
    expect(await screen.findByRole("heading", { name: "백업·복원·휴지통" })).toBeVisible()

    await user.click(screen.getByRole("button", { name: "더보기로 돌아가기" }))
    expect(await screen.findByRole("heading", { name: "더보기" })).toBeVisible()
    await user.click(screen.getByRole("button", { name: "홈으로 돌아가기" }))
    await user.click(screen.getByRole("button", { name: "기록하기" }))
    expect(await screen.findByRole("heading", { name: "무엇을 기록할까요?" })).toBeVisible()
    await user.click(screen.getByRole("button", { name: /^운동 가져오기/u }))
    expect(await screen.findByRole("heading", { name: "운동 가져오기" })).toBeVisible()
    await user.click(screen.getByRole("button", { name: "뒤로" }))
    expect(await screen.findByRole("heading", { name: "무엇을 기록할까요?" })).toBeVisible()
  })
})

async function navigateHistory(direction: "back" | "forward") {
  const popped = new Promise<void>(resolve => window.addEventListener("popstate", () => resolve(), { once: true }))
  await act(async () => { window.history[direction](); await popped })
}

async function enterOraclePlan(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole("button", { name: "오라클" }))
  await user.click(await screen.findByRole("button", { name: "경기·계획·훈련 비교하기" }, { timeout: 10000 }))
  await user.click(screen.getByRole("button", { name: /^계획과 실제 강도 ·/u }))
  await user.selectOptions(await screen.findByRole("combobox", { name: "살펴볼 주제" }, { timeout: 10000 }), "focus")
  await user.click(screen.getByRole("button", { name: "계획 만들기" }))
  await screen.findByRole("heading", { name: "어떤 종목을 준비하세요?" })
}

async function saveOraclePlan(user: ReturnType<typeof userEvent.setup>) {
  await enterOraclePlan(user)
  await enterPlanWithoutRecord()
  await user.click(screen.getByRole("button", { name: /빠른 훈련과 쉬운 훈련을 나눠 꾸준히 해왔어요/u }))
  await user.click(screen.getByRole("button", { name: /^매일/u }))
  await user.click(screen.getByRole("button", { name: /통증은 없고 몸 상태는 평소와 같아요/u }))
  await user.click(screen.getByRole("button", { name: "이 일정으로 시작" }))
  await screen.findByRole("heading", { name: "9일 훈련 계획" })
}

describe("saved Oracle plan Forward navigation", { timeout: 20000 }, () => {
  it("reopens the saved plan with Forward after returning to its Oracle result", async () => {
    const user = userEvent.setup(); render(<AppShell />)
    await saveOraclePlan(user)
    const stored = localStorage.getItem(PLAN_BETA_STORAGE_KEY)
    expect(stored).not.toBeNull()
    for (let count = 0; count < 2; count += 1) {
      await navigateHistory("back")
      expect(screen.getByRole("combobox", { name: "살펴볼 주제" })).toHaveValue("focus")
      await navigateHistory("forward")
      expect(screen.getByRole("heading", { name: "9일 훈련 계획" })).toBeVisible()
      expect(screen.getByRole("button", { name: "훈련" })).toHaveAttribute("aria-current", "page")
      expect(localStorage.getItem(PLAN_BETA_STORAGE_KEY)).toBe(stored)
    }
  })

  it("does not bring back a discarded unsaved plan through Forward", async () => {
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(true)
    const user = userEvent.setup(); render(<AppShell />)
    await enterOraclePlan(user)
    await user.click(screen.getByRole("button", { name: "1500m" }))
    await user.click(screen.getByRole("button", { name: "내 기록" }))
    await user.type(screen.getByLabelText("분", { exact: true }), "4")
    await user.type(screen.getByLabelText("초", { exact: true }), "23.4")
    await navigateHistory("back")
    expect(confirm).not.toHaveBeenCalled()
    expect(screen.getByRole("button", { name: "내 기록" })).toBeVisible()
    await user.click(screen.getByRole("button", { name: "내 기록" }))
    expect(screen.getByLabelText("분", { exact: true })).toHaveValue("4")
    expect(screen.getByLabelText("초", { exact: true })).toHaveValue("23.4")
    await navigateHistory("back")
    await navigateHistory("back")
    expect(screen.getByRole("heading", { name: "어떤 종목을 준비하세요?" })).toBeVisible()
    expect(confirm).not.toHaveBeenCalled()
    await navigateHistory("back")
    expect(confirm).toHaveBeenCalledTimes(1)
    await navigateHistory("forward")
    expect(screen.queryByRole("form", { name: "계획 시작 정보" })).toBeNull()
    expect(localStorage.getItem(PLAN_BETA_STORAGE_KEY)).toBeNull()
  })

  it("keeps the Oracle result when an unsaved draft refuses Forward", async () => {
    const user = userEvent.setup(); render(<AppShell />)
    await saveOraclePlan(user)
    await navigateHistory("back")
    const confirmDiscard = vi.fn(() => false)
    const discard = vi.fn()
    const unregister = registerUnsavedDraftGuard({ isUnsafe: () => true, onBlocked: () => undefined, confirmDiscard, discard })
    try {
      await navigateHistory("forward")
      await waitFor(() => expect(window.history.state?.trainoracleOverlay?.topic).toBe("focus"))
      expect(confirmDiscard).toHaveBeenCalledTimes(1)
      expect(discard).not.toHaveBeenCalled()
      expect(screen.getByRole("combobox", { name: "살펴볼 주제" })).toHaveValue("focus")
      expect(screen.queryByRole("heading", { name: "9일 훈련 계획" })).toBeNull()
    } finally { unregister() }
    await navigateHistory("forward")
    expect(screen.getByRole("heading", { name: "9일 훈련 계획" })).toBeVisible()
  })

  it.each(["tab", "owner", "remount", "removed"] as const)("does not restore a saved plan token after %s invalidation", async reason => {
    const user = userEvent.setup(); const app = render(<AppShell />)
    await saveOraclePlan(user)
    await navigateHistory("back")
    if (reason === "tab") { await user.click(screen.getByRole("button", { name: "오라클 나가기" })); await screen.findByRole("navigation", { name: "주 탭" }) }
    if (reason === "owner") act(() => { setActiveLocalAccount("synthetic-forward-owner"); setActiveLocalAccount(null) })
    if (reason === "remount") { app.unmount(); render(<AppShell />) }
    if (reason === "removed") localStorage.removeItem(PLAN_BETA_STORAGE_KEY)
    await navigateHistory("forward")
    expect(screen.queryByRole("heading", { name: "9일 훈련 계획" })).toBeNull()
    expect(screen.queryByRole("button", { name: "훈련" })?.getAttribute("aria-current")).not.toBe("page")
  })
})

it("closes embedded watch settings before leaving an account opened from Home", async () => {
  for (const [name, value] of Object.entries({
    VITE_ACCOUNT_PUBLIC_ENABLED: "true", VITE_KILL_ACCOUNT: "false",
    VITE_SUPABASE_URL: "https://synthetic.supabase.co", VITE_SUPABASE_ANON_KEY: "sb_publishable_synthetic_navigation_0000",
    VITE_PRIVACY_POLICY_URL: "https://example.test/privacy", VITE_PRIVACY_POLICY_VERSION: "2026-11-04",
    VITE_TERMS_OF_SERVICE_URL: "https://example.test/terms", VITE_TERMS_OF_SERVICE_VERSION: "2026-11-04",
  })) vi.stubEnv(name, value)
  const scope = vi.spyOn(verifiedAccountScope, "startVerifiedAccountScope").mockImplementation(() => () => undefined)
  const network = vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("synthetic navigation does not use the network"))
  try {
    const user = userEvent.setup()
    render(<AppShell />)
    await user.click(await screen.findByRole("button", { name: /^(로그인|내 계정)$/ }))
    await screen.findByRole("heading", { name: "합성 계정 화면" })
    expect(screen.getByTestId("account-entry-mode")).toHaveTextContent("login")
    await user.click(screen.getByRole("button", { name: "워치 설정 열기" }))
    await user.click(screen.getByRole("button", { name: "계정 화면 닫기" }))
    await waitFor(() => expect(screen.queryByRole("heading", { name: "합성 워치 설정" })).toBeNull())
    expect(screen.getByRole("heading", { name: "합성 계정 화면" })).toBeVisible()
    await user.click(screen.getByRole("button", { name: "계정 화면 닫기" }))
    await screen.findByRole("heading", { name: "훈련과 기록" })
    await user.click(screen.getByRole("button", { name: "회원가입" }))
    await screen.findByRole("heading", { name: "합성 계정 화면" })
    expect(screen.getByTestId("account-entry-mode")).toHaveTextContent("signup")
  } finally { cleanup(); setActiveLocalAccount(null); scope.mockRestore(); network.mockRestore() }
})
