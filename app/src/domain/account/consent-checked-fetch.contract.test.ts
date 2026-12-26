import { beforeEach, describe, expect, it, vi } from "vitest"
import { createConsentCheckedFetch, LOCAL_COLLECTION_SEND_GUARD_HEADER, registerCollectionSendGuard } from "./consent-checked-fetch"
import { holdStorageTransmission, releaseStorageTransmissionHold } from "./storage-transmission-hold"
import { pinStorageOperationRevision, rememberStorageConsentRevision } from "./storage-consent-revision"
import { createClient } from "@supabase/supabase-js"
import { requestAccountDocument } from "./account-journal-api"
import { accountRunningProfileDocumentSchema } from "./account-running-profile-schema"
import { accountOracleCompatibleDocumentSchema, emptyOracleV2Document, type AccountOracleCompatibleDocument } from "./account-oracle-v2-schema"
const A="a1111111-1111-4111-8111-111111111111"
const B="b2222222-2222-4222-8222-222222222222"
const origin="https://synthetic.supabase.co"
const authorization=`Bearer x.${btoa(JSON.stringify({sub:A,session_id:B})).replace(/\+/gu,"-").replace(/\//gu,"_").replace(/=+$/u,"")}.x`
const receipt={userId:A,revision:1,purposeVersion:"2026-10-05",healthStorage:true,journalTextStorage:true,operationsReady:true}
const init={method:"POST",headers:{Authorization:authorization,apikey:"synthetic-public"},body:'{"private":"synthetic-health"}'}
beforeEach(()=>{localStorage.clear();rememberStorageConsentRevision(A,1)})

describe("OAuth return metadata", () => {
  const digest = "a".repeat(64)
  const request = (body: unknown) => ({ ...init, headers: { ...init.headers, "Content-Type": "application/json" }, body: JSON.stringify(body) })
  it("allows only the original participant identifiers to reach the server", async () => {
    const transport = vi.fn<typeof fetch>().mockResolvedValue(new Response("null"))
    const guarded = createConsentCheckedFetch(origin, transport)
    const path = origin + "/rest/v1/rpc/read_wearable_oauth_return"
    const params = { p_digest: digest, p_provider: "garmin" }
    await guarded(path, request(params))
    expect(transport).toHaveBeenCalledTimes(1)
    expect(transport.mock.calls[0]?.[1]?.redirect).toBe("error")
    transport.mockClear()
    for (const body of [{ ...params, code: "private" }, { ...params, p_digest: "invalid" }, { ...params, p_provider: "other" }]) {
      expect((await guarded(path, request(body))).status).toBe(403)
    }
    expect((await guarded(path + "?extra=value", request(params))).status).toBe(403)
    expect((await guarded(path, { ...request(params), headers: { "Content-Type": "application/json" } })).status).toBe(403)
    expect(transport).not.toHaveBeenCalled()
  })
})

