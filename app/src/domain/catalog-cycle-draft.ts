import { canonicalJsonFingerprint } from "@impl/plan-generator/candidate-identity"
import type { PlanBetaStateV3 } from "./plan-beta-schema"
import { derivePlanCycleResponse, type PlanCycleResponse } from "./plan-cycle-response"
import { loadEntriesForPlanSafety, todayISO } from "./journal-store"
import { confirmedEffort } from "./cycle-effort"
import { directReport } from "./accepted-main-change"
import { beforePractice, originalOrderTarget, type EventOrderTarget, type PriorPractice, type WorkPriority } from "./event-work-priority"
import { FIELD_PROVENANCE } from "./field-provenance"
import type { JournalEntry } from "./journal-schema"
import { recoveryCheck } from "./next-work-adjustment"
import { parseDurationMin } from "./numeric-input"
import { ambiguousRunSources } from "./plan-journal-evidence"
import { busiest, validWeekMinutes, type DayTime } from "./plan-week-limit"
import { earlierOriginalPlans, readArchivedTrainingHistory } from "./plan-beta-store"
import { localAccountScopeIsCurrent, localAccountScopeSnapshot } from "./account/local-account-scope"
import { localJournalScopeGeneration } from "./account/local-journal-ownership"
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

export type PartialWeek = {
  readonly recorded: readonly DayTime[]
  readonly unconfirmed: readonly number[]
}

// Missing workouts never become zero-minute workouts. Keep confirmed days
// for a manual fit but compute a whole-week limit only from a full ledger.
function loggedWeek(state: PlanBetaStateV3, response: PlanCycleResponse, entries: readonly JournalEntry[]) {
  if (state.intake.personalSchedule?.otherTrainingDates ||
    state.intake.secondSessionMode !== "SINGLE_SESSION_ONLY" || response.painReview ||
    response.rejectedLinkCount || response.duplicateCount || response.conflictCount ||
    response.historyReadIncomplete || state.activePlan.selectionActor !== "SELF") return
  const sessions = state.activePlan.sessions.filter(s => s.role !== "REST")
  if (!sessions.length || response.rows.length > sessions.length) return
  const dates = new Set(response.rows.map(row => row.date))
  const ambiguous = ambiguousRunSources(entries.filter(entry => dates.has(entry.date)))
  const days: DayTime[] = [], unconfirmed: number[] = [], timeOnlyDays: number[] = []
  for (const session of sessions) {
    const rows = response.rows.filter(r => r.day === session.day && r.slot === session.slot)
    if (rows.length > 1) return
    const row = rows[0]
    // A missing effort score says nothing about clock time. It still
    // cannot be used to prove a dose, a hard day or a reason to progress.
    const noScore = row?.comparison === "RPE_MISSING" && row.adaptationEligibility === "CONFIRMED" &&
      !row.incompleteDose && !row.executionComparison?.changed
    const reportedTime = row && (row.easyTimeOnly || noScore) &&
      directReport(row, entries)?.planExecutionRelation === "AS_PLANNED"
    if (!row || row.source !== "ACTIVE" || (!reportedTime && (!confirmedEffort(row) || row.durationConflict)) ||
        row.reportedChange || row.mainRecoveryConflict) {
      unconfirmed.push(session.day)
      continue
    }
    const matches = entries.filter(e => e.kind === "post-session" && e.date === row.date &&
      e.plannedSessionLink?.plannedSessionId === row.plannedSessionId)
    const entry = matches[0]
    if (matches.length !== 1 || entry?.kind !== "post-session" || ambiguous.has(entry.id) ||
        entry.objectiveDataState === "CONFLICT" || entry.objectiveDataState === "REVIEW_REQUIRED") return
    const duration = parseDurationMin(entry.durationMin)
    if (entry.activityOutcome !== "COMPLETED" || entry.planExecutionRelation !== "AS_PLANNED" ||
        entry.fieldProvenance?.durationMin?.provenance !== FIELD_PROVENANCE.explicit ||
        duration === null || duration <= 0 || duration > 24 * 60) {
      unconfirmed.push(session.day)
      continue
    }
    if (row.easyTimeOnly) timeOnlyDays.push(session.day)
    days.push({ day: session.day, seconds: duration * 60 })
  }
  if (!days.length) return
  const note = timeOnlyDays.length ? { timeOnlyDays } : {}
  if (unconfirmed.length) return { ...note, partialWeek: { recorded: days, unconfirmed } }
  const { frame } = state.activePlan
  const length = ("projectionLengthDays" in frame && frame.projectionLengthDays) || Math.ceil(frame.lengthDays)
  const minutes = Math.floor(Math.round(busiest(days, length).seconds * 1000) / 60_000)
  return validWeekMinutes(minutes) ? { ...note, weekMinutes: minutes, performedDays: days } : undefined
}

