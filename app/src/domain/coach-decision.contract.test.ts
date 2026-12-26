import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { resolveCatalogBinding } from "@impl/prescription/catalog-session-binding"
import type { PlanSession } from "@impl/plan-generator/types"
import { evaluatePlanSafety, generatePlanFromDraft, generateReplacementPlanFromDraft, selectPlanForActivation } from "./plan-beta-flow"
import { buildOraclePersonalResult } from "./oracle-personal-result"
import { collectExecutionReviews } from "./plan-execution-review"
import { repetitionFixture, REPETITION_TEST_NOW } from "./planned-repetition.test-fixture"
import { plannedRepeatRecovery } from "./planned-repetition-evidence"
import { planBetaStateV3Schema, type PlanBetaStateV3, type PlanBetaIntake } from "./plan-beta-schema"
import { archiveAndClearActivePlan, savePlanBetaState, readPlanBetaStateFromStorage, readArchivedOriginalPlans } from "./plan-beta-store"
import { derivePlanCycleResponse } from "./plan-cycle-response"
import { recentReviewSignal } from "./recent-pain-review"
import { feedbackForLoggedSession } from "./coach-decision"
import { reviewPlanFit } from "./coach-plan-fit"
import { linkedEvidence } from "./coach-observation.test-fixture"
import type { PostSessionEntry } from "./journal-schema"
import { FIELD_PROVENANCE } from "./field-provenance"
import { JOURNAL_STORAGE_KEY } from "./journal-storage-keys"
import { initializeCanonicalJournalFixture } from "../test/canonical-journal-fixture"
import { saveSelectedPlanCandidate } from "../screens/plan-beta/plan-selection"
import { setActiveLocalAccount } from "./account/local-journal-ownership"
import { nextFrameWindow, nextScheduleDraft, scheduleProblem } from "./plan-schedule"
import { prepareInstantIntake } from "../screens/plan-beta/instant-plan-intake"
import { divisionForGoal, eventGroupForDistance } from "../screens/plan-beta/plan-intake-navigation"
import { isoShift } from "./dates"

// Lowering after two hard sessions is off in the product. These tests keep the
// retained calculation working, so they turn it on.
vi.mock("./repeated-above-policy", () => ({ LOWER_AFTER_REPEATED_ABOVE: true }))

beforeEach(async () => {
  localStorage.clear(); sessionStorage.clear(); setActiveLocalAccount(null)
  await initializeCanonicalJournalFixture()
  vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(new Date("2027-01-04T03:00:00Z"))
})
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); setActiveLocalAccount(null) })

it("coaches the measured start only for a linked, complete and comparable pace workout", () => {
  vi.setSystemTime(REPETITION_TEST_NOW)
  const { result, prescription, evidence, session } = repetitionFixture()
  const active = selectPlanForActivation(result.generated.candidates[0].candidateId, result.generated, result.gate,
    { ...result.intake, startDate: "2026-09-30" }, result.athleteEvidence)
  if (active.kind !== "selected" || active.state.version !== 3) throw Error(active.kind)
  const state = active.state, history = { kind: "loaded" as const, plans: [] }
  const entry = linkedEvidence(state, 0, "2026-10-08T03:00:00Z").find(e => e.plannedSessionLink?.sessionDay === session.day)!
  const measure = (times: number[]): PostSessionEntry => ({ ...entry, memo: "NOT_FOR_ANALYSIS", exerciseLog: {
    version: 1, source: "SELF_REPORTED", components: [], plannedRepetitions: { ...evidence, results: times.map((seconds, i) => {
      const rest = plannedRepeatRecovery(prescription, 1, i + 1)
      return { set: 1, repetition: i + 1, distanceM: 1000, seconds, ...(rest && rest.mode !== "NOT_APPLICABLE"
        ? { recoverySeconds: rest.seconds!, recoveryMode: rest.mode } : {}) }
    }) },
  } })
  const early = measure([220, 222, 224, 228, 232])
  const oracle = (...entries: PostSessionEntry[]) => buildOraclePersonalResult({ topicId: "focus", planState: state,
    today: "2026-10-08", entries, planHistory: history })
  const first = oracle(early)
  expect(first).toMatchObject({ unit: "초", rows: [{ value: 222.3 }, { value: 221 }, { value: 230 }],
    reviewDay: { date: early.date, slot: session.slot }, headline: expect.stringContaining("9초") })
  expect(first.summary).toContain("첫 구간은 220초")
  expect(JSON.stringify(first)).not.toContain("NOT_FOR_ANALYSIS")
  const journal = collectExecutionReviews({ status: "complete", entries: [early] },
    () => ({ kind: "matched", session, state, source: "ACTIVE" }), "2026-10-08", { coachHistory: history })
  expect(journal[0]?.next).toContain(first.summary)
  const corrected = oracle(measure([223, 219, 224, 228, 232]))
  expect(corrected.summary).not.toContain("처음부터")
  expect(corrected.fingerprint).not.toEqual(first.fingerprint)
  expect(oracle(early, { ...early, id: "other" }).unit).not.toBe("초")
  expect(oracle({ ...early, painCheckStatus: "SIGNAL_REPORTED" }).unit).not.toBe("초")
  const altered = structuredClone(early)
  const rest = altered.exerciseLog!.plannedRepetitions!.results[0]!
  rest.recoverySeconds = rest.recoverySeconds! + 20
  const revised = oracle(altered)
  expect(revised.unit).not.toBe("초")
  expect(revised.summary).toContain("쉬는 시간을 바꾼 이유")
  delete rest.recoverySeconds
  expect(oracle(altered).summary).toContain("어떻게 쉬었나요")
})

