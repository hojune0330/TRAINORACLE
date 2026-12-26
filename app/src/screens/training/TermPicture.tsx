import { CatalogBoard } from "../../components/WorkoutPicture"
import { ALL_WORKOUT_CATALOG } from "@impl/prescription/all-workout-calculator"
import { catalogDeliveryProfile } from "@impl/prescription/catalog-delivery"
import { focusExample } from "../../domain/coach-method"
import type { TermId } from "../../domain/glossary"
import type { PlannedEnergyIntent } from "@impl/plan-generator/types"

const FOCUS: Partial<Record<TermId, PlannedEnergyIntent>> = { base: "BASE_INTENT", rec: "RECOVERY_INTENT", lt: "LT_INTENT",
  vo2: "VO2_INTENT", gly: "GLY_INTENT", atp: "ATP_PC_INTENT", mix: "MIXED_INTENT", interval: "VO2_INTENT" }

/** What a training word looks like as a workout. One reviewed example, never a plan for this runner. */
export default function TermPicture({ term }: { readonly term: TermId }) {
  const focus = FOCUS[term], workout = focus && focusExample(focus)
  return workout ? <CatalogBoard workout={workout} name={catalogDeliveryProfile(ALL_WORKOUT_CATALOG.find(entry => entry.id === workout.catalogId)!).name} when="예시" /> : null
}
