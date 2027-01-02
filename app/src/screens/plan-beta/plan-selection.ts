import { archivedFocusReview, captureCycleWrite, evaluatePlanSafety, recentLongRuns, selectPlanForActivation } from "../../domain/plan-beta-flow"
import { isLongerRunId, longRunId } from "@impl/prescription/catalog-longer-runs"
import { longRunLengths, longRunStopFor, type LongRunHistory } from "../../domain/long-run-history"
import { captureCoachScope, coachScopeCurrent } from "../../domain/coach-scope"
import { captureAccountPlanWrite } from "../../domain/account/account-plan-domain"
import { contextSchema } from "../../domain/plan-adaptation-context-schema"
import type { PlanAthleteEvidence } from "../../domain/plan-beta-flow"
import {
  activePlanBetaStorageKey,
  readPlanBetaStateFromStorage,
  savePlanBetaState,
  commitNextPlanBetaStateInsideLock,
  readArchivedOriginalPlans,
} from "../../domain/plan-beta-store"
import type {
  PlanBetaIntake,
  PlanBetaState,
  PlanBetaStateV3,
} from "../../domain/plan-beta-store"
import type { PlanGenerationSuccess } from "@impl/plan-generator/types"
import type { SafetyGateDecision } from "@impl/safety-gate/gate"
import { canonicalJsonFingerprint } from "@impl/plan-generator/candidate-identity"
import { hasCanonicalJsonTree, sameStoredContent } from "../../domain/plan-beta-schema"
import { planBetaStateV3Schema } from "../../domain/plan-beta-schema"
import { advancePeriodizationContext } from "../../domain/periodization-lineage"
import { isPlanFrameCompletionEligible } from "../../domain/plan-successor-activation"
import { todayISO } from "../../domain/journal-store"
import { planAnchorsStillCurrent } from "../../domain/plan-anchor-reconfirmation"
import { catalogCycleDraftSourceStillCurrent, recoveryProblem, type CatalogCycleDraftContext } from "../../domain/catalog-cycle-draft"
import { isValidIsoDate } from "../../domain/dates"
import { mainDraftStillMatches, snapshotPlanMainDraft } from "../../domain/plan-main-draft"
import { loadPlanAdaptationContext } from "../../domain/plan-adaptation-ui-context"
import { readMatchingPendingSuccessor } from "../../domain/plan-adaptation-store"
import {
  adaptationScopeForCandidate,
  savePlanAdaptationContext,
} from "../../domain/plan-adaptation-ui"
import {
  getPlanMutationLockManager,
  PLAN_BETA_MUTATION_LOCK_NAME,
} from "../../domain/plan-mutation-lock"
import {
  localAccountScopeIsCurrent,
  localAccountScopeSnapshot,
} from "../../domain/account/local-account-scope"
import { localJournalScopeGeneration } from "../../domain/account/local-journal-ownership"

export type CandidateSelection = {
  readonly candidateId: string
  readonly startDate: string
  /** Key of the recovery question the athlete answered with "recovered". Never stored with the plan. */
  readonly recoveryConfirmed?: string
}

export type CandidateSaveResult =
  | { readonly kind: "saved"; readonly state: PlanBetaState }
  | { readonly kind: "rejected"; readonly code: string }

