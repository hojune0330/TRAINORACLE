import { accountConfig } from "./config"
import { supabase } from "./supabase-client"

type Provider = "garmin" | "coros"
type Return = { provider: Provider; state: string; code: string | null }
const keys = { garmin: "trainoracle.garmin.oauth.v1", coros: "trainoracle.coros-connect.v1" }
const statePattern = /^[a-zA-Z0-9_-]{43}$/u
const resumeEvent = "trainoracle:oauth-resume"
export const wearableWakeUrl = "io.trainoracle.app://oauth/return"

function validCode(provider: Provider, code: unknown): code is string {
  return typeof code === "string" && /^[\x21-\x7e]+$/u.test(code) && code.length <= (provider === "garmin" ? 2048 : 4096)
}

function entry(storage: "sessionStorage" | "localStorage", key: string) {
  try {
    const raw = window[storage].getItem(key)
    if (!raw) return null
    const attempt = JSON.parse(raw)
    const expiry = typeof attempt.expiresAt === "number" ? attempt.expiresAt : Date.parse(attempt.expiresAt)
    if (!statePattern.test(attempt.state) || typeof attempt.owner !== "string" || !Number.isFinite(expiry)
      || expiry <= Date.now() || expiry > Date.now() + 660000) {
      window[storage].removeItem(key)
      return null
    }
    return { raw, state: String(attempt.state) }
  } catch { return null }
}

export function rememberWearableAttempt(key: string, raw: string): boolean {
  let saved = false
  for (const name of ["sessionStorage", "localStorage"] as const) {
    try { window[name].setItem(key, raw); saved ||= window[name].getItem(key) === raw } catch { /* private browsing */ }
  }
  if (saved) window.dispatchEvent(new Event(resumeEvent))
  return saved
}

export function readWearableAttempt(key: string): string | null {
  return entry("localStorage", key)?.raw ?? entry("sessionStorage", key)?.raw ?? null
}

export function forgetWearableAttempt(key: string, state: string): void {
  for (const name of ["sessionStorage", "localStorage"] as const) {
    try { if (entry(name, key)?.state === state) window[name].removeItem(key) } catch { /* access may be revoked */ }
  }
}

export function hasPendingWearableReturn(forReturn?: Pick<Return, "provider" | "state">): boolean {
  if (!forReturn) return Object.values(keys).some(key => readWearableAttempt(key) !== null)
  // A different provider or an abandoned attempt in Safari must never hide
  // the button that wakes the app that owns this return.
  const key = keys[forReturn.provider]
  const attempt = entry("localStorage", key) ?? entry("sessionStorage", key)
  return attempt?.state === forReturn.state
}

export async function openWearableAuthorization(url: string): Promise<void> {
  const native = (window as Window & { trainOracleOAuth?: { openAuthorization(url: string): Promise<void> } }).trainOracleOAuth
  if (native) await native.openAuthorization(url)
  else window.location.assign(url)
}

// The registered HTTPS URL can land in Safari with no access to the app's
// cookies or storage. That page can only deposit into an already pending slot.
export function captureExternalWearableReturn(corosEnabled: boolean): Return | "invalid" | null {
  const url = new URL(window.location.href)
  const providers = (["garmin", "coros"] as const).filter(p => url.searchParams.has(p + "_callback"))
  const provider = providers[0]
  if (!provider) return null
  const params = provider === "coros" ? new URLSearchParams(url.hash.slice(1)) : url.searchParams
  const state = params.get("state") ?? "", codes = params.getAll("code"), errors = params.getAll("error")
  const valid = url.pathname === "/" && providers.length === 1 && url.searchParams.getAll(provider + "_callback").length === 1
    && url.searchParams.get(provider + "_callback") === "1" && (provider !== "coros" || corosEnabled)
    && params.getAll("state").length === 1 && statePattern.test(state)
    && ((codes.length === 1 && validCode(provider, codes[0]) && !errors.length)
      || (!codes.length && errors.length === 1 && errors[0] === "access_denied"))
  if (valid && entry("sessionStorage", keys[provider])?.state === state) return null
  for (const k of ["garmin_callback", "coros_callback", "code", "state", "error", "error_description", "error_uri"]) url.searchParams.delete(k)
  url.hash = ""
  window.history.replaceState(window.history.state, "", url.href)
  return valid ? { provider, state, code: codes[0] ?? null } : "invalid"
}

