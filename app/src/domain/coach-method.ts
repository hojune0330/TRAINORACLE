import type { PlanGenerationSuccess, PlannedEnergyIntent, PlanSession } from "@impl/plan-generator/types"
import { canonicalJsonFingerprint } from "@impl/plan-generator/candidate-identity"
import { isVerifiedPlanCandidate } from "@impl/plan-generator/adaptation"
import { isInitialCandidatePair } from "@impl/plan-generator/support-only-candidate-pair"
import { ALL_WORKOUT_CATALOG, calculateCatalogWorkout, type CalculatedWorkout, type WorkoutCalculationInputs } from "@impl/prescription/all-workout-calculator"
import { canonicalPaceDistance } from "@impl/prescription/record-pace"
import { bindCatalogSession, resolveCatalogBinding } from "@impl/prescription/catalog-session-binding"
import { replaceCandidateCatalogWorkout } from "./catalog-plan-binding"
import type { PlanBetaIntake, PlanBetaStateV3 } from "./plan-beta-schema"
import { reviewSchedule, scheduleProblem, scheduleTimeProblems } from "./plan-schedule"

// Names identify methods, never new doses. A long run is not an ordinary easy
// run, and a fartlek is not a progression run, even if the energy intent fits.
export const coachMethods = {
  EASY: { label: "이지런", focus: "BASE_INTENT", group: "BASE:CONTINUOUS" },
  WALK_RUN: { label: "걷기 섞은 이지런", focus: "BASE_INTENT", group: "BASE:WALK_BREAKS" },
  TEMPO: { label: "템포런", focus: "LT_INTENT", group: "LT:CONTINUOUS" },
  CRUISE: { label: "크루즈 인터벌", focus: "LT_INTENT", group: "LT:LONG_SPLIT" },
  INTERVAL: { label: "2분 인터벌", focus: "VO2_INTENT", group: "VO2:TWO_MINUTE" },
  RHYTHM: { label: "변속주", focus: "MIXED_INTENT", group: "MIX:TIMED_RHYTHM" },
  RECOVERY_JOG: { label: "회복 달리기", focus: "RECOVERY_INTENT", group: "REC:RECOVERY_JOG" },
  WALK: { label: "회복 걷기", focus: "RECOVERY_INTENT", group: "REC:WALK" },
} as const satisfies Record<string, { label: string; focus: PlannedEnergyIntent; group: string }>

export type CoachMethod = keyof typeof coachMethods
export const methodChoices = (focus?: PlannedEnergyIntent) =>
  (Object.keys(coachMethods) as CoachMethod[]).filter(key => !focus || coachMethods[key].focus === focus)

type MethodProfile = Partial<Pick<PlanBetaIntake, "eventDistanceM" | "experienceBand">>

// Filter before display, but never authorize a prescription from a menu.
// The selected entry still has to bind to the actual slots of both plans.
export function availableCoachMethods(profile: MethodProfile) {
  return methodChoices().filter(method => ALL_WORKOUT_CATALOG.some(entry =>
    entry.methodGroup === coachMethods[method].group && entry.reviewRef && !entry.hold &&
    !entry.requirements.length && (!profile.experienceBand || entry.experience.includes(profile.experienceBand)) &&
    (!profile.eventDistanceM || entry.eventDistances.some(d =>
      canonicalPaceDistance(d) === canonicalPaceDistance(profile.eventDistanceM!)))))
}

const focusFamilies: Partial<Record<PlannedEnergyIntent, string>> = { BASE_INTENT: "BASE", LT_INTENT: "LT", VO2_INTENT: "VO2",
  GLY_INTENT: "GLY", ATP_PC_INTENT: "ATP-PC", MIXED_INTENT: "MIX", RECOVERY_INTENT: "REC" }

/** One reviewed workout of a method for this runner, so the menu can show what the method looks like. Not a dose.
 * The shortest one, because choosing a method also starts from its shortest one. */
