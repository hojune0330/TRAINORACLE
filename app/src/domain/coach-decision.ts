import type { PlanSession } from "@impl/plan-generator/types"
import { resolveCatalogBinding } from "@impl/prescription/catalog-session-binding"
import { directReport, previousFrame, reducedMainReadback, repeatReadback } from "./accepted-main-change"
import { displayedSplits, orderedTimes, splitDelta } from "./split-timing"
import { catalogDosePreview } from "./catalog-dose-options"
import { notationTime, sessionCatalogProfile } from "./workout-notation"
import { isoShift } from "./dates"
import { projectedPlanSessions } from "./plan-schedule"
import type { CatalogCycleSuccessorSummary } from "./catalog-cycle-successor"
import { aboveReducedLimit, confirmedEffort, effortLabel, groupCycleEffort } from "./cycle-effort"
import type { JournalEntry, PostSessionEntry } from "./journal-schema"
import { parsePlanBetaState, type PlanBetaState, type PlanBetaStateV3 } from "./plan-beta-schema"
import { LOWER_AFTER_REPEATED_ABOVE } from "./repeated-above-policy"
import type { PlanCycleResponse } from "./plan-cycle-response"
import type { PlanJournalEvidenceRow, PlanJournalHistory } from "./plan-journal-evidence"

export type MainDose = {
  readonly repetitions: number
  readonly workSeconds: number
  readonly totalSeconds: number
  readonly maxRpe: number
  readonly distanceM: number | null
  readonly minRpe: number
  readonly minWorkSeconds: number
  readonly fixedRepSeconds?: number
  readonly recovery?: { readonly seconds: number; readonly mode: string }
}

export type CoachDecision = {
  readonly scope: "MAIN_RESPONSE_V1" | "PACE_EXECUTION_V1" | "EASY_RESPONSE_V1"
  readonly action: "CHECK" | "HOLD" | "KEEP" | "REVIEW_LOWER" | "REDUCE" | "RESCHEDULE" | "OBSERVE"
  readonly reason: string
  readonly observation: string
  readonly next: string
  readonly nextQuestion?: string
  readonly observedOn?: string
  readonly observedSlot?: "AM" | "PM"
  readonly previousChange?: string
  readonly followUp?: { readonly sessions: number; readonly previousAbove: number; readonly currentAbove: number }
  readonly comparison?: NonNullable<ReturnType<typeof repeatReadback>>
  readonly timing?: { readonly distanceM: number; readonly targetSeconds: number; readonly first: number;
    readonly last: number; readonly half: number; readonly repetitions: number; readonly opening: number }
  readonly before?: MainDose
  readonly proposed?: MainDose
  readonly frameWork?: { readonly sessions: number; readonly fromSeconds: number; readonly toSeconds: number }
}

export function dose(session: PlanSession | undefined): MainDose | undefined {
  if (session?.role !== "QUALITY" || session.prescription.kind !== "RPE_TIME_RANGE") return
  const binding = session.prescription.catalogWorkout
  const workout = binding && resolveCatalogBinding(binding)
  const preview = workout && catalogDosePreview(workout)
  if (!workout || !preview || workout.unavailable.length) return
  const main = workout.steps.filter(step => step.phase === "main")
  const rep = main[0]?.seconds?.maximum
  const work = main.filter(step => step.kind === "WORK")
  const rest = main[1]
  const fixed = rep && work.every(step => step.seconds?.minimum === rep && step.seconds.maximum === rep)
  const sameBreak = rest?.kind === "RECOVERY" && rest.seconds?.maximum && main.length === 2 * work.length - 1
    && main.every((step, i) => i % 2 === 0 ? step.kind === "WORK" : step.kind === "RECOVERY"
      && step.modality === rest.modality && step.seconds?.minimum === rest.seconds?.maximum
      && step.seconds?.maximum === rest.seconds?.maximum)
  return { repetitions: preview.work.count, workSeconds: preview.work.maximum,
    minRpe: preview.rpe.minimum, minWorkSeconds: preview.work.minimum,
    ...(fixed ? { fixedRepSeconds: rep } : {}),
    ...(sameBreak && rest.seconds ? { recovery: { seconds: rest.seconds.maximum, mode: rest.modality } } : {}),
    totalSeconds: preview.total.maximum, maxRpe: preview.rpe.maximum, distanceM: workout.totals.mainDistanceM }
}

