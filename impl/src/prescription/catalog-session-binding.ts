import { ALL_WORKOUT_CATALOG, BINDABLE_WORKOUT_CATALOG, calculateCatalogWorkout, catalogMethodIdentity } from "./all-workout-calculator"
import type { CalculatedWorkout, WorkoutCalculationInputs } from "./all-workout-calculator"
import type { PlanSession, RpeTimeRange } from "../plan-generator/session-types"
import type { ExperienceBand, PlannedEnergyIntent } from "../plan-generator/types"
import { preferredCatalogEntries } from "./catalog-delivery"
import { canonicalJsonFingerprint } from "../plan-generator/candidate-identity"

export type CatalogSessionBinding = {
  readonly version: 1
  readonly catalogId: string
  readonly catalogFingerprint: string
  readonly calculationFingerprint: string
  readonly inputs: WorkoutCalculationInputs
  readonly originalEnvelope: { readonly rpe: RpeTimeRange["rpe"]; readonly durationMinutes: RpeTimeRange["durationMinutes"] }
  readonly acceptedDurationSeconds?: number
}
const family: Record<PlannedEnergyIntent, string> = { BASE_INTENT: "BASE", RECOVERY_INTENT: "REC", LT_INTENT: "LT",
  VO2_INTENT: "VO2", GLY_INTENT: "GLY", ATP_PC_INTENT: "ATP-PC", MIXED_INTENT: "MIX" }
export function catalogFamilyForIntent(intent: PlannedEnergyIntent): string { return family[intent] }
export function resolveCatalogBinding(binding: CatalogSessionBinding): CalculatedWorkout | null {
  try {
    if (Object.keys(binding).sort().join() !== ["calculationFingerprint", "catalogFingerprint", "catalogId", "inputs", "originalEnvelope", "version",
      ...(binding.acceptedDurationSeconds === undefined ? [] : ["acceptedDurationSeconds"])].sort().join() || binding.version !== 1) return null
    const range = (v: unknown, max: number) => {
      const r = v as { minimum: number; maximum: number }
      return r && Object.keys(r).sort().join() === "maximum,minimum" && Number.isFinite(r.minimum) && Number.isFinite(r.maximum)
        && r.minimum > 0 && r.maximum >= r.minimum && r.maximum <= max
    }
    if (Object.keys(binding.originalEnvelope).sort().join() !== "durationMinutes,rpe"
      || !range(binding.originalEnvelope.rpe, 10) || !range(binding.originalEnvelope.durationMinutes, 1440)) return null
    const result = calculateCatalogWorkout(binding.catalogId, binding.inputs)
    if (!result || result.unavailable.length || result.catalogFingerprint !== binding.catalogFingerprint
      || result.fingerprint !== binding.calculationFingerprint || result.totals.seconds === null
      || binding.inputs.availableSeconds !== (binding.acceptedDurationSeconds ?? binding.originalEnvelope.durationMinutes.maximum * 60)) return null
    if (binding.acceptedDurationSeconds !== undefined && (binding.acceptedDurationSeconds !== result.totals.seconds.maximum
      || binding.acceptedDurationSeconds <= binding.originalEnvelope.durationMinutes.maximum * 60)) return null
    return result
  } catch { return null }
}
export function catalogRpe(workout: CalculatedWorkout): { minimum: number; maximum: number } {
  const ranges = workout.steps.filter(s => s.phase === "main" && s.kind === "WORK").map(s => {
    const match = s.instruction.match(/RPE\s*(\d+)(?:[~\-](\d+))?/)
    return match ? [Number(match[1]), Number(match[2] ?? match[1])] : ["ATP-PC", "ATP_PC"].includes(s.intent) ? [8, 9]
      : s.intent === "LT" ? [6, 7] : s.intent === "VO2" ? [7, 8] : s.intent === "GLY" ? [8, 9]
        : s.intent === "STEADY" ? [5, 5] : s.intent === "REC" ? [1, 2] : s.intent === "BASE" ? [3, 4] : [6, 7]
  })
  return { minimum: Math.min(...ranges.map(r => r[0]!)), maximum: Math.max(...ranges.map(r => r[1]!)) }
}
export function isValidCatalogSession(session: PlanSession): boolean {
  if (session.prescription.kind !== "RPE_TIME_RANGE" || !session.prescription.catalogWorkout) return true
  const binding = session.prescription.catalogWorkout
  const result = resolveCatalogBinding(binding)
  if (!result?.totals.seconds) return false
  const entry = BINDABLE_WORKOUT_CATALOG.find(e => e.id === result.catalogId)!
  const rpe = catalogRpe(result)
  const ceiling = { NEW_TO_RUNNING: { QUALITY: 30, EASY: 35 }, DEVELOPING: { QUALITY: 40, EASY: 45 }, EXPERIENCED: { QUALITY: 50, EASY: 60 } }[binding.inputs.experience]
  return entry.family === family[session.plannedEnergyIntent]
    && session.role !== "REST" && binding.originalEnvelope.durationMinutes.maximum <= ceiling[session.role]
    && (session.role !== "EASY" || rpe.maximum <= binding.originalEnvelope.rpe.maximum)
    && (session.role === "EASY" ? ["BASE", "REC"].includes(entry.family) : !["BASE", "REC", "OFF"].includes(entry.family))
    && session.prescription.durationMinutes.minimum === result.totals.seconds.minimum / 60
    && session.prescription.durationMinutes.maximum === result.totals.seconds.maximum / 60
    && session.prescription.rpe.minimum === rpe.minimum && session.prescription.rpe.maximum === rpe.maximum
}
function doseTargets(inputs: WorkoutCalculationInputs) {
  const byId = <T extends { segmentId: string }>(rows?: readonly T[]) =>
    [...(rows ?? [])].sort((a,b) => a.segmentId.localeCompare(b.segmentId))
  const record = inputs.fiveK
  return canonicalJsonFingerprint("catalog-dose-targets-v1", {
    experience: inputs.experience, event: inputs.eventDistanceM,
    fiveK: record && { recordId: record.recordId, seconds: record.seconds, achievedAt: record.achievedAt },
    references: byId(inputs.paceReferences), paces: byId(inputs.segmentPaces),
    seconds: byId(inputs.segmentSeconds), recovery: byId(inputs.recoverySeconds),
  })
}

