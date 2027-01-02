import type { PlanSession } from "@impl/plan-generator/types"
import { canonicalJsonFingerprint } from "@impl/plan-generator/candidate-identity"
import { FIELD_PROVENANCE, fieldProvenanceWriteSchema, hasImportedField, isValidEntryFieldProvenance } from "./field-provenance"
import { PLAN_EXECUTION_CHANGES, type JournalEntry, type PlanChangeReason, type PlanExecutionChange, type PostSessionEntry } from "./journal-schema"
import { planBetaStateV3Schema, type PlanBetaState } from "./plan-beta-schema"
import { isoShift } from "./dates"
import { parseFileObservation } from "./import/file-observation"
import { parseDistanceKm, parseDurationMin } from "./numeric-input"
import { isLongRun } from "./long-run"
import { createPlannedSessionLogDraft, plannedSessionLinkSchema, resolveCurrentPlannedSession } from "./planned-session-link"
import { linkedAfterActivation, resolveExecutionReplanSource } from "./execution-replan-source"
import { hasCompleteCycleHistory } from "./plan-current-cycle-context"
import { comparePlannedSegments, linkedCatalogWorkout, plannedSegmentEvidenceSchema } from "./planned-segment-evidence"
import { comparePlannedRepetitions, plannedRepetitionEvidenceSchema, type RepetitionComparison } from "./planned-repetition-evidence"
import { journalHasPainSignal, journalNeedsCyclePainReview } from "./body-part-metadata"
import { ENERGY_SYSTEM_META } from "./energy-system-taxonomy"

/** A source can support a running total only once. Exclude both copies from
 * progression rather than guessing which journal entry is authoritative. */
export function ambiguousRunSources(entries: readonly JournalEntry[]): ReadonlySet<string> {
  const seen = new Set<string>(), ambiguous = new Set<string>()
  const sources = new Map<string, string>()
  for (const entry of entries) {
    if (seen.has(entry.id)) ambiguous.add(entry.id)
    seen.add(entry.id)
    if (entry.kind !== "post-session" || !entry.fileObservation) continue
    const file = parseFileObservation(entry.fileObservation)
    if (!file || !file.confirmation || entry.objectiveDataState === "WAITING" || file.date !== entry.date || file.sport !== "RUNNING") {
      ambiguous.add(entry.id)
      continue
    }
    // An edited copy can have a new journal ID, date, duration or distance.
    // A stable source key still describes just one activity.
    const original = sources.get(file.sourceObservationKey)
    if (original !== undefined) {
      ambiguous.add(original)
      ambiguous.add(entry.id)
    } else sources.set(file.sourceObservationKey, entry.id)
  }
  return ambiguous
}

export type PlanJournalHistory =
  | { readonly kind: "loaded"; readonly plans: readonly unknown[]; readonly missingOriginals?: number }
  | { readonly kind: "unavailable" }

export type PlanJournalComparison =
  | "WITHIN_RANGE" | "ABOVE_RANGE" | "BELOW_RANGE"
  | "RPE_MISSING" | "NO_PLANNED_RPE" | "NOT_PERFORMED"
  | "CHANGED_SESSION" | "CONFLICTING_RESULT"

export type PlanJournalEvidenceRow = {
  readonly plannedSessionId: string
  readonly currentPlannedSessionId: string
  readonly source: "ACTIVE" | "ARCHIVED"
  readonly date: string
  readonly day: number
  readonly slot: "AM" | "PM"
  readonly role: PlanSession["role"]
  readonly actualRpe: number | null
  readonly plannedRpe: { readonly minimum: number; readonly maximum: number } | null
  readonly comparison: PlanJournalComparison
  // Display only. A slot mismatch alone is not a runner's report of changed work.
  readonly reportedChange?: true
  readonly reportedKind?: PlanExecutionChange | "LIGHT_ACTIVITY"
  // The athlete's own answer to why the workout was cut short or missed.
  readonly statedReason?: PlanChangeReason
  // The athlete selected recovery, but did not say it replaced the main workout.
  readonly mainRecoveryConflict?: true
  readonly durationConflict?: true
  /** Explicit elapsed time is still readable, but cannot prove a full easy run. */
  readonly easyTimeOnly?: true
  readonly longRunStop?: { readonly maximumMeters: number; readonly maximumSeconds: number } & (
    | { readonly result: "DISTANCE_FIRST" | "UNCONFIRMED" }
    | { readonly result: "OVER_LIMIT"; readonly exceeded: "TIME" | "DISTANCE" | "BOTH" }
  )
  readonly adaptationEligibility?: "CONFIRMED" | "PAIN_SIGNAL" | "UNCONFIRMED"
  readonly incompleteDose?: true
  readonly executionComparison?: RepetitionComparison
  readonly executionFingerprint?: string
}

