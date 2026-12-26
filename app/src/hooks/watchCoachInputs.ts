import { subscribeCoachAccess } from "../domain/account/coach-access"
import { onLocalJournalScopeChange } from "../domain/account/local-journal-ownership"
import { LOCAL_JOURNALS_CHANGED, watchJournalEvents } from "../domain/journal-change-events"

export function watchCoachInputs(refresh: () => void) {
  const off = subscribeCoachAccess(refresh)
  const offOwner = onLocalJournalScopeChange(refresh)
  const events = [LOCAL_JOURNALS_CHANGED, "storage", "pageshow", "focus"]
  const offEvents = watchJournalEvents(events, refresh)
  return () => {
    off()
    offOwner()
    offEvents()
  }
}
