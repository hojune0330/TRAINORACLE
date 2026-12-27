// IndexedDB may finish committing before our complete/abort listener runs.
// A disposed scope must still cancel all other transactions in the buffer.
export function abortPendingTransaction(tx: IDBTransaction) {
  try { tx.abort() }
  catch (error) {
    if (!(error instanceof DOMException && error.name === "InvalidStateError")) throw error
  }
}
