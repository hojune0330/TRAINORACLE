import { z } from "zod"
import { accountDeletionBoundaryState, onAccountDeletionBoundaryChange } from "./account-deletion-boundary"
import { activeLocalAccount, localJournalScopeGeneration, onLocalJournalScopeChange } from "./local-journal-ownership"
import { isStorageTransmissionHeld } from "./storage-transmission-hold"
import { storageConsentSchema } from "./storage-consent"
import { accountConfig } from "./config"
import { supabase } from "./supabase-client"
import { ACCOUNT_NETWORK_DEADLINE_MS } from "./account-network-deadline"
import {
  armWearableReturn, forgetWearableAttempt, openWearableAuthorization, readWearableAttempt,
  rememberWearableAttempt, watchWearableReturn,
} from "./wearable-oauth-handoff"

const origins = { us: "https://mcpus.coros.com", eu: "https://mcpeu.coros.com", cn: "https://mcpcn.coros.com" } as const
const regionSchema = z.enum(["us", "eu", "cn"])
export type CorosRegion = z.infer<typeof regionSchema>
const pendingKey = "trainoracle.coros-connect.v1"
const statePattern = /^[a-zA-Z0-9_-]{43}$/u
const credentialPattern = /^[\x21-\x7e]{1,4096}$/u
const consentRevision = z.number().int().min(1).max(9_999_999_999_999)
const pendingSchema = z.object({ owner: z.uuid(), state: z.string().regex(statePattern), revision: consentRevision, expiresAt: z.number().int() }).strict()
let incoming: { complete: CorosCompletion; expiresAt: number } | null = null
let foundCallback = false
let completing = 0
const claimWindowMs = 5 * 60 * 1000
const statusSchema = z.object({
  connected: z.boolean(), pending: z.boolean(), reauthRequired: z.boolean(),
  region: regionSchema.nullable(), generation: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER),
})
const connectSchema = statusSchema.extend({ authorizationUrl: z.string().max(8192) })
const recordsSchema = z.object({
  records: z.array(z.object({
    id: z.string().regex(/^[A-Za-z0-9._:-]{1,128}$/u),
    sport: z.enum(["달리기", "트레일 러닝", "실내 달리기", "트랙 달리기", "자전거", "걷기", "수영", "근력 운동", "하이킹"]),
    startedAt: z.iso.datetime({ offset: true }).optional(),
    distanceM: z.number().finite().min(0).max(2_000_000).optional(),
    durationS: z.number().finite().min(0).max(2_678_400).optional(),
  })).max(20).refine(values => new Set(values.map(value => value.id)).size === values.length),
})
const errorCodes = z.enum(["AUTH_REQUIRED", "ACCESS_DENIED", "STORAGE_CONSENT_REQUIRED", "CONSENT_CHANGED", "DISABLED",
  "REAUTH_REQUIRED", "STALE", "BUSY", "UNSUPPORTED_FORMAT", "CALLBACK_INVALID", "PROVIDER_UNAVAILABLE"])
export type CorosStatus = z.infer<typeof statusSchema>
export type CorosRecord = z.infer<typeof recordsSchema>["records"][number]
export type CorosError = z.infer<typeof errorCodes> | "UNAVAILABLE"
type CorosCompletion = { action: "complete"; state: string } & ({ code: string; error?: never } | { error: "access_denied"; code?: never })
export type CorosRequest = { action: "status" | "sync" | "disconnect" } | { action: "connect"; region: CorosRegion; consent: true } | CorosCompletion
export type CorosResponse = { ok: true; revision: number; data: CorosStatus | z.infer<typeof connectSchema> | z.infer<typeof recordsSchema> } | { ok: false; error: CorosError }
export type CorosTransport = (owner: string, request: CorosRequest, signal: AbortSignal, beforeSend?: (revision: number) => boolean) => Promise<CorosResponse>

export function corosMcpEndpoint(env: Readonly<Record<string, unknown>> = import.meta.env): string | null {
  if (env.VITE_FEATURE_COROS_MCP !== "true" || env.VITE_KILL_COROS_MCP === "true") return null
  const config = accountConfig()
  if (!config) return null
  try {
    const base = new URL(config.url)
    if (base.protocol !== "https:" || base.href !== base.origin + "/") return null
    return base.origin + "/functions/v1/coros-mcp"
  } catch { return null }
}