function week(startDate: string, days: number[] = [1, 3, 4, 6], minutes = 60): PlanBetaIntake {
  return { startDate, eventGroup: "FIVE_K", eventDistanceM: 5000, competitionDivision: "OPEN",
    experienceBand: "DEVELOPING", availableDayCount: days.length as 3 | 4, requestedFrameLength: 7,
    trainingFocus: "VO2_INTENT", secondSessionMode: "SINGLE_SESSION_ONLY", trainingTimePreference: "EVENING",
    selectedDetailedTemplateRef: null,
    personalSchedule: { startDate, days: days.map(day => ({ date: isoShift(startDate, day - 1), slot: "PM", maxMinutes: minutes })) } }
}

function dose(sessions: readonly PlanSession[]) {
  return sessions.flatMap(s => {
    if (s.role === "REST") return []
    const p = s.prescription
    const calc = p.kind === "RPE_TIME_RANGE" && p.catalogWorkout && resolveCatalogBinding(p.catalogWorkout)
    if (!calc) throw Error("Expected an eligible catalogue binding")
    return [{ day: s.day, slot: s.slot, role: s.role, id: calc.catalogId,
      work: calc.steps.filter(s => s.kind === "WORK" && s.phase === "main").map(s => s.seconds!.maximum),
      recovery: calc.steps.filter(s => s.kind === "RECOVERY" && s.phase === "main").map(s => s.seconds!.maximum),
      total: calc.totals.seconds!.maximum }]
  })
}

async function save(plan: Extract<ReturnType<typeof generatePlanFromDraft>, { kind: "generated" }>, predecessor?: PlanBetaStateV3) {
  return saveSelectedPlanCandidate({ candidateId: plan.generated.candidates[0].candidateId, startDate: plan.intake.startDate! },
    plan.generated, plan.gate, plan.intake, plan.athleteEvidence, () => true, predecessor, plan.cycleDraft)
}

async function firstWeek() {
  const first = generatePlanFromDraft(week("2027-01-04"), "NO_KNOWN_RISK")
  if (first.kind !== "generated") throw Error(first.kind)
  const saved = await save(first)
  if (saved.kind !== "saved") throw Error(saved.code)
  const state = planBetaStateV3Schema.parse({ ...saved.state, progress: saved.state.activePlan.sessions
    .filter(s => s.role !== "REST").map(s => ({ sessionDay: s.day, sessionSlot: s.slot, state: "COMPLETED" })) })
  expect(savePlanBetaState(state).ok).toBe(true)
  vi.setSystemTime(new Date("2027-01-11T03:00:00Z"))
  const entries = linkedEvidence(state, 9, "2027-01-10T03:00:00Z")
  expect(entries).toHaveLength(2)
  localStorage.setItem(JOURNAL_STORAGE_KEY, JSON.stringify(entries))
  return { state, entries }
}

function nextWeek(state: PlanBetaStateV3, days?: number[], minutes?: number) {
  return generatePlanFromDraft(week("2027-01-11", days, minutes), "NO_KNOWN_RISK", undefined, undefined, undefined, state)
}

it("does not replace a final rest day or extrapolate after an unexplained training gap", async () => {
  const { state } = await firstWeek()
  vi.setSystemTime(new Date("2027-01-10T03:00:00Z"))
  const follow = (date: string, answer?: string | null) =>
    generatePlanFromDraft(week(date), "NO_KNOWN_RISK", undefined, undefined, undefined, state, answer)
  expect(follow("2027-01-10")).toMatchObject({ kind: "rejected", code: "CYCLE_START_OVERLAP" })
  expect(follow("2027-01-11").kind).toBe("generated")
  vi.setSystemTime(new Date("2027-02-01T03:00:00Z"))
  expect(follow("2027-02-01")).toEqual({ kind: "rejected", code: "CYCLE_GAP_REVIEW" })
  expect(follow("2027-02-01", nextFrameWindow(state, "2027-01-31").continuedKey).kind).toBe("rejected")
  const fresh = follow("2027-02-01", nextFrameWindow(state, "2027-02-01").continuedKey)
  expect(fresh).toMatchObject({ kind: "generated", cycleSummary: { reducedCount: 2 } })
  expect(readPlanBetaStateFromStorage()).toEqual({ kind: "loaded", state })
})

