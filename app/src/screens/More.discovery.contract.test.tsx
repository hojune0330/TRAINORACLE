import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { afterEach, expect, it, vi } from "vitest"
import { InstallShortcutProvider } from "../components/InstallShortcut"
import { More } from "./More"

afterEach(cleanup)

it("routes imports through one common entry instead of repeating device settings", () => {
  const open = vi.fn()
  render(<More onBack={vi.fn()} onOpenMinji={vi.fn()} onOpenGuide={vi.fn()} onOpenImport={open} />)
  fireEvent.click(screen.getByRole("button", { name: "운동 가져오기" }))
  expect(open).toHaveBeenCalledOnce()
  expect(screen.queryByRole("button", { name: "기기 연동 상태" })).toBeNull()
  fireEvent.click(screen.getByRole("button", { name: "앱 정보·개인정보·문의" }))
  expect(screen.queryByRole("button", { name: "기기 연동 상태" })).toBeNull()
  expect(screen.getByRole("link", { name: /^개인정보처리방침/ })).toBeVisible()
})

it("names storage without advertising an unavailable account destination", () => {
  render(<More onBack={vi.fn()} onOpenMinji={vi.fn()} onOpenGuide={vi.fn()} />)
  expect(screen.queryByRole("button", { name: "계정·기록 보관" })).toBeNull()
  fireEvent.click(screen.getByRole("button", { name: "기록 보관" }))
  expect(screen.getByRole("heading", { name: "기록 보관", level: 1 })).toBeVisible()
  expect(screen.queryByRole("button", { name: "계정 저장 상태 확인" })).toBeNull()
  expect(screen.getByRole("region", { name: "앱" })).toBeVisible()
})

it("replays the app introduction and returns to its exact opener and reader scroll", async () => {
  const plan = vi.fn(), journal = vi.fn(), analysis = vi.fn(), decoration = vi.fn()
  render(<div className="app-scroll-region"><More onBack={vi.fn()} onOpenMinji={vi.fn()} onOpenGuide={vi.fn()}
    onOpenPlan={plan} onOpenJournal={journal} onOpenAnalysis={analysis} onOpenRewards={decoration} /></div>)
  const region = document.querySelector<HTMLElement>(".app-scroll-region")!
  region.scrollTop = 430
  fireEvent.click(screen.getByRole("button", { name: "앱 소개" }))
  expect(region.scrollTop).toBe(0)
  expect(screen.getByRole("heading", { level: 1, name: "앱 소개" })).toHaveFocus()
  expect(screen.getByRole("heading", { level: 2, name: "훈련 계획을 받아보고, 러닝 일지를 꾸며요" })).toBeVisible()
  expect(screen.queryByText(/내 기록 결과/)).toBeNull()
  expect(screen.getByRole("button", { name: "훈련 계획 받아보기" })).toHaveAccessibleDescription("목표를 고르고 훈련 내용을 살펴요.")
  expect(screen.getByRole("button", { name: "러닝 일지 쓰기" })).toHaveAccessibleDescription("달린 거리와 오늘의 느낌을 남겨요.")
  fireEvent.click(screen.getByRole("button", { name: "훈련 계획 받아보기" }))
  expect(screen.getByRole("button", { name: "훈련 계획 받아보기" })).toHaveFocus()
  fireEvent.click(screen.getByRole("button", { name: "러닝 일지 쓰기" }))
  expect(screen.getByRole("button", { name: "러닝 일지 쓰기" })).toHaveFocus()
  fireEvent.click(screen.getByRole("button", { name: "꾸미기 둘러보기" }))
  fireEvent.click(screen.getByRole("button", { name: "운동 분석" }))
  expect(plan).toHaveBeenCalledOnce(); expect(journal).toHaveBeenCalledOnce()
  expect(analysis).toHaveBeenCalledOnce(); expect(decoration).toHaveBeenCalledOnce()
  region.scrollTop = 0
  fireEvent.click(screen.getByRole("button", { name: "더보기로 돌아가기" }))
  await waitFor(() => expect(screen.getByRole("button", { name: "앱 소개" })).toHaveFocus())
  expect(region.scrollTop).toBe(430)
  fireEvent.click(screen.getByRole("button", { name: "앱 소개" }))
  expect(screen.getByRole("heading", { name: "앱 소개", level: 1 })).toBeVisible()
})

it("keeps the introduction useful when optional destinations or artwork are unavailable", () => {
  const pace = vi.fn(), game = vi.fn()
  const { container } = render(<More view="introduction" onBack={vi.fn()}
    onOpenMinji={vi.fn()} onOpenGuide={vi.fn()} onOpenPaceCalculator={pace} onOpenMinigame={game} />)
  for (const name of ["훈련 계획 받아보기", "러닝 일지 쓰기", "꾸미기 둘러보기", "운동 분석"]) {
    expect(screen.queryByRole("button", { name })).toBeNull()
  }
  expect(screen.queryByRole("navigation", { name: "앱의 주요 기능" })).toBeNull()
  fireEvent.click(screen.getByRole("button", { name: "페이스 계산기" }))
  fireEvent.click(screen.getByRole("button", { name: "게임 라운지" }))
  expect(pace).toHaveBeenCalledOnce(); expect(game).toHaveBeenCalledOnce()
  const artwork = container.querySelector(".app-introduction__art")!
  expect(artwork).toHaveAttribute("alt", "")
  fireEvent.error(artwork)
  expect(container.querySelector(".app-introduction__art")).toBeNull()
  expect(screen.getByRole("heading", { name: "일지도 내 취향대로" })).toBeVisible()
  expect(screen.getByRole("button", { name: "게임 라운지" })).toBeVisible()
})

