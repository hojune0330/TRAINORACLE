import { beforeAll, describe, expect, it, vi } from "vitest"
import { initializeCanonicalJournalFixture } from "../test/canonical-journal-fixture"
import { projectLowerDoseJournal } from "./account/account-plan-lower-dose"
import { resolveCatalogCycleSuccessor } from "./catalog-cycle-successor"
import { replaceCandidateCatalogWorkout } from "./catalog-plan-binding"
import { derivedProvenance, explicitOrMissing } from "./field-provenance"
import type { PostSessionEntry } from "./journal-schema"
import { generatePlanFromDraft, selectPlanForActivation } from "./plan-beta-flow"
import { planBetaStateV3Schema } from "./plan-beta-schema"
import { derivePlanCycleResponse } from "./plan-cycle-response"
import { collectPlanJournalEvidence } from "./plan-journal-evidence"
import { createPlannedSessionLogDraft } from "./planned-session-link"

// Lowering after two hard sessions is off in the product. These tests keep the
// retained calculation working, so they turn it on.
vi.mock("./repeated-above-policy", () => ({ LOWER_AFTER_REPEATED_ABOVE: true }))

const explicit = explicitOrMissing(true)
const history = { kind: "loaded", plans: [] } as const

function fixture(catalogId: string) {
  const result = generatePlanFromDraft({ eventGroup: "FIVE_K", eventDistanceM: 5000, competitionDivision: "OPEN",
    experienceBand: "EXPERIENCED", availableDayCount: 5, requestedFrameLength: 10, trainingFocus: "LT_INTENT",
    trainingTimePreference: "MORNING", secondSessionMode: "SINGLE_SESSION_ONLY", selectedDetailedTemplateRef: null }, "NO_KNOWN_RISK")
  if (result.kind !== "generated") throw Error(result.kind)
  let generated = result.generated
  for (const session of generated.candidates[0].sessions.filter(s => s.role === "QUALITY")) {
    const replacement = replaceCandidateCatalogWorkout(generated, session, catalogId, {
      eventDistanceM: 5000, experience: "EXPERIENCED", availableSeconds: null, confirmedRequirements: [], fiveK: null, segmentPaces: [],
    }, true)
    if (!replacement) throw Error(catalogId)
    generated = replacement
  }
  const selected = selectPlanForActivation(generated.candidates[0].candidateId, generated, result.gate,
    { ...result.intake, startDate: "2026-09-01" }, result.athleteEvidence, new Date("2026-09-01T00:00:00Z"))
  if (selected.kind !== "selected") throw Error(selected.code)
  const state = planBetaStateV3Schema.parse(selected.state)
  const mains = state.activePlan.sessions.filter(s => s.role === "QUALITY")
  expect(mains).toHaveLength(2)
  function log(index: number, durationMin: string): PostSessionEntry {
    const session = mains[index]!
    const draft = createPlannedSessionLogDraft(state, session, state.generatedAt)!
    return {
      id: "synthetic-time-" + index, kind: "post-session", date: draft.date, savedAt: "2026-09-15T12:00:00Z",
      syncState: "local", captureDepth: "DETAILED", title: "", memo: "", distanceKm: "", durationMin, avgPace: "", system: "lt",
      activityOutcome: "COMPLETED", activitySlot: session.slot, plannedSessionLink: draft.link, planExecutionRelation: "AS_PLANNED",
      painCheckStatus: "NO_SIGNAL_REPORTED", rpe: 9,
      fieldProvenance: { rpe: explicit, durationMin: explicitOrMissing(durationMin !== ""), plannedSessionLink: explicit,
        activityOutcome: explicit, activitySlot: explicit, painCheckStatus: explicit,
        planExecutionRelation: derivedProvenance(["activityOutcome", "activitySlot", "plannedSessionLink"], "QUICK_PLAN_EXECUTION_RELATION_V2") },
    }
  }
  const row = (...entries: PostSessionEntry[]) => collectPlanJournalEvidence(entries, state, history).rows[0]!
  return { state, log, row, generated: result.generated }
}

