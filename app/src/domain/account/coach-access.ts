import { ACCOUNT_AUTH_STATE_EVENT, accountAuthState } from "./account-auth-state"
import { accountDeletionBoundaryState, onAccountDeletionBoundaryChange } from "./account-deletion-boundary"
import { accountJournalBackupReady } from "./account-journal-projection"
import { isAuthSessionQuarantined, subscribeAuthSessionQuarantine } from "./auth-session-quarantine"
import { accountFeatureEnabled } from "./config"
import { activeLocalAccount, localJournalScopeGeneration, onLocalJournalScopeChange } from "./local-journal-ownership"
import { currentStorageConsentRevision } from "./storage-consent-revision"

declare const coachAccessBrand: unique symbol
/** Local readiness only. Never a memo grant, server credential or plan approval. */
export type CoachAccess = { readonly [coachAccessBrand]: true }

type Plans = typeof import("./account-plan-service")
type Binding = Readonly<{
  owner: string; generation: number; consent: number
  service: NonNullable<ReturnType<Plans["accountPlanService"]>>
  fingerprint: string
}>
type WriteReview = { binding: Binding; phase: "captured" | "reviewed" | "pending" }
let plans: Plans | null = null
let issued = new WeakMap<CoachAccess, Binding>()
let writing: WriteReview | null = null
// A different tab can change the shared revision before this tab has reverified
// the grant. Neither a new capture nor unsubscribing may adopt it in this scope.
let pinned: { generation: number; consent: number | null } | undefined
const listeners = new Set<() => void>()
let stop: (() => void) | undefined

function authorization(runtime: Plans, previous?: Binding) {
  if (!accountFeatureEnabled() || accountAuthState() !== "ACCOUNT") return null
  const owner = activeLocalAccount(), generation = localJournalScopeGeneration()
  if (!owner || (previous && (previous.owner !== owner || previous.generation !== generation))
    || isAuthSessionQuarantined() || accountDeletionBoundaryState(owner) !== "OPEN"
    || globalThis.navigator?.onLine !== true) return null
  // The verified scope loads consent before publishing an owner. A persisted
  // revision alone cannot override a paused, withdrawn or disabled account.
  const consent = currentStorageConsentRevision(owner)
  if (consent <= 0 || (previous && previous.consent !== consent)
    || (pinned?.generation === generation && pinned.consent !== consent)
    || !runtime.accountPlansEnabled() || owner !== activeLocalAccount()
    || generation !== localJournalScopeGeneration() || consent !== currentStorageConsentRevision(owner)) return null
  return { owner, generation, consent }
}

/** Subscribe first. Only start or retry this owner's history read; never publish results or authorize a write. */
export function coachHistoryAllowed(): boolean {
  try {
    const registry = issued
    const scope = plans && authorization(plans)
    if (!scope || registry !== issued) return false
    pinned = { generation: scope.generation, consent: scope.consent }
    return true
  } catch { return false }
}

function ready(previous?: Binding, pendingWrite = false): Binding | null {
  try {
    if (!plans) return null
    const scope = authorization(plans, previous)
    if (!scope || !accountJournalBackupReady()) return null
    const { owner, generation, consent } = scope
    const service = plans.accountPlanService()
    if (!service || !("loadHistory" in service) || typeof service.loadHistory !== "function"
      || typeof service.mutate !== "function" || (previous && service !== previous.service)) return null
    const view = service.snapshot()
    // Collection snapshots fingerprint the confirmed document, never the pending draft.
    if (pendingWrite ? view.status !== "PENDING" : view.status !== "READY" && view.status !== "EMPTY") return null
    if (!view.confirmedDocument || !view.fingerprint || (previous && previous.fingerprint !== view.fingerprint)
      || !view.browserSupported || view.storageUnavailable || view.migrationRequired || view.legacyPending
      || (view.historyStatus !== "READY" && view.historyStatus !== "IDLE")
      || (view.currentPlan && view.currentPlan.kind !== "read_only")) return null
    if (owner !== activeLocalAccount() || generation !== localJournalScopeGeneration()
      || consent !== currentStorageConsentRevision(owner) || !plans.accountPlansEnabled()
      || !accountJournalBackupReady()) return null
    return { owner, generation, consent, service, fingerprint: view.fingerprint }
  } catch { return null }
}