export function bindCatalogSession(session: PlanSession, id: string, inputs: WorkoutCalculationInputs, acceptLongerDuration = false): PlanSession | null {
  if (session.role === "REST" || session.prescription.kind !== "RPE_TIME_RANGE") return null
  const current = session.prescription.catalogWorkout
  // Editing pace or another detail of the same workout is not a new long-run decision.
  if (current?.catalogId === id && current.inputs.longRunStop &&
    current.inputs.longRunStop.maximumMeters !== inputs.longRunStop?.maximumMeters) return null
  const originalEnvelope = session.prescription.catalogWorkout?.originalEnvelope
    ?? { rpe: session.prescription.rpe, durationMinutes: session.prescription.durationMinutes }
  const preview = acceptLongerDuration ? calculateCatalogWorkout(id, { ...inputs, availableSeconds: null }) : null
  const acceptedDurationSeconds = preview?.totals.seconds && preview.totals.seconds.maximum > originalEnvelope.durationMinutes.maximum * 60
    ? preview.totals.seconds.maximum : undefined
  const result = calculateCatalogWorkout(id, { ...inputs, availableSeconds: acceptedDurationSeconds ?? originalEnvelope.durationMinutes.maximum * 60 })
  if (!result || result.unavailable.length || !result.totals.seconds || result.totals.seconds.minimum <= 0) return null
  // A first transition to an adaptation-only dose is not a free catalog swap.
  // Later edits to that exact binding retain their own pace and time review gates.
  if (id.endsWith("-LOWER")) {
    const previous = session.prescription.catalogWorkout
    const prior = previous && resolveCatalogBinding(previous)
    if (!prior?.totals.seconds) return null
    if (prior.catalogId !== id) {
      const child = BINDABLE_WORKOUT_CATALOG.find(e => e.id === id)
      if (child?.sourceFingerprint !== prior.catalogFingerprint || doseTargets(prior.inputs) !== doseTargets(result.inputs)
        || result.totals.seconds.maximum >= prior.totals.seconds.maximum) return null
    }
  }
  const bound: PlanSession = { ...session, prescription: { kind: "RPE_TIME_RANGE", rpe: catalogRpe(result),
    durationMinutes: { minimum: result.totals.seconds.minimum / 60, maximum: result.totals.seconds.maximum / 60 },
    catalogWorkout: { version: 1, catalogId: id, catalogFingerprint: result.catalogFingerprint,
      calculationFingerprint: result.fingerprint, inputs: result.inputs, originalEnvelope,
      ...(acceptedDurationSeconds === undefined ? {} : { acceptedDurationSeconds }) } } }
  return isValidCatalogSession(bound) ? bound : null
}

