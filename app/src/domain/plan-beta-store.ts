import type {
  PlanContinuityInput,
  PlanProgressState,
} from "@impl/plan-generator/types"
import type { MethodHistoryEntry } from "@impl/prescription/method-recommendation"
import { summarizePlanMethodCoverage } from "./plan-method-coverage"
import { isReservedDay } from "./plan-schedule"
import { recordPlanProgress } from "@impl/plan-generator/generator"
import {
  parsePlanBetaState,
  planHistorySchema,
  planBetaStateV3Schema,
  planHistoryListSchema,
  planIntakeSchema,
  storedPlanIntakeSchema,
} from "./plan-beta-schema"
import {
  getPlanMutationLockManager,
  PLAN_BETA_MUTATION_LOCK_NAME,
} from "./plan-mutation-lock"
import {
  accountScopedStorageKey,
  accountScopedStorageKeyFor,
  localAccountScopeIsCurrent,
  localAccountScopeSnapshot,
} from "./account/local-account-scope"
import { localJournalScopeGeneration } from "./account/local-journal-ownership"
import {
  archivePlanOnServer,
  backupActivePlanToServer,
} from "./account/plan-cloud-backup"
import type {
  PlanBetaIntake,
  PlanBetaState,
  PlanBetaStateV2,
  PlanBetaStateV3,
  StoredPlanBetaIntake,
  StoredPlanHistory,
  StoredPlanProgress,
} from "./plan-beta-schema"
import {
  methodReferenceFromTemplate,
  recommendationHistoryFromStored,
  recommendationHistoryFromAdjusted,
} from "./plan-method-history"
import { readAdjustedOriginalPlans } from "./adjusted-plan-archive"
import { accountPlanService, accountPlansEnabled } from "./account/account-plan-service"
import { captureAccountPlanWrite } from "./account/account-plan-domain"
import { materializeAccountPlan } from "./account/account-plan-document-schema"
import { planHistorySnapshotContent } from "./plan-history-snapshot-content"
import { canonicalJsonFingerprint } from "@impl/plan-generator/candidate-identity"
import { readStoredAdjustedPlanState, RETAINED_ADJUSTED_PLAN_EVIDENCE } from "./adjusted-plan-storage-schema"
import type { RetainedAdjustedPlanEvidence } from "./adjusted-plan-selection"
import { readStoredAdjustedPlanStateV5, RETAINED_ADJUSTED_PLAN_EVIDENCE_V3 } from "./adjusted-plan-storage-v5"
import type { RetainedAdjustedPlanEvidenceV3 } from "./selected-adjusted-plan-v3"
import { readStoredMultiAdjustedPlanV6, RETAINED_MULTI_ADJUSTED_EVIDENCE_V3 } from "./adjusted-plan-storage-v6"
import type { RetainedMultiAdjustedEvidenceV3 } from "./selected-multi-adjusted-plan-v3"
export type {
  PlanBetaIntake,
  PlanBetaState,
  PlanBetaStateV2,
  PlanBetaStateV3,
  StoredPlanBetaIntake,
  StoredPlanHistory,
  StoredPlanProgress,
} from "./plan-beta-schema"
export type { StoredActivePlan } from "./plan-session-schema"

type RetainedMultiAdjustedEvidenceSourceV3 = readonly RetainedMultiAdjustedEvidenceV3[]
  | (() => readonly RetainedMultiAdjustedEvidenceV3[])

export const PLAN_BETA_STORAGE_KEY = "trainoracle.plan-beta.v1"
const HISTORY_KEY = "trainoracle.plan-beta.history.v1"
const PREVIOUS_INTAKE_KEY = "trainoracle.plan-beta.previous-intake.v1"

export function activePlanBetaStorageKey(): string {
  return accountScopedStorageKey(PLAN_BETA_STORAGE_KEY)
}

function isAdjustedStoredEnvelope(raw: string | null): boolean {
  if (raw === null) return false
  try { return [4, 5, 6].includes(JSON.parse(raw)?.version) } catch { return false }
}

export type PlanStorageResult =
  | { readonly ok: true }
  | {
      readonly ok: false
      readonly code: "PLAN_STORAGE_WRITE_FAILED"
      readonly rollbackComplete: boolean
    }

export type PlanBetaStateReadResult =
  | { readonly kind: "loaded"; readonly state: PlanBetaState }
  | (Omit<Extract<ReturnType<typeof readStoredAdjustedPlanState>, { kind: "loaded" }>, "kind"> & { readonly kind: "adjusted_loaded" })
  | (Omit<Extract<ReturnType<typeof readStoredAdjustedPlanStateV5>, { kind: "loaded" }>, "kind"> & { readonly kind: "adjusted_v3_loaded" })
  | (Omit<Extract<ReturnType<typeof readStoredMultiAdjustedPlanV6>, { kind: "loaded" }>, "kind"> & { readonly kind: "multi_adjusted_v3_loaded" })
  | { readonly kind: "missing" }
  | { readonly kind: "invalid" }
  | { readonly kind: "storage_error" }

