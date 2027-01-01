import { PLANNED_ENERGY_INTENTS } from "@impl/plan-generator/types"
import { eventMixAllowed, noRecordMainFocus } from "../../domain/event-main-mix"
import type { InstantPlanEntry } from "../../domain/instant-plan-contract"
import { deriveRecordCurrentness } from "../../domain/pace-target-evidence"
import type { PlanBetaIntake } from "../../domain/plan-beta-store"
import { withQuickDefaults } from "./plan-intake-navigation"
import { resolveDetailedPlanTemplateOptions } from "./plan-template-options"
import type { PrecisionPlanOrigin } from "./precision-plan-intake"

export { noRecordMainFocus }

export function refreshNoRecordFocus(draft: Partial<PlanBetaIntake>, origin?: PrecisionPlanOrigin): Partial<PlanBetaIntake> {
  if (!draft.eventDistanceM || !draft.experienceBand || draft.selectedDetailedTemplateRef
    || (draft.trainingFocus !== undefined && origin !== "DEFAULT" && origin !== "SUGGESTED")) return draft
  const { eventMix: _previous, ...rest } = draft
  const trainingFocus = noRecordMainFocus(draft.eventDistanceM, draft.experienceBand)
  // The purpose was not the runner's own choice, so the two hard days may differ.
  const eventMix = eventMixAllowed({ eventDistanceM: draft.eventDistanceM, experienceBand: draft.experienceBand, trainingFocus,
    selectedDetailedTemplateRef: null, firstQualityOnly: draft.firstQualityOnly })
  return { ...rest, trainingFocus, ...(eventMix && { eventMix: true as const }) }
}

/** Proposes only existing approved methods. Acceptance still requires the result-screen review. */
export function prepareInstantIntake(draft: Partial<PlanBetaIntake>, entry?: InstantPlanEntry,
  evaluatedAt = new Date().toISOString()): Partial<PlanBetaIntake> {
  const completed = withQuickDefaults(draft)
  if (entry?.kind === "NO_RECORD" && entry.eventDistanceM === draft.eventDistanceM)
    return withQuickDefaults(refreshNoRecordFocus(draft))
  if (entry === undefined || entry.kind === "NO_RECORD" || entry.eventDistanceM !== draft.eventDistanceM
    || draft.selectedDetailedTemplateRef !== undefined) return completed
  // Optional/old record dates must not auto-select a method the pace gate will reject.
  // Keep the stored record and the existing time/effort plan; explicit choices stay above.
  if (entry.kind === "CURRENT_RECORD"
    && deriveRecordCurrentness(entry, new Date(evaluatedAt)) !== "CURRENT") return completed
  const purposes = draft.trainingFocus === undefined ? PLANNED_ENERGY_INTENTS : [draft.trainingFocus]
  const options = purposes.flatMap(trainingFocus => resolveDetailedPlanTemplateOptions({ ...completed, trainingFocus }, evaluatedAt))
    .sort((a, b) => Number(Boolean(b.recommended)) - Number(Boolean(a.recommended))
      || a.ref.templateId.localeCompare(b.ref.templateId) || a.ref.version.localeCompare(b.ref.version))
  const option = options[0]
  return option ? { ...completed, trainingFocus: option.trainingFocus, selectedDetailedTemplateRef: option.ref } : completed
}
