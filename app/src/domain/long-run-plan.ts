import type { PlanGenerationSuccess, PlanSession } from "@impl/plan-generator/types"
import { longRunOptions, type LongRunOption } from "./catalog-condition-review"
import { replaceCandidateCatalogWorkout, restoreCandidateEasyRun } from "./catalog-plan-binding"
import { confirmedEffort } from "./cycle-effort"
import { isoShift } from "./dates"
import { isLongRun, LONG_RUN_SPACING_DAYS, longRunDays } from "./long-run"
import type { PlanBetaIntake, PlanBetaStateV3 } from "./plan-beta-schema"
import type { PlanCycleResponse } from "./plan-cycle-response"
import { scheduleProblem } from "./plan-schedule"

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
  previous: PlanBetaStateV3, response: PlanCycleResponse): PlanGenerationSuccess {
  const session = previous.activePlan.sessions.find(isLongRun) as PlanSession | undefined
  const binding = bindingOf(session)
  if (!session || !binding || !startDate || previous.activePlan.selectionActor !== "SELF"
    || previous.intake.eventDistanceM !== intake.eventDistanceM || previous.intake.experienceBand !== intake.experienceBand
    || intake.trainingFocus === "RECOVERY_INTENT" || intake.personalSchedule?.otherTrainingDates
    || response.painReview || response.historyReadIncomplete || response.rejectedLinkCount) return generated
  const row = response.rows.find(r => r.day === session.day && r.slot === session.slot && r.role === "EASY")
  if (!row || !confirmedEffort(row) || row.comparison === "ABOVE_RANGE") return generated
  const sessions = generated.candidates[0].sessions
  for (const day of longRunDays(sessions, intake.requestedFrameLength, earliestLongRunDay(previous, startDate))) {
    const target = sessions.find(s => s.day === day && s.role === "EASY" && s.plannedEnergyIntent === "BASE_INTENT")
    const next = target && replaceCandidateCatalogWorkout(generated, { day, slot: slotOf(target) },
      binding.catalogId, binding.inputs, binding.acceptedDurationSeconds !== undefined)
    if (next?.candidates.some(candidate => !scheduleProblem(intake, candidate.sessions))) return next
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
