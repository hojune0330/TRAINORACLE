import type { PlanGenerationSuccess, PlanSession } from "@impl/plan-generator/types"
import { bindCatalogSession, resolveCatalogBinding } from "@impl/prescription/catalog-session-binding"
import { isVerifiedPlanCandidate } from "@impl/plan-generator/adaptation"
import { isInitialCandidatePair } from "@impl/plan-generator/support-only-candidate-pair"
import { reviewedHigherSession } from "./catalog-dose-options"
import { replaceCandidateCatalogWorkout } from "./catalog-plan-binding"
import { comparableEffort, confirmedEffort } from "./cycle-effort"
import type { PlanBetaStateV3 } from "./plan-beta-schema"
import type { PlanCycleResponse } from "./plan-cycle-response"
import type { PlanJournalEvidenceRow } from "./plan-journal-evidence"
import { createPlannedSessionLogDraft } from "./planned-session-link"
import { readyForTrial, prescribedIds, type CycleOutcome, type StepUpPolicy, type StepUpState } from "./step-up-states"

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
  // A check-in can describe effort. It cannot by itself prove the extra work.
  for (const [index, matches] of rows.entries()) {
    const row = matches[0]
    if (!row || !confirmedEffort(row) || row.durationConflict || row.mainRecoveryConflict || row.reportedChange) return "MISSING"
    const dose = row.executionComparison
    if (index === trial && (dose?.kind !== "compared" || dose.changed || dose.incompleteDose !== false)) return "MISSING"
  }
  return "CLEAN"
}

export type StepUpOffer = { readonly key: string; readonly fromId: string; readonly toId: string
  readonly fromWorkSeconds: number; readonly toWorkSeconds: number; readonly toTotalSeconds: number }

/** One reviewed step for one workout: the shortest that has earned it. Applied only when accepted. */
export function stepUpOffer(state: StepUpState, sessions: readonly PlanSession[], policy: StepUpPolicy): StepUpOffer | undefined {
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

/** Give the next draft the amounts the state asks for, both up and back down. Null when the two no longer match. */
export function applyStepUpState(generated: PlanGenerationSuccess, state: StepUpState): PlanGenerationSuccess | null {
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
