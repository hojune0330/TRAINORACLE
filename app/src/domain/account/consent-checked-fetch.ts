// Prevent a body containing health/journal data from leaving the browser before
// a fresh server consent check. The database remains the authorization boundary.
import { isStorageTransmissionHeld } from "./storage-transmission-hold"
import { currentStorageConsentRevision } from "./storage-consent-revision"

// SDK timeout signals may be replaced. This browser-only marker keeps the
// review attached to one write without changing the shared SDK client.
export const LOCAL_COLLECTION_SEND_GUARD_HEADER = "x-trainoracle-local-send-guard"
type SendPurpose = "stage" | "commit" | "goal-index"
const collectionSendGuards = new Map<string, { purpose: SendPurpose; beforeSend: () => boolean }>()
// The goal index writer uses the one-argument form. Collection writes name their action.
export function registerCollectionSendGuard(beforeSend: () => boolean, purpose: SendPurpose = "goal-index"): { nonce: string; release: () => void } {
  if (collectionSendGuards.size >= 128) throw new Error("LOCAL_SEND_GUARD_LIMIT")
  const nonce = crypto.randomUUID()
  if (collectionSendGuards.has(nonce)) throw new Error("LOCAL_SEND_GUARD_COLLISION")
  const registration = { purpose, beforeSend }
  collectionSendGuards.set(nonce, registration)
  return { nonce, release: () => {
    if (collectionSendGuards.get(nonce) === registration) collectionSendGuards.delete(nonce)
  } }
}
const META_ROUTES = new Set([
  "rpc/claim_beta_seat", "rpc/get_current_account_admission_status", "rpc/request_account_deletion",
  "rpc/get_account_storage_consent", "rpc/set_account_storage_consent",
  "rpc/read_account_data_rights_page", "rpc/account_data_rights_identity",
])
const LOUNGE_IDENTITY_ROUTES = new Set([
  "/rest/v1/rpc/get_lounge_admission", "/rest/v1/rpc/issue_lounge_grant",
])
const ACCOUNT_SETTINGS_ROUTES = new Set([
  "/rest/v1/rpc/get_account_auth_methods", "/rest/v1/rpc/reaccept_account_terms",
])
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu
function tokenSubject(authorization: string | null): string | null {
  try {
    const part = authorization?.replace(/^Bearer /u, "").split(".")[1]
    if (!part) return null
    const claims: unknown = JSON.parse(atob(part.replace(/-/gu, "+").replace(/_/gu, "/")))
    const sub = (claims as { sub?: unknown })?.sub
    return typeof sub === "string" && uuid.test(sub) ? sub : null
  } catch { return null }
}

// Only these identifier-only commands are rights operations, never new sharing.
// The SDK sends a JSON string. Other body formats fail closed through consent.
function comparisonWithdrawal(input: RequestInfo | URL, init?: RequestInit): boolean {
  if ((init?.method ?? (input instanceof Request ? input.method : "GET")).toUpperCase() !== "POST"
    || typeof init?.body !== "string" || init.body.length > 256) return false
  try {
    const value = JSON.parse(init.body)
    return value !== null && typeof value === "object" && !Array.isArray(value)
      && Object.keys(value).sort().join(",") === "action,comparisonId"
      && (value.action === "revoke" || value.action === "revokeExternal")
      && typeof value.comparisonId === "string" && uuid.test(value.comparisonId)
  } catch { return false }
}

// These no-argument RPCs receive identity only; their database functions still
// enforce the current session, auth channel and account/lounge admission. Never
// turn them into an unrestricted META_ROUTES entry or read an unknown Request
// stream. The SDK's captured JSON string is the only supported exemption body.
function emptyLoungeIdentityBody(input: RequestInfo | URL, init?: RequestInit): boolean {
  if ((init?.method ?? (input instanceof Request ? input.method : "GET")).toUpperCase() !== "POST"
    || typeof init?.body !== "string" || init.body.length > 256) return false
  try {
    const value: unknown = JSON.parse(init.body)
    return value !== null && typeof value === "object" && !Array.isArray(value) && Object.keys(value).length === 0
  } catch { return false }
}