export const methodExample = (method: CoachMethod, profile: MethodProfile) =>
  exampleWorkouts(entry => entry.methodGroup === coachMethods[method].group && !entry.requirements.length, profile)
    .reduce<CalculatedWorkout | null>((best, next) =>
      best && best.totals.seconds!.maximum <= next.totals.seconds!.maximum ? best : next, null)

/** The method a plan already uses on its focus days, with the session that shows it. */
export function planMethod(sessions: readonly PlanSession[], focus: PlannedEnergyIntent) {
  const days = sessions.filter(session => session.role !== "REST" && session.plannedEnergyIntent === focus)
  const method = days.length ? methodChoices(focus).find(key => days.every(session => sameMethod(session, key))) : undefined
  return method && { method, session: days[0]! }
}

/** The same for a kind of training. Speed work may need a place first, which does not change how it looks. */
export const focusExample = (focus: PlannedEnergyIntent, profile: MethodProfile = {}) =>
  exampleWorkouts(entry => entry.family === focusFamilies[focus], profile)[0] ?? null

function exampleWorkouts(fits: (entry: (typeof ALL_WORKOUT_CATALOG)[number]) => boolean, profile: MethodProfile): CalculatedWorkout[] {
  const found: CalculatedWorkout[] = []
  for (const entry of ALL_WORKOUT_CATALOG) {
    if (!fits(entry) || !entry.reviewRef || entry.hold
      || profile.experienceBand && !entry.experience.includes(profile.experienceBand)) continue
    const experience = profile.experienceBand ?? "EXPERIENCED"
    const workout = calculateCatalogWorkout(entry.id, { eventDistanceM: profile.eventDistanceM ?? entry.eventDistances[0]!, experience, availableSeconds: null, confirmedRequirements: [...entry.requirements], fiveK: null, segmentPaces: [] })
    if (workout?.totals.seconds && !workout.unavailable.length) found.push(workout)
  }
  return found
}

export function shortAlternatives(intake: PlanBetaIntake) {
  const days = intake.personalSchedule?.days
  if (!days || intake.trainingFocus === "RECOVERY_INTENT") return []
  const inputs = { eventDistanceM: intake.eventDistanceM, experience: intake.experienceBand,
    availableSeconds: null, confirmedRequirements: [], fiveK: null, segmentPaces: [] }
  const options = []
  for (const method of ["EASY", "WALK"] as const) {
    if (coachMethods[method].focus === intake.trainingFocus) continue
    let seconds = Infinity
    for (const e of ALL_WORKOUT_CATALOG) {
      if (e.methodGroup !== coachMethods[method].group || e.hold || !e.reviewRef || e.requirements.length) continue
      const calc = calculateCatalogWorkout(e.id, inputs)
      if (calc?.totals.seconds && !calc.unresolved.length && !calc.unavailable.length)
        seconds = Math.min(seconds, calc.totals.seconds.maximum)
    }
    if (Number.isFinite(seconds) && days.every(d => d.maxMinutes === undefined || d.maxMinutes * 60 >= seconds))
      options.push(method)
  }
  return options
}

function bindingOf(session: PlanSession) {
  return session.prescription.kind === "RPE_TIME_RANGE" ? session.prescription.catalogWorkout : undefined
}

export function runningShape(session: PlanSession) {
  const binding = bindingOf(session)
  const result = binding && resolveCatalogBinding(binding)
  if (!result?.totals.seconds || result.unavailable.length || result.unresolved.length) return
  const main = result.steps.filter(step => step.phase === "main")
  if (!main.length || main.some(step => !step.seconds)) return
  let longest = 0, totalRun = 0, walks = 0, current = 0
  for (const step of main) {
    if (step.modality === "WALK") walks++
    if (step.modality === "RUN" && step.kind === "WORK") {
      current += step.seconds!.maximum
      totalRun += step.seconds!.maximum
      longest = Math.max(longest, current)
    } else current = 0
  }
  return { longest, totalRun, walks, continuous: main.length === 1 && totalRun > 0, seconds: result.totals.seconds.maximum }
}

