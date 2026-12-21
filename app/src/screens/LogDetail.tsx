import React from "react"
import { ChevronDown, House } from "lucide-react"
import { accountJournalRecordsEnabled, deleteAccountJournalRecord, undoAccountJournalDeletion } from "../domain/account/account-journal-record-service"
import { accountJournalProjectionStatus, readAccountJournalPrivateEntry } from "../domain/account/account-journal-projection"
import { activeLocalAccount, journalOwner, localJournalScopeGeneration, onLocalJournalScopeChange } from "../domain/account/local-journal-ownership"
import { canEditJournalEntry } from "../domain/journal-edit-policy"
import { derivePlanExecutionRelation } from "../domain/plan-execution-relation"
import { AccountJournalHistory } from "./account/AccountJournalHistory"
import { IndexCard, MoodStrip } from "../components/JournalPrimitives"
import { BodyRecordSummary } from "../components/BodyRecordSummary"
import { ImportedActivityDetail } from "../components/ImportedActivityDetail"
import { GarminJournalActivityDetail } from "../components/GarminActivityDetail"
import { journalPainPartsForSafety } from "../domain/body-part-metadata"
import { calendarDayLabel } from "../components/MonthCalendar"
import { JournalConfirmationDialog } from "../components/JournalConfirmationDialog"
import { TermHelp } from "../components/TermHelp"
import type { TermId } from "../domain/glossary"
import { ENERGY_SYSTEM_META, type EnergySystemKey } from "../domain/energy-system-taxonomy"
import type { JournalEntry, PostSessionEntry, EveningEntry, RaceEntry } from "../domain/journal-store"
import { journalRpeLabel } from "../domain/quick-journal"
import { entriesForDate, loadJournalEntriesSnapshot, deleteEntry, restoreDeletedEntry } from "../domain/journal-store"
import { LOCAL_JOURNALS_CHANGED } from "../domain/journal-change-events"
import { TRASH_RETENTION_DAYS } from "../domain/journal-trash"
import { hasImportedField, isImportedField } from "../domain/field-provenance"
import { painLevelsRequireReview } from "../safety/memo-safety"
import { cardDate, dowOf, seasonOf } from "../domain/dates"
import { RaceSelfCheckSummary, SavedMemo } from "./log-entry/SavedEntryContext"
import { EffortScale } from "./log-entry/IntensitySummaryPanel"
import { CheckinRow, EntryDeleteRow, ImportedChip, SyncChip, TopBar2 } from "./journal-detail-primitives"
import { JournalDetailActions } from "./journal-detail-actions"
import { JournalDecorationSurface } from "./journal/JournalDecorationSurface"
import { JournalOriginalPlan } from "./journal/JournalOriginalPlan"
import { useActiveContentScroll } from "../hooks/useActiveContentScroll"
import { DecoratedJournalPageFrame } from "../components/DecoratedJournalPageFrame"
import { useJournalDecorationSnapshot } from "./journal/JournalDecorationPreview"
import { JournalShareTool } from "../components/JournalShareTool"
import { journalShareCard } from "../domain/journal-share-card"
import "../styles/journal-detail-reader.css"

const SleepInnEntry = React.lazy(() => import("./sleep-inn/SleepInnEntry").then(module => ({ default: module.SleepInnEntry })))

export type LogDetailVariant = "A" | "B"

export type LogDetailProps = {
  readonly date: string
  readonly variant?: LogDetailVariant
  readonly onBack?: () => void
  readonly onAddEntry?: (date: string) => void
  readonly onEditEntry?: (entry: JournalEntry) => void
  readonly onJournalSaved?: ((entry: JournalEntry) => void) | undefined
  readonly readerControls?: React.ReactNode
  readonly pageTopRef?: React.RefObject<HTMLDivElement>
  readonly initialEntryId?: string
  /** A contained reader may own its entry position and visible return control. */
  readonly alignInitialEntry?: boolean
  readonly readOnly?: boolean
  readonly entries?: readonly JournalEntry[]
  readonly readComplete?: boolean | undefined
  readonly decorationStudio?: {
    readonly onDone: () => void
    readonly onWriteToday?: () => void
    readonly previewMonth?: string
    readonly materialsFooter?: React.ReactNode
  }
}

export function LogDetail(props: LogDetailProps) {
  return <LogDetailJournal {...props} />
}

const SYSTEM_TERM: Readonly<Record<EnergySystemKey, TermId>> = {
  RECOVERY: "rec",
  BASE: "base",
  LT: "lt",
  VO2: "vo2",
  GLY: "gly",
  ATP_PC: "atp",
  MIXED_UNALLOCATED: "mix",
}

