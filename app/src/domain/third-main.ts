import { threeQualityDays } from "@impl/plan-generator/quality-days"
import { isoShift } from "./dates"
import type { PlanBetaIntake, PlanBetaStateV3 } from "./plan-beta-schema"
import { scheduleDayNumbers, scheduleIntakeProblem } from "./plan-schedule"
import { spreadTrainingDays } from "./plan-training-days"
import { carriesThreeHardDays, recentTrainingCurrent } from "./recent-training"

/** THREE: three hard days. The others keep two, and say why. */
export type ThirdMainDecision = "THREE" | "LIGHTER" | "ASK_AGAIN" | "LAST_PLAN_HARD" | "HISTORY_UNREADABLE" | "NO_ROOM"

type Calendar = Pick<PlanBetaIntake, "availableDayCount" | "requestedFrameLength" | "experienceBand" | "trainingFocus"
  | "secondSessionMode" | "selectedDetailedTemplateRef"> & Partial<Pick<PlanBetaIntake, "firstQualityOnly" | "startDate" | "personalSchedule">>

/** Dates that could hold three hard days. Says nothing about the runner. */
export function thirdMainDays(intake: Calendar): readonly number[] | null {
  const schedule = intake.personalSchedule
  if (intake.selectedDetailedTemplateRef !== null || intake.firstQualityOnly
    // Another coach's session on a reserved date is load this plan cannot see.
    || schedule?.otherTrainingDates || scheduleIntakeProblem(intake)) return null
  return threeQualityDays(schedule ? scheduleDayNumbers(schedule)
    : spreadTrainingDays(intake.availableDayCount, intake.requestedFrameLength),
  intake.experienceBand, intake.trainingFocus, intake.requestedFrameLength)
}

/** The choice may be stored only next to an answer that supports it. */
export const thirdMainAllowed = (intake: Calendar & Pick<Partial<PlanBetaIntake>, "recentTraining">) =>
  carriesThreeHardDays(intake.recentTraining) && thirdMainDays(intake) !== null

const startOf = (plan: PlanBetaStateV3) => plan.intake.startDate ?? plan.generatedAt.slice(0, 10)

/** Hard days that took place or are still planned before `before`. A plan ends
 * where the next one starts; skipped and rested days are not load. */
export function hardDatesBefore(plans: readonly PlanBetaStateV3[], before: string): string[] {
  const ordered = [...plans].filter(plan => startOf(plan) < before)
    .sort((a, b) => startOf(a).localeCompare(startOf(b)) || a.generatedAt.localeCompare(b.generatedAt))
  const dates = new Set<string>()
  for (const [index, plan] of ordered.entries()) {
    const following = ordered[index + 1]
    const end = following ? startOf(following) : before
    for (const { day, slot, role } of plan.activePlan.sessions) {
      const date = isoShift(startOf(plan), day - 1)
      if (role === "QUALITY" && date < end && !plan.progress.some(p => p.sessionDay === day && p.sessionSlot === slot
        && (p.state === "SKIPPED" || p.state === "RESTED"))) dates.add(date)
    }
  }
  return [...dates].sort()
}

const lengthOf = (plan: PlanBetaStateV3) => {
  const { frame } = plan.activePlan
  return Math.ceil("projectionLengthDays" in frame ? frame.projectionLengthDays ?? frame.lengthDays : frame.lengthDays)
}

/** Two plans in a row with three hard days are followed by one with two. The
 * upper limits over three weeks, six weeks and three months follow from this
 * together with three days of spacing. */
export function decideThirdMain({ intake, startDate, plans, lastPlanHard }: {
  readonly intake: PlanBetaIntake
  readonly startDate: string
  /** Every plan so far, or null when they could not be read. */
  readonly plans: readonly PlanBetaStateV3[] | null
  /** Two or more hard days of the plan before this one felt harder than planned. */
  readonly lastPlanHard: boolean
}): ThirdMainDecision | undefined {
  if (!intake.thirdMainDay) return
  if (!thirdMainAllowed(intake) || !recentTrainingCurrent(intake.recentTraining, startDate)) return "ASK_AGAIN"
  if (!plans) return "HISTORY_UNREADABLE"
  const recent = [...plans].filter(plan => startOf(plan) < startDate)
    .sort((a, b) => startOf(b).localeCompare(startOf(a)) || b.generatedAt.localeCompare(a.generatedAt))
  const window = 2 * Math.max(9, ...recent.slice(0, 2).map(lengthOf))
  const hard = hardDatesBefore(plans, startDate)
  if (hard.filter(date => date >= isoShift(startDate, -window)).length >= 6) return "LIGHTER"
  const last = recent[0]
  const lastCount = last ? last.activePlan.sessions.filter(s => s.role === "QUALITY").length : 0
  return lastPlanHard && lastCount < 3 ? "LAST_PLAN_HARD" : "THREE"
}
