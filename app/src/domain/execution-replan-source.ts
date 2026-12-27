import { canonicalJsonFingerprint, deriveCandidateId } from "@impl/plan-generator/candidate-identity"
import { planBetaStateV3Schema, type PlanBetaStateV3 } from "./plan-beta-schema"
import { plannedSessionLinkSchema, resolveCurrentPlannedSession } from "./planned-session-link"
import { activePlanEditFingerprint } from "./active-plan-edit-policy"

const fingerprint = (value: unknown) => canonicalJsonFingerprint("trainoracle.execution-replan.v1", value)
export const cycleChange = (state: PlanBetaStateV3) => state.activePlanEdit ?? state.executionReplan ?? state.catalogReplacement

export function verifiedPredecessor(after: PlanBetaStateV3, retained: ReadonlyMap<string, PlanBetaStateV3>) {
  const change = cycleChange(after)
  if (!change) return undefined
  // Manual receipts bind journal and calendar context, not the bare snapshot hash.
  if (after.activePlanEdit) {
    return [...retained.values()].find(before => before.activePlan.candidateId === change.baseCandidateId
      && isVerifiedSameCycleChange(before, after))
  }
  const previous = retained.get(change.baseStateFingerprint)
  return previous && isVerifiedSameCycleChange(previous, after) ? previous : undefined
}

/** Both inputs must first pass the replay-validating V3 stored-state schema. */
export function isVerifiedSameCycleChange(before: PlanBetaStateV3, after: PlanBetaStateV3) {
  const receipt = cycleChange(after)
  const edit = after.activePlanEdit
  const expected = edit ? activePlanEditFingerprint({ state: before, evidenceFingerprint: edit.evidenceFingerprint,
    journalGuard: edit.journalGuard, today: edit.today, timeZone: edit.timeZone }) : fingerprint(before)
  if (!receipt || before.activePlan.selectionActor !== "SELF" || after.activePlan.selectionActor !== "SELF"
    || receipt.baseStateFingerprint !== expected || receipt.baseCandidateId !== before.activePlan.candidateId
    || fingerprint(receipt.baseSessions) !== fingerprint(before.activePlan.sessions)) return false
  const previousChangeAt = cycleChange(before)?.acceptedAt ?? before.generatedAt
  if (Date.parse(receipt.acceptedAt) < Date.parse(previousChangeAt)) return false
  // Progress may advance after a change; immutable cycle context must not.
  const context = (state: PlanBetaStateV3) => {
    const { progress: _progress, explanationReceipt: _explanation, executionReplan: _replan,
      catalogReplacement: _replacement, activePlanEdit: _edit, activePlan, ...rest } = state
    const { candidateId: _id, sessions: _sessions, ...plan } = activePlan
    return { ...rest, plan }
  }
  if (fingerprint(context(before)) !== fingerprint(context(after))) return false
  const p = after.activePlan
  if (!("formationKind" in p.frame)) return false
  return p.candidateId === deriveCandidateId(before.activePlan.candidateId, {
    kind: p.candidateKind, eventDistanceM: p.eventDistanceM, selectedDetailedTemplateRef: p.selectedDetailedTemplateRef,
    selectedEnergyIntent: p.selectedEnergyIntent, sourceMode: p.sourceMode, selectionAuthority: "SELF",
    frame: p.frame, sessions: p.sessions,
  })
}

// Identical content IDs can recur after A -> B -> A. A pre-change link
// must be resolved against the archive, not labelled as the latest plan.
export function linkedAfterActivation(state: PlanBetaStateV3, linkedAt: string) {
  const change = cycleChange(state)
  return change ? Date.parse(linkedAt) > Date.parse(change.acceptedAt) : Date.parse(linkedAt) >= Date.parse(state.generatedAt)
}

/** Exact original lookup through retained, replay-validated changes in this cycle only. */
export function resolveExecutionReplanSource(currentValue: unknown, linkValue: unknown, archivedPlans: readonly unknown[] = []) {
  const parsed = planBetaStateV3Schema.safeParse(currentValue), link = plannedSessionLinkSchema.safeParse(linkValue)
  if (!parsed.success || !link.success) return null
  const current = parsed.data
  const direct = resolveCurrentPlannedSession(current, link.data)
  if (direct && linkedAfterActivation(current, link.data.linkedAt)) return { kind: "matched" as const, state: current, session: direct, source: "ACTIVE" as const }
  const occurrence = current.activePlan.sessions.find(s => s.day === link.data.sessionDay && s.slot === link.data.sessionSlot)
  if (!occurrence) return null
  const retained = new Map<string, PlanBetaStateV3>()
  for (const value of archivedPlans) {
    const state = planBetaStateV3Schema.safeParse(value)
    if (state.success) retained.set(fingerprint(state.data), state.data)
  }
  let cursor = current
  const visited = new Set<string>()
  while (true) {
    const receipt = cycleChange(cursor)
    if (!receipt || visited.has(receipt.baseStateFingerprint)) return null
    visited.add(receipt.baseStateFingerprint)
    const previous = verifiedPredecessor(cursor, retained)
    if (!previous) return null
    const previousSession = previous.activePlan.sessions.find(s => s.day === link.data.sessionDay && s.slot === link.data.sessionSlot)
    if (!previousSession || fingerprint(previousSession) !== fingerprint(occurrence)) return null
    const original = resolveCurrentPlannedSession(previous, link.data)
    if (original && linkedAfterActivation(previous, link.data.linkedAt)
      && Date.parse(link.data.linkedAt) <= Date.parse(receipt.acceptedAt)) return { kind: "matched" as const, state: previous, session: original, source: "ARCHIVED" as const }
    cursor = previous
  }
}
