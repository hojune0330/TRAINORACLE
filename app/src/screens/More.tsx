import React from "react"
import { ArrowLeft, BookOpen, Calculator, CalendarDays, ChartNoAxesCombined, CircleHelp, CircleUserRound, Compass, DatabaseBackup, Flag, Gamepad2, GraduationCap, Heart, Info, LibraryBig, MessageSquareText, NotebookPen, ScrollText, ShieldCheck, Sticker, Trash2, Trophy, Watch } from "lucide-react"
import { InfoDisclosure } from "../components/InfoDisclosure"
import { AppHeading } from "../components/AppHeading"
import { MenuAction } from "../components/MenuAction"
import { RunBtiLink } from "../components/RunBtiLink"
import { DataSafetyNotice } from "../components/DataSafetyNotice"
import { feedbackConfig } from "../domain/feedback/feedback-config"
import { SafeJournalExport } from "./home/DeviceJournal"
import { InstallShortcutMenuEntry } from "../components/InstallShortcut"
import { TrashBin } from "./home/TrashBin"
import { EraseLocalData } from "./account/EraseLocalData"
import { loadTrash } from "../domain/journal-trash"
import "../styles/home-menu.css"
import { captureReaderPosition, restoreReaderPosition, type ReaderPosition } from "../navigation/readerPosition"
import { useNavigationReturnFrame } from "../hooks/useNavigationReturnFrame"
import { AppIntroduction } from "./AppIntroduction"
import { DeviceConnections } from "./DeviceConnections"
import type { OpenGarminJournalRecord } from "../components/GarminConnectionPanel"
import { AutomaticConnectionEntry } from "../components/AutomaticConnectionEntry"
import { AccountEntryActions, type AccountEntryMode } from "../components/AccountEntryButton"

export type MoreView = "tools" | "learning" | "account" | "backup" | "about" | "introduction" | "connections"

const VIEW_TITLES: Record<MoreView, string> = {
  tools: "더보기", learning: "훈련 배우기", account: "계정·기록 보관",
  backup: "백업·복원·휴지통", about: "앱 정보·개인정보·문의", introduction: "앱 소개",
  connections: "기기 연동 상태",
}

/** Screens opened from the folded 관리 group. Coming back from one finds the group open. */
const MANAGED_VIEWS: readonly (MoreView | null)[] = ["introduction", "account", "backup", "about"]

export type MoreProps = {
  readonly ownerId?: string | null
  readonly onOpenJournalRecord?: OpenGarminJournalRecord
  readonly view?: MoreView
  readonly connectionOrigin?: MoreView
  /** The screen just left, when the owner mounts each view afresh. */
  readonly returnedFrom?: MoreView | null
  readonly onViewChange?: (view: MoreView) => void
  readonly onBack: () => void
  readonly onOpenMinji: () => void
  readonly onOpenGuide: () => void
  readonly onOpenAccount?: (mode?: AccountEntryMode) => void
  readonly onOpenRestore?: () => void
  readonly feedbackAvailable?: boolean
  readonly onOpenFeedback?: () => void
  readonly onOpenContent?: () => void
  readonly onOpenMinigame?: () => void
  readonly onOpenRewards?: () => void
  readonly onOpenPaceCalculator?: () => void
  readonly onOpenRunningProfile?: () => void
  readonly onOpenRecordReading?: () => void
  readonly onOpenOracleLibrary?: () => void
  readonly onOpenRecords?: () => void
  readonly onOpenImport?: () => void
  readonly onOpenFileImport?: () => void
  readonly onOpenPlan?: () => void
  readonly onOpenJournal?: () => void
  readonly onOpenAnalysis?: () => void
}

