import { cleanup, render, screen, within } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import * as binding from "@impl/prescription/catalog-session-binding"
import { initializeCanonicalJournalFixture } from "../test/canonical-journal-fixture"
import type { ExperienceBand, PlanSession } from "@impl/plan-generator/types"
import { ALL_WORKOUT_CATALOG, calculateCatalogWorkout } from "@impl/prescription/all-workout-calculator"
import { bindCatalogSession, resolveCatalogBinding } from "@impl/prescription/catalog-session-binding"
import { CoachSessionBrief, firstBriefSession } from "../screens/plan-beta/CoachSessionBrief"
import { WorkoutBoard } from "../components/WorkoutPicture"
import { memoSessionFixture } from "./workout-memo.test-fixtures"
import { catalogPicture, sessionPicture, workoutShape } from "./workout-shape"
import { catalogTile } from "../screens/plan-beta/workout-tiles"
import { compactWorkoutName, sessionWorkoutName } from "./workout-notation"

const intents = ["LT_INTENT", "VO2_INTENT", "GLY_INTENT", "ATP_PC_INTENT", "MIXED_INTENT", "BASE_INTENT", "RECOVERY_INTENT"] as const
const bound = new Map<string, PlanSession>()
for (const plannedEnergyIntent of intents) for (const { id } of ALL_WORKOUT_CATALOG) for (const role of ["QUALITY", "EASY"] as const) {
  const session = { day: 3, slot: "AM", role, plannedEnergyIntent, prescription: { kind: "RPE_TIME_RANGE",
    rpe: { minimum: 3, maximum: 9 }, durationMinutes: { minimum: 10, maximum: 50 } } } as PlanSession
  const next = bindCatalogSession(session, id, { eventDistanceM: 5000, experience: "EXPERIENCED", availableSeconds: null,
    confirmedRequirements: [], fiveK: null, segmentPaces: [] }, true)
  if (next && !bound.has(id)) bound.set(id, next)
}
const stepsOf = (session: PlanSession) => session.prescription.kind === "RPE_TIME_RANGE" && session.prescription.catalogWorkout
  ? resolveCatalogBinding(session.prescription.catalogWorkout)! : (() => { throw Error("Expected a catalog workout") })()

afterEach(cleanup)

type Paced = Extract<PlanSession["prescription"], { kind: "PACE_TARGET" }>
/** The same saved workout with other numbers; without its stored sequence it is read from the numbers. */
let source: PlanSession
function paced(change: Partial<Paced> = {}): PlanSession {
  if (source.prescription.kind !== "PACE_TARGET") throw Error("Expected pace fixture")
  const { sequence: _sequence, ...rest } = source.prescription
  return { ...source, prescription: { ...(Object.keys(change).length ? rest : source.prescription), ...change } } as PlanSession
}

