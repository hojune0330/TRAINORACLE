import type { CalculatedWorkout, WorkoutCalculatedStep } from "@impl/prescription/all-workout-calculator"
import { catalogRpe, resolveCatalogBinding } from "@impl/prescription/catalog-session-binding"
import { roundedPaceSeconds } from "@impl/prescription/record-pace"
import type { PaceTargetPlanPrescription } from "@impl/plan-generator/types"
import { matchesPacePrescriptionSequence, projectPacePrescriptionSequence } from "@impl/prescription/pace-sequence"
import { notationDistance, notationTime, type WorkoutDisplaySession } from "./workout-notation"

/** Display only. Reads a verified workout and never changes or fills in a dose. */
export type ShapeBar = {
  /** A run-up rises and an easing-off falls. Neither is one of the counted repeats. */
  readonly part: "ready" | "work" | "rest" | "rise" | "fall"
  readonly seconds: number
  /** 1 to 10, the same scale the runner answers with after training. */
  readonly effort: number
  /** Walked on purpose, not run. */
  readonly walk?: boolean
}
export type WorkoutShape = {
  readonly bars: readonly ShapeBar[]
  /** The one value to remember, or null when the blocks do not fit in one value. */
  readonly amount: string | null
  readonly breaks: readonly string[]
  readonly warmup: string | null
  readonly cooldown: string | null
  /** False when the main work still needs its full wording. */
  readonly complete: boolean
}

/** The parts of a step the picture needs, whether it comes from the catalog or from a record-based workout. */
type Step = Pick<WorkoutCalculatedStep, "phase" | "kind" | "set" | "distanceM" | "seconds" | "modality" | "instruction" | "targetModel">

const time = (seconds: number) => notationTime(seconds, "PLAIN")
const MODES: Readonly<Record<string, string>> = { JOG: "조깅", WALK: "걷기", STAND: "서서 쉬기", WALK_OR_STAND: "걷거나 서서 쉬기", WALK_OR_JOG: "걷거나 조깅" }
const EASY: Readonly<Record<string, string>> = { WALK: "걷기", MOVE: "가볍게 움직이기" }
const exact = (step: Step) => step.seconds && step.seconds.minimum === step.seconds.maximum ? step.seconds.maximum : null
const effortMatch = (step: Step) => /RPE\s*(\d+)(?:\s*[~–-]\s*(\d+))?/u.exec(step.instruction)
const stated = (step: Step) => {
  const found = effortMatch(step)
  return found ? Number(found[2] ?? found[1]) : null
}

function openingTarget(steps: readonly Step[]) {
  const [first, ...rest] = steps.filter(step => step.phase === "main" && step.kind === "WORK")
  if (!first || !rest.length || rest.some(step => stated(step) !== null)) return {}
  const duration = exact(first), effort = effortMatch(first)
  if (!duration || !effort) return {}
  return { target: `첫 ${time(duration)} 힘든 정도 ${effort[1]}${effort[2] ? `~${effort[2]}` : ""}` }
}
const same = <T>(values: readonly T[]) => new Set(values).size === 1
const isEffortOnly = (step: Step) => step.targetModel === "FIXED_DURATION" || step.targetModel === "EFFORT"

function mainAmount(main: readonly Step[], work: readonly Step[]): string | null {
  // Pick-ups on their own are part of the main work, so one value for the rest would leave them out.
  if (!work.length || !same(work.map(step => step.modality)) || main.some((step, index) => step.kind === "BUILDUP" && main[index + 1]?.kind !== "WORK")) return null
  const sizes = work.map(step => step.distanceM !== null ? notationDistance(step.distanceM) : exact(step) === null ? null : time(exact(step)!))
  if (sizes.some(size => size === null)) return null
  // "30초씩 12회" promises twelve alike; hard and easy turns are not.
  if (same(sizes) && !same(work.map(stated))) return null
  if (same(sizes)) return work.length === 1 ? sizes[0]! : `${sizes[0]}씩 ${work.length}회`
  const minutes = work.map(step => step.distanceM === null ? exact(step)! / 60 : Number.NaN)
  return work.length <= 5 && minutes.every(Number.isInteger) ? `${minutes.join(", ")}분` : null
}

/** "4회씩 3세트", or null when there is one set or the sets differ. */
function mainSets(work: readonly Step[]): string | null {
  const sizes = new Map<number, number>()
  for (const { set } of work) if (set !== null) sizes.set(set, (sizes.get(set) ?? 0) + 1)
  const counts = [...sizes.values()]
  return counts.length > 1 && same(counts) && counts[0]! > 1 && counts[0]! * counts.length === work.length ? `${counts[0]}회씩 ${counts.length}세트` : null
}