describe("own-account settings metadata transport", () => {
  const methods = { expected_user_id_input: A, expected_session_id_input: B }
  const legal = { ...methods, privacy_policy_version_input: "2026-11-04", terms_of_service_version_input: "2026-11-04" }
  const request = (body: unknown): RequestInit => ({ ...init, headers: { ...init.headers, "Content-Type": "application/json" }, body: JSON.stringify(body) })
  it.each([["get_account_auth_methods", methods], ["reaccept_account_terms", legal]] as const)(
    "lets the actual SDK reach %s without health consent, retaining server rejection", async (rpc, body) => {
      holdStorageTransmission(A)
      const transport = vi.fn<typeof fetch>().mockResolvedValue(new Response(JSON.stringify({ message: "ACCOUNT_SETTINGS_UNAVAILABLE" }), { status: 403 }))
      const sdk = createClient(origin, "synthetic-public", { global: { fetch: createConsentCheckedFetch(origin, transport), headers: { Authorization: authorization } },
        auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false, storageKey: `settings-${rpc}` } })
      try {
        await sdk.auth.initialize()
        const result = await sdk.rpc(rpc, body)
        expect(result.error?.message).toBe("ACCOUNT_SETTINGS_UNAVAILABLE")
        expect(transport).toHaveBeenCalledTimes(1)
        expect(String(transport.mock.calls[0]?.[0])).toBe(`${origin}/rest/v1/rpc/${rpc}`)
        expect(JSON.parse(String(transport.mock.calls[0]?.[1]?.body))).toEqual(body)
      } finally { releaseStorageTransmissionHold(A) }
    })
  it.each([
    { rpc: "get_account_auth_methods", body: { ...methods, health: "private" } },
    { rpc: "reaccept_account_terms", body: { ...legal, journal: "private" } },
    { rpc: "get_account_auth_methods", body: { ...methods, expected_user_id_input: B } },
    { rpc: "reaccept_account_terms", body: { ...legal, expected_session_id_input: A } },
    { rpc: "reaccept_account_terms", body: { ...legal, privacy_policy_version_input: "x".repeat(65) } },
    { rpc: "reaccept_account_terms", body: { ...legal, terms_of_service_version_input: { health: "private" } } },
    { rpc: "reaccept_account_terms", body: methods },
  ])("rejects an invalid metadata shape before any transport: $rpc $body", async ({ rpc, body }) => {
    const transport = vi.fn<typeof fetch>().mockResolvedValue(new Response(JSON.stringify(receipt)))
    expect((await createConsentCheckedFetch(origin, transport)(`${origin}/rest/v1/rpc/${rpc}`, request(body))).status).toBe(403)
    expect(transport).not.toHaveBeenCalled()
  })
  it.each(["GET", "PATCH"])("rejects %s metadata requests", async method => {
    const transport = vi.fn<typeof fetch>()
    expect((await createConsentCheckedFetch(origin, transport)(`${origin}/rest/v1/rpc/get_account_auth_methods`, { ...request(methods), method })).status).toBe(403)
    expect(transport).not.toHaveBeenCalled()
  })
  it("does not exempt query overrides, raw Request streams or missing bearer sessions", async () => {
    const transport = vi.fn<typeof fetch>(), wrapped = createConsentCheckedFetch(origin, transport)
    const path = `${origin}/rest/v1/rpc/get_account_auth_methods`
    expect((await wrapped(path + "?health=private", request(methods))).status).toBe(403)
    expect((await wrapped(new Request(path, request(methods)))).status).toBe(403)
    expect((await wrapped(path, { ...request(methods), headers: { "Content-Type": "application/json" } })).status).toBe(403)
    expect(transport).not.toHaveBeenCalled()
  })
})
describe("request-local send purposes", () => {
  const collection = origin + "/functions/v1/account-plan-collection"
  const writes = {
    stage: { path: collection, body: JSON.stringify({ action: "stage", ownerId: A, part: { synthetic: true } }) },
    commit: { path: collection, body: JSON.stringify({ action: "commit", request: { synthetic: true } }) },
    "goal-index": { path: origin + "/functions/v1/account-journal",
      body: JSON.stringify({ action: "save", document: { kind: "GOAL_PROGRAM_INDEX" } }) },
  }
  const purposes = ["stage", "commit", "goal-index"] as const
  it.each(purposes.flatMap(purpose => purposes.map(target => ({ purpose, target }))))(
    "binds a $purpose marker to its own write when sent to $target", async ({ purpose, target }) => {
      const review = vi.fn(() => true)
      const registration = purpose === "goal-index" ? registerCollectionSendGuard(review) : registerCollectionSendGuard(review, purpose)
      const transport = vi.fn<typeof fetch>().mockResolvedValueOnce(Response.json(receipt)).mockResolvedValueOnce(Response.json({}))
      const { path, body } = writes[target]
      try {
        const response = await createConsentCheckedFetch(origin, transport)(path, {
          ...init, body, headers: { ...init.headers, [LOCAL_COLLECTION_SEND_GUARD_HEADER]: registration.nonce },
        })
        if (target !== purpose) {
          expect(response.status).toBe(403)
          expect(review).not.toHaveBeenCalled()
          expect(transport).not.toHaveBeenCalled()
          return
        }
        expect(response.status).toBe(200)
        expect(review).toHaveBeenCalled()
        expect(transport).toHaveBeenCalledTimes(2)
        expect(transport.mock.calls[1]?.[0]).toBe(path)
        expect(transport.mock.calls[1]?.[1]?.body).toBe(body)
        for (const [, options] of transport.mock.calls) {
          expect(new Headers(options?.headers).has(LOCAL_COLLECTION_SEND_GUARD_HEADER)).toBe(false)
        }
      } finally { registration.release() }
    })
})

