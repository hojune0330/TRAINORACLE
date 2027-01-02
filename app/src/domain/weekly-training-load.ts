import type { PlanGenerationSuccess, PlanSession } from "@impl/plan-generator/types"
import { ALL_WORKOUT_CATALOG } from "@impl/prescription/all-workout-calculator"
import { bindCatalogSession } from "@impl/prescription/catalog-session-binding"
import { shortenEasyPair } from "./catalog-plan-binding"
import { runningShape } from "./coach-method"
import type { PlanBetaIntake, PlanBetaStateV3 } from "./plan-beta-schema"
import type { PlanCycleResponse } from "./plan-cycle-response"
import { confirmedEffort } from "./cycle-effort"
import { isLongRun } from "./long-run"
import { reviewSchedule, scheduleProblem } from "./plan-schedule"
import { carryWeekLimit, rollingSeconds, sessionWindows, validWeekMinutes, type DayTime } from "./plan-week-limit"
import { allocateEasyDays, type EasyDose, type EasyDay, type VolumeContext } from "./cycle-volume-budget"
export { busiestWeek } from "./plan-week-limit"

const simpleRuns = ALL_WORKOUT_CATALOG.filter(entry => entry.reviewRef && !entry.hold && !entry.requirements.length &&
  ["BASE:WALK_BREAKS", "BASE:CONTINUOUS", "BASE:EASY_CONTINUOUS"].includes(entry.methodGroup))

// Total time is not a proxy for uninterrupted running. Keep both limits and
// the same kind of break in each of the two alternatives.
function doses(session: PlanSession): EasyDose[] {
  if (session.role !== "EASY" || session.plannedEnergyIntent !== "BASE_INTENT" ||
    session.prescription.kind !== "RPE_TIME_RANGE") return []
  const binding = session.prescription.catalogWorkout
  const before = runningShape(session)
  if (!before?.totalRun || !binding || binding.acceptedDurationSeconds || binding.inputs.confirmedRequirements.length ||
    binding.inputs.fiveK || binding.inputs.segmentPaces.length || binding.inputs.segmentSeconds?.length ||
    binding.inputs.paceReferences?.length || binding.inputs.recoverySeconds?.length) return []
  const options: EasyDose[] = [{ id: binding.catalogId, seconds: before.seconds }]
  for (const entry of simpleRuns) {
    if ((before.walks > 0) !== (entry.methodGroup === "BASE:WALK_BREAKS")) continue
    const next = bindCatalogSession(session, entry.id, binding.inputs)
    if (next?.prescription.kind !== "RPE_TIME_RANGE" ||
      next.prescription.rpe.minimum > session.prescription.rpe.minimum ||
      next.prescription.rpe.maximum > session.prescription.rpe.maximum) continue
    const after = runningShape(next)
    if (!after?.totalRun || after.seconds >= before.seconds || after.totalRun > before.totalRun ||
      after.longest > before.longest || after.walks < before.walks || after.continuous !== before.continuous) continue
    options.push({ id: entry.id, seconds: after.seconds })
  }
  return options.sort((a, b) => b.seconds - a.seconds)
}

type WeekChange = {
  before: number
  after: number
  changes: { day: number; from: number; to: number }[]
}

export type WeekAdjustment = WeekChange & {
  plan: PlanGenerationSuccess
  other: WeekChange
}

export type WindowLimits = readonly [readonly number[], readonly number[]]

// With an incomplete diary a known easy outing can stand for itself, never
// for its neighbours. Only offer an exact reviewed match on that same day.
export function matchLoggedEasy(plan: PlanGenerationSuccess, intake: PlanBetaIntake, known: readonly DayTime[], selected: 0 | 1) {
  if (intake.secondSessionMode !== "SINGLE_SESSION_ONLY" || intake.selectedDetailedTemplateRef ||
      intake.personalSchedule?.otherTrainingDates) return
  for (const { day, seconds } of known) {
    const source = plan.candidates[selected].sessions.find(s => s.day === day && easyId(s))
    if (!source || isLongRun(source) || source.slot !== "AM" && source.slot !== "PM") continue
    const other = plan.candidates[1 - selected]!.sessions.find(s => s.day === day && s.slot === source.slot)
    if (!other || isLongRun(other)) continue
    const [before, ...options] = doses(source)
    const goal = options.find(option => option.seconds === seconds)
    if (!before || !goal) continue
    const peer = doses(other)[0]
    if (!peer || (selected === 0 ? peer.seconds > seconds : peer.seconds < seconds)) continue
    const next = shortenEasyPair(plan, { day, slot: source.slot }, selected === 0 ? [goal.id, peer.id] : [peer.id, goal.id])
    if (next && !scheduleProblem(intake, next.candidates[selected].sessions))
      return { day, from: before.seconds, to: goal.seconds, plan: next }
  }
}

