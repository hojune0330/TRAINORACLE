import { threeQualityDays } from "@impl/plan-generator/quality-days"
import { isoShift, isValidIsoDate } from "./dates"
import { isLongRun } from "./long-run"
import type { PlanBetaIntake, PlanBetaStateV3 } from "./plan-beta-schema"
import { scheduleDayNumbers, scheduleIntakeProblem } from "./plan-schedule"
import { spreadTrainingDays } from "./plan-training-days"
import { carriesThreeHardDays, recentTrainingCurrent } from "./recent-training"

/** THREE: three hard days. The others keep two, and say why. */
export type ThirdMainDecision = "THREE" | "LIGHTER" | "ASK_AGAIN" | "LAST_PLAN_HARD" | "HISTORY_UNREADABLE" | "NO_ROOM"
  | "MAIN_NOT_FINISHED" | "EASY_TOO_HARD" | "RETURN_REVIEW"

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

/** A request for three days may have produced only two. Check the actual
 * candidate, not the original wish, against the date the runner will start. */
export function thirdMainNeedsReview(intake: PlanBetaIntake, sessions: readonly { readonly role: string }[], start: string) {
  if (sessions.filter(session => session.role === "QUALITY").length < 3) return false
  return !intake.thirdMainDay || !thirdMainAllowed(intake) ||
    !isValidIsoDate(start) || !recentTrainingCurrent(intake.recentTraining, start)
}

const startOf = (plan: PlanBetaStateV3) => plan.intake.startDate ?? plan.generatedAt.slice(0, 10)

type Done = (plan: PlanBetaStateV3, session: PlanBetaStateV3["activePlan"]["sessions"][number]) => boolean

/** Revisions can share their start and creation time. Input is oldest first
 * for a tie, with the active revision last. Only the latest reserves future
 * dates, but completed work survives an edit, including on the restart day. */
export function trainingDatesBefore(plans: readonly PlanBetaStateV3[], before: string, done: Done,
  archivedOn?: ReadonlyMap<PlanBetaStateV3, string>) {
  const ordered = [...plans].filter(plan => startOf(plan) <= before)
    .sort((a, b) => startOf(a).localeCompare(startOf(b)) || a.generatedAt.localeCompare(b.generatedAt))
  const hard = new Set<string>(), long = new Set<string>()
  let disputed = false
  for (const [index, plan] of ordered.entries()) {
    const following = ordered[index + 1]
    const replaced = following ? startOf(following) : before
    const stopped = archivedOn?.get(plan)
    const end = stopped && stopped < replaced ? stopped : replaced
    for (const session of plan.activePlan.sessions) {
      const dates = session.role === "QUALITY" ? hard : isLongRun(session) ? long : null
      if (!dates) continue
      const date = isoShift(startOf(plan), session.day - 1)
      if (date > before) continue
      // A correction supersedes the old tick only along a recorded edit chain
      // that explicitly preserved this slot. Separate plans can share a date.
      let revision = plan
      for (let i = index + 1; i < ordered.length; i++) {
        const next = ordered[i]!
        if (next.generatedAt !== plan.generatedAt || startOf(next) !== startOf(plan)) break
        const edit = next.activePlanEdit
        if (edit?.baseCandidateId === revision.activePlan.candidateId &&
          edit.protectedSlots.some(p => p.day === session.day && p.slot === session.slot)) revision = next
      }
      const state = revision.progress.find(p => p.sessionDay === session.day && p.sessionSlot === session.slot)?.state
      if (state === "SKIPPED" || state === "RESTED") {
        if (!done(plan, session)) continue
        // A linked workout cannot be erased by a contradictory tick. Keep its
        // spacing, and ask for a correction while this plan is still active.
        if (!archivedOn?.has(revision)) disputed = true
      } else if (date >= end && state !== "COMPLETED" && !done(plan, session)) continue
      dates.add(date)
    }
  }
  return { hard: [...hard].sort(), long: [...long].sort(), disputed }
}

export function hardDatesBefore(plans: readonly PlanBetaStateV3[], before: string, done: Done = () => false): string[] {
  return trainingDatesBefore(plans, before, done).hard
}

const lengthOf = (plan: PlanBetaStateV3) => {
  const { frame } = plan.activePlan
  return Math.ceil("projectionLengthDays" in frame ? frame.projectionLengthDays ?? frame.lengthDays : frame.lengthDays)
}

/** Two plans in a row with three hard days are followed by one with two. The
 * upper limits over three weeks, six weeks and three months follow from this
 * together with three days of spacing. */
export function decideThirdMain({ intake, startDate, plans, lastPlanHard, hardDates }: {
  readonly intake: PlanBetaIntake
  readonly startDate: string
  /** Every plan so far, or null when they could not be read. */
  readonly plans: readonly PlanBetaStateV3[] | null
  readonly hardDates?: readonly string[]
  /** Two or more hard days of the plan before this one felt harder than planned. */
  readonly lastPlanHard: boolean
}): ThirdMainDecision | undefined {
  if (!intake.thirdMainDay) return
  if (!thirdMainAllowed(intake) || !recentTrainingCurrent(intake.recentTraining, startDate)) return "ASK_AGAIN"
  if (!plans) return "HISTORY_UNREADABLE"
  const recent = [...plans].filter(plan => startOf(plan) < startDate)
    .sort((a, b) => startOf(b).localeCompare(startOf(a)) || b.generatedAt.localeCompare(a.generatedAt))
  const window = 2 * Math.max(9, ...recent.slice(0, 2).map(lengthOf))
  const hard = hardDates ?? hardDatesBefore(plans, startDate)
  if (hard.filter(date => date >= isoShift(startDate, -window)).length >= 6) return "LIGHTER"
  const last = recent[0]
  const lastCount = last ? last.activePlan.sessions.filter(s => s.role === "QUALITY").length : 0
  return lastPlanHard && lastCount < 3 ? "LAST_PLAN_HARD" : "THREE"
}