const at = (row: PlanJournalEvidenceRow) => row.date.slice(5).replace("-", "/") + (row.slot === "AM" ? " 오전" : " 오후")
const slotLabel = (date: string, slot: "AM" | "PM") => Number(date.slice(5, 7)) + "월 " + Number(date.slice(8)) + "일"
  + (slot === "AM" ? " 오전" : " 오후")
const byWorkout = (a: Pick<PlanSession, "day" | "slot">, b: Pick<PlanSession, "day" | "slot">) =>
  a.day - b.day || a.slot.localeCompare(b.slot)

function clarify(row: PlanJournalEvidenceRow): CoachDecision | undefined {
  const check = (reason: string, observation: string, nextQuestion: string): CoachDecision =>
    ({ scope: row.role === "EASY" ? "EASY_RESPONSE_V1" : "MAIN_RESPONSE_V1", action: "CHECK", reason, observation: at(row) + " " + observation,
      observedOn: row.date, observedSlot: row.slot, next: "이 기록은 훈련량을 정할 때 뺐어요.", nextQuestion })
  if (row.mainRecoveryConflict) return check("RECOVERY_OR_MAIN", "기록에 본운동 완료와 회복 운동이 함께 있어요.",
    "본운동도 했나요, 회복 운동만 했나요?")
  if (row.comparison === "CONFLICTING_RESULT") return check("CONFLICT", "기록이 서로 달라요.", "어느 기록이 실제로 한 운동인가요?")
  if (row.comparison === "NOT_PERFORMED") return
  if (row.durationConflict) return check("DURATION_CONFLICT", row.role === "EASY"
    ? "완료로 표시했지만 기록한 시간이 계획보다 짧아요." : "기록한 시간이 계획한 본운동보다 짧아요.",
    "시간을 뺀 구간이 있나요, 운동을 일찍 마쳤나요?")
  const recovery = row.executionComparison?.changedRecovery
  if (recovery && row.comparison === "CHANGED_SESSION" && !row.reportedChange) {
    const where = row.executionComparison?.recoveryChanges?.find(change => change.actual === recovery.actual && change.planned === recovery.planned)?.position
      ?? (recovery.terminal ? "마지막 반복 뒤" : "반복 사이")
    const change = recovery.actual === 0 ? where + "에 쉬지 않았어요."
      : where + "에 " + recovery.planned + "초 대신 " + recovery.actual + "초 쉬었어요."
    return check("RECOVERY_CHANGED", change, "쉬는 시간을 바꾼 이유가 있나요?")
  }
  const mode = row.executionComparison?.changedRecoveryMode
  if (mode && row.comparison === "CHANGED_SESSION" && !row.reportedChange) {
    const names = { WALK: "걷기", JOG: "조깅", STAND: "서서 쉬기" }
    return check("RECOVERY_MODE", "회복 방법을 바꿨어요. " + names[mode.planned] + " → " + names[mode.actual],
      "회복 방법을 바꾼 이유가 있나요?")
  }
  if (row.reportedKind === "SHORTER_DURATION" || row.reportedKind === "FEWER_REPETITIONS") {
    return check(row.reportedKind, row.reportedKind === "SHORTER_DURATION" ? "운동 시간을 줄였어요." : "반복 횟수를 줄였어요.",
      "시간이 부족했나요, 운동이 벅찼나요?")
  }
  if (row.comparison === "CHANGED_SESSION") return {
    scope: "MAIN_RESPONSE_V1", action: "CHECK", reason: row.reportedKind ?? "WORK_CHANGED",
    observation: at(row) + (row.reportedKind === "LIGHT_ACTIVITY" ? " 가볍게 움직였어요." : " 훈련이 원래 계획과 달랐어요."),
    observedOn: row.date, observedSlot: row.slot, next: "원래 본운동을 마친 횟수에는 넣지 않았어요.",
  }
  if (row.incompleteDose) {
    const field = row.executionComparison?.missingDoseFields?.[0]
    const recovery = field && field !== "workDistance" && field !== "workTime"
    return check("MISSING_SPLIT", recovery ? "회복 기록이 비어 있어요." : "본운동 기록이 비어 있어요.",
      recovery ? "반복 사이에 어떻게 쉬었나요?" : "어디까지 마쳤나요?")
  }
  if (row.comparison === "RPE_MISSING") return check("MISSING_EFFORT", "힘든 정도가 빠졌어요.", "얼마나 힘들었나요?")
  if (!confirmedEffort(row)) return check("UNCONFIRMED", "실제로 한 운동을 확인하지 못했어요.", "이 시간에 계획대로 마쳤나요?")
}