/** Scoped to one synchronous generation. A refusal (null) is also a result;
 * a second consumer must not try again against a different set of records. */
export function readDraftEvidence(predecessor: PlanBetaStateV3 | AdjustedCyclePredecessor | undefined,
  evaluatedAt: Date, adjustedEvidence?: AdjustedCycleEvidence) {
  const today = todayISO(evaluatedAt)
  const account = localAccountScopeSnapshot(), generation = localJournalScopeGeneration()
  const current = () => localAccountScopeIsCurrent(account) && generation === localJournalScopeGeneration()
  let entries: ReturnType<typeof loadEntriesForPlanSafety> | undefined
  let archive: ReturnType<typeof readArchivedTrainingHistory> | undefined
  let evaluation: ReturnType<typeof deriveCycleSource> | undefined
  const journal = () => {
    if (current()) entries ??= loadEntriesForPlanSafety()
    return current() && entries ? entries : { status: "uncertain" } as const
  }
  const originals = () => {
    if (current()) archive ??= readArchivedTrainingHistory()
    return current() && archive ? archive : { windows: null, originals: { kind: "unavailable" as const } }
  }
  const cycle = () => {
    if (!predecessor || !current()) return null
    if (evaluation === undefined) evaluation = deriveCycleSource(predecessor, adjustedEvidence, journal(), today, originals)
    return current() ? evaluation : null
  }
  return { today, journal, originals, cycle, current }
}

/** Writes, retries and independent readers never reuse a generation's snapshot. */
export function readCatalogCycleDraftSource(predecessor: PlanBetaStateV3 | AdjustedCyclePredecessor,
  adjustedEvidence?: AdjustedCycleEvidence) {
  return readDraftEvidence(predecessor, new Date(), adjustedEvidence).cycle()
}

