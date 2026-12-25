import { afterEach, describe, expect, it, vi } from "vitest"
import { askBeforeDiscard, registerDiscardQuestionHost, type DiscardQuestion } from "./discard-question"
import { registerUnsavedDraftGuard, runDraftSafeNavigation } from "./unsaved-draft-navigation"

const cleanups: (() => void)[] = []
afterEach(() => { cleanups.splice(0).forEach(run => run()); vi.restoreAllMocks() })
function host() {
  const asked: DiscardQuestion[] = []
  cleanups.push(registerDiscardQuestionHost(question => { asked.push(question) }))
  return asked
}

describe("leaving unsaved input", () => {
  it("waits for the app's own question and leaves only after agreement", () => {
    const native = vi.spyOn(window, "confirm"), asked = host(), discard = vi.fn(), navigate = vi.fn()
    cleanups.push(registerUnsavedDraftGuard({ isUnsafe: () => true, onBlocked: vi.fn(), discardQuestion: () => "나갈까요?", discard }))
    expect(runDraftSafeNavigation(navigate)).toBe(false)
    expect(asked.map(question => question.title)).toEqual(["나갈까요?"])
    expect(discard).not.toHaveBeenCalled(); expect(navigate).not.toHaveBeenCalled()
    asked[0]!.onConfirm(); asked[0]!.onConfirm()
    expect(discard).toHaveBeenCalledOnce(); expect(navigate).toHaveBeenCalledOnce()
    expect(native).not.toHaveBeenCalled()
  })

  it("asks each owner in turn before anything is discarded", () => {
    const asked = host(), discard = vi.fn(), navigate = vi.fn()
    for (const title of ["첫째", "둘째"]) cleanups.push(registerUnsavedDraftGuard({ isUnsafe: () => true, onBlocked: vi.fn(),
      discardQuestion: () => title, discard: () => discard(title) }))
    runDraftSafeNavigation(navigate)
    asked[0]!.onConfirm()
    expect(asked.map(question => question.title)).toEqual(["첫째", "둘째"])
    expect(discard).not.toHaveBeenCalled(); expect(navigate).not.toHaveBeenCalled()
    asked[1]!.onConfirm()
    expect(discard.mock.calls).toEqual([["첫째"], ["둘째"]]); expect(navigate).toHaveBeenCalledOnce()
  })

  it("does not ask or leave while a save is running", () => {
    const asked = host(), navigate = vi.fn()
    cleanups.push(registerUnsavedDraftGuard({ isUnsafe: () => true, onBlocked: vi.fn(), discardQuestion: () => null }))
    expect(runDraftSafeNavigation(navigate)).toBe(false)
    expect(asked).toEqual([]); expect(navigate).not.toHaveBeenCalled()
  })

  it("drops an answer that arrives after the move is no longer wanted", () => {
    const asked = host(), discard = vi.fn(), navigate = vi.fn()
    let current = true
    cleanups.push(registerUnsavedDraftGuard({ isUnsafe: () => true, onBlocked: vi.fn(), discardQuestion: () => "나갈까요?", discard }))
    runDraftSafeNavigation(navigate, false, () => current)
    current = false
    asked[0]!.onConfirm()
    expect(discard).not.toHaveBeenCalled(); expect(navigate).not.toHaveBeenCalled()
  })

  it("falls back to the browser's box when no app screen can ask", () => {
    const native = vi.spyOn(window, "confirm").mockReturnValueOnce(false).mockReturnValueOnce(true), confirm = vi.fn()
    askBeforeDiscard("지울까요?", confirm)
    expect(confirm).not.toHaveBeenCalled()
    askBeforeDiscard("지울까요?", confirm)
    expect(confirm).toHaveBeenCalledOnce(); expect(native).toHaveBeenCalledTimes(2)
  })
})