type MethodChange = {
  day: number
  slot: PlanSession["slot"]
  from: NonNullable<ReturnType<typeof runningShape>>
  to: NonNullable<ReturnType<typeof runningShape>>
  dropsWalk: boolean
  longer: boolean
  moreRunning: boolean
  effort?: { previous: { minimum: number; maximum: number }; next: { minimum: number; maximum: number } }
}

export type CoachMethodPreview =
  | { kind: "unavailable"; method: CoachMethod }
  | { kind: "time"; method: CoachMethod; problem: NonNullable<ReturnType<typeof scheduleProblem>> }
  | { kind: "ready"; method: CoachMethod; plan: PlanGenerationSuccess; changes: MethodChange[] }
  | { kind: "review"; method: CoachMethod; key: string; changes: MethodChange[] }

function plainSession(session: PlanSession) {
  const binding = bindingOf(session)
  if (!binding || binding.catalogId.endsWith("-LOWER")) return false
  const data = binding.inputs
  return !data.fiveK && !data.confirmedRequirements.length && !data.segmentPaces.length &&
    !data.recoverySeconds?.length && !data.segmentSeconds?.length && !data.paceReferences?.length
}

function sameMethod(session: PlanSession, method: CoachMethod) {
  const id = bindingOf(session)?.catalogId
  const entry = ALL_WORKOUT_CATALOG.find(e => e.id === id)
  return entry?.methodGroup === coachMethods[method].group
}

function matchesAthlete(plan: PlanGenerationSuccess, intake: PlanBetaIntake) {
  return plan.candidates.every(c => c.pairId === plan.pairId && c.eventGroup === intake.eventGroup &&
    c.eventDistanceM === intake.eventDistanceM && c.selectedEnergyIntent === intake.trainingFocus &&
    c.candidateId.includes(`:${intake.experienceBand.toLowerCase()}:`) && isVerifiedPlanCandidate(c) &&
    c.sessions.every(s => {
      if (s.role === "REST") return true
      const binding = bindingOf(s)
      return plainSession(s) && binding?.inputs.experience === intake.experienceBand &&
        binding.inputs.eventDistanceM === intake.eventDistanceM && !!runningShape(s)
    })) && isInitialCandidatePair(...plan.candidates)
}

// Consider only reviewed, fully timed catalog entries. For a different method,
// start with its shortest legal dose. Do not spend spare minutes on extra work.
function shortestMethod(session: PlanSession, method: CoachMethod, inputs: WorkoutCalculationInputs) {
  const { group } = coachMethods[method]
  let best: { id: string; seconds: number } | undefined
  for (const entry of ALL_WORKOUT_CATALOG) {
    if (entry.methodGroup !== group || entry.requirements.length || entry.hold || !entry.reviewRef) continue
    const candidate = bindCatalogSession(session, entry.id, inputs, session.role === "QUALITY")
    if (!candidate || candidate.prescription.kind !== "RPE_TIME_RANGE" || session.prescription.kind !== "RPE_TIME_RANGE"
      || candidate.prescription.rpe.maximum > session.prescription.rpe.maximum
      || candidate.prescription.rpe.minimum > session.prescription.rpe.minimum) continue
    const shape = runningShape(candidate)
    if (!shape || best && shape.seconds >= best.seconds) continue
    best = { id: entry.id, seconds: shape.seconds }
  }
  return best?.id
}

/** First-plan request only. Save still goes through normal candidate selection.
 * A weekly choice must work for every target, not just the top card. */
