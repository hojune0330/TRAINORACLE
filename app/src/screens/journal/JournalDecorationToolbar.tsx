import { CompanionMotion } from "../../components/CompanionMotion"
import {
  ArrowLeft,
  BookOpen,
  Check,
  ChevronDown,
  ClipboardPaste,
  Copy,
  Gift,
  LayoutGrid,
  Layers2,
  LockKeyhole,
  Palette,
  PenLine,
  Smile,
  Sticker,
  Type,
  UserRoundX,
} from "lucide-react"
import React from "react"
import { calendarReducedMotion } from "../../hooks/useCalendarMotion"
import { RewardActionButton } from "../../components/rewards/RewardActionButton"
import "./journal-decoration-reward-actions.css"
import {
  DECORATION_COLLECTIONS,
  MAX_DECORATION_ITEMS_PER_PAGE,
  acquisitionLabel,
  collectionBundleCost,
  collectionItemsByGroup,
  collectionSubtitle,
  collectionVisibleInShop,
} from "../../domain/decorations"
import type { DecorationCatalogItem, DecorationCollection, TextInkId } from "../../domain/decorations"
import { StickerInkChoices } from "./JournalTextStickerSheet"

type DrawerFilter =
  | "ALL"
  | "MATERIALS"
  | "STICKER"
  | "STAMP"
  | "TAPE"
  | "THEME"
  | "AVATAR"
  | "INK"
  | "EMOJI_STICKER"

type MaterialCategory = Exclude<DrawerFilter, "ALL" | "MATERIALS" | "EMOJI_STICKER">

const DRAWER_FILTERS: readonly { readonly id: DrawerFilter; readonly label: string }[] = [
  { id: "ALL", label: "전체" },
  { id: "STICKER", label: "스티커" },
  { id: "STAMP", label: "도장" },
  { id: "TAPE", label: "테이프" },
  { id: "THEME", label: "테마" },
  { id: "AVATAR", label: "아바타" },
  { id: "INK", label: "글자색" },
  { id: "EMOJI_STICKER", label: "이모지" },
]

const MATERIAL_CATEGORY_ORDER: readonly MaterialCategory[] = [
  "STICKER",
  "STAMP",
  "TAPE",
  "THEME",
  "AVATAR",
  "INK",
]

const MATERIAL_CATEGORY_LABELS: Readonly<Record<MaterialCategory, string>> = {
  STICKER: "스티커",
  STAMP: "도장",
  TAPE: "테이프",
  THEME: "테마",
  AVATAR: "아바타",
  INK: "글자색",
}

function materialDisplayName(item: DecorationCatalogItem): string {
  if (item.id === "THEME_TRACK_NOTEBOOK") return "기본 · 트랙 노트"
  if (item.id === "INK_NAVY") return "기본 · 남색 잉크"
  return item.name
}

/** 컬렉션 진입 카드 접근성 라벨 날개: "한 개 4포인트" / "활동 보상" / "기간 한정 무료". */
function collectionEntryHint(collection: DecorationCollection): string {
  const acquisition = collection.defaultAcquisition
  if (acquisition.kind === "POINTS" || acquisition.kind === "BUNDLE") return `한 개 ${acquisition.cost}포인트`
  if (acquisition.kind === "REWARD") return "활동 보상"
  return "기간 한정 무료"
}

function pointAcquisition(item: DecorationCatalogItem): boolean {
  return item.acquisition.kind === "POINTS" || item.acquisition.kind === "BUNDLE"
}

/*
 * 이모지 스티커는 기존 48종 전용 레일을 유지한다. 재료 서랍 안에서도
 * 44px 터치 타깃과 페이지 배치 수를 그대로 보여 준다.
 */
function EmojiStickerGrid({
  items,
  pageItemCounts,
  calendarMode,
  blockedReason,
  sample,
  onApply,
  onUnavailable,
}: {
  readonly items: readonly DecorationCatalogItem[]
  readonly pageItemCounts: ReadonlyMap<string, number>
  readonly calendarMode: boolean
  readonly blockedReason: string | null
  readonly sample: boolean
  readonly onApply: (item: DecorationCatalogItem) => void
  readonly onUnavailable: (message: string) => void
}) {
  if (items.length === 0) return null
  return (
    <section className="journal-decoration-toolbar__emoji-section" aria-labelledby="decoration-emoji-title">
      <h3 id="decoration-emoji-title">이모지 스티커</h3>
      {!sample && <small>{calendarMode ? "위아래 여백에 각각 3개까지" : `한 페이지에 장식 ${MAX_DECORATION_ITEMS_PER_PAGE}개까지`}</small>}
      <div className="journal-decoration-toolbar__emoji-grid" role="group" aria-label="이모지 스티커">
        {items.map((item) => {
          const count = pageItemCounts.get(item.id) ?? 0
          return (
            <button
              key={item.id}
              type="button"
              data-used={count > 0 ? "true" : undefined}
              data-blocked={blockedReason === null ? undefined : "true"}
              aria-disabled={blockedReason === null ? undefined : "true"}
              aria-label={`${item.name} 이모지 ${sample ? "예시에 붙이기" : "붙이기"}${count > 0 ? `, 현재 ${count}개` : ""}${blockedReason === null ? "" : `, ${blockedReason}`}`}
              onClick={() => blockedReason === null ? onApply(item) : onUnavailable(blockedReason)}
            >
              <span aria-hidden="true">{item.emoji}</span>
              {count > 0 && <b aria-hidden="true">{count}</b>}
            </button>
          )
        })}
      </div>
    </section>
  )
}

