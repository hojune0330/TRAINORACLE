import type { JournalEntry } from "./journal-schema"
import { directReport } from "./accepted-main-change"
import { isoShift } from "./dates"
import { recentReviewSignal } from "./recent-pain-review"
import { readMainEffort } from "./main-effort-review"
import { compareMainWork, priorityNote, readWorkPriority, type WorkPriority } from "./event-work-priority"
import { practiceReadback } from "./practice-contrast"
import { assessMainResponse, type CoachDecision } from "./coach-decision"
import type { PlanBetaState } from "./plan-beta-schema"
import { LOWER_AFTER_REPEATED_ABOVE } from "./repeated-above-policy"
import { collectPlanJournalEvidence, type PlanJournalEvidenceRow, type PlanJournalHistory } from "./plan-journal-evidence"
import { allMains, canReviewLowerMain, comparableEffort, confirmedEffort, cycleEffortSignal, effortLabel, groupCycleEffort, mainConfirmationGap,
  needsCyclePainReview, type CycleEffort } from "./cycle-effort"

export const PLAN_CYCLE_RESPONSE_VERSION = "PLAN_CYCLE_RESPONSE_V3" as const

export type PlanCycleResponse = {
  readonly version: typeof PLAN_CYCLE_RESPONSE_VERSION
  readonly signal: ReturnType<typeof cycleEffortSignal>
  readonly recommendation: "MAINTAIN" | "MAINTAIN_OR_VARY_METHOD" | "REDUCE_OR_REVIEW" | "MAINTAIN_AND_REVIEW"
  readonly headline: string
  readonly linkedResultCount: number
  readonly comparableRpeCount: number
  readonly withinRangeCount: number
  readonly higherThanRangeCount: number
  readonly lowerThanRangeCount: number
  readonly unknownCount: number
  readonly rows: readonly PlanJournalEvidenceRow[]
  readonly efforts?: readonly CycleEffort[]
  readonly coachingNote?: string
  readonly decision?: CoachDecision
  readonly workPriority?: WorkPriority
  readonly painReview?: true
  readonly rejectedLinkCount: number
  readonly duplicateCount: number
  readonly conflictCount: number
  readonly archivedResultCount: number
  readonly historyReadIncomplete: boolean
  readonly evidence: readonly string[]
}

// Use the same denominator for the cycle decision and each visible target.
export function planComparisonScope(state: PlanBetaState) {
  const catalog = state.activePlan.sessions.filter(s => s.prescription.kind === "RPE_TIME_RANGE" && s.prescription.catalogWorkout)
  const isDetailed = (row: PlanJournalEvidenceRow) => catalog.some(s => s.day === row.day && s.slot === row.slot)
  const include = (row: PlanJournalEvidenceRow) => isDetailed(row) ? confirmedEffort(row) : comparableEffort(row)
  return { isDetailed, include, hasCatalog: catalog.length > 0 }
}

function detailedMainScope(state: PlanBetaState, quality: readonly CycleEffort[]) {
  const all = allMains(quality)
  if (state.version !== 3 || !all) return
  const sessions = state.activePlan.sessions.filter(s => s.role === "QUALITY")
  const ids = sessions.map(({ prescription }) =>
    prescription.kind === "RPE_TIME_RANGE" ? prescription.catalogWorkout?.catalogId : undefined)
  if (ids.some(id => !id)) return
  return { group: all.effort, label: all.label, sessions, ids }
}

function splitMainFeedback(state: PlanBetaState, rows: readonly PlanJournalEvidenceRow[], entries: readonly JournalEntry[]) {
  const mains = rows.filter(row => row.role === "QUALITY")
  const done = mains.find(confirmedEffort)
  const missed = mains.find(row => row.comparison === "NOT_PERFORMED")
  if (state.activePlan.selectionActor !== "SELF" || mains.length !== 2 || !done || !missed || state.progress.some(p =>
    p.sessionDay === missed.day && p.sessionSlot === missed.slot && p.state === "COMPLETED")) return
  // Quick rest and skip logs have no actual time of day. The verified plan
  // link identifies the missed slot; a contrary actual slot is ambiguous.
  // A stated cause was already answered in assessMainResponse and never gets this question.
  const report = directReport(missed, entries)
  if (!directReport(done, entries) || report?.fieldProvenance?.activityOutcome?.provenance !== "EXPLICIT"
    || report.plannedSessionLink?.sessionSlot !== missed.slot
    || (report.activitySlot !== undefined && (report.activitySlot !== missed.slot
      || report.fieldProvenance.activitySlot?.provenance !== "EXPLICIT"))) return
  const result = done.comparison === "ABOVE_RANGE" ? "목표보다 힘들었어요"
    : done.comparison === "BELOW_RANGE" ? "목표보다 편했어요" : "목표에 맞았어요"
  const decision: CoachDecision = {
    scope: "MAIN_RESPONSE_V1", action: "CHECK", reason: "MISSED_MAIN",
    observedOn: missed.date, observedSlot: missed.slot,
    observation: "본운동 두 번 중 한 번을 마쳤어요. 그날은 " + result + ".",
    next: "한 번의 기록만으로 훈련량을 바꾸지 않아요.",
    nextQuestion: missed.day + "일 차에는 시간이 부족했나요, 몸이 힘들었나요?",
  }
  return {
    headline: "본운동 두 번 중 한 번을 마쳤어요",
    note: mains.sort((a, b) => a.day - b.day || a.slot.localeCompare(b.slot))
      .map(row => `${row.day}일 차 ${row.slot === "AM" ? "오전" : "오후"} 본운동은 ${row === done ? result : "하지 않았어요"}.`).join(" "),
    decision,
  }
}