/** Captured before normal app auth. Codes are never written to browser storage. */
export function captureCorosMcpCallback() {
  const url = new URL(window.location.href)
  if (!url.searchParams.has("coros_callback")) return
  const marker = url.searchParams.getAll("coros_callback")
  const fragment = new URLSearchParams(url.hash.slice(1))
  const states = fragment.getAll("state"), state = states[0]
  const codes = fragment.getAll("code"), code = codes[0]
  const errors = fragment.getAll("error")
  url.hash = ""
  for (const key of ["coros_callback", "state", "code", "error", "error_description", "error_uri"]) url.searchParams.delete(key)
  foundCallback = corosMcpEndpoint() !== null
  incoming = null
  window.history.replaceState(window.history.state, "", url.href)
  if (!foundCallback || marker.length !== 1 || marker[0] !== "1" || states.length !== 1 || !state || !statePattern.test(state)) return
  if (codes.length === 1 && code && credentialPattern.test(code) && errors.length === 0) {
    incoming = { complete: { action: "complete", state, code }, expiresAt: Date.now() + claimWindowMs }
  } else if (codes.length === 0 && errors.length === 1 && errors[0] === "access_denied") {
    incoming = { complete: { action: "complete", state, error: "access_denied" }, expiresAt: Date.now() + claimWindowMs }
  }
}

export function hasCorosMcpCallback() { return foundCallback }

export function isCorosMcpCallbackReloadBlocked() {
  return completing > 0 || (incoming !== null && incoming.expiresAt > Date.now())
}

export function takeCorosMcpCallback(owner: string): { request: CorosCompletion; revision: number } | null {
  const attempt = incoming
  foundCallback = false
  incoming = null
  if (!attempt || attempt.expiresAt <= Date.now()) return null
  return claimCorosMcpCallback(owner, attempt.complete)
}

function readCorosMcpAttempt(owner: string) {
  if (!corosMcpEndpoint()) return null
  try {
    const parsed = pendingSchema.safeParse(JSON.parse(readWearableAttempt(pendingKey) ?? "null"))
    if (!parsed.success || parsed.data.owner !== owner || parsed.data.expiresAt <= Date.now()) return null
    return parsed.data
  } catch { return null }
}

function claimCorosMcpCallback(owner: string, request: CorosCompletion) {
  const attempt = readCorosMcpAttempt(owner)
  if (!attempt || attempt.state !== request.state) return null
  forgetWearableAttempt(pendingKey, attempt.state)
  if (readCorosMcpAttempt(owner)?.state === attempt.state) return null
  return { request, revision: attempt.revision }
}

export function watchCorosMcpCallback(
  owner: string, ownsScope: () => boolean, receive: (request: CorosCompletion, revision: number) => void,
) {
  const scope = localJournalScopeGeneration()
  const isCurrent = () => ownsScope() && scope === localJournalScopeGeneration() && activeLocalAccount() === owner
  return watchWearableReturn("coros", () => isCurrent() ? readCorosMcpAttempt(owner)?.state ?? null : null, (state, code) => {
    if (!isCurrent() || (code !== null && !credentialPattern.test(code))) return
    const request: CorosCompletion = code === null
      ? { action: "complete", state, error: "access_denied" }
      : { action: "complete", state, code }
    const callback = claimCorosMcpCallback(owner, request)
    if (callback) receive(callback.request, callback.revision)
  })
}

export function forgetCorosMcpAttempt(owner: string) {
  const attempt = readCorosMcpAttempt(owner)
  if (attempt) forgetWearableAttempt(pendingKey, attempt.state)
}

export async function openCorosMcpAuthorization(url: string, owner: string, isCurrent: () => boolean) {
  const attempt = readCorosMcpAttempt(owner)
  if (!attempt || !isCurrent() || new URL(url).searchParams.get("state") !== attempt.state) return
  try {
    await armWearableReturn("coros", attempt.state, attempt.expiresAt)
    if (!isCurrent() || readCorosMcpAttempt(owner)?.state !== attempt.state) return
    await openWearableAuthorization(url)
  } catch (error) {
    forgetWearableAttempt(pendingKey, attempt.state)
    throw error
  }
}

export function prepareCorosMcpRedirect({ authorizationUrl, region, owner, revision }: {
  authorizationUrl: string; region: CorosRegion; owner: string; revision: number
}): string | null {
  const endpoint = corosMcpEndpoint()
  if (!endpoint) return null
  try {
    const url = new URL(authorizationUrl), query = url.searchParams
    const expectedCallback = new URL("coros-oauth-callback", endpoint.replace(/coros-mcp$/u, ""))
    if (url.origin !== origins[region] || url.pathname !== "/oauth2/authorize" || url.username || url.password || url.hash
      || query.getAll("state").length !== 1 || query.getAll("redirect_uri").length !== 1 || query.get("redirect_uri") !== expectedCallback.href
      || query.getAll("response_type").length !== 1 || query.get("response_type") !== "code"
      || query.getAll("code_challenge_method").length !== 1 || query.get("code_challenge_method") !== "S256"
      || query.getAll("code_challenge").length !== 1 || !statePattern.test(query.get("code_challenge") ?? "")
      || query.getAll("scope").length !== 1 || query.get("scope") !== "mcp.tools"
      || query.getAll("resource").length !== 1 || query.get("resource") !== origins[region] + "/mcp") return null
    const attempt = pendingSchema.safeParse({ owner, revision, state: query.get("state"), expiresAt: Date.now() + claimWindowMs })
    if (!attempt.success) return null
    return rememberWearableAttempt(pendingKey, JSON.stringify(attempt.data)) ? url.href : null
  } catch { return null }
}

