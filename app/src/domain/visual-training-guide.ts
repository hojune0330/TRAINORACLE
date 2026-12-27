import type { CalculatedWorkout, WorkoutCalculatedStep } from "@impl/prescription/all-workout-calculator"
import { resolveCatalogBinding } from "@impl/prescription/catalog-session-binding"
import type { PlanSession } from "@impl/plan-generator/types"

/** Read-only display data. Adapters own validation; this model never calculates a dose. */
export type VisualTrainingStep = {
  readonly block?: WorkoutBlock
  readonly id: string
  readonly label: string
  readonly amount: string
  readonly instruction: string
  readonly explanation?: string
  readonly details?: readonly string[]
  readonly kind: "work" | "recovery" | "preparation" | "buildup" | "walk" | "cooldown" | "record" | "concept"
  readonly phase?: "warmup" | "main" | "cooldown"
  readonly group?: string
}

export type WorkoutBlock = {
  readonly kind: "work" | "recovery" | "buildup" | "preparation"
  readonly seconds: number | null
}

export function catalogBlock(step: WorkoutCalculatedStep): WorkoutBlock {
  const kind = { WORK: "work", RECOVERY: "recovery", BUILDUP: "buildup", PREPARATION: "preparation" } as const
  return { kind: kind[step.kind], seconds: step.seconds && step.seconds.minimum === step.seconds.maximum ? step.seconds.minimum : null }
}

export function mainBlocks(workout: CalculatedWorkout | null): WorkoutBlock[] {
  if (!workout || workout.unresolved.length || workout.unavailable.some(code => code !== "TIME_BUDGET_EXCEEDED")) return []
  return workout.steps.filter(s => s.phase === "main").map(catalogBlock)
}

export function sessionBlocks(session: PlanSession) {
  const p = session.prescription
  return p.kind === "RPE_TIME_RANGE" && p.catalogWorkout ? mainBlocks(resolveCatalogBinding(p.catalogWorkout)) : []
}

export type VisualTrainingGuideData = {
  /** Opaque context fingerprint. Never put account/record identifiers in the DOM or history. */
  readonly id: string
  readonly title: string
  readonly contextLabel: string
  readonly summary?: string
  readonly steps: readonly VisualTrainingStep[]
  readonly notes?: readonly string[]
  readonly sources?: readonly { readonly label: string; readonly url: string }[]
  readonly layout?: "sequence" | "comparison" | "facts"
}