export async function saveSelectedPlanCandidate(
  selection: CandidateSelection,
  generated: PlanGenerationSuccess,
  gate: SafetyGateDecision,
  intake: PlanBetaIntake | null,
  athleteEvidence: PlanAthleteEvidence,
  isCurrentDraft: () => boolean = () => true,
  predecessor: PlanBetaStateV3 | null = null,
  cycleDraft: CatalogCycleDraftContext | null = null,
  reviewedRun?: LongRunHistory,
): Promise<CandidateSaveResult> {
  if (!isCurrentDraft()) return { kind: "rejected", code: "STALE_CANDIDATE_SELECTION" }
  const coach = predecessor === null ? undefined : captureCoachScope()
  if (coach === null) return { kind: "rejected", code: "COACH_ACCESS_REQUIRED" }
  if (intake === null || !isValidIsoDate(selection.startDate)) {
    return { kind: "rejected", code: "MINIMUM_PROFILE_INCOMPLETE" }
  }
  const draftSnapshot = snapshotPlanMainDraft(generated, intake, selection.startDate)
  if (draftSnapshot === null) return { kind: "rejected", code: "STALE_CANDIDATE_SELECTION" }
  const requestFingerprint = () => {
    const request = { selection, intake, athleteEvidence, gate, predecessor, cycleDraft }
    return hasCanonicalJsonTree(request) ? canonicalJsonFingerprint("plan-save-request-v1", request) : null
  }
  const originalRequest = requestFingerprint()
  if (originalRequest === null) return { kind: "rejected", code: "STALE_CANDIDATE_SELECTION" }
  const selected = selectPlanForActivation(selection.candidateId, generated, gate, {
    ...intake,
    startDate: selection.startDate,
  }, athleteEvidence)
  if (selected.kind !== "selected") {
    return { kind: "rejected", code: selected.code }
  }
  const canonicalCandidate = generated.candidates.find(
    (candidate) => candidate.candidateId === selected.state.activePlan.candidateId,
  )
  if (canonicalCandidate === undefined) {
    return { kind: "rejected", code: "CANDIDATE_NOT_FOUND" }
  }
  // New writes must match the reviewed distance as well as the time. A retry
  // of an already committed request must not change the original prescription.
  const reviewedRuns = canonicalCandidate.sessions.flatMap(({ prescription: p }) =>
    p.kind === "RPE_TIME_RANGE" && p.catalogWorkout &&
      (isLongerRunId(p.catalogWorkout.catalogId) || p.catalogWorkout.inputs.longRunStop)
      ? [p.catalogWorkout] : [])
  const longRunStillSupported = () => {
    if (!reviewedRuns.length) return true
    const fresh = recentLongRuns(selection.startDate)
    if (!fresh || reviewedRun && (fresh.longest.km !== reviewedRun.longest.km ||
      fresh.longest.minutes !== reviewedRun.longest.minutes)) return false
    const stop = longRunStopFor(intake.eventDistanceM, fresh, predecessor)
    if (predecessor && (fresh.pain || fresh.lastOutcome && fresh.lastOutcome !== "FINISHED")) return false
    const permitted = longRunLengths(intake.eventDistanceM, fresh).map(longRunId)
    return !!stop && reviewedRuns.every(run => permitted.includes(run.catalogId)
      && run.inputs.longRunStop?.maximumMeters === stop.maximumMeters)
  }
  const adaptationScope = adaptationScopeForCandidate(canonicalCandidate)
  const accountScope = localAccountScopeSnapshot()
  const scopeGeneration = localJournalScopeGeneration()
  const scopeIsCurrent = () => localAccountScopeIsCurrent(accountScope)
    && localJournalScopeGeneration() === scopeGeneration
  const accountWrite = captureAccountPlanWrite(activePlanBetaStorageKey())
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
        if (!isCurrentDraft() || requestFingerprint() !== originalRequest
            || !mainDraftStillMatches(draftSnapshot, generated, intake, selection.startDate)) {
          return { kind: "rejected", code: "STALE_CANDIDATE_SELECTION" } as const
        }
        if (!scopeIsCurrent() || (coach && !coachScopeCurrent(coach))) {
          return { kind: "rejected", code: "PLAN_STORAGE_STATE_UNCERTAIN" } as const
        }
        if (typeof window === "undefined") {
          return { kind: "rejected", code: "PLAN_STORAGE_WRITE_FAILED" } as const
        }

        const previousRead = readPlanBetaStateFromStorage()
        if (!["missing", "loaded", "storage_error", "invalid"].includes(previousRead.kind)) return { kind: "rejected", code: "STALE_BASE" } as const
        if (previousRead.kind === "storage_error") {
          return { kind: "rejected", code: "PLAN_STORAGE_STATE_UNCERTAIN" } as const
        }
        if (previousRead.kind === "invalid") {
          return { kind: "rejected", code: "INVALID_STORED_PLAN" } as const
        }
        const previousActive = null

        // The preview gate and template authority may be stale after waiting for a lock.
        const safety = evaluatePlanSafety(gate.kind === "passed" ? "NO_KNOWN_RISK" : "REVIEW_REQUIRED")
        if (safety.kind === "blocked") return { kind: "rejected", code: safety.code } as const
        if (!planAnchorsStillCurrent(canonicalCandidate, new Date())) {
          return { kind: "rejected", code: "PACE_ANCHOR_RECONFIRMATION_REQUIRED" } as const
        }
        const currentSelection = selectPlanForActivation(selection.candidateId, generated, gate, {
          ...intake, startDate: selection.startDate,
        }, athleteEvidence)
        if (currentSelection.kind !== "selected") {
          return { kind: "rejected", code: currentSelection.code } as const
        }
        if (currentSelection.state.version !== 3) return { kind: "rejected", code: "INVALID_SELECTION_REQUEST" } as const
        let state = adaptationScope === null
          ? currentSelection.state
          : { ...currentSelection.state, adaptationScope }

        if (predecessor !== null) {
          if (!planBetaStateV3Schema.safeParse(predecessor).success
              || predecessor.activePlan.selectionActor !== "SELF") return { kind: "rejected", code: "STALE_BASE" } as const
          if (!isPlanFrameCompletionEligible(predecessor, todayISO())
              || predecessor.progress.some(progress => progress.state === "PAIN_CHECKIN")) {
            return { kind: "rejected", code: "CURRENT_CHECK_REQUIRES_REVIEW" } as const
          }
          const periodization = predecessor.periodization === undefined ? state.periodization
            : advancePeriodizationContext(predecessor.periodization, state.generatedAt)
          if (periodization === null) return { kind: "rejected", code: "STALE_BASE" } as const
          state = planBetaStateV3Schema.parse({ ...state, periodization })
          if (previousRead.kind !== "loaded") return { kind: "rejected", code: "STALE_BASE" } as const
          if (!sameStoredContent(previousRead.state, predecessor)) {
            // A completed write may be retried, but never advance or archive twice.
            const previous = previousRead.state
            if (previous.version !== 3 || previous.progress.length !== 0
                || Date.parse(previous.generatedAt) > Date.now()
                || Date.parse(previous.generatedAt) < Date.parse(predecessor.generatedAt)) return { kind: "rejected", code: "STALE_BASE" } as const
            const replaySelection = selectPlanForActivation(selection.candidateId, generated, gate,
              { ...intake, startDate: selection.startDate }, athleteEvidence, new Date(previous.generatedAt))
            const replayPeriodization = predecessor.periodization === undefined ? replaySelection.kind === "selected" && replaySelection.state.version === 3 && replaySelection.state.periodization
              : advancePeriodizationContext(predecessor.periodization, previous.generatedAt)
            if (replaySelection.kind !== "selected" || !replayPeriodization || !sameStoredContent(previous, {
              ...replaySelection.state, ...(adaptationScope === null ? {} : { adaptationScope }), periodization: replayPeriodization,
            })) return { kind: "rejected", code: "STALE_BASE" } as const
            const archive = readArchivedOriginalPlans()
            if (archive.kind !== "loaded" || !archive.plans.some(plan => sameStoredContent(plan, predecessor))
                || adaptationScope !== null && !sameStoredContent(loadPlanAdaptationContext(canonicalCandidate.candidateId),
                  { version: 1, activeCandidateId: canonicalCandidate.candidateId, candidates: generated.candidates })) {
              return { kind: "rejected", code: "PLAN_STORAGE_STATE_UNCERTAIN" } as const
            }
            return { kind: "saved", state: previous } as const
          }
          // A replay above acknowledges an existing write. Every new successor
          // write must carry and recheck the evidence used for its preview.
          if (selection.startDate < todayISO()) {
            return { kind: "rejected", code: "PLAN_START_DATE_PAST" } as const
          }
          const sameRequest = cycleDraft && captureCycleWrite(cycleDraft, generated, intake, selection.startDate)
          if (!cycleDraft || !sameRequest?.() || !catalogCycleDraftSourceStillCurrent(predecessor, cycleDraft) ||
              !longRunStillSupported()) {
            return { kind: "rejected", code: "CYCLE_EVIDENCE_CHANGED" } as const
          }
          // Asked again here, so no screen or edit can start hard work before the body is ready.
          const recovery = () => recoveryProblem(predecessor, canonicalCandidate.sessions, selection.startDate, selection.recoveryConfirmed)
          const problem = recovery()
          if (problem) return { kind: "rejected", code: problem } as const
          try {
            if (readMatchingPendingSuccessor(predecessor) !== null) return { kind: "rejected", code: "PENDING_SUCCESSOR_EXISTS" } as const
          } catch { return { kind: "rejected", code: "PLAN_STORAGE_STATE_UNCERTAIN" } as const }
          const context = adaptationScope === null ? undefined
            : contextSchema.parse({ version: 1, activeCandidateId: canonicalCandidate.candidateId, candidates: generated.candidates })
          if (accountWrite) {
            const freshReview = () => {
              if (!sameRequest() || !scopeIsCurrent()) return false
              const current = readPlanBetaStateFromStorage()
              return isCurrentDraft() && scopeIsCurrent()
                && selection.startDate >= todayISO()
                && current.kind === "loaded" && sameStoredContent(current.state, predecessor)
                && requestFingerprint() === originalRequest
                && mainDraftStillMatches(draftSnapshot, generated, intake, selection.startDate)
                && catalogCycleDraftSourceStillCurrent(predecessor, cycleDraft)
                && longRunStillSupported()
                && recovery() === null
                && planAnchorsStillCurrent(canonicalCandidate, new Date())
                && evaluatePlanSafety("NO_KNOWN_RISK").kind === "passed"
                && selectPlanForActivation(selection.candidateId, generated, gate,
                  { ...intake, startDate: selection.startDate }, athleteEvidence).kind === "selected"
            }
            const code = await accountWrite.save(state, [], freshReview, context)
            return code ? { kind: "rejected", code } as const : { kind: "saved", state } as const
          }
          const saved = commitNextPlanBetaStateInsideLock(predecessor, state, context ?? null)
          return saved.ok ? { kind: "saved", state } as const : { kind: "rejected",
            code: saved.rollbackComplete ? saved.code : "PLAN_STORAGE_STATE_UNCERTAIN" } as const
        }

        if (previousRead.kind === "loaded") {
          // Retry only the exact untouched selection. Rebuild at its original time
          // after checking current authority above; never reset progress or dates.
          const previous = previousRead.state
          if (previous.version !== 3 || previous.progress.length !== 0
              || Date.parse(previous.generatedAt) > Date.now()) {
            return { kind: "rejected", code: "STALE_BASE" } as const
          }
          const originalSelection = selectPlanForActivation(selection.candidateId, generated, gate, {
            ...intake, startDate: selection.startDate,
          }, athleteEvidence, new Date(previous.generatedAt))
          if (originalSelection.kind !== "selected") {
            return { kind: "rejected", code: "STALE_BASE" } as const
          }
          const originalState = adaptationScope === null
            ? originalSelection.state
            : { ...originalSelection.state, adaptationScope }
          if (!sameStoredContent(previous, originalState)) {
            return { kind: "rejected", code: "STALE_BASE" } as const
          }
          if (adaptationScope !== null && !sameStoredContent(
            loadPlanAdaptationContext(canonicalCandidate.candidateId),
            { version: 1, activeCandidateId: canonicalCandidate.candidateId, candidates: generated.candidates },
          )) {
            return { kind: "rejected", code: "PLAN_STORAGE_STATE_UNCERTAIN" } as const
          }
          return { kind: "saved", state: previous } as const
        }

        if (selection.startDate < todayISO()) {
          return { kind: "rejected", code: "PLAN_START_DATE_PAST" } as const
        }
        const review = archivedFocusReview(intake)
        if (review) return { kind: "rejected", code: review } as const
        if (!longRunStillSupported()) return { kind: "rejected", code: "LONG_RUN_EVIDENCE_CHANGED" } as const
        if (accountWrite) {
          const freshReview = () => {
            if (!isCurrentDraft() || !scopeIsCurrent() || requestFingerprint() !== originalRequest
              || selection.startDate < todayISO()
              || !mainDraftStillMatches(draftSnapshot, generated, intake, selection.startDate)
              || !planAnchorsStillCurrent(canonicalCandidate, new Date())
              || !longRunStillSupported()
              || evaluatePlanSafety(gate.kind === "passed" ? "NO_KNOWN_RISK" : "REVIEW_REQUIRED").kind !== "passed") return false
            return selectPlanForActivation(selection.candidateId, generated, gate,
              { ...intake, startDate: selection.startDate }, athleteEvidence).kind === "selected"
          }
          const context = adaptationScope === null ? undefined
            : contextSchema.parse({ version: 1, activeCandidateId: canonicalCandidate.candidateId, candidates: generated.candidates })
          const code = await accountWrite.save(state, [], freshReview, context)
          return code ? { kind: "rejected", code } as const : { kind: "saved", state } as const
        }
        const saved = savePlanBetaState(state)
        if (!saved.ok) {
          return {
            kind: "rejected",
            code: saved.rollbackComplete ? saved.code : "PLAN_STORAGE_STATE_UNCERTAIN",
          } as const
        }
        const contextSaved = adaptationScope === null
          ? { ok: true } as const
          : savePlanAdaptationContext(generated.candidates, canonicalCandidate.candidateId)
        if (!contextSaved.ok) {
          const rollbackComplete = restoreStorageValue(
            window.localStorage,
            activePlanBetaStorageKey(),
            previousActive,
          ) && contextSaved.rollbackComplete
          return {
            kind: "rejected",
            code: rollbackComplete
              ? "PLAN_STORAGE_WRITE_FAILED"
              : "PLAN_STORAGE_STATE_UNCERTAIN",
          } as const
        }
        return { kind: "saved", state } as const
      },
    )
    // The account may change again between the locked write and its caller's continuation.
    if (!scopeIsCurrent()
        && !(result.kind === "rejected" && result.code === "ACCOUNT_PLAN_STALE")) {
      return { kind: "rejected", code: "PLAN_STORAGE_STATE_UNCERTAIN" }
    }
    return result
  } catch {
    return { kind: "rejected", code: "MUTATION_LOCK_UNAVAILABLE" }
  }
}

function restoreStorageValue(storage: Storage, key: string, value: string | null): boolean {
  try {
    if (storage.getItem(key) === value) return true
    if (value === null) storage.removeItem(key)
    else storage.setItem(key, value)
    return storage.getItem(key) === value
  } catch {
    return false
  }
}
