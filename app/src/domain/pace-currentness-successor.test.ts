import { beforeAll, expect, it } from "vitest"
import type { PlanSession } from "@impl/plan-generator/types"
import type { WorkoutCalculationInputs } from "@impl/prescription/all-workout-calculator"
import { initializeCanonicalJournalFixture } from "../test/canonical-journal-fixture"
import { resolveCatalogCycleSuccessor } from "./catalog-cycle-successor"
import { recordPaceSegments } from "./catalog-pace-reference"
import { replaceCandidateCatalogWorkout } from "./catalog-plan-binding"
import { deriveRecordCurrentness } from "./pace-target-evidence"
import { generatePlanFromDraft, selectPlanForActivation } from "./plan-beta-flow"
import { planBetaStateV3Schema } from "./plan-beta-schema"
import { derivePlanCycleResponse } from "./plan-cycle-response"

beforeAll(async () => { await initializeCanonicalJournalFixture() })

const binding = (s: PlanSession) => s.prescription.kind === "RPE_TIME_RANGE" ? s.prescription.catalogWorkout : undefined
const sourceDate = new Date(2026, 8, 1, 12)
const evaluatedAt = new Date(2026, 9, 1, 12)

it.each([
  ["LT", "expired"], ["RP", "expired"], ["LT", "current"], ["RP", "current"],
  ["RP", "goal"], ["LT", "manual"],
] as const)("rechecks %s %s only for the successor", (lane, scenario) => {
  const rp = lane === "RP"
  const eventDistanceM = rp ? 10000 : 5000
  const draft = generatePlanFromDraft({
    eventDistanceM, eventGroup: rp ? "TEN_K" : "FIVE_K", competitionDivision: "OPEN",
    experienceBand: "EXPERIENCED", availableDayCount: 5, requestedFrameLength: 10,
    trainingFocus: rp ? "MIXED_INTENT" : "LT_INTENT", secondSessionMode: "SINGLE_SESSION_ONLY",
    trainingTimePreference: "MORNING", selectedDetailedTemplateRef: null,
  }, "NO_KNOWN_RISK")
  if (draft.kind !== "generated") throw Error(draft.kind)
  const session = draft.generated.candidates[0].sessions.find(s => s.role === "QUALITY")!
  const id = rp ? "RP-10000-TIMED" : "P-LT-S"
  const inputs: WorkoutCalculationInputs = { eventDistanceM, experience: "EXPERIENCED", availableSeconds: null,
    confirmedRequirements: [], fiveK: null, segmentPaces: [] }
  const { segmentId } = recordPaceSegments(id, inputs)[0]!
  const achievedOn = scenario === "expired" ? "2025-03-01" : "2025-03-02"
  if (scenario === "expired" || scenario === "current") {
    expect(deriveRecordCurrentness({ achievedOn }, sourceDate)).toBe("CURRENT")
    expect(deriveRecordCurrentness({ achievedOn }, evaluatedAt)).toBe(scenario === "expired" ? "STALE" : "CURRENT")
  }
  const values: WorkoutCalculationInputs = scenario === "manual"
    ? { ...inputs, segmentPaces: [{ segmentId, secondsPerKm: 220 }] }
    : { ...inputs, paceReferences: [{ segmentId, kind: scenario === "goal" ? "GOAL" : "ACTUAL",
      recordId: "synthetic", recordVersion: "2026-09-01T00:00:00Z", eventDistanceM,
      performanceSeconds: rp ? 3600 : 1000, achievedOn: scenario === "goal" ? null : achievedOn,
      evaluatedOn: "2026-09-01", confirmed: true, model: rp ? "RACE_AVERAGE_V1" : "FIVE_K_THRESHOLD_V1" }] }
  const pair = replaceCandidateCatalogWorkout(draft.generated, session, id, values, true)
  if (!pair) throw Error(id)
  const selected = selectPlanForActivation(pair.candidates[0].candidateId, pair, draft.gate,
    { ...draft.intake, startDate: "2026-09-01" }, draft.athleteEvidence, sourceDate)
  if (selected.kind !== "selected") throw Error(selected.code)
  const predecessor = planBetaStateV3Schema.parse(selected.state)
  const snapshot = JSON.stringify(predecessor)
  const next = resolveCatalogCycleSuccessor({ generated: draft.generated, predecessor,
    response: derivePlanCycleResponse([], predecessor), evaluatedAt })
  expect(JSON.stringify(predecessor)).toBe(snapshot)
  for (const candidate of next.generated.candidates) {
    const target = candidate.sessions.find(s => s.day === session.day && s.slot === session.slot)!
    const carried = binding(target)?.inputs
    if (scenario === "expired") {
      expect(next.summary.rows).toContainEqual(expect.objectContaining({
        reason: "STALE_OR_UNRESOLVABLE_REFERENCE", applied: false,
      }))
      expect(candidate.sessions.some(s => binding(s)?.inputs.paceReferences?.length)).toBe(false)
    } else {
      expect(carried?.paceReferences).toEqual(values.paceReferences)
      expect(carried?.segmentPaces).toEqual(values.segmentPaces)
    }
  }
}, 30000)
