import type { PlanSession } from "@impl/plan-generator/types"
import { resolveCatalogBinding } from "@impl/prescription/catalog-session-binding"
import { formatPaceSeconds } from "@impl/prescription/record-pace"
import type { InstantPlanToday } from "../../domain/instant-plan-contract"
import type { PlanBetaState } from "../../domain/plan-beta-store"
import { isValidIsoDate, isoShift } from "../../domain/dates"
import { isOtherTrainingDate } from "../../domain/plan-schedule"
import { TEAM_TRAINING_LABEL } from "../../domain/calendar-training-presentation"
import { formatTrainingSeconds, prescriptionLabel, sessionExecution, sessionExecutionSteps, sessionLabel, sessionSlotLabel } from "./labels"

export function instantSessionId(session: Pick<PlanSession, "day" | "slot">): string {
  return `${session.day}:${session.slot}`
}

/** Reads the selected snapshot only. It neither shifts missed work nor clears safety. */
export function projectInstantToday(state: PlanBetaState, today: string, linkedSessionIds: readonly string[] = []): InstantPlanToday {
  const start = state.intake.startDate ?? state.generatedAt.slice(0, 10)
  const base = { dateLabel: today, title: "오늘 훈련", sessions: [] } as const
  if (!isValidIsoDate(start) || !isValidIsoDate(today)) return { ...base, state: "UNAVAILABLE", unavailableReason: "INVALID_DATE" }
  const frame = state.activePlan.frame
  const length = Math.ceil("projectionLengthDays" in frame ? frame.projectionLengthDays ?? frame.lengthDays : frame.lengthDays)
  const days = Array.from({ length }, (_, i) => isoShift(start, i))
  if (state.progress.some(item => item.state === "PAIN_CHECKIN")) {
    return { ...base, state: "UNAVAILABLE", unavailableReason: "PAIN_PROGRESS" }
  }
  if (today > days[length - 1]!) return { ...base, title: "계획 기간이 끝났어요", state: "COMPLETED" }
  const before = today < start
  if (!before && "personalSchedule" in state.intake && isOtherTrainingDate(state.intake.personalSchedule, today)) {
    return { ...base, title: "오늘은 " + TEAM_TRAINING_LABEL, state: "TEAM_TRAINING" }
  }
  const sessions = state.activePlan.sessions
    .filter(session => session.day >= 1 && session.day <= length)
    .sort((a, b) => a.day - b.day || a.slot.localeCompare(b.slot))
  const first = sessions.find(session => session.role !== "REST")
  const day = before ? first?.day : days.indexOf(today) + 1
  const selected = sessions.filter(session => session.day === day)
  if (!selected.length) return { ...base, state: "UNAVAILABLE", unavailableReason: "NO_SESSION" }
  const training = selected.filter(session => session.role !== "REST")
  if (!training.length) return { ...base, state: "REST" }
  const projection = training.map(session => ({
    id: instantSessionId(session), slotLabel: sessionSlotLabel(session.slot), title: sessionLabel(session),
    recorded: linkedSessionIds.includes(instantSessionId(session))
      || state.progress.some(item => item.sessionDay === session.day && item.sessionSlot === session.slot),
    steps: projectInstantExecutionSteps(session),
    ...(session.role === "QUALITY" && session.prescription.kind === "RPE_TIME_RANGE"
      && !(session.prescription.catalogWorkout && resolveCatalogBinding(session.prescription.catalogWorkout)) ? {
      guidanceNotice: "시간·체감 강도 안내예요. 반복 횟수와 회복 시간은 정해지지 않았어요. 총 시간을 계속 강하게 달리는 시간으로 쓰지 마세요.",
    } : {}),
  }))
  const recorded = projection.filter(session => session.recorded).length
  return { ...base, dateLabel: before ? isoShift(start, day! - 1) : today,
    title: before ? "첫 훈련을 확인하세요" : "오늘 훈련",
    state: before ? "BEFORE_START" : recorded === projection.length ? "RECORDED"
      : recorded > 0 ? "PARTLY_RECORDED" : "SCHEDULED",
    sessions: projection }
}

export function projectInstantExecutionSteps(session: PlanSession): InstantPlanToday["sessions"][number]["steps"] {
  const prescription = session.prescription
  const catalog = prescription.kind === "RPE_TIME_RANGE" && prescription.catalogWorkout
    ? resolveCatalogBinding(prescription.catalogWorkout) : null
  if (catalog) {
    const steps = sessionExecutionSteps(session)
    if (steps.length > 0) return steps.map(step => ({
      role: step.role,
      label: step.role === "TOTAL_DURATION" ? "총 시간" : step.title,
      instruction: step.detail,
    }))
    return [{ role: "MAIN", label: "본운동", instruction: prescriptionLabel(session, true) }]
  }
  if (prescription.kind !== "PACE_TARGET") {
    return [{ role: "TOTAL_DURATION", label: "총 시간", instruction: prescriptionLabel(session, true) },
      ...sessionExecutionSteps(session).map(step => ({ role: step.role, label: step.title, instruction: step.detail })),
      ...(session.role === "QUALITY" ? [] : [{ role: "METHOD" as const, label: "방법", instruction: sessionExecution(session) }])]
  }
  const { warmup, cooldown } = prescription.operationalComponents
  const mainSessionSeconds = prescription.totals.mainSessionTotalExcludingWarmupCooldown
  const totalDurationInstruction = mainSessionSeconds === null
    ? "전체 시간 미정 · 본운동·회복 시간 미정 · 준비·정리 별도"
    : `전체 시간 미정 · 본운동·회복 ${formatTrainingSeconds(mainSessionSeconds)} · 준비·정리 별도`
  const recoveryMode = { WALK: "걷기", JOG: "조깅", STAND: "서서 쉬기", NOT_APPLICABLE: "지정 없음" }
  return [
    { role: "TOTAL_DURATION", label: "총 시간", instruction: totalDurationInstruction },
    { role: "PREPARATION", label: "준비", instruction: `${warmup.easyDurationMinutes}분 가볍게 움직이기 (힘든 정도 ${warmup.rpeMin}~${warmup.rpeMax}/10) → ${warmup.strides.durationSeconds}초씩 점점 빠르게 ${warmup.strides.repetitions}회. 가속 사이 ${warmup.strides.recoverySeconds}초 걷기·조깅.` },
    { role: "MAIN", label: "본운동", instruction: `${prescription.repetitionDistanceM}m를 약 ${formatPaceSeconds(prescription.targetRepSeconds)}에 ${prescription.repetitionsPerSet}회${prescription.setCount > 1 ? `씩 · ${prescription.setCount}세트 (총 ${prescription.totals.totalRepetitions}회)` : ""}.` },
    { role: "RECOVERY", label: "회복", instruction: [
      prescription.repetitionRecoverySeconds === null ? "반복 회복 시간 지정 없음" : `반복 사이 ${formatTrainingSeconds(prescription.repetitionRecoverySeconds)} ${recoveryMode[prescription.repetitionRecoveryMode]}`,
      ...(prescription.setCount > 1 ? [prescription.setRecoverySeconds === null ? "세트 회복 시간 지정 없음" : `세트 사이 ${formatTrainingSeconds(prescription.setRecoverySeconds)} ${recoveryMode[prescription.setRecoveryMode]}`] : []),
    ].join(" · ") },
    { role: "COOLDOWN", label: "정리", instruction: `${cooldown.easyDurationMinutes}분 가볍게 움직이기 (힘든 정도 ${cooldown.rpeMin}~${cooldown.rpeMax}/10). 통증이나 몸 이상이 생기면 중단하세요.` },
  ]
}
