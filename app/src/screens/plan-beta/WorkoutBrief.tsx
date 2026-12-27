import type { ReactNode } from "react"
import { OctagonAlert } from "lucide-react"
import type { PlanSession } from "@impl/plan-generator/types"
import { calculatedWorkoutSequence, type CalculatedWorkout } from "@impl/prescription/all-workout-calculator"
import { EffortRuler } from "../../components/EffortRuler"
import { catalogExecutionReading } from "../../domain/catalog-workout-reader"
import { catalogPrescriptionBasis, sessionPrimaryBasis } from "../../domain/prescription-basis"
import { sequencePhaseNotation } from "../../domain/workout-notation"
import { catalogPicture, sessionPicture, type SessionPicture } from "../../domain/workout-shape"
import { EXECUTION_STOP_CUE, sessionExecutionSteps } from "./labels"
import "./coach-brief.css"

/** Two notes of the catalog are stored as codes. The runner reads them in words. */
const CODES: Readonly<Record<string, string>> = { HIGH_OUTPUT_CONTROLLED: "짧게 빠르게, 동작이 무너지거나 속도가 떨어지면 중단", CONTROLLED_DECELERATION: "천천히 속도 줄이기" }

const EFFORT = /힘든 정도\(RPE\) ([0-9]+(?:–[0-9]+)?)\/10/gu

/** The reviewed wording, minus what the picture and the ruler already show. */
function mainWording(source: string, complete: boolean, keepEffort: boolean) {
  const detail = source.replace(/\b[A-Z]+_[A-Z_]+\b/gu, code => CODES[code] ?? "")
  if (complete) return [...new Set(detail.split(" · ").map(part => part.trim()).filter(part => part && !/[0-9]|걷기|조깅/u.test(part)))].join(", ")
  return detail.replace(EFFORT, (_, level: string) => keepEffort ? `힘든 정도 ${level.replace("–", "~")}` : "").replace(/끝낸 뒤 /gu, "").replace(" 실제 힘든 정도(RPE)는 따로 기록해요.", "")
    .split(" · ").map(part => part.trim()).filter(Boolean).join(", ").replace(/, →/gu, " →").replace(/,? \)/gu, ")")
}

type Frame = {
  readonly results?: readonly number[] | undefined
  /** Wraps the ruler when the screen has something to say about past results. */
  readonly frame?: ((ruler: ReactNode) => ReactNode) | undefined
}

/** How hard, how to warm up, how to finish and when to stop. Everything the board does not already say. */
function Brief({ picture: { shape, effort }, main, basis, results = [], frame }: Frame & {
  readonly picture: SessionPicture; readonly main: string; readonly basis: string | null | undefined
}) {
  // A numeric cue for just the jog is not a target for the following accelerations.
  const levels = new Set([...main.matchAll(EFFORT)].map(match => match[1]))
  const goal = effort && (effort.minimum === effort.maximum ? String(effort.maximum) : `${effort.minimum}–${effort.maximum}`)
  const segmentOnly = !shape.complete && levels.size === 1 && (!goal || !levels.has(goal))
  const ruler = segmentOnly
    ? results.length > 0 && <p>지난 훈련 힘든 정도 {results.join(", ")}</p>
    : <EffortRuler {...(effort && { goal: effort })} results={results} />
  const rows = [["본운동", mainWording(main, shape.complete, segmentOnly || levels.size > 1)], ["준비", shape.warmup],
    ["정리", shape.cooldown], ["기준", basis?.replace(/ \u00b7 /gu, ", ")]] as const
  return <>
    {frame ? frame(ruler) : ruler}
    {rows.some(row => row[1]) && <dl>{rows.map(([label, text]) => text && <div key={label}><dt>{label}</dt><dd>{text}</dd></div>)}</dl>}
    <p className="coach-brief__stop"><OctagonAlert size={18} aria-hidden="true" />통증이나 어지럼이 있거나 자세가 무너지면 멈추세요.</p>
  </>
}

export function WorkoutBrief({ session, ...frame }: Frame & { readonly session: PlanSession }) {
  const picture = sessionPicture(session)
  if (!picture) return null
  const main = sessionExecutionSteps(session, true).find(step => step.role === "MAIN")?.detail.replace(EXECUTION_STOP_CUE, "").trim() ?? ""
  return <Brief picture={picture} main={main} basis={sessionPrimaryBasis(session)} {...frame} />
}

/** The same for a workout that is still being chosen. */
export function CatalogBrief({ workout }: { readonly workout: CalculatedWorkout }) {
  const picture = catalogPicture(workout), sequence = calculatedWorkoutSequence(workout)
  if (!picture) return null
  const main = catalogExecutionReading(workout)?.phases.main ?? (sequence ? sequencePhaseNotation(sequence, "main", [], "PLAIN") : "")
  return <Brief picture={picture} main={main} basis={workout.steps.some(step => step.referenceRecordId) ? catalogPrescriptionBasis(workout) : null} />
}
