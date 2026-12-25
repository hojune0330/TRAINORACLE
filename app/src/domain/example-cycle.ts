import type { CalendarTrainingTone } from "./calendar-training-presentation"

/** One cycle the plan engine returns for the quick defaults: developing runner, four days, no record.
    Without a record every event gets this same cycle, so it is shown once and never as if an event changed it.
    `example-cycle.contract.test.ts` regenerates it, so it cannot drift from the engine. */
export const EXAMPLE_CYCLE: readonly CalendarTrainingTone[] = ["base", "off", "off", "main", "off", "base", "off", "off", "main", "off"]
/** The main workout of day 4. */
export const EXAMPLE_WORKOUT = {
  day: 4,
  name: "변속주",
  notation: "6 × (2분 · 빠른 구간은 고르게, 느린 구간은 확실히 천천히 · 힘든 정도 6–7/10 → 종료 뒤 60초 조깅)",
} as const
