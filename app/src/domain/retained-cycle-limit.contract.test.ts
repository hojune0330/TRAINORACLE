import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { saveSelectedPlanCandidate } from "../screens/plan-beta/plan-selection"
import { initializeCanonicalJournalFixture } from "../test/canonical-journal-fixture"
import { applyActivePlanEdit, prepareCurrentActivePlanEdit } from "./active-plan-edit-store"
import { readCatalogCycleDraftSource } from "./catalog-cycle-draft"
import { answerArchivedPain, ARCHIVED_PAIN_ANSWERS_KEY, unansweredArchivedPain } from "./archived-pain-review"
import { linkedEvidence, linkedRest } from "./coach-observation.test-fixture"
import { isoShift } from "./dates"
import { parseJournalEntryForWrite, type PostSessionEntry } from "./journal-schema"
import { JOURNAL_STORAGE_KEY } from "./journal-storage-keys"
import { generatePlanFromDraft } from "./plan-beta-flow"
import type { PlanBetaIntake, PlanBetaStateV3 } from "./plan-beta-schema"
import { archiveAndClearActivePlan, loadVersionedPlanBetaState, readArchivedOriginalPlans, savePlanProgressWithLock } from "./plan-beta-store"
import * as policy from "./repeated-above-policy"
import { retainedLimitReview, retainedLimitSource } from "./retained-cycle-limit"

async function resetStorage() {
  localStorage.clear()
  sessionStorage.clear()
  await initializeCanonicalJournalFixture()
}

beforeEach(async () => {
  await resetStorage()
  vi.useFakeTimers({ toFake: ["Date"] })
})
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks() })

function week(startDate: string, days = [1, 3, 4, 6]): PlanBetaIntake {
  return { startDate, eventGroup: "FIVE_K", eventDistanceM: 5000, competitionDivision: "OPEN",
    experienceBand: "DEVELOPING", availableDayCount: 4, requestedFrameLength: 7,
    trainingFocus: "VO2_INTENT", secondSessionMode: "SINGLE_SESSION_ONLY", trainingTimePreference: "EVENING",
    selectedDetailedTemplateRef: null, personalSchedule: { startDate, days: days.map(day =>
      ({ date: isoShift(startDate, day - 1), slot: "PM", maxMinutes: 60 })) } }
}

function write(...entries: PostSessionEntry[]) {
  const rows = entries.map(entry => ({ captureDepth: "QUICK", objectiveDataState: "WAITING", ...entry }))
  for (const row of rows) expect(parseJournalEntryForWrite(row)).not.toBeNull()
  localStorage.setItem(JOURNAL_STORAGE_KEY, JSON.stringify(rows))
}

async function start(startDate: string, previous?: PlanBetaStateV3, intake = week(startDate)) {
  vi.setSystemTime(new Date(startDate + "T03:00:00Z"))
  const draft = generatePlanFromDraft(intake, "NO_KNOWN_RISK", undefined, undefined, undefined, previous)
  if (draft.kind !== "generated") throw Error(draft.code)
  const saved = await saveSelectedPlanCandidate({ candidateId: draft.generated.candidates[0].candidateId, startDate },
    draft.generated, draft.gate, draft.intake, draft.athleteEvidence, () => true, previous, draft.cycleDraft)
  if (saved.kind !== "saved" || saved.state.version !== 3) throw Error(saved.kind)
  return saved.state
}

async function editEasy(before: PlanBetaStateV3, day: number) {
  const edit = await prepareCurrentActivePlanEdit({ action: "CATALOG", source: { day, slot: "PM" },
    catalogId: "P-BASE-C-1200", inputs: { eventDistanceM: 5000, experience: "DEVELOPING", availableSeconds: null,
      confirmedRequirements: [], fiveK: null, segmentPaces: [] }, unstartedConfirmed: true, noFixedFutureCommitments: true })
  if (edit.kind !== "ready") throw Error(edit.message)
  const result = await applyActivePlanEdit(edit.proposal, true)
  if (result.kind !== "applied") throw Error(result.message)
  expect(result.state.generatedAt).toBe(before.generatedAt)
  expect(result.state.activePlan.candidateId).not.toBe(before.activePlan.candidateId)
  return result.state
}

