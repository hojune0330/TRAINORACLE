import { z } from "zod"
import type { PlanFrame, PlanSession } from "@impl/plan-generator/session-types"
import { resolveCatalogBinding } from "@impl/prescription/catalog-session-binding"
import { isoShift, isValidIsoDate } from "./dates"
import type { VersionedStoredPlanSession } from "./plan-session-schema"
import type { PlanBetaStateV3 } from "./plan-beta-schema"

const date = z.string().refine(isValidIsoDate)
const minutes = z.number().int().min(1).max(1440).exactOptional()
export const personalScheduleSchema = z.object({
  startDate: date,
  otherTrainingDates: z.array(date).min(1).max(7).exactOptional(),
  days: z.array(z.object({
    date,
    slot: z.enum(["AM", "PM", "ANY"]),
    maxMinutes: minutes,
    amMaxMinutes: minutes,
    pmMaxMinutes: minutes,
  }).strict()).min(3).max(10),
}).strict().refine(value => {
  const days = scheduleDayNumbers(value)
  const other = value.otherTrainingDates ?? []
  return days.every((day, index) => day > (days[index - 1] ?? 0) && day <= 10)
    && (days.length <= 6 || ([7, 9, 10].includes(days.length) && days.at(-1) === days.length))
    && (other.length === 0 || days.length <= 6)
    && other.every((date, index) => {
      const day = dayNumber(value.startDate, date)
      return day >= 1 && day <= 10 && date > (other[index - 1] ?? "") && !days.includes(day)
    })
}, "Schedule dates must be unique, ordered and within a supported projection.")

export type PersonalSchedule = z.infer<typeof personalScheduleSchema>

export function confirmedAvailability(value: PersonalSchedule, requestedFrameLength: 7 | 9 | 9.5 | 10, twice: boolean) {
  const count = value.days.length
  return { startDate: value.startDate, requestedFrameLength, personalSchedule: value,
    availableDayCount: count === 3 || count === 4 || count === 5 || count === 6 ? count : "EVERY_DAY",
    secondSessionMode: twice ? "RECOVERY_PM_ALLOWED" : "SINGLE_SESSION_ONLY" } as const
}

// A completed app session does not cancel a later commitment on the athlete's calendar.
export function nextScheduleStart(previous: PersonalSchedule | undefined, today: string): string {
  const last = previous?.otherTrainingDates?.at(-1)
  return last && last >= today ? isoShift(last, 1) : today
}

// Finishing the last run and finishing a frame are not the same thing.
// An elapsed gap is a question for the runner, never evidence of inactivity.
export function nextFrameWindow(state: PlanBetaStateV3, today: string) {
  const frame = state.activePlan.frame
  const length = Math.ceil("projectionLengthDays" in frame ? frame.projectionLengthDays ?? frame.lengthDays : frame.lengthDays)
  const start = state.intake.startDate ?? state.generatedAt.slice(0, 10)
  const after = isoShift(start, length)
  return {
    lastDay: isoShift(start, length - 1),
    earliest: nextScheduleStart(state.intake.personalSchedule, after > today ? after : today),
    continuedKey: after < today ? [state.activePlan.candidateId, state.generatedAt, after, today].join("/") : null,
  }
}

// Carry forward availability for review, never external sessions or results.
// Start after the complete projection, including a final prescribed rest day.
export function nextScheduleDraft(previous: PersonalSchedule, length: number, today: string): PersonalSchedule {
  const end = isoShift(previous.startDate, Math.ceil(length))
  const startDate = nextScheduleStart(previous, end > today ? end : today)
  // On a late weekly restart preserve the chosen weekdays, not the ordinal
  // of an elapsed Monday. Longer frames are projections, not calendar weeks.
  const days = previous.days.map(rule => {
    const offset = dayNumber(previous.startDate, rule.date) - 1
    const daysUntil = (dayNumber(startDate, rule.date) - 1) % 7
    return { ...rule, date: isoShift(startDate, length === 7 ? (daysUntil + 7) % 7 : offset) }
  }).sort((a, b) => a.date.localeCompare(b.date))
  return { startDate, days }
}

