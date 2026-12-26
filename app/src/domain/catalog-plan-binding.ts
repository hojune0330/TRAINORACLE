import { canonicalJsonFingerprint, rebindCandidatePairIdentity } from "@impl/plan-generator/candidate-identity"
import { isVerifiedPlanCandidate } from "@impl/plan-generator/adaptation"
import { isInitialCandidatePair } from "@impl/plan-generator/support-only-candidate-pair"
import { bindCatalogSession } from "@impl/prescription/catalog-session-binding"
import { copyWorkoutCalculationInputs, type WorkoutCalculationInputs } from "@impl/prescription/all-workout-calculator"
import type { PlanGenerationSuccess, PlanSession } from "@impl/plan-generator/types"
import { carryWeekLimit, weekLimit } from "./plan-week-limit"

// Only retain transitions for successor previews, including multi-session pace edits.
type Edit = { fingerprint: string; parent?: PlanGenerationSuccess; replay?: (base: PlanGenerationSuccess) => PlanGenerationSuccess | null }
const previews = new WeakMap<PlanGenerationSuccess, Edit>()
const fingerprint = (plan: PlanGenerationSuccess) => canonicalJsonFingerprint("cycle-preview-v1", plan)

export function trackCyclePreview(plan: PlanGenerationSuccess) {
  if (!previews.has(plan)) previews.set(plan, { fingerprint: fingerprint(plan) })
}

export function isCatalogEditOf(next: PlanGenerationSuccess, original: PlanGenerationSuccess): boolean {
  let current: PlanGenerationSuccess | undefined = next
  while (current) {
    const edit = previews.get(current)
    if (!edit || edit.fingerprint !== fingerprint(current)) return false
    if (current === original) return true
    current = edit.parent
  }
  return false
}

// Replay choices through the normal binder, never by copying a prescription into a new pair.
export function replayCycleChoices(previous: PlanGenerationSuccess, refreshed: PlanGenerationSuccess) {
  const edits: NonNullable<Edit["replay"]>[] = []
  let current = previous
  while (true) {
    const edit = previews.get(current)
    if (!edit || edit.fingerprint !== fingerprint(current)) return null
    if (!edit.parent) break
    if (!edit.replay) return null
    edits.push(edit.replay)
    current = edit.parent
  }
  let next = refreshed
  for (const replay of edits.reverse()) {
    const rebound = replay(next)
    if (!rebound) return null
    next = rebound
  }
  return carryWeekLimit(next, weekLimit(previous)) ? next : null
}

export function replaceCandidateCatalogWorkout(generated: PlanGenerationSuccess, address: { day: number; slot: "AM" | "PM" },
  id: string, inputs: WorkoutCalculationInputs, acceptLongerDuration = false,
  scope: "BOTH" | "BALANCED_EASY_ONLY" = "BOTH"): PlanGenerationSuccess | null {
  const candidates = generated.candidates.map(candidate => {
    if (candidate.eventDistanceM !== inputs.eventDistanceM || !candidate.candidateId.includes(`:${inputs.experience.toLowerCase()}:`)) return null
    const index = candidate.sessions.findIndex(s => s.day === address.day && s.slot === address.slot)
    if (index < 0) return null
    const selected = candidate.sessions[index]!
    if (id.endsWith("-LOWER") && (selected.prescription.kind !== "RPE_TIME_RANGE"
      || selected.prescription.catalogWorkout?.catalogId !== id)) return null
    if (scope === "BALANCED_EASY_ONLY") {
      if (selected.role !== "EASY" || selected.plannedEnergyIntent !== "BASE_INTENT" || acceptLongerDuration) return null
      if (candidate.kind === "CONSERVATIVE") return candidate
    }
    const replacement = bindCatalogSession(selected, id, inputs, acceptLongerDuration)
    if (!replacement) return null
    return { ...candidate, sessions: candidate.sessions.map((s, i) => i === index ? replacement : s) }
  })
  const params = copyWorkoutCalculationInputs(inputs)
  return rebindEdit(generated, address, candidates,
    base => replaceCandidateCatalogWorkout(base, address, id, params, acceptLongerDuration, scope))
}

