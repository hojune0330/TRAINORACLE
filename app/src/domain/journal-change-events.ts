export const LOCAL_JOURNALS_CHANGED = "trainoracle:local-journals-changed"
export const JOURNAL_STORAGE_PROBE_KEY = "__to_probe__"

// Each journal read checks writability. Reacting to that check in another tab
// would start another read there, causing the tabs to refresh one another.
export function journalStorageListener(refresh: () => void) {
  return (event: Event) => {
    if (event.type === "storage" && "key" in event && event.key === JOURNAL_STORAGE_PROBE_KEY) return
    refresh()
  }
}

export function watchJournalEvents(events: readonly string[], refresh: () => void): () => void {
  const listener = journalStorageListener(refresh)
  for (const event of events) window.addEventListener(event, listener)
  return () => { for (const event of events) window.removeEventListener(event, listener) }
}

/** Payload-free invalidation; readers still enforce the active account scope. */
export function announceLocalJournalChange(): void {
  try {
    if (typeof window !== "undefined") window.dispatchEvent(new Event(LOCAL_JOURNALS_CHANGED))
  } catch {
    // UI notifications must never turn a confirmed storage write into a failure.
  }
}
