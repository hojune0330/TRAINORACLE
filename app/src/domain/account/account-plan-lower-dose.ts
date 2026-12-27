import type { PlanSession } from "@impl/plan-generator/types"
import { BINDABLE_WORKOUT_CATALOG } from "@impl/prescription/all-workout-calculator"
import { bindCatalogSession, resolveCatalogBinding, type CatalogSessionBinding } from "@impl/prescription/catalog-session-binding"
import { journalNeedsCyclePainReview } from "../body-part-metadata"
import { carriedPainAnswers, entriesWithPainAnswers, plansWithPainAnswers } from "../archived-pain-answers"
import { reviewedLowerSession } from "../catalog-dose-options"
import { aboveReducedLimit, canReviewLowerMain, groupCycleEffort, needsCyclePainReview } from "../cycle-effort"
import { ENERGY_SYSTEM_META } from "../energy-system-taxonomy"
import type { PostSessionEntry } from "../journal-schema"
import { parseDurationMin } from "../numeric-input"
import { retainedLimitReview, retainedLimitSource } from "../retained-cycle-limit"
import { advancePeriodizationContext } from "../periodization-lineage"
import type { PlanBetaStateV3 } from "../plan-beta-schema"
import { collectPlanJournalEvidence } from "../plan-journal-evidence"
import { parseAccountJournalRecord } from "./account-journal-record-schema"
import { accountPlanFingerprint, materializeAccountPlan, type AccountPlanDocument, type AccountPlanStoredState } from "./account-plan-document-schema"

type Purpose = PlanSession["plannedEnergyIntent"]
const same = (a: unknown, b: unknown) => accountPlanFingerprint(a) === accountPlanFingerprint(b)
const ordinary = { kind: "ordinary" } as const
const invalid = { kind: "invalid" } as const

function sessionsOf(state: AccountPlanStoredState) {
  return state.version === 2 || state.version === 3 ? state.activePlan.sessions : state.selection.activePlan.sessions
}

function binding(session: { prescription: { kind: string; catalogWorkout?: CatalogSessionBinding } }) {
  return session.prescription.kind === "RPE_TIME_RANGE" ? session.prescription.catalogWorkout : undefined
}

function lowerKeys(state: AccountPlanStoredState) {
  return sessionsOf(state).flatMap(session => {
    const dose = binding(session)
    return dose?.catalogId.endsWith("-LOWER") ? [accountPlanFingerprint([
      session.role, session.plannedEnergyIntent, dose.catalogId, dose.catalogFingerprint, dose.originalEnvelope,
    ])] : []
  })
}

const orderedMain = (state: PlanBetaStateV3) => state.activePlan.sessions.filter(s => s.role === "QUALITY")
  .sort((a, b) => a.day - b.day || a.slot.localeCompare(b.slot))

// Only a changed recommendation is in scope. A restart may have neither
// continuity nor a lower binding of its own, so inspect the confirmed source.
function sameFocusLimitReview(before: AccountPlanStoredState | undefined, next: AccountPlanStoredState) {
  if (before?.version !== 3 || next.version !== 3 || next.activePlanEdit || next.catalogReplacement || next.executionReplan
    || before.activePlan.selectionActor !== "SELF" || next.activePlan.selectionActor !== "SELF"
    || before.intake.trainingFocus !== next.intake.trainingFocus) return ordinary
  if (needsCyclePainReview(before.progress, [])) return invalid
  const mains = before.activePlan.sessions.filter(s => s.role === "QUALITY")
  return mains.length >= 2 && mains.every(s => s.plannedEnergyIntent === mains[0]!.plannedEnergyIntent
    && binding(s)?.catalogId.endsWith("-LOWER")) ? { kind: "limit-review" } as const : ordinary
}

function matchesReduction(source: PlanSession, target: CatalogSessionBinding): boolean {
  const original = binding(source)
  const child = BINDABLE_WORKOUT_CATALOG.find(e => e.id === target.catalogId && e.fingerprint === target.catalogFingerprint)
  if (!original || !child || child.sourceFingerprint !== original.catalogFingerprint) return false
  const prior = resolveCatalogBinding(original)
  if (!prior) return false
  // Only the evaluation date of the same record may advance during the automatic step.
  const inputs = original.inputs
  const date = target.inputs.fiveK?.evaluatedAt
  if (inputs.fiveK && (!date || date < inputs.fiveK.evaluatedAt)) return false
  const refreshed = inputs.fiveK && date ? { ...inputs, fiveK: { ...inputs.fiveK, evaluatedAt: date } } : inputs
  const replay = bindCatalogSession(source, original.catalogId, refreshed, original.acceptedDurationSeconds !== undefined)
  const current = replay && binding(replay)
  const calculated = current && resolveCatalogBinding(current)
  const lower = calculated && reviewedLowerSession(source, calculated, prior)
  return !!lower && same(binding(lower.session), target)
}

