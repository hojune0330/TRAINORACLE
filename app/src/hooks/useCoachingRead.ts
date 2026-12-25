import { useSyncExternalStore } from "react"
import { coachHistoryAllowed, subscribeCoachAccess } from "../domain/account/coach-access"
import { accountFeatureEnabled } from "../domain/account/config"
import { accountAuthState } from "../domain/account/account-auth-state"
import { captureCoachScope } from "../domain/coach-scope"

// Subscribe before a personal result can be published. Use a primitive
// snapshot; the opaque grant must never become React state or local storage.
const allowed = () => captureCoachScope() !== null
export function useCoachingRead() {
  return useSyncExternalStore(subscribeCoachAccess, allowed, () => false)
}

// Distinguish permission to request the user's own history from a complete
// snapshot usable for a decision. A failed request must remain retryable.
export const canRequestCoachHistory = () => accountFeatureEnabled()
  ? coachHistoryAllowed() : accountAuthState() !== "ACCOUNT"

export function useCoachHistoryAllowed() {
  return useSyncExternalStore(subscribeCoachAccess, canRequestCoachHistory, () => false)
}
