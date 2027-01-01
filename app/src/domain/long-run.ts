import { isLongerRunId } from "@impl/prescription/catalog-longer-runs"
import type { PlanSession } from "@impl/plan-generator/types"

/** A long run is its own kind of day. It is stored as an easy session, so it
 * never counts as a hard day, but it has its own spacing. */
export const LONG_RUN_IDS = ["X-BASE-03", "X-BASE-04"] as const
/** Days between two long runs, inside a plan and across the boundary. */
export const LONG_RUN_SPACING_DAYS = 6
/** Days from a long run to the next hard day. The day after a hard day is fine. */
export const BEFORE_MAIN_DAYS = 2

type Session = Pick<PlanSession, "day" | "slot" | "role"> & { readonly prescription: unknown }

export function isLongRun(session: Session): boolean {
  if (session.role !== "EASY") return false
  const { catalogWorkout } = session.prescription as { catalogWorkout?: { catalogId?: string } }
  const id = catalogWorkout?.catalogId
  return !!id && (LONG_RUN_IDS.some(known => known === id) || isLongerRunId(id))
}

/** Easy days that can hold the long run, best first. `earliest` is the first
 * day far enough from the long run of the plan before this one. */
export function longRunDays(sessions: readonly Session[], frameLength: number, earliest = 1): number[] {
  const mains = sessions.filter(s => s.role === "QUALITY").map(s => s.day)
  const first = mains.length ? Math.min(...mains) : null
  // The plan after this one repeats the rhythm, so its first hard day counts too.
  const upcoming = first === null ? [] : [Math.floor(frameLength) + first]
  const easy = sessions.filter(s => s.role === "EASY" && s.day >= earliest && s.day <= Math.ceil(frameLength)
    && !mains.includes(s.day))
  const scored = [...new Set(easy.map(s => s.day))].flatMap(day => {
    const next = [...mains, ...upcoming].filter(main => main > day).map(main => main - day)
    const last = mains.filter(main => main < day).map(main => day - main)
    const ahead = next.length ? Math.min(...next) : 3, behind = last.length ? Math.min(...last) : 3
    return ahead < BEFORE_MAIN_DAYS ? [] : [{ day, room: Math.min(ahead, 3) + Math.min(behind, 3) }]
  })
  return scored.sort((a, b) => b.room - a.room || a.day - b.day).map(item => item.day)
}