/** Exact, record-free choices for one unbound MAIN. Confirmation belongs to this slot,
 * not a global generation flag. No experience, work time or recovery is inferred. */
export function initialCatalogMainOptions(session: PlanSession, eventDistanceM: number, experience: ExperienceBand,
  confirmedRequirements: readonly string[] = []): readonly PlanSession[] {
  if (session.role !== "QUALITY" || session.prescription.kind !== "RPE_TIME_RANGE" || session.prescription.catalogWorkout) return []
  const inputs: WorkoutCalculationInputs = { eventDistanceM, experience, availableSeconds: null,
    confirmedRequirements, fiveK: null, segmentPaces: [] }
  const methods = new Map<string, PlanSession>()
  for (const entry of ALL_WORKOUT_CATALOG.filter(e => e.family === family[session.plannedEnergyIntent])) {
    const bound = bindCatalogSession(session, entry.id, inputs, true)
    if (!bound || bound.prescription.kind !== "RPE_TIME_RANGE") continue
    const identity = catalogMethodIdentity(entry), existing = methods.get(identity)
    if (existing?.prescription.kind === "RPE_TIME_RANGE"
      && existing.prescription.durationMinutes.maximum <= bound.prescription.durationMinutes.maximum) continue
    methods.set(identity, bound)
  }
  const options = [...methods.values()], durationMaximum = session.prescription.durationMinutes.maximum
  const withinEnvelope = options.filter(option => option.prescription.kind === "RPE_TIME_RANGE"
    && option.prescription.durationMinutes.maximum <= durationMaximum)
  const shortest = Math.min(...options.map(option => (option.prescription as RpeTimeRange).durationMinutes.maximum))
  return withinEnvelope.length ? withinEnvelope : options.filter(option =>
    (option.prescription as RpeTimeRange).durationMinutes.maximum === shortest)
}

/** The same eligible defaults drive generation and comparisons before selection. */
export function preferredInitialMains(session: PlanSession, eventDistanceM: number, experience: ExperienceBand) {
  const options = initialCatalogMainOptions(session, eventDistanceM, experience)
  const ids = new Set(options.flatMap(option => option.prescription.kind === "RPE_TIME_RANGE"
    && option.prescription.catalogWorkout ? [option.prescription.catalogWorkout.catalogId] : []))
  const preferredIds = new Set(preferredCatalogEntries(ALL_WORKOUT_CATALOG.filter(entry => ids.has(entry.id))).map(entry => entry.id))
  return options.filter(option => option.prescription.kind === "RPE_TIME_RANGE"
    && option.prescription.catalogWorkout && preferredIds.has(option.prescription.catalogWorkout.catalogId))
}

