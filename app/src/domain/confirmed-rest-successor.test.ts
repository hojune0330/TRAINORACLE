import { afterEach, expect, it, vi } from "vitest"
import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { CatalogCycleSummary } from "../screens/plan-beta/CatalogCycleSummary"
import { PlanCycleEvidence } from "../screens/plan-beta/PlanCycleEvidence"
import { generatePlanFromDraft, selectPlanForActivation } from "./plan-beta-flow"
import { replaceCandidateCatalogWorkout } from "./catalog-plan-binding"
import { planBetaStateV3Schema } from "./plan-beta-schema"
import { savePlanBetaState, readPlanBetaStateFromStorage } from "./plan-beta-store"
import { createPlannedSessionLogDraft } from "./planned-session-link"
import { parseJournalEntryForWrite, type PostSessionEntry } from "./journal-schema"
import { JOURNAL_STORAGE_KEY } from "./journal-storage-keys"
import { initializeCanonicalJournalFixture } from "../test/canonical-journal-fixture"
import { readCatalogCycleDraftSource } from "./catalog-cycle-draft"

const intake = { eventGroup: "FIVE_K" as const, eventDistanceM: 5000 as const, competitionDivision: "OPEN" as const,
  experienceBand: "EXPERIENCED" as const, availableDayCount: 5 as const, requestedFrameLength: 10 as const,
  trainingFocus: "LT_INTENT" as const, secondSessionMode: "SINGLE_SESSION_ONLY" as const,
  trainingTimePreference: "MORNING" as const, selectedDetailedTemplateRef: null, startDate: "2026-09-21" }

function setup() {
  const first = generatePlanFromDraft(intake, "NO_KNOWN_RISK")
  if (first.kind !== "generated") throw Error(first.kind)
  let generated = first.generated
  for (const session of generated.candidates[0].sessions.filter(s => s.role === "QUALITY")) {
    const changed = replaceCandidateCatalogWorkout(generated, session, "P-LT-B", {
      eventDistanceM: 5000, experience: "EXPERIENCED", availableSeconds: null,
      confirmedRequirements: [], fiveK: null, segmentPaces: [],
    }, true)
    if (!changed) throw Error("fixture binding failed")
    generated = changed
  }
  const selected = selectPlanForActivation(generated.candidates[0].candidateId, generated, first.gate,
    first.intake, first.athleteEvidence, new Date(intake.startDate + "T00:00:00Z"))
  if (selected.kind !== "selected") throw Error(selected.code)
  const predecessor = planBetaStateV3Schema.parse(selected.state)
  expect(savePlanBetaState(predecessor).ok).toBe(true)
  const explicit = { provenance: "EXPLICIT" } as const
  const entries = predecessor.activePlan.sessions.filter(s => s.role === "QUALITY").map((s): PostSessionEntry => {
    const draft = createPlannedSessionLogDraft(predecessor, s, predecessor.generatedAt)!
    return { id: "synthetic-" + s.day, kind: "post-session", date: draft.date, savedAt: draft.date + "T10:00:00Z",
      syncState: "local", system: "lt", title: "", distanceKm: "", durationMin: "", avgPace: "", memo: "",
      rpe: 10, activityOutcome: "COMPLETED", activitySlot: s.slot, painCheckStatus: "NO_SIGNAL_REPORTED",
      plannedSessionLink: draft.link, fieldProvenance: { rpe: explicit, activityOutcome: explicit,
        activitySlot: explicit, painCheckStatus: explicit, plannedSessionLink: explicit } }
  })
  expect(entries).toHaveLength(2)
  function next(...rows: PostSessionEntry[]) {
    localStorage.setItem(JOURNAL_STORAGE_KEY, JSON.stringify(rows))
    return generatePlanFromDraft({ ...intake, startDate: "2026-10-01" }, "NO_KNOWN_RISK",
      undefined, undefined, undefined, predecessor)
  }
  return { predecessor, first: entries[0]!, second: entries[1]!, next }
}

afterEach(() => { vi.useRealTimers(); localStorage.clear(); sessionStorage.clear() })

it("explains a confirmed skip in the successor without changing either candidate's dose", async () => {
  await initializeCanonicalJournalFixture()
  vi.useFakeTimers({ toFake: ["Date"] })
  vi.setSystemTime(new Date("2026-10-01T03:00:00Z"))
  const { predecessor, first, second, next } = setup()
  const skipped = parseJournalEntryForWrite({ ...second, captureDepth: "QUICK", activityOutcome: "SKIPPED",
    activitySlot: undefined, rpe: 0, system: "", objectiveDataState: "NONE", painCheckStatus: undefined,
    fieldProvenance: { activityOutcome: { provenance: "EXPLICIT" }, plannedSessionLink: { provenance: "EXPLICIT" } } })
  if (skipped?.kind !== "post-session") throw Error("Invalid quick skip")
  const baseline = next(first, second)
  const result = next(first, skipped)
  if (baseline.kind !== "generated") throw Error(JSON.stringify([baseline.kind, baseline.code]))
  if (result.kind !== "generated") throw Error(JSON.stringify([result.kind, result.code]))
  const response = readCatalogCycleDraftSource(predecessor)?.response
  expect(response).toMatchObject({ comparableRpeCount: 1, higherThanRangeCount: 1, recommendation: "MAINTAIN_AND_REVIEW" })
  expect.soft(response?.coachingNote).toContain("하지 않았어요")
  expect(baseline.cycleSummary?.decision?.reason).toBe("REPEATED_ABOVE")
  expect.soft(result.cycleSummary).toMatchObject({ reducedCount: 0, decision: { action: "CHECK", reason: "MISSED_MAIN",
    observedOn: skipped.date, observation: expect.stringContaining("목표보다 힘들었어요"),
    next: expect.stringContaining("훈련량을 바꾸지 않아요"), nextQuestion: expect.stringContaining("시간이 부족했나요") } })
  const doses = (plan: typeof result.generated) => plan.candidates.map(c => c.sessions.map(s => [s.day, s.slot, s.prescription]))
  expect(doses(result.generated)).toEqual(doses(baseline.generated))
  if (!response || !result.cycleSummary) throw Error("Missing cycle evidence")
  const diagnosis = renderToStaticMarkup(createElement(PlanCycleEvidence, { response }))
  const summary = renderToStaticMarkup(createElement(CatalogCycleSummary, { summary: result.cycleSummary, startDate: "2026-10-01" }))
  for (const html of [diagnosis, summary]) {
    expect.soft(html.includes("본운동 두 번 중 한 번") && html.includes("목표보다 힘들었어요")
      && html.includes("시간이 부족했나요")).toBe(true)
  }
  expect.soft(summary).toContain("훈련량을 바꾸지 않아요")
  const uncertain = next(first, { ...skipped, fieldProvenance: { activityOutcome: { provenance: "EXPLICIT" } } })
  if (uncertain.kind === "generated") expect(uncertain.cycleSummary?.decision?.reason).not.toBe("MISSED_MAIN")
  expect(next({ ...first, painCheckStatus: "SIGNAL_REPORTED" }, skipped).kind).toBe("blocked")
  const conflict = next(first, skipped, { ...second, id: "conflicting" })
  expect(readCatalogCycleDraftSource(predecessor)?.response.conflictCount).toBe(1)
  if (conflict.kind === "generated") expect(conflict.cycleSummary?.decision?.reason).not.toBe("MISSED_MAIN")
  expect(readPlanBetaStateFromStorage()).toEqual({ kind: "loaded", state: predecessor })
})
