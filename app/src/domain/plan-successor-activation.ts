import { z } from "zod"
import { unprotectedTrainingDate } from "./plan-schedule"
import { captureAccountPlanWrite } from "./account/account-plan-domain"
import { accountPlansEnabled } from "./account/account-plan-service"
import { createExplanationReceipt } from "./training-explanation-receipt"
import {
  canonicalJson,
  canonicalJsonSha256,
  createPlanAdaptationProposal,
  hashPlanCandidate,
  verifyPlanAdaptationProposal,
} from "@impl/plan-generator/adaptation"
import {
  ADAPTATION_TRANSFORM_REGISTRY_FINGERPRINT,
  ADAPTATION_TRANSFORM_REGISTRY_VERSION,
  resolveRegisteredAdaptationTransform,
} from "@impl/plan-generator/adaptation-transform-registry"
import type { PlanCandidate } from "@impl/plan-generator/types"
import {
  loadAthleteRecordsForAccount,
} from "./athlete-records"
import {
  resolveDetailedPrescriptionRuntimeAuthority,
} from "./detailed-prescription-runtime-authority"
import {
  evaluateActivePlanAdaptationSafety,
} from "./plan-adaptation-ui-context"
import type { ActivePlanAdaptationSafety } from "./plan-adaptation-ui-context"
import type { PlanCurrentCheck } from "./plan-beta-flow"
import {
  hasCanonicalJsonTree,
  planAdaptationCandidateSchema,
  planAdaptationEnvelopeSchema,
  planBetaStateV3Schema,
  planHistoryListSchema,
  planHistorySchema,
} from "./plan-beta-schema"
import type {
  PendingNextFrameSuccessor,
  PlanAdaptationEnvelope,
  PlanBetaState,
  PlanBetaStateV3,
  StoredPlanHistory,
} from "./plan-beta-schema"
import {
  recheckStoredDetailedPrescriptionAuthority,
} from "./plan-session-schema"
import {
  getPlanMutationLockManager,
  PLAN_BETA_MUTATION_LOCK_NAME,
} from "./plan-mutation-lock"
import {
  accountScopedStorageKeyFor,
  localAccountScopeIsCurrent,
  localAccountScopeSnapshot,
} from "./account/local-account-scope"
import {
  advancePeriodizationContext,
  createInitialPeriodizationContext,
} from "./periodization-lineage"
import { planHistorySnapshotContent } from "./plan-history-snapshot-content"
import { recoveryProblem } from "./catalog-cycle-draft"

export { PLAN_BETA_MUTATION_LOCK_NAME } from "./plan-mutation-lock"
export const PLAN_SUCCESSOR_ACTIVATION_RECEIPT_STORAGE_KEY = "trainoracle.plan-beta.adaptation-activation.v1"

const ACTIVE_KEY = "trainoracle.plan-beta.v1"
const HISTORY_KEY = "trainoracle.plan-beta.history.v1"
const PENDING_KEY = "trainoracle.plan-beta.adaptation.v1"
const CONTEXT_KEY = "trainoracle.plan-adaptation-context.v1"
const PREVIOUS_INTAKE_KEY = "trainoracle.plan-beta.previous-intake.v1"
const PRIVATE_KEY = /(?:memo|note|symptom)/iu
const terminalProgressStates = new Set(["COMPLETED", "RESTED", "SKIPPED", "PAIN_CHECKIN"])
export function hasFinalProgress(value: string | undefined) {
  return value !== undefined && terminalProgressStates.has(value)
}
const MAX_ACTIVATION_FUTURE_SKEW_MS = 5 * 60 * 1000

type PlanStorageKeys = {
  readonly active: string
  readonly history: string
  readonly pending: string
  readonly context: string
  readonly previousIntake: string
  readonly receipt: string
}

function currentPlanStorageKeys(accountScope: string | null): PlanStorageKeys {
  return {
    active: accountScopedStorageKeyFor(ACTIVE_KEY, accountScope),
    history: accountScopedStorageKeyFor(HISTORY_KEY, accountScope),
    pending: accountScopedStorageKeyFor(accountPlansEnabled() ? `${PENDING_KEY}.account-draft` : PENDING_KEY, accountScope),
    context: accountScopedStorageKeyFor(CONTEXT_KEY, accountScope),
    previousIntake: accountScopedStorageKeyFor(PREVIOUS_INTAKE_KEY, accountScope),
    receipt: accountScopedStorageKeyFor(PLAN_SUCCESSOR_ACTIVATION_RECEIPT_STORAGE_KEY, accountScope),
  }
}

