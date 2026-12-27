import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { resolveCatalogBinding } from "@impl/prescription/catalog-session-binding"
import { initializeCanonicalJournalFixture } from "../test/canonical-journal-fixture"
import { withQuickDefaults } from "../screens/plan-beta/plan-intake-navigation"
import { coachMethods, previewCoachMethod, runningShape, type CoachMethod } from "./coach-method"
import { generatePlanFromDraft } from "./plan-beta-flow"
import type { PlanBetaIntake } from "./plan-beta-schema"

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"] })
  vi.setSystemTime(new Date("2026-12-27T09:00:00+09:00"))
  vi.stubGlobal("fetch", () => { throw Error("Offline test") })
  await initializeCanonicalJournalFixture()
})

afterEach(() => {
  localStorage.clear()
  sessionStorage.clear()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

function week(method: CoachMethod, overrides: Partial<PlanBetaIntake> = {}) {
  const draft = withQuickDefaults({
    eventDistanceM: 5000, eventGroup: "FIVE_K", experienceBand: "NEW_TO_RUNNING",
    availableDayCount: 3, trainingTimePreference: "MORNING", requestedFrameLength: 7,
    trainingFocus: coachMethods[method].focus, ...overrides,
  })
  const result = generatePlanFromDraft(draft, "NO_KNOWN_RISK")
  if (result.kind !== "generated") throw Error(result.code)
  return result
}

function displayed(method: CoachMethod) {
  const { generated, intake } = week(method)
  const offer = previewCoachMethod(generated, intake, method)
  const choice = offer.kind === "review" ? previewCoachMethod(generated, intake, method, offer.key) : offer
  if (choice.kind !== "ready") throw Error(choice.kind)
  return choice.plan.candidates.find(c => c.kind === choice.candidateKind)!
}

it.each(["2026-12-27", "2026-12-28"])("compares tempo with the four repeats on screen on %s", today => {
  vi.setSystemTime(new Date(today + "T09:00:00+09:00"))
  const shown = displayed("RHYTHM")
  const main = shown.sessions.find(s => s.role === "QUALITY")!
  if (main.prescription.kind !== "RPE_TIME_RANGE" || !main.prescription.catalogWorkout) throw Error("Missing workout")
  const workout = resolveCatalogBinding(main.prescription.catalogWorkout)
  expect(workout?.steps.filter(s => s.phase === "main" && s.kind === "WORK")
    .map(s => s.seconds?.maximum)).toEqual([60, 60, 60, 60])
  expect(runningShape(main)).toMatchObject({ longest: 60, totalRun: 240, seconds: 1240, continuous: false })
  const { generated, intake } = week("TEMPO")
  const initial = previewCoachMethod(generated, intake, "TEMPO")
  if (today === "2026-12-27") {
    expect(initial).toMatchObject({ kind: "review", changes: [{ from: { longest: 240, seconds: 1300 } }] })
  } else expect(initial.kind).toBe("ready")
  const request = (key?: string) => previewCoachMethod(generated, intake, "TEMPO", key, shown)
  const offer = request()
  if (offer.kind !== "review") throw Error(offer.kind)
  expect(offer.changes).toMatchObject([{
    day: main.day, slot: main.slot, from: runningShape(main), moreRunning: true, longer: false,
    to: { longest: 480, totalRun: 480, seconds: 1240, continuous: true },
  }])
  if (initial.kind === "review") expect(request(initial.key)).toEqual(offer)
  expect(request()).toEqual(offer)
  const accepted = request(offer.key)
  if (accepted.kind !== "ready") throw Error(accepted.kind)
  const selected = accepted.plan.candidates.find(c => c.kind === accepted.candidateKind)!
  expect(runningShape(selected.sessions.find(s => s.role === "QUALITY")!)).toEqual(offer.changes[0]!.to)
  expect(previewCoachMethod(generated, intake, "TEMPO", offer.key).kind).not.toBe("ready")
  expect(runningShape(main)).toEqual(offer.changes[0]!.from)
})

it("checks effort and lost breaks when switching between easy and main days in either direction", () => {
  const tempo = week("TEMPO")
  const easy = week("EASY")
  const up = previewCoachMethod(tempo.generated, tempo.intake, "TEMPO", undefined, displayed("WALK_RUN"))
  expect(up).toMatchObject({ kind: "review", changes: [{
    day: 4, dropsWalk: true, from: { walks: 2 }, to: { walks: 0 },
    effort: { previous: { minimum: 3, maximum: 4 }, next: { minimum: 6, maximum: 7 } },
  }] })
  const down = previewCoachMethod(easy.generated, easy.intake, "EASY", undefined, displayed("TEMPO"))
  if (down.kind !== "review") throw Error(down.kind)
  expect(down.changes.map(c => c.day)).toEqual([1, 4, 7])
  expect(down.changes[1]).toMatchObject({ dropsWalk: false, moreRunning: true,
    from: { totalRun: 480 }, to: { totalRun: 1200 } })
  expect(down.changes.filter(c => c.dropsWalk).map(c => c.day)).toEqual([1, 7])
})

it("requires fresh consent for a different displayed choice and rejects a different schedule or pair", () => {
  const { generated, intake } = week("TEMPO")
  const shown = displayed("RHYTHM")
  const offer = previewCoachMethod(generated, intake, "TEMPO", undefined, shown)
  if (offer.kind !== "review") throw Error(offer.kind)
  const walk = previewCoachMethod(generated, intake, "TEMPO", offer.key, displayed("WALK"))
  if (walk.kind !== "review") throw Error(walk.kind)
  expect(walk.key).not.toBe(offer.key)
  expect(walk.changes).toHaveLength(3)
  expect(walk.changes.every(c => c.longer && c.moreRunning && c.effort)).toBe(true)
  for (const other of [
    week("RHYTHM", { trainingTimePreference: "EVENING" }),
    week("RHYTHM", { availableDayCount: 4 }),
    week("RHYTHM", { experienceBand: "DEVELOPING" }),
  ]) {
    expect(previewCoachMethod(generated, intake, "TEMPO", offer.key, other.generated.candidates[0]).kind)
      .toBe("unavailable")
  }
  const mixed = { ...generated, pairId: shown.pairId }
  expect(previewCoachMethod(mixed, intake, "TEMPO", offer.key, shown).kind).toBe("unavailable")
  expect(previewCoachMethod(generated, { ...intake, firstQualityOnly: true }, "TEMPO", offer.key, shown).kind)
    .toBe("unavailable")
})

it("keeps consent tied to the exact calendar even with identical training slots", () => {
  const calendar = (startDate: string, second: string, last: string) => ({
    personalSchedule: { startDate, days: [startDate, second, last].map(date => ({ date, slot: "AM" as const })) },
  })
  const dates = calendar("2026-12-27", "2026-12-30", "2027-01-02")
  const shown = week("RHYTHM", dates).generated.candidates[0]
  const { generated, intake } = week("TEMPO", dates)
  const offer = previewCoachMethod(generated, intake, "TEMPO", undefined, shown)
  if (offer.kind !== "review") throw Error(offer.kind)
  const later = calendar("2027-01-03", "2027-01-06", "2027-01-09")
  const next = week("TEMPO", later)
  const current = week("RHYTHM", later).generated.candidates[0]
  expect(previewCoachMethod(next.generated, next.intake, "TEMPO", offer.key, current).kind).toBe("review")
})