it("restores the management opener and scroll when returning to More", async () => {
  render(<div className="app-scroll-region"><More onBack={vi.fn()} onOpenMinji={vi.fn()} onOpenGuide={vi.fn()} /></div>)
  const region = document.querySelector<HTMLElement>(".app-scroll-region")!
  region.scrollTop = 350
  const opener = screen.getByRole("button", { name: "백업·복원·휴지통" })
  fireEvent.click(opener)
  expect(region.scrollTop).toBe(0)
  fireEvent.click(screen.getByRole("button", { name: "더보기로 돌아가기" }))
  await waitFor(() => expect(screen.getByRole("button", { name: "백업·복원·휴지통" })).toHaveFocus())
  expect(region.scrollTop).toBe(350)
})

it("does not repeat a destination name as a heading or supporting description", () => {
  render(<More onBack={vi.fn()} onOpenMinji={vi.fn()} onOpenGuide={vi.fn()} onOpenRewards={vi.fn()} />)
  expect(screen.getByRole("button", { name: "일지 꾸미기" })).not.toHaveAccessibleDescription()
  expect(screen.queryByRole("heading", { name: "일지 꾸미기", level: 2 })).toBeNull()
})

it("lets people tell every destination apart by its picture, not only by its words", () => {
  const open = vi.fn()
  const { container } = render(<InstallShortcutProvider><More onBack={open} onOpenMinji={open} onOpenGuide={open} onOpenPlan={open} onOpenRecords={open}
    onOpenPaceCalculator={open} onOpenAnalysis={open} onOpenRecordReading={open} onOpenRunningProfile={open} onOpenOracleLibrary={open}
    onOpenRewards={open} onOpenMinigame={open} onOpenContent={open} /></InstallShortcutProvider>)
  const pictures = [...container.querySelectorAll(".menu-action .category-icon svg")]
    .map(icon => icon.getAttribute("class")!.split(" ").find(name => name.startsWith("lucide-")))
  expect(pictures).toHaveLength(17)
  expect(new Set(pictures).size).toBe(pictures.length)
})

it("keeps the app shortcut inside the management list", () => {
  render(<InstallShortcutProvider><More onBack={vi.fn()} onOpenMinji={vi.fn()} onOpenGuide={vi.fn()} /></InstallShortcutProvider>)
  const manage = screen.getByRole("button", { name: "관리" })
  expect(manage).toHaveAttribute("aria-expanded", "false")
  fireEvent.click(manage)
  expect(within(screen.getByRole("region", { name: "관리" })).getByTestId("install-shortcut-menu")).toBeVisible()
})

it("shows learning and decoration destinations directly in More", () => {
  const entries = [
    ["페이스 계산기", "onOpenPaceCalculator"],
    ["경기 기록 관리", "onOpenRecords"],
    ["훈련 계획", "onOpenPlan"],
    ["운동 분석", "onOpenAnalysis"],
    ["운동 가져오기", "onOpenImport"],
    ["러닝 취향", "onOpenRunningProfile"],
    ["최고기록 풀이", "onOpenRecordReading"],
    ["오라클 읽을거리", "onOpenOracleLibrary"],
    ["훈련법 읽기", "onOpenContent"],
    ["일지 꾸미기", "onOpenRewards"],
    ["게임 라운지", "onOpenMinigame"],
    ["일지 예시 보기", "onOpenMinji"],
    ["훈련 용어집·도움말", "onOpenGuide"],
  ] as const
  const actions = Object.fromEntries(entries.map(([, key]) => [key, vi.fn()]))
  render(<More onBack={vi.fn()} onOpenMinji={actions.onOpenMinji!} onOpenGuide={actions.onOpenGuide!} onOpenRestore={vi.fn()} {...actions} />)
  for (const [name, key] of entries) {
    const button = screen.getByRole("button", { name })
    expect(button).toBeVisible()
    expect(button.closest("details")).toBeNull()
    fireEvent.click(button)
    expect(actions[key]).toHaveBeenCalledOnce()
  }
  expect(within(screen.getByRole("region", { name: "훈련" })).getByRole("button", { name: "일지 예시 보기" })).toBeVisible()
  expect(within(screen.getByRole("region", { name: "배우기" })).queryByRole("button", { name: "게임 라운지" })).toBeNull()
  const play = within(screen.getByRole("region", { name: "놀이" }))
  expect(play.getByRole("button", { name: "일지 꾸미기" })).toBeVisible()
  expect(play.getByRole("button", { name: "게임 라운지" })).toBeVisible()
  expect(screen.getAllByRole("region")[0]).toHaveAccessibleName("훈련")
  expect(screen.getAllByRole("region")[1]).toHaveAccessibleName("분석")
  const automaticEntry = screen.getByRole("button", { name: "운동 가져오기" })
  expect(automaticEntry.parentElement?.firstElementChild).toBe(automaticEntry)
  expect(automaticEntry).toHaveAccessibleName("운동 가져오기")
  expect(screen.queryByRole("button", { name: "워치 파일 가져오기" })).toBeNull()
  for (const name of ["러닝 취향", "최고기록 풀이", "게임 라운지"]) {
    expect(screen.getByRole("button", { name })).toHaveTextContent(new RegExp(`^${name}$`))
    expect(screen.getByRole("button", { name })).not.toHaveAccessibleDescription()
  }
  fireEvent.click(screen.getByRole("button", { name: "백업·복원·휴지통" }))
  expect(screen.getByRole("button", { name: "백업 복원" })).toBeVisible()
})

