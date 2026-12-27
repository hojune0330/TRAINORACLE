import { plannedQualityDays, previousQualityDays } from "@impl/plan-generator/quality-days"
import type { PlanSession } from "@impl/plan-generator/session-types"
import type { PlanBetaIntake } from "./plan-beta-schema"
import { scheduleDayNumbers, scheduleIntakeProblem } from "./plan-schedule"
import { spreadTrainingDays } from "./plan-training-days"

function choiceSchedule(draft: Partial<PlanBetaIntake>) {
  const { availableDayCount, requestedFrameLength, experienceBand, trainingFocus, personalSchedule } = draft
  if (draft.selectedDetailedTemplateRef != null || draft.secondSessionMode !== "SINGLE_SESSION_ONLY"
    || (trainingFocus !== "MIXED_INTENT" && trainingFocus !== "LT_INTENT" && trainingFocus !== "VO2_INTENT")
    || experienceBand === undefined || availableDayCount === undefined || requestedFrameLength === undefined) return null
  if (personalSchedule && scheduleIntakeProblem({
    personalSchedule, availableDayCount, requestedFrameLength, secondSessionMode: draft.secondSessionMode,
    startDate: draft.startDate ?? personalSchedule.startDate,
  })) return null

  const available = personalSchedule
    ? scheduleDayNumbers(personalSchedule)
    : spreadTrainingDays(availableDayCount, requestedFrameLength)
  const candidates = plannedQualityDays(available, experienceBand, trainingFocus, requestedFrameLength)
  // Plans saved before 2026-12-25 keep their second hard day on the last date.
  const previous = previousQualityDays(available, experienceBand, trainingFocus)
  return candidates.length === 2 ? { available, candidates, previous } : null
}

export function firstQualityOption(draft: Partial<PlanBetaIntake>): readonly number[] | null {
  return choiceSchedule(draft)?.candidates ?? null
}

export function qualityChoiceMatches(intake: PlanBetaIntake, sessions: readonly PlanSession[]): boolean {
  if (intake.firstQualityOnly === undefined) return true
  const choice = choiceSchedule(intake)
  // The canonical 9.5-day frame includes rest days beyond shorter projections.
  if (!choice || sessions.length !== 10) return false
  return [choice.candidates, choice.previous].some(days =>
    matchesLayout(intake, sessions, choice.available, days))
}

function matchesLayout(intake: PlanBetaIntake, sessions: readonly PlanSession[],
  available: readonly number[], candidates: readonly number[]): boolean {
  const seen = new Set<number>()
  return sessions.every(({ day, slot, role, plannedEnergyIntent }) => {
    if (!Number.isInteger(day) || day < 1 || day > 10 || seen.has(day)) return false
    seen.add(day)
    const index = available.indexOf(day)
    if (index < 0) return role === "REST" && slot === "AM" && plannedEnergyIntent === "RECOVERY_INTENT"

    const quality = day === candidates[0]
    const restriction = intake.personalSchedule?.days[index]?.slot
    const evening = restriction === "PM" || (restriction !== "AM" && candidates.includes(day)
      && intake.trainingTimePreference === "EVENING" && day !== 10)
    return slot === (evening ? "PM" : "AM")
      && role === (quality ? "QUALITY" : "EASY")
      && plannedEnergyIntent === (quality ? intake.trainingFocus : "BASE_INTENT")
  })
}