describe("a workout set from the runner's own record", () => {
  beforeEach(async () => { await initializeCanonicalJournalFixture(); source = memoSessionFixture() })
  afterEach(() => localStorage.clear())
  it("draws every repeat and rest from the saved numbers, and claims no effort number", () => {
    const session = paced(), p = session.prescription as Paced, picture = sessionPicture(session)!
    const { warmup, cooldown } = p.operationalComponents, { strides } = warmup
    expect(picture.shape.bars.filter(bar => bar.part === "work").map(bar => bar.seconds)).toEqual(Array(p.totals.totalRepetitions).fill(p.targetRepSeconds))
    expect(picture.shape.bars.filter(bar => bar.part === "rest").reduce((sum, bar) => sum + bar.seconds, 0)).toBe(p.totals.plannedRecoverySeconds)
    expect(picture.seconds.maximum).toBeCloseTo(p.totals.totalRepetitions * p.targetRepSeconds + p.totals.plannedRecoverySeconds
      + warmup.easyDurationMinutes * 60 + strides.repetitions * strides.durationSeconds + (strides.repetitions - 1) * strides.recoverySeconds + cooldown.easyDurationMinutes * 60)
    expect(picture.effort).toBeNull()
  })
  it("says the time of one repeat, the rest and the sets in plain words", () => {
    render(<WorkoutBoard session={paced({ setCount: 2, repetitionsPerSet: 4, repetitionDistanceM: 200, targetRepSeconds: 30.375, repetitionRecoverySeconds: 60,
      repetitionRecoveryMode: "STAND", setRecoverySeconds: 180, setRecoveryMode: "WALK", totals: { ...(paced().prescription as Paced).totals, totalRepetitions: 8 } })} heading={3} />)
    const text = document.querySelector(".workout-board")!.textContent!
    expect(screen.getByRole("heading", { level: 3 })).toHaveTextContent("200m씩 8회")
    for (const words of ["한 번 30.4초", "4회씩 2세트", "사이 1분 서서 쉬기", "세트 사이 3분 걷기"]) expect(text).toContain(words)
    // The plan fixes no total for repeats run by distance, so the board claims none.
    expect(text).not.toMatch(/RPE|힘든 정도|NaN|undefined|총 |약 /u)
  })
  it("marks a goal as a goal on the board itself", () => {
    const { selectedAnchor } = paced().prescription as Paced
    render(<WorkoutBoard session={paced({ selectedAnchor: { ...selectedAnchor, kind: "GOAL" } as Paced["selectedAnchor"] })} />)
    expect(document.querySelector(".workout-board")).toHaveTextContent("목표 기록 기준")
  })
  it("draws nothing when a rest is unknown or the stored parts disagree with the numbers", () => {
    const { totals, sequence } = paced().prescription as Paced
    expect(sessionPicture(paced({ repetitionRecoverySeconds: null, totals: { ...totals, uncomputableReasonCodes: ["WORK_DURATION_UNAVAILABLE", "REPETITION_RECOVERY_UNAVAILABLE"] } }))).toBeNull()
    expect(sessionPicture(paced({ repetitionsPerSet: 9, sequence: sequence! }))).toBeNull()
  })
})

describe("saved catalog race pace on the workout board", () => {
  const slot = { day: 3, slot: "AM", role: "QUALITY", plannedEnergyIntent: "MIXED_INTENT",
    prescription: { kind: "RPE_TIME_RANGE", rpe: { minimum: 3, maximum: 9 }, durationMinutes: { minimum: 10, maximum: 30 } } } satisfies PlanSession
  function saved(id: string, eventDistanceM: number, performanceSeconds: number, kind: "ACTUAL" | "GOAL" | "DIRECT") {
    const segmentId = ALL_WORKOUT_CATALOG.find(entry => entry.id === id)!.segments[0]!.segmentId
    const session = bindCatalogSession(id === "P-LT-S" ? { ...slot, plannedEnergyIntent: "LT_INTENT" } : slot, id, {
      eventDistanceM, experience: id.endsWith("INTRO") ? "NEW_TO_RUNNING" : "EXPERIENCED",
      availableSeconds: null, confirmedRequirements: [], fiveK: null,
      segmentPaces: kind === "DIRECT" ? [{ segmentId, secondsPerKm: 240 }] : [],
      paceReferences: kind === "DIRECT" ? [] : [{ segmentId, kind, eventDistanceM, performanceSeconds, confirmed: true,
        recordId: "race-source", recordVersion: "2026-10-02T00:00:00.000Z", evaluatedOn: "2026-10-02",
        achievedOn: kind === "GOAL" ? null : "2026-10-01", model: id === "P-LT-S" ? "FIVE_K_THRESHOLD_V1" : "RACE_AVERAGE_V1" }],
    }, true)
    if (!session) throw Error(id)
    return JSON.parse(JSON.stringify(session)) as PlanSession
  }

  it.each([
    ["RP-10000-INTRO", 10000, 2400, "1km당 4분", "4분씩 2회"],
    ["RP-HALF-TIMED", 21097.5, 5400, "1km당 4분 16초", "7분씩 3회"],
    ["RP-42195-DISTANCE", 42195, 10800, "1km당 4분 16초", "1km씩 5회"],
  ] as const)("%s keeps the amount and distinguishes equal actual and goal paces", (id, distance, seconds, pace, amount) => {
    for (const kind of ["ACTUAL", "GOAL"] as const) {
      const session = saved(id, distance, seconds, kind)
      const board = render(<WorkoutBoard session={session} />)
      expect(screen.getByText(amount)).toBeVisible()
      expect(screen.getByText(`${pace}, ${kind === "GOAL" ? "목표" : "실제"} 기록 기준`)).toBeVisible()
      expect(screen.getByText("사이 1분 조깅")).toBeVisible()
      board.unmount()
    }
  })

  it("never promotes MIX, manual pace or a 5K threshold range to a race target", () => {
    expect(sessionPicture(slot)).toBeNull()
    for (const session of [...bound.values(), saved("RP-10000-TIMED", 10000, 2400, "DIRECT"), saved("P-LT-S", 5000, 1200, "ACTUAL")]) {
      expect(sessionPicture(session)).not.toBeNull()
      expect(sessionPicture(session)!.target).toBeUndefined()
    }
  })

  it("does not collapse different work paces that round to the same second", () => {
    const session = saved("RP-10000-TIMED", 10000, 2400, "ACTUAL")
    const workout = stepsOf(session)
    const last = workout.steps.filter(step => step.phase === "main" && step.kind === "WORK").at(-1)!
    const other = last.paceSecondsPerKm!.minimum + 0.1
    const resolver = vi.spyOn(binding, "resolveCatalogBinding").mockReturnValueOnce({ ...workout,
      steps: workout.steps.map(step => step === last ? { ...step, paceSecondsPerKm: { minimum: other, maximum: other } } : step) })
    try {
      expect(sessionPicture(session)!.target).toBeUndefined()
    } finally {
      resolver.mockRestore()
    }
  })

  it("does not show the pace of a modified snapshot", () => {
    const session = saved("RP-10000-TIMED", 10000, 2400, "GOAL")
    if (session.prescription.kind !== "RPE_TIME_RANGE") throw Error("Expected a catalog workout")
    Object.assign(session.prescription.catalogWorkout!.inputs.paceReferences![0]!, { kind: "ACTUAL" })
    expect(sessionPicture(session)).toBeNull()
    render(<WorkoutBoard session={session} />)
    expect(screen.getByText("훈련 내용 확인 필요")).toBeVisible()
    expect(screen.queryByText(/1km당/u)).toBeNull()
  })
})

