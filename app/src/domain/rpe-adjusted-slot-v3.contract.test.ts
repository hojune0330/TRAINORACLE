import { afterEach, beforeAll, beforeEach, expect, it, onTestFinished, vi } from "vitest"
import { webcrypto } from "node:crypto"
import { initializeCanonicalJournalFixture } from "../test/canonical-journal-fixture"
import { createAdjustmentDraftV3, applyAdjustmentDraftV3 } from "@impl/prescription/prescription-adjustment-v3"
import { sequenceV3ContentIdentity } from "@impl/prescription/sequence-v3-comparison"
import { generatePlanFromDraft, selectPlanForActivation, generateMultiAdjustedNextFrameV3FromDraft } from "./plan-beta-flow"
import * as planBetaFlow from "./plan-beta-flow"
import { prepareMultiAdjustedNextFrameV3 } from "./adjusted-plan-continuity"
import { draftFor, RUNTIME_CASES, TODAY } from "./prescription-quality-matrix.test-fixtures"
import { activeLocalAccount, setActiveLocalAccount } from "./account/local-journal-ownership"
import { markAccountJournalFullListConfirmed, resetAccountJournalProjection, setAccountJournalProjectionStatus } from "./account/account-journal-projection"
import { rememberStorageConsentRevision } from "./account/storage-consent-revision"
import * as accountPlans from "./account/account-plan-service"
import { createAccountPlanCollectionService } from "./account/account-plan-collection-service"
import { COLLECTION_OWNER, collectionMemoryBuffers, collectionServer } from "./account/account-plan-collection.test-support"
import { accountPlanEntry, emptyAccountPlanDocument } from "./account/account-plan-document-schema"
import { CURRENT_ACCOUNT_LEGAL_VERSION } from "./account/config"
import { unanchoredAdjustmentFixtureV3 } from "./unanchored-adjustment-v3.test-fixtures"
import { prepareUnanchoredAdjustmentOfferV3 } from "./unanchored-adjustment-offer-v3"
import { createAdjustedMethodSnapshotV3 } from "./adjusted-method-snapshot-v3"
import { resolveQualityCandidateScope } from "./adjusted-plan-candidate"
import { prepareRpeAdjustedSlotV3, rpeSourceBindingScopeV3, type RpeAdjustedSlotInputV3 } from "./rpe-adjusted-slot-v3"
import { prepareMultiAdjustedPlanCandidateV3 } from "./adjusted-plan-multi-candidate-v3"
import { multiAdjustedPlanReviewScopeV3, checkMultiAdjustedPlanReviewV3 } from "./adjusted-plan-multi-review-v3"
import { selectMultiAdjustedPlanV3, readSelectedMultiAdjustedPlanV3, selectMultiAdjustedPlanSuccessorV3 } from "./selected-multi-adjusted-plan-v3"
import { canonicalJsonFingerprint } from "@impl/plan-generator/candidate-identity"
import { saveSelectedMultiAdjustedPlanV6, readStoredMultiAdjustedPlanV6, encodeStoredMultiAdjustedPlanV6 } from "./adjusted-plan-storage-v6"
import { activePlanBetaStorageKey, savePlanBetaState, readPlanBetaStateFromStorage } from "./plan-beta-store"
import { saveMultiAdjustedPlanProgressV3 } from "./adjusted-plan-progress"
import type { PlanMutationLockManager } from "./plan-mutation-lock"
import { retainMultiAdjustedOriginalPlanV3, readMultiAdjustedOriginalPlansV3 } from "./multi-adjusted-plan-archive-v3"
import { createPlannedSessionLogDraft } from "./planned-session-link"
import { readJournalOriginalPlan } from "./journal-original-plan"
import { saveEntry, loadEntries } from "./journal-store"
import { MEMO_PURPOSE, type PostSessionEntry } from "./journal-schema"
import React from "react"
import { render, screen, cleanup, act, fireEvent, within, waitFor } from "@testing-library/react"
import { AdjustedPrescriptionV3 } from "../screens/plan-beta/AdjustedPrescriptionV3"
import { PlanBeta } from "../screens/PlanBeta"
import * as mutationLocks from "./plan-mutation-lock"
import { exportMultiAdjustedPlanBackupV3, readMultiAdjustedPlanBackupV3, importMultiAdjustedPlanHistoryV3 } from "./multi-adjusted-plan-backup-v3"
import { AdjustedPlanImport } from "../screens/plan-beta/AdjustedPlanImport"
import { saveSelectedMultiAdjustedSuccessorV3 } from "./multi-adjusted-plan-successor-v3"
import * as multiPlanSuccessor from "./multi-adjusted-plan-successor-v3"
import { MultiAdjustedPlanApplyReviewV3 } from "../screens/plan-beta/MultiAdjustedPlanApplyReviewV3"
import { MultiAdjustedPlanEditFlowV3 } from "../screens/plan-beta/MultiAdjustedPlanEditFlowV3"
import { stageMultiAdjustmentV3 } from "./stage-multi-adjustment-v3"
import { matchingMultiAdjustmentEntryV3 } from "../screens/plan-beta/multi-adjustment-entry-v3"
import { backupMultiPlanSnapshotV3, loadLatestMultiPlanSnapshotV3, restoreMultiPlanServerHistoryV3 } from "./account/multi-plan-cloud-backup-v3"
import { restoreMultiPlanAsCurrentV3 } from "./multi-plan-active-restore-v3"
import { readCurrentMultiRestoreReviewV3 } from "./multi-plan-restore-review-v3"
import { createReviewedMultiAdjustmentProviderV3 } from "../screens/plan-beta/reviewed-multi-adjustment-provider-v3"
import { assembleReviewedMultiMaterialsV3 } from "./assemble-reviewed-multi-materials-v3"
import { createAssembledMultiPlanRuntimeV3, createCatalogMultiPlanRuntimeV3, type ReviewedMultiRuntimeCatalogV3 } from "../screens/plan-beta/assembled-multi-plan-runtime-v3"
import { readMultiPlanMethodHistoryV3 } from "./multi-plan-method-history-v3"
import { MultiPlanEvidenceContext } from "../components/MultiPlanEvidenceContext"
import { JournalOriginalPlan } from "../screens/journal/JournalOriginalPlan"
import App from "../App"
import { isoShift } from "./dates"
import { calendarDayLabel } from "../components/MonthCalendar"
import { hasPendingBrowserBackLayer } from "../navigation/browserNavigation"

const dialogShow = Object.getOwnPropertyDescriptor(HTMLDialogElement.prototype, "showModal")
const dialogClose = Object.getOwnPropertyDescriptor(HTMLDialogElement.prototype, "close")
// The integration fixture replays crypto-backed source and successor validation.
vi.setConfig({ testTimeout: 20000, hookTimeout: 30000 })
beforeEach(async () => {
  localStorage.clear(); sessionStorage.clear(); setActiveLocalAccount(null); vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(TODAY)
  await initializeCanonicalJournalFixture()
  Object.defineProperty(HTMLDialogElement.prototype, "showModal", { configurable: true, value() { this.setAttribute("open", "") } })
  Object.defineProperty(HTMLDialogElement.prototype, "close", { configurable: true, value() { this.removeAttribute("open") } })
})
afterEach(async () => {
  // Task-flow disposal queues native Back. Keep its timers live and finish the
  // owned POP before a later fixture opens a reader above that history entry.
  vi.useRealTimers()
  cleanup()
  await act(async () => { await Promise.resolve() })
  await waitFor(() => expect(hasPendingBrowserBackLayer()).toBe(false))
  vi.restoreAllMocks()
  for (const [key, descriptor] of [["showModal", dialogShow], ["close", dialogClose]] as const) {
    if (descriptor) Object.defineProperty(HTMLDialogElement.prototype, key, descriptor)
    else Reflect.deleteProperty(HTMLDialogElement.prototype, key)
  }
})
function buildFixture(supplied?: Extract<ReturnType<typeof generatePlanFromDraft>, { kind: "generated" }>, at = TODAY, startDate = "2026-09-08", includeSets = false) {
  const intake = { ...draftFor(RUNTIME_CASES[3]), selectedDetailedTemplateRef: null }
  const generated = supplied ?? generatePlanFromDraft(intake, "NO_KNOWN_RISK", {})
  if (generated.kind !== "generated") throw Error("No generated candidate")
  const candidate = generated.generated.candidates[0], source = unanchoredAdjustmentFixtureV3(false, at.getTime(), includeSets)
  const offer = prepareUnanchoredAdjustmentOfferV3(source)
  if (offer.kind !== "available") throw Error(offer.code)
  const draft = createAdjustmentDraftV3({ authority: offer.authority, current: offer.current, policy: offer.policy,
    target: offer.targets[0]!, contextKey: offer.contextKey, nowMs: source.nowMs })
  if (draft.kind !== "draft") throw Error(draft.code)
  const applied = applyAdjustmentDraftV3({ authority: offer.authority, current: offer.current, draft: draft.draft,
    contextKey: offer.contextKey, nowMs: source.nowMs, action: "USER_EXPLICIT" })
  if (applied.kind !== "applied") throw Error(applied.code)
  const explanation = { configuration: applied.prescription.configuration, resolutionContextKey: offer.contextKey,
    version: "1", reviewRef: "TEST_NOT_APPROVAL", purpose: "test", energySupply: "test", workRationale: "test",
    recoveryRationale: "test", cycleRole: "test", expectedAdaptation: "test", limitations: "test", observation: "test",
    evidenceRefs: ["TEST"], sequenceContentIdentity: sequenceV3ContentIdentity(applied.prescription.sequence), nodeIds: ["work"] }
  const inputs: RpeAdjustedSlotInputV3[] = candidate.sessions.filter(s => s.role === "QUALITY").map(session => {
    const address = { day: session.day, slot: session.slot }
    const scope = resolveQualityCandidateScope(candidate, address, startDate)!
    const snapshot = createAdjustedMethodSnapshotV3({ authority: offer.authority, current: offer.current, receipt: applied.receipt,
      contextKey: offer.contextKey, nowMs: source.nowMs, scope, explanation })
    if (snapshot.kind !== "prepared") throw Error(snapshot.code)
    return { candidate, address, startDate, source, explanation, rawSnapshot: JSON.stringify(snapshot.snapshot), experienceBand: intake.experienceBand }
  })
  const scopes = inputs.map(input => {
    const result = rpeSourceBindingScopeV3(input)
    if (result.kind !== "scope") throw Error(result.code)
    return result.scopeFingerprint
  })
  const bindings = [...new Set(scopes)].map((scopeFingerprint, i) => ({ bindingId: `TEST-${i}`, version: "1",
    scopeFingerprint, reviewRef: "TEST_NOT_APPROVAL", validFromMs: source.nowMs - 50, expiresAtMs: source.nowMs + 50, revokedAtMs: null }))
  return { inputs, bindings, generated }
}

// Only fixed, empty-history JSON preparation is shared. Runtime reads, locks,
// selection, authority checks and writes always execute against case-local data.
function freezeJson<T>(value: T): T {
  if (value !== null && typeof value === "object") {
    for (const child of Object.values(value)) freezeJson(child)
    Object.freeze(value)
  }
  return value
}
let defaultFixture: ReturnType<typeof buildFixture>
let defaultStorageMaterials: ReturnType<typeof buildStorageMaterials>
function fixedEmptyHistory(supplied: unknown, at: Date, startDate: string, includeSets: boolean) {
  return supplied === undefined && at.getTime() === TODAY.getTime() && new Date().getTime() === TODAY.getTime()
    && startDate === "2026-09-08" && !includeSets
    && localStorage.getItem(activePlanBetaStorageKey()) === null && loadEntries().length === 0
}
function fixture(supplied?: Parameters<typeof buildFixture>[0], at = TODAY, startDate = "2026-09-08", includeSets = false) {
  return defaultFixture && fixedEmptyHistory(supplied, at, startDate, includeSets)
    ? structuredClone(defaultFixture) : buildFixture(supplied, at, startDate, includeSets)
}

it("connects every real generated RPE MAIN to independently scoped detailed content without any athlete record", () => {
  const { inputs, bindings } = fixture()
  expect(inputs.length).toBeGreaterThanOrEqual(2)
  const result = prepareMultiAdjustedPlanCandidateV3(inputs, bindings)
  if (result.kind !== "prepared") throw Error(result.code)
  expect(result.candidate.changedSlots).toHaveLength(inputs.length)
  expect(result.candidate.sessions.filter(s => s.prescription.kind === "ADJUSTED_METHOD_V3")).toHaveLength(inputs.length)
  expect(prepareMultiAdjustedPlanCandidateV3([...inputs].reverse(), bindings)).toEqual(result)
  for (const session of result.candidate.sessions) {
    if (session.prescription.kind !== "ADJUSTED_METHOD_V3") continue
    expect(session.prescription.projection).toMatchObject({ recordBasis: "NOT_USED", segmentTargets: [],
      originalPrescription: { kind: "RPE_TIME_RANGE" }, structuralTotals: { main: { workSeconds: 120, recoverySeconds: 120 } } })
  }
  expect(result.candidate.selectionAuthority).toBe("NONE")
})