export function previewCoachMethod(plan: PlanGenerationSuccess, intake: PlanBetaIntake, method: CoachMethod,
  confirmedKey?: string, displayed?: PlanGenerationSuccess["candidates"][number]): CoachMethodPreview {
  const unavailable = { kind: "unavailable", method } as const
  if (!Object.hasOwn(coachMethods, method) || coachMethods[method].focus !== intake.trainingFocus
    || intake.selectedDetailedTemplateRef || intake.firstQualityOnly || intake.secondSessionMode !== "SINGLE_SESSION_ONLY"
    || intake.personalSchedule?.otherTrainingDates || !matchesAthlete(plan, intake)) return unavailable
  const targets = plan.candidates[0].sessions.filter(s => s.role !== "REST" && s.plannedEnergyIntent === intake.trainingFocus)
  if (!targets.length) return unavailable
  const inputs: WorkoutCalculationInputs = { eventDistanceM: intake.eventDistanceM, experience: intake.experienceBand,
    availableSeconds: null, confirmedRequirements: [], fiveK: null, segmentPaces: [] }
  const changes: MethodChange[] = []
  const over = new Set(scheduleTimeProblems(intake, plan.candidates[0].sessions).map(issue => issue.day))
  let proposal = plan
  for (const original of targets) {
    const { day, slot } = original
    if (slot !== "AM" && slot !== "PM") return unavailable
    if (sameMethod(original, method) && !over.has(day)) continue
    const id = shortestMethod(original, method, inputs)
    if (!id) return unavailable
    if (id === bindingOf(original)?.catalogId) continue
    const next = replaceCandidateCatalogWorkout(proposal, { day, slot }, id, inputs, original.role === "QUALITY")
      ?? (original.role === "EASY" && intake.trainingFocus === "BASE_INTENT"
        ? replaceCandidateCatalogWorkout(proposal, { day, slot }, id, inputs, false, "BALANCED_EASY_ONLY") : null)
    if (!next) return unavailable
    proposal = next
  }
  const primary = proposal.candidates[0]
  // Compare the final week, including unchanged defaults, with the week
  // currently on screen. Rebuilding the seed is not permission to drop walks.
  const keepWalks = displayed?.sessions.some(s => s.role === "EASY" && !!runningShape(s)?.walks) &&
    displayed.sessions.every(s => s.role === "EASY" || s.role === "REST")
  const shown = displayed && (displayed.selectedEnergyIntent === intake.trainingFocus || keepWalks)
    ? displayed : plan.candidates[0]
  if (!isVerifiedPlanCandidate(shown) || shown.eventDistanceM !== intake.eventDistanceM ||
    !shown.candidateId.includes(`:${intake.experienceBand.toLowerCase()}:`)) return unavailable
  for (const updated of primary.sessions) {
    if (updated.role === "REST") continue
    const { day, slot } = updated
    const original = shown.sessions.find(s => s.day === day && s.slot === slot)
    if (!original || (original.role !== updated.role && !keepWalks) || !plainSession(original) ||
        original.prescription.kind !== "RPE_TIME_RANGE" || updated.prescription.kind !== "RPE_TIME_RANGE") return unavailable
    const from = runningShape(original), to = runningShape(updated)
    if (!from || !to) return unavailable
    const dropsWalk = to.walks < from.walks && to.totalRun > 0
    const longer = to.seconds > from.seconds
    const moreRunning = to.totalRun > from.totalRun || to.longest > from.longest
    const previous = original.prescription.rpe
    const next = updated.prescription.rpe
    const increase = next.minimum > previous.minimum || next.maximum > previous.maximum
    if (dropsWalk || longer || moreRunning || increase) changes.push({ day, slot, from, to, dropsWalk, longer,
      moreRunning, ...(increase && { effort: { previous, next } }) })
  }
  if (primary.sessions.some(s => s.role !== "REST" && s.plannedEnergyIntent === intake.trainingFocus &&
    !sameMethod(s, method))) return unavailable
  const { problem } = reviewSchedule(intake, primary.sessions)
  if (problem) return { kind: "time", method, problem }
  if (changes.length) {
    const key = canonicalJsonFingerprint("first-coach-choice-v2", {
      original: plan.pairId, displayed: shown.candidateId, intake, method, proposal: proposal.pairId, changes,
    })
    if (confirmedKey !== key) return { kind: "review", method, key, changes }
  } else if (confirmedKey !== undefined) return unavailable
  return { kind: "ready", method, plan: proposal, changes }
}