// Execution contract section 19: same distance, all splits, unchanged recovery.
// This is an execution cue for the original target, not a new pace prescription.
function assessPace(row: PlanJournalEvidenceRow, entries: readonly JournalEntry[]): CoachDecision | undefined {
  if (row.source !== "ACTIVE" || row.comparison === "NOT_PERFORMED") return
  if (row.comparison === "CONFLICTING_RESULT" || row.comparison === "CHANGED_SESSION" || row.incompleteDose) {
    const issue = clarify(row)
    return issue && { ...issue, scope: "PACE_EXECUTION_V1" }
  }
  const execution = row.executionComparison
  if (execution?.kind !== "compared" || !execution.splits || execution.changed || execution.incompleteDose
    || row.adaptationEligibility !== "CONFIRMED" || directReport(row, entries)?.planExecutionRelation !== "AS_PLANNED") return
  const times = orderedTimes(execution.splits)
  const opening = times?.[0]
  if (!opening || !times || times.length !== execution.completeDistanceCount || times.length !== execution.timedCount) return
  const { first, last, targetSeconds, half, distanceM } = displayedSplits(execution.splits)
  const delta = splitDelta(last, first)
  const fastStart = opening < targetSeconds && first < targetSeconds && delta > 0
  const observation = distanceM + "m씩 " + times.length + "회, " + (delta === 0 ? "앞뒤 평균이 같았어요."
    : "뒤 " + half + "회가 앞 " + half + "회보다 평균 " + Math.abs(delta) + "초 " + (delta > 0 ? "느렸어요." : "빨랐어요."))
  const next = fastStart ? "첫 구간은 " + opening + "초였어요. 같은 훈련을 할 때는 처음부터 목표 " + targetSeconds + "초에 맞춰 보세요."
    : delta > 0 ? "뒤로 갈수록 힘들었는지 돌아보세요. 이 기록만으로 원인을 정할 수 없어요."
    : "같은 훈련을 할 때 이번처럼 구간 시간과 쉬는 시간을 함께 남겨 주세요."
  return { scope: "PACE_EXECUTION_V1", action: "OBSERVE", observedOn: row.date, observedSlot: row.slot,
    reason: fastStart ? "FAST_START" : delta > 0 ? "LATER_SLOWER" : "LATER_NOT_SLOWER", observation, next,
    timing: { distanceM, targetSeconds, first, last, half, repetitions: times.length, opening } }
}

// Reconstruct only a change the athlete really accepted. An older score can
// explain that change, but never counts toward this frame's dose decision.
function priorAdjustment(state: PlanBetaStateV3, entries: readonly JournalEntry[], history: PlanJournalHistory | undefined,
  rows: readonly PlanJournalEvidenceRow[]): Pick<CoachDecision, "comparison" | "previousChange" | "followUp"> | undefined {
  if (state.periodization?.source !== "ROLLED_FORWARD" || history?.kind !== "loaded"
    || !rows.length || rows.some(row => row.source !== "ACTIVE" || !confirmedEffort(row))) return
  const plans = history.plans.map(parsePlanBetaState).filter((plan): plan is PlanBetaStateV3 => plan?.version === 3)
  const prior = previousFrame(state, plans)
  if (!prior) return
  const comparison = repeatReadback(state, prior, rows.at(-1)!, entries, history)
  if (comparison) return { comparison }
  if (rows.some(row => row.role !== "QUALITY")) return
  const changes = rows.map(row => reducedMainReadback(state, prior, row, entries, history))
  const first = changes[0]
  if (!first || !changes.every(change => change?.sessions === first.sessions && change.previousAbove === first.previousAbove)) return
  const complete = rows.length === first.sessions && rows.length === state.activePlan.sessions.filter(s => s.role === "QUALITY").length
  const previousChange = changes.every(change => change?.change === first.change) ? first.change
    : changes.map((change, i) => at(rows[i]!) + " " + change!.change).join(" ")
  return { previousChange, ...(complete ? { followUp: {
    sessions: first.sessions, previousAbove: first.previousAbove,
    currentAbove: rows.filter(r => r.comparison === "ABOVE_RANGE").length,
  } } : {}) }
}

