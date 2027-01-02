import { z } from "zod"
import { isoShift, isValidIsoDate } from "./dates"

/** What the runner says about the last three months. Reading it never changes a
 * prescription; it only decides whether a third hard day may be offered. */
export const WEEKLY_KM_STEPS = [0, 40, 60, 80] as const
export const HARD_DAY_STEPS = [1, 2, 3] as const
export const SUSTAINED_MONTH_STEPS = [0, 3, 6] as const

const step = <T extends number>(values: readonly T[]) =>
  z.number().refine((value): value is T => values.some(item => item === value))

export const recentTrainingSchema = z.object({
  /** Lower end of the chosen range, in kilometres a week. */
  weeklyKm: step(WEEKLY_KM_STEPS),
  /** Hard days in ten days. 1 means one or none, 3 means three or more. */
  hardDays: step(HARD_DAY_STEPS),
  /** Months this has been kept up. */
  months: step(SUSTAINED_MONTH_STEPS),
  answeredOn: z.string().refine(isValidIsoDate),
}).strict()
export type RecentTraining = z.infer<typeof recentTrainingSchema>

/** Three months is the shortest stretch that says anything, so an answer lasts as long. */
export const RECENT_TRAINING_DAYS = 91
/** Below this the easy days between three hard ones would hardly exist. */
export const THIRD_MAIN_WEEKLY_KM = 40

export const carriesThreeHardDays = (value: RecentTraining | undefined) =>
  !!value && value.hardDays === 3 && value.months >= 3 && value.weeklyKm >= THIRD_MAIN_WEEKLY_KM

/** An answer dated far ahead, from a wrong device clock, must not stay valid for years. */
export const recentTrainingCurrent = (value: Pick<RecentTraining, "answeredOn"> | undefined, startDate: string) =>
  !!value && isoShift(value.answeredOn, RECENT_TRAINING_DAYS) >= startDate
  && isoShift(startDate, RECENT_TRAINING_DAYS) >= value.answeredOn