function MaterialTile({
  item,
  active,
  owned,
  count,
  sample,
  previewing,
  blockedReason,
  onActivate,
  onPreview,
  onPreviewEnd,
}: {
  readonly item: DecorationCatalogItem
  readonly active: boolean
  readonly owned: boolean
  readonly count: number
  readonly sample: boolean
  readonly previewing: boolean
  readonly blockedReason: string | null
  readonly onActivate: () => void
  readonly onPreview: () => void
  readonly onPreviewEnd: () => void
}) {
  const timerRef = React.useRef<number | null>(null)
  const previewingRef = React.useRef(false)
  const suppressClickRef = React.useRef(false)
  const onPreviewRef = React.useRef(onPreview)
  const onPreviewEndRef = React.useRef(onPreviewEnd)

  React.useEffect(() => { onPreviewRef.current = onPreview }, [onPreview])
  React.useEffect(() => { onPreviewEndRef.current = onPreviewEnd }, [onPreviewEnd])

  const stopTimer = (): void => {
    if (timerRef.current !== null) window.clearTimeout(timerRef.current)
    timerRef.current = null
  }

  const endPreview = (): void => {
    stopTimer()
    if (!previewingRef.current) return
    previewingRef.current = false
    onPreviewEndRef.current()
  }

  const schedulePreview = (delay: number, suppressClick: boolean): void => {
    if (blockedReason !== null) return
    stopTimer()
    timerRef.current = window.setTimeout(() => {
      previewingRef.current = true
      suppressClickRef.current = suppressClick
      onPreviewRef.current()
    }, delay)
  }

  React.useEffect(() => () => {
    stopTimer()
    if (previewingRef.current) onPreviewEndRef.current()
  }, [])

  const statusLabel = sample ? "예시에 적용" : blockedReason !== null
    ? `사용할 수 없음, ${blockedReason}`
    : !owned
      ? acquisitionLabel(item.acquisition)
      : item.compatibleSlots.length > 0
        ? "붙이기"
        : active ? "적용 중" : "적용하기"
  const displayName = materialDisplayName(item)

  return (
    <button
      type="button"
      className={`journal-decoration-toolbar__material-tile${owned ? "" : " journal-decoration-reward-material"}`}
      data-active={active ? "true" : undefined}
      data-blocked={blockedReason === null ? undefined : "true"}
      data-previewing={previewing ? "true" : undefined}
      aria-label={`${displayName} ${statusLabel}`}
      aria-pressed={item.compatibleSlots.length === 0 ? active : undefined}
      aria-disabled={blockedReason === null ? undefined : "true"}
      title={item.description}
      onContextMenu={(event) => event.preventDefault()}
      onPointerEnter={(event) => {
        if (event.pointerType === "mouse") schedulePreview(600, false)
      }}
      onPointerLeave={endPreview}
      onPointerDown={(event) => {
        if (event.pointerType !== "mouse") schedulePreview(400, true)
      }}
      onPointerUp={endPreview}
      onPointerCancel={endPreview}
      onClick={() => {
        if (suppressClickRef.current) {
          suppressClickRef.current = false
          return
        }
        onActivate()
      }}
    >
      <span
        className="journal-decoration-toolbar__material-preview"
        data-category={item.category}
        data-collection={item.collection === undefined ? undefined : "true"}
        aria-hidden="true"
      >
        {item.category === "INK"
          ? <span className="journal-decoration-toolbar__ink-swatch" />
          : <img src={`${import.meta.env.BASE_URL}${item.assetPath}`} alt="" draggable="false" loading="lazy" />}
      </span>
      <span className="journal-decoration-toolbar__material-name">{displayName}</span>
      {!owned && (
        <span className="journal-decoration-toolbar__material-cost" aria-hidden="true">
          {pointAcquisition(item)
            ? <><LockKeyhole size={12} /> {item.cost}P</>
            : <><Gift size={12} /> {item.acquisition.kind === "SEASON" ? "시즌" : "보상"}</>}
        </span>
      )}
      {!owned && !sample && <span className="journal-decoration-reward-material__action" aria-hidden="true">
        {pointAcquisition(item) ? "받기" : "조건 보기"}
      </span>}
      {owned && active && item.compatibleSlots.length === 0 && (
        <span className="journal-decoration-toolbar__material-check" aria-hidden="true"><Check size={12} /></span>
      )}
      {count > 0 && <b className="journal-decoration-toolbar__material-count" aria-hidden="true">{count}</b>}
    </button>
  )
}

