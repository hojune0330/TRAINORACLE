import React from "react"
import { SavedToast, TabBar } from "./AppChrome"
import type { AppTab, ToastPhase } from "./AppChrome"
import type { SavedFactReceipt } from "../domain/save-receipt"
import { ShellToastHostProvider, ShellToastOutlet } from "./ShellToastHost"
import { JournalSaveResult } from "./JournalSaveResult"
import { useCalendarMotion } from "../hooks/useCalendarMotion"
import { useArrowChoices } from "../hooks/useArrowChoices"
import type { SavedPetJournalRef } from "../domain/pet-journal-progress"
import { DomainDock } from "./DomainNavigation"
import type { DomainDockState } from "./DomainNavigation"
import { DiscardQuestionHost } from "./DiscardQuestionHost"

export type ShellToastState = {
  readonly count: number
  readonly phase: ToastPhase
  readonly receipt: SavedFactReceipt
  readonly reviewMessage?: string
  readonly storageMessage?: string
  readonly storageStatus?: "CONFIRMED" | "PENDING" | "CONFLICT"
  /** Supplied only by a verified save continuation, not inferred from a receipt. */
  readonly savedJournal?: SavedPetJournalRef
  readonly rewardMessage?: string
  readonly rewardRetry?: boolean
  readonly rewardLoading?: boolean
  /** The account has not answered yet, so the notice must stay reachable. */
  readonly rewardPending?: boolean
  /** A flow such as QuickSession already showed its own actionable completion. */
  readonly completionAlreadyShown?: boolean
}

type InlineJournalSaveResultHost = {
  readonly result: ShellToastState | null
  readonly readersEnabled: boolean
  readonly onOpenSaved?: () => void
  readonly onDecorateSaved?: () => void
  readonly onOpenTrends: () => void
  readonly onRetryReward?: () => void
  readonly onDismiss: () => void
  readonly register: (savedDate: string) => () => void
}

const InlineJournalSaveResultContext = React.createContext<InlineJournalSaveResultHost | null>(null)

/** Shares the shell's authoritative receipt and read actions with a saved form. */
export function useInlineJournalSaveResult(savedDate?: string) {
  const host = React.useContext(InlineJournalSaveResultContext)
  const register = host?.register
  React.useLayoutEffect(() => {
    if (savedDate === undefined) return
    return register?.(savedDate)
  }, [savedDate, register])
  return host
}

/** Portaled readers must not open above a full save result hiding their source. */
export function useShellReaderVisibility() {
  return React.useContext(InlineJournalSaveResultContext)?.readersEnabled ?? true
}

