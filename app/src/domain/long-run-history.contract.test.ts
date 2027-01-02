import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { ALL_WORKOUT_CATALOG, BINDABLE_WORKOUT_CATALOG, catalogSourceMatches } from "@impl/prescription/all-workout-calculator"
import { isLongerRunId } from "@impl/prescription/catalog-longer-runs"
import { saveSelectedPlanCandidate } from "../screens/plan-beta/plan-selection"
import { initializeCanonicalJournalFixture } from "../test/canonical-journal-fixture"
import { setActiveLocalAccount } from "./account/local-journal-ownership"
import * as accountPlans from "./account/account-plan-domain"
import { readPlanBetaStateFromStorage } from "./plan-beta-store"
import { linkedEvidence } from "./coach-observation.test-fixture"
import { isoShift } from "./dates"
import { FIELD_PROVENANCE } from "./field-provenance"
import type { PostSessionEntry } from "./journal-schema"
import { JOURNAL_STORAGE_KEY } from "./journal-storage-keys"
import { isLongRun } from "./long-run"
import { longRunDistanceLimit, longRunHistory, longRunLengths, type LongRunHistory } from "./long-run-history"
import { addLongRun, longRunChoices, withoutLongRun } from "./long-run-plan"
import { generatePlanFromDraft, recentLongRuns } from "./plan-beta-flow"
import { planBetaStateV3Schema, type PlanBetaIntake, type PlanBetaStateV3 } from "./plan-beta-schema"
import { spreadTrainingDays } from "./plan-training-days"

const START = "2027-01-04", HALF = 21097, MARATHON = 42195
const run = (date: string, distanceKm: string, durationMin: string, rpe = 3, more: Partial<PostSessionEntry> = {}) => ({
  id: `run-${date}`, kind: "post-session", date, savedAt: `${date}T09:00:00Z`, syncState: "local", system: "", title: "",
  distanceKm, durationMin, avgPace: "", rpe, memo: "", ...more }) as PostSessionEntry
const runs = (km: number, minutes: number, easy: number[] = [minutes], pain = false): LongRunHistory =>
  ({ longest: { km, minutes }, easyMinutes: easy, pain })

describe("what the last 30 days show", () => {
  it.each(["PARTIAL", "LIGHT_ACTIVITY", "RESTED", "SKIPPED"] as const)(
    "does not count %s, even if the journal still contains the original time", activityOutcome => {
      const good = run("2026-12-20", "15", "90", 3, { activityOutcome: "COMPLETED" })
      const other = run("2026-12-27", "16", "100", 3, { activityOutcome })
      expect(longRunHistory([other], START)).toBeUndefined()
      expect(longRunLengths(HALF, longRunHistory([good, other], START))).toEqual([60, 90])
      const pain = { ...other, painParts: { knee: 5 }, painCheckStatus: "SIGNAL_REPORTED" as const }
      expect(longRunHistory([good, pain], START)?.pain).toBe(true)
    })

  it("does not count an unresolved import or indistinguishable copies as two outings", () => {
    const first = run("2026-12-20", "15", "90", 3, { activityOutcome: "COMPLETED" })
    const copy = { ...first, id: "second" }
    for (const other of [first, copy, { ...copy, activitySlot: "UNSPECIFIED" as const },
      { ...copy, date: "2026-12-22", objectiveDataState: "CONFLICT" as const },
      { ...copy, date: "2026-12-22", objectiveDataState: "REVIEW_REQUIRED" as const },
      { ...copy, date: "2026-12-22", objectiveDataState: "WAITING" as const }]) {
      expect(longRunLengths(HALF, longRunHistory([first, other], START))).not.toContain(95)
    }
    const separate = longRunHistory([{ ...first, activitySlot: "AM" }, { ...copy, activitySlot: "PM" }], START)
    expect(longRunLengths(HALF, separate)).toContain(95)
  })
  it("takes the longest run by distance, inside the window only", () => {
    const history = longRunHistory([run("2026-12-04", "18", "110"), run("2026-12-05", "15", "90"), run("2026-12-20", "12", "95"),
      run(START, "25", "150")], START)
    expect(history?.longest).toEqual({ km: 15, minutes: 90 })
    expect(longRunHistory([run("2026-12-04", "18", "110")], START)).toBeUndefined()
  })

  it("ignores skipped days, missing numbers and speeds nobody runs at", () => {
    expect(longRunHistory([run("2026-12-20", "15", "90", 0, { activityOutcome: "SKIPPED" }), run("2026-12-21", "15", ""),
      run("2026-12-22", "", "90"), run("2026-12-23", "15", "20"), run("2026-12-24", "5", "90")], START)).toBeUndefined()
  })

  it("keeps hard runs as distance but not as proof of comfort", () => {
    const history = longRunHistory([run("2026-12-20", "15", "90", 8), run("2026-12-27", "15", "90", 4)], START)
    expect(history).toMatchObject({ longest: { km: 15, minutes: 90 }, easyMinutes: [90], pain: false })
  })
})