const activationInputSchema = z.object({
  currentCheck: z.enum(["NO_KNOWN_RISK", "REVIEW_REQUIRED"]),
  activatedAt: z.string().datetime(),
  localDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/u),
  recoveryConfirmed: z.string().min(1).optional(),
}).strict()

const contextSchema = z.object({
  version: z.literal(1),
  activeCandidateId: z.string().min(1),
  candidates: z.tuple([
    planAdaptationCandidateSchema,
    planAdaptationCandidateSchema,
  ]),
}).strict().superRefine((context, refinement) => {
  if (!context.candidates.some((candidate) => candidate.candidateId === context.activeCandidateId)) {
    refinement.addIssue({
      code: z.ZodIssueCode.custom,
      path: ["activeCandidateId"],
      message: "Active candidate must be contained in the stored context.",
    })
  }
})

const receiptSchema = z.object({
  version: z.literal(1),
  decisionId: z.string().regex(/^adaptation-decision:[a-f0-9]{64}$/u),
  proposalId: z.string().regex(/^adaptation:[a-f0-9]{64}$/u),
  idempotencyKey: z.string().regex(/^sha256:[a-f0-9]{64}$/u),
  predecessorStateHash: z.string().regex(/^sha256:[a-f0-9]{64}$/u),
  successorStateHash: z.string().regex(/^sha256:[a-f0-9]{64}$/u),
  successorCandidateId: z.string().min(1),
  pairId: z.string().regex(/^plan-pair:v3:/u),
  activatedAt: z.string().datetime(),
}).strict()

type StoredAdaptationContext = z.infer<typeof contextSchema>

export type ActivateAcceptedSuccessorInput = {
  readonly currentCheck: PlanCurrentCheck
  readonly activatedAt: string
  readonly localDate: string
  /** Key of the recovery question answered with "recovered". */
  readonly recoveryConfirmed?: string | undefined
}

export type ActivateAcceptedSuccessorResult =
  | { readonly kind: "activated"; readonly state: PlanBetaStateV3 }
  | { readonly kind: "already_consumed"; readonly state: PlanBetaStateV3 }
  | { readonly kind: "blocked"; readonly code: "SAFETY_BLOCKED" | "STALE_SAFETY" | "ACTIVE_HOLD" | "INCOMPLETE_FRAME" | "RECOVERY_CONFIRMATION_REQUIRED" | "CYCLE_EVIDENCE_UNAVAILABLE" }
  | {
      readonly kind: "rejected"
      readonly code:
        | `ACCOUNT_PLAN_${string}`
        | "MUTATION_LOCK_UNAVAILABLE"
        | "MALFORMED_INPUT"
        | "NO_PENDING_SUCCESSOR"
        | "STALE_BASE"
        | "CONTEXT_MISMATCH"
        | "PENDING_ENVELOPE_MISMATCH"
        | "TRANSFORM_UNAVAILABLE"
        | "RECORD_SNAPSHOT_MISMATCH"
        | "TEMPLATE_AUTHORITY_UNAVAILABLE"
        | "RECEIPT_MISMATCH"
    }
  | { readonly kind: "failed"; readonly code: "ACTIVATION_STORAGE_WRITE_FAILED"; readonly rollbackComplete: boolean }

export async function activateAcceptedNextFrameSuccessor(
  input: ActivateAcceptedSuccessorInput,
): Promise<ActivateAcceptedSuccessorResult> {
  const accountScope = localAccountScopeSnapshot()
  const parsedInput = parseActivationInput(input)
  if (parsedInput === null) return { kind: "rejected", code: "MALFORMED_INPUT" }
  const locks = getPlanMutationLockManager()
  if (locks === null) return { kind: "rejected", code: "MUTATION_LOCK_UNAVAILABLE" }

  try {
    return await locks.request(
      PLAN_BETA_MUTATION_LOCK_NAME,
      { mode: "exclusive", ifAvailable: true },
      async (lock) => {
        if (lock === null) return { kind: "rejected", code: "MUTATION_LOCK_UNAVAILABLE" } as const
        if (!localAccountScopeIsCurrent(accountScope)) return { kind: "rejected", code: "STALE_BASE" } as const
        return activateInsideLock(parsedInput, accountScope)
      },
    )
  } catch {
    return { kind: "rejected", code: "MUTATION_LOCK_UNAVAILABLE" }
  }
}