it("checks the real MAIN positions when the athlete moves only the first easy day", async () => {
  const plan = (start: string, days: number[], previous?: PlanBetaStateV3) =>
    generatePlanFromDraft({ ...week(start, days), requestedFrameLength: 9 }, "NO_KNOWN_RISK",
      undefined, undefined, undefined, previous)
  const first = plan("2027-01-04", [1, 4, 6, 9])
  if (first.kind !== "generated") throw Error(JSON.stringify(first))
  const stored = await save(first)
  if (stored.kind !== "saved" || stored.state.version !== 3) throw Error(stored.kind)
  const source = stored.state
  expect(readPlanBetaStateFromStorage()).toEqual({ kind: "loaded", state: source })
  expect(dose(source.activePlan.sessions).filter(s => s.role === "QUALITY").map(s => s.day)).toEqual([4, 9])
  vi.setSystemTime(new Date("2027-01-13T03:00:00Z"))
  localStorage.setItem(JOURNAL_STORAGE_KEY, JSON.stringify(linkedEvidence(source, 9, "2027-01-12T12:30:00Z")))
  expect(plan("2027-01-13", [2, 5, 6, 9], source).kind).toBe("rejected")
  const moved = plan("2027-01-13", [2, 4, 6, 9], source)
  if (moved.kind !== "generated") throw Error(JSON.stringify(moved))
  expect(moved.cycleSummary).toMatchObject({ reducedCount: 2, decision: { action: "REDUCE" } })
  const proposed = dose(moved.generated.candidates[0].sessions)
  expect(proposed.filter(s => s.role === "EASY").map(s => s.day)).toEqual([2, 6])
  expect(proposed.filter(s => s.role === "QUALITY").map(s => s.day)).toEqual([4, 9])
  expect(proposed.reduce((sum, s) => sum + s.total, 0)).toBeLessThan(dose(source.activePlan.sessions).reduce((sum, s) => sum + s.total, 0))
  expect((await save(moved, source)).kind).toBe("saved")
})

it("retains verified work rather than restarting on the same calendar", async () => {
    const days = [1, 3, 4, 6], kept = [3, 6]
    const { state, entries } = await firstWeek()
    const result = nextWeek(state, days)
    if (result.kind !== "generated") throw Error(JSON.stringify(result))
    const before = dose(state.activePlan.sessions)
    const after = dose(result.generated.candidates[0].sessions)
    expect(after.reduce((sum, s) => sum + s.total, 0)).toBeLessThan(before.reduce((sum, s) => sum + s.total, 0))
    expect(before.filter(s => s.role === "QUALITY").map(s => s.work)).toEqual([[120,120,120,120],[120,120,120,120]])
    expect(after.map(s => s.day)).toEqual(days)
    expect(after.filter(s => s.role === "QUALITY")).toMatchObject(kept.map(day => ({ day, slot: "PM", work: [120,120,120], recovery: [60,60] })))
    expect(result.cycleSummary?.reducedCount).toBe(kept.length)
    expect(result.cycleSummary?.decision).toMatchObject({
      action: "REDUCE", before: { repetitions: 4, workSeconds: 480, totalSeconds: 2420 },
      proposed: { repetitions: 3, workSeconds: 360, totalSeconds: 2240 },
      frameWork: { sessions: 2, fromSeconds: 960, toSeconds: 720 },
    })
    expect(result.cycleSummary?.decision?.next).toContain("2분씩 4회에서 3회로")
    expect(result.cycleSummary?.decision?.next).toContain("1분 조깅")
    expect(result.cycleSummary?.decision?.observation).toContain("이틀 모두 9점")
    const unequal = derivePlanCycleResponse([{ ...entries[1]!, rpe: 10 }, entries[0]!], state, readArchivedOriginalPlans())
    expect(unequal.decision?.observation).toContain("첫 훈련은 9점, 두 번째는 10점")
    expect(scheduleProblem(result.intake, result.generated.candidates[0].sessions)).toBeNull()
    expect(readPlanBetaStateFromStorage()).toEqual({ kind: "loaded", state })
    const saved = await save(result, state)
    if (saved.kind !== "saved") throw Error(saved.code)
    expect(dose(saved.state.activePlan.sessions)).toEqual(after)
    expect(readPlanBetaStateFromStorage()).toEqual({ kind: "loaded", state: saved.state })
    expect(JSON.parse(localStorage.getItem(JOURNAL_STORAGE_KEY)!)).toEqual(entries)
  }, 30000)

it("does not copy the old adjustment into a week where the second main becomes an easy run", async () => {
  const { state } = await firstWeek()
  expect(nextWeek(state, [1, 3, 6])).toMatchObject({ kind: "rejected", code: "CYCLE_SCHEDULE_REVIEW" })
  expect(readPlanBetaStateFromStorage()).toEqual({ kind: "loaded", state })
})

it("carries the weekday and cap when the next weekly review is two days late", () => {
  const prior = week("2027-01-04").personalSchedule!
  prior.days[0]!.maxMinutes = 32
  const next = nextScheduleDraft(prior, 7, "2027-01-13")
  expect(next.days.map(d => [d.date, d.maxMinutes])).toEqual([
    ["2027-01-13", 60], ["2027-01-14", 60], ["2027-01-16", 60], ["2027-01-18", 32],
  ])
})

