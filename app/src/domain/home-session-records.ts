import type { HomeSession } from "./home-view-model"
import type { JournalEntry, PostSessionEntry } from "./journal-schema"
import { journalResultLabel } from "./journal-plan-progress"
import { resolveCurrentPlannedSession, type PlannedSessionLinkState } from "./planned-session-link"

/** What the athlete actually logged for one planned session, never a plan progress mark. */
export type HomeSessionRecord = {
  readonly label: string
  readonly facts: string | null
  /** Performed, with no body warning in any of the linked logs. */
  readonly performed: boolean
  readonly date: string
  /** Absent when several logs claim the session, so the whole day opens instead. */
  readonly entryId?: string
}

const PERFORMED: ReadonlySet<string> = new Set(["수행 기록 있음", "일부 수행·변경 기록 있음", "가벼운 운동 기록 있음"])

export const homeSessionKey = (session: Pick<HomeSession, "day" | "slot">): string => `${session.day}:${session.slot}`

/** Reads the same links as the plan reader; an unlinked, moved or stale log never counts. */
export function homeSessionRecords(entries: readonly JournalEntry[], plan: PlannedSessionLinkState<HomeSession>, date: string): ReadonlyMap<string, HomeSessionRecord> {
  const linked = new Map<string, PostSessionEntry[]>()
  for (const entry of entries) {
    if (entry.kind !== "post-session" || entry.date !== date || entry.plannedSessionLink?.plannedDate !== date) continue
    const session = resolveCurrentPlannedSession(plan, entry.plannedSessionLink)
    if (session) linked.set(homeSessionKey(session), [...(linked.get(homeSessionKey(session)) ?? []), entry])
  }
  return new Map([...linked].map(([key, list]) => {
    const labels = [...new Set(list.map(journalResultLabel))], entry = list[0]!
    const facts = [entry.distanceKm.trim() && `${entry.distanceKm.trim()} km`, entry.durationMin.trim() && `${entry.durationMin.trim()}분`].filter(Boolean).join(", ")
    return [key, {
      label: labels.length > 1 ? "여러 수행 기록 확인 필요" : labels[0]!,
      facts: list.length > 1 ? `기록 ${list.length}개` : facts || null,
      performed: labels.every(label => PERFORMED.has(label)),
      date, ...(list.length > 1 ? {} : { entryId: entry.id }),
    }]
  }))
}