describe("a day given only as a span of minutes", () => {
  const span = (role: "EASY" | "QUALITY", minimum = 35, maximum = 60) => ({ day: 1, slot: "AM", role, plannedEnergyIntent: role === "EASY" ? "BASE_INTENT" : "LT_INTENT",
    prescription: { kind: "RPE_TIME_RANGE", rpe: { minimum: 3, maximum: 4 }, durationMinutes: { minimum, maximum } } }) as PlanSession

  it("draws an easy run as one even block and says how long and how hard", () => {
    expect(sessionPicture(span("EASY"))!.shape).toMatchObject({ amount: "35~60분", bars: [{ part: "work", seconds: 3600, effort: 4 }] })
    render(<WorkoutBoard session={span("EASY")} heading={3} />)
    expect(screen.getByRole("heading", { level: 3 })).toHaveTextContent("이지런 35~60분")
    expect(screen.getByText("힘든 정도 3~4")).toBeVisible()
    expect(screen.queryByText(/총/u)).toBeNull()
    expect(sessionPicture(span("EASY", 40, 40))!.shape.amount).toBe("40분")
  })

  it("never draws main work, because its parts are unknown", () => {
    expect(sessionPicture(span("QUALITY"))).toBeNull()
  })
})

describe("every catalog workout, also the ones that still need an answer", () => {
  const drawn = (id: string) => {
    const entry = ALL_WORKOUT_CATALOG.find(item => item.id === id)!
    const workout = calculateCatalogWorkout(id, { eventDistanceM: entry.eventDistances[0]!, experience: entry.experience.at(-1)! as ExperienceBand, availableSeconds: null,
      confirmedRequirements: [...entry.requirements], segmentPaces: [], fiveK: null })!
    return { workout, picture: catalogPicture(workout) }
  }
  it("draws exactly the counted repeats as blocks, and run-ups as slopes", () => {
    for (const { id } of ALL_WORKOUT_CATALOG) {
      const { workout, picture } = drawn(id), main = workout.steps.filter(step => step.phase === "main")
      if (!picture) { expect(main.filter(step => step.kind === "WORK"), id).toHaveLength(0); continue }
      const count = (part: string) => picture.shape.bars.filter(bar => bar.part === part).length
      expect(count("work"), id).toBe(main.filter(step => step.kind === "WORK").length)
      expect(count("rise"), id).toBe(main.filter(step => step.kind === "BUILDUP").length)
      const repeats = /씩 (\d+)회$/u.exec(picture.shape.amount ?? "")
      if (repeats) expect(count("work"), id).toBe(Number(repeats[1]))
    }
    expect(drawn("P-ATP-F").picture!.shape).toMatchObject({ amount: "10m씩 4회" })
  })
  it("gives no single value when hard and easy turns alternate or pick-ups follow", () => {
    for (const id of ["X-HILL-11", "X-MIX-08", "X-MIX-07"]) expect(drawn(id).picture!.shape, id).toMatchObject({ amount: null, complete: false })
  })
  it("marks what is walked", () => {
    expect(drawn("X-REC-08").picture!.shape.bars.map(bar => bar.walk ?? false)).toEqual([true, false, true])
  })
  it("uses one name for one workout on the tile and on the board", () => {
    for (const [id, session] of bound) expect(catalogTile(id, { eventDistanceM: 5000, experienceBand: "EXPERIENCED" }).name, id).toBe(compactWorkoutName(sessionWorkoutName(session)))
  })
})

