import { z } from "zod"
import type { PlanCandidate } from "@impl/plan-generator/types"
import type { SafetyGatePassed } from "@impl/safety-gate/gate"
import { RVE_NON_SENSITIVE_REASON_CODES } from "@impl/rve/signal"
import type { AthleteRecord } from "./athlete-records"
import {
  hasCanonicalJsonTree,
} from "./plan-beta-schema"
import type { PlanBetaState } from "./plan-beta-schema"
import {
  evaluatePlanSafety,
  type PlanCurrentCheck,
} from "./plan-beta-flow"
import { accountScopedStorageKey } from "./account/local-account-scope"
import { contextSchema } from "./plan-adaptation-context-schema"
import { accountPlanService, accountPlansEnabled } from "./account/account-plan-service"
import { materializeAccountPlan } from "./account/account-plan-document-schema"
import { canonicalJson } from "@impl/plan-generator/adaptation"

export const PLAN_ADAPTATION_CONTEXT_STORAGE_KEY = "trainoracle.plan-adaptation-context.v1"
export const LOCAL_ADAPTATION_ATHLETE_ID = "local-athlete"

const supportedEventSchema = z.union([
  z.literal(800),
  z.literal(1500),
  z.literal(3000),
  z.literal(5000),
])

const passedSafetyGateSchema = z.object({
  kind: z.literal("passed"),
  action: z.literal("CONTINUE_WITH_OTHER_GATES"),
  planGenerationAllowed: z.literal(true),
  nonSensitiveReasonCodes: z.array(z.enum(RVE_NON_SENSITIVE_REASON_CODES)).readonly(),
  audit: z.object({
    event: z.literal("PLAN_SAFETY_GATE_PASSED"),
    privacy: z.literal("REASON_CODES_ONLY"),
  }).strict(),
}).strict()

const activePlanAdaptationSafetySchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("blocked"),
    code: z.string().min(1),
  }).strict(),
  z.object({
    kind: z.literal("evaluated"),
    safetyGate: passedSafetyGateSchema,
    safetyEvaluatedAt: z.string().datetime(),
    safetyValidUntil: z.string().datetime(),
    activeHold: z.boolean(),
  }).strict(),
])

export type ActivePlanAdaptationSafety =
  | { readonly kind: "blocked"; readonly code: string }
  | {
      readonly kind: "evaluated"
      readonly safetyGate: SafetyGatePassed
      readonly safetyEvaluatedAt: string
      readonly safetyValidUntil: string
      readonly activeHold: boolean
    }

export type PlanAdaptationContextSaveResult =
  | { readonly ok: true }
  | {
      readonly ok: false
      readonly code: "ADAPTATION_CONTEXT_STORAGE_WRITE_FAILED"
      readonly rollbackComplete: boolean
    }

export function evaluateActivePlanAdaptationSafety(
  state: PlanBetaState,
  currentCheck: PlanCurrentCheck,
  evaluatedAt: Date,
): ActivePlanAdaptationSafety {
  let journalUnread = false
  const safety = evaluatePlanSafety(currentCheck, evaluatedAt, () => { journalUnread = true })
  // Not being able to read the journal is not a sign from the body, unless the athlete just gave one.
  if (safety.kind === "blocked") return journalUnread && currentCheck === "NO_KNOWN_RISK"
    ? { kind: "blocked", code: "CYCLE_EVIDENCE_UNAVAILABLE" } : safety
  const timestamp = evaluatedAt.toISOString()
  return {
    kind: "evaluated",
    safetyGate: safety.gate,
    safetyEvaluatedAt: timestamp,
    safetyValidUntil: timestamp,
    activeHold: state.progress.some((progress) => progress.state === "PAIN_CHECKIN"),
  }
}

export function parseActivePlanAdaptationSafety(
  value: unknown,
): ActivePlanAdaptationSafety | null {
  if (!hasCanonicalJsonTree(value)) return null
  const parsed = activePlanAdaptationSafetySchema.safeParse(value)
  return parsed.success ? parsed.data : null
}

export function adaptationScopeForCandidate(candidate: PlanCandidate) {
  const parsed = supportedEventSchema.safeParse(candidate.eventDistanceM)
  return parsed.success
    ? {
        athleteId: LOCAL_ADAPTATION_ATHLETE_ID,
        eventDistanceM: parsed.data,
        pairId: candidate.pairId,
        selectedDetailedTemplateRef: candidate.selectedDetailedTemplateRef,
      }
    : null
}

