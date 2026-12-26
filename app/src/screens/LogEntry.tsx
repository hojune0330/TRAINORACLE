import { EntryChooser } from "./log-entry/EntryChooser"
import { EveningCheckin } from "./log-entry/EveningCheckin"
import { PostSessionForm } from "./log-entry/PostSessionForm"
import { RaceForm } from "./log-entry/RaceForm"
import { QuickSessionForm } from "./log-entry/QuickSessionForm"
import type { JournalEntryType, LogEntryType } from "./log-entry/shared"
import type { JournalEntry } from "../domain/journal-store"
import type { PlannedSessionLink, PlannedSessionLogDraft } from "../domain/planned-session-link"

export type EntryType = "choose" | "quick-session" | JournalEntryType

export interface LogEntryProps {
  readonly entryType?: EntryType
  readonly onBack?: () => void
  readonly onExit?: (() => void) | undefined
  readonly onDone?: (entryType: LogEntryType, savedEntry?: JournalEntry, reviewMessage?: string, storageMessage?: string) => void
  readonly targetDate?: string
  readonly initialEntry?: JournalEntry
  readonly initialBodyPartId?: string | undefined
  readonly initialSection?: "sleep" | undefined
  readonly embedded?: boolean | undefined
  readonly onNavigationReady?: ((exit: (() => void) | null) => void) | undefined
  readonly plannedSessionLink?: PlannedSessionLink
  readonly onContinueDetailed?: (entry: JournalEntry) => void
  readonly onSaved?: (entry: JournalEntry, reviewMessage?: string, storageMessage?: string) => void
  /** 기기 데이터 가져오기 화면 진입 — 선택 화면에서만 노출 */
  readonly onOpenImport?: () => void
  readonly onPlanLogin?: (() => void) | undefined
  readonly onWritePlanned?: ((draft: PlannedSessionLogDraft) => void) | undefined
}

export function LogEntry({ entryType = "choose", onBack, onExit, onDone, onSaved, onOpenImport, onPlanLogin, onWritePlanned, onContinueDetailed, targetDate, initialEntry, initialBodyPartId, initialSection, embedded, onNavigationReady, plannedSessionLink }: LogEntryProps) {
  if (entryType === "choose") {
    return <EntryChooser onBack={onBack} onPick={(picked) => onDone?.(picked)} onOpenImport={onOpenImport} onWritePlanned={onWritePlanned} targetDate={targetDate} />
  }
  const handleSaved = (
    picked: JournalEntryType,
    savedEntry: JournalEntry,
    reviewMessage?: string,
    storageMessage?: string,
  ) => {
    if (storageMessage !== undefined) {
      onDone?.(picked, savedEntry, reviewMessage, storageMessage)
      return
    }
    if (reviewMessage === undefined) {
      onDone?.(picked, savedEntry)
      return
    }

    onDone?.(picked, savedEntry, reviewMessage)
  }
  const draftKey = `${entryType}:${initialEntry?.id ?? targetDate ?? "new"}`
  if (entryType === "quick-session") return (
    <QuickSessionForm
      key={draftKey}
      onBack={onBack}
      onExit={onExit}
      targetDate={targetDate}
      initialEntry={initialEntry?.kind === "post-session" ? initialEntry : undefined}
      plannedSessionLink={plannedSessionLink}
      onPlanLogin={onPlanLogin}
      onDone={(entry, reviewMessage, storageMessage) => handleSaved("post-session", entry, reviewMessage, storageMessage)}
      onContinueDetailed={onContinueDetailed}
      onSaved={onSaved}
    />
  )
  if (entryType === "post-session") return <PostSessionForm key={draftKey} onBack={onBack} onExit={onExit} onDone={handleSaved} targetDate={targetDate} initialEntry={initialEntry} plannedSessionLink={plannedSessionLink} />
  if (entryType === "evening") return <EveningCheckin key={draftKey} onBack={onBack} onExit={onExit} onDone={handleSaved} targetDate={targetDate} initialEntry={initialEntry} initialBodyPartId={initialBodyPartId} initialSection={initialSection} embedded={embedded} onNavigationReady={onNavigationReady} />
  if (entryType === "race") return <RaceForm key={draftKey} onBack={onBack} onExit={onExit} onDone={handleSaved} targetDate={targetDate} initialEntry={initialEntry} />
  return null
}

export { BodyDiagram } from "./log-entry/BodyDiagram"
