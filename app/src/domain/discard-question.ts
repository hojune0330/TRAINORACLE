import { isHandlingBrowserPop, refusedBrowserBack, watchBrowserTraversal } from "../navigation/browserNavigation"
import { localJournalScopeGeneration } from "./account/local-journal-ownership"

export type DiscardQuestion = {
  readonly title: string
  readonly confirmLabel: string
  readonly cancelLabel: string
  readonly onConfirm: () => void
}

let host: ((question: DiscardQuestion) => void) | null = null

/** The shell shows the question in the app's own sheet. */
export function registerDiscardQuestionHost(show: (question: DiscardQuestion) => void): () => void {
  host = show
  watchBrowserTraversal()
  return () => { if (host === show) host = null }
}

/** A refused Back is asked about in the sheet, after its screen has its entry back. */
export function canAskAfterRefusedBack(): boolean { return host !== null && refusedBrowserBack() !== null }

/** Ask once before input is lost. Nothing runs unless the person agrees and still owns the input. */
export function askBeforeDiscard(title: string, onConfirm: () => void, labels: { readonly confirm: string; readonly cancel: string } = { confirm: "나가기", cancel: "계속 쓰기" }): void {
  const scope = localJournalScopeGeneration()
  const confirm = () => { if (scope === localJournalScopeGeneration()) onConfirm() }
  const question = { title, confirmLabel: labels.confirm, cancelLabel: labels.cancel, onConfirm: confirm }
  const back = refusedBrowserBack()
  if (host !== null && back !== null) back.whenRestored(() => { if (scope === localJournalScopeGeneration()) host?.(question) })
  // Without that, a native Back has already moved the history and cannot wait for a sheet.
  else if (host !== null && !isHandlingBrowserPop()) host(question)
  else if (window.confirm(title)) confirm()
}
