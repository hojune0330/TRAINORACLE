import type { CorosRecord } from "../account/coros-mcp-integration"
import { currentStorageConsentRevision } from "../account/storage-consent-revision"
import { loadAccountStorageConsent } from "../account/storage-consent"
import { accountJournalConfigured } from "../account/account-journal-api"
import { accountJournalDocumentId, accountJournalImportStatus, accountJournalRecordsEnabled, persistAccountJournalRecord, refreshAccountJournalRecordsForImport } from "../account/account-journal-record-service"
import { accountDeletionBoundaryState } from "../account/account-deletion-boundary"
import { isStorageTransmissionHeld } from "../account/storage-transmission-hold"
import { readAccountJournalProjection, readCurrentConfirmedAccountJournalProjection } from "../account/account-journal-projection"
import { activeLocalAccount, localJournalScopeGeneration } from "../account/local-journal-ownership"
import { isAccountImportDeleted } from "./account-import"
import type { PostSessionEntry } from "../journal-schema"

export type CorosReceipt = { id: string; date: string }
const labels = { COROS: "코로스", HEALTHKIT: "Apple 건강", HEALTH_CONNECT: "Health Connect" }
type Source = keyof typeof labels
export type DeviceRow = Omit<CorosRecord, "sport"> & { sport: CorosRecord["sport"] | "트레드밀" | "운동" }
export type DeviceSimilarity = {
  readonly rowId: string
  readonly matches: readonly { date: string; durationMin: string; distanceKm: string; sport?: DeviceRow["sport"] }[]
}
type ImportResult = {
  receipts: CorosReceipt[]
  pending: number
  reasons: { incomplete: number; deleted: number; similar: number; conflict: number; failed: number; unconfirmed: number }
  notStarted?: true
  reviews?: readonly DeviceSimilarity[]
  awaitingIndexes?: readonly number[]
}

// Keep the confirmation in this tab only. Never put a journal id, title or note in the comparison UI.
const reviewed = new WeakMap<DeviceSimilarity, string>()
const sports: readonly DeviceRow["sport"][] = ["달리기", "트레일 러닝", "실내 달리기", "트랙 달리기", "자전거", "걷기", "수영", "근력 운동", "하이킹", "트레드밀", "운동"]

function comparableRow(item: PostSessionEntry) {
  const sport = sports.find(s => Object.values(labels).some(label => item.title === label + " " + s))
  return { date: item.date, distanceKm: item.distanceKm, durationMin: item.durationMin, ...(sport && { sport }) }
}

function similar(entry: PostSessionEntry, item: PostSessionEntry): boolean {
  if (entry.date !== item.date) return false
  const timed = !!entry.durationMin && !!item.durationMin
  const measured = !!entry.distanceKm && !!item.distanceKm
  if (timed && !(Math.abs(Number(entry.durationMin) - Number(item.durationMin)) < 0.5)) return false
  if (!measured) return timed
  const diff = Math.abs(Number(entry.distanceKm) - Number(item.distanceKm))
  // Use the file import's 200 m review window only with corroborating durations.
  return timed ? diff <= 0.2 : diff < 0.05
}

export function corosEntry(row: DeviceRow, id: string, source: Source = "COROS"): PostSessionEntry | null {
  const metric = (value: string) => value
    ? { provenance: "DERIVED" as const, derivedFrom: ["import:provider-activity"], derivationRuleId: "import:" + source + ":provider-v1" }
    : { provenance: "MISSING" as const }
  if (!row.startedAt || !Number.isFinite(Date.parse(row.startedAt))) return null
  const start = new Date(row.startedAt)
  const date = [start.getFullYear(), String(start.getMonth()+1).padStart(2,"0"), String(start.getDate()).padStart(2,"0")].join("-")
  const distanceKm = row.distanceM && row.distanceM > 0 ? String(row.distanceM / 1000) : ""
  const durationMin = row.durationS && row.durationS > 0 ? String(Number((row.durationS / 60).toFixed(2))) : ""
  if (!distanceKm && !durationMin) return null
  return { id, date, kind: "post-session", title: labels[source] + " " + row.sport, system: "",
    savedAt: new Date().toISOString(), syncState: "local", distanceKm, durationMin, avgPace: "", rpe: 0, memo: "",
    fieldProvenance: { system: metric(""), distanceKm: metric(distanceKm), durationMin: metric(durationMin),
      avgPace: metric(""), rpe: metric("") } }
}

export async function saveCorosRows(owner: string, revision: number, rows: readonly CorosRecord[], live: () => boolean, review?: DeviceSimilarity) {
  return saveDeviceRows("COROS", owner, revision, rows, live, review)
}

export function checkDeviceRows(source: Source, owner: string, revision: number, rows: readonly DeviceRow[], live: () => boolean) {
  return processRows("check", source, owner, revision, rows, live)
}

export function saveDeviceRows(source: Source, owner: string, revision: number, rows: readonly DeviceRow[], live: () => boolean, review?: DeviceSimilarity) {
  return processRows("save", source, owner, revision, rows, live, review)
}

