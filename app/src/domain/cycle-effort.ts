import type { PlanProgressState, PlanSession } from "@impl/plan-generator/types"
import type { PlanJournalEvidenceRow } from "./plan-journal-evidence"

type Address = Pick<PlanSession, "role" | "plannedEnergyIntent" | "day" | "slot">
export type CycleEffort = {
  readonly role: "EASY" | "QUALITY"
  readonly purpose: Address["plannedEnergyIntent"]
  readonly planned: number
  readonly linked: number
  readonly comparable: number
  readonly confirmed: number
  readonly above: number
  readonly within: number
  readonly below: number
}

export function comparableEffort(row: PlanJournalEvidenceRow) {
  return row.comparison === "WITHIN_RANGE" || row.comparison === "BELOW_RANGE" || row.comparison === "ABOVE_RANGE"
}

export function confirmedEffort(row: PlanJournalEvidenceRow) {
  return comparableEffort(row) && row.adaptationEligibility === "CONFIRMED" && !row.incompleteDose
}

/** An effort score is not proof that the work and the prescribed recoveries were completed. */
export function matchedMainDose(row: PlanJournalEvidenceRow) {
  const dose = row.executionComparison
  return row.role === "QUALITY" && row.source === "ACTIVE" && confirmedEffort(row) &&
    !row.reportedChange && !row.durationConflict && !row.mainRecoveryConflict &&
    dose?.kind === "compared" && dose.changed === false && dose.incompleteDose === false
}

// A demanding recovery session is not a second observation of the main workout.
export function recoveryAfterInRangeMain(groups: readonly CycleEffort[]) {
  const main = groups.filter(e => e.role === "QUALITY")
  const support = groups.filter(e => e.role === "EASY" && e.purpose === "RECOVERY_INTENT")
  const [quality] = main, [recovery] = support
  if (main.length !== 1 || !quality || quality.planned !== 1 || quality.within !== 1
    || support.length !== 1 || !recovery || recovery.above < 2
    || groups.some(e => e !== recovery && e.role === "EASY" && e.above >= 2)) return
  if ([quality, recovery].every(e => e.linked <= e.planned && e.linked === e.comparable && e.comparable === e.confirmed
    && e.confirmed === e.above + e.within + e.below)) return recovery
}

export function recoveryEffortNote(group: CycleEffort) {
  const count = group.above === group.comparable ? `${group.above}번 모두`
    : `${group.comparable}번 중 ${group.above}번이`
  const scope = group.planned === group.comparable ? "회복 운동은" : "기록이 있는 회복 운동은"
  return `${scope} ${count} 목표보다 힘들었어요.`
}

export function needsCyclePainReview(progress: readonly { state: PlanProgressState }[], rows: readonly PlanJournalEvidenceRow[]) {
  return progress.some(p => p.state === "PAIN_CHECKIN") || rows.some(r => r.adaptationEligibility === "PAIN_SIGNAL")
}

// A reported effort remains observable even when it cannot verify the prescribed work.
export function mainConfirmationGap(rows: readonly PlanJournalEvidenceRow[]): string | null {
  const recovery = rows.find(row => row.role === "QUALITY" && row.mainRecoveryConflict && row.comparison === "CHANGED_SESSION")
  if (recovery) {
    const when = recovery.day + "일 차 " + (recovery.slot === "AM" ? "오전" : "오후")
    return when + " 일지에 회복 운동과 본운동 완료가 함께 있어요. 본운동도 했는지 확인해 주세요."
  }
  const pending = rows.filter(row => row.role === "QUALITY" && comparableEffort(row) && !confirmedEffort(row))
  const first = pending.find(row => row.incompleteDose) ?? pending[0]
  if (!first) return null
  const when = first.day + "일 차 " + (first.slot === "AM" ? "오전" : "오후")
  return first.incompleteDose
    ? when + "에 반복이나 회복 기록이 빠졌어요. 훈련량은 그대로 뒀어요."
    : when + "의 수행 여부와 시간대, 통증 응답을 모두 확인하지 못해 훈련량을 그대로 뒀어요."
}