async function archivedEdit(progress?: "RESTED" | "PAIN_CHECKIN", editAfterMain = false) {
  const first = await start("2027-01-04")
  const prior = linkedEvidence(first, 9, "2027-01-10T03:00:00Z")
  localStorage.setItem(JOURNAL_STORAGE_KEY, JSON.stringify(prior))
  // Recreate an old accepted reduction only. Edit, archive and restart under today's policy.
  const legacy = vi.spyOn(policy, "LOWER_AFTER_REPEATED_ABOVE", "get").mockReturnValue(true)
  const before = await start("2027-01-11", first)
  legacy.mockRestore()
  expect(policy.LOWER_AFTER_REPEATED_ABOVE).toBe(false)
  const easy = before.activePlan.sessions.find(s => s.role === "EASY" && (!editAfterMain || s.day === 4))!
  vi.setSystemTime(new Date(editAfterMain ? "2027-01-14T03:00:00Z" : "2027-01-11T04:00:00Z"))
  const beforeEdit = linkedEvidence(before, 9, "2027-01-13T12:00:00Z")[0]!
  if (editAfterMain) write(...prior, beforeEdit)
  let after = await editEasy(before, easy.day)
  const now = linkedEvidence(after, 9, "2027-01-17T03:00:00Z")
  if (editAfterMain) now[0] = beforeEdit
  expect(now).toHaveLength(2)
  vi.setSystemTime(new Date("2027-01-18T03:00:00Z"))
  write(...prior, ...now)
  if (progress) {
    await savePlanProgressWithLock(after.activePlan.candidateId, { sessionDay: 6, sessionSlot: "PM", state: progress })
    const current = loadVersionedPlanBetaState()
    if (current?.version !== 3) throw Error("Missing V3 plan")
    after = current
    expect(generatePlanFromDraft(week("2027-01-18"), "NO_KNOWN_RISK", undefined, undefined, undefined, after))
      .toMatchObject(progress === "RESTED" ? { kind: "rejected", code: "CYCLE_EXECUTION_CONFLICT" }
        : { kind: "blocked", code: "RECENT_JOURNAL_REQUIRES_REVIEW" })
  }
  expect(archiveAndClearActivePlan(after).ok).toBe(true)
  const history = readArchivedOriginalPlans()
  if (history.kind !== "loaded") throw Error(history.kind)
  expect(history.plans.map(p => p.activePlan.candidateId)).toContain(before.activePlan.candidateId)
  return { plans: history.plans, before, after, prior, now }
}

it("일요일을 쉬었다고 직접 기록하면 다음 훈련은 화요일, 완료나 미확인은 수요일이다", async () => {
  const first = await start("2027-01-04", undefined, week("2027-01-04", [1, 3, 5, 7]))
  const entries = linkedEvidence(first, 7, "2027-01-10T12:00:00Z")
  expect(entries.map(e => e.date)).toEqual(["2027-01-06", "2027-01-10"])
  vi.setSystemTime(new Date("2027-01-11T03:00:00Z"))
  const next = week("2027-01-11", [1, 2, 3, 6])
  const plan = () => {
    const result = generatePlanFromDraft(next, "NO_KNOWN_RISK", undefined, undefined, undefined, first)
    if (result.kind !== "generated") throw Error(result.code)
    return result
  }
  const days = () => plan().generated.candidates[0].sessions.filter(s => s.role === "QUALITY").map(s => s.day)
  write(...entries)
  expect(days()).toEqual([3, 6])
  write(entries[0]!)
  expect(days()).toEqual([3, 6])
  write(entries[0]!, linkedRest(entries[1]!))
  const preview = plan()
  expect(days()).toEqual([2, 6])
  write(entries[0]!, linkedRest(entries[1]!), { ...linkedRest(entries[1]!), id: "another-device" })
  expect(days()).toEqual([2, 6])
  write(...entries)
  const stale = await saveSelectedPlanCandidate({ candidateId: preview.generated.candidates[0].candidateId, startDate: next.startDate! },
    preview.generated, preview.gate, preview.intake, preview.athleteEvidence, () => true, first, preview.cycleDraft)
  expect(stale.kind).not.toBe("saved")
  expect(loadVersionedPlanBetaState()?.generatedAt).toBe(first.generatedAt)
  const saved = await start("2027-01-11", first, next)
  expect(saved.activePlan.sessions.filter(s => s.role === "QUALITY").map(s => s.day)).toEqual([3, 6])
}, 30000)