export function More({
  ownerId,
  onOpenJournalRecord,
  view,
  connectionOrigin: suppliedConnectionOrigin,
  returnedFrom = null,
  onViewChange,
  onBack,
  onOpenMinji,
  onOpenGuide,
  onOpenAccount,
  onOpenRestore,
  feedbackAvailable = feedbackConfig() !== null,
  onOpenFeedback,
  onOpenContent,
  onOpenMinigame,
  onOpenRewards,
  onOpenPaceCalculator,
  onOpenRunningProfile,
  onOpenRecordReading,
  onOpenOracleLibrary,
  onOpenRecords,
  onOpenImport,
  onOpenFileImport,
  onOpenPlan,
  onOpenJournal,
  onOpenAnalysis,
}: MoreProps) {
  const [internalView, setInternalView] = React.useState<MoreView>("tools")
  const activeView = view ?? internalView
  const accountTitle = onOpenAccount ? VIEW_TITLES.account : "기록 보관"
  const heading = React.useRef<HTMLHeadingElement>(null)
  const previousView = React.useRef<MoreView | null>(null)
  const menuReturn = React.useRef<ReaderPosition | null>(null)
  const connectionOrigin = React.useRef<MoreView>("tools")
  if (suppliedConnectionOrigin) connectionOrigin.current = suppliedConnectionOrigin
  const connectionReturn = React.useRef<ReaderPosition | null>(null)
  const connectionStartsAtTop = React.useRef(false)
  const { schedule } = useNavigationReturnFrame()
  const readerRegion = () => heading.current?.closest<HTMLElement>(".app-scroll-region") ?? heading.current?.closest<HTMLElement>(".more-screen") ?? null
  const changeView = (next: MoreView) => {
    const region = readerRegion()
    if (next === "connections") {
      connectionOrigin.current = activeView
      connectionReturn.current = captureReaderPosition(region)
      connectionStartsAtTop.current = true
    }
    if (activeView === "tools" && next !== "tools") menuReturn.current = captureReaderPosition(region)
    setInternalView(next)
    onViewChange?.(next)
    // Reset after both navigation owners have captured the opener. Back restores that position.
    if (activeView === "tools" && next !== "tools" && region) region.scrollTop = 0
  }
  React.useEffect(() => {
    if (previousView.current === activeView) return
    const fromConnection = previousView.current === "connections" && activeView === connectionOrigin.current
    previousView.current = activeView
    if (activeView === "connections" && connectionStartsAtTop.current) {
      connectionStartsAtTop.current = false
      const region = readerRegion()
      if (region) region.scrollTop = 0
    }
    if (fromConnection && connectionReturn.current) {
      const position = connectionReturn.current
      connectionReturn.current = null
      if (activeView === "tools") menuReturn.current = null
      schedule(() => restoreReaderPosition(readerRegion(), position))
      return
    }
    if (activeView === "tools" && menuReturn.current) {
      const position = menuReturn.current
      menuReturn.current = null
      schedule(() => restoreReaderPosition(readerRegion(), position))
    } else heading.current?.focus({ preventScroll: true })
  }, [activeView, schedule])
  const [trashCount, setTrashCount] = React.useState(() => loadTrash().length)
  return (
    <div className="more-screen">
      <header className="utility-header">
        <button type="button" onClick={() => activeView === "tools" ? onBack() : changeView(activeView === "connections" ? connectionOrigin.current : "tools")} aria-label={activeView === "tools" ? "홈으로 돌아가기" : activeView === "connections" && connectionOrigin.current === "about" ? "앱 정보로 돌아가기" : "더보기로 돌아가기"} title="뒤로">
          <ArrowLeft aria-hidden="true" size={19} />
        </button>
        <div>
          <AppHeading as="h1" ref={heading} tabIndex={-1}>{activeView === "account" ? accountTitle : VIEW_TITLES[activeView]}</AppHeading>
        </div>
      </header>

      <div className={`more-screen__list${activeView === "tools" ? " more-screen__list--tools" : ""}`}>
        {activeView === "tools" && <>
        {onOpenAccount && <AccountEntryActions signedIn={Boolean(ownerId)} onOpenAccount={onOpenAccount} />}
        <AutomaticConnectionEntry illustrated onOpen={onOpenImport ?? (() => changeView("connections"))} />
        <MenuGroup title="훈련" hideTitle>
          {onOpenPlan && <MenuAction category="training" icon={CalendarDays} label="훈련 계획" onClick={onOpenPlan} />}
          {onOpenRecords && <MenuAction category="record" icon={Flag} label="경기 기록 관리" short="경기 기록" onClick={onOpenRecords} />}
          {onOpenPaceCalculator && <MenuAction category="training" icon={Calculator} label="페이스 계산기" onClick={onOpenPaceCalculator} />}
          <MenuAction category="journal" icon={BookOpen} label="일지 예시 보기" short="일지 예시" onClick={onOpenMinji} />
        </MenuGroup>
        {(onOpenAnalysis || onOpenRunningProfile || onOpenRecordReading || onOpenOracleLibrary) && <MenuGroup title="분석" hideTitle>
          {onOpenAnalysis && <MenuAction category="oracle" icon={ChartNoAxesCombined} label="운동 분석" onClick={onOpenAnalysis} />}
          {onOpenRecordReading && <MenuAction category="oracle" icon={Trophy} label="최고기록 풀이" onClick={onOpenRecordReading} />}
          {onOpenRunningProfile && <MenuAction category="oracle" icon={Heart} label="러닝 취향" onClick={onOpenRunningProfile} />}
          {onOpenOracleLibrary && <MenuAction category="oracle" icon={LibraryBig} label="오라클 읽을거리" short="읽을거리" onClick={onOpenOracleLibrary} />}
        </MenuGroup>}
        <MenuGroup title="놀이" hideTitle>
          <RunBtiLink showSaved={false} />
          {onOpenRewards && <MenuAction category="journal" icon={NotebookPen} label="일지 꾸미기" onClick={onOpenRewards} />}
          {onOpenMinigame && <MenuAction icon={Gamepad2} label="게임 라운지" onClick={onOpenMinigame} />}
        </MenuGroup>
        <MenuGroup title="배우기" hideTitle>
          <MenuAction category="training" icon={CircleHelp} label="훈련 용어집·도움말" short="용어집" onClick={onOpenGuide} />
          {onOpenContent && <MenuAction category="training" icon={GraduationCap} label="훈련법 읽기" short="훈련법" onClick={onOpenContent} />}
        </MenuGroup>
        <InfoDisclosure purpose="actions" title="관리" className="more-screen__manage" defaultOpen={MANAGED_VIEWS.includes(previousView.current ?? returnedFrom)}><MenuGroup title="관리" hideTitle>
          <MenuAction icon={Compass} label={VIEW_TITLES.introduction} onClick={() => changeView("introduction")} />
          <MenuAction icon={CircleUserRound} label={accountTitle} onClick={() => changeView("account")} />
          <MenuAction icon={DatabaseBackup} label={VIEW_TITLES.backup} short="백업" onClick={() => changeView("backup")} />
          <InstallShortcutMenuEntry />
          <MenuAction icon={Info} label={VIEW_TITLES.about} short="개인정보" onClick={() => changeView("about")} />
        </MenuGroup></InfoDisclosure>
        </>}
        {activeView === "connections" && <DeviceConnections ownerId={ownerId} onOpenAccount={onOpenAccount} onOpenJournalRecord={onOpenJournalRecord} onOpenImport={onOpenFileImport ?? onOpenImport} />}
        {activeView === "introduction" && <AppIntroduction
          onOpenPlan={onOpenPlan} onOpenJournal={onOpenJournal} onOpenRewards={onOpenRewards}
          onOpenAnalysis={onOpenAnalysis} onOpenPaceCalculator={onOpenPaceCalculator}
          onOpenMinigame={onOpenMinigame}
        />}
        {activeView === "learning" && <>
        <MenuGroup title="예시와 읽을거리" hideTitle>
          <MenuAction category="journal" icon={BookOpen} label="일지 예시 보기" onClick={onOpenMinji} />
          <MenuAction category="training" icon={CircleHelp} label="훈련 용어집·도움말" onClick={onOpenGuide} />
          {onOpenContent && <MenuAction category="training" icon={BookOpen} label="훈련법 읽기" onClick={onOpenContent} />}
        </MenuGroup>
        {(onOpenRewards || onOpenMinigame) && <MenuGroup title="꾸미기·게임" hideTitle>
          {onOpenRewards && <MenuAction category="journal" icon={NotebookPen} label="일지 꾸미기" onClick={onOpenRewards} />}
          {onOpenMinigame && <MenuAction icon={Gamepad2} label="게임 라운지" illustration="running-game-announcement" onClick={onOpenMinigame} />}
        </MenuGroup>}
        </>}
        {activeView === "account" && <>
        <MenuGroup title={onOpenAccount ? "계정과 앱" : "앱"} hideTitle>
          {onOpenAccount && <MenuAction icon={CircleUserRound} label="계정 저장 상태 확인" onClick={onOpenAccount} />}
          <InstallShortcutMenuEntry />
        </MenuGroup>
        <DataSafetyNotice onOpenAccount={onOpenAccount} />
        </>}
        {activeView === "backup" && <>
        <div className="more-screen__group">
          <SafeJournalExport onOpenRestore={onOpenRestore} />
        </div>
        <details className="more-screen__trash">
          <summary><Trash2 size={19} aria-hidden="true" /><span>휴지통 · {trashCount}개</span></summary>
          {trashCount === 0 ? <p>지운 일지가 없어요.</p> : <TrashBin onChanged={() => setTrashCount(loadTrash().length)} />}
        </details>
        <EraseLocalData onOpenRestore={onOpenRestore} showBackup={false} />
        </>}
        {activeView === "about" && <>
        <MenuGroup title={onOpenImport ? "문의" : "문의와 기기"} hideTitle>
        {onOpenFeedback === undefined ? (
          <MenuAction icon={MessageSquareText} label="문의 게시판" detail={feedbackAvailable ? undefined : "준비 중"} href="?feedback=1" />
        ) : (
          <MenuAction icon={MessageSquareText} label="문의 게시판" detail={feedbackAvailable ? undefined : "준비 중"} onClick={onOpenFeedback} />
        )}
        {!onOpenImport && <MenuAction icon={Watch} label="기기 연동 상태" detail="Garmin · COROS" onClick={() => changeView("connections")} />}
        </MenuGroup>
        <MenuGroup title="개인정보와 이용 안내" hideTitle>
          <MenuAction icon={ShieldCheck} label="개인정보처리방침" href="./legal/privacy.html" target="_blank" />
          <MenuAction icon={ScrollText} label="이용약관" href="./legal/terms.html" target="_blank" />
        </MenuGroup>
        <MenuGroup title="출처와 라이선스" hideTitle>
          <MenuAction category="journal" icon={Sticker} label="스티커·오픈소스 출처" href="./legal/open-source.html" target="_blank" />
          <MenuAction icon={LibraryBig} label="오픈소스 소프트웨어 고지" href="./legal/third-party-notices.html" target="_blank" />
        </MenuGroup>
        </>}
      </div>

    </div>
  )
}

function MenuGroup({ title, children, hideTitle }: { readonly hideTitle?: boolean; readonly title: string; readonly children: React.ReactNode }) {
  const titleId = React.useId()
  return <section className="more-screen__group" aria-labelledby={titleId}>
    <AppHeading as="h2" variant="section" className={hideTitle ? "sr-only" : "more-screen__group-label"} id={titleId}>{title}</AppHeading>
    {children}
  </section>
}