function buildStorageMaterials(f = fixture(), at = TODAY) {
  const { inputs, bindings, generated } = f
  const scope = multiAdjustedPlanReviewScopeV3(inputs, inputs[0]!.experienceBand, bindings)
  if (scope.kind !== "scope") throw Error(scope.code)
  const policy = { scopeVersion: "MULTI_STRUCTURAL_V3" as const, policyId: "TEST", version: "1", scopeFingerprint: scope.scopeFingerprint,
    configurationReviewRef: "TEST-C", exposureReviewRef: "TEST-E", interactionReviewRef: "TEST-I", safetyReviewRef: "TEST-S",
    validFromMs: at.getTime() - 50, expiresAtMs: at.getTime() + 50, revokedAtMs: null }
  const request = { action: "USER_EXPLICIT" as const, preparations: inputs, generated: generated.generated, gate: generated.gate,
    intake: generated.intake, athleteEvidence: generated.athleteEvidence, currentCheck: "NO_KNOWN_RISK" as const,
    expectedCandidateFingerprint: scope.candidate.contentFingerprint }
  const retained = [{ slots: inputs.map(i => ({ address: i.address, authority: i.source.authority, explanation: i.explanation })),
    rpeBindings: bindings, policies: [policy] }]
  return { request, review: { preparations: inputs, rpeBindings: bindings, policies: [policy], retained } }
}
function withStorageControls(materials: ReturnType<typeof buildStorageMaterials>) {
  const locks: PlanMutationLockManager = { request: async (_n, _o, callback) => callback({}) }
  return { request: materials.request, locks, isCurrentDraft: () => true,
    readReview: () => ({ ...materials.review, policies: [...materials.review.policies] }) }
}
function storageFixture(supplied?: Parameters<typeof buildFixture>[0], at = TODAY, startDate = "2026-09-08", includeSets = false) {
  const materials = defaultStorageMaterials && fixedEmptyHistory(supplied, at, startDate, includeSets)
    ? structuredClone(defaultStorageMaterials) : buildStorageMaterials(fixture(supplied, at, startDate, includeSets), at)
  return withStorageControls(materials)
}

it("clones fixed RPE fixture materials without sharing mutable plans, source scopes or reviews", () => {
  const first = storageFixture(), second = storageFixture()
  expect(first.request).toEqual(second.request)
  expect(first.readReview()).toEqual(second.readReview())
  expect(first.request).not.toBe(second.request)
  expect(first.readReview).not.toBe(second.readReview)
  expect(first.locks).not.toBe(second.locks)
  const readA = first.readReview(), readB = first.readReview()
  expect(readA).not.toBe(readB)
  expect(readA.policies).not.toBe(readB.policies)
  expect(readA.policies[0]).toBe(readB.policies[0])
  readA.policies.pop()
  expect(first.readReview().policies).toHaveLength(1)
  expect(first.request.preparations).toBe(first.readReview().preparations)
  expect(first.request.preparations[0]!.candidate).toBe(first.request.generated.candidates[0])
  expect(first.request.preparations[0]!.candidate).not.toBe(second.request.preparations[0]!.candidate)
  expect(first.readReview().retained[0]!.rpeBindings).toBe(first.readReview().rpeBindings)
  Reflect.set(first.request.preparations[0]!.candidate, "candidateId", "CASE-LOCAL-MUTATION")
  Reflect.set(first.readReview().policies[0]!, "revokedAtMs", TODAY.getTime())
  first.readReview().retained.pop()
  const third = storageFixture()
  expect(third.request).toEqual(second.request)
  expect(third.readReview()).toEqual(second.readReview())
  expect(localStorage.getItem(activePlanBetaStorageKey())).toBeNull()
})

it("reuses structural review scope across start dates while retaining distinct session snapshots", () => {
  const first = storageFixture(undefined, TODAY, "2026-09-08")
  const later = storageFixture(undefined, TODAY, "2026-09-09")
  const a = first.readReview(), b = later.readReview()
  expect(a.rpeBindings.map(x => x.scopeFingerprint)).toEqual(b.rpeBindings.map(x => x.scopeFingerprint))
  expect(a.policies.map(x => x.scopeFingerprint)).toEqual(b.policies.map(x => x.scopeFingerprint))
  expect(a.preparations[0]!.rawSnapshot).not.toBe(b.preparations[0]!.rawSnapshot)
  expect(checkMultiAdjustedPlanReviewV3(b.preparations, later.request.intake.experienceBand, a.rpeBindings, a.policies).kind).toBe("reviewed_scope")
})

it("assembles current date snapshots and exact explanations from independent reviewed sources", () => {
  const f = storageFixture(), review = f.readReview()
  const input = { candidate: review.preparations[0]!.candidate, startDate: "2026-09-09",
    experienceBand: f.request.intake.experienceBand, changes: [], rpeBindings: review.rpeBindings, policies: review.policies, retained: review.retained,
    slots: review.preparations.map(p => ({ address: p.address, source: p.source, experienceBand: p.experienceBand,
      initialReceipt: JSON.parse(p.rawSnapshot).receipt, explanations: [p.explanation] })) }
  const original = JSON.stringify(input)
  const result = assembleReviewedMultiMaterialsV3(input, TODAY)
  if (result.kind !== "prepared") throw Error(result.code)
  expect(result.review.preparations).toHaveLength(review.preparations.length)
  expect(result.review.preparations[0]!.startDate).toBe("2026-09-09")
  expect(result.review.preparations[0]!.rawSnapshot).not.toBe(review.preparations[0]!.rawSnapshot)
  expect(result.review.retained).toEqual(review.retained)
  expect(JSON.stringify(input)).toBe(original)
  expect(localStorage.getItem(activePlanBetaStorageKey())).toBeNull()
  expect(assembleReviewedMultiMaterialsV3({ ...input, policies: [] }, TODAY)).toMatchObject({ kind: "unavailable" })
  expect(assembleReviewedMultiMaterialsV3({ ...input, slots: [...input.slots, input.slots[0]!] }, TODAY))
    .toMatchObject({ kind: "unavailable", code: "INVALID_MULTI_MATERIAL_ADDRESS" })
  expect(assembleReviewedMultiMaterialsV3({ ...input, changes: [{ address: { day: 999, slot: "AM" }, receipt: input.slots[0]!.initialReceipt }] }, TODAY))
    .toMatchObject({ kind: "unavailable", code: "INVALID_MULTI_MATERIAL_ADDRESS" })
  expect(assembleReviewedMultiMaterialsV3({ ...input, slots: input.slots.map(s => ({ ...s, explanations: [] })) }, TODAY))
    .toMatchObject({ kind: "unavailable", code: "EXACT_CONFIGURATION_EXPLANATION_REQUIRED" })
  expect(assembleReviewedMultiMaterialsV3({ ...input, slots: input.slots.map(s => ({ ...s, explanations: [s.explanations[0]!, s.explanations[0]!] })) }, TODAY))
    .toMatchObject({ kind: "unavailable", code: "EXACT_CONFIGURATION_EXPLANATION_REQUIRED" })
})

it.each(["COMPLETED", "RESTED", "SKIPPED", "PAIN_CHECKIN"] as const)("reads owned method history without equating pain or missing with nonperformance: %s", async outcome => {
  const f = storageFixture(), saved = await saveSelectedMultiAdjustedPlanV6(f)
  if (saved.kind !== "saved") throw Error(saved.code)
  const first = saved.state.selection.activePlan.sessions.find(s => s.prescription.kind === "ADJUSTED_METHOD_V3")!
  const encoded = encodeStoredMultiAdjustedPlanV6(saved.state.selection,
    [{ sessionDay: first.day, sessionSlot: first.slot, state: outcome }], TODAY.toISOString(), f.readReview().retained, TODAY)
  if (encoded.kind !== "encoded") throw Error("Encoding failed")
  localStorage.setItem(activePlanBetaStorageKey(), encoded.raw)
  const archived = await retainMultiAdjustedOriginalPlanV3(encoded.state.contentFingerprint, { retained: f.readReview().retained, locks: f.locks })
  expect(archived.kind).not.toBe("rejected")
  const originals = readMultiAdjustedOriginalPlansV3(f.readReview().retained)
  if (originals.kind !== "loaded") throw Error("Archive unavailable")
  expect(originals.entries).toHaveLength(1)
  const result = readMultiPlanMethodHistoryV3(f.request.intake.eventDistanceM, f.readReview().retained)
  if (result.kind !== "read") throw Error("History unavailable")
  expect(result.history).toHaveLength(f.request.preparations.length)
  expect(result.history[0]!.performed.status).toBe(outcome === "COMPLETED" ? "PERFORMED" : outcome === "PAIN_CHECKIN" ? "MISSING" : "NOT_PERFORMED")
  expect(result.history.slice(1).every(h => h.performed.status === "MISSING")).toBe(true)
  expect(readMultiPlanMethodHistoryV3(42195, f.readReview().retained)).toMatchObject({ kind: "read", history: [] })
  setActiveLocalAccount("different-account")
  expect(readMultiPlanMethodHistoryV3(f.request.intake.eventDistanceM, f.readReview().retained)).toMatchObject({ kind: "read", history: [] })
})

it("routes only the exact generated candidate and every matching MAIN into the multi editor", () => {
  const input = storageFixture()
  const entry = { seed: input.request, readReview: input.readReview, locks: input.locks, readReviewForEdits: input.readReview }
  const context = { generated: input.request.generated, gate: input.request.gate, intake: input.request.intake,
    athleteEvidence: input.request.athleteEvidence, currentCheck: input.request.currentCheck,
    candidateId: input.request.preparations[0]!.candidate.candidateId, startDate: "2026-09-08" }
  const match = (value = entry, requested = context) => matchingMultiAdjustmentEntryV3(() => value, requested)
  expect(match()).toBe(entry)
  expect(match(entry, { ...context, candidateId: "UNKNOWN" })).toBeNull()
  expect(match(entry, { ...context, startDate: "2026-09-09" })).toBeNull()
  expect(match({ ...entry, seed: { ...entry.seed, preparations: [] } })).toBeNull()
  expect(match({ ...entry, seed: { ...entry.seed, preparations: entry.seed.preparations.map((p, i) =>
    i === 1 ? { ...p, startDate: "2026-09-09" } : p) } })).toBeNull()
  const altered = { ...entry.seed, preparations: entry.seed.preparations.map((p, i) =>
    i === 1 ? { ...p, candidate: { ...p.candidate, candidateId: "OTHER" } } : p) }
  expect(match({ ...entry, seed: altered })).toBeNull()
  expect(matchingMultiAdjustmentEntryV3(() => { throw Error("UNAVAILABLE") }, context)).toBeNull()
  expect(matchingMultiAdjustmentEntryV3(undefined, context)).toBeNull()
  expect(localStorage.getItem(activePlanBetaStorageKey())).toBeNull()
})

it("builds a current editor entry from reviewed materials and stops after revocation or account change", () => {
  const input = storageFixture()
  const context = { generated: input.request.generated, gate: input.request.gate, intake: input.request.intake,
    athleteEvidence: input.request.athleteEvidence, currentCheck: input.request.currentCheck,
    candidateId: input.request.preparations[0]!.candidate.candidateId, startDate: "2026-09-08" }
  let available = true
  const readMaterials = vi.fn((_context, _changes, at: Date) => available ? { ...input.readReview(),
    preparations: input.readReview().preparations.map(p => ({ ...p, source: { ...p.source, nowMs: at.getTime() } })) } : null)
  const resolver = createReviewedMultiAdjustmentProviderV3({ readMaterials, locks: input.locks, now: () => TODAY })
  const entry = matchingMultiAdjustmentEntryV3(resolver, context)
  expect(entry).not.toBeNull()
  expect(entry!.seed).toEqual(input.request)
  expect(entry!.readReview().rpeBindings).toEqual(input.readReview().rpeBindings)
  expect(entry!.readReviewForEdits(entry!.seed, []).policies).toEqual(input.readReview().policies)
  expect(localStorage.getItem(activePlanBetaStorageKey())).toBeNull()
  available = false
  expect(() => entry!.readReview()).toThrow("CURRENT_MULTI_MATERIALS_UNAVAILABLE")
  expect(resolver(context)).toBeNull()
  available = true
  setActiveLocalAccount("another-owner")
  expect(() => entry!.readReview()).toThrow("STALE_MULTI_PROVIDER")
})

it("selects a uniquely reviewed source catalog and preserves history after current withdrawal", async () => {
  const f = storageFixture(), reviewed = f.readReview()
  const sources = { rpeBindings: reviewed.rpeBindings, policies: reviewed.policies,
    slots: reviewed.preparations.map(p => ({ address: p.address, source: p.source, experienceBand: p.experienceBand,
      initialReceipt: JSON.parse(p.rawSnapshot).receipt, explanations: [p.explanation] })) }
  let current: ReviewedMultiRuntimeCatalogV3["current"] = [sources]
  const runtime = createCatalogMultiPlanRuntimeV3({ now: () => TODAY,
    readCatalog: () => ({ current, retained: reviewed.retained }) })
  const context = { generated: f.request.generated, gate: f.request.gate, intake: f.request.intake,
    athleteEvidence: f.request.athleteEvidence, currentCheck: f.request.currentCheck,
    candidateId: f.request.preparations[0]!.candidate.candidateId, startDate: f.request.preparations[0]!.startDate }
  const entry = runtime.multiAdjustmentResolverV3!(context)
  expect(entry).not.toBeNull()
  const saved = await saveSelectedMultiAdjustedPlanV6({ request: entry!.seed,
    readReview: entry!.readReview, isCurrentDraft: () => true, locks: f.locks })
  expect(saved.kind).toBe("saved")
  current = []
  expect(runtime.multiAdjustmentResolverV3!(context)).toBeNull()
  expect(() => entry!.readReview()).toThrow()
  expect(readPlanBetaStateFromStorage([], [], runtime.readMultiAdjustedEvidenceV3!()).kind).toBe("multi_adjusted_v3_loaded")
})