export type PlanJournalEvidence = {
  readonly rows: readonly PlanJournalEvidenceRow[]
  readonly rejectedLinkCount: number
  readonly duplicateCount: number
  readonly conflictCount: number
  readonly archivedResultCount: number
  readonly historyReadIncomplete: boolean
}

function explicitRpe(entry: PostSessionEntry): number | null {
  return Number.isInteger(entry.rpe) && entry.rpe >= 1 && entry.rpe <= 10
    && entry.rpeBand === undefined
    && entry.fieldProvenance?.rpe?.provenance === FIELD_PROVENANCE.explicit
    ? entry.rpe : null
}

export function needsMainRecoveryReview(
  role: PlanSession["role"] | undefined,
  outcome: PostSessionEntry["activityOutcome"],
  selectedSystem: string | undefined,
): boolean {
  return role === "QUALITY" && outcome === "COMPLETED" && selectedSystem === ENERGY_SYSTEM_META.RECOVERY.journalValue
}

function mainRecoveryConflict(entry: PostSessionEntry): boolean {
  return entry.fieldProvenance?.system?.provenance === FIELD_PROVENANCE.explicit
    && entry.planExecutionRelation !== "MODIFIED" && entry.planExecutionRelation !== "NOT_APPLICABLE"
    && needsMainRecoveryReview(entry.plannedSessionLink?.plannedRole, entry.activityOutcome, entry.system)
}

// A distance ceiling is a second finish line, never evidence that the runner
// completed the entire time target. Use the saved limit, not today's history.
function compareLongRunStop(entry: PostSessionEntry, session: PlanSession): PlanJournalEvidenceRow["longRunStop"] {
  if (!isLongRun(session) || session.prescription.kind !== "RPE_TIME_RANGE" ||
      !session.prescription.catalogWorkout?.inputs.longRunStop || entry.activityOutcome !== "COMPLETED" ||
      entry.planExecutionRelation !== "AS_PLANNED" || !entry.plannedSessionLink || entry.activitySlot !== session.slot) return
  const workout = linkedCatalogWorkout(entry.plannedSessionLink, session)
  const maximumMeters = workout?.inputs.longRunStop?.maximumMeters
  if (!maximumMeters || !workout?.totals.seconds) return
  const distance = entry.fieldProvenance?.distanceKm?.provenance === FIELD_PROVENANCE.explicit
    ? parseDistanceKm(entry.distanceKm) : null
  const minutes = entry.fieldProvenance?.durationMin?.provenance === FIELD_PROVENANCE.explicit
    ? parseDurationMin(entry.durationMin) : null
  const limits = { maximumMeters, maximumSeconds: workout.totals.seconds.maximum }
  if (entry.objectiveDataState === "WAITING") return { ...limits, result: "UNCONFIRMED" }
  // A known overrun is enough to stop progression, even if the other field
  // is blank. Completion, in contrast, requires both measurements.
  const seconds = minutes === null ? null : Math.round(minutes * 60)
  const tooFar = distance !== null && distance > maximumMeters / 1000
  const tooLong = seconds !== null && seconds > limits.maximumSeconds
  if (tooFar || tooLong) return { ...limits, result: "OVER_LIMIT",
    exceeded: tooFar && tooLong ? "BOTH" : tooFar ? "DISTANCE" : "TIME" }
  if (!distance || !seconds) return { ...limits, result: "UNCONFIRMED" }
  if (distance === maximumMeters / 1000 && seconds < workout.totals.seconds.minimum)
    return { ...limits, result: "DISTANCE_FIRST" }
}

