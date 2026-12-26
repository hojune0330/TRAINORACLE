import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { initializeCanonicalJournalFixture } from "../test/canonical-journal-fixture"
import { saveSelectedPlanCandidate } from "../screens/plan-beta/plan-selection"
import { confirmCycleEdit, generatePlanFromDraft } from "./plan-beta-flow"
import { readPlanBetaStateFromStorage } from "./plan-beta-store"
import { planBetaStateV3Schema, type PlanBetaIntake, type PlanBetaStateV3 } from "./plan-beta-schema"
import { linkedEvidence } from "./coach-observation.test-fixture"
import { FIELD_PROVENANCE } from "./field-provenance"
import { JOURNAL_STORAGE_KEY } from "./journal-storage-keys"
import { todayISO } from "./journal-store"
import { runningShape } from "./coach-method"
import { applySupportChoice, busiestWeek, fitWeeklyMinutes } from "./weekly-training-load"
import { longRunOptions } from "./catalog-condition-review"
import { weekLimit } from "./plan-week-limit"
import { readCatalogCycleDraftSource } from "./catalog-cycle-draft"

beforeEach(async () => {
  localStorage.clear()
  sessionStorage.clear()
  await initializeCanonicalJournalFixture()
  vi.useFakeTimers({ toFake: ["Date"] })
  vi.setSystemTime(new Date("2027-01-04T03:00:00Z"))
})
afterEach(() => { vi.useRealTimers() })

function draft(changes: Partial<PlanBetaIntake> = {}, previous?: PlanBetaStateV3) {
  const result = generatePlanFromDraft({
    startDate: "2027-01-04", eventGroup: "TEN_K", eventDistanceM: 10000, competitionDivision: "OPEN",
    experienceBand: "EXPERIENCED", availableDayCount: 5, requestedFrameLength: 7,
    trainingFocus: "LT_INTENT", secondSessionMode: "SINGLE_SESSION_ONLY", trainingTimePreference: "MORNING",
    selectedDetailedTemplateRef: null, ...changes,
  }, "NO_KNOWN_RISK", undefined, undefined, undefined, previous)
  if (result.kind !== "generated") throw Error(result.code)
  return result
}

async function save(original: ReturnType<typeof draft>, plan = original.generated, previous?: PlanBetaStateV3) {
  const context = previous && original.generated !== plan
    ? confirmCycleEdit(original.cycleDraft!, original.generated, plan, original.intake) : original.cycleDraft
  if (previous && !context) throw Error("Lost previous plan")
  const result = await saveSelectedPlanCandidate({ candidateId: plan.candidates[0].candidateId, startDate: todayISO() },
    plan, original.gate, original.intake, original.athleteEvidence, () => true, previous, context ?? undefined)
  if (result.kind !== "saved") throw Error(result.code)
  const read = readPlanBetaStateFromStorage()
  if (read.kind !== "loaded") throw Error(read.kind)
  const state = planBetaStateV3Schema.parse(read.state)
  expect(state.activePlan.sessions).toEqual(plan.candidates[0].sessions)
  return state
}

it("runs different approved easy days for two five-day 10K runners and keeps the MAINs and walk breaks intact", async () => {
  const { generated, intake } = draft()
  const original = busiestWeek(generated.candidates[0].sessions, 7)!
  const shorter = fitWeeklyMinutes(generated, intake, Math.floor(original / 60) - 12)
  expect(shorter).toBeTruthy()
  expect(shorter!.after).toBeLessThanOrEqual(original - 720)
  expect(fitWeeklyMinutes(generated, intake, Math.ceil(original / 60))).toBeNull()
  expect(fitWeeklyMinutes(generated, intake, 5)).toBeNull()
  for (const [i, candidate] of shorter!.plan.candidates.entries()) {
    for (const [j, s] of generated.candidates[i]!.sessions.entries()) {
      const next = candidate.sessions[j]!
      if (s.role !== "EASY") expect(next).toEqual(s)
      else {
        const old = runningShape(s)!, now = runningShape(next)!
        expect(now.longest).toBeLessThanOrEqual(old.longest)
        expect(now.totalRun).toBeLessThanOrEqual(old.totalRun)
        expect(now.walks).toBeGreaterThanOrEqual(old.walks)
      }
    }
  }
  const saved = await save(draft(), shorter!.plan)
  expect(busiestWeek(saved.activePlan.sessions, 7)).toEqual(shorter!.after)
})

it("applies the limit to every seven consecutive days, not a scaled nine-day average", () => {
  const plan = draft({ requestedFrameLength: 9, availableDayCount: 6 })
  const limit = Math.floor(busiestWeek(plan.generated.candidates[0].sessions, 9)! / 60) - 1
  const result = fitWeeklyMinutes(plan.generated, plan.intake, limit)
  expect(result).toBeTruthy()
  for (const c of result!.plan.candidates) {
    for (const offset of [0, 1, 2]) {
      const sum = c.sessions.filter(s => s.day > offset && s.day <= offset + 7)
        .reduce((total, s) => total + (s.prescription.kind === "RPE_TIME_RANGE" ? s.prescription.durationMinutes.maximum : 0), 0)
      expect(sum).toBeLessThanOrEqual(limit)
    }
  }
})