it("invalidates the old suggestion when one 9 becomes 7, including forged context swaps", async () => {
  const { state, entries } = await firstWeek()
  const first = nextWeek(state)
  if (first.kind !== "generated") throw Error(first.kind)
  localStorage.setItem(JOURNAL_STORAGE_KEY, JSON.stringify([entries[0], { ...entries[1], rpe: 7 }]))
  const corrected = nextWeek(state)
  if (corrected.kind !== "generated") throw Error(corrected.kind)
  expect(corrected.cycleSummary?.decision).toMatchObject({ reason: "ONE_HIGH", action: "KEEP" })
  expect(corrected.cycleSummary?.reducedCount).toBe(0)
  expect(await save(first, state)).toMatchObject({ kind: "rejected", code: "CYCLE_EVIDENCE_CHANGED" })
  expect(await save({ ...first, cycleDraft: corrected.cycleDraft }, state)).toMatchObject({ kind: "rejected", code: "CYCLE_EVIDENCE_CHANGED" })
  expect(readPlanBetaStateFromStorage()).toEqual({ kind: "loaded", state })
  expect((await save(corrected, state)).kind).toBe("saved")
})

it("coaches a walk-break week without inventing a quality session or a new dose", async () => {
  const plan = generatePlanFromDraft({ ...week("2027-01-04", [1, 3, 5], 35),
    experienceBand: "NEW_TO_RUNNING", trainingFocus: "BASE_INTENT" }, "NO_KNOWN_RISK")
  if (plan.kind !== "generated") throw Error(plan.kind)
  const saved = await save(plan)
  if (saved.kind !== "saved" || saved.state.version !== 3) throw Error(saved.kind)
  const state = saved.state, history = readArchivedOriginalPlans()
  expect(state.activePlan.sessions.some(s => s.role === "QUALITY")).toBe(false)
  const [first, second] = linkedEvidence(state, 8, "2027-01-06T11:00:00Z", "EASY")
  const response = (logs: PostSessionEntry[], today = "2027-01-06") => derivePlanCycleResponse(logs, state, history, today)
  const earlier = response([first!]).decision
  expect(earlier).toMatchObject({ action: "OBSERVE", reason: "EASY_ABOVE",
    observation: expect.stringContaining("8점"), next: expect.stringContaining("1월 6일 오후") })
  expect(earlier?.next).toContain("중간에 걷는 조깅")
  expect(response([second!, first!]).decision).toMatchObject({ action: "CHECK", reason: "SUPPORT_ABOVE",
    observedOn: second!.date, observation: expect.stringContaining("2회") })
  const third = linkedEvidence(state, 3, "2027-01-08T11:00:00Z", "EASY")[2]!
  const weekLogs = [third, first!, second!]
  const weekReview = response(weekLogs, third.date)
  expect(weekReview.decision).toMatchObject({ observedOn: second!.date, reason: "SUPPORT_ABOVE" })
  const receipt = feedbackForLoggedSession(state, weekReview, weekLogs, third)
  expect(receipt).toMatchObject({ observedOn: third.date, action: "OBSERVE", observation: expect.stringContaining("3점") })
  expect(receipt?.nextQuestion).toBeUndefined()
  expect(feedbackForLoggedSession(state, weekReview, weekLogs, first!)).toBeUndefined()
  const repeated = [...weekLogs, third]
  expect(feedbackForLoggedSession(state, response(repeated, third.date), repeated, third)).toBeUndefined()
  const corrected = response([first!, { ...second!, rpe: 3 }]).decision
  expect(corrected).toMatchObject({ action: "OBSERVE", observedOn: second!.date })
  expect(corrected?.next).toContain("1월 8일 오후")
  expect(corrected?.proposed).toBeUndefined()
  const missing = { ...first!, rpe: 0 }
  const latest = response([second!, missing]).decision
  expect(latest).toMatchObject({ action: "OBSERVE", observedOn: second!.date,
    reason: "EASY_ABOVE", observation: expect.stringContaining("8점") })
  expect(response([{ ...first!, painCheckStatus: "SIGNAL_REPORTED" }]).decision?.action).toBe("HOLD")
  expect(response([first!, first!]).decision).toBeUndefined()
  expect(response([first!], "2027-01-11").decision?.next).not.toContain("1월 6일")
})

it("identifies the one hard session by workout order rather than entry order", async () => {
  const { state, entries } = await firstWeek()
  const first = entries[0]!, second = entries[1]!
  const inspect = (a: number, b: number) => derivePlanCycleResponse(
    [{ ...second, rpe: b }, { ...first, rpe: a }], state, readArchivedOriginalPlans(), "2027-01-11").decision
  expect(inspect(7, 9)).toMatchObject({ action: "KEEP", observation: expect.stringContaining("01/09 오후") })
  const settled = inspect(9, 7)
  expect(settled).toMatchObject({ action: "KEEP", observedOn: second.date, observation: expect.stringContaining("01/06 오후") })
  expect(settled?.observation).toContain("마지막")
  expect(inspect(7, 9)?.observation).not.toEqual(settled?.observation)
})

