import type { PlanBetaState } from "../../domain/plan-beta-store"
import { evaluatePlanSafety, type PlanSafetyEvaluation } from "../../domain/plan-beta-flow"
import { loadEntries, loadEntriesForPlanSafety, todayISO } from "../../domain/journal-store"
import type { InstantPlanUnavailableReason } from "../../domain/instant-plan-contract"
import { resolveCurrentPlannedSession } from "../../domain/planned-session-link"
import { recheckStoredDetailedPrescriptionAuthority } from "../../domain/plan-session-schema"
import { instantSessionId, projectInstantToday } from "./instant-plan-today"

export function safetyUnavailableReason(safety: Extract<PlanSafetyEvaluation, { kind: "blocked" }>): InstantPlanUnavailableReason {
  if (safety.code === "CURRENT_CHECK_REQUIRES_REVIEW") return "CURRENT_BODY_REVIEW"
  if (safety.code === "CYCLE_EVIDENCE_UNAVAILABLE" || loadEntriesForPlanSafety().status !== "complete") return "JOURNAL_UNREADABLE"
  return "JOURNAL_REVIEW"
}

/** A display preflight, never an execution authorization or a progress write. */
export function projectCurrentInstantToday(state: PlanBetaState, now = new Date()) {
  const linkedSessionIds = loadEntries().flatMap(entry => {
    if (entry.kind !== "post-session" || !entry.plannedSessionLink
      || entry.date !== entry.plannedSessionLink.plannedDate) return []
    const session = resolveCurrentPlannedSession(state, entry.plannedSessionLink)
    return session ? [instantSessionId(session)] : []
  })
  const today = projectInstantToday(state, todayISO(now), linkedSessionIds)
  if (!today.sessions.length) return today
  // This can only suppress instructions. Starting still needs the athlete's fresh answer.
  const safety = evaluatePlanSafety("NO_KNOWN_RISK", now)
  const unavailable = (unavailableReason: InstantPlanUnavailableReason) => ({ ...today, unavailableReason, state: "UNAVAILABLE" as const, sessions: [] })
  if (safety.kind === "blocked") return unavailable(safetyUnavailableReason(safety))
  const ids = new Set(today.sessions.map(session => session.id))
  const unavailableAuthority = state.activePlan.sessions.some(session => ids.has(instantSessionId(session))
    && session.prescription.kind === "PACE_TARGET"
    && recheckStoredDetailedPrescriptionAuthority({ operation: "START", prescription: session.prescription,
      evaluatedAt: now.toISOString(), safetyGate: safety.gate }).kind !== "permitted")
  return unavailableAuthority ? unavailable("DETAILED_AUTHORITY") : today
}
