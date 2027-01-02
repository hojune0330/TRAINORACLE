import type { PlanSession } from "@impl/plan-generator/types"
import { firstTempoContrast, preferredInitialMains, splitIntervalContrast } from "@impl/prescription/catalog-session-binding"
import { dose } from "./coach-decision"
import { plainMain, type WorkComparison } from "./event-work-priority"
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

/** The workouts now differ. Describe their own scores; never count them as
 * repeated attempts at one dose or infer a change in fitness. */
export function practiceReadback({ earlier, hard }: WorkComparison, intake: PlanBetaIntake) {
  if (earlier.calculation === hard.calculation) return
  const option = alternative(earlier.session, intake)
  if (!option || plainMain(option.session)?.calculationFingerprint !== hard.calculation) return
  return "지난번 " + option.from + " " + earlier.score + "점 → 이번 " + option.to + " " + hard.score + "점."
}
