import type { PlanSession } from "@impl/plan-generator/types"
import { bindCatalogSession, firstTempoContrast, preferredInitialMains, splitIntervalContrast } from "@impl/prescription/catalog-session-binding"
import { dose } from "./coach-decision"
import { plainMain, type PriorPractice, type WorkComparison } from "./event-work-priority"
import type { PlanBetaIntake } from "./plan-beta-schema"
import { notationTime } from "./workout-notation"

const time = (seconds: number) => notationTime(seconds, "PLAIN")

export function alternative(session: PlanSession, intake: PlanBetaIntake) {
  const original = plainMain(session), before = dose(session)
  if (!original || !before?.fixedRepSeconds || before.minWorkSeconds !== before.workSeconds) return
  if (session.plannedEnergyIntent === "VO2_INTENT") {
    const option = splitIntervalContrast(session)
    if (!option) return
    const after = dose(option.next)
    if (!after?.fixedRepSeconds || after.minWorkSeconds !== before.workSeconds || after.workSeconds !== before.workSeconds ||
      after.repetitions !== option.perSet * 2 || after.totalSeconds <= before.totalSeconds) return
    return { kind: "INTERVAL" as const, session: option.next,
      extraRecovery: { jog: after.totalSeconds - before.totalSeconds - option.pause, pause: option.pause },
      from: time(before.fixedRepSeconds) + "씩 " + before.repetitions + "회",
      to: time(after.fixedRepSeconds) + "씩 " + option.perSet + "회, 두 세트",
      recovery: "사이 " + time(option.jog) + " 조깅, 세트 사이 " + time(option.pause) + " 걷거나 서서 쉬기",
      duration: "빠르게 달리는 시간은 " + time(before.workSeconds) + " 그대로예요. 전체 " +
        time(before.totalSeconds) + " → " + time(after.totalSeconds) + "." }
  }
  if (session.plannedEnergyIntent !== "LT_INTENT") return
  const options = firstTempoContrast(preferredInitialMains({ ...session,
    prescription: { kind: "RPE_TIME_RANGE", ...original.originalEnvelope } }, intake.eventDistanceM, intake.experienceBand))
  if (!options || plainMain(options.TEMPO)?.calculationFingerprint !== original.calculationFingerprint) return
  const after = dose(options.CRUISE)
  if (!after?.fixedRepSeconds || after.recovery?.mode !== "JOG" ||
      after.workSeconds >= before.workSeconds || after.totalSeconds > before.totalSeconds) return
  return { kind: "TEMPO" as const, session: options.CRUISE,
    from: time(before.workSeconds) + " 이어 달리기",
    to: time(after.fixedRepSeconds) + "씩 " + after.repetitions + "회",
    recovery: "사이 " + time(after.recovery.seconds) + " 조깅",
    duration: "템포런은 총 " + time(after.workSeconds) + "이에요." }
}

/** Reconstruct both sides with today's constraints. A different workout of
 * the same type is not the one the athlete previously chose. */
export function earlierMethod(session: PlanSession, intake: PlanBetaIntake, prior: PriorPractice) {
  const split = plainMain(session), before = dose(session)
  if (!split || !before || split.catalogId !== prior.splitId ||
      split.calculationFingerprint !== prior.splitCalculation) return
  const original = bindCatalogSession(session, prior.origin.catalogId, split.inputs)
  if (!original || plainMain(original)?.calculationFingerprint !== prior.origin.calculation) return
  const forward = alternative(original, intake), after = dose(original)
  if (!forward || !after || plainMain(forward.session)?.calculationFingerprint !== prior.splitCalculation ||
      after.maxRpe !== before.maxRpe || after.minRpe !== before.minRpe) return
  const interval = forward.kind === "INTERVAL"
  if (interval && after.recovery?.mode !== "JOG") return
  return { kind: forward.kind, session: original, from: forward.to, to: forward.from,
    restore: { previous: prior.origin.current, current: prior.score },
    recovery: interval ? "사이 " + time(after.recovery!.seconds) + " 조깅" : "중간에 쉬지 않고 달려요.",
    duration: (interval ? "빠르게 달리는 시간은 " + time(after.workSeconds) + " 그대로예요."
      : "템포런이 " + time(before.workSeconds) + "에서 " + time(after.workSeconds) + "으로 늘어요.") +
      " 전체 " + time(before.totalSeconds) + " → " + time(after.totalSeconds) + "." }
}

/** The workouts now differ. Describe their own scores; never count them as
 * repeated attempts at one dose or infer a change in fitness. */
export function practiceReadback({ earlier, hard }: WorkComparison, intake: PlanBetaIntake) {
  if (earlier.calculation === hard.calculation) return
  const option = alternative(earlier.session, intake)
  if (!option || plainMain(option.session)?.calculationFingerprint !== hard.calculation) return
  return "지난번 " + option.from + " " + earlier.score + "점 → 이번 " + option.to + " " + hard.score + "점."
}