export type PlanProgressStorageResult =
  | { readonly kind: "saved"; readonly state: PlanBetaStateV3 }
  | {
      readonly kind: "rejected"
      readonly code:
        | `ACCOUNT_PLAN_${string}`
        | "MUTATION_LOCK_UNAVAILABLE"
        | "STALE_BASE"
        | "INVALID_STORED_PLAN"
        | "PLAN_STORAGE_STATE_UNCERTAIN"
        | "INVALID_PROGRESS"
    }
  | {
      readonly kind: "failed"
      readonly code: "PLAN_STORAGE_WRITE_FAILED"
      readonly rollbackComplete: boolean
    }

export type PlanArchiveResult =
  | { readonly ok: true; readonly intake: StoredPlanBetaIntake }
  | {
      readonly ok: false
      readonly code: "PLAN_ARCHIVE_WRITE_FAILED"
      readonly rollbackComplete: boolean
    }

export type LockedPlanArchiveResult =
  | { readonly kind: "archived"; readonly intake: StoredPlanBetaIntake }
  | {
      readonly kind: "rejected"
      readonly code:
        | `ACCOUNT_PLAN_${string}`
        | "MUTATION_LOCK_UNAVAILABLE"
        | "STALE_BASE"
        | "INVALID_STORED_PLAN"
        | "PLAN_STORAGE_STATE_UNCERTAIN"
    }
  | {
      readonly kind: "failed"
      readonly code: "PLAN_ARCHIVE_WRITE_FAILED"
      readonly rollbackComplete: boolean
    }

export function loadPlanBetaState(): PlanBetaState | null {
  const parsed = loadVersionedPlanBetaState()
  return parsed
}

export function loadVersionedPlanBetaState(): PlanBetaState | null {
  const result = readPlanBetaStateFromStorage()
  return result.kind === "loaded" ? result.state : null
}

export function readPlanBetaStateFromStorage(
  retained: readonly RetainedAdjustedPlanEvidence[] = RETAINED_ADJUSTED_PLAN_EVIDENCE,
  retainedV3: readonly RetainedAdjustedPlanEvidenceV3[] = RETAINED_ADJUSTED_PLAN_EVIDENCE_V3,
  retainedMultiV3: RetainedMultiAdjustedEvidenceSourceV3 = RETAINED_MULTI_ADJUSTED_EVIDENCE_V3,
): PlanBetaStateReadResult {
  return readPlanBetaStateFromStorageInternal(retained, retainedV3, retainedMultiV3, true)
}

function readPlanBetaStateFromStorageInternal(
  retained: readonly RetainedAdjustedPlanEvidence[],
  retainedV3: readonly RetainedAdjustedPlanEvidenceV3[],
  retainedMultiV3: RetainedMultiAdjustedEvidenceSourceV3,
  allowScopeRetry: boolean,
): PlanBetaStateReadResult {
  const accountScope = localAccountScopeSnapshot(), accountGeneration = localJournalScopeGeneration()
  const scopeIsCurrent = () => localAccountScopeIsCurrent(accountScope)
    && localJournalScopeGeneration() === accountGeneration
  if (accountPlansEnabled()) {
    const view = accountPlanService()?.snapshot(), selected = view?.currentPlan
    if (!view || !view.document) return { kind: "storage_error" }
    if (!selected) return { kind: "missing" }
    if (selected.kind !== "read_only") return { kind: "invalid" }
    const state = selected.packet.state
    if (state.version === 3) return { kind: "loaded", state }
    if (state.version === 4) {
      const read = readStoredAdjustedPlanState(state, retained)
      return read.kind === "loaded" ? { ...read, kind: "adjusted_loaded" } : { kind: "invalid" }
    }
    if (state.version === 5) {
      const read = readStoredAdjustedPlanStateV5(state, retainedV3)
      return read.kind === "loaded" ? { ...read, kind: "adjusted_v3_loaded" } : { kind: "invalid" }
    }
    if (typeof retainedMultiV3 === "function") {
      let currentEvidence: readonly RetainedMultiAdjustedEvidenceV3[]
      try { currentEvidence = retainedMultiV3() }
      catch { return { kind: "invalid" } }
      if (!scopeIsCurrent()) return allowScopeRetry
        ? readPlanBetaStateFromStorageInternal(retained, retainedV3, retainedMultiV3, false)
        : { kind: "storage_error" }
      return readPlanBetaStateFromStorageInternal(retained, retainedV3, currentEvidence, false)
    }
    const read = readStoredMultiAdjustedPlanV6(state, retainedMultiV3)
    return read.kind === "loaded" ? { ...read, kind: "multi_adjusted_v3_loaded" } : { kind: "invalid" }
  }
  if (typeof retainedMultiV3 !== "function") {
    return readPlanBetaStateForAccount(accountScope, retained, retainedV3, retainedMultiV3)
  }
  let currentEvidence: readonly RetainedMultiAdjustedEvidenceV3[] | undefined
  const read = readPlanBetaStateForAccount(accountScope, retained, retainedV3, () => {
    currentEvidence = retainedMultiV3()
    return currentEvidence
  })
  return currentEvidence !== undefined && !scopeIsCurrent()
    ? allowScopeRetry
      ? readPlanBetaStateFromStorageInternal(retained, retainedV3, retainedMultiV3, false)
      : { kind: "storage_error" }
    : read
}

