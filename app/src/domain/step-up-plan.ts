import type { PlanGenerationSuccess, PlanSession } from "@impl/plan-generator/types"
import { canonicalJsonFingerprint } from "@impl/plan-generator/candidate-identity"
import { bindCatalogSession, resolveCatalogBinding } from "@impl/prescription/catalog-session-binding"
import { isVerifiedPlanCandidate } from "@impl/plan-generator/adaptation"
import { isInitialCandidatePair } from "@impl/plan-generator/support-only-candidate-pair"
import { reviewedHigherSession } from "./catalog-dose-options"
import { replaceCandidateCatalogWorkout } from "./catalog-plan-binding"
import { comparableEffort, matchedMainDose } from "./cycle-effort"
import { isValidIsoDate } from "./dates"
import { advancePeriodizationContext, cycleNumber, type PeriodizationContext } from "./periodization-lineage"
import type { PlanBetaIntake, PlanBetaStateV3 } from "./plan-beta-schema"
import { nextFrameWindow, scheduleProblem } from "./plan-schedule"
import type { PlanCycleResponse } from "./plan-cycle-response"
import type { PlanJournalEvidenceRow } from "./plan-journal-evidence"
import { createPlannedSessionLogDraft } from "./planned-session-link"
import { readyForTrial, prescribedIds, reduceAcceptance, reduceOutcome, startStepUp,
  type CycleOutcome, type StepUpPolicy, type StepUpState } from "./step-up-states"

const catalogOf = (session: PlanSession) =>
  session.prescription.kind === "RPE_TIME_RANGE" ? session.prescription.catalogWorkout : undefined
export const mainsInOrder = (sessions: readonly PlanSession[]) => sessions.filter(s => s.role === "QUALITY")
  .sort((a, b) => a.day - b.day || a.slot.localeCompare(b.slot))
/** Harder than planned, or cut short or skipped because it was too hard. A missing log is neither. */
const tooMuch = (row: PlanJournalEvidenceRow) => row.statedReason === "TOO_HARD"
  || (comparableEffort(row) && row.comparison === "ABOVE_RANGE")

/** The state table only knows IDs. Rebuild the approved step with the actual
 * runner, envelope and recovery before trusting a trial in either direction. */
function matchesPrescription(mains: readonly PlanSession[], state: StepUpState): boolean {
  const ids = prescribedIds(state)
  if (!mains.length || ids.length !== mains.length || mains.some((s, i) => catalogOf(s)?.catalogId !== ids[i])) return false
  const phase = state.phase
  if (phase.kind !== "TRIAL" && phase.kind !== "HOLD") return true
  const idx = state.items.findIndex(item => item.key === phase.key)
  if (idx < 0 || state.items.some((item, i) => i !== idx && item.key === phase.key)) return false
  const trial = mains[idx]!, binding = catalogOf(trial)
  if (!binding || !resolveCatalogBinding(binding)) return false
  const base = bindCatalogSession(trial, state.items[idx]!.baselineId, binding.inputs, true)
  const original = base && catalogOf(base)
  const current = original && resolveCatalogBinding(original)
  const reviewed = base && current && reviewedHigherSession(base, current)
  return !!reviewed && reviewed.calculation.catalogId === phase.trialId &&
    reviewed.calculation.fingerprint === binding.calculationFingerprint
}

/** What one finished cycle showed. On trial, only the raised workout can answer for the raise. */
export function readCycleOutcome(plan: PlanBetaStateV3, response: PlanCycleResponse, state: StepUpState): CycleOutcome {
  if (response.painReview || plan.progress.some(p => p.state === "PAIN_CHECKIN")
    || response.rows.some(r => r.adaptationEligibility === "PAIN_SIGNAL")) return "PAIN"
  if (response.historyReadIncomplete || response.conflictCount || response.duplicateCount || response.rejectedLinkCount) return "MISSING"
  const mains = mainsInOrder(plan.activePlan.sessions)
  if (!matchesPrescription(mains, state)) return "MISSING"
  const rows = mains.map(s => response.rows.filter(r => r.day === s.day && r.slot === s.slot))
  for (const [index, session] of mains.entries()) {
    const matches = rows[index]!
    if (!matches.length) continue
    const row = matches[0]!
    const linked = createPlannedSessionLogDraft(plan, session, plan.generatedAt)
    if (matches.length !== 1 || row.source !== "ACTIVE" || row.role !== "QUALITY" || !linked ||
        linked.date !== row.date || row.plannedSessionId !== linked.link.plannedSessionId ||
        row.currentPlannedSessionId !== row.plannedSessionId) return "MISSING"
  }
  const { phase } = state
  const trial = phase.kind === "TRIAL" || phase.kind === "HOLD" ? state.items.findIndex(i => i.key === phase.key) : -1
  const hard = rows.map(r => r.some(tooMuch))
  if (trial < 0 ? hard.includes(true) : hard[trial]) return "OVERLOAD"
  if (hard.includes(true) || response.rows.some(r => r.role === "EASY" && tooMuch(r))) return "OTHER_HARD"
  // Do not earn a trial (or advance one) from a check-in without the dose.
  if (!rows.every(([row]) => row && matchedMainDose(row) && row.executionFingerprint)) return "MISSING"
  return "CLEAN"
}