// A fresh draw is not permission to exceed a previously chosen easy day.
// Carry the workout, not last week's RPE or its (possibly smaller) A/B envelope.
export function retainEasyChoice(generated: PlanGenerationSuccess, intake: PlanBetaIntake, previous: PlanBetaStateV3,
  compatibleSchedule: boolean) {
  const before = previous.intake
  if (intake.trainingFocus !== before.trainingFocus || previous.activePlan.selectionActor !== "SELF" ||
    before.eventDistanceM !== intake.eventDistanceM || before.experienceBand !== intake.experienceBand ||
    before.requestedFrameLength !== intake.requestedFrameLength ||
    [intake, before].some(i => i.selectedDetailedTemplateRef || i.firstQualityOnly ||
      i.secondSessionMode !== "SINGLE_SESSION_ONLY")) return generated

  const prior = previous.activePlan.sessions.filter(s => s.role !== "REST")
  const days = generated.candidates[0].sessions.filter(s => s.role !== "REST")
  // Carry a uniform easy ceiling, never a performance comparison across calendars.
  const easy = prior.filter(s => s.role === "EASY")
  const first = easy[0]
  const uniformEasy = first && easy.every(s => plainSession(s) && !bindingOf(s)?.acceptedDurationSeconds &&
    s.plannedEnergyIntent === first.plannedEnergyIntent && bindingOf(s)?.catalogId === bindingOf(first)?.catalogId)
  const easyOnly = easy.length === prior.length && first?.plannedEnergyIntent === intake.trainingFocus &&
    days.every(s => s.role === "EASY" && s.plannedEnergyIntent === intake.trainingFocus)
  // A shorter week in minutes must not silently replace walk breaks with continuous running.
  if (easyOnly && uniformEasy && days.length > prior.length) {
    const old = runningShape(first)
    for (const candidate of generated.candidates) {
      if (scheduleProblem(intake, candidate.sessions)) continue
      for (const s of candidate.sessions) {
        if (s.role !== "EASY" || bindingOf(s)?.catalogId === bindingOf(first)?.catalogId) continue
        const next = runningShape(s)
        if (!old?.continuous || !next?.continuous || next.totalRun > old.totalRun || next.seconds > old.seconds ||
          s.prescription.rpe.minimum > first.prescription.rpe.minimum ||
          s.prescription.rpe.maximum > first.prescription.rpe.maximum) return null
      }
    }
  }
  const mains = (sessions: readonly PlanSession[]) =>
    canonicalJsonFingerprint("easy-move-mains", sessions.filter(s => s.role === "QUALITY"))
  const movedSupport = !compatibleSchedule && uniformEasy && easy.length < prior.length &&
    days.length === prior.length && !previous.activePlanEdit && !previous.executionReplan && !previous.catalogReplacement &&
    !before.personalSchedule?.otherTrainingDates && !intake.personalSchedule?.otherTrainingDates &&
    days.every(s => s.role !== "EASY" || s.plannedEnergyIntent === first.plannedEnergyIntent) &&
    generated.candidates.every(c => mains(c.sessions) === mains(prior))
  const uniform = uniformEasy && ((easyOnly && days.length <= prior.length) || movedSupport)
  if (!compatibleSchedule && !uniform) return generated

  let plan = generated
  for (const { day, slot, role } of days) {
    if (role !== "EASY" || (slot !== "AM" && slot !== "PM")) continue
    // These are single-session weeks. A move from morning to evening on
    // the same day does not release the previous easy-work ceiling.
    const source = uniform ? first : prior.find(s => s.day === day)
    if (!source) continue
    const binding = bindingOf(source)
    if (source.role !== "EASY" || !binding || !plainSession(source) || binding.acceptedDurationSeconds ||
      !methodChoices(source.plannedEnergyIntent).some(method => sameMethod(source, method))) continue
    const old = runningShape(source)
    if (!old) continue
    const at = (c: PlanGenerationSuccess["candidates"][number]) => c.sessions.find(s => s.day === day && s.slot === slot)
    const current = plan.candidates.map(at)
    if (current.some(s => !s || s.role !== "EASY" || s.plannedEnergyIntent !== source.plannedEnergyIntent ||
      !plainSession(s) || !runningShape(s))) continue
    const exceeds = (s: PlanSession) => {
      const next = runningShape(s)!
      return next.seconds > old.seconds || next.totalRun > old.totalRun || next.longest > old.longest ||
        (next.totalRun > 0 && next.walks < old.walks)
    }
    // A shorter B with fewer walk breaks is a manual alternative, not a
    // replacement for an eligible A. reviewPlanFit surfaces that distinction.
    if (!exceeds(current[0]!)) continue
    const keepB = source.plannedEnergyIntent === "BASE_INTENT" && (!exceeds(current[1]!) ||
      (old.walks > 0 && runningShape(current[1]!)!.seconds < old.seconds))
    const edited = keepB
      ? replaceCandidateCatalogWorkout(plan, { day, slot }, binding.catalogId, binding.inputs, false, "BALANCED_EASY_ONLY")
      : replaceCandidateCatalogWorkout(plan, { day, slot }, binding.catalogId, binding.inputs)
    if (!edited) return null
    const next = at(edited.candidates[0])!
    const restored = bindingOf(next)
    if (restored?.catalogFingerprint !== binding.catalogFingerprint || restored.catalogId !== binding.catalogId ||
      restored.acceptedDurationSeconds || runningShape(next)?.seconds !== old.seconds ||
      exceeds(next) || (!keepB && exceeds(at(edited.candidates[1])!))) return null
    plan = edited
  }
  return plan
}