function checkSupport(state: PlanBetaStateV3, rows: readonly PlanJournalEvidenceRow[], mainInRange?: boolean): CoachDecision | undefined {
  const easy = groupCycleEffort(state.activePlan.sessions.filter(s => s.role === "EASY"), rows)
    .find(group => group.effort.above >= 2)
  if (!easy) return
  const recent = easy.observations.filter(r => confirmedEffort(r) && r.comparison === "ABOVE_RANGE").sort(byWorkout).at(-1)!
  const when = at(recent)
  return { scope: mainInRange === undefined ? "EASY_RESPONSE_V1" : "MAIN_RESPONSE_V1",
    action: "CHECK", reason: "SUPPORT_ABOVE", observedOn: recent.date, observedSlot: recent.slot,
    observation: effortLabel(easy.effort) + " " + easy.effort.above + "회가 목표보다 힘들었어요.",
    next: (mainInRange === undefined ? "" : "본운동의 양은 바꾸지 않아요. ") + when + "의 속도와 몸 상태를 확인해 주세요.",
    nextQuestion: (mainInRange ? "본운동은 목표에 맞았어요. " : "") + when + "에는 평소보다 빨리 뛰었나요?" }
}

function easyObservation(row: PlanJournalEvidenceRow, sessions: readonly PlanSession[],
  entries: readonly JournalEntry[]): CoachDecision | undefined {
  if (row.role !== "EASY" || !row.plannedRpe || row.actualRpe === null || !confirmedEffort(row) || !directReport(row, entries)) return
  const session = sessions.find(s => s.role === "EASY" && s.day === row.day && s.slot === row.slot)
  const profile = session && sessionCatalogProfile(session)
  if (!profile) return
  const { minimum, maximum } = row.plannedRpe
  const target = minimum === maximum ? String(maximum) : minimum + "~" + maximum
  const above = row.comparison === "ABOVE_RANGE", within = row.comparison === "WITHIN_RANGE"
  const result = within ? "점에 맞았어요." : above ? "점보다 힘들었어요." : "점보다 편했어요."
  return { scope: "EASY_RESPONSE_V1", action: "OBSERVE", reason: above ? "EASY_ABOVE" : within ? "EASY_WITHIN" : "EASY_BELOW",
    observedOn: row.date, observedSlot: row.slot,
    observation: profile.name + ", 힘든 정도는 " + row.actualRpe + "점이었어요. 목표 " + target + result,
    next: above ? "어느 구간부터 힘들었는지 떠올려 보세요." : "다음에도 힘든 정도를 남겨 주세요." }
}

// The cycle can still point to an earlier difficult run. A receipt for the
// latest easy run may describe that run, but must not inherit the other day's question.
export function feedbackForLoggedSession(state: PlanBetaState, response: PlanCycleResponse, entries: readonly JournalEntry[],
  entry: PostSessionEntry): CoachDecision | undefined {
  const link = entry.plannedSessionLink
  if (!link || state.version !== 3 || state.activePlan.selectionActor !== "SELF" || response.historyReadIncomplete
    || response.painReview || response.conflictCount || response.duplicateCount || response.rejectedLinkCount) return
  const row = response.rows.find(r => r.source === "ACTIVE" && r.plannedSessionId === link.plannedSessionId
    && r.date === entry.date && r.slot === link.sessionSlot)
  if (!row) return
  const verdict = response.decision
  if (verdict?.observedOn === row.date && verdict.observedSlot === row.slot) return verdict
  if (verdict?.action === "HOLD" || row.role !== "EASY" || response.rows.some(r => byWorkout(r, row) > 0)) return
  return easyObservation(row, projectedPlanSessions(state.activePlan.frame, state.activePlan.sessions), entries)
}

