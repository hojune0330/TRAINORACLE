import { useMemo } from "react"
import { captureCoachScope, coachScopeCurrent } from "../domain/coach-scope"
import { loadEntriesForPlanSafety, type PostSessionEntry } from "../domain/journal-store"
import { recentJournalReview } from "../domain/plan-beta-flow"
import { sameStoredContent, type PlanBetaStateV3 } from "../domain/plan-beta-schema"
import { readPlanBetaStateFromStorage } from "../domain/plan-beta-store"
import { derivePlanCycleResponse } from "../domain/plan-cycle-response"
import { feedbackForLoggedSession } from "../domain/coach-decision"
import { useLocalToday } from "./useLocalToday"
import { usePlanEvidenceHistory } from "./usePlanEvidenceHistory"

// Rebuild from the currently permitted records. Never persist the result or
// substitute a newer entry for the revision shown on a save receipt.
export function useCurrentWorkoutResponse(source: PostSessionEntry | PlanBetaStateV3) {
  const today = useLocalToday()
  const { canRead, history, journalReadComplete, revision, scope } = usePlanEvidenceHistory(true)
  return useMemo(() => {
    if (!canRead || !journalReadComplete || history.kind !== "loaded") return
    const grant = captureCoachScope()
    if (!grant) return
    const current = readPlanBetaStateFromStorage()
    if (current.kind !== "loaded" || current.state.version !== 3) return
    const read = loadEntriesForPlanSafety()
    if (read.status !== "complete" || recentJournalReview(read.entries, new Date())) return
    const entry = "activePlan" in source ? undefined : source
    if (!entry && !sameStoredContent(current.state, source)) return
    if (entry && (entry.date > today || !entry.plannedSessionLink
      || !read.entries.some(row => row.kind === "post-session" && row.id === entry.id && row.savedAt === entry.savedAt
        && row.plannedSessionLink?.plannedSessionId === entry.plannedSessionLink?.plannedSessionId))) return
    const response = derivePlanCycleResponse(read.entries, current.state, history, today)
    if (response.painReview || response.conflictCount || response.duplicateCount || response.rejectedLinkCount) return
    const verdict = entry ? feedbackForLoggedSession(current.state, response, read.entries, entry) : response.decision
    return coachScopeCurrent(grant) ? verdict : undefined
  }, [canRead, history, journalReadComplete, revision, scope, source, today])
}
