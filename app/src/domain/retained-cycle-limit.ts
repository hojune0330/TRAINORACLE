import { aboveReducedLimit } from "./cycle-effort"
import type { JournalEntry } from "./journal-schema"
import type { PlanBetaStateV3 } from "./plan-beta-schema"
import { collectPlanJournalEvidence } from "./plan-journal-evidence"

// An unrelated plan is neither a successful retry nor a reason to forget a hold.
// Look at the latest self-selected frame for this purpose, never at an aggregate
// of scores across frames. A later frame for the same purpose supersedes it.
export function retainedLimitSource(states: readonly PlanBetaStateV3[], focus: PlanBetaStateV3["intake"]["trainingFocus"]) {
  let latest = -Infinity
  let source: PlanBetaStateV3 | undefined
  for (const value of states) {
    if (value.intake.trainingFocus !== focus || value.activePlan.selectionActor !== "SELF") continue
    const at = Date.parse(value.generatedAt)
    if (!Number.isFinite(at) || at < latest) continue
    if (at > latest) source = undefined
    latest = at
    const mains = value.activePlan.sessions.filter(s => s.role === "QUALITY")
    if (mains.length >= 2 && mains.every(s => s.plannedEnergyIntent === mains[0]!.plannedEnergyIntent
      && s.prescription.kind === "RPE_TIME_RANGE" && s.prescription.catalogWorkout?.catalogId.endsWith("-LOWER"))) {
      source = value
    }
  }
  return source
}

export function retainedLimitBlocked(source: PlanBetaStateV3, states: readonly PlanBetaStateV3[], entries: readonly JournalEntry[]) {
  const evidence = collectPlanJournalEvidence(entries, source, { kind: "loaded", plans: states })
  return evidence.historyReadIncomplete || aboveReducedLimit(source.activePlan.sessions, evidence.rows)
}