describe("the lengths offered", () => {
  it.each([
    ["no record", HALF, undefined, [60]],
    ["a 10 km runner", 10000, runs(15, 90, [90, 90]), [60]],
    ["shorter runs", HALF, runs(8, 48, [48, 48]), [60]],
    ["pain in the window", HALF, runs(15, 90, [90, 90], true), [60]],
    ["done once", HALF, runs(15, 90), [60, 90]],
    ["done twice comfortably", HALF, runs(15, 90, [90, 90]), [60, 90, 95]],
    ["twice, but one was hard", HALF, runs(15, 90, [90]), [60, 90]],
    ["a half runner already near 21 km", HALF, runs(20, 120, [120, 120]), [60, 120, 125]],
    ["a half runner past 21 km", HALF, runs(25, 150, [150, 150]), [60, 125]],
    ["the same runs for a marathon", MARATHON, runs(25, 150, [150, 150]), [60, 150, 165]],
    ["a marathon runner at 32 km", MARATHON, runs(32, 160, [160, 160]), [60, 160]],
    ["a slower marathon runner at the end of the list", MARATHON, runs(25, 200, [200, 200]), [60, 180]],
  ] as const)("%s", (_name, event, history, expected) => {
    expect(longRunLengths(event, history)).toEqual(expected)
  })

  it("never passes 110% or the event distance at the pace of that run", () => {
    for (const [event, cap] of [[HALF, 21], [21097.5, 21], [MARATHON, 32]] as const)
      for (let km = 6; km <= 45; km += 0.7) for (const pace of [3.5, 5, 6.3, 8, 9.5]) {
        const minutes = km * pace
        for (const length of longRunLengths(event, runs(km, minutes, [minutes, minutes])).filter(m => m > 60)) {
          expect(length).toBeLessThanOrEqual(minutes * 1.1 + 1e-6)
          expect(length / pace).toBeLessThanOrEqual(cap + 1e-6)
        }
      }
  })

  it("gives the distance not to pass", () => {
    expect(longRunDistanceLimit(HALF, runs(15, 90))).toBe(16.5)
    expect(longRunDistanceLimit(HALF, runs(20, 120))).toBe(21)
    expect(longRunDistanceLimit(MARATHON, runs(30, 180))).toBe(32)
    expect(longRunDistanceLimit(10000, runs(15, 90))).toBeUndefined()
  })
})

