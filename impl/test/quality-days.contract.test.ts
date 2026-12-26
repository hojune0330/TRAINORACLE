import { describe, expect, it } from "vitest"
import { MAIN_SPACING_DAYS, plannedQualityDays, qualityDaysBeforeRace, previousQualityDays, threeQualityDays } from "../src/plan-generator/quality-days"

const FRAMES = [7, 9, 9.5, 10] as const
const everyDay = (length: number) => Array.from({ length }, (_, index) => index + 1)

/** Every set of dates the schedule editor accepts: three to six, or all of them. */
function availabilities(length: number): number[][] {
  const sets: number[][] = []
  for (let mask = 1; mask < 1 << length; mask += 1) {
    const days = everyDay(length).filter(day => (mask >> (day - 1)) & 1)
    if (days.length >= 3 && (days.length <= 6 || days.length === length)) sets.push(days)
  }
  return sets
}
const place = (days: readonly number[], frame: typeof FRAMES[number], earliest?: number) =>
  plannedQualityDays(days, "DEVELOPING", "LT_INTENT", frame, earliest)

describe("hard-day spacing across plans", () => {
  it.each(FRAMES)("keeps three days inside a %s-day plan and into the next one for every set of dates", frame => {
    const length = Math.ceil(frame)
    for (const days of availabilities(length)) {
      const [first, second] = place(days, frame)
      if (second === undefined) continue
      expect(second - first!, days.join()).toBeGreaterThanOrEqual(MAIN_SPACING_DAYS)
      expect(length + first! - second, days.join()).toBeGreaterThanOrEqual(MAIN_SPACING_DAYS)
    }
  })

  it.each(FRAMES)("never adds a hard day in a %s-day plan, and drops one only to keep the distance", frame => {
    for (const days of availabilities(Math.ceil(frame))) {
      const count = previousQualityDays(days, "DEVELOPING", "LT_INTENT").length
      expect(place(days, frame)).toHaveLength(count)
      for (const earliest of [2, 3, 4]) {
        const placed = place(days, frame, earliest), later = days.filter(day => day >= earliest)
        const fits = count === 1 || later.some(start => later.some(day => day - start >= MAIN_SPACING_DAYS))
        expect(placed, days.join()).toHaveLength(!later.length ? 0 : fits ? count : 1)
        if (later.length) expect(placed[0], days.join()).toBeGreaterThanOrEqual(earliest)
      }
    }
  })

  it("moves only the plans that left two days or fewer before the next one", () => {
    expect(place(everyDay(7), 7)).toEqual([2, 6])
    expect(place(everyDay(9), 9)).toEqual([2, 7])
    expect(place(everyDay(10), 9.5)).toEqual([2, 7])
    expect(place(everyDay(10), 10)).toEqual([2, 7])
    expect(place([1, 3, 5, 7], 7)).toEqual([3, 7])
    expect(place([1, 3, 5, 7, 9], 9)).toEqual([3, 9])
    expect(place([1, 4, 7, 10], 10)).toEqual([4, 10])
  })

  it("starts later when the plan before this one ended with a hard day", () => {
    expect(place(everyDay(7), 7, 3)).toEqual([3, 6])
    expect(place(everyDay(10), 10, 3)).toEqual([3, 8])
    // Already late enough, so nothing moves.
    expect(place([1, 4, 7, 10], 10, 3)).toEqual([4, 10])
    // One hard day moves as well, and still leaves room for the next plan.
    expect(plannedQualityDays([1, 2, 5], "DEVELOPING", "LT_INTENT", 7, 3)).toEqual([5])
    // No date suits both sides, so the hard day already behind wins.
    expect(place([1, 2, 4, 5, 7], 7, 3)).toEqual([4, 7])
    expect(place([1, 2, 7], 7, 3)).toEqual([7])
    // Two hard days do not fit after day 3, so one is left out.
    expect(place([1, 2, 5, 7], 7, 3)).toEqual([5])
    expect(place([1, 2, 3], 7, 4)).toEqual([])
  })

  it.each(FRAMES)("keeps three days through six %s-day plans after one that ended with a hard day", frame => {
    const length = Math.ceil(frame)
    for (const days of availabilities(length)) {
      const count = place(days, frame).length
      const later = days.filter(day => day >= 3)
      const fits = count === 1 ? later.length > 0
        : later.some(start => later.some(day => day - start >= MAIN_SPACING_DAYS))
      if (!fits) continue
      const hard = [0]
      for (let plan = 0; plan < 6; plan += 1) {
        const start = plan * length
        const earliest = hard.at(-1)! + MAIN_SPACING_DAYS - start
        hard.push(...place(days, frame, earliest > 1 ? earliest : undefined).map(day => start + day))
      }
      const shortest = Math.min(...hard.slice(1).map((day, index) => day - hard[index]!))
      expect(shortest, `${days.join()} ${hard.join()}`).toBeGreaterThanOrEqual(MAIN_SPACING_DAYS)
    }
  })

  it("keeps recovery and base plans free of hard days", () => {
    expect(plannedQualityDays(everyDay(7), "DEVELOPING", "BASE_INTENT", 7)).toEqual([])
    expect(plannedQualityDays(everyDay(7), "DEVELOPING", "RECOVERY_INTENT", 7, 3)).toEqual([])
    expect(plannedQualityDays(everyDay(7), "NEW_TO_RUNNING", "LT_INTENT", 7)).toEqual([2])
  })
})

