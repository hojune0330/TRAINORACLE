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
  // Adjacent running segments (e.g. 20 + 15 minutes) have no break between them.
  const continuous = totalRun > 0 && main.every(step => step.kind === "WORK" && step.modality === "RUN")
  return { longest, totalRun, walks, continuous, seconds: result.totals.seconds.maximum }
}

export type MethodChange = {
  readonly sessions: readonly [PlanSession, PlanSession]
  day: number
  slot: PlanSession["slot"]
  from: NonNullable<ReturnType<typeof runningShape>>
  to: NonNullable<ReturnType<typeof runningShape>>
  dropsWalk: boolean
  longer: boolean
  moreRunning: boolean
  shorterEasy?: true
  effort?: { previous: { minimum: number; maximum: number }; next: { minimum: number; maximum: number } }
}

function runningChange(original: PlanSession, updated: PlanSession, from: MethodChange["from"], to: MethodChange["to"],
  shortening = false): MethodChange | undefined {
  if (original.prescription.kind !== "RPE_TIME_RANGE" || updated.prescription.kind !== "RPE_TIME_RANGE") return
  const { day, slot } = updated
  const dropsWalk = to.walks < from.walks && to.totalRun > 0
  const longer = to.seconds > from.seconds
  const moreRunning = to.totalRun > from.totalRun || to.longest > from.longest
  const previous = original.prescription.rpe
  const next = updated.prescription.rpe
  const increase = next.minimum > previous.minimum || next.maximum > previous.maximum
  const shorterEasy = shortening && updated.role === "EASY" && to.seconds < from.seconds
  if (dropsWalk || longer || moreRunning || increase || shorterEasy) return {
    sessions: [original, updated], day, slot, from, to, dropsWalk, longer, moreRunning,
    ...(shorterEasy && { shorterEasy: true }), ...(increase && { effort: { previous, next } }),
  }
}

/** A shorter alternative can still ask for a much longer uninterrupted run. */
export function easyDayChanges(before: readonly PlanSession[], after: readonly PlanSession[], includeShortening = false): MethodChange[] {
  const changes: MethodChange[] = []
  for (const target of after) {
    if (target.role !== "EASY") continue
    const current = before.find(s => s.role === "EASY" && s.day === target.day && s.slot === target.slot)
    if (!current) continue
    const from = runningShape(current), to = runningShape(target)
    if (!from || !to) continue
    const change = runningChange(current, target, from, to, includeShortening)
    if (change) changes.push(change)
  }
  return changes
}

export type CoachMethodPreview =
  | { kind: "unavailable"; method: CoachMethod }
  | { kind: "time"; method: CoachMethod; problem: NonNullable<ReturnType<typeof scheduleProblem>>;
      alternative?: { method: CoachMethod; days: number[]; seconds: number } }
  | { kind: "ready"; method: CoachMethod; plan: PlanGenerationSuccess; changes: MethodChange[];
      candidateKind: PlanGenerationSuccess["candidates"][number]["kind"] }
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

/** A weekly choice must work for every target, not just the top card. */
function prepareMethod(plan: PlanGenerationSuccess, intake: PlanBetaIntake, method: CoachMethod,
  displayed?: PlanGenerationSuccess["candidates"][number]) {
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
  // A requested main may already fit. Offer the same, explicitly reviewed
  // easy-day edit as the results screen instead of discarding that main.
  const short = intake.trainingFocus !== "BASE_INTENT" && intake.trainingFocus !== "RECOVERY_INTENT" &&
    scheduleProblem(intake, proposal.candidates[0].sessions)?.kind === "TIME"
    ? previewShorterEasyDays(proposal, intake) : undefined
  if (short) proposal = short.plan
  // Keep the pair in its canonical order. The other plan may already fit
  // one short day, so compare the exact plan that would be offered.
  const primary = proposal.candidates[short?.candidateIndex ?? 0]
  // Compare the final week, including unchanged defaults, with the week
  // currently on screen. Rebuilding the seed is not permission to drop walks.
  const shown = displayed ?? plan.candidates[0]
  if (!isVerifiedPlanCandidate(shown) || shown.eventGroup !== intake.eventGroup ||
    shown.eventDistanceM !== intake.eventDistanceM || shown.selectedDetailedTemplateRef ||
    !shown.candidateId.includes(`:${intake.experienceBand.toLowerCase()}:`) ||
    shown.frame.projectionLengthDays !== primary.frame.projectionLengthDays ||
    shown.frame.startSlot !== primary.frame.startSlot) return unavailable
  // A new focus can turn an easy day into a main or vice versa, but cannot
  // add or remove a training slot from the week being compared.
  const changedFocus = shown.selectedEnergyIntent !== intake.trainingFocus
  const previous = shown.sessions.filter(s => s.role !== "REST")
  if (previous.length !== primary.sessions.filter(s => s.role !== "REST").length) return unavailable
  for (const updated of primary.sessions) {
    if (updated.role === "REST") continue
    const { day, slot } = updated
    const original = previous.find(s => s.day === day && s.slot === slot)
    if (!original || (original.role !== updated.role && !changedFocus) || !plainSession(original) ||
        original.prescription.kind !== "RPE_TIME_RANGE" || updated.prescription.kind !== "RPE_TIME_RANGE") return unavailable
    const from = runningShape(original), to = runningShape(updated)
    if (!from || !to) return unavailable
    const change = runningChange(original, updated, from, to, !!short)
    if (change) changes.push(change)
  }
  if (primary.sessions.some(s => s.role !== "REST" && s.plannedEnergyIntent === intake.trainingFocus &&
    !sameMethod(s, method))) return unavailable
  const { problem } = reviewSchedule(intake, primary.sessions)
  return { kind: "prepared" as const, proposal, primary, changes, shown, problem }
}