it("withholds a positive coaching decision after an unlinked evening signal, just like the planner", async () => {
  const { state, entries } = await firstWeek()
  const history = readArchivedOriginalPlans()
  const runs = entries.map(e => ({ ...e, rpe: 7 }))
  const warning = { id: "unlinked", kind: "evening", date: "2027-01-10", savedAt: "2027-01-10T14:00:00Z",
    syncState: "local", sleepH: 0, sleepQuality: 0, weightKg: "", restingHr: "", mood: 0, note: "", painParts: { rKnee: 4 } } as const
  const all = [...runs, warning]
  localStorage.setItem(JOURNAL_STORAGE_KEY, JSON.stringify(all))
  expect(evaluatePlanSafety("NO_KNOWN_RISK").kind).toBe("blocked")
  const response = (today: string) => derivePlanCycleResponse(all, state, history, today)
  expect(response("2027-01-09").decision?.action).toBe("KEEP")
  expect(response("2027-01-23").decision?.action).toBe("HOLD")
  expect(response("2027-01-24").decision?.action).toBe("KEEP")
  const oracle = buildOraclePersonalResult({ topicId: "priority", planState: state, today: "2027-01-11", entries: all, planHistory: history })
  expect(oracle.headline).toContain("몸 상태")
  expect(oracle.summary).not.toContain("유지")
  const reviews = collectExecutionReviews({ status: "complete", entries: all }, entry => ({
    kind: "matched", session: state.activePlan.sessions.find(s => s.day === entry.plannedSessionLink?.sessionDay)!,
    state, source: "ACTIVE" }), "2027-01-11", { coachHistory: history })
  expect(reviews[0]?.next).toContain("몸 상태")
})

it("shares a permitted note's safety stop without sending its text or reading a private note", async () => {
  const { state, entries } = await firstWeek()
  const runs = entries.map(e => ({ ...e, rpe: 7, memoPurpose: "ANALYZABLE_TRAINING_NOTE" as const, memo: "무릎이 아파서 절뚝거려요" }))
  localStorage.setItem(JOURNAL_STORAGE_KEY, JSON.stringify(runs))
  expect(evaluatePlanSafety("NO_KNOWN_RISK").kind).toBe("blocked")
  const feedback = (logs: PostSessionEntry[]) => buildOraclePersonalResult({
    topicId: "priority", planState: state, today: "2027-01-11", entries: logs, planHistory: readArchivedOriginalPlans(),
  })
  const stopped = feedback(runs)
  expect(stopped.summary).not.toContain("유지")
  expect(stopped.headline).toContain("몸 상태")
  expect(JSON.stringify(stopped)).not.toContain("절뚝")
  const privateRuns = runs.map(e => ({ ...e, memoPurpose: "PRIVATE_SELF_ONLY" as const,
    get memo(): string { throw Error("a private note was read") } }))
  expect(feedback(privateRuns).summary).toContain("유지")
})

it("does not let a new start ignore a linked signal not copied to plan progress", async () => {
  const { state, entries } = await firstWeek()
  const flagged = { ...entries[0]!, painCheckStatus: "SIGNAL_REPORTED" as const, painParts: { rKnee: 2 } }
  localStorage.setItem(JOURNAL_STORAGE_KEY, JSON.stringify([flagged, entries[1]]))
  expect(derivePlanCycleResponse([flagged], state, readArchivedOriginalPlans(), "2027-01-11").painReview).toBe(true)
  expect(generateReplacementPlanFromDraft(week("2027-01-11"), "NO_KNOWN_RISK")).toMatchObject({
    kind: "blocked", code: "RECENT_JOURNAL_REQUIRES_REVIEW",
  })
  expect(archiveAndClearActivePlan(state).ok).toBe(true)
  const start = () => generatePlanFromDraft(week("2027-01-11"), "NO_KNOWN_RISK")
  expect(start()).toMatchObject({ kind: "blocked", code: "RECENT_JOURNAL_REQUIRES_REVIEW" })
  expect(generatePlanFromDraft({ ...week("2027-01-11"), trainingFocus: "BASE_INTENT" }, "NO_KNOWN_RISK").kind).toBe("blocked")
  const archived = () => ({ plans: [state] })
  expect(flagged.date).toBe("2027-01-06")
  expect(recentReviewSignal([flagged], "2027-01-19", archived)).toMatchObject({ kind: "journal", date: flagged.date })
  expect(recentReviewSignal([flagged], "2027-01-20", archived)).toBeNull()
  expect(recentReviewSignal([flagged], "2027-01-11", () => null)).toEqual({ kind: "uncertain" })
  expect(recentReviewSignal([flagged], "2027-01-11", () => ({ plans: [] }))).toBeNull()
  expect(recentReviewSignal([flagged], "2027-01-11", () => ({ plans: [], missingOriginals: 1 }))).toEqual({ kind: "uncertain" })
  const unrelated = { ...flagged, plannedSessionLink: { ...flagged.plannedSessionLink!, plannedSessionId: "other" } }
  expect(recentReviewSignal([unrelated], "2027-01-11", archived)).toBeNull()
  const noLookup = () => { throw new Error("no original should be requested") }
  expect(recentReviewSignal([{ ...flagged, fieldProvenance: {} }], "2027-01-11", noLookup)).toBeNull()
  expect(recentReviewSignal(entries, "2027-01-11", noLookup)).toBeNull()

  localStorage.setItem(JOURNAL_STORAGE_KEY, JSON.stringify(entries))
  const ready = start()
  if (ready.kind !== "generated") throw Error(ready.kind)
  localStorage.setItem(JOURNAL_STORAGE_KEY, JSON.stringify([flagged, entries[1]]))
  expect(await save(ready)).toMatchObject({ kind: "rejected", code: "RECENT_JOURNAL_REQUIRES_REVIEW" })
  expect(readPlanBetaStateFromStorage().kind).toBe("missing")
  localStorage.setItem(JOURNAL_STORAGE_KEY, JSON.stringify(entries))
  const corrected = start()
  if (corrected.kind !== "generated") throw Error(corrected.kind)
  expect((await save(corrected)).kind).toBe("saved")
})

