import type { PlanBetaIntake } from "./plan-beta-store"

export function spreadTrainingDays(
  count: PlanBetaIntake["availableDayCount"],
  requestedFrameLength: PlanBetaIntake["requestedFrameLength"],
): readonly number[] {
  const visibleDays = Math.ceil(requestedFrameLength)
  if (count === "EVERY_DAY") {
    return Object.freeze(Array.from({ length: visibleDays }, (_, index) => index + 1))
  }
  const matrix = {
    3: [1, 5, 9],
    4: [1, 4, 7, 10],
    5: [1, 3, 5, 7, 9],
    6: [1, 3, 5, 6, 8, 10],
  } as const
  if (visibleDays === 10) return Object.freeze([...matrix[count]])

  return Object.freeze(Array.from(
    { length: count },
    (_, index) => Math.round(1 + (index * (visibleDays - 1)) / (count - 1)),
  ))
}