function mainBreaks(main: readonly Step[]) {
  const rests = main.filter(step => step.kind === "RECOVERY")
  // Some routines end every repetition, including the last, with a jog.
  if (rests.length > 1 && main.length === rests.length * 2 && same(main.map(step => step.set))
    && main.every((step, i) => step.kind === (i % 2 ? "RECOVERY" : "WORK"))) {
    const seconds = exact(rests[0]!), mode = MODES[rests[0]!.modality]
    if (seconds !== null && mode && rests.every(step => exact(step) === seconds && step.modality === rests[0]!.modality)) {
      return { unclear: false, breaks: [`매번 끝나면 ${time(seconds)} ${mode}`] }
    }
  }
  // A fixed alternating sequence is not a choice of any rest within a range.
  if (rests.length > 2 && main.length === rests.length * 2 + 1 && same(main.map(step => step.set))
    && main.every((step, i) => step.kind === (i % 2 ? "RECOVERY" : "WORK"))) {
    const first = exact(rests[0]!), second = exact(rests[1]!), mode = MODES[rests[0]!.modality]
    if (first !== null && second !== null && first !== second && mode
      && rests.every((step, i) => step.modality === rests[0]!.modality && exact(step) === (i % 2 ? second : first))) {
      return { unclear: true, breaks: [`사이 ${time(first)}, ${time(second)} 순으로 번갈아 ${mode}`] }
    }
  }
  const seen = new Map<string, { from: number | null; to: number | null; modes: Set<string> }>()
  let unclear = false
  main.forEach((step, index) => {
    if (step.kind !== "RECOVERY" || main[index - 1]?.kind === "RECOVERY") return
    // Two rests in a row, the last of a set and the one after it, are one break for the runner.
    const end = main.findIndex((item, at) => at > index && item.kind !== "RECOVERY"), rests = main.slice(index, end < 0 ? undefined : end)
    if (rests.length > 1) unclear = true
    const seconds = exact(step), mode = MODES[step.modality] ?? "회복"
    if (seconds === null || !MODES[step.modality]) unclear = true
    const before = main.slice(0, index).reverse().find(item => item.kind === "WORK"), after = main.slice(index).find(item => item.kind === "WORK")
    const betweenSets = before?.set != null && after?.set != null && before.set !== after.set
    const place = end < 0 ? "마지막 뒤" : betweenSets ? "세트 사이" : "사이"
    const total = (edge: "minimum" | "maximum") => rests.reduce<number | null>((sum, rest) => sum === null || !rest.seconds ? null : sum + rest.seconds[edge], 0)
    const from = total("minimum"), to = total("maximum"), known = seen.get(place)
    if (!known) { seen.set(place, { from, to, modes: new Set(rests.map(rest => MODES[rest.modality] ?? "회복")) }); return }
    if (known.from !== from || known.to !== to || !known.modes.has(mode)) unclear = true
    for (const rest of rests) known.modes.add(MODES[rest.modality] ?? "회복")
    known.from = known.from === null || from === null ? null : Math.min(known.from, from)
    known.to = known.to === null || to === null ? null : Math.max(known.to, to)
  })
  // Rests that differ still show how short and how long they get. One without a time says only how to rest.
  return { unclear, breaks: [...seen].map(([place, { from, to, modes }]) => [place,
    from === null || to === null ? "" : from === to ? time(to) : `${time(from)}~${time(to)}`, [...modes].join(" 또는 ")].filter(Boolean).join(" ")) }
}

function outside(steps: readonly Step[]): string | null {
  const easy = steps.filter(step => step.kind === "PREPARATION"), fast = steps.filter(step => step.kind === "BUILDUP")
  if (!steps.length || [...easy, ...fast].some(step => exact(step) === null) || !same([...easy.map(step => step.modality), ...(easy.length ? [] : [""])])
    || fast.length && !same(fast.map(exact))) return null
  const total = easy.reduce((sum, step) => sum + exact(step)!, 0)
  const recovery = (step: Step) => {
    const seconds = exact(step), mode = MODES[step.modality]
    return seconds !== null && mode ? `${time(seconds)} ${mode}` : null
  }
  const between = steps.flatMap((step, i) => step.kind === "RECOVERY" && steps[i - 1]?.kind === "BUILDUP"
    && steps[i + 1]?.kind === "BUILDUP" ? [recovery(step)] : [])
  const last = steps.at(-1)
  const after = last?.kind === "RECOVERY" && steps.at(-2)?.kind === "BUILDUP" ? recovery(last) : null
  return [
    total ? `${time(total)} ${EASY[easy[0]!.modality] ?? "천천히 달리기"}` : "",
    fast.length ? `${time(exact(fast[0]!)!)} 가속 ${fast.length}번 (전력질주 아님)` : "",
    between.length === fast.length - 1 && between[0] && same(between) ? `가속 사이 ${between[0]}` : "",
    after ? `마지막 가속 후 ${after}` : "",
  ].filter(Boolean).join(", ") || null
}

