import { canonicalJsonFingerprint, rebindCandidatePairIdentity } from "@impl/plan-generator/candidate-identity"
import { isVerifiedPlanCandidate } from "@impl/plan-generator/adaptation"
import { isInitialCandidatePair } from "@impl/plan-generator/support-only-candidate-pair"
import { bindCatalogSession } from "@impl/prescription/catalog-session-binding"
import { copyWorkoutCalculationInputs, type WorkoutCalculationInputs } from "@impl/prescription/all-workout-calculator"
import type { PlanGenerationSuccess } from "@impl/plan-generator/types"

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
  return next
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
  const first = candidates[0], second = candidates[1]
  if (!first || !second || candidates.length !== 2) return null
  const pair = rebindCandidatePairIdentity([first, second])
  if (!pair.every(isVerifiedPlanCandidate) || !isInitialCandidatePair(pair[0], pair[1])) return null
  const next = { ...generated, candidates: pair, pairId: pair[0].pairId }
  const preview = previews.get(generated)
  if (preview && preview.fingerprint === fingerprint(generated)) {
    const position = { day: address.day, slot: address.slot }
    const params = copyWorkoutCalculationInputs(inputs)
    const slotIdentity = (plan: PlanGenerationSuccess) => canonicalJsonFingerprint("cycle-edit-slot", plan.candidates.map(c =>
      [c.kind, c.sessions.find(s => s.day === position.day && s.slot === position.slot)]))
    const before = slotIdentity(generated)
    previews.set(next, { fingerprint: fingerprint(next), parent: generated,
      replay: base => before === slotIdentity(base)
        ? replaceCandidateCatalogWorkout(base, position, id, params, acceptLongerDuration, scope) : null })
  }
  return next
}
