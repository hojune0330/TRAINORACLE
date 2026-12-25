import React from "react"
import { registerDiscardQuestionHost, type DiscardQuestion } from "../domain/discard-question"
import { useReaderDialog } from "../hooks/useReaderDialog"
import { continueForwardAfterPop, forgetOwnPop, getBrowserNavigationEpoch } from "../navigation/browserNavigation"
import "../screens/log-entry/journal-form-navigation.css"

/** One sheet for every "leave without saving?" question, in place of the browser's own box. */
export function DiscardQuestionHost() {
  const [question, setQuestion] = React.useState<DiscardQuestion | null>(null)
  React.useEffect(() => registerDiscardQuestionHost(setQuestion), [])
  return question === null ? null : <DiscardQuestionSheet question={question} onClose={() => setQuestion(null)} />
}

function DiscardQuestionSheet({ question, onClose }: { readonly question: DiscardQuestion; readonly onClose: () => void }) {
  const dialog = React.useRef<HTMLDialogElement>(null)
  const title = React.useId()
  const agreed = React.useRef(false)
  const chosen = React.useRef(false)
  const epoch = React.useRef(getBrowserNavigationEpoch())
  const close = useReaderDialog(dialog, () => {
    const leave = agreed.current
    agreed.current = false
    onClose()
    // The sheet's own Back entry must be gone before the next screen opens.
    if (leave) queueMicrotask(() => {
      continueForwardAfterPop()
      forgetOwnPop(epoch.current)
      question.onConfirm()
    })
  })
  const choose = (leave: boolean) => {
    if (chosen.current) return
    chosen.current = true
    agreed.current = leave
    close()
  }
  return <dialog ref={dialog} className="journal-exit-dialog" aria-labelledby={title}
    onCancel={event => { event.preventDefault(); choose(false) }}>
    <h2 id={title}>{question.title}</h2>
    <div className="journal-exit-dialog__actions journal-exit-dialog__actions--short">
      <button type="button" className="quick-log__primary" onClick={() => choose(false)}>{question.cancelLabel}</button>
      <button type="button" className="journal-exit-dialog__discard" onClick={() => choose(true)}>{question.confirmLabel}</button>
    </div>
  </dialog>
}