async function processRows(mode: "save" | "check", source: Source, owner: string, revision: number,
  rows: readonly DeviceRow[], live: () => boolean, review?: DeviceSimilarity): Promise<ImportResult | null> {
  const generation = localJournalScopeGeneration()
  // A failed consent read pauses journal traffic. Only the consent read may retry while paused.
  const canCheckConsent = () => live() && activeLocalAccount() === owner && generation === localJournalScopeGeneration()
    && accountJournalConfigured() && !isStorageTransmissionHeld(owner) && accountDeletionBoundaryState(owner) === "OPEN"
    && currentStorageConsentRevision(owner) === revision
  const current = () => canCheckConsent() && accountJournalRecordsEnabled()
  if (!canCheckConsent() || !rows.length || rows.length > 20 || revision <= 0) return null
  if (review && (rows.length !== 1 || rows[0]?.id !== review.rowId || !reviewed.has(review))) return null
  const reasons = { incomplete: 0, deleted: 0, similar: 0, conflict: 0, failed: 0, unconfirmed: 0 }
  const beforeWrite = (): ImportResult | null => mode === "save" && canCheckConsent()
    ? { notStarted: true, receipts: [], pending: 0, reasons } : null
  // Only failures before the first write may put the save action back on screen.
  try {
    const consent = await loadAccountStorageConsent(owner)
    if (!consent.ok) return beforeWrite()
    if (!consent.consent.operationsReady || !consent.consent.healthStorage
      || !consent.consent.journalTextStorage || consent.consent.revision !== revision || !current()) return null
    if (!await refreshAccountJournalRecordsForImport()) return beforeWrite()
    if (!current()) return null
  } catch { return beforeWrite() }
  const candidates: Array<CorosReceipt & { queued: boolean; index: number }> = []
  const awaitingIndexes: number[] = []
  const unconfirmed = (index: number) => {
    awaitingIndexes.push(index)
    reasons.unconfirmed++
  }
  const reviews: DeviceSimilarity[] = []
  // A lost acknowledgement can leave a local draft even after the server
  // has confirmed the record. A status check uses only this fresh list.
  const confirmed = readCurrentConfirmedAccountJournalProjection()
  const known = mode === "check" ? confirmed : [...new Map([...readAccountJournalProjection(), ...confirmed]
    .map(item => [item.id, item])).values()]
  // Read the whole batch before persisting any row: an unreadable queue must
  // leave a retryable selection, not a half-submitted batch with no receipt.
  const seen = new Set<string>()
  const ready: { index: number; row: DeviceRow; entry: PostSessionEntry }[] = []
  try {
    for (const [index, row] of rows.entries()) {
      if (seen.has(row.id)) continue
      seen.add(row.id)
      const id = await accountJournalDocumentId(owner, source.toLowerCase() + ":v1:" + row.id)
      if (!current()) return null
      const entry = corosEntry(row, id, source)
      if (!entry) { reasons.incomplete++; continue }
      const deleted = await isAccountImportDeleted(owner, id)
      if (!current()) return null
      if (deleted) { reasons.deleted++; continue }
      const existing = known.find(item => item.id === id)
      if (existing) {
        if (existing.kind === "post-session" && existing.date === entry.date) candidates.push({ id, date: existing.date, queued: false, index })
        else unconfirmed(index)
        continue
      }
      const status = await accountJournalImportStatus(owner, entry)
      if (!current()) return null
      if (status === "PENDING") { candidates.push({ id, date: entry.date, queued: true, index }); continue }
      if (status === "CONFLICT") { reasons.conflict++; continue }
      if (mode === "check") { unconfirmed(index); continue }
      if (status !== "NONE") { reasons.unconfirmed++; return beforeWrite() }
      ready.push({ index, row, entry })
    }
  } catch { return beforeWrite() }
  let wrote = false
  for (const { index, row, entry } of ready) {
    if (!current()) return null
    const id = entry.id
    const matches = known.filter((item): item is PostSessionEntry => item.kind === "post-session" && similar(entry, item))
    if (matches.length) {
      const proof = JSON.stringify([owner, revision, generation, source, id, row.sport, row.startedAt, row.durationS, row.distanceM,
        matches.map(item => JSON.stringify([item.id, item.savedAt, comparableRow(item)])).sort()])
      if (!review || reviewed.get(review) !== proof) {
        const suggestion = { rowId: row.id, matches: matches.map(comparableRow) }
        reviewed.set(suggestion, proof)
        reviews.push(suggestion)
        reasons.similar++
        continue
      }
      reviewed.delete(review)
    } else if (review) {
      reasons.conflict++
      continue
    }
    wrote = true
    const result = await persistAccountJournalRecord(entry, undefined, undefined, { revision: 0, contentFingerprint: null })
    if (!current()) return null
    if (!result.ok) { reasons.failed++; continue }
    if (result.storage === "CONFLICT") { reasons.conflict++; continue }
    known.push(entry)
    candidates.push({ id, date: entry.date, queued: result.storage === "PENDING", index })
  }
  if (!current()) return null
  const fresh = !wrote || await refreshAccountJournalRecordsForImport()
  if (!current()) return null
  const synced = mode === "check" ? known : fresh ? readCurrentConfirmedAccountJournalProjection() : []
  const receipts: CorosReceipt[] = []
  let pending = 0
  for (const { id, date, queued, index } of candidates) {
    if (synced.some(item => item.id === id && item.kind === "post-session" && item.date === date && item.syncState === "synced")) {
      receipts.push({ id, date })
    } else if (queued) {
      pending++
      awaitingIndexes.push(index)
    } else unconfirmed(index)
  }
  return { receipts, pending, reasons, ...(reviews.length ? { reviews } : {}),
    ...(awaitingIndexes.length ? { awaitingIndexes } : {}) }
}
