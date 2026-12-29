import { writeFileSync } from "node:fs"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { resolveCatalogBinding } from "@impl/prescription/catalog-session-binding"
import type { PlanSession } from "@impl/plan-generator/types"
import { saveSelectedPlanCandidate } from "../screens/plan-beta/plan-selection"
import { initializeCanonicalJournalFixture } from "../test/canonical-journal-fixture"
import { setActiveLocalAccount } from "./account/local-journal-ownership"
import { carriedAdjustment, carriedCue } from "./carried-adjustment"
import { linkedEvidence } from "./coach-observation.test-fixture"
import { replaceActivePlanWithDraft } from "./active-plan-edit-store"
import { activePlanEditEvidenceFingerprint } from "./active-plan-edit"
import { pendingRecovery, recoveryProblem } from "./catalog-cycle-draft"
import { replaceCandidateCatalogWorkout } from "./catalog-plan-binding"
import { isoShift } from "./dates"
import { parseJournalEntryForWrite, type PlanChangeReason, type PostSessionEntry } from "./journal-schema"
import { JOURNAL_STORAGE_KEY } from "./journal-storage-keys"
import { nextWorkAdjustment, PACE_EASE_AMOUNT } from "./next-work-adjustment"
import { derivePlanCycleResponse } from "./plan-cycle-response"
import { generatePlanFromDraft, generateReplacementPlanFromDraft, selectPlanForActivation } from "./plan-beta-flow"
import { planBetaStateV3Schema, type PlanBetaIntake, type PlanBetaStateV3 } from "./plan-beta-schema"
import { readArchivedOriginalPlans, readPlanBetaStateFromStorage, savePlanBetaState } from "./plan-beta-store"
import { sessionUpperSeconds } from "./plan-schedule"
import { plannedRepeatRecovery } from "./planned-repetition-evidence"
import { REPETITION_TEST_NOW, repetitionFixture } from "./planned-repetition.test-fixture"

// The table replays the whole next-plan flow eighteen times.
vi.setConfig({ testTimeout: 30000 })
// Same athlete, same nine-day plan, same next calendar. Only what was logged changes.
const START = "2027-01-04", NEXT = "2027-01-13", DAYS = [1, 3, 4, 6, 8]
beforeEach(async () => {
  localStorage.clear(); sessionStorage.clear(); setActiveLocalAccount(null)
  await initializeCanonicalJournalFixture()
  vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(new Date(START + "T03:00:00Z"))
})
afterEach(() => { vi.useRealTimers(); setActiveLocalAccount(null) })

type Focus = "LT_INTENT" | "VO2_INTENT" | "BASE_INTENT" | "RECOVERY_INTENT"
function frame(startDate: string, maxMinutes?: number, trainingFocus: Focus = "LT_INTENT"): PlanBetaIntake {
  return { startDate, eventGroup: "FIVE_K", eventDistanceM: 5000, competitionDivision: "OPEN", experienceBand: "EXPERIENCED",
    availableDayCount: 5, requestedFrameLength: 9, trainingFocus, secondSessionMode: "SINGLE_SESSION_ONLY",
    trainingTimePreference: "EVENING", selectedDetailedTemplateRef: null,
    personalSchedule: { startDate, days: DAYS.map(day => ({ date: isoShift(startDate, day - 1), slot: "PM" as const,
      ...(maxMinutes ? { maxMinutes } : {}) })) } }
}

async function first(focus?: Focus, workoutId?: string) {
  const plan = generatePlanFromDraft(frame(START, undefined, focus), "NO_KNOWN_RISK")
  if (plan.kind !== "generated") throw Error(JSON.stringify(plan))
  let generated = plan.generated
  for (const session of workoutId ? mains(generated.candidates[0].sessions) : []) {
    const longer = replaceCandidateCatalogWorkout(generated, session, workoutId!, { eventDistanceM: 5000, experience: "EXPERIENCED",
      availableSeconds: null, confirmedRequirements: [], fiveK: null, segmentPaces: [] }, true)
    if (!longer) throw Error("Cannot bind " + workoutId)
    generated = longer
  }
  const saved = await saveSelectedPlanCandidate({ candidateId: generated.candidates[0].candidateId, startDate: START },
    generated, plan.gate, plan.intake, plan.athleteEvidence, () => true)
  if (saved.kind !== "saved") throw Error(saved.code)
  const state = planBetaStateV3Schema.parse(saved.state)
  expect(savePlanBetaState(state).ok).toBe(true)
  vi.setSystemTime(new Date(NEXT + "T03:00:00Z"))
  return state
}

