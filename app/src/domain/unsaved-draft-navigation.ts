import { askBeforeDiscard, canAskAfterRefusedBack } from "./discard-question"

type DraftGuard = {
  isUnsafe: () => boolean
  onBlocked: () => void
  confirmDiscard?: () => boolean
  /** Asked in the app's own sheet. null means leaving is not allowed right now. */
  discardQuestion?: () => string | null
  discard?: () => void
  requestNavigation?: (resume: () => void) => void
  /** A mounted plan may be temporarily hidden, never discarded, while recording. */
  canPreserveMountedDraft?: () => boolean
}

const guards = new Set<DraftGuard>()
/** Answers given after a refused Back, for the one Back that repeats it. */
let agreedForRepeatedBack: ReadonlySet<DraftGuard> = new Set()

function repeatBack(agreed: ReadonlySet<DraftGuard>): void {
  agreedForRepeatedBack = agreed
  const forget = () => {
    window.removeEventListener("popstate", settle)
    window.clearTimeout(expiry)
    if (agreedForRepeatedBack === agreed) agreedForRepeatedBack = new Set()
  }
  // After every listener of that Back has run.
  const settle = () => { window.setTimeout(forget, 0) }
  const expiry = window.setTimeout(forget, 1000)
  window.addEventListener("popstate", settle, { once: true })
  window.history.back()
}

/** Automatic recovery must never ask to discard input or infer safety after a guard fails. */
export function hasUnsafeDrafts(): boolean {
  try { return [...guards].some(guard => guard.isUnsafe()) }
  catch { return true }
}

/** Only volatile input blocks navigation; durable offline drafts can be left safely. */
export function registerUnsavedDraftGuard(guard: DraftGuard) {
  guards.add(guard)
  return () => { guards.delete(guard) }
}

export function runDraftSafeNavigation(navigate: () => void, preserveMountedDrafts = false, isCurrent: () => boolean = () => true): boolean {
  let finished = false
  let running = false
  let navigated = false
  const requested = new Set<DraftGuard>()
  const agreed = new Set<DraftGuard>(agreedForRepeatedBack)
  const current = () => {
    if (finished) return false
    try { if (isCurrent()) return true } catch { /* A failed authority check is unsafe. */ }
    finished = true
    return false
  }
  const run = (): void => {
    if (running || !current()) return
    running = true
    let resumeSynchronously = false
    try {
      const unsafe: DraftGuard[] = []
      for (const guard of [...guards]) {
        if (!current()) return
        if (!guards.has(guard)) continue
        const needsDecision = guard.isUnsafe()
        if (!current()) return
        if (needsDecision && guards.has(guard)) {
          if (preserveMountedDrafts) {
            const preserved = guard.canPreserveMountedDraft?.()
            if (!current()) return
            if (preserved) continue
          }
          unsafe.push(guard)
        }
      }
      let blocked = false
      for (const guard of unsafe) {
        if (!current()) return
        if (guards.has(guard) && !guard.confirmDiscard && !guard.discardQuestion && !guard.requestNavigation) {
          blocked = true
          guard.onBlocked()
          if (!current()) return
        }
      }
      if (blocked) { finished = true; return }
      const interactive = unsafe.find(guard => guards.has(guard) && guard.requestNavigation)
      if (interactive) {
        // One attempt must not reopen the same decision or recurse forever when
        // a consumer calls resume synchronously without making its input safe.
        if (requested.has(interactive)) { finished = true; return }
        requested.add(interactive)
        let consumed = false
        if (!current()) return
        interactive.requestNavigation?.(() => {
          if (consumed) return
          consumed = true
          if (!current()) return
          if (running) resumeSynchronously = true
          else run()
        })
        if (!current()) return
        return
      }
      const asking = unsafe.find(guard => guards.has(guard) && guard.discardQuestion && !agreed.has(guard))
      if (asking) {
        const question = asking.discardQuestion?.() ?? null
        if (!current()) return
        if (question === null) { finished = true; return }
        let answered = false
        if (canAskAfterRefusedBack()) {
          // The caller puts this screen's entry back; agreeing presses Back once more.
          finished = true
          askBeforeDiscard(question, () => {
            if (answered || !guards.has(asking)) return
            answered = true
            repeatBack(new Set([...agreed, asking]))
          })
          return
        }
        askBeforeDiscard(question, () => {
          if (answered) return
          answered = true
          if (!current()) return
          agreed.add(asking)
          if (running) resumeSynchronously = true
          else run()
        })
        return
      }
      // Confirm every owner before discarding any volatile input. Check each
      // callback boundary: a callback itself may invalidate the producer.
      for (const guard of unsafe) {
        if (!current()) return
        if (!guards.has(guard) || agreed.has(guard)) continue
        const confirmed = guard.confirmDiscard?.()
        if (!current()) return
        if (!confirmed) { finished = true; return }
      }
      for (const guard of unsafe) {
        if (!current()) return
        if (!guards.has(guard)) continue
        guard.discard?.()
        if (!current()) return
      }
      if (!current()) return
      finished = true // Consume the attempt before navigate can re-enter callbacks.
      navigate()
      navigated = true
    } catch {
      finished = true // A broken storage/decision guard never permits leaving.
    } finally {
      running = false
      if (resumeSynchronously && !finished) run()
    }
  }
  // Synchronous resume is drained after the consumer returns, not recursively
  // from inside its callback. The finally block runs even through early return.
  run()
  return navigated
}
