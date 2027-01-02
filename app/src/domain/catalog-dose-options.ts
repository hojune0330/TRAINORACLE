import { canonicalJsonFingerprint } from "@impl/plan-generator/candidate-identity"
import { BINDABLE_WORKOUT_CATALOG, catalogSourceMatches, verifyCalculatedWorkout, type CalculatedWorkout, type WorkoutCatalogEntry } from "@impl/prescription/all-workout-calculator"
import { bindCatalogSession, catalogRpe, resolveCatalogBinding } from "@impl/prescription/catalog-session-binding"
import type { PlanSession } from "@impl/plan-generator/types"
import { canonicalPaceDistance } from "@impl/prescription/record-pace"
import type { SequenceNodeV3 } from "@impl/prescription/sequence-v3"

const same = (a: unknown, b: unknown) => canonicalJsonFingerprint("catalog-cycle-comparison-v1", a)
  === canonicalJsonFingerprint("catalog-cycle-comparison-v1", b)

function nonIncreasing(a: number | null, b: number | null): boolean {
  return a === null || b === null ? a === b : a <= b
}

function lowerNodes(next: readonly SequenceNodeV3[], prior: readonly SequenceNodeV3[]): boolean {
  if (next.length !== prior.length) return false
  return next.every((node, i) => {
    const old = prior[i]!
    if (node.kind !== old.kind || node.repeatCount > old.repeatCount) return false
    for (const position of ["recoveryBetweenRepeats", "recoveryAfter"] as const) {
      const left = node[position], right = old[position]
      if (left.length !== right.length || left.some((r, j) => {
        const p = right[j]!
        return r.mode !== p.mode || !nonIncreasing(p.seconds, r.seconds)
          || !nonIncreasing("distanceM" in p ? p.distanceM : null, "distanceM" in r ? r.distanceM : null)
      })) return false
    }
    if (node.kind === "group" && old.kind === "group") return node.repeatUnit === old.repeatUnit && lowerNodes(node.children, old.children)
    if (node.kind !== "segment" || old.kind !== "segment") return false
    return node.role === old.role && node.work.kind === old.work.kind
      && nonIncreasing(node.work.durationSeconds, old.work.durationSeconds) && nonIncreasing(node.work.distanceM, old.work.distanceM)
  })
}

function dose(workout: CalculatedWorkout) {
  const work = workout.steps.filter(s => s.phase === "main" && s.kind === "WORK")
  return { count: work.length, distance: workout.totals.knownMainDistanceM,
    minimum: work.reduce((sum, s) => sum + s.seconds!.minimum, 0),
    maximum: work.reduce((sum, s) => sum + s.seconds!.maximum, 0) }
}

/** Preview only. Missing times are never treated as zero or as evidence of a reduction. */
export function catalogDosePreview(workout: CalculatedWorkout) {
  if (!workout.totals.seconds || workout.unresolved.length || workout.steps.some(s => !s.seconds)) return null
  const work = dose(workout)
  if (!work.count) return null
  return { work, rpe: catalogRpe(workout), total: workout.totals.seconds }
}

export function bounded(next: CalculatedWorkout, prior: CalculatedWorkout): boolean {
  if (!next.totals.seconds || !prior.totals.seconds || next.unresolved.length || prior.unresolved.length
    || next.unavailable.length || prior.unavailable.length || next.inputs.experience !== prior.inputs.experience
    || canonicalPaceDistance(next.inputs.eventDistanceM) !== canonicalPaceDistance(prior.inputs.eventDistanceM)) return false
  const a = dose(next), b = dose(prior), rpe = catalogRpe(next), oldRpe = catalogRpe(prior)
  return next.totals.seconds.minimum <= prior.totals.seconds.minimum && next.totals.seconds.maximum <= prior.totals.seconds.maximum
    && rpe.minimum <= oldRpe.minimum && rpe.maximum <= oldRpe.maximum
    && a.count <= b.count && a.distance <= b.distance && a.minimum <= b.minimum && a.maximum <= b.maximum
    && nonIncreasing(next.totals.mainDistanceM, prior.totals.mainDistanceM)
}