export function isPlanFrameCompletionEligible(
  state: PlanBetaState,
  localDate: string,
): boolean {
  return state.version === 3 && isCalendarDate(localDate) && frameIsComplete(state, localDate)
}

async function activateInsideLock(
  input: ActivateAcceptedSuccessorInput,
  accountScope: string | null,
): Promise<ActivateAcceptedSuccessorResult> {
  if (typeof window === "undefined") return { kind: "rejected", code: "MUTATION_LOCK_UNAVAILABLE" }

  const storageKeys = currentPlanStorageKeys(accountScope)
  const accountWrite = captureAccountPlanWrite(storageKeys.active)
  const snapshots = accountWrite ? {
    active: accountWrite.storage.getItem(storageKeys.active), history: null, previousIntake: null,
    context: accountWrite.packet?.evidence === null && accountWrite.packet.context ? JSON.stringify(accountWrite.packet.context) : null,
    pending: window.localStorage.getItem(storageKeys.pending), receipt: null,
  } : snapshotStorage(storageKeys)
  if (snapshots === null) return { kind: "failed", code: "ACTIVATION_STORAGE_WRITE_FAILED", rollbackComplete: false }

  const active = parseActiveState(snapshots.active)
  if (active === null) return { kind: "rejected", code: "STALE_BASE" }
  const pending = parsePendingEnvelope(snapshots.pending)
  if (snapshots.pending === null) {
    if (!localAccountScopeIsCurrent(accountScope)) return { kind: "rejected", code: "STALE_BASE" }
    const replay = await alreadyConsumedOrNoPending(active, snapshots.receipt)
    return localAccountScopeIsCurrent(accountScope)
      ? replay
      : { kind: "rejected", code: "STALE_BASE" }
  }
  if (pending === null) return { kind: "rejected", code: "MALFORMED_INPUT" }
  const safety = evaluateActivePlanAdaptationSafety(
    active,
    input.currentCheck,
    new Date(input.activatedAt),
  )
  // A journal that cannot be read is not a report about the body, unless the athlete just gave one.
  if (safety.kind === "blocked") return { kind: "blocked", code: input.currentCheck === "NO_KNOWN_RISK"
    && safety.code === "CYCLE_EVIDENCE_UNAVAILABLE" ? safety.code : "SAFETY_BLOCKED" }
  if (Date.parse(safety.safetyEvaluatedAt) > Date.parse(input.activatedAt)
      || Date.parse(input.activatedAt) > Date.parse(safety.safetyValidUntil)) {
    return { kind: "blocked", code: "STALE_SAFETY" }
  }
  if (safety.activeHold || active.progress.some((progress) => progress.state === "PAIN_CHECKIN")) {
    return { kind: "blocked", code: "ACTIVE_HOLD" }
  }

  const context = parseContext(snapshots.context)
  if (context === null || context.activeCandidateId !== active.activePlan.candidateId) {
    return { kind: "rejected", code: "CONTEXT_MISMATCH" }
  }
  if (!frameIsComplete(active, input.localDate)) return { kind: "blocked", code: "INCOMPLETE_FRAME" }

  const verification = await verifyAcceptedPending({
    active,
    pending,
    context,
    safety,
    activatedAt: input.activatedAt,
    accountScope,
  })
  if (verification.kind !== "verified") return verification

  const nextState = buildActivatedSuccessorState(
    pending.pending.successorState,
    active,
    input.activatedAt,
    input.localDate,
  )
  if (nextState === null) return { kind: "rejected", code: "PENDING_ENVELOPE_MISMATCH" }
  if (unprotectedTrainingDate(active.intake.personalSchedule, input.localDate, nextState.intake.personalSchedule)) {
    return { kind: "blocked", code: "INCOMPLETE_FRAME" }
  }
  // The same question as a newly made plan.
  const recovery = () => recoveryProblem(active, nextState.activePlan.sessions, input.localDate, input.recoveryConfirmed)
  const problem = recovery()
  if (problem) return { kind: "blocked", code: problem }
  const nextStateHash = await canonicalJsonSha256("trainoracle.plan-beta-state.v1", nextState)
  const history = parseHistory(snapshots.history)
  if (history === null) return { kind: "rejected", code: "MALFORMED_INPUT" }
  const archive = planHistorySchema.safeParse(planHistorySnapshotContent(active, input.activatedAt, "SUCCESSOR"))
  if (!archive.success) return { kind: "rejected", code: "MALFORMED_INPUT" }
  const nextHistory = archive.data
  const nextContext = contextSchema.safeParse({
    ...context,
    activeCandidateId: nextState.activePlan.candidateId,
  })
  if (!nextContext.success) return { kind: "rejected", code: "CONTEXT_MISMATCH" }
  const receipt = receiptSchema.safeParse({
    version: 1,
    decisionId: pending.decision.decisionId,
    proposalId: pending.pending.proposalId,
    idempotencyKey: pending.pending.idempotencyKey,
    predecessorStateHash: pending.pending.predecessorStateHash,
    successorStateHash: nextStateHash,
    successorCandidateId: nextState.activePlan.candidateId,
    pairId: nextState.activePlan.pairId,
    activatedAt: input.activatedAt,
  })
  if (!receipt.success) return { kind: "rejected", code: "MALFORMED_INPUT" }

  const staged = {
    history: JSON.stringify([nextHistory, ...history].slice(0, 18)),
    previousIntake: JSON.stringify(active.intake),
    context: JSON.stringify(nextContext.data),
    active: JSON.stringify(nextState),
    receipt: JSON.stringify(receipt.data),
  }
  if (!localAccountScopeIsCurrent(accountScope)) {
    return { kind: "rejected", code: "STALE_BASE" }
  }
  if (accountWrite) {
    const freshReview = () => {
      const at = new Date(), checked = evaluateActivePlanAdaptationSafety(active, input.currentCheck, at)
      const successor = context.candidates.find(c => c.candidateId === nextState.activePlan.candidateId)
      return localAccountScopeIsCurrent(accountScope) && checked.kind === "evaluated" && !checked.activeHold && recovery() === null
        && window.localStorage.getItem(storageKeys.pending) === snapshots.pending
        && accountWrite.storage.getItem(storageKeys.active) === snapshots.active
        && !!successor && currentTemplateAuthorityMatches(active, successor, checked.safetyGate, at.toISOString())
        && recordSnapshotMatches(pending.pending, active.generatedAt, at.toISOString(), accountScope)
        && (pending.pending.edgeExpiresAt === null || at.getTime() < Date.parse(pending.pending.edgeExpiresAt))
    }
    const code = await accountWrite.save(nextState, [], freshReview, nextContext.data)
    // Keep the accepted device draft for recovery. It cannot be consumed twice:
    // the predecessor hash no longer matches the account's current selection.
    return code ? { kind: "rejected", code } : { kind: "activated", state: nextState }
  }
  const transaction = [
    () => writeVerified(window.localStorage, storageKeys.history, staged.history),
    () => writeVerified(window.sessionStorage, storageKeys.previousIntake, staged.previousIntake),
    () => writeVerified(window.localStorage, storageKeys.context, staged.context),
    () => writeVerified(window.localStorage, storageKeys.active, staged.active),
    () => writeVerified(window.localStorage, storageKeys.receipt, staged.receipt),
    () => removeVerified(window.localStorage, storageKeys.pending),
  ]

  for (const stage of transaction) {
    if (!stage()) {
      return {
        kind: "failed",
        code: "ACTIVATION_STORAGE_WRITE_FAILED",
        rollbackComplete: restoreSnapshots(snapshots, storageKeys),
      }
    }
  }
  return { kind: "activated", state: nextState }
}

