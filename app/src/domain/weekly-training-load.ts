import type { PlanGenerationSuccess, PlanSession } from "@impl/plan-generator/types"
import { ALL_WORKOUT_CATALOG } from "@impl/prescription/all-workout-calculator"
import { bindCatalogSession } from "@impl/prescription/catalog-session-binding"
import { shortenEasyPair } from "./catalog-plan-binding"
import { runningShape } from "./coach-method"
import type { PlanBetaIntake } from "./plan-beta-schema"
import { scheduleProblem, sessionUpperSeconds } from "./plan-schedule"

type Dose = { id: string; seconds: number }
type Choice = { a: Dose; b: Dose }
type Day = { day: number; slot: "AM" | "PM"; choices: Choice[]; selected: number }
type Time = { day: number; seconds: number }

function busiest(days: readonly Time[], length: number) {
  let peak = { start: 1, seconds: 0 }
  for (let start = 1; start <= Math.max(1, length - 6); start++) {
    const seconds = days.reduce((sum, t) => sum + (t.day >= start && t.day < start + 7 ? t.seconds : 0), 0)
    if (seconds > peak.seconds) peak = { start, seconds }
  }
  return peak
}

export function busiestWeek(sessions: readonly PlanSession[], length: number) {
  const times: Time[] = []
  for (const session of sessions) {
    const seconds = sessionUpperSeconds(session)
    if (seconds === null) return null
    times.push({ day: session.day, seconds })
  }
  return busiest(times, Math.ceil(length)).seconds
}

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

// Respect a runner's explicit time budget, not a distance-to-time conversion.
// Every seven-day window in a longer frame must fit. Never use a short week to
// add work, remix a MAIN, move a rest day or silently drop a walk.
export function fitWeeklyMinutes(plan: PlanGenerationSuccess, intake: PlanBetaIntake, minutes: number): WeekAdjustment | null {
  if (!Number.isSafeInteger(minutes) || minutes < 1 || intake.secondSessionMode !== "SINGLE_SESSION_ONLY" ||
    intake.selectedDetailedTemplateRef || intake.personalSchedule?.otherTrainingDates) return null
  const [primary, other] = plan.candidates
  const length = Math.ceil(intake.requestedFrameLength)
  const before = busiestWeek(primary.sessions, length)
  if (!before || before <= minutes * 60 || primary.eventDistanceM !== intake.eventDistanceM ||
    primary.selectedEnergyIntent !== intake.trainingFocus ||
    !primary.candidateId.includes(":" + intake.experienceBand.toLowerCase() + ":")) return null
  const fixed: Time[] = [], flexible: Day[] = []
  for (const s of primary.sessions) {
    if (s.role === "REST") continue
    const match = other.sessions.find(b => b.day === s.day && b.slot === s.slot)
    if (!match || s.slot !== "AM" && s.slot !== "PM") return null
    const a = doses(s), b = doses(match)
    const choices: Choice[] = []
    for (const value of a) {
      const alternative = b.find(dose => dose.seconds <= value.seconds)
      if (alternative) choices.push({ a: value, b: alternative })
    }
    if (choices.length > 1) flexible.push({ day: s.day, slot: s.slot, choices, selected: 0 })
    else fixed.push({ day: s.day, seconds: sessionUpperSeconds(s)! })
  }
  const pick = (day: Day) => day.choices[day.selected]!
  for (;;) {
    const peak = busiest([...fixed, ...flexible.map(d => ({ day: d.day, seconds: pick(d).a.seconds }))], length)
    if (peak.seconds <= minutes * 60) break
    // Step down the longest easy day in the overloaded window first.
    const next = flexible.filter(d => d.day >= peak.start && d.day < peak.start + 7 && d.selected + 1 < d.choices.length)
      .sort((a, b) => pick(b).a.seconds - pick(a).a.seconds || a.day - b.day)[0]
    if (!next) return null
    next.selected++
  }
  let result = plan
  const changes = []
  for (const d of flexible) {
    if (!d.selected) continue
    const { a, b } = pick(d)
    const updated = shortenEasyPair(result, { day: d.day, slot: d.slot }, [a.id, b.id])
    if (!updated) return null
    changes.push({ day: d.day, from: d.choices[0]!.a.seconds, to: a.seconds })
    result = updated
  }
  if (!changes.length || result.candidates.some(c => scheduleProblem(intake, c.sessions) ||
    (busiestWeek(c.sessions, length) ?? Infinity) > minutes * 60)) return null
  return { plan: result, before, after: busiestWeek(result.candidates[0].sessions, length)!, changes }
}