function safeLower(next: CalculatedWorkout, prior: CalculatedWorkout, entry: WorkoutCatalogEntry, oldEntry: WorkoutCatalogEntry): boolean {
  if (!bounded(next, prior) || !entry.reviewRef || entry.hold || entry.methodGroup !== oldEntry.methodGroup || entry.family !== oldEntry.family
    || !same(next.inputs.paceReferences ?? [], prior.inputs.paceReferences ?? [])
    || !entry.sequence || !oldEntry.sequence || !same(entry.sequence.warmup, oldEntry.sequence.warmup)
    || !same(entry.sequence.cooldown, oldEntry.sequence.cooldown) || !lowerNodes(entry.sequence.main, oldEntry.sequence.main)) return false
  const distinct = (workout: CalculatedWorkout, kind: "WORK" | "RECOVERY") => [...new Map(workout.steps
    .filter(s => s.phase === "main" && s.kind === kind).map(s => [s.segmentId, s])).values()]
  for (const kind of ["WORK", "RECOVERY"] as const) {
    const left = distinct(next, kind), right = distinct(prior, kind)
    if (left.length !== right.length || left.some((s, i) => {
      const p = right[i]!
      // A lower total can hide a harder individual interval.
      if (kind === "WORK") {
        // Direct segment seconds are an exact target, not a reusable per-km pace.
        if (p.targetModel === "EXPLICIT_SEGMENT_SECONDS"
          && (p.distanceM !== s.distanceM || !same(p.seconds, s.seconds))) return true
        const effort = catalogRpe({ ...next, steps: [s] }), previous = catalogRpe({ ...prior, steps: [p] })
        if (effort.minimum > previous.minimum || effort.maximum > previous.maximum
          || !s.seconds || !p.seconds || s.seconds.minimum > p.seconds.minimum || s.seconds.maximum > p.seconds.maximum) return true
      }
      return s.intent !== p.intent || s.modality !== p.modality || s.terrain !== p.terrain || s.targetModel !== p.targetModel
        || s.referenceRecordId !== p.referenceRecordId || s.referenceEventDistanceM !== p.referenceEventDistanceM
        || !same(s.paceSecondsPerKm, p.paceSecondsPerKm)
        || kind === "RECOVERY" && (s.instruction !== p.instruction || !s.seconds || !p.seconds
          || s.seconds.minimum < p.seconds.minimum || s.seconds.maximum < p.seconds.maximum)
    })) return false
  }
  const a = dose(next), b = dose(prior)
  return a.minimum < b.minimum && a.maximum < b.maximum
    && next.totals.seconds!.maximum < prior.totals.seconds!.maximum
}

/** Only compare re-calculated, eligible options. A different method is never a reduction. */
export function reviewedLowerOption<T extends { calculation: CalculatedWorkout }>(
  current: CalculatedWorkout, resolve: (id: string) => T | null, prior = current,
): T | undefined {
  const entry = BINDABLE_WORKOUT_CATALOG.find(e => e.id === current.catalogId && e.fingerprint === current.catalogFingerprint)
  if (!entry?.reviewRef || entry.hold || !entry.sequence || current.unresolved.length
    || prior.catalogFingerprint !== current.catalogFingerprint || entry.id.endsWith("-LOWER")
    || !catalogSourceMatches(entry) || !verifyCalculatedWorkout(current) || (prior !== current && !verifyCalculatedWorkout(prior))) return undefined
  return BINDABLE_WORKOUT_CATALOG.filter(e => e.id !== entry.id && e.methodGroup === entry.methodGroup && e.family === entry.family
    && (!e.id.endsWith("-LOWER") || e.sourceFingerprint === entry.fingerprint))
    .flatMap(option => {
      const result = resolve(option.id)
      return result && result.calculation.catalogFingerprint === option.fingerprint && result.calculation.catalogId === option.id
        && catalogSourceMatches(option) && verifyCalculatedWorkout(result.calculation) && safeLower(result.calculation, current, option, entry)
        && (prior === current || safeLower(result.calculation, prior, option, entry)) ? [result] : []
    })
    // Nearest reviewed dose, not a score for physiological suitability.
    .sort((a, b) => dose(b.calculation).maximum - dose(a.calculation).maximum
      || dose(b.calculation).distance - dose(a.calculation).distance
      || dose(b.calculation).count - dose(a.calculation).count
      || b.calculation.totals.seconds!.maximum - a.calculation.totals.seconds!.maximum
      || a.calculation.catalogId.localeCompare(b.calculation.catalogId))[0]
}

