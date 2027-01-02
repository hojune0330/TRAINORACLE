import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { refreshNoRecordFocus } from "../screens/plan-beta/instant-plan-intake"
import { withQuickDefaults } from "../screens/plan-beta/plan-intake-navigation"
import { saveSelectedPlanCandidate } from "../screens/plan-beta/plan-selection"
import { initializeCanonicalJournalFixture } from "../test/canonical-journal-fixture"
import { setActiveLocalAccount } from "./account/local-journal-ownership"
import { linkedEvidence, withSegments } from "./coach-observation.test-fixture"
import { FIELD_PROVENANCE } from "./field-provenance"
import type { PostSessionEntry } from "./journal-schema"
import { JOURNAL_STORAGE_KEY } from "./journal-storage-keys"
import { todayISO } from "./journal-store"
import { buildOraclePersonalResult } from "./oracle-personal-result"
import { generatePlanFromDraft, selectPlanForActivation } from "./plan-beta-flow"
import { planBetaStateV3Schema, type PlanBetaStateV3 } from "./plan-beta-schema"
import { readArchivedTrainingHistory, readPlanBetaStateFromStorage } from "./plan-beta-store"
import { fitSecondWeek, fitWeeklyMinutes, matchLoggedEasy, planWindows } from "./weekly-training-load"

const advance = (date: string) => vi.setSystemTime(new Date(date + "T03:00:00Z"))
const record = (entries: readonly PostSessionEntry[]) => localStorage.setItem(JOURNAL_STORAGE_KEY, JSON.stringify(entries))

beforeEach(async () => {
  localStorage.clear()
  sessionStorage.clear()
  setActiveLocalAccount(null)
  await initializeCanonicalJournalFixture()
  vi.useFakeTimers({ toFake: ["Date"] })
  advance("2027-01-04")
})
afterEach(() => { vi.useRealTimers(); setActiveLocalAccount(null) })

function generate(previous?: PlanBetaStateV3, choice?: string) {
  const intake = previous?.intake ?? withQuickDefaults(refreshNoRecordFocus({
    eventGroup: "FIVE_K", eventDistanceM: 5000, experienceBand: "EXPERIENCED", availableDayCount: 5 }))
  return generatePlanFromDraft({ ...intake, startDate: todayISO() }, "NO_KNOWN_RISK",
    undefined, undefined, undefined, previous, undefined, undefined, choice)
}
function draft(previous?: PlanBetaStateV3, choice?: string) {
  const result = generate(previous, choice)
  if (result.kind !== "generated") throw Error(result.code)
  return result
}
type Draft = ReturnType<typeof draft>
const save = (p: Draft, previous?: PlanBetaStateV3, index: 0 | 1 = 0) =>
  saveSelectedPlanCandidate({ candidateId: p.generated.candidates[index].candidateId, startDate: todayISO() },
    p.generated, p.gate, p.intake, p.athleteEvidence, undefined, previous, p.cycleDraft)
async function reopen(p: Draft, previous?: PlanBetaStateV3, index: 0 | 1 = 0) {
  const saved = await save(p, previous, index)
  if (saved.kind !== "saved") throw Error(saved.code)
  const loaded = readPlanBetaStateFromStorage()
  if (loaded.kind !== "loaded") throw Error(loaded.kind)
  const state = planBetaStateV3Schema.parse(loaded.state)
  expect(state.activePlan.sessions).toEqual(p.generated.candidates[index].sessions)
  return state
}

async function repeat(hard: "LT" | "VO2") {
  const report = (state: PlanBetaStateV3, date: string) => linkedEvidence(state, 7, date + "T10:00:00Z")
    .map((entry, i) => ({ ...entry, rpe: i === 0 ? (hard === "VO2" ? 9 : 8) : hard === "LT" ? 8 : 7 }))
  const first = await reopen(draft())
  const entries = report(first, "2027-01-12")
  record(entries)
  advance("2027-01-13")
  const once = draft(first)
  expect(once.cycleSummary?.decision?.reason).toBe("ONE_HIGH")
  expect(once.cycleSummary?.methodChoice).toBeUndefined()
  const second = await reopen(once, first)
  entries.push(...report(second, "2027-01-21"))
  record(entries)
  advance("2027-01-22")
  return { second, entries, third: draft(second) }
}

