import { canonicalJsonFingerprint } from "@impl/plan-generator/candidate-identity"
import type { PlanBetaStateV3 } from "./plan-beta-schema"
import { derivePlanCycleResponse, type PlanCycleResponse } from "./plan-cycle-response"
import { loadEntriesForPlanSafety, todayISO } from "./journal-store"
import { confirmedEffort } from "./cycle-effort"
import { FIELD_PROVENANCE } from "./field-provenance"
import type { JournalEntry } from "./journal-schema"
import { parseDurationMin } from "./numeric-input"
import { busiest, validWeekMinutes, type DayTime } from "./plan-week-limit"
import { readArchivedOriginalPlans } from "./plan-beta-store"
import { localAccountScopeSnapshot } from "./account/local-account-scope"
import { currentConfirmedAccountJournalVersions } from "./account/account-journal-projection"
import { readAdjustedCyclePredecessor, adjustedCycleStructuredSource,
  type AdjustedCyclePredecessor, type AdjustedCycleEvidence } from "./adjusted-cycle-successor"

export type CatalogCycleDraftContext = {
  readonly version: 1
  readonly sourceFingerprint: string
}

export type EditedTimeLimit = { day: number; slot: "AM" | "PM"; minutes: number }

// A saved successor does not copy the previous edit receipt. Only an unchanged
// plain session in this program can inherit its limit, never a new start.
function editedTimeLimits(current: PlanBetaStateV3, originals: readonly PlanBetaStateV3[]): EditedTimeLimit[] {
  const limits = new Map<string, EditedTimeLimit>()
  for (const plan of [current, ...originals]) {
    const edit = plan.activePlanEdit
    if (edit?.action !== "DURATION" || !edit.maximumMinutes) continue
    if (plan !== current && (!current.periodization || plan.periodization?.programLineageId !== current.periodization.programLineageId ||
      plan.generatedAt > current.generatedAt || plan.activePlan.eventDistanceM !== current.activePlan.eventDistanceM ||
      plan.intake.experienceBand !== current.intake.experienceBand || plan.intake.trainingFocus !== current.intake.trainingFocus)) continue
    const { day, slot } = edit.source
    const match = (s: { day: number; slot: string }) => s.day === day && s.slot === slot
    const prior = plan.activePlan.sessions.find(match)
    const active = current.activePlan.sessions.find(match)
    if (!prior || !active || prior.role !== active.role || prior.plannedEnergyIntent !== active.plannedEnergyIntent ||
      prior.prescription.kind !== "RPE_TIME_RANGE" || prior.prescription.catalogWorkout ||
      active.prescription.kind !== "RPE_TIME_RANGE" || active.prescription.catalogWorkout) continue
    const rx = active.prescription
    if (prior.prescription.durationMinutes.maximum !== edit.maximumMinutes ||
      rx.durationMinutes.maximum > edit.maximumMinutes || rx.durationMinutes.minimum !== prior.prescription.durationMinutes.minimum ||
      rx.rpe.minimum !== prior.prescription.rpe.minimum || rx.rpe.maximum !== prior.prescription.rpe.maximum) continue
    limits.set(day + ":" + slot, { day, slot, minutes: rx.durationMinutes.maximum })
  }
  return Array.from(limits.values()).sort((a, b) => a.day - b.day || a.slot.localeCompare(b.slot))
}

