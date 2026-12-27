import type { CorosRecord } from "../account/coros-mcp-integration"
import { currentStorageConsentRevision } from "../account/storage-consent-revision"
import { loadAccountStorageConsent } from "../account/storage-consent"
import { accountJournalDocumentId, accountJournalRecordsEnabled, persistAccountJournalRecord, refreshAccountJournalRecordsForImport } from "../account/account-journal-record-service"
import { readAccountJournalProjection, readCurrentConfirmedAccountJournalProjection } from "../account/account-journal-projection"
import { activeLocalAccount, localJournalScopeGeneration } from "../account/local-journal-ownership"
import { isAccountImportDeleted } from "./account-import"
import type { PostSessionEntry } from "../journal-schema"

export type CorosReceipt = { id: string; date: string }
const labels = { COROS: "코로스", HEALTHKIT: "Apple 건강", HEALTH_CONNECT: "Health Connect" }
type Source = keyof typeof labels
export type DeviceRow = Omit<CorosRecord, "sport"> & { sport: CorosRecord["sport"] | "트레드밀" | "운동" }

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

export async function saveCorosRows(owner: string, revision: number, rows: readonly CorosRecord[], live: () => boolean) {
  return saveDeviceRows("COROS", owner, revision, rows, live)
}

export function checkDeviceRows(source: Source, owner: string, revision: number, rows: readonly DeviceRow[], live: () => boolean) {
  return processRows("check", source, owner, revision, rows, live)
}

export function saveDeviceRows(source: Source, owner: string, revision: number, rows: readonly DeviceRow[], live: () => boolean) {
  return processRows("save", source, owner, revision, rows, live)
}

async function processRows(mode: "save" | "check", source: Source, owner: string, revision: number, rows: readonly DeviceRow[], live: () => boolean) {
  const generation = localJournalScopeGeneration()
  const sameOwner = () => live() && activeLocalAccount() === owner && generation === localJournalScopeGeneration()
    && accountJournalRecordsEnabled()
  if (!sameOwner() || !rows.length || rows.length > 20 || revision <= 0) return null
  const consent = await loadAccountStorageConsent(owner)
  const current = () => sameOwner() && currentStorageConsentRevision(owner) === revision
  if (!consent.ok || !consent.consent.operationsReady || !consent.consent.healthStorage
    || !consent.consent.journalTextStorage || consent.consent.revision !== revision
    || !current() || !await refreshAccountJournalRecordsForImport() || !current()) return null
  const candidates: Array<CorosReceipt & { queued: boolean }> = []
  const reasons = { incomplete: 0, deleted: 0, similar: 0, conflict: 0, failed: 0, unconfirmed: 0 }
  // A lost acknowledgement can leave a local draft even after the server
  // has confirmed the record. A status check uses only this fresh list.
  const known = mode === "check" ? readCurrentConfirmedAccountJournalProjection() : readAccountJournalProjection()
  const seen = new Set<string>()
  let wrote = false
  for (const row of rows) {
    if (seen.has(row.id)) continue
    seen.add(row.id)
    const id = await accountJournalDocumentId(owner, source.toLowerCase() + ":v1:" + row.id)
    if (!current()) return null
    const entry = corosEntry(row, id, source)
    if (!entry) { reasons.incomplete++; continue }
    if (await isAccountImportDeleted(owner, id)) { reasons.deleted++; continue }
    if (!current()) return null
    const existing = known.find(item => item.id === id)
    if (existing) {
      if (existing.kind === "post-session") candidates.push({ id, date: existing.date, queued: false })
      else reasons.unconfirmed++
      continue
    }
    // Never merge by approximate metrics. Hold possible Garmin/file matches for review.
    if (known.some(item => {
      if (item.kind !== "post-session" || item.date !== entry.date) return false
      const comparable = [[entry.distanceKm, item.distanceKm, 0.05], [entry.durationMin, item.durationMin, 0.5]] as const
      const pairs = comparable.filter(([a,b]) => a && b)
      return pairs.length > 0 && pairs.every(([a,b,margin]) => Math.abs(Number(a)-Number(b)) < margin)
    })) { reasons.similar++; continue }
    if (mode === "check") { reasons.unconfirmed++; continue }
    wrote = true
    const result = await persistAccountJournalRecord(entry, undefined, undefined, { revision: 0, contentFingerprint: null })
    if (!current()) return null
    if (!result.ok) { reasons.failed++; continue }
    if (result.storage === "CONFLICT") { reasons.conflict++; continue }
    known.push(entry)
    candidates.push({ id, date: entry.date, queued: result.storage === "PENDING" })
  }
  if (!current()) return null
  const fresh = !wrote || await refreshAccountJournalRecordsForImport()
  if (!current()) return null
  const synced = mode === "check" ? known : fresh ? readCurrentConfirmedAccountJournalProjection() : []
  const receipts: CorosReceipt[] = []
  let pending = 0
  for (const { id, date, queued } of candidates) {
    if (synced.some(item => item.id === id && item.kind === "post-session" && item.date === date && item.syncState === "synced")) {
      receipts.push({ id, date })
    } else if (queued) pending++
    else reasons.unconfirmed++
  }
  return { receipts, pending, reasons }
}