export function readPlanBetaStateForAccount(
  accountScope: string | null,
  retained: readonly RetainedAdjustedPlanEvidence[] = RETAINED_ADJUSTED_PLAN_EVIDENCE,
  retainedV3: readonly RetainedAdjustedPlanEvidenceV3[] = RETAINED_ADJUSTED_PLAN_EVIDENCE_V3,
  retainedMultiV3: RetainedMultiAdjustedEvidenceSourceV3 = RETAINED_MULTI_ADJUSTED_EVIDENCE_V3,
): PlanBetaStateReadResult {
  if (typeof window === "undefined") return { kind: "storage_error" }
  const storageKey = accountScopedStorageKeyFor(PLAN_BETA_STORAGE_KEY, accountScope)
  let raw: string | null
  try {
    raw = window.localStorage.getItem(storageKey)
  } catch {
    return { kind: "storage_error" }
  }
  if (raw === null) return { kind: "missing" }

  try {
    const json: unknown = JSON.parse(raw)
    if (json !== null && typeof json === "object" && "version" in json && json.version === 6) {
      if (typeof retainedMultiV3 === "function") {
        const currentEvidence = retainedMultiV3()
        return readPlanBetaStateForAccount(accountScope, retained, retainedV3, currentEvidence)
      }
      const adjusted = readStoredMultiAdjustedPlanV6(json, retainedMultiV3)
      return adjusted.kind === "loaded" ? { ...adjusted, kind: "multi_adjusted_v3_loaded" } : { kind: "invalid" }
    }
    if (json !== null && typeof json === "object" && "version" in json && json.version === 5) {
      const adjusted = readStoredAdjustedPlanStateV5(json, retainedV3)
      return adjusted.kind === "loaded" ? { ...adjusted, kind: "adjusted_v3_loaded" } : { kind: "invalid" }
    }
    if (json !== null && typeof json === "object" && "version" in json && json.version === 4) {
      const adjusted = readStoredAdjustedPlanState(json, retained)
      return adjusted.kind === "loaded" ? { ...adjusted, kind: "adjusted_loaded" } : { kind: "invalid" }
    }
    const state = parsePlanBetaState(json)
    return state === null ? { kind: "invalid" } : { kind: "loaded", state }
  } catch {
    return { kind: "invalid" }
  }
}

export function savePlanBetaState(
  state: unknown,
): PlanStorageResult {
  if (accountPlansEnabled()) return { ok: false, code: "PLAN_STORAGE_WRITE_FAILED", rollbackComplete: true }
  if (typeof window === "undefined") {
    return { ok: false, code: "PLAN_STORAGE_WRITE_FAILED", rollbackComplete: false }
  }
  const parsed = planBetaStateV3Schema.safeParse(state)
  if (!parsed.success) {
    return { ok: false, code: "PLAN_STORAGE_WRITE_FAILED", rollbackComplete: true }
  }

  let previous: string | null = null
  let previousCaptured = false
  const storageKey = activePlanBetaStorageKey()
  try {
    previous = window.localStorage.getItem(storageKey)
    previousCaptured = true
    // A stale legacy caller must not overwrite a newer adjusted-plan envelope.
    if (isAdjustedStoredEnvelope(previous)) {
      return { ok: false, code: "PLAN_STORAGE_WRITE_FAILED", rollbackComplete: true }
    }
    const serialized = JSON.stringify(parsed.data)
    window.localStorage.setItem(storageKey, serialized)
    if (window.localStorage.getItem(storageKey) !== serialized) {
      const rollbackComplete = restoreStorageValue(
        window.localStorage,
        storageKey,
        previous,
      )
      return { ok: false, code: "PLAN_STORAGE_WRITE_FAILED", rollbackComplete }
    }

    return { ok: true }
  } catch {
    const rollbackComplete = previousCaptured
      && restoreStorageValue(window.localStorage, storageKey, previous)
    return { ok: false, code: "PLAN_STORAGE_WRITE_FAILED", rollbackComplete }
  }
}

