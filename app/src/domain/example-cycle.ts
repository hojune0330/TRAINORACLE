import type { CalendarTrainingTone } from "./calendar-training-presentation"
import type { WorkoutShape } from "./workout-shape"

/** One cycle the plan engine returns for the quick defaults: developing runner, four days, no record.
    Without a record every event gets this same cycle, so it is shown once and never as if an event changed it.
    `example-cycle.contract.test.ts` regenerates it, so it cannot drift from the engine. */
export const EXAMPLE_CYCLE: readonly CalendarTrainingTone[] = ["base", "off", "off", "main", "off", "base", "off", "off", "main", "off"]
/** The main workout of day 4, drawn the way every planned workout is. */
const REPEAT = [{ part: "work", seconds: 120, effort: 7 }, { part: "rest", seconds: 60, effort: 1 }] as const
export const EXAMPLE_WORKOUT: { readonly day: number; readonly name: string; readonly shape: WorkoutShape } = {
  day: 4,
  name: "변속주",
  shape: {
    bars: [{ part: "ready", seconds: 1160, effort: 2 }, ...REPEAT, ...REPEAT, ...REPEAT, ...REPEAT, ...REPEAT, ...REPEAT, { part: "ready", seconds: 600, effort: 2 }],
    amount: "2분씩 6회", breaks: ["매번 끝나면 1분 조깅"], complete: true,
    warmup: "15분 천천히 달리기, 20초 가속 4번 (전력질주 아님), 가속 사이 40초 걷기, 마지막 가속 후 1분 걷기",
    cooldown: "10분 천천히 달리기",
  },
}
/** The easy run of day 1. */
export const EXAMPLE_EASY: WorkoutShape = { bars: [{ part: "work", seconds: 2700, effort: 4 }], amount: "45분", breaks: [], warmup: null, cooldown: null, complete: true }
