import { afterEach, expect, it, vi } from "vitest"
import { createClient, type Session, type SupabaseClient } from "@supabase/supabase-js"
import { createAccountPlanCollectionClient } from "./account-plan-collection-api"
import { emptyAccountPlanDocument, accountPlanEntry } from "./account-plan-document-schema"
import { splitAccountPlanCollection } from "./account-plan-collection-schema"
import { accountPlanPacketFixture } from "./account-plan.test-fixtures"
import { accountPlanCollectionCommit, prepareAccountPlanCollectionTransfer } from "./account-plan-collection-transfer"
import { createConsentCheckedFetch, LOCAL_COLLECTION_SEND_GUARD_HEADER } from "./consent-checked-fetch"
import { pinStorageOperationRevision, rememberStorageConsentRevision } from "./storage-consent-revision"
const OWNER = "11111111-1111-4111-8111-111111111111", OTHER = "22222222-2222-4222-8222-222222222222"
afterEach(() => { vi.restoreAllMocks(); localStorage.clear() })
it("freezes commit source metadata before awaiting authentication", async () => {
  const doc = emptyAccountPlanDocument(), entry = accountPlanEntry(accountPlanPacketFixture(3))
  doc.data.plans.push(entry); doc.data.currentPlanId = entry.planId
  const request = accountPlanCollectionCommit(prepareAccountPlanCollectionTransfer({ ownerId: OWNER,
    operationId: OTHER, expectedRevision: 0, previous: null, next: doc,
    paceRecordGuard: { documentId: OTHER, revision: 3 } })!)
  const deps = dependencies({ kind: "conflict" })
  deps.client.mockImplementation(async () => {
    request.paceRecordGuard!.revision = 99
    return { auth: deps.auth, functions: { invoke: deps.invoke } } as unknown as SupabaseClient
  })
  await createAccountPlanCollectionClient(OWNER, () => true, deps).commit(request)
  expect(deps.invoke).toHaveBeenCalledWith("account-plan-collection", expect.objectContaining({
    body: expect.objectContaining({ action: "commit", request: expect.objectContaining({
      paceRecordGuard: { documentId: OTHER, revision: 3 },
    }) }),
  }))
})
function dependencies(data: unknown, error: unknown = null) {
  const invoke = vi.fn().mockResolvedValue({ data, error })
  const auth = { getSession: vi.fn().mockResolvedValue({ data: { session: { access_token: "synthetic-token-A", user: { id: OWNER } } }, error: null }) }
  return { client: vi.fn().mockResolvedValue({ auth, functions: { invoke } } as unknown as SupabaseClient),
    owner: () => OWNER, invoke, auth }
}
function archiveRequest() {
  const previous = emptyAccountPlanDocument(), entry = accountPlanEntry(accountPlanPacketFixture(3))
  previous.data.plans.push(entry); previous.data.currentPlanId = entry.planId
  const next = structuredClone(previous)
  next.data.currentPlanId = null; next.data.plans[0]!.archivedAt = new Date().toISOString()
  return accountPlanCollectionCommit(prepareAccountPlanCollectionTransfer({ ownerId: OWNER,
    operationId: OTHER, expectedRevision: 1, previous, next, archiveReviewRequired: true })!)
}
function snapshotPart() {
  const doc = emptyAccountPlanDocument()
  doc.data.plans.push(accountPlanEntry(accountPlanPacketFixture(3)))
  return splitAccountPlanCollection(doc).snapshots[0]!
}
it.each(["stage", "commit"] as const)("rejects %s when its review expires at the last await", async action => {
  let fresh = true
  const deps = dependencies(null)
  deps.invoke.mockImplementation(async () => ({
    data: {
      get kind() {
        // The response has arrived. Invalidate between parsing it and resuming the public method.
        queueMicrotask(() => { fresh = false })
        return action === "stage" ? "staged" : "conflict"
      },
    }, error: null,
  }))
  const client = createAccountPlanCollectionClient(OWNER, () => true, deps)
  const result = action === "stage" ? client.stage(OWNER, snapshotPart(), 0, () => fresh)
    : client.commit(archiveRequest(), () => fresh)
  await expect(result).rejects.toMatchObject({ code: "STALE" })
  expect(deps.invoke).toHaveBeenCalledOnce()
})
it("checks the stage review again after acquiring the session", async () => {
  let fresh = true
  const deps = dependencies({ kind: "staged" })
  deps.auth.getSession.mockImplementation(async () => {
    fresh = false
    return { data: { session: { access_token: "synthetic-token-A", user: { id: OWNER } } }, error: null }
  })
  const client = createAccountPlanCollectionClient(OWNER, () => true, deps)
  await expect(client.stage(OWNER, snapshotPart(), 0, () => fresh)).rejects.toMatchObject({ code: "STALE" })
  expect(deps.invoke).not.toHaveBeenCalled()
})
it.each(["client", "session"] as const)("does not send a reviewed archive that expires while awaiting %s", async boundary => {
  const deps = dependencies({ kind: "conflict" })
  let fresh = true, release!: () => void, reached!: () => void
  const held = new Promise<void>(resolve => { release = resolve })
  const started = new Promise<void>(resolve => { reached = resolve })
  if (boundary === "client") deps.client.mockImplementation(async () => {
    reached(); await held; return { auth: deps.auth, functions: { invoke: deps.invoke } } as unknown as SupabaseClient
  })
  else deps.auth.getSession.mockImplementation(async () => {
    reached(); await held
    return { data: { session: { access_token: "synthetic-token-A", user: { id: OWNER } } }, error: null }
  })
  const sending = createAccountPlanCollectionClient(OWNER, () => true, deps).commit(archiveRequest(), () => fresh)
  await started; fresh = false; release()
  await expect(sending).rejects.toMatchObject({ code: "STALE" })
  expect(deps.invoke).not.toHaveBeenCalled()
})
it("rechecks account ownership after a send-review callback changes it synchronously", async () => {
  let owner = OWNER
  const deps = { ...dependencies({ kind: "conflict" }), owner: () => owner }
  await expect(createAccountPlanCollectionClient(OWNER, () => true, deps).commit(archiveRequest(), () => {
    owner = OTHER; return true
  })).rejects.toMatchObject({ code: "STALE" })
  expect(deps.invoke).not.toHaveBeenCalled()
})
it("a throwing send-review callback fails closed before SDK access", async () => {
  const deps = dependencies({ kind: "conflict" })
  await expect(createAccountPlanCollectionClient(OWNER, () => true, deps).commit(archiveRequest(), () => {
    throw new Error("synthetic expired review")
  })).rejects.toMatchObject({ code: "STALE" })
  expect(deps.client).not.toHaveBeenCalled()
  expect(deps.invoke).not.toHaveBeenCalled()
})
it.each([["stage", false], ["stage", true], ["commit", false], ["commit", true]] as const)(
  "releases the %s marker when SDK transport finishes (failed: %s)", async (action, failed) => {
  const body = action === "stage" ? { action, ownerId: OWNER, part: snapshotPart() } : { action, request: archiveRequest() }
  const deps = dependencies({ kind: action === "stage" ? "staged" : "conflict" })
  if (failed) deps.invoke.mockRejectedValueOnce(new Error("synthetic transport failure"))
  const client = createAccountPlanCollectionClient(OWNER, () => true, deps)
  const sending = body.action === "stage" ? client.stage(OWNER, body.part, 1, () => true) : client.commit(body.request, () => true)
  if (failed) await expect(sending).rejects.toMatchObject({ code: "UNAVAILABLE" })
  else if (action === "stage") await expect(sending).resolves.toBeUndefined()
  else await expect(sending).resolves.toEqual({ kind: "conflict" })
  expect(deps.invoke).toHaveBeenCalledOnce()
  const options = deps.invoke.mock.calls[0]![1]
  const nonce = new Headers(options.headers).get(LOCAL_COLLECTION_SEND_GUARD_HEADER)
  expect(nonce).toMatch(/^[0-9a-f-]{36}$/u)
  expect(options.body).toEqual(body)
  expect(JSON.stringify(options.body)).not.toContain("archiveReviewRequired")
  const transport = vi.fn<typeof fetch>()
  const token = `x.${btoa(JSON.stringify({ sub: OWNER }))}.x`
  const response = await createConsentCheckedFetch("https://synthetic.supabase.co", transport)(
    "https://synthetic.supabase.co/functions/v1/account-plan-collection", {
      method: "POST", headers: { Authorization: `Bearer ${token}`, [LOCAL_COLLECTION_SEND_GUARD_HEADER]: nonce! },
      body: JSON.stringify(body),
    })
  expect(response.status).toBe(403)
  expect(transport).not.toHaveBeenCalled()
})
it.each([["stage", "consent"], ["stage", "consent body"], ["commit", "consent"], ["commit", "consent body"]] as const)(
  "actual SDK cannot send a %s that expires during the %s await", async (action, boundary) => {
  const origin = "https://synthetic.supabase.co"
  const token = `x.${btoa(JSON.stringify({ sub: OWNER }))}.x`
  const consent = { userId: OWNER, revision: 1, purposeVersion: "2026-10-05",
    healthStorage: true, journalTextStorage: true, operationsReady: true }
  rememberStorageConsentRevision(OWNER, 1)
  const request = archiveRequest()
  if (action === "commit") expect(pinStorageOperationRevision(OWNER, request.operationId)).toBe(1)
  let fresh = true, release!: () => void, reached!: () => void
  const held = new Promise<void>(resolve => { release = resolve })
  const started = new Promise<void>(resolve => { reached = resolve })
  const transport = vi.fn<typeof fetch>(async (url, options) => {
    expect(new Headers(options?.headers).has("x-trainoracle-local-send-guard")).toBe(false)
    if (String(url).endsWith("/rpc/get_account_storage_consent")) {
      expect(options?.signal).toBeInstanceOf(AbortSignal)
      if (boundary === "consent") { reached(); await held; return new Response(JSON.stringify(consent)) }
      const response = new Response(JSON.stringify(consent))
      vi.spyOn(response, "json").mockImplementation(async () => { reached(); await held; return consent })
      return response
    }
    const body = JSON.parse(String(options?.body))
    return new Response(JSON.stringify(body.action === "readIndex" ? { kind: "missing" } : { kind: "conflict" }),
      { headers: { "Content-Type": "application/json" } })
  })
  const sdk = createClient(origin, "synthetic-anon", {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false, storageKey: `${action}-await-${boundary}` },
    global: { fetch: createConsentCheckedFetch(origin, transport) },
  })
  await sdk.auth.initialize()
  vi.spyOn(sdk.auth, "getSession").mockResolvedValue({ data: { session: { user: { id: OWNER }, access_token: token } as Session }, error: null })
  const api = createAccountPlanCollectionClient(OWNER, () => true, { client: async () => sdk, owner: () => OWNER })
  const sending = action === "stage" ? api.stage(OWNER, snapshotPart(), 1, () => fresh) : api.commit(request, () => fresh)
  await started
  // A distinct read must remain reachable while this guarded request is waiting.
  const unrelated = api.readIndex()
  fresh = false; release()
  await expect(sending).rejects.toMatchObject({ code: "STALE" })
  await expect(unrelated).resolves.toBeNull()
  const collectionCalls = transport.mock.calls.filter(([url]) => String(url).endsWith("/functions/v1/account-plan-collection"))
  expect(collectionCalls).toHaveLength(1)
  expect(JSON.parse(String(collectionCalls[0]?.[1]?.body))).toEqual({ action: "readIndex" })
})
it("reads the compact index without downloading all plan bodies", async () => {
  const index = splitAccountPlanCollection(emptyAccountPlanDocument()).index
  const deps = dependencies({ kind: "index", revision: 1, index })
  expect(await createAccountPlanCollectionClient(OWNER, () => true, deps).readIndex()).toEqual({ revision: 1, index })
  expect(deps.invoke).toHaveBeenCalledExactlyOnceWith("account-plan-collection", {
    body: { action: "readIndex" }, headers: { Authorization: "Bearer synthetic-token-A", "x-trainoracle-storage-revision": "0" }, timeout: 30_000 })
})
it("recovers a temporary read failure once, checking the session again", async () => {
  const deps = dependencies({ kind: "missing" })
  deps.invoke.mockResolvedValueOnce({ error: { context: new Response(null, { status: 503 }) } })
  expect(await createAccountPlanCollectionClient(OWNER, () => true, deps).readIndex()).toBeNull()
  expect(deps.invoke).toHaveBeenCalledTimes(2)
  expect(deps.auth.getSession).toHaveBeenCalledTimes(2)
})
it("cancels a retry after a change of storage consent", async () => {
  const deps = dependencies(null)
  deps.invoke.mockImplementationOnce(() => {
    rememberStorageConsentRevision(OWNER, 7)
    return { error: { name: "FunctionsFetchError" } }
  })
  await expect(createAccountPlanCollectionClient(OWNER, () => true, deps).readIndex()).rejects.toMatchObject({ code: "STALE" })
  expect(deps.invoke).toHaveBeenCalledTimes(1)
})
it.each([401, 403, 409, 429])("does not retry HTTP %i", async status => {
  const deps = dependencies(null, { context: new Response(null, { status }) })
  await expect(createAccountPlanCollectionClient(OWNER, () => true, deps).readIndex()).rejects.toThrow()
  expect(deps.invoke).toHaveBeenCalledTimes(1)
})
it("only explicit missing is empty; outages and wrong success shapes are not", async () => {
  expect(await createAccountPlanCollectionClient(OWNER, () => true, dependencies({ kind: "missing" })).readIndex()).toBeNull()
  for (const deps of [dependencies(null, { context: new Response(null, { status: 503 }) }),
    dependencies({ kind: "staged" }), dependencies({ kind: "index", revision: 0, index: {} })]) {
    await expect(createAccountPlanCollectionClient(OWNER, () => true, deps).readIndex()).rejects.toThrow()
  }
})
it("does not send without the matching account session", async () => {
  const deps = dependencies({ kind: "missing" })
  deps.auth.getSession.mockResolvedValue({ data: { session: { user: { id: OTHER } } }, error: null })
  await expect(createAccountPlanCollectionClient(OWNER, () => true, deps).readIndex()).rejects.toMatchObject({ code: "AUTH_REQUIRED" })
  expect(deps.invoke).not.toHaveBeenCalled()
})
it("drops a response after account scope changes during transport", async () => {
  const deps = dependencies(null)
  let current = true
  deps.invoke.mockImplementation(async () => { current = false; return { data: { kind: "missing" }, error: null } })
  await expect(createAccountPlanCollectionClient(OWNER, () => current, deps).readIndex()).rejects.toMatchObject({ code: "STALE" })
})
it("rejects another owner before any network access", async () => {
  const deps = dependencies(null), client = createAccountPlanCollectionClient(OWNER, () => true, deps)
  await expect(client.receipt(OTHER, OWNER)).rejects.toMatchObject({ code: "STALE" })
  expect(deps.client).not.toHaveBeenCalled()
})
it("rejects valid but unrelated part responses", async () => {
  const document = emptyAccountPlanDocument(); document.data.plans.push(accountPlanEntry(accountPlanPacketFixture(3)))
  const part = splitAccountPlanCollection(document).snapshots[0]!
  const deps = dependencies({ kind: "part", part }), client = createAccountPlanCollectionClient(OWNER, () => true, deps)
  expect(await client.readPart(OWNER, part.kind, part.id)).toEqual(part)
  await expect(client.readPart(OWNER, "PLAN_PROGRESS", part.id)).rejects.toMatchObject({ code: "INVALID" })
})
it("freezes stage content before session acquisition awaits", async () => {
  const document = emptyAccountPlanDocument(); document.data.plans.push(accountPlanEntry(accountPlanPacketFixture(3)))
  const part = splitAccountPlanCollection(document).snapshots[0]!, original = structuredClone(part)
  const deps = dependencies({ kind: "staged" }), client = createAccountPlanCollectionClient(OWNER, () => true, deps)
  const write = client.stage(OWNER, part)
  part.planId = "changed"
  await write
  expect(deps.invoke).toHaveBeenCalledWith("account-plan-collection", {
    body: { action: "stage", ownerId: OWNER, part: original }, headers: { Authorization: "Bearer synthetic-token-A", "x-trainoracle-storage-revision": "0" }, timeout: 30_000 })
})
it("does not treat a missing receipt property as an acknowledged write", async () => {
  const deps = dependencies({ kind: "receipt" })
  // The transfer core also verifies exact receipt fields before accepting a save.
  await expect(createAccountPlanCollectionClient(OWNER, () => true, deps).receipt(OWNER, OWNER)).rejects.toMatchObject({ code: "INVALID" })
})
it.each([400, 405, 413, 415, 422])("HTTP %s rejection is invalid, not an endlessly retryable network outage", async status => {
  const deps = dependencies(null, { context: new Response(null, { status }) })
  await expect(createAccountPlanCollectionClient(OWNER, () => true, deps).readIndex()).rejects.toMatchObject({ code: "INVALID" })
})
it("an immutable-part conflict is a rejection, not an outage", async () => {
  const document = emptyAccountPlanDocument(); document.data.plans.push(accountPlanEntry(accountPlanPacketFixture(3)))
  const part = splitAccountPlanCollection(document).snapshots[0]!
  const deps = dependencies(null, { context: new Response(null, { status: 409 }) })
  await expect(createAccountPlanCollectionClient(OWNER, () => true, deps).stage(OWNER, part)).rejects.toMatchObject({ code: "REJECTED" })
})
it("treats staged-storage quota as a terminal rejection, not a retryable outage", async () => {
  const document = emptyAccountPlanDocument(); document.data.plans.push(accountPlanEntry(accountPlanPacketFixture(3)))
  const part = splitAccountPlanCollection(document).snapshots[0]!
  const deps = dependencies(null, { context: new Response(JSON.stringify({ error: "STAGED_STORAGE_LIMIT_REACHED" }), { status: 507 }) })
  await expect(createAccountPlanCollectionClient(OWNER, () => true, deps).stage(OWNER, part)).rejects.toMatchObject({ code: "REJECTED" })
})