const failure = (error: CorosError): { ok: false; error: CorosError } => ({ ok: false, error })

function bounded<T>(work: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise((resolve, reject) => {
    const abort = () => reject(new Error("coros-request-cancelled"))
    signal.addEventListener("abort", abort, { once: true })
    if (signal.aborted) abort()
    Promise.resolve(work).then(resolve, reject).finally(() => signal.removeEventListener("abort", abort)).catch(() => {})
  })
}

export const requestCorosMcp: CorosTransport = async (owner, request, signal, beforeSend) => {
  const url = corosMcpEndpoint(), config = accountConfig()
  if (!url || !config) return failure("DISABLED")
  const controller = new AbortController(), scope = localJournalScopeGeneration()
  const abort = () => controller.abort()
  const isCurrent = () => !controller.signal.aborted && !signal.aborted && activeLocalAccount() === owner
    && localJournalScopeGeneration() === scope && accountDeletionBoundaryState(owner) === "OPEN"
    && !isStorageTransmissionHeld(owner)
  if (!isCurrent()) return failure("STALE")
  signal.addEventListener("abort", abort, { once: true })
  const stopScope = onLocalJournalScopeChange(abort)
  const stopDeletion = onAccountDeletionBoundaryChange(changed => { if (changed === owner) abort() })
  const timer = setTimeout(abort, ACCOUNT_NETWORK_DEADLINE_MS)
  let stopAuth = () => undefined as void
  if (request.action === "complete") completing++
  try {
    const client = await bounded(supabase(), controller.signal)
    if (!isCurrent()) return failure("STALE")
    if (!client) return failure("AUTH_REQUIRED")
    const { data, error } = await bounded(client.auth.getSession(), controller.signal)
    const session = data.session
    if (!isCurrent()) return failure("STALE")
    if (error || session?.user.id !== owner || !session.access_token) return failure("AUTH_REQUIRED")
    const accessToken = session.access_token
    const listener = client.auth.onAuthStateChange((_event, next) => {
      if (next?.user.id !== owner || next.access_token !== accessToken) abort()
    })
    stopAuth = () => listener.data.subscription.unsubscribe()
    const consent = await bounded(Promise.resolve(client.rpc("get_account_storage_consent", { expected_user_id_input: owner })), controller.signal)
    const parsedConsent = storageConsentSchema.safeParse(consent.data)
    if (!isCurrent()) return failure("STALE")
    if (consent.error || !parsedConsent.success || parsedConsent.data.userId !== owner
      || !parsedConsent.data.operationsReady || !parsedConsent.data.healthStorage || !parsedConsent.data.journalTextStorage
      || !consentRevision.safeParse(parsedConsent.data.revision).success) return failure("STORAGE_CONSENT_REQUIRED")
    const revision = parsedConsent.data.revision
    if (beforeSend && !beforeSend(revision)) return failure("CALLBACK_INVALID")
    const response = await bounded(fetch(url, {
      method: "POST", credentials: "omit", cache: "no-store", redirect: "error", signal: controller.signal,
      headers: { "Content-Type": "application/json", apikey: config.anonKey, Authorization: "Bearer " + accessToken,
        "x-trainoracle-storage-revision": String(revision) },
      body: JSON.stringify(request),
    }), controller.signal)
    if (!isCurrent()) return failure("STALE")
    const value: unknown = await bounded(response.json(), controller.signal)
    if (!isCurrent()) return failure("STALE")
    if (!response.ok) {
      const parsed = z.object({ error: errorCodes }).safeParse(value)
      return failure(parsed.success ? parsed.data.error : response.status === 401 ? "AUTH_REQUIRED" : "UNAVAILABLE")
    }
    const parsed = (request.action === "sync" ? recordsSchema : request.action === "connect" ? connectSchema : statusSchema).safeParse(value)
    return parsed.success ? { ok: true, data: parsed.data, revision } : failure("UNAVAILABLE")
  } catch {
    return failure(isCurrent() ? "UNAVAILABLE" : "STALE")
  } finally {
    if (request.action === "complete") completing--
    clearTimeout(timer)
    signal.removeEventListener("abort", abort)
    stopScope()
    stopDeletion()
    stopAuth()
  }
}