const SYSTEM_META = Object.fromEntries(
  (Object.entries(ENERGY_SYSTEM_META) as [EnergySystemKey, (typeof ENERGY_SYSTEM_META)[EnergySystemKey]][])
    .map(([key, meta]) => [meta.journalValue, {
      c: meta.code,
      n: meta.shortLabel,
      cls: key === "RECOVERY" || key === "MIXED_UNALLOCATED"
        ? "rest"
        : key.toLowerCase().replace("_pc", ""),
      term: SYSTEM_TERM[key],
    }]),
) as Record<string, { c: string; n: string; cls: string; term: TermId }>

function journalStorageLabel(entry: JournalEntry): string | null {
  const owner = journalOwner(entry.id)
  if (owner === undefined || owner !== null && owner !== activeLocalAccount()) return null
  if (owner === null) return entry.syncState === "local" ? "이 브라우저에 저장됨" : null
  const accountEntry = readAccountJournalPrivateEntry(entry.id)
  if (!accountEntry || accountEntry.syncState !== "local") return null
  switch (accountJournalProjectionStatus()) {
    case "PENDING": return "계정 저장 대기 중"
    case "REJECTED": return "계정 저장 거절"
    case "FAILED": return "계정 확인 실패"
    case "CONFLICT": return "충돌 확인 필요"
    default: return null
  }
}

function savedClock(iso: string): string {
  const d = new Date(iso)
  const p = (n: number) => String(n).padStart(2, "0")
  return `${p(d.getHours())}:${p(d.getMinutes())}`
}

function compactSummary(parts: readonly (string | null | undefined | false)[]): string {
  return parts.filter((part): part is string => typeof part === "string" && part.length > 0).join(" · ") || "세부 내용 펼쳐보기"
}

// A quick entry keeps its default title even if the logged time slot changed.
function reportedCompletion(entry: PostSessionEntry): string | null {
  if (entry.activityOutcome !== "COMPLETED" || !entry.plannedSessionLink
    || entry.fieldProvenance?.activityOutcome?.provenance !== "EXPLICIT") return null
  const slot = entry.activitySlot !== "SINGLE" && entry.fieldProvenance.activitySlot?.provenance === "EXPLICIT"
    ? entry.activitySlot : undefined
  const relation = derivePlanExecutionRelation(entry.activityOutcome, slot, entry.plannedSessionLink)
  return relation === "AS_PLANNED" ? "계획대로 완료" : relation === "MODIFIED" ? "시간대를 바꿔 완료" : "운동 완료"
}

function sessionSummary(entry: PostSessionEntry): string {
  const shownRpe = journalRpeLabel(entry)
  return compactSummary([
    entry.distanceKm ? `${entry.distanceKm} km` : null,
    entry.durationMin ? `${isImportedField("durationMin", entry.fieldProvenance) ? `${importedTimeLabel(entry)} ` : ""}${entry.durationMin}분` : null,
    entry.avgPace ? `${entry.avgPace}/km` : null,
    shownRpe === null ? null : `힘든 정도 ${shownRpe}/10`,
  ])
}

function importedTimeLabel(entry: PostSessionEntry): string {
  if (!isImportedField("durationMin", entry.fieldProvenance)) return "시간"
  if (isGarminProviderEntry(entry)) return "Garmin 전달 시간"
  const meaning = entry.fileObservation?.confirmation?.durationMeaning ?? entry.fileObservation?.durationMeaning
  return meaning === "TIMER" ? "타이머 시간" : meaning === "MOVING" ? "이동 시간"
    : meaning === "ELAPSED" ? "전체 경과 시간" : "파일 시간 · 종류 미확인"
}

function isGarminProviderEntry(entry: PostSessionEntry): boolean {
  return Object.values(entry.fieldProvenance ?? {}).some(field => field.provenance === "DERIVED"
    && field.derivationRuleId === "import:GARMIN:provider-v1" && field.derivedFrom?.includes("import:provider-activity"))
}

function raceSummary(entry: RaceEntry): string {
  return compactSummary([
    entry.stage === "pre" ? "경기 전" : "경기 후",
    entry.record || null,
    entry.rank || null,
    entry.result || null,
  ])
}

function eveningSummary(entry: EveningEntry): string {
  const mood = ["", "흐림", "무덤덤", "보통", "좋음", "최고"][entry.mood] ?? ""
  const painCount = Object.values(journalPainPartsForSafety(entry)).filter(level => level > 0).length
  return compactSummary([
    entry.sleepH > 0 ? `수면 ${entry.sleepH}h` : null,
    mood ? `기분 ${mood}` : null,
    painCount > 0 ? `불편한 곳 ${painCount}곳` : null,
  ])
}

function journalEntryViewKey(entry: JournalEntry, sourceIndex: number): string {
  return `${entry.kind}:${entry.id}:${sourceIndex}`
}

