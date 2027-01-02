import { isVerifiedPlanCandidate } from "@impl/plan-generator/adaptation"
import { canonicalJsonFingerprint, rebindCandidatePairIdentity } from "@impl/plan-generator/candidate-identity"
import { isInitialCandidatePair } from "@impl/plan-generator/support-only-candidate-pair"
import type { PlanCandidate, PlanGenerationSuccess, PlanSession } from "@impl/plan-generator/types"
import { resolveCatalogBinding } from "@impl/prescription/catalog-session-binding"
import type { CatalogCycleSuccessorResult } from "./catalog-cycle-successor"
import { secondMainFocus } from "./event-main-mix"
import { automaticPair, plainMain, workNames, type EventOrderTarget, type WorkPriority } from "./event-work-priority"
import { isLongRun } from "./long-run"
import type { PlanBetaIntake, PlanBetaStateV3 } from "./plan-beta-schema"
import { scheduleProblem, sessionUpperSeconds } from "./plan-schedule"
import { inheritWeekLimit, type DayTime } from "./plan-week-limit"
import { fitEventSeconds, fitsWindows, planWindows, type WeekAdjustment } from "./weekly-training-load"

export type PrioritySelection = WorkPriority & {
  readonly acceptedKey?: string
  readonly day: number
  readonly moved: boolean
  readonly changes?: WeekAdjustment["changes"]
}

export type PriorityOffer = {
  readonly key: string
  readonly selection: PrioritySelection
  readonly pairId: string
  readonly peakSeconds: number
  readonly other: WeekAdjustment["other"]
}

export type EventOrderOffer = {
  readonly key: string
  readonly pairId: string
  readonly days: readonly { day: number; slot: "AM" | "PM"; purpose: WorkPriority["purpose"] }[]
  readonly windows: readonly {
    before: number
    after: number
    increases: readonly { firstDay: number; before: number; after: number }[]
  }[]
}

function orderedMains(sessions: readonly PlanSession[]) {
  return sessions.filter(s => s.role === "QUALITY").sort((a, b) => a.day - b.day)
}

function exchange(first: PlanSession, second: PlanSession, sessions: readonly PlanSession[]) {
  return sessions.map(s => s === first ? { ...second, day: first.day, slot: first.slot }
    : s === second ? { ...first, day: second.day, slot: second.slot } : s)
}

// A fresh event draw is only a starting point. Restore the athlete's accepted
// order before the successor matches each dose, time limit and log by purpose.
export function carryMainOrder(generated: PlanGenerationSuccess, intake: PlanBetaIntake, previous: PlanBetaStateV3) {
  if (!automaticPair(intake) || !automaticPair(previous.intake) || previous.activePlan.selectionActor !== "SELF" ||
      previous.activePlanEdit || previous.catalogReplacement || previous.executionReplan) return generated
  const prior = previous.activePlan.sessions
  const saved = orderedMains(prior)
  const other = secondMainFocus(intake)
  if (saved.length !== 2 || !saved.every(plainMain) || saved[0]?.plannedEnergyIntent !== other ||
      saved[1]?.plannedEnergyIntent !== intake.trainingFocus) return generated
  const restore = (candidate: PlanCandidate) => {
    if (candidate.sessions.length !== prior.length || !candidate.sessions.every(s => prior.some(p =>
      p.day === s.day && p.slot === s.slot && p.role === s.role))) return
    const [first, second] = orderedMains(candidate.sessions)
    if (!first || !second || first.plannedEnergyIntent !== intake.trainingFocus || second.plannedEnergyIntent !== other ||
        first.prescription.kind !== "RPE_TIME_RANGE" || second.prescription.kind !== "RPE_TIME_RANGE") return
    return { ...candidate, sessions: exchange(first, second, candidate.sessions) }
  }
  const a = restore(generated.candidates[0]), b = restore(generated.candidates[1])
  if (!a || !b) return generated
  const pair = rebindCandidatePairIdentity([a, b])
  return pair.every(isVerifiedPlanCandidate) && isInitialCandidatePair(...pair)
    ? { ...generated, candidates: pair, pairId: pair[0].pairId } : generated
}

// Keep both complete recipes, including recovery and the original evidence.
// A different day is never permission for a different load or environment.
function prioritise(candidate: PlanCandidate, intake: PlanBetaIntake, focus: WorkPriority | EventOrderTarget) {
  const mains = orderedMains(candidate.sessions)
  const [first, second] = mains
  if (mains.length !== 2 || !first || !second || first.day === second.day ||
      ![intake.trainingFocus, secondMainFocus(intake)].every(p => mains.some(s => s.plannedEnergyIntent === p)) ||
      !mains.every(plainMain)) return
  const chosen = mains.find(s => s.plannedEnergyIntent === focus.purpose)
  const binding = chosen && plainMain(chosen)
  if (!binding || binding.catalogId !== focus.catalogId || binding.calculationFingerprint !== focus.calculation) return
  if (first === chosen) return candidate
  const sessions = exchange(first, second, candidate.sessions)
  if (scheduleProblem(intake, sessions)) return
  return { ...candidate, sessions }
}

/** Reorder the accepted bindings only after carry-over. The saved predecessor
 * and the runner's own choice of purpose are never rewritten. */