function expectNoLargerWindows(from: Draft, to: Draft, savedIndex?: 0 | 1) {
  const before = planWindows(from.generated, 9)!, after = planWindows(to.generated, 9)!
  for (const i of [0, 1] as const) {
    expect(after[i]).toHaveLength(3)
    after[i].forEach((time, j) => expect(time).toBeLessThanOrEqual(before[savedIndex ?? i][j]!))
  }
}

it.each([0, 1] as const)("keeps the new order and the volume of saved candidate %i, not its alternative", async index => {
  const { second, third, entries } = await repeat("LT")
  const summary = third.cycleSummary!
  expect(summary.decision).toMatchObject({ reason: "WORK_PRIORITY", before: { workSeconds: 1200 },
    proposed: { workSeconds: 1200 } })
  const moved = draft(second, summary.priorityOffer!.key)
  expectNoLargerWindows(third, moved)
  expect(moved.cycleSummary?.priority).toMatchObject({ day: 3, purpose: "LT_INTENT", moved: true })
  const split = draft(second, summary.methodChoice!.key)
  expect(split.cycleSummary?.decision).toMatchObject({ reason: "CHOSEN_SPLIT", proposed: { workSeconds: 960 } })
  const current = await reopen(moved, second, index)
  advance("2027-01-31")
  record([...entries, ...linkedEvidence(current, 7, "2027-01-30T10:00:00Z")])
  const fourth = draft(current)
  expect(fourth.cycleSummary?.decision?.reason).toBe("IN_RANGE")
  expect(fourth.cycleSummary?.priorityOffer).toBeUndefined()
  expect(fourth.cycleSummary?.rows.map(r => [r.source?.day, r.target.day, r.purpose]))
    .toEqual([[3, 3, "LT_INTENT"], [9, 9, "VO2_INTENT"]])
  expectNoLargerWindows(moved, fourth, index)
  expect(fourth.cycleSummary!.eventOrder).toBeUndefined()
  const performed = linkedEvidence(current, 7, "2027-01-30T10:00:00Z").map(e => withSegments(current, e))
  record([...entries, ...performed])
  const unchanged = draft(current)
  const offer = unchanged.cycleSummary!.eventOrder!
  expect(unchanged.generated.candidates[index].sessions).toEqual(fourth.generated.candidates[index].sessions)
  const reordered = draft(current, offer.key)
  expect(reordered.cycleSummary!.decision).toMatchObject({ reason: "RESTORED_ORDER", action: "RESCHEDULE" })
  expect(reordered.cycleSummary!.rows.map(r => [r.source?.day, r.target.day])).toEqual([[9, 3], [3, 9]])
  const easy = (p: Draft) => p.generated.candidates[index].sessions.filter(s => s.role === "EASY")
  expect(easy(reordered)).toEqual(easy(unchanged))
  expect(offer.windows[index]!.after).toBe(Math.max(...planWindows(reordered.generated, 9)![index]))
  const before = planWindows(unchanged.generated, 9)![index]
  const after = planWindows(reordered.generated, 9)![index]
  expect(offer.windows[index]!.increases).toEqual(after.flatMap((seconds, j) =>
    seconds <= before[j]! ? [] : [{ firstDay: j + 1, before: before[j]!, after: seconds }]))
  record([...entries, ...performed.map(e => ({ ...e, rpe: 9 }))])
  expect(generate(current, offer.key).kind).not.toBe("generated")
  expect(await save(reordered, current, index)).toMatchObject({ kind: "rejected", code: "CYCLE_EVIDENCE_CHANGED" })
})

