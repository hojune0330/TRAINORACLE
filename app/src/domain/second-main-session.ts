import { rpeForIntent } from "@impl/plan-generator/session-builder"
import type { PlanSession } from "@impl/plan-generator/session-types"
import { secondMainFocus } from "./event-main-mix"

/** Only the second hard day changes its purpose. Days, count and time stay as the calendar made them. */
export function withSecondMain(sessions: readonly PlanSession[], runner: Parameters<typeof secondMainFocus>[0]): readonly PlanSession[] {
  const focus = secondMainFocus(runner)
  const second = [...new Set(sessions.filter(s => s.role === "QUALITY").map(s => s.day))].sort((a, b) => a - b)[1]
  if (!focus || second === undefined) return sessions
  return sessions.map(session => session.role === "QUALITY" && session.day === second && session.prescription.kind === "RPE_TIME_RANGE"
    ? { ...session, plannedEnergyIntent: focus, prescription: { ...session.prescription, rpe: rpeForIntent(focus) } } : session)
}
