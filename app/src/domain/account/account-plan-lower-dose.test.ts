import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { initializeCanonicalJournalFixture } from "../../test/canonical-journal-fixture"
import { saveSelectedPlanCandidate } from "../../screens/plan-beta/plan-selection"
import { journalPainSignal, planPainSignal } from "../archived-pain-answers"
import { isoShift } from "../dates"
import { JOURNAL_STORAGE_KEY } from "../journal-storage-keys"
import { savePlanBetaState } from "../plan-beta-store"
import { generatePlanFromDraft, selectPlanForActivation } from "../plan-beta-flow"
import { planBetaStateV3Schema, type PlanBetaStateV3 } from "../plan-beta-schema"
import { advancePeriodizationContext } from "../periodization-lineage"
import { prepareActivePlanEdit } from "../active-plan-edit"
import { activePlanEditDurationConsentRequired } from "../active-plan-edit-policy"
import { replaceCandidateCatalogWorkout } from "../catalog-plan-binding"
import { resolveCatalogCycleSuccessor } from "../catalog-cycle-successor"
import { derivePlanCycleResponse } from "../plan-cycle-response"
import { createPlannedSessionLogDraft } from "../planned-session-link"
import type { PostSessionEntry } from "../journal-schema"
import { accountPlanEntry, emptyAccountPlanDocument } from "./account-plan-document-schema"
import { accountLowerDoseSelection, accountRetainedLimit, joinAccountPlanCollection, projectLowerDoseJournal,
  splitAccountPlanCollection, validateAccountPlanCollectionUpdate, validateLowerDoseJournalFacts,
  validateReducedLimitJournalFacts } from "./account-plan-collection-schema"

// Lowering after two hard sessions is off in the product. Accounts can still hold
// plans that were lowered before, so these tests turn it on to build them.
vi.mock("../repeated-above-policy", () => ({ LOWER_AFTER_REPEATED_ABOVE: true }))

const started = new Date("2026-09-01T03:00:00.000Z")
const selected = new Date("2026-09-11T03:00:00.000Z")
const savedAt = "2026-09-10T03:00:00.000Z"
const explicit = { provenance: "EXPLICIT" } as const

function plan(ids = ["P-LT-C", "P-LT-B-480"]) {
  const draft = generatePlanFromDraft({
    eventGroup: "FIVE_K", eventDistanceM: 5000, competitionDivision: "OPEN",
    experienceBand: "EXPERIENCED", availableDayCount: 5, requestedFrameLength: 10,
    trainingFocus: "LT_INTENT", secondSessionMode: "SINGLE_SESSION_ONLY",
    trainingTimePreference: "MORNING", selectedDetailedTemplateRef: null,
  }, "NO_KNOWN_RISK")
  if (draft.kind !== "generated") throw Error(draft.kind)
  let generated = draft.generated
  const mains = generated.candidates[0].sessions.filter(s => s.role === "QUALITY")
  expect(mains).toHaveLength(2)
  for (const [index, session] of mains.entries()) {
    const replacement = replaceCandidateCatalogWorkout(generated, session, ids[index]!, {
      eventDistanceM: 5000, experience: "EXPERIENCED", availableSeconds: null,
      confirmedRequirements: [], fiveK: null, segmentPaces: [],
    }, true)
    if (!replacement) throw Error("Fixture binding failed")
    generated = replacement
  }
  const { gate: draftGate, intake } = draft
  function select(pair: typeof generated, at: Date) {
    const result = selectPlanForActivation(pair.candidates[0].candidateId, pair, draftGate,
      { ...intake, startDate: at.toISOString().slice(0, 10) }, undefined, at)
    if (result.kind !== "selected") throw Error(result.code)
    return planBetaStateV3Schema.parse(result.state)
  }
  const before = select(generated, started)
  const entries = observations(before, savedAt, "lt")
  const next = resolveCatalogCycleSuccessor({ predecessor: before, generated,
    response: derivePlanCycleResponse(entries, before), evaluatedAt: selected })
  expect(next.summary.reducedCount).toBe(2)
  const after = planBetaStateV3Schema.parse({ ...select(next.generated, selected),
    periodization: advancePeriodizationContext(before.periodization!, selected.toISOString()) })
  return { before, after, entries, restart: (at: Date) => select(generated, at) }
}