it("selects only the valid independently reviewed source from a mixed catalog without writing a plan", () => {
  const f = storageFixture(), reviewed = f.readReview()
  const sources = { rpeBindings: reviewed.rpeBindings, policies: reviewed.policies,
    slots: reviewed.preparations.map(p => ({ address: p.address, source: p.source, experienceBand: p.experienceBand,
      initialReceipt: JSON.parse(p.rawSnapshot).receipt, explanations: [p.explanation] })) }
  const runtime = createCatalogMultiPlanRuntimeV3({ now: () => TODAY,
    readCatalog: () => ({ current: [{ ...sources, policies: [] }, sources], retained: reviewed.retained }) })
  const context = { generated: f.request.generated, gate: f.request.gate, intake: f.request.intake,
    athleteEvidence: f.request.athleteEvidence, currentCheck: f.request.currentCheck,
    candidateId: f.request.preparations[0]!.candidate.candidateId, startDate: f.request.preparations[0]!.startDate }
  const writes = vi.spyOn(Storage.prototype, "setItem")
  const entry = runtime.multiAdjustmentResolverV3!(context)
  expect(entry).not.toBeNull()
  expect(entry!.seed).toEqual(f.request)
  const selectedReview = entry!.readReview()
  expect(selectedReview.policies).toEqual(reviewed.policies)
  expect(selectedReview.rpeBindings).toEqual(reviewed.rpeBindings)
  expect(writes.mock.calls.every(([key]) => key === "__to_probe__")).toBe(true)
  expect(localStorage.getItem(activePlanBetaStorageKey())).toBeNull()
})

it("rejects ambiguous independently reviewed source catalogs without writing a plan", () => {
  const f = storageFixture(), reviewed = f.readReview()
  const sources = { rpeBindings: reviewed.rpeBindings, policies: reviewed.policies,
    slots: reviewed.preparations.map(p => ({ address: p.address, source: p.source, experienceBand: p.experienceBand,
      initialReceipt: JSON.parse(p.rawSnapshot).receipt, explanations: [p.explanation] })) }
  const runtime = createCatalogMultiPlanRuntimeV3({ now: () => TODAY,
    readCatalog: () => ({ current: [sources, sources], retained: reviewed.retained }) })
  const context = { generated: f.request.generated, gate: f.request.gate, intake: f.request.intake,
    athleteEvidence: f.request.athleteEvidence, currentCheck: f.request.currentCheck,
    candidateId: f.request.preparations[0]!.candidate.candidateId, startDate: f.request.preparations[0]!.startDate }
  const writes = vi.spyOn(Storage.prototype, "setItem")
  expect(runtime.multiAdjustmentResolverV3!(context)).toBeNull()
  expect(writes.mock.calls.every(([key]) => key === "__to_probe__")).toBe(true)
  expect(localStorage.getItem(activePlanBetaStorageKey())).toBeNull()
})

it("opens a saved multi-plan through real application navigation with independent retained evidence", async () => {
  vi.useRealTimers()
  vi.useFakeTimers({ toFake: ["Date"] })
  vi.setSystemTime(TODAY)
  const f = storageFixture(), reviewed = f.readReview()
  const saved = await saveSelectedMultiAdjustedPlanV6(f)
  if (saved.kind !== "saved") throw Error(saved.code)
  const before = localStorage.getItem(activePlanBetaStorageKey())
  await act(async () => {
    render(React.createElement<NonNullable<Parameters<typeof App>[0]>>(App, { multiPlanRuntime: {
      readMultiAdjustedEvidenceV3: () => reviewed.retained,
    } }))
  })
  await act(async () => { fireEvent.click(screen.getByRole("button", { name: "훈련" })) })
  expect(await screen.findByRole("heading", { name: "내 훈련 일정" }, { timeout: 5000 })).toBeTruthy()
  expect(localStorage.getItem(activePlanBetaStorageKey())).toBe(before)
  expect(readPlanBetaStateFromStorage([], [], reviewed.retained).kind).toBe("multi_adjusted_v3_loaded")
  const address = f.request.preparations[0]!.address
  const slotName = address.slot === "AM" ? "오전" : "오후"
  const date = new Date(`${saved.state.selection.intake.startDate}T12:00:00`)
  date.setDate(date.getDate() + address.day - 1)
  fireEvent.click(within(screen.getByRole("grid", { name: /달력/u })).getByRole("button", {
    name: new RegExp(`${date.getFullYear()}년 ${date.getMonth() + 1}월 ${date.getDate()}일`),
  }))
  await act(async () => { fireEvent.click(within(screen.getByRole("region", { name: `${slotName} 훈련` })).getByRole("button", { name: "이 훈련 일지 쓰기" })) })
  expect(screen.getByText(`${slotName} 계획`)).toBeVisible()
  expect(loadEntries()).toEqual([])
  expect(localStorage.getItem(activePlanBetaStorageKey())).toBe(before)
  fireEvent.click(screen.getByRole("button", { name: "계획대로 마쳤어요" }))
  fireEvent.click(within(screen.getByRole("region", { name: "언제 했나요?" })).getByRole("button", { name: slotName }))
  fireEvent.click(screen.getByRole("button", { name: /힘든 정도 6\/10,/ }))
  fireEvent.click(screen.getByRole("button", { name: "없어요" }))
  expect(loadEntries()).toHaveLength(0)
  await act(async () => { fireEvent.click(screen.getByRole("button", { name: "이대로 저장" })) })
  expect(screen.getByRole("button", { name: "기록 보기" })).toBeVisible()
  expect(loadEntries()).toHaveLength(1)
  expect(loadEntries()[0]).toMatchObject({ activityOutcome: "COMPLETED", rpe: 6,
    plannedSessionLink: { sessionDay: address.day, sessionSlot: address.slot } })
  expect(localStorage.getItem(activePlanBetaStorageKey())).toBe(before)
  expect(readPlanBetaStateFromStorage([], [], reviewed.retained)).toMatchObject({ kind: "multi_adjusted_v3_loaded", state: saved.state })
  expect(readPlanBetaStateFromStorage().kind).toBe("invalid")
}, 15_000)

it.each(["absent", "withdrawn-after-write"])("does not save a plan using transient evidence absent from the independent journal reader: %s", async mode => {
  const f = storageFixture(), reviewed = f.readReview()
  let available = mode !== "absent"
  const runtime = createAssembledMultiPlanRuntimeV3({ now: () => TODAY, readRetained: () => available ? reviewed.retained : [],
    readSources: () => ({ rpeBindings: reviewed.rpeBindings, policies: reviewed.policies,
      slots: reviewed.preparations.map(p => ({ address: p.address, source: p.source, experienceBand: p.experienceBand,
        initialReceipt: JSON.parse(p.rawSnapshot).receipt, explanations: [p.explanation] })) }) })
  const context = { generated: f.request.generated, gate: f.request.gate, intake: f.request.intake,
    athleteEvidence: f.request.athleteEvidence, currentCheck: f.request.currentCheck,
    candidateId: f.request.preparations[0]!.candidate.candidateId, startDate: "2026-09-08" }
  const entry = runtime.multiAdjustmentResolverV3!(context)
  expect(entry).not.toBeNull()
  if (mode === "withdrawn-after-write") {
    const write = Storage.prototype.setItem
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(function (this: Storage, key, value) {
      write.call(this, key, value)
      if (key === activePlanBetaStorageKey()) available = false
    })
  }
  const result = await saveSelectedMultiAdjustedPlanV6({ request: entry!.seed, readReview: entry!.readReview,
    isCurrentDraft: () => true, locks: f.locks })
  expect(result).toMatchObject({ kind: "rejected", code: mode === "absent" ? "ADJUSTED_PLAN_STORAGE_VALIDATION_FAILED" : "PLAN_STORAGE_WRITE_FAILED" })
  expect(localStorage.getItem(activePlanBetaStorageKey())).toBeNull()
})

it.each(["saved", "wrong-session", "account-during-auth", "account-after-send", "write-error", "missing-evidence"])("backs up only the owned validated multi snapshot: %s", async scenario => {
  setActiveLocalAccount("cloud-owner")
  const input = storageFixture(), saved = await saveSelectedMultiAdjustedPlanV6(input)
  if (saved.kind !== "saved") throw Error("Missing saved plan")
  const sent = vi.fn(async () => {
    if (scenario === "account-after-send") setActiveLocalAccount("other-owner")
    return { error: scenario === "write-error" ? { message: "test" } : null }
  })
  type Client = NonNullable<Awaited<ReturnType<NonNullable<Parameters<typeof backupMultiPlanSnapshotV3>[2]>["client"]>>>
  const client = { auth: { getSession: async () => {
    if (scenario === "account-during-auth") setActiveLocalAccount("other-owner")
    return { data: { session: { user: { id: scenario === "wrong-session" ? "other-owner" : "cloud-owner" } } }, error: null }
  } }, from: () => ({ upsert: sent }) } as unknown as Client
  const result = await backupMultiPlanSnapshotV3(saved.state.contentFingerprint,
    () => scenario === "missing-evidence" ? [] : input.readReview().retained,
    { enabled: () => true, client: async () => client })
  if (["wrong-session", "account-during-auth", "missing-evidence"].includes(scenario)) {
    expect(result.kind).toBe("unavailable"); expect(sent).not.toHaveBeenCalled()
  } else {
    expect(sent).toHaveBeenCalledOnce()
    expect(result.kind).toBe(scenario === "saved" ? "saved" : scenario === "write-error" ? "failed" : "stale_response")
    expect(sent).toHaveBeenCalledWith({ user_id: "cloud-owner", plan_id: `multi-v6:${saved.state.contentFingerprint}`,
      schema_version: 6, plan_payload: saved.state, saved_at: saved.state.updatedAt },
    { onConflict: "user_id,plan_id", ignoreDuplicates: true })
  }
})

it.each(["read", "wrong-owner", "wrong-id", "changed-payload", "changed-time", "changed-account", "missing-evidence", "same-time"])("validates private cloud reads without restoring: %s", async scenario => {
  setActiveLocalAccount("cloud-owner")
  const input = storageFixture(), saved = await saveSelectedMultiAdjustedPlanV6(input)
  if (saved.kind !== "saved") throw Error("Missing saved plan")
  const before = localStorage.getItem(activePlanBetaStorageKey())
  const payload = structuredClone(saved.state)
  if (scenario === "changed-payload") payload.progress.push({ sessionDay: 999, sessionSlot: "AM", state: "COMPLETED" })
  const row = { user_id: scenario === "wrong-owner" ? "other" : "cloud-owner", schema_version: 6,
    plan_id: scenario === "wrong-id" ? "multi-v6:wrong" : `multi-v6:${saved.state.contentFingerprint}`,
    plan_payload: payload, saved_at: scenario === "changed-time" ? "2020-01-01T00:00:00Z" : saved.state.updatedAt }
  const eq = vi.fn(() => query), order = vi.fn(() => query)
  const query = { select: () => query, eq, is: () => query, order, limit: async () => {
      if (scenario === "changed-account") setActiveLocalAccount("other")
      return { data: scenario === "same-time" ? [row, { ...row, plan_id: "multi-v6:other" }] : [row], error: null }
    } }
  type Client = NonNullable<Awaited<ReturnType<NonNullable<Parameters<typeof loadLatestMultiPlanSnapshotV3>[1]>["client"]>>>
  const client = { auth: { getSession: async () => ({ data: { session: { user: { id: "cloud-owner" } } }, error: null }) },
    from: () => query } as unknown as Client
  const result = await loadLatestMultiPlanSnapshotV3(() => scenario === "missing-evidence" ? [] : input.readReview().retained,
    { enabled: () => true, client: async () => client })
  expect(result.kind).toBe(scenario === "read" ? "read_only" : scenario === "changed-account" ? "stale_response" : scenario === "same-time" ? "conflict" : "invalid")
  expect(eq).toHaveBeenCalledWith("user_id", "cloud-owner")
  expect(eq).toHaveBeenCalledWith("schema_version", 6)
  if (result.kind === "read_only") expect(result).toMatchObject({ state: saved.state, executionAuthority: "NONE", storageState: "NOT_RESTORED" })
  setActiveLocalAccount("cloud-owner")
  expect(localStorage.getItem(activePlanBetaStorageKey())).toBe(before)
})