it("changes interval structure only on request, retains work and shows what actually happened next", async () => {
  const { second, entries, third } = await repeat("VO2")
  const choice = third.cycleSummary!.methodChoice!
  expect(choice.kind).toBe("INTERVAL")
  expect(choice.extraRecovery).toEqual({ jog: 180, pause: 180 })
  expect(choice.changes?.[0]).toEqual([{ day: 5, from: 2820, to: 2280 }])
  const retained = draft(second, choice.keepEasy!.key)
  expect(retained.cycleSummary?.selectedMethod?.keptEasy).toBe(true)
  for (const i of [0, 1] as const) {
    const easy = (plan: Draft) => plan.generated.candidates[i].sessions.filter(s => s.role === "EASY")
    expect(easy(retained)).toEqual(easy(third))
    expect(Math.max(...planWindows(retained.generated, 9)![i])).toBe(choice.keepEasy!.peaks[i])
  }
  const split = draft(second, choice.key)
  expectNoLargerWindows(third, split)
  expect(split.cycleSummary?.decision).toMatchObject({ reason: "CHOSEN_INTERVAL",
    before: { fixedRepSeconds: 120, workSeconds: 480 }, proposed: { fixedRepSeconds: 60, workSeconds: 480 } })
  const current = await reopen(split, second)
  advance("2027-01-31")
  const actual = [...entries, ...linkedEvidence(current, 7, "2027-01-30T10:00:00Z")]
  record(actual)
  const fourth = draft(current)
  expect(fourth.cycleSummary?.decision?.reason).toBe("IN_RANGE")
  expect(fourth.cycleSummary?.methodChoice).toBeUndefined()
  expect(fourth.generated.candidates[0].sessions.find(s => s.day === 3)).toMatchObject({
    prescription: { catalogWorkout: { catalogId: "X-VO2-06" } } })
  expect(fourth.generated.candidates[0].sessions.find(s => s.day === 5)).toMatchObject({
    prescription: { catalogWorkout: { catalogId: "X-BASE-05" } } })
  const oracle = buildOraclePersonalResult({ topicId: "priority", planState: current, today: todayISO(),
    entries: actual, planHistory: readArchivedTrainingHistory().originals })
  expect(oracle.summary).toContain("9점")
  expect(oracle.summary).toContain("7점")
})

it.each(["VO2", "LT"] as const)("restores only the athlete's own %s after a verified split and an explicit choice", async hard => {
  const { second, entries, third } = await repeat(hard)
  const split = await reopen(draft(second, third.cycleSummary!.methodChoice!.key), second)
  advance("2027-01-31")
  const rows = linkedEvidence(split, 7, "2027-01-30T10:00:00Z")
  const actual = rows.map(e => withSegments(split, e))
  record([...entries, ...actual])
  const unchanged = draft(split)
  const choice = unchanged.cycleSummary!.methodChoice!
  expect(choice.restore).toEqual({ previous: hard === "LT" ? 8 : 9, current: 7 })
  expect(unchanged.cycleSummary!.selectedMethod).toBeUndefined()
  expect(unchanged.cycleSummary!.rows.every(r => r.source?.catalogId === r.target.catalogId)).toBe(true)
  const chosen = draft(split, choice.key)
  expect(chosen.cycleSummary!.decision).toMatchObject({ action: "RESTORE",
    before: { workSeconds: hard === "LT" ? 960 : 480 },
    proposed: { workSeconds: hard === "LT" ? 1200 : 480 } })
  for (const dose of ["no-segments", "omit-last", "shorten", "change-recovery"] as const) {
    record([...entries, ...rows.map(e => withSegments(split, e, dose))])
    expect(generate(split, choice.key).kind).not.toBe("generated")
  }
  const easy = linkedEvidence(split, 3, "2027-01-30T10:00:00Z", "EASY")[1]!
  for (const report of [{ ...easy, rpe: 8 }, { ...easy, activityOutcome: "PARTIAL" as const }]) {
    record([...entries, ...actual, report])
    expect(draft(split).cycleSummary?.methodChoice?.restore).toBeUndefined()
    expect(generate(split, choice.key).kind).not.toBe("generated")
    expect(await save(chosen, split)).toMatchObject({ kind: "rejected", code: "CYCLE_EVIDENCE_CHANGED" })
  }
  record([...entries.map((e, i) => i === (hard === "LT" ? 1 : 0) ? { ...e, rpe: 7 } : e), ...actual])
  expect(await save(chosen, split)).toMatchObject({ kind: "rejected", code: "CYCLE_EVIDENCE_CHANGED" })
  record([...entries, ...actual])
  const retained = await reopen(unchanged, split)
  advance("2027-02-09")
  record([...entries, ...actual, ...linkedEvidence(retained, 7, "2027-02-08T10:00:00Z").map(e => withSegments(retained, e))])
  const later = draft(retained)
  expect(later.cycleSummary!.methodChoice!.key).not.toBe(choice.key)
  const restored = await reopen(draft(retained, later.cycleSummary!.methodChoice!.key), retained)
  const mains = (state: PlanBetaStateV3) => state.activePlan.sessions.filter(s => s.role === "QUALITY").map(s => s.prescription)
  expect(mains(restored)).toEqual(mains(second))
})

