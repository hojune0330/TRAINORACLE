import type { PlanGenerationSuccess, PlanSession } from "@impl/plan-generator/types"
import { canonicalJsonFingerprint } from "@impl/plan-generator/candidate-identity"
import { firstTempoContrast, preferredInitialMains } from "@impl/prescription/catalog-session-binding"
import { replaceCandidateCatalogWorkout } from "./catalog-plan-binding"
import { dose, type MainDose } from "./coach-decision"
import { isValidIsoDate } from "./dates"
import { generatePlanFromDraft, type PlanDraftGeneration } from "./plan-beta-flow"
import type { PlanBetaIntake } from "./plan-beta-schema"
import { daySlotLimitMinutes, reviewSchedule } from "./plan-schedule"

type Method = "CRUISE" | "TEMPO"
type MainExample = {
  method: Method
  example: PlanSession
  work: MainDose & { fixedRepSeconds: number }
}
type ProposedMain = { plan: PlanGenerationSuccess; display: MainExample }
export type FirstMainChoice = {
  key: string
  startDate: string
  days: readonly number[]
  options: readonly [MainExample, MainExample]
}

// Recover only the original eligibility envelope. An accepted extension,
// hand-entered pace or evidence from another slot is not a fresh default.
function alternatives(session: PlanSession, intake: PlanBetaIntake, seconds: number | undefined) {
  if (session.role !== "QUALITY" || session.plannedEnergyIntent !== "LT_INTENT" ||
      session.prescription.kind !== "RPE_TIME_RANGE") return
  const binding = session.prescription.catalogWorkout
  if (!binding || binding.acceptedDurationSeconds !== undefined) return
  const inputs = binding.inputs
  if (inputs.fiveK || inputs.confirmedRequirements.length || inputs.segmentPaces.length ||
      inputs.segmentSeconds?.length || inputs.recoverySeconds?.length || inputs.paceReferences?.length) return
  const unbound: PlanSession = { ...session, prescription: { kind: "RPE_TIME_RANGE", ...binding.originalEnvelope } }
  const options = firstTempoContrast(preferredInitialMains(unbound, intake.eventDistanceM, intake.experienceBand))
  if (!options || !Object.values(options).some(option => option.prescription.kind === "RPE_TIME_RANGE" &&
    option.prescription.catalogWorkout?.calculationFingerprint === binding.calculationFingerprint)) return
  const split = dose(options.CRUISE), steady = dose(options.TEMPO)
  if (!split?.fixedRepSeconds || !split.recovery || !steady?.fixedRepSeconds || steady.repetitions !== 1 ||
      (seconds !== undefined && steady.totalSeconds > seconds)) return
  return options
}

/** An unchosen method is a question, not a preference inferred from the time of day.
 * Only the ambiguous LT slots can change, even in a mixed-purpose plan. */
