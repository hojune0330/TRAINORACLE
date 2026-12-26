import { useEffect, useId, useRef, useState, type ReactNode } from "react"
import { Check, ChevronDown, TriangleAlert } from "lucide-react"
import type { WorkoutShape } from "../domain/workout-shape"
import { WorkoutSign } from "./WorkoutPicture"

export type WorkoutTile = {
  readonly value: string
  readonly name: string
  readonly amount?: string | null | undefined
  /** Drawn above the words. Nothing is drawn when there is nothing verified to draw. */
  readonly shape?: WorkoutShape | null | undefined
  readonly sign?: ReactNode
  /** Spoken only, when the picture carries it for everyone else. */
  readonly said?: string | undefined
  /** Says what has to be answered before this one can be used. */
  readonly needs?: string | undefined
}

const FIRST = 6

/** Workouts to pick from, told apart by their pictures instead of by reading a list. */
export function WorkoutTiles({ label, tiles, value, onChoose, disabled, days }: {
  readonly label: string
  readonly tiles: readonly WorkoutTile[]
  readonly value?: string | undefined
  readonly onChoose: (value: string) => void
  readonly disabled?: boolean | undefined
  /** Smaller tiles for a row of dates. */
  readonly days?: boolean
}) {
  const id = useId(), [all, setAll] = useState(false), grid = useRef<HTMLDivElement>(null)
  // The button that opened the rest is gone, so the keyboard goes on from the first new tile.
  useEffect(() => { if (all) grid.current?.querySelectorAll("button")[FIRST]?.focus() }, [all])
  const short = !days && !all && tiles.length > FIRST + 1
  const head = tiles.slice(0, FIRST), chosen = tiles.find(tile => tile.value === value)
  const shown = !short ? tiles : !chosen || head.includes(chosen) ? head : [chosen, ...head.slice(0, FIRST - 1)]
  return <div className="workout-tiles" data-days={days || undefined}>
    <span className="workout-tiles__label" id={id}>{label}</span>
    <div ref={grid} className="workout-tiles__grid" role="group" aria-labelledby={id}>
      {shown.map(({ value: key, name, amount, shape, sign, said, needs }) => <button key={key} type="button" className="workout-tile" data-value={key}
        aria-pressed={key === value} disabled={disabled} onClick={() => { if (key !== value) onChoose(key) }}>
        {(sign || shape) && <span className="workout-tile__sign">{sign ?? <WorkoutSign shape={shape!} />}</span>}
        <span className="workout-tile__name">{name}</span>
        {amount && <>{" "}<span className="workout-tile__amount">{amount}</span></>}
        {said && <>{" "}<span className="sr-only">{said}</span></>}
        {needs && <>{" "}<span className="workout-tile__needs"><TriangleAlert size={14} aria-hidden="true" />{needs}</span></>}
        {key === value && <Check className="workout-tile__check" size={18} aria-hidden="true" />}
      </button>)}
    </div>
    {short && <button type="button" className="workout-tiles__more" disabled={disabled} onClick={() => setAll(true)}>
      {tiles.length}개 모두 보기<ChevronDown size={17} aria-hidden="true" /></button>}
  </div>
}