// An easy-only plan has no main session to scale. Point to a real scheduled
// workout, never to a generated substitute or a day reserved for another coach.
function assessEasyResponse(state: PlanBetaStateV3, response: PlanCycleResponse, entries: readonly JournalEntry[],
  history: PlanJournalHistory | undefined, asOf: string): CoachDecision | undefined {
  const scope = "EASY_RESPONSE_V1" as const
  if (response.painReview) return { scope, action: "HOLD", reason: "PAIN",
    observation: "몸 상태를 먼저 확인해요.", next: "훈련 제안은 잠시 멈췄어요." }
  if (response.historyReadIncomplete || response.rejectedLinkCount || response.duplicateCount || response.conflictCount) return
  const sessions = projectedPlanSessions(state.activePlan.frame, state.activePlan.sessions)
    .filter(s => s.role === "EASY").sort(byWorkout)
  const rows = response.rows.filter(r => r.role === "EASY").sort(byWorkout)
  const last = rows.at(-1)
  if (!last) return
  const short = rows.filter(r => r.source === "ACTIVE" && r.durationConflict).at(-1)
  if (short) return clarify(short)
  const report = easyObservation(last, sessions, entries)
  if (!report) return
  const support = checkSupport(state, rows.filter(r => confirmedEffort(r) && directReport(r, entries)))
  if (support) return support
  const start = state.intake.startDate ?? state.generatedAt.slice(0, 10)
  const future = sessions.find(s => byWorkout(s, last) > 0 && isoShift(start, s.day - 1) >= asOf &&
    !state.progress.some(p => p.sessionDay === s.day && p.sessionSlot === s.slot))
  const date = future && isoShift(start, future.day - 1)
  const next = future && sessionCatalogProfile(future)
  const other = date && state.intake.personalSchedule?.otherTrainingDates?.some(d => d >= asOf && d <= date)
  return { ...report, ...priorAdjustment(state, entries, history, [last]),
    next: (date && future && next && !other ? slotLabel(date, future.slot) + " 훈련은 " + next.name + "입니다. " : "") + report.next }
}