/** The first reviewed workout of the same method and the same paces that fits the athlete's own time.
 * The one-step reductions are kept for work that was too hard, so they are never used here. */
export function shorterSessionWithin(base: PlanSession, current: CalculatedWorkout, prior: CalculatedWorkout, maximumSeconds: number) {
  const binding = base.prescription.kind === "RPE_TIME_RANGE" && base.prescription.catalogWorkout
  if (!binding || base.role !== "QUALITY" || binding.catalogId !== current.catalogId) return
  let from = current
  for (let step = 0; step < BINDABLE_WORKOUT_CATALOG.length; step++) {
    const next = reviewedLowerOption(from, id => {
      if (id.endsWith("-LOWER")) return null
      const session = bindCatalogSession(base, id, current.inputs, binding.acceptedDurationSeconds !== undefined)
      const bound = session?.prescription.kind === "RPE_TIME_RANGE" && session.prescription.catalogWorkout
      const calculation = bound && resolveCatalogBinding(bound)
      return session && calculation && bounded(calculation, prior) ? { session, calculation } : null
    })
    if (!next || next.calculation.totals.seconds!.maximum <= maximumSeconds) return next
    from = next.calculation
  }
}

// The proposed workout and the explanation of a saved workout must select
// the same nearest reviewed dose. Never infer a reduction from elapsed time.
export function reviewedLowerSession(base: PlanSession, current: CalculatedWorkout, prior = current) {
  const binding = base.prescription.kind === "RPE_TIME_RANGE" && base.prescription.catalogWorkout
  if (!binding || base.role !== "QUALITY" || binding.catalogId !== current.catalogId) return
  return reviewedLowerOption(current, id => {
    const session = bindCatalogSession(base, id, current.inputs, binding.acceptedDurationSeconds !== undefined)
    const next = session?.prescription.kind === "RPE_TIME_RANGE" && session.prescription.catalogWorkout
    const calculation = next && resolveCatalogBinding(next)
    return session && calculation ? { session, calculation } : null
  }, prior)
}

/** The nearest reviewed workout that this one is a reviewed reduction of. Same method, paces, recovery,
 * warm-up and effort; only the amount differs. The one-step reductions are never a step up. */
export function reviewedHigherSession(base: PlanSession, current: CalculatedWorkout) {
  const binding = base.prescription.kind === "RPE_TIME_RANGE" && base.prescription.catalogWorkout
  const entry = BINDABLE_WORKOUT_CATALOG.find(e => e.id === current.catalogId && e.fingerprint === current.catalogFingerprint)
  if (!binding || base.role !== "QUALITY" || binding.catalogId !== current.catalogId || !entry?.reviewRef || entry.hold
    || !entry.sequence || entry.id.endsWith("-LOWER") || !catalogSourceMatches(entry) || !verifyCalculatedWorkout(current)) return
  return BINDABLE_WORKOUT_CATALOG.filter(e => e.id !== entry.id && !e.id.endsWith("-LOWER") && e.reviewRef && !e.hold
    && e.methodGroup === entry.methodGroup && e.family === entry.family && catalogSourceMatches(e))
    .flatMap(option => {
      const session = bindCatalogSession(base, option.id, current.inputs, true)
      const bound = session?.prescription.kind === "RPE_TIME_RANGE" && session.prescription.catalogWorkout
      const calculation = bound && resolveCatalogBinding(bound)
      return session && calculation && verifyCalculatedWorkout(calculation)
        && safeLower(current, calculation, entry, option) ? [{ session, calculation }] : []
    })
    .sort((a, b) => dose(a.calculation).maximum - dose(b.calculation).maximum
      || a.calculation.totals.seconds!.maximum - b.calculation.totals.seconds!.maximum
      || a.calculation.catalogId.localeCompare(b.calculation.catalogId))[0]
}
