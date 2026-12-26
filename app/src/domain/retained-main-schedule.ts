import type { PlanCandidate, PlanSession } from "@impl/plan-generator/types"
import { resolveCatalogBinding } from "@impl/prescription/catalog-session-binding"
import { bounded, catalogDosePreview } from "./catalog-dose-options"
import { isoShift } from "./dates"
import { planIntakeSchema, type PlanBetaIntake, type PlanBetaStateV3 } from "./plan-beta-schema"
import { createPlanFormation } from "./plan-beta-formation"
import { scheduleDayNumbers, scheduleProblem, sessionUpperSeconds, type PersonalSchedule } from "./plan-schedule"

const runs = (sessions: readonly PlanSession[]) => sessions.filter(s => s.role !== "REST")
const detailed = (s: PlanSession) => s.prescription.kind === "RPE_TIME_RANGE" && !!s.prescription.catalogWorkout

// A formation marker can fall on an easy day. Rebuild both ledgers; never copy
// the previous ledger or replace a lost MAIN with a different occurrence.
export type RetainedSchedule = { removedEasyDay: number } | { movedEasyDay: { from: number; to: number } }

export function retainedMainSchedule(previous: PlanBetaStateV3, next: PlanBetaIntake | undefined,
  candidates: readonly PlanCandidate[]): RetainedSchedule | null {
  const prior = previous.intake
  const old = prior.personalSchedule
  const current = next?.personalSchedule
  if (!next || !old || !current || !planIntakeSchema.safeParse(next).success
    // The ordinary selection writer also binds an adaptationScope. It is an
    // event/pair reference, not evidence that the athlete edited the workout.
    || previous.activePlanEdit || previous.executionReplan || previous.catalogReplacement
    || previous.activePlan.selectionActor !== "SELF"
    || prior.requestedFrameLength !== next.requestedFrameLength
    || prior.secondSessionMode !== "SINGLE_SESSION_ONLY" || next.secondSessionMode !== prior.secondSessionMode
    || prior.firstQualityOnly || next.firstQualityOnly || old.otherTrainingDates || current.otherTrainingDates
    || prior.trainingTimePreference !== next.trainingTimePreference || prior.competitionDivision !== next.competitionDivision
    || prior.eventDistanceM !== next.eventDistanceM || prior.experienceBand !== next.experienceBand
    || prior.trainingFocus !== next.trainingFocus || next.selectedDetailedTemplateRef !== null
    || next.startDate !== current.startDate
    || isoShift(old.startDate, Math.ceil(prior.requestedFrameLength)) !== current.startDate) return null

  const before = scheduleDayNumbers(old)
  const after = scheduleDayNumbers(current)
  const moved = before.length === after.length
  // Section 14.8 allows losing an easy day only in adjoining seven-day frames.
  // Moving one is distinct: every session still has to match its original.
  if (!moved && (prior.requestedFrameLength !== 7 || before.length !== after.length + 1)) return null
  const missing = before.filter(day => !after.includes(day))
  const added = after.find(day => !before.includes(day))
  if (missing.length !== 1 || moved !== (added !== undefined)) return null
  const removed = missing[0]
  if (removed === undefined || !current.days.every((rule, i) => {
    const former = old.days[before.indexOf(after[i] === added ? removed : after[i]!)]
    return former && rule.slot === former.slot && rule.maxMinutes === former.maxMinutes
      && rule.amMaxMinutes === former.amMaxMinutes && rule.pmMaxMinutes === former.pmMaxMinutes
  })) return null

  const markers = (schedule: PersonalSchedule, days: readonly number[]) =>
    createPlanFormation(schedule.startDate, days, prior.experienceBand).exposures.map(item => item.exposureId)
  const from = markers(old, before)
  const to = markers(current, after)
  if (!previous.activePlan.candidateId.includes(":" + from.join("-") + ":")) return null

  const existing = runs(previous.activePlan.sessions)
  if (existing.find(s => s.day === removed)?.role !== "EASY"
    || !existing.some(s => s.role === "QUALITY")
    || scheduleProblem(prior, previous.activePlan.sessions)) return null
  const retained = existing.filter(s => moved || s.day !== removed)
  if (!moved && !to.every(id => from.includes(id))) return null
  const keepsRuns = (candidate: PlanCandidate) => {
    const proposed = runs(candidate.sessions)
    // Its provisional MAIN is about to be replaced. A long placeholder
    // must not discard an existing, shorter workout on the same day.
    const issue = scheduleProblem(next, candidate.sessions)
    return (!issue || issue.kind === "TIME")
      && candidate.mainExposureLedger.countedExposureIds.join(":") === to.join(":")
      && proposed.length === retained.length && retained.every(original => {
        const day = original.day === removed ? added : original.day
        const target = proposed.find(s => s.day === day && s.slot === original.slot)
        if (moved && original.role === "EASY") {
          if (original.prescription.kind !== "RPE_TIME_RANGE" || target?.prescription.kind !== "RPE_TIME_RANGE"
            || target.prescription.rpe.maximum > original.prescription.rpe.maximum
            || target.prescription.rpe.minimum > original.prescription.rpe.minimum) return false
          const priorLimit = sessionUpperSeconds(original), nextLimit = sessionUpperSeconds(target)
          if (priorLimit === null || nextLimit === null || nextLimit > priorLimit) return false
        }
        return target?.role === original.role && target.plannedEnergyIntent === original.plannedEnergyIntent
          && (original.role !== "QUALITY" || (detailed(original) && detailed(target)))
      })
  }
  if (candidates.length !== 2 || !candidates.every(keepsRuns)) return null
  return added === undefined ? { removedEasyDay: removed } : { movedEasyDay: { from: removed, to: added } }
}