function confirmedMainFeedback(group: CycleEffort, label: string, ids: readonly (string | undefined)[]) {
  const scope = `${label} ${group.confirmed}회`
  switch (readMainEffort(group, ids)) {
    case "ABOVE_AT_LIMIT":
      return {
        headline: "양을 줄인 뒤에도 본운동이 목표보다 힘들었어요",
        note: `${scope} 중 ${group.above}회가 목표보다 힘들었어요. 이미 양을 줄인 훈련이라 다음 계획을 정하기 전에 훈련 구성을 다시 검토해요.`,
      }
    case "ALL_BELOW":
      return {
        headline: "본운동이 모두 목표보다 편했어요",
        note: `${scope} 모두 목표보다 편했어요. 훈련량을 자동으로 늘리지는 않아요.`,
      }
    case "ONE_ABOVE":
      return {
        headline: "본운동이 한 번만 목표보다 힘들었어요",
        note: `${scope} 중 1회만 목표보다 힘들었어요. 그날의 기록을 다시 살펴봐요.`,
      }
    case "ALL_WITHIN":
      return {
        headline: "본운동이 모두 목표 범위 안이었어요",
        note: `${scope} 모두 힘든 정도가 목표 범위 안이었어요.`,
      }
  }
}

export function derivePlanCycleResponse(
  entries: readonly JournalEntry[],
  state: PlanBetaState,
  history?: PlanJournalHistory,
  asOf?: string,
): PlanCycleResponse {
  return readPlanCycleFeedback(entries, state, history, asOf).response
}