/** A delayed cloud response may fill an empty slot, but cannot replace local work. */
export async function restorePlanBetaStateIfMissing(
  state: unknown,
  requestIsCurrent: () => boolean,
): Promise<
  | { readonly kind: "restored"; readonly state: PlanBetaStateV3 }
  | { readonly kind: "preserved" }
  | { readonly kind: "failed"; readonly rollbackComplete: boolean }
> {
  const scope = localAccountScopeSnapshot(), generation = localJournalScopeGeneration()
  const storageKey = activePlanBetaStorageKey()
  const current = () => requestIsCurrent() && localAccountScopeIsCurrent(scope)
    && localJournalScopeGeneration() === generation && !accountPlansEnabled()
    && activePlanBetaStorageKey() === storageKey
  const parsed = planBetaStateV3Schema.safeParse(state)
  if (!parsed.success) return { kind: "failed", rollbackComplete: true }
  const locks = getPlanMutationLockManager()
  if (!locks) return { kind: "failed", rollbackComplete: true }
  const serialized = JSON.stringify(parsed.data)
  try {
    return await locks.request(PLAN_BETA_MUTATION_LOCK_NAME, { mode: "exclusive", ifAvailable: true }, lock => {
      if (!lock) return { kind: "failed", rollbackComplete: true } as const
      if (!current()) return { kind: "preserved" } as const
      let writeAttempted = false
      try {
        const storage = window.localStorage
        if (storage.getItem(storageKey) !== null || !current()) return { kind: "preserved" } as const
        writeAttempted = true
        storage.setItem(storageKey, serialized)
        if (storage.getItem(storageKey) !== serialized || !current()) throw Error("Restore readback failed")
        return { kind: "restored", state: parsed.data } as const
      } catch {
        let rollbackComplete = !writeAttempted
        if (writeAttempted) {
          try {
            const storage = window.localStorage, raw = storage.getItem(storageKey)
            if (raw === serialized) storage.removeItem(storageKey)
            rollbackComplete = storage.getItem(storageKey) === null
          } catch { rollbackComplete = false }
        }
        return { kind: "failed", rollbackComplete } as const
      }
    })
  } catch { return { kind: "failed", rollbackComplete: true } }
}

/** Called only inside the plan mutation lock after fresh selection checks. */
export function commitNextPlanBetaStateInsideLock(
  predecessor: PlanBetaStateV3,
  successor: PlanBetaStateV3,
  adaptationContext: unknown | null,
): PlanStorageResult {
  if (accountPlansEnabled() || typeof window === "undefined") {
    return { ok: false, code: "PLAN_STORAGE_WRITE_FAILED", rollbackComplete: true }
  }
  const keys = {
    active: activePlanBetaStorageKey(), history: accountScopedStorageKey(HISTORY_KEY),
    intake: accountScopedStorageKey(PREVIOUS_INTAKE_KEY),
    context: accountScopedStorageKey("trainoracle.plan-adaptation-context.v1"),
    pending: accountScopedStorageKey("trainoracle.plan-beta.adaptation.v1"),
  }
  const changes = [
    { storage: window.localStorage, key: keys.history },
    { storage: window.sessionStorage, key: keys.intake },
    { storage: window.localStorage, key: keys.context },
    { storage: window.localStorage, key: keys.active },
    { storage: window.localStorage, key: keys.pending },
  ]
  let snapshots: Array<{ storage: Storage; key: string; value: string | null }> | null = null
  try {
    snapshots = changes.map(change => ({ ...change, value: change.storage.getItem(change.key) }))
    const current = planBetaStateV3Schema.parse(JSON.parse(snapshots[3]!.value ?? "null"))
    if (canonicalJsonFingerprint("next-plan-predecessor", current) !== canonicalJsonFingerprint("next-plan-predecessor", predecessor)) {
      return { ok: false, code: "PLAN_STORAGE_WRITE_FAILED", rollbackComplete: true }
    }
    const next = planBetaStateV3Schema.parse(successor)
    const history = planHistoryListSchema.parse(JSON.parse(snapshots[0]!.value ?? "[]"))
    const archived = planHistorySchema.parse(planHistorySnapshotContent(current, next.generatedAt, "MANUAL"))
    const values = [JSON.stringify(planHistoryListSchema.parse([archived, ...history].slice(0, 18))),
      JSON.stringify(current.intake), adaptationContext === null ? null : JSON.stringify(adaptationContext),
      JSON.stringify(next), null]
    for (const [i, change] of changes.entries()) {
      const value = values[i]!
      if (value === null) change.storage.removeItem(change.key)
      else change.storage.setItem(change.key, value)
      if (change.storage.getItem(change.key) !== value) throw Error("Next plan write not confirmed")
    }
    return { ok: true }
  } catch {
    const rollbackComplete = snapshots !== null && snapshots.map(snapshot =>
      restoreStorageValue(snapshot.storage, snapshot.key, snapshot.value)).every(Boolean)
    return { ok: false, code: "PLAN_STORAGE_WRITE_FAILED", rollbackComplete }
  }
}

