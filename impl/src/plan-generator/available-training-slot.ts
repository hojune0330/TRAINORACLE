import type { CanonicalPlanGenerationRequest, PlanSessionSlot } from "./types"

export function hasTrainingSlot(
  formation: CanonicalPlanGenerationRequest["formation"],
  day: number,
  slot: PlanSessionSlot,
): boolean {
  const position = (day - 1) * 2 + (slot === "PM" ? 1 : 0) - (formation.startSlot === "PM" ? 1 : 0)
  return formation.slots[position]?.slot === slot
}