const explicit = { provenance: "EXPLICIT" as const }
const logs = (state: PlanBetaStateV3, rpe = 7) => linkedEvidence(state, rpe, "2027-01-12T03:00:00Z")
const because = (reason?: PlanChangeReason) => reason ? { planChangeReason: reason } : {}
function cut(entry: PostSessionEntry, reason?: PlanChangeReason): PostSessionEntry {
  return { ...entry, activityOutcome: "PARTIAL", planExecutionRelation: "MODIFIED", planExecutionChange: "FEWER_REPETITIONS", ...because(reason),
    fieldProvenance: { ...entry.fieldProvenance, planExecutionChange: explicit, ...(reason ? { planChangeReason: explicit } : {}) } }
}
function missed(entry: PostSessionEntry, reason?: PlanChangeReason, activityOutcome: "SKIPPED" | "RESTED" = "SKIPPED"): PostSessionEntry {
  const { activitySlot: _slot, painCheckStatus: _pain, ...rest } = entry
  const { activitySlot: _s, painCheckStatus: _p, rpe: _r, ...fields } = entry.fieldProvenance!
  return { ...rest, rpe: 0, objectiveDataState: "NONE", activityOutcome, planExecutionRelation: "MODIFIED", ...because(reason),
    fieldProvenance: { ...fields, rpe: { provenance: "MISSING" }, ...(reason ? { planChangeReason: explicit } : {}) } }
}

const mains = (sessions: readonly PlanSession[]) => sessions.filter(s => s.role === "QUALITY")
function shape(session: PlanSession) {
  const p = session.prescription, work = p.kind === "RPE_TIME_RANGE" && p.catalogWorkout ? resolveCatalogBinding(p.catalogWorkout) : null
  if (!work) throw Error("Expected a reviewed workout")
  return { day: session.day, id: work.catalogId, work: work.steps.filter(s => s.phase === "main" && s.kind === "WORK").map(s => s.seconds!.maximum),
    rpe: p.kind === "RPE_TIME_RANGE" ? p.rpe : null, minutes: Math.round(sessionUpperSeconds(session)! / 60) }
}
function next(state: PlanBetaStateV3, entries: readonly PostSessionEntry[], maxMinutes?: number) {
  for (const entry of entries) expect(parseJournalEntryForWrite(entry)).not.toBeNull()
  localStorage.setItem(JOURNAL_STORAGE_KEY, JSON.stringify(entries))
  return generatePlanFromDraft(frame(NEXT, maxMinutes, state.intake.trainingFocus as Focus), "NO_KNOWN_RISK", undefined, undefined, undefined, state)
}
/** Only the named days are short. The others keep the time they had. */
function nextWithin(state: PlanBetaStateV3, entries: readonly PostSessionEntry[], limits: Record<number, number>) {
  localStorage.setItem(JOURNAL_STORAGE_KEY, JSON.stringify(entries))
  const plain = frame(NEXT, undefined, state.intake.trainingFocus as Focus), schedule = plain.personalSchedule!
  return generatePlanFromDraft({ ...plain, personalSchedule: { ...schedule, days: schedule.days.map((d, i) =>
    ({ ...d, ...(limits[DAYS[i]!] ? { maxMinutes: limits[DAYS[i]!]! } : {}) })) } }, "NO_KNOWN_RISK", undefined, undefined, undefined, state)
}
function view(result: ReturnType<typeof next>) {
  if (result.kind !== "generated") return { result: result.kind, code: "code" in result ? result.code : "" }
  const { decision, adjustments, rows } = result.cycleSummary!
  return { result: result.kind, mains: mains(result.generated.candidates[0].sessions).map(shape), pace: adjustments?.[0]?.pace?.change ?? "KEEP",
    because: adjustments?.[0]?.pace?.because, time: !!adjustments?.[0]?.time, reason: decision?.reason,
    said: decision && decision.observation + " " + (decision.nextQuestion ?? decision.next), fit: rows[0]?.timeFit, status: rows[0]?.status }
}