// Editable suggestion only. No availability or time limit is assumed until
// the athlete confirms the dates in the existing schedule editor.
export function previousSlotsForReview(previous: PlanBetaStateV3, startDate: string): PersonalSchedule | undefined {
  if (previous.intake.secondSessionMode !== "SINGLE_SESSION_ONLY") return
  return slotsForReview(previous.activePlan, startDate)
}

export function slotsForReview(plan: { frame: PlanFrame; sessions: readonly Session[] }, startDate: string): PersonalSchedule | undefined {
  if (!isValidIsoDate(startDate)) return
  const sessions = projectedPlanSessions(plan.frame, plan.sessions)
  const days = sessions.filter(s => s.role !== "REST").map(s => ({ date: isoShift(startDate, s.day - 1), slot: s.slot }))
  const parsed = personalScheduleSchema.safeParse({ startDate, days })
  if (parsed.success) return parsed.data
}

export function unprotectedTrainingDate(previous: PersonalSchedule | undefined, start: string, next: PersonalSchedule | undefined) {
  return previous?.otherTrainingDates?.find(date => date >= start && !isOtherTrainingDate(next, date))
}

export function isOtherTrainingDate(schedule: PersonalSchedule | undefined, date: string): boolean {
  return schedule?.otherTrainingDates?.includes(date) ?? false
}

export function isReservedDay(schedule: PersonalSchedule | undefined, day: number): boolean {
  return schedule?.otherTrainingDates?.some(date => dayNumber(schedule.startDate, date) === day) ?? false
}

/** The athlete's own limit for one workout that day. Nothing is assumed when none was given. */
export function daySlotLimitMinutes(schedule: PersonalSchedule, day: number, slot: Session["slot"]): number | undefined {
  const rule = schedule.days.find(item => dayNumber(schedule.startDate, item.date) === day)
  const limits = [rule?.maxMinutes, slot === "AM" ? rule?.amMaxMinutes : rule?.pmMaxMinutes].filter(n => n !== undefined)
  return limits.length ? Math.min(...limits) : undefined
}

export function singleRunLimits(schedule: PersonalSchedule): PersonalSchedule {
  return { ...schedule, days: schedule.days.map(day => {
    const { amMaxMinutes, pmMaxMinutes, ...single } = day
    if (amMaxMinutes === undefined && pmMaxMinutes === undefined) return day
    return { ...single, maxMinutes: Math.min(single.maxMinutes ?? Infinity, amMaxMinutes ?? Infinity, pmMaxMinutes ?? Infinity) }
  }) }
}

function dayNumber(startDate: string, date: string): number {
  // ISO date-only strings parse at UTC midnight, including across DST changes.
  return 1 + (Date.parse(date) - Date.parse(startDate)) / 86400000
}

export function scheduleDayNumbers(value: PersonalSchedule): number[] {
  return value.days.map(day => dayNumber(value.startDate, day.date))
}

type Intake = {
  personalSchedule?: PersonalSchedule
  startDate?: string
  requestedFrameLength?: number
  availableDayCount?: number | "EVERY_DAY"
  secondSessionMode?: string
}
type Session = PlanSession | VersionedStoredPlanSession

// The canonical frame has 19 slots, not ten full calendar days.
export function projectedPlanSessions<T extends Session>(frame: PlanFrame, sessions: readonly T[]): T[] {
  const days = Math.ceil("formationKind" in frame ? frame.projectionLengthDays ?? frame.lengthDays : frame.lengthDays)
  return sessions.filter(({ day, slot }) => {
    if (!Number.isInteger(day) || day < 1 || day > days) return false
    if (!("formationKind" in frame) || (slot !== "AM" && slot !== "PM")) return true
    const position = (day - 1) * 2 + Number(slot === "PM") - Number(frame.startSlot === "PM")
    return position >= 0 && position < frame.slotCount
  })
}
export type ScheduleProblem = {
  day: number
  slot?: "AM" | "PM"
  kind: "DATE" | "SLOT" | "TIME" | "UNKNOWN"
  limitSeconds?: number
  requiredSeconds?: number
  /** Complete set for the plan under review. Never applied as availability. */
  timeConflicts?: readonly Budget[]
}