it("requires confirmation and the same owner to restore server history without replacing the active schedule", async () => {
  setActiveLocalAccount("cloud-owner")
  const f = storageFixture(), saved = await saveSelectedMultiAdjustedPlanV6(f)
  if (saved.kind !== "saved") throw Error("Missing initial plan")
  const before = localStorage.getItem(activePlanBetaStorageKey())
  const snapshot = { kind: "read_only" as const, ownerId: "cloud-owner", state: saved.state,
    executionAuthority: "NONE" as const, storageState: "NOT_RESTORED" as const }
  const input = { snapshot, confirmsRestore: false, isCurrentRequest: () => true,
    readEvidence: () => f.readReview().retained, locks: f.locks }
  expect(await restoreMultiPlanServerHistoryV3(input)).toMatchObject({ code: "OWNER_RESTORE_CONFIRMATION_REQUIRED" })
  expect(await restoreMultiPlanServerHistoryV3({ ...input, confirmsRestore: true })).toMatchObject({ kind: "restored_history", added: 1, activePlanChanged: false })
  expect(localStorage.getItem(activePlanBetaStorageKey())).toBe(before)
  expect(readMultiAdjustedOriginalPlansV3(f.readReview().retained)).toMatchObject({ kind: "loaded", entries: [{ state: saved.state }] })
  expect(await restoreMultiPlanServerHistoryV3({ ...input, confirmsRestore: true })).toMatchObject({ kind: "restored_history", added: 0 })
  setActiveLocalAccount("other-owner")
  expect(await restoreMultiPlanServerHistoryV3({ ...input, confirmsRestore: true })).toMatchObject({ code: "OWNER_RESTORE_CONFIRMATION_REQUIRED" })
})

it.each(["restore", "existing", "review-required", "expired", "missing-evidence", "wrong-owner"])("restores an active schedule only after fresh review: %s", async scenario => {
  setActiveLocalAccount("restore-owner")
  const f = storageFixture(), saved = await saveSelectedMultiAdjustedPlanV6(f)
  if (saved.kind !== "saved") throw Error("Initial save failed")
  const key = activePlanBetaStorageKey(), before = localStorage.getItem(key)
  if (scenario !== "existing") localStorage.removeItem(key)
  if (scenario === "expired") vi.setSystemTime(new Date(TODAY.getTime() + 100))
  const result = await restoreMultiPlanAsCurrentV3({ ownerId: scenario === "wrong-owner" ? "other" : "restore-owner",
    state: saved.state, confirmsRestore: true, currentCheck: scenario === "review-required" ? "REVIEW_REQUIRED" : "NO_KNOWN_RISK",
    isCurrentRequest: () => true, locks: f.locks,
    readReview: () => scenario === "missing-evidence" ? { ...f.readReview(), retained: [] } : f.readReview() })
  if (scenario === "restore") {
    expect(result).toMatchObject({ kind: "restored_current", state: saved.state, progressPreserved: true })
    expect(readPlanBetaStateFromStorage([], [], f.readReview().retained)).toMatchObject({ kind: "multi_adjusted_v3_loaded", state: saved.state })
  } else {
    expect(result.kind).toBe("rejected")
    expect(localStorage.getItem(key)).toBe(scenario === "existing" ? before : null)
  }
})

it.each(["progress", "account-change", "other-writer", "throw-after-write"])("preserves recorded outcomes and contains restore writes: %s", async scenario => {
  setActiveLocalAccount("restore-owner")
  const f = storageFixture(), saved = await saveSelectedMultiAdjustedPlanV6(f)
  if (saved.kind !== "saved") throw Error("Initial save failed")
  const slots = f.request.preparations
  const progress = [{ sessionDay: slots[0]!.address.day, sessionSlot: slots[0]!.address.slot, state: "COMPLETED" as const },
    { sessionDay: slots[1]!.address.day, sessionSlot: slots[1]!.address.slot, state: "PAIN_CHECKIN" as const }]
  const encoded = encodeStoredMultiAdjustedPlanV6(saved.state.selection, progress, saved.state.updatedAt, f.readReview().retained, TODAY)
  if (encoded.kind !== "encoded") throw Error("Invalid progress fixture")
  const key = activePlanBetaStorageKey()
  localStorage.removeItem(key)
  const write = Storage.prototype.setItem
  let injected = false
  vi.spyOn(Storage.prototype, "setItem").mockImplementation(function(this: Storage, name, value) {
    write.call(this, name, value)
    if (name !== key || injected || scenario === "progress") return
    injected = true
    if (scenario === "account-change") setActiveLocalAccount("other-owner")
    if (scenario === "other-writer") write.call(this, name, "OTHER_WRITER")
    if (scenario === "throw-after-write") throw Error("Injected storage failure")
  })
  const result = await restoreMultiPlanAsCurrentV3({ ownerId: "restore-owner", state: encoded.state,
    confirmsRestore: true, currentCheck: "NO_KNOWN_RISK", isCurrentRequest: () => true,
    readReview: f.readReview, locks: f.locks })
  if (scenario === "progress") {
    expect(result.kind).toBe("restored_current")
    const read = readPlanBetaStateFromStorage([], [], f.readReview().retained)
    expect(read).toMatchObject({ kind: "multi_adjusted_v3_loaded", state: { progress, selection: saved.state.selection } })
  } else {
    expect(result).toMatchObject({ kind: "rejected", code: scenario === "other-writer" ? "PLAN_STORAGE_STATE_UNCERTAIN" : "RESTORE_WRITE_FAILED" })
    expect(localStorage.getItem(key)).toBe(scenario === "other-writer" ? "OTHER_WRITER" : null)
  }
})

it("reconstructs restore inputs from registered evidence without issuing new approvals", async () => {
  const f = storageFixture(), saved = await saveSelectedMultiAdjustedPlanV6(f)
  if (saved.kind !== "saved") throw Error("Initial save failed")
  const registry = f.readReview()
  const result = readCurrentMultiRestoreReviewV3(saved.state, registry, TODAY)
  expect(result.preparations).toEqual(registry.preparations)
  expect(result.policies).toBe(registry.policies)
  expect(() => readCurrentMultiRestoreReviewV3(saved.state, { ...registry, policies: [] }, TODAY)).toThrow("CURRENT_RESTORE_REVIEW_REQUIRED")
  expect(() => readCurrentMultiRestoreReviewV3(saved.state, { ...registry, retained: [] }, TODAY)).toThrow("RETAINED_MULTI_EVIDENCE_UNAVAILABLE")
  expect(() => readCurrentMultiRestoreReviewV3(saved.state, registry, new Date(TODAY.getTime() + 100))).toThrow("CURRENT_RESTORE_REVIEW_REQUIRED")
  expect(() => readCurrentMultiRestoreReviewV3(saved.state)).toThrow()
})

it("writes and independently reads a real multi-slot V6 plan, replaying the same unprogressed selection", async () => {
  const input = storageFixture(), result = await saveSelectedMultiAdjustedPlanV6(input)
  expect(result).toMatchObject({ kind: "saved", replayed: false })
  const raw = localStorage.getItem(activePlanBetaStorageKey())!
  expect(readStoredMultiAdjustedPlanV6(JSON.parse(raw), input.readReview().retained, TODAY)).toMatchObject({ kind: "loaded", executionAuthority: "NONE" })
  expect(readStoredMultiAdjustedPlanV6(JSON.parse(raw), [], TODAY).kind).toBe("invalid")
  expect(await saveSelectedMultiAdjustedPlanV6(input)).toMatchObject({ kind: "saved", replayed: true })
  expect(localStorage.getItem(activePlanBetaStorageKey())).toBe(raw)
  const original = selectPlanForActivation(input.request.preparations[0]!.candidate.candidateId, input.request.generated,
    input.request.gate, { ...input.request.intake, startDate: input.request.preparations[0]!.startDate }, input.request.athleteEvidence, TODAY)
  if (original.kind !== "selected") throw Error("Original selection failed")
  expect(savePlanBetaState(original.state).ok).toBe(false)
  expect(localStorage.getItem(activePlanBetaStorageKey())).toBe(raw)
})

it("reads through the shared account store and records each adjusted MAIN independently without changing the prescription", async () => {
  const input = storageFixture(), saved = await saveSelectedMultiAdjustedPlanV6(input)
  if (saved.kind !== "saved") throw Error("Initial save failed")
  const retained = input.readReview().retained
  const read = () => readPlanBetaStateFromStorage([], [], retained)
  expect(read()).toMatchObject({ kind: "multi_adjusted_v3_loaded", state: saved.state })
  expect(readPlanBetaStateFromStorage().kind).toBe("invalid")
  const slots = saved.state.selection.activePlan.sessions.filter(s => s.prescription.kind === "ADJUSTED_METHOD_V3")
  expect(slots.length).toBeGreaterThan(1)
  let fingerprint = saved.state.contentFingerprint
  for (const [index, slot] of slots.entries()) {
    const result = await saveMultiAdjustedPlanProgressV3({ expectedFingerprint: fingerprint, retained, locks: input.locks,
      progress: { sessionDay: slot.day, sessionSlot: slot.slot, state: index === 0 ? "COMPLETED" : "PAIN_CHECKIN" } })
    if (result.kind !== "saved") throw Error(result.code)
    expect(result.state.selection).toEqual(saved.state.selection)
    expect(result.state.progress).toHaveLength(index + 1)
    fingerprint = result.state.contentFingerprint
  }
  const pain = slots[1]!
  expect(await saveMultiAdjustedPlanProgressV3({ expectedFingerprint: fingerprint, retained, locks: input.locks,
    progress: { sessionDay: pain.day, sessionSlot: pain.slot, state: "RESTED" } })).toMatchObject({ code: "PAIN_REVIEW_REQUIRED" })
  expect(await saveMultiAdjustedPlanProgressV3({ expectedFingerprint: saved.state.contentFingerprint, retained, locks: input.locks,
    progress: { sessionDay: slots[0]!.day, sessionSlot: slots[0]!.slot, state: "SKIPPED" } })).toMatchObject({ code: "STALE_BASE" })
  expect(read()).toMatchObject({ kind: "multi_adjusted_v3_loaded", state: { contentFingerprint: fingerprint } })
  setActiveLocalAccount("another-account")
  expect(read().kind).toBe("missing")
})

it.each(["local", "account"] as const)("retains a multi-plan journal original and reads the exact slot after the active plan is gone without reading memo (%s)", async scope => {
  if (scope === "account") setActiveLocalAccount(COLLECTION_OWNER)
  const input = storageFixture(), saved = await saveSelectedMultiAdjustedPlanV6(input)
  if (saved.kind !== "saved") throw Error("Initial save failed")
  const retained = input.readReview().retained
  const slot = saved.state.selection.activePlan.sessions.find(s => s.prescription.kind === "ADJUSTED_METHOD_V3")!
  const draft = createPlannedSessionLogDraft(saved.state.selection, slot, TODAY.toISOString())!
  expect(await retainMultiAdjustedOriginalPlanV3(saved.state.contentFingerprint, { retained, locks: input.locks })).toEqual({ kind: "retained" })
  expect(readMultiAdjustedOriginalPlansV3(retained, TODAY)).toMatchObject({ kind: "loaded", entries: [{ state: saved.state }] })
  const entry: PostSessionEntry = { id: "synthetic-multi-journal", kind: "post-session", date: draft.date,
    savedAt: TODAY.toISOString(), syncState: "local", activitySlot: slot.slot, plannedSessionLink: draft.link,
    system: "", title: "", memo: "PRIVATE-NOTE", memoPurpose: MEMO_PURPOSE.analyzableTrainingNote,
    distanceKm: "", durationMin: "", avgPace: "", rpe: 0 }
  expect(saveEntry(entry).ok).toBe(true)
  const loaded = loadEntries().find(e => e.id === entry.id)!
  if (loaded.kind !== "post-session") throw Error("Wrong journal kind")
  const getter = vi.fn(() => "PRIVATE-NOTE")
  Object.defineProperty(loaded, "memo", { enumerable: true, get: getter })
  expect(readJournalOriginalPlan(loaded, [], [], retained)).toMatchObject({ kind: "matched_multi_adjusted_v3", source: "ACTIVE", session: slot })
  localStorage.removeItem(activePlanBetaStorageKey())
  const original = readJournalOriginalPlan(loaded, [], [], retained)
  expect(original).toMatchObject({ kind: "matched_multi_adjusted_v3", source: "ARCHIVED", session: slot })
  expect(getter).not.toHaveBeenCalled()
  if (original.kind !== "matched_multi_adjusted_v3" || original.explanation === undefined) throw Error("Original explanation missing")
  expect(original.explanation).toEqual(retained[0]!.slots.find(s => s.address.day === slot.day && s.address.slot === slot.slot)!.explanation)
  const view = React.createElement(MultiPlanEvidenceContext.Provider, { value: () => retained },
    React.createElement(JournalOriginalPlan, { entry: loaded }))
  if (scope === "account") {
    const document = emptyAccountPlanDocument()
    document.data.plans.push({ ...accountPlanEntry({ state: saved.state, evidence: retained[0]! }), archivedAt: TODAY.toISOString() })
    const server = collectionServer(document), stores = collectionMemoryBuffers()
    const service = createAccountPlanCollectionService({ ownerId: COLLECTION_OWNER, isCurrent: () => activeLocalAccount() === COLLECTION_OWNER,
      client: server.client, buffers: stores.dependencies, legacyBuffer: stores.legacy.buffer,
      runExclusive: async run => run(), yieldTask: async () => {},
      changed: () => window.dispatchEvent(new Event(accountPlans.ACCOUNT_PLAN_EVENT)) })
    onTestFinished(() => {
      service.close(); resetAccountJournalProjection(null); setActiveLocalAccount(null)
      vi.unstubAllEnvs(); vi.unstubAllGlobals()
    })
    vi.stubGlobal("crypto", webcrypto)
    vi.stubGlobal("fetch", () => { throw Error("Unexpected network request") })
    vi.stubEnv("VITE_ACCOUNT_PUBLIC_ENABLED", "true")
    vi.stubEnv("VITE_FEATURE_ACCOUNT_JOURNAL", "true")
    vi.stubEnv("VITE_SUPABASE_URL", "https://synthetic.invalid")
    vi.stubEnv("VITE_SUPABASE_ANON_KEY", "sb_publishable_synthetic_plan_ui_test_only")
    vi.stubEnv("VITE_PRIVACY_POLICY_URL", "https://synthetic.invalid/privacy")
    vi.stubEnv("VITE_PRIVACY_POLICY_VERSION", CURRENT_ACCOUNT_LEGAL_VERSION)
    vi.stubEnv("VITE_TERMS_OF_SERVICE_URL", "https://synthetic.invalid/terms")
    vi.stubEnv("VITE_TERMS_OF_SERVICE_VERSION", CURRENT_ACCOUNT_LEGAL_VERSION)
    vi.spyOn(accountPlans, "accountPlanService").mockImplementation(() => activeLocalAccount() === COLLECTION_OWNER ? service : null)
    resetAccountJournalProjection(COLLECTION_OWNER)
    render(view)
    expect(screen.getByRole("status")).toHaveTextContent("기록과 계획을 확인한 뒤 비교할 수 있어요.")
    expect(screen.queryByText("계획과 비교")).toBeNull()
    rememberStorageConsentRevision(COLLECTION_OWNER, 1)
    await act(async () => {
      expect(await service.hydrate()).toBe(true)
      expect(await service.loadHistory()).toBe(true)
    })
    expect(screen.queryByText("계획과 비교")).toBeNull()
    await act(async () => {
      setAccountJournalProjectionStatus(COLLECTION_OWNER, "READY")
      expect(markAccountJournalFullListConfirmed(COLLECTION_OWNER)).toBe(true)
    })
    expect(readJournalOriginalPlan(loaded, [], [], retained)).toMatchObject({ kind: "matched_multi_adjusted_v3", source: "ARCHIVED", session: slot })
  } else render(view)
  const summary = await screen.findByText("계획과 비교", { selector: "summary" })
  const details = summary.closest("details")!
  fireEvent.click(summary)
  const more = await screen.findByRole("button", { name: "자세히" })
  expect(details.open).toBe(true)
  expect(screen.queryByText("저장 당시 기록으로 계산한 참고 시간")).toBeNull()
  fireEvent.click(more)
  fireEvent.click(screen.getByText("이 훈련의 이유"))
  const purposeSection = screen.getByRole("heading", { name: "목적" }).closest("section")!
  const recoverySection = screen.getByRole("heading", { name: "회복" }).closest("section")!
  expect(purposeSection).toBeVisible()
  expect(purposeSection).toHaveTextContent(original.explanation.purpose)
  expect(recoverySection).toBeVisible()
  expect(recoverySection).toHaveTextContent(original.explanation.recoveryRationale)
  expect(getter).not.toHaveBeenCalled()
  expect(loaded.distanceKm).toBe("")
  act(() => { setActiveLocalAccount("another-account") })
  expect(details.open).toBe(false)
  expect(screen.queryByText("계획과 비교")).toBeNull()
  if (scope === "account") expect(readJournalOriginalPlan(loaded, [], [], retained).kind).toBe("unavailable")
})

