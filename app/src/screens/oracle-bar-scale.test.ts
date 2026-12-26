import { describe, expect, it } from "vitest"
import { oracleBarPercent } from "./oracle-bar-scale"
import { pacePosition } from "./trends/trend-display"

describe("bars that do not mislead", () => {
  it("measures effort against ten, distance against the longest, and times not at all", () => {
    expect(oracleBarPercent("힘든 정도 (1~10)", [4, 5])!(5)).toBe(50)
    expect(oracleBarPercent("km", [5, 10])!(5)).toBe(50)
    expect(oracleBarPercent("초", [80, 90])).toBeNull()
  })

  it("puts the faster pace further right and keeps a few seconds small", () => {
    const paces = [345, 338, 347], place = (pace: number) => pacePosition(pace, paces)
    expect(place(338)).toBeGreaterThan(place(345))
    expect(place(345)).toBeGreaterThan(place(347))
    expect(place(338) - place(347)).toBeCloseTo(15)
    expect(pacePosition(300, [300, 600])).toBeCloseTo(90)
    expect(pacePosition(600, [300, 600])).toBeCloseTo(10)
  })
})