type Width = (step: Step) => number
const timed: Width = step => step.seconds?.maximum ?? 0
/** For the pattern only: a distance without a time is as wide as it is long. Never shown as a time. */
const outlined: Width = step => step.seconds?.maximum ?? (step.distanceM !== null ? step.distanceM * .3 : 60)

function readyBar(steps: readonly Step[], phase: "warmup" | "cooldown", width: Width): ShapeBar[] {
  const seconds = steps.reduce((sum, step) => sum + (step.phase === phase ? width(step) : 0), 0)
  return seconds > 0 ? [{ part: "ready", seconds, effort: 2 }] : []
}

const mainPart = (step: Step, before: Step | undefined): ShapeBar["part"] => step.kind === "RECOVERY" ? "rest" : step.kind === "BUILDUP" ? "rise"
  : step.kind === "WORK" ? "work" : before?.kind === "WORK" ? "fall" : "ready"

export function workoutShape(steps: readonly Step[], effortMaximum: number, width: Width = timed): WorkoutShape {
  const main = steps.filter(step => step.phase === "main"), work = main.filter(step => step.kind === "WORK")
  const amount = mainAmount(main, work), sets = mainSets(work), { breaks, unclear } = mainBreaks(main)
  return {
    // Getting ready and winding down are one block each; only the main work shows its parts.
    bars: [...readyBar(steps, "warmup", width), ...main.flatMap((step, index) => {
      const part = mainPart(step, main[index - 1])
      return width(step) > 0 ? [{ part, seconds: width(step), effort: part === "rest" ? 1 : part === "ready" ? 2 : stated(step) ?? effortMaximum,
        ...(part === "work" && step.modality === "WALK" && { walk: true }) }] : []
    }), ...readyBar(steps, "cooldown", width)],
    amount, breaks: sets && amount !== null ? [sets, ...breaks] : breaks,
    warmup: outside(steps.filter(step => step.phase === "warmup")),
    cooldown: outside(steps.filter(step => step.phase === "cooldown")),
    // A run-up or an easing-off has a length of its own, and the one big value leaves it out.
    complete: amount !== null && !unclear && main.every(step => step.kind === "WORK" || step.kind === "RECOVERY") && work.every(isEffortOnly) && same(work.map(step => stated(step) ?? effortMaximum)),
  }
}

export type SessionPicture = {
  readonly shape: WorkoutShape
  /** Null when the goal is a time per repeat and the workout states no effort number. */
  readonly effort: { readonly minimum: number; readonly maximum: number } | null
  /** What to aim for, when the plan says it in so many words: the time of each repeat, or how hard a plain easy run is. */
  readonly target?: string
  /** The whole session, warm-up and cool-down included. Without `effort` it only sizes the drawing: the plan states no total. */
  readonly seconds: { readonly minimum: number; readonly maximum: number }
}

/** Repeats run at race pace are drawn as one tall, equal block. The height is never shown as a number. */
const PACED_HEIGHT = 8