type JournalDecorationToolbarProps = {
  readonly hasEntries: boolean
  readonly sample?: boolean
  readonly selectedTextInk?: TextInkId | undefined
  readonly onPickTextInk?: ((ink: TextInkId) => void) | undefined
  readonly items: readonly DecorationCatalogItem[]
  readonly open: boolean
  readonly renderLauncher?: boolean
  readonly drawerOpen: boolean
  readonly activeItemIds: ReadonlySet<string>
  readonly availablePoints: number
  /** 계정 서버가 묶음 가격을 검증할 때까지 기기 저장에서만 노출한다. */
  readonly bundlePurchasesEnabled: boolean
  readonly purchasableItemIds: ReadonlySet<string>
  readonly pageItemCounts: ReadonlyMap<string, number>
  readonly canPlace?: boolean
  readonly selectedIndex: number | null
  readonly placementCount: number
  readonly clipboardAvailable: boolean
  readonly notice: string
  readonly rewardKey?: number
  readonly previewItemId: string | null
  /** 오늘(ISO) — 컬렉션 시즌·은퇴·라이선스 만료 판정에 쓴다. */
  readonly today: string
  readonly onApply: (item: DecorationCatalogItem) => void
  readonly onPurchase: (item: DecorationCatalogItem) => void
  readonly onPurchaseBundle: (collection: DecorationCollection) => void
  readonly onDrawerClose: () => void
  readonly onDrawerOpen: () => void
  readonly onOpen: () => void
  readonly onPreview: (item: DecorationCatalogItem) => void
  readonly onPreviewEnd: () => void
  readonly onUnavailable: (message: string) => void
  readonly onClearAvatar: () => void
  readonly onMoveBackward: () => void
  readonly onMoveForward: () => void
  readonly onCopySelected: () => void
  readonly onPaste: () => void
  readonly onOpenTextSticker?: () => void
  /** Restrict the shared materials drawer to assets that can decorate calendar margins. */
  readonly calendarMode?: boolean
  /** Optional calendar-editor actions rendered after the catalog inside the drawer. */
  readonly materialsFooter?: React.ReactNode
}

export function JournalDecorationLauncher({ onOpen }: { readonly onOpen: () => void }) {
  return (
    <div className="journal-decoration-launch" data-decoration-interaction="true">
      <button type="button" onClick={onOpen} aria-label="일지 꾸미기 열기">
        <Palette aria-hidden="true" size={16} />
        꾸미기
      </button>
    </div>
  )
}