/** Offer only dates, name and time. Choosing it reruns the same review against
 * the displayed plan; there is no implicit switch or transferable consent. */
function shorterThreshold(plan: PlanGenerationSuccess, intake: PlanBetaIntake, method: CoachMethod,
  requested: PlanGenerationSuccess["candidates"][number], displayed?: PlanGenerationSuccess["candidates"][number]) {
  const schedule = intake.personalSchedule
  if (!schedule || schedule.days.some(d => d.maxMinutes === undefined) ||
      intake.trainingFocus !== "LT_INTENT" || method !== "TEMPO") return
  // Do not suggest changing the main for a conflict confined to an easy day.
  const mains = requested.sessions.filter(s => s.role === "QUALITY")
  if (!scheduleTimeProblems(intake, requested.sessions).some(p =>
    p.kind === "TIME" && mains.some(s => s.day === p.day))) return
  const split = prepareMethod(plan, intake, "CRUISE", displayed)
  if (split.kind !== "prepared" || split.problem || split.primary.candidateId === displayed?.candidateId) return
  const targets = split.primary.sessions.filter(s => s.role === "QUALITY")
  const times = targets.map(s => runningShape(s)?.seconds)
  const seconds = times[0]
  if (!seconds || !times.every(t => t === seconds)) return
  return { method: "CRUISE" as const, days: targets.map(s => s.day), seconds }
}

