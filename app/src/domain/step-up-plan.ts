import type { PlanGenerationSuccess, PlanSession } from "@impl/plan-generator/types"
import { resolveCatalogBinding } from "@impl/prescription/catalog-session-binding"
import { reviewedHigherSession } from "./catalog-dose-options"
import { replaceCandidateCatalogWorkout } from "./catalog-plan-binding"
import { comparableEffort, confirmedEffort } from "./cycle-effort"
import type { PlanBetaStateV3 } from "./plan-beta-schema"
import type { PlanCycleResponse } from "./plan-cycle-response"
import type { PlanJournalEvidenceRow } from "./plan-journal-evidence"
import { readyForTrial, prescribedIds, type CycleOutcome, type StepUpPolicy, type StepUpState } from "./step-up-states"

const catalogOf = (session: PlanSession) =>
  session.prescription.kind === "RPE_TIME_RANGE" ? session.prescription.catalogWorkout : undefined
export const mainsInOrder = (sessions: readonly PlanSession[]) => sessions.filter(s => s.role === "QUALITY")
  .sort((a, b) => a.day - b.day || a.slot.localeCompare(b.slot))
/** Harder than planned, or cut short or skipped because it was too hard. A missing log is neither. */
const tooMuch = (row: PlanJournalEvidenceRow) => row.statedReason === "TOO_HARD"
  || (comparableEffort(row) && row.comparison === "ABOVE_RANGE")

/** What one finished cycle showed. On trial, only the raised workout can answer for the raise. */
export function readCycleOutcome(plan: PlanBetaStateV3, response: PlanCycleResponse, state: StepUpState): CycleOutcome {
  if (response.painReview || plan.progress.some(p => p.state === "PAIN_CHECKIN")
    || response.rows.some(r => r.adaptationEligibility === "PAIN_SIGNAL")) return "PAIN"
  if (response.historyReadIncomplete || response.conflictCount || response.duplicateCount || response.rejectedLinkCount) return "MISSING"
  const rows = mainsInOrder(plan.activePlan.sessions).map(s => response.rows.filter(r => r.day === s.day && r.slot === s.slot))
  const { phase } = state
  const trial = phase.kind === "TRIAL" || phase.kind === "HOLD" ? state.items.findIndex(i => i.key === phase.key) : -1
  const hard = rows.map(r => r.some(tooMuch))
  if (trial < 0 ? hard.includes(true) : hard[trial]) return "OVERLOAD"
  if (hard.includes(true) || response.rows.some(r => r.role === "EASY" && tooMuch(r))) return "OTHER_HARD"
  return rows.length > 0 && rows.every(r => r.length === 1 && confirmedEffort(r[0]!)) ? "CLEAN" : "MISSING"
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
  if (mainsInOrder(generated.candidates[0].sessions).length !== wanted.length) return null
  let plan: PlanGenerationSuccess | null = generated
  for (const [index, id] of wanted.entries()) {
    const session: PlanSession = mainsInOrder(plan.candidates[0].sessions)[index]!, binding = catalogOf(session)
    if (!binding) return null
    if (binding.catalogId === id) continue
    plan = replaceCandidateCatalogWorkout(plan, session, id, { ...binding.inputs, availableSeconds: null }, true)
    if (!plan) return null
  }
  return plan
}