// Manual preview only: keep the main workout, external commitments and every
// in-budget session. Never trade a walk break for uninterrupted running here.
export function previewShorterEasyDays(plan: PlanGenerationSuccess, intake: PlanBetaIntake) {
  const schedule = intake.personalSchedule
  if (!schedule || intake.selectedDetailedTemplateRef || intake.firstQualityOnly ||
    intake.secondSessionMode !== "SINGLE_SESSION_ONLY" || !matchesAthlete(plan, intake)) return
  const problems = plan.candidates.map(c => scheduleTimeProblems(intake, c.sessions))
  const days = problems[0]?.map(p => p.day)
  if (!days?.length || problems.some(list => list.length !== days.length ||
    list.some(p => p.kind !== "TIME" || !days.includes(p.day)))) return
  let proposal = plan
  const changes: { day: number; seconds: number }[] = []
  for (const day of days) {
    const targets = proposal.candidates.map(c => c.sessions.find(s => s.day === day && s.role !== "REST"))
    const source = targets[0]
    const inputs = source && bindingOf(source)?.inputs
    if (!source || !inputs || targets.some(s => !s || s.role !== "EASY" || s.slot !== source.slot ||
      s.plannedEnergyIntent !== "BASE_INTENT" || !plainSession(s) || !runningShape(s)?.continuous)) return
    const id = shortestMethod(source, "EASY", inputs)
    const next = id && replaceCandidateCatalogWorkout(proposal, { day, slot: source.slot }, id, inputs)
    if (!next) return
    let seconds = 0
    for (const [index, candidate] of next.candidates.entries()) {
      const after = candidate.sessions.find(s => s.day === day && s.slot === source.slot)
      const before = targets[index]!
      const reduced = after && runningShape(after)
      if (!reduced?.continuous || after?.prescription.kind !== "RPE_TIME_RANGE" ||
        before.prescription.kind !== "RPE_TIME_RANGE" || reduced.seconds >= runningShape(before)!.seconds ||
        after.prescription.rpe.minimum > before.prescription.rpe.minimum ||
        after.prescription.rpe.maximum > before.prescription.rpe.maximum) return
      seconds = reduced.seconds
    }
    changes.push({ day, seconds })
    proposal = next
  }
  if (proposal.candidates.some(c => scheduleProblem(intake, c.sessions))) return
  return { plan: proposal, changes }
}
