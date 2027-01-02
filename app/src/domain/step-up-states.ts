/** Step-ups live in this one table. A new situation is a new cell here, not another `if` elsewhere.
 *
 *            | CLEAN          | OVERLOAD  | OTHER_HARD | MISSING | PAIN
 * BASELINE   | COUNT          | RESTART   | RESTART    | STAY    | RESTART
 * TRIAL      | COUNT          | ROLL_BACK | WAIT       | HOLD    | ROLL_BACK
 * HOLD       | COUNT          | ROLL_BACK | WAIT       | HOLD    | ROLL_BACK
 * COOLDOWN   | COOL           | STAY      | STAY       | COOL    | STAY
 *
 * Only one workout can be on trial: the phase holds a single workout, so two cannot be stored. */
export const STEP_UP_ENABLED = false

export type CycleOutcome = "CLEAN" | "OVERLOAD" | "OTHER_HARD" | "MISSING" | "PAIN"
export type StepUpItem = {
  /** Which hard workout of the cycle, in order. */
  readonly key: string
  /** The confirmed amount. Only graduation changes it. */
  readonly baselineId: string
  /** Trials that were too much at this baseline. Each one asks for one more clean cycle before the next. */
  readonly failures: number
}
type Trying = { readonly key: string; readonly trialId: string; readonly clean: number; readonly undecided: number }
export type StepUpPhase =
  | { readonly kind: "BASELINE"; readonly clean: number }
  | { readonly kind: "TRIAL" } & Trying
  | { readonly kind: "HOLD" } & Trying
  | { readonly kind: "COOLDOWN"; readonly remaining: number }
export type StepUpState = { readonly items: readonly StepUpItem[]; readonly phase: StepUpPhase }

/** The coach decides these. */
export type StepUpPolicy = {
  readonly cleanBeforeTrial: number
  readonly cleanToGraduate: number
  readonly cooldownCycles: number
  /** Cycles in a row on trial without an answer, before going back without counting a failure. */
  readonly undecidedLimit: number
}

type Action = "COUNT" | "RESTART" | "STAY" | "ROLL_BACK" | "WAIT" | "HOLD" | "COOL"
export const STEP_UP_TABLE: Readonly<Record<StepUpPhase["kind"], Readonly<Record<CycleOutcome, Action>>>> = {
  BASELINE: { CLEAN: "COUNT", OVERLOAD: "RESTART", OTHER_HARD: "RESTART", MISSING: "STAY", PAIN: "RESTART" },
  TRIAL: { CLEAN: "COUNT", OVERLOAD: "ROLL_BACK", OTHER_HARD: "WAIT", MISSING: "HOLD", PAIN: "ROLL_BACK" },
  HOLD: { CLEAN: "COUNT", OVERLOAD: "ROLL_BACK", OTHER_HARD: "WAIT", MISSING: "HOLD", PAIN: "ROLL_BACK" },
  COOLDOWN: { CLEAN: "COOL", OVERLOAD: "STAY", OTHER_HARD: "STAY", MISSING: "COOL", PAIN: "STAY" },
}

export const startStepUp = (baselineIds: readonly string[]): StepUpState => ({
  items: baselineIds.map((baselineId, index) => ({ key: `MAIN_${index + 1}`, baselineId, failures: 0 })),
  phase: { kind: "BASELINE", clean: 0 },
})

const validPolicy = (policy: StepUpPolicy) => !!policy &&
  [policy.cleanBeforeTrial, policy.cleanToGraduate, policy.cooldownCycles, policy.undecidedLimit]
    .every(n => Number.isSafeInteger(n) && n >= 1)

/** Pure table for the model tests. Stored plans enter through reviewRecordedCycle. */
export function reduceOutcome(state: StepUpState, outcome: CycleOutcome, policy: StepUpPolicy): StepUpState {
  if (!validPolicy(policy)) throw Error("Invalid step-up policy")
  const { phase, items } = state
  const action = STEP_UP_TABLE[phase.kind][outcome]
  const at = (next: StepUpPhase, changed = items): StepUpState => ({ items: changed, phase: next })
  switch (phase.kind) {
    case "BASELINE":
      return action === "COUNT" ? at({ kind: "BASELINE", clean: phase.clean + 1 })
        : action === "RESTART" ? at({ kind: "BASELINE", clean: 0 }) : state
    case "COOLDOWN":
      if (action !== "COOL") return state
      return phase.remaining > 1 ? at({ kind: "COOLDOWN", remaining: phase.remaining - 1 }) : at({ kind: "BASELINE", clean: 0 })
    case "TRIAL":
    case "HOLD": {
      const update = (change: (item: StepUpItem) => StepUpItem) => items.map(i => i.key === phase.key ? change(i) : i)
      if (action === "ROLL_BACK") return at({ kind: "COOLDOWN", remaining: policy.cooldownCycles },
        // Pain stops the trial, but does not show that the amount was the cause.
        outcome === "PAIN" ? items : update(i => ({ ...i, failures: i.failures + 1 })))
      if (action === "COUNT") {
        const clean = phase.clean + 1
        return clean >= policy.cleanToGraduate
          ? at({ kind: "BASELINE", clean: 0 }, update(i => ({ ...i, baselineId: phase.trialId, failures: 0 })))
          : at({ ...phase, kind: "TRIAL", clean, undecided: 0 })
      }
      const undecided = phase.undecided + 1
      if (undecided >= policy.undecidedLimit) return at({ kind: "BASELINE", clean: 0 })
      return at({ ...phase, kind: action === "HOLD" ? "HOLD" : "TRIAL", clean: action === "WAIT" ? 0 : phase.clean, undecided })
    }
  }
}

/** Workouts that have earned a trial. Empty outside BASELINE, so a second trial is never offered. */
export function readyForTrial({ items, phase }: StepUpState, policy: StepUpPolicy): readonly StepUpItem[] {
  return phase.kind !== "BASELINE" || !validPolicy(policy) ? []
    : items.filter(i => phase.clean >= policy.cleanBeforeTrial + i.failures)
}

/** Pure transition. Only acceptReviewedTrial can check the catalog and both candidates. */
export function reduceAcceptance(state: StepUpState, key: string, trialId: string, policy: StepUpPolicy): StepUpState {
  const item = readyForTrial(state, policy).find(i => i.key === key)
  return !item || item.baselineId === trialId ? state
    : { items: state.items, phase: { kind: "TRIAL", key, trialId, clean: 0, undecided: 0 } }
}

/** The workout each hard day should carry now. Leaving a trial is enough to bring the confirmed amount back. */
export const prescribedIds = ({ items, phase }: StepUpState): readonly string[] =>
  items.map(i => (phase.kind === "TRIAL" || phase.kind === "HOLD") && phase.key === i.key ? phase.trialId : i.baselineId)