function hasDurationConflict(entry: PostSessionEntry, session: PlanSession): boolean {
  if ((session.role !== "QUALITY" && session.role !== "EASY") || entry.activityOutcome !== "COMPLETED" || !entry.plannedSessionLink
    || entry.planExecutionRelation === "MODIFIED" || entry.planExecutionRelation === "NOT_APPLICABLE"
    || entry.fieldProvenance?.durationMin?.provenance !== FIELD_PROVENANCE.explicit) return false
  const minutes = parseDurationMin(entry.durationMin)
  if (minutes === null) return isLongRun(session)
  const workout = linkedCatalogWorkout(entry.plannedSessionLink, session)
  if (!workout) return false
  // A reported total cannot confirm completion. Count only mandatory timed
  // steps in the main set, including its recovery, never a predicted pace.
  const requiredSeconds = workout.steps.reduce((total, step) =>
    step.phase === "main" && (step.kind === "WORK" || step.kind === "RECOVERY") && step.distanceM === null && step.seconds
      ? total + step.seconds.minimum : total, 0)
  return Math.round(minutes * 60) < Math.round(requiredSeconds)
}

// Deliberately excludes free text, including memo existence, from deduplication.
function resultSignature(entry: PostSessionEntry): string {
  return JSON.stringify({
    id: entry.id,
    date: entry.date,
    plannedSessionId: entry.plannedSessionLink?.plannedSessionId ?? null,
    rpe: explicitRpe(entry),
    distanceKm: entry.distanceKm,
    durationMin: entry.durationMin,
    avgPace: entry.avgPace,
    outcome: entry.activityOutcome ?? null,
    change: entry.planExecutionChange ?? null,
    changeSource: entry.fieldProvenance?.planExecutionChange?.provenance ?? null,
    reason: entry.planChangeReason ?? null,
    reasonSource: entry.fieldProvenance?.planChangeReason?.provenance ?? null,
    mainRecoveryConflict: mainRecoveryConflict(entry),
    relation: entry.planExecutionRelation ?? null,
    slot: entry.activitySlot ?? null,
    painSignal: journalNeedsCyclePainReview(entry),
    performanceProvenance: [entry.fieldProvenance?.activityOutcome?.provenance ?? null,
      entry.fieldProvenance?.activitySlot?.provenance ?? null, entry.fieldProvenance?.painCheckStatus?.provenance ?? null],
    painCheckStatus: entry.painCheckStatus ?? null,
    segments: structuredSegments(entry),
    repetitions: structuredRepetitions(entry),
  })
}

function structuredSegments(entry: PostSessionEntry) {
  if (entry.exerciseLog?.plannedSegments === undefined) return null
  const parsed = plannedSegmentEvidenceSchema.safeParse(entry.exerciseLog.plannedSegments)
  return parsed.success ? { ...parsed.data, results: [...parsed.data.results].sort((a, b) => a.key.localeCompare(b.key)) } : "INVALID"
}

function structuredRepetitions(entry: PostSessionEntry) {
  if (entry.exerciseLog?.plannedRepetitions === undefined) return null
  const parsed = plannedRepetitionEvidenceSchema.safeParse(entry.exerciseLog.plannedRepetitions)
  return parsed.success ? { ...parsed.data, results: [...parsed.data.results].sort((a, b) => a.set - b.set || a.repetition - b.repetition) } : "INVALID"
}

