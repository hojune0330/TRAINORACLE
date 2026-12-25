import type { PlanSession } from "@impl/plan-generator/types"
import { parsePlanBetaState, type PlanBetaState } from "./plan-beta-schema"
import type { JournalEntry } from "./journal-schema"
import { collectPlanJournalEvidence, type PlanJournalEvidenceRow, type PlanJournalHistory } from "./plan-journal-evidence"
import { createPlannedSessionLogDraft } from "./planned-session-link"
import { collectPlanMethodObservations, type PlanMethodObservation } from "./plan-method-observations"
import { previousFrame, reducedMainReadback } from "./accepted-main-change"
import { needsCyclePainReview } from "./cycle-effort"
import { recentReviewSignal } from "./recent-pain-review"

export type SessionExplanationEvidence = {
  readonly candidateId: string
  readonly generatedAt: string
  readonly sessionId: string
  readonly rows: readonly PlanJournalEvidenceRow[]
  readonly historyReadIncomplete?: boolean
  readonly methodObservation?: PlanMethodObservation
  readonly mainChange?: { readonly fingerprint: string; readonly reason: string }
}

export function collectSessionExplanationEvidence(entries: readonly JournalEntry[], state: PlanBetaState, session: PlanSession,
  history?: PlanJournalHistory, today?: string): SessionExplanationEvidence | null {
  const target = createPlannedSessionLogDraft(state, session, state.generatedAt)
  if (target === null) return null
  const originals = history?.kind === "loaded"
    ? history.plans.map(parsePlanBetaState).filter((plan): plan is PlanBetaState => plan !== null) : []
  const methodObservation = collectPlanMethodObservations(entries, originals, state).rows
    .find(row => row.occurrence.plannedSessionId === target.link.plannedSessionId)
  const evidence = collectPlanJournalEvidence(entries, state, history)
  let mainChange: SessionExplanationEvidence["mainChange"]
  if (today && target.date === today && state.version === 3 && session.role === "QUALITY"
    && state.periodization?.source === "ROLLED_FORWARD" && history?.kind === "loaded"
    && !evidence.historyReadIncomplete && !evidence.conflictCount && !evidence.rejectedLinkCount
    && !needsCyclePainReview(state.progress, evidence.rows) && !recentReviewSignal(entries, today, () => history)
    && !state.progress.some(p => p.sessionDay === session.day && p.sessionSlot === session.slot)
    && !entries.some(e => e.kind === "post-session" && e.date === today &&
      (e.activitySlot === session.slot || e.plannedSessionLink?.sessionSlot === session.slot))) {
    const prior = previousFrame(state, originals.filter(plan => plan.version === 3))
    const change = prior && reducedMainReadback(state, prior, session, entries, history)
    if (change) mainChange = { fingerprint: target.link.sessionContentFingerprint, reason: change.reason }
  }
  return {
    candidateId: state.activePlan.candidateId,
    generatedAt: state.generatedAt,
    sessionId: target.link.plannedSessionId,
    rows: evidence.rows.filter((row) => row.currentPlannedSessionId === target.link.plannedSessionId),
    historyReadIncomplete: evidence.historyReadIncomplete,
    ...(mainChange && { mainChange }),
    ...(methodObservation === undefined ? {} : { methodObservation }),
  }
}