it("separates difficult easy runs from on-target main work and points to the affected day", async () => {
  const { state, entries } = await firstWeek()
  const easy = linkedEvidence(state, 8, "2027-01-10T05:00:00Z", "EASY")
  const logs = [...entries.map(e => ({ ...e, rpe: 7 })), ...easy]
  const feedback = derivePlanCycleResponse(logs, state, readArchivedOriginalPlans(), "2027-01-11")
  expect(easy.length).toBeGreaterThanOrEqual(2)
  expect(feedback.decision).toMatchObject({ reason: "SUPPORT_ABOVE", action: "CHECK",
    observedOn: easy.at(-1)!.date, observation: expect.stringContaining("2회") })
  const result = buildOraclePersonalResult({ topicId: "priority", planState: state, today: "2027-01-11",
    entries: logs, planHistory: readArchivedOriginalPlans() })
  expect(result.reviewDay?.date).toBe(easy.at(-1)!.date)
  expect(result.summary).not.toContain("양을 줄")
  const earlier = { ...state, progress: state.progress.filter(p => p.sessionDay !== 6) }
  const during = derivePlanCycleResponse(logs, earlier, readArchivedOriginalPlans(), "2027-01-07")
  expect(during.decision).toMatchObject({ reason: "SUPPORT_ABOVE", observedOn: easy.at(-1)!.date,
    action: "CHECK" })
  expect(during.decision?.nextQuestion).not.toContain("본운동은 목표에 맞았어요")
  localStorage.setItem(JOURNAL_STORAGE_KEY, JSON.stringify(logs))
  expect(nextWeek(state)).toMatchObject({ kind: "generated", cycleSummary: { reducedCount: 0 } })
})

it("distinguishes a future workout from a late journal even if scores were entered in reverse order", async () => {
  const { state, entries } = await firstWeek()
  const history = readArchivedOriginalPlans()
  const partial = { ...state, progress: state.progress.filter(p => p.sessionDay !== 6) }
  const ahead = derivePlanCycleResponse(entries, partial, history, "2027-01-06")
  expect(ahead.decision).toMatchObject({ reason: "FIRST_EFFORT", action: "OBSERVE", next: expect.stringContaining("1월 9일 오후") })
  expect(ahead.linkedResultCount).toBe(1)
  const late = derivePlanCycleResponse([entries[1]!], state, history, "2027-01-11")
  expect(late.decision).toMatchObject({ action: "CHECK", reason: "MISSING_SESSION", next: expect.stringContaining("1월 6일") })
})

it("answers a recovery substitution with one question and never treats two ratings as two completed MAINs", async () => {
  const { state, entries } = await firstWeek()
  const changed = { ...entries[1], system: "rest", fieldProvenance: { ...entries[1]!.fieldProvenance,
    system: { provenance: FIELD_PROVENANCE.explicit } } }
  localStorage.setItem(JOURNAL_STORAGE_KEY, JSON.stringify([entries[0], changed]))
  const next = nextWeek(state)
  if (next.kind !== "generated") throw Error(next.kind)
  expect(next.cycleSummary).toMatchObject({ reducedCount: 0, decision: { action: "CHECK", reason: "RECOVERY_OR_MAIN",
    observedOn: entries[1]!.date, nextQuestion: "본운동도 했나요, 회복 운동만 했나요?" } })
  expect(next.cycleSummary?.decision?.proposed).toBeUndefined()
})