function firstMainChoice(plan: PlanGenerationSuccess, intake: PlanBetaIntake, startDate: string) {
  const schedule = intake.personalSchedule
  if (schedule?.otherTrainingDates || intake.selectedDetailedTemplateRef || intake.firstQualityOnly ||
      intake.secondSessionMode !== "SINGLE_SESSION_ONLY") return
  const slots = plan.candidates[0].sessions.flatMap(session => {
    if (session.role !== "QUALITY" || (session.slot !== "AM" && session.slot !== "PM")) return []
    const minutes = schedule && daySlotLimitMinutes(schedule, session.day, session.slot)
    const options = alternatives(session, intake, minutes === undefined ? undefined : minutes * 60)
    if (!options) return []
    return [{ day: session.day, slot: session.slot, options } as const]
  })
  if (!slots.length) return

  function prepare(method: Method): ProposedMain | undefined {
    let next = plan
    let firstId: string | undefined
    for (const { day, slot, options } of slots) {
      const option = options[method]
      const binding = option.prescription.kind === "RPE_TIME_RANGE" && option.prescription.catalogWorkout
      if (!binding || (firstId && firstId !== binding.catalogId)) return
      firstId = binding.catalogId
      const bound = replaceCandidateCatalogWorkout(next, { day, slot }, binding.catalogId, binding.inputs)
      if (!bound) return
      next = bound
    }
    const example = slots[0]!.options[method]
    const details = dose(example)
    if (!details?.fixedRepSeconds) return
    return { plan: next, display: { method, example, work: { ...details, fixedRepSeconds: details.fixedRepSeconds } } }
  }

  const split = prepare("CRUISE"), continuous = prepare("TEMPO")
  if (!split || !continuous || split.plan.pairId === continuous.plan.pairId) return
  const affected = slots.map(s => s.day)
  // An overlong easy day still needs its own edit. It must not preselect the
  // main workout for another date. The full schedule remains a save condition.
  const fits = (candidate: PlanGenerationSuccess["candidates"][number]) => {
    const { problem } = reviewSchedule(intake, candidate.sessions)
    if (!problem) return true
    return problem.kind === "TIME" && (problem.timeConflicts ?? [problem]).every(issue =>
      !affected.includes(issue.day) && candidate.sessions.some(s => s.day === issue.day && s.role === "EASY"))
  }
  if (!split.plan.candidates.some((candidate, i) => fits(candidate) && fits(continuous.plan.candidates[i]!))) return
  const key = canonicalJsonFingerprint("first-main-choice-v1", {
    intake, startDate, affected, split: split.plan.pairId, continuous: continuous.plan.pairId,
  })
  const choice: FirstMainChoice = { key, startDate, days: affected, options: [split.display, continuous.display] }
  return { choice, CRUISE: split.plan, TEMPO: continuous.plan }
}

export type FirstMainAnswer = { readonly key: string; readonly method: Method }

// Regeneration, not the screen, supplies the candidate pair. Never accept a plan
// or a calculation from the click event.
function resolveFirstMain(plan: PlanGenerationSuccess, intake: PlanBetaIntake, startDate: string, answer?: FirstMainAnswer) {
  const proposal = firstMainChoice(plan, intake, startDate)
  if (proposal && answer && answer.key === proposal.choice.key &&
      (answer.method === "CRUISE" || answer.method === "TEMPO")) {
    return { kind: "selected", generated: proposal[answer.method] } as const
  }
  if (proposal) return { kind: "choose", choice: proposal.choice } as const
  return answer ? { kind: "expired" } as const : { kind: "unchanged" } as const
}

type RunnerDraft = PlanDraftGeneration | { readonly kind: "first_main_choice"; readonly choice: FirstMainChoice }

/** The user-facing entry point is the only one that can pause for a choice.
 * Rebuild from the original request on every click. A safety refusal always
 * wins, including after the runner has already seen both alternatives. */
export function generateRunnerDraft(start: string, answer: FirstMainAnswer | undefined,
  ...request: Parameters<typeof generatePlanFromDraft>): RunnerDraft {
  const result = generatePlanFromDraft(...request)
  if (result.kind !== "generated") return result
  const [draft, , record, target, targets, previous, , method] = request
  if (previous || method || draft.targetRaceDate != null || result.intake.selectedDetailedTemplateRef ||
      target || Object.keys(targets ?? {}).length || result.prescriptionBinding.kind === "bound" ||
      (record && result.prescriptionBinding.code !== "PACE_TARGET_FALLBACK_NO_EXPLICIT_TEMPLATE")) {
    return answer ? { kind: "rejected", code: "FIRST_MAIN_CHANGED" } : result
  }
  const shownStart = result.intake.personalSchedule?.startDate ?? start
  if (!isValidIsoDate(shownStart)) return { kind: "rejected", code: "INVALID_START_DATE" }
  const decision = resolveFirstMain(result.generated, result.intake, shownStart, answer)
  if (decision.kind === "choose") return { kind: "first_main_choice", choice: decision.choice }
  if (decision.kind === "selected") return { ...result, generated: decision.generated }
  if (decision.kind === "expired") return { kind: "rejected", code: "FIRST_MAIN_CHANGED" }
  return result
}
