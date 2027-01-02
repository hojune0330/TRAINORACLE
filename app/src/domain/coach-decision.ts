import type { PlanSession } from "@impl/plan-generator/types"
import { resolveCatalogBinding } from "@impl/prescription/catalog-session-binding"
import { directReport, previousFrame, reducedMainReadback, repeatReadback } from "./accepted-main-change"
import { displayedSplits, orderedTimes, splitDelta } from "./split-timing"
import { catalogDosePreview } from "./catalog-dose-options"
import { notationTime, sessionCatalogProfile } from "./workout-notation"
import { isoShift } from "./dates"
import { projectedPlanSessions } from "./plan-schedule"
import type { CatalogCycleSuccessorSummary } from "./catalog-cycle-successor"
import { aboveReducedLimit, allMains, confirmedEffort, effortLabel, groupCycleEffort } from "./cycle-effort"
import type { JournalEntry, PostSessionEntry } from "./journal-schema"
import { answeredReason, nextWorkAdjustment, paceCue, recoveryCheck, settledLater, startedTooFast, type NextWorkAdjustment } from "./next-work-adjustment"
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
  readonly action: "CHECK" | "HOLD" | "KEEP" | "REVIEW_LOWER" | "REDUCE" | "RESTORE" | "RESCHEDULE" | "OBSERVE"
  readonly reason: string
  readonly observation: string
  readonly next: string
  readonly nextQuestion?: string
  readonly observedOn?: string
  readonly observedSlot?: "AM" | "PM"
  /** The time was short and nothing since has settled it. Only then is it worth asking how long there is. */
  readonly timeShort?: string
  readonly reviewLoad?: true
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

const STATED = new Set(["TOO_HARD", "TIME_SHORT", "TOO_HARD_AND_TIME_SHORT", "OTHER", "FAST_START"])
const NO_MAKE_UP = "못 한 훈련은 다른 날에 몰아서 하지 않아요."

const recoveryDecision = (row: PlanJournalEvidenceRow): CoachDecision => ({ scope: "MAIN_RESPONSE_V1", action: "CHECK", reason: "RECOVERY_CHECK",
  observedOn: row.date, observedSlot: row.slot, observation: at(row) + " 본운동은 벅차서 못 했어요.", next: NO_MAKE_UP,
  nextQuestion: "지금은 몸이 회복됐나요?" })

/** The athlete already said why. Answer it instead of asking again. Speed and time are answered together. */
function statedDecision(groups: readonly { readonly purpose: PlanSession["plannedEnergyIntent"]; readonly rows: readonly PlanJournalEvidenceRow[] }[],
  sessions: readonly PlanSession[]): CoachDecision | undefined {
  const found = groups.flatMap(g => nextWorkAdjustment(g.purpose, g.rows, true) ?? [])
  const all = groups.flatMap(g => g.rows).sort((a, b) => a.date.localeCompare(b.date) || a.slot.localeCompare(b.slot))
  const row = (spot: { observedOn: string; slot: "AM" | "PM" } | undefined) => spot && all.find(r => r.date === spot.observedOn && r.slot === spot.slot)
  const eased = found.filter(a => a.pace?.because === "TOO_HARD").sort((a, b) => a.pace!.observedOn.localeCompare(b.pace!.observedOn)).at(-1)
  const hard = row(eased?.pace), short = openTime(found, all)
  const facts = (r: PlanJournalEvidenceRow) => ({ scope: "MAIN_RESPONSE_V1", action: "KEEP", observedOn: r.date, observedSlot: r.slot } as const)
  if (hard || short) {
    const session = hard && sessions.find(s => s.day === hard.day && s.slot === hard.slot)
    const cue = session && paceCue(eased, session)
    const latest = !hard ? short! : !short || hard.date > short.date || hard.date === short.date && hard.slot > short.slot ? hard : short
    return { ...facts(latest), reason: hard && short ? "TOO_HARD_AND_TIME_SHORT" : hard ? "TOO_HARD" : "TIME_SHORT",
      observation: hard && short ? at(hard) + " 본운동은 벅찼고, " + at(short) + " 본운동은 시간이 모자랐어요."
        : hard ? at(hard) + " 본운동이 너무 벅찼어요." : shortText(short!),
      next: (cue ? "양은 그대로예요. " + cue : "속도는 그대로예요.") + (short ? " 다음에 가능한 시간에 맞춰요." : "") }
  }
  const answered = all.filter(answeredReason)
  const open = answered.filter(r => !settledLater(r, groups.find(g => g.rows.includes(r))!.rows))
  const last = open.at(-1) ?? answered.at(-1)
  if (!last) return
  const reason = answeredReason(last)!, missed = last.comparison === "NOT_PERFORMED"
  return { ...facts(last), reason,
    observation: reason === "TIME_SHORT" ? missed ? at(last) + " 본운동은 시간이 없어 못 했어요." : shortText(last)
      : reason === "OTHER" ? at(last) + (missed ? " 본운동은 다른 이유로 못 했어요." : " 본운동은 다른 이유로 바꿨어요.")
      : at(last) + (missed ? " 본운동은 벅차서 못 했어요." : " 본운동이 너무 벅찼어요."),
    next: open.length ? missed ? NO_MAKE_UP : "양과 속도는 그대로예요." : "그 뒤의 본운동은 잘 마쳐서 그대로 이어 가요." }
}

