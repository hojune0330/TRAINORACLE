import type { PlanSession } from "@impl/plan-generator/types"
import type { JournalEntry } from "./journal-schema"
import type { PlanBetaStateV3 } from "./plan-beta-schema"
import { easierSession } from "./active-plan-edit-policy"
import { isoShift } from "./dates"

/** The runner's own word for last night: 1 is worst and 2 is bad. Hours alone say nothing. */
export const sleptBadly = (entries: readonly JournalEntry[], today: string) => {
  const latest = entries.filter(e => e.kind === "evening" && e.date === today && e.fieldProvenance?.sleepQuality?.provenance === "EXPLICIT")
    .sort((a, b) => b.savedAt.localeCompare(a.savedAt))[0]
  return latest?.kind === "evening" && latest.sleepQuality >= 1 && latest.sleepQuality <= 2
}

/** Only today's untouched main session is offered for a change. Nothing changes by itself. */
export function mainAfterRoughNight(state: PlanBetaStateV3, entries: readonly JournalEntry[], today: string,
  recorded: (session: PlanSession) => boolean): PlanSession | undefined {
  const start = state.intake.startDate
  if (!start || state.activePlan.selectionActor !== "SELF" || !sleptBadly(entries, today)) return
  return state.activePlan.sessions.find(s => s.role === "QUALITY" && isoShift(start, s.day - 1) === today
    && !recorded(s) && easierSession(state.activePlan.sessions, s) !== null)
}
