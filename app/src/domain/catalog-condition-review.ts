import { ALL_WORKOUT_CATALOG, BINDABLE_WORKOUT_CATALOG, calculateCatalogWorkout } from "@impl/prescription/all-workout-calculator"
import { LONG_RUN_MINIMUM_MINUTES, longRunId } from "@impl/prescription/catalog-longer-runs"
import { bindCatalogSession, catalogFamilyForIntent } from "@impl/prescription/catalog-session-binding"
import type { PlanGenerationSuccess } from "@impl/plan-generator/types"
import { isVerifiedPlanCandidate } from "@impl/plan-generator/adaptation"
import { isInitialCandidatePair } from "@impl/plan-generator/support-only-candidate-pair"
import type { PlanBetaIntake } from "./plan-beta-store"
import { replaceCandidateCatalogWorkout } from "./catalog-plan-binding"
import { secondMainFocus } from "./event-main-mix"
import { isLongRun, longRunDays } from "./long-run"
import { scheduleProblem } from "./plan-schedule"

const SPACE_REQUIREMENT = "ACCELERATION_AND_DECELERATION_SPACE"

export type CatalogConditionReview = {
  readonly pairId: string
  readonly day: number
  readonly slot: "AM" | "PM"
  readonly catalogId: string
  readonly catalogFingerprint: string
}
type ChoiceKind = PlanGenerationSuccess["candidates"][number]["kind"]
export type CatalogConditionRequest = CatalogConditionReview & {
  readonly candidateKind?: ChoiceKind
  readonly revision: number
  readonly startDate: string
  readonly accountScope: string | null
}

export type LongRunOption = CatalogConditionReview & { readonly seconds: number; readonly candidateKind: ChoiceKind }

// Discover a single replacement, not a week of long runs, best day first. A
// hypothetical answer is local to this search: only the runner may confirm it.
// Next to hard days the long run needs its own room; see long-run.ts.
export function longRunOptions(generated: PlanGenerationSuccess, intake: PlanBetaIntake,
  candidateKind: ChoiceKind = generated.candidates[0].kind, earliest = 1, minutes: number = LONG_RUN_MINIMUM_MINUTES): LongRunOption[] {
  if (intake.trainingFocus === "RECOVERY_INTENT" || intake.selectedDetailedTemplateRef ||
    intake.firstQualityOnly || intake.personalSchedule?.otherTrainingDates ||
    intake.secondSessionMode !== "SINGLE_SESSION_ONLY") return []
  const entry = BINDABLE_WORKOUT_CATALOG.find(e => e.id === longRunId(minutes))
  if (!entry || entry.hold || !entry.reviewRef || !entry.experience.includes(intake.experienceBand) ||
    entry.requirements.length !== 1 || entry.requirements[0] !== "RECENT_LONG_RUN_BASELINE" ||
    !generated.candidates.every(c => c.selectedEnergyIntent === intake.trainingFocus &&
      c.eventDistanceM === intake.eventDistanceM && isVerifiedPlanCandidate(c) &&
      c.sessions.every(s => {
        if (s.role === "REST") return true
        if (s.role === "QUALITY") return s.plannedEnergyIntent === intake.trainingFocus || (!!intake.eventMix && s.plannedEnergyIntent === secondMainFocus(intake))
        const binding = s.prescription.kind === "RPE_TIME_RANGE" && s.prescription.catalogWorkout
        return s.role === "EASY" && !isLongRun(s) && s.plannedEnergyIntent === "BASE_INTENT" && !!binding &&
          !binding.acceptedDurationSeconds && !binding.inputs.confirmedRequirements.length && !binding.inputs.fiveK &&
          !binding.inputs.segmentPaces.length && !binding.inputs.paceReferences?.length &&
          !binding.inputs.segmentSeconds?.length && !binding.inputs.recoverySeconds?.length
      })) || !isInitialCandidatePair(...generated.candidates)) return []
  const inputs = { eventDistanceM: intake.eventDistanceM, experience: intake.experienceBand,
    availableSeconds: null, confirmedRequirements: [...entry.requirements], fiveK: null, segmentPaces: [] }
  const calculation = calculateCatalogWorkout(entry.id, inputs)
  const seconds = calculation?.totals.seconds?.maximum
  if (!seconds || calculation?.unavailable.length || calculation?.unresolved.length) return []
  const options: LongRunOption[] = []
  const { sessions } = generated.candidates[0]
  for (const day of longRunDays(sessions, intake.requestedFrameLength, earliest)) {
    const slot = sessions.find(s => s.day === day && s.role === "EASY")?.slot
    if (slot !== "AM" && slot !== "PM") continue
    const proposal = replaceCandidateCatalogWorkout(generated, { day, slot }, entry.id, inputs, true)
    const selected = proposal?.candidates.find(c => c.kind === candidateKind)
    if (!selected || scheduleProblem(intake, selected.sessions)) continue
    options.push({ day, slot, seconds, candidateKind, pairId: generated.pairId, catalogId: entry.id, catalogFingerprint: entry.fingerprint })
  }
  return options
}

/** Discovery only. The editor must collect the actual answer before applying. */
export function findCatalogConditionReview(generated: PlanGenerationSuccess, intake: PlanBetaIntake): CatalogConditionReview | null {
  if (intake.selectedDetailedTemplateRef !== null || !generated.candidates.every(isVerifiedPlanCandidate)
    || !isInitialCandidatePair(...generated.candidates)) return null
  for (const session of generated.candidates[0].sessions) {
    if (session.role !== "QUALITY" || session.prescription.kind !== "RPE_TIME_RANGE" || session.prescription.catalogWorkout) continue
    const paired = generated.candidates.map(candidate => candidate.sessions.find(s => s.day === session.day && s.slot === session.slot))
    if (paired.length !== 2 || paired.some(s => !s || s.role !== "QUALITY" || s.prescription.kind !== "RPE_TIME_RANGE" || s.prescription.catalogWorkout)) continue
    for (const entry of ALL_WORKOUT_CATALOG) {
      if (entry.family !== catalogFamilyForIntent(session.plannedEnergyIntent) || entry.hold !== null
        || entry.requirements.length !== 1 || entry.requirements[0] !== SPACE_REQUIREMENT) continue
      // Hypothetical readiness never leaves this function as a confirmed input.
      const inputs = { eventDistanceM: intake.eventDistanceM, experience: intake.experienceBand,
        availableSeconds: null, confirmedRequirements: [SPACE_REQUIREMENT], fiveK: null, segmentPaces: [] }
      const calculation = calculateCatalogWorkout(entry.id, inputs)
      if (!calculation?.totals.seconds || calculation.unavailable.length) continue
      if (!paired.every(original => {
        if (!original || original.prescription.kind !== "RPE_TIME_RANGE") return false
        const bound = bindCatalogSession(original, entry.id, inputs)
        return bound?.prescription.kind === "RPE_TIME_RANGE"
          && bound.prescription.rpe.maximum <= original.prescription.rpe.maximum
          && bound.prescription.durationMinutes.maximum <= original.prescription.durationMinutes.maximum
      })) continue
      if (!replaceCandidateCatalogWorkout(generated, session, entry.id, inputs)) continue
      return { pairId: generated.pairId, day: session.day, slot: session.slot, catalogId: entry.id, catalogFingerprint: entry.fingerprint }
    }
  }
  return null
}