it("never reuses an old comparison after conflicts, corrections or a pain report", async () => {
  const { second, entries, third } = await repeat("LT")
  const key = third.cycleSummary!.methodChoice!.key
  const chosen = draft(second, key)
  const change = (patch: Partial<PostSessionEntry>) =>
    record(entries.map((e, i) => i === 3 ? { ...e, ...patch } : e))
  for (const activityOutcome of ["PARTIAL", "LIGHT_ACTIVITY"] as const) {
    change({ activityOutcome })
    expect(draft(second).cycleSummary?.priorityOffer).toBeUndefined()
    expect(draft(second).cycleSummary?.methodChoice).toBeUndefined()
  }
  record([...entries, { ...entries[3]!, id: "other", rpe: 6 }])
  expect(draft(second).cycleSummary?.methodChoice).toBeUndefined()
  change({ painCheckStatus: "SIGNAL_REPORTED", painParts: { knee: 4 } })
  expect(generate(second)).toMatchObject({ kind: "blocked", code: "RECENT_JOURNAL_REQUIRES_REVIEW" })
  record(entries.map((entry, i) => i === 1 ? { ...entry, rpe: 7 } : entry))
  expect(generate(second, key)).toMatchObject({ kind: "rejected", code: "CYCLE_EVIDENCE_CHANGED" })
  expect(await save(chosen, second)).toMatchObject({ kind: "rejected", code: "CYCLE_EVIDENCE_CHANGED" })
})

it("places the shorter run using actual days, including a quieter week hidden by a later peak", async () => {
  const first = await reopen(draft())
  advance("2027-01-13")
  const ended = "2027-01-12T12:00:00Z"
  for (const short of [5, 7, 1]) {
    const entries = [...linkedEvidence(first, 3, ended, "EASY"), ...linkedEvidence(first, 7, ended)]
    record(entries.map(e => {
      const day = Number(e.date.slice(-2)) - 3
      return { ...e, durationMin: String(day === 3 ? 41 : day === 9 ? 50 : day === short ? 38 : 47),
        fieldProvenance: { ...e.fieldProvenance, durationMin: { provenance: FIELD_PROVENANCE.explicit } } }
    }))
    const next = draft(first)
    const { weekMinutes, performedDays } = next.cycleSummary!
    expect(weekMinutes).toBe(short === 1 ? 185 : 176)
    const proposal = fitWeeklyMinutes(next.generated, next.intake, weekMinutes!, { performedDays, matchPerformed: true })
    expect(proposal?.changes).toEqual([{ day: short, from: 47 * 60, to: 38 * 60 }])
  }
})

it("does not let an over-budget alternative be saved when only B fits", async () => {
  const p = draft()
  expect(fitWeeklyMinutes(p.generated, p.intake, 150)).toBeNull()
  const fit = fitSecondWeek(p.generated, p.intake, 150)!
  expect(fit.other.after).toBe(149 * 60 + 40)
  expect(selectPlanForActivation(fit.plan.candidates[0].candidateId, fit.plan, p.gate, p.intake, p.athleteEvidence))
    .toMatchObject({ kind: "rejected", code: "PERSONAL_SCHEDULE_CONFLICT" })
  await reopen({ ...p, generated: fit.plan }, undefined, 1)
})