it("retains the same multi-plan original idempotently without duplicating archived entries", async () => {
  setActiveLocalAccount("journal-owner")
  const input = storageFixture(), saved = await saveSelectedMultiAdjustedPlanV6(input)
  if (saved.kind !== "saved") throw Error("Initial save failed")
  const retained = input.readReview().retained
  const activeBefore = localStorage.getItem(activePlanBetaStorageKey())
  expect(await retainMultiAdjustedOriginalPlanV3(saved.state.contentFingerprint, { retained, locks: input.locks })).toEqual({ kind: "retained" })
  const archivedBefore = { ...localStorage }
  expect(await retainMultiAdjustedOriginalPlanV3(saved.state.contentFingerprint, { retained, locks: input.locks })).toEqual({ kind: "retained" })
  expect({ ...localStorage }).toEqual(archivedBefore)
  const archived = readMultiAdjustedOriginalPlansV3(retained, TODAY)
  expect(archived).toMatchObject({ kind: "loaded", entries: [{ state: saved.state }] })
  if (archived.kind !== "loaded") throw Error("Original missing")
  expect(archived.entries).toHaveLength(1)
  expect(localStorage.getItem(activePlanBetaStorageKey())).toBe(activeBefore)
})

it("opens the actual multi-plan schedule, records a slot and archives its original before handing off to the journal", async () => {
  vi.useRealTimers()
  vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(TODAY)
  const input = storageFixture(), saved = await saveSelectedMultiAdjustedPlanV6(input)
  if (saved.kind !== "saved") throw Error("Initial save failed")
  const retained = input.readReview().retained
  const slot = saved.state.selection.activePlan.sessions.find(s => s.prescription.kind === "ADJUSTED_METHOD_V3")!
  const draft = createPlannedSessionLogDraft(saved.state.selection, slot, TODAY.toISOString())!
  vi.spyOn(mutationLocks, "getPlanMutationLockManager").mockReturnValue(input.locks)
  const onWrite = vi.fn()
  render(React.createElement(PlanBeta, { readMultiAdjustedEvidenceV3: () => retained, returnToSession: draft.link,
    onWritePlannedSessionLog: onWrite }))
  expect(screen.getByRole("heading", { name: "내 훈련 일정" })).toBeTruthy()
  fireEvent.click(screen.getByRole("button", { name: /크게 보기/u }))
  const date = isoShift(saved.state.selection.intake.startDate ?? saved.state.selection.generatedAt.slice(0, 10), slot.day - 1)
  const reader = await screen.findByRole("dialog", { name: calendarDayLabel(date) })
  const region = () => within(within(reader).getByRole("region", { name: `${slot.slot === "AM" ? "오전" : "오후"} 훈련` }))
  await act(async () => { fireEvent.click(region().getByRole("button", { name: "완료" })) })
  const current = readPlanBetaStateFromStorage([], [], retained)
  expect(current).toMatchObject({ kind: "multi_adjusted_v3_loaded", state: { progress: [{ sessionDay: slot.day, sessionSlot: slot.slot, state: "COMPLETED" }] } })
  await act(async () => { fireEvent.click(region().getByRole("button", { name: "이 훈련 일지 쓰기" })) })
  expect(onWrite).toHaveBeenCalledWith(draft)
  expect(readMultiAdjustedOriginalPlansV3(retained, TODAY)).toMatchObject({ kind: "loaded", entries: [{ state: current.kind === "multi_adjusted_v3_loaded" ? current.state : null }] })
})

it("roundtrips a multi-plan backup into history only with explicit confirmation and retains an existing active plan", async () => {
  const input = storageFixture(), saved = await saveSelectedMultiAdjustedPlanV6(input)
  if (saved.kind !== "saved") throw Error("Initial save failed")
  const retained = input.readReview().retained
  const exported = exportMultiAdjustedPlanBackupV3(saved.state.contentFingerprint, retained, TODAY)
  if (exported.kind !== "exported") throw Error("Export failed")
  expect(readMultiAdjustedPlanBackupV3(exported.raw, retained, TODAY)).toMatchObject({ kind: "read_only", active: saved.state, executionAuthority: "NONE" })
  expect(readMultiAdjustedPlanBackupV3(exported.raw, [], TODAY).kind).toBe("invalid")
  const changed = JSON.parse(exported.raw)
  changed.active.selection.activePlan.sessions[0].day = 999
  expect(readMultiAdjustedPlanBackupV3(JSON.stringify(changed), retained, TODAY).kind).toBe("invalid")
  const before = localStorage.getItem(activePlanBetaStorageKey())
  const request = { raw: exported.raw, confirmsOwnFile: false, isCurrentRequest: () => true, readEvidence: () => retained, locks: input.locks }
  expect(await importMultiAdjustedPlanHistoryV3(request)).toMatchObject({ code: "OWN_FILE_CONFIRMATION_REQUIRED" })
  expect(await importMultiAdjustedPlanHistoryV3({ ...request, confirmsOwnFile: true })).toMatchObject({ kind: "restored_history", added: 1, activePlanChanged: false })
  expect(await importMultiAdjustedPlanHistoryV3({ ...request, confirmsOwnFile: true })).toMatchObject({ kind: "restored_history", added: 0, keptExisting: 1 })
  expect(localStorage.getItem(activePlanBetaStorageKey())).toBe(before)
  expect(readMultiAdjustedOriginalPlansV3(retained, TODAY)).toMatchObject({ kind: "loaded", entries: [{ state: saved.state }] })
  render(React.createElement(AdjustedPlanImport, { readMultiEvidenceV3: () => retained, locks: input.locks, onBack: vi.fn() }))
  await act(async () => { fireEvent.change(screen.getByLabelText("개인 보관용 계획 파일"), {
    target: { files: [{ size: exported.raw.length, text: async () => exported.raw }] },
  }) })
  expect(screen.getByRole("button", { name: "과거 원본 보관함에 추가" })).toBeDisabled()
  fireEvent.click(screen.getByRole("checkbox"))
  await act(async () => { fireEvent.click(screen.getByRole("button", { name: "과거 원본 보관함에 추가" })) })
  expect(screen.getByRole("status").textContent).toContain("훈련 일정은 바뀌지 않았어요.")
  expect(localStorage.getItem(activePlanBetaStorageKey())).toBe(before)
})

it("prepares the next frame from actual multi-plan history without inventing missing outcomes or writing a successor", async () => {
  const input = storageFixture(), saved = await saveSelectedMultiAdjustedPlanV6(input)
  if (saved.kind !== "saved") throw Error("Initial save failed")
  const retained = input.readReview().retained
  const base = { previous: saved.state, expectedFingerprint: saved.state.contentFingerprint,
    nextStartDate: "2026-09-30", currentCheck: "NO_KNOWN_RISK" as const }
  const later = new Date("2026-09-30T12:00:00+09:00")
  vi.setSystemTime(later)
  const prepared = prepareMultiAdjustedNextFrameV3(base, retained, later)
  if (prepared.kind !== "prepared") throw Error(prepared.code)
  expect(prepared.context.missingRequiredOutcomes).toBeGreaterThan(0)
  expect(prepared.context.completionBasis).toBe("DISPLAYED_FRAME_ELAPSED")
  expect(prepared.context.continuity.progressStateCounts.every(c => c.count === 0)).toBe(true)
  expect(prepared.context.periodization.frameOrdinal).toBe(saved.state.selection.periodization.frameOrdinal + 1)
  const before = localStorage.getItem(activePlanBetaStorageKey())
  const next = generateMultiAdjustedNextFrameV3FromDraft({ draft: { ...input.request.intake, startDate: base.nextStartDate },
    currentCheck: "NO_KNOWN_RISK", expectedPredecessorFingerprint: saved.state.contentFingerprint }, retained)
  expect(next).toMatchObject({ kind: "multi_adjusted_next_frame_v3_draft", requiredNextGate: "REVIEWED_MULTI_SUCCESSOR_V3_TRANSACTION" })
  expect(localStorage.getItem(activePlanBetaStorageKey())).toBe(before)
  if (next.kind !== "multi_adjusted_next_frame_v3_draft") throw Error("No next draft")
  const successorInput = storageFixture(next.draft, later, base.nextStartDate), review = successorInput.readReview()
  expect(selectMultiAdjustedPlanV3(successorInput.request, review.rpeBindings, review.policies, later)).toMatchObject({ code: "ADJUSTED_SUCCESSOR_REQUIRES_CONTINUITY_TRANSACTION" })
  const selected = selectMultiAdjustedPlanSuccessorV3(successorInput.request, saved.state, saved.state.contentFingerprint,
    retained, review.rpeBindings, review.policies, later)
  if (selected.kind !== "selected_multi_adjusted") throw Error(selected.code)
  expect(selected.state.continuation?.predecessorFingerprint).toBe(saved.state.contentFingerprint)
  expect(selected.state.periodization.frameOrdinal).toBe(saved.state.selection.periodization.frameOrdinal + 1)
  expect(readSelectedMultiAdjustedPlanV3(selected.state, review.retained[0]!, later)).toMatchObject({ kind: "read_only", state: selected.state })
  expect(selectMultiAdjustedPlanSuccessorV3(successorInput.request, saved.state, "wrong", retained,
    review.rpeBindings, review.policies, later)).toMatchObject({ code: "STALE_BASE" })
  expect(localStorage.getItem(activePlanBetaStorageKey())).toBe(before)
})

it.each([
  ["not-started", "FRAME_NOT_STARTED"],
  ["incomplete", "INCOMPLETE_FRAME"],
  ["pain-hold", "ACTIVE_HOLD"],
] as const)("blocks multi-plan next-frame preparation for %s without saving a successor", async (scenario, code) => {
  const input = storageFixture(), saved = await saveSelectedMultiAdjustedPlanV6(input)
  if (saved.kind !== "saved") throw Error("Initial save failed")
  const retained = input.readReview().retained
  let previous = saved.state
  const at = scenario === "not-started" ? TODAY : scenario === "incomplete"
    ? new Date(`${previous.selection.intake.startDate}T12:00:00+09:00`)
    : new Date("2026-09-30T12:00:00+09:00")
  vi.setSystemTime(at)
  if (scenario === "pain-hold") {
    const slot = previous.selection.activePlan.sessions.find(s => s.role === "QUALITY")!
    const pain = await saveMultiAdjustedPlanProgressV3({ expectedFingerprint: previous.contentFingerprint,
      progress: { sessionDay: slot.day, sessionSlot: slot.slot, state: "PAIN_CHECKIN" }, retained, locks: input.locks })
    if (pain.kind !== "saved") throw Error(pain.code)
    previous = pain.state
  }
  const before = { ...localStorage }
  expect(prepareMultiAdjustedNextFrameV3({ previous, expectedFingerprint: previous.contentFingerprint,
    nextStartDate: "2026-09-30", currentCheck: "NO_KNOWN_RISK" }, retained, at)).toMatchObject({ code })
  expect({ ...localStorage }).toEqual(before)
  expect(localStorage.getItem(activePlanBetaStorageKey())).toBe(before[activePlanBetaStorageKey()])
})

