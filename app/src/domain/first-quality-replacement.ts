import type { PlanCandidate } from "@impl/plan-generator/types"
import { ALL_WORKOUT_CATALOG } from "@impl/prescription/all-workout-calculator"
import { bindCatalogSession, bindDefaultCatalogSessions } from "@impl/prescription/catalog-session-binding"
import type { PlanBetaIntake } from "./plan-beta-schema"
import { qualityChoiceMatches } from "./plan-quality-choice"
import { sessionUpperSeconds } from "./plan-schedule"

// The athlete chose fewer hard days, not a longer run in the freed slot.
export function limitReplacementRun(candidate: PlanCandidate, original: PlanCandidate,
  intake: PlanBetaIntake, seed: number): PlanCandidate | null {
  if (!intake.firstQualityOnly || candidate.kind !== original.kind ||
      !qualityChoiceMatches(intake, candidate.sessions)) return null
  const originalMains = original.sessions.filter(s => s.role === "QUALITY").sort((a,b) => a.day - b.day)
  const second = originalMains[1]
  if (originalMains.length !== 2 || !second) return null
  const [prior] = bindDefaultCatalogSessions([second], intake.eventDistanceM, intake.experienceBand, seed)
  const easy = candidate.sessions.find(s => s.day === second.day && s.slot === second.slot)
  if (prior?.role !== "QUALITY" || prior.prescription.kind !== "RPE_TIME_RANGE" || !prior.prescription.catalogWorkout ||
      easy?.role !== "EASY" || easy.plannedEnergyIntent !== "BASE_INTENT") return null
  const priorSeconds = sessionUpperSeconds(prior)
  const easySeconds = sessionUpperSeconds(easy)
  if (!priorSeconds || !easySeconds || easy.prescription.rpe.maximum > prior.prescription.rpe.minimum) return null
  if (easySeconds <= priorSeconds) return candidate

  let best: typeof easy | undefined
  let bestSeconds = 0
  for (const entry of ALL_WORKOUT_CATALOG) {
    if (entry.family !== "BASE" || !["BASE:CONTINUOUS", "BASE:EASY_CONTINUOUS"].includes(entry.methodGroup)) continue
    const run = bindCatalogSession(easy, entry.id, {
      eventDistanceM: intake.eventDistanceM, experience: intake.experienceBand, availableSeconds: null,
      confirmedRequirements: [], fiveK: null, segmentPaces: [],
    })
    if (run?.role !== "EASY" || run.prescription.rpe.maximum > easy.prescription.rpe.maximum ||
        run.prescription.rpe.minimum > easy.prescription.rpe.minimum) continue
    const seconds = sessionUpperSeconds(run)
    if (seconds && seconds <= priorSeconds && seconds > bestSeconds) {
      best = run
      bestSeconds = seconds
    }
  }
  if (!best) return null
  const replacement = best
  return { ...candidate, sessions: candidate.sessions.map(s => s === easy ? replacement : s) }
}