// Use the whole catalog workout, not the nominal time of its main set.
function timedMain(session: PlanSession) {
  if (session.role !== "QUALITY" || session.prescription.kind !== "RPE_TIME_RANGE") return null
  const binding = session.prescription.catalogWorkout
  const workout = binding && resolveCatalogBinding(binding)
  if (!workout?.totals.seconds || workout.unresolved.length || workout.unavailable.length) return null
  const work = workout.steps.filter(step => step.phase === "main" && step.kind === "WORK")
  if (!work.length || work.some(step => !step.seconds || step.distanceM !== null || step.paceSecondsPerKm !== null)) return null
  const modes = new Set(work.map(step => JSON.stringify([step.intent, step.modality, step.terrain, step.targetModel])))
  if (modes.size !== 1) return null
  const rests = workout.steps.filter(step => step.phase === "main" && step.kind === "RECOVERY")
  if (rests.some(step => !step.seconds) || workout.steps.some(step =>
    step.phase === "main" && step.kind !== "WORK" && step.kind !== "RECOVERY")) return null
  return {
    seconds: workout.totals.seconds.maximum,
    mode: modes.values().next().value,
    work: work.reduce((sum, step) => sum + step.seconds!.maximum, 0),
    longest: Math.max(...work.map(step => step.seconds!.maximum)),
    rests: rests.map(step => ({ minimum: step.seconds!.minimum, maximum: step.seconds!.maximum, mode: step.modality })),
    surroundings: workout.steps.filter(step => step.phase !== "main").map(step =>
      [step.phase, step.kind, step.seconds, step.distanceM, step.modality, step.targetModel, step.instruction]),
    effort: session.prescription.rpe,
  }
}

/** Different break patterns are not equivalent doses. Return both methods
 * for review in a fixed order, without choosing the shorter one by default. */
export function firstTempoContrast(preferred: readonly PlanSession[]) {
  if (preferred.length !== 2) return
  const method = (group: string) => preferred.find(option => {
    if (option.plannedEnergyIntent !== "LT_INTENT" || option.prescription.kind !== "RPE_TIME_RANGE") return false
    const binding = option.prescription.catalogWorkout
    return binding && !binding.acceptedDurationSeconds &&
      ALL_WORKOUT_CATALOG.some(entry => entry.id === binding.catalogId && entry.methodGroup === group)
  })
  const split = method("LT:LONG_SPLIT"), continuous = method("LT:CONTINUOUS")
  if (!split || !continuous) return
  const a = timedMain(split), b = timedMain(continuous)
  if (!a || !b || !a.rests.length || b.rests.length || a.mode !== b.mode ||
      a.effort.minimum !== b.effort.minimum || a.effort.maximum !== b.effort.maximum ||
      a.work > b.work || a.longest >= b.longest || a.seconds > b.seconds ||
      JSON.stringify(a.surroundings) !== JSON.stringify(b.surroundings)) return
  return { CRUISE: split, TEMPO: continuous }
}

/** A manual alternative, never part of default rotation. Keep the same
 * amount of fast running and all the original jog breaks. A set break
 * adds time, so the caller still has to fit the full plan and ask first. */
export function splitIntervalContrast(original: PlanSession) {
  if (original.plannedEnergyIntent !== "VO2_INTENT" || original.prescription.kind !== "RPE_TIME_RANGE") return
  const binding = original.prescription.catalogWorkout
  if (!binding || binding.acceptedDurationSeconds || !ALL_WORKOUT_CATALOG.some(e =>
    e.id === binding.catalogId && e.methodGroup === "VO2:TWO_MINUTE" && !e.hold && e.reviewRef)) return
  const before = timedMain(original)
  const jog = before?.rests[0]
  if (!before || !jog || jog.mode !== "JOG" || jog.maximum !== jog.minimum ||
    before.rests.some(r => r.mode !== jog.mode || r.minimum !== jog.minimum || r.maximum !== jog.maximum)) return
  const choices = []
  for (const entry of ALL_WORKOUT_CATALOG) {
    if (entry.methodGroup !== "VO2:CLUSTERED_INTERVALS" || entry.hold || !entry.reviewRef || entry.requirements.length) continue
    const next = bindCatalogSession(original, entry.id, binding.inputs)
    const after = next && timedMain(next)
    if (!next || !after || after.mode !== before.mode || after.work !== before.work ||
      after.longest >= before.longest || after.effort.minimum !== before.effort.minimum ||
      after.effort.maximum !== before.effort.maximum || JSON.stringify(after.surroundings) !== JSON.stringify(before.surroundings)) continue
    const halfway = (after.rests.length - 1) / 2
    const pause = after.rests[halfway]
    if (!pause || pause.mode !== "WALK_OR_STAND" || pause.minimum !== pause.maximum || pause.minimum < jog.maximum ||
      after.rests.length - 1 < before.rests.length ||
      !after.rests.every((r, i) => i === halfway || r.mode === jog.mode && r.minimum === jog.minimum && r.maximum === jog.maximum)) continue
    choices.push({ next, jog: jog.maximum, pause: pause.maximum, perSet: halfway + 1 })
  }
  return choices.length === 1 ? choices[0] : undefined
}