export async function savePlanProgressWithLock(
  expectedCandidateId: string,
  progress: StoredPlanProgress,
  evidenceStillCurrent?: () => boolean,
): Promise<PlanProgressStorageResult> {
  const accountWrite = captureAccountPlanWrite(activePlanBetaStorageKey())
  const accountScope = localAccountScopeSnapshot()
  const generation = localJournalScopeGeneration()
  const scopeIsCurrent = () => localAccountScopeIsCurrent(accountScope) && localJournalScopeGeneration() === generation
  const locks = getPlanMutationLockManager()
  if (locks === null) return { kind: "rejected", code: "MUTATION_LOCK_UNAVAILABLE" }

  try {
    const result = await locks.request(
      PLAN_BETA_MUTATION_LOCK_NAME,
      { mode: "exclusive", ifAvailable: true },
      async (lock) => {
        if (lock === null) return { kind: "rejected", code: "MUTATION_LOCK_UNAVAILABLE" } as const
        if (!scopeIsCurrent()) {
          return { kind: "rejected", code: "PLAN_STORAGE_STATE_UNCERTAIN" } as const
        }
        const currentRead = readPlanBetaStateFromStorage()
        if (currentRead.kind === "storage_error") {
          return { kind: "rejected", code: "PLAN_STORAGE_STATE_UNCERTAIN" } as const
        }
        if (currentRead.kind === "invalid") {
          return { kind: "rejected", code: "INVALID_STORED_PLAN" } as const
        }
        if (currentRead.kind === "missing") {
          return { kind: "rejected", code: "STALE_BASE" } as const
        }
        const current = currentRead.state
        if (evidenceStillCurrent && !evidenceStillCurrent()) return { kind: "rejected", code: "STALE_BASE" } as const
        if (current.version !== 3 || current.activePlan.candidateId !== expectedCandidateId) {
          return { kind: "rejected", code: "STALE_BASE" } as const
        }
        if (isReservedDay(current.intake.personalSchedule, progress.sessionDay)) {
          return { kind: "rejected", code: "INVALID_PROGRESS" } as const
        }
        const recorded = recordPlanProgress({
          kind: "PLAN_BETA_PROGRESS_REQUEST",
          activePlan: current.activePlan,
          sessionDay: progress.sessionDay,
          sessionSlot: progress.sessionSlot,
          state: progress.state,
        })
        if (recorded.kind !== "recorded") {
          return { kind: "rejected", code: "INVALID_PROGRESS" } as const
        }
        const next = updateStoredProgress(current, progress)
        if (!scopeIsCurrent()) return { kind: "rejected", code: "PLAN_STORAGE_STATE_UNCERTAIN" } as const
        if (accountWrite) {
          const context = accountWrite.packet?.evidence === null ? accountWrite.packet.context : undefined
          const code = await accountWrite.save(next, [], evidenceStillCurrent, context)
          if (!scopeIsCurrent()) return { kind: "rejected", code: "PLAN_STORAGE_STATE_UNCERTAIN" } as const
          return code ? { kind: "rejected", code } as const : { kind: "saved", state: next } as const
        }
        const saved = savePlanBetaState(next)
        if (saved.ok) void backupActivePlanToServer(next)
        return saved.ok
          ? { kind: "saved", state: next } as const
          : {
              kind: "failed",
              code: saved.code,
              rollbackComplete: saved.rollbackComplete,
            } as const
      },
    )
    return scopeIsCurrent() ? result : { kind: "rejected", code: "PLAN_STORAGE_STATE_UNCERTAIN" }
  } catch {
    return { kind: "rejected", code: "MUTATION_LOCK_UNAVAILABLE" }
  }
}

export function updateStoredProgress(
  state: PlanBetaStateV3,
  progress: StoredPlanProgress,
): PlanBetaStateV3
export function updateStoredProgress(
  state: PlanBetaState,
  progress: StoredPlanProgress,
): PlanBetaState
export function updateStoredProgress(
  state: PlanBetaState,
  progress: StoredPlanProgress,
): PlanBetaState {
  const withoutSession = state.progress.filter(
    (item) => (
      item.sessionDay !== progress.sessionDay
      || item.sessionSlot !== progress.sessionSlot
    ),
  )
  return {
    ...state,
    progress: [...withoutSession, progress].sort((left, right) => (
      left.sessionDay - right.sessionDay
      || left.sessionSlot.localeCompare(right.sessionSlot)
    )),
  }
}