export function selectPriorityWork(next: CatalogCycleSuccessorResult, intake: PlanBetaIntake,
  priority: WorkPriority | EventOrderTarget, sourceKey: string, performedDays: readonly DayTime[] | undefined,
  accepted?: string): CatalogCycleSuccessorResult {
  const { summary, generated } = next
  if (!automaticPair(intake) || summary.status !== "MAINTAINED" || summary.painReview || summary.reviewCount ||
      summary.requiresEnvironmentConfirmation || summary.timeLimits?.length || summary.adjustments?.length ||
      summary.removedEasyDay || summary.movedEasyDay || summary.rows.length !== 2 ||
      summary.rows.some(r => !r.applied || r.timeFit || !r.source || r.target.catalogId !== r.source.catalogId)) return next
  const a = prioritise(generated.candidates[0], intake, priority)
  const b = prioritise(generated.candidates[1], intake, priority)
  if (!a || !b) return next
  const first = orderedMains(a.sessions)[0]!
  const moved = a !== generated.candidates[0]
  const pair = moved ? rebindCandidatePairIdentity([a, b]) : generated.candidates
  if (!isInitialCandidatePair(...pair) || !pair.every(isVerifiedPlanCandidate)) return next
  const rows = []
  for (const session of orderedMains(a.sessions)) {
    const row = summary.rows.find(r => r.purpose === session.plannedEnergyIntent)
    if (!row || session.slot !== "AM" && session.slot !== "PM" ||
        row.targetCalculationFingerprint !== plainMain(session)?.calculationFingerprint) return next
    rows.push({ ...row, target: { ...row.target, day: session.day, slot: session.slot } })
  }
  const ordered = moved ? { ...generated, candidates: pair, pairId: pair[0].pairId } : generated
  const length = intake.requestedFrameLength
  const before = planWindows(generated, length), after = planWindows(ordered, length)
  if (!before || !after) return next
  if ("restoreOrder" in priority) {
    if (!moved || priority.purpose !== intake.trainingFocus || !inheritWeekLimit(generated, ordered)) return next
    const key = canonicalJsonFingerprint("event-order-return-v1", { sourceKey, intake,
      previous: generated.pairId, next: ordered.pairId })
    const days = rows.map(({ purpose, target }) => ({ day: target.day, slot: target.slot, purpose }))
    const windows = before.map((t, i) => {
      const changed = after[i]!
      const increases = changed.flatMap((seconds, j) => seconds > t[j]!
        ? [{ firstDay: j + 1, before: t[j]!, after: seconds }] : [])
      return { before: Math.max(...t), after: Math.max(...changed), increases }
    })
    if (accepted !== key) return { generated, summary: { ...summary,
      eventOrder: { key, pairId: generated.pairId, days, windows } } }
    return { generated: ordered, summary: { ...summary, rows, restoredOrder: key, status: "APPLIED",
      headline: "본운동 두 날의 순서만 바꿨어요. 각 운동의 양은 같아요." } }
  }
  const selection = { ...priority, day: first.day, moved }
  // Changing order may pack more work into one week. Only offer a complete
  // alternative, with explicit approval for every support-day change.
  if (!fitsWindows(after, before)) {
    const fit = fitEventSeconds(ordered, intake, before, { priorityDay: first.day,
      ...(performedDays && { performedDays }) })
    if (!fit) return next
    const key = canonicalJsonFingerprint("priority-volume-choice-v1", { sourceKey, intake,
      pairId: generated.pairId, selected: fit.plan.pairId, changes: fit.changes })
    const choice = { ...selection, changes: fit.changes }
    if (accepted !== key) return { generated, summary: { ...summary, priorityOffer: {
      key, selection: choice, pairId: generated.pairId, peakSeconds: fit.after, other: fit.other } } }
    return { generated: fit.plan, summary: { ...summary, rows, priority: { ...choice, acceptedKey: key } } }
  }
  return { generated: ordered, summary: { ...summary, rows, priority: selection } }
}

export type AllocationPart = { label: string; seconds: number }

// Count each second once. Recoveries between repetitions are not main work.
// Never substitute the full session duration for an unknown work interval.
export function trainingAllocation(sessions: readonly PlanSession[]): AllocationPart[] | undefined {
  const totals = new Map<string, number>()
  const add = (label: string, seconds: number) => {
    if (seconds > 0) totals.set(label, (totals.get(label) ?? 0) + seconds)
  }
  let other = 0
  for (const s of sessions) {
    if (s.role === "REST") continue
    const total = sessionUpperSeconds(s)
    if (!total) return
    if (s.role === "EASY") {
      add(isLongRun(s) ? "롱런" : workNames[s.plannedEnergyIntent], total)
      continue
    }
    const p = s.prescription
    let main = 0
    if (p.kind === "PACE_TARGET") main = p.totals.totalRepetitions * p.targetRepSeconds
    else if (p.kind === "RPE_TIME_RANGE" && p.catalogWorkout) {
      const workout = resolveCatalogBinding(p.catalogWorkout)
      if (!workout || workout.unresolved.length || workout.unavailable.length) return
      for (const step of workout.steps) {
        if (step.phase !== "main" || step.kind !== "WORK") continue
        if (!step.seconds) return
        main += step.seconds.maximum
      }
    }
    if (!main || main > total) return
    add(p.kind === "PACE_TARGET" ? "목표 페이스 달리기" : workNames[s.plannedEnergyIntent], main)
    other += total - main
  }
  add("준비, 회복, 정리", other)
  return [...totals].map(([label, seconds]) => ({ label, seconds }))
}