async function verifyAcceptedPending(input: {
  readonly active: PlanBetaStateV3
  readonly pending: PlanAdaptationEnvelope
  readonly context: StoredAdaptationContext
  readonly safety: Extract<ActivePlanAdaptationSafety, { readonly kind: "evaluated" }>
  readonly activatedAt: string
  readonly accountScope: string | null
}): Promise<{ readonly kind: "verified" } | Exclude<ActivateAcceptedSuccessorResult, { readonly kind: "activated" } | { readonly kind: "already_consumed" } | { readonly kind: "blocked" } | { readonly kind: "failed" }>> {
  const pending = input.pending.pending
  const base = input.context.candidates.find((candidate) => candidate.candidateId === input.active.activePlan.candidateId)
  const successor = input.context.candidates.find((candidate) => candidate.candidateId === pending.successorState.activePlan.candidateId)
  if (base === undefined || successor === undefined || base.candidateId === successor.candidateId) {
    return { kind: "rejected", code: "CONTEXT_MISMATCH" }
  }
  const activeHash = await canonicalJsonSha256("trainoracle.plan-beta-state.v1", input.active)
  const [baseHash, successorHash] = await Promise.all([hashPlanCandidate(base), hashPlanCandidate(successor)])
  const activeScope = input.active.adaptationScope
  if (activeScope === undefined
      || pending.athleteId !== activeScope.athleteId
      || pending.eventDistanceM !== activeScope.eventDistanceM
      || pending.eventDistanceM !== input.active.activePlan.eventDistanceM
      || pending.pairId !== activeScope.pairId
      || canonicalJson(pending.selectedDetailedTemplateRef) !== canonicalJson(activeScope.selectedDetailedTemplateRef)
      || activeHash !== pending.predecessorStateHash
      || baseHash !== pending.baseContentHash
      || baseHash !== pending.sourceCandidateContentHash
      || successorHash !== pending.proposedContentHash
      || pending.baseCandidateId !== base.candidateId
      || pending.sourceCandidateId !== base.candidateId
      || pending.pairId !== input.active.activePlan.pairId
      || pending.pairId !== base.pairId
      || pending.pairId !== successor.pairId
      || pending.predecessorPairFingerprint !== pending.pairId
      || canonicalJson(pending.selectedDetailedTemplateRef) !== canonicalJson(input.active.activePlan.selectedDetailedTemplateRef)
      || canonicalJson(pending.selectedDetailedTemplateRef) !== canonicalJson(successor.selectedDetailedTemplateRef)
      || pending.activePlanStartedAt !== input.active.generatedAt
      || input.active.activePlan.selectionActor !== "SELF"
      || pending.proposalOrigin !== "SELF_SERVICE"
      || pending.selectionAuthority !== "SELF") {
    return { kind: "rejected", code: "PENDING_ENVELOPE_MISMATCH" }
  }
  if (Date.parse(pending.acceptanceSafetyEvaluatedAt) > Date.parse(pending.acceptedAt)
      || Date.parse(pending.acceptedAt) > Date.parse(pending.acceptanceSafetyValidUntil)
      || Date.parse(pending.acceptedAt) < Date.parse(pending.evaluatedAt)
      || Date.parse(pending.acceptedAt) >= Date.parse(pending.expiresAt)
      || pending.activeHold
      || pending.safetyGate.kind !== "passed") {
    return { kind: "rejected", code: "PENDING_ENVELOPE_MISMATCH" }
  }
  if (!successorPreviewMatches(pending.successorState, successor, input.active)) {
    return { kind: "rejected", code: "PENDING_ENVELOPE_MISMATCH" }
  }

  const transform = resolveRegisteredAdaptationTransform(base, successor, pending.trigger)
  if (transform === null
      || pending.transformRegistryVersion !== ADAPTATION_TRANSFORM_REGISTRY_VERSION
      || pending.transformRegistryFingerprint !== ADAPTATION_TRANSFORM_REGISTRY_FINGERPRINT
      || pending.transformEdgeId !== transform.edge.edgeId
      || pending.transformPolicyVersion !== transform.edge.successorPolicyVersion
      || pending.transformDirection !== transform.edge.direction
      || canonicalJson(pending.allowedJsonPointers) !== canonicalJson(transform.allowedJsonPointers)
      || transform.edge.revoked
      || (transform.edge.expiresAt !== null && Date.parse(input.activatedAt) >= Date.parse(transform.edge.expiresAt))
      || pending.edgeRevoked !== transform.edge.revoked
      || pending.edgeExpiresAt !== transform.edge.expiresAt) {
    return { kind: "rejected", code: "TRANSFORM_UNAVAILABLE" }
  }

  const proposalResult = await createPlanAdaptationProposal({
    kind: "PLAN_ADAPTATION_PROPOSAL_REQUEST",
    scope: {
      athleteId: pending.athleteId,
      eventDistanceM: pending.eventDistanceM,
      pairId: pending.pairId,
      selectedDetailedTemplateRef: pending.selectedDetailedTemplateRef,
    },
    activePlanStartedAt: pending.activePlanStartedAt,
    baseCandidate: base,
    proposedCandidate: successor,
    baseContentHash: baseHash,
    proposalOrigin: pending.proposalOrigin,
    trigger: pending.triggerSnapshot,
    changeDimension: pending.changeDimension,
    safetyGate: pending.safetyGate,
    safetyEvaluatedAt: pending.safetyEvaluatedAt,
    safetyValidUntil: pending.safetyValidUntil,
    activeHold: pending.activeHold,
    createdAt: pending.evaluatedAt,
    idempotencyKey: pending.idempotencyKey,
  })
  if (proposalResult.kind !== "proposed" || !await verifyPlanAdaptationProposal(proposalResult.proposal)) {
    return { kind: "rejected", code: "PENDING_ENVELOPE_MISMATCH" }
  }
  const acceptanceRequest = {
    proposal: proposalResult.proposal,
    predecessorState: input.active,
    successorState: pending.successorState,
    actor: "SELF" as const,
    safetyGate: pending.safetyGate,
    safetyEvaluatedAt: pending.acceptanceSafetyEvaluatedAt,
    safetyValidUntil: pending.acceptanceSafetyValidUntil,
    activeHold: pending.activeHold,
    acceptedAt: pending.acceptedAt,
    idempotencyKey: pending.idempotencyKey,
  }
  const requestHash = await canonicalJsonSha256("trainoracle.plan-adaptation-acceptance.v1", acceptanceRequest)
  const decisionHash = await canonicalJsonSha256("trainoracle.plan-adaptation-decision.v1", {
    proposalId: proposalResult.proposal.proposalId,
    requestHash,
  })
  if (pending.requestHash !== requestHash
      || input.pending.decision.requestHash !== requestHash
      || pending.decisionId !== `adaptation-decision:${decisionHash.slice("sha256:".length)}`
      || input.pending.decision.decisionId !== pending.decisionId
      || input.pending.decision.proposalId !== pending.proposalId
      || input.pending.decision.predecessorStateHash !== activeHash
      || input.pending.decision.proposedContentHash !== successorHash
      || input.pending.decision.idempotencyKey !== pending.idempotencyKey
      || input.pending.decision.decidedAt !== pending.acceptedAt) {
    return { kind: "rejected", code: "PENDING_ENVELOPE_MISMATCH" }
  }
  if (!recordSnapshotMatches(pending, input.active.generatedAt, input.activatedAt, input.accountScope)) {
    return { kind: "rejected", code: "RECORD_SNAPSHOT_MISMATCH" }
  }
  if (!currentTemplateAuthorityMatches(input.active, successor, input.safety.safetyGate, input.activatedAt)) {
    return { kind: "rejected", code: "TEMPLATE_AUTHORITY_UNAVAILABLE" }
  }
  return { kind: "verified" }
}

