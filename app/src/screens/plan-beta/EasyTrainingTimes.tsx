import { useId } from "react"
import type { PlanSession } from "@impl/plan-generator/types"
import { easyDurationRows } from "./plan-duration-options"

/** Read-only times from the displayed schedule, never a new dose or saved edit. */
export function EasyTrainingTimes({ sessions }: { readonly sessions: readonly PlanSession[] }) {
  const id = useId()
  const rows = easyDurationRows(sessions)
  if (rows.length === 0) return null
  return <section className="plan-easy-times" aria-labelledby={id}>
    <h3 className="sr-only" id={id}>기초·회복 운동 시간</h3>
    <dl>{rows.map(row => <div key={row.key}>
      <dt>{row.title}<span>{row.sessionCount}회</span></dt>
      <dd>{row.minutesLabel}</dd>
    </div>)}</dl>
  </section>
}