describe("explicit session minutes versus mandatory timed work", () => {
  let tempo: ReturnType<typeof fixture>
  beforeAll(async () => {
    localStorage.clear()
    sessionStorage.clear()
    await initializeCanonicalJournalFixture()
    tempo = fixture("P-LT-C")
  })

  it("withdraws the reduction after one of two completed 20-minute tempos is corrected to ten total minutes", () => {
    const { state, log, generated } = tempo
    const first = log(0, "52"), second = log(1, "51")
    const cycle = (entry: PostSessionEntry) => {
      const response = derivePlanCycleResponse([first, entry], state, history)
      const next = resolveCatalogCycleSuccessor({ generated, predecessor: state, response, evaluatedAt: new Date("2026-10-01T12:00:00Z") })
      return { response, reduced: next.summary.reducedCount }
    }
    expect(cycle(second)).toMatchObject({ reduced: 2, response: { higherThanRangeCount: 2 } })
    const corrected = { ...second, durationMin: "10", savedAt: "2026-09-16T12:00:00Z" }
    const after = cycle(corrected)
    expect(after.response.rows[1]).toMatchObject({ durationConflict: true, comparison: "CHANGED_SESSION",
      adaptationEligibility: "UNCONFIRMED", actualRpe: 9 })
    expect(after).toMatchObject({ reduced: 0, response: { higherThanRangeCount: 1, comparableRpeCount: 1 } })
    expect(corrected.durationMin).toBe("10")
  })

  it("gives the same result for the structured account projection without reading the title or memo", () => {
    const entry = { ...tempo.log(1, " 010.00 "), title: "synthetic title", memo: "synthetic memo", memoPurpose: "PRIVATE_SELF_ONLY" }
    const projected = projectLowerDoseJournal({ version: 2, state: "FINALIZED", kind: "JOURNAL", entry })?.entry
    if (!projected) throw Error("Missing structured observation")
    expect(projected).toMatchObject({ title: "", memo: "", durationMin: "10" })
    expect(tempo.row(projected)).toMatchObject({ durationConflict: true, comparison: "CHANGED_SESSION", adaptationEligibility: "UNCONFIRMED" })
  })

  it("counts required recovery inside the main set in whole seconds, not warmup or cooldown", () => {
    const split = fixture("P-LT-B-480")
    expect(split.row(split.log(0, "16"))).toMatchObject({ durationConflict: true, comparison: "CHANGED_SESSION" })
    for (const [plan, minimum] of [[tempo, 20], [split, 17]] as const) {
      const short = plan.row(plan.log(0, String(minimum - 1 / 60)))
      expect(short).toMatchObject({ durationConflict: true, comparison: "CHANGED_SESSION" })
      for (const minutes of [minimum, minimum - 0.001]) {
        const exact = plan.row(plan.log(0, String(minutes)))
        expect(exact).toMatchObject({ comparison: "ABOVE_RANGE", adaptationEligibility: "CONFIRMED" })
        expect(exact.durationConflict).toBeUndefined()
      }
    }
  })

  it("never manufactures time or uses unverified, imported or invalid durations", () => {
    const entry = tempo.log(0, "10")
    const { durationMin: _omitted, ...otherFields } = entry.fieldProvenance!
    for (const input of [tempo.log(0, ""), tempo.log(0, "0"), tempo.log(0, "10:00"), tempo.log(0, "-10"),
      { ...entry, fieldProvenance: otherFields },
      { ...entry, fieldProvenance: { ...otherFields, durationMin: explicitOrMissing(false) } },
      { ...entry, fieldProvenance: { ...otherFields, durationMin: derivedProvenance(["import:activity-file"], "import:FIT") } }]) {
      const row = tempo.row(input)
      expect(row).toMatchObject({ comparison: "ABOVE_RANGE", adaptationEligibility: "CONFIRMED" })
      expect(row.durationConflict).toBeUndefined()
    }
  })

  it("preserves pain and competing-result precedence and does not relabel reported changes", () => {
    const entry = tempo.log(0, "10")
    expect(tempo.row({ ...entry, painCheckStatus: "SIGNAL_REPORTED", painParts: { knee: 4 } }))
      .toMatchObject({ adaptationEligibility: "PAIN_SIGNAL" })
    expect(tempo.row({ ...entry, activityOutcome: "PARTIAL", planExecutionRelation: "MODIFIED" }).durationConflict).toBeUndefined()
    const unknown = { ...entry, fieldProvenance: { ...entry.fieldProvenance, durationMin: explicitOrMissing(false) } }
    for (const pair of [[entry, unknown], [unknown, entry]]) {
      expect(tempo.row(...pair)).toMatchObject({ comparison: "CONFLICTING_RESULT", adaptationEligibility: "UNCONFIRMED" })
    }
    expect(tempo.row(tempo.log(0, "51"), { ...unknown, durationMin: "51" }).comparison).toBe("ABOVE_RANGE")
  })
})