it.each([false, true])("actual SDK keeps the captured stage owner and token when a later session changes (local change: %s)", async localChanged => {
  const document = emptyAccountPlanDocument(); document.data.plans.push(accountPlanEntry(accountPlanPacketFixture(3)))
  const part = splitAccountPlanCollection(document).snapshots[0]!
  let owner = OWNER
  const transport = vi.fn<typeof fetch>(async (url, options) => {
    expect(String(url)).toBe("https://synthetic.invalid/functions/v1/account-plan-collection")
    expect(new Headers(options?.headers).get("Authorization")).toBe("Bearer synthetic-token-A")
    expect(JSON.parse(String(options?.body))).toEqual({ action: "stage", ownerId: OWNER, part })
    return new Response('{"kind":"staged"}', { headers: { "Content-Type": "application/json" } })
  })
  const sdk = createClient("https://synthetic.invalid", "synthetic-anon", {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false, storageKey: `collection-race-${localChanged}` },
    global: { fetch: transport },
  })
  await sdk.auth.initialize()
  const session = (id: string, token: string) => ({ data: { session: { user: { id }, access_token: token } as Session }, error: null })
  const reads = vi.spyOn(sdk.auth, "getSession").mockResolvedValueOnce(session(OWNER, "synthetic-token-A"))
    .mockImplementation(async () => { if (localChanged) owner = OTHER; return session(OTHER, "synthetic-token-B") })
  const write = createAccountPlanCollectionClient(OWNER, () => true, { client: async () => sdk, owner: () => owner }).stage(OWNER, part)
  if (localChanged) await expect(write).rejects.toMatchObject({ code: "STALE" })
  else await expect(write).resolves.toBeUndefined()
  expect(reads).toHaveBeenCalledTimes(2)
  expect(transport).toHaveBeenCalledTimes(1)
})

it("missing access token prevents every collection request before transport", async () => {
  const deps = dependencies({ kind: "missing" })
  deps.auth.getSession.mockResolvedValue({ data: { session: { user: { id: OWNER } } }, error: null })
  await expect(createAccountPlanCollectionClient(OWNER, () => true, deps).readIndex()).rejects.toMatchObject({ code: "AUTH_REQUIRED" })
  expect(deps.invoke).not.toHaveBeenCalled()
})

it("cancelled history before authentication completes cannot start a request", async () => {
  const deps = dependencies({ kind: "missing" }), controller = new AbortController()
  deps.client.mockImplementation(async () => { controller.abort(); return { auth: deps.auth, functions: { invoke: deps.invoke } } as unknown as SupabaseClient })
  await expect(createAccountPlanCollectionClient(OWNER, () => true, deps).readPart(OWNER, "PLAN_SNAPSHOT", `sha256:${"a".repeat(64)}`, controller.signal))
    .rejects.toMatchObject({ code: "STALE" })
  expect(deps.invoke).not.toHaveBeenCalled()
})