describe("the longer long run in a plan", () => {
  beforeEach(async () => {
    localStorage.clear(); sessionStorage.clear(); setActiveLocalAccount(null)
    await initializeCanonicalJournalFixture()
    vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(new Date(`${START}T03:00:00Z`))
  })
  afterEach(() => { vi.useRealTimers(); setActiveLocalAccount(null) })
  const journal = (entries: readonly PostSessionEntry[]) => localStorage.setItem(JOURNAL_STORAGE_KEY, JSON.stringify(entries))
  const intake = (startDate: string, more: Partial<PlanBetaIntake> = {}): PlanBetaIntake => ({
    startDate, eventGroup: "GENERAL_ENDURANCE", eventDistanceM: HALF, competitionDivision: "OPEN", experienceBand: "EXPERIENCED",
    availableDayCount: "EVERY_DAY", requestedFrameLength: 7, trainingFocus: "BASE_INTENT",
    secondSessionMode: "SINGLE_SESSION_ONLY", trainingTimePreference: "MORNING", selectedDetailedTemplateRef: null,
    personalSchedule: { startDate, days: spreadTrainingDays("EVERY_DAY", 7).map(day => ({ date: isoShift(startDate, day - 1), slot: "AM" as const })) },
    ...more } as PlanBetaIntake)
  const draft = (input: PlanBetaIntake, predecessor?: PlanBetaStateV3) => {
    vi.setSystemTime(new Date(input.startDate + "T03:00:00Z"))
    const plan = generatePlanFromDraft(input, "NO_KNOWN_RISK", undefined, undefined, undefined, predecessor)
    if (plan.kind !== "generated") throw Error(JSON.stringify(plan))
    return plan
  }
  const past = [run("2026-12-20", "15", "90"), run("2026-12-27", "15", "90")]

  function preview() {
    journal(past)
    const input = intake(START), plan = draft(input), history = recentLongRuns(START)!
    const offer = longRunChoices(plan.generated, input, "BALANCED", 1, history).find(o => o.seconds === 95 * 60)!
    const next = addLongRun(plan.generated, input, offer, 1, history)!
    const save = () => saveSelectedPlanCandidate({ candidateId: next.candidates[0].candidateId, startDate: START },
      next, plan.gate, plan.intake, plan.athleteEvidence, undefined, null, null, history)
    return { save }
  }

  it("rejects a stale length or changed distance cap before the first write, without losing a retry", async () => {
    const { save } = preview()
    for (const changed of [past.slice(0, 1), [], past.map(e => ({ ...e, distanceKm: "14" })),
      [past[0]!, { ...past[1]!, activityOutcome: "PARTIAL" as const }]]) {
      journal(changed)
      expect(await save()).toMatchObject({ kind: "rejected", code: "LONG_RUN_EVIDENCE_CHANGED" })
      expect(readPlanBetaStateFromStorage().kind).toBe("missing")
    }
    journal(past)
    const saved = await save()
    expect(saved.kind).toBe("saved")
    journal([])
    expect(await save()).toEqual(saved)
    expect(readPlanBetaStateFromStorage().kind).toBe("loaded")
  })

  it("checks again in the account write callback, after the lock check", async () => {
    const { save } = preview()
    const reviews: boolean[] = []
    const spy = vi.spyOn(accountPlans, "captureAccountPlanWrite").mockReturnValueOnce({
      packet: null, storage: { getItem: () => null,
        setItem: () => { throw Error("Unexpected direct write") },
        removeItem: () => { throw Error("Unexpected direct deletion") } },
      archive: async () => null,
      save: async (_state, _retained, fresh) => {
        reviews.push(fresh!())
        journal(past.slice(0, 1))
        reviews.push(fresh!())
        return "ACCOUNT_PLAN_REVIEW_REQUIRED"
      },
    })
    try {
      expect(await save()).toMatchObject({ kind: "rejected", code: "ACCOUNT_PLAN_REVIEW_REQUIRED" })
      expect(reviews).toEqual([true, false])
    } finally { spy.mockRestore() }
  })

  it("keeps the longer entries out of the ordinary draw, each with its own intact source", () => {
    const longer = BINDABLE_WORKOUT_CATALOG.filter(e => isLongerRunId(e.id))
    expect(longer).toHaveLength(24)
    expect(longer.every(catalogSourceMatches)).toBe(true)
    expect(ALL_WORKOUT_CATALOG.some(e => isLongerRunId(e.id))).toBe(false)
  })

  it("adds the chosen length, refuses one the record does not support, and comes back out", () => {
    journal(past)
    const input = intake(START), plan = draft(input), history = recentLongRuns(START)
    const offers = longRunChoices(plan.generated, input, "BALANCED", 1, history)
    expect([...new Set(offers.map(o => o.seconds / 60))]).toEqual([60, 90, 95])
    const offer = offers.find(o => o.seconds === 95 * 60)!
    expect(addLongRun(plan.generated, input, offer)).toBeNull()
    expect(addLongRun(plan.generated, input, offer, 1, { ...history!, pain: true })).toBeNull()
    const added = addLongRun(plan.generated, input, offer, 1, history)!
    const session = added.candidates[0].sessions.find(isLongRun)!
    expect(session).toMatchObject({ day: offer.day, role: "EASY", prescription: { durationMinutes: { minimum: 95, maximum: 95 } } })
    expect(withoutLongRun(added)!.candidates[0].sessions.some(isLongRun)).toBe(false)
  })

  async function finished(minutes: number) {
    journal(past)
    const input = intake(START), plan = draft(input), history = recentLongRuns(START)
    const offer = longRunChoices(plan.generated, input, "BALANCED", 1, history).find(o => o.day === 7 && o.seconds === minutes * 60)!
    const added = addLongRun(plan.generated, input, offer, 1, history)!
    const result = await saveSelectedPlanCandidate({ candidateId: added.candidates[0].candidateId, startDate: START },
      added, plan.gate, plan.intake, plan.athleteEvidence)
    if (result.kind !== "saved") throw Error(result.code)
    return planBetaStateV3Schema.parse(result.state)
  }
  const next = intake("2027-01-11")
  const carried = (state: PlanBetaStateV3, entries: readonly PostSessionEntry[]) => {
    journal(entries)
    return draft(next, state).generated.candidates[0].sessions.filter(isLongRun)
      .map(s => s.prescription.kind === "RPE_TIME_RANGE" && s.prescription.durationMinutes.maximum)
  }
  const done = (state: PlanBetaStateV3, rpe: number, km?: string, minutes?: string) => linkedEvidence(state, rpe, "2027-01-10T09:00:00Z", "EASY")
    .map(e => e.date === "2027-01-10" && km ? { ...e, distanceKm: km, durationMin: minutes!, fieldProvenance: { ...e.fieldProvenance,
      distanceKm: { provenance: FIELD_PROVENANCE.explicit }, durationMin: { provenance: FIELD_PROVENANCE.explicit } } } : e)

  it("requires the original long-run session, not just an EASY link and a long logged time", async () => {
    const state = await finished(90)
    vi.setSystemTime(new Date("2027-01-11T03:00:00Z"))
    const entries = done(state, 3, "15", "90")
    const long = entries.find(entry => entry.date === "2027-01-10")!
    const easy = entries.filter(entry => entry.date !== long.date).slice(0, 2)
      .map(entry => ({ ...entry, distanceKm: "15", durationMin: "90", fieldProvenance: {
        ...entry.fieldProvenance, distanceKm: { provenance: FIELD_PROVENANCE.explicit },
        durationMin: { provenance: FIELD_PROVENANCE.explicit },
      } }))
    const lengths = (rows: readonly PostSessionEntry[]) => {
      journal(rows)
      return longRunLengths(HALF, recentLongRuns("2027-01-11"))
    }
    expect(easy).toHaveLength(2)
    expect(long.plannedSessionLink?.plannedRole).toBe("EASY")
    expect(easy.every(e => e.plannedSessionLink?.plannedRole === "EASY")).toBe(true)
    expect(lengths(easy)).toEqual([60])
    expect(lengths([...easy, long])).toEqual([60, 90])
    expect(lengths([past[0]!, long])).toEqual([60, 90, 95])
    expect(longRunHistory([long], "2027-01-11")).toBeUndefined()
    expect(lengths([{ ...long, id: "copy" }, long])).toEqual([60])
    expect(longRunHistory([long, { ...easy[0]!, painCheckStatus: "SIGNAL_REPORTED", painParts: { knee: 5 } }],
      "2027-01-11", () => [state])?.pain).toBe(true)
  })

  it("saves it, and the next plan repeats it without growing on its own", async () => {
    const state = await finished(90)
    expect(carried(state, [...past, ...done(state, 3, "15", "90")])).toEqual([90])
  })

  it("does not repeat a length the recent runs no longer reach", async () => {
    const state = await finished(90)
    // Only the planned day remains, confirmed without numbers: no measured run supports 90 minutes.
    expect(carried(state, done(state, 3))).toEqual([60])
  })

  it("does not repeat it after a hard one", async () => {
    const state = await finished(90)
    expect(carried(state, [...past, ...done(state, 8, "15", "90")])).toEqual([])
  })
})