it("uses confirmed minutes once, rechecks corrections and carries the accepted limit through save", async () => {
  const first = await save(draft({ trainingFocus: "BASE_INTENT", availableDayCount: 3 }))
  const at = "2027-01-10T12:00:00Z"
  vi.setSystemTime(new Date("2027-01-11T03:00:00Z"))
  const rows = linkedEvidence(first, 3, at, "EASY").map(row => ({ ...row, durationMin: "40",
    fieldProvenance: { ...row.fieldProvenance, durationMin: { provenance: FIELD_PROVENANCE.explicit } } }))
  const record = (e: unknown) => localStorage.setItem(JOURNAL_STORAGE_KEY, JSON.stringify(e))
  record(rows.slice(1))
  expect(readCatalogCycleDraftSource(first)?.weekMinutes).toBeUndefined()
  record([...rows, { ...rows[0], id: "other" }])
  expect(readCatalogCycleDraftSource(first)?.weekMinutes).toBeUndefined()
  record(rows)
  const initial = readCatalogCycleDraftSource(first)!
  expect(initial.weekMinutes).toBe(120)
  for (const values of [["30.4", "38.8", "44.8"], ["44.8", "38.8", "30.4"]]) {
    record(rows.map((r, i) => ({ ...r, durationMin: values[i] })))
    expect(readCatalogCycleDraftSource(first)?.weekMinutes).toBe(114)
  }
  record(rows.map(r => ({ ...r, durationMin: "2400" })))
  expect(readCatalogCycleDraftSource(first)?.weekMinutes).toBeUndefined()
  record(rows.map((r, i) => i ? r : { ...r, durationMin: "35" }))
  const corrected = readCatalogCycleDraftSource(first)!
  expect(corrected.weekMinutes).toBe(115)
  expect(corrected.context).not.toEqual(initial.context)
  const next = draft({ trainingFocus: "BASE_INTENT", availableDayCount: 3, startDate: "2027-01-11" }, first)
  expect(next.cycleSummary?.weekMinutes).toBe(115)
  const proposal = fitWeeklyMinutes(next.generated, next.intake, next.cycleSummary!.weekMinutes!)
  expect(proposal).toBeTruthy()
  expect(weekLimit(proposal!.plan)).toBe(115)
  expect(longRunOptions(next.generated, next.intake).length).toBeGreaterThan(0)
  expect(longRunOptions(proposal!.plan, next.intake)).toEqual([])
  const saved = await save(next, proposal!.plan, first)
  expect(busiestWeek(saved.activePlan.sessions, 7)).toBeLessThanOrEqual(115 * 60)
})

it.each([9, 10] as const)("uses the busiest fully recorded seven days of a %s-day plan without inflating a week", async length => {
  const choices = { trainingFocus: "BASE_INTENT", availableDayCount: 5, requestedFrameLength: length } as const
  const first = await save(draft(choices))
  vi.setSystemTime(new Date("2027-01-" + (4 + length) + "T03:00:00Z"))
  const rows = linkedEvidence(first, 3, "2027-01-" + (3 + length) + "T12:00:00Z", "EASY")
    .map((r, i) => ({ ...r, durationMin: String(i === 0 ? 20 : 37),
      fieldProvenance: { ...r.fieldProvenance, durationMin: { provenance: FIELD_PROVENANCE.explicit } } }))
  const peaks = Array.from({ length: length - 6 }, (_, offset) => rows
    .filter(r => Number(r.date.slice(-2)) >= 4 + offset && Number(r.date.slice(-2)) <= 10 + offset)
    .reduce((sum, r) => sum + Number(r.durationMin), 0))
  const limit = Math.max(...peaks)
  expect(limit).toBeLessThan(rows.reduce((sum, r) => sum + Number(r.durationMin), 0))
  localStorage.setItem(JOURNAL_STORAGE_KEY, JSON.stringify(rows))
  const next = draft({ ...choices, startDate: todayISO() }, first)
  expect(next.cycleSummary?.weekMinutes).toEqual(limit)
  expect(weekLimit(next.generated)).toBeUndefined()
  localStorage.setItem(JOURNAL_STORAGE_KEY, JSON.stringify(rows.slice(1)))
  expect(readCatalogCycleDraftSource(first)?.weekMinutes).toBeUndefined()
})

it("only offers a real shorter run for repeated difficulty with the same easy workout, never on one report", async () => {
  const first = await save(draft({ trainingFocus: "BASE_INTENT", availableDayCount: 3 }))
  const at = "2027-01-10T12:00:00Z"
  vi.setSystemTime(new Date("2027-01-11T03:00:00Z"))
  const next = () => draft({ trainingFocus: "BASE_INTENT", availableDayCount: 3, startDate: "2027-01-11" }, first)
  const rows = linkedEvidence(first, 7, at, "EASY")
  localStorage.setItem(JOURNAL_STORAGE_KEY, JSON.stringify(rows.slice(0, 1)))
  expect(next().cycleSummary?.supportOffer).toBeUndefined()
  localStorage.setItem(JOURNAL_STORAGE_KEY, JSON.stringify(linkedEvidence(first, 3, at, "EASY")))
  const ordinary = next()
  expect(ordinary.cycleSummary?.supportOffer).toBeUndefined()
  localStorage.setItem(JOURNAL_STORAGE_KEY, JSON.stringify(rows))
  const hard = next()
  const offer = hard.cycleSummary?.supportOffer
  expect(offer?.count).toBe(3)
  expect(offer!.to).toBeLessThan(offer!.from)
  const proposal = applySupportChoice(hard.generated, hard.intake, offer!)!
  expect(proposal).toBeTruthy()
  expect(applySupportChoice(proposal, hard.intake, offer!)).toBeNull()
  const state = await save(hard, proposal, first)
  expect(state.activePlan.sessions.filter(s => s.day !== offer!.day))
    .toEqual(ordinary.generated.candidates[0].sessions.filter(s => s.day !== offer!.day))
  expect(runningShape(state.activePlan.sessions.find(s => s.day === offer!.day)!)?.seconds).toBe(offer!.to)
})