function observations(before: PlanBetaStateV3, savedAt: string, system: "lt" | "vo2") {
  return before.activePlan.sessions.filter(s => s.role === "QUALITY").map((s, i): PostSessionEntry => {
    const link = createPlannedSessionLogDraft(before, s, savedAt)!
    return {
      id: "synthetic-" + i, kind: "post-session", date: link.date, savedAt, syncState: "local",
      system, title: "synthetic title", memo: "synthetic memo", memoPurpose: "PRIVATE_SELF_ONLY",
      distanceKm: "", durationMin: "", avgPace: "",
      rpe: 9, activityOutcome: "COMPLETED", activitySlot: s.slot, painCheckStatus: "NO_SIGNAL_REPORTED",
      plannedSessionLink: link.link, fieldProvenance: { rpe: explicit, activityOutcome: explicit,
        activitySlot: explicit, painCheckStatus: explicit, plannedSessionLink: explicit },
    }
  })
}

function collection(current: PlanBetaStateV3 | null, archived?: PlanBetaStateV3) {
  const doc = emptyAccountPlanDocument()
  if (archived) doc.data.plans.push({ ...accountPlanEntry({ state: archived, evidence: null }, archived.generatedAt),
    archivedAt: new Date().toISOString() })
  if (current) {
    const entry = accountPlanEntry({ state: current, evidence: null }, current.generatedAt)
    doc.data.currentPlanId = entry.planId
    doc.data.plans.push(entry)
  }
  return splitAccountPlanCollection(doc)
}

beforeEach(async () => {
  localStorage.clear()
  sessionStorage.clear()
  await initializeCanonicalJournalFixture()
  vi.useFakeTimers({ toFake: ["Date"] })
  vi.setSystemTime(selected)
})
afterEach(() => { vi.useRealTimers() })

