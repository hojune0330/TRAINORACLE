import type { ReactNode } from "react"
import { ChevronDown } from "lucide-react"
import { compactWorkoutName } from "../domain/workout-notation"
import "./workout-peek.css"

export function WorkoutPeek({ title, meta, children }: {
  title: string
  meta?: string
  children: ReactNode
}) {
  return <details className="workout-peek">
    <summary>
      <strong>{compactWorkoutName(title)}</strong>
      {meta && <span>{meta}</span>}
      <ChevronDown size={17} aria-hidden="true" />
    </summary>
    {children}
  </details>
}
