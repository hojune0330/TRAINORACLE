import { activeLocalAccount, localJournalScopeGeneration } from "./local-journal-ownership"

// A second tab can announce the very same sign-in. Keep only the location
// through one full recheck. Never copy credentials, workouts or unsaved edits.
type Position = {
  owner: string
  epoch: string
  consent: number
  detail: { id: string; documentId: string | null; revision: number; tab: number; fromSaved: boolean } | null
}
type Pending = Position & { generation: number; until: number }
let visible: Position | null = null
let ready: Pending | null = null
let timer: ReturnType<typeof setTimeout> | undefined

export function trackSavedWorkout(position: Position) {
  visible = position
  return () => { if (visible === position) visible = null }
}

export function clearWorkoutReturn() {
  clearTimeout(timer)
  ready = null
}

export function captureWorkoutReturn(owner: string) {
  if (visible?.owner !== owner || activeLocalAccount() !== owner) return
  const position: Pending = {
    ...visible, detail: visible.detail && { ...visible.detail },
    generation: localJournalScopeGeneration() + 2, until: Date.now() + 30_000,
  }
  // Publish only after server checks and exactly owner -> closed -> same owner.
  return () => {
    if (position.generation !== localJournalScopeGeneration() || activeLocalAccount() !== owner || Date.now() >= position.until) return
    ready = position
    timer = setTimeout(clearWorkoutReturn, position.until - Date.now())
  }
}

export function takeWorkoutReturn(owner: string) {
  const position = ready
  clearWorkoutReturn()
  return position?.owner === owner && activeLocalAccount() === owner &&
    position.generation === localJournalScopeGeneration() && Date.now() < position.until ? position : null
}