describe("request-local collection send review", () => {
  const commitPath = origin + "/functions/v1/account-plan-collection"
  const guardedInit = (nonce: string): RequestInit => ({ ...init,
    headers: { ...init.headers, [LOCAL_COLLECTION_SEND_GUARD_HEADER]: nonce },
    body: JSON.stringify({ action: "commit", request: { synthetic: true } }),
  })
  it.each([
    { path: "https://elsewhere.invalid/functions/v1/account-plan-collection", method: "POST", body: '{"action":"commit"}' },
    { path: origin + "/auth/v1/token", method: "POST", body: '{"action":"commit"}' },
    { path: origin + "/rest/v1/rpc/get_account_storage_consent", method: "POST", body: '{"action":"commit"}' },
    { path: origin + "/functions/v1/account-journal", method: "POST", body: '{"action":"commit"}' },
    { path: commitPath, method: "GET", body: '{"action":"commit"}' },
    { path: commitPath, method: "POST", body: '{"action":"readIndex"}' },
    { path: commitPath, method: "POST", body: "invalid-json" },
  ])("does not forward an internal guard outside the permitted commit: %j", async value => {
    const registration = registerCollectionSendGuard(() => true, "commit"), transport = vi.fn<typeof fetch>()
    try {
      const request = { ...guardedInit(registration.nonce), method: value.method, body: value.body }
      expect((await createConsentCheckedFetch(origin, transport)(value.path, request)).status).toBe(403)
      expect(transport).not.toHaveBeenCalled()
    } finally { registration.release() }
  })
  it("a released or throwing review cannot start a consent request", async () => {
    for (const throwing of [false, true]) {
      const registration = registerCollectionSendGuard(() => { if (throwing) throw new Error("expired"); return true }, "commit")
      const transport = vi.fn<typeof fetch>()
      try {
        if (!throwing) registration.release()
        expect((await createConsentCheckedFetch(origin, transport)(commitPath, guardedInit(registration.nonce))).status).toBe(403)
        expect(transport).not.toHaveBeenCalled()
      } finally { registration.release() }
    }
  })
  it("a release during consent prevents a late transport even if the captured callback remains true", async () => {
    const registration = registerCollectionSendGuard(() => true, "commit")
    let release!: (value: Response) => void
    const held = new Promise<Response>(resolve => { release = resolve })
    const transport = vi.fn<typeof fetch>().mockReturnValueOnce(held)
    try {
      const sending = createConsentCheckedFetch(origin, transport)(commitPath, guardedInit(registration.nonce))
      expect(transport).toHaveBeenCalledTimes(1)
      registration.release(); release(new Response(JSON.stringify(receipt)))
      expect((await sending).status).toBe(403)
      expect(transport).toHaveBeenCalledTimes(1)
      expect(new Headers(transport.mock.calls[0]?.[1]?.headers).has(LOCAL_COLLECTION_SEND_GUARD_HEADER)).toBe(false)
    } finally { registration.release() }
  })
  it.each(["stage", "commit"] as const)("the actual SDK timeout signal replacement retains the %s review", async action => {
    const original = new AbortController()
    let fresh = true, release!: (value: Response) => void, reached!: () => void
    const registration = registerCollectionSendGuard(() => fresh, action)
    const held = new Promise<Response>(resolve => { release = resolve })
    const started = new Promise<void>(resolve => { reached = resolve })
    const transport = vi.fn<typeof fetch>().mockImplementation(async (_url, options) => {
      expect(options?.signal).toBeInstanceOf(AbortSignal)
      expect(options?.signal).not.toBe(original.signal)
      expect(new Headers(options?.headers).has(LOCAL_COLLECTION_SEND_GUARD_HEADER)).toBe(false)
      reached(); return held
    })
    const sdk = createClient(origin, "synthetic-public", {
      global: { fetch: createConsentCheckedFetch(origin, transport) },
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false, storageKey: `wrapped-collection-review-${action}` },
    })
    try {
      await sdk.auth.initialize()
      const sending = sdk.functions.invoke("account-plan-collection", {
        body: action === "stage" ? { action, ownerId: A, part: { synthetic: true } } : { action, request: { synthetic: true } },
        headers: { Authorization: authorization, "x-trainoracle-storage-revision": "1",
          [LOCAL_COLLECTION_SEND_GUARD_HEADER]: registration.nonce },
        signal: original.signal, timeout: 30_000,
      })
      await started; fresh = false; release(new Response(JSON.stringify(receipt)))
      const result = await sending
      expect(result.error?.context).toBeInstanceOf(Response)
      expect((result.error?.context as Response).status).toBe(403)
      expect(transport).toHaveBeenCalledTimes(1)
    } finally { registration.release() }
  })
  it("strips the marker from a Request override and preserves the exact commit body", async () => {
    const registration = registerCollectionSendGuard(() => true, "commit")
    const request = guardedInit(registration.nonce)
    const transport = vi.fn<typeof fetch>().mockResolvedValueOnce(new Response(JSON.stringify(receipt)))
      .mockImplementationOnce(async (input, options) => {
        const outgoing = new Request(input, options)
        expect(outgoing.headers.has(LOCAL_COLLECTION_SEND_GUARD_HEADER)).toBe(false)
        expect(await outgoing.text()).toBe(request.body)
        return new Response("{}")
      })
    try {
      expect((await createConsentCheckedFetch(origin, transport)(new Request(commitPath, request), request)).status).toBe(200)
      expect(transport).toHaveBeenCalledTimes(2)
    } finally { registration.release() }
  })
  it("bounds concurrent registrations and reclaims released capacity", () => {
    const registrations: ReturnType<typeof registerCollectionSendGuard>[] = []
    try {
      for (let i = 0; i < 128; i++) registrations.push(registerCollectionSendGuard(() => true))
      expect(() => registerCollectionSendGuard(() => true)).toThrow("LOCAL_SEND_GUARD_LIMIT")
      registrations.pop()!.release()
      registrations.push(registerCollectionSendGuard(() => true))
    } finally { registrations.forEach(registration => registration.release()) }
  })
})

