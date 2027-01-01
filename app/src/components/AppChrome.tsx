import {
  ArrowRight,
  BookOpen,
  CalendarDays,
  CircleCheck,
  House,
  Plus,
  TrendingUp,
  X,
} from "lucide-react"
import type { LucideIcon } from "lucide-react"
import { useLayoutEffect, useRef } from "react"
import { LOCAL_SAVE_NOTICE, SYNC_UPSELL_NOTICE } from "../domain/journal-store"
import type { SavedFactReceipt } from "../domain/save-receipt"
import { isWithinTrailingDays, isoToDate } from "../domain/dates"
import { todayISO } from "../domain/journal-store"

export type AppTab = "home" | "journal" | "log" | "plan" | "trends"
export type AppDestination = Exclude<AppTab, "log">
export type ToastPhase = "enter" | "exit"

type TabItem = {
  readonly id: AppDestination
  readonly label: string
  readonly icon: LucideIcon
}

const TAB_ITEMS: readonly TabItem[] = [
  { id: "home", label: "홈", icon: House },
  { id: "journal", label: "일지", icon: BookOpen },
  { id: "plan", label: "훈련", icon: CalendarDays },
  { id: "trends", label: "오라클", icon: TrendingUp },
] as const

const APP_SHELL_TAB_BAR_HEIGHT = "--app-shell-tab-bar-height"

export function useMeasuredTabBarHeight() {
  const navRef = useRef<HTMLElement>(null)

  useLayoutEffect(() => {
    const nav = navRef.current
    if (nav === null || typeof window === "undefined") return
    const shell = nav.closest(".app-shell") as HTMLElement | null
    if (shell === null) return

    const previousValue = shell.style.getPropertyValue(APP_SHELL_TAB_BAR_HEIGHT)
    const previousPriority = shell.style.getPropertyPriority(APP_SHELL_TAB_BAR_HEIGHT)
    const measure = () => {
      const boundsHeight = nav.getBoundingClientRect().height
      if (boundsHeight <= 0) return
      const style = window.getComputedStyle(nav)
      // Beside the content the dock covers none of its height.
      if (style.getPropertyValue("--dock-side").trim() === "1") {
        shell.style.setProperty(APP_SHELL_TAB_BAR_HEIGHT, "0px")
        return
      }
      // Consumers add the OS safe area once. Keep every other part of the
      // footer's flex footprint, including its padding, borders and outer gap.
      const safeArea = Number.parseFloat(style.getPropertyValue("--app-shell-tab-bar-safe-area")) || 0
      const footprint = boundsHeight - safeArea + (Number.parseFloat(style.marginTop) || 0) + (Number.parseFloat(style.marginBottom) || 0)
      if (footprint > 0) shell.style.setProperty(APP_SHELL_TAB_BAR_HEIGHT, `${footprint}px`)
    }

    measure()
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measure)
    observer?.observe(nav)

    return () => {
      observer?.disconnect()
      if (previousValue === "") shell.style.removeProperty(APP_SHELL_TAB_BAR_HEIGHT)
      else shell.style.setProperty(APP_SHELL_TAB_BAR_HEIGHT, previousValue, previousPriority)
    }
  }, [])

  return navRef
}

export function TabBar({ tab, onTab, onStartRecording }: {
  readonly tab: AppTab
  readonly onTab: (tab: AppDestination) => void
  readonly onStartRecording: () => void
}) {
  const navRef = useMeasuredTabBarHeight()

  return (
    <nav ref={navRef} className="app-tab-bar app-navigation-dock" aria-label="주 탭">
      {TAB_ITEMS.flatMap(({ id, label, icon: Icon }, index) => {
        const active = tab === id
        const destination = (
          <button
            className="app-tab-bar__button"
            type="button"
            key={id}
            onClick={() => onTab(id)}
            aria-current={active ? "page" : undefined}
            data-active={active ? "true" : "false"}
            data-category={id === "plan" ? "training" : id === "trends" ? "oracle" : id}
          >
            <Icon aria-hidden="true" size={22} />
            <span>{label}</span>
          </button>
        )
        return index === 1 ? [destination, <button key="record-action" className="app-tab-bar__button app-tab-bar__record" data-category="record" type="button" aria-label="기록하기" onClick={onStartRecording}>
          <Plus aria-hidden="true" size={22} /><span>기록</span>
        </button>] : [destination]
      })}
    </nav>
  )
}