it("감량한 훈련의 수행과 휴식 표시가 다르면 보관 후에도 늘리지 않는다", async () => {
  const { now, prior } = await archivedEdit("RESTED")
  const restart = () => generatePlanFromDraft(week("2027-01-18"), "NO_KNOWN_RISK")
  expect(restart()).toMatchObject({ kind: "rejected", code: "CYCLE_EXECUTION_CONFLICT" })
  write(...prior, now[0]!, linkedRest(now[1]!))
  expect(restart().kind).toBe("generated")
}, 30000)

it("보관한 감량 주기의 통증은 직접 답해야 풀리고, 힘들었던 기록은 그대로 남는다", async () => {
  const { prior, now } = await archivedEdit("PAIN_CHECKIN")
  const restart = (trainingFocus: PlanBetaIntake["trainingFocus"] = "VO2_INTENT", day = "2027-01-18") => {
    vi.setSystemTime(new Date(day + "T03:00:00Z"))
    return generatePlanFromDraft({ ...week(day), trainingFocus }, "NO_KNOWN_RISK")
  }
  const asks = { kind: "blocked", code: "ARCHIVED_PAIN_UNANSWERED" }
  expect(restart()).toMatchObject(asks)
  expect(restart("LT_INTENT")).toMatchObject(asks)
  expect(restart("VO2_INTENT", "2028-01-18")).toMatchObject(asks)
  const history = JSON.stringify(readArchivedOriginalPlans()), signals = unansweredArchivedPain()
  expect(signals.map(s => s.date)).toEqual(["2027-01-16"])
  expect(answerArchivedPain(signals, "RECOVERED")).toBe(true)
  // The answer clears the pain question, not the two hard results.
  expect(restart()).toMatchObject({ kind: "rejected", code: "CYCLE_MAIN_REVIEW" })
  write(...prior, now[0]!, { ...now[1]!, rpe: 7 })
  expect(restart().kind).toBe("generated")
  expect(JSON.stringify(readArchivedOriginalPlans())).toBe(history)
}, 30000)

it("일반 계획도 보관만으로 통증이 풀리지 않고, 저장 직전에 다시 확인한다", async () => {
  const mark = async (startDate: string) => {
    const plan = await start(startDate)
    await savePlanProgressWithLock(plan.activePlan.candidateId, { sessionDay: 6, sessionSlot: "PM", state: "PAIN_CHECKIN" })
    const current = loadVersionedPlanBetaState()
    if (current?.version !== 3) throw Error("Missing V3 plan")
    return current
  }
  const old = await mark("2027-01-04")
  vi.setSystemTime(new Date("2027-01-11T03:00:00Z"))
  expect(archiveAndClearActivePlan(old).ok).toBe(true)
  const restart = () => generatePlanFromDraft(week("2027-01-11"), "NO_KNOWN_RISK")
  expect(restart()).toMatchObject({ kind: "blocked", code: "ARCHIVED_PAIN_UNANSWERED" })
  expect(generatePlanFromDraft(week("2027-01-11"), "REVIEW_REQUIRED")).toMatchObject({ code: "CURRENT_CHECK_REQUIRES_REVIEW" })
  expect(answerArchivedPain(unansweredArchivedPain(), "MISTAKE")).toBe(true)
  const draft = restart()
  if (draft.kind !== "generated") throw Error(draft.code)
  const answers = localStorage.getItem(ARCHIVED_PAIN_ANSWERS_KEY)!
  const save = () => saveSelectedPlanCandidate({ candidateId: draft.generated.candidates[0].candidateId, startDate: "2027-01-11" },
    draft.generated, draft.gate, draft.intake, draft.athleteEvidence)
  localStorage.setItem(ARCHIVED_PAIN_ANSWERS_KEY, "broken")
  expect(await save()).toMatchObject({ kind: "rejected", code: "ARCHIVED_PAIN_UNANSWERED" })
  localStorage.setItem(ARCHIVED_PAIN_ANSWERS_KEY, answers)
  const saved = await save()
  if (saved.kind !== "saved" || saved.state.version !== 3) throw Error("Missing saved plan")
  expect(saved.state.archivedPainAnswers).toMatchObject([{ answer: "MISTAKE" }])
  expect(await save()).toEqual(saved)
  // Another device has the plans but not this device's own answer list.
  localStorage.removeItem(ARCHIVED_PAIN_ANSWERS_KEY)
  expect(unansweredArchivedPain()).toEqual([])
  const current = loadVersionedPlanBetaState()
  if (current?.version !== 3) throw Error("Missing V3 plan")
  expect(archiveAndClearActivePlan(current).ok).toBe(true)
  expect(unansweredArchivedPain()).toEqual([])
}, 30000)

