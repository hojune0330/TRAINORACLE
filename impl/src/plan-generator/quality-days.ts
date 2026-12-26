import type { CanonicalPlanGenerationRequest, PlanProfile } from "./types"

/** Owner decision, 2026-12-25: three calendar days from one hard day to the
 * next, inside a plan and across the boundary to the plan that follows it. */
export const MAIN_SPACING_DAYS = 3

type Focus = CanonicalPlanGenerationRequest["selectedEnergyIntent"]

/** The layout used before 2026-12-25: the second hard day took the last
 * possible date. Saved plans still have it, so keep it readable. */
export function previousQualityDays(
  availableDays: readonly number[],
  experienceBand: PlanProfile["experienceBand"],
  selectedEnergyIntent: Focus,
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
    if (candidate !== undefined && candidate - firstQualityDay >= MAIN_SPACING_DAYS) {
      return Object.freeze([firstQualityDay, candidate])
    }
  }
  return Object.freeze([firstQualityDay])
}

/** Three hard days need at least as many easy ones around them. */
const THREE_MAINS_TRAINING_DAYS = 6

/** Hard, easy, easy, three times over. Only for a nine- or ten-day frame and an
 * experienced runner whose own recent training already looks like this; the
 * caller decides that. Null when the dates cannot hold three days of spacing,
 * inside the frame and up to the first hard day of the next one. */
export function threeQualityDays(
  availableDays: readonly number[],
  experienceBand: PlanProfile["experienceBand"],
  selectedEnergyIntent: Focus,
  requestedFrameLength: CanonicalPlanGenerationRequest["requestedFrameLength"],
  earliestMainDay = 1,
): readonly number[] | null {
  const [first, second] = previousQualityDays(availableDays, experienceBand, selectedEnergyIntent)
  if (experienceBand !== "EXPERIENCED" || requestedFrameLength < 9 || first === undefined || second === undefined
    || availableDays.length < THREE_MAINS_TRAINING_DAYS) return null
  for (const length of new Set([Math.floor(requestedFrameLength), Math.ceil(requestedFrameLength)])) {
    for (const start of availableDays) {
      if (start < Math.max(first, earliestMainDay)) continue
      let best: { days: readonly number[]; uneven: number } | undefined
      for (const middle of availableDays) for (const end of availableDays) {
        const gaps = [middle - start, end - middle, length + start - end]
        if (gaps.some(gap => gap < MAIN_SPACING_DAYS)) continue
        const uneven = Math.max(...gaps) - Math.min(...gaps)
        if (!best || uneven < best.uneven) best = { days: [start, middle, end], uneven }
      }
      if (best) return Object.freeze(best.days)
    }
  }
  return null
}

/** Hard days of a frame that ends on race day. None falls later than `latestMainDay`;
 * a second one moves forward if it can keep its distance, and is left out if not. */
export function qualityDaysBeforeRace(
  days: readonly number[],
  availableDays: readonly number[],
  latestMainDay: number,
  earliestMainDay = 1,
): readonly number[] {
  const kept = days.filter(day => day <= latestMainDay)
  if (kept.length === days.length) return days
  const allowed = availableDays.filter(day => day <= latestMainDay && day >= earliestMainDay)
  const last = kept.at(-1)
  const moved = last === undefined ? allowed.at(-1) : allowed.filter(day => day - last >= MAIN_SPACING_DAYS).at(-1)
  return Object.freeze(moved === undefined ? kept : [...kept, moved])
}

/** Keep the previous layout while it leaves enough room before the next plan.
 * Otherwise split the frame as evenly as the available dates allow. A third hard
 * day comes only with `thirdMainDay`, and one is left out when two cannot keep their distance. `earliestMainDay` is the first day far enough
 * from the last hard day of the plan before this one. That gap is real, while the
 * plan after this one can still move, so it comes first when both do not fit. */
export function plannedQualityDays(
  availableDays: readonly number[],
  experienceBand: PlanProfile["experienceBand"],
  selectedEnergyIntent: Focus,
  requestedFrameLength: CanonicalPlanGenerationRequest["requestedFrameLength"],
  earliestMainDay = 1,
  thirdMainDay = false,
): readonly number[] {
  const previous = previousQualityDays(availableDays, experienceBand, selectedEnergyIntent)
  const [first, last] = previous
  if (first === undefined) return previous
  if (thirdMainDay) {
    const three = threeQualityDays(availableDays, experienceBand, selectedEnergyIntent, requestedFrameLength, earliestMainDay)
    if (three) return three
  }
  // A 9.5-day frame is followed nine or ten calendar days later. Leave room for
  // the shorter step, and settle for the longer one when the dates allow no more.
  const frame = Math.floor(requestedFrameLength)
  const spaced = (from: number, to: number) => to - from >= MAIN_SPACING_DAYS

  if (last === undefined) {
    if (first >= earliestMainDay) return previous
    const later = availableDays.filter(day => day >= earliestMainDay)
    const kept = later.find(day => spaced(day, frame + first)) ?? later[0] ?? availableDays.at(-1)
    return kept === undefined ? previous : Object.freeze([kept])
  }

  const split = (from: number, nextFirst?: number): readonly number[] | undefined => {
    for (const length of new Set([frame, Math.ceil(requestedFrameLength)])) {
      for (const start of availableDays) {
        if (start < from) continue
        const next = length + (nextFirst ?? start)
        const uneven = (day: number) => Math.abs(day - start - (next - day))
        const days = availableDays.filter(day => spaced(start, day) && spaced(day, next))
        const best = days.reduce<number | undefined>((kept, day) =>
          kept === undefined || uneven(day) <= uneven(kept) ? day : kept, undefined)
        if (best !== undefined) return Object.freeze([start, best])
      }
    }
    return undefined
  }
  const usual = spaced(last, frame + first) ? previous : split(first) ?? previous
  const usualFirst = usual[0] ?? first
  if (usualFirst >= earliestMainDay) return usual
  const soonest = availableDays.filter(day => day >= earliestMainDay)
    .map(start => [start, availableDays.find(day => spaced(start, day))] as const)
    .find((pair): pair is readonly [number, number] => pair[1] !== undefined)
  if (soonest) return split(earliestMainDay, usualFirst) ?? Object.freeze(soonest)
  // Distance comes before the number of hard days.
  const single = availableDays.find(day => day >= earliestMainDay) ?? availableDays.at(-1)
  return single === undefined ? usual : Object.freeze([single])
}