export function previewCoachMethod(plan: PlanGenerationSuccess, intake: PlanBetaIntake, method: CoachMethod,
  confirmedKey?: string, displayed?: PlanGenerationSuccess["candidates"][number]): CoachMethodPreview {
  const prepared = prepareMethod(plan, intake, method, displayed)
  if (prepared.kind === "unavailable") return prepared
  const { primary, proposal, shown, changes, problem } = prepared
  if (problem) {
    const alternative = problem.kind === "TIME" && shorterThreshold(plan, intake, method, primary, displayed)
    return { kind: "time", method, problem, ...(alternative && { alternative }) }
  }
  if (changes.length) {
    const key = canonicalJsonFingerprint("first-coach-choice-v2", {
      original: plan.pairId, displayed: shown.candidateId, intake, method, proposal: proposal.pairId,
      selected: primary.candidateId, changes: changes.map(({ sessions: _picture, ...change }) => change),
    })
    if (confirmedKey !== key) return { kind: "review", method, key, changes }
  } else if (confirmedKey !== undefined) return { kind: "unavailable", method }
  return { kind: "ready", method, plan: proposal, changes, candidateKind: primary.kind }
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
  // A longer frame may be incompatible for MAIN comparisons after a day
  // disappears. Matching easy slots still have a known upper bound.
  const subset = days.length < prior.length && before.personalSchedule && intake.personalSchedule &&
    !before.personalSchedule.otherTrainingDates && !intake.personalSchedule.otherTrainingDates &&
    !previous.activePlanEdit && !previous.executionReplan && !previous.catalogReplacement &&
    days.every(day => prior.some(s => s.day === day.day && s.role === day.role &&
      s.plannedEnergyIntent === day.plannedEnergyIntent)) &&
    prior.every(s => s.role === "EASY" || days.some(d => d.day === s.day))
  if (!compatibleSchedule && !uniform && !subset) return generated

  let plan = generated
  for (const { day, slot, role } of days) {
    if (role !== "EASY" || (slot !== "AM" && slot !== "PM")) continue
    // These are single-session weeks. A move from morning to evening on
    // the same day does not release the previous easy-work ceiling.
    const source = uniform ? first : prior.find(s => s.day === day)
    if (!source) continue
    const binding = bindingOf(source)
    if (source.role !== "EASY" || !binding || !plainSession(source) || binding.acceptedDurationSeconds) continue
    // The previously selected progressive easy run is a valid ceiling even
    // though it is not an independently selectable progression workout.
    if (binding.catalogId !== "X-BASE-07" &&
      !ALL_WORKOUT_CATALOG.some(e => e.id === binding.catalogId && e.methodGroup === "BASE:EASY_CONTINUOUS") &&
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
// in-budget session. Preserve walking first; a missing break needs explicit review.
export function previewShorterEasyDays(plan: PlanGenerationSuccess, intake: PlanBetaIntake) {
  const schedule = intake.personalSchedule
  if (!schedule || intake.selectedDetailedTemplateRef || intake.firstQualityOnly ||
    intake.secondSessionMode !== "SINGLE_SESSION_ONLY" || !matchesAthlete(plan, intake)) return
  const problems = plan.candidates.map(c => scheduleTimeProblems(intake, c.sessions))
  const days = new Set(problems[0]?.map(p => p.day))
  if (!days.size || problems.some(list => list.some(p => p.kind !== "TIME" || !days.has(p.day)))) return
  let proposal = plan
  const changes: { day: number; seconds: number; dropsWalk?: true }[] = []
  for (const day of days) {
    const both = problems[1]!.some(p => p.day === day)
    const targets = proposal.candidates.slice(0, both ? 2 : 1).map(c => c.sessions.find(s => s.day === day && s.role !== "REST"))
    const source = targets[0]
    const inputs = source && bindingOf(source)?.inputs
    if (!source || !inputs || targets.some(s => !s || s.role !== "EASY" || s.slot !== source.slot ||
      s.plannedEnergyIntent !== "BASE_INTENT" || !plainSession(s) || bindingOf(s)?.acceptedDurationSeconds ||
      !runningShape(s)?.totalRun)) return
    const walking = targets.some(s => runningShape(s!)!.walks > 0)
    const methods: CoachMethod[] = walking ? ["WALK_RUN", "EASY"] : ["EASY"]
    let accepted: PlanGenerationSuccess | undefined
    for (const method of methods) {
      const id = shortestMethod(source, method, inputs)
      const next = id && replaceCandidateCatalogWorkout(proposal, { day, slot: source.slot }, id, inputs, false,
        both ? "BOTH" : "BALANCED_EASY_ONLY")
      if (!next) continue
      const fits = targets.every((before, i) => {
        const after = next.candidates[i]!.sessions.find(s => s.day === day && s.slot === source.slot)
        const reduced = after && runningShape(after)
        const prior = runningShape(before!)!
        return reduced && after?.prescription.kind === "RPE_TIME_RANGE" && before?.prescription.kind === "RPE_TIME_RANGE"
          && reduced.seconds < prior.seconds && reduced.longest <= prior.longest && reduced.totalRun <= prior.totalRun
          && (reduced.walks >= prior.walks || (i === 0 && intake.trainingFocus !== "BASE_INTENT"))
          && after.prescription.rpe.minimum <= before.prescription.rpe.minimum &&
          after.prescription.rpe.maximum <= before.prescription.rpe.maximum &&
          problems[i]!.every(p => p.day !== day || !!p.limitSeconds && reduced.seconds <= p.limitSeconds)
      })
      if (!fits) continue
      accepted = next
      break
    }
    // Never shorten an in-budget B just to make A shorter than B. Keep that
    // day in both plans and require explicit review of B's walking changes.
    if (!accepted && !both) continue
    if (!accepted) return
    const edited = runningShape(accepted.candidates[0].sessions.find(s => s.day === day && s.slot === source.slot)!)!
    changes.push({ day, seconds: edited.seconds, ...(edited.walks < runningShape(source)!.walks && { dropsWalk: true }) })
    proposal = accepted
  }
  if (scheduleProblem(intake, proposal.candidates[1].sessions)) return
  const candidateIndex: 0 | 1 = scheduleProblem(intake, proposal.candidates[0].sessions) ? 1 : 0
  return { plan: proposal, changes, candidateIndex }
}