export function archiveAndClearActivePlan(state: PlanBetaState): PlanArchiveResult {
  if (accountPlansEnabled()) return { ok: false, code: "PLAN_ARCHIVE_WRITE_FAILED", rollbackComplete: true }
  if (typeof window === "undefined") {
    return {
      ok: false,
      code: "PLAN_ARCHIVE_WRITE_FAILED",
      rollbackComplete: false,
    }
  }
  if (state.version !== 3) {
    return {
      ok: false,
      code: "PLAN_ARCHIVE_WRITE_FAILED",
      rollbackComplete: true,
    }
  }

  let oldHistory: string | null = null
  let oldIntake: string | null = null
  let oldActive: string | null = null
  let snapshotsCaptured = false
  const historyKey = accountScopedStorageKey(HISTORY_KEY)
  const previousIntakeKey = accountScopedStorageKey(PREVIOUS_INTAKE_KEY)
  const activeKey = activePlanBetaStorageKey()

  try {
    oldHistory = window.localStorage.getItem(historyKey)
    oldIntake = window.sessionStorage.getItem(previousIntakeKey)
    oldActive = window.localStorage.getItem(activeKey)
    if (isAdjustedStoredEnvelope(oldActive)) {
      return { ok: false, code: "PLAN_ARCHIVE_WRITE_FAILED", rollbackComplete: true }
    }
    snapshotsCaptured = true
    const previous = readPlanHistory()
    if (previous === null) throw new Error("Plan history is unavailable")
    const history = planHistorySchema.parse(planHistorySnapshotContent(state, new Date().toISOString(), "MANUAL"))
    const stagedHistory = JSON.stringify(planHistoryListSchema.parse([history, ...previous].slice(0, 18)))
    const stagedIntake = JSON.stringify(state.intake)
    window.localStorage.setItem(historyKey, stagedHistory)
    if (window.localStorage.getItem(historyKey) !== stagedHistory) {
      throw new Error("Plan history was not persisted")
    }
    window.sessionStorage.setItem(previousIntakeKey, stagedIntake)
    if (window.sessionStorage.getItem(previousIntakeKey) !== stagedIntake) {
      throw new Error("Previous intake was not persisted")
    }
    window.localStorage.removeItem(activeKey)
    if (window.localStorage.getItem(activeKey) !== null) {
      throw new Error("Active plan was not cleared")
    }
    void archivePlanOnServer(state.activePlan.candidateId)
    return { ok: true, intake: state.intake }
  } catch {
    const rollbackComplete = snapshotsCaptured && [
      restoreStorageValue(window.localStorage, historyKey, oldHistory),
      restoreStorageValue(window.sessionStorage, previousIntakeKey, oldIntake),
      restoreStorageValue(window.localStorage, activeKey, oldActive),
    ].every(Boolean)
    return { ok: false, code: "PLAN_ARCHIVE_WRITE_FAILED", rollbackComplete }
  }
}

export async function archiveAndClearActivePlanWithLock(
  expectedCandidateId: string,
): Promise<LockedPlanArchiveResult> {
  const accountWrite = captureAccountPlanWrite(activePlanBetaStorageKey())
  const accountScope = localAccountScopeSnapshot()
  const generation = localJournalScopeGeneration()
  const scopeIsCurrent = () => localAccountScopeIsCurrent(accountScope) && localJournalScopeGeneration() === generation
  const locks = getPlanMutationLockManager()
  if (locks === null) return { kind: "rejected", code: "MUTATION_LOCK_UNAVAILABLE" }

  try {
    const result = await locks.request(
      PLAN_BETA_MUTATION_LOCK_NAME,
      { mode: "exclusive", ifAvailable: true },
      async (lock) => {
        if (lock === null) {
          return { kind: "rejected", code: "MUTATION_LOCK_UNAVAILABLE" } as const
        }
        if (!scopeIsCurrent()) {
          return { kind: "rejected", code: "PLAN_STORAGE_STATE_UNCERTAIN" } as const
        }
        const currentRead = readPlanBetaStateFromStorage()
        if (currentRead.kind === "storage_error") {
          return { kind: "rejected", code: "PLAN_STORAGE_STATE_UNCERTAIN" } as const
        }
        if (currentRead.kind === "invalid") {
          return { kind: "rejected", code: "INVALID_STORED_PLAN" } as const
        }
        if (currentRead.kind === "missing") {
          return { kind: "rejected", code: "STALE_BASE" } as const
        }
        const current = currentRead.state
        if (current.version !== 3 || current.activePlan.candidateId !== expectedCandidateId) {
          return { kind: "rejected", code: "STALE_BASE" } as const
        }
        if (accountWrite) {
          const code = await accountWrite.archive()
          if (!scopeIsCurrent()) return { kind: "rejected", code: "PLAN_STORAGE_STATE_UNCERTAIN" } as const
          return code ? { kind: "rejected", code } as const : { kind: "archived", intake: current.intake } as const
        }
        const archived = archiveAndClearActivePlan(current)
        return archived.ok
          ? { kind: "archived", intake: archived.intake } as const
          : {
              kind: "failed",
              code: archived.code,
              rollbackComplete: archived.rollbackComplete,
            } as const
      },
    )
    return scopeIsCurrent() ? result : { kind: "rejected", code: "PLAN_STORAGE_STATE_UNCERTAIN" }
  } catch {
    return { kind: "rejected", code: "MUTATION_LOCK_UNAVAILABLE" }
  }
}