describe("request-local goal index send review", () => {
  const journalPath = origin + "/functions/v1/account-journal"
  const indexBody = JSON.stringify({ action: "save", document: { kind: "GOAL_PROGRAM_INDEX", data: { synthetic: true } } })
  const guardedInit = (nonce: string): RequestInit => ({ ...init,
    headers: { ...init.headers, [LOCAL_COLLECTION_SEND_GUARD_HEADER]: nonce }, body: indexBody,
  })
  it.each([
    { path: "https://elsewhere.invalid/functions/v1/account-journal", method: "POST", body: indexBody },
    { path: journalPath, method: "GET", body: indexBody },
    { path: journalPath, method: "POST", body: '{"action":"read","document":{"kind":"GOAL_PROGRAM_INDEX"}}' },
    { path: journalPath, method: "POST", body: '{"action":"save","document":{"kind":"GOAL_PROGRAM_BODY"}}' },
    { path: journalPath, method: "POST", body: '{"action":"save","document":{"kind":"GOAL_PROGRAM_PROGRESS"}}' },
    { path: journalPath, method: "POST", body: '{"action":"save","document":{"kind":"JOURNAL"}}' },
  ])("rejects a goal marker outside the exact same-origin index save: %j", async value => {
    const registration = registerCollectionSendGuard(() => true), transport = vi.fn<typeof fetch>()
    try {
      expect((await createConsentCheckedFetch(origin, transport)(value.path, { ...guardedInit(registration.nonce), method: value.method, body: value.body })).status).toBe(403)
      expect(transport).not.toHaveBeenCalled()
    } finally { registration.release() }
  })
  it.each(["consent", "json"])("holds a goal index when its request review expires during %s", async boundary => {
    let fresh = true, release!: () => void, reached!: () => void
    const registration = registerCollectionSendGuard(() => fresh)
    const held = new Promise<void>(resolve => { release = resolve }), started = new Promise<void>(resolve => { reached = resolve })
    const transport = vi.fn<typeof fetch>(async (_url, options) => {
      expect(new Headers(options?.headers).has(LOCAL_COLLECTION_SEND_GUARD_HEADER)).toBe(false)
      if (boundary === "consent") { reached(); await held; return new Response(JSON.stringify(receipt)) }
      const checked = new Response(JSON.stringify(receipt))
      vi.spyOn(checked, "json").mockImplementation(async () => { reached(); await held; return receipt })
      return checked
    })
    try {
      const sending = createConsentCheckedFetch(origin, transport)(journalPath, guardedInit(registration.nonce))
      await started; fresh = false; release()
      expect((await sending).status).toBe(403)
      expect(transport).toHaveBeenCalledTimes(1)
    } finally { release?.(); registration.release() }
  })
  it("strips a valid goal marker and preserves the exact index save body", async () => {
    const registration = registerCollectionSendGuard(() => true)
    const transport = vi.fn<typeof fetch>().mockResolvedValueOnce(new Response(JSON.stringify(receipt)))
      .mockResolvedValueOnce(new Response("{}"))
    try {
      expect((await createConsentCheckedFetch(origin, transport)(journalPath, guardedInit(registration.nonce))).status).toBe(200)
      expect(transport).toHaveBeenCalledTimes(2)
      expect(transport.mock.calls[1]?.[1]?.body).toBe(indexBody)
      for (const [, options] of transport.mock.calls) expect(new Headers(options?.headers).has(LOCAL_COLLECTION_SEND_GUARD_HEADER)).toBe(false)
    } finally { registration.release() }
  })
})