const shortText = (row: PlanJournalEvidenceRow) => at(row) + " 본운동은 시간이 모자라 줄였어요."
const openTime = (found: readonly NextWorkAdjustment[], rows: readonly PlanJournalEvidenceRow[]) => {
  const spot = found.flatMap(a => a.time ?? []).sort((a, b) => a.observedOn.localeCompare(b.observedOn)).at(-1)
  return spot && rows.find(r => r.date === spot.observedOn && r.slot === spot.slot)
}

function clarify(row: PlanJournalEvidenceRow): CoachDecision | undefined {
  const check = (reason: string, observation: string, nextQuestion: string): CoachDecision =>
    ({ scope: "MAIN_RESPONSE_V1", action: "CHECK", reason, observation: at(row) + " " + observation,
      observedOn: row.date, observedSlot: row.slot, next: "이 기록은 훈련량을 정할 때 뺐어요.", nextQuestion })
  if (row.mainRecoveryConflict) return check("RECOVERY_OR_MAIN", "기록에 본운동 완료와 회복 운동이 함께 있어요.",
    "본운동도 했나요, 회복 운동만 했나요?")
  if (row.comparison === "CONFLICTING_RESULT") return check("CONFLICT", "기록이 서로 달라요.", "어느 기록이 실제로 한 운동인가요?")
  if (row.comparison === "NOT_PERFORMED") return
  if (row.durationConflict) return check("DURATION_CONFLICT", row.role === "EASY"
    ? "기록한 시간으로는 계획대로 달렸는지 알기 어려워요." : "기록한 시간이 계획한 본운동보다 짧아요.",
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
function assessPace(row: PlanJournalEvidenceRow, entries: readonly JournalEntry[], sessions: readonly PlanSession[]): CoachDecision | undefined {
  if (row.source !== "ACTIVE" || row.comparison === "NOT_PERFORMED") return
  if (row.comparison === "CONFLICTING_RESULT" || row.comparison === "CHANGED_SESSION" || row.incompleteDose) {
    const purpose = sessions.find(s => s.day === row.day && s.slot === row.slot)!.plannedEnergyIntent
    const stated = answeredReason(row) && statedDecision([{ purpose, rows: [row] }], sessions)
    const issue = stated ? { ...stated, ...(answeredReason(row) === "TIME_SHORT" ? { timeShort: shortText(row) } : {}) } : clarify(row)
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
  if (row.role !== "EASY" || !directReport(row, entries) || row.adaptationEligibility === "PAIN_SIGNAL") return
  if (row.longRunStop) {
    const limit = (row.longRunStop.maximumMeters / 1000) + "km"
    const context = { scope: "EASY_RESPONSE_V1", observedOn: row.date, observedSlot: row.slot } as const
    if (row.longRunStop.result === "OVER_LIMIT") {
      const time = notationTime(row.longRunStop.maximumSeconds, "PLAIN")
      const exceeded = row.longRunStop.exceeded
      return { ...context, action: "CHECK", reason: "LONG_RUN_OVER_LIMIT",
        observation: exceeded === "TIME" ? "정해 둔 " + time + "을 넘겼어요."
          : exceeded === "DISTANCE" ? "정해 둔 " + limit + "를 넘겼어요." : "정해 둔 시간과 거리를 모두 넘겼어요.",
        next: "다음엔 시간과 거리 중 하나를 먼저 채우면 마쳐요." }
    }
    if (row.longRunStop.result === "DISTANCE_FIRST" && !row.incompleteDose && row.comparison !== "CHANGED_SESSION") {
      return { ...context, action: "OBSERVE", reason: "LONG_RUN_DISTANCE_FIRST",
        observation: "시간보다 " + limit + "를 먼저 채웠어요.",
        next: "남은 시간은 더 뛰지 않아도 돼요." }
    }
    if (row.longRunStop.result === "UNCONFIRMED") return { ...context, action: "CHECK", reason: "LONG_RUN_CHECK",
      observation: "어디서 마쳤는지 아직 알 수 없어요.", next: "실제로 달린 거리와 시간을 확인해 주세요." }
  }
  if (!row.plannedRpe || row.actualRpe === null || !confirmedEffort(row)) return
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
    const tired = recoveryCheck(response.rows)
    if (tired) return { ...recoveryDecision(tired), scope: "PACE_EXECUTION_V1" }
    if (response.conflictCount && lastMain.comparison !== "CONFLICTING_RESULT") return
    return assessPace(lastMain, entries, sessions)
  }
  if (sessions.some(s => s.prescription.kind !== "RPE_TIME_RANGE" || !s.prescription.catalogWorkout)) return
  const scope = "MAIN_RESPONSE_V1" as const
  if (response.painReview) return { scope, action: "HOLD", reason: "PAIN", observation: "몸 상태를 먼저 확인해요.", next: "훈련 제안은 잠시 멈췄어요." }
  if (response.historyReadIncomplete || response.rejectedLinkCount) return {
    scope, action: "HOLD", reason: "SOURCE", observation: "원래 계획과 기록을 맞춰 보지 못했어요.", next: "연결된 일지를 먼저 확인해 주세요." }
  const groups = groupCycleEffort(sessions, response.rows)
  const observations = groups.flatMap(g => g.observations).sort(byWorkout)
  const issue = observations.find(r => r.comparison === "CONFLICTING_RESULT") ?? observations.find(r => r.mainRecoveryConflict)
  if (issue) return clarify(issue)
  const short = openTime(groups.flatMap(g => nextWorkAdjustment(g.effort.purpose, g.observations, true) ?? []), observations)
  const time = short ? { timeShort: shortText(short) } : {}
  // Being worn out comes before every other question. An earlier result cannot answer it.
  const tired = recoveryCheck(observations)
  if (tired) return { ...recoveryDecision(tired), ...time }
  const unclear = observations.find(r => r.comparison !== "NOT_PERFORMED" && !confirmedEffort(r) && !answeredReason(r))
  const question = unclear && clarify(unclear)
  if (unclear) return question && { ...question, ...time }
  if (observations.some(answeredReason) && observations.every(r => confirmedEffort(r) || answeredReason(r))) {
    // Two different kinds of hard work each answer for themselves.
    const stated = statedDecision(groups.map(g => ({ purpose: g.effort.purpose, rows: g.observations })), sessions)
    return stated && { ...stated, ...time }
  }
  const { effort: group, label: name } = allMains(groups.map(g => g.effort))!
  const support = checkSupport(state, response.rows, group.within === group.planned)
  if (!group.confirmed || group.confirmed !== observations.length) return support
  const last = observations[observations.length - 1]!
  const mixedEvidence = response.conflictCount > 0 || response.duplicateCount > 0
  const memory = mixedEvidence ? undefined : priorAdjustment(state, entries, history, observations)
  const facts = { scope, observedOn: last.date, observedSlot: last.slot, ...memory }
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
  if (group.above >= 2) {
    // A shared problem on both days is a reason to review the whole week,
    // not evidence for changing a single workout or diagnosing fatigue.
    const review = !LOWER_AFTER_REPEATED_ABOVE && scores && !response.rejectedLinkCount &&
      observations.every(r => !r.reportedChange && !r.durationConflict && !r.mainRecoveryConflict &&
        directReport(r, entries)?.planExecutionRelation === "AS_PLANNED")
    return { ...facts, action: LOWER_AFTER_REPEATED_ABOVE ? "REVIEW_LOWER" : "KEEP", reason: "REPEATED_ABOVE",
      observation: above + "목표보다 힘들었어요.",
      ...(review && { reviewLoad: true as const }),
      next: LOWER_AFTER_REPEATED_ABOVE ? "같은 방식에서 양을 줄일 수 있는지 확인해요."
        : review ? "이번 주 훈련량과 회복할 시간을 함께 확인해요. " + KEEP_AND_EASE : KEEP_AND_EASE }
  }
  if (support) return support
  const splits = !mixedEvidence && startedTooFast(last) ? last.executionComparison?.splits : undefined
  if (splits) return { ...facts, action: "KEEP", reason: "FAST_START",
    observation: at(last) + " 본운동은 처음이 목표보다 빨랐고, 뒤는 목표보다 느렸어요.",
    next: "목표는 그대로예요. 다음에는 처음부터 " + splits.distanceM + "m를 " + Math.round(splits.targetSeconds) + "초로 달려요." }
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

/** What happens to each hard day, by date, once any of them is shortened. */
export function mainDayChanges(state: PlanBetaStateV3, summary: CatalogCycleSuccessorSummary, proposed: readonly PlanSession[],
  start: string | undefined): CatalogCycleSuccessorSummary["dayChanges"] {
  if (!start || !summary.rows.some(row => row.status === "REDUCED")) return
  const days = [...summary.rows].sort((a, b) => byWorkout(a.target, b.target)).flatMap(({ source, target, applied }) => {
    const from = applied && source && dose(state.activePlan.sessions.find(s => s.day === source.day && s.slot === source.slot))
    const to = from && dose(proposed.find(s => s.day === target.day && s.slot === target.slot))
    if (!from || !to || !from.fixedRepSeconds || from.fixedRepSeconds !== to.fixedRepSeconds) return []
    const each = notationTime(from.fixedRepSeconds, "PLAIN") + "씩 "
    return [{ day: target.day, slot: target.slot, when: slotLabel(isoShift(start, target.day - 1), target.slot),
      changed: from.repetitions !== to.repetitions,
      text: each + from.repetitions + (from.repetitions === to.repetitions ? "회 그대로" : "회에서 " + to.repetitions + "회로") }]
  })
  return days.length === summary.rows.length ? days : undefined
}
/** One shared change reads better as a single line. Different ones need their dates. */
export const daysDiffer = (days: CatalogCycleSuccessorSummary["dayChanges"]) => !!days?.some(d => d.text !== days[0]!.text)

/** The speed sentence for the next plan, exactly as the saved workout will show it. */
export function nextPaceCue(adjustments: readonly NextWorkAdjustment[] | undefined, proposed: readonly PlanSession[]): string | undefined {
  const eased = adjustments?.find(a => a.pace?.change === "EASE") ?? adjustments?.find(a => a.pace)
  const session = eased && proposed.find(s => s.role === "QUALITY" && s.plannedEnergyIntent === eased.purpose)
  return session && paceCue(eased, session)
}

/** Attach a prescription only after both candidates have passed the real binder. */
export function proposeNextWork(assessment: CoachDecision | undefined, state: PlanBetaStateV3,
  summary: CatalogCycleSuccessorSummary, proposed: readonly PlanSession[], start?: string): CoachDecision | undefined {
  if (!assessment || summary.painReview || summary.status === "INCOMPATIBLE") return
  if (assessment.scope === "EASY_RESPONSE_V1" && summary.status === "NOT_APPLICABLE"
    && (summary.responseStatus === "COMPLETE_RESPONSE" || summary.responseStatus === "SINGLE_SIGNAL")) {
    if (assessment.action === "CHECK") return assessment
    // The date in the post-run cue belongs to the old schedule only.
    if (assessment.action === "OBSERVE") return { ...assessment, next: assessment.reason === "EASY_ABOVE"
      ? "다음 계획을 고르기 전에 힘들었던 구간을 확인해 보세요."
      : "이번 점수만 보고 다음 훈련의 강도를 높이지 않았어요." }
  }
  if (assessment.scope !== "MAIN_RESPONSE_V1") return
  if (summary.restoredOrder && assessment.action === "KEEP")
    return { ...assessment, action: "RESCHEDULE", reason: "RESTORED_ORDER", next: summary.headline }
  if (assessment.action === "HOLD" || assessment.action === "CHECK" || assessment.action === "OBSERVE") return assessment
  const stated = STATED.has(assessment.reason)
  const eased = summary.adjustments?.some(a => a.pace?.change === "EASE") ? nextPaceCue(summary.adjustments, proposed) : undefined
  const speed = eased ?? "속도는 그대로예요."
  if (summary.reviewCount || summary.rows.some(row => !row.applied)) return {
    ...assessment, action: "CHECK", reason: "REVIEW_CONFIGURATION", next: "다음 훈련 구성을 먼저 확인해 주세요." }
  // In a mixed plan the repeated high score may belong to the second
  // workout. Follow its original date, even when the new order changes.
  const sourceStart = state.intake.startDate
  const byObservation = assessment.reason === "WORK_PRIORITY"
  const row = summary.selectedMethod?.restore ? summary.rows.find(r => r.status === "RESTORED")
    : byObservation ? summary.rows.find(r => sourceStart && r.source &&
    r.source.slot === assessment.observedSlot && isoShift(sourceStart, r.source.day - 1) === assessment.observedOn)
    : summary.rows.find(r => r.status === "REDUCED") ?? summary.rows[0]
  if (!row?.source) return byObservation ? assessment : undefined
  const before = dose(state.activePlan.sessions.find(s => s.day === row.source!.day && s.slot === row.source!.slot))
  const target = dose(proposed.find(s => s.day === row.target.day && s.slot === row.target.slot))
  if (!target || !before) return stated ? assessment : undefined
  if (summary.selectedMethod?.restore && row.status === "RESTORED") {
    return { ...assessment, action: "RESTORE", reason: row.reason, before, proposed: target,
      observedOn: sourceStart && isoShift(sourceStart, row.source.day - 1), observedSlot: row.source.slot,
      next: row.explanation }
  }
  if (summary.selectedMethod && row.reason === "CHOSEN_INTERVAL") {
    return { ...assessment, action: "KEEP", reason: row.reason, before, proposed: target, next: row.explanation }
  }
  if (row.status !== "REDUCED") return { ...assessment, action: summary.removedEasyDay || summary.movedEasyDay ? "RESCHEDULE" : "KEEP",
    before, proposed: target, next: assessment.action === "KEEP" && assessment.reason === "REPEATED_ABOVE"
      ? assessment.next : stated ? !assessment.timeShort ? assessment.next
        : (eased ? "양은 그대로예요. " : "") + speed + (summary.rows.some(r => r.timeFit === "TOO_LONG")
          ? " 정한 시간 안에 끝나는 같은 훈련이 없어요. 시간을 늘리거나 다른 훈련을 골라요."
          : summary.rows.some(r => r.timeFit === "ASK") ? " 준비부터 정리까지 가능한 시간을 정해 주세요."
          : " 다음 본운동은 정한 시간 안에 끝나요.") : "다음 본운동의 양은 그대로예요." }
  const frameWork = comparableFrameWork(state.activePlan.sessions, proposed)
  if (summary.selectedMethod && row.reason === "CHOSEN_SPLIT") {
    return { ...assessment, action: "REDUCE", reason: row.reason, before, proposed: target,
      ...(frameWork && { frameWork }), next: row.explanation }
  }
  const days = mainDayChanges(state, summary, proposed, start)
  if (days && daysDiffer(days)) return { ...assessment, action: "REDUCE", reason: row.reason, before, proposed: target, ...(frameWork && { frameWork }),
    next: (row.reason === "SHORTER_FOR_TIME" ? "정한 시간에 맞췄어요. " : "") + days.map(d => d.when + "엔 " + d.text + (d.changed ? " 줄여요." : "예요.")).join(" ")
      + (row.reason === "SHORTER_FOR_TIME" ? " " + speed : "") }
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
    next: (row.reason === "SHORTER_FOR_TIME" ? "정한 시간에 맞춰 다음 본운동은 " : "다음 본운동은 ") + change + " 줄여요. "
      + (row.reason === "SHORTER_FOR_TIME" ? speed + " " : "") + recovery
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