// The caller verifies the links and de-duplicates occurrences. The purpose comes
// from the prescription, never the journal's self-selected activity label.
export function groupCycleEffort(sessions: readonly Address[], rows: readonly PlanJournalEvidenceRow[],
  mode: "confirmed" | "descriptive" | ((row: PlanJournalEvidenceRow) => boolean) = "confirmed") {
  const groups = new Map<string, {
    role: CycleEffort["role"]; purpose: Address["plannedEnergyIntent"]
    planned: number; observations: PlanJournalEvidenceRow[]
  }>()
  for (const session of sessions) {
    if (session.role === "REST") continue
    const purpose = session.plannedEnergyIntent
    const key = `${session.role}:${purpose}`
    const group = groups.get(key) ?? { role: session.role, purpose, planned: 0, observations: [] as PlanJournalEvidenceRow[] }
    group.planned++
    const row = rows.find(r => r.day === session.day && r.slot === session.slot && r.role === session.role)
    if (row) group.observations.push(row)
    groups.set(key, group)
  }
  return [...groups.values()].map(({ observations, ...scope }) => {
    const confirmed = observations.filter(confirmedEffort)
    const counted = typeof mode === "function" ? observations.filter(mode) : mode === "confirmed" ? confirmed : observations
    const effort: CycleEffort = {
      ...scope, linked: observations.length,
      comparable: observations.filter(comparableEffort).length,
      confirmed: confirmed.length,
      above: counted.filter(r => r.comparison === "ABOVE_RANGE").length,
      within: counted.filter(r => r.comparison === "WITHIN_RANGE").length,
      below: counted.filter(r => r.comparison === "BELOW_RANGE").length,
    }
    return { effort, observations }
  })
}

// A repeated observation alone is not a dose decision (cycle contract, section 14).
export function canReviewLowerMain(effort: CycleEffort) {
  return effort.role === "QUALITY" && effort.above >= 2 && effort.confirmed === effort.planned
}

// A second reduction is not on the approved ladder. A new request for the
// same purpose must not reset this check by discarding the old prescription.
export function aboveReducedLimit(sessions: readonly PlanSession[], rows: readonly PlanJournalEvidenceRow[]): boolean {
  const mains = sessions.filter(s => s.role === "QUALITY")
  if (mains.length < 2 || !mains.every(s => s.prescription.kind === "RPE_TIME_RANGE"
    && s.prescription.catalogWorkout?.catalogId.endsWith("-LOWER"))) return false
  const groups = groupCycleEffort(mains, rows)
  return groups.length === 1 && canReviewLowerMain(groups[0]!.effort)
}

export function cycleEffortSignal(efforts: readonly CycleEffort[], linked: number, comparable: number, within: number) {
  if (!linked) return "NO_LINKED_RESULTS"
  if (!comparable) return "NO_COMPARABLE_RESULTS"
  if (comparable === 1) return "ONE_SIGNAL"
  if (efforts.some(e => e.above >= 2)) return "REPEATED_HIGHER_EFFORT"
  if (within !== comparable) return "MIXED_SIGNAL"
  return efforts.some(e => e.within >= 2) ? "REPEATED_MATCH" : "SEPARATE_MATCHES"
}

const purposeName = {
  BASE_INTENT: "기초 달리기", RECOVERY_INTENT: "회복 운동", LT_INTENT: "템포 훈련",
  VO2_INTENT: "유산소 반복 훈련", GLY_INTENT: "고강도 반복 훈련",
  ATP_PC_INTENT: "짧은 스피드 훈련", MIXED_INTENT: "혼합 훈련",
}

export function effortLabel(effort: CycleEffort) {
  return effort.role === "EASY" && effort.purpose === "BASE_INTENT" ? "가벼운 달리기" : purposeName[effort.purpose]
}

/** Every score was already compared with its own target, so hard days of two kinds can be counted together.
 * This describes the plan. Reducing one workout still asks for two results of that same kind. */
export function allMains(mains: readonly CycleEffort[]): { readonly effort: CycleEffort; readonly label: string } | undefined {
  const [first] = mains
  if (!first || mains.length === 1) return first && { effort: first, label: effortLabel(first) }
  const total = (key: "planned" | "linked" | "comparable" | "confirmed" | "above" | "within" | "below") =>
    mains.reduce((sum, effort) => sum + effort[key], 0)
  return { label: "본운동", effort: { ...first, planned: total("planned"), linked: total("linked"), comparable: total("comparable"),
    confirmed: total("confirmed"), above: total("above"), within: total("within"), below: total("below") } }
}

export function effortSummary(effort: CycleEffort) {
  const { planned, confirmed, above, within, below } = effort
  const counts = [above && `목표보다 힘듦 ${above}회`, within && `목표 범위 ${within}회`, below && `목표보다 편함 ${below}회`]
  const total = above + within + below
  const scope = confirmed === total ? `${confirmed}회 확인` : `${total}회 비교`
  return [`${effortLabel(effort)} ${planned}회 중 ${scope}`, ...counts.filter(Boolean)].join(", ")
}
