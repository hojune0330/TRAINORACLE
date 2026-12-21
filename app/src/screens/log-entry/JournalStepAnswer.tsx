import { ChevronRight, CircleCheck, CircleDashed, Clock, Footprints, Moon, PieChart, Sunrise, Sunset } from "lucide-react"

const marks = {
  COMPLETED: CircleCheck, PARTIAL: PieChart, LIGHT_ACTIVITY: Footprints, RESTED: Moon, SKIPPED: CircleDashed,
  AM: Sunrise, PM: Sunset, UNSPECIFIED: Clock,
} as const

interface JournalStepAnswerProps {
  readonly value: keyof typeof marks
  readonly label: string
  readonly selected: boolean
  readonly disabled?: boolean
  readonly onChoose: () => void
}

export function JournalStepAnswer({ value, label, selected, disabled, onChoose }: JournalStepAnswerProps) {
  const Mark = marks[value]
  return (
    <button data-auto-advance className="app-choice-control app-choice-control--answer" type="button"
      aria-pressed={selected} disabled={disabled} onClick={onChoose}>
      <span className="track-answers__icon" data-answer={value}><Mark size={20} aria-hidden="true" /></span>
      <span>{label}</span>
      {!disabled && <ChevronRight aria-hidden="true" size={18} />}
    </button>
  )
}