export function loadPreviousIntake(): StoredPlanBetaIntake | null {
  if (accountPlansEnabled()) {
    const view = accountPlanService()?.snapshot()
    if (!view?.confirmedDocument || ("historyLoaded" in view && !view.historyLoaded)) return null
    const entries = view.confirmedDocument.data.plans
    const last = entries.filter(p => p.archivedAt !== null).sort((a, b) => b.archivedAt!.localeCompare(a.archivedAt!))[0]
    return last ? last.snapshot.state.version === 2 || last.snapshot.state.version === 3
      ? last.snapshot.state.intake
      : last.snapshot.state.selection.intake : null
  }
  if (typeof window === "undefined") return null
  try {
    const raw = window.sessionStorage.getItem(accountScopedStorageKey(PREVIOUS_INTAKE_KEY))
    if (raw === null) return null
    const json: unknown = JSON.parse(raw)
    const current = planIntakeSchema.safeParse(json)
    if (current.success) return current.data
    const legacy = storedPlanIntakeSchema.safeParse(json)
    return legacy.success ? legacy.data : null
  } catch {
    return null
  }
}

export function loadPreviousContinuity(predecessor?: PlanBetaStateV3): PlanContinuityInput | undefined {
  if (predecessor !== undefined) return continuityFromProgress(predecessor.activePlan.candidateKind, predecessor.progress)
  const latest = loadPlanHistory().find(row => !("archiveReason" in row) || row.archiveReason !== "REPLAN")
  if (latest === undefined) return undefined
  return continuityFromProgress(latest.candidateKind, latest.progress)
}

function continuityFromProgress(candidateKind: PlanContinuityInput["previousCandidateKind"], progress: readonly StoredPlanProgress[]): PlanContinuityInput {
  const states: readonly PlanProgressState[] = [
    "COMPLETED",
    "RESTED",
    "SKIPPED",
    "PAIN_CHECKIN",
  ]
  return {
    previousCandidateKind: candidateKind,
    progressStateCounts: states.map((state) => ({
      state,
      count: progress.filter((item) => item.state === state).length,
    })),
  }
}

export function loadPlanMethodHistory(eventDistanceM?: number): readonly MethodHistoryEntry[] {
  return loadPlanMethodHistorySnapshot(eventDistanceM).history
}

/** A stopped plan reserves no future dates. Keep its end separate from the immutable snapshot. */
/** Build the dated windows and the evidence summary from the same scoped read.
 * Old summaries do not contain a workout and must still count as missing. */
export function readArchivedTrainingHistory() {
  const rows = readPlanHistory()
  if (rows === null) return { windows: null, originals: { kind: "unavailable" as const } }
  const windows = rows.flatMap(row => "originalPlan" in row ? [{ plan: row.originalPlan, archivedAt: row.archivedAt }] : [])
  const originals = {
    kind: "loaded" as const,
    retainedPlans: rows.length,
    missingOriginals: rows.length - windows.length,
    plans: windows.map(w => w.plan),
  }
  return { windows, originals }
}

export function readArchivedPlanWindows() {
  return readArchivedTrainingHistory().windows
}

/** Scoped, read-only originals. Legacy summaries cannot reconstruct prescriptions. */
export function readArchivedOriginalPlans() {
  return readArchivedTrainingHistory().originals
}

/** Earlier plans, the most recently put away first. Null when the history cannot be read. */
export function earlierOriginalPlans() {
  const rows = readPlanHistory()
  return rows && [...rows].sort((a, b) => Date.parse(b.archivedAt) - Date.parse(a.archivedAt))
    .flatMap(row => "originalPlan" in row ? [row.originalPlan] : [])
}

/** A replaced snapshot, a legacy summary or an ambiguous last archive isn't a completed plan. */
export function latestArchivedTrainingPlan() {
  const rows = readPlanHistory()
  if (!rows?.length) return null
  const ordered = [...rows].sort((a, b) => Date.parse(b.archivedAt) - Date.parse(a.archivedAt))
  const last = ordered[0]!
  return "originalPlan" in last && last.archiveReason !== "REPLAN"
    && (!ordered[1] || Date.parse(last.archivedAt) !== Date.parse(ordered[1].archivedAt)) ? last.originalPlan : null
}