function JournalEntryDisclosure({
  panelId,
  kindLabel,
  title,
  summary,
  savedAt,
  position,
  open,
  standalone = false,
  imported = false,
  attention,
  onToggle,
  entryRef,
  children,
}: {
  readonly panelId: string
  readonly kindLabel: string
  readonly title: string
  readonly summary: string
  readonly savedAt: string
  readonly position: number
  readonly open: boolean
  readonly standalone?: boolean
  readonly imported?: boolean
  readonly attention?: string
  readonly onToggle: () => void
  readonly entryRef?: React.Ref<HTMLElement> | undefined
  readonly children: React.ReactNode
}) {
  if (standalone) {
    return (
      <section
        ref={entryRef}
        className="journal-entry-section"
        data-open="true"
        data-single="true"
        aria-label={compactSummary([kindLabel, title, savedClock(savedAt), imported ? "가져온 기록" : null, attention])}
      >
        <header className="journal-entry-single-meta">
          <strong>{kindLabel}</strong>
          {imported && <span>가져옴</span>}
          {attention !== undefined && <span data-attention="true">{attention}</span>}
          <time dateTime={savedAt}>{savedClock(savedAt)}</time>
        </header>
        <div id={panelId} className="journal-entry-disclosure__body">
          {children}
        </div>
      </section>
    )
  }

  return (
    <section ref={entryRef} className="journal-entry-section" data-open={open ? "true" : "false"}>
      <button
        type="button"
        className="journal-entry-summary"
        aria-expanded={open}
        aria-controls={panelId}
        aria-label={compactSummary([
          `${position}번째 기록`,
          kindLabel,
          title,
          summary,
          savedClock(savedAt),
          imported ? "가져온 기록" : null,
          attention,
          open ? "접기" : "펼쳐보기",
        ])}
        onClick={onToggle}
      >
        <span className="journal-entry-summary__kind">{kindLabel}</span>
        <span className="journal-entry-summary__copy">
          <strong>{title}</strong>
          <small>{summary}</small>
        </span>
        <span className="journal-entry-summary__aside">
          {(imported || attention !== undefined) && (
            <span className="journal-entry-summary__flags">
              {imported && <span>가져옴</span>}
              {attention !== undefined && <span data-attention="true">{attention}</span>}
            </span>
          )}
          <time dateTime={savedAt}>{savedClock(savedAt)}</time>
          <ChevronDown aria-hidden="true" size={18} />
        </span>
      </button>
      <div id={panelId} className="journal-entry-disclosure__body" hidden={!open}>
        {children}
      </div>
    </section>
  )
}

// ───────── A. Journal-page (실데이터) ─────────
function ReadOnlyJournalFrame({ date, children }: React.ComponentProps<typeof JournalDecorationSurface>) {
  const state = useJournalDecorationSnapshot()
  return state ? <DecoratedJournalPageFrame date={date} state={state}>{children}</DecoratedJournalPageFrame> : <>{children}</>
}