function successorPreviewMatches(
  preview: PlanBetaStateV3,
  successor: PlanCandidate,
  predecessor: PlanBetaStateV3,
): boolean {
  const expectedActivePlan = {
    kind: "BETA_ACTIVE_PLAN_SNAPSHOT" as const,
    activationState: "SELECTED_BETA_SNAPSHOT" as const,
    candidateId: successor.candidateId,
    pairId: successor.pairId,
    candidateKind: successor.kind,
    eventDistanceM: successor.eventDistanceM,
    selectedDetailedTemplateRef: successor.selectedDetailedTemplateRef,
    selectionActor: "SELF" as const,
    sourceMode: successor.sourceMode,
    selectedEnergyIntent: successor.selectedEnergyIntent,
    frame: successor.frame,
    sessions: successor.sessions,
  }
  return preview.progress.length === 0
    && canonicalJson(preview.activePlan) === canonicalJson(expectedActivePlan)
    && canonicalJson(preview.intake) === canonicalJson(predecessor.intake)
    && canonicalJson(preview.adaptationScope) === canonicalJson(predecessor.adaptationScope)
    && canonicalJson(preview.athleteEvidence) === canonicalJson(predecessor.athleteEvidence)
}

function currentTemplateAuthorityMatches(
  active: PlanBetaStateV3,
  successor: PlanCandidate,
  safetyGate: Extract<ActivePlanAdaptationSafety, { readonly kind: "evaluated" }>['safetyGate'],
  evaluatedAt: string,
): boolean {
  const reference = successor.selectedDetailedTemplateRef
  if (canonicalJson(reference) !== canonicalJson(active.activePlan.selectedDetailedTemplateRef)) return false
  if (reference === null) {
    return successor.sessions.every((session) => session.prescription.kind !== "PACE_TARGET")
  }
  if (resolveDetailedPrescriptionRuntimeAuthority({
    selectedTemplateRef: reference,
    targetEventDistanceM: successor.eventDistanceM,
    selectedEnergyIntent: successor.selectedEnergyIntent,
    evaluatedAt,
  }).kind !== "authorized") return false
  return successor.sessions.every((session) => (
    session.prescription.kind !== "PACE_TARGET"
      || recheckStoredDetailedPrescriptionAuthority({
        operation: "START",
        prescription: session.prescription,
        evaluatedAt,
        safetyGate,
      }).kind === "permitted"
  ))
}