it("감량 계획에 붙은 오래된 통증 일지도 한 번 묻고, 일지를 고치면 다시 묻는다", async () => {
  const { prior, now } = await archivedEdit()
  const sore = { ...now[1]!, rpe: 7, painCheckStatus: "SIGNAL_REPORTED" as const, painParts: { knee_l: 2 } }
  write(...prior, now[0]!, sore)
  const restart = () => generatePlanFromDraft(week("2027-02-15"), "NO_KNOWN_RISK")
  vi.setSystemTime(new Date("2027-02-15T03:00:00Z"))
  expect(restart()).toMatchObject({ kind: "blocked", code: "ARCHIVED_PAIN_UNANSWERED" })
  answerArchivedPain(unansweredArchivedPain(), "RECOVERED")
  expect(restart().kind).toBe("generated")
  write(...prior, now[0]!, { ...sore, savedAt: "2027-02-14T03:00:00.000Z" })
  expect(restart()).toMatchObject({ kind: "blocked", code: "ARCHIVED_PAIN_UNANSWERED" })
}, 30000)

it("편집 승인 후 원본에 연결한 감량 기록은 확인하고, 별개 주기의 기록으로 막지 않는다", async () => {
  const { now, prior } = await archivedEdit(undefined, true)
  const restart = () => generatePlanFromDraft(week("2027-01-18"), "NO_KNOWN_RISK")
  const invalidated = (entry: PostSessionEntry) => ({ ...entry,
    plannedSessionLink: { ...entry.plannedSessionLink!, linkedAt: "2027-01-14T03:00:01.000Z" },
    savedAt: "2027-01-14T03:00:01.000Z" })
  expect(restart()).toMatchObject({ kind: "rejected", code: "CYCLE_MAIN_REVIEW" })
  write(...prior, invalidated(now[0]!), now[1]!)
  expect(restart()).toMatchObject({ kind: "rejected", code: "CYCLE_EVIDENCE_UNAVAILABLE" })
  write(invalidated(prior[0]!), prior[1]!, now[0]!, { ...now[1]!, rpe: 7 })
  expect(restart().kind).toBe("generated")
}, 30000)

it("일요일 훈련을 바꿔도 보존한 토요일의 두 일지가 충돌하면 처방을 보류한다", async () => {
  const five = (startDate: string): PlanBetaIntake => ({ ...week(startDate), availableDayCount: 5,
    personalSchedule: { startDate, days: [1, 2, 4, 6, 7].map(day =>
      ({ date: isoShift(startDate, day - 1), slot: "PM", maxMinutes: 60 })) } })
  const first = await start("2027-01-04", undefined, five("2027-01-04"))
  vi.setSystemTime(new Date("2027-01-09T12:00:00Z"))
  const earlier = linkedRest(linkedEvidence(first, 9, new Date().toISOString())[1]!)
  write(earlier)
  vi.setSystemTime(new Date("2027-01-10T03:00:00Z"))
  const after = await editEasy(first, 7)
  vi.setSystemTime(new Date("2027-01-11T03:00:00Z"))
  const done = { ...linkedEvidence(after, 9, new Date().toISOString())[1]!, id: "another" }
  const next = () => generatePlanFromDraft(five("2027-01-11"), "NO_KNOWN_RISK", undefined, undefined, undefined, after)
  for (const rest of [linkedRest({ ...done, id: "rest" }), earlier]) {
    write(rest, done)
    expect(readCatalogCycleDraftSource(after)?.response.conflictCount).toBe(1)
    expect(next()).toMatchObject({ kind: "rejected", code: "CYCLE_EXECUTION_CONFLICT" })
  }
  write(done)
  expect(next().kind).toBe("generated")
}, 30000)