export function savePlanAdaptationContext(
  candidates: readonly [PlanCandidate, PlanCandidate],
  activeCandidateId: string,
): PlanAdaptationContextSaveResult {
  if (typeof window === "undefined") {
    return {
      ok: false,
      code: "ADAPTATION_CONTEXT_STORAGE_WRITE_FAILED",
      rollbackComplete: false,
    }
  }
  const input = { version: 1, activeCandidateId, candidates }
  if (!hasCanonicalJsonTree(input)) {
    return {
      ok: false,
      code: "ADAPTATION_CONTEXT_STORAGE_WRITE_FAILED",
      rollbackComplete: true,
    }
  }
  const parsed = contextSchema.safeParse(input)
  if (!parsed.success) {
    return {
      ok: false,
      code: "ADAPTATION_CONTEXT_STORAGE_WRITE_FAILED",
      rollbackComplete: true,
    }
  }
  let previous: string | null = null
  let previousCaptured = false
  const storageKey = accountScopedStorageKey(PLAN_ADAPTATION_CONTEXT_STORAGE_KEY)
  try {
    previous = window.localStorage.getItem(storageKey)
    previousCaptured = true
    const serialized = JSON.stringify(parsed.data)
    window.localStorage.setItem(storageKey, serialized)
    if (window.localStorage.getItem(storageKey) !== serialized) {
      const rollbackComplete = restoreStorageValue(
        window.localStorage,
        storageKey,
        previous,
      )
      return {
        ok: false,
        code: "ADAPTATION_CONTEXT_STORAGE_WRITE_FAILED",
        rollbackComplete,
      }
    }
    return { ok: true }
  } catch {
    const rollbackComplete = previousCaptured
      && restoreStorageValue(window.localStorage, storageKey, previous)
    return {
      ok: false,
      code: "ADAPTATION_CONTEXT_STORAGE_WRITE_FAILED",
      rollbackComplete,
    }
  }
}

export function loadPlanAdaptationContext(activeCandidateId: string) {
  if (accountPlansEnabled()) {
    const current = accountPlanService()?.snapshot().currentPlan
    const context = current?.kind === "read_only" && current.packet.evidence === null ? current.packet.context : null
    return context?.activeCandidateId === activeCandidateId ? context : null
  }
  if (typeof window === "undefined") return null
  try {
    const raw = window.localStorage.getItem(accountScopedStorageKey(PLAN_ADAPTATION_CONTEXT_STORAGE_KEY))
    if (raw === null) return null
    const input: unknown = JSON.parse(raw)
    if (!hasCanonicalJsonTree(input)) return null
    const parsed = contextSchema.safeParse(input)
    return parsed.success && parsed.data.activeCandidateId === activeCandidateId
      ? parsed.data
      : null
  } catch {
    return null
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

/** Historical provenance only. Never returns an unrelated recent pair as current. */
export function readOriginalPlanAdaptationContext(original: PlanBetaState) {
  if (!accountPlansEnabled()) return loadPlanAdaptationContext(original.activePlan.candidateId)
  const view = accountPlanService()?.snapshot()
  if (!view?.confirmedDocument || !("historyLoaded" in view) || !view.historyLoaded) return null
  const matches = view.confirmedDocument.data.plans.flatMap(entry => {
    const packet = materializeAccountPlan(entry)
    return packet.state.version === 3 && packet.evidence === null && packet.context
      && canonicalJson(packet.state) === canonicalJson(original) ? [packet.context] : []
  })
  const first = matches[0]
  return first && matches.every(context => canonicalJson(context) === canonicalJson(first)) ? first : null
}

export function eligiblePbSbRecords(
  state: PlanBetaState,
  records: readonly AthleteRecord[],
): readonly AthleteRecord[] {
  const eventDistanceM = state.adaptationScope?.eventDistanceM
  const startedAt = Date.parse(state.generatedAt)
  if (eventDistanceM === undefined || !Number.isFinite(startedAt)) return []
  return records.filter((record) => (
    (record.purpose === "PERSONAL_BEST" || record.purpose === "SEASON_BEST")
    && record.eventDistanceM === eventDistanceM
    && record.achievedOn !== null
    && Date.parse(`${record.achievedOn}T00:00:00.000Z`) > startedAt
  ))
}