export type ClosedFrame = { readonly plan: PlanBetaStateV3; readonly response: PlanCycleResponse }

function scopeOf(intake: PlanBetaIntake, policy: StepUpPolicy) {
  return canonicalJsonFingerprint("step-up-scope-v1", { event: intake.eventDistanceM,
    experience: intake.experienceBand, focus: intake.trainingFocus, length: intake.requestedFrameLength, policy })
}

// Input is the current, ordered evidence, never a saved success counter. A
// correction to any earlier cycle invalidates later offers and needs replay.
function ledger(frames: readonly ClosedFrame[]) {
  return canonicalJsonFingerprint("step-up-history-v1", frames.map(({ plan, response }) => ({
    context: plan.periodization, start: plan.intake.startDate, candidate: plan.activePlan.candidateId,
    progress: plan.progress, rows: response.rows, pain: !!response.painReview,
    partial: !!response.historyReadIncomplete, conflicts: response.conflictCount,
    rejected: response.rejectedLinkCount, duplicates: response.duplicateCount,
  })))
}

export type StepUpOffer = { readonly key: string; readonly fromId: string; readonly toId: string
  readonly fromWorkSeconds: number; readonly toWorkSeconds: number; readonly toTotalSeconds: number }

/** One reviewed step for one workout: the shortest that has earned it. Applied only when accepted. */
function stepUpOffer(state: StepUpState, sessions: readonly PlanSession[], policy: StepUpPolicy): StepUpOffer | undefined {
  const mains = mainsInOrder(sessions)
  if (mains.length !== state.items.length) return
  const work = (w: NonNullable<ReturnType<typeof resolveCatalogBinding>>) => w.steps
    .filter(s => s.phase === "main" && s.kind === "WORK").reduce((sum, s) => sum + (s.seconds?.maximum ?? 0), 0)
  return readyForTrial(state, policy).flatMap(item => {
    const session = mains[state.items.indexOf(item)]!, binding = catalogOf(session)
    const current = binding?.catalogId === item.baselineId ? resolveCatalogBinding(binding) : null
    const higher = current && reviewedHigherSession(session, current)
    return higher ? [{ key: item.key, fromId: item.baselineId, toId: higher.calculation.catalogId, fromWorkSeconds: work(current),
      toWorkSeconds: work(higher.calculation), toTotalSeconds: higher.calculation.totals.seconds!.maximum }] : []
  }).sort((a, b) => a.fromWorkSeconds - b.fromWorkSeconds || a.key.localeCompare(b.key))[0]
}

/** Inactive, in-memory model only. State is private: an external counter,
 * trial ID or second read of the same plan cannot earn a progression. */
