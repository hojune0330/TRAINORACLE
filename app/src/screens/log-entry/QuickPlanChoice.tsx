import { useLayoutEffect, useReducer, useRef, useState, useSyncExternalStore } from "react"
import { ChevronRight } from "lucide-react"
import { subscribeCoachAccess } from "../../domain/account/coach-access"
import { captureCoachScope, coachScopeCurrent } from "../../domain/coach-scope"
import { isoShift, isValidIsoDate } from "../../domain/dates"
import { LOCAL_JOURNALS_CHANGED } from "../../domain/journal-change-events"
import { loadEntriesForPlanSafety, plannedSessionAlreadyLogged, todayISO } from "../../domain/journal-store"
import { loadVersionedPlanBetaState } from "../../domain/plan-beta-store"
import { createPlannedSessionLogDraft, type PlannedSessionLink } from "../../domain/planned-session-link"
import { sessionWorkoutName } from "../../domain/workout-notation"

// The picker unmounts on selection. Keep the original grant in the parent,
// outside the keyed draft, so a later login cannot revive the pending link.
export function useQuickPlanChoice() {
  const [choice, setChoice] = useState<PlannedSessionLink>()
  const grant = useRef<ReturnType<typeof captureCoachScope>>(null)
  const current = () => !!grant.current && coachScopeCurrent(grant.current)
  const active = useSyncExternalStore(subscribeCoachAccess, current, () => false)
  const choose = (link?: PlannedSessionLink) => {
    const next = link ? captureCoachScope() : null
    if (link && !next) return
    grant.current = next
    setChoice(link)
  }
  return { choice, choose, current: () => active && current() }
}

// Show occurrences from the confirmed plan, not a guessed match to a generic journal.
// Re-read at selection: another tab can replace the plan or save its journal.
function openSessions(date: string) {
  if (!isValidIsoDate(date) || date > todayISO()) return []
  const grant = captureCoachScope()
  if (!grant) return []
  const state = loadVersionedPlanBetaState()
  if (state?.version !== 3) return []
  const start = state.intake.startDate ?? state.generatedAt.slice(0, 10)
  const sessions = state.activePlan.sessions.filter(s => s.role !== "REST" && isoShift(start, s.day - 1) === date)
  if (!sessions.length || !coachScopeCurrent(grant)) return []
  const journal = loadEntriesForPlanSafety()
  if (journal.status !== "complete") return []
  const rows = sessions.flatMap(session => {
    const draft = createPlannedSessionLogDraft(state, session, new Date().toISOString())
    if (!draft || plannedSessionAlreadyLogged(journal.entries, draft.link)) return []
    const slot = session.slot === "AM" ? "오전" : "오후"
    return [{ grant, link: draft.link, name: slot + " " + sessionWorkoutName(session) }]
  })
  return coachScopeCurrent(grant) ? rows : []
}

export function QuickPlanChoice({ date, onPick }: {
  date: string
  onPick: (link: PlannedSessionLink) => void
}) {
  const [, refresh] = useReducer(n => n + 1, 0)
  useLayoutEffect(() => {
    const off = subscribeCoachAccess(refresh)
    const events = ["focus", "pageshow", "storage", LOCAL_JOURNALS_CHANGED]
    for (const name of events) window.addEventListener(name, refresh)
    return () => {
      off()
      for (const name of events) window.removeEventListener(name, refresh)
    }
  }, [])
  const sessions = openSessions(date)
  if (!sessions.length) return null
  return <section className="quick-log__choices" aria-label="훈련표에서 고르기">
    {sessions.map(({ grant, link, name }) => <button key={link.plannedSessionId} type="button" onClick={() => {
      const current = coachScopeCurrent(grant) && openSessions(date).find(row =>
        row.link.plannedSessionId === link.plannedSessionId && row.link.sessionContentFingerprint === link.sessionContentFingerprint)
      if (current) onPick(current.link)
      else refresh()
    }}>
      <span>{name}<br />이 훈련 일지 쓰기</span>
      <ChevronRight aria-hidden="true" />
    </button>)}
  </section>
}