// A and B may use different breaks. Rebind them independently in one edit,
// without registering an intermediate pair that removes either runner's walks.
export function shortenEasyPair(plan: PlanGenerationSuccess, address: { day: number; slot: "AM" | "PM" },
  ids: readonly [string, string]): PlanGenerationSuccess | null {
  const choices = [ids[0], ids[1]] as const
  const candidates = plan.candidates.map((candidate, i) => {
    const source = candidate.sessions.find(s => s.day === address.day && s.slot === address.slot)
    if (source?.role !== "EASY" || source.plannedEnergyIntent !== "BASE_INTENT" ||
      source.prescription.kind !== "RPE_TIME_RANGE") return null
    const binding = source.prescription.catalogWorkout
    if (!binding || binding.acceptedDurationSeconds || binding.inputs.confirmedRequirements.length) return null
    if (binding.catalogId === choices[i]) return candidate
    const replacement = bindCatalogSession(source, choices[i]!, binding.inputs)
    if (!replacement || replacement.prescription.kind !== "RPE_TIME_RANGE" ||
       replacement.prescription.durationMinutes.maximum >= source.prescription.durationMinutes.maximum ||
       replacement.prescription.rpe.minimum > source.prescription.rpe.minimum ||
       replacement.prescription.rpe.maximum > source.prescription.rpe.maximum) return null
    return { ...candidate, sessions: candidate.sessions.map(s => s === source ? replacement : s) }
  })
  return rebindEdit(plan, address, candidates, base => shortenEasyPair(base, address, choices))
}

/** Give one easy day the run its own plan already uses on another easy day. The two
 * plans use different runs, so a single workout id cannot restore both. */
export function restoreCandidateEasyRun(generated: PlanGenerationSuccess, address: { day: number; slot: "AM" | "PM" },
  isOrdinary: (session: PlanSession) => boolean): PlanGenerationSuccess | null {
  const candidates = generated.candidates.map(candidate => {
    const index = candidate.sessions.findIndex(s => s.day === address.day && s.slot === address.slot && s.role === "EASY")
    if (index < 0) return null
    for (const other of candidate.sessions) {
      const binding = other.prescription.kind === "RPE_TIME_RANGE" ? other.prescription.catalogWorkout : undefined
      if (other === candidate.sessions[index] || other.role !== "EASY" || !binding || !isOrdinary(other)) continue
      const replacement = bindCatalogSession(candidate.sessions[index]!, binding.catalogId, binding.inputs)
      if (replacement) return { ...candidate, sessions: candidate.sessions.map((s, i) => i === index ? replacement : s) }
    }
    return null
  })
  return rebindEdit(generated, address, candidates, base => restoreCandidateEasyRun(base, address, isOrdinary))
}

function rebindEdit(generated: PlanGenerationSuccess, address: { day: number; slot: "AM" | "PM" },
  candidates: readonly (PlanGenerationSuccess["candidates"][number] | null)[], again: NonNullable<Edit["replay"]>): PlanGenerationSuccess | null {
  const first = candidates[0], second = candidates[1]
  if (!first || !second || candidates.length !== 2) return null
  const pair = rebindCandidatePairIdentity([first, second])
  if (!pair.every(isVerifiedPlanCandidate) || !isInitialCandidatePair(pair[0], pair[1])) return null
  const next = { ...generated, candidates: pair, pairId: pair[0].pairId }
  if (!carryWeekLimit(next, weekLimit(generated))) return null
  const preview = previews.get(generated)
  if (preview && preview.fingerprint === fingerprint(generated)) {
    const position = { day: address.day, slot: address.slot }
    const slotIdentity = (plan: PlanGenerationSuccess) => canonicalJsonFingerprint("cycle-edit-slot", plan.candidates.map(c =>
      [c.kind, c.sessions.find(s => s.day === position.day && s.slot === position.slot)]))
    const before = slotIdentity(generated)
    previews.set(next, { fingerprint: fingerprint(next), parent: generated,
      replay: base => before === slotIdentity(base) ? again(base) : null })
  }
  return next
}