it("이전 주기의 직접 기록한 휴식은 이번 주기 수행 평가에 섞이지 않는다", async () => {
  const first = await start("2027-01-04")
  vi.setSystemTime(new Date("2027-01-11T03:00:00Z"))
  const prior = linkedEvidence(first, 7, "2027-01-10T03:00:00Z")
  write(prior[0]!, linkedRest(prior[1]!))
  expect(archiveAndClearActivePlan(first).ok).toBe(true)
  const second = await start("2027-01-11")
  vi.setSystemTime(new Date("2027-01-18T03:00:00Z"))
  const now = linkedEvidence(second, 7, "2027-01-17T03:00:00Z")
  for (const last of [linkedRest(prior[1]!), linkedRest(prior[1]!, "SKIPPED"), prior[1]!]) {
    write(prior[0]!, last, ...now)
    const response = readCatalogCycleDraftSource(second)!.response
    expect(response.rejectedLinkCount).toBe(0)
    expect(response.rows.map(r => r.date)).toEqual(now.map(r => r.date))
    expect(generatePlanFromDraft(week("2027-01-18"), "NO_KNOWN_RISK", undefined, undefined, undefined, second).kind).toBe("generated")
  }
}, 30000)

it("보관된 편집본의 감량 한도를 지키고 일지를 정정하면 해제한다", async () => {
  const { plans, after, prior, now } = await archivedEdit()
  const restart = () => generatePlanFromDraft(week("2027-01-18"), "NO_KNOWN_RISK")
  expect(restart()).toMatchObject({ kind: "rejected", code: "CYCLE_MAIN_REVIEW" })
  for (const order of [plans, [...plans].reverse()]) {
    expect(retainedLimitSource(order, "VO2_INTENT")?.activePlan.candidateId).toBe(after.activePlan.candidateId)
  }
  localStorage.setItem(JOURNAL_STORAGE_KEY, JSON.stringify([...prior, now[0], { ...now[1], rpe: 7 }]))
  expect(restart().kind).toBe("generated")
}, 30000)

it("동시각의 별개 계획은 편집 이력으로 인정하지 않고 본인이 선택한 계획만 대조한다", async () => {
  const independent = await start("2027-01-11")
  await resetStorage()
  const { plans, after, before, now } = await archivedEdit()
  expect(independent.generatedAt).toBe(after.generatedAt)
  expect(independent.activePlan.candidateId).not.toBe(before.activePlan.candidateId)
  const corrected = [now[0]!, { ...now[1]!, rpe: 7 }]
  const blocked = (states: PlanBetaStateV3[]) => {
    const source = retainedLimitSource(states, "VO2_INTENT")
    if (!source) throw Error("Missing retained limit")
    return retainedLimitReview(source, states, corrected) !== null
  }
  expect(blocked([independent, ...plans])).toBe(true)
  expect(blocked([...plans, independent])).toBe(true)
  expect(blocked([after])).toBe(true)
  const coach: PlanBetaStateV3 = { ...independent, activePlan: { ...independent.activePlan, selectionActor: "COACH" } }
  expect(blocked([coach, ...plans])).toBe(false)
  expect(blocked([...plans, { ...independent, intake: { ...independent.intake, trainingFocus: "BASE_INTENT" } }])).toBe(false)
  const reopened = readArchivedOriginalPlans()
  if (reopened.kind !== "loaded") throw Error(reopened.kind)
  expect(retainedLimitReview(after, reopened.plans, corrected)).toBeNull()
  expect(retainedLimitReview(before, reopened.plans, corrected)).toBe("CYCLE_EVIDENCE_UNAVAILABLE")
  expect(retainedLimitReview(coach, reopened.plans, corrected)).toBe("CYCLE_EVIDENCE_UNAVAILABLE")
}, 30000)
