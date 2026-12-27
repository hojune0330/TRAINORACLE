import { beforeEach, expect, it, vi } from "vitest"
import { accountJournalRecordSchema } from "../account/account-journal-record-schema"
import type { PostSessionEntry } from "../journal-schema"
import { checkDeviceRows, corosEntry, saveCorosRows, saveDeviceRows } from "./coros-journal"

const state = vi.hoisted(() => ({
  saved: [] as PostSessionEntry[], deleted: false, pending: false, confirmed: true, cached: true, writes: 0, generation: 1,
  connected: true, consentReadable: true, distinctIds: false, status: "NONE", outageAfterWrite: false,
}))
vi.mock("../account/local-journal-ownership", () => ({
  activeLocalAccount: () => "A", localJournalScopeGeneration: () => state.generation,
}))
vi.mock("../account/storage-consent-revision", () => ({ currentStorageConsentRevision: () => 4 }))
vi.mock("../account/account-journal-api", () => ({ accountJournalConfigured: () => true }))
vi.mock("../account/storage-consent", () => ({ loadAccountStorageConsent: async () => ({
  ok: state.consentReadable, consent: { revision: 4, operationsReady: true, healthStorage: true, journalTextStorage: true },
}) }))
vi.mock("./account-import", () => ({ isAccountImportDeleted: async () => state.deleted }))
vi.mock("../account/account-journal-projection", () => ({
  readAccountJournalProjection: () => state.cached ? state.saved.slice() : [],
  readCurrentConfirmedAccountJournalProjection: () => state.confirmed ? state.saved.slice() : [],
}))
vi.mock("../account/account-journal-record-service", () => ({
  accountJournalDocumentId: async (_owner: string, key: string) => state.distinctIds && key.endsWith(":second")
    ? "fac19201-1f11-5529-a0a1-76254efdcb47" : "f1686a86-4b3e-5621-950f-772285e9b8d1",
  accountJournalImportStatus: async () => state.status,
  accountJournalRecordsEnabled: () => true,
  refreshAccountJournalRecordsForImport: async () => state.connected,
  persistAccountJournalRecord: async (entry: PostSessionEntry, _time: unknown, _purpose: unknown, base: unknown) => {
    expect(base).toEqual({ revision: 0, contentFingerprint: null })
    accountJournalRecordSchema.parse({ version: 2, state: "FINALIZED", kind: "JOURNAL", entry })
    state.writes++
    if (state.outageAfterWrite) state.connected = false
    if (state.pending) return { ok: true, storage: "PENDING" }
    state.saved.push({ ...entry, syncState: "synced" })
    return { ok: true, storage: "ACCOUNT" }
  },
}))
const run = { id: "source-only", sport: "달리기", startedAt: "2026-12-17T01:30:00Z", durationS: 1800, distanceM: 5000 } as const
const save = () => saveCorosRows("A", 4, [run], () => true)
it("tracks only the unresolved row in a mixed submission without returning a provider id", async () => {
  state.distinctIds = true
  state.pending = true
  const batch = [{ ...run, durationS: undefined, distanceM: undefined }, { ...run, id: "second" }]
  const result = await saveCorosRows("A", 4, batch, () => true)
  expect(result).toMatchObject({ pending: 1, reasons: { incomplete: 1 }, awaitingIndexes: [1] })
  expect(JSON.stringify(result)).not.toContain("second")
})

