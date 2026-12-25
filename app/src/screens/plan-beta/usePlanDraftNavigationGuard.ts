import { useEffect, useLayoutEffect, useRef } from "react"
import { localAccountScopeSnapshot } from "../../domain/account/local-account-scope"
import { registerUnsavedDraftGuard } from "../../domain/unsaved-draft-navigation"

export function usePlanDraftNavigationGuard(hasDraft: boolean,
  discardMessage = "계획을 저장하지 않고 나갈까요?", saving = false) {
  const owner = useRef(localAccountScopeSnapshot())
  const dirty = useRef(hasDraft)
  const options = useRef({ discardMessage, saving })
  useLayoutEffect(() => { dirty.current = hasDraft || saving; options.current = { discardMessage, saving } }, [hasDraft, discardMessage, saving])
  useEffect(() => {
    const unsafe = () => dirty.current && owner.current === localAccountScopeSnapshot()
    const unregister = registerUnsavedDraftGuard({
      isUnsafe: unsafe,
      canPreserveMountedDraft: () => !options.current.saving,
      onBlocked: () => {},
      discardQuestion: () => options.current.saving ? null : options.current.discardMessage,
      discard: () => { dirty.current = false },
    })
    const beforeUnload = (event: BeforeUnloadEvent) => {
      if (unsafe()) { event.preventDefault(); event.returnValue = "" }
    }
    window.addEventListener("beforeunload", beforeUnload)
    return () => { unregister(); window.removeEventListener("beforeunload", beforeUnload) }
  }, [])
}
