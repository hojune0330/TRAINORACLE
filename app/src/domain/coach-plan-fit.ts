import type { PlanCandidate, PlanGenerationSuccess } from "@impl/plan-generator/types"
import { easyDayChanges, previewShorterEasyDays, runningShape } from "./coach-method"
import type { PlanBetaIntake } from "./plan-beta-schema"
import { isoShift } from "./dates"
import { reviewSchedule, scheduleTimeProblems, sessionUpperSeconds, type ScheduleProblem } from "./plan-schedule"
import { compactWorkoutName, notationTime, sessionCatalogProfile, sessionWorkoutName } from "./workout-notation"

export function explainScheduleProblem(start: string, problem: ScheduleProblem) {
  if (problem.kind === "DATE") return "운동할 날짜가 달라졌어요. 가능한 날을 다시 골라 주세요."
  const date = isoShift(start, problem.day - 1)
  const when = date.slice(5).replace("-", "/") + (problem.slot ? problem.slot === "PM" ? " 오후" : " 오전" : "")
  if (problem.kind === "SLOT") return when + "에는 운동할 수 없어요. 시간대를 다시 골라 주세요."
  if (problem.kind === "UNKNOWN" || !problem.requiredSeconds || !problem.limitSeconds) {
    return when + " 운동에 걸리는 시간을 알 수 없어요. 구간 시간을 확인해 주세요."
  }
  return when + "에 " + notationTime(problem.limitSeconds, "PLAIN") + " 가능해요. 훈련은 최대 "
    + notationTime(problem.requiredSeconds, "PLAIN") + " 걸려요."
}

// A shorter day can require a much longer uninterrupted run. Keep the two
// approved plans intact and ask the runner, rather than silently substituting.
function compareWalks(preferred: PlanCandidate, alternative: PlanCandidate) {
  for (const session of preferred.sessions) {
    if (session.role !== "EASY") continue
    const original = runningShape(session)
    if (!original?.walks) continue
    const other = alternative.sessions.find(s => s.day === session.day && s.slot === session.slot && s.role === session.role)
    const next = other && runningShape(other)
    if (!next || !next.totalRun || (next.walks >= original.walks && next.longest <= original.longest && next.totalRun <= original.totalRun)) continue
    const duration = notationTime(next.longest, "PLAIN")
    const message = next.continuous ? "다른 안은 걷기 없이 " + duration + "을 이어 달려요."
      : "걷는 횟수와 한 번에 뛰는 시간이 달라요. 가장 긴 달리기는 " + duration + "이에요."
    return { candidate: alternative, message, label: next.continuous ? duration + " 연속 달리기 보기" : "다른 달리기 구성 보기" }
  }
}

export function reviewPlanFit(plan: PlanGenerationSuccess, intake: PlanBetaIntake, preferred: PlanCandidate) {
  const options = plan.candidates.map(candidate => ({ candidate, ...reviewSchedule(intake, candidate.sessions) }))
  const first = options.find(o => o.candidate.candidateId === preferred.candidateId) ?? options[0]!
  const pick = !first.problem ? first : options.find(o => !o.problem)
  const different = options.find(o => o !== first && !o.problem)
  const choice = different && compareWalks(first.candidate, different.candidate)
  const manual = choice && first.problem
  return { options, choice, recommended: manual ? undefined : pick?.candidate,
    reason: manual ? "REVIEW_METHOD" as const : !pick ? "NO_FIT" as const
    : first === pick ? "DEFAULT_FITS" as const : "OTHER_FITS" as const, excluded: first.problem }
}

// A rebuild can use the same approved easy-day substitutions as the first
// draft. Keep the proposed pair separate until the runner reviews the changes.
export function reviewRebuildFit(plan: PlanGenerationSuccess, intake: PlanBetaIntake) {
  const first = plan.candidates[0]
  const fit = reviewPlanFit(plan, intake, first)
  if (fit.reason !== "NO_FIT" || fit.excluded?.kind !== "TIME") return { fit }
  // The largest shortfall may be a replaceable easy day. Changing it would
  // still leave the main impossible, so open the main's exact time field.
  const main = scheduleTimeProblems(intake, first.sessions).find(p => p.kind === "TIME" &&
    first.sessions.some(s => s.role === "QUALITY" && s.day === p.day && (!p.slot || s.slot === p.slot)))
  if (main) return { fit: { ...fit, excluded: main } }
  const shorter = previewShorterEasyDays(plan, intake)
  if (!shorter?.changes.length) return { fit }
  const candidate = shorter.plan.candidates[shorter.candidateIndex]
  const changes = easyDayChanges(first.sessions, candidate.sessions, true)
  if (!changes.some(change => change.shorterEasy)) return { fit }
  return { fit, proposal: { plan: shorter.plan, candidateId: candidate.candidateId, changes } }
}

export function describeProposal(candidate: PlanCandidate, fit: ReturnType<typeof reviewPlanFit>, start: string) {
  const main = candidate.sessions.find(session => session.role === "QUALITY") ?? candidate.sessions.find(session => session.role === "EASY")
  const option = fit.options.find(o => o.candidate === candidate)
  if (option?.problem) return explainScheduleProblem(start, option.problem)
  if (!main || (main.prescription.kind === "RPE_TIME_RANGE" && !main.prescription.catalogWorkout)) return
  const total = sessionUpperSeconds(main)
  if (!total) return
  const profile = sessionCatalogProfile(main)
  const title = compactWorkoutName(profile?.name ?? sessionWorkoutName(main)).replace(/\s*\u00b7\s*/gu, ", ")
  const day = isoShift(start, main.day - 1).slice(5).replace("-", "/") + (main.slot === "AM" ? " 오전" : " 오후")
  const budget = option?.closest
  const when = budget && isoShift(start, budget.day - 1).slice(5).replace("-", "/")
    + (budget.slot === "AM" ? " 오전" : budget.slot === "PM" ? " 오후" : "")
  const why = fit.reason === "OTHER_FITS" && fit.recommended === candidate && fit.excluded
    ? "다른 안은 " + explainScheduleProblem(start, fit.excluded) + " " : ""
  const limit = !budget ? "" : budget.day === main.day && total === budget.requiredSeconds
    ? " 가능한 시간은 " + notationTime(budget.limitSeconds, "PLAIN") + "입니다."
    : " 시간이 가장 빠듯한 " + when + "도 " + notationTime(budget.limitSeconds, "PLAIN")
      + " 안에 끝나요. 최대 " + notationTime(budget.requiredSeconds, "PLAIN") + " 걸려요."
  const purpose = profile ? profile.purpose + " " : ""
  return why + (main.role === "EASY" ? "첫 운동은 " : "첫 본운동은 ") + day + " " + title + "입니다. "
    + purpose + "준비부터 정리까지 최대 " + notationTime(Math.ceil(total / 60) * 60, "PLAIN") + " 걸려요." + limit
}