async function coldSuccessorStorageFixture() {
  const first = withStorageControls(buildStorageMaterials(buildFixture())), previous = await saveSelectedMultiAdjustedPlanV6(first)
  if (previous.kind !== "saved") throw Error("Initial save failed")
  const later = new Date("2026-09-30T12:00:00+09:00")
  vi.setSystemTime(later)
  const generated = generateMultiAdjustedNextFrameV3FromDraft({ draft: { ...first.request.intake, startDate: "2026-09-30" },
    currentCheck: "NO_KNOWN_RISK", expectedPredecessorFingerprint: previous.state.contentFingerprint }, first.readReview().retained)
  if (generated.kind !== "multi_adjusted_next_frame_v3_draft") throw Error("Next generation failed")
  const next = storageFixture(generated.draft, later, "2026-09-30")
  const review = next.readReview(), retained = [...first.readReview().retained, ...review.retained]
  return { previous: previous.state, input: { ...next, expectedPredecessorFingerprint: previous.state.contentFingerprint,
    cycleDraft: generated.cycleDraft, futureEnvironmentConfirmed: true,
    readReview: () => ({ ...review, retained }) }, retained, later }
}

let existingPredecessor: {
  previous: Awaited<ReturnType<typeof coldSuccessorStorageFixture>>["previous"]
  materials: ReturnType<typeof buildStorageMaterials>
  retained: Awaited<ReturnType<typeof coldSuccessorStorageFixture>>["retained"]
  cycleDraft: Awaited<ReturnType<typeof coldSuccessorStorageFixture>>["input"]["cycleDraft"]
  laterMs: number
  raw: string
}
beforeAll(async () => {
  localStorage.clear(); sessionStorage.clear(); setActiveLocalAccount(null)
  vi.useFakeTimers(); vi.setSystemTime(TODAY)
  await initializeCanonicalJournalFixture()
  try {
    defaultFixture = freezeJson(buildFixture())
    defaultStorageMaterials = freezeJson(buildStorageMaterials(structuredClone(defaultFixture)))
    const cold = await coldSuccessorStorageFixture()
    existingPredecessor = freezeJson({ previous: cold.previous, cycleDraft: cold.input.cycleDraft,
      materials: { request: cold.input.request, review: cold.input.readReview() },
      retained: cold.retained, laterMs: cold.later.getTime(), raw: localStorage.getItem(activePlanBetaStorageKey())! })
  } finally {
    localStorage.clear(); sessionStorage.clear(); setActiveLocalAccount(null); vi.useRealTimers()
  }
})
function seededExistingPredecessorFixture() {
  // These cases start from an existing guest plan, not from an initial save.
  // Install independent bytes, then exercise the real successor transaction.
  if (activeLocalAccount() !== null || localStorage.getItem(activePlanBetaStorageKey()) !== null) {
    throw Error("Existing predecessor fixture requires an empty guest scope")
  }
  const seeded = structuredClone(existingPredecessor)
  const later = new Date(seeded.laterMs)
  localStorage.setItem(activePlanBetaStorageKey(), seeded.raw)
  vi.setSystemTime(later)
  const next = withStorageControls(seeded.materials)
  return { previous: seeded.previous, input: { ...next, expectedPredecessorFingerprint: seeded.previous.contentFingerprint,
    cycleDraft: seeded.cycleDraft, futureEnvironmentConfirmed: true,
    readReview: () => ({ ...seeded.materials.review }) },
    retained: seeded.retained, later }
}

it("matches a cold predecessor with isolated seeded bytes while preserving expiry and account boundaries", async () => {
  const cold = await coldSuccessorStorageFixture(), raw = localStorage.getItem(activePlanBetaStorageKey())
  localStorage.clear(); sessionStorage.clear(); vi.setSystemTime(TODAY)
  await initializeCanonicalJournalFixture()
  const seeded = seededExistingPredecessorFixture()
  expect(seeded.previous).toEqual(cold.previous)
  expect(seeded.input.request).toEqual(cold.input.request)
  expect(seeded.input.readReview()).toEqual(cold.input.readReview())
  expect(localStorage.getItem(activePlanBetaStorageKey())).toBe(raw)
  expect(seeded.input.request.preparations).toBe(seeded.input.readReview().preparations)
  expect(seeded.input.request.preparations[0]!.candidate).toBe(seeded.input.request.generated.candidates[0])
  expect(seeded.previous).not.toBe(cold.previous)
  expect(seeded.input.readReview().retained).not.toBe(cold.input.readReview().retained)
  seeded.later.setTime(0)
  Reflect.set(seeded.input.readReview().policies[0]!, "revokedAtMs", 1)
  localStorage.clear(); vi.setSystemTime(TODAY)
  await initializeCanonicalJournalFixture()
  const fresh = seededExistingPredecessorFixture()
  expect(fresh.input.request).not.toBe(seeded.input.request)
  expect(fresh.input.readReview()).not.toBe(seeded.input.readReview())
  expect(fresh.later).toEqual(cold.later)
  expect(fresh.input.readReview()).toEqual(cold.input.readReview())
  vi.setSystemTime(new Date(fresh.later.getTime() + 100))
  expect((await saveSelectedMultiAdjustedSuccessorV3(fresh.input)).kind).toBe("rejected")
  expect(localStorage.getItem(activePlanBetaStorageKey())).toBe(raw)
  setActiveLocalAccount("isolated-owner")
  expect(readPlanBetaStateFromStorage([], [], fresh.retained).kind).toBe("missing")
  expect(() => seededExistingPredecessorFixture()).toThrow("empty guest scope")
  setActiveLocalAccount(null)
  expect(localStorage.getItem(activePlanBetaStorageKey())).toBe(raw)
})

it("opens the next cycle from the schedule and saves the exact current detail through final confirmation", async () => {
  // The predecessor is genuinely generated and saved cold in this case. Only
  // independently prepared JSON sources are cloned; the UI generates the next
  // frame once and the real provider reconstructs/checks them on every read.
  const first = withStorageControls(buildStorageMaterials(buildFixture()))
  const previous = await saveSelectedMultiAdjustedPlanV6(first)
  if (previous.kind !== "saved") throw Error("Initial save failed")
  const before = localStorage.getItem(activePlanBetaStorageKey())
  const materials = structuredClone(existingPredecessor)
  expect(previous.state.contentFingerprint).toBe(materials.previous.contentFingerprint)
  expect(previous.state).toEqual(materials.previous)
  expect(before).toBe(materials.raw)
  expect(first.readReview().retained[0]).toEqual(materials.retained[0])
  expect(materials.materials.request).not.toBe(existingPredecessor.materials.request)
  expect(materials.materials.review.preparations).toBe(materials.materials.request.preparations)
  const later = new Date(materials.laterMs)
  vi.setSystemTime(later)
  const f = { previous: previous.state, retained: materials.retained }
  const nextGeneration = vi.spyOn(planBetaFlow, "generateMultiAdjustedNextFrameV3FromDraft")
  const readSources = vi.fn(() => {
    const reviewed = materials.materials.review
    return { rpeBindings: reviewed.rpeBindings, policies: reviewed.policies,
      slots: reviewed.preparations.map(p => ({ address: p.address, source: p.source, experienceBand: p.experienceBand,
        initialReceipt: JSON.parse(p.rawSnapshot).receipt, explanations: [p.explanation] })) }
  })
  const runtime = createAssembledMultiPlanRuntimeV3({ readSources, readRetained: () => f.retained })
  const resolver = vi.fn(runtime.multiAdjustmentResolverV3!)
  render(React.createElement(PlanBeta, { ...runtime, multiAdjustmentResolverV3: resolver }))
  fireEvent.click(screen.getByRole("button", { name: "다음 훈련 주기 준비" }))
  expect(screen.getByRole("button", { name: "다음 계획 비교하기" })).toBeDisabled()
  fireEvent.click(screen.getByRole("radio", { name: "알고 있는 통증이나 이상이 없어요" }))
  fireEvent.click(screen.getByRole("button", { name: "다음 계획 비교하기" }))
  expect(nextGeneration).toHaveBeenCalledOnce()
  expect(nextGeneration.mock.calls[0]![0].expectedPredecessorFingerprint).toBe(previous.state.contentFingerprint)
  expect(screen.getByRole("heading", { name: "다음 계획을 비교해 주세요" })).toBeTruthy()
  expect(localStorage.getItem(activePlanBetaStorageKey())).toBe(before)
  fireEvent.click(screen.getAllByRole("button", { name: /구성 확인$/ })[0]!)
  expect(resolver).toHaveBeenCalledOnce()
    expect(readSources).toHaveBeenCalled()
  expect(screen.getByRole("heading", { name: "고른 훈련들로 다음 계획을 저장할까요?" })).toBeTruthy()
  expect(screen.getByRole("button", { name: "이 구성으로 계획 저장" })).toBeDisabled()
  fireEvent.click(screen.getByRole("checkbox", { name: "다음 날짜에도 이 훈련에 필요한 장소와 시간을 확보했어요" }))
  expect(localStorage.getItem(activePlanBetaStorageKey())).toBe(before)
  // React does not await the promise discarded by an onClick handler. Observe
  // the real locked save without mocking its result or skipping validation.
  const successorSave = vi.spyOn(multiPlanSuccessor, "saveSelectedMultiAdjustedSuccessorV3")
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "이 구성으로 계획 저장" }))
    expect(successorSave).toHaveBeenCalledOnce()
    const attempt = successorSave.mock.results[0]!
    expect(attempt.type).toBe("return")
    expect(await attempt.value).toMatchObject({ kind: "saved", predecessorFingerprint: f.previous.contentFingerprint })
  })
  expect(screen.getByRole("heading", { name: "내 훈련 일정" })).toBeTruthy()
  const current = readPlanBetaStateFromStorage([], [], f.retained)
  expect(current).toMatchObject({ kind: "multi_adjusted_v3_loaded", state: { selection: {
    continuation: { predecessorFingerprint: f.previous.contentFingerprint } } } })
  expect(localStorage.getItem(activePlanBetaStorageKey())).not.toBe(before)
  expect(readMultiAdjustedOriginalPlansV3(f.retained)).toMatchObject({ kind: "loaded", entries: [{ state: f.previous }] })
  expect(nextGeneration).toHaveBeenCalledOnce()
// This includes predecessor creation, archival, generation, exact rebind and locked save.
// CI run 34164472896 exceeded the default 5s; retain all assertions with a bounded integration timeout.
}, 30000)

it.each(["missing-provider", "invalid-provider", "review-required"])("preserves the current schedule when the next UI has %s", async scenario => {
  const f = seededExistingPredecessorFixture(), before = localStorage.getItem(activePlanBetaStorageKey())
  render(React.createElement(PlanBeta, { readMultiAdjustedEvidenceV3: () => f.retained,
    multiAdjustmentResolverV3: scenario === "missing-provider" ? undefined : () => null }))
  fireEvent.click(screen.getByRole("button", { name: "다음 훈련 주기 준비" }))
  fireEvent.click(screen.getByRole("radio", { name: scenario === "review-required"
    ? "통증·이상이 있거나 잘 모르겠어요" : "알고 있는 통증이나 이상이 없어요" }))
  fireEvent.click(screen.getByRole("button", { name: "다음 계획 비교하기" }))
  if (scenario === "missing-provider") {
    for (const button of screen.getAllByRole("button", { name: /구성 확인$/ })) expect(button).toBeDisabled()
  } else if (scenario === "invalid-provider") {
    fireEvent.click(screen.getAllByRole("button", { name: /구성 확인$/ })[0]!)
    expect(screen.getByRole("alert")).toHaveTextContent("훈련 구성과 근거를 확인하지 못했어요")
  } else {
    expect(screen.queryByRole("heading", { name: "다음 계획을 비교해 주세요" })).toBeNull()
    expect(screen.getByRole("alert")).toBeTruthy()
  }
  expect(localStorage.getItem(activePlanBetaStorageKey())).toBe(before)
  fireEvent.click(screen.getByRole("button", { name: "현재 일정으로" }))
  expect(screen.getByRole("heading", { name: "내 훈련 일정" })).toBeTruthy()
})

it("archives the actual predecessor before saving a multi-plan successor and preserves both readable originals", async () => {
  const f = seededExistingPredecessorFixture()
  const saved = await saveSelectedMultiAdjustedSuccessorV3(f.input)
  if (saved.kind !== "saved") throw Error(saved.code)
  expect(saved.state.selection.continuation?.predecessorFingerprint).toBe(f.previous.contentFingerprint)
  expect(readPlanBetaStateFromStorage([], [], f.retained)).toMatchObject({ kind: "multi_adjusted_v3_loaded", state: saved.state })
  expect(readMultiAdjustedOriginalPlansV3(f.retained)).toMatchObject({ kind: "loaded", entries: [{ state: f.previous }] })
  expect(saved.state.progress).toEqual([])
  expect(await saveSelectedMultiAdjustedSuccessorV3(f.input)).toMatchObject({ code: "STALE_BASE" })
})