/** For changed selections only. The previous state must never come from the proposed archive. */
export function accountLowerDoseSelection(before: AccountPlanStoredState | undefined, next: AccountPlanStoredState | undefined) {
  if (!next) return ordinary
  const lower = lowerKeys(next)
  if (!lower.length) return sameFocusLimitReview(before, next)
  if (!before) return invalid

  // Edits have their own base-state and replay checks. They may move, keep, undo or
  // remove an existing binding, but never introduce another copy or a new dose.
  if (next.version !== 3 || next.activePlanEdit || next.catalogReplacement || next.executionReplan) {
    const available = lowerKeys(before)
    for (const key of lower) {
      const index = available.indexOf(key)
      if (index < 0) return invalid
      available.splice(index, 1)
    }
    return ordinary
  }
  if (before.version !== 3 || before.activePlan.selectionActor !== "SELF" || next.activePlan.selectionActor !== "SELF"
    || before.intake.eventGroup !== next.intake.eventGroup || before.activePlan.eventDistanceM !== next.activePlan.eventDistanceM
    || before.intake.experienceBand !== next.intake.experienceBand || before.intake.trainingFocus !== next.intake.trainingFocus
    || before.activePlan.selectedEnergyIntent !== next.activePlan.selectedEnergyIntent) return invalid

  const previous = orderedMain(before), ordinals = new Map<Purpose, number>()
  const purposes = new Set<Purpose>()
  let matched = 0
  for (const session of orderedMain(next)) {
    const purpose = session.plannedEnergyIntent
    const ordinal = ordinals.get(purpose) ?? 0
    ordinals.set(purpose, ordinal + 1)
    const target = binding(session)
    if (!target?.catalogId.endsWith("-LOWER")) continue
    const source = previous.filter(s => s.plannedEnergyIntent === purpose)[ordinal]
    if (!source) return invalid
    const prior = binding(source)
    if (!prior || !same(prior.originalEnvelope, target.originalEnvelope)) return invalid
    matched++
    if (prior.catalogId === target.catalogId && prior.catalogFingerprint === target.catalogFingerprint) continue
    if (!matchesReduction(source, target)) return invalid
    purposes.add(purpose)
  }
  if (matched !== lower.length) return invalid
  if (!purposes.size) return sameFocusLimitReview(before, next)
  // Removing an easy run can be valid. Losing or changing a MAIN breaks the
  // occurrence comparison, even when the remaining dose has a valid parent.
  for (const source of previous) {
    const count = ordinals.get(source.plannedEnergyIntent)
    if (!count) return invalid
    ordinals.set(source.plannedEnergyIntent, count - 1)
  }
  if ([...ordinals.values()].some(count => count !== 0)
    || !("formationKind" in before.activePlan.frame)
    || before.activePlan.selectedDetailedTemplateRef || next.activePlan.selectedDetailedTemplateRef
    || before.intake.trainingFocus !== before.activePlan.selectedEnergyIntent
    || !same(before.activePlan.frame, next.activePlan.frame)
    || Date.parse(next.generatedAt) < Date.parse(before.generatedAt)) return invalid
  if (before.periodization) {
    const expected = advancePeriodizationContext(before.periodization, next.generatedAt)
    if (!expected || !next.periodization || !same(expected, next.periodization)) return invalid
  }
  return { kind: "reduction", purposes: [...purposes] } as const
}

/** Only transient structured observations leave the per-document decoder. */
export function projectLowerDoseJournal(value: unknown): { entry: PostSessionEntry | null } | null {
  const record = parseAccountJournalRecord(value)
  if (!record) return null
  const e = record.entry
  if (e.kind !== "post-session" || !e.plannedSessionLink) return { entry: null }
  const recovery = ENERGY_SYSTEM_META.RECOVERY.journalValue
  return { entry: {
    kind: e.kind, id: e.id, date: e.date, savedAt: e.savedAt, syncState: e.syncState,
    title: "", memo: "", distanceKm: "", durationMin: String(parseDurationMin(e.durationMin) ?? ""),
    avgPace: "", system: e.system === recovery ? recovery : "",
    plannedSessionLink: e.plannedSessionLink, activityOutcome: e.activityOutcome, activitySlot: e.activitySlot,
    rpe: e.rpe, rpeBand: e.rpeBand, objectiveDataState: e.objectiveDataState, fieldProvenance: e.fieldProvenance,
    planExecutionRelation: e.planExecutionRelation, planExecutionChange: e.planExecutionChange,
    painCheckStatus: journalNeedsCyclePainReview(e) ? "SIGNAL_REPORTED" : e.painCheckStatus,
    exerciseLog: e.exerciseLog && { version: 1, source: e.exerciseLog.source, components: [],
      plannedSegments: e.exerciseLog.plannedSegments, plannedRepetitions: e.exerciseLog.plannedRepetitions },
  } }
}