// Compare the busiest actual seven days with the same window used by the
// planner. Never extrapolate a week from missing or merely date-matched logs.
function loggedWeek(state: PlanBetaStateV3, response: PlanCycleResponse, entries: readonly JournalEntry[]) {
  if (state.intake.personalSchedule?.otherTrainingDates ||
    state.intake.secondSessionMode !== "SINGLE_SESSION_ONLY" || response.painReview ||
    response.rejectedLinkCount || response.duplicateCount || response.conflictCount ||
    response.historyReadIncomplete || state.activePlan.selectionActor !== "SELF") return
  const sessions = state.activePlan.sessions.filter(s => s.role !== "REST")
  if (!sessions.length || sessions.length !== response.rows.length) return
  const days: DayTime[] = []
  for (const session of sessions) {
    const row = response.rows.find(r => r.day === session.day && r.slot === session.slot)
    if (!row || row.source !== "ACTIVE" || !confirmedEffort(row) || row.reportedChange) return
    const matches = entries.filter(e => e.kind === "post-session" && e.date === row.date &&
      e.plannedSessionLink?.plannedSessionId === row.plannedSessionId)
    const entry = matches[0]
    if (matches.length !== 1 || entry?.kind !== "post-session" || entry.activityOutcome !== "COMPLETED" ||
      entry.planExecutionRelation !== "AS_PLANNED" || entry.fieldProvenance?.durationMin?.provenance !== FIELD_PROVENANCE.explicit ||
      entry.objectiveDataState === "CONFLICT" || entry.objectiveDataState === "REVIEW_REQUIRED") return
    const duration = parseDurationMin(entry.durationMin)
    if (duration === null || duration > 24 * 60) return
    days.push({ day: session.day, seconds: duration * 60 })
  }
  const { frame } = state.activePlan
  const length = ("projectionLengthDays" in frame && frame.projectionLengthDays) || Math.ceil(frame.lengthDays)
  const minutes = Math.floor(Math.round(busiest(days, length).seconds * 1000) / 60_000)
  return validWeekMinutes(minutes) ? minutes : undefined
}

/** Only structured comparison rows enter the key. Private text is never retained. */
export function readCatalogCycleDraftSource(predecessor: PlanBetaStateV3 | AdjustedCyclePredecessor,
  adjustedEvidence?: AdjustedCycleEvidence): {
  readonly response: PlanCycleResponse
  readonly weekMinutes?: number
  readonly timeLimits: readonly EditedTimeLimit[]
  readonly context: CatalogCycleDraftContext
} | null {
  const journal = loadEntriesForPlanSafety()
  if (journal.status !== "complete") return null
  const account = localAccountScopeSnapshot()
  const journalVersions = account ? currentConfirmedAccountJournalVersions() : null
  if (account && (!journalVersions || journal.entries.some(entry => !journalVersions.some(row => row.entryId === entry.id)))) return null
  const adjusted = predecessor.version !== 3
    ? adjustedEvidence && readAdjustedCyclePredecessor(predecessor, adjustedEvidence) : null
  if (predecessor.version !== 3 && !adjusted) return null
  const today = todayISO()
  const observed = journal.entries.filter(entry => entry.date <= today)
  const source = adjusted ? adjustedCycleStructuredSource(adjusted, journal.entries, today) : null
  const history = predecessor.version === 3 ? readArchivedOriginalPlans() : null
  const response = source ? source.response : predecessor.version === 3 && history
    ? derivePlanCycleResponse(observed, predecessor, history, today) : null
  if (!response) return null
  const timeLimits = predecessor.version === 3
    ? editedTimeLimits(predecessor, history?.kind === "loaded" ? history.plans : []) : []
  const weekMinutes = predecessor.version === 3 ? loggedWeek(predecessor, response, observed) : undefined
  return { response, timeLimits, ...(weekMinutes && { weekMinutes }),
    context: { version: 1, sourceFingerprint: canonicalJsonFingerprint("catalog-cycle-source-v1", {
    account, journalVersions, predecessor,
    ...(weekMinutes && { weekMinutes }),
    ...(response.decision ? { decision: response.decision } : {}),
    ...(timeLimits.length ? { timeLimits } : {}),
    rows: [...response.rows].sort((a, b) => a.currentPlannedSessionId.localeCompare(b.currentPlannedSessionId)
      || a.plannedSessionId.localeCompare(b.plannedSessionId)),
    rejectedLinkCount: response.rejectedLinkCount,
    duplicateCount: response.duplicateCount,
    conflictCount: response.conflictCount,
    historyReadIncomplete: response.historyReadIncomplete,
    ...(source ? { adjustedDetails: source.details } : {}),
  }) } }
}

export function catalogCycleDraftSourceStillCurrent(predecessor: PlanBetaStateV3 | AdjustedCyclePredecessor,
  context: CatalogCycleDraftContext, adjustedEvidence?: AdjustedCycleEvidence): boolean {
  try {
    if (Object.keys(context).sort().join() !== "sourceFingerprint,version" || context.version !== 1) return false
    return readCatalogCycleDraftSource(predecessor, adjustedEvidence)?.context.sourceFingerprint === context.sourceFingerprint
  } catch { return false }
}