// Restoring a login on cold start can precede the local consent revision.
// These two RPCs accept only attempt identifiers. SQL rechecks the original
// session and pending attempt. Completing OAuth still requires fresh consent.
function wearableReturnMetadata(path: string, raw: BodyInit | null | undefined): boolean {
  if (typeof raw !== "string" || raw.length > 256) return false
  try {
    const body = JSON.parse(raw)
    if (!body || typeof body.p_digest !== "string" || !/^[0-9a-f]{64}$/u.test(body.p_digest)) return false
    const fields = Object.keys(body).sort().join(",")
    if (path.endsWith("/arm_wearable_oauth_return")) return fields === "p_digest,p_expires_at,p_provider" && body.p_provider === "coros"
      && typeof body.p_expires_at === "string" && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/u.test(body.p_expires_at)
    return fields === "p_digest,p_provider" && (body.p_provider === "garmin" || body.p_provider === "coros")
  } catch { return false }
}

function tokenSessionId(authorization: string | null): string | null {
  try {
    const part = authorization?.replace(/^Bearer /u, "").split(".")[1]
    if (!part) return null
    const value: unknown = JSON.parse(atob(part.replace(/-/gu, "+").replace(/_/gu, "/")))
    const sessionId = (value as { session_id?: unknown })?.session_id
    return typeof sessionId === "string" && uuid.test(sessionId) ? sessionId : null
  } catch { return null }
}

// Account identity and legal consent are independent of optional health storage.
// Accept only the SDK's captured, bounded metadata body; SQL authorizes it.
function accountSettingsBody(path: string, body: unknown, subject: string | null, session: string | null): boolean {
  if (!subject || !session || typeof body !== "string" || body.length > 1024) return false
  try {
    const value = JSON.parse(body)
    if (!value || typeof value !== "object" || Array.isArray(value)) return false
    const reaccept = path === "/rest/v1/rpc/reaccept_account_terms"
    const keys = ["expected_user_id_input", "expected_session_id_input",
      ...(reaccept ? ["privacy_policy_version_input", "terms_of_service_version_input"] : [])]
    return Object.keys(value).sort().join(",") === keys.sort().join(",")
      && value.expected_user_id_input === subject && value.expected_session_id_input === session
      && (!reaccept || [value.privacy_policy_version_input, value.terms_of_service_version_input]
        .every(version => typeof version === "string" && /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/u.test(version)))
  } catch { return false }
}