export function scheduleIntakeProblem(intake: Intake): ScheduleProblem | null {
  const schedule = intake.personalSchedule
  if (!schedule) return null
  const frame = intake.requestedFrameLength ?? 10
  const length = Math.ceil(frame)
  const count = intake.availableDayCount
  if (!personalScheduleSchema.safeParse(schedule).success
    || (intake.startDate !== undefined && intake.startDate !== schedule.startDate)
    || ![7, 9, 9.5, 10].includes(frame)
    || (typeof count === "number" && ![3, 4, 5, 6].includes(count))
    || (count !== undefined && schedule.days.length !== (count === "EVERY_DAY" ? length : count))
    || (schedule.days.length > 6 && schedule.days.length !== length)) {
    return { day: 1, kind: "DATE" }
  }
  for (const date of schedule.otherTrainingDates ?? []) {
    const day = dayNumber(schedule.startDate, date)
    if (day > length) return { day, kind: "DATE" }
  }
  const days = scheduleDayNumbers(schedule)
  for (const [index, day] of days.entries()) {
    if (day > length) return { day, kind: "DATE" }
    const rule = schedule.days[index]!
    const split = rule.amMaxMinutes !== undefined || rule.pmMaxMinutes !== undefined
    if (split && (rule.slot !== "ANY" || day === 10 || intake.secondSessionMode !== "RECOVERY_PM_ALLOWED")) {
      return { day, kind: "SLOT" }
    }
    // App formations always start in the morning. Even the ten-date view has only 19 slots.
    if (day === 10 && schedule.days[index]?.slot === "PM") {
      return { day, kind: "SLOT" }
    }
  }
  return null
}

export function sessionUpperSeconds(session: Session): number | null {
  const p = session.prescription
  if (p.kind === "REST") return 0
  let seconds: number | undefined
  if (p.kind === "PACE_TARGET") {
    const { warmup, cooldown } = p.operationalComponents
    const { strides } = warmup
    seconds = (warmup.easyDurationMinutes + cooldown.easyDurationMinutes) * 60
      + strides.repetitions * strides.durationSeconds
      + (strides.repetitions - 1) * strides.recoverySeconds
      + p.targetRepSeconds * p.totals.totalRepetitions + p.totals.plannedRecoverySeconds
  } else if (p.catalogWorkout !== undefined) {
    seconds = resolveCatalogBinding(p.catalogWorkout)?.totals.seconds?.maximum
  } else {
    seconds = p.durationMinutes.maximum * 60
  }
  return seconds !== undefined && Number.isFinite(seconds) && seconds > 0 ? seconds : null
}

export function scheduleProblem(intake: Intake, sessions: readonly Session[], stage: "initial" | "adjusted" = "initial"): ScheduleProblem | null {
  for (const problem of scheduleProblems(intake, sessions, stage)) return problem
  return null
}

type Budget = { day: number; slot?: "AM" | "PM"; limitSeconds: number; requiredSeconds: number }

export function reviewSchedule(intake: Intake, sessions: readonly Session[]) {
  let closest: Budget | undefined
  const consider = (b: Budget) => {
    if (!closest || b.limitSeconds - b.requiredSeconds < closest.limitSeconds - closest.requiredSeconds) closest = b
  }
  // The save gate still rejects any violation. For the runner, point to the
  // biggest shortfall, not the first easy day that happens to run over.
  let tightest: ScheduleProblem | undefined
  const conflicts: Budget[] = []
  let overrun = 0
  for (const problem of scheduleProblems(intake, sessions, "initial", consider)) {
    if (problem.kind !== "TIME" || !problem.requiredSeconds || !problem.limitSeconds) return { problem }
    conflicts.push({ day: problem.day, ...(problem.slot && { slot: problem.slot }),
      limitSeconds: problem.limitSeconds, requiredSeconds: problem.requiredSeconds })
    const seconds = problem.requiredSeconds - problem.limitSeconds
    if (!tightest || seconds > overrun) {
      tightest = problem
      overrun = seconds
    }
  }
  if (tightest && conflicts.length > 1) tightest = { ...tightest, timeConflicts: conflicts }
  return tightest ? { problem: tightest } : { problem: null, closest: closest as Budget | undefined }
}

