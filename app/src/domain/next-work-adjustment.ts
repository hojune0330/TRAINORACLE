import type { PlanSession } from "@impl/plan-generator/types"
import { resolveCatalogBinding } from "@impl/prescription/catalog-session-binding"
import { comparableEffort, confirmedEffort } from "./cycle-effort"
import type { PlanChangeReason } from "./journal-schema"
import type { PlanJournalEvidenceRow } from "./plan-journal-evidence"
import { displayedSplits, orderedTimes } from "./split-timing"

/** How far to slow down is the coach's decision and is still open. Nothing in the
 * engine may turn a direction into a number until this says otherwise. */
export const PACE_EASE_AMOUNT = "UNDECIDED" as const

type Purpose = PlanSession["plannedEnergyIntent"]
export type PaceChange = "EASE" | "START_ON_TARGET"
export type NextWorkAdjustment = {
  readonly purpose: Purpose
  /** EASE keeps the planned pace as the fastest allowed. It never carries an amount. */
  readonly pace?: { readonly change: PaceChange; readonly because: "TOO_HARD" | "REPEATED_ABOVE" | "FAST_START"
    readonly amount: typeof PACE_EASE_AMOUNT | null; readonly observedOn: string; readonly day: number; readonly slot: "AM" | "PM" }
  /** The work and its pace were fine. Only the time was short. */
  readonly time?: { readonly observedOn: string; readonly day: number; readonly slot: "AM" | "PM" }
}

const PACE_CUES: Record<PaceChange, string> = {
  EASE: "목표보다 빠르게 뛰지 마세요. 힘들면 더 늦춰도 괜찮아요.",
  START_ON_TARGET: "처음부터 목표 속도로 시작해요. 먼저 빨라지지 않게 해요.",
}

export function hasNumericPace({ prescription: p }: Pick<PlanSession, "prescription">): boolean {
  return p.kind === "PACE_TARGET" || p.kind === "RPE_TIME_RANGE" && !!p.catalogWorkout
    && !!resolveCatalogBinding(p.catalogWorkout)?.steps.some(s => s.phase === "main" && s.kind === "WORK"
      && (s.paceSecondsPerKm !== null || s.targetModel === "EXPLICIT_SEGMENT_SECONDS"))
}

/** The one sentence about speed. The next-plan screen and the saved workout both read it from here,
 * so they can never say two things. A workout without a printed pace is judged by feel. */
export function paceCue(adjustment: Pick<NextWorkAdjustment, "pace"> | undefined, session: Pick<PlanSession, "prescription">): string | undefined {
  if (!adjustment?.pace) return
  if (hasNumericPace(session)) return PACE_CUES[adjustment.pace.change]
  return adjustment.pace.change === "EASE" ? "지난번보다 천천히 시작해요. 정한 힘든 정도를 넘기지 마세요." : undefined
}

type Row = PlanJournalEvidenceRow & { readonly statedReason?: PlanChangeReason }

/** An unfinished or missed workout whose cause the athlete already gave needs no second question. */
export function answeredReason(row: Row): PlanChangeReason | undefined {
  if (row.role !== "QUALITY" || row.adaptationEligibility === "PAIN_SIGNAL") return
  return row.comparison === "NOT_PERFORMED" || row.comparison === "CHANGED_SESSION" && row.reportedKind !== "DIFFERENT_WORKOUT"
    ? row.statedReason : undefined
}

/** Out faster than planned and home slower than planned, in whole seconds as a runner times them.
 * A steady run a tenth ahead, or a fast start that held, is not a mistake to correct. */
export function startedTooFast(row: PlanJournalEvidenceRow): boolean {
  const execution = row.executionComparison
  if (!confirmedPace(row) || execution?.kind !== "compared" || execution.changed || execution.incompleteDose || !execution.splits) return false
  const opening = orderedTimes(execution.splits)?.[0]
  if (opening === undefined) return false
  const { first, last, targetSeconds } = displayedSplits(execution.splits)
  const target = Math.round(targetSeconds)
  return Math.round(opening) < target && Math.round(first) < target && Math.round(last) > target
}