export function createStepUpReview(rules: StepUpPolicy) {
  const policy = { ...rules }
  let last: { context: PeriodizationContext; count: number; basis: string; nextStart: string
    scope: string; state: StepUpState; outcome: CycleOutcome } | undefined
  let pending: { start: string; scope: string; candidates: string[]; state: StepUpState } | undefined
  let revision = 0, offered = false

  function current(history: readonly ClosedFrame[]) {
    return last ? history.length === last.count && ledger(history) === last.basis : !history.length
  }

  function preview(history: readonly ClosedFrame[], draft: PlanGenerationSuccess, intake: PlanBetaIntake,
    approval?: string) {
    const canAccept = offered
    offered = false
    pending = undefined
    if (approval === undefined) revision++
    else if (!canAccept) return null
    const start = intake.startDate, scope = scopeOf(intake, policy)
    if (!start || !isValidIsoDate(start) || !current(history) ||
        last && (start !== last.nextStart || scope !== last.scope || last.outcome === "PAIN")) return null
    const ids = mainsInOrder(draft.candidates[0].sessions).map(s => catalogOf(s)?.catalogId ?? "")
    if (!ids.length || ids.some(id => !id)) return null
    let state = last?.state ?? startStepUp(ids)
    const held = applyStepUpState(draft, state)
    if (!held || held.candidates.some(c => scheduleProblem(intake, c.sessions))) return null

    const offers = last?.outcome === "CLEAN"
      ? held.candidates.map(c => stepUpOffer(state, c.sessions, policy)) : []
    const [a, b] = offers
    let generated = held
    let offer: (StepUpOffer & { approval: string }) | undefined
    if (a && b && a.key === b.key && a.fromId === b.fromId && a.toId === b.toId &&
        a.fromWorkSeconds === b.fromWorkSeconds && a.toWorkSeconds === b.toWorkSeconds &&
        a.toTotalSeconds === b.toTotalSeconds) {
      const trial = reduceAcceptance(state, a.key, a.toId, policy)
      const proposed = trial !== state && applyStepUpState(held, trial)
      if (proposed && !proposed.candidates.some(c => scheduleProblem(intake, c.sessions))) {
        const key = canonicalJsonFingerprint("step-up-selection-v1", { scope, intake, revision, history: last!.basis,
          before: held.pairId, proposed: proposed.pairId, offer: a })
        if (approval === key) {
          generated = proposed
          state = trial
        } else offer = { ...a, approval: key }
      }
    }
    if (approval !== undefined && generated === held) return null
    offered = !!offer
    pending = { start, scope, candidates: generated.candidates.map(c => c.candidateId), state }
    return { generated, offer, phase: state.phase.kind }
  }

  function reviewRecordedCycle(history: readonly ClosedFrame[], asOf: string): CycleOutcome | null {
    const frame = history.at(-1)
    if (!frame || !isValidIsoDate(asOf)) return null
    const { plan, response } = frame
    const context = plan.periodization, start = plan.intake.startDate
    if (!context || !start || plan.activePlan.selectionActor !== "SELF" ||
        plan.executionReplan || plan.activePlanEdit || plan.catalogReplacement) return null
    const window = nextFrameWindow(plan, start)
    if (asOf <= window.lastDay) return null
    if (last && current(history)) return last.outcome
    if (!pending || pending.start !== start || pending.scope !== scopeOf(plan.intake, policy) ||
        !pending.candidates.includes(plan.activePlan.candidateId) || !current(history.slice(0, -1))) return null
    if (last) {
      const expected = advancePeriodizationContext(last.context, context.frameStartedAt)
      if (!expected || expected.programLineageId !== context.programLineageId || expected.startedAt !== context.startedAt ||
          context.source !== "ROLLED_FORWARD" || cycleNumber(context) !== cycleNumber(expected)) return null
    } else if (context.source !== "NEW_PLAN" || cycleNumber(context) !== 1) return null
    const outcome = readCycleOutcome(plan, response, pending.state)
    last = { context: { ...context }, scope: pending.scope, count: history.length, nextStart: window.earliest,
      basis: ledger(history), outcome, state: reduceOutcome(pending.state, outcome, policy) }
    offered = false
    pending = undefined
    return outcome
  }
  return { preview, reviewRecordedCycle }
}

/** Give the next draft the amounts the state asks for, both up and back down. Null when the two no longer match. */
function applyStepUpState(generated: PlanGenerationSuccess, state: StepUpState): PlanGenerationSuccess | null {
  const wanted = prescribedIds(state)
  if (!generated.candidates.every(c => c.pairId === generated.pairId && isVerifiedPlanCandidate(c)
      && mainsInOrder(c.sessions).length === wanted.length) || !isInitialCandidatePair(...generated.candidates)) return null
  let plan: PlanGenerationSuccess | null = generated
  for (const [index, id] of wanted.entries()) {
    const session: PlanSession = mainsInOrder(plan.candidates[0].sessions)[index]!, binding = catalogOf(session)
    if (!binding) return null
    if (binding.catalogId === id) continue
    plan = replaceCandidateCatalogWorkout(plan, session, id, { ...binding.inputs, availableSeconds: null }, true)
    if (!plan) return null
  }
  return plan.candidates.every(c => matchesPrescription(mainsInOrder(c.sessions), state)) ? plan : null
}