export function createConsentCheckedFetch(serviceUrl: string, transport: typeof fetch = fetch): typeof fetch {
  const service = new URL(serviceUrl)
  return async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : String(input))
    // Keep an identity-only exemption bound to the body and URL checked here.
    init = init ? { ...init } : undefined
    if (input instanceof URL) input = url.href
    const headers = new Headers(input instanceof Request ? input.headers : undefined)
    new Headers(init?.headers).forEach((value, key) => headers.set(key, value))
    const guarded = headers.has(LOCAL_COLLECTION_SEND_GUARD_HEADER)
    const nonce = headers.get(LOCAL_COLLECTION_SEND_GUARD_HEADER)
    const guard = nonce ? collectionSendGuards.get(nonce) : undefined
    const reviewCurrent = () => {
      if (!guarded) return true
      try {
        return !!nonce && !!guard && collectionSendGuards.get(nonce) === guard
          && guard.beforeSend() === true && collectionSendGuards.get(nonce) === guard
      } catch { return false }
    }
    const denied = () => new Response(JSON.stringify({ error: "STORAGE_CONSENT_REQUIRED" }), {
      status: 403, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
    })
    if (guarded) {
      headers.delete(LOCAL_COLLECTION_SEND_GUARD_HEADER)
      init = { ...init, headers }
      // A live marker is valid only for the registered function and write action.
      let permitted = false
      try {
        const body = typeof init.body === "string" ? JSON.parse(init.body) : null
        permitted = url.pathname === "/functions/v1/account-plan-collection"
          && (guard?.purpose === "stage" || guard?.purpose === "commit") && body?.action === guard.purpose
          || url.pathname === "/functions/v1/account-journal" && guard?.purpose === "goal-index"
            && body?.action === "save" && body.document?.kind === "GOAL_PROGRAM_INDEX"
      } catch { /* fail closed */ }
      const method = (init.method ?? (input instanceof Request ? input.method : "GET")).toUpperCase()
      if (url.origin !== service.origin || method !== "POST" || !permitted || !reviewCurrent()) return denied()
    }
    const path = url.pathname.replace(/^\/rest\/v1\//u, "")
    const comparison = url.pathname === "/functions/v1/oracle-profile-comparison"
    const protectedRequest = url.origin === service.origin && (
      url.pathname.startsWith("/rest/v1/") && !META_ROUTES.has(path)
      || comparison || ["/functions/v1/account-journal", "/functions/v1/account-plan-collection"].includes(url.pathname)
    )
    if (!protectedRequest) return transport(input, init)
    const subject = tokenSubject(headers.get("Authorization"))
    const withdrawal = comparison && comparisonWithdrawal(input, init)
    const signal = init?.signal ?? (input instanceof Request ? input.signal : undefined)
    if (path === "rpc/read_wearable_oauth_return" || path === "rpc/arm_wearable_oauth_return") {
      if (url.origin !== service.origin || url.search || url.hash || url.username || url.password || signal?.aborted
        || !subject || !tokenSessionId(headers.get("Authorization")) || isStorageTransmissionHeld(subject)
        || init?.method?.toUpperCase() !== "POST" || headers.get("Content-Type")?.split(";")[0]?.trim().toLowerCase() !== "application/json"
        || !wearableReturnMetadata(path, init.body)) return denied()
      return transport(url.href, { ...init, headers, signal, credentials: "omit", cache: "no-store", redirect: "error" })
    }
    if (url.origin === service.origin && ACCOUNT_SETTINGS_ROUTES.has(url.pathname)) {
      const method = (init?.method ?? (input instanceof Request ? input.method : "GET")).toUpperCase()
      if (method !== "POST" || url.search || url.hash || url.username || url.password
        || headers.get("Content-Type")?.split(";")[0]?.trim().toLowerCase() !== "application/json"
        || !accountSettingsBody(url.pathname, init?.body, subject, tokenSessionId(headers.get("Authorization")))
        || signal?.aborted) return denied()
      return transport(url.href, { ...init, method: "POST", headers, signal })
    }
    if (url.origin === service.origin && LOUNGE_IDENTITY_ROUTES.has(url.pathname)
      && !url.search && !url.hash && !url.username && !url.password
      && headers.get("Content-Type")?.split(";")[0]?.trim().toLowerCase() === "application/json"
      && emptyLoungeIdentityBody(input, init)) {
      // Decoding selects a user/session shape, not an authorization decision.
      // The original server RPC remains the only admission/auth authority.
      if (!subject || !tokenSessionId(headers.get("Authorization")) || signal?.aborted) return denied()
      return transport(url.href, { ...init, method: "POST", body: "{}", headers, signal })
    }
    if (!subject || (!withdrawal && isStorageTransmissionHeld(subject)) || signal?.aborted || !reviewCurrent()) return denied()
    // Capture before the server check awaits. Never upgrade a pinned old job to
    // a new grant, including an operation whose first write never reached SQL.
    const revision = headers.get("x-trainoracle-storage-revision") ?? String(currentStorageConsentRevision(subject))
    headers.set("x-trainoracle-storage-revision", revision)
    try {
      const checkHeaders = new Headers({ "Content-Type": "application/json" })
      for (const name of ["Authorization", "apikey"]) {
        const value = headers.get(name)
        if (value) checkHeaders.set(name, value)
      }
      if (withdrawal) {
        // Decoded claims select the expected identity; only this server RPC proves it.
        // No admission/legal/storage gate is substituted for a data-rights check.
        const sessionId = tokenSessionId(headers.get("Authorization"))
        if (!sessionId) return denied()
        const response = await transport(new URL("/rest/v1/rpc/account_data_rights_identity", service).href, {
          method: "POST", headers: checkHeaders, signal, cache: "no-store",
          body: JSON.stringify({ expected_user_id_input: subject, expected_session_id_input: sessionId }),
        })
        if (!reviewCurrent() || !response.ok || await response.json() !== true || signal?.aborted || !reviewCurrent()) return denied()
        return transport(input, { ...init, headers })
      }
      const response = await transport(new URL("/rest/v1/rpc/get_account_storage_consent", service).href, {
        method: "POST", headers: checkHeaders,
        body: JSON.stringify({ expected_user_id_input: subject }),
        signal, cache: "no-store",
      })
      if (!reviewCurrent()) return denied()
      const value: unknown = response.ok ? await response.json() : null
      if (!reviewCurrent()) return denied()
      const consent = value as { userId?: unknown; revision?: unknown; purposeVersion?: unknown; healthStorage?: unknown; journalTextStorage?: unknown; operationsReady?: unknown } | null
      if (consent?.userId !== subject || consent.purposeVersion !== "2026-10-05"
        || typeof consent.revision !== "number" || !Number.isSafeInteger(consent.revision) || consent.revision <= 0
        || String(consent.revision) !== revision
        || consent.healthStorage !== true || consent.journalTextStorage !== true || consent.operationsReady !== true
        || isStorageTransmissionHeld(subject) || signal?.aborted || !reviewCurrent()) return denied()
      // Pin the exact Authorization used for the consent check.
      return transport(input, { ...init, headers })
    } catch { return denied() }
  }
}