/** A description of the verified work, never an authority to activate a plan. */
export function assessMainResponse(state: PlanBetaState, response: PlanCycleResponse,
  entries: readonly JournalEntry[], history?: PlanJournalHistory,
  remaining?: { readonly date: string; readonly slot: "AM" | "PM"; readonly upcoming: boolean },
  asOf?: string): CoachDecision | undefined {
  if (state.version !== 3 || state.activePlan.selectionActor !== "SELF") return
  const sessions = state.activePlan.sessions.filter(s => s.role === "QUALITY").sort(byWorkout)
  if (!sessions.length) return asOf ? assessEasyResponse(state, response, entries, history, asOf) : undefined
  const lastMain = response.rows.filter(r => r.role === "QUALITY").at(-1)
  if (lastMain && sessions.some(s => s.day === lastMain.day && s.slot === lastMain.slot && s.prescription.kind === "PACE_TARGET")) {
    if (response.painReview || response.historyReadIncomplete || response.rejectedLinkCount || response.duplicateCount) return
    if (response.conflictCount && lastMain.comparison !== "CONFLICTING_RESULT") return
    return assessPace(lastMain, entries)
  }
  if (sessions.some(s => s.prescription.kind !== "RPE_TIME_RANGE" || !s.prescription.catalogWorkout)) return
  const scope = "MAIN_RESPONSE_V1" as const
  if (response.painReview) return { scope, action: "HOLD", reason: "PAIN", observation: "몸 상태를 먼저 확인해요.", next: "훈련 제안은 잠시 멈췄어요." }
  if (response.historyReadIncomplete || response.rejectedLinkCount) return {
    scope, action: "HOLD", reason: "SOURCE", observation: "원래 계획과 기록을 맞춰 보지 못했어요.", next: "연결된 일지를 먼저 확인해 주세요." }
  const groups = groupCycleEffort(sessions, response.rows)
  const observations = groups.flatMap(g => g.observations)
  const issue = observations.find(r => r.comparison === "CONFLICTING_RESULT") ?? observations.find(r => r.mainRecoveryConflict)
    ?? observations.find(r => r.comparison !== "NOT_PERFORMED" && !confirmedEffort(r))
  if (issue) return clarify(issue)
  if (groups.length !== 1) return
  const group = groups[0]!.effort
  const support = checkSupport(state, response.rows, group.within === group.planned)
  if (!group.confirmed || group.confirmed !== observations.length) return support
  const last = observations[observations.length - 1]!
  const mixedEvidence = response.conflictCount > 0 || response.duplicateCount > 0
  const memory = mixedEvidence ? undefined : priorAdjustment(state, entries, history, observations)
  const facts = { scope, observedOn: last.date, observedSlot: last.slot, ...memory }
  const name = effortLabel(group)
  if (group.confirmed !== group.planned) {
    if (support) return support
    const result = last.comparison === "WITHIN_RANGE" ? "목표에 맞았어요." : last.comparison === "ABOVE_RANGE"
      ? "목표보다 힘들었어요." : "목표보다 편했어요."
    const when = remaining && slotLabel(remaining.date, remaining.slot)
    if (remaining && !remaining.upcoming && !mixedEvidence) return {
      ...facts, action: "CHECK", reason: "MISSING_SESSION",
      observation: "기록이 있는 본운동은 " + result,
      next: when + " 본운동에 연결된 일지가 없어요. 그날의 훈련을 확인해 주세요." }
    if (asOf && !remaining) return
    if (!memory) {
      if (!remaining || mixedEvidence || last.actualRpe === null || !last.plannedRpe || group.confirmed !== 1) return
      const { minimum, maximum } = last.plannedRpe
      const target = minimum === maximum ? String(maximum) : minimum + "~" + maximum
      return { ...facts, action: "OBSERVE", reason: "FIRST_EFFORT",
        observation: name + ", 힘든 정도가 " + last.actualRpe + "점이었어요. 목표는 " + target + "점이었어요.",
        next: result + " " + when + " 본운동 뒤에도 힘든 정도를 남겨 주세요." }
    }
    if (memory.comparison) return { ...facts, action: "CHECK", reason: "SAME_WORKOUT",
      observation: "이번 본운동은 " + result, next: "나머지 본운동을 마치면 다시 비교해요." }
    return { ...facts, action: "CHECK", reason: "FIRST_AFTER_CHANGE",
      observation: "양을 줄이고 처음 마친 본운동은 " + result, next: "다음 본운동도 마친 뒤 힘든 정도를 남겨 주세요." }
  }
  if (aboveReducedLimit(sessions, response.rows)) {
    const recent = observations.filter(r => r.comparison === "ABOVE_RANGE").at(-1)!
    return { ...facts, action: "HOLD", reason: "ABOVE_AT_LIMIT", observedOn: recent.date, observedSlot: recent.slot,
      observation: (memory?.previousChange ? "줄인 본운동도 " : "이번 본운동은 ") + group.above + "번 목표보다 힘들었어요.",
      next: "같은 훈련을 다시 권하기 전에 구성을 검토해요.", nextQuestion: at(recent) + "에는 언제부터 힘들었나요?" }
  }
  // Distinguish the two training days from the reps in each workout.
  const first = observations[0]!
  const scores = !mixedEvidence && observations.length === 2 && first.date !== last.date
    && observations.every(r => r.actualRpe !== null && directReport(r, entries))
    ? first.actualRpe === last.actualRpe ? "이틀 모두 " + last.actualRpe + "점으로 "
      : "첫 훈련은 " + first.actualRpe + "점, 두 번째는 " + last.actualRpe + "점으로 두 번 다 "
    : undefined
  const above = scores ? name + ", " + scores : name + " " + group.confirmed + "회 중 " + group.above + "회가 "
  if (group.above >= 2) return { ...facts, action: LOWER_AFTER_REPEATED_ABOVE ? "REVIEW_LOWER" : "KEEP", reason: "REPEATED_ABOVE",
    observation: above + "목표보다 힘들었어요.",
    next: LOWER_AFTER_REPEATED_ABOVE ? "같은 방식에서 양을 줄일 수 있는지 확인해요." : KEEP_AND_EASE }
  if (support) return support
  if (group.above === 1) {
    const hard = observations.find(r => r.comparison === "ABOVE_RANGE")!
    const later = hard === last ? "" : " 마지막은 " + last.actualRpe + "점으로 " +
      (last.comparison === "WITHIN_RANGE" ? "목표에 맞았어요." : "목표보다 편했어요.")
    return { ...facts, action: "KEEP", reason: "ONE_HIGH",
      observation: at(hard) + "에만 " + hard.actualRpe + "점으로 목표보다 힘들었어요." + later,
      next: "한 번의 기록으로 훈련량을 바꾸지 않아요." }
  }
  const within = group.within === group.confirmed
  const outcome = within ? "목표 범위 안이었어요." : group.below === group.confirmed ? "목표보다 편했어요." : "목표를 넘지 않았어요."
  const prior = memory?.followUp
    ? memory.followUp.previousAbove === 2 && memory.followUp.sessions === 2
      ? "지난번엔 두 번 다 목표보다 힘들었어요. "
      : "지난번엔 " + memory.followUp.previousAbove + "회가 목표보다 힘들었어요. "
    : ""
  const current = scores ? (memory?.previousChange ? "양을 줄인 뒤엔 " : name + ", ") + scores
    : (memory?.previousChange ? "줄인 본운동 " : name + " ") + group.confirmed + "회 모두 "
  return { ...facts, action: "KEEP", reason: within ? "IN_RANGE" : "NOT_ABOVE",
    observation: prior + current + outcome,
    next: "같은 조건이라면 지금 양을 유지해요." }
}

