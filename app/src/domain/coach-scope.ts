import { accountFeatureEnabled } from "./account/config"
import { accountAuthState } from "./account/account-auth-state"
import { captureCoachAccess, captureCoachWrite, coachAccessCurrent, type CoachAccess } from "./account/coach-access"
import { localJournalScopeGeneration } from "./account/local-journal-ownership"

// A local-only build can still run its existing offline planner. A hosted
// account must never fall back to this path when a grant disappears.
export type CoachScope = { readonly account: CoachAccess | null; readonly generation: number }
export function captureCoachScope(): CoachScope | null {
  const generation = localJournalScopeGeneration()
  if (!accountFeatureEnabled()) return accountAuthState() === "ACCOUNT" ? null : { generation, account: null }
  const account = captureCoachAccess()
  return account && { generation, account }
}

export function coachScopeCurrent(scope: CoachScope): boolean {
  if (localJournalScopeGeneration() !== scope.generation) return false
  return scope.account ? coachAccessCurrent(scope.account) : !accountFeatureEnabled() && accountAuthState() !== "ACCOUNT"
}

export function coachWriteGuard(scope: CoachScope) {
  return scope.account ? captureCoachWrite(scope.account) : () => coachScopeCurrent(scope)
}