it.each([7, 9])("learns from the accepted smaller sessions at RPE %i without recycling old scores", async rpe => {
  const { state, entries } = await firstWeek()
  const second = nextWeek(state)
  if (second.kind !== "generated") throw Error(second.kind)
  const saved = await save(second, state)
  if (saved.kind !== "saved" || saved.state.version !== 3) throw Error(saved.kind)
  const active = planBetaStateV3Schema.parse({ ...saved.state, progress: state.progress })
  expect(savePlanBetaState(active).ok).toBe(true)
  vi.setSystemTime(new Date("2027-01-18T03:00:00Z"))
  const now = linkedEvidence(active, rpe, "2027-01-17T03:00:00Z")
  const history = readArchivedOriginalPlans()
  const afterOne = derivePlanCycleResponse([...entries, now[0]!], active, history)
  expect(afterOne.decision).toMatchObject({ reason: "FIRST_AFTER_CHANGE", previousChange: expect.stringContaining("4회에서 3회") })
  const afterBoth = derivePlanCycleResponse([...entries, ...now], active, history)
  expect(afterBoth.decision?.followUp).toMatchObject({ previousAbove: 2, currentAbove: rpe === 9 ? 2 : 0, sessions: 2 })
  expect(afterBoth.higherThanRangeCount).toBe(rpe === 9 ? 2 : 0)
  expect(afterBoth.decision?.previousChange).toContain("4회에서 3회")
  const withEarlierSignal = [{ ...entries[0]!, painCheckStatus: "SIGNAL_REPORTED" as const, painParts: { rKnee: 2 } }, ...now]
  const matched = derivePlanCycleResponse(withEarlierSignal, active, history, "2027-01-18")
  expect(matched.painReview).toBe(true)
  expect(matched.decision?.reason).toBe("PAIN")
  const unavailable = derivePlanCycleResponse(withEarlierSignal, active, { kind: "unavailable" }, "2027-01-18")
  expect(unavailable.painReview).not.toBe(true)
  expect(unavailable.historyReadIncomplete).toBe(true)
  expect(unavailable.decision?.reason).toBe("SOURCE")
  expect(unavailable.decision?.proposed).toBeUndefined()
  const corrected = derivePlanCycleResponse([{ ...entries[0]!, rpe: 7, savedAt: "2027-01-16T13:00:00Z" }, entries[1]!, ...now], active, history)
  expect(corrected.decision?.previousChange).toBeUndefined()
  expect(corrected.decision?.followUp).toBeUndefined()
  if (rpe === 9) {
    expect(corrected.decision?.observation).not.toContain("본운동도")
    const first = { ...now[0]!, durationMin: "6", fieldProvenance: {
      ...now[0]!.fieldProvenance, durationMin: { provenance: FIELD_PROVENANCE.explicit },
    } }
    const short = derivePlanCycleResponse([...entries, first, now[1]!], active, history)
    expect(short.decision).toMatchObject({ action: "CHECK", reason: "DURATION_CONFLICT", observedOn: first.date })
  }
  localStorage.setItem(JOURNAL_STORAGE_KEY, JSON.stringify([...entries, ...now]))
  const third = generatePlanFromDraft(week("2027-01-18"), "NO_KNOWN_RISK", undefined, undefined, undefined, active)
  if (rpe === 9) {
    expect(afterBoth.decision).toMatchObject({ action: "HOLD", reason: "ABOVE_AT_LIMIT", observedOn: now[1]!.date })
    expect(third).toEqual({ kind: "rejected", code: "CYCLE_MAIN_REVIEW" })
    expect(generateReplacementPlanFromDraft(week("2027-01-18"), "NO_KNOWN_RISK"))
      .toEqual({ kind: "rejected", code: "CYCLE_MAIN_REVIEW" })
    const late = derivePlanCycleResponse([...entries, now[1]!], active, history, "2027-01-18")
    expect(late.decision).toMatchObject({ reason: "MISSING_SESSION", next: expect.stringContaining("1월 13일") })
    const easy = linkedEvidence(active, 3, "2027-01-17T03:00:00Z", "EASY")[0]!
    for (const extra of [[{ ...easy, objectiveDataState: "REVIEW_REQUIRED" as const }], [easy, easy]]) {
      const combined = [...entries, ...now, ...extra]
      expect(derivePlanCycleResponse(combined, active, history).decision?.reason).toBe("ABOVE_AT_LIMIT")
      localStorage.setItem(JOURNAL_STORAGE_KEY, JSON.stringify(combined))
      expect(generatePlanFromDraft(week("2027-01-18"), "NO_KNOWN_RISK", undefined, undefined, undefined, active).kind)
        .not.toBe("generated")
    }
  } else {
    if (third.kind !== "generated") throw Error(third.kind)
    expect(third.cycleSummary?.decision).toMatchObject({ action: "KEEP", reason: "IN_RANGE", proposed: { repetitions: 3 } })
    expect(third.cycleSummary?.reducedCount).toBe(0)
    expect((await save(third, active)).kind).toBe("saved")
  }
}, 30000)

it("does not erase a reduced-dose stop by archiving and selecting an unrelated plan", async () => {
  const { state, entries } = await firstWeek()
  const second = nextWeek(state)
  if (second.kind !== "generated") throw Error(second.kind)
  const saved = await save(second, state)
  if (saved.kind !== "saved" || saved.state.version !== 3) throw Error(saved.kind)
  vi.setSystemTime(new Date("2027-01-18T03:00:00Z"))
  const now = linkedEvidence(saved.state, 9, "2027-01-17T03:00:00Z")
  localStorage.setItem(JOURNAL_STORAGE_KEY, JSON.stringify([...entries, ...now]))
  expect(archiveAndClearActivePlan(saved.state).ok).toBe(true)
  const restart = week("2027-01-18")
  expect(generatePlanFromDraft(restart, "NO_KNOWN_RISK")).toMatchObject({ kind: "rejected", code: "CYCLE_MAIN_REVIEW" })
  const other = generatePlanFromDraft({ ...restart, trainingFocus: "BASE_INTENT" }, "NO_KNOWN_RISK")
  if (other.kind !== "generated") throw Error(JSON.stringify(other))
  expect((await save(other)).kind).toBe("saved")
  const again = () => generateReplacementPlanFromDraft(restart, "NO_KNOWN_RISK")
  expect(again()).toMatchObject({ kind: "rejected", code: "CYCLE_MAIN_REVIEW" })
  localStorage.setItem(JOURNAL_STORAGE_KEY, JSON.stringify([...entries, now[0], { ...now[1], rpe: 7 }]))
  expect(again().kind).toBe("generated")
}, 30000)