function executionFor(entry: PostSessionEntry, session: PlanSession): RepetitionComparison | undefined {
  if (!entry.plannedSessionLink || entry.activityOutcome === "RESTED" || entry.activityOutcome === "SKIPPED"
      || entry.planExecutionRelation === "NOT_APPLICABLE") return undefined
  if (entry.exerciseLog?.plannedSegments !== undefined && entry.exerciseLog.plannedRepetitions !== undefined) {
    return { kind: "unavailable", facts: [], unknowns: ["구간 기록과 반복 기록이 함께 있어 어느 기록이 맞는지 확인이 필요해요."],
      interpretation: "", completeDistanceCount: 0, timedCount: 0, changed: false }
  }
  if (entry.exerciseLog?.plannedSegments !== undefined) {
    return comparePlannedSegments(entry.exerciseLog.plannedSegments, entry.plannedSessionLink, session)
  }
  if (entry.exerciseLog?.plannedRepetitions !== undefined) {
    return comparePlannedRepetitions(entry.exerciseLog.plannedRepetitions, entry.plannedSessionLink, session)
  }
  return undefined
}

function comparisonFor(entry: PostSessionEntry, session: PlanSession, execution?: RepetitionComparison): PlanJournalComparison {
  if (session.role === "REST" || entry.activityOutcome === "RESTED" || entry.activityOutcome === "SKIPPED") {
    return "NOT_PERFORMED"
  }
  if (mainRecoveryConflict(entry) || entry.activityOutcome === "PARTIAL" || entry.activityOutcome === "LIGHT_ACTIVITY"
    || entry.planExecutionRelation === "MODIFIED" || entry.planExecutionRelation === "NOT_APPLICABLE"
    || (entry.activitySlot === "AM" || entry.activitySlot === "PM") && entry.activitySlot !== session.slot
    || execution?.changed || execution?.kind === "unavailable") {
    return "CHANGED_SESSION"
  }
  const rpe = explicitRpe(entry)
  if (rpe === null) return "RPE_MISSING"
  if (session.prescription.kind !== "RPE_TIME_RANGE") return "NO_PLANNED_RPE"
  if (rpe > session.prescription.rpe.maximum) return "ABOVE_RANGE"
  if (rpe < session.prescription.rpe.minimum) return "BELOW_RANGE"
  return "WITHIN_RANGE"
}

function adaptationEligibility(entry: PostSessionEntry, session: PlanSession, durationConflict = false): NonNullable<PlanJournalEvidenceRow["adaptationEligibility"]> {
  if (journalNeedsCyclePainReview(entry)) return "PAIN_SIGNAL"
  if (durationConflict || mainRecoveryConflict(entry)) return "UNCONFIRMED"
  // A completed outing is not proof that the scheduled easy run was done.
  if (session.role === "EASY" && (entry.planExecutionRelation !== "AS_PLANNED" ||
    entry.objectiveDataState === "CONFLICT" || entry.objectiveDataState === "REVIEW_REQUIRED")) return "UNCONFIRMED"
  return entry.activityOutcome === "COMPLETED" && entry.activitySlot === session.slot
    && entry.painCheckStatus === "NO_SIGNAL_REPORTED"
    && entry.fieldProvenance?.activityOutcome?.provenance === "EXPLICIT"
    && entry.fieldProvenance?.activitySlot?.provenance === "EXPLICIT"
    && entry.fieldProvenance?.painCheckStatus?.provenance === "EXPLICIT" ? "CONFIRMED" : "UNCONFIRMED"
}

// A change or its reason counts only when the athlete typed the whole report.
function directFields(entry: PostSessionEntry, session: PlanSession) {
  if (entry.activitySlot !== session.slot || entry.planExecutionRelation !== "MODIFIED"
    || entry.painCheckStatus !== "NO_SIGNAL_REPORTED" || journalHasPainSignal(entry)
    || entry.fileObservation !== undefined || (entry.exerciseLog && entry.exerciseLog.source !== "SELF_REPORTED")) return
  const parsed = fieldProvenanceWriteSchema.safeParse(entry.fieldProvenance)
  if (!parsed.success || !isValidEntryFieldProvenance(entry.kind, parsed.data) || hasImportedField(parsed.data)) return
  const fields = parsed.data
  const inputs = ["activityOutcome", "activitySlot", "plannedSessionLink"]
  const relation = fields.planExecutionRelation
  if (![...inputs, "painCheckStatus"].every(key => fields[key]?.provenance === FIELD_PROVENANCE.explicit)
    || relation?.provenance !== FIELD_PROVENANCE.derived || relation.derivationRuleId !== "QUICK_PLAN_EXECUTION_RELATION_V2"
    || relation.derivedFrom.length !== inputs.length || !inputs.every(key => relation.derivedFrom.includes(key))) return
  return fields
}

