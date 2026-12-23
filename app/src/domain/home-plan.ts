import { accountPlanService, accountPlansEnabled } from "./account/account-plan-service"
import { homeSessionKey, homeSessionRecords } from "./home-session-records"
import { trainingDayFor, type HomeSession } from "./home-view-model"
import type { JournalEntry } from "./journal-schema"
import { readPlanBetaStateFromStorage } from "./plan-beta-store"
import { createPlannedSessionLogDraft, type PlannedSessionLogDraft } from "./planned-session-link"

/** The one plan that Home and the record chooser both read. Reading never repairs or selects a plan. */
export function readHomePlan() {
  const planRead = readPlanBetaStateFromStorage()
  const planState = planRead.kind === "loaded" ? planRead.state : null
  const adjustedPlan = planRead.kind === "adjusted_loaded" || planRead.kind === "adjusted_v3_loaded" || planRead.kind === "multi_adjusted_v3_loaded"
    ? { ...planRead.state.selection, progress: planRead.state.progress } : null
  const accountPlanSnapshot = accountPlansEnabled() ? accountPlanService()?.snapshot() : null
  const accountCurrent = accountPlanSnapshot?.currentPlan ?? null
  const original = accountCurrent?.kind === "evidence_required" ? accountCurrent.packet.state : null
  const homePlan = original ? original.version === 2 || original.version === 3
    ? original
    : { ...original.selection, progress: original.progress }
    : adjustedPlan ?? planState
  return { planRead, adjustedPlan, accountPlanSnapshot, accountCurrent, homePlan }
}

/** Today's first planned session that has no linked log yet, or null when the plan is not safe to log against. */
export function todaysUnloggedSession(entries: readonly JournalEntry[], today: string, linkedAt: string): { readonly session: HomeSession; readonly draft: PlannedSessionLogDraft } | null {
  const { homePlan, accountCurrent, accountPlanSnapshot } = readHomePlan()
  if (homePlan === null || accountCurrent?.kind === "evidence_required") return null
  if (accountPlansEnabled() && accountPlanSnapshot?.status !== "READY" && accountPlanSnapshot?.status !== "EMPTY") return null
  const records = homeSessionRecords(entries, homePlan, today)
  const session = trainingDayFor(homePlan, today).sessions.find(item => item.session.role !== "REST" && !records.has(homeSessionKey(item.session)))?.session
  const draft = session && createPlannedSessionLogDraft<HomeSession>(homePlan, session, linkedAt)
  return session && draft ? { session, draft } : null
}