describe("identity-only lounge RPC transport boundary", () => {
  const paths = ["/rest/v1/rpc/get_lounge_admission", "/rest/v1/rpc/issue_lounge_grant"]
  const identityInit = (): RequestInit => ({ ...init, headers: { ...init.headers, "Content-Type": "application/json" }, body: "{}" })

  it.each(paths)("sends only the empty identity command without health storage consent: %s", async path => {
    const transport = vi.fn<typeof fetch>().mockResolvedValue(new Response("{}"))
    holdStorageTransmission(A)
    try {
      expect((await createConsentCheckedFetch(origin, transport)(origin + path, identityInit())).status).toBe(200)
      expect(transport).toHaveBeenCalledTimes(1)
      expect(transport.mock.calls[0]?.[0]).toBe(origin + path)
      expect(transport.mock.calls[0]?.[1]?.method).toBe("POST")
      expect(transport.mock.calls[0]?.[1]?.body).toBe("{}")
      expect(new Headers(transport.mock.calls[0]?.[1]?.headers).get("Authorization")).toBe(authorization)
      expect(new Headers(transport.mock.calls[0]?.[1]?.headers).has("x-trainoracle-storage-revision")).toBe(false)
      expect((await createConsentCheckedFetch(origin, transport)(origin + "/functions/v1/account-journal", init)).status).toBe(403)
      expect(transport).toHaveBeenCalledTimes(1)
    } finally { releaseStorageTransmissionHold(A) }
  })

  it.each([init.body, "{", "null", "[]", '"{}"', '{"__proto__":{}}', '{"health":1}', "{}" + " ".repeat(256)])(
    "does not exempt extra, malformed, non-object or oversized lounge body: %s", async body => {
      const transport = vi.fn<typeof fetch>().mockResolvedValue(new Response("{}"))
      holdStorageTransmission(A)
      try {
        expect((await createConsentCheckedFetch(origin, transport)(origin + paths[1], { ...identityInit(), body })).status).toBe(403)
        expect(transport).not.toHaveBeenCalled()
      } finally { releaseStorageTransmissionHold(A) }
    },
  )

  it.each([
    { path: paths[1] + "?health=synthetic", method: "POST" },
    { path: paths[1] + "#synthetic", method: "POST" },
    { path: paths[1] + "/", method: "POST" },
    { path: "/rest/v1/rpc/issue_lounge_grant_extra", method: "POST" },
    { path: "/rest/v1/rpc/save_journal", method: "POST" },
    { path: paths[1], method: "GET" },
    { path: paths[1], method: "PUT" },
  ])("does not widen the exact lounge path or POST method: $path $method", async ({ path, method }) => {
    const transport = vi.fn<typeof fetch>()
    holdStorageTransmission(A)
    try {
      expect((await createConsentCheckedFetch(origin, transport)(origin + path, { ...identityInit(), method })).status).toBe(403)
      expect(transport).not.toHaveBeenCalled()
    } finally { releaseStorageTransmissionHold(A) }
  })

  it("requires a JSON content type and a live-shaped user/session token, never a decoded authorization grant", async () => {
    const transport = vi.fn<typeof fetch>()
    const subjectOnly = `Bearer x.${btoa(JSON.stringify({ sub: A }))}.x`
    const invalidHeaders: HeadersInit[] = [init.headers, { "Content-Type": "application/json" }, { "Content-Type": "application/json", Authorization: subjectOnly }]
    holdStorageTransmission(A)
    try {
      for (const headers of invalidHeaders) {
        expect((await createConsentCheckedFetch(origin, transport)(origin + paths[1], { ...identityInit(), headers })).status).toBe(403)
      }
      expect(transport).not.toHaveBeenCalled()
    } finally { releaseStorageTransmissionHold(A) }
  })

  it("does not read or exempt a Request or cloned Request's unknown body", async () => {
    const transport = vi.fn<typeof fetch>()
    const request = new Request(origin + paths[1], identityInit())
    const clone = request.clone()
    const privateRequest = new Request(origin + paths[1], init)
    holdStorageTransmission(A)
    try {
      for (const input of [request, clone, privateRequest]) {
        expect((await createConsentCheckedFetch(origin, transport)(input)).status).toBe(403)
        expect(input.bodyUsed).toBe(false)
      }
      expect(transport).not.toHaveBeenCalled()
    } finally { releaseStorageTransmissionHold(A) }
  })

  it("captures a changing body getter only once and pins the empty body and destination", async () => {
    let reads = 0
    const url = new URL(origin + paths[1])
    const request: RequestInit = { ...identityInit(), get body() { reads++; return reads === 1 ? "{}" : init.body } }
    const transport = vi.fn<typeof fetch>().mockImplementation(async () => {
      url.pathname = "/functions/v1/account-journal"
      return new Response("{}")
    })
    holdStorageTransmission(A)
    try {
      expect((await createConsentCheckedFetch(origin, transport)(url, request)).status).toBe(200)
      expect(reads).toBe(1)
      expect(transport).toHaveBeenCalledTimes(1)
      expect(transport.mock.calls[0]?.[0]).toBe(origin + paths[1])
      expect(transport.mock.calls[0]?.[1]?.body).toBe("{}")
    } finally { releaseStorageTransmissionHold(A) }
  })

  it("does not upgrade a getter's first private body to a later empty identity body", async () => {
    let reads = 0
    const request: RequestInit = { ...identityInit(), get body() { reads++; return reads === 1 ? init.body : "{}" } }
    const transport = vi.fn<typeof fetch>().mockResolvedValue(new Response("{}"))
    holdStorageTransmission(A)
    try {
      expect((await createConsentCheckedFetch(origin, transport)(origin + paths[1], request)).status).toBe(403)
      expect(reads).toBe(1)
      expect(transport).not.toHaveBeenCalled()
    } finally { releaseStorageTransmissionHold(A) }
  })

  it("denies an aborted identity-only command before transmitting", async () => {
    const controller = new AbortController()
    controller.abort()
    const transport = vi.fn<typeof fetch>()
    expect((await createConsentCheckedFetch(origin, transport)(origin + paths[1], { ...identityInit(), signal: controller.signal })).status).toBe(403)
    expect(transport).not.toHaveBeenCalled()
  })

  it("leaves other origins unchanged and never normalizes their body as a lounge exemption", async () => {
    const transport = vi.fn<typeof fetch>().mockResolvedValue(new Response("{}", { status: 418 }))
    const destination = "https://different.synthetic.supabase.co" + paths[1]
    const request = { ...identityInit(), body: " { } " }
    expect((await createConsentCheckedFetch(origin, transport)(destination, request)).status).toBe(418)
    expect(transport).toHaveBeenCalledExactlyOnceWith(destination, request)
  })

  it.each(["get_lounge_admission", "issue_lounge_grant"])("keeps real SDK %s subject to the server's admission rejection", async rpc => {
    const transport = vi.fn<typeof fetch>().mockResolvedValue(new Response(JSON.stringify({ message: "synthetic admission denied", code: "42501" }), {
      status: 403, headers: { "Content-Type": "application/json" },
    }))
    const client = createClient(origin, "synthetic-public", {
      global: { fetch: createConsentCheckedFetch(origin, transport) },
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false, storageKey: `lounge-transport-${rpc}` },
    })
    vi.spyOn(client.auth, "getSession").mockResolvedValue({ data: { session: { user: { id: A }, access_token: authorization.slice(7) } }, error: null } as never)
    holdStorageTransmission(A)
    try {
      const result = await client.rpc(rpc)
      expect(result.error?.code).toBe("42501")
      expect(result.data).toBeNull()
      expect(transport).toHaveBeenCalledTimes(1)
      expect(transport.mock.calls[0]?.[0]).toBe(origin + "/rest/v1/rpc/" + rpc)
      expect(transport.mock.calls[0]?.[1]?.body).toBe("{}")
      expect(new Headers(transport.mock.calls[0]?.[1]?.headers).get("Authorization")).toBe(authorization)
    } finally { releaseStorageTransmissionHold(A) }
  })
})
describe("consent body transport boundary",()=>{
  it("does not upgrade a pre-withdrawal new operation on a later regrant or page reload",async()=>{
    const operation="synthetic-new-operation"
    expect(pinStorageOperationRevision(A,operation)).toBe(1)
    rememberStorageConsentRevision(A,3)
    expect(pinStorageOperationRevision(A,operation)).toBe(1)
    const transport=vi.fn<typeof fetch>().mockResolvedValue(new Response(JSON.stringify({...receipt,revision:3})))
    const old={...init,headers:{...init.headers,"x-trainoracle-storage-revision":String(pinStorageOperationRevision(A,operation))}}
    expect((await createConsentCheckedFetch(origin,transport)(origin+"/functions/v1/account-journal",old)).status).toBe(403)
    expect(transport).toHaveBeenCalledTimes(1)
  })
  it("pins the pre-await revision even if a new grant is observed during the check",async()=>{
    const transport=vi.fn<typeof fetch>().mockImplementation(async()=>{
      rememberStorageConsentRevision(A,3)
      return new Response(JSON.stringify({...receipt,revision:3}))
    })
    expect((await createConsentCheckedFetch(origin,transport)(origin+"/functions/v1/account-journal",init)).status).toBe(403)
    expect(transport).toHaveBeenCalledTimes(1)
  })
  it("does not send an in-flight body's stale positive receipt after withdrawal is selected",async()=>{
    let resolve!: (value:Response)=>void
    const pending=new Promise<Response>(done=>{resolve=done})
    const transport=vi.fn<typeof fetch>().mockReturnValueOnce(pending)
    const request=createConsentCheckedFetch(origin,transport)(origin+"/functions/v1/account-journal",init)
    expect(transport).toHaveBeenCalledTimes(1)
    holdStorageTransmission(A)
    try {
      resolve(new Response(JSON.stringify(receipt)))
      expect((await request).status).toBe(403)
      expect(transport).toHaveBeenCalledTimes(1)
    } finally { releaseStorageTransmissionHold(A) }
  })
  it("keeps an unconfirmed withdrawal locally paused despite an old positive server receipt",async()=>{
    const transport=vi.fn<typeof fetch>().mockResolvedValue(new Response(JSON.stringify(receipt)))
    holdStorageTransmission(A)
    try {
      expect((await createConsentCheckedFetch(origin,transport)(origin+"/functions/v1/account-journal",init)).status).toBe(403)
      expect(transport).not.toHaveBeenCalled()
    } finally { releaseStorageTransmissionHold(A) }
  })
  it.each([
    {...receipt,healthStorage:false}, {...receipt,journalTextStorage:false},
    {...receipt,operationsReady:false}, {...receipt,userId:B},
    {...receipt,purposeVersion:"2026-08-26"}, null,
  ])("does not transmit the sensitive body for denied or mismatched receipt %j",async(value)=>{
    const transport=vi.fn<typeof fetch>().mockResolvedValue(new Response(JSON.stringify(value),{status:200}))
    const response=await createConsentCheckedFetch(origin,transport)(origin+"/functions/v1/account-journal",init)
    expect(response.status).toBe(403)
    expect(transport).toHaveBeenCalledTimes(1)
    expect(transport.mock.calls[0]?.[1]?.body).toBe(JSON.stringify({expected_user_id_input:A}))
  })
  it("pins the exact checked token and checks every retry after withdrawal",async()=>{
    const transport=vi.fn<typeof fetch>()
      .mockResolvedValueOnce(new Response(JSON.stringify(receipt)))
      .mockResolvedValueOnce(new Response("{}"))
      .mockResolvedValueOnce(new Response(JSON.stringify({...receipt,healthStorage:false})))
    const fetcher=createConsentCheckedFetch(origin,transport)
    expect((await fetcher(origin+"/rest/v1/journal_entries",init)).status).toBe(200)
    expect(new Headers(transport.mock.calls[1]?.[1]?.headers).get("Authorization")).toBe(authorization)
    expect(new Headers(transport.mock.calls[1]?.[1]?.headers).get("x-trainoracle-storage-revision")).toBe("1")
    expect((await fetcher(origin+"/rest/v1/journal_entries",init)).status).toBe(403)
    expect(transport).toHaveBeenCalledTimes(3)
  })
  it.each(["/auth/v1/token","/rest/v1/rpc/request_account_deletion","/rest/v1/rpc/set_account_storage_consent",
    "/functions/v1/account-data-rights","/rest/v1/rpc/read_account_data_rights_page"])("leaves explicit identity, withdrawal, deletion and rights routes reachable: %s",async(path)=>{
    const transport=vi.fn<typeof fetch>().mockResolvedValue(new Response("{}"))
    await createConsentCheckedFetch(origin,transport)(origin+path,init)
    expect(transport).toHaveBeenCalledExactlyOnceWith(origin+path,init)
  })
  it("does not transmit a body when the fresh check fails",async()=>{
    const transport=vi.fn<typeof fetch>().mockRejectedValue(new Error("synthetic failure"))
    expect((await createConsentCheckedFetch(origin,transport)(origin+"/rest/v1/journal_entries",init)).status).toBe(403)
    expect(transport).toHaveBeenCalledTimes(1)
  })
})