it.each(["HEALTHKIT", "HEALTH_CONNECT"] as const)("confirms one %s summary after reload without leaking its source id", async source => {
  const row = source === "HEALTHKIT" ? run : { ...run, distanceM: undefined }
  const submit = () => saveDeviceRows(source, "A", 4, [row], () => true)
  const first = await submit()
  expect(first?.receipts).toHaveLength(1)
  expect(await submit()).toEqual(first)
  expect(state.writes).toBe(1)
  expect(state.saved[0]).toMatchObject({ durationMin: "30", distanceKm: source === "HEALTHKIT" ? "5" : "",
    fieldProvenance: { durationMin: { derivationRuleId: "import:" + source + ":provider-v1" } } })
  expect(JSON.stringify(state.saved)).not.toContain(run.id)
})
beforeEach(() => {
  state.saved = []
  Object.assign(state, { deleted: false, pending: false, confirmed: true, cached: true, writes: 0, generation: 1,
    connected: true, consentReadable: true, distinctIds: false, status: "NONE", outageAfterWrite: false })
})
it("persists once and reopens the confirmed journal id without exporting the source id", async () => {
  const first = await save()
  expect(first?.receipts).toHaveLength(1)
  expect(await save()).toEqual(first)
  expect(state.writes).toBe(1)
  expect(JSON.stringify(state.saved)).not.toContain(run.id)
  expect(state.saved[0]).toMatchObject({ distanceKm: "5", durationMin: "30", avgPace: "",
    fieldProvenance: { rpe: { provenance: "MISSING" }, distanceKm: { provenance: "DERIVED" } } })
})
it("holds missing times, deleted records and possible file duplicates", async () => {
  expect(corosEntry({ id: "x", sport: "수영" }, "a")).toBeNull()
  state.deleted = true
  expect((await save())?.reasons.deleted).toBe(1)
  state.deleted = false
  state.saved.push({ ...corosEntry(run, "other")!, memo: "keep" })
  expect((await save())?.reasons.similar).toBe(1)
  expect(state.writes).toBe(0)
  expect(state.saved[0]?.memo).toBe("keep")
})
it("rejects changed scope, consent and owner", async () => {
  expect(await saveCorosRows("B", 4, [run], () => true)).toBeNull()
  expect(await saveCorosRows("A", 3, [run], () => true)).toBeNull()
  const task = save()
  state.generation++
  expect(await task).toBeNull()
  expect(state.writes).toBe(0)
})
it("does not report queued or missing remote records as saved", async () => {
  state.pending = true
  expect(await save()).toMatchObject({ receipts: [], pending: 1, reasons: { unconfirmed: 0 } })
  state.pending = false
  state.confirmed = false
  expect(await save()).toMatchObject({ receipts: [], pending: 0, reasons: { unconfirmed: 1, similar: 0 } })
})
it.each(["HEALTHKIT", "HEALTH_CONNECT", "COROS"] as const)("rechecks %s without a second write", async source => {
  const check = () => checkDeviceRows(source, "A", 4, [run, run], () => true)
  expect((await check())?.reasons.unconfirmed).toBe(1)
  expect(state.writes).toBe(0)
  state.confirmed = false
  await saveDeviceRows(source, "A", 4, [run], () => true)
  expect((await check())?.receipts).toHaveLength(0)
  state.confirmed = true
  state.cached = false
  expect((await check())?.receipts).toHaveLength(1)
  expect(await checkDeviceRows(source, "B", 4, [run], () => true)).toBeNull()
  expect(await checkDeviceRows(source, "A", 3, [run], () => true)).toBeNull()
  state.deleted = true
  expect(await check()).toMatchObject({ receipts: [], reasons: { deleted: 1 } })
  expect(state.writes).toBe(1)
})
it("allows a deliberate retry only before a write, never after an uncertain acknowledgement", async () => {
  state.consentReadable = false
  expect(await save()).toMatchObject({ notStarted: true, receipts: [] })
  state.consentReadable = true
  state.connected = false
  expect(await save()).toMatchObject({ notStarted: true, receipts: [] })
  expect(state.writes).toBe(0)
  state.connected = true
  state.outageAfterWrite = true
  const uncertain = await save()
  expect(uncertain).not.toHaveProperty("notStarted")
  expect(uncertain?.reasons.unconfirmed).toBe(1)
  const check = () => checkDeviceRows("COROS", "A", 4, [run], () => true)
  expect(await check()).toBeNull()
  state.connected = true
  expect((await check())?.receipts).toHaveLength(1)
  expect(state.writes).toBe(1)
})
it("reports a pending creation without resending or changing its original draft", async () => {
  state.pending = true
  expect((await save())?.pending).toBe(1)
  state.status = "PENDING"
  expect(await save()).toMatchObject({ pending: 1, reasons: { failed: 0 }, receipts: [] })
  state.status = "CONFLICT"
  expect((await save())?.reasons.conflict).toBe(1)
  state.status = "UNAVAILABLE"
  expect((await save())?.reasons.unconfirmed).toBe(1)
  expect(state.writes).toBe(1)
})
it.each([
  ["HEALTH_CONNECT", "달리기", undefined],
  ["HEALTH_CONNECT", "근력 운동", undefined],
  ["HEALTHKIT", "달리기", 10000],
  ["COROS", "달리기", 10040],
  ["COROS", "달리기", 10080],
] as const)("reviews similar %s %s %s, then accepts only the chosen different workout", async (source, sport, distanceM) => {
  state.distinctIds = true
  const first = { ...run, durationS: 3600, distanceM: source === "HEALTH_CONNECT" ? undefined : 10000 }
  const second = { ...first, id: "second", startedAt: "2026-12-17T10:30:00Z", sport, distanceM }
  const saveBoth = () => saveDeviceRows(source, "A", 4, [first, second], () => true)
  const result = await saveBoth()
  expect(result).toMatchObject({ reasons: { similar: 1, failed: 0 } })
  const review = result!.reviews![0]!
  expect(review).toMatchObject({ rowId: second.id, matches: [{ durationMin: "60", sport: "달리기" }] })
  expect(state.writes).toBe(1)
  expect(await checkDeviceRows(source, "A", 4, [second], () => true)).not.toHaveProperty("reviews")
  const accepted = await saveDeviceRows(source, "A", 4, [second], () => true, review)
  expect(accepted?.receipts).toHaveLength(1)
  expect((await saveBoth())?.receipts).toHaveLength(2)
  expect(state.writes).toBe(2)
  expect(state.saved).toHaveLength(2)
  expect(JSON.stringify(state.saved)).not.toContain(second.startedAt)
})
it("does not expose notes, reuse a stale review or bypass deletion or a changed account", async () => {
  const privateEntry = { ...corosEntry(run, "other")!, memo: "private-memo", title: "private-title" }
  state.saved.push(privateEntry)
  const review = (await save())!.reviews![0]!
  expect(JSON.stringify(review)).not.toMatch(/private|other|savedAt|startedAt/)
  const confirm = () => saveCorosRows("A", 4, [run], () => true, review)
  await saveCorosRows("A", 4, [run], () => true, { ...review })
  await saveCorosRows("A", 4, [run, { ...run, id: "next" }], () => true, review)
  await saveCorosRows("A", 4, [{ ...run, durationS: 5000 }], () => true, review)
  privateEntry.distanceKm = "5.03"
  await confirm()
  privateEntry.distanceKm = "5"
  state.deleted = true
  await confirm()
  state.deleted = false
  state.generation++
  await confirm()
  expect(state.writes).toBe(0)
  expect(state.saved).toEqual([privateEntry])
})
