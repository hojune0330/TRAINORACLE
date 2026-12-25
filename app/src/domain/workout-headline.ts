export type WorkoutHeadline = {
  /** The amount to run, large enough to read at arm's length. Null when one amount would hide the rest. */
  readonly amount: string | null
  /** Everything else the prescription says, in its own order and words. */
  readonly facts: readonly string[]
}

const AMOUNT = /^(전체 )?(\d+( 세트)? × )?\(?(\d+ × )?≈?[\d.]+(–[\d.]+)?(km|m|분( ≈?[\d.]+초)?|초)\)?$/u
/** Recovery after the work belongs to it; any other arrow starts another block. */
const AFTER = /^(종료 뒤|마지막 본운동 뒤) /u

/** Splits an existing plain notation for display. It never adds, rounds, sums or drops a value. */
export function workoutHeadline(notation: string): WorkoutHeadline {
  const group = /^(\d+ ×) \(([^()]+)\)$/u.exec(notation)
  const blocks = (group ? group[2]! : notation).split(" → ")
  if (blocks.slice(1).every(block => AFTER.test(block))) {
    const [first = "", ...rest] = blocks[0]!.split(" · ")
    const amount = group ? `${group[1]} ${first}` : first
    if (AMOUNT.test(amount)) return { amount, facts: [...rest, ...blocks.slice(1)] }
  }
  return { amount: null, facts: notation === "" ? [] : notation.split(" → ") }
}