it("enforces availability in selection and locked storage, retaining it in a readable original", async () => {
  const input = storageFixture(), review = input.readReview(), address = input.request.preparations[0]!.address
  const limit = { ...address, maximumSeconds: 239 }
  const request = { ...input.request, availabilityLimits: [limit] }
  expect(selectMultiAdjustedPlanV3(request, review.rpeBindings, review.policies, TODAY)).toMatchObject({ code: "AVAILABILITY_LIMIT_EXCEEDED" })
  expect((await saveSelectedMultiAdjustedPlanV6({ ...input, request })).kind).toBe("rejected")
  expect(localStorage.getItem(activePlanBetaStorageKey())).toBeNull()
  const saved = await saveSelectedMultiAdjustedPlanV6({ ...input, request: { ...request, availabilityLimits: [{ ...limit, maximumSeconds: 240 }] } })
  if (saved.kind !== "saved") throw Error(saved.code)
  expect(saved.state.selection.availabilityLimits).toEqual([{ ...address, maximumSeconds: 240 }])
  expect(readStoredMultiAdjustedPlanV6(saved.state, review.retained, TODAY).kind).toBe("loaded")
  const { contentFingerprint: _hash, ...content } = { ...saved.state.selection, availabilityLimits: [limit] }
  const tampered = { ...content, contentFingerprint: canonicalJsonFingerprint("trainoracle.multi-plan-selection.v3", content) }
  expect(readSelectedMultiAdjustedPlanV3(tampered, review.retained[0]!, TODAY).kind).toBe("rejected")
})

it("offers optional per-slot limits, blocks invalid or short input, and saves explicit available time", async () => {
  const input = storageFixture(), onSaved = vi.fn(), address = input.request.preparations[0]!.address
  render(React.createElement(MultiAdjustedPlanApplyReviewV3, { seed: input.request, readReview: input.readReview,
    locks: input.locks, isCurrentDraft: input.isCurrentDraft, onSaved, onCancel: vi.fn() }))
  const detail = screen.getByText("가능 시간 정하기 · 선택").closest("details")!
  detail.open = true
  const field = screen.getByRole("textbox", { name: `${isoShift(input.request.preparations[0]!.startDate, address.day - 1)} · ${address.slot === "AM" ? "오전" : "오후"} 가능 시간 (분)` })
  const save = screen.getByRole("button", { name: "이 구성으로 계획 저장" })
  expect(save).toBeEnabled()
  fireEvent.change(field, { target: { value: "1" } })
  expect(save).toBeDisabled()
  expect(screen.getByRole("alert")).toHaveTextContent("가능 시간을 넘어요")
  fireEvent.change(field, { target: { value: "숫자 아님" } })
  expect(field).toHaveAttribute("aria-invalid", "true")
  expect(save).toBeDisabled()
  fireEvent.change(field, { target: { value: "" } })
  expect(save).toBeEnabled()
  fireEvent.change(field, { target: { value: "4" } })
  expect(save).toBeEnabled()
  await act(async () => { fireEvent.click(save) })
  expect(onSaved).toHaveBeenCalledOnce()
  expect(onSaved.mock.calls[0]![0].selection.availabilityLimits).toEqual([{ ...address, maximumSeconds: 240 }])
  expect(readPlanBetaStateFromStorage([], [], input.readReview().retained).kind).toBe("multi_adjusted_v3_loaded")
})

it("keeps available time when going back to edit and asks before discarding it", () => {
  const input = storageFixture(), onCancel = vi.fn()
  render(React.createElement(MultiAdjustedPlanEditFlowV3, { seed: input.request, readReview: input.readReview,
    readReviewForEdits: () => input.readReview(), locks: input.locks, isCurrentDraft: input.isCurrentDraft,
    onSaved: vi.fn(), onCancel }))
  fireEvent.click(screen.getByRole("button", { name: "전체 확인으로" }))
  screen.getByText("가능 시간 정하기 · 선택").closest("details")!.open = true
  fireEvent.change(screen.getAllByRole("textbox", { name: /가능 시간 \(분\)/ })[0]!, { target: { value: "30" } })
  fireEvent.click(screen.getByRole("button", { name: "후보로 돌아가기" }))
  fireEvent.click(screen.getByRole("button", { name: "전체 확인으로" }))
  screen.getByText("가능 시간 정하기 · 선택").closest("details")!.open = true
  expect(screen.getAllByRole("textbox", { name: /가능 시간 \(분\)/ })[0]!).toHaveValue("30")
  fireEvent.click(screen.getByRole("button", { name: "후보로 돌아가기" }))
  fireEvent.click(screen.getByRole("button", { name: "후보로 돌아가기" }))
  expect(screen.getByRole("alertdialog")).toHaveTextContent("변경안을 버리고 돌아갈까요?")
  expect(onCancel).not.toHaveBeenCalled()
  expect(localStorage.getItem(activePlanBetaStorageKey())).toBeNull()
})

it.each(["initial", "successor"])("requires explicit final confirmation in the %s multi-plan review screen", async mode => {
  const successor = mode === "successor" ? seededExistingPredecessorFixture() : null
  const input = successor?.input ?? storageFixture()
  const before = localStorage.getItem(activePlanBetaStorageKey()), onSaved = vi.fn(), onCancel = vi.fn()
  const props = { seed: input.request, readReview: input.readReview, locks: input.locks,
    isCurrentDraft: input.isCurrentDraft, onSaved, onCancel,
    expectedPredecessorFingerprint: successor?.previous.contentFingerprint,
    cycleDraft: successor?.input.cycleDraft }
  render(React.createElement(MultiAdjustedPlanApplyReviewV3, props))
  expect(screen.getAllByRole("region", { name: "훈련 내용 변경" })).toHaveLength(input.request.preparations.length)
  expect(screen.getAllByText("전체 방법 비교")).toHaveLength(input.request.preparations.length)
  expect(localStorage.getItem(activePlanBetaStorageKey())).toBe(before)
  fireEvent.click(screen.getByRole("button", { name: "후보로 돌아가기" }))
  expect(onCancel).toHaveBeenCalledOnce()
  expect(onSaved).not.toHaveBeenCalled()
  expect(localStorage.getItem(activePlanBetaStorageKey())).toBe(before)
  cleanup()
  render(React.createElement(MultiAdjustedPlanApplyReviewV3, props))
  if (successor) fireEvent.click(screen.getByRole("checkbox", { name: "다음 날짜에도 이 훈련에 필요한 장소와 시간을 확보했어요" }))
  await act(async () => { fireEvent.click(screen.getByRole("button", { name: "이 구성으로 계획 저장" })) })
  expect(onSaved).toHaveBeenCalledOnce()
  expect(readPlanBetaStateFromStorage([], [], input.readReview().retained)).toMatchObject({ kind: "multi_adjusted_v3_loaded", state: onSaved.mock.calls[0]![0] })
})

it("changes one MAIN to a structurally different set method and preserves its exact recovery explanation through save", async () => {
  const input = storageFixture(undefined, TODAY, "2026-09-08", true), initialReview = input.readReview()
  let latestReview = initialReview
  const onSaved = vi.fn()
  render(React.createElement(MultiAdjustedPlanEditFlowV3, { seed: input.request, readReview: input.readReview, locks: input.locks,
    readReviewForEdits: (request, changes) => {
      const preparations = request.preparations.map(p => {
        const change = changes.find(c => c.address.day === p.address.day && c.address.slot === p.address.slot)
        if (!change) return p as RpeAdjustedSlotInputV3
        const source = p.source as RpeAdjustedSlotInputV3["source"]
        const offer = prepareUnanchoredAdjustmentOfferV3(source)
        if (offer.kind !== "available") throw Error(offer.code)
        const explanation = { ...p.explanation, configuration: change.receipt.after.configuration,
          version: "TEST-SET-2", recoveryRationale: "시험: 반복 사이 걷기 30초, 세트 사이 정지 120초",
          sequenceContentIdentity: sequenceV3ContentIdentity(change.receipt.after.sequence), nodeIds: ["sets", "work"] }
        const snapshot = createAdjustedMethodSnapshotV3({ authority: offer.authority, current: offer.current,
          receipt: change.receipt, contextKey: offer.contextKey, nowMs: TODAY.getTime(),
          scope: resolveQualityCandidateScope(p.candidate, p.address, p.startDate)!, explanation })
        if (snapshot.kind !== "prepared") throw Error(snapshot.code)
        return { ...p, source, explanation, rawSnapshot: JSON.stringify(snapshot.snapshot) } as RpeAdjustedSlotInputV3
      })
      const rpeBindings = preparations.map((p, i) => {
        const scope = rpeSourceBindingScopeV3(p)
        if (scope.kind !== "scope") throw Error(scope.code)
        return { ...initialReview.rpeBindings[0]!, bindingId: `SET-TEST-${i}`, scopeFingerprint: scope.scopeFingerprint }
      }).filter((binding, i, all) => all.findIndex(b => b.scopeFingerprint === binding.scopeFingerprint) === i)
      const scope = multiAdjustedPlanReviewScopeV3(preparations, preparations[0]!.experienceBand, rpeBindings)
      if (scope.kind !== "scope") throw Error(scope.code)
      const policies = [{ ...initialReview.policies[0]!, scopeFingerprint: scope.scopeFingerprint }]
      const assembled = assembleReviewedMultiMaterialsV3({ candidate: preparations[0]!.candidate,
        startDate: preparations[0]!.startDate, experienceBand: preparations[0]!.experienceBand,
        changes, rpeBindings, policies, retained: [],
        slots: preparations.map(p => {
          const original = initialReview.preparations.find(i => i.address.day === p.address.day && i.address.slot === p.address.slot)!
          return { address: p.address, source: p.source, experienceBand: p.experienceBand,
            initialReceipt: JSON.parse(original.rawSnapshot).receipt, explanations: [p.explanation] }
        }) }, TODAY)
      if (assembled.kind !== "prepared") throw Error(assembled.code)
      latestReview = assembled.review as typeof initialReview
      return latestReview
    }, isCurrentDraft: () => true, onSaved, onCancel: vi.fn() }))
  fireEvent.click(screen.getAllByRole("button", { name: "이 훈련 구성 바꾸기" })[0]!)
  const setMethodLabel = "인터벌 · Intervals · 2 sets × (2 × 30s @ TEST_ONLY · r30s Walk) · R2min Stand"
  fireEvent.click(screen.getByText("훈련 목록·다른 설정"))
  expect(screen.queryByRole("radio", { name: setMethodLabel })).toBeNull()
  fireEvent.click(screen.getByRole("button", { name: "다른 검토된 구성 보기" }))
  expect(screen.getByRole("radio", { name: setMethodLabel })).toBeVisible()
  fireEvent.click(screen.getByRole("radio", { name: setMethodLabel }))
  fireEvent.click(screen.getByRole("button", { name: "기본 선택지만 보기" }))
  expect(screen.getByRole("radio", { name: setMethodLabel })).toBeChecked()
  expect(screen.getByRole("dialog", { name: "훈련 바꾸기" })).toHaveAccessibleDescription(/\d{4}-\d{2}-\d{2} · (오전|오후)/)
  await act(async () => { fireEvent.click(screen.getByRole("button", { name: "변경안 적용" })) })
  expect(localStorage.getItem(activePlanBetaStorageKey())).toBeNull()
  expect(screen.getByRole("status").textContent).toBe("변경한 주요 훈련 1개 · 아직 저장하지 않았어요.")
  const unsavedUnload = new Event("beforeunload", { cancelable: true })
  window.dispatchEvent(unsavedUnload)
  expect(unsavedUnload.defaultPrevented).toBe(true)
  fireEvent.click(screen.getByRole("button", { name: "후보로 돌아가기" }))
  expect(screen.getByRole("alertdialog", { name: "변경안을 버리고 돌아갈까요?" })).toBeTruthy()
  fireEvent.click(screen.getByRole("button", { name: "취소" }))
  expect(screen.queryByRole("alertdialog")).toBeNull()
  expect(localStorage.getItem(activePlanBetaStorageKey())).toBeNull()
  expect(screen.getByRole("status").textContent).toContain("변경한 주요 훈련 1개")
  fireEvent.click(screen.getByRole("button", { name: "전체 확인으로" }))
  await act(async () => { fireEvent.click(screen.getByRole("button", { name: "이 구성으로 계획 저장" })) })
  expect(onSaved).toHaveBeenCalledOnce()
  const read = readPlanBetaStateFromStorage([], [], latestReview.retained)
  const savedUnload = new Event("beforeunload", { cancelable: true })
  window.dispatchEvent(savedUnload)
  expect(savedUnload.defaultPrevented).toBe(false)
  if (read.kind !== "multi_adjusted_v3_loaded") throw Error("Saved set plan is unreadable")
  const adjusted = read.state.selection.activePlan.sessions.filter(s => s.prescription.kind === "ADJUSTED_METHOD_V3")
  const first = adjusted[0]!.prescription
  if (first.kind !== "ADJUSTED_METHOD_V3") throw Error("Missing first MAIN")
  expect(first.projection.structuralTotals.main).toMatchObject({ workSeconds: 120, recoverySeconds: 180 })
  expect(first.snapshot.receipt.after.configuration.configurationId).toBe("C2")
  for (const other of adjusted.slice(1)) {
    if (other.prescription.kind !== "ADJUSTED_METHOD_V3") throw Error("Missing other MAIN")
    expect(other.prescription.snapshot.receipt.after.configuration.configurationId).toBe("C1")
    expect(other.prescription.projection.structuralTotals.main).toMatchObject({ workSeconds: 120, recoverySeconds: 120 })
  }
  expect(read.explanations[0]!.explanation.recoveryRationale).toBe("시험: 반복 사이 걷기 30초, 세트 사이 정지 120초")
}, 45000)

