import { createHash } from "node:crypto"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import type { PlanCandidate } from "@impl/plan-generator/types"
import { ALL_WORKOUT_CATALOG } from "@impl/prescription/all-workout-calculator"
import { resolveCatalogBinding } from "@impl/prescription/catalog-session-binding"
import { initializeCanonicalJournalFixture } from "../test/canonical-journal-fixture"
import { defaultInstantCandidate, projectInstantRecommendation } from "../screens/plan-beta/instant-plan-projection"
import { prepareInstantIntake } from "../screens/plan-beta/instant-plan-intake"
import { eventGroupForDistance, withQuickDefaults } from "../screens/plan-beta/plan-intake-navigation"
import { saveSelectedPlanCandidate } from "../screens/plan-beta/plan-selection"
import { createSelfReportedAthleteRecord, saveAthleteRecord } from "./athlete-records"
import { describeProposal, explainScheduleProblem, reviewPlanFit } from "./coach-plan-fit"
import { previewCoachMethod, previewShorterEasyDays, type CoachMethod } from "./coach-method"
import { isoShift } from "./dates"
import { longRunOptions } from "./catalog-condition-review"
import { replaceCandidateCatalogWorkout } from "./catalog-plan-binding"
import { generatePlanFromDraft, selectPlanForActivation } from "./plan-beta-flow"
import { readArchivedOriginalPlans, readPlanBetaStateFromStorage, savePlanBetaState, type PlanBetaIntake } from "./plan-beta-store"
import { nextScheduleDraft, scheduleProblem, scheduleTimeProblems, sessionUpperSeconds } from "./plan-schedule"
import { planBetaStateV3Schema, type PlanBetaStateV3 } from "./plan-beta-schema"
import { derivePlanCycleResponse } from "./plan-cycle-response"
import { linkedEvidence } from "./coach-observation.test-fixture"
import { JOURNAL_STORAGE_KEY } from "./journal-storage-keys"
import type { PostSessionEntry } from "./journal-schema"

// Lowering after two hard sessions is off in the product. The accepted weeks run
// that way first, then once more with the retained calculation turned on.
const policy = vi.hoisted(() => ({ lower: false }))
vi.mock("./repeated-above-policy", () => ({ get LOWER_AFTER_REPEATED_ABOVE() { return policy.lower } }))

// Set TRAINORACLE_COACH_REPORT=1 to include synthetic details in a local run.
// coach-fit-lab-20261221: need-blind.tsv, comparison.json, events-main.json, calendar.json.
// Second column = historical reference.json cohort only, never the result of this run.
// ID, cohort, event, experience, explicit focus, Mon=1, slot, min cap, request, prior cue, optional [m, sec, date].
// A04, C05 and E04 use reconstructed focuses; the original division was not exported.
const cases = [
  ["A01", "saved", 800, "NEW_TO_RUNNING", "BASE", "135", "PM", 25, "이지런", "noCue"],
  ["A02", "out", 800, "DEVELOPING", null, "1346", "PM", 35, "러닝 드릴", "noCue"],
  ["A03", "unresolved", 800, "EXPERIENCED", "ATP_PC", "134567", "AM", 75, "짧은 가속 반복", "noCue", [800, 121, "2026-12-12"]],
  ["A04", "unresolved", 800, "DEVELOPING", "GLY", "1246", "PM", 45, "인터벌", "tired", [1500, 329, "2026-10-24"]],
  ["A05", "out", 800, "EXPERIENCED", null, "246", "AM", 50, "파워런", "gap"],
  ["A06", "blocked", 800, "DEVELOPING", null, "12356", "PM", 65, "인터벌", "hold", [800, 144, "2026-11-15"]],
  ["A07", "unresolved", 800, "EXPERIENCED", "ATP_PC", "13467", "AM", 60, "업힐", "noCue", [800, 129, "2026-12-06"]],
  ["B01", "saved", 1500, "NEW_TO_RUNNING", "BASE", "146", "AM", 30, "이지런", "noCue"],
  ["B02", "saved", 1500, "EXPERIENCED", "VO2", "123456", "PM", 60, "인터벌", "noCue", [1500, 266, "2026-10-18"]],
  ["B03", "out", 1500, "EXPERIENCED", null, "246", "PM", 45, "올림픽 리프팅", "hard"],
  ["B04", "saved", 1500, "DEVELOPING", "LT", "1357", "AM", 40, "크루즈 인터벌", "difficulty", [1500, 351, "2026-08-09"]],
  ["B05", "out", 1500, "EXPERIENCED", null, "12457", "AM", 55, "30미스피트", "noCue"],
  ["B06", "blocked", 1500, "DEVELOPING", null, "235", "PM", 35, "회복 달리기", "hold", [1500, 371, "2026-11-11"]],
  ["B07", "fit", 1500, "EXPERIENCED", "MIXED", "13467", "AM", 60, "빌드업", "noCue", [1500, 285, "2026-11-29"]],
  ["C01", "saved", 3000, "NEW_TO_RUNNING", "BASE", "235", "PM", 25, "걷기 섞은 이지런", "noCue", [1500, 400, "2026-11-14"]],
  ["C02", "saved", 3000, "DEVELOPING", "LT", "1346", "AM", 50, "템포런", "noCue", [3000, 757, "2026-12-05"]],
  ["C03", "saved", 3000, "EXPERIENCED", "VO2", "123456", "AM", 75, "인터벌", "noCue", [3000, 554, "2026-11-28"]],
  ["C04", "fit", 3000, "DEVELOPING", "RECOVERY", "147", "AM", 35, "회복 달리기", "gap", [3000, 824, "2025-03-16"]],
  ["C05", "unresolved", 3000, "EXPERIENCED", "ATP_PC", "13467", "AM", 50, "업힐", "noCue", [3000, 615, "2026-12-05"]],
  ["C06", "blocked", 3000, "DEVELOPING", null, "1346", "PM", 45, "인터벌", "hold", [3000, 689, "2026-10-18"]],
  ["C07", "saved", 3000, "EXPERIENCED", "LT", "2467", "PM", 55, "크루즈 인터벌", "long", [3000, 580, "2026-11-01"]],
  ["D01", "saved", 5000, "NEW_TO_RUNNING", "BASE", "135", "AM", 30, "이지런", "noCue"],
  ["D02", "saved", 5000, "DEVELOPING", "VO2", "1346", "PM", 60, "인터벌", "noCue", [5000, 1450, "2026-12-06"]],
  ["D03", "saved", 5000, "EXPERIENCED", "LT", "123456", "AM", 70, "템포런", "long", [5000, 915, "2026-12-05"]],
  ["D04", "saved", 5000, "DEVELOPING", "MIXED", "146", "PM", 40, "빌드업", "sleep", [5000, 1612, "2026-04-12"]],
  ["D05", "fit", 5000, "EXPERIENCED", "LT", "13467", "AM", 65, "크루즈 인터벌", "noCue", [5000, 1123, "2026-11-29"]],
  ["D06", "blocked", 5000, "NEW_TO_RUNNING", null, "135", "AM", 30, "템포런", "hold", [5000, 2035, "2026-11-22"]],
  ["D07", "saved", 5000, "DEVELOPING", "BASE", "2367", "AM", 55, "롱런", "noCue", [3000, 730, "2026-10-18"]],
  ["E01", "saved", 10000, "EXPERIENCED", "VO2", "13467", "AM", null, "인터벌", "noCue", [10000, 2900, "2026-11-29"]],
  ["E02", "saved", 10000, "DEVELOPING", "LT", "12467", "PM", 45, "템포런", "tired", [10000, 3390, "2026-11-15"]],
  ["E03", "saved", 10000, "NEW_TO_RUNNING", "BASE", "135", "AM", 25, "이지런", "noCue", [5000, 1870, "2026-10-25"]],
  ["E04", "saved", 10000, "DEVELOPING", "MIXED", "135", "AM", 60, "변속주", "noCue"],
  ["E05", "saved", 10000, "EXPERIENCED", "LT", "123456", "AM", 80, "크루즈 인터벌", "noCue", [10000, 2128, "2026-12-06"]],
  ["E06", "blocked", 10000, "EXPERIENCED", null, "13467", "AM", 100, "롱런", "hold", [10000, 2760, "2026-12-06"]],
  ["E07", "saved", 10000, "DEVELOPING", "MIXED", "13467", "PM", 65, "빌드업", "noCue", [10000, 3070, "2026-09-20"]],
  ["F01", "saved", 21097, "DEVELOPING", "BASE", "1347", "AM", 90, "롱런", "long", [10000, 3270, "2026-11-22"]],
  ["F02", "fit", 21097, "EXPERIENCED", "LT", "13467", "AM", 70, "템포런", "noCue", [21097, 5720, "2026-11-08"]],
  ["F03", "saved", 21097, "NEW_TO_RUNNING", "BASE", "246", "PM", 25, "이지런", "break"],
  ["F04", "fit", 21097, "EXPERIENCED", "BASE", "1234567", "AM", 110, "롱런", "noCue", [21097, 4911, "2026-11-29"]],
  ["F05", "saved", 21097, "DEVELOPING", "RECOVERY", "1457", "PM", 35, "회복 달리기", "sleep", [5000, 1440, "2026-12-13"]],
  ["F06", "blocked", 21097, "DEVELOPING", null, "13467", "AM", 60, "크루즈 인터벌", "hold", [10000, 2820, "2026-11-15"]],
  ["F07", "fit", 21097, "EXPERIENCED", "VO2", "13467", "AM", 55, "인터벌", "gap", [21097, 5761, "2025-10-12"]],
  ["G01", "fit", 42195, "DEVELOPING", "BASE", "13467", "AM", 120, "롱런", "noCue", [21097, 6382, "2026-11-08"]],
  ["G02", "saved", 42195, "EXPERIENCED", "LT", "123456", "AM", 90, "템포런", "long", [42195, 12554, "2026-10-18"]],
  ["G03", "saved", 42195, "NEW_TO_RUNNING", "BASE", "135", "PM", 30, "이지런", "noCue"],
  ["G04", "fit", 42195, "EXPERIENCED", "MIXED", "1234567", "AM", 115, "빌드업", "noCue", [42195, 10312, "2026-11-01"]],
  ["G05", "saved", 42195, "DEVELOPING", "RECOVERY", "2467", "PM", 30, "회복 달리기", "gap", [42195, 16530, "2024-11-03"]],
  ["G06", "blocked", 42195, "EXPERIENCED", null, "13467", "AM", 75, "인터벌", "hold", [42195, 12345, "2026-12-13"]],
  ["G07", "fit", 42195, "EXPERIENCED", "LT", "13467", "AM", 65, "크루즈 인터벌", "noCue", [10000, 2295, "2026-11-15"]],
] as const

