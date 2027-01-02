import { MAIN_SPACING_DAYS } from "@impl/plan-generator/quality-days"
import type { AdjustedCycleEvidence, AdjustedCyclePredecessor } from "./adjusted-cycle-successor"
import { isoShift, isValidIsoDate } from "./dates"
import { readDraftEvidence } from "./catalog-cycle-draft"
import { todayISO, type PlanSafetyJournalRead } from "./journal-store"
import { BEFORE_MAIN_DAYS, LONG_RUN_SPACING_DAYS } from "./long-run"
import { longRunHistory } from "./long-run-history"
import { readPlanBetaStateFromStorage, type PlanBetaStateV3, type readArchivedPlanWindows } from "./plan-beta-store"
import { createPlannedSessionLogDraft } from "./planned-session-link"
import { trainingDatesBefore } from "./third-main"

function firstDayAfter(start: string, last: string | undefined, gap: number) {
  if (!last) return 1
  const allowed = isoShift(last, gap)
  let day = 1
  while (day <= gap && isoShift(start, day - 1) < allowed) day++
  return day
}

/** Use one set of dated sessions for spacing and for the optional third main.
 * Edits retain generatedAt, so the current revision must be last for ties. */
function readTrainingPlans(archive: ReturnType<typeof readArchivedPlanWindows>, previous?: PlanBetaStateV3) {
  const current = previous ? { kind: "loaded", state: previous } as const : readPlanBetaStateFromStorage()
  const complete = archive !== null && (current.kind === "loaded" || current.kind === "missing")
  const windows = [...(archive ?? [])].reverse().sort((a, b) => a.archivedAt.localeCompare(b.archivedAt))
  const plans = windows.map(w => w.plan)
  if (current.kind === "loaded" && current.state.version === 3) plans.push(current.state)
  return { windows, plans, complete }
}

function trainingCalendar(start: string, today: string, originals: ReturnType<typeof readTrainingPlans>,
  journal: PlanSafetyJournalRead | null) {
  const { windows, plans, complete } = originals
  const stopped = new Map(windows.map(w => [w.plan, todayISO(new Date(w.archivedAt))]))
  const linked = new Set(journal?.status === "complete" ? journal.entries.flatMap(entry =>
    entry.kind === "post-session" && entry.date <= start && entry.date <= today &&
      entry.plannedSessionLink && entry.date === entry.plannedSessionLink.plannedDate &&
      entry.activityOutcome !== "RESTED" && entry.activityOutcome !== "SKIPPED"
      ? [entry.plannedSessionLink.plannedSessionId] : []) : [])
  const { hard, long, disputed } = trainingDatesBefore(plans, start, (plan, session) => {
    if (!linked.size) return false
    const id = createPlannedSessionLogDraft(plan, session, plan.generatedAt)?.link.plannedSessionId
    return !!id && linked.has(id)
  }, stopped)
  return { plans: complete ? plans : null, hard, disputed, earliestLong: firstDayAfter(start, long.at(-1), LONG_RUN_SPACING_DAYS),
    earliestMain: Math.max(firstDayAfter(start, hard.at(-1), MAIN_SPACING_DAYS), firstDayAfter(start, long.at(-1), BEFORE_MAIN_DAYS)) }
}

/** One synchronous draft, not an account cache. No journal or plan is embedded in
 * the proposal. Selection and every retry must obtain a fresh snapshot. */
export function readPlanAthleteState(previous?: PlanBetaStateV3 | AdjustedCyclePredecessor,
  evaluatedAt = new Date(), adjustedEvidence?: AdjustedCycleEvidence) {
  const { today, journal, cycle, current, originals: archive } = readDraftEvidence(previous, evaluatedAt, adjustedEvidence)
  let history: ReturnType<typeof readTrainingPlans> | undefined
  const originals = () => history ??= readTrainingPlans(archive().windows, previous?.version === 3 ? previous : undefined)
  const calendar = (start: string) => {
    const plans = originals()
    return trainingCalendar(start, today, plans, plans.plans.length ? journal() : null)
  }
  const recentLongRuns = (start?: string) => {
    if (!start || !isValidIsoDate(start)) return
    const read = journal()
    if (read.status !== "complete") return
    return longRunHistory(read.entries.filter(entry => entry.date <= today), start, () => {
      const { plans, complete } = originals()
      return complete ? plans : null
    })
  }
  return { evaluatedAt, today, journal, calendar, recentLongRuns, cycle, current }
}

export function loadTrainingCalendar(start: string, previous?: PlanBetaStateV3) {
  return readPlanAthleteState(previous).calendar(start)
}