describe("the drawn workout", () => {
  it("covers the catalog and never loses or adds time", () => {
    expect(bound.size).toBeGreaterThan(40)
    for (const [id, session] of bound) {
      const workout = stepsOf(session), shape = workoutShape(workout.steps, 7)
      expect(shape.bars.reduce((sum, bar) => sum + bar.seconds, 0), id).toBe(workout.totals.seconds!.maximum)
      expect(shape.bars.filter(bar => bar.part === "work"), id).toHaveLength(workout.steps.filter(s => s.phase === "main" && s.kind === "WORK").length)
      for (const bar of shape.bars) expect(bar.effort >= 1 && bar.effort <= 10, id).toBe(true)
    }
  })

  it.each([...bound])("%s says the whole main work once, in plain words", (id, session) => {
    render(<CoachSessionBrief brief={firstBriefSession([session])!} startDate="2026-10-01" />)
    const brief = screen.getByRole("region", { name: "이번 훈련" })
    expect(brief.textContent).not.toMatch(/[A-Z]_[A-Z]|RPE|undefined|null|NaN|,\s*[,→)]|\(\s/u)
    const shape = workoutShape(stepsOf(session).steps, 7)
    // Whatever the big value cannot say must be written out under the fold.
    if (!shape.complete) expect(within(brief).getByText("본운동", { selector: "dt" }).nextElementSibling?.textContent, id).toMatch(/[0-9]/u)
    else expect(within(brief).getByRole("heading", { level: 3 })).toHaveTextContent(shape.amount!)
  })

  it("leaves out no run-up, easing-off or rest", () => {
    for (const [id, session] of bound) {
      const { steps } = stepsOf(session), main = steps.filter(step => step.phase === "main"), shape = workoutShape(steps, 7)
      if (main.some(step => step.kind === "BUILDUP" || step.kind === "PREPARATION")) expect(shape.complete, id).toBe(false)
      if (main.some(step => step.kind === "RECOVERY")) expect(shape.breaks.length, id).toBeGreaterThan(0)
    }
  })

  it.each([["P-LT-B", "10분씩 2회", ["사이 1분 조깅"]], ["P-LT-C", "20분", []], ["X-VO2-09", "2, 3, 4, 3, 2분", ["사이 2분 조깅"]],
    ["X-LT-07", "4분씩 6회", ["3회씩 2세트", "사이 45초 조깅", "세트 사이 3분 걷거나 서서 쉬기"]], ["X-VO2-12", "1분씩 12회", ["사이 30초~2분 조깅"]],
    ["P-RHYTHM-TS", "1분씩 9회", ["3회씩 3세트", "사이 1분 조깅", "세트 사이 4분 조깅"]], ["X-LT-10", null, []]] as const)("%s leads with %s", (id, amount, breaks) => {
    expect(workoutShape(stepsOf(bound.get(id)!).steps, 7)).toMatchObject({ amount, breaks })
  })
})