describe("a third hard day", () => {
  it.each([9, 9.5, 10] as const)("keeps three days everywhere in a %s-day plan or is not given", frame => {
    const length = Math.ceil(frame)
    for (const days of availabilities(length)) {
      const three = threeQualityDays(days, "EXPERIENCED", "LT_INTENT", frame)
      if (!three) continue
      expect(days.length, days.join()).toBeGreaterThanOrEqual(6)
      expect(three.every(day => days.includes(day)), days.join()).toBe(true)
      const [a, b, c] = three as [number, number, number]
      // The next plan starts a whole number of days later, so 9.5 leaves ten.
      expect(Math.min(b - a, c - b, length + a - c), days.join()).toBeGreaterThanOrEqual(MAIN_SPACING_DAYS)
      expect(plannedQualityDays(days, "EXPERIENCED", "LT_INTENT", frame, 1, true)).toEqual(three)
    }
    expect(threeQualityDays(everyDay(length), "EXPERIENCED", "LT_INTENT", frame)).toHaveLength(3)
    expect(plannedQualityDays(everyDay(length), "EXPERIENCED", "LT_INTENT", frame)).toHaveLength(2)
  })
  it("is for experienced runners on nine or ten days only", () => {
    expect(threeQualityDays(everyDay(7), "EXPERIENCED", "LT_INTENT", 7)).toBeNull()
    expect(threeQualityDays(everyDay(9), "DEVELOPING", "LT_INTENT", 9)).toBeNull()
    expect(threeQualityDays([1, 3, 5, 7, 9], "EXPERIENCED", "LT_INTENT", 9)).toBeNull()
  })
  it("waits for the last hard day of the plan before", () => {
    expect(threeQualityDays(everyDay(9), "EXPERIENCED", "LT_INTENT", 9, 3)).toEqual([3, 6, 9])
    expect(threeQualityDays(everyDay(9), "EXPERIENCED", "LT_INTENT", 9, 4)).toBeNull()
  })
})

describe("a frame that ends on race day", () => {
  it.each([
    [[4, 10], [1, 4, 7, 10], [4, 7]],
    [[3, 9], [1, 3, 5, 7, 9], [3, 7]],
    [[3, 8], [1, 3, 5, 6, 8, 10], [3, 6]],
    [[5], [1, 5, 9], [5]],
    [[5, 9], [1, 5, 9], [5]],
    [[9], [1, 9], [1]],
    [[9], [8, 9], []],
  ])("moves or drops %j on %j", (days, available, expected) => {
    expect(qualityDaysBeforeRace(days, available, 7)).toEqual(expected)
  })
})