/** Every value here is written in the saved workout; the only arithmetic is laying the repeats out in order. */
function pacedPicture(p: PaceTargetPlanPrescription): SessionPicture | null {
  // A saved workout without its parts keeps its words; it is never completed here.
  const { operationalComponents, selectedAnchor }: Partial<typeof p> = p
  if (!operationalComponents || !selectedAnchor || !projectPacePrescriptionSequence(p) || p.sequence !== undefined && !matchesPacePrescriptionSequence(p, p.sequence)
    // A distance has no duration of its own; the saved time per repeat gives it one. An unknown rest cannot be drawn.
    || p.totals.uncomputableReasonCodes.some(code => code !== "WORK_DURATION_UNAVAILABLE") || !(p.targetRepSeconds > 0)) return null
  const { warmup, cooldown } = p.operationalComponents, { strides } = warmup
  const step = (phase: Step["phase"], kind: Step["kind"], seconds: number, modality = "MOVE", more: Partial<Step> = {}): Step =>
    ({ phase, kind, seconds: { minimum: seconds, maximum: seconds }, modality, set: null, distanceM: null, instruction: "", targetModel: "FIXED_DURATION", ...more })
  const rest = (seconds: number | null, modality: string) => seconds ? [step("main", "RECOVERY", seconds, modality)] : []
  const steps: Step[] = [step("warmup", "PREPARATION", warmup.easyDurationMinutes * 60)]
  for (let i = 0; i < strides.repetitions; i++) steps.push(...(i ? [step("warmup", "RECOVERY", strides.recoverySeconds, strides.recoveryMode)] : []), step("warmup", "BUILDUP", strides.durationSeconds))
  for (let set = 1; set <= p.setCount; set++) {
    if (set > 1) steps.push(...rest(p.setRecoverySeconds, p.setRecoveryMode))
    for (let i = 0; i < p.repetitionsPerSet; i++) steps.push(...(i ? rest(p.repetitionRecoverySeconds, p.repetitionRecoveryMode) : []),
      step("main", "WORK", p.targetRepSeconds, "RUN", { set, distanceM: p.repetitionDistanceM }))
  }
  steps.push(step("cooldown", "PREPARATION", cooldown.easyDurationMinutes * 60))
  const total = steps.reduce((sum, { seconds }) => sum + seconds!.maximum, 0), once = time(roundedPaceSeconds(p.targetRepSeconds))
  return { shape: workoutShape(steps, PACED_HEIGHT), effort: null, seconds: { minimum: total, maximum: total },
    // A goal is not today's ability, so the board itself says which one this is.
    target: `${p.totals.totalRepetitions > 1 ? "한 번 " : ""}${once}${p.selectedAnchor.kind === "GOAL" ? ", 목표 기록 기준" : ""}` }
}

/** An easy run given only as a span of minutes is one even block. Main work is never drawn this way: its parts are unknown. */
function steadyPicture({ durationMinutes, rpe }: Pick<Extract<WorkoutDisplaySession["prescription"], { kind: "RPE_TIME_RANGE" }>, "durationMinutes" | "rpe">): SessionPicture {
  const seconds = { minimum: durationMinutes.minimum * 60, maximum: durationMinutes.maximum * 60 }
  return { shape: { bars: [{ part: "work", seconds: seconds.maximum, effort: rpe.maximum }], amount: pictureTotal({ seconds }),
    breaks: [], warmup: null, cooldown: null, complete: true }, effort: rpe, seconds,
    target: `힘든 정도 ${rpe.minimum === rpe.maximum ? rpe.maximum : `${rpe.minimum}~${rpe.maximum}`}` }
}

/** The saved workout no longer matches the reviewed one it points to, so none of its numbers can be trusted. */
export function workoutDamaged({ prescription }: Pick<WorkoutDisplaySession, "prescription">): boolean {
  return prescription?.kind === "RPE_TIME_RANGE" && prescription.catalogWorkout !== undefined && resolveCatalogBinding(prescription.catalogWorkout) === null
}
/** The picture of a planned session. Null when its parts are not known, so nothing is ever drawn from a guess. */
export function sessionPicture({ role, prescription }: Pick<WorkoutDisplaySession, "role" | "prescription">): SessionPicture | null {
  if (prescription?.kind === "PACE_TARGET") return pacedPicture(prescription)
  if (prescription?.kind !== "RPE_TIME_RANGE") return null
  if (!prescription.catalogWorkout) return role === "EASY" ? steadyPicture(prescription) : null
  const result = resolveCatalogBinding(prescription.catalogWorkout)
  if (!result?.totals.seconds || result.unresolved.length || result.unavailable.length) return null
  return { shape: workoutShape(result.steps, prescription.rpe.maximum), effort: prescription.rpe, seconds: result.totals.seconds, ...openingTarget(result.steps) }
}

/** The picture of a workout that is still being chosen. `timed` is false when some part has no time yet. */
export function catalogPicture(workout: CalculatedWorkout): SessionPicture & { readonly timed: boolean } | null {
  const { steps, totals } = workout
  if (!steps.some(step => step.phase === "main" && step.kind === "WORK")) return null
  const effort = catalogRpe(workout)
  return { shape: workoutShape(steps, effort.maximum, outlined), effort, ...openingTarget(steps), timed: totals.seconds !== null && steps.every(step => step.seconds),
    seconds: totals.seconds ?? { minimum: 0, maximum: 0 } }
}

export function pictureTotal({ seconds }: Pick<SessionPicture, "seconds">): string {
  if (seconds.minimum === seconds.maximum) return time(seconds.maximum)
  const from = time(seconds.minimum), to = time(seconds.maximum)
  return `${/^\d+분$/u.test(from) && /^\d+분$/u.test(to) ? from.slice(0, -1) : from}~${to}`
}
