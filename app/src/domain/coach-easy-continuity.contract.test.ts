import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { initializeCanonicalJournalFixture } from "../test/canonical-journal-fixture"
import { defaultInstantCandidate } from "../screens/plan-beta/instant-plan-projection"
import { withQuickDefaults, eventGroupForDistance } from "../screens/plan-beta/plan-intake-navigation"
import { saveSelectedPlanCandidate } from "../screens/plan-beta/plan-selection"
import { linkedEvidence } from "./coach-observation.test-fixture"
import { previewCoachMethod, previewShorterEasyDays } from "./coach-method"
import { reviewPlanFit } from "./coach-plan-fit"
import { generatePlanFromDraft } from "./plan-beta-flow"
import { planBetaStateV3Schema } from "./plan-beta-schema"
import { readPlanBetaStateFromStorage, savePlanBetaState } from "./plan-beta-store"
import { nextFrameWindow, nextScheduleDraft, sessionUpperSeconds } from "./plan-schedule"
import { JOURNAL_STORAGE_KEY } from "./journal-storage-keys"
import { isoShift } from "./dates"

// Lowering after two hard sessions is off in the product. These tests keep the
// retained calculation working, so they turn it on.
vi.mock("./repeated-above-policy", () => ({ LOWER_AFTER_REPEATED_ABOVE: true }))