type Runner = typeof cases[number]
type Mode = "base" | "days" | "exact"
const startDate = "2027-01-04"
const showDetails = process.env.TRAINORACLE_COACH_REPORT === "1"
const distances = [800, 1500, 3000, 5000, 10000, 21097, 42195] as const
const methods = new Map(ALL_WORKOUT_CATALOG.map(x => [x.id, x.methodGroup]))
// Narrow comparison from tableqa-check.mjs. An unmapped request is not a verified match.
const requested: Record<string, string> = {
  "이지런": "BASE:CONTINUOUS", "걷기 섞은 이지런": "BASE:WALK_BREAKS", "회복 달리기": "REC:RECOVERY_JOG",
  "크루즈 인터벌": "LT:LONG_SPLIT", "템포런": "LT:CONTINUOUS", "인터벌": "VO2:TWO_MINUTE", "변속주": "MIX:TIMED_RHYTHM",
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] })
  vi.setSystemTime(new Date(startDate + "T09:00:00+09:00"))
  vi.stubGlobal("fetch", vi.fn(() => { throw Error("Offline synthetic comparison") }))
})
afterEach(() => {
  policy.lower = false
  localStorage.clear()
  sessionStorage.clear()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

async function reset(row?: Runner) {
  localStorage.clear()
  sessionStorage.clear()
  await initializeCanonicalJournalFixture()
  const race = row?.[10]
  if (race) {
    const [eventDistanceM, performanceSeconds, achievedOn] = race
    const record = createSelfReportedAthleteRecord({ id: "synthetic-" + row[0], purpose: "RECENT_RESULT",
      eventDistanceM, performanceSeconds, achievedOn, seasonId: null }, new Date())
    expect(saveAthleteRecord(record).ok).toBe(true)
  }
}

function input([id, , eventDistanceM, experienceBand, focus, days, slot, cap]: Runner, mode: Mode) {
  // E04's third day is a team commitment, not a free Wednesday. Only the old count-only run used three.
  const confirmed = id === "E04" ? days.replace("3", "") : days
  const availableDayCount = days.length === 7 ? "EVERY_DAY" : days.length as 3 | 4 | 5 | 6
  const personalSchedule = { startDate, days: [...confirmed].map(day => ({
    date: isoShift(startDate, Number(day) - 1), slot,
    ...(mode === "exact" && cap !== null ? { maxMinutes: id === "E04" && day === "1" ? 20 : cap } : {}),
  })) }
  return {
    eventDistanceM, eventGroup: eventGroupForDistance(eventDistanceM), experienceBand, availableDayCount,
    requestedFrameLength: 7, startDate, trainingTimePreference: slot === "AM" ? "MORNING" : "EVENING",
    ...(focus && { trainingFocus: `${focus}_INTENT` as const }),
    ...(mode !== "base" && { personalSchedule }),
  } satisfies Partial<PlanBetaIntake>
}

function sessions(candidate: Pick<PlanCandidate, "sessions">) {
  return candidate.sessions.filter(s => s.role !== "REST").map(s => {
    const p = s.prescription
    if (p.kind !== "RPE_TIME_RANGE") throw Error("Unexpected prescription in the fixed general-plan cohort")
    const workout = p.catalogWorkout && resolveCatalogBinding(p.catalogWorkout)
    const steps = workout?.steps ?? []
    const total = steps.length && steps.every(step => step.seconds !== null)
      ? steps.reduce((n, step) => n + step.seconds!.maximum, 0) : null
    if (total !== null) expect(total).toBe(sessionUpperSeconds(s))
    const code = p.catalogWorkout?.catalogId
    return { day: s.day, slot: s.slot, role: s.role, aim: s.plannedEnergyIntent, code,
      method: code ? methods.get(code) : undefined, rpe: p.rpe, duration: p.durationMinutes,
      total, parts: steps.map(step => [step.phase, step.kind, step.modality, step.intent, step.seconds?.maximum] as const) }
  })
}

// Same three projections as baseline.mjs. Compare the combined digest to reference.json
// rows with digests, mapped to [row.id, row.digests[0]]. No frozen result gates the run.
const hash = (items: unknown) => createHash("sha256").update(JSON.stringify(items)).digest("hex")
function stamp(pair: ReturnType<typeof sessions>[]) {
  return {
    methods: hash(pair.map(list => list.map(s => [s.role, s.method ?? s.aim]))),
    detail: hash(pair.map(list => list.map(s => [s.code ?? null, s.rpe, s.duration]))),
    time: hash(pair.map(list => list.map(s => [s.day, s.slot]))),
  }
}

function measure(row: Runner, candidate: PlanCandidate) {
  const exact = input(row, "exact")
  const days = exact.personalSchedule!.days
  const list = sessions(candidate)
  const calendar = list.length === days.length && days.every(d =>
    list.some(s => isoShift(startDate, s.day - 1) === d.date && s.slot === d.slot))
  const complete = list.length > 0 && list.every(s => s.total !== null && s.total > 0)
  const known = days.every(d => d.maxMinutes !== undefined) && complete
  const over = list.filter(s => {
    const cap = days.find(d => d.date === isoShift(startDate, s.day - 1))?.maxMinutes
    return cap !== undefined && s.total !== null && s.total > cap * 60
  })
  const fit = calendar && known && !over.length
  const issue = scheduleProblem(exact, candidate.sessions)
  if (known && row[0] !== "E04") expect(issue === null, row[0]).toBe(fit)
  const target = list.filter(s => s.aim === exact.trainingFocus)
  const match = target.map(s => !!s.method && s.method === requested[row[8]])
  const main = target.map(s => s.parts.filter(([phase]) => phase === "main"))
  const week = complete ? list.reduce((n, s) => n + s.total!, 0) : null
  return { calendar, fit, known, mapped: !!requested[row[8]], first: !!match[0], all: !!match.length && match.every(Boolean),
    walk: main.filter(parts => parts.some(([, , mode]) => mode === "WALK")).length,
    work: main[0]?.filter(([, kind]) => kind === "WORK").map(step => step[4]),
    week, labelDelta: week === null ? null : list.reduce((n, s) => n + s.duration.maximum * 60, 0) - week,
    slots: list.map(s => [s.day, s.slot, s.total] as const), methods: target.map(s => s.method), issue }
}

// Reproduce PlanCandidates' initial choice, not a manually picked best case.
async function run(row: Runner, mode: Mode) {
  const [id, cohort] = row
  await reset(row)
  const draft = withQuickDefaults(input(row, mode))
  const result = generatePlanFromDraft(draft, "NO_KNOWN_RISK")
  if (id === "E04" && mode !== "base") {
    expect(result).toMatchObject({ kind: "rejected", code: "MINIMUM_PROFILE_INCOMPLETE" })
    expect(readPlanBetaStateFromStorage().kind).toBe("missing")
    return { id, cohort, status: "TEAM_DATES_UNRESOLVED", saved: false, fit: false, matches: false }
  }
  if (result.kind !== "generated") throw Error(id + " " + mode + ": " + result.code)
  const { generated, gate, intake, athleteEvidence } = result
  expect(intake.personalSchedule).toEqual(draft.personalSchedule)
  const preference = defaultInstantCandidate(generated)
  const review = reviewPlanFit(generated, intake, preference)
  const chosen = mode === "base" ? generated.candidates.find(c => c.kind === "BALANCED")! : review.recommended ?? preference
  const second = generated.candidates.find(c => c !== chosen)!
  const view = projectInstantRecommendation(chosen, startDate)
  const assess = (candidate: PlanCandidate) => {
    const selection = selectPlanForActivation(candidate.candidateId, generated, gate, { ...intake, startDate }, athleteEvidence)
    const issue = scheduleProblem(intake, candidate.sessions)
    // Saving stops at the first conflict. The coach should explain the tightest day.
    const shown = review.options.find(x => x.candidate === candidate)?.problem
    const shortfall = (p: NonNullable<typeof issue>) => p.requiredSeconds! - p.limitSeconds!
    const conflicts = issue?.kind === "TIME" ? scheduleTimeProblems(intake, candidate.sessions) : []
    const worst = conflicts.length && conflicts.every(p => p.kind === "TIME")
      ? conflicts.reduce((a, b) => shortfall(b) > shortfall(a) ? b : a) : issue
    expect(shown, id).toEqual(worst)
    if (issue) expect(selection).toMatchObject({ kind: "rejected", code: "PERSONAL_SCHEDULE_CONFLICT" })
    return { ...measure(row, candidate), selected: selection.kind === "selected" }
  }
  const actual = assess(chosen), other = assess(second)
  const manual = review.reason === "REVIEW_METHOD"
  if (manual) {
    expect(review.recommended, id).toBeUndefined()
    expect(review.choice?.candidate, id).toBe(second)
    expect(review.choice?.message).toContain("걷기")
    expect(other.selected && other.fit && !actual.selected, id).toBe(true)
  } else if (mode === "exact" && other.selected && other.fit) expect(actual.selected && actual.fit, id).toBe(true)
  const conflict = review.options.find(x => x.candidate === chosen)?.problem
  const explanation = conflict ? explainScheduleProblem(startDate, conflict) : describeProposal(chosen, review, startDate)
  if (conflict) {
    expect(review.recommended).toBeUndefined()
    expect(other.selected).toBe(manual)
  }
  const visible = view?.days.flatMap(day => day.sessions.filter(s => s.role !== "OFF").map(s => [day.date, s.slotLabel]))
  expect(visible, id).toEqual(actual.slots.map(([day, slot]) => [isoShift(startDate, day - 1), slot === "AM" ? "오전" : "오후"]))
  async function persist(candidate: PlanCandidate, selected: boolean) {
    const save = await saveSelectedPlanCandidate({ candidateId: candidate.candidateId, startDate }, generated, gate, intake, athleteEvidence)
    const read = readPlanBetaStateFromStorage()
    expect(save.kind === "saved", id).toBe(selected)
    if (save.kind !== "saved") {
      expect(read.kind).toBe("missing")
      expect(["MAIN_CONFIGURATION_REQUIRED", "PERSONAL_SCHEDULE_CONFLICT"], id).toContain(save.code)
      return save.code
    }
    expect(read).toEqual({ kind: "loaded", state: save.state })
    expect(save.state.activePlan.sessions).toEqual(candidate.sessions)
    expect(save.state.version).toBe(3)
    if (save.state.version === 3) expect(save.state.intake.personalSchedule).toEqual(draft.personalSchedule)
    return "saved"
  }
  // If the original preference was ruled out, try saving it first and verify no state leaks.
  if (mode === "exact" && !manual && (chosen !== preference || conflict)) {
    expect(await persist(second, other.selected)).toBe("PERSONAL_SCHEDULE_CONFLICT")
  }
  const status = await persist(chosen, actual.selected)
  if (manual) {
    expect(status).toBe("PERSONAL_SCHEDULE_CONFLICT")
    expect(readPlanBetaStateFromStorage().kind).toBe("missing")
    expect(await persist(second, other.selected)).toBe("saved")
  }
  const saved = status === "saved"
  return { id, cohort, status: manual ? "REVIEW_METHOD" : status, saved, actual, switched: chosen !== preference, other,
    pick: chosen.kind, reason: explanation ?? view?.reason, generic: !explanation, duration: view?.durationLabel, fit: saved && actual.fit,
    matches: saved && actual.fit && actual.all, cue: row[9] }
}

it("compares the original cohort without promoting blocked, unknown or alternative results", async () => {
  expect(new Set(cases.map(row => row[0])).size).toBe(cases.length)
  const modes = ["base", "days", "exact"] as const
  type Result = Awaited<ReturnType<typeof run>>
  const runs: Record<Mode, Result[]> = { base: [], days: [], exact: [] }
  const blocked = [], unconfirmed = [], lostWalk = []
  for (const row of cases) {
    const [id, cohort] = row
    if (cohort === "out") continue
    if (cohort === "blocked") {
      await reset(row)
      const stop = generatePlanFromDraft(withQuickDefaults(input(row, "exact")), "REVIEW_REQUIRED")
      expect(stop).toEqual({ kind: "blocked", code: "CURRENT_CHECK_REQUIRES_REVIEW" })
      expect(readPlanBetaStateFromStorage().kind).toBe("missing")
      blocked.push(id)
      continue
    }
    for (const mode of modes) runs[mode].push(await run(row, mode))
    const days = runs.days.at(-1)!, exact = runs.exact.at(-1)!
    if (exact.fit && exact.actual && days.actual && exact.actual.walk < days.actual.walk) {
      lostWalk.push({ id, walkingSessions: [days.actual.walk, exact.actual.walk],
        firstWorkSeconds: [days.actual.work, exact.actual.work] })
    }
    if (exact.matches && exact.cue !== "noCue") unconfirmed.push(id)
  }
  const fixed = (mode: Mode) => runs[mode].filter(x => x.cohort === "saved" || x.cohort === "fit")
  const stats = modes.map(mode => {
    const all = fixed(mode)
    expect(all.map(x => x.id)).toEqual(fixed("base").map(x => x.id))
    expect(all).toHaveLength(34)
    return { mode, denominator: all.length, read: all.filter(x => x.saved).length,
      calendar: all.filter(x => x.saved && x.actual?.calendar).length,
      fit: all.filter(x => x.fit).length, first: all.filter(x => x.fit && x.actual?.first).length,
      all: all.filter(x => x.matches).length, switchedFit: all.filter(x => x.fit && x.switched).map(x => x.id),
      missed: all.filter(x => !x.saved).map(x => [x.id, x.status, x.actual?.issue, x.other?.issue]),
      unknown: all.filter(x => x.saved && !x.actual?.known).map(x => x.id),
      lost: all.filter(x => !x.fit && x.cohort === "fit").map(x => x.id),
      newFit: all.filter(x => x.fit && x.cohort !== "fit").map(x => x.id) }
  })
  const exact = fixed("exact")
  expect(stats[0]).toMatchObject({ mode: "base", fit: 9, read: 34 })
  expect(stats[2]).toMatchObject({ mode: "exact", lost: [], unknown: ["E01"] })
  expect(stats[2]!.fit).toBeGreaterThanOrEqual(22)
  // It was 8 only for some start dates. Cycle order gives 6 on any date; raise it when plans follow the event.
  expect(stats[2]!.all).toBeGreaterThanOrEqual(6)
  expect(blocked).toHaveLength(7)
  expect(lostWalk).toHaveLength(0)
  const explicitChoice = exact.filter(x => x.status === "REVIEW_METHOD").map(x => x.id)
  expect(explicitChoice).toEqual(["A01", "B01", "C01", "D01", "E03", "F03", "G03"])
  if (!showDetails) return
  console.info("fit", JSON.stringify({ cohort: cases.length, stats, blocked, excluded: cases.filter(x => x[1] === "out").map(x => x[0]),
    baselineSaved: runs.base.filter(x => x.saved).length, baselineRejected: runs.base.filter(x => !x.saved).map(x => [x.id, x.status]),
    lostWalk, explicitChoice, unconfirmed, reasons: new Set(exact.filter(x => x.fit).map(x => x.reason)).size,
    firstOnly: exact.filter(x => x.fit && x.actual?.first && !x.matches).map(x => x.id),
    unmapped: exact.filter(x => x.fit && !x.actual?.mapped).map(x => x.id),
    different: exact.filter(x => x.fit && x.actual?.mapped && !x.actual.first).map(x => x.id),
    matched: exact.filter(x => x.matches).map(x => x.id),
    generic: exact.filter(x => x.fit && x.generic).map(x => x.id),
    labelDifferences: exact.filter(x => x.fit && x.actual?.labelDelta).map(x => [x.id, x.duration, x.actual?.week, x.actual?.labelDelta]) }))
  // ID, baseline seconds, displayed candidate, receipt, draft seconds, target methods, [Mon=1, slot, seconds][], reason.
  console.info("rows", JSON.stringify(exact.map((x, i) => [x.id, fixed("base")[i]?.actual?.week,
    x.pick, x.status, x.actual?.week, x.actual?.methods, x.actual?.slots, x.reason])))
}, 120000)

it("switches only the event in the fixed-focus pair and separately measures the record-free quick choice", async () => {
  type Comparison = { id: string; same: boolean; complete: boolean; switched: boolean; secondOnly: boolean; methodChanged: boolean }
  const fixed: Comparison[] = [], quick: Comparison[] = [], stamps = []
  for (const row of cases) {
    if (row[1] === "out" || row[1] === "blocked") continue
    const source = input(row, "base")
    const next = distances[(distances.indexOf(row[2]) + 1) % distances.length]!
    for (const explicit of [true, false]) {
      await reset(explicit ? row : undefined)
      const pair = [row[2], next].map(eventDistanceM => {
        const { trainingFocus, ...rest } = source
        const base = { ...rest, eventDistanceM, eventGroup: eventGroupForDistance(eventDistanceM) }
        const draft = explicit ? withQuickDefaults({ ...base, trainingFocus })
          : prepareInstantIntake(base, { kind: "NO_RECORD", eventDistanceM })
        const g = generatePlanFromDraft(draft, "NO_KNOWN_RISK")
        if (g.kind !== "generated") throw Error(row[0] + ": " + g.code)
        if (explicit) expect(g.intake.trainingFocus).toBe(trainingFocus)
        return { focus: g.intake.trainingFocus, plans: g.generated.candidates.map(sessions) }
      })
      const [a, b] = [pair[0]!, pair[1]!]
      const before = stamp(a.plans)
      if (explicit) stamps.push([row[0], before])
      const complete = pair.every(x => x.plans.every(plan => plan.length && plan.every(s => s.code && s.total !== null && s.total > 0)))
      const same = JSON.stringify(a.plans) === JSON.stringify(b.plans)
      const after = stamp(b.plans)
      expect(after.time, row[0]).toBe(before.time)
      const easy = (plans: typeof a.plans) => plans.map(plan => plan.filter(s => s.role !== "QUALITY"))
      expect(easy(b.plans), row[0]).toEqual(easy(a.plans))
      // The first purpose alone is not the program. In these adjacent pairs
      // the event changes only the second main, never an explicit request.
      const second = !explicit && row[2] === 800 && row[3] === "EXPERIENCED" ? ["GLY_INTENT", "VO2_INTENT"]
        : !explicit && row[2] === 10000 && row[3] !== "NEW_TO_RUNNING" ? ["VO2_INTENT", "LT_INTENT"] : null
      const secondOnly = !!second && a.plans.some(plan => plan.filter(s => s.role === "QUALITY").length >= 2)
      if (secondOnly && second) {
        expect(b.focus, row[0]).toBe(a.focus)
        for (const [i, plan] of a.plans.entries()) {
          const x = plan.filter(s => s.role === "QUALITY")
          const y = b.plans[i]!.filter(s => s.role === "QUALITY")
          expect(y.length, row[0]).toBe(x.length)
          expect(y[0], row[0]).toEqual(x[0])
          if (x.length >= 2) expect([x[1]!.aim, y[1]!.aim], row[0]).toEqual(second)
        }
      }
      const comparison = explicit ? fixed : quick
      comparison.push({ id: row[0], same, complete, switched: a.focus !== b.focus, secondOnly,
        methodChanged: before.methods !== after.methods })
    }
  }
  for (const [path, data] of [["fixed", fixed], ["quick", quick]] as const) {
    expect(data).toHaveLength(38)
    for (const pair of data) {
      const changed = pair.switched || pair.secondOnly
      expect(pair.same, pair.id).toBe(!changed)
      expect(pair.methodChanged, pair.id).toBe(changed)
    }
    if (path === "fixed") expect(data.every(x => !x.switched)).toBe(true)
    else {
      expect(data.every(x => x.complete)).toBe(true)
      expect(data.filter(x => x.switched).length).toBeGreaterThanOrEqual(13)
      expect(data.filter(x => x.secondOnly).map(x => x.id)).toEqual(["A03", "A07", "E01", "E02", "E05", "E07"])
    }
    if (!showDetails) continue
    console.info(path, JSON.stringify({ pairs: data.length, same: data.filter(x => x.same).length,
      sameComplete: data.filter(x => x.same && x.complete).length, incomplete: data.filter(x => !x.complete).map(x => x.id),
      focusChanges: data.filter(x => x.switched).length, methodChanges: data.filter(x => x.methodChanged).length,
      changes: data.filter(x => !x.same).map(x => x.id) }))
  }
  if (showDetails) console.info("reference digest", hash(stamps))
}, 120000)

// Keep the historical scoring dictionary independent of the engine. Unsupported
// wishes and missing limits stay in the denominator. Consent is a second run.
const expressed: Partial<Record<Runner[8], CoachMethod>> = {
  "이지런": "EASY", "걷기 섞은 이지런": "WALK_RUN", "회복 달리기": "RECOVERY_JOG",
  "크루즈 인터벌": "CRUISE", "템포런": "TEMPO", "인터벌": "INTERVAL", "변속주": "RHYTHM",
}

async function requestedPlan(row: Runner) {
  await reset(row)
  const draft = withQuickDefaults(input(row, "exact"))
  const method = expressed[row[8]]
  const result = generatePlanFromDraft(draft, "NO_KNOWN_RISK", undefined, undefined, undefined, undefined, undefined, method)
  if (result.kind !== "generated") throw Error(row[0] + ": " + result.code)
  return result
}

it("measures the fixed 34 with a stated method, separating additional answers from direct recommendations", async () => {
  const direct: string[] = [], consent: string[] = [], schedule: string[] = [], reasons: string[][] = []
  for (const row of cases.filter(x => x[1] === "saved" || x[1] === "fit")) {
    const id = row[0]
    if (id === "E04") { reasons.push([id, "TEAM_DATES_UNRESOLVED"]); continue }
    const result = await requestedPlan(row)
    const { methodPreview: review, intake, gate, athleteEvidence } = result
    let plan = result.generated
    const needsAnswer = review?.kind === "review"
    if (needsAnswer) {
      expect(previewCoachMethod(plan, intake, review.method, "different").kind).toBe("review")
      const accepted = previewCoachMethod(plan, intake, review.method, review.key)
      if (accepted.kind !== "ready") throw Error("Confirmed choice rejected: " + id)
      if (row[8] === "회복 달리기") {
        expect(review.changes.every(s => s.dropsWalk && s.from.totalRun < s.to.totalRun)).toBe(true)
      }
      plan = accepted.plan
    }
    const fit = reviewPlanFit(plan, intake, defaultInstantCandidate(plan))
    const candidate = fit.recommended
    if (!candidate) {
      reasons.push([id, review?.kind ?? "no method", fit.reason])
      continue
    }
    const measurement = measure(row, candidate)
    const saved = await saveSelectedPlanCandidate({ candidateId: candidate.candidateId, startDate }, plan, gate, intake, athleteEvidence)
    if (saved.kind !== "saved") throw Error(id + ": " + saved.code)
    const read = readPlanBetaStateFromStorage()
    expect(read).toEqual({ kind: "loaded", state: saved.state })
    expect(saved.state.activePlan.sessions).toEqual(candidate.sessions)
    if (measurement.fit) schedule.push(id)
    if (measurement.fit && measurement.all) (needsAnswer ? consent : direct).push(id)
    else reasons.push([id, review?.kind ?? "no method", measurement.known ? "different" : "unknown"])
  }
  if (showDetails) console.info("coach-fit", JSON.stringify({ direct, consent, schedule, reasons }))
  expect(direct.length + consent.length + reasons.length).toBe(34)
  expect(direct).toEqual(["B02", "C03", "C07", "D02", "D05", "E05", "F02", "F07", "G07"])
  expect(consent).toEqual(["A01", "B01", "C02", "C04", "D01", "D03", "E03", "F03", "F05", "G02", "G03", "G05"])
  expect(schedule).toHaveLength(28)
  expect(schedule).toEqual(expect.arrayContaining(eligible))
}, 120000)

it("compares walking with running even when the runner changes the training goal", async () => {
  const runner = cases.find(x => x[0] === "C04")!
  await reset(runner)
  const draft = withQuickDefaults(input(runner, "exact"))
  const walk = generatePlanFromDraft(draft, "NO_KNOWN_RISK", undefined, undefined, undefined, undefined, undefined, "WALK")
  const easy = generatePlanFromDraft({ ...draft, trainingFocus: "BASE_INTENT" }, "NO_KNOWN_RISK")
  if (walk.kind !== "generated" || easy.kind !== "generated") throw Error("Expected two valid initial plans")
  const result = previewCoachMethod(easy.generated, easy.intake, "EASY", undefined, walk.generated.candidates[0])
  if (result.kind !== "review") throw Error(result.kind)
  expect(result.changes.every(c => c.dropsWalk && c.from.totalRun === 0 && c.to.totalRun > 0)).toBe(true)
})

it("does not remove the displayed walk breaks when returning to a default easy run without review", async () => {
  const runner = cases.find(x => x[0] === "D07")!
  const { generated, intake } = await requestedPlan(runner)
  const offer = previewCoachMethod(generated, intake, "WALK_RUN")
  const actual = offer.kind === "review" ? previewCoachMethod(generated, intake, "WALK_RUN", offer.key) : offer
  if (actual.kind !== "ready") throw Error(actual.kind)
  const current = actual.plan.candidates[0]
  const change = previewCoachMethod(generated, intake, "EASY", undefined, current)
  if (change.kind !== "review") throw Error(change.kind)
  expect(change.changes.some(c => c.dropsWalk && c.from.longest < c.to.longest)).toBe(true)
  expect(previewCoachMethod(generated, intake, "EASY", "different", current).kind).toBe("review")
  expect(previewCoachMethod(generated, intake, "EASY", change.key, current).kind).toBe("ready")
  expect(previewCoachMethod(generated, intake, "EASY", change.key, generated.candidates[0]).kind).not.toBe("ready")
})

it("keeps the requested walking method when a recorded result is present but no pace template was bound", async () => {
  const row = cases.find(x => x[0] === "C04")!
  await reset(row)
  const draft = withQuickDefaults(input(row, "exact"))
  const selection = { selectedRecordId: "synthetic-C04" }
  const result = generatePlanFromDraft(draft, "NO_KNOWN_RISK", selection, undefined, undefined, undefined, undefined, "WALK")
  if (result.kind !== "generated") throw Error(result.code)
  expect(result.prescriptionBinding).toMatchObject({ kind: "fallback", code: "PACE_TARGET_FALLBACK_NO_EXPLICIT_TEMPLATE" })
  expect(result.methodPreview?.kind).toBe("ready")
  expect(sessions(result.generated.candidates[0]).every(s => s.method === "REC:WALK")).toBe(true)
  expect(generatePlanFromDraft(draft, "REVIEW_REQUIRED", selection, undefined, undefined, undefined, undefined, "WALK").kind).toBe("blocked")
})

it("lists a long run only on a day that fits the entire displayed candidate", async () => {
  const { generated, intake } = await requestedPlan(cases.find(x => x[0] === "F04")!)
  const schedule = intake.personalSchedule!
  const restricted = { ...intake, personalSchedule: { ...schedule, days: schedule.days.map((d, i) =>
    i === 4 ? { ...d, maxMinutes: 35 } : d) } }
  expect(longRunOptions(generated, restricted, generated.candidates[0].kind)).toEqual([])
  const options = longRunOptions(generated, restricted, generated.candidates[1].kind)
  expect(options.map(o => o.day)).toEqual([1, 2, 3, 4, 6, 7])
})

it("only offers a long run for an eligible day; confirmation and extra time must be real before saving", async () => {
  for (const name of ["D07", "F01", "G01", "F04"]) {
    const runner = cases.find(x => x[0] === name)!
    const { generated, intake, gate, athleteEvidence } = await requestedPlan(runner)
    const before = JSON.stringify(generated)
    const options = longRunOptions(generated, intake)
    expect(JSON.stringify(generated)).toBe(before)
    if (runner[0] !== "F04") {
      expect(options).toEqual([])
      continue
    }
    expect(options.map(o => o.day)).toEqual([1, 2, 3, 4, 5, 6, 7])
    const choice = options[4]!
    expect(choice.seconds).toBe(3600)
    const inputs = { eventDistanceM: intake.eventDistanceM, experience: intake.experienceBand, fiveK: null,
      segmentPaces: [], availableSeconds: null, confirmedRequirements: [] }
    expect(replaceCandidateCatalogWorkout(generated, choice, choice.catalogId, inputs, true)).toBeNull()
    const confirmed = { ...inputs, confirmedRequirements: ["RECENT_LONG_RUN_BASELINE"] }
    expect(replaceCandidateCatalogWorkout(generated, choice, choice.catalogId, confirmed)).toBeNull()
    const longer = replaceCandidateCatalogWorkout(generated, choice, choice.catalogId, confirmed, true)!
    expect(longRunOptions(longer, intake)).toEqual([])
    const schedule = intake.personalSchedule!
    const restricted = { ...intake, personalSchedule: { ...schedule, days: schedule.days.map((d, i) =>
      i === 4 ? { ...d, maxMinutes: 55 } : d) } }
    expect(longRunOptions(generated, restricted).map(o => o.day)).toEqual([1, 2, 3, 4, 6, 7])
    const { candidateId, sessions: active } = longer.candidates[0]
    expect(active.filter(s => s.day !== choice.day)).toEqual(generated.candidates[0].sessions.filter(s => s.day !== choice.day))
    expect(sessionUpperSeconds(active.find(s => s.day === choice.day)!)).toBe(choice.seconds)
    const saved = await saveSelectedPlanCandidate({ candidateId, startDate }, longer, gate, intake, athleteEvidence)
    if (saved.kind !== "saved") throw Error(saved.code)
    expect(readPlanBetaStateFromStorage()).toEqual({ kind: "loaded", state: saved.state })
    expect(saved.state.activePlan.sessions).toEqual(active)
  }
}, 40000)

async function saveWithChoice(row: Runner, method: CoachMethod, override: Partial<PlanBetaIntake> = {}) {
  await reset(row)
  const draft = withQuickDefaults({ ...input(row, "exact"), ...override })
  const result = generatePlanFromDraft(draft, "NO_KNOWN_RISK", undefined, undefined, undefined, undefined, undefined, method)
  if (result.kind !== "generated" || !result.methodPreview) throw Error(row[0] + " " + (result.kind === "generated" ? "no preview" : result.code))
  const { methodPreview: offer, intake, gate, athleteEvidence } = result
  const accepted = offer.kind === "review" ? previewCoachMethod(result.generated, intake, method, offer.key) : offer
  if (accepted.kind !== "ready") throw Error(row[0] + " offer " + JSON.stringify(accepted))
  const candidate = accepted.plan.candidates[0]
  expect(scheduleProblem(intake, candidate.sessions)).toBeNull()
  const saved = await saveSelectedPlanCandidate({ candidateId: candidate.candidateId, startDate },
    accepted.plan, gate, intake, athleteEvidence)
  if (saved.kind !== "saved") throw Error(row[0] + " save: " + saved.code)
  expect(readPlanBetaStateFromStorage()).toEqual({ kind: "loaded", state: saved.state })
  return planBetaStateV3Schema.parse(saved.state)
}

it.each([
  ["B04", 40 * 60, 46 * 60 + 20],
  ["C01", 25 * 60, 32 * 60],
  ["E02", 45 * 60, 49 * 60 + 20],
] as const)("pinpoints the binding time limit for %s without accepting an overrun", async (id, limitSeconds, requiredSeconds) => {
  const result = await requestedPlan(cases.find(r => r[0] === id)!)
  expect(result.methodPreview).toMatchObject({ kind: "time", problem: { kind: "TIME", limitSeconds, requiredSeconds } })
  expect(readPlanBetaStateFromStorage().kind).toBe("missing")
})

it("only counts an unknown time budget after the runner supplies it", async () => {
  const row = cases.find(r => r[0] === "E01")!
  const ask = await requestedPlan(row)
  expect(ask.intake.personalSchedule!.days.every(d => d.maxMinutes === undefined)).toBe(true)
  const limit = { ...ask.intake.personalSchedule!, days: ask.intake.personalSchedule!.days.map(d => ({ ...d, maxMinutes: 50 })) }
  const state = await saveWithChoice(row, "INTERVAL", { personalSchedule: limit })
  expect(state.intake.personalSchedule).toEqual(limit)
  expect(sessions(state.activePlan).every(s => s.total && s.total <= 3000)).toBe(true)
}, 30000)

const tempoDraft = (caps: number[]) => withQuickDefaults({
  startDate, eventDistanceM: 10000, eventGroup: "TEN_K", experienceBand: "EXPERIENCED",
  availableDayCount: 3, trainingTimePreference: "MORNING", requestedFrameLength: 7, trainingFocus: "LT_INTENT",
  personalSchedule: { startDate, days: caps.map((maxMinutes, i) => ({
    date: isoShift(startDate, i * 2), slot: "AM" as const, maxMinutes,
  })) },
})

it("offers a different threshold method only when the whole week fits, without accepting or saving it", async () => {
  await reset()
  const trial = (caps: number[]) => {
    const result = generatePlanFromDraft(tempoDraft(caps), "NO_KNOWN_RISK")
    if (result.kind !== "generated") throw Error(result.code)
    const preview = previewCoachMethod(result.generated, result.intake, "TEMPO")
    if (preview.kind !== "time") throw Error(preview.kind)
    return { ...result, preview }
  }
  for (const caps of [[60, 20, 60], [60, 45, 60], [60, 46, 60], [10, 47, 60]]) {
    expect(trial(caps).preview).not.toHaveProperty("alternative")
  }
  const { generated, intake, preview, gate, athleteEvidence } = trial([20, 47, 20])
  expect(preview).toMatchObject({ method: "TEMPO", alternative: { method: "CRUISE", days: [3], seconds: 2780 } })
  expect(readPlanBetaStateFromStorage().kind).toBe("missing")
  const selected = previewCoachMethod(generated, intake, "CRUISE")
  if (selected.kind !== "review") throw Error(selected.kind)
  expect(selected.changes.filter(c => c.dropsWalk).map(c => c.day)).toEqual([1, 5])
  const accepted = previewCoachMethod(generated, intake, "CRUISE", selected.key)
  if (accepted.kind !== "ready") throw Error(accepted.kind)
  const actual = accepted.plan.candidates.find(c => c.kind === accepted.candidateKind)!
  expect(sessions(actual).map(s => [s.day, s.total])).toEqual([[1, 1200], [3, 2780], [5, 1200]])
  expect(scheduleProblem(intake, actual.sessions)).toBeNull()
  expect(readPlanBetaStateFromStorage().kind).toBe("missing")
  const saved = await saveSelectedPlanCandidate({ candidateId: actual.candidateId, startDate }, accepted.plan, gate, intake, athleteEvidence)
  if (saved.kind !== "saved") throw Error(saved.code)
  expect(readPlanBetaStateFromStorage()).toEqual({ kind: "loaded", state: saved.state })
  expect(saved.state.activePlan.sessions).toEqual(actual.sessions)
})

it.each([
  { limits: [20, 60, 20], changed: [1, 5] },
  { limits: [20, 60, 35], changed: [1, 5] },
  { limits: [20, 60, 60], changed: [1] },
  { limits: [20, 60, 60], changed: [1], compareB: true },
  { limits: [32, 60, 32], changed: [1, 5] },
])("fits a requested tempo to $limits only after reviewing the shorter support runs (case %$)", async ({ limits, changed, compareB }) => {
  await reset()
  const draft = tempoDraft
  const result = generatePlanFromDraft(draft(limits), "NO_KNOWN_RISK", undefined, undefined, undefined, undefined, undefined, "TEMPO")
  if (result.kind !== "generated") throw Error(result.code)
  const { generated, methodPreview: preview, gate, intake, athleteEvidence } = result
  expect(preview?.kind).toBe("review")
  if (preview?.kind !== "review") throw Error("Expected consent")
  expect(preview.changes.filter(c => c.to.seconds < c.from.seconds && c.day !== 3).map(c => c.day)).toEqual(changed)
  expect(readPlanBetaStateFromStorage().kind).toBe("missing")
  expect(previewCoachMethod(generated, intake, "TEMPO", "not-this-offer").kind).toBe("review")
  const accepted = previewCoachMethod(generated, intake, "TEMPO", preview.key)
  if (accepted.kind !== "ready") throw Error("Confirmed choice rejected")
  const full = generatePlanFromDraft(draft([90, 90, 90]), "NO_KNOWN_RISK")
  if (full.kind !== "generated") throw Error(full.code)
  const requested = previewCoachMethod(full.generated, full.intake, "TEMPO")
  const withoutLimits = requested.kind === "review"
    ? previewCoachMethod(full.generated, full.intake, "TEMPO", requested.key) : requested
  if (withoutLimits.kind !== "ready") throw Error("No reference tempo")
  expect(accepted.candidateKind).toBe(limits[2] === 35 ? "CONSERVATIVE" : "BALANCED")
  for (const [i, candidate] of accepted.plan.candidates.entries()) {
    const untouched = limits[2] === 35 && i === 0
    if (untouched) {
      expect(scheduleProblem(intake, candidate.sessions)).toMatchObject({ day: 5, kind: "TIME" })
      expect(selectPlanForActivation(candidate.candidateId, accepted.plan, gate, intake).kind).toBe("rejected")
      expect(preview.changes.find(c => c.day === 5)).toMatchObject({ dropsWalk: true, moreRunning: true })
    } else expect(scheduleProblem(intake, candidate.sessions)).toBeNull()
    const expected = withoutLimits.plan.candidates[i]!
    for (const session of candidate.sessions) {
      const original = expected.sessions.find(s => s.day === session.day && s.slot === session.slot)!
      if (session.role === "EASY" && !(untouched && session.day === 5) &&
        sessionUpperSeconds(original)! > limits[(session.day - 1) / 2]! * 60) {
        const canKeepBreaks = limits[(session.day - 1) / 2] === 32
        expect(sessionUpperSeconds(session)).toBe(canKeepBreaks ? 1920 : 1200)
        expect(sessions(candidate).find(s => s.day === session.day)?.method).toBe(canKeepBreaks ? "BASE:WALK_BREAKS" : "BASE:CONTINUOUS")
      } else expect(session).toEqual(original)
    }
    expect(sessions(candidate).find(s => s.day === 3)?.method).toBe("LT:CONTINUOUS")
  }
  const noTime = generatePlanFromDraft(draft([60, 35, 60]), "NO_KNOWN_RISK")
  if (noTime.kind !== "generated") throw Error(noTime.code)
  expect(previewCoachMethod(noTime.generated, noTime.intake, "TEMPO", preview.key)).toMatchObject({
    kind: "time", problem: { day: 3, kind: "TIME" },
  })
  const candidate = accepted.plan.candidates.find(c => c.kind === (compareB ? "CONSERVATIVE" : accepted.candidateKind))!
  if (compareB) expect(sessions(candidate).at(-1)).toMatchObject({ total: 2100, method: "BASE:PROGRESSIVE_EASY" })
  const save = await saveSelectedPlanCandidate({ candidateId: candidate.candidateId, startDate },
    accepted.plan, gate, intake, athleteEvidence)
  if (save.kind !== "saved") throw Error(save.code)
  expect(readPlanBetaStateFromStorage()).toEqual({ kind: "loaded", state: save.state })
  expect(save.state.activePlan.sessions).toEqual(candidate.sessions)
  const state = planBetaStateV3Schema.parse({ ...save.state, progress: candidate.sessions
    .filter(s => s.role !== "REST").map(s => ({ sessionDay: s.day, sessionSlot: s.slot, state: "COMPLETED" })) })
  const nextDate = isoShift(startDate, 7)
  vi.setSystemTime(new Date(isoShift(startDate, 6) + "T12:00:00Z"))
  expect(savePlanBetaState(state).ok).toBe(true)
  vi.setSystemTime(new Date(nextDate + "T03:00:00Z"))
  const personalSchedule = nextScheduleDraft(state.intake.personalSchedule!, 7, nextDate)
  const next = generatePlanFromDraft({ ...state.intake, startDate: nextDate, personalSchedule }, "NO_KNOWN_RISK",
    undefined, undefined, undefined, state)
  if (next.kind !== "generated") throw Error(next.code)
  const fit = reviewPlanFit(next.generated, next.intake, defaultInstantCandidate(next.generated))
  const repeat = fit.recommended ?? fit.choice?.candidate
  if (!repeat) throw Error("No matching week after saving")
  expect(scheduleProblem(next.intake, repeat.sessions)).toBeNull()
  expect(sessions(repeat).map(s => s.code)).toEqual(sessions(candidate).map(s => s.code))
  const savedAgain = await saveSelectedPlanCandidate({ candidateId: repeat.candidateId, startDate: nextDate },
    next.generated, next.gate, next.intake, next.athleteEvidence, () => true, state, next.cycleDraft)
  if (savedAgain.kind !== "saved") throw Error(savedAgain.code)
  expect(readPlanBetaStateFromStorage()).toEqual({ kind: "loaded", state: savedAgain.state })
})

it("checks extra availability without turning a team practice into a free Wednesday", async () => {
  const row = cases.find(r => r[0] === "E04")!
  await reset(row)
  const base = input(row, "exact")
  const dates = { ...base.personalSchedule!, otherTrainingDates: [isoShift(startDate, 2)] }
  const initial = generatePlanFromDraft(withQuickDefaults({ ...base, personalSchedule: dates }), "NO_KNOWN_RISK")
  expect(initial.kind).toBe("rejected")
  const explicit = { ...dates, days: [...dates.days, { date: isoShift(startDate, 7), slot: "AM" as const, maxMinutes: 20 }] }
  const draft = withQuickDefaults({ ...base, personalSchedule: explicit, requestedFrameLength: 9 })
  const result = generatePlanFromDraft(draft, "NO_KNOWN_RISK")
  if (result.kind !== "generated") throw Error("extra answer: " + result.code)
  expect(result.intake.personalSchedule).toEqual(explicit)
  const fit = reviewPlanFit(result.generated, result.intake, defaultInstantCandidate(result.generated))
  if (showDetails) console.info("extra-day", JSON.stringify(fit.options.map(({ candidate, problem }) =>
    [sessions(candidate).map(s => [s.day, s.slot, s.code, s.total]), problem])))
  for (const { candidate } of fit.options) {
    expect(candidate.sessions.some(s => s.day === 3 && s.role !== "REST")).toBe(false)
  }
  const shorter = previewShorterEasyDays(result.generated, result.intake)
  expect(shorter?.changes).toEqual([{ day: 1, seconds: 1200 }, { day: 8, seconds: 1200 }])
  if (!shorter) throw Error("no short session")
  for (const [i, proposal] of shorter.plan.candidates.entries()) {
    const frozen = (s: { day: number }) => s.day !== 1 && s.day !== 8
    expect(proposal.sessions.filter(frozen)).toEqual(result.generated.candidates[i]!.sessions.filter(frozen))
    expect(scheduleProblem(result.intake, proposal.sessions)).toBeNull()
  }
  const saved = await saveSelectedPlanCandidate({ candidateId: shorter.plan.candidates[0].candidateId, startDate },
    shorter.plan, result.gate, result.intake, result.athleteEvidence)
  if (saved.kind !== "saved") throw Error("E04 " + saved.code)
  expect(readPlanBetaStateFromStorage()).toEqual({ kind: "loaded", state: saved.state })
  expect(planBetaStateV3Schema.parse(saved.state).intake.personalSchedule).toEqual(explicit)
  expect(sessions(saved.state.activePlan).map(s => [s.day, s.total])).toEqual([[1, 1200], [5, 2840], [8, 1200]])
}, 30000)

it.each(["A01", "C01", "B04", "E02", "D04"])("preserves the time cap if %s explicitly changes the goal to walking", async id => {
  const row = cases.find(x => x[0] === id)!
  const state = await saveWithChoice(row, "WALK", { trainingFocus: "RECOVERY_INTENT" })
  expect(state.intake.personalSchedule).toEqual(input(row, "exact").personalSchedule)
  const days = state.activePlan.sessions.filter(s => s.role !== "REST")
  expect(days.length).toBe(row[5].length)
  for (const day of days) {
    expect(day.prescription).toMatchObject({ catalogWorkout: { catalogId: "P-REC-W" } })
    expect(sessionUpperSeconds(day)).toBeLessThanOrEqual(row[7]! * 60)
  }
}, 30000)

it.each(["A01", "C04", "C02", "E05"])("keeps %s's selected method across three accepted frames, with fresh linked effort", async id => {
  const runner = cases.find(x => x[0] === id)!
  await saveWithChoice(runner, expressed[runner[8]]!)
  const journal: PostSessionEntry[] = []
  for (let step = 0; step < 3; step++) {
    const current = readPlanBetaStateFromStorage()
    if (current.kind !== "loaded") throw Error(id + " " + current.kind)
    const state = planBetaStateV3Schema.parse({ ...current.state, progress: current.state.activePlan.sessions
      .filter(s => s.role !== "REST").map(s => ({ sessionDay: s.day, sessionSlot: s.slot, state: "COMPLETED" })) })
    const label = id + " week " + (step + 1)
    const mains = sessions(state.activePlan).filter(s => s.aim === state.intake.trainingFocus)
    expect(mains.length).toBeGreaterThan(0)
    expect(mains.map(m => m.method), label).toEqual(mains.map(() => requested[runner[8]]))
    expect(scheduleProblem(state.intake, state.activePlan.sessions), label).toBeNull()
    if (step === 2) break
    const end = isoShift(state.intake.startDate!, 6), nextDate = isoShift(end, 1)
    const role = mains[0]!.role === "QUALITY" ? "QUALITY" : "EASY"
    const logs = linkedEvidence(state, 0, end + "T12:00:00Z", role)
    expect(logs.length).toBe(mains.length)
    logs.forEach((log, i) => journal.push({ ...log, rpe: mains[i]!.rpe.minimum }))
    vi.setSystemTime(new Date(end + "T12:00:00Z"))
    localStorage.setItem(JOURNAL_STORAGE_KEY, JSON.stringify(journal))
    expect(savePlanBetaState(state).ok).toBe(true)
    vi.setSystemTime(new Date(nextDate + "T03:00:00Z"))
    const personalSchedule = nextScheduleDraft(state.intake.personalSchedule!, 7, nextDate)
    const next = generatePlanFromDraft({ ...state.intake, startDate: nextDate, personalSchedule }, "NO_KNOWN_RISK",
      undefined, undefined, undefined, state)
    if (next.kind !== "generated") throw Error(label + ": " + next.code)
    const candidate = reviewPlanFit(next.generated, next.intake, defaultInstantCandidate(next.generated)).recommended
    if (!candidate) throw Error(label + " no matching schedule")
    const saved = await saveSelectedPlanCandidate({ candidateId: candidate.candidateId, startDate: nextDate },
      next.generated, next.gate, next.intake, next.athleteEvidence, () => true, state, next.cycleDraft)
    if (saved.kind !== "saved") throw Error(label + " save: " + saved.code)
  }
}, 60000)

// Freeze the eligible cohort. A new rejection must fail, not shrink our denominator.
const eligible = ["B02", "B07", "C02", "C03", "C04", "C07", "D02", "D03", "D05", "D07", "E05", "E07", "F01", "F02", "F04", "F05", "F07", "G01", "G02", "G04", "G05", "G07"]
it.each(eligible.flatMap(id => [[id, "at the same amount", false], [id, "with lowering on", true]] as const))(
  "carries %s through three accepted weeks %s without recycling earlier effort", async (id, _label, lower) => {
  policy.lower = lower
  const runner = cases.find(x => x[0] === id)!
  const first = await run(runner, "exact")
  expect(first.fit).toBe(true)
  const journal: PostSessionEntry[] = []
  for (let step = 0; step < 3; step++) {
    const current = readPlanBetaStateFromStorage()
    if (current.kind !== "loaded") throw Error(id + ": " + current.kind)
    const state: PlanBetaStateV3 = planBetaStateV3Schema.parse({ ...current.state, progress: current.state.activePlan.sessions
      .filter(s => s.role !== "REST").map(s => ({ sessionDay: s.day, sessionSlot: s.slot, state: "COMPLETED" })) })
    const start = isoShift(startDate, step * 7), end = isoShift(start, 6)
    expect(state.intake.startDate).toBe(start)
    expect(scheduleProblem(state.intake, state.activePlan.sessions)).toBeNull()
    const quality = state.activePlan.sessions.filter(s => s.role === "QUALITY")
    const target = quality.length ? quality : state.activePlan.sessions.filter(s => s.role === "EASY")
    const reports = linkedEvidence(state, 0, end + "T12:00:00Z", quality.length ? "QUALITY" : "EASY")
    expect(reports.length).toBeGreaterThanOrEqual(2)
    for (const [i, session] of target.entries()) {
      const p = session.prescription
      if (p.kind !== "RPE_TIME_RANGE") throw Error(id + ": expected an effort target")
      journal.push({ ...reports[i]!, rpe: p.rpe.maximum + Number(step === 0) })
    }
    vi.setSystemTime(new Date(end + "T12:00:00Z"))
    localStorage.setItem(JOURNAL_STORAGE_KEY, JSON.stringify(journal))
    expect(savePlanBetaState(state).ok).toBe(true)
    const feedback = derivePlanCycleResponse(journal, state, readArchivedOriginalPlans(), end)
    expect(feedback.linkedResultCount).toBe(target.length)
    expect(feedback.higherThanRangeCount).toBe(step === 0 ? target.length : 0)
    if (showDetails) console.info(id, JSON.stringify([start,
      target.map(s => s.prescription.kind === "RPE_TIME_RANGE" && s.prescription.catalogWorkout?.catalogId),
      feedback.decision?.reason, feedback.decision?.previousChange]))
    if (!quality.length) {
      expect(feedback.decision?.action).toBe(step === 0 ? "CHECK" : "OBSERVE")
      expect(feedback.decision?.proposed).toBeUndefined()
      if (step > 0) {
        const previous = journal.at(-target.length - 1)!
        expect(feedback.decision?.comparison).toMatchObject({ previous: previous.rpe, priorDate: previous.date,
          current: journal.at(-1)!.rpe, currentDate: journal.at(-1)!.date })
        expect(feedback.decision?.comparison?.note).not.toContain("본운동")
      }
    }
    if (step === 2) break
    const nextDate = isoShift(end, 1)
    vi.setSystemTime(new Date(nextDate + "T03:00:00Z"))
    const personalSchedule = nextScheduleDraft(state.intake.personalSchedule!, 7, nextDate)
    const result = generatePlanFromDraft({ ...state.intake, startDate: nextDate, personalSchedule }, "NO_KNOWN_RISK",
      undefined, undefined, undefined, state)
    if (result.kind !== "generated") throw Error(id + " next: " + result.code)
    if (!quality.length) {
      expect(result.cycleSummary?.decision).toMatchObject({ scope: "EASY_RESPONSE_V1",
        action: step === 0 ? "CHECK" : "OBSERVE", observedOn: journal.at(-1)!.date })
      expect(result.cycleSummary?.reducedCount).toBe(0)
      expect(result.cycleSummary?.decision?.proposed).toBeUndefined()
    }
    if (quality.length) {
      expect(result.cycleSummary?.decision?.action).toBe(lower && step === 0 ? "REDUCE" : "KEEP")
      if (!lower) {
        expect(result.cycleSummary?.reducedCount).toBe(0)
        expect(result.cycleSummary?.decision?.reason).toBe(step === 0 && quality.length > 1 ? "REPEATED_ABOVE" : "IN_RANGE")
        const work = (sessions: readonly PlanBetaStateV3["activePlan"]["sessions"][number][]) => sessions
          .filter(s => s.role === "QUALITY").map(s => s.prescription.kind === "RPE_TIME_RANGE" && s.prescription.catalogWorkout?.catalogId)
        expect(work(result.generated.candidates[0].sessions)).toEqual(work(quality))
      }
      if (lower && step === 1) expect(feedback.decision?.followUp).toEqual({ sessions: quality.length, previousAbove: quality.length, currentAbove: 0 })
      if (lower && id === "C07" && step === 0) {
        const suggestion = result.cycleSummary?.decision
        expect(suggestion?.frameWork).toEqual({ sessions: 2, fromSeconds: 36 * 60, toSeconds: 32 * 60 })
        expect(suggestion?.next).toMatch(/1월 14일 오후.*20분.*18분.*1월 17일 오후.*8분.*7분.*2회/)
      }
      if (lower && id === "C07" && step === 1) {
        expect(feedback.decision?.previousChange).toMatch(/01\/14 오후.*20분.*18분.*01\/17 오후.*8분.*7분/)
      }
    }
    const candidate = reviewPlanFit(result.generated, result.intake, defaultInstantCandidate(result.generated)).recommended
    if (!candidate) throw Error(id + " schedule no longer fits")
    const save = await saveSelectedPlanCandidate({ candidateId: candidate.candidateId, startDate: nextDate }, result.generated,
      result.gate, result.intake, result.athleteEvidence, () => true, state, result.cycleDraft)
    if (save.kind !== "saved") throw Error(id + " save: " + save.code)
  }
}, 90000)
