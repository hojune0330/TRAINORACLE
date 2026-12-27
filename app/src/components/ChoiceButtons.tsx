/** A few choices side by side, so nothing has to be opened to see them. */
export function ChoiceButtons<Value extends string>({ title, label = title, options, value, onChoose, disabled, even }: {
  readonly title: string
  /** The full name for a screen reader, when the title leans on what is around it. */
  readonly label?: string
  readonly options: readonly (readonly [value: Value, name: string])[]
  readonly value: string | undefined
  readonly onChoose: (value: Value) => void
  readonly disabled?: boolean
  /** Columns of one width, for names that are about equally long. */
  readonly even?: boolean
}) {
  return <div className="choice-buttons" data-even={even || undefined}>
    <span aria-hidden="true">{title}</span>
    <div className="app-choice-group" role="group" aria-label={label}>
      {options.map(([option, name]) => <button key={option} type="button" className="app-choice-control" data-value={option}
        disabled={disabled} aria-pressed={option === value} onClick={() => onChoose(option)}>{name}</button>)}
    </div>
  </div>
}