function recordSnapshotMatches(
  pending: PendingNextFrameSuccessor,
  activePlanStartedAt: string,
  evaluatedAt: string,
  accountScope: string | null,
): boolean {
  if (pending.trigger === "EXPLICIT_REQUEST") return true
  const snapshot = pending.triggerSnapshot
  if (snapshot.kind !== "SAME_EVENT_PB_SB_AFTER_ACTIVE_PLAN_START"
      || snapshot.historicalOrBackfilled
      || snapshot.eventDistanceM !== pending.eventDistanceM
      || Date.parse(snapshot.achievedAt) <= Date.parse(activePlanStartedAt)) return false
  const record = loadAthleteRecordsForAccount(accountScope, new Date(evaluatedAt))
    .find((candidate) => candidate.id === snapshot.recordId)
  return record !== undefined
    && (record.purpose === "PERSONAL_BEST" || record.purpose === "SEASON_BEST")
    && record.purpose === snapshot.purpose
    && record.eventDistanceM === snapshot.eventDistanceM
    && record.performanceSeconds === snapshot.performanceSeconds
    && record.sourceRef === snapshot.sourceRef
    && `${record.achievedOn}T00:00:00.000Z` === snapshot.achievedAt
}

function buildActivatedSuccessorState(
  preview: PlanBetaStateV3,
  predecessor: PlanBetaStateV3,
  activatedAt: string,
  localDate: string,
): PlanBetaStateV3 | null {
  const predecessorPeriodization = predecessor.periodization
    ?? createInitialPeriodizationContext(
      predecessor.activePlan.candidateId,
      predecessor.generatedAt,
    )
  if (predecessorPeriodization === null) return null
  const periodization = advancePeriodizationContext(predecessorPeriodization, activatedAt)
  if (periodization === null) return null
  const parsed = planBetaStateV3Schema.safeParse({
    ...preview,
    generatedAt: activatedAt,
    explanationReceipt: createExplanationReceipt(preview.activePlan, activatedAt),
    intake: { ...preview.intake, startDate: localDate },
    progress: [],
    periodization,
  })
  return parsed.success ? parsed.data : null
}