type JournalFacts = readonly NonNullable<ReturnType<typeof projectLowerDoseJournal>>[]

/** Use only the previous server-confirmed collection, including archived progress. */
export function accountRetainedLimit(document: AccountPlanDocument | null, next: AccountPlanStoredState) {
  if (!document || next.version !== 3 || next.activePlan.selectionActor !== "SELF"
    || next.activePlanEdit || next.executionReplan || next.catalogReplacement) return
  const read = (archived: boolean) => document.data.plans.filter(p => (p.archivedAt !== null) === archived)
    .map(p => materializeAccountPlan(p).state).filter((state): state is PlanBetaStateV3 => state.version === 3)
  const ended = read(true), current = read(false)
  // The runner's answers clear pain marks on ended plans only. A current mark is corrected on that plan.
  const answers = carriedPainAnswers([next, ...current, ...ended])
  const states = [...current, ...plansWithPainAnswers(ended, answers)]
  const source = retainedLimitSource(states, next.intake.trainingFocus)
  if (source) return { source, states, answers }
}

function observationsThrough(facts: JournalFacts, through: Date) {
  // SELECT has no device time zone. A proposed start is not a trusted clock.
  const day = through.toISOString().slice(0, 10)
  return facts.flatMap(({ entry }) => entry && entry.date <= day ? [entry] : [])
}

function confirmedCycle(document: AccountPlanDocument | null, entries: PostSessionEntry[]) {
  const active = document?.data.plans.find(p => p.planId === document.data.currentPlanId && !p.archivedAt)
  if (!document || !active) return null
  const prior = materializeAccountPlan(active).state
  if (prior.version !== 3) return null
  const history = document.data.plans.filter(p => p.archivedAt !== null).map(p => materializeAccountPlan(p).state)
  const evidence = collectPlanJournalEvidence(entries, prior, { kind: "loaded", plans: history })
  return { prior, entries, evidence }
}

export function validateReducedLimitJournalFacts(document: AccountPlanDocument | null, facts: JournalFacts, now: Date,
  retained?: ReturnType<typeof accountRetainedLimit>) {
  if (!document) return false
  const entries = entriesWithPainAnswers(observationsThrough(facts, now), retained?.answers ?? [])
  if (retained && retainedLimitReview(retained.source, retained.states, entries)) return false
  const source = confirmedCycle(document, entries)
  if (!source) return !!retained
  if (needsCyclePainReview(source.prior.progress, source.evidence.rows)) return false
  if (!retained && source.evidence.rows.some(r => r.role === "QUALITY" && r.executionConflict)) return false
  return !!retained || !aboveReducedLimit(source.prior.activePlan.sessions, source.evidence.rows)
}

export function validateLowerDoseJournalFacts(document: AccountPlanDocument | null,
  next: AccountPlanStoredState, purposes: readonly Purpose[], facts: JournalFacts, now: Date) {
  if (next.version !== 3 || !purposes.length) return false
  const source = confirmedCycle(document, observationsThrough(facts, now))
  if (!source) return false
  const { prior, entries, evidence } = source
  if (new Set(entries.map(e => e.id)).size !== entries.length) return false
  if (evidence.historyReadIncomplete || evidence.rejectedLinkCount || needsCyclePainReview(prior.progress, evidence.rows)) return false
  // The journal guard protects a revision in transit. A fact first reported
  // or corrected after the proposal cannot justify it retrospectively.
  const cutoff = Math.min(now.getTime(), Date.parse(next.generatedAt))
  const groups = groupCycleEffort(prior.activePlan.sessions, evidence.rows.filter(row => {
    const session = prior.activePlan.sessions.find(s => s.day === row.day && s.slot === row.slot)
    if (!session || session.role !== "QUALITY" || session.prescription.kind !== "RPE_TIME_RANGE"
      || !session.prescription.catalogWorkout || !same(row.plannedRpe, session.prescription.rpe)) return false
    const record = entries.find(e => e.plannedSessionLink?.plannedSessionId === row.plannedSessionId)
    return !!record?.plannedSessionLink && Date.parse(record.savedAt) <= cutoff && Date.parse(record.plannedSessionLink.linkedAt) <= cutoff
      && row.date <= (next.intake.startDate ?? next.generatedAt.slice(0, 10))
  }))
  return purposes.every(purpose => groups.some(({ effort }) => effort.purpose === purpose && canReviewLowerMain(effort)))
}
