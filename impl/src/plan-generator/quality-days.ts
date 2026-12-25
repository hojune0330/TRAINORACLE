import type { CanonicalPlanGenerationRequest, PlanProfile } from "./types"

export function plannedQualityDays(
  availableDays: readonly number[],
  experienceBand: PlanProfile["experienceBand"],
  selectedEnergyIntent: CanonicalPlanGenerationRequest["selectedEnergyIntent"],
): readonly number[] {
  if (selectedEnergyIntent === "RECOVERY_INTENT" || selectedEnergyIntent === "BASE_INTENT") {
    return Object.freeze([])
  }
  const firstQualityDay = availableDays[Math.min(1, availableDays.length - 1)]
  if (firstQualityDay === undefined) return Object.freeze([])
  if (experienceBand === "NEW_TO_RUNNING" || availableDays.length < 4) {
    return Object.freeze([firstQualityDay])
  }
  for (let index = availableDays.length - 1; index >= 0; index -= 1) {
    const candidate = availableDays[index]
    if (candidate !== undefined && candidate - firstQualityDay >= 3) {
      return Object.freeze([firstQualityDay, candidate])
    }
  }
  return Object.freeze([firstQualityDay])
}