export function loadPlanMethodHistorySnapshot(eventDistanceM?: number,
  retained: readonly RetainedAdjustedPlanEvidence[] = RETAINED_ADJUSTED_PLAN_EVIDENCE,
) {
  const loaded = readPlanHistory()
  const rows = (loaded ?? []).filter(row => !("archiveReason" in row) || row.archiveReason !== "REPLAN")
  const history = Object.freeze(rows.flatMap(history => {
    if (eventDistanceM !== undefined && "eventDistanceM" in history && history.eventDistanceM !== eventDistanceM) return []
    if ("methodHistory" in history) return recommendationHistoryFromStored(history.methodHistory)
    if ("selectedDetailedTemplateRef" in history && history.selectedDetailedTemplateRef !== null) {
      return [Object.freeze({
        selected: methodReferenceFromTemplate(history.selectedDetailedTemplateRef),
        performed: Object.freeze({ status: "MISSING" as const }),
      })]
    }
    return []
  }))
  const archive = readAdjustedOriginalPlans(retained)
  const active = archive.kind === "loaded" && archive.entries.length > 0 ? readPlanBetaStateFromStorage(retained) : null
  const unreadableActive = active?.kind === "invalid" || active?.kind === "storage_error"
  const activeId = active?.kind === "adjusted_loaded" ? active.state.selection.activePlan.candidateId
    : active?.kind === "loaded" ? active.state.activePlan.candidateId : null
  // Retaining an active original is not yet a completed past frame. Do not count
  // its older progress snapshot, or a duplicate legacy row, as another exposure.
  const legacyIds = new Set(rows.map(row => row.candidateId))
  const adjusted = archive.kind === "loaded" && !unreadableActive
    ? archive.entries.filter(row => row.state.selection.activePlan.candidateId !== activeId
      && !legacyIds.has(row.state.selection.activePlan.candidateId)) : []
  const matching = adjusted.filter(row => eventDistanceM === undefined
    || row.state.selection.activePlan.eventDistanceM === eventDistanceM)
  const adjustedHistory = matching.flatMap(row => recommendationHistoryFromAdjusted(row.state))
  const baseCoverage = summarizePlanMethodCoverage(rows, eventDistanceM)
  const dates = [baseCoverage.earliestArchive, baseCoverage.latestArchive,
    ...matching.map(row => row.archivedAt)].filter((date): date is string => date !== null).sort()
  const coverage = loaded === null || archive.kind !== "loaded" || unreadableActive ? null : Object.freeze({
    ...baseCoverage, retainedPlans: baseCoverage.retainedPlans + adjusted.length,
    matchingPlans: baseCoverage.matchingPlans + matching.length,
    missingOutcomes: baseCoverage.missingOutcomes + matching.reduce((count, row) => count
      + row.state.selection.activePlan.sessions.filter(session =>
        (session.prescription.kind === "PACE_TARGET" || session.prescription.kind === "ADJUSTED_METHOD")
        && !row.state.progress.some(item => item.sessionDay === session.day && item.sessionSlot === session.slot)).length, 0),
    unmappedReferences: baseCoverage.unmappedReferences + matching.reduce((count, row) => count
      + row.state.selection.activePlan.sessions.filter(session => session.prescription.kind === "PACE_TARGET"
        && methodReferenceFromTemplate({ templateId: session.prescription.templateId,
          version: session.prescription.templateVersion, fingerprint: session.prescription.templateContentFingerprint }) === null).length, 0),
    earliestArchive: dates[0] ?? null, latestArchive: dates.at(-1) ?? null,
  })
  return Object.freeze({ history: Object.freeze([...history, ...adjustedHistory]), coverage })
}

function loadPlanHistory(): readonly StoredPlanHistory[] {
  return readPlanHistory() ?? []
}

function readPlanHistory(): readonly StoredPlanHistory[] | null {
  if (accountPlansEnabled()) {
    const view = accountPlanService()?.snapshot(), document = view?.confirmedDocument
    if (!document || ("historyLoaded" in view && !view.historyLoaded)) return null
    return document.data.plans.flatMap(entry => {
      const packet = materializeAccountPlan(entry)
      const replanned = document.data.plans.some(next => next.snapshot.state.version === 3
        && next.snapshot.state.executionReplan?.baseCandidateId === (packet.state.version === 3 ? packet.state.activePlan.candidateId : null))
      return entry.archivedAt && packet.state.version === 3
        ? [planHistorySchema.parse(planHistorySnapshotContent(packet.state, entry.archivedAt, replanned ? "REPLAN" : "MANUAL"))] : []
    })
  }
  if (typeof window === "undefined") return null
  try {
    const raw = window.localStorage.getItem(accountScopedStorageKey(HISTORY_KEY))
    if (raw === null) return []
    const json: unknown = JSON.parse(raw)
    const parsed = planHistoryListSchema.safeParse(json)
    return parsed.success ? parsed.data : null
  } catch {
    return null
  }
}

function restoreStorageValue(
  storage: Storage,
  key: string,
  value: string | null,
): boolean {
  try {
    if (value === null) storage.removeItem(key)
    else storage.setItem(key, value)
    return storage.getItem(key) === value
  } catch {
    return false
  }
}
