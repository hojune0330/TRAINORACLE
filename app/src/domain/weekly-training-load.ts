import type { PlanGenerationSuccess, PlanSession } from "@impl/plan-generator/types"
import { ALL_WORKOUT_CATALOG } from "@impl/prescription/all-workout-calculator"
import { bindCatalogSession } from "@impl/prescription/catalog-session-binding"
import { shortenEasyPair } from "./catalog-plan-binding"
import { runningShape } from "./coach-method"
import type { PlanBetaIntake, PlanBetaStateV3 } from "./plan-beta-schema"
import type { PlanCycleResponse } from "./plan-cycle-response"
import { confirmedEffort } from "./cycle-effort"
import { scheduleProblem } from "./plan-schedule"
import { busiestWeek, carryWeekLimit, validWeekMinutes } from "./plan-week-limit"
import { allocateEasyDays, type EasyChoice, type EasyDay, type VolumeContext } from "./cycle-volume-budget"
export { busiestWeek } from "./plan-week-limit"

type Dose = { id: string; seconds: number }

const simpleRuns = ALL_WORKOUT_CATALOG.filter(entry => entry.reviewRef && !entry.hold && !entry.requirements.length &&
  ["BASE:WALK_BREAKS", "BASE:CONTINUOUS", "BASE:EASY_CONTINUOUS"].includes(entry.methodGroup))

// Total time is not a proxy for uninterrupted running. Keep both limits and
// the same kind of break in each of the two alternatives.
function doses(session: PlanSession): Dose[] {
  if (session.role !== "EASY" || session.plannedEnergyIntent !== "BASE_INTENT" ||
    session.prescription.kind !== "RPE_TIME_RANGE") return []
  const binding = session.prescription.catalogWorkout
  const before = runningShape(session)
  if (!before?.totalRun || !binding || binding.acceptedDurationSeconds || binding.inputs.confirmedRequirements.length ||
    binding.inputs.fiveK || binding.inputs.segmentPaces.length || binding.inputs.segmentSeconds?.length ||
    binding.inputs.paceReferences?.length || binding.inputs.recoverySeconds?.length) return []
  const options: Dose[] = [{ id: binding.catalogId, seconds: before.seconds }]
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

export type WeekAdjustment = {
  plan: PlanGenerationSuccess
  before: number
  after: number
  changes: { day: number; from: number; to: number }[]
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

// Respect a runner's explicit time budget, not a distance-to-time conversion.
// Every seven-day window in a longer frame must fit. Never use a short week to
// add work, remix a MAIN, move a rest day or silently drop a walk.
export function fitWeeklyMinutes(plan: PlanGenerationSuccess, intake: PlanBetaIntake, minutes: number,
  context: VolumeContext = {}): WeekAdjustment | null {
  if (!validWeekMinutes(minutes)) return null
  const result = fitEventSeconds(plan, intake, minutes * 60, context)
  return result && carryWeekLimit(result.plan, minutes) ? result : null
}

// A rearrangement can move a longer workout into an already full seven days.
// Preserve second precision: rounding down is not a request to cut another run.
export function fitEventSeconds(plan: PlanGenerationSuccess, intake: PlanBetaIntake, seconds: number,
  context: VolumeContext): WeekAdjustment | null {
  if (!Number.isFinite(seconds) || seconds <= 0 || intake.secondSessionMode !== "SINGLE_SESSION_ONLY" ||
    intake.selectedDetailedTemplateRef || intake.personalSchedule?.otherTrainingDates) return null
  const [primary, other] = plan.candidates
  const length = Math.ceil(intake.requestedFrameLength)
  const before = busiestWeek(primary.sessions, length)
  if (!before || before <= seconds || primary.eventDistanceM !== intake.eventDistanceM ||
    primary.selectedEnergyIntent !== intake.trainingFocus ||
    !primary.candidateId.includes(":" + intake.experienceBand.toLowerCase() + ":")) return null
  const flexible: EasyDay[] = []
  for (const s of primary.sessions) {
    if (s.role !== "EASY") continue
    const match = other.sessions.find(b => b.day === s.day && b.slot === s.slot)
    if (!match || s.slot !== "AM" && s.slot !== "PM") return null
    const a = doses(s), b = doses(match)
    if (!a[0] || !b[0] || b[0].seconds > a[0].seconds) continue
    const choices: EasyChoice[] = [{ a: a[0], b: b[0] }]
    for (const value of a.slice(1)) {
      const alternative = b.find(dose => dose.seconds <= value.seconds)
      if (alternative) choices.push({ a: value, b: alternative })
    }
    if (choices.length > 1) flexible.push({ day: s.day, slot: s.slot, choices })
  }
  const picks = allocateEasyDays(primary.sessions, intake, flexible, seconds, context)
  if (!picks?.size) return null
  let result = plan
  const changes = []
  for (const d of flexible) {
    const selection = picks.get(d.day)
    if (!selection) continue
    const { a, b } = selection
    const updated = shortenEasyPair(result, { day: d.day, slot: d.slot }, [a.id, b.id])
    if (!updated) return null
    changes.push({ day: d.day, from: d.choices[0]!.a.seconds, to: a.seconds })
    result = updated
  }
  if (result.candidates.some(c => scheduleProblem(intake, c.sessions) ||
    (busiestWeek(c.sessions, length) ?? Infinity) > seconds)) return null
  return { plan: result, before, after: busiestWeek(result.candidates[0].sessions, length)!, changes }
}