it("does not advertise tools whose callbacks are unavailable", () => {
  render(<More onBack={vi.fn()} onOpenMinji={vi.fn()} onOpenGuide={vi.fn()} />)
  expect(screen.queryByRole("button", { name: "오라클 읽을거리" })).toBeNull()
  expect(screen.getByRole("button", { name: "운동 가져오기" })).toBeVisible()
  const about = screen.getByRole("button", { name: "앱 정보·개인정보·문의" })
  expect(about).not.toHaveAccessibleDescription()
  fireEvent.click(about)
  expect(screen.getByRole("button", { name: /^기기 연동 상태/ })).toBeVisible()
})

it("returns each management view to More without leaving the screen", () => {
  const onBack = vi.fn()
  const onOpenAccount = vi.fn()
  const onOpenRestore = vi.fn()
  render(<More onBack={onBack} onOpenMinji={vi.fn()} onOpenGuide={vi.fn()}
    onOpenAccount={onOpenAccount} onOpenRestore={onOpenRestore} />)
  expect(screen.queryByRole("button", { name: "백업 복원" })).toBeNull()
  expect(screen.queryByRole("link", { name: /^개인정보처리방침/ })).toBeNull()
  for (const name of ["계정·기록 보관", "백업·복원·휴지통", "앱 정보·개인정보·문의"]) {
    fireEvent.click(screen.getByRole("button", { name }))
    expect(screen.getByRole("heading", { level: 1, name })).toHaveFocus()
    if (name === "백업·복원·휴지통") {
      fireEvent.click(screen.getByRole("button", { name: "백업 복원" }))
      expect(onOpenRestore).toHaveBeenCalledOnce()
      expect(screen.getByText(/휴지통 ·/)).toBeVisible()
    }
    if (name === "계정·기록 보관") {
      fireEvent.click(screen.getByRole("button", { name: /계정/ }))
      expect(onOpenAccount).toHaveBeenCalledOnce()
    }
    fireEvent.click(screen.getByRole("button", { name: "더보기로 돌아가기" }))
    expect(screen.getByRole("heading", { name: "더보기", level: 1 })).toBeVisible()
    expect(onBack).not.toHaveBeenCalled()
  }
  fireEvent.click(screen.getByRole("button", { name: "홈으로 돌아가기" }))
  expect(onBack).toHaveBeenCalledOnce()
})

it("keeps direct learning destinations in More while returning from external destinations", () => {
  const change = vi.fn()
  const openDecorations = vi.fn()
  const props = { onBack: vi.fn(), onOpenMinji: vi.fn(), onOpenGuide: vi.fn(), onOpenRewards: openDecorations, onViewChange: change }
  const view = render(<More {...props} view="backup" />)
  expect(screen.getByRole("heading", { name: "백업·복원·휴지통" })).toBeVisible()
  fireEvent.click(screen.getByRole("button", { name: "더보기로 돌아가기" }))
  expect(change).toHaveBeenCalledWith("tools")
  view.rerender(<More {...props} view="tools" />)
  expect(screen.queryByText(/휴지통 ·/)).toBeNull()
  fireEvent.click(screen.getByRole("button", { name: "일지 꾸미기" }))
  expect(openDecorations).toHaveBeenCalledOnce()
  expect(change).toHaveBeenLastCalledWith("tools")
  expect(screen.getByRole("heading", { name: "더보기" })).toBeVisible()
})

it("returns a restored learning view to the More tools list", () => {
  const change = vi.fn()
  const props = { onBack: vi.fn(), onOpenMinji: vi.fn(), onOpenGuide: vi.fn(), onViewChange: change }
  const view = render(<More {...props} view="learning" />)
  expect(screen.getByRole("heading", { name: "훈련 배우기" })).toBeVisible()
  fireEvent.click(screen.getByRole("button", { name: "더보기로 돌아가기" }))
  expect(change).toHaveBeenCalledWith("tools")
  view.rerender(<More {...props} view="tools" />)
  expect(screen.getByRole("heading", { name: "더보기" })).toBeVisible()
})