const KEEP_AND_EASE = "양은 그대로예요. 다음 본운동은 목표 힘든 정도에 맞춰 조금 천천히 시작해요."

// Only combine doses when both sides of every change are resolved. In
// particular, a split tempo and a continuous tempo can share a purpose.
function differentDoses(state: PlanBetaStateV3, summary: CatalogCycleSuccessorSummary,
  proposed: readonly PlanSession[], start: string | undefined) {
  const rows = summary.rows.filter(row => row.status === "REDUCED").sort((a, b) => byWorkout(a.target, b.target))
  if (rows.length < 2 || !start || rows.every(row => row.target.catalogId === rows[0]!.target.catalogId)) return
  const lines: string[] = []
  for (const { source, target } of rows) {
    if (!source) return
    const from = dose(state.activePlan.sessions.find(s => s.day === source.day && s.slot === source.slot))
    const to = dose(proposed.find(s => s.day === target.day && s.slot === target.slot))
    if (!from || !to || from.minWorkSeconds !== from.workSeconds || to.minWorkSeconds !== to.workSeconds ||
      to.workSeconds >= from.workSeconds || to.totalSeconds > from.totalSeconds) return
    const perRep = from.repetitions === to.repetitions && from.fixedRepSeconds && to.fixedRepSeconds
    const first = notationTime(perRep ? from.fixedRepSeconds! : from.workSeconds, "PLAIN")
    const last = notationTime(perRep ? to.fixedRepSeconds! : to.workSeconds, "PLAIN")
    const when = slotLabel(isoShift(start, target.day - 1), target.slot)
    const change = perRep && to.repetitions > 1 ? first + "씩 " + from.repetitions + "회에서 " + last + "씩 " + to.repetitions + "회로"
      : (perRep ? "" : "뛰는 시간만 ") + first + "에서 " + last + (last.endsWith("분") ? "으로" : "로")
    lines.push(when + "엔 " + change + " 줄여요.")
  }
  return lines.join(" ")
}