function frameIsComplete(state: PlanBetaStateV3, localDate: string): boolean {
  const visibleDays = projectedVisibleDays(state)
  const visible = state.activePlan.sessions.filter((session) => session.day <= visibleDays)
  const required = visible.filter((session) => session.role !== "REST")
  const completed = required.every((session) => state.progress.some((progress) => (
    progress.sessionDay === session.day
      && progress.sessionSlot === session.slot
      && hasFinalProgress(progress.state)
  )))
  if (completed) return true
  const finalDay = Math.max(...visible.map((session) => session.day), 0)
  const startDate = state.intake.startDate
  return startDate !== undefined
    && finalDay > 0
    && localDate > addCalendarDays(startDate, finalDay - 1)
}

function projectedVisibleDays(state: PlanBetaStateV3): number {
  const frame = state.activePlan.frame
  return Math.ceil("projectionLengthDays" in frame
    ? (frame.projectionLengthDays ?? frame.lengthDays)
    : frame.lengthDays)
}

function alreadyConsumedOrNoPending(
  active: PlanBetaStateV3,
  rawReceipt: string | null,
): Promise<ActivateAcceptedSuccessorResult> | ActivateAcceptedSuccessorResult {
  if (rawReceipt === null) return { kind: "rejected", code: "NO_PENDING_SUCCESSOR" }
  try {
    const parsed = receiptSchema.safeParse(JSON.parse(rawReceipt))
    if (!parsed.success) return { kind: "rejected", code: "RECEIPT_MISMATCH" }
    return canonicalJsonSha256("trainoracle.plan-beta-state.v1", active).then((hash) => (
      hash === parsed.data.successorStateHash
        && active.activePlan.candidateId === parsed.data.successorCandidateId
        && active.activePlan.pairId === parsed.data.pairId
        ? { kind: "already_consumed", state: active } as const
        : { kind: "rejected", code: "RECEIPT_MISMATCH" } as const
    ))
  } catch {
    return { kind: "rejected", code: "RECEIPT_MISMATCH" }
  }
}

function parseActiveState(raw: string | null): PlanBetaStateV3 | null {
  if (raw === null) return null
  try {
    const parsed = planBetaStateV3Schema.safeParse(JSON.parse(raw))
    return parsed.success ? parsed.data : null
  } catch {
    return null
  }
}

