import type { PlanGenerationSuccess, PlanSession } from "@impl/plan-generator/types"
import { longRunOptions, type LongRunOption } from "./catalog-condition-review"
import { replaceCandidateCatalogWorkout, restoreCandidateEasyRun } from "./catalog-plan-binding"
import { confirmedEffort } from "./cycle-effort"
import { isoShift } from "./dates"
import { isLongRun, LONG_RUN_SPACING_DAYS } from "./long-run"
import type { PlanBetaIntake, PlanBetaStateV3 } from "./plan-beta-schema"
import type { PlanCycleResponse } from "./plan-cycle-response"

const bindingOf = (session: PlanSession | undefined) =>
  session?.prescription.kind === "RPE_TIME_RANGE" ? session.prescription.catalogWorkout : undefined
const slotOf = (session: PlanSession) => session.slot === "PM" ? "PM" as const : "AM" as const

/** First day of a plan starting on `startDate` that is far enough from the last long run. */
export function earliestLongRunDay(previous: PlanBetaStateV3 | null | undefined, startDate: string): number {
  if (!previous) return 1
  const from = previous.intake.startDate ?? previous.generatedAt.slice(0, 10)
  const last = previous.activePlan.sessions.filter(isLongRun).map(s => isoShift(from, s.day - 1)).sort().at(-1)
  if (!last) return 1
  let day = 1
  while (day < 11 && isoShift(startDate, day - 1) < isoShift(last, LONG_RUN_SPACING_DAYS)) day += 1
  return day
}

/** The next plan keeps the long run only when the last one was really done, at
 * the planned effort or easier. Same workout, never a longer one. */
export function carryLongRun(generated: PlanGenerationSuccess, intake: PlanBetaIntake, startDate: string | undefined,
  previous: PlanBetaStateV3, response: PlanCycleResponse, earliest?: number): PlanGenerationSuccess {
  const session = previous.activePlan.sessions.find(isLongRun) as PlanSession | undefined
  const binding = bindingOf(session)
  if (!session || !binding || !startDate || previous.activePlan.selectionActor !== "SELF"
    || previous.intake.eventDistanceM !== intake.eventDistanceM || previous.intake.experienceBand !== intake.experienceBand
    || intake.trainingFocus === "RECOVERY_INTENT" || intake.personalSchedule?.otherTrainingDates
    || response.painReview || response.historyReadIncomplete || response.rejectedLinkCount) return generated
  const row = response.rows.find(r => r.day === session.day && r.slot === session.slot && r.role === "EASY")
  if (!row || !confirmedEffort(row) || row.comparison === "ABOVE_RANGE") return generated
  // A previous 60-minute session may have fit A's envelope but not B's. The
  // proof is the completed session, not an override flag from one envelope.
  const firstDay = earliest ?? earliestLongRunDay(previous, startDate)
  for (const candidate of generated.candidates) {
    const offer = longRunOptions(generated, intake, candidate.kind, firstDay).find(o =>
      o.catalogId === binding.catalogId && o.catalogFingerprint === binding.catalogFingerprint &&
      session.prescription.kind === "RPE_TIME_RANGE" && session.prescription.durationMinutes.maximum * 60 === o.seconds)
    if (offer) return addLongRun(generated, intake, offer, firstDay) ?? generated
  }
  return generated
}

/** Applies exactly the offer the runner confirmed: recent experience and the full duration. */
export function addLongRun(generated: PlanGenerationSuccess, intake: PlanBetaIntake, offer: LongRunOption, earliest = 1) {
  const option = longRunOptions(generated, intake, offer.candidateKind, earliest).find(o => o.day === offer.day && o.slot === offer.slot
    && o.pairId === offer.pairId && o.catalogFingerprint === offer.catalogFingerprint && o.seconds === offer.seconds)
  return option ? replaceCandidateCatalogWorkout(generated, option, option.catalogId, { eventDistanceM: intake.eventDistanceM,
    experience: intake.experienceBand, availableSeconds: null, confirmedRequirements: ["RECENT_LONG_RUN_BASELINE"], fiveK: null, segmentPaces: [] }, true) : null
}

/** Put an ordinary easy run back, the same one the plan already uses on another day. */
export function withoutLongRun(generated: PlanGenerationSuccess): PlanGenerationSuccess | null {
  const session = generated.candidates[0].sessions.find(isLongRun)
  return session ? restoreCandidateEasyRun(generated, { day: session.day, slot: slotOf(session) }, ordinaryEasyRun) : null
}

function ordinaryEasyRun(session: PlanSession): boolean {
  const binding = bindingOf(session)
  return !!binding && session.plannedEnergyIntent === "BASE_INTENT" && !isLongRun(session)
    && !binding.acceptedDurationSeconds && !binding.inputs.confirmedRequirements.length
}