it("chooses only schedules that fit with prep and recovery and blocks a one-minute deficit", () => {
  const plan = generatePlanFromDraft(week("2027-01-04", undefined, 40), "NO_KNOWN_RISK")
  if (plan.kind !== "generated") throw Error(plan.kind)
  const fit = reviewPlanFit(plan.generated, plan.intake, plan.generated.candidates[0])
  expect(fit.reason).toBe("NO_FIT")
  expect(fit.options.every(o => o.problem?.kind === "TIME")).toBe(true)
})

it.each([800, 1500, 3000, 5000, 10000, 21097, 42195] as const)(
  "carries %im from the quick intake through six separately accepted weeks", async eventDistanceM => {
    const eventGroup = eventGroupForDistance(eventDistanceM)
    const entry = { kind: "NO_RECORD", eventDistanceM } as const
    const purpose = eventDistanceM <= 1500 ? "MIXED_INTENT" : eventDistanceM <= 5000 ? "VO2_INTENT" : "LT_INTENT"
    const first = prepareInstantIntake({ eventGroup, eventDistanceM, experienceBand: "DEVELOPING",
      competitionDivision: divisionForGoal(eventGroup), availableDayCount: 4 }, entry)
    expect(first.trainingFocus).toBe(purpose)
    const journal: PostSessionEntry[] = []
    let prior: PlanBetaStateV3 | undefined
    let accepted: ReturnType<typeof dose> | undefined
    for (let frame = 0; frame < 6; frame++) {
      const start = isoShift("2027-01-04", frame * 7)
      vi.setSystemTime(new Date(start + "T03:00:00Z"))
      const draft: PlanBetaIntake = { ...week(start), eventGroup, eventDistanceM, competitionDivision: divisionForGoal(eventGroup), trainingFocus: purpose }
      const plan = generatePlanFromDraft(draft, "NO_KNOWN_RISK", undefined, undefined, undefined, prior)
      if (plan.kind !== "generated") throw Error(JSON.stringify({ frame, plan }))
      const next = dose(plan.generated.candidates[0].sessions).filter(s => s.role === "QUALITY")
      expect(next).toHaveLength(2)
      if (frame === 1) {
        expect(plan.cycleSummary?.decision).toMatchObject({ action: "REDUCE" })
        expect(next[0]!.total).toBeLessThan(accepted![0]!.total)
      } else if (frame > 1) {
        expect(plan.cycleSummary?.decision).toMatchObject({ action: "KEEP", reason: "IN_RANGE" })
        expect(next).toEqual(accepted)
      }
      const saved = await save(plan, prior)
      if (saved.kind !== "saved") throw Error(JSON.stringify({ frame, saved }))
      accepted = next
      const active = planBetaStateV3Schema.parse({ ...saved.state, progress: saved.state.activePlan.sessions
        .filter(s => s.role !== "REST").map(s => ({ sessionDay: s.day, sessionSlot: s.slot, state: "COMPLETED" })) })
      expect(savePlanBetaState(active).ok).toBe(true)
      const reopened = readPlanBetaStateFromStorage()
      if (reopened.kind !== "loaded" || reopened.state.version !== 3) throw Error(reopened.kind)
      prior = reopened.state
      const mains = prior.activePlan.sessions.filter(s => s.role === "QUALITY")
      const reports = linkedEvidence(prior, 9, isoShift(start, 6) + "T03:00:00Z")
      reports.forEach((r, i) => {
        const rx = mains[i]!.prescription
        if (rx.kind !== "RPE_TIME_RANGE") throw Error(rx.kind)
        journal.push({ ...r, rpe: frame ? rx.rpe.maximum : rx.rpe.maximum + 1 })
      })
      localStorage.setItem(JOURNAL_STORAGE_KEY, JSON.stringify(journal))
      const facts = derivePlanCycleResponse(journal, prior, readArchivedOriginalPlans())
      expect(facts.higherThanRangeCount).toBe(frame === 0 ? 2 : 0)
      expect(facts.linkedResultCount).toBe(2)
      if (frame >= 2) {
        const comparison = facts.decision?.comparison
        expect(comparison).toMatchObject({ previous: journal.at(-3)!.rpe, current: journal.at(-1)!.rpe,
          priorDate: journal.at(-3)!.date, currentDate: journal.at(-1)!.date })
      } else expect(facts.decision?.comparison).toBeUndefined()
    }
  }, 90000)