function parsePendingEnvelope(raw: string | null): PlanAdaptationEnvelope | null {
  if (raw === null) return null
  try {
    const parsed = planAdaptationEnvelopeSchema.safeParse(JSON.parse(raw))
    return parsed.success ? parsed.data : null
  } catch {
    return null
  }
}

function parseContext(raw: string | null): StoredAdaptationContext | null {
  if (raw === null) return null
  try {
    const value: unknown = JSON.parse(raw)
    if (!hasCanonicalJsonTree(value)) return null
    const parsed = contextSchema.safeParse(value)
    return parsed.success ? parsed.data : null
  } catch {
    return null
  }
}

function parseHistory(raw: string | null): readonly StoredPlanHistory[] | null {
  if (raw === null) return []
  try {
    const parsed = planHistoryListSchema.safeParse(JSON.parse(raw))
    return parsed.success ? parsed.data : null
  } catch {
    return null
  }
}

function snapshotStorage(keys: PlanStorageKeys): {
  readonly active: string | null
  readonly history: string | null
  readonly pending: string | null
  readonly context: string | null
  readonly previousIntake: string | null
  readonly receipt: string | null
} | null {
  try {
    return {
      active: window.localStorage.getItem(keys.active),
      history: window.localStorage.getItem(keys.history),
      pending: window.localStorage.getItem(keys.pending),
      context: window.localStorage.getItem(keys.context),
      previousIntake: window.sessionStorage.getItem(keys.previousIntake),
      receipt: window.localStorage.getItem(keys.receipt),
    }
  } catch {
    return null
  }
}

function restoreSnapshots(
  snapshots: NonNullable<ReturnType<typeof snapshotStorage>>,
  keys: PlanStorageKeys,
): boolean {
  return [
    restoreVerified(window.localStorage, keys.active, snapshots.active),
    restoreVerified(window.localStorage, keys.history, snapshots.history),
    restoreVerified(window.localStorage, keys.pending, snapshots.pending),
    restoreVerified(window.localStorage, keys.context, snapshots.context),
    restoreVerified(window.sessionStorage, keys.previousIntake, snapshots.previousIntake),
    restoreVerified(window.localStorage, keys.receipt, snapshots.receipt),
  ].every(Boolean)
}

function writeVerified(storage: Storage, key: string, value: string): boolean {
  try {
    storage.setItem(key, value)
    return storage.getItem(key) === value
  } catch {
    return false
  }
}

function removeVerified(storage: Storage, key: string): boolean {
  try {
    storage.removeItem(key)
    return storage.getItem(key) === null
  } catch {
    return false
  }
}

function restoreVerified(storage: Storage, key: string, value: string | null): boolean {
  try {
    if (storage.getItem(key) === value) return true
    if (value === null) storage.removeItem(key)
    else storage.setItem(key, value)
    return storage.getItem(key) === value
  } catch {
    return false
  }
}

function parseActivationInput(value: ActivateAcceptedSuccessorInput): ActivateAcceptedSuccessorInput | null {
  if (!hasCanonicalJsonTree(value) || containsPrivateKey(value)) return null
  const parsed = activationInputSchema.safeParse(value)
  if (!parsed.success || !isCalendarDate(parsed.data.localDate)) return null
  if (parsed.data.localDate !== localCalendarDate(parsed.data.activatedAt)) return null
  if (Date.parse(parsed.data.activatedAt) > Date.now() + MAX_ACTIVATION_FUTURE_SKEW_MS) return null
  return parsed.data
}

function localCalendarDate(value: string): string {
  const date = new Date(value)
  const year = date.getFullYear()
  const month = String(date.getMonth() + 1).padStart(2, "0")
  const day = String(date.getDate()).padStart(2, "0")
  return `${year}-${month}-${day}`
}

function isCalendarDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/u.test(value)) return false
  const parsed = new Date(`${value}T00:00:00.000Z`)
  return parsed.toISOString().slice(0, 10) === value
}

function addCalendarDays(value: string, days: number): string {
  const date = new Date(`${value}T00:00:00.000Z`)
  date.setUTCDate(date.getUTCDate() + days)
  return date.toISOString().slice(0, 10)
}

function containsPrivateKey(value: unknown, seen = new Set<object>()): boolean {
  if (typeof value !== "object" || value === null) return false
  if (seen.has(value)) return false
  seen.add(value)
  return Object.entries(value).some(([key, child]) => (
    PRIVATE_KEY.test(key) || containsPrivateKey(child, seen)
  ))
}