// Keep display-only context out of the cycle response contract.
export function readPlanCycleFeedback(
  entries: readonly JournalEntry[],
  state: PlanBetaState,
  history?: PlanJournalHistory,
  asOf?: string,
) {
  const available = asOf ? entries.filter(entry => entry.date <= asOf) : entries
  const evidence = collectPlanJournalEvidence(available, state, history)
  // Section 13 preserves the prescription at each verified occurrence across replacements.
  const { isDetailed, include, hasCatalog } = planComparisonScope(state)
  const counted = evidence.rows.filter(include)
  const detailedRows = evidence.rows.filter(isDetailed)
  const confirmedCount = detailedRows.filter(confirmedEffort).length
  const withinRangeCount = counted.filter(row => row.comparison === "WITHIN_RANGE").length
  const higherThanRangeCount = counted.filter(row => row.comparison === "ABOVE_RANGE").length
  const lowerThanRangeCount = counted.filter(row => row.comparison === "BELOW_RANGE").length
  const comparableRpeCount = evidence.rows.filter(comparableEffort).length
  const unknownCount = evidence.rows.length - comparableRpeCount
  const groups = groupCycleEffort(state.activePlan.sessions, evidence.rows, include)
  const efforts = groups.map(g => g.effort)
  const recent = asOf ? recentReviewSignal(available, asOf, () => history?.kind === "loaded" ? history : null) : null
  const pain = needsCyclePainReview(state.progress, evidence.rows) || recent?.kind === "journal"
  const historyReadIncomplete = evidence.historyReadIncomplete || recent?.kind === "uncertain"
  const unreliable = historyReadIncomplete || evidence.rejectedLinkCount > 0
  const repeated = efforts.filter(e => e.above >= 2)
  const main = repeated.find(canReviewLowerMain)
  // Legacy, user-requested plan comparison is not an automatic catalogue
  // reduction. Do not surface it by pooling unrelated support/MAIN records.
  const legacyReview = !hasCatalog
    && groups.some(g => g.effort.above >= 2 && g.observations.every(r => !r.incompleteDose && r.comparison !== "CONFLICTING_RESULT"))

  const signal = cycleEffortSignal(efforts, evidence.rows.length, counted.length, withinRangeCount)
  const mainGap = mainConfirmationGap(evidence.rows)
  const recoveryReview = !pain && !unreliable && !evidence.conflictCount && mainGap && evidence.rows.some(row => row.mainRecoveryConflict)
    ? "본운동을 마쳤는지 먼저 확인해요" : undefined
  const quality = efforts.filter(e => e.role === "QUALITY")
  const scope = detailedMainScope(state, quality)
  const unlinked = scope?.group.planned === 2 && scope.group.linked === 1 && scope.group.confirmed === 1
    ? scope.sessions.find(s => !evidence.rows.some(r => r.day === s.day && r.slot === s.slot)
      && !state.progress.some(p => p.sessionDay === s.day && p.sessionSlot === s.slot
        && (p.state === "SKIPPED" || p.state === "RESTED")))
    : undefined
  const date = unlinked && isoShift(state.intake.startDate ?? state.generatedAt.slice(0, 10), unlinked.day - 1)
  const upcoming = date && asOf && date >= asOf && unlinked && !state.progress.some(p =>
    p.sessionDay === unlinked.day && p.sessionSlot === unlinked.slot)
    ? { date, slot: unlinked.slot } : undefined
  const missing = upcoming ? undefined : unlinked
  // A run of matching easy days cannot qualify a different, unfinished MAIN.
  const matchedGroup = (quality.length ? quality : efforts).some(e => e.within >= 2
    && e.confirmed === e.within && e.confirmed === e.planned)
  const recommendation: PlanCycleResponse["recommendation"] = pain ? "MAINTAIN_AND_REVIEW"
    : missing ? "MAINTAIN_AND_REVIEW"
    : detailedRows.length > confirmedCount && !main ? "MAINTAIN_AND_REVIEW"
    : !comparableRpeCount ? "MAINTAIN"
    : evidence.conflictCount > 0 && !main ? "MAINTAIN_AND_REVIEW"
    : unreliable ? "MAINTAIN_AND_REVIEW"
    : mainGap && !main ? "MAINTAIN_AND_REVIEW"
    : signal === "REPEATED_MATCH" && !matchedGroup ? "MAINTAIN_AND_REVIEW"
    : signal === "REPEATED_MATCH" ? "MAINTAIN_OR_VARY_METHOD"
    : main || legacyReview ? LOWER_AFTER_REPEATED_ABOVE ? "REDUCE_OR_REVIEW" : "MAINTAIN_AND_REVIEW"
    : signal === "MIXED_SIGNAL" || signal === "REPEATED_HIGHER_EFFORT" ? "MAINTAIN_AND_REVIEW"
    : "MAINTAIN"
  const headline: Record<PlanCycleResponse["signal"], string> = {
    NO_LINKED_RESULTS: "계획에서 이어 쓴 일지가 아직 없어요",
    NO_COMPARABLE_RESULTS: "연결된 일지는 있지만 계획 RPE와 비교할 기록은 없어요",
    ONE_SIGNAL: "계획 RPE와 비교할 수 있는 기록은 1건이에요",
    REPEATED_MATCH: "반복 기록이 계획 RPE 범위와 맞았어요",
    SEPARATE_MATCHES: "각 훈련의 힘든 정도가 목표에 맞았어요",
    REPEATED_HIGHER_EFFORT: "반복 기록의 RPE가 계획보다 높았어요",
    MIXED_SIGNAL: "각 훈련의 계획 RPE와 실제 느낌에 차이가 있어요",
  }

  const support = repeated.find(e => e.role === "EASY")
  const canExplain = scope && !pain && !unreliable && !evidence.conflictCount && !mainGap && (!support || main)
  const split = canExplain && scope.group.planned === 2 && !evidence.duplicateCount
    ? splitMainFeedback(state, evidence.rows, available) : undefined
  const feedback = canExplain ? confirmedMainFeedback(scope.group, scope.label, scope.ids) ?? split : undefined
  const coachingNote = pain ? "통증을 남긴 날이 있어요. 다음 훈련을 정하기 전에 몸 상태부터 확인해 주세요."
    : unreliable ? "연결을 확인하지 못한 기록이 있어요. 일지부터 확인해 주세요."
    : evidence.conflictCount > 0 && !legacyReview ? "같은 훈련에 서로 다른 기록이 있어요. 진행 상태와 일지를 확인해 주세요."
    : mainGap !== null ? mainGap
    : missing ? `${missing.day}일 차 ${missing.slot === "AM" ? "오전" : "오후"} 본운동에 연결된 일지가 없어요. 그날의 기록을 확인해 주세요.`
    : feedback ? feedback.note
    : main ? `${effortLabel(main)} ${main.comparable}회 중 ${main.above}회가 목표보다 힘들었어요. ${LOWER_AFTER_REPEATED_ABOVE
      ? "같은 방식으로 양을 줄일 수 있는지 확인해요." : "양은 그대로 두고, 다음에는 조금 천천히 시작해요."}`
    : signal === "SEPARATE_MATCHES" ? "서로 다른 목적의 훈련이 한 번씩 맞았어요. 같은 훈련이 반복된 건 아니에요."
    : signal === "REPEATED_MATCH" && recommendation === "MAINTAIN_AND_REVIEW" ? "느낌은 목표에 맞았어요. 실제로 마친 구간을 먼저 확인해요."
    : repeated.some(e => e.role === "QUALITY") ? "본운동을 계획대로 마쳤는지 모두 확인되지 않아 양을 바꾸지 않아요."
    : support && !legacyReview ? `${effortLabel(support)} ${support.comparable}회 중 ${support.above}회가 목표보다 힘들었어요. 그날의 속도와 몸 상태를 돌아봐요.`
    : !repeated.length && higherThanRangeCount >= 2 ? "서로 다른 목적의 훈련에서 한 번씩 힘들었어요. 같은 훈련의 반복으로 보지 않아요."
    : undefined
  const response: PlanCycleResponse = {
    version: PLAN_CYCLE_RESPONSE_VERSION,
    signal,
    recommendation,
    ...(pain ? { painReview: true as const } : {}),
    headline: pain ? "훈련량보다 몸 상태를 먼저 확인해요"
      : recoveryReview ?? (counted.length < comparableRpeCount
        ? `점수를 비교할 수 있는 상세 훈련 ${detailedRows.filter(comparableEffort).length}회 중 ${confirmedCount}회는 계획대로 마친 기록이 확인됐어요.`
        : feedback?.headline ?? headline[signal]),
    efforts,
    ...(coachingNote ? { coachingNote } : {}),
    linkedResultCount: evidence.rows.length,
    comparableRpeCount,
    withinRangeCount,
    higherThanRangeCount,
    lowerThanRangeCount,
    unknownCount,
    rows: evidence.rows,
    rejectedLinkCount: evidence.rejectedLinkCount,
    duplicateCount: evidence.duplicateCount,
    conflictCount: evidence.conflictCount,
    archivedResultCount: evidence.archivedResultCount,
    historyReadIncomplete,
    evidence: [
      `현재 계획에 연결된 훈련 ${evidence.rows.length}건`,
      `직접 입력 RPE 비교 ${comparableRpeCount}건`,
      ...(evidence.archivedResultCount > 0 ? [`같은 주기의 변경 전 계획에서 확인한 훈련 ${evidence.archivedResultCount}건 포함`] : []),
      ...(historyReadIncomplete ? ["변경 전 계획을 불러오지 못해 일부 일지의 연결을 확인하지 못했어요."] : []),
      `${detailedRows.length ? "상세 훈련 수행 확인 " + confirmedCount + "건, " : ""}계획 범위 안 ${withinRangeCount}건, 높음 ${higherThanRangeCount}건, 낮음 ${lowerThanRangeCount}건`,
      `점수 비교 불가 ${unknownCount}건`,
      ...(evidence.rejectedLinkCount > 0 ? [`현재 계획·날짜와 연결이 맞지 않아 제외 ${evidence.rejectedLinkCount}건`] : []),
      ...(evidence.duplicateCount > 0 ? [`같은 기록의 중복 사본 제외 ${evidence.duplicateCount}건`] : []),
      ...(evidence.conflictCount > 0 ? [`서로 다른 기록이 겹쳐 비교하지 않은 훈련 ${evidence.conflictCount}건`] : []),
    ],
  }
  const remaining = asOf && date && unlinked ? { date, slot: unlinked.slot, upcoming: !!upcoming } : undefined
  const decision = assessMainResponse(state, response, available, history, remaining, asOf) ?? split?.decision
  if (decision && ["ONE_HIGH", "IN_RANGE", "NOT_ABOVE"].includes(decision.reason) &&
      state.version === 3 && history && asOf && !decision.previousChange) {
    const pair = compareMainWork(state, response, available, history)
    const workPriority = pair && decision.reason === "ONE_HIGH" ? readWorkPriority(pair) : undefined
    if (workPriority) {
      const observation = priorityNote(workPriority)
      const { comparison: _otherWorkout, ...current } = decision
      return { response: { ...response, workPriority, decision: { ...current, reason: "WORK_PRIORITY",
        observedOn: workPriority.observedOn, observedSlot: workPriority.sourceSlot, observation,
        next: "처음부터 목표 안에서 달릴 수 있는지 확인해요." } }, mainHeadline: recoveryReview ?? observation }
    }
    const previousChange = pair && practiceReadback(pair, state.intake)
    if (previousChange) {
      const { comparison: _otherWorkout, ...current } = decision
      return { response: { ...response, decision: { ...current, previousChange } }, mainHeadline: recoveryReview ?? feedback?.headline }
    }
  }
  return { response: decision ? { ...response, decision } : response, mainHeadline: recoveryReview ?? feedback?.headline }
}