export function scheduleTimeProblems(intake: Intake, sessions: readonly Session[]): readonly ScheduleProblem[] {
  const problems: ScheduleProblem[] = []
  for (const problem of scheduleProblems(intake, sessions, "initial")) {
    if (problem.kind === "DATE" || problem.kind === "SLOT") return []
    problems.push(problem)
  }
  return problems
}

// Preserve first-failure order while allowing a full scan to reject a malformed schedule.
function* scheduleProblems(intake: Intake, sessions: readonly Session[], stage: "initial" | "adjusted",
  consider?: (budget: Budget) => void): Generator<ScheduleProblem, void> {
  const schedule = intake.personalSchedule
  if (!schedule) return
  const invalid = scheduleIntakeProblem(intake)
  if (invalid) {
    yield invalid
    return
  }
  const days = scheduleDayNumbers(schedule)
  const lastOther = schedule.otherTrainingDates?.at(-1)
  const length = Math.ceil(intake.requestedFrameLength ?? Math.max(
    days.at(-1) ?? 0, lastOther ? dayNumber(schedule.startDate, lastOther) : 0,
  ))
  const seen = new Set<number>()
  const slots = new Map<number, Set<string>>()
  const totals = new Map<number, number>()
  const unknownTotals = new Set<number>()
  for (const session of sessions) {
    const { day, slot } = session
    seen.add(day)
    if (session.role === "REST") continue
    const rule = schedule.days[days.indexOf(day)]
    if (!rule) {
      yield { day, kind: "DATE" }
      return
    }
    const used = slots.get(day) ?? new Set<string>()
    if ((slot !== "AM" && slot !== "PM") || used.has(slot)
      || (rule.slot !== "ANY" && rule.slot !== slot)
      || (day === 10 && slot !== "AM")
      || (used.size > 0 && intake.secondSessionMode !== "RECOVERY_PM_ALLOWED")) {
      yield { day, kind: "SLOT" }
      return
    }
    used.add(slot)
    slots.set(day, used)
    const slotLimit = slot === "AM" ? rule.amMaxMinutes : rule.pmMaxMinutes
    if (rule.maxMinutes === undefined && slotLimit === undefined) continue
    const seconds = sessionUpperSeconds(session)
    if (seconds === null) {
      if (slotLimit !== undefined) yield { day, slot, kind: "UNKNOWN", limitSeconds: slotLimit * 60 }
      if (rule.maxMinutes !== undefined && !unknownTotals.has(day)) {
        unknownTotals.add(day)
        yield { day, kind: "UNKNOWN", limitSeconds: rule.maxMinutes * 60 }
      }
      continue
    }
    if (slotLimit !== undefined && seconds > slotLimit * 60) {
      yield { day, slot, kind: "TIME", limitSeconds: slotLimit * 60, requiredSeconds: seconds }
    } else if (slotLimit !== undefined) consider?.({ day, slot, limitSeconds: slotLimit * 60, requiredSeconds: seconds })
    totals.set(day, (totals.get(day) ?? 0) + seconds)
  }
  for (let day = 1; day <= length; day++) {
    if (!seen.has(day)) {
      yield { day, kind: "DATE" }
      return
    }
    const rule = schedule.days[days.indexOf(day)]
    // A later safety edit can remove work. Never fill that gap to satisfy the original count.
    if (rule && stage === "initial") {
      const assigned = slots.get(day)
      if (!assigned?.size) {
        yield { day, kind: "DATE" }
        return
      }
      if (rule.slot === "ANY" && intake.secondSessionMode === "RECOVERY_PM_ALLOWED"
        && day !== 10 && assigned.size !== 2) {
        yield { day, kind: "SLOT" }
        return
      }
    }
    const max = rule?.maxMinutes
    const requiredSeconds = totals.get(day) ?? 0
    if (max !== undefined && !unknownTotals.has(day) && requiredSeconds > max * 60) {
      yield { day, kind: "TIME", limitSeconds: max * 60, requiredSeconds }
    } else if (max !== undefined && !unknownTotals.has(day) && requiredSeconds > 0) {
      consider?.({ day, limitSeconds: max * 60, requiredSeconds })
    }
  }
}