function fitInitialMain(preferred: readonly PlanSession[], position: number, seconds: number | undefined): PlanSession {
  const original = preferred[position]!
  if (seconds === undefined || !Number.isFinite(seconds) || seconds <= 0 || preferred.length < 2) return original
  const prior = timedMain(original)
  if (!prior || prior.seconds <= seconds) return original
  // Keep the same approved rotation. Never create a new dose to fill a time slot.
  for (let offset = 1; offset < preferred.length; offset++) {
    const alternative = preferred[(position + offset) % preferred.length]!
    const next = timedMain(alternative)
    if (!next || next.mode !== prior.mode || next.seconds > seconds || next.work > prior.work || next.longest > prior.longest
      || next.effort.minimum > prior.effort.minimum || next.effort.maximum > prior.effort.maximum
      || JSON.stringify(next.surroundings) !== JSON.stringify(prior.surroundings)
      || prior.rests.some((rest, i) => {
        const retained = next.rests[i]
        return !retained || retained.mode !== rest.mode || retained.minimum < rest.minimum || retained.maximum < rest.maximum
      })) continue
    return alternative
  }
  return original
}

/** Only new plans. Existing saved plans are never upgraded or rewritten on read. */
export function bindDefaultCatalogSessions(sessions: readonly PlanSession[], eventDistanceM: number, experience: ExperienceBand,
  seed: number, firstDayLimits?: ReadonlyMap<number, number>): readonly PlanSession[] {
  const hasDetailedMain = sessions.some(session => session.role === "QUALITY" && session.prescription.kind === "PACE_TARGET")
  let remainingMainOrdinal = 0
  return sessions.map(session => {
    if (session.prescription.kind !== "RPE_TIME_RANGE" || session.prescription.catalogWorkout) return session
    if (session.role === "QUALITY") {
      const preferred = preferredInitialMains(session, eventDistanceM, experience)
      // Moving the single legacy pace target must not also redraw its companion MAINs.
      const position = hasDetailedMain ? remainingMainOrdinal++ : session.day + (session.slot === "PM" ? 1 : 0)
      if (!preferred.length) return session
      const index = ((seed + position) % preferred.length + preferred.length) % preferred.length
      const budget = hasDetailedMain ? undefined : firstDayLimits?.get(session.day)
      return budget && sessions.every(s => s === session || s.day !== session.day || s.role === "REST")
        ? fitInitialMain(preferred, index, budget) : preferred[index]!
    }
    if (hasDetailedMain) return session
    const originalRpeMaximum = session.prescription.rpe.maximum
    const input: WorkoutCalculationInputs = { eventDistanceM, experience, availableSeconds: session.prescription.durationMinutes.maximum * 60,
      confirmedRequirements: [], fiveK: null, segmentPaces: [] }
    const options = ALL_WORKOUT_CATALOG.filter(e => e.family === family[session.plannedEnergyIntent])
      .flatMap(e => {
        const bound = bindCatalogSession(session, e.id, input)
        if (!bound || bound.prescription.kind !== "RPE_TIME_RANGE"
          || bound.prescription.rpe.maximum > originalRpeMaximum) return []
        return [bound]
      })
    // Same-day companion recovery remains short; no extra session or MAIN slot is added.
    if (!options.length) return session
    return [...options].sort((a, b) =>
      (b.prescription as RpeTimeRange).durationMinutes.maximum - (a.prescription as RpeTimeRange).durationMinutes.maximum)[0]!
  })
}
