import { PLAN_CHANGE_REASONS, PLAN_CHANGE_REASON_LABELS, type PlanChangeReason } from "../../domain/journal-schema"

/** Too little time and too hard lead to different next workouts, so ask once. No answer is fine. */
export function PlanChangeReasonField({ missed, value, onChange }: {
  readonly missed: boolean
  readonly value: PlanChangeReason | null
  readonly onChange: (value: PlanChangeReason | null) => void
}) {
  return <fieldset>
    <legend>{missed ? "왜 못 했나요?" : "왜 줄였나요?"} (선택)</legend>
    <div className="quick-log__choices quick-log__change-choices app-choice-group">
      {PLAN_CHANGE_REASONS.map(reason => <button className="app-choice-control" key={reason} type="button"
        aria-pressed={value === reason} onClick={() => onChange(value === reason ? null : reason)}>{PLAN_CHANGE_REASON_LABELS[reason]}</button>)}
    </div>
  </fieldset>
}