it("matches a confirmed easy day without extrapolating an incomplete week", async () => {
  const first = await reopen(draft())
  const end = "2027-01-12T12:00:00Z"
  const records = [...linkedEvidence(first, 3, end, "EASY"), ...linkedEvidence(first, 7, end)]
    .map(e => {
      const day = e.plannedSessionLink!.sessionDay
      return { ...e, durationMin: String(day === 5 ? 38 : day === 3 ? 41 : day === 9 ? 50 : 47),
        fieldProvenance: { ...e.fieldProvenance, durationMin: { provenance: FIELD_PROVENANCE.explicit } } }
    })
  advance("2027-01-13")
  record(records.map((e: PostSessionEntry) => {
    if (![5, 7].includes(e.plannedSessionLink!.sessionDay)) return e
    const { rpe: _score, ...fieldProvenance } = e.fieldProvenance!
    return { ...e, fieldProvenance }
  }))
  expect(draft(first).cycleSummary).toMatchObject({ weekMinutes: 176, timeOnlyDays: [5] })
  for (const outcome of ["PARTIAL", "LIGHT_ACTIVITY", "missing"] as const) {
    record(outcome === "missing" ? records.filter(e => e.plannedSessionLink!.sessionDay !== 7)
      : records.map(e => e.plannedSessionLink!.sessionDay === 7 ? { ...e, activityOutcome: outcome } : e))
    const next = draft(first)
    expect(next.cycleSummary?.weekMinutes).toBeUndefined()
    const partial = next.cycleSummary?.partialWeek!
    expect(partial.unconfirmed).toEqual([7])
    expect(partial.recorded).toHaveLength(4)
    expect(next.cycleSummary?.timeOnlyDays).toEqual([5])
    const one = matchLoggedEasy(next.generated, next.intake, partial.recorded, 0)!
    expect(one).toMatchObject({ day: 5, from: 47 * 60, to: 38 * 60 })
    expect(one.plan.candidates[0].sessions.filter(s => s.day !== 5))
      .toEqual(next.generated.candidates[0].sessions.filter(s => s.day !== 5))
    expect(one.plan.candidates[1].sessions).toEqual(next.generated.candidates[1].sessions)
    if (outcome === "missing") {
      record(records)
      expect(await save(next, first)).toMatchObject({ kind: "rejected", code: "CYCLE_EVIDENCE_CHANGED" })
    }
  }
})

it("reviews both hard days as a group without silently changing either prescription", async () => {
  const first = await reopen(draft())
  advance("2027-01-13")
  record(linkedEvidence(first, 9, "2027-01-12T12:00:00Z"))
  const summary = draft(first).cycleSummary!
  expect(summary.decision).toMatchObject({ reason: "REPEATED_ABOVE", reviewLoad: true, action: "KEEP" })
  expect(summary.rows.every(r => r.source?.catalogId === r.target.catalogId)).toBe(true)
  expect(summary.priorityOffer).toBeUndefined()
  expect(summary.methodChoice).toBeUndefined()
})

it("fits the chosen alternative to both the available morning and every seven-day window", async () => {
  const withLimit = (amMaxMinutes: number) => {
    const intake = { ...draft().intake, personalSchedule: { startDate: todayISO(),
      days: [1, 3, 5, 7, 9].map(day => ({ date: "2027-01-" + String(3 + day).padStart(2, "0"),
        slot: "AM" as const, ...(day === 1 && { amMaxMinutes }) })) } }
    const result = generatePlanFromDraft(intake, "NO_KNOWN_RISK")
    if (result.kind !== "generated") throw Error(result.code)
    return result
  }
  const tooShort = withLimit(15)
  expect(fitSecondWeek(tooShort.generated, tooShort.intake, 150)).toBeNull()
  const p = withLimit(30)
  const fit = fitSecondWeek(p.generated, p.intake, 150)!
  expect(fit.other.changes).toContainEqual({ day: 1, from: 35 * 60, to: 30 * 60 })
  expect(fit.other.after).toBe(149 * 60 + 40)
  expect(fit.plan.candidates[0].sessions).toEqual(p.generated.candidates[0].sessions)
  await reopen({ ...p, generated: fit.plan }, undefined, 1)
})
