import { cleanup, fireEvent, render, screen, within } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"
import { focusExample } from "../domain/coach-method"
import { journalCalendarMarks } from "../domain/calendar-training-presentation"
import type { PostSessionEntry } from "../domain/journal-schema"
import { catalogPicture } from "../domain/workout-shape"
import TermPicture from "../screens/training/TermPicture"
import { chooseTile, chosenTile, tileOf, tileValues } from "../test/workout-tiles"
import { EffortRuler } from "./EffortRuler"
import { JournalTrainingMark } from "./JournalTrainingMark"
import { WorkoutTiles } from "./WorkoutTiles"

afterEach(cleanup)

const post = (overrides: Partial<PostSessionEntry>): PostSessionEntry => ({ id: "synthetic", kind: "post-session", date: "2026-09-30",
  savedAt: "2026-09-30T00:00:00Z", syncState: "local", system: "", title: "", distanceKm: "", durationMin: "", avgPace: "", rpe: 0, memo: "", ...overrides })
const mark = (overrides: Partial<PostSessionEntry>) => render(<JournalTrainingMark {...journalCalendarMarks(post(overrides))[0]!} />).container

describe("a saved record in a calendar", () => {
  it.each([[{ distanceKm: "10", durationMin: "52", rpe: 6 }, "10km"], [{ durationMin: "52", rpe: 6 }, "52분"], [{ rpe: 6 }, "힘듦 6"], [{ distanceKm: "42.195", rpe: 6 }, "42.2km"]] as const)(
    "%o is one bar as high as it felt, with %s below", (entry, amount) => {
      const drawn = mark(entry), bars = drawn.querySelectorAll<HTMLElement>(".workout-sign i")
      expect(bars).toHaveLength(1)
      expect(bars[0]!.style.getPropertyValue("--effort")).toBe("6")
      expect(drawn.querySelector(".calendar-training-mark__amount")).toHaveTextContent(new RegExp(`^${amount}$`, "u"))
    })

  it("is a check, not one more planned block, beside the plan", () => {
    const { container } = render(<JournalTrainingMark {...journalCalendarMarks(post({ distanceKm: "10", rpe: 6 }))[0]!} done />)
    expect(container.querySelector(".workout-sign")).toBeNull()
    expect(container.querySelector(".calendar-training-mark__done")).not.toBeNull()
    expect(container).toHaveTextContent("10km")
  })

  it("never draws an effort nobody answered", () => {
    const drawn = mark({ distanceKm: "10" })
    expect(drawn.querySelector(".workout-sign")).toBeNull()
    expect(drawn.querySelector(".calendar-training-mark__amount")).toHaveTextContent("10km")
    cleanup()
    expect(mark({}).querySelector(".workout-sign, .calendar-training-mark__amount")).toBeNull()
  })
})

describe("the 1 to 10 ruler", () => {
  it("shows only the answer when there is no goal, and nothing without an answer", () => {
    render(<EffortRuler results={[7]} />)
    const ruler = screen.getByRole("img", { name: "힘든 정도 10 중 7" })
    expect(ruler.querySelectorAll("i[data-filled]")).toHaveLength(6)
    expect(ruler.querySelector("i[data-goal]")).toHaveTextContent("7")
    cleanup()
    expect(render(<EffortRuler />).container).toBeEmptyDOMElement()
  })
})

describe("choosing a workout by its picture", () => {
  const tiles = Array.from({ length: 9 }, (_, index) => ({ value: `w${index}`, name: `훈련 ${index}` }))

  it("shows six first, keeps the chosen one among them, and reaches every other in one press", () => {
    const onChoose = vi.fn()
    render(<WorkoutTiles label="훈련" tiles={tiles} value="w8" onChoose={onChoose} />)
    const group = within(screen.getByRole("group", { name: "훈련" }))
    expect(group.getAllByRole("button")).toHaveLength(6)
    expect(chosenTile("훈련")).toBe("w8")
    expect(tileOf("훈련", "w7")).toBeUndefined()
    fireEvent.click(tileOf("훈련", "w8")!)
    expect(onChoose).not.toHaveBeenCalled()
    chooseTile("훈련", "w7")
    expect(onChoose).toHaveBeenCalledExactlyOnceWith("w7")
    expect(tileValues("훈련")).toEqual(tiles.map(tile => tile.value))
  })

  it("does not hide one lonely tile and locks every tile while something is unsaved", () => {
    const onChoose = vi.fn()
    render(<WorkoutTiles label="훈련" tiles={tiles.slice(0, 7)} value="w0" onChoose={onChoose} disabled />)
    expect(screen.queryByRole("button", { name: /모두 보기/u })).toBeNull()
    fireEvent.click(tileOf("훈련", "w3")!)
    expect(onChoose).not.toHaveBeenCalled()
  })
})

describe("example pictures", () => {
  const kinds = ["BASE_INTENT", "LT_INTENT", "VO2_INTENT", "GLY_INTENT", "ATP_PC_INTENT", "MIXED_INTENT", "RECOVERY_INTENT"] as const

  it.each(kinds)("%s comes from a reviewed workout whose every part has a time", focus => {
    const workout = focusExample(focus)!
    expect(workout.unavailable).toEqual([])
    expect(catalogPicture(workout)).toMatchObject({ timed: true })
  })

  it("draws the word as an example, and nothing for a word that is not a workout", () => {
    render(<TermPicture term="lt" />)
    expect(screen.getByText("예시")).toBeVisible()
    expect(screen.getByRole("img", { name: /^훈련 구성/u })).toBeVisible()
    cleanup()
    expect(render(<TermPicture term="rpe" />).container).toBeEmptyDOMElement()
  })
})
