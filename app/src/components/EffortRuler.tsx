import type { CSSProperties } from "react"
import "./effort-ruler.css"

const LEVELS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10] as const

/** The runner's own 1 to 10 answer scale: where this training should sit, and where the last ones landed.
 * Without a goal it only shows the answer, filled up to where it landed. */
export function EffortRuler({ goal, results = [], mark = "지난번" }: {
  readonly goal?: { readonly minimum: number; readonly maximum: number }
  readonly results?: readonly number[]
  /** What to call the newest result. */
  readonly mark?: string
}) {
  const landed = [...new Set(results)].sort((a, b) => a - b), last = landed.at(-1)
  if (!goal) return last === undefined ? null : <div className="brief-effort" role="img" aria-label={`힘든 정도 10 중 ${last}`} data-plain>
    <span className="brief-effort__title">힘든 정도</span>
    <span className="brief-effort__cells">{LEVELS.map(level => <i key={level} data-filled={level < last || undefined} data-goal={level === last || undefined}>{level}</i>)}</span>
  </div>
  const target = goal.minimum === goal.maximum ? String(goal.maximum) : `${goal.minimum}~${goal.maximum}`
  const label = `힘든 정도 목표 ${target}${results.length ? `, ${mark === "지난번" ? "지난 훈련" : mark} ${results.join(", ")}` : ""}`
  return <div className="brief-effort" role="img" aria-label={label} data-low={goal.minimum < 3 || undefined}>
    <span className="brief-effort__title">힘든 정도</span>
    <span className="brief-effort__cells">
      <span className="brief-effort__goal" style={{ gridColumn: `${goal.minimum} / ${goal.maximum + 1}` }}>목표</span>
      {LEVELS.map(level => <i key={level} data-goal={level >= goal.minimum && level <= goal.maximum || undefined}
        data-landed={landed.includes(level) || undefined}>{level}</i>)}
      {landed.map(level => <span key={level} className="brief-effort__landed" data-above={level > goal.maximum || undefined}
        style={{ gridColumn: String(level) } as CSSProperties}>
        {results.filter(result => result === level).map((_, index) => <b key={index} />)}
        {level === last && <span data-edge={level > 8 || undefined}>{mark}</span>}
      </span>)}
    </span>
  </div>
}