/** Subscribe first. Null never authorizes an account read or a fallback to device data. */
export function captureCoachAccess(): CoachAccess | null {
  const registry = issued
  const binding = ready()
  if (!binding || registry !== issued) return null
  pinned = { generation: binding.generation, consent: binding.consent }
  const access = Object.freeze({}) as CoachAccess
  registry.set(access, binding)
  return access
}

export function coachAccessCurrent(access: CoachAccess): boolean {
  const binding = issued.get(access)
  if (!binding) return false
  if (ready(binding) && issued.get(access) === binding) return true
  issued.delete(access)
  return false
}

/** Only for the current collection mutation's freshReview, never for display or a retry. */
export function captureCoachWrite(access: CoachAccess): (() => boolean) | null {
  if (!coachAccessCurrent(access)) return null
  const binding = issued.get(access)
  if (!binding) return null
  // The collection serializes writes. Never let two callbacks inherit one PENDING event.
  const review: WriteReview = { binding, phase: "captured" }
  writing = review
  return () => {
    if (writing !== review) return false
    if (!ready(binding, review.phase === "pending")) {
      if (writing === review) writing = null
      return false
    }
    if (writing !== review) return false
    if (review.phase === "captured") review.phase = "reviewed"
    return true
  }
}

function notify() {
  for (const listener of [...listeners]) listener()
}

function expire() {
  issued = new WeakMap()
  writing = null
}

function invalidate() {
  expire()
  notify()
}

function planChanged() {
  const review = writing
  // save() reviews before local persistence; flush() reviews again after PENDING.
  // An unreviewed outbox conflict, a second event or a changed base closes both.
  if (review?.phase === "reviewed") {
    review.phase = "pending"
    if (ready(review.binding, true) && writing === review) {
      issued = new WeakMap()
      notify()
      return
    }
  }
  invalidate()
}

function observe(): () => void {
  let active = true
  const offScope = onLocalJournalScopeChange(invalidate)
  const offQuarantine = subscribeAuthSessionQuarantine(invalidate)
  const offDeletion = onAccountDeletionBoundaryChange(owner => {
    if (owner === activeLocalAccount()) invalidate()
  })
  const storage = (event: StorageEvent) => {
    const owner = activeLocalAccount()
    if (owner && (event.key === "trainoracle.account.storage-withdrawal-pending." + owner
      || event.key === "trainoracle.storage-consent-revision.v1:" + owner)) {
      pinned = { generation: localJournalScopeGeneration(), consent: null }
      invalidate()
    }
  }
  // hydrate() emits READY just before it marks the full list confirmed.
  // Expire handles now, then let subscribers see the completed publication.
  let pending = false
  const journalChanged = () => {
    expire()
    if (pending) return
    pending = true
    queueMicrotask(() => { pending = false; if (active) notify() })
  }
  const events = [ACCOUNT_AUTH_STATE_EVENT, "offline", "online", "pagehide", "pageshow"]
  window.addEventListener("trainoracle:account-journals-changed", journalChanged)
  window.addEventListener("storage", storage)
  for (const event of events) window.addEventListener(event, invalidate)
  // The plan service transitively initializes storage listeners. Do not load
  // that graph at module import or start a second auth/hydration lifecycle.
  void import("./account-plan-service").then(runtime => {
    if (!active) return
    plans = runtime
    window.addEventListener(runtime.ACCOUNT_PLAN_EVENT, planChanged)
    invalidate()
  }, () => { if (active) invalidate() })
  return () => {
    active = false
    offScope()
    offQuarantine()
    offDeletion()
    window.removeEventListener("trainoracle:account-journals-changed", journalChanged)
    window.removeEventListener("storage", storage)
    for (const event of events) window.removeEventListener(event, invalidate)
    if (plans) window.removeEventListener(plans.ACCOUNT_PLAN_EVENT, planChanged)
    plans = null
    expire()
  }
}

export function subscribeCoachAccess(invalidate: () => void): () => void {
  if (typeof window === "undefined" || !accountFeatureEnabled()) return () => undefined
  const notify = () => invalidate()
  listeners.add(notify)
  stop ??= observe()
  return () => {
    if (!listeners.delete(notify) || listeners.size) return
    stop?.()
    stop = undefined
  }
}
