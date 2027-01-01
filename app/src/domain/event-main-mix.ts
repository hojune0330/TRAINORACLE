import type { ExperienceBand, PlannedEnergyIntent, QualityEnergyIntent } from "@impl/plan-generator/types"
import { canonicalPaceDistance } from "@impl/prescription/record-pace"

type Runner = { readonly eventDistanceM: number; readonly experienceBand: ExperienceBand }

// Cycle contract 14.3, owner decision 2026-12-15: a default purpose for a first quick plan, not a pace estimate.
export function noRecordMainFocus(distance: number, experience: ExperienceBand): PlannedEnergyIntent {
  if (experience === "NEW_TO_RUNNING") return "MIXED_INTENT"
  switch (canonicalPaceDistance(distance)) {
    case 3000: case 5000: return "VO2_INTENT"
    case 10000: case 21097.5: case 42195: return "LT_INTENT"
    default: return "MIXED_INTENT"
  }
}

/** What the other hard day trains. Reviews of middle-distance (PMC8363530) and long-distance (PMC8975965) training
 * describe weeks that hold more than one kind of hard session; neither tested this exact pair, so the pairing is ours.
 * Half and marathon stay on threshold work: their second day would be race pace, which needs a record. */
export function secondMainFocus({ eventDistanceM, experienceBand }: Runner): QualityEnergyIntent | undefined {
  if (experienceBand === "NEW_TO_RUNNING") return
  switch (canonicalPaceDistance(eventDistanceM)) {
    // Short hard repeats are reviewed for experienced runners only.
    case 800: return experienceBand === "EXPERIENCED" ? "GLY_INTENT" : "VO2_INTENT"
    case 1500: case 10000: return "VO2_INTENT"
    case 3000: case 5000: return "LT_INTENT"
    default: return
  }
}

export function eventMixAllowed(intake: Runner & {
  readonly trainingFocus: PlannedEnergyIntent; readonly selectedDetailedTemplateRef: unknown; readonly firstQualityOnly?: true | undefined
}): boolean {
  return !intake.selectedDetailedTemplateRef && !intake.firstQualityOnly && secondMainFocus(intake) !== undefined
    && intake.trainingFocus === noRecordMainFocus(intake.eventDistanceM, intake.experienceBand)
}

/** The runner picked the purpose, so every hard day follows it, even when it equals the event's default. */
export function withOwnFocus<T extends { readonly eventMix?: true | undefined }>(draft: T, trainingFocus: PlannedEnergyIntent) {
  const { eventMix: _default, ...rest } = draft
  return { ...rest, trainingFocus }
}