export function planWindows(plan: PlanGenerationSuccess, length: number): WindowLimits | null {
  const [a, b] = plan.candidates.map(c => sessionWindows(c.sessions, length))
  return a && b ? [a, b] : null
}

export function fitsWindows(times: WindowLimits, limits: WindowLimits) {
  return times.every((windows, i) => windows.length === limits[i]!.length &&
    windows.every((seconds, j) => seconds <= limits[i]![j]!))
}

export type SupportOffer = {
  pairId: string
  day: number
  slot: "AM" | "PM"
  count: number
  from: number
  to: number
  ids: readonly [string, string]
}

function easyId(s: PlanSession) {
  return s.role === "EASY" && s.plannedEnergyIntent === "BASE_INTENT" && s.prescription.kind === "RPE_TIME_RANGE"
    ? s.prescription.catalogWorkout?.catalogId : undefined
}

// Change one familiar easy run, once, and only if the runner chooses it.
// A hard long run, a missing log and a different method cannot be pooled.
export function reviewSupportDays(previous: PlanBetaStateV3, response: PlanCycleResponse,
  plan: PlanGenerationSuccess, intake: PlanBetaIntake): SupportOffer | undefined {
  if (response.decision?.reason !== "SUPPORT_ABOVE" || response.historyReadIncomplete || response.painReview ||
    response.duplicateCount || response.conflictCount || response.rejectedLinkCount ||
    previous.intake.trainingFocus !== intake.trainingFocus || previous.intake.eventDistanceM !== intake.eventDistanceM ||
    previous.intake.experienceBand !== intake.experienceBand || previous.activePlan.selectionActor !== "SELF" ||
    [previous.intake, intake].some(i => i.secondSessionMode !== "SINGLE_SESSION_ONLY" ||
      i.personalSchedule?.otherTrainingDates || i.selectedDetailedTemplateRef)) return
  const [a, b] = plan.candidates
  for (const session of a.sessions) {
    const id = easyId(session)
    if (!id || (session.slot !== "AM" && session.slot !== "PM")) continue
    const dates = new Set(response.rows.flatMap(row => row.source === "ACTIVE" && row.role === "EASY" &&
      row.comparison === "ABOVE_RANGE" && confirmedEffort(row) && previous.activePlan.sessions.some(s =>
        s.day === row.day && s.slot === row.slot && easyId(s) === id) ? [row.date] : []))
    if (dates.size < 2) continue
    const other = b.sessions.find(s => s.day === session.day && s.slot === session.slot)
    const [before, next] = doses(session)
    const second = other && next && doses(other).find(d => d.seconds <= next.seconds)
    if (!before || !next || !second) continue
    const offer: SupportOffer = { pairId: plan.pairId, day: session.day, slot: session.slot, count: dates.size,
      from: before.seconds, to: next.seconds, ids: [next.id, second.id] }
    if (applySupportChoice(plan, intake, offer)) return offer
  }
}

export function applySupportChoice(plan: PlanGenerationSuccess, intake: PlanBetaIntake, choice: SupportOffer) {
  if (plan.pairId !== choice.pairId) return null
  for (const [index, candidate] of plan.candidates.entries()) {
    const s = candidate.sessions.find(session => session.day === choice.day && session.slot === choice.slot)
    const [from, next] = s ? doses(s) : []
    if (!from || index === 0 && (from.seconds !== choice.from || next?.id !== choice.ids[0] || next.seconds !== choice.to) ||
      index === 1 && (!s || doses(s).find(d => d.seconds <= choice.to)?.id !== choice.ids[1])) return null
  }
  const changed = shortenEasyPair(plan, choice, choice.ids)
  return changed && !scheduleProblem(intake, changed.candidates[0].sessions) ? changed : null
}

// Only an explicit repeat of the last schedule uses the position of each
// seven-day window. A manually entered budget is one cap across all days.
function performedWindows(plan: PlanGenerationSuccess, length: number, minutes: number, context: VolumeContext) {
  const { performedDays } = context
  if (!context.matchPerformed || !performedDays) return
  const sessions = plan.candidates[0].sessions.filter(s => s.role !== "REST")
  if (sessions.length !== performedDays.length || !sessions.every(s => performedDays.filter(
    d => d.day === s.day && Number.isFinite(d.seconds) && d.seconds > 0).length === 1)) return
  return rollingSeconds(performedDays, length).map(time => Math.min(minutes * 60, Math.round(time)))
}

// Respect a runner's explicit time budget, not a distance-to-time conversion.
// Every seven-day window in a longer frame must fit. Never use a short week to
// add work, remix a MAIN, move a rest day or silently drop a walk.
export function fitWeeklyMinutes(plan: PlanGenerationSuccess, intake: PlanBetaIntake, minutes: number,
  context: VolumeContext = {}): WeekAdjustment | null {
  if (!validWeekMinutes(minutes)) return null
  const windows = performedWindows(plan, intake.requestedFrameLength, minutes, context)
  if (context.matchPerformed && !windows) return null
  const result = fitEventSeconds(plan, intake, windows ? [windows, windows] : minutes * 60, context)
  return result && carryWeekLimit(result.plan, minutes, false, windows) ? result : null
}

