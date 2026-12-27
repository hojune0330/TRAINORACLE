import { beforeEach, expect, it, vi } from "vitest"
import { accountJournalRecordSchema } from "../account/account-journal-record-schema"
import type { PostSessionEntry } from "../journal-schema"
import { corosEntry, saveCorosRows, saveDeviceRows } from "./coros-journal"

const state = vi.hoisted(() => ({
  saved: [] as PostSessionEntry[], deleted: false, pending: false, confirmed: true, writes: 0, generation: 1,
}))
vi.mock("../account/local-journal-ownership", () => ({
  activeLocalAccount: () => "A", localJournalScopeGeneration: () => state.generation,
}))
vi.mock("../account/storage-consent-revision", () => ({ currentStorageConsentRevision: () => 4 }))
vi.mock("../account/storage-consent", () => ({ loadAccountStorageConsent: async () => ({
  ok: true, consent: { revision: 4, operationsReady: true, healthStorage: true, journalTextStorage: true },
}) }))
vi.mock("./account-import", () => ({ isAccountImportDeleted: async () => state.deleted }))
vi.mock("../account/account-journal-projection", () => ({
  readAccountJournalProjection: () => state.saved.slice(),
  readCurrentConfirmedAccountJournalProjection: () => state.confirmed ? state.saved.slice() : [],
}))
vi.mock("../account/account-journal-record-service", () => ({
  accountJournalDocumentId: async () => "f1686a86-4b3e-5621-950f-772285e9b8d1",
  accountJournalRecordsEnabled: () => true,
  refreshAccountJournalRecordsForImport: async () => true,
  persistAccountJournalRecord: async (entry: PostSessionEntry, _time: unknown, _purpose: unknown, base: unknown) => {
    expect(base).toEqual({ revision: 0, contentFingerprint: null })
    accountJournalRecordSchema.parse({ version: 2, state: "FINALIZED", kind: "JOURNAL", entry })
    state.writes++
    if (state.pending) return { ok: true, storage: "PENDING" }
    state.saved.push({ ...entry, syncState: "synced" })
    return { ok: true, storage: "ACCOUNT" }
  },
}))
const run = { id: "source-only", sport: "달리기", startedAt: "2026-12-17T01:30:00Z", durationS: 1800, distanceM: 5000 } as const
const save = () => saveCorosRows("A", 4, [run], () => true)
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
  Object.assign(state, { deleted: false, pending: false, confirmed: true, writes: 0, generation: 1 })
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
  expect((await save())?.held).toBe(1)
  state.deleted = false
  state.saved.push({ ...corosEntry(run, "other")!, memo: "keep" })
  expect((await save())?.held).toBe(1)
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
  expect(await save()).toEqual({ receipts: [], pending: 1, held: 0 })
  state.pending = false
  state.confirmed = false
  expect(await save()).toEqual({ receipts: [], pending: 0, held: 1 })
})