/** Only structured comparison rows enter the key. Private text is never retained. */
function deriveCycleSource(predecessor: PlanBetaStateV3 | AdjustedCyclePredecessor,
  adjustedEvidence: AdjustedCycleEvidence | undefined, journal: ReturnType<typeof loadEntriesForPlanSafety>,
  today: string, originals: typeof readArchivedTrainingHistory): {
  readonly response: PlanCycleResponse
  readonly workPriority?: WorkPriority
  readonly priorPractice?: PriorPractice
  readonly eventOrder?: EventOrderTarget
  readonly weekMinutes?: number
  readonly performedDays?: readonly DayTime[]
  readonly partialWeek?: PartialWeek
  readonly timeOnlyDays?: readonly number[]
  readonly timeLimits: readonly EditedTimeLimit[]
  readonly context: CatalogCycleDraftContext
} | null {
  if (journal.status !== "complete") return null
  const account = localAccountScopeSnapshot()
  const journalVersions = account ? currentConfirmedAccountJournalVersions() : null
  if (account && (!journalVersions || journal.entries.some(entry => !journalVersions.some(row => row.entryId === entry.id)))) return null
  const adjusted = predecessor.version !== 3
    ? adjustedEvidence && readAdjustedCyclePredecessor(predecessor, adjustedEvidence) : null
  if (predecessor.version !== 3 && !adjusted) return null
  const observed = journal.entries.filter(entry => entry.date <= today)
  const source = adjusted ? adjustedCycleStructuredSource(adjusted, journal.entries, today) : null
  const history = predecessor.version === 3 ? originals().originals : null
  const response = source ? source.response : predecessor.version === 3 && history
    ? derivePlanCycleResponse(observed, predecessor, history, today) : null
  if (!response) return null
  const timeLimits = predecessor.version === 3
    ? editedTimeLimits(predecessor, history?.kind === "loaded" ? history.plans : []) : []
  const week = predecessor.version === 3 ? loggedWeek(predecessor, response, observed) : undefined
  const workPriority = predecessor.version === 3 && !timeLimits.length ? response.workPriority : undefined
  const priorPractice = predecessor.version === 3 && !workPriority && !timeLimits.length && history
    ? beforePractice(predecessor, response, observed, history) : undefined
  const eventOrder = predecessor.version === 3 && !workPriority && !priorPractice && !timeLimits.length
    ? originalOrderTarget(predecessor, response, observed) : undefined
  // A correction can change the choice of workout or day without changing the week's sum.
  const training = { ...week, ...(workPriority && { workPriority }), ...(priorPractice && { priorPractice }),
    ...(eventOrder && { eventOrder }) }
  return { response, timeLimits, ...training,
    context: { version: 1, sourceFingerprint: canonicalJsonFingerprint("catalog-cycle-source-v1", {
    account, journalVersions, predecessor,
    ...training,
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

/** The unanswered question whether the body is ready again after a hard workout missed for being too much. */
export type PendingRecovery = {
  /** Ties an answer to this account, previous plan, journal and start date. */
  readonly key: string
  readonly observedOn: string
  readonly slot: "AM" | "PM"
}

const hasHardWork = (plan: PlanBetaStateV3) => plan.activePlan.sessions.some(session => session.role === "QUALITY")

/** The last plan with hard work decides. Saving an easy plan shows nothing about the body, so it is
 * looked past, however many there are. Null when the earlier plans or their journal cannot be read. */
function recoverySource(predecessor: PlanBetaStateV3, source: ReturnType<typeof readCatalogCycleDraftSource>) {
  if (!source) return null
  if (hasHardWork(predecessor)) return { plan: predecessor, rows: source.response.rows, evidence: [source.context.sourceFingerprint] }
  const earlier = earlierOriginalPlans()
  if (!earlier) return null
  const plan = earlier.find(hasHardWork)
  if (!plan) return { plan: predecessor, rows: [], evidence: [] }
  const before = readCatalogCycleDraftSource(plan)
  return before && { plan, rows: before.response.rows, evidence: [source.context.sourceFingerprint, before.context.sourceFingerprint] }
}

function askRecovery(read: NonNullable<ReturnType<typeof recoverySource>>, startDate: string): PendingRecovery | undefined {
  const missed = read.plan.activePlan.selectionActor === "SELF" ? recoveryCheck(read.rows) : undefined
  return missed && { observedOn: missed.date, slot: missed.slot, key: canonicalJsonFingerprint("cycle-recovery-v1", {
    source: read.evidence, startDate, missed: missed.plannedSessionId,
  }) }
}

/** Read from the earlier plans and their journal, never from what a screen happens to show.
 * Changing the next workouts does not change whether the body has recovered. */
export function pendingRecovery(predecessor: PlanBetaStateV3, startDate: string,
  source = readCatalogCycleDraftSource(predecessor)): PendingRecovery | undefined {
  const read = recoverySource(predecessor, source)
  return read ? askRecovery(read, startDate) : undefined
}

/** Every way to start a plan asks this right before it is saved. Null means the plan may start. */
export function recoveryProblem(predecessor: PlanBetaStateV3, next: PlanBetaStateV3["activePlan"]["sessions"], startDate: string | undefined,
  confirmed: string | undefined): "RECOVERY_CONFIRMATION_REQUIRED" | "CYCLE_EVIDENCE_UNAVAILABLE" | null {
  if (!next.some(session => session.role === "QUALITY")) return null
  const read = recoverySource(predecessor, readCatalogCycleDraftSource(predecessor))
  if (!read || !startDate) return "CYCLE_EVIDENCE_UNAVAILABLE"
  const asked = askRecovery(read, startDate)
  return !asked || asked.key === confirmed ? null : "RECOVERY_CONFIRMATION_REQUIRED"
}

export function catalogCycleDraftSourceStillCurrent(predecessor: PlanBetaStateV3 | AdjustedCyclePredecessor,
  context: CatalogCycleDraftContext, adjustedEvidence?: AdjustedCycleEvidence): boolean {
  try {
    if (Object.keys(context).sort().join() !== "sourceFingerprint,version" || context.version !== 1) return false
    return readCatalogCycleDraftSource(predecessor, adjustedEvidence)?.context.sourceFingerprint === context.sourceFingerprint
  } catch { return false }
}
