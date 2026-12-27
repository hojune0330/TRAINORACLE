import type { PostSessionEntry } from "./journal-schema"
import type { PlanSafetyJournalRead } from "./journal-store"
import { collectPlanJournalEvidence, type PlanJournalHistory } from "./plan-journal-evidence"
import { derivePlanCycleResponse } from "./plan-cycle-response"
import { feedbackForLoggedSession } from "./coach-decision"
import { resolveExecutionReplanSource } from "./execution-replan-source"
import { journalHasPainSignal } from "./body-part-metadata"
import { reviewPlanExecution, type OriginalPlanLookup, type ExecutionReview } from "./plan-execution-comparison"

export * from "./plan-execution-comparison"

export function collectExecutionReviews(read: PlanSafetyJournalRead, resolve: (entry: PostSessionEntry) => OriginalPlanLookup, today: string,
  options: { readonly limit?: number; readonly journalId?: string; readonly archivedPlans?: readonly unknown[]
    readonly coachHistory?: PlanJournalHistory } = {}): readonly ExecutionReview[] {
  if (read.status !== "complete") return []
  const entries = read.entries.filter((entry): entry is PostSessionEntry => entry.kind === "post-session" && !!entry.plannedSessionLink && entry.date <= today)
  const byDate = new Map<string, PostSessionEntry[]>()
  for (const entry of entries) {
    const group = byDate.get(entry.date) ?? []
    group.push(entry)
    byDate.set(entry.date, group)
  }
  const cache = new Map<PostSessionEntry, OriginalPlanLookup>()
  const feedback = new Map<Extract<OriginalPlanLookup, { kind: "matched" }>["state"], ReturnType<typeof derivePlanCycleResponse>>()
  function lookup(entry: PostSessionEntry): OriginalPlanLookup {
    const cached = cache.get(entry)
    if (cached) return cached
    let original: OriginalPlanLookup
    try { original = resolve(entry) } catch { original = { kind: "unavailable" } }
    cache.set(entry, original)
    return original
  }
  const slotOrder = (entry: PostSessionEntry) => entry.activitySlot === "PM" ? 2 : entry.activitySlot === "AM" ? 1 : 0
  // Memo edits also update savedAt; they must not reorder the coaching feed.
  return [...entries].sort((a, b) => b.date.localeCompare(a.date) || slotOrder(b) - slotOrder(a) || a.id.localeCompare(b.id))
    .filter(entry => options.journalId === undefined || entry.id === options.journalId)
    .slice(0, options.limit)
    .map(entry => {
      const original = lookup(entry)
      const link = entry.plannedSessionLink!
      const candidates = byDate.get(entry.date)!.filter(other => {
        const peer = other.plannedSessionLink!
        return peer.plannedDate === entry.date && peer.sessionDay === link.sessionDay && peer.sessionSlot === link.sessionSlot
          && peer.sessionContentFingerprint === link.sessionContentFingerprint
      })
      // Replay in either direction so opening the archived entry also sees the conflict.
      const group = candidates.filter(other => {
        const peer = other.plannedSessionLink!
        if (peer.plannedSessionId === link.plannedSessionId) return true
        if (original.kind !== "matched" || original.sourceVerificationPending || original.state.version !== 3) return false
        const source = lookup(other)
        if (source.kind !== "matched" || source.sourceVerificationPending || source.state.version !== 3) return false
        const history = options.archivedPlans ?? []
        return resolveExecutionReplanSource(original.state, peer, [...history, source.state])?.source === "ARCHIVED"
          || resolveExecutionReplanSource(source.state, link, [...history, original.state])?.source === "ARCHIVED"
      })
      const duplicate = group.length > 1 && (group.some(other => other.id !== entry.id)
        || original.kind !== "matched" || !Array.isArray(original.state.progress)
        || collectPlanJournalEvidence(group, original.state).conflictCount > 0)
      const peerPain = duplicate && group.some(other => other !== entry
        && (other.painCheckStatus === "SIGNAL_REPORTED" || journalHasPainSignal(other)))
      const review = reviewPlanExecution(entry, original, duplicate, peerPain)
      if (!duplicate) {
        // Only the affected occurrence gets the cycle's next action. Never
        // attach today's advice to a historical record or an unrelated easy run.
        if (options.coachHistory?.kind !== "loaded" || original.kind !== "matched" || original.source !== "ACTIVE"
          || original.sourceVerificationPending || original.state.version !== 3 || original.session.role === "REST"
          || (review.status !== "CHANGED" && review.status !== "REPORTED")) return review
        const cycle = feedback.get(original.state) ?? derivePlanCycleResponse(read.entries, original.state, options.coachHistory, today)
        feedback.set(original.state, cycle)
        if (cycle.painReview) return { ...review, status: "SAFETY_REVIEW" as const,
          next: "다음 훈련을 정하기 전에 최근 일지와 몸 상태를 먼저 확인해 주세요." }
        const coach = feedbackForLoggedSession(original.state, cycle, read.entries, entry)
        if (!coach) return review
        return { ...review, next: [coach.observation, coach.nextQuestion ?? coach.next].join(" "),
          explanation: [coach.previousChange ?? coach.comparison?.note, review.explanation].filter(Boolean).join(" ") }
      }
      group.sort((a, b) => a.id.localeCompare(b.id))
      return { ...review, recordLabel: `겹친 기록 ${group.indexOf(entry) + 1}/${group.length}` }
    })
}