const startDate = "2027-01-04"
beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"] })
  vi.setSystemTime(new Date(startDate + "T03:00:00Z"))
  vi.stubGlobal("fetch", vi.fn(() => { throw Error("Synthetic runner: offline only") }))
  await initializeCanonicalJournalFixture()
})
afterEach(() => {
  localStorage.clear()
  sessionStorage.clear()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

type Choice = "EASY" | "WALK" | "CONSERVATIVE" | "SHORT_SUPPORT" | "WALK_RUN" | "LT_CONSERVATIVE" | "BALANCED"
async function start(choice: Choice, maxMinutes: number) {
  const walk = choice === "WALK"
  const mixed = choice === "SHORT_SUPPORT" || choice === "LT_CONSERVATIVE"
  const eventDistanceM = walk ? 1500 : 5000
  const draft = withQuickDefaults({
    startDate, eventDistanceM, eventGroup: eventGroupForDistance(eventDistanceM),
    experienceBand: choice === "WALK_RUN" ? "NEW_TO_RUNNING" : "DEVELOPING",
    trainingFocus: walk ? "RECOVERY_INTENT" : mixed ? "LT_INTENT" : "BASE_INTENT",
    availableDayCount: 4, trainingTimePreference: "MORNING", requestedFrameLength: 7,
    personalSchedule: { startDate, days: [0, 2, 4, 6].map(offset => ({
      date: isoShift(startDate, offset), slot: "AM" as const,
      maxMinutes: choice === "SHORT_SUPPORT" && offset % 4 === 0 ? 20 : maxMinutes,
    })) },
  })
  const result = generatePlanFromDraft(draft, "NO_KNOWN_RISK", undefined, undefined, undefined, undefined, undefined,
    choice === "EASY" || choice === "WALK_RUN" || walk ? choice : undefined)
  if (result.kind !== "generated") throw Error(result.code)
  let plan = result.generated
  const preview = result.methodPreview
  if (preview?.kind === "review") {
    const ok = previewCoachMethod(plan, result.intake, preview.method, preview.key)
    if (ok.kind !== "ready") throw Error(ok.kind)
    plan = ok.plan
  } else if (preview) expect(preview.kind).toBe("ready")
  if (choice === "SHORT_SUPPORT") {
    const short = previewShorterEasyDays(plan, result.intake)
    if (!short) throw Error("No shorter support days")
    plan = short.plan
  }
  const candidateId = plan.candidates[choice === "CONSERVATIVE" || choice === "LT_CONSERVATIVE" ? 1 : 0].candidateId
  const saved = await saveSelectedPlanCandidate({ candidateId, startDate }, plan, result.gate, result.intake, result.athleteEvidence)
  if (saved.kind !== "saved") throw Error(saved.code)
  expect(readPlanBetaStateFromStorage()).toEqual({ kind: "loaded", state: saved.state })
  return planBetaStateV3Schema.parse(saved.state)
}

const weeks = [
  ["EASY", 45, "high", 1200], ["EASY", 45, "missing", 1200], ["EASY", 45, "skip", 1200],
  ["EASY", 45, "gap", 1200], ["EASY", 45, "partial", 1200], ["CONSERVATIVE", 45, "regular", 1800],
  ["WALK", 35, "high", 900], ["WALK", 20, "high", 900], ["SHORT_SUPPORT", 55, "high", 1200],
  ["EASY", 45, "twoDaysLate", 1200], ["EASY", 45, "tuesday", 1200], ["WALK", 35, "pm", 900],
  ["WALK_RUN", 45, "regular", 1920],
  ["SHORT_SUPPORT", 55, "pm", 1200],
] as const

it.each(weeks)("keeps %s within the previous dose at %i minutes after %s", async (choice, limit, outcome, seconds) => {
  const saved = await start(choice, limit)
  const easy = saved.activePlan.sessions.filter(s => s.role === "EASY")
  expect(easy.length).toBeGreaterThanOrEqual(2)
  expect(easy.map(sessionUpperSeconds)).toEqual(easy.map(() => seconds))
  const current = planBetaStateV3Schema.parse({ ...saved, progress: saved.activePlan.sessions
    .filter(s => s.role !== "REST").map((s, i) => ({ sessionDay: s.day, sessionSlot: s.slot,
      state: outcome === "skip" && !i ? "SKIPPED" : "COMPLETED" })) })
  const role = choice === "SHORT_SUPPORT" ? "QUALITY" : "EASY"
  const target = current.activePlan.sessions.filter(s => s.role === role)
  const logs = linkedEvidence(current, 0, "2027-01-10T12:00:00Z", role).map((entry, i) => {
    const p = target[i]!.prescription
    if (p.kind !== "RPE_TIME_RANGE") throw Error("Expected timed workout")
    return { ...entry, rpe: p.rpe.maximum + (outcome === "high" || outcome === "pm" ? 1 : 0),
      ...(outcome === "partial" && !i ? { activityOutcome: "PARTIAL", planExecutionRelation: "MODIFIED" } : {}) }
  })
  vi.setSystemTime(new Date("2027-01-10T12:00:00Z"))
  localStorage.setItem(JOURNAL_STORAGE_KEY, JSON.stringify(outcome === "missing" ? [] : outcome === "skip" ? logs.slice(1) : logs))
  expect(savePlanBetaState(current).ok).toBe(true)
  const date = outcome === "gap" ? "2027-01-18" : outcome === "twoDaysLate" ? "2027-01-13" : "2027-01-11"
  vi.setSystemTime(new Date(date + "T03:00:00Z"))
  const personalSchedule = nextScheduleDraft(current.intake.personalSchedule!, 7, date)
  if (outcome === "tuesday") personalSchedule.days[0]!.date = isoShift(date, 1)
  if (outcome === "pm") personalSchedule.days[0]!.slot = "PM"
  const draft = { ...current.intake, startDate: date, personalSchedule }
  const generate = (answer?: string) => generatePlanFromDraft(draft, "NO_KNOWN_RISK", undefined, undefined, undefined, current, answer)
  if (outcome === "gap") expect(generate()).toMatchObject({ kind: "rejected", code: "CYCLE_GAP_REVIEW" })
  const next = generate(nextFrameWindow(current, date).continuedKey ?? undefined)
  if (next.kind !== "generated") throw Error(next.code)
  expect(readPlanBetaStateFromStorage()).toEqual({ kind: "loaded", state: current })
  const fit = reviewPlanFit(next.generated, next.intake, defaultInstantCandidate(next.generated))
  const candidate = fit.recommended
  if (!candidate) throw Error(fit.reason)
  for (const s of candidate.sessions.filter(s => s.role === "EASY")) {
    const old = easy.find(before => before.day === s.day && before.slot === s.slot) ?? easy[0]!
    expect(sessionUpperSeconds(s)).toBe(seconds)
    if (old.prescription.kind !== "RPE_TIME_RANGE") throw Error("No prior easy workout")
    expect(s.prescription).toMatchObject({ catalogWorkout: { catalogId: old.prescription.catalogWorkout!.catalogId } })
  }
  if (choice === "SHORT_SUPPORT") expect(next.cycleSummary?.reducedCount).toBe(2)
  const savedNext = await saveSelectedPlanCandidate({ candidateId: candidate.candidateId, startDate: date },
    next.generated, next.gate, next.intake, next.athleteEvidence, () => true, current, next.cycleDraft)
  if (savedNext.kind !== "saved") throw Error(savedNext.code)
  expect(readPlanBetaStateFromStorage()).toEqual({ kind: "loaded", state: savedNext.state })
  expect(savedNext.state.activePlan.sessions).toEqual(candidate.sessions)
}, 30000)

it.each(["EASY", "WALK"] as const)("does not turn a fifth available day into more %s after a difficult week", async choice => {
  const saved = await start(choice, 45)
  const current = planBetaStateV3Schema.parse({ ...saved, progress: saved.activePlan.sessions
    .filter(s => s.role !== "REST").map(s => ({ sessionDay: s.day, sessionSlot: s.slot, state: "COMPLETED" })) })
  vi.setSystemTime(new Date("2027-01-10T12:00:00Z"))
  localStorage.setItem(JOURNAL_STORAGE_KEY, JSON.stringify(linkedEvidence(current, 8, "2027-01-10T12:00:00Z", "EASY")))
  expect(savePlanBetaState(current).ok).toBe(true)
  const date = "2027-01-11"
  vi.setSystemTime(new Date(date + "T03:00:00Z"))
  const schedule = nextScheduleDraft(current.intake.personalSchedule!, 7, date)
  const extra = { ...schedule.days[0]!, date: isoShift(date, 1) }
  const five = { ...current.intake, startDate: date, availableDayCount: 5 as const,
    personalSchedule: { ...schedule, days: [schedule.days[0]!, extra, ...schedule.days.slice(1)] } }
  const result = generatePlanFromDraft(five, "NO_KNOWN_RISK", undefined, undefined, undefined, current)
  expect(result.kind).toBe("rejected")
  expect(result).toMatchObject({ code: "CYCLE_FREQUENCY_REVIEW" })
  expect(readPlanBetaStateFromStorage()).toEqual({ kind: "loaded", state: current })
  const retry = generatePlanFromDraft({ ...current.intake, startDate: date, personalSchedule: schedule },
    "NO_KNOWN_RISK", undefined, undefined, undefined, current)
  if (retry.kind !== "generated") throw Error(retry.code)
  const original = current.activePlan.sessions.filter(s => s.role === "EASY").map(sessionUpperSeconds)
  for (const c of retry.generated.candidates) expect(c.sessions.filter(s => s.role === "EASY").map(sessionUpperSeconds)).toEqual(original)
}, 30000)

it.each(["LT_CONSERVATIVE", "BALANCED"] as const)("keeps the selected load across a calendar change: %s", async choice => {
  const mixed = choice === "LT_CONSERVATIVE"
  const saved = await start(choice, mixed ? 55 : 45)
  const work = saved.activePlan.sessions.filter(s => s.role !== "REST")
  expect(work.filter(s => s.role === "EASY").map(sessionUpperSeconds)).toEqual(
    mixed ? [1800, 1800] : [2700, 2700, 2700, 2700])
  const current = planBetaStateV3Schema.parse({ ...saved, progress: work.map(s => ({
    sessionDay: s.day, sessionSlot: s.slot, state: "COMPLETED",
  })) })
  const stamp = "2027-01-10T12:00:00Z"
  vi.setSystemTime(new Date(stamp))
  const logs = [...linkedEvidence(current, 7, stamp, "QUALITY"), ...linkedEvidence(current, mixed ? 5 : 4, stamp, "EASY")]
  localStorage.setItem(JOURNAL_STORAGE_KEY, JSON.stringify(logs))
  expect(savePlanBetaState(current).ok).toBe(true)
  const date = "2027-01-11"
  vi.setSystemTime(new Date(date + "T03:00:00Z"))
  const schedule = nextScheduleDraft(current.intake.personalSchedule!, 7, date)
  const days = schedule.days.map(s => ({ ...s, maxMinutes: mixed ? 55 : 30 }))
  const tuesday = { ...days[0]!, date: isoShift(date, 1) }
  const five = { ...schedule, days: [days[0]!, tuesday, ...days.slice(1)] }
  const generate = (personalSchedule: typeof schedule, availableDayCount: 4 | 5) =>
    generatePlanFromDraft({ ...current.intake, startDate: date, personalSchedule, availableDayCount },
      "NO_KNOWN_RISK", undefined, undefined, undefined, current)
  if (mixed) {
    expect(generate(five, 5)).toMatchObject({ kind: "rejected", code: "CYCLE_FREQUENCY_REVIEW" })
    expect(readPlanBetaStateFromStorage()).toEqual({ kind: "loaded", state: current })
  }
  const personalSchedule = mixed ? { ...schedule, days: [tuesday, ...days.slice(1)] } : five
  const next = generate(personalSchedule, mixed ? 4 : 5)
  if (next.kind !== "generated") throw Error(next.code)
  const fit = reviewPlanFit(next.generated, next.intake, defaultInstantCandidate(next.generated))
  const candidate = fit.recommended
  if (!candidate) throw Error(fit.reason)
  if (mixed) {
    const mains = work.filter(s => s.role === "QUALITY")
    expect(mains).toHaveLength(2)
    for (const c of next.generated.candidates) {
      expect(c.sessions.filter(s => s.role === "QUALITY")).toEqual(mains)
      const easy = c.sessions.filter(s => s.role === "EASY")
      expect(easy.map(s => s.day)).toEqual([2, 5])
      expect(easy.map(sessionUpperSeconds)).toEqual([1800, 1800])
      for (const s of easy) expect(s.prescription).toMatchObject({
        catalogWorkout: { catalogId: "P-BASE-C" }, rpe: { minimum: 3, maximum: 4 },
      })
    }
  } else {
    expect(fit.reason).toBe("OTHER_FITS")
    expect(candidate.kind).toBe("CONSERVATIVE")
    expect(candidate.sessions.filter(s => s.role === "EASY").map(sessionUpperSeconds)).toEqual(Array(5).fill(1800))
    const blocked = await saveSelectedPlanCandidate({ candidateId: next.generated.candidates[0].candidateId, startDate: date },
      next.generated, next.gate, next.intake, next.athleteEvidence, () => true, current, next.cycleDraft)
    expect(blocked).toMatchObject({ code: "PERSONAL_SCHEDULE_CONFLICT" })
    expect(readPlanBetaStateFromStorage()).toEqual({ kind: "loaded", state: current })
  }
  const result = await saveSelectedPlanCandidate({ candidateId: candidate.candidateId, startDate: date },
    next.generated, next.gate, next.intake, next.athleteEvidence, () => true, current, next.cycleDraft)
  if (result.kind !== "saved") throw Error(result.code)
  expect(result.state.intake).toMatchObject({ startDate: date, personalSchedule })
  expect(result.state.activePlan.sessions).toEqual(candidate.sessions)
  expect(readPlanBetaStateFromStorage()).toEqual({ kind: "loaded", state: result.state })
}, 30000)
