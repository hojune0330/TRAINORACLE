import { threeQualityDays } from "@impl/plan-generator/quality-days"
import { isoShift } from "./dates"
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

const startOf = (plan: PlanBetaStateV3) => plan.intake.startDate ?? plan.generatedAt.slice(0, 10)

type Done = (plan: PlanBetaStateV3, session: PlanBetaStateV3["activePlan"]["sessions"][number]) => boolean
export type TrainingResult = "PERFORMED" | "MISSED" | "CONFLICT"
type ReadResult = (plan: PlanBetaStateV3, session: Parameters<Done>[1], until?: string) => TrainingResult | undefined
export type CalendarRevision = {
  next: PlanBetaStateV3
  acceptedAt: string
  preserved: ReadonlySet<string>
}

export function combineTrainingResults(prior: TrainingResult | undefined, next: TrainingResult | undefined): TrainingResult | undefined {
  if (!prior || !next) return prior ?? next
  return prior === "PERFORMED" && next === prior ? prior : "CONFLICT"
}

/** Revisions can share their start and creation time. Input is oldest first
 * for a tie, with the active revision last. Only the latest reserves future
 * dates, but completed work survives an edit, including on the restart day. */
export function trainingDatesBefore(plans: readonly PlanBetaStateV3[], before: string, readResult: ReadResult,
  archivedOn?: ReadonlyMap<PlanBetaStateV3, string>,
  changes?: ReadonlyMap<PlanBetaStateV3, CalendarRevision>) {
  const ordered = [...plans].filter(plan => startOf(plan) <= before)
    .sort((a, b) => startOf(a).localeCompare(startOf(b)) || a.generatedAt.localeCompare(b.generatedAt))
  const hard = new Set<string>(), long = new Set<string>()
  const inherited = new Map<PlanBetaStateV3, Map<string, TrainingResult>>()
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
      // Preserve journal facts across verified changes, but read the progress
      // tick once, at the newest revision. A matching date alone is not enough.
      const key = `${session.day}:${session.slot}`
      const change = changes?.get(plan)
      const result = combineTrainingResults(inherited.get(plan)?.get(key), readResult(plan, session, change?.acceptedAt))
      if (change?.preserved.has(key)) {
        if (result) {
          const bySlot = inherited.get(change.next) ?? new Map<string, TrainingResult>()
          bySlot.set(key, result)
          inherited.set(change.next, bySlot)
        }
        continue
      }
      const state = plan.progress.find(p => p.sessionDay === session.day && p.sessionSlot === session.slot)?.state
      const markedOff = state === "SKIPPED" || state === "RESTED"
      const missed = result === "MISSED"
      if (result === "CONFLICT" || (markedOff && result === "PERFORMED") ||
        (missed && (state === "COMPLETED" || state === "PAIN_CHECKIN"))) {
        // Keep spacing in both directions of a conflict. Never infer a missed
        // session from a missing entry or write the result back as progress.
        if (!archivedOn?.has(plan)) disputed = true
      } else if (markedOff || missed || (date >= end && state !== "COMPLETED" && result !== "PERFORMED")) continue
      dates.add(date)
    }
  }
  return { hard: [...hard].sort(), long: [...long].sort(), disputed }
}

export function hardDatesBefore(plans: readonly PlanBetaStateV3[], before: string, done: Done = () => false): string[] {
  return trainingDatesBefore(plans, before, (plan, session) => done(plan, session) ? "PERFORMED" : undefined).hard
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