// A walk/run plan may not have a sufficiently short reviewed variant. Do
// not remove its breaks or silently switch to continuous running to fit.
export function fitSecondWeek(plan: PlanGenerationSuccess, intake: PlanBetaIntake, minutes: number,
  context: VolumeContext = {}): WeekAdjustment | null {
  if (!validWeekMinutes(minutes)) return null
  const windows = planWindows(plan, intake.requestedFrameLength)
  if (!windows) return null
  const logged = performedWindows(plan, intake.requestedFrameLength, minutes, context)
  if (context.matchPerformed && !logged) return null
  const result = fitEventSeconds(plan, intake, [windows[0], logged ?? windows[1].map(() => minutes * 60)], context, "SECOND_ONLY")
  return result && result.other.changes.length && !result.changes.length &&
    carryWeekLimit(result.plan, minutes, true, logged) ? result : null
}

// Keep each original seven-day window when reordering two quality sessions.
// A and B may start with different easy runs, so solve their budgets separately.
export function fitEventSeconds(plan: PlanGenerationSuccess, intake: PlanBetaIntake,
  target: number | WindowLimits, context: VolumeContext, scope: "BOTH" | "SECOND_ONLY" = "BOTH"): WeekAdjustment | null {
  if (intake.secondSessionMode !== "SINGLE_SESSION_ONLY" || intake.selectedDetailedTemplateRef ||
    intake.personalSchedule?.otherTrainingDates) return null
  const [primary, other] = plan.candidates
  const length = Math.ceil(intake.requestedFrameLength)
  const before = planWindows(plan, length)
  if (!before || primary.eventDistanceM !== intake.eventDistanceM ||
    primary.selectedEnergyIntent !== intake.trainingFocus ||
    !primary.candidateId.includes(":" + intake.experienceBand.toLowerCase() + ":")) return null
  const limits: WindowLimits = typeof target === "number"
    ? [before[0].map(() => target), before[1].map(() => target)] : target
  if (limits.some((window, i) => window.length !== before[i]!.length ||
    window.some(n => !Number.isFinite(n) || n < 0)) || fitsWindows(before, limits)) return null
  const primaryDays: EasyDay[] = [], otherDays: EasyDay[] = []
  for (const s of primary.sessions) {
    if (s.role !== "EASY") continue
    const match = other.sessions.find(b => b.day === s.day && b.slot === s.slot)
    if (!match || s.slot !== "AM" && s.slot !== "PM") return null
    const a = doses(s), b = doses(match)
    if (!a[0] || !b[0] || b[0].seconds > a[0].seconds) continue
    // Do not select a duration for A which no conservative variant can fit.
    const smallest = b[b.length - 1]!.seconds
    primaryDays.push({ day: s.day, slot: s.slot, choices: a.filter(v => v.seconds >= smallest) })
    otherDays.push({ day: s.day, slot: s.slot, choices: b })
  }
  const over = (i: 0 | 1) => before[i].map((time, j) => Math.max(0, time - limits[i][j]!))
  // A stays untouched and cannot be selected in a B-only preview.
  const a = scope === "SECOND_ONLY" ? new Map<number, EasyDose>() :
    allocateEasyDays(primary.sessions, intake, primaryDays, over(0), context)
  const b = a && allocateEasyDays(other.sessions, intake, otherDays, over(1), context, a)
  if (!a || !b || !(a.size || b.size)) return null
  let result = plan
  const changes: WeekChange["changes"] = [], otherChanges: WeekChange["changes"] = []
  for (const [i, day] of primaryDays.entries()) {
    const left = day.choices[0]!, right = otherDays[i]!.choices[0]!
    const pickA = a.get(day.day), pickB = b.get(day.day)
    if (!pickA && !pickB) continue
    const updated = shortenEasyPair(result, day, [pickA?.id ?? left.id, pickB?.id ?? right.id])
    if (!updated) return null
    if (pickA) changes.push({ day: day.day, from: left.seconds, to: pickA.seconds })
    if (pickB) otherChanges.push({ day: day.day, from: right.seconds, to: pickB.seconds })
    result = updated
  }
  const after = planWindows(result, length)
  if (!after || !fitsWindows(after, limits) || scheduleProblem(intake, result.candidates[1].sessions)) return null
  const issue = reviewSchedule(intake, result.candidates[0].sessions).problem
  if (issue && !(scope === "SECOND_ONLY" && issue.kind === "TIME")) return null
  return { plan: result, before: Math.max(...before[0]), after: Math.max(...after[0]), changes,
    other: { before: Math.max(...before[1]), after: Math.max(...after[1]), changes: otherChanges } }
}
