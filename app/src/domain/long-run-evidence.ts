import { confirmedEffort } from "./cycle-effort"
import { isoShift } from "./dates"
import type { JournalEntry, PostSessionEntry } from "./journal-schema"
import { isLongRun } from "./long-run"
import type { PlanBetaStateV3 } from "./plan-beta-schema"
import { collectPlanJournalEvidence, type PlanJournalEvidenceRow } from "./plan-journal-evidence"
import { createPlannedSessionLogDraft } from "./planned-session-link"

export type LongRunOutcome = "FINISHED" | "ABOVE_TARGET" | "CHANGED" | "UNCONFIRMED" | "PAIN"
  | "DISTANCE_FIRST" | "OVER_LIMIT"

/** One interpretation for the next cycle and a separately requested new plan. */
export function longRunOutcome(row: PlanJournalEvidenceRow | undefined): LongRunOutcome {
  if (row?.adaptationEligibility === "PAIN_SIGNAL") return "PAIN"
  if (!row || row.role !== "EASY" || row.source !== "ACTIVE") return "UNCONFIRMED"
  if (row.longRunStop?.result === "OVER_LIMIT") return "OVER_LIMIT"
  if (row.durationConflict || row.reportedChange || row.incompleteDose ||
    row.comparison === "CHANGED_SESSION" || row.comparison === "NOT_PERFORMED") return "CHANGED"
  if (row.longRunStop) return row.longRunStop.result
  if (!confirmedEffort(row)) return "UNCONFIRMED"
  return row.comparison === "ABOVE_RANGE" ? "ABOVE_TARGET" : "FINISHED"
}

type Attempt = { readonly day: string; readonly slot: "AM" | "PM"; readonly outcome: LongRunOutcome }

/** The journal calls both kinds of outing EASY. Only an exact session in an
 * original plan can establish that a linked entry was a long run. */
export function linkedLongRuns(entries: readonly JournalEntry[], ambiguous: ReadonlySet<string>,
  readOriginals?: () => readonly PlanBetaStateV3[] | null) {
  const records = new Map<string, PostSessionEntry[]>()
  const attempts = new Map<string, Attempt>()
  const slots = new Set<string>()
  for (const entry of entries) {
    if (entry.kind !== "post-session" || entry.plannedSessionLink?.plannedRole !== "EASY") continue
    const id = entry.plannedSessionLink.plannedSessionId
    slots.add(entry.plannedSessionLink.plannedDate + entry.plannedSessionLink.sessionSlot)
    const group = records.get(id) ?? []
    group.push(entry)
    records.set(id, group)
  }
  if (!records.size) return attempts
  const plans = readOriginals?.() ?? []
  const known = new Set<string>()
  for (const plan of plans) {
    const start = plan.intake.startDate ?? plan.generatedAt.slice(0, 10)
    for (const session of plan.activePlan.sessions) {
      if (session.role !== "EASY" || !slots.has(isoShift(start, session.day - 1) + session.slot)) continue
      const draft = createPlannedSessionLogDraft(plan, session, plan.generatedAt)
      if (!draft) continue
      const id = draft.link.plannedSessionId
      const group = records.get(id)
      if (!group) continue
      known.add(id)
      if (!isLongRun(session)) continue
      const entry = group[0]!
      let outcome: LongRunOutcome = "UNCONFIRMED"
      if (group.length === 1 && !ambiguous.has(entry.id) && entry.date === draft.date &&
        entry.objectiveDataState !== "WAITING" && plan.activePlan.selectionActor === "SELF") {
        const evidence = collectPlanJournalEvidence(group, plan, { kind: "loaded", plans })
        if (!evidence.historyReadIncomplete && !evidence.rejectedLinkCount && !evidence.conflictCount &&
          !evidence.duplicateCount && evidence.rows.length === 1 && evidence.rows[0]?.plannedSessionId === id) {
          outcome = longRunOutcome(evidence.rows[0])
        }
      }
      const previous = attempts.get(id)
      if (previous && previous.outcome !== outcome) outcome = "UNCONFIRMED"
      attempts.set(id, { day: draft.date, slot: draft.link.sessionSlot, outcome })
    }
  }
  // An unresolved link might be an ordinary easy run. It proves neither
  // success nor failure and cannot clear a review of the most recent outing.
  for (const [id, group] of records) {
    if (known.has(id)) continue
    const link = group[0]!.plannedSessionLink!
    attempts.set(id, { day: link.plannedDate, slot: link.sessionSlot, outcome: "UNCONFIRMED" })
  }
  return attempts
}