/** Attach a prescription only after both candidates have passed the real binder. */
export function proposeNextWork(assessment: CoachDecision | undefined, state: PlanBetaStateV3,
  summary: CatalogCycleSuccessorSummary, proposed: readonly PlanSession[], start?: string): CoachDecision | undefined {
  if (!assessment || summary.painReview || summary.status === "INCOMPATIBLE") return
  if (assessment.scope === "EASY_RESPONSE_V1" && assessment.reason === "DURATION_CONFLICT" &&
    summary.status === "NOT_APPLICABLE" && (summary.responseStatus === "INCOMPLETE_RESPONSE" ||
      summary.responseStatus === "NO_COMPARABLE_RESULTS")) return assessment
  if (assessment.scope === "EASY_RESPONSE_V1" && summary.status === "NOT_APPLICABLE"
    && (summary.responseStatus === "COMPLETE_RESPONSE" || summary.responseStatus === "SINGLE_SIGNAL")) {
    if (assessment.action === "CHECK") return assessment
    // The date in the post-run cue belongs to the old schedule only.
    if (assessment.action === "OBSERVE") return { ...assessment, next: assessment.reason === "EASY_ABOVE"
      ? "다음 계획을 고르기 전에 힘들었던 구간을 확인해 보세요."
      : "이번 점수만 보고 다음 훈련의 강도를 높이지 않았어요." }
  }
  if (assessment.scope !== "MAIN_RESPONSE_V1") return
  if (assessment.action === "HOLD" || assessment.action === "CHECK" || assessment.action === "OBSERVE") return assessment
  if (summary.reviewCount || summary.rows.some(row => !row.applied)) return {
    ...assessment, action: "CHECK", reason: "REVIEW_CONFIGURATION", next: "다음 훈련 구성을 먼저 확인해 주세요." }
  const row = summary.rows.find(r => r.status === "REDUCED") ?? summary.rows[0]
  if (!row?.source) return
  const before = dose(state.activePlan.sessions.find(s => s.day === row.source!.day && s.slot === row.source!.slot))
  const target = dose(proposed.find(s => s.day === row.target.day && s.slot === row.target.slot))
  if (!target || !before) return
  if (row.status !== "REDUCED") return { ...assessment, action: summary.removedEasyDay || summary.movedEasyDay ? "RESCHEDULE" : "KEEP",
    before, proposed: target, next: assessment.action === "KEEP" && assessment.reason === "REPEATED_ABOVE"
      ? KEEP_AND_EASE : "다음 본운동의 양은 그대로예요." }
  const frameWork = comparableFrameWork(state.activePlan.sessions, proposed)
  const byDay = frameWork && differentDoses(state, summary, proposed, start)
  if (byDay) return { ...assessment, action: "REDUCE", reason: row.reason, before, proposed: target, frameWork, next: byDay }
  const time = (seconds: number) => notationTime(seconds, "PLAIN")
  const sameRep = before.fixedRepSeconds && before.fixedRepSeconds === target.fixedRepSeconds
  const shrinkRep = before.repetitions === target.repetitions && before.fixedRepSeconds && target.fixedRepSeconds
  const change = before.repetitions > target.repetitions
    ? (sameRep ? time(before.fixedRepSeconds!) + "씩 " : "") + before.repetitions + "회에서 " + target.repetitions + "회로"
    : shrinkRep ? (target.repetitions > 1 ? "한 번에 " : "") + time(before.fixedRepSeconds!) + "에서 " + time(target.fixedRepSeconds!) + "으로"
    : "본운동 시간을"
  const recoveryName = target.recovery?.mode === "JOG" ? "조깅" : target.recovery?.mode === "WALK" ? "걷기" : undefined
  const recovery = recoveryName && target.recovery && before.recovery?.mode === target.recovery.mode
    && before.recovery.seconds === target.recovery.seconds ? "사이에 " + time(target.recovery.seconds) + " " + recoveryName + ". " : ""
  const sameEffort = before.minRpe === target.minRpe && before.maxRpe === target.maxRpe
  const effort = target.minRpe === target.maxRpe ? String(target.maxRpe) : target.minRpe + "~" + target.maxRpe
  return { ...assessment, action: "REDUCE", reason: row.reason, before, proposed: target,
    ...(frameWork && { frameWork }),
    next: "다음 본운동은 " + change + " 줄여요. " + recovery
      + (sameEffort ? "힘든 정도는 " + effort + "점 그대로예요." : "힘든 정도는 " + effort + "점이에요.") }
}

function comparableFrameWork(previous: readonly PlanSession[], upcoming: readonly PlanSession[]) {
  const before = previous.filter(s => s.role === "QUALITY")
  const after = upcoming.filter(s => s.role === "QUALITY")
  if (!before.length || before.length !== after.length) return
  let fromSeconds = 0, toSeconds = 0
  for (const [i, prior] of before.entries()) {
    const next = after[i]
    if (prior.plannedEnergyIntent !== next?.plannedEnergyIntent) return
    const from = dose(prior), to = dose(next)
    if (!from || !to || from.minWorkSeconds !== from.workSeconds || to.minWorkSeconds !== to.workSeconds
      || to.workSeconds > from.workSeconds || to.totalSeconds > from.totalSeconds) return
    fromSeconds += from.workSeconds
    toSeconds += to.workSeconds
  }
  return { sessions: after.length, fromSeconds, toSeconds }
}