const comparisonPath = origin + "/functions/v1/oracle-profile-comparison"
const comparisonInit = (body: unknown): RequestInit => ({ ...init, body: JSON.stringify(body) })

describe("Oracle purpose consent and identity-only withdrawal", () => {
  it.each(["createInvite", "acceptInvite", "invitationStatus", "consent", "allowExternal", "compare", "export", "status"])("checks consent before transmitting %s", async action => {
    const transport = vi.fn<typeof fetch>().mockResolvedValue(new Response(JSON.stringify({ ...receipt, healthStorage: false })))
    expect((await createConsentCheckedFetch(origin, transport)(comparisonPath, comparisonInit({ action, comparisonId: B }))).status).toBe(403)
    expect(transport).toHaveBeenCalledTimes(1)
    expect(transport.mock.calls[0]?.[0]).toBe(origin + "/rest/v1/rpc/get_account_storage_consent")
    expect(transport.mock.calls[0]?.[1]?.body).toBe(JSON.stringify({ expected_user_id_input: A }))
  })

  it("permits a consented comparison and checks every retry, including failed checks", async () => {
    const transport = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(new Response(JSON.stringify(receipt)))
      .mockResolvedValueOnce(new Response("{}"))
      .mockRejectedValueOnce(new Error("offline"))
    const fetcher = createConsentCheckedFetch(origin, transport)
    const request = comparisonInit({ action: "compare", comparisonId: B })
    expect((await fetcher(comparisonPath, request)).status).toBe(200)
    expect(new Headers(transport.mock.calls[1]?.[1]?.headers).get("Authorization")).toBe(authorization)
    expect((await fetcher(comparisonPath, request)).status).toBe(403)
    expect(transport).toHaveBeenCalledTimes(3)
  })

  it("stops comparison when withdrawal is selected during the consent check", async () => {
    const transport = vi.fn<typeof fetch>().mockImplementation(async () => {
      holdStorageTransmission(A)
      return new Response(JSON.stringify(receipt))
    })
    try {
      expect((await createConsentCheckedFetch(origin, transport)(comparisonPath, comparisonInit({ action: "compare", comparisonId: B }))).status).toBe(403)
      expect(transport).toHaveBeenCalledTimes(1)
    } finally { releaseStorageTransmissionHold(A) }
  })

  it.each(["revoke", "revokeExternal"])("allows only server identity-checked %s even while storage is held", async action => {
    const transport = vi.fn<typeof fetch>().mockResolvedValueOnce(new Response("true")).mockResolvedValueOnce(new Response("{}"))
    holdStorageTransmission(A)
    try {
      const request = comparisonInit({ action, comparisonId: B })
      expect((await createConsentCheckedFetch(origin, transport)(comparisonPath, request)).status).toBe(200)
      expect(transport).toHaveBeenCalledTimes(2)
      expect(transport.mock.calls[0]?.[0]).toBe(origin + "/rest/v1/rpc/account_data_rights_identity")
      expect(transport.mock.calls[0]?.[1]?.body).toBe(JSON.stringify({ expected_user_id_input: A, expected_session_id_input: B }))
      expect(transport.mock.calls[1]?.[1]?.body).toBe(request.body)
      for (const call of transport.mock.calls) expect(new Headers(call[1]?.headers).get("Authorization")).toBe(authorization)
      // A successful comparison withdrawal must not release the storage hold.
      expect((await createConsentCheckedFetch(origin, transport)(comparisonPath, comparisonInit({ action: "compare", comparisonId: B }))).status).toBe(403)
      expect(transport).toHaveBeenCalledTimes(2)
    } finally { releaseStorageTransmissionHold(A) }
  })

  it.each([false, null, { ok: true }])("does not send withdrawal on an unproven identity receipt %j", async value => {
    const transport = vi.fn<typeof fetch>().mockResolvedValue(new Response(JSON.stringify(value)))
    expect((await createConsentCheckedFetch(origin, transport)(comparisonPath, comparisonInit({ action: "revoke", comparisonId: B }))).status).toBe(403)
    expect(transport).toHaveBeenCalledTimes(1)
  })

  it("does not send withdrawal on identity server failure", async () => {
    const transport = vi.fn<typeof fetch>().mockRejectedValue(new Error("offline"))
    expect((await createConsentCheckedFetch(origin, transport)(comparisonPath, comparisonInit({ action: "revoke", comparisonId: B }))).status).toBe(403)
    expect(transport).toHaveBeenCalledTimes(1)
  })

  it.each([
    { action: "revoke", comparisonId: B, document: { private: "synthetic" } },
    { action: "revokeExternal", comparisonId: B, fields: ["STRUCTURE_1"] },
    { action: "revoke", comparisonId: "invalid" },
    { action: "compare", comparisonId: B },
  ])("does not exempt any extra body or non-withdrawal command: %j", async body => {
    const transport = vi.fn<typeof fetch>()
    holdStorageTransmission(A)
    try {
      expect((await createConsentCheckedFetch(origin, transport)(comparisonPath, comparisonInit(body))).status).toBe(403)
      expect(transport).not.toHaveBeenCalled()
    } finally { releaseStorageTransmissionHold(A) }
  })

  it("pins the identifier-only body and destination across the identity check", async () => {
    const url = new URL(comparisonPath)
    const request = comparisonInit({ action: "revoke", comparisonId: B })
    const originalBody = request.body
    const transport = vi.fn<typeof fetch>().mockImplementationOnce(async () => {
      request.body = JSON.stringify({ action: "consent", private: "synthetic" })
      url.pathname = "/functions/v1/account-journal"
      return new Response("true")
    }).mockResolvedValueOnce(new Response("{}"))
    expect((await createConsentCheckedFetch(origin, transport)(url, request)).status).toBe(200)
    expect(transport.mock.calls[1]?.[0]).toBe(comparisonPath)
    expect(transport.mock.calls[1]?.[1]?.body).toBe(originalBody)
  })

  it("honors an aborted Request signal before transmitting a comparison", async () => {
    const controller = new AbortController()
    controller.abort()
    const transport = vi.fn<typeof fetch>()
    const request = new Request(comparisonPath, { ...comparisonInit({ action: "compare", comparisonId: B }), signal: controller.signal })
    expect((await createConsentCheckedFetch(origin, transport)(request)).status).toBe(403)
    expect(transport).not.toHaveBeenCalled()
  })
})