// Lap times answer this on their own. A missing effort score does not hide them.
const confirmedPace = (row: PlanJournalEvidenceRow) => row.adaptationEligibility === "CONFIRMED"
  && (comparableEffort(row) || row.comparison === "NO_PLANNED_RPE" || row.comparison === "RPE_MISSING")

const order = (a: Row, b: Row) => a.date.localeCompare(b.date) || a.slot.localeCompare(b.slot)

/** A later workout that went to plan already answers an earlier one that did not. */
export const settledLater = (row: Row, rows: readonly Row[]) =>
  rows.some(later => order(later, row) > 0 && confirmedEffort(later) && later.comparison !== "ABOVE_RANGE")

/** The last hard workout missed because the athlete was worn out, with nothing since to show the body
 * is ready again. Whatever else was logged, this stays open until the athlete answers it. */
export function recoveryCheck(rows: readonly Row[]): Row | undefined {
  const mains = rows.filter(r => r.role === "QUALITY").sort(order)
  return mains.filter(r => r.comparison === "NOT_PERFORMED" && answeredReason(r) === "TOO_HARD" && !settledLater(r, mains)).at(-1)
}

/** What one cycle of one kind of hard workout says about the next one. It proposes a direction
 * only, never more work, and stays empty when nothing needs to change or the evidence is unclear. */
export function nextWorkAdjustment(purpose: Purpose, observations: readonly Row[], reliable: boolean): NextWorkAdjustment | undefined {
  if (!reliable || !observations.length || observations.some(r => r.adaptationEligibility === "PAIN_SIGNAL"
    || r.comparison === "CONFLICTING_RESULT")) return
  const rows = [...observations].sort(order)
  const at = (row: Row) => ({ observedOn: row.date, day: row.day, slot: row.slot })
  // A skipped day shows neither how the pace felt nor how many minutes there are next time.
  const open = (reason: PlanChangeReason) => rows.filter(r => r.comparison !== "NOT_PERFORMED" && answeredReason(r) === reason
    && !settledLater(r, rows)).at(-1)
  const hard = open("TOO_HARD"), short = open("TIME_SHORT")
  const above = rows.filter(r => confirmedEffort(r) && r.comparison === "ABOVE_RANGE")
  const fast = rows.at(-1)!
  const pace: NextWorkAdjustment["pace"] = hard ? { change: "EASE", because: "TOO_HARD", amount: PACE_EASE_AMOUNT, ...at(hard) }
    : above.length >= 2 && above.length + rows.filter(r => confirmedEffort(r) && r.comparison !== "ABOVE_RANGE").length === rows.length
      ? { change: "EASE", because: "REPEATED_ABOVE", amount: PACE_EASE_AMOUNT, ...at(above.at(-1)!) }
    : startedTooFast(fast) ? { change: "START_ON_TARGET", because: "FAST_START", amount: null, ...at(fast) } : undefined
  if (!pace && !short) return
  return { purpose, ...(pace ? { pace } : {}), ...(short ? { time: at(short) } : {}) }
}

/** One entry per kind of hard workout in the plan. */
export function cycleAdjustments(sessions: readonly PlanSession[], rows: readonly Row[], reliable: boolean): readonly NextWorkAdjustment[] {
  const mains = sessions.filter(s => s.role === "QUALITY")
  return [...new Set(mains.map(s => s.plannedEnergyIntent))].flatMap(purpose => {
    const own = rows.filter(r => r.role === "QUALITY" && mains.some(s => s.plannedEnergyIntent === purpose && s.day === r.day && s.slot === r.slot))
    const adjustment = nextWorkAdjustment(purpose, own, reliable)
    return adjustment ? [adjustment] : []
  })
}