// Do not equate elapsed time with load. These are independent upper bounds
// for a narrower calendar, after the actual rebinding of the remaining MAIN.
export function fitsShorterWeek(previous: PlanBetaStateV3, candidate: PlanCandidate) {
  function budget(sessions: readonly PlanSession[]) {
    let total = 0, work = 0, distance = 0, repeats = 0
    for (const session of runs(sessions)) {
      const seconds = sessionUpperSeconds(session)
      if (seconds === null) return null
      total += seconds
      if (session.role !== "QUALITY") continue
      const binding = session.prescription.kind === "RPE_TIME_RANGE" && session.prescription.catalogWorkout
      const workout = binding && resolveCatalogBinding(binding)
      const dose = workout && catalogDosePreview(workout)
      if (!dose) return null
      work += dose.work.maximum
      distance += dose.work.distance
      repeats += dose.work.count
    }
    return { total, work, distance, repeats }
  }
  const before = budget(previous.activePlan.sessions), after = budget(candidate.sessions)
  if (!before || !after || after.total > before.total || after.work > before.work
    || after.distance > before.distance || after.repeats > before.repeats) return false
  // A smaller weekly total must not hide a harder individual session.
  return runs(candidate.sessions).every(session => {
    const source = previous.activePlan.sessions.find(s => s.day === session.day && s.slot === session.slot
      && s.role === session.role && s.plannedEnergyIntent === session.plannedEnergyIntent)
    if (session.role !== "QUALITY") {
      if (session.role !== "EASY" || !source) return true
      const limit = sessionUpperSeconds(source), seconds = sessionUpperSeconds(session)
      return limit !== null && seconds !== null && seconds <= limit &&
        source.prescription.kind === "RPE_TIME_RANGE" && session.prescription.kind === "RPE_TIME_RANGE" &&
        session.prescription.rpe.minimum <= source.prescription.rpe.minimum &&
        session.prescription.rpe.maximum <= source.prescription.rpe.maximum
    }
    const old = source?.prescription.kind === "RPE_TIME_RANGE" && source.prescription.catalogWorkout
    const next = session.prescription.kind === "RPE_TIME_RANGE" && session.prescription.catalogWorkout
    const prior = old && resolveCatalogBinding(old), target = next && resolveCatalogBinding(next)
    return !!prior && !!target && bounded(target, prior)
  })
}