function LogDetailJournal({ date, onBack, onAddEntry, onEditEntry, onJournalSaved, readerControls, pageTopRef, initialEntryId, alignInitialEntry = true, decorationStudio, readOnly = false, entries: suppliedEntries, readComplete }: LogDetailProps) {
  const PageFrame = readOnly ? ReadOnlyJournalFrame : JournalDecorationSurface
  const [rev, setRev] = React.useState(0)
  const [sleepInnOpen, setSleepInnOpen] = React.useState(false)
  // 방금 지운 것 — 되돌리기 버튼을 그 자리에서 띄우기 위해 들고 있는다.
  // 휴지통(30일)에 남아 있으므로 이 상태가 사라져도 복구는 가능하다.
  const [justDeleted, setJustDeleted] = React.useState<
    { readonly id: string; readonly label: string; readonly trashed: boolean; readonly account?: boolean } | null
  >(null)
  const [pendingDelete, setPendingDelete] = React.useState<
    { readonly id: string; readonly label: string } | null
  >(null)
  const undoRef = React.useRef<HTMLButtonElement>(null)
  const renderedScope = localJournalScopeGeneration()
  const usesSuppliedEntries = suppliedEntries !== undefined
  const suppliedScope = React.useRef({ entries: suppliedEntries, scope: renderedScope })
  if (suppliedScope.current.entries !== suppliedEntries) suppliedScope.current = { entries: suppliedEntries, scope: renderedScope }
  const snapshot = React.useMemo(() => {
    // A supplied reader snapshot stays authoritative; a scope change cannot
    // replace it with another owner's local records or private overlay.
    if (suppliedEntries !== undefined && suppliedScope.current.scope !== renderedScope) return { entries: [], complete: false }
    const source = suppliedEntries ?? entriesForDate(date)
    return {
      entries: source.filter(entry => entry.date === date).map(entry => readAccountJournalPrivateEntry(entry.id) ?? entry),
      complete: readComplete ?? (suppliedEntries !== undefined || loadJournalEntriesSnapshot().readStatus === "complete"),
    }
  }, [date, rev, suppliedEntries, readComplete, renderedScope])
  const entries = snapshot.entries
  const renderedOwner = activeLocalAccount()
  // ACK is presentation state; only current-account records get a local policy copy.
  const actionEntries = entries.map(entry => accountJournalRecordsEnabled() && readAccountJournalPrivateEntry(entry.id)
    ? { ...entry, syncState: "local" as const } : entry)
  const edit = (candidate: JournalEntry) => {
    if (readOnly) return
    if (renderedOwner !== activeLocalAccount()) return
    const original = entries.find(entry => entry.id === candidate.id)
    if (!original) return
    const accountEntry = accountJournalRecordsEnabled() ? readAccountJournalPrivateEntry(candidate.id) : null
    if (accountEntry && accountEntry.savedAt !== original.savedAt) return
    if (!canEditJournalEntry(accountEntry ? { ...accountEntry, syncState: "local" } : original)) return
    onEditEntry?.(accountEntry ?? original)
  }
  React.useEffect(() => {
    const refresh = () => setRev(value => value + 1)
    const unsubscribe = onLocalJournalScopeChange(refresh)
    if (!usesSuppliedEntries) {
      window.addEventListener("trainoracle:account-journals-changed", refresh)
      window.addEventListener(LOCAL_JOURNALS_CHANGED, refresh)
      window.addEventListener("storage", refresh)
      window.addEventListener("focus", refresh)
    }
    return () => {
      unsubscribe()
      window.removeEventListener("trainoracle:account-journals-changed", refresh)
      window.removeEventListener(LOCAL_JOURNALS_CHANGED, refresh)
      window.removeEventListener("storage", refresh)
      window.removeEventListener("focus", refresh)
    }
  }, [usesSuppliedEntries])
  const remove = async (): Promise<boolean> => {
    if (readOnly || !pendingDelete) return false
    const { id, label } = pendingDelete
    const account = readAccountJournalPrivateEntry(id) !== null
    const accountDeleted = account ? await deleteAccountJournalRecord(id) : false
    const r = account ? { ok: accountDeleted, total: entriesForDate(date).length, trashed: accountDeleted } : deleteEntry(id)
    if (window.location.search.includes("uitest")) {
      console.log(`[JDEL] ok=${r.ok} remain=${r.total} trashed=${r.trashed}`)
    }
    if (!r.ok) {
      window.alert("지우지 못했어요. 잠시 후 다시 시도해 주세요.")
      return false
    }
    setPendingDelete(null)
    setJustDeleted({ id, label, trashed: r.trashed, account })
    setRev(v => v + 1)
    return true
  }
  React.useEffect(() => {
    if (justDeleted?.trashed) undoRef.current?.focus()
  }, [justDeleted])
  const undoRemove = async (id: string) => {
    if (readOnly) return
    const r = justDeleted?.account ? { ok: await undoAccountJournalDeletion(id) } : restoreDeletedEntry(id)
    if (window.location.search.includes("uitest")) console.log(`[JUNDO] ok=${r.ok}`)
    if (!r.ok) {
      window.alert("되돌리지 못했어요. 휴지통에서 다시 시도해 주세요.")
      return
    }
    if ("cleanupPending" in r && r.cleanupPending) window.alert("일지는 되돌렸어요. 보관 사본 정리를 마치지 못해 다시 확인이 필요해요.")
    setJustDeleted(null)
    setRev(v => v + 1)
  }
  const orderedEntries = React.useMemo(() => {
    const occurrences = new Map<string, number>()
    return entries.map((entry, sourceIndex) => {
      const identity = `${entry.kind}:${entry.id}`
      const occurrence = occurrences.get(identity) ?? 0
      occurrences.set(identity, occurrence + 1)
      return { entry, sourceIndex, viewKey: journalEntryViewKey(entry, occurrence) }
    }).sort((left, right) => {
      const leftTime = Date.parse(left.entry.savedAt)
      const rightTime = Date.parse(right.entry.savedAt)
      if (Number.isNaN(leftTime) || Number.isNaN(rightTime) || leftTime === rightTime) {
        return left.sourceIndex - right.sourceIndex
      }
      return leftTime - rightTime
    })
  }, [entries])
  const entryKeys = orderedEntries.map(({ viewKey }) => viewKey)
  const entrySignature = entryKeys.join("|")
  const targetIndex = initialEntryId ? orderedEntries.findIndex(({ entry }) => entry.id === initialEntryId) : -1
  const targetKey = targetIndex >= 0 ? entryKeys[targetIndex] : undefined
  const entryTargetRef = React.useRef<HTMLElement | null>(null)
  const [targetMounted, setTargetMounted] = React.useState(false)
  const captureEntryTarget = React.useCallback((element: HTMLElement | null) => {
    entryTargetRef.current = element
    if (element) element.tabIndex = -1
    setTargetMounted(element !== null)
  }, [])
  const [expandedEntryKeys, setExpandedEntryKeys] = React.useState<ReadonlySet<string>>(
    () => new Set(targetKey ? [targetKey] : initialEntryId === undefined && entryKeys.length <= 1 ? entryKeys : []),
  )
  const initialSelectionAvailable = snapshot.complete || (initialEntryId === undefined ? entryKeys.length > 0 : targetKey !== undefined)
  const previousView = React.useRef({ date, scope: renderedScope, initialEntryId, initialSelectionApplied: initialSelectionAvailable })
  React.useEffect(() => {
    const previous = previousView.current
    const newVisit = previous.date !== date || previous.scope !== renderedScope || previous.initialEntryId !== initialEntryId
    const firstCompletedRead = !previous.initialSelectionApplied && snapshot.complete
    previousView.current = { date, scope: renderedScope, initialEntryId,
      // A late partial snapshot has not applied the initial choice. Wait for
      // READY once, without reopening a choice already made by the reader.
      initialSelectionApplied: newVisit ? initialSelectionAvailable : previous.initialSelectionApplied || firstCompletedRead }
    if (newVisit || firstCompletedRead) {
      setExpandedEntryKeys(new Set(targetKey ? [targetKey] : initialEntryId === undefined && entryKeys.length <= 1 ? entryKeys : []))
    } else if (snapshot.complete) {
      // Ordinary additions/edits retain the reader's choices; removed records
      // only lose their own selection, without opening a replacement.
      setExpandedEntryKeys(current => new Set([...current].filter(key => entryKeys.includes(key))))
    }
  // Values do not reset selection; entrySignature tracks the current identities.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [date, renderedScope, initialEntryId, entrySignature, snapshot.complete])
  // The decoration surface can mount its children after this reader commits.
  // Start alignment from the target's actual mount, not a document lookup.
  useActiveContentScroll(alignInitialEntry && targetMounted && previousView.current.initialSelectionApplied ? targetKey ?? null : null, entryTargetRef, entryTargetRef)
  const allEntriesExpanded = entryKeys.length > 0 && entryKeys.every((key) => expandedEntryKeys.has(key))
  const toggleEntry = (key: string) => {
    previousView.current.initialSelectionApplied = true
    setExpandedEntryKeys((current) => {
      const next = new Set(current)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })
  }
  const toggleAllEntries = () => {
    previousView.current.initialSelectionApplied = true
    setExpandedEntryKeys(allEntriesExpanded ? new Set() : new Set(entryKeys))
  }
  const entryCounts = entries.reduce((counts, entry) => ({
    ...counts,
    [entry.kind]: counts[entry.kind] + 1,
  }), { "post-session": 0, race: 0, evening: 0 })
  const countSummary = compactSummary([
    entryCounts["post-session"] > 0 ? `훈련 ${entryCounts["post-session"]}` : null,
    entryCounts.race > 0 ? `경기 ${entryCounts.race}` : null,
    entryCounts.evening > 0 ? `컨디션·메모 ${entryCounts.evening}` : null,
  ])

  return (
    <div className={`journal-detail-page${decorationStudio ? " paper-grid" : " journal-detail-page--reader"}`}>
      {sleepInnOpen && <React.Suspense fallback={<p role="status">친구 방을 여는 중이에요.</p>}>
        <SleepInnEntry key={date} date={date} entryId={entries.find(entry => entry.id === initialEntryId && entry.kind === "evening")?.id}
          sourceJournal={{ entryId: initialEntryId }}
          onBack={() => { setSleepInnOpen(false); setRev(value => value + 1) }} onJournalSaved={entry => { onJournalSaved?.(entry); setRev(value => value + 1) }} />
      </React.Suspense>}
      {!decorationStudio && (readerControls === undefined ? <TopBar2 onBack={onBack}>일지</TopBar2> : readerControls)}
      <PageFrame key={date} date={date} hasEntries={entries.length > 0} pageTopRef={pageTopRef}
        emptyStudio={!!decorationStudio && !readOnly && snapshot.complete && !initialEntryId && !onAddEntry && entries.length === 0}
        initiallyOpen={decorationStudio !== undefined} onDone={decorationStudio?.onDone} onWriteToday={decorationStudio?.onWriteToday}
        previewMonth={decorationStudio?.previewMonth} materialsFooter={decorationStudio?.materialsFooter}
        readerAction={!readOnly && !decorationStudio && <button type="button" className="journal-detail-page__friends"
          onClick={() => setSleepInnOpen(true)}><House size={17} aria-hidden="true" />우리 집 친구들</button>}>

      <div className="journal-detail-page__date" role="heading" aria-level={1} aria-label={`${calendarDayLabel(date)} 일지`}>
        <IndexCard date={cardDate(date)} dow={dowOf(date)} season={seasonOf(date)} />
      </div>

      {entries.length > 0 && (
        <div className="journal-day-overview" aria-label={`${countSummary} 기록`}>
          <div>
            <span>이날 기록</span>
            <strong>{entries.length}개</strong>
            <small>{countSummary}</small>
          </div>
          {entries.length > 1 && (
            <button
              type="button"
              aria-pressed={allEntriesExpanded}
              onClick={toggleAllEntries}
            >{allEntriesExpanded ? "간단히 보기" : "모두 펼쳐보기"}</button>
          )}
        </div>
      )}

      {!readOnly && justDeleted && (
        <div data-testid="delete-undo" style={{
          margin: "14px 20px 0", padding: "11px 13px",
          border: "1px solid var(--ink)", background: "var(--surface)",
          display: "grid", gridTemplateColumns: "1fr auto", gap: 10, alignItems: "center",
        }}>
          <div style={{ fontFamily: "var(--mono)", fontSize: "var(--fs-mono-xs)", color: "var(--ink-2)", lineHeight: 1.6 }}>
            {justDeleted.label} 일지를 지웠어요.
            {justDeleted.trashed
              ? ` 휴지통에 ${TRASH_RETENTION_DAYS}일 동안 남아 있어요.`
              : " 이 기기에 자리가 없어 휴지통에 넣지 못했어요 — 되돌릴 수 없어요."}
          </div>
          {justDeleted.trashed && (
            <button
              ref={undoRef}
              type="button"
              data-testid="delete-undo-button"
              aria-label={`${justDeleted.label} 일지 되돌리기`}
              onClick={() => undoRemove(justDeleted.id)}
              style={{
                minHeight: 44, padding: "0 12px",
                border: "1px solid var(--ink)", background: "var(--ink)", color: "var(--bg)",
                fontFamily: "var(--mono)", fontSize: "var(--fs-mono-sm)", fontWeight: 600, cursor: "pointer",
                whiteSpace: "nowrap",
              }}
            >되돌리기</button>
          )}
        </div>
      )}

      {!snapshot.complete && <p role="status">
        기록을 아직 모두 확인하지 못했어요. {entries.length > 0 ? "현재 불러온 내용만 표시해요." : "기록이 없는 상태로 표시하지 않아요."}
      </p>}
      {snapshot.complete && initialEntryId !== undefined && targetKey === undefined && <p role="alert">
        선택한 일지를 찾지 못했어요. 삭제되었거나 지금 계정에서 볼 수 없는 기록일 수 있어요.
      </p>}
      {snapshot.complete && entries.length === 0 && (
        <div className="journal-empty-state">
          <div className="hand" style={{ fontSize: 22, color: "var(--pencil)", lineHeight: 1.35 }}>
            이 날의 일지는 아직 비어 있어요.
          </div>
          {!readOnly && onAddEntry !== undefined && (
            <button type="button" className="journal-empty-state__add" onClick={() => onAddEntry(date)}>
              첫 일지 쓰기
            </button>
          )}
        </div>
      )}

      {orderedEntries.map(({ entry, viewKey }, displayIndex) => {
        const panelId = `journal-entry-panel-${displayIndex}`
        const open = expandedEntryKeys.has(viewKey)
        const storageLabel = journalStorageLabel(entry)

        if (entry.kind === "post-session") {
          const imported = hasImportedField(entry.fieldProvenance)
          // Legacy standalone imports used BASE as a storage default, not a classification.
          // A reconciled, previously classified journal keeps its existing classification.
          const unknownImportedKind = imported && entry.fieldProvenance?.system?.provenance !== "EXPLICIT"
            && (entry.system === "" || entry.system === "base" && entry.objectiveDataState === undefined)
          const meta = unknownImportedKind ? { c: isGarminProviderEntry(entry) ? "DEVICE" : "FILE", n: "훈련 종류 미확인", cls: "rest", term: null }
            : entry.system === ""
            ? { c: "LOG", n: "빠른 기록", cls: "rest", term: null }
            : SYSTEM_META[entry.system] ?? { c: "??", n: entry.system, cls: "rest", term: null }
          const shownRpe = journalRpeLabel(entry)
          const bodyAnswer = !readOnly && !decorationStudio && readerControls != null
            && entry.fieldProvenance?.painCheckStatus?.provenance === "EXPLICIT"
            && !Object.values(entry.painParts ?? {}).some(level => level > 0)
            && (!entry.bodyPartMetadata || entry.bodyPartMetadata.observations?.length === 0)
            ? entry.painCheckStatus === "SIGNAL_REPORTED" ? "불편한 곳 있음"
              : entry.painCheckStatus === "NO_SIGNAL_REPORTED" ? "불편한 곳 없음" : null
            : null
          const quickTitle = entry.captureDepth === "QUICK" && entry.title === "계획대로 완료"
          const completionAnswer = !readOnly && quickTitle ? reportedCompletion(entry) : null
          const sessionTitle = completionAnswer || entry.title || "훈련 기록"
          const metrics = ([
            ["거리", entry.distanceKm, "km"],
            [importedTimeLabel(entry), entry.durationMin, "분"],
            ["평균 페이스", entry.avgPace, "/km"],
            ["힘든 정도", shownRpe, "/10"],
          ] as const).filter(([, value]) => value !== "" && value !== null)
          return (
            <JournalEntryDisclosure
              key={viewKey}
              entryRef={viewKey === targetKey ? captureEntryTarget : undefined}
              panelId={panelId}
              kindLabel="훈련"
              title={sessionTitle}
              summary={sessionSummary(entry)}
              savedAt={entry.savedAt}
              position={displayIndex + 1}
              open={open}
              standalone={entries.length === 1 && open}
              imported={imported}
              onToggle={() => toggleEntry(viewKey)}
            >
              <div className="journal-entry-card journal-entry-card--session">
                <div className="journal-entry-card__meta">
                  <span className={`etag ${meta.cls}`}><span className="d"></span><span className="c">{meta.c}</span><span className="n">{meta.n}</span></span>
                  {meta.term !== null && <TermHelp term={meta.term} />}
                  {storageLabel !== null && <SyncChip label={storageLabel} />}
                  {imported && <ImportedChip />}
                </div>
                <div className="journal-entry-card__title">{sessionTitle}</div>
                {metrics.length > 0 && <div className="journal-entry-metrics">
                  {metrics.map(([label, value, unit], metricIndex) => (
                    <div key={label} className="journal-entry-metric" data-last={metricIndex === metrics.length - 1 ? "true" : undefined}>
                      <div className="journal-entry-metric__label">{label}{label === "힘든 정도" && <TermHelp term="rpe" />}</div>
                      <div className="journal-entry-metric__value">
                        <span className="journal-entry-metric__number">{value}</span>
                        <span className="journal-entry-metric__unit">{unit}</span>
                      </div>
                      {label === "힘든 정도" && <EffortScale value={entry.rpe} />}
                    </div>
                  ))}
                </div>}
                {entry.fileObservation && <ImportedActivityDetail observation={entry.fileObservation} />}
                {open && !readOnly && isGarminProviderEntry(entry)
                  && <GarminJournalActivityDetail entryId={entry.id} durationMissing={entry.durationMin === ""} />}
                <BodyRecordSummary entry={entry} />
                {bodyAnswer && <div className="journal-private-answer"><p>몸 상태 <strong>{bodyAnswer}</strong></p></div>}
                <SavedMemo entry={entry} text={entry.memo} fontSize={19} reportedRpeVisible={shownRpe !== null && entry.rpe > 0} />
                <JournalOriginalPlan entry={entry} />
                {!readOnly && <EntryDeleteRow entryId={entry.id} onDelete={() => setPendingDelete({ id: entry.id, label: "훈련" })} />}
                {!readOnly && <AccountJournalHistory entryId={entry.id} />}
              </div>
            </JournalEntryDisclosure>
          )
        }

        if (entry.kind === "race") {
          return (
            <JournalEntryDisclosure
              key={viewKey}
              entryRef={viewKey === targetKey ? captureEntryTarget : undefined}
              panelId={panelId}
              kindLabel="경기"
              title={entry.record || entry.result || "경기 기록"}
              summary={raceSummary(entry)}
              savedAt={entry.savedAt}
              position={displayIndex + 1}
              open={open}
              standalone={entries.length === 1 && open}
              onToggle={() => toggleEntry(viewKey)}
            >
              <div className="journal-entry-card journal-entry-card--race">
                <div className="journal-entry-card__meta journal-entry-card__meta--apart">
                  <span className="journal-entry-card__eyebrow">RACE DAY · {entry.stage === "pre" ? "직전" : "직후"}</span>
                  {storageLabel !== null && <SyncChip label={storageLabel} />}
                </div>
                {entry.record && <div className="journal-entry-card__record">{entry.record}</div>}
                {(entry.rank || entry.result) && (
                  <div className="journal-entry-card__result">{[entry.rank, entry.result].filter(Boolean).join(" · ")}</div>
                )}
                <RaceSelfCheckSummary entry={entry} />
                <SavedMemo entry={entry} text={entry.memo} fontSize={18} />
                {!readOnly && <EntryDeleteRow entryId={entry.id} onDelete={() => setPendingDelete({ id: entry.id, label: "경기" })} />}
                {!readOnly && <AccountJournalHistory entryId={entry.id} />}
              </div>
            </JournalEntryDisclosure>
          )
        }

        const needsReview = painLevelsRequireReview(journalPainPartsForSafety(entry))
        return (
          <JournalEntryDisclosure
            key={viewKey}
            entryRef={viewKey === targetKey ? captureEntryTarget : undefined}
            panelId={panelId}
            kindLabel="컨디션·메모"
            title={entry.note.trim().slice(0, 40) || "몸과 마음 기록"}
            summary={eveningSummary(entry)}
            savedAt={entry.savedAt}
            position={displayIndex + 1}
            open={open}
            standalone={entries.length === 1 && open}
            attention={needsReview ? "통증 확인" : undefined}
            onToggle={() => toggleEntry(viewKey)}
          >
            <div className="journal-entry-card journal-entry-card--checkin">
              <CheckinRow lb="수면" v={(entry.sleepH > 0 || entry.fieldProvenance?.sleepH?.provenance === "EXPLICIT") ? `${entry.sleepH} h · ${["", "나쁨", "부족", "보통", "좋음", "최고"][entry.sleepQuality] ?? "—"}` : "미기록"} />
              {entry.weightKg && <CheckinRow lb="체중" v={`${entry.weightKg} kg`} />}
              {entry.restingHr && <CheckinRow lb="안정시 심박" v={`${entry.restingHr} bpm`} />}
              <BodyRecordSummary entry={entry} />
              <CheckinRow lb="감정" v={entry.mood > 0 ? "" : "미기록"} right={entry.mood > 0 ? <MoodStrip level={entry.mood} showLabel /> : undefined} last={!entry.note} />
              <div style={{ padding: entry.note ? "0 14px" : 0 }}>
                <SavedMemo entry={entry} text={entry.note} fontSize={17} />
              </div>
              <div style={{ padding: "0 14px" }}>
                {!readOnly && <EntryDeleteRow entryId={entry.id} onDelete={() => setPendingDelete({ id: entry.id, label: "컨디션·메모" })} />}
                {!readOnly && <AccountJournalHistory entryId={entry.id} />}
              </div>
            </div>
            {needsReview && (
              <div className="journal-entry-review" data-testid="pain-review-persist">
                <div className="journal-entry-review__title">
                  REVIEW · 통증 4 이상 기록됨<TermHelp term="review" />
                </div>
                <div className="journal-entry-review__copy">
                  이 날 강한 통증이 적혀 있어요. 통증이 계속되면 훈련 전에 지도자·보호자와 꼭 상의해 주세요. 기록은 그대로 보관돼요.
                </div>
              </div>
            )}
          </JournalEntryDisclosure>
        )
      })}

      {entries.length > 0 && (
        <>
          <div className="journal-day-end" data-testid="journal-day-end" aria-hidden="true"><span>기록 끝</span></div>
          {!readOnly && <JournalDetailActions
            date={date}
            entries={actionEntries}
            onAddEntry={onAddEntry}
            onEditEntry={onEditEntry ? edit : undefined}
          />}
          {!readOnly && !decorationStudio && snapshot.complete && <JournalDayShare entries={orderedEntries} />}
        </>
      )}

      {!readOnly && pendingDelete && (
        <JournalConfirmationDialog
          title={`${pendingDelete.label} 일지를 지울까요?`}
          description={`${TRASH_RETENTION_DAYS}일 안에는 휴지통에서 되돌릴 수 있어요. 이후에는 완전히 삭제돼요.`}
          confirmLabel="휴지통으로 이동"
          returnFocusTo={() => document.getElementById(`journal-delete-${pendingDelete.id}`)}
          onCancel={() => setPendingDelete(null)}
          onConfirm={remove}
        />
      )}
      </PageFrame>
    </div>
  )
}

function JournalDayShare({ entries }: { readonly entries: readonly { readonly entry: JournalEntry; readonly viewKey: string }[] }) {
  // Match the reader's occurrence keys without changing duplicate stored IDs.
  const cards = entries.flatMap(({ entry, viewKey }) => { const card = journalShareCard(entry); return card ? [{ viewKey, card }] : [] })
  const [selected, setSelected] = React.useState<string | null>(null)
  const card = cards.find(item => item.viewKey === selected) ?? cards[0]
  if (!card) return null
  return <div className="journal-day-share">
    {cards.length > 1 && <label>공유할 운동<select aria-label="공유할 운동" value={card.viewKey} onChange={event => setSelected(event.target.value)}>{cards.map((item, index) => <option key={item.viewKey} value={item.viewKey}>{index + 1}번째 운동 · {item.card.metrics.map(metric => metric.value).join(" · ")}</option>)}</select></label>}
    <JournalShareTool key={card.viewKey} card={card.card} />
  </div>
}