describe("what was logged decides the next hard workout", () => {
  it("separates finished, too hard, short of time, missed, silent, corrected and painful results", async () => {
    const state = await first(), done = logs(state)
    const [a, b] = done as [PostSessionEntry, PostSessionEntry], planned = mains(state.activePlan.sessions).map(shape)
    expect(planned).toHaveLength(2)
    const cap = planned[0]!.minutes - 5
    const pain: PostSessionEntry = { ...b, painCheckStatus: "SIGNAL_REPORTED", painParts: { knee: 5 },
      fieldProvenance: { ...b.fieldProvenance, painParts: explicit } }
    const table = {
      finished: view(next(state, done)),
      hardTwice: view(next(state, logs(state, 9))),
      tooHard: view(next(state, [a, cut(b, "TOO_HARD")])),
      tooHardThenFine: view(next(state, [cut(a, "TOO_HARD"), b])),
      shortNoLimit: view(next(state, [a, cut(b, "TIME_SHORT")])),
      shortFits: view(next(state, [a, cut(b, "TIME_SHORT")], 120)),
      shortTight: view(next(state, [a, cut(b, "TIME_SHORT")], cap)),
      tooHardTight: view(next(state, [a, cut(b, "TOO_HARD")], cap)),
      missedNoTime: view(next(state, [a, missed(b, "TIME_SHORT")])),
      restedNoTime: view(next(state, [a, missed(b, "TIME_SHORT", "RESTED")])),
      missedTooHard: view(next(state, [a, missed(b, "TOO_HARD")])),
      cutNoReason: view(next(state, [a, cut(b)])),
      missedNoReason: view(next(state, [a, missed(b)])),
      notLogged: view(next(state, [a])),
      nothingLogged: view(next(state, [])),
      corrected: view(next(state, [a, cut(b, "TIME_SHORT")])),
      correctedToDone: view(next(state, [a, b])),
      pain: view(next(state, [a, pain])),
    }
    if (process.env.TRAINORACLE_SCENARIOS) writeFileSync(process.env.TRAINORACLE_SCENARIOS, JSON.stringify({ planned, cap, table }, null, 1))

    const amount = (row: ReturnType<typeof view>) => "mains" in row ? row.mains!.map(m => [m.id, m.work]) : null
    const same = planned.map(m => [m.id, m.work])
    for (const key of ["finished", "hardTwice", "tooHard", "tooHardThenFine", "shortNoLimit", "shortFits", "missedNoTime", "restedNoTime"] as const)
      expect(amount(table[key]), key).toEqual(same)
    expect(table.finished).toMatchObject({ pace: "KEEP", time: false })
    expect(table.tooHard).toMatchObject({ pace: "EASE", because: "TOO_HARD", time: false, reason: "TOO_HARD" })
    expect(table.hardTwice).toMatchObject({ pace: "EASE", because: "REPEATED_ABOVE" })
    expect(table.tooHardThenFine).toMatchObject({ pace: "KEEP" })
    expect(table.shortNoLimit).toMatchObject({ pace: "KEEP", time: true, fit: "ASK", reason: "TIME_SHORT" })
    expect(table.shortFits).toMatchObject({ pace: "KEEP", time: true, fit: "FITS" })
    // No shorter workout of this method has been reviewed. Say so instead of inventing one.
    expect(table.shortTight).toMatchObject({ pace: "KEEP", time: true, fit: "TOO_LONG" })
    expect(amount(table.shortTight)).toEqual(same)
    expect(table.shortTight.said).toContain("시간을 늘리거나")
    for (const key of ["missedNoTime", "restedNoTime"] as const) {
      expect(table[key]).toMatchObject({ pace: "KEEP", time: false, reason: "TIME_SHORT" })
      expect(table[key].said).toContain("몰아서 하지 않아요")
    }
    for (const key of ["cutNoReason", "missedNoReason", "notLogged", "nothingLogged", "missedTooHard"] as const)
      if ("pace" in table[key]) expect(table[key], key).toMatchObject({ pace: "KEEP", time: false })
    // Asked once in the log, never again on the next screen.
    expect(table.missedTooHard.said).not.toContain("시간이 부족했나요")
    expect(table.missedNoReason.said).toContain("시간이 부족했나요")
    expect(table.corrected).toEqual(table.shortNoLimit)
    expect(table.correctedToDone).toEqual(table.finished)
    expect(table.pain.result).not.toBe("generated")
  })

  it("shortens the same kind of workout for time, and keeps every minute when it was hard", async () => {
    const state = await first("VO2_INTENT", "P-VO2-2"), [a, b] = logs(state, 8) as [PostSessionEntry, PostSessionEntry]
    const planned = mains(state.activePlan.sessions).map(shape), cap = Math.max(...planned.map(m => m.minutes)) - 4
    const short = view(next(state, [a, cut(b, "TIME_SHORT")], cap)), hard = view(next(state, [a, cut(b, "TOO_HARD")], cap))
    if (process.env.TRAINORACLE_SCENARIOS) writeFileSync(process.env.TRAINORACLE_SCENARIOS + ".vo2", JSON.stringify({ planned, cap, short, hard }))
    expect(short).toMatchObject({ result: "generated", pace: "KEEP", status: "REDUCED", fit: "SHORTENED" })
    // The one-step cuts are kept for work that was too hard.
    for (const [i, m] of short.mains!.entries()) {
      expect(m.id.endsWith("-LOWER")).toBe(false)
      expect(m.minutes).toBeLessThanOrEqual(cap)
      expect(m.rpe).toEqual(planned[i]!.rpe)
      expect(m.work[0]).toBe(planned[i]!.work[0])
    }
    expect(short.mains!.flatMap(m => m.work).length).toBeLessThan(planned.flatMap(m => m.work).length)
    expect(short.said).toContain("속도는 그대로")
    expect(hard).toMatchObject({ pace: "EASE", time: false })
    expect(hard.mains!.map(m => m.work)).toEqual(planned.map(m => m.work))
  })

  it("carries a direction without inventing how much slower, and drops it when the log is corrected or answered", async () => {
    const state = await first(), done = logs(state), [a, b] = done as [PostSessionEntry, PostSessionEntry]
    const result = next(state, [a, cut(b, "TOO_HARD")])
    if (result.kind !== "generated") throw Error(result.kind)
    expect(result.cycleSummary?.adjustments?.[0]?.pace).toMatchObject({ amount: PACE_EASE_AMOUNT })
    expect(PACE_EASE_AMOUNT).toBe("UNDECIDED")
    const saved = await saveSelectedPlanCandidate({ candidateId: result.generated.candidates[0].candidateId, startDate: NEXT },
      result.generated, result.gate, result.intake, result.athleteEvidence, () => true, state, result.cycleDraft)
    if (saved.kind !== "saved" || saved.state.version !== 3) throw Error(JSON.stringify(saved))
    const active = saved.state, [one, two] = mains(active.activePlan.sessions) as [PlanSession, PlanSession]
    // Nothing about the advice is written into the plan. It is read from the logs again.
    expect(JSON.stringify(active)).not.toMatch(/adjustment|UNDECIDED|TOO_HARD/)
    const cue = (session: PlanSession, entries: readonly PostSessionEntry[]) =>
      carriedAdjustment(active, session, entries, readArchivedOriginalPlans())?.pace?.change
    const history = [a, cut(b, "TOO_HARD")]
    expect([cue(one, history), cue(two, history)]).toEqual(["EASE", "EASE"])
    const text = carriedCue(carriedAdjustment(active, one, history, readArchivedOriginalPlans()), one)
    expect(text).toBeTruthy()
    expect(text).not.toMatch(/\d/)
    expect(cue(one, done)).toBeUndefined()
    expect(cue(one, [a, cut(b, "TIME_SHORT")])).toBeUndefined()
    const fresh = linkedEvidence(active, 7, isoShift(NEXT, one.day - 1) + "T12:00:00Z")[0]!
    expect(cue(two, [...history, fresh])).toBeUndefined()
    expect(cue(two, [...history, cut(fresh, "TOO_HARD")])).toBe("EASE")
    // A skipped workout says nothing about the pace. The earlier advice stays.
    for (const reason of [undefined, "TIME_SHORT", "TOO_HARD"] as const) expect(cue(two, [...history, missed(fresh, reason)])).toBe("EASE")
  })

  it("keeps the target after a fast start and says to begin on it, until the laps are corrected", () => {
    vi.setSystemTime(REPETITION_TEST_NOW)
    const { result, prescription, evidence, session, record } = repetitionFixture()
    const active = selectPlanForActivation(result.generated.candidates[0].candidateId, result.generated, result.gate,
      { ...result.intake, startDate: "2026-09-30" }, result.athleteEvidence)
    if (active.kind !== "selected") throw Error(active.kind)
    const state = planBetaStateV3Schema.parse(active.state)
    expect(savePlanBetaState(state).ok).toBe(true)
    vi.setSystemTime(new Date("2026-10-09T03:00:00Z"))
    const entry = linkedEvidence(state, 0, "2026-10-08T03:00:00Z").find(e => e.plannedSessionLink?.sessionDay === session.day)!
    const measured = (times: number[]): PostSessionEntry => ({ ...entry, fieldProvenance: { ...entry.fieldProvenance, rpe: { provenance: "MISSING" } },
      exerciseLog: { version: 1, source: "SELF_REPORTED", components: [], plannedRepetitions: { ...evidence, results: times.map((seconds, i) => {
        const rest = plannedRepeatRecovery(prescription, 1, i + 1)
        return { set: 1, repetition: i + 1, distanceM: 1000, seconds, ...(rest && rest.mode !== "NOT_APPLICABLE"
          ? { recoverySeconds: rest.seconds!, recoveryMode: rest.mode } : {}) }
      }) } } })
    const follow = (item: PostSessionEntry) => {
      localStorage.setItem(JOURNAL_STORAGE_KEY, JSON.stringify([item]))
      const { startDate: _start, ...intake } = result.intake
      const plan = generatePlanFromDraft({ ...intake, startDate: "2026-10-09" }, "NO_KNOWN_RISK", { selectedRecordId: record.id },
        undefined, undefined, state)
      if (plan.kind !== "generated") throw Error(JSON.stringify(plan))
      const main = plan.generated.candidates[0].sessions.find(s => s.prescription.kind === "PACE_TARGET")!
      return { adjustments: plan.cycleSummary?.adjustments, main }
    }
    const early = follow(measured([220, 222, 224, 228, 232])), even = follow(measured([222, 222, 222, 222, 222]))
    expect(early.adjustments).toMatchObject([{ pace: { change: "START_ON_TARGET", because: "FAST_START", amount: null } }])
    expect(even.adjustments).toBeUndefined()
    expect(early.main.prescription).toEqual(even.main.prescription)
    expect(early.main.prescription).toEqual(session.prescription)
    expect(carriedCue(early.adjustments![0], early.main)).toBe("처음부터 목표 속도로 시작해요. 먼저 빨라지지 않게 해요.")
  })

  it("asks whether the body is ready after a workout missed for being too hard, whatever else was logged", async () => {
    const state = await first(), [a, b] = logs(state) as [PostSessionEntry, PostSessionEntry]
    const recovery = (entries: PostSessionEntry[]) => {
      const result = next(state, entries)
      if (result.kind !== "generated") throw Error(result.kind)
      return { on: result.cycleSummary!.recovery?.observedOn, reason: result.cycleSummary!.decision?.reason, ask: result.cycleSummary!.decision?.nextQuestion }
    }
    const last = { on: b.date, reason: "RECOVERY_CHECK", ask: "지금은 몸이 회복됐나요?" }
    expect(recovery([a, missed(b, "TOO_HARD")])).toEqual(last)
    expect(recovery([missed(a, "TOO_HARD"), missed(b, "TOO_HARD")])).toEqual(last)
    expect(recovery([cut(a, "TOO_HARD"), missed(b, "TOO_HARD")])).toEqual(last)
    expect(recovery([cut(a, "TIME_SHORT"), missed(b, "TOO_HARD")])).toEqual(last)
    expect(recovery([cut(a), missed(b, "TOO_HARD")])).toEqual(last)
    expect(recovery([missed(a, "TOO_HARD"), cut(b, "TIME_SHORT")])).toEqual({ ...last, on: a.date })
    // A later workout that went to plan is the answer.
    expect(recovery([missed(a, "TOO_HARD"), b])).toEqual({ on: undefined, reason: "TOO_HARD", ask: undefined })
    for (const reason of ["TIME_SHORT", "OTHER"] as const) expect(recovery([a, missed(b, reason)]).on).toBeUndefined()
    // Only the day without a journal is still open. The answered one is not asked about again.
    const result = next(state, [missed(b, "TOO_HARD")])
    expect(result.kind === "generated" && result.cycleSummary!.rows[0]!.explanation).toContain("3일 차 오후 본운동에 연결된 일지가 없어요")
  })

  it("saves a plan with hard work only with an answer given for this plan and this journal", async () => {
    const state = await first(), [a, b] = logs(state) as [PostSessionEntry, PostSessionEntry]
    const plan = (...entries: PostSessionEntry[]) => {
      const result = next(state, entries)
      if (result.kind !== "generated") throw Error(result.kind)
      return result
    }
    const save = (p: ReturnType<typeof plan>, recoveryConfirmed?: string) => saveSelectedPlanCandidate(
      { candidateId: p.generated.candidates[0].candidateId, startDate: NEXT, ...(recoveryConfirmed ? { recoveryConfirmed } : {}) },
      p.generated, p.gate, p.intake, p.athleteEvidence, () => true, state, p.cycleDraft)
    const refused = { kind: "rejected", code: "RECOVERY_CONFIRMATION_REQUIRED" }
    const older = plan(a, missed(b, "TOO_HARD")).cycleSummary!.recovery!.key
    const tired = plan(missed(a, "TOO_HARD"), missed(b, "TOO_HARD")), asked = tired.cycleSummary!.recovery!
    expect(asked.key).not.toBe(older)
    expect(pendingRecovery(state, NEXT)).toEqual(asked)
    expect(pendingRecovery(state, isoShift(NEXT, 1))!.key).not.toBe(asked.key)
    // No answer, and an answer given before the journal changed.
    expect(await save(tired)).toEqual(refused)
    expect(await save(tired, older)).toEqual(refused)
    expect(readPlanBetaStateFromStorage()).toMatchObject({ kind: "loaded", state: { intake: { startDate: START } } })
    const saved = await save(tired, asked.key)
    expect(saved.kind).toBe("saved")
    // The answer is about today's body. It never becomes part of the plan.
    expect(JSON.stringify(saved)).not.toContain(asked.key)
    expect(JSON.stringify(localStorage)).not.toContain(asked.key)
  })

  /** "새 계획 만들기" on top of the plan that is active now. */
  function replace(entries: PostSessionEntry[], recoveryConfirmed?: string, trainingFocus?: Focus) {
    localStorage.setItem(JOURNAL_STORAGE_KEY, JSON.stringify(entries))
    const read = readPlanBetaStateFromStorage(), made = generateReplacementPlanFromDraft(frame(NEXT, undefined, trainingFocus), "NO_KNOWN_RISK")
    if (read.kind !== "loaded" || made.kind !== "generated") throw Error(JSON.stringify(made))
    const chosen = selectPlanForActivation(made.generated.candidates[0].candidateId, made.generated, made.gate, made.intake, made.athleteEvidence)
    if (chosen.kind !== "selected") throw Error(chosen.code)
    const after = planBetaStateV3Schema.parse(chosen.state), easy = trainingFocus === "BASE_INTENT" || trainingFocus === "RECOVERY_INTENT"
    expect(mains(after.activePlan.sessions).length > 0).toBe(!easy)
    return replaceActivePlanWithDraft({ before: planBetaStateV3Schema.parse(read.state), after, evidenceFingerprint: activePlanEditEvidenceFingerprint(entries),
      confirmsNoKnownRisk: true, freshDraft: () => true, ...(recoveryConfirmed ? { recoveryConfirmed } : {}) })
  }
  const activePlan = () => { const read = readPlanBetaStateFromStorage(); return planBetaStateV3Schema.parse(read.kind === "loaded" && read.state) }

  it.each([["RECOVERY_INTENT"], ["BASE_INTENT"], ["RECOVERY_INTENT", "BASE_INTENT"]] as Focus[][])(
    "still asks after easy plans were saved in between: %s %s", async (...easy) => {
      const state = await first(), [a, b] = logs(state) as [PostSessionEntry, PostSessionEntry], tired = [a, missed(b, "TOO_HARD")]
      for (const [i, focus] of easy.entries()) {
        vi.setSystemTime(new Date(Date.parse(NEXT + "T03:00:00Z") + i * 60_000))
        // An easy plan may always start.
        expect((await replace(tired, undefined, focus)).kind).toBe("applied")
      }
      const light = activePlan(), refused = { kind: "blocked", message: expect.stringContaining("회복됐는지") }
      const asked = pendingRecovery(light, NEXT)!
      expect(asked.observedOn).toBe(b.date)
      expect(await replace(tired)).toEqual(refused)
      expect(await replace(tired, pendingRecovery(light, isoShift(NEXT, 1))!.key)).toEqual(refused)
      expect(activePlan()).toEqual(light)
      // Corrected to finished, the old reason is gone. Corrected otherwise, the old answer no longer counts.
      localStorage.setItem(JOURNAL_STORAGE_KEY, JSON.stringify([a, b]))
      expect(pendingRecovery(light, NEXT)).toBeUndefined()
      const worse = [missed(a, "TOO_HARD"), missed(b, "TOO_HARD")]
      expect(await replace(worse, asked.key)).toEqual(refused)
      expect((await replace(tired, asked.key)).kind).toBe("applied")
      expect(mains(activePlan().activePlan.sessions)).toHaveLength(2)
    })

  it("does not start hard work when the plans before an easy one cannot be read", async () => {
    const state = await first(), [a, b] = logs(state) as [PostSessionEntry, PostSessionEntry]
    vi.setSystemTime(new Date(NEXT + "T03:00:00Z"))
    expect((await replace([a, missed(b, "TOO_HARD")], undefined, "RECOVERY_INTENT")).kind).toBe("applied")
    const light = activePlan(), key = pendingRecovery(light, NEXT)!.key
    const history = Object.keys(localStorage).find(k => k.includes("plan-beta.history"))!
    localStorage.setItem(history, "[")
    expect(recoveryProblem(light, state.activePlan.sessions, NEXT, key)).toBe("CYCLE_EVIDENCE_UNAVAILABLE")
    expect(recoveryProblem(light, light.activePlan.sessions, NEXT, undefined)).toBeNull()
  })

  it("asks the same question when the athlete makes a new plan instead of the next one", async () => {
    const state = await first(), [a, b] = logs(state) as [PostSessionEntry, PostSessionEntry]
    const tired = [a, missed(b, "TOO_HARD")], refused = { kind: "blocked", message: expect.stringContaining("회복됐는지") }
    expect(await replace(tired)).toEqual(refused)
    expect(await replace(tired, "another-answer")).toEqual(refused)
    expect(readPlanBetaStateFromStorage()).toMatchObject({ kind: "loaded", state: { intake: { startDate: START } } })
    expect((await replace(tired, pendingRecovery(state, NEXT)!.key)).kind).toBe("applied")
  })

  it("does not promise a speed on the preview that the saved plan will not repeat", async () => {
    const state = await first(), [a, b] = logs(state) as [PostSessionEntry, PostSessionEntry]
    localStorage.setItem(JOURNAL_STORAGE_KEY, JSON.stringify([a, cut(b, "TOO_HARD")]))
    const preview = (change: Partial<PlanBetaIntake>) => {
      const result = generatePlanFromDraft({ ...frame(NEXT), ...change }, "NO_KNOWN_RISK", undefined, undefined, undefined, state)
      if (result.kind !== "generated") throw Error(JSON.stringify(result))
      return result.cycleSummary!.paceCue
    }
    expect(preview({})).toBeTruthy()
    expect(preview({ eventGroup: "TEN_K", eventDistanceM: 10000 })).toBeUndefined()
    expect(preview({ experienceBand: "DEVELOPING" })).toBeUndefined()
  })

  it.each(["TOO_HARD", "TIME_SHORT"] as const)("gives one instruction for speed and one for time when both went wrong, %s first", async reason => {
    const state = await first("VO2_INTENT", "P-VO2-2"), [a, b] = logs(state, 8) as [PostSessionEntry, PostSessionEntry]
    const entries = [cut(a, reason), cut(b, reason === "TOO_HARD" ? "TIME_SHORT" : "TOO_HARD")]
    const open = next(state, entries), tight = nextWithin(state, entries, { 3: 42, 8: 42 })
    if (open.kind !== "generated" || tight.kind !== "generated") throw Error("not generated")
    expect(open.cycleSummary!.decision).toMatchObject({ reason: "TOO_HARD_AND_TIME_SHORT", timeShort: expect.any(String) })
    expect(open.cycleSummary!.decision!.next).toContain("가능한 시간")
    expect(mains(tight.generated.candidates[0].sessions).map(m => shape(m).work.length)).toEqual([4, 4])
    const saved = await saveSelectedPlanCandidate({ candidateId: tight.generated.candidates[0].candidateId, startDate: NEXT },
      tight.generated, tight.gate, tight.intake, tight.athleteEvidence, () => true, state, tight.cycleDraft)
    if (saved.kind !== "saved" || saved.state.version !== 3) throw Error(JSON.stringify(saved))
    const main = mains(saved.state.activePlan.sessions)[0]!
    const onTheDay = carriedCue(carriedAdjustment(saved.state, main, entries, readArchivedOriginalPlans()), main)
    expect(onTheDay).toContain("천천히")
    for (const plan of [open, tight]) {
      expect(plan.cycleSummary!.decision!.next).toContain(onTheDay)
      expect(plan.cycleSummary!.decision!.next).not.toContain("속도는 그대로")
    }
  })

  it("names the day that gets shorter", async () => {
    const state = await first("VO2_INTENT", "P-VO2-2"), [a, b] = logs(state, 8) as [PostSessionEntry, PostSessionEntry]
    const said = (limits: Record<number, number>) => {
      const result = nextWithin(state, [a, cut(b, "TIME_SHORT")], limits)
      if (result.kind !== "generated") throw Error(result.kind)
      return result.cycleSummary!.decision!.next
    }
    expect(said({ 3: 60, 8: 42 })).toContain("1월 15일 오후엔 2분씩 6회 그대로예요. 1월 20일 오후엔 2분씩 6회에서 4회로 줄여요.")
    expect(said({ 3: 42, 8: 60 })).toContain("1월 15일 오후엔 2분씩 6회에서 4회로 줄여요. 1월 20일 오후엔 2분씩 6회 그대로예요.")
    expect(said({ 3: 42, 8: 42 })).toContain("다음 본운동은 2분씩 6회에서 4회로 줄여요.")
  })

  it("never asks again for a reason already given, and asks for time only while it is still short", async () => {
    const state = await first(), [a, b] = logs(state) as [PostSessionEntry, PostSessionEntry]
    const read = (...entries: PostSessionEntry[]) => derivePlanCycleResponse(entries, state, readArchivedOriginalPlans()).decision
    for (const entry of [cut(b, "OTHER"), missed(b, "OTHER")]) {
      expect(read(a, entry)).toMatchObject({ action: "KEEP", reason: "OTHER" })
      expect(read(a, entry)?.nextQuestion).toBeUndefined()
    }
    expect(read(a, cut(b))?.nextQuestion).toContain("시간이 부족했나요")
    expect(read(a, cut(b, "TIME_SHORT"))?.timeShort).toBeTruthy()
    for (const entries of [[a, missed(b, "TIME_SHORT")], [cut(a, "TIME_SHORT"), b], [a, cut(b, "OTHER")], [a, cut(b, "TOO_HARD")]])
      expect(read(...entries)?.timeShort).toBeUndefined()
  })

  it("rejects a reason that no athlete could have meant", async () => {
    const state = await first(), [a] = logs(state) as [PostSessionEntry]
    expect(parseJournalEntryForWrite({ ...a, planChangeReason: "TIME_SHORT" })).toBeNull()
    const { plannedSessionLink: _link, ...loose } = cut(a, "TIME_SHORT")
    expect(parseJournalEntryForWrite(loose)).toBeNull()
    const guessed = cut(a, "TIME_SHORT")
    expect(parseJournalEntryForWrite({ ...guessed, fieldProvenance: { ...guessed.fieldProvenance,
      planChangeReason: { provenance: "DERIVED" } } })).toBeNull()
    expect(nextWorkAdjustment("LT_INTENT", [], true)).toBeUndefined()
  })
})