describe("account lower dose selection", () => {
  it("accepts the app's VO2 selection on the same calendar with both original sessions confirmed", async () => {
    async function select(startDate: string, predecessor?: PlanBetaStateV3) {
      vi.setSystemTime(new Date(startDate + "T03:00:00Z"))
      const result = generatePlanFromDraft({ startDate, eventGroup: "FIVE_K", eventDistanceM: 5000,
        competitionDivision: "OPEN", experienceBand: "DEVELOPING", availableDayCount: 4,
        requestedFrameLength: 7, trainingFocus: "VO2_INTENT", secondSessionMode: "SINGLE_SESSION_ONLY",
        trainingTimePreference: "EVENING", selectedDetailedTemplateRef: null,
        personalSchedule: { startDate, days: [1, 3, 4, 6].map(day => ({ date: isoShift(startDate, day - 1), slot: "PM", maxMinutes: 60 })) },
      }, "NO_KNOWN_RISK", undefined, undefined, undefined, predecessor)
      if (result.kind !== "generated") throw Error(result.code)
      if (predecessor) expect(result.cycleSummary?.reducedCount).toBe(2)
      const saved = await saveSelectedPlanCandidate({ candidateId: result.generated.candidates[0].candidateId, startDate },
        result.generated, result.gate, result.intake, result.athleteEvidence, () => true, predecessor, result.cycleDraft)
      if (saved.kind !== "saved") throw Error(saved.code)
      return planBetaStateV3Schema.parse(saved.state)
    }
    const first = await select("2027-01-04")
    const before = planBetaStateV3Schema.parse({ ...first, progress: first.activePlan.sessions
      .filter(s => s.role !== "REST").map(s => ({ sessionDay: s.day, sessionSlot: s.slot, state: "COMPLETED" })) })
    expect(savePlanBetaState(before).ok).toBe(true)
    vi.setSystemTime(new Date("2027-01-11T03:00:00Z"))
    const entries = observations(before, "2027-01-10T03:00:00.000Z", "vo2").map(entry => ({
      ...entry, planExecutionRelation: "AS_PLANNED", fieldProvenance: { ...entry.fieldProvenance,
        planExecutionRelation: { provenance: "DERIVED", derivationRuleId: "QUICK_PLAN_EXECUTION_RELATION_V2",
          derivedFrom: ["activityOutcome", "activitySlot", "plannedSessionLink"] } },
    }))
    localStorage.setItem(JOURNAL_STORAGE_KEY, JSON.stringify(entries))
    const after = await select("2027-01-11", before)
    expect(validateAccountPlanCollectionUpdate(collection(before), collection(after, before))).toBe(true)
    expect(accountLowerDoseSelection(before, after)).toEqual({ kind: "reduction", purposes: ["VO2_INTENT"] })
    const lostMain = { ...after, activePlan: { ...after.activePlan,
      sessions: after.activePlan.sessions.filter(s => s.day !== 6) } }
    expect(accountLowerDoseSelection(before, lostMain).kind).toBe("invalid")
    const facts = entries.map(entry => projectLowerDoseJournal({ version: 2, state: "FINALIZED", kind: "JOURNAL", entry })!)
    expect(validateLowerDoseJournalFacts(joinAccountPlanCollection(collection(before)), after, ["VO2_INTENT"], facts, new Date())).toBe(true)

    const at = new Date("2027-01-18T03:00:00Z")
    vi.setSystemTime(at)
    const baseDraft = generatePlanFromDraft({ ...after.intake, startDate: "2027-01-18", trainingFocus: "BASE_INTENT",
      personalSchedule: { startDate: "2027-01-18", days: [1, 3, 4, 6].map(day =>
        ({ date: isoShift("2027-01-18", day - 1), slot: "PM", maxMinutes: 60 })) } }, "NO_KNOWN_RISK")
    if (baseDraft.kind !== "generated") throw Error(baseDraft.code)
    const baseResult = selectPlanForActivation(baseDraft.generated.candidates[0].candidateId, baseDraft.generated,
      baseDraft.gate, baseDraft.intake, baseDraft.athleteEvidence, at)
    if (baseResult.kind !== "selected") throw Error(baseResult.code)
    const base = planBetaStateV3Schema.parse(baseResult.state)
    const above = observations(after, "2027-01-17T03:00:00.000Z", "vo2").map(entry =>
      projectLowerDoseJournal({ version: 2, state: "FINALIZED", kind: "JOURNAL", entry })!)
    for (const current of [base, null]) {
      const previous = joinAccountPlanCollection(collection(current, after))
      expect(accountRetainedLimit(previous, base)).toBeUndefined()
      const retained = accountRetainedLimit(previous, before)
      expect(retained?.source.generatedAt).toBe(after.generatedAt)
      expect(validateReducedLimitJournalFacts(previous, above, at, retained)).toBe(false)
      expect(validateReducedLimitJournalFacts(previous, above.slice(0, 1), at, retained)).toBe(true)
      const main = after.activePlan.sessions.find(s => s.role === "QUALITY")!
      const conflict = planBetaStateV3Schema.parse({ ...after, progress: [
        { sessionDay: main.day, sessionSlot: main.slot, state: "RESTED" },
      ] })
      const changed = joinAccountPlanCollection(collection(current, conflict))
      expect(validateReducedLimitJournalFacts(changed, above, at, accountRetainedLimit(changed, before))).toBe(false)
      const pain = planBetaStateV3Schema.parse({ ...after, progress: [
        { sessionDay: main.day, sessionSlot: main.slot, state: "PAIN_CHECKIN" },
      ] })
      const review = joinAccountPlanCollection(collection(current, pain))
      const cleared = (progress: typeof pain, items: typeof above, ...signals: string[]) => {
        const next = planBetaStateV3Schema.parse({ ...before, archivedPainAnswers: signals.map(signal => ({ signal,
          answer: "RECOVERED", answeredAt: "2027-01-18T02:00:00.000Z" })) })
        const document = joinAccountPlanCollection(collection(current, progress))
        return validateReducedLimitJournalFacts(document, items, at, accountRetainedLimit(document, next))
      }
      const mark = planPainSignal(pain, pain.progress[0]!), calm = above.slice(0, 1)
      expect(validateReducedLimitJournalFacts(review, calm, at, accountRetainedLimit(review, before))).toBe(false)
      expect(cleared(pain, calm, mark)).toBe(true)
      // The answer is about pain. Two hard results still need their own review.
      expect(cleared(pain, above, mark)).toBe(false)
      expect(cleared(pain, calm, mark + "0")).toBe(false)
      const sore = { entry: { ...calm[0]!.entry!, painCheckStatus: "SIGNAL_REPORTED" as const } }
      expect(cleared(after, [sore], mark)).toBe(false)
      expect(cleared(after, [sore], journalPainSignal(sore.entry))).toBe(true)
      expect(validateReducedLimitJournalFacts(review, above, at, accountRetainedLimit(review, before))).toBe(false)
    }
  }, 20000)

  it("blocks first selection even when the submitted history contains the claimed parent", () => {
    const { before, after } = plan()
    expect(validateAccountPlanCollectionUpdate(collection(null), collection(before))).toBe(true)
    expect(validateAccountPlanCollectionUpdate(collection(null), collection(after, before))).toBe(false)
  })

  it("binds each same-purpose MAIN to its own original, not another ordinal", () => {
    const { before, after } = plan()
    const swapped = plan(["P-LT-B-480", "P-LT-C"]).before
    expect(validateAccountPlanCollectionUpdate(collection(before), collection(after, before))).toBe(true)
    const forged = { ...after, periodization: advancePeriodizationContext(swapped.periodization!, after.generatedAt)! }
    expect(validateAccountPlanCollectionUpdate(collection(swapped), collection(forged, swapped))).toBe(false)
  })

  it("preserves saved lower originals, progress and archive-only transfers", () => {
    const { after } = plan()
    const s = after.activePlan.sessions.find(s => s.role === "QUALITY")!
    const progress = planBetaStateV3Schema.parse({ ...after, progress: [
      { sessionDay: s.day, sessionSlot: s.slot, state: "COMPLETED" },
    ] })
    expect(validateAccountPlanCollectionUpdate(collection(after), collection(progress))).toBe(true)
    expect(validateAccountPlanCollectionUpdate(collection(after), collection(null, after))).toBe(true)
    expect(validateAccountPlanCollectionUpdate(collection(null), collection(null, after))).toBe(true)
  })

  it("reuses the confirmed cycle evidence rule without carrying journal text", () => {
    const { before, after, entries } = plan()
    const source = joinAccountPlanCollection(collection(before))
    const dose = accountLowerDoseSelection(before, after)
    expect(dose).toEqual({ kind: "reduction", purposes: ["LT_INTENT"] })
    if (dose.kind !== "reduction") throw Error(dose.kind)
    const project = (entry: PostSessionEntry) => {
      const fact = projectLowerDoseJournal({ version: 2, state: "FINALIZED", kind: "JOURNAL", entry })
      if (!fact) throw Error("Invalid test observation")
      expect(JSON.stringify(fact)).not.toContain("synthetic memo")
      expect(JSON.stringify(fact)).not.toContain("synthetic title")
      return fact
    }
    const [a, b] = entries as [PostSessionEntry, PostSessionEntry]
    expect(project({ ...a, durationMin: " 012.50 " }).entry?.durationMin).toBe("12.5")
    expect(project({ ...a, durationMin: "12 private note" }).entry?.durationMin).toBe("")
    const check = (...items: PostSessionEntry[]) => validateLowerDoseJournalFacts(source, after, dose.purposes, items.map(project), selected)
    expect(check(a, b)).toBe(true)
    expect(validateLowerDoseJournalFacts(source, after, dose.purposes, [a, b].map(project), started)).toBe(false)
    expect(check(a, { ...b, savedAt: "2026-09-15T03:00:00.000Z" })).toBe(false)
    expect(check(a, { ...b, durationMin: "16", fieldProvenance: { ...b.fieldProvenance, durationMin: explicit } })).toBe(false)
    expect(check(a, { ...b, durationMin: "1", fieldProvenance: { ...b.fieldProvenance, durationMin: explicit } })).toBe(false)
    expect(check(a, { ...b, durationMin: "1" })).toBe(true)
    expect(check(a)).toBe(false)
    expect(check(a, a)).toBe(false)
    expect(check(a, { ...b, rpe: 4 })).toBe(false)
    expect(check(a, { ...b, painCheckStatus: "SIGNAL_REPORTED", painParts: { knee: 4 } })).toBe(false)
    expect(check(a, { ...b, painCheckStatus: "UNANSWERED" })).toBe(false)
    expect(check(a, { ...b, activityOutcome: "PARTIAL" })).toBe(false)
    expect(check(a, b, { ...b, id: "conflict" })).toBe(false)
    expect(check(a, { ...b, activitySlot: b.activitySlot === "AM" ? "PM" : "AM" })).toBe(false)
    expect(check(a, { ...b, fieldProvenance: { rpe: explicit } })).toBe(false)
    const pain = planBetaStateV3Schema.parse({ ...before, progress: [
      { sessionDay: a.plannedSessionLink!.sessionDay, sessionSlot: a.activitySlot, state: "PAIN_CHECKIN" },
    ] })
    expect(validateLowerDoseJournalFacts(joinAccountPlanCollection(collection(pain)), after,
      dose.purposes, entries.map(project), selected)).toBe(false)
  })

  it("checks the confirmed reduced frame for both a same-focus restart and a maintained recommendation", () => {
    const { before, after, entries, restart } = plan()
    const at = new Date("2026-09-21T03:00:00.000Z")
    vi.setSystemTime(at)
    const base = restart(at)
    const maintained = planBetaStateV3Schema.parse({ ...after, generatedAt: at.toISOString(),
      intake: { ...after.intake, startDate: "2026-09-21" },
      periodization: advancePeriodizationContext(after.periodization!, at.toISOString()) })
    expect(accountLowerDoseSelection(after, base).kind).toBe("limit-review")
    expect(accountLowerDoseSelection(after, maintained).kind).toBe("limit-review")
    expect(validateAccountPlanCollectionUpdate(collection(after), collection(base, after))).toBe(true)
    expect(accountLowerDoseSelection(before, base).kind).toBe("ordinary")
    const main = before.activePlan.sessions.find(s => s.role === "QUALITY")!
    const pain = planBetaStateV3Schema.parse({ ...before, progress: [
      { sessionDay: main.day, sessionSlot: main.slot, state: "PAIN_CHECKIN" },
    ] })
    expect(validateAccountPlanCollectionUpdate(collection(pain), collection(base, pain))).toBe(false)
    // A mark on the current plan is corrected there. An answer sent with the next plan cannot skip it.
    const answered = planBetaStateV3Schema.parse({ ...base, archivedPainAnswers: [{ signal: planPainSignal(pain, pain.progress[0]!),
      answer: "RECOVERED", answeredAt: at.toISOString() }] })
    expect(validateAccountPlanCollectionUpdate(collection(pain), collection(answered, pain))).toBe(false)
    expect(validateAccountPlanCollectionUpdate(collection(pain), collection(null, pain))).toBe(true)
    expect(accountLowerDoseSelection(after, undefined).kind).toBe("ordinary")
    expect(accountLowerDoseSelection(after, { ...base, intake: { ...base.intake, trainingFocus: "VO2_INTENT" } }).kind)
      .toBe("ordinary")

    const source = joinAccountPlanCollection(collection(after, before))
    const [a, b] = observations(after, "2026-09-20T03:00:00.000Z", "lt")
      .map(e => ({ ...e, id: "current-" + e.id })) as [PostSessionEntry, PostSessionEntry]
    const check = (now: Date, ...items: PostSessionEntry[]) => validateReducedLimitJournalFacts(source, items.map(entry => {
      const fact = projectLowerDoseJournal({ version: 2, state: "FINALIZED", kind: "JOURNAL", entry })
      if (!fact) throw Error("Invalid test observation")
      return fact
    }), now)
    expect(check(at, a, b)).toBe(false)
    expect(check(at, a, { ...b, durationMin: "1", fieldProvenance: { ...b.fieldProvenance, durationMin: explicit } })).toBe(true)
    expect(check(at, ...entries, a, b)).toBe(false)
    const easy = after.activePlan.sessions.find(s => s.role === "EASY")!
    const link = createPlannedSessionLogDraft(after, easy, a.savedAt)!
    const extra = { ...a, id: "easy", date: link.date, activitySlot: easy.slot, plannedSessionLink: link.link }
    expect(check(at, a, b, extra, extra)).toBe(false)
    expect(check(at, a, b, { ...extra, objectiveDataState: "REVIEW_REQUIRED" })).toBe(false)
    expect(check(at, a, extra)).toBe(true)
    expect(check(at, ...entries, a)).toBe(true)
    expect(check(at, a, { ...b, rpe: 6 })).toBe(true)
    expect(check(at, a, { ...b, rpe: 6, painCheckStatus: "SIGNAL_REPORTED", painParts: { knee: 4 } })).toBe(false)
    expect(check(at, a, { ...b, activityOutcome: "PARTIAL" })).toBe(true)
    expect(check(at, a, { ...b, fieldProvenance: { rpe: explicit } })).toBe(true)
    expect(check(at, a, { ...a, id: "other-copy" })).toBe(true)
    expect(check(at)).toBe(true)
    expect(check(selected, a, b)).toBe(true)
  })

  it("does not require a new reduction for an already reduced dose or let a new frame rewrite original progress", () => {
    const { before, after } = plan()
    const later = planBetaStateV3Schema.parse({ ...after,
      periodization: advancePeriodizationContext(after.periodization!, selected.toISOString()) })
    expect(accountLowerDoseSelection(after, later).kind).toBe("limit-review")
    expect(validateAccountPlanCollectionUpdate(collection(after), collection(later, after))).toBe(true)
    const s = before.activePlan.sessions.find(s => s.role === "QUALITY")!
    const changed = planBetaStateV3Schema.parse({ ...before, progress: [
      { sessionDay: s.day, sessionSlot: s.slot, state: "COMPLETED" },
    ] })
    expect(validateAccountPlanCollectionUpdate(collection(changed), collection(after, before))).toBe(false)
    expect(validateAccountPlanCollectionUpdate(collection(changed), collection(after, changed))).toBe(true)
    expect(validateAccountPlanCollectionUpdate(collection(before),
      collection({ ...after, periodization: before.periodization }, before))).toBe(false)
  })

  it("allows restoring a parent while keeping the other reduced MAIN but not introducing a lower dose as a manual swap", () => {
    const { before, after } = plan()
    function edit(state: PlanBetaStateV3, other: PlanBetaStateV3) {
      vi.setSystemTime(new Date(state.generatedAt))
      const source = state.activePlan.sessions.find(s => s.role === "QUALITY")!
      const replacement = other.activePlan.sessions.find(s => s.day === source.day && s.slot === source.slot)!
      const result = prepareActivePlanEdit({ state, source: { day: source.day, slot: source.slot }, replacement,
        action: "CATALOG", today: state.intake.startDate!, now: state.generatedAt, timeZone: "UTC",
        entries: [], journalGuard: [], noFixedFutureCommitments: true, unstartedConfirmed: true,
        acceptedLongerDuration: activePlanEditDurationConsentRequired(source, replacement) })
      if (result.kind !== "ready") throw Error(result.reasonCode)
      if (state === after) expect(accountLowerDoseSelection(state, result.proposal.after).kind).toBe("ordinary")
      return validateAccountPlanCollectionUpdate(collection(state), collection(result.proposal.after, state))
    }
    expect(edit(after, before)).toBe(true)
    expect(edit(before, after)).toBe(false)
  })
})