export function JournalDecorationToolbar(props: JournalDecorationToolbarProps) {
  const drawerRef = React.useRef<HTMLElement>(null)
  const drawerId = React.useId()
  const [toolFilter, setToolFilter] = React.useState<DrawerFilter>("ALL")
  /* 현재 펼쳤진 컬렉션 id. 레지스트리에 컬렉션이 늘어도 이 상태 하나로 동작한다. */
  const [openCollectionId, setOpenCollectionId] = React.useState<string | null>(null)
  const [pendingPurchaseId, setPendingPurchaseId] = React.useState<string | null>(null)
  const [pendingBundleId, setPendingBundleId] = React.useState<string | null>(null)
  const calendarMaterialCategories = new Set(["THEME", "STICKER", "STAMP", "TAPE", "EMOJI_STICKER"])
  const visibleItems = props.calendarMode
    ? props.items.filter((item) => calendarMaterialCategories.has(item.category))
    : props.items

  React.useEffect(() => {
    if (props.calendarMode) {
      setToolFilter("ALL")
      setOpenCollectionId(null)
      setPendingPurchaseId(null)
      setPendingBundleId(null)
    }
  }, [props.calendarMode])

  React.useEffect(() => {
    if (!props.drawerOpen) {
      setPendingPurchaseId(null)
      setPendingBundleId(null)
      setOpenCollectionId(null)
    }
  }, [props.drawerOpen])

  // The outer editor handles Escape, including drafts and text stickers.
  React.useLayoutEffect(() => {
    const drawer = drawerRef.current
    if (!drawer || !props.drawerOpen) return
    const catalog = drawer.querySelector<HTMLElement>(".journal-decoration-reward-scroll")
    if (catalog) catalog.scrollTop = 0
    const rail = drawer.querySelector<HTMLElement>(".journal-decoration-toolbar__filters")
    const item = rail?.querySelector<HTMLElement>('[aria-pressed="true"]')
    if (item && rail) {
      const distance = item.getBoundingClientRect().left - rail.getBoundingClientRect().left
        + (item.offsetWidth - rail.clientWidth) / 2
      rail.scrollTo?.({ left: rail.scrollLeft + distance, behavior: calendarReducedMotion() ? "auto" : "smooth" })
    }
  }, [props.drawerOpen, toolFilter, openCollectionId])

  const opener = React.useRef<HTMLButtonElement | null>(null)
  React.useLayoutEffect(() => {
    const drawer = drawerRef.current
    if (!drawer) return
    drawer.toggleAttribute("inert", !props.drawerOpen)
    if (props.drawerOpen) {
      drawer.querySelector<HTMLButtonElement>(".journal-decoration-toolbar__icon")?.focus({ preventScroll: true })
    } else if (opener.current?.isConnected && props.selectedIndex === null) {
      opener.current.focus({ preventScroll: true })
      opener.current = null
    }
  }, [props.drawerOpen, props.open])

  if (!props.open) {
    return props.renderLauncher === false ? null : <JournalDecorationLauncher onOpen={props.onOpen} />
  }

  const chooseTool = (filter: DrawerFilter, button: HTMLButtonElement) => {
    opener.current = button
    if (props.drawerOpen && toolFilter === filter && !openCollectionId) {
      props.onDrawerClose()
      return
    }
    props.onPreviewEnd()
    setToolFilter(filter)
    setPendingPurchaseId(null)
    setPendingBundleId(null)
    setOpenCollectionId(null)
    props.onDrawerOpen()
  }

  const sample = props.sample === true
  const placementBlockedReason = sample ? null : props.calendarMode ? props.placementCount >= 6 ? "달력 여백에는 장식을 6개까지 둘 수 있어요." : null : !props.hasEntries
    ? "기록을 먼저 남기면 붙일 수 있어요."
    : props.placementCount >= MAX_DECORATION_ITEMS_PER_PAGE
      ? `한 페이지에 ${MAX_DECORATION_ITEMS_PER_PAGE}개까지 붙일 수 있어요.`
      : null

  const blockedReasonFor = (item: DecorationCatalogItem): string | null => {
    if (sample) return null
    if (item.compatibleSlots.length > 0) return placementBlockedReason
    if (!props.calendarMode && !props.hasEntries && item.category !== "THEME") return "기록을 먼저 남기면 사용할 수 있어요."
    return null
  }

  const activateItem = (item: DecorationCatalogItem): void => {
    if (sample) { props.onApply(item); return }
    const blockedReason = blockedReasonFor(item)
    if (blockedReason !== null) {
      props.onUnavailable(blockedReason)
      return
    }
    if (props.purchasableItemIds.has(item.id)) {
      setPendingBundleId(null)
      setPendingPurchaseId(item.id)
      return
    }
    if (!props.hasEntries && !props.calendarMode) {
      props.onPreview(item)
      return
    }
    props.onApply(item)
  }

  const renderPurchaseRow = (item: DecorationCatalogItem): React.ReactNode => {
    if (pendingPurchaseId !== item.id) return null
    if (!pointAcquisition(item)) {
      /* 보상·시즌 아이템은 포인트로 살 수 없다 — 받는 조건만 알려 준다. */
      return (
        <div className="journal-decoration-toolbar__purchase-row journal-decoration-reward-card" role="group" aria-label={`${item.name} 받는 조건`}>
          <div className="journal-decoration-reward-card__summary">
            <Gift className="journal-decoration-reward-card__icon" aria-hidden="true" size={24} />
            <span>
              <strong>{item.name}</strong>
              <small>{acquisitionLabel(item.acquisition)}</small>
            </span>
          </div>
          <RewardActionButton tone="quiet" type="button" onClick={() => setPendingPurchaseId(null)}>닫기</RewardActionButton>
        </div>
      )
    }
    const missingPoints = Math.max(0, item.cost - props.availablePoints)
    return (
      <div className="journal-decoration-toolbar__purchase-row journal-decoration-reward-card" role="group" aria-label={`${item.name} 받기 확인`}>
        <div className="journal-decoration-reward-card__summary">
          <span className="journal-decoration-reward-card__art" aria-hidden="true">
            {item.category === "INK" ? <PenLine size={24} />
              : <img src={`${import.meta.env.BASE_URL}${item.assetPath}`} alt="" draggable="false" />}
          </span>
          <span>
            <strong>{item.name}</strong>
            <small>{item.cost === 0 ? "포인트 없이 받을 수 있어요." : missingPoints > 0 ? `${missingPoints}P 더 필요해요.` : `${item.cost}P를 사용해 받을까요?`}</small>
            {item.cost > 0 && <small>사용 가능 {props.availablePoints}P</small>}
          </span>
        </div>
        <div className="journal-decoration-reward-card__actions">
          <RewardActionButton
            type="button"
            className="journal-decoration-reward-card__confirm"
            disabled={missingPoints > 0}
            onClick={() => {
              props.onPurchase(item)
              setPendingPurchaseId(null)
            }}
          >
            {item.cost === 0 ? "무료로 받기" : `${item.cost}P로 받기`}
          </RewardActionButton>
          <RewardActionButton tone="quiet" type="button" onClick={() => setPendingPurchaseId(null)}>취소</RewardActionButton>
        </div>
      </div>
    )
  }

  const renderMaterialCategory = (category: MaterialCategory): React.ReactNode => {
    if (sample && category === "INK") return null
    const partOfMaterialDrawer = category === "STICKER" || category === "STAMP" || category === "TAPE"
    if (toolFilter !== "ALL" && toolFilter !== category && !(toolFilter === "MATERIALS" && partOfMaterialDrawer)) return null
    const categoryItems = visibleItems.filter((item) => item.category === category && item.collection === undefined)
      .sort((a, b) => Number(props.purchasableItemIds.has(a.id)) - Number(props.purchasableItemIds.has(b.id)))
    if (categoryItems.length === 0) return null
    return (
      <React.Fragment key={category}>
        {(toolFilter === "ALL" || toolFilter === "MATERIALS") && <h3 className="journal-decoration-toolbar__section-title">{MATERIAL_CATEGORY_LABELS[category]}</h3>}
        {category === "INK" && props.hasEntries && <h3 className="journal-decoration-toolbar__scope">모든 일지의 본문 색</h3>}
        {(props.calendarMode || props.hasEntries) && category === "THEME" && <p className="journal-decoration-toolbar__scope">{props.calendarMode ? "모든 달에 공통으로 적용돼요." : "모든 일지에 공통으로 적용돼요."}</p>}
        {category === "AVATAR" && props.hasEntries && (
          <button
            type="button"
            className="journal-decoration-toolbar__material-tile journal-decoration-toolbar__material-tile--none"
            data-active={props.activeItemIds.has("avatar:none") ? "true" : undefined}
            aria-label="아바타 없음 적용하기"
            aria-pressed={props.activeItemIds.has("avatar:none")}
            onClick={props.onClearAvatar}
          >
            <span className="journal-decoration-toolbar__material-preview" aria-hidden="true"><UserRoundX size={30} /></span>
            <span className="journal-decoration-toolbar__material-name">아바타 없음</span>
            {props.activeItemIds.has("avatar:none") && (
              <span className="journal-decoration-toolbar__material-check" aria-hidden="true"><Check size={12} /></span>
            )}
          </button>
        )}
        {categoryItems.map((item) => {
          const owned = !props.purchasableItemIds.has(item.id)
          const blockedReason = blockedReasonFor(item)
          return (
            <React.Fragment key={item.id}>
              <MaterialTile
                item={item}
                sample={sample}
                active={props.activeItemIds.has(item.id)}
                owned={owned}
                count={props.pageItemCounts.get(item.id) ?? 0}
                previewing={props.previewItemId === item.id}
                blockedReason={blockedReason}
                onActivate={() => activateItem(item)}
                onPreview={() => props.onPreview(item)}
                onPreviewEnd={props.onPreviewEnd}
              />
            </React.Fragment>
          )
        })}
      </React.Fragment>
    )
  }

  const emojiItems = visibleItems.filter((item) => item.category === "EMOJI_STICKER")
  const showEmoji = toolFilter === "ALL" || toolFilter === "EMOJI_STICKER"
  const showCollectionEntries = toolFilter === "ALL" || toolFilter === "MATERIALS" || toolFilter === "STICKER"
  /*
   * 진입 카드를 보일 컬렉션: 상점 노출 중이거나(ACTIVE·시즌 내·라이선스 유효), 은퇴했어도 이미 보유한 아이템이 있으면
   * (retire-never-delete) 계속 붙일 수 있게 들어가는 길을 남건다. Surface가 은퇴·미보유 아이템은 items에서 이미 걸렀다.
   */
  const collectionsWithItems = DECORATION_COLLECTIONS
    .map((collection) => ({ collection, items: visibleItems.filter((item) => item.collection === collection.id) }))
    .filter(({ items }) => items.length > 0)
  const openCollection = collectionsWithItems.find(({ collection }) => collection.id === openCollectionId)
  const pendingPurchase = visibleItems.find(item => item.id === pendingPurchaseId)

  const renderBundleRow = (collection: DecorationCollection, items: readonly DecorationCatalogItem[], confirmation = false): React.ReactNode => {
    if (sample || !props.bundlePurchasesEnabled || collection.bundle === undefined || !collectionVisibleInShop(collection, props.today)) return null
    const ownedIds = new Set(items.filter((item) => !props.purchasableItemIds.has(item.id)).map((item) => item.id))
    const remaining = items.filter((item) => props.purchasableItemIds.has(item.id) && pointAcquisition(item) && item.availability === "ACTIVE")
    if (remaining.length < 2) return null
    const cost = collectionBundleCost(collection, ownedIds) ?? 0
    const missingPoints = Math.max(0, cost - props.availablePoints)
    const pending = pendingBundleId === collection.id
    if (confirmation !== pending) return null
    return (
      <div className={pending ? "journal-decoration-reward-confirmation" : "journal-decoration-toolbar__bundle"}>
        {!pending
          ? (
              <RewardActionButton
                type="button"
                className="journal-decoration-toolbar__bundle-button journal-decoration-reward-bundle"
                aria-label={`${collection.title} 남은 ${remaining.length}종 한 번에 받기, ${cost}포인트`}
                onClick={() => {
                  setPendingPurchaseId(null)
                  setPendingBundleId(collection.id)
                }}
              >
                <Gift aria-hidden="true" size={20} />
                <span>{`남은 ${remaining.length}종 한 번에 받기`}</span>
                <b>{`${cost}P`}</b>
              </RewardActionButton>
            )
          : (
              <div className="journal-decoration-toolbar__purchase-row journal-decoration-reward-card" role="group" aria-label={`${collection.title} 한 번에 받기 확인`}>
                <div className="journal-decoration-reward-card__summary">
                  <Gift className="journal-decoration-reward-card__icon" aria-hidden="true" size={24} />
                  <span>
                    <strong>{`${collection.title} ${remaining.length}종`}</strong>
                    <small>{cost === 0 ? "포인트 없이 모두 받을 수 있어요." : missingPoints > 0 ? `${missingPoints}P 더 필요해요.` : `${cost}P를 사용해 모두 받을까요?`}</small>
                    {cost > 0 && <small>사용 가능 {props.availablePoints}P</small>}
                  </span>
                </div>
                <div className="journal-decoration-reward-card__actions">
                  <RewardActionButton
                    type="button"
                    className="journal-decoration-reward-card__confirm"
                    disabled={missingPoints > 0}
                    onClick={() => {
                      props.onPurchaseBundle(collection)
                      setPendingBundleId(null)
                    }}
                  >
                    {cost === 0 ? "무료로 모두 받기" : `${cost}P로 모두 받기`}
                  </RewardActionButton>
                  <RewardActionButton tone="quiet" type="button" onClick={() => setPendingBundleId(null)}>취소</RewardActionButton>
                </div>
              </div>
            )}
      </div>
    )
  }

  const renderCollection = (collection: DecorationCollection, items: readonly DecorationCatalogItem[]): React.ReactNode => (
    <section className="journal-decoration-toolbar__collection" aria-labelledby="decoration-collection-title">
      <header>
        <button
          type="button"
          className="journal-decoration-toolbar__collection-back"
          onClick={() => {
            setOpenCollectionId(null)
            setPendingPurchaseId(null)
            setPendingBundleId(null)
          }}
        >
          <ArrowLeft aria-hidden="true" size={16} />
          TrainOracle 재료
        </button>
        <div>
          <h3 id="decoration-collection-title">{collection.title}</h3>
          <p>{collectionSubtitle(collection)}</p>
        </div>
      </header>

      {renderBundleRow(collection, items)}

      <details className="journal-decoration-toolbar__source-note">
        <summary>그림 출처 보기</summary>
        <p>{collection.sourceNote}</p>
        <a href={`${import.meta.env.BASE_URL}legal/open-source.html#${collection.id}`} target="_blank" rel="noreferrer">자산 출처와 라이선스</a>
      </details>

      <div className="journal-decoration-toolbar__items">
        {collectionItemsByGroup(collection).flatMap(({ group }) => {
          const groupItems = items.filter((item) => item.collectionGroup === group.id)
          if (groupItems.length === 0) return []
          return [
            <h4 className="journal-decoration-toolbar__section-title" key={`${group.id}-title`}>{group.label}</h4>,
            ...groupItems.map((item) => {
              const owned = !props.purchasableItemIds.has(item.id)
              const blockedReason = blockedReasonFor(item)
              return (
                <React.Fragment key={item.id}>
                  <MaterialTile
                    item={item}
                    sample={sample}
                    active={props.activeItemIds.has(item.id)}
                    owned={owned}
                    count={props.pageItemCounts.get(item.id) ?? 0}
                    previewing={props.previewItemId === item.id}
                    blockedReason={blockedReason}
                    onActivate={() => activateItem(item)}
                    onPreview={() => props.onPreview(item)}
                    onPreviewEnd={props.onPreviewEnd}
                  />
                </React.Fragment>
              )
            }),
          ]
        })}
      </div>
    </section>
  )

  const showQuick = !props.calendarMode && props.hasEntries && props.canPlace && !props.drawerOpen
    && props.selectedIndex === null && !props.clipboardAvailable && placementBlockedReason === null
  const favorites = showQuick ? visibleItems.filter(item => item.starterOwned && item.category === "STICKER") : []

  return (
    <>
      {favorites.length > 0 && <div className="studio-favorites" role="group" aria-label="바로 붙이기" data-decoration-interaction="true">
        <span>바로 붙이기</span>
        {favorites.map(item => <button key={item.id} type="button" title={item.name + " 바로 붙이기"}
          aria-label={item.name + " 바로 붙이기"} onClick={() => activateItem(item)}>
          <img src={import.meta.env.BASE_URL + item.assetPath} alt="" width={38} height={38} draggable="false" />
        </button>)}
      </div>}

      {props.notice !== "" && <p className={`journal-decoration-editor__notice${props.rewardKey ? " journal-decoration-editor__notice--reward" : ""}`} role="status" aria-live="polite">
        {props.rewardKey && <CompanionMotion key={props.rewardKey} motion="nod" autoPlay />}<span>{props.notice}</span>
      </p>}

      {!props.calendarMode && <nav className="journal-decoration-editor__dock app-choice-group" aria-label="일지 꾸미기 도구" data-decoration-interaction="true">
        <button className="app-choice-control" type="button" aria-label="모든 꾸미기 도구" aria-pressed={props.drawerOpen && toolFilter === "ALL"} data-tool="all" onClick={event => chooseTool("ALL", event.currentTarget)}><LayoutGrid aria-hidden="true" size={19} /><span>전체</span></button>
        <button className="app-choice-control" type="button" aria-label="꾸미기 재료 도구" aria-pressed={props.drawerOpen && toolFilter === "MATERIALS"} data-tool="materials" onClick={event => chooseTool("MATERIALS", event.currentTarget)}><Sticker aria-hidden="true" size={19} /><span>재료</span></button>
        <button className="app-choice-control" type="button" aria-label="이모지 스티커 도구" aria-pressed={props.drawerOpen && toolFilter === "EMOJI_STICKER"} data-tool="emoji_sticker" onClick={event => chooseTool("EMOJI_STICKER", event.currentTarget)}><Smile aria-hidden="true" size={19} /><span>이모지</span></button>
        {props.onOpenTextSticker !== undefined && (
          <button className="app-choice-control" type="button" data-tool="text" aria-label="글 스티커 도구" onClick={props.onOpenTextSticker}><Type aria-hidden="true" size={19} /><span>글</span></button>
        )}
        <button className="app-choice-control" type="button" aria-label="페이지 테마 도구" data-tool="theme" aria-pressed={props.drawerOpen && toolFilter === "THEME"} onClick={event => chooseTool("THEME", event.currentTarget)}><BookOpen aria-hidden="true" size={19} /><span>테마</span></button>
        <button className="app-choice-control" type="button" aria-label="글자색 도구" data-tool="ink" aria-pressed={props.drawerOpen && toolFilter === "INK"} onClick={event => chooseTool("INK", event.currentTarget)}><PenLine aria-hidden="true" size={19} /><span>글자색</span></button>
      </nav>}

      {!props.calendarMode && !props.drawerOpen && (props.selectedIndex !== null || props.clipboardAvailable) && (
        <div className="journal-decoration-editor__selection-actions" role="toolbar" aria-label="선택한 장식 편집">
          {props.selectedIndex !== null && (
            <>
              <button type="button" disabled={props.selectedIndex <= 0} onClick={props.onMoveBackward} aria-label="선택한 장식을 한 칸 뒤로 보내기"><Layers2 aria-hidden="true" size={16} /><span>뒤로</span></button>
              <button type="button" disabled={props.selectedIndex >= props.placementCount - 1} onClick={props.onMoveForward} aria-label="선택한 장식을 한 칸 앞으로 가져오기"><Layers2 aria-hidden="true" size={16} /><span>앞으로</span></button>
              <button type="button" onClick={props.onCopySelected} aria-label="선택한 장식 복사"><Copy aria-hidden="true" size={16} /><span>복사</span></button>
            </>
          )}
          {props.clipboardAvailable && (
            <button type="button" onClick={props.onPaste} aria-label="복사한 장식 붙여넣기"><ClipboardPaste aria-hidden="true" size={16} /><span>붙이기</span></button>
          )}
        </div>
      )}

      <section
        ref={drawerRef}
        id={drawerId}
        className="journal-decoration-toolbar"
        data-open={props.drawerOpen ? "true" : "false"}
        data-confirming={pendingPurchaseId !== null || pendingBundleId !== null || undefined}
        aria-label="꾸미기 재료 서랍"
        aria-hidden={props.drawerOpen ? undefined : "true"}
        data-decoration-interaction="true"
      >
        {props.drawerOpen && <>
        <div className="journal-decoration-toolbar__drawer-header">
          <header>
            <div>
              <strong>{props.calendarMode ? "달력에 쓸 재료" : sample ? "예시 꾸미기" : "재료 서랍"}</strong>
              {/* 포인트를 제목 줄에 붙여 서랍 헤더를 두 줄로 줄인다 — 타일 그리드 노출 면적 확보. */}
              {!sample && <small className="journal-decoration-toolbar__points">베타 포인트 · 사용 가능 <b>{props.availablePoints}P</b></small>}
              {!sample && !props.calendarMode && !props.hasEntries && <span>기록을 남기기 전에는 테마만 미리 볼 수 있어요.</span>}
            </div>
            <button type="button" className="journal-decoration-toolbar__icon" onClick={props.onDrawerClose} aria-label={props.calendarMode ? "달력 재료 서랍 접기" : "재료 서랍 접기"} title={props.calendarMode ? "달력 재료 서랍 접기" : "재료 서랍 접기"} aria-expanded={props.drawerOpen} aria-controls={drawerId}><span>접기</span><ChevronDown aria-hidden="true" size={16} /></button>
          </header>
        </div>

        {openCollection === undefined && (props.calendarMode || showCollectionEntries || toolFilter === "STAMP" || toolFilter === "TAPE" || toolFilter === "AVATAR") && (
          <div className="journal-decoration-toolbar__filters app-choice-group" role="group" aria-label="꾸미기 재료 종류">
            {DRAWER_FILTERS.filter((filter) => props.calendarMode
              ? filter.id === "ALL" || calendarMaterialCategories.has(filter.id)
              : filter.id === "STICKER" || filter.id === "STAMP" || filter.id === "TAPE" || filter.id === "AVATAR").map((filter) => (
              <button
                className="app-choice-control"
                key={filter.id}
                type="button"
                aria-pressed={toolFilter === filter.id}
                onClick={() => {
                  props.onPreviewEnd()
                  setToolFilter(filter.id)
                  setPendingPurchaseId(null)
                  setPendingBundleId(null)
                }}
              >
                {filter.label}
              </button>
            ))}
          </div>
        )}

        <div className="journal-decoration-reward-scroll">
        {toolFilter === "INK" && props.onPickTextInk && <div className="studio-text-inks">
          <h3>{sample ? "예시 한마디 색" : props.selectedTextInk ? "선택한 글 스티커 색" : "새 글 스티커 색"}</h3>
          <StickerInkChoices label="글 스티커 색" selected={props.selectedTextInk} onChoose={props.onPickTextInk} />
        </div>}
        {openCollection !== undefined
          ? renderCollection(openCollection.collection, openCollection.items)
          : (
              <>
                {toolFilter !== "EMOJI_STICKER" && (
                  <div className="journal-decoration-toolbar__items">
                    {MATERIAL_CATEGORY_ORDER.flatMap((category) => [
                      renderMaterialCategory(category),
                      ...(category === "STICKER" && showCollectionEntries
                        ? collectionsWithItems.map(({ collection, items }) => {
                            const previewItems = collection.entryPreviewItemIds
                              .map((itemId) => items.find((item) => item.id === itemId))
                              .filter((item): item is DecorationCatalogItem => item !== undefined)
                            const preview = previewItems.length > 0 ? previewItems : items.slice(0, 4)
                            return (
                              <button
                                type="button"
                                className="journal-decoration-toolbar__collection-entry"
                                key={`open-collection-${collection.id}`}
                                onClick={() => {
                                  setOpenCollectionId(collection.id)
                                  setPendingPurchaseId(null)
                                }}
                                aria-label={`${collection.title} ${items.length}종 보기, ${collectionEntryHint(collection)}`}
                              >
                                <span className="journal-decoration-toolbar__collection-preview" aria-hidden="true">
                                  {preview.slice(0, 4).map((item) => (
                                    <img key={item.id} src={`${import.meta.env.BASE_URL}${item.assetPath}`} alt="" draggable="false" loading="lazy" />
                                  ))}
                                </span>
                                <span>
                                  <strong>{collection.title}</strong>
                                  <small>{collectionSubtitle(collection)}</small>
                                </span>
                                <span aria-hidden="true">보기</span>
                              </button>
                            )
                          })
                        : []),
                    ])}
                  </div>
                )}

                {showEmoji && (
                  <EmojiStickerGrid
                    items={emojiItems}
                    pageItemCounts={props.pageItemCounts}
                    calendarMode={Boolean(props.calendarMode)}
                    sample={sample}
                    blockedReason={placementBlockedReason}
                    onApply={props.onApply}
                    onUnavailable={props.onUnavailable}
                  />
                )}
              </>
            )}
        {/* After the materials, not under them: a fixed row left a short phone almost no room to pick from. */}
        {props.materialsFooter}
        </div>
        {pendingPurchase !== undefined && renderPurchaseRow(pendingPurchase)}
        {openCollection !== undefined && renderBundleRow(openCollection.collection, openCollection.items, true)}
        </>}
      </section>
    </>
  )
}