export function AppShellFrame({
  children,
  systemStatus,
  scrollRegionRef,
  savedToast,
  tab,
  onDismissToast,
  onOpenTrends,
  onOpenBackup,
  onDecorateSaved,
  onOpenSaved,
  onRetryReward,
  onTab,
  onStartRecording,
  hideTabBar = false,
  domainDock,
  wideTask = false,
  wideResults = false,
}: {
  readonly children: React.ReactNode
  readonly systemStatus?: React.ReactNode
  readonly scrollRegionRef: React.RefObject<HTMLElement>
  readonly savedToast: ShellToastState | null
  readonly tab: AppTab
  readonly onDismissToast: () => void
  readonly onOpenTrends: () => void
  readonly onOpenBackup?: () => void
  readonly onDecorateSaved?: () => void
  readonly onOpenSaved?: () => void
  readonly onRetryReward?: () => void
  readonly onTab: (tab: AppTab) => void
  readonly onStartRecording?: () => void
  readonly hideTabBar?: boolean
  readonly domainDock?: { readonly state: DomainDockState; readonly hasOrigin: boolean; readonly onExit: () => void; readonly inline?: boolean }
  readonly wideTask?: boolean
  readonly wideResults?: boolean
}) {
  const { reduced } = useCalendarMotion()
  useArrowChoices(scrollRegionRef)
  const [inlineResult, setInlineResult] = React.useState<{ date: string; token: symbol } | null>(null)
  const registerInlineResult = React.useCallback((date: string) => {
    const token = Symbol("inline-journal-result")
    setInlineResult({ date, token })
    return () => setInlineResult(current => current?.token === token ? null : current)
  }, [])
  const showResult = savedToast?.receipt.savedDate !== undefined && !savedToast.completionAlreadyShown
  const resultHost = React.useMemo(() => ({ result: savedToast, readersEnabled: !showResult, onOpenSaved, onDecorateSaved,
    onOpenTrends, onRetryReward, onDismiss: onDismissToast, register: registerInlineResult }),
  [savedToast, showResult, onOpenSaved, onDecorateSaved, onOpenTrends, onRetryReward, onDismissToast, registerInlineResult])
  const inlineConfirmedResult = savedToast?.completionAlreadyShown === true
    && savedToast.storageStatus === "CONFIRMED"
    && inlineResult?.date === savedToast.receipt.savedDate
  // A result screen that already showed this exact receipt is not repeated over the
  // next screen. Anything it did not show, or that still needs an answer, stays.
  const receiptKey = savedToast && JSON.stringify([savedToast.savedJournal, savedToast.receipt, savedToast.storageMessage, savedToast.rewardMessage])
  const [readInline, setReadInline] = React.useState<string | null>(null)
  React.useLayoutEffect(() => { if (inlineConfirmedResult) setReadInline(receiptKey) }, [inlineConfirmedResult, receiptKey])
  const alreadyRead = savedToast?.completionAlreadyShown === true && savedToast.storageStatus === "CONFIRMED"
    && savedToast.reviewMessage === undefined && !savedToast.rewardRetry && !savedToast.rewardLoading && !savedToast.rewardPending
    && receiptKey === readInline
  const taskSurface = wideTask || showResult
  const previousResult = React.useRef(showResult)
  React.useLayoutEffect(() => {
    const returning = previousResult.current && !showResult
    previousResult.current = showResult
    if (!returning) return
    // The saved form has already left. Restore focus to the live destination,
    // not a detached Save button or a text input that would open the keyboard.
    const heading = [...(scrollRegionRef.current?.querySelectorAll<HTMLElement>("h1, h2") ?? [])]
      .find(node => node.closest("[hidden]") === null)
    if (heading) { heading.tabIndex = -1; heading.focus({ preventScroll: true }) }
  }, [showResult, scrollRegionRef])
  return (
    <ShellToastHostProvider>
      <DiscardQuestionHost />
      <InlineJournalSaveResultContext.Provider value={resultHost}>
      <div className={`app-shell${taskSurface ? " app-shell--task" : wideResults ? " app-shell--results" : ""}`}
        data-tab={tab} data-reduced-motion={reduced || undefined} style={{
        background: "var(--bg)",
        display: "flex", flexDirection: "column",
        maxWidth: "var(--app-shell-max-width)", margin: "0 auto",
      }}>
        <main ref={scrollRegionRef} className="app-scroll-region">
          {systemStatus}
          {!hideTabBar && !showResult && domainDock?.inline && <DomainDock key="sections" {...domainDock} />}
          <div hidden={showResult} style={showResult ? undefined : { display: "contents" }}>{children}</div>
          {showResult && savedToast && <JournalSaveResult result={savedToast} onClose={onDismissToast}
            onOpenSaved={onOpenSaved} onDecorateSaved={onDecorateSaved}
            onOpenTrends={onOpenTrends} onRetryReward={onRetryReward} />}
        </main>
        {savedToast !== null && !showResult && !inlineConfirmedResult && !alreadyRead && (
          <ShellToastOutlet>
            <SavedToast
              count={savedToast.count}
              phase={savedToast.phase}
              receipt={savedToast.receipt}
              reviewMessage={savedToast.reviewMessage}
              storageMessage={savedToast.storageMessage}
              rewardMessage={savedToast.rewardMessage}
              rewardRetry={savedToast.rewardRetry}
              rewardLoading={savedToast.rewardLoading}
              onRetryReward={onRetryReward}
              onDismiss={onDismissToast}
              onOpenTrends={onOpenTrends}
              onOpenBackup={onOpenBackup}
              onDecorateSaved={onDecorateSaved}
              onOpenSaved={onOpenSaved}
            />
          </ShellToastOutlet>
        )}
        {!hideTabBar && !showResult && (domainDock && !domainDock.inline
          ? <DomainDock {...domainDock} />
          : <TabBar tab={tab} onTab={onTab} onStartRecording={onStartRecording ?? (() => onTab("log"))} />)}
      </div>
      </InlineJournalSaveResultContext.Provider>
    </ShellToastHostProvider>
  )
}

export function useIsMobileShell(): boolean {
  const params = typeof window !== "undefined" ? new URLSearchParams(window.location.search) : null
  return !(params?.has("workspace") ?? false)
}
