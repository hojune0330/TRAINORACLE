import type { PlanSession } from "@impl/plan-generator/types"
import { previousFrame } from "./accepted-main-change"
import { isoShift } from "./dates"
import type { JournalEntry } from "./journal-schema"
import { nextWorkAdjustment, paceCue, type NextWorkAdjustment } from "./next-work-adjustment"
import { parsePlanBetaState, type PlanBetaStateV3 } from "./plan-beta-schema"
import { derivePlanCycleResponse } from "./plan-cycle-response"
import type { PlanJournalHistory } from "./plan-journal-evidence"

/** What to tell the runner on the day. */
export const carriedCue = paceCue

function observed(plan: PlanBetaStateV3, entries: readonly JournalEntry[], history: PlanJournalHistory, purpose: PlanSession["plannedEnergyIntent"]) {
  const response = derivePlanCycleResponse(entries, plan, history)
  const mains = plan.activePlan.sessions.filter(s => s.role === "QUALITY" && s.plannedEnergyIntent === purpose)
  return { reliable: !response.painReview && !response.historyReadIncomplete && !response.rejectedLinkCount && !response.conflictCount,
    rows: response.rows.filter(r => mains.some(s => s.day === r.day && s.slot === r.slot)) }
}

/** Why today's hard workout should feel different from its printed target. Rebuilt from the journals
 * every time, so correcting or deleting a report corrects or removes the advice. The saved plan keeps
 * its own content; nothing is written here. The newest workout of the same kind that was actually run
 * decides. One that was skipped says nothing about the pace, so the earlier advice stays. */
export function carriedAdjustment(state: PlanBetaStateV3, session: Pick<PlanSession, "day" | "slot" | "role" | "plannedEnergyIntent">,
  entries: readonly JournalEntry[], history: PlanJournalHistory): NextWorkAdjustment | undefined {
  if (session.role !== "QUALITY" || state.activePlan.selectionActor !== "SELF" || history.kind !== "loaded") return
  const start = state.intake.startDate ?? state.generatedAt.slice(0, 10), date = isoShift(start, session.day - 1)
  const purpose = session.plannedEnergyIntent
  const earlier = entries.filter(e => e.date < date || e.kind === "post-session" && e.date === date
    && session.slot === "PM" && e.plannedSessionLink?.sessionSlot === "AM")
  const current = observed(state, earlier, history, purpose)
  if (!current.reliable) return
  if (current.rows.some(r => r.comparison !== "NOT_PERFORMED")) return nextWorkAdjustment(purpose, current.rows, true)
  if (state.periodization?.source !== "ROLLED_FORWARD") return
  const plans = history.plans.map(parsePlanBetaState).filter((plan): plan is PlanBetaStateV3 => plan?.version === 3)
  const prior = previousFrame(state, plans)
  if (!prior) return
  const before = observed(prior, entries.filter(e => e.date < start), history, purpose)
  return nextWorkAdjustment(purpose, before.rows, before.reliable)
}