export function SavedToast({
  count,
  phase,
  receipt = { kind: "generic" },
  reviewMessage,
  storageMessage,
  rewardMessage,
  rewardRetry = false,
  rewardLoading = false,
  onRetryReward,
  onDismiss,
  onOpenTrends,
  onOpenBackup,
  onDecorateSaved,
  onOpenSaved,
}: {
  readonly count: number
  readonly phase: ToastPhase
  readonly receipt?: SavedFactReceipt
  readonly reviewMessage?: string
  readonly storageMessage?: string
  readonly rewardMessage?: string
  readonly rewardRetry?: boolean
  readonly rewardLoading?: boolean
  readonly onRetryReward?: () => void
  readonly onDismiss?: () => void
  readonly onOpenTrends?: () => void
  readonly onOpenBackup?: () => void
  readonly onDecorateSaved?: () => void
  readonly onOpenSaved?: () => void
}) {
  const presentation = receiptPresentation(receipt)
  const needsReview = reviewMessage !== undefined
  const detail = needsReview ? reviewMessage : presentation.detail
  const actionable = !needsReview && presentation.actionLabel !== undefined
  // generic receipt의 "백업 안내 보기"는 추이가 아니라 백업/복원 화면으로 이동한다 (§4-2)
  const onAction = receipt.kind === "generic" ? onOpenBackup : onOpenTrends

  return (
    <div
      role={needsReview ? "alert" : "status"}
      aria-atomic="true"
      data-toast-priority={needsReview ? "review" : "receipt"}
      className={`saved-toast saved-toast--${phase}`}
    >
      <div className="saved-toast__surface">
        <div className="saved-toast__heading">
          <strong>
            {!needsReview && <CircleCheck className="saved-toast__check" aria-hidden="true" size={18} />}
            {storageMessage ?? (needsReview ? LOCAL_SAVE_NOTICE : presentation.title)}
            {count > 0 ? ` · 총 ${count}건` : ""}
          </strong>
          {(needsReview || onDismiss !== undefined) && (
            <button type="button" aria-label={needsReview ? "검토 안내 닫기" : "저장 안내 닫기"} title="닫기" onClick={onDismiss}>
              <X aria-hidden="true" size={19} />
            </button>
          )}
        </div>
        {detail != null && <div className="saved-toast__detail">{detail}</div>}
        {rewardMessage !== undefined && <div className="saved-toast__reward">{rewardMessage}</div>}
        {rewardRetry && onRetryReward && <button className="saved-toast__action" type="button" disabled={rewardLoading} onClick={onRetryReward}>
          {rewardLoading ? "포인트 확인 중" : "포인트 다시 확인"}
        </button>}
        {actionable && (
          <button className="saved-toast__action" type="button" onClick={onAction}>
            {presentation.actionLabel}
            <ArrowRight aria-hidden="true" size={15} />
          </button>
        )}
        {!needsReview && receipt.savedDate !== undefined && onOpenSaved && <button className="saved-toast__action" type="button" onClick={onOpenSaved}>기록 보기<ArrowRight aria-hidden="true" size={15} /></button>}
        {!needsReview && receipt.savedDate !== undefined && onDecorateSaved && <button className="saved-toast__action" type="button" onClick={onDecorateSaved}>일지 꾸미기<ArrowRight aria-hidden="true" size={15} /></button>}
      </div>
    </div>
  )
}

export function receiptPresentation(receipt: SavedFactReceipt): {
  readonly title: string
  readonly detail: string | null
  readonly actionLabel?: string
} {
  const dateLabel = receipt.savedDate === undefined ? undefined : savedDateLabel(receipt.savedDate)
  const canOpenRecentTrends = receipt.savedDate !== undefined
    && isWithinTrailingDays(receipt.savedDate, todayISO(), 28)
  switch (receipt.kind) {
    case "pain":
      return {
        title: `${dateLabel === undefined ? "" : `${dateLabel} `}통증 기록이 저장됐어요`,
        detail: receipt.moodAlsoSaved
          ? "기분도 함께 저장됐어요."
          : null,
        ...(canOpenRecentTrends ? { actionLabel: "통증 추이 보기" } : {}),
      }
    case "mood":
      return {
        title: `${dateLabel === undefined ? "" : `${dateLabel} `}기분 기록이 저장됐어요`,
        detail: null,
        ...(canOpenRecentTrends ? { actionLabel: "기분 추이 보기" } : {}),
      }
    case "distance":
      return {
        title: `${dateLabel === undefined ? "" : `${dateLabel} `}${receipt.distanceKm}\u00a0km 저장`,
        detail: "직접 입력한 거리만 기록했어요.",
        ...(canOpenRecentTrends ? { actionLabel: "거리 추이 보기" } : {}),
      }
    case "generic":
      return {
        title: dateLabel === undefined ? LOCAL_SAVE_NOTICE : `${dateLabel} 기록을 남겼어요.`,
        detail: SYNC_UPSELL_NOTICE,
        actionLabel: "백업 안내 보기",
      }
  }
}

function savedDateLabel(date: string): string {
  if (date === todayISO()) return "오늘"
  const localDate = isoToDate(date)
  return `${localDate.getMonth() + 1}월 ${localDate.getDate()}일`
}