async function hash(value: string) {
  return new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value)))
}
async function digest(state: string) {
  return Array.from(await hash(state), byte => byte.toString(16).padStart(2, "0")).join("")
}
async function envelopeKey(provider: Provider, state: string) {
  // The lookup digest stored in SQL cannot be used to decrypt the response.
  return crypto.subtle.importKey("raw", await hash("trainoracle:wearable-return:v1:" + provider + ":" + state), "AES-GCM", false, ["encrypt", "decrypt"])
}
export async function depositWearableReturn(value: Return): Promise<void> {
  const config = accountConfig()
  if (!config) throw new Error("RETURN_UNAVAILABLE")
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const key = await envelopeKey(value.provider, value.state)
  const bytes = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, new TextEncoder().encode(value.code === null ? "0" : "1" + value.code))
  const envelope = btoa(String.fromCharCode(...iv, ...new Uint8Array(bytes))).replace(/\+/gu, "-").replace(/\//gu, "_").replace(/=+$/u, "")
  const response = await fetch(new URL("/rest/v1/rpc/deposit_wearable_oauth_return", config.url), {
    method: "POST", credentials: "omit", redirect: "error", cache: "no-store", referrerPolicy: "no-referrer", keepalive: true,
    headers: { apikey: config.anonKey, "Content-Type": "application/json" },
    signal: AbortSignal.timeout(15000),
    body: JSON.stringify({ p_provider: value.provider, p_digest: await digest(value.state), p_envelope: envelope }),
  })
  if (!response.ok) throw new Error("RETURN_UNAVAILABLE")
}

export async function armWearableReturn(provider: "coros", state: string, expiresAt: number): Promise<void> {
  const client = await supabase()
  if (!client) throw new Error("RETURN_UNAVAILABLE")
  const { error } = await client.rpc("arm_wearable_oauth_return", {
    p_provider: provider, p_digest: await digest(state), p_expires_at: new Date(expiresAt).toISOString(),
  }).abortSignal(AbortSignal.timeout(15000))
  if (error) throw new Error("RETURN_UNAVAILABLE")
}

async function pickup(provider: Provider, state: string, signal: AbortSignal): Promise<Return | null> {
  const client = await supabase()
  if (!client || signal.aborted) return null
  const { data, error } = await client.rpc("read_wearable_oauth_return", {
    p_provider: provider, p_digest: await digest(state),
  }).abortSignal(signal)
  if (error || typeof data !== "string" || !/^[a-zA-Z0-9_-]{39,8192}$/u.test(data)) return null
  const packed = Uint8Array.from(atob(data.replace(/-/gu, "+").replace(/_/gu, "/")), c => c.charCodeAt(0))
  const bytes = await crypto.subtle.decrypt({ name: "AES-GCM", iv: packed.slice(0, 12) }, await envelopeKey(provider, state), packed.slice(12))
  const payload = new TextDecoder().decode(bytes)
  if (payload === "0") return { provider, state, code: null }
  const code = payload.slice(1)
  return payload.startsWith("1") && validCode(provider, code) ? { provider, state, code } : null
}

// A second tab may already share the initiating login. Prove that with a
// scoped read before switching it to the normal connection screen. A Safari
// partition that has only the callback stays on the return-to-app screen.
export async function canFinishWearableReturnHere(value: Return, signal: AbortSignal): Promise<boolean> {
  if (entry("localStorage", keys[value.provider])?.state !== value.state) return false
  const recovered = await pickup(value.provider, value.state, signal)
  return !signal.aborted && recovered !== null && recovered.code === value.code
}

export function watchWearableReturn(provider: Provider, getState: () => string | null, receive: (state: string, code: string | null) => void): () => void {
  let stopped = false, inFlight = false, delivered = ""
  let timer: number | undefined
  let controller: AbortController | null = null
  async function check() {
    if (stopped || inFlight) return
    window.clearTimeout(timer)
    const state = getState()
    if (document.hidden || !state || state === delivered) return
    inFlight = true
    controller = new AbortController()
    const deadline = window.setTimeout(() => controller?.abort(), 10000)
    try {
      const result = await pickup(provider, state, controller.signal)
      if (result && !stopped && state === getState()) {
        delivered = state
        receive(state, result.code)
      }
    } catch { /* A suspended WebView or a transient outage may retry on resume. */ }
    finally {
      window.clearTimeout(deadline)
      inFlight = false
      if (!stopped && !document.hidden && getState() && getState() !== delivered) timer = window.setTimeout(check, 6000)
    }
  }
  const events = ["pageshow", "focus", resumeEvent, "online", "storage"]
  events.forEach(name => window.addEventListener(name, check))
  document.addEventListener("visibilitychange", check)
  void check()
  return () => {
    stopped = true; controller?.abort(); window.clearTimeout(timer)
    events.forEach(name => window.removeEventListener(name, check))
    document.removeEventListener("visibilitychange", check)
  }
}