describe("actual SDK Oracle document transmission", () => {
  const documents: AccountOracleCompatibleDocument[] = [
    { version: 3, state: "ACCOUNT_STATE", kind: "RUNNING_PROFILE", data: {
      version: "RUNNING_PROFILE_V1", answeredAt: "2026-10-05T00:00:00.000Z", answers: { motives: ["health"] },
    } },
    emptyOracleV2Document(),
  ]
  it.each([1, 2])("keeps V%i save on the consent-checked journal route with the real SDK", async version => {
    const document = documents[version - 1]!
    const schema = version === 1 ? accountRunningProfileDocumentSchema : accountOracleCompatibleDocumentSchema
    const request = { action: "save" as const, documentId: B, operationId: A, expectedRevision: 0, document }
    pinStorageOperationRevision(A, request.operationId)
    const transport = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(new Response(JSON.stringify({ ...receipt, healthStorage: false })))
      .mockResolvedValueOnce(new Response(JSON.stringify(receipt)))
      .mockResolvedValueOnce(new Response(JSON.stringify({ kind: "saved", documentId: B, operationId: A, revision: 1 }), { headers: { "Content-Type": "application/json" } }))
    const client = createClient(origin, "synthetic-public", {
      global: { fetch: createConsentCheckedFetch(origin, transport) },
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false, storageKey: `oracle-transport-v${version}` },
    })
    vi.spyOn(client.auth, "getSession").mockResolvedValue({ data: { session: { user: { id: A }, access_token: authorization.slice(7) } }, error: null } as never)
    const dependencies = { client: async () => client, owner: () => A }
    expect(await requestAccountDocument(A, request, () => true, schema, dependencies)).toEqual({ ok: false, code: "ACCESS_DENIED" })
    expect(transport).toHaveBeenCalledTimes(1)
    expect(await requestAccountDocument(A, request, () => true, schema, dependencies)).toMatchObject({ ok: true, data: { kind: "saved" } })
    expect(transport).toHaveBeenCalledTimes(3)
    expect(transport.mock.calls[2]?.[0]).toBe(origin + "/functions/v1/account-journal")
    expect(JSON.parse(transport.mock.calls[2]?.[1]?.body as string)).toEqual(request)
  })
})