function directChange(entry: PostSessionEntry, session: PlanSession): PlanJournalEvidenceRow["reportedKind"] {
  const fields = directFields(entry, session)
  if (!fields) return
  if (entry.activityOutcome === "LIGHT_ACTIVITY" && entry.planExecutionChange === undefined) return "LIGHT_ACTIVITY"
  if (entry.activityOutcome === "PARTIAL" && fields.planExecutionChange?.provenance === FIELD_PROVENANCE.explicit)
    return PLAN_EXECUTION_CHANGES.find(kind => kind === entry.planExecutionChange)
}

function directReason(entry: PostSessionEntry, session: PlanSession): PlanChangeReason | undefined {
  if (entry.planChangeReason === undefined || entry.fieldProvenance?.planChangeReason?.provenance !== FIELD_PROVENANCE.explicit) return
  if (entry.activityOutcome === "PARTIAL") return directFields(entry, session) && entry.planChangeReason
  // A missed workout has no time of day, effort or body answer to check.
  return (entry.activityOutcome === "SKIPPED" || entry.activityOutcome === "RESTED") && entry.plannedSessionLink?.sessionSlot === session.slot
    && entry.planExecutionRelation === "MODIFIED" && !journalHasPainSignal(entry) && entry.fileObservation === undefined
    && !hasImportedField(entry.fieldProvenance)
    && entry.fieldProvenance.activityOutcome?.provenance === FIELD_PROVENANCE.explicit
    && entry.fieldProvenance.plannedSessionLink?.provenance === FIELD_PROVENANCE.explicit ? entry.planChangeReason : undefined
}

// An independent, finished frame can explain a link, never supply current evidence.
function previousFrames(history: PlanJournalHistory, start: string) {
  if (history.kind !== "loaded") return []
  return history.plans.flatMap(value => {
    const parsed = planBetaStateV3Schema.safeParse(value)
    if (!parsed.success) return []
    const prior = parsed.data
    const frame = prior.activePlan.frame
    const length = "projectionLengthDays" in frame ? frame.projectionLengthDays ?? frame.lengthDays : frame.lengthDays
    const from = prior.intake.startDate ?? prior.generatedAt.slice(0, 10)
    return isoShift(from, Math.ceil(length) - 1) < start && hasCompleteCycleHistory(prior, history)
      ? [prior] : []
  })
}