it("stages one addressed editor receipt without replacing the other MAIN and saves only after the final screen", async () => {
  const input = storageFixture(), first = input.request.preparations[0]!, snapshot = JSON.parse(first.rawSnapshot)
  const staged = stageMultiAdjustmentV3(input.request, { address: first.address, receipt: snapshot.receipt }, snapshot.receipt.after, input.readReview(), TODAY)
  if (staged.kind !== "staged") throw Error(staged.code)
  expect(staged.request.preparations.slice(1)).toEqual(input.request.preparations.slice(1))
  expect(stageMultiAdjustmentV3(input.request, { address: { day: 999, slot: "AM" }, receipt: snapshot.receipt }, snapshot.receipt.after, input.readReview(), TODAY)).toMatchObject({ code: "INVALID_MULTI_EDIT_ADDRESS" })
  const onSaved = vi.fn()
  render(React.createElement(MultiAdjustedPlanEditFlowV3, { seed: input.request, readReview: input.readReview, locks: input.locks,
    readReviewForEdits: request => ({ ...input.readReview(), preparations: request.preparations }),
    isCurrentDraft: () => true, onSaved, onCancel: vi.fn() }))
  expect(screen.getAllByRole("region", { name: "고른 주요 훈련" })).toHaveLength(input.request.preparations.length)
  fireEvent.click(screen.getAllByRole("button", { name: "이 훈련 구성 바꾸기" })[0]!)
  const currentMethodLabel = "인터벌 · Intervals · 3 × 40s @ TEST_ONLY · r60s Stand"
  fireEvent.click(screen.getByText("훈련 목록·다른 설정"))
  expect(screen.getByRole("radio", { name: currentMethodLabel })).toBeVisible()
  expect(screen.getByRole("radio", { name: currentMethodLabel })).toBeChecked()
  fireEvent.click(screen.getByRole("radio", { name: currentMethodLabel }))
  await act(async () => { fireEvent.click(screen.getByRole("button", { name: "변경안 적용" })) })
  fireEvent.click(screen.getAllByRole("button", { name: "이 훈련 구성 바꾸기" })[0]!)
  fireEvent.click(screen.getByText("훈련 목록·다른 설정"))
  expect(screen.getByRole("radio", { name: currentMethodLabel })).toBeVisible()
  expect(screen.getByRole("radio", { name: currentMethodLabel })).toBeChecked()
  await act(async () => { fireEvent.click(screen.getByRole("button", { name: "변경안 적용" })) })
  expect(localStorage.getItem(activePlanBetaStorageKey())).toBeNull()
  fireEvent.click(screen.getByRole("button", { name: "전체 확인으로" }))
  expect(onSaved).not.toHaveBeenCalled()
  await act(async () => { fireEvent.click(screen.getByRole("button", { name: "이 구성으로 계획 저장" })) })
  expect(onSaved).toHaveBeenCalledOnce()
})

it.each(["archive-expiry", "active-expiry", "active-other-writer"])("rolls back own successor writes for %s", async scenario => {
  const f = seededExistingPredecessorFixture(), key = activePlanBetaStorageKey(), before = localStorage.getItem(key)
  const original = Storage.prototype.setItem
  let injected = false
  vi.spyOn(Storage.prototype, "setItem").mockImplementation(function(this: Storage, name, value) {
    original.call(this, name, value)
    const target = scenario === "archive-expiry" ? name.includes("multi-adjusted-plan-originals") : name === key
    if (target && !injected) {
      injected = true
      if (scenario === "active-other-writer") original.call(this, key, "OTHER_WRITER")
      else vi.setSystemTime(new Date(f.later.getTime() + 100))
    }
  })
  expect(await saveSelectedMultiAdjustedSuccessorV3(f.input)).toMatchObject({ code: scenario === "active-other-writer" ? "PLAN_STORAGE_STATE_UNCERTAIN" : "SUCCESSOR_STORAGE_WRITE_FAILED" })
  expect(injected).toBe(true)
  expect(localStorage.getItem(key)).toBe(scenario === "active-other-writer" ? "OTHER_WRITER" : before)
  expect(readMultiAdjustedOriginalPlansV3(f.retained)).toMatchObject({ kind: "loaded", entries: [] })
})

it.each(["expiry", "other-writer"])("handles %s during a real multi-plan write without overwriting another writer", async change => {
  const input = storageFixture(), original = Storage.prototype.setItem, key = activePlanBetaStorageKey()
  let injected = false
  vi.spyOn(Storage.prototype, "setItem").mockImplementation(function(this: Storage, name, value) {
    original.call(this, name, value)
    if (name === key && !injected) {
      injected = true
      if (change === "expiry") vi.setSystemTime(new Date(TODAY.getTime() + 100))
      else original.call(this, key, "OTHER_WRITER")
    }
  })
  const result = await saveSelectedMultiAdjustedPlanV6(input)
  expect(injected).toBe(true)
  expect(result).toMatchObject({ code: change === "expiry" ? "PLAN_STORAGE_WRITE_FAILED" : "PLAN_STORAGE_STATE_UNCERTAIN" })
  expect(localStorage.getItem(key)).toBe(change === "expiry" ? null : "OTHER_WRITER")
})

it("rejects account changes while waiting for the multi-plan lock", async () => {
  const input = storageFixture(), key = activePlanBetaStorageKey()
  expect(await saveSelectedMultiAdjustedPlanV6({ ...input, locks: { request: async (_n, _o, callback) => {
    setActiveLocalAccount("other"); return callback({})
  } } })).toMatchObject({ code: "STALE_CANDIDATE_SELECTION" })
  expect(localStorage.getItem(key)).toBeNull()
  expect(localStorage.getItem(activePlanBetaStorageKey())).toBeNull()
})
it("requires a matching binding review and rejects expiration, relocation and changed experience", () => {
  const { inputs, bindings } = fixture(), input = inputs[0]!
  expect(prepareRpeAdjustedSlotV3(input)).toMatchObject({ kind: "unavailable", code: "RPE_SOURCE_BINDING_REVIEW_REQUIRED" })
  expect(prepareRpeAdjustedSlotV3(input, bindings.map(b => ({ ...b, expiresAtMs: 149 }))).kind).toBe("unavailable")
  expect(prepareRpeAdjustedSlotV3({ ...input, rawSnapshot: inputs[1]!.rawSnapshot }, bindings).kind).toBe("unavailable")
  expect(prepareRpeAdjustedSlotV3({ ...input, experienceBand: "NEW_TO_RUNNING" }, bindings).kind).toBe("unavailable")
  expect(prepareMultiAdjustedPlanCandidateV3([input, input], bindings)).toMatchObject({ code: "DUPLICATE_ADJUSTED_SLOT" })
})

it("requires a separate exact whole-plan review even when all individual bindings are accepted", () => {
  const { inputs, bindings } = fixture(), experience = inputs[0]!.experienceBand
  const scope = multiAdjustedPlanReviewScopeV3(inputs, experience, bindings)
  if (scope.kind !== "scope") throw Error(scope.code)
  expect(checkMultiAdjustedPlanReviewV3(inputs, experience, bindings)).toMatchObject({ code: "MULTI_PLAN_CONFIGURATION_REVIEW_REQUIRED" })
  const policy = { scopeVersion: "MULTI_STRUCTURAL_V3" as const, policyId: "TEST", version: "1", scopeFingerprint: scope.scopeFingerprint,
    configurationReviewRef: "TEST-C", exposureReviewRef: "TEST-E", interactionReviewRef: "TEST-I", safetyReviewRef: "TEST-S",
    validFromMs: TODAY.getTime() - 50, expiresAtMs: TODAY.getTime() + 50, revokedAtMs: null }
  const result = checkMultiAdjustedPlanReviewV3(inputs, experience, bindings, [policy])
  expect(result).toMatchObject({ kind: "reviewed_scope", executionAuthority: "NONE" })
  expect(checkMultiAdjustedPlanReviewV3([...inputs].reverse(), experience, bindings, [policy])).toEqual(result)
  expect(checkMultiAdjustedPlanReviewV3(inputs.slice(0, 1), experience, bindings, [policy]).kind).toBe("unavailable")
  expect(checkMultiAdjustedPlanReviewV3(inputs, experience, bindings, [{ ...policy, revokedAtMs: 140 }]).kind).toBe("unavailable")
  expect(checkMultiAdjustedPlanReviewV3(inputs, experience, bindings, [policy, policy])).toMatchObject({ code: "AMBIGUOUS_MULTI_PLAN_REVIEW" })
  expect(checkMultiAdjustedPlanReviewV3(inputs, "NEW_TO_RUNNING", bindings, [policy])).toMatchObject({ code: "SOURCE_EXPERIENCE_MISMATCH" })
})

it("selects a real multi-slot candidate only after explicit action and current whole-plan review, without writing", () => {
  const { inputs, bindings, generated } = fixture()
  const scope = multiAdjustedPlanReviewScopeV3(inputs, inputs[0]!.experienceBand, bindings)
  if (scope.kind !== "scope") throw Error(scope.code)
  const policy = { scopeVersion: "MULTI_STRUCTURAL_V3" as const, policyId: "TEST", version: "1", scopeFingerprint: scope.scopeFingerprint,
    configurationReviewRef: "TEST-C", exposureReviewRef: "TEST-E", interactionReviewRef: "TEST-I", safetyReviewRef: "TEST-S",
    validFromMs: TODAY.getTime() - 50, expiresAtMs: TODAY.getTime() + 50, revokedAtMs: null }
  const request = { action: "USER_EXPLICIT" as const, preparations: inputs, generated: generated.generated, gate: generated.gate,
    intake: generated.intake, athleteEvidence: generated.athleteEvidence, currentCheck: "NO_KNOWN_RISK" as const,
    expectedCandidateFingerprint: scope.candidate.contentFingerprint }
  const write = vi.spyOn(Storage.prototype, "setItem")
  const before = { ...localStorage }
  const result = selectMultiAdjustedPlanV3(request, bindings, [policy], TODAY)
  expect(result).toMatchObject({ kind: "selected_multi_adjusted", storageState: "NOT_SAVED" })
  expect(write.mock.calls.every(([key]) => key === "__to_probe__")).toBe(true)
  expect({ ...localStorage }).toEqual(before)
  expect(selectMultiAdjustedPlanV3({ ...request, currentCheck: "REVIEW_REQUIRED" }, bindings, [policy], TODAY).kind).not.toBe("selected_multi_adjusted")
  expect(selectMultiAdjustedPlanV3({ ...request, expectedCandidateFingerprint: "changed" }, bindings, [policy], TODAY)).toMatchObject({ code: "ADJUSTED_SELECTION_CHANGED" })
  expect(selectMultiAdjustedPlanV3(request, bindings, [policy], new Date(TODAY.getTime() + 100)).kind).not.toBe("selected_multi_adjusted")
  if (result.kind !== "selected_multi_adjusted") throw Error(result.code)
  const evidence = { slots: inputs.map(i => ({ address: i.address, authority: i.source.authority, explanation: i.explanation })),
    rpeBindings: bindings, policies: [policy] }
  const future = new Date(TODAY.getTime() + 1000)
  expect(readSelectedMultiAdjustedPlanV3(result.state, evidence, future)).toMatchObject({ kind: "read_only", executionAuthority: "NONE", state: result.state })
  expect(readSelectedMultiAdjustedPlanV3(result.state, { ...evidence, slots: evidence.slots.slice(1) }, future).kind).not.toBe("read_only")
  const tampered = structuredClone(result.state)
  const changed = tampered.activePlan.sessions.find(s => s.prescription.kind === "ADJUSTED_METHOD_V3")!
  if (changed.prescription.kind !== "ADJUSTED_METHOD_V3") throw Error("No adjusted slot")
  const altered = { ...tampered, activePlan: { ...tampered.activePlan, sessions: tampered.activePlan.sessions.map(s => s === changed
    ? { ...s, prescription: { ...changed.prescription, projectionFingerprint: "changed" } } : s) } }
  const { contentFingerprint: _fingerprint, ...content } = altered
  const forged = { ...content, contentFingerprint: canonicalJsonFingerprint("trainoracle.multi-plan-selection.v3", content) }
  expect(readSelectedMultiAdjustedPlanV3(forged, evidence, future)).toMatchObject({ code: "MULTI_PLAN_CONTENT_MISMATCH" })
  const read = vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => { throw Error("No live storage in historical read") })
  expect(readSelectedMultiAdjustedPlanV3(result.state, evidence, future).kind).toBe("read_only")
  expect(read).not.toHaveBeenCalled()
})