export function collectPlanJournalEvidence(
  entries: readonly JournalEntry[],
  state: PlanBetaState,
  history: PlanJournalHistory = { kind: "unavailable" },
): PlanJournalEvidence {
  const originals = history.kind === "loaded" ? history.plans : []
  const historyReadIncomplete = state.version === 3 && !hasCompleteCycleHistory(state, history)
  const postSessions = entries.filter((entry): entry is PostSessionEntry => entry.kind === "post-session")
  const signaturesById = new Map<string, Set<string>>()
  // 같은 기록을 한 번으로 집계해도 세부 선택은 단일 진술에서만 읽는다.
  const repeatedIds = new Set<string>()
  for (const entry of postSessions) {
    if (signaturesById.has(entry.id)) repeatedIds.add(entry.id)
    const signatures = signaturesById.get(entry.id) ?? new Set<string>()
    signatures.add(resultSignature(entry))
    signaturesById.set(entry.id, signatures)
  }
  const byOccurrence = new Map<string, { entry: PostSessionEntry; session: PlanSession; source: "ACTIVE" | "ARCHIVED" }[]>()
  let rejectedLinkCount = 0
  let duplicateCount = 0
  let conflictCount = 0
  // A successor reads the whole journal. Older frames are neither observations
  // nor failed links for this frame. Keep malformed dates and ID conflicts visible.
  const start = state.intake.startDate ?? state.generatedAt.slice(0, 10)
  const first = state.activePlan.sessions.find(session => session.role !== "REST") ?? state.activePlan.sessions[0]
  const currentVersion = first && state.version === 3 && state.periodization?.source === "ROLLED_FORWARD"
    ? createPlannedSessionLogDraft(state, first, state.generatedAt)?.link.planVersionId : undefined
  let previous: ReturnType<typeof previousFrames> | undefined
  for (const entry of postSessions) {
    if (entry.plannedSessionLink === undefined) continue
    if (currentVersion && entry.date < start && entry.date === entry.plannedSessionLink.plannedDate
      && entry.plannedSessionLink.planVersionId !== currentVersion && signaturesById.get(entry.id)?.size === 1
      && plannedSessionLinkSchema.safeParse(entry.plannedSessionLink).success) continue
    const link = entry.plannedSessionLink
    if (state.version === 3 && !currentVersion && !historyReadIncomplete && history.kind === "loaded"
      && entry.date < start && entry.date === link.plannedDate && Date.parse(link.linkedAt) < Date.parse(state.generatedAt)
      && !repeatedIds.has(entry.id) && entry.objectiveDataState !== "CONFLICT" && entry.objectiveDataState !== "REVIEW_REQUIRED"
      && entry.fieldProvenance?.plannedSessionLink?.provenance === FIELD_PROVENANCE.explicit
      && entry.fieldProvenance?.painCheckStatus?.provenance === FIELD_PROVENANCE.explicit
      && entry.painCheckStatus === "NO_SIGNAL_REPORTED" && !journalHasPainSignal(entry)
      && !postSessions.some(other => other !== entry && other.plannedSessionLink?.plannedDate === entry.date
        && other.plannedSessionLink.sessionSlot === link.sessionSlot)) {
      previous ??= previousFrames(history, start)
      const matches = previous.filter(plan => linkedAfterActivation(plan, link.linkedAt)
        && resolveCurrentPlannedSession(plan, link))
      const prior = matches[0]
      if (matches.length === 1 && prior && !prior.progress.some(p => p.state === "PAIN_CHECKIN"
        || (p.sessionDay === link.sessionDay && p.sessionSlot === link.sessionSlot
          && (p.state === "RESTED" || p.state === "SKIPPED") && entry.activityOutcome === "COMPLETED"))) continue
    }
    const resolved = state.version === 3
      ? resolveExecutionReplanSource(state, entry.plannedSessionLink, originals) : null
    const session = state.version === 3 ? resolved?.session ?? null
      : resolveCurrentPlannedSession(state, entry.plannedSessionLink)
    if (session === null || entry.date !== entry.plannedSessionLink.plannedDate) {
      rejectedLinkCount += 1
      continue
    }
    // Exact source resolution precedes grouping; dates alone never create a link.
    const id = `${entry.plannedSessionLink.plannedDate}:${session.day}:${session.slot}`
    const group = byOccurrence.get(id) ?? []
    group.push({ entry, session, source: resolved?.source ?? "ACTIVE" })
    byOccurrence.set(id, group)
  }
  const rows: PlanJournalEvidenceRow[] = []
  for (const group of byOccurrence.values()) {
    const first = group[0]
    if (first === undefined) continue
    const { entry, session } = first
    const progress = state.progress.find(p => p.sessionDay === session.day && p.sessionSlot === session.slot)?.state
    const progressConflict = (progress === "RESTED" || progress === "SKIPPED")
      && group.some(item => item.entry.activityOutcome === "COMPLETED")
    const longRunStop = compareLongRunStop(entry, session)
    const durationConflict = !longRunStop && hasDurationConflict(entry, session)
    const ambiguousResult = new Set(group.map(item => item.entry.id)).size > 1
      || progressConflict
      || group.some(item => (signaturesById.get(item.entry.id)?.size ?? 0) > 1)
      || group.some(item => item !== first && (compareLongRunStop(item.entry, item.session)?.result !== longRunStop?.result ||
        (!longRunStop && hasDurationConflict(item.entry, item.session) !== durationConflict)))
    // A pending source blocks comparison, but does not erase an unambiguous self-report.
    const conflict = ambiguousResult || group.some(({ entry }) =>
      entry.objectiveDataState === "CONFLICT" || entry.objectiveDataState === "REVIEW_REQUIRED")
    if (conflict) conflictCount += 1
    else duplicateCount += group.length - 1
    const execution = conflict ? undefined : executionFor(entry, session)
    const reported = ambiguousResult ? "CONFLICTING_RESULT" : comparisonFor(entry, session, execution)
    const easyTimeOnly = durationConflict && session.role === "EASY" && !isLongRun(session) &&
      !conflict && progress !== "PAIN_CHECKIN" && !execution &&
      adaptationEligibility(entry, session) === "CONFIRMED" &&
      (reported === "ABOVE_RANGE" || reported === "WITHIN_RANGE" || reported === "BELOW_RANGE" || reported === "RPE_MISSING")
    const comparison = conflict ? "CONFLICTING_RESULT"
      : durationConflict || longRunStop?.result === "OVER_LIMIT" ? "CHANGED_SESSION" : reported
    const currentLink = createPlannedSessionLogDraft(state, session, state.generatedAt)
    if (!currentLink) { rejectedLinkCount += group.length; continue }
    const reportedChange = comparison === "CHANGED_SESSION" && entry.fieldProvenance?.activityOutcome?.provenance === FIELD_PROVENANCE.explicit
      && (entry.activityOutcome === "PARTIAL" || entry.activityOutcome === "LIGHT_ACTIVITY")
    const single = state.activePlan.selectionActor === "SELF"
      && group.length === 1 && !repeatedIds.has(entry.id) && !historyReadIncomplete && progress !== "PAIN_CHECKIN"
    const performedReport = reportedChange && single && progress !== "RESTED" && progress !== "SKIPPED"
      && execution?.kind !== "unavailable"
    const reportedKind = performedReport ? directChange(entry, session) : undefined
    const statedReason = performedReport || single && comparison === "NOT_PERFORMED" && progress !== "COMPLETED"
      ? directReason(entry, session) : undefined
    rows.push({
      plannedSessionId: entry.plannedSessionLink!.plannedSessionId,
      currentPlannedSessionId: currentLink.link.plannedSessionId,
      source: group.some(item => item.source === "ARCHIVED") ? "ARCHIVED" : "ACTIVE",
      date: entry.date,
      day: session.day,
      slot: session.slot,
      role: session.role,
      actualRpe: ambiguousResult || reported === "NOT_PERFORMED" ? null : explicitRpe(entry),
      plannedRpe: session.prescription.kind === "RPE_TIME_RANGE"
        ? { ...session.prescription.rpe } : null,
      comparison,
      ...(comparison === "CHANGED_SESSION" && mainRecoveryConflict(entry) ? { mainRecoveryConflict: true } : {}),
      ...(comparison === "CHANGED_SESSION" && durationConflict ? { durationConflict: true } : {}),
      ...(easyTimeOnly && { easyTimeOnly: true as const }),
      ...(!conflict && longRunStop && { longRunStop }),
      ...(reportedChange ? { reportedChange: true } : {}),
      ...(reportedKind ? { reportedKind } : {}),
      ...(statedReason ? { statedReason } : {}),
      ...(execution?.incompleteDose ? { incompleteDose: true } : {}),
      adaptationEligibility: progress === "PAIN_CHECKIN" ? "PAIN_SIGNAL" : conflict
        ? (group.some(item => adaptationEligibility(item.entry, item.session) === "PAIN_SIGNAL") ? "PAIN_SIGNAL" : "UNCONFIRMED")
        : adaptationEligibility(entry, session, durationConflict || !!longRunStop),
      ...(execution ? { executionComparison: execution,
        executionFingerprint: canonicalJsonFingerprint("plan-actual-execution-v1", {
          segments: structuredSegments(entry), repetitions: structuredRepetitions(entry),
        }) } : {}),
    })
  }
  rows.sort((a, b) => a.day - b.day || a.slot.localeCompare(b.slot))
  return { rows, rejectedLinkCount, duplicateCount, conflictCount,
    archivedResultCount: rows.filter(row => row.source === "ARCHIVED").length, historyReadIncomplete }
}
