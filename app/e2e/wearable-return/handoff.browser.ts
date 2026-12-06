import { expect, test, type BrowserContext, type Page } from "@playwright/test"
import { createHash } from "node:crypto"
import type * as Handoff from "../../src/domain/account/wearable-oauth-handoff"

declare global {
  interface Window {
    handoff: typeof Handoff
    received?: Array<{ state: string; code: string | null }>
  }
}

const fixture = "/e2e/wearable-return/fixture.html"
const owner = "938f9efa-7cea-467b-a9a6-54543a8b0a67"
const session = "a890874a-1891-4156-acce-6f6a7645d220"
const state = "a".repeat(43)
const unrelated = "b".repeat(43)
const code = "fixture-provider-code"
const marker = "trainoracle.coros-connect.v1"
const key = "sb_publishable_wearable_return_fixture_only"
const jwt = `eyJhbGciOiJIUzI1NiJ9.${Buffer.from(JSON.stringify({ sub: owner, session_id: session })).toString("base64url")}.fixture`

async function load(page: Page, baseURL: string) {
  await page.goto(baseURL + fixture)
  await page.waitForFunction(() => !!window.handoff)
}

async function mockRpc(context: BrowserContext, slots: Map<string, string | null>, authenticated: boolean, traffic: string[]) {
  await context.route("https://fixture.supabase.co/**", async route => {
    const request = route.request()
    const headers = { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "POST, OPTIONS" }
    if (request.method() === "OPTIONS") return route.fulfill({ status: 204, headers })
    const action = new URL(request.url()).pathname.split("/").at(-1)
    const body = request.postDataJSON()
    traffic.push(JSON.stringify({ action, body }))
    const slot = body.p_provider + ":" + body.p_digest
    if (action === "deposit_wearable_oauth_return") {
      if (request.headers().authorization || request.headers().apikey !== key) {
        return route.fulfill({ status: 403, headers })
      }
      if (slots.get(slot) === null) slots.set(slot, body.p_envelope)
      return route.fulfill({ status: 200, json: null, headers })
    }
    if (request.headers().authorization !== "Bearer " + jwt || !authenticated) {
      return route.fulfill({ status: 401, headers })
    }
    if (action !== "arm_wearable_oauth_return" && action !== "read_wearable_oauth_return") return route.fulfill({ status: 404, headers })
    if (action === "arm_wearable_oauth_return") slots.set(slot, null)
    return route.fulfill({ status: 200, json: slots.get(slot) ?? null, headers })
  })
}

for (const { provider, denied } of [
  { provider: "coros", denied: false }, { provider: "coros", denied: true }, { provider: "garmin", denied: false },
] as const) {
  test(`separate contexts return a ${provider} ${denied ? "denial" : "code"} only to the signed-in original after reload`, async ({ browser, context, page, baseURL }) => {
    const attemptKey = provider === "coros" ? marker : "trainoracle.garmin.oauth.v1"
    const otherProvider = provider === "coros" ? "garmin" : "coros"
    const slots = new Map<string, string | null>(), traffic: string[] = []
    if (provider === "garmin") slots.set(provider + ":" + createHash("sha256").update(state).digest("hex"), null)
    await mockRpc(context, slots, true, traffic)
    await load(page, baseURL!)
    await page.evaluate(async ({ owner, state, attemptKey, jwt, provider }) => {
      const expiresAt = Date.now() + 300_000
      localStorage.setItem("trainoracle.auth.v1", JSON.stringify({
        access_token: jwt, refresh_token: "fixture-refresh", expires_at: Math.floor(expiresAt / 1000), user: { id: owner },
      }))
      if (!window.handoff.rememberWearableAttempt(attemptKey, JSON.stringify({ owner, state, expiresAt, revision: 4 }))) {
        throw new Error("attempt could not be stored")
      }
      if (provider === "coros") await window.handoff.armWearableReturn(provider, state, expiresAt)
      sessionStorage.clear()
    }, { owner, state, attemptKey, jwt, provider })

    const external = await browser.newContext()
    try {
      await mockRpc(external, slots, false, traffic)
      const callback = await external.newPage()
      await load(callback, baseURL!)
      const returnResult = await callback.evaluate(async ({ state, code, denied, provider }) => {
        if (sessionStorage.length || localStorage.length) throw new Error("callback context should have no storage")
        const parameters = "state=" + state + (denied ? "&error=access_denied" : "&code=" + code)
        const returnPath = provider === "coros" ? "/?coros_callback=1#" : "/?garmin_callback=1&"
        history.replaceState(null, "", returnPath + parameters)
        const payload = window.handoff.captureExternalWearableReturn(true)
        if (!payload || payload === "invalid") throw new Error("callback not parsed")
        if (location.search || location.hash) throw new Error("callback was not scrubbed before depositing")
        await window.handoff.depositWearableReturn(payload)
        await window.handoff.depositWearableReturn({ ...payload, code: "duplicate-delivery-code" })
        const canFinish = await window.handoff.canFinishWearableReturnHere(payload, new AbortController().signal)
        return { provider: payload.provider, canFinish, clean: !(sessionStorage.length || localStorage.length) }
      }, { state, code, denied, provider })
      expect(returnResult).toEqual({ provider, canFinish: false, clean: true })
    } finally {
      await external.close()
    }

    const sharedTab = await context.newPage()
    try {
      await load(sharedTab, baseURL!)
      const sharedResult = await sharedTab.evaluate(async ({ state, code, denied, provider }) => {
        const parameters = "state=" + state + (denied ? "&error=access_denied" : "&code=" + code)
        const returnPath = provider === "coros" ? "/?coros_callback=1#" : "/?garmin_callback=1&"
        history.replaceState(null, "", returnPath + parameters)
        const payload = window.handoff.captureExternalWearableReturn(true)
        if (!payload || payload === "invalid") throw new Error("new-tab callback not parsed")
        await window.handoff.depositWearableReturn(payload)
        const signal = new AbortController().signal
        return {
          clean: !location.search && !location.hash,
          matched: await window.handoff.canFinishWearableReturnHere(payload, signal),
          mismatched: await window.handoff.canFinishWearableReturnHere({ ...payload, code: "different-code" }, signal),
        }
      }, { state, code, denied, provider })
      expect(sharedResult).toEqual({ clean: true, matched: true, mismatched: false })
    } finally {
      await sharedTab.close()
    }

    await page.reload()
    await page.waitForFunction(() => !!window.handoff)
    await page.evaluate(({ attemptKey, provider, otherProvider, state }) => {
      if (!window.handoff.hasPendingWearableReturn()) throw new Error("cold startup lost pending marker")
      const currentState = () => JSON.parse(window.handoff.readWearableAttempt(attemptKey) ?? "{}").state ?? null
      window.received = []
      window.handoff.watchWearableReturn(otherProvider, () => state, (_state, _code) => {
        throw new Error("return reached the other provider")
      })
      window.handoff.watchWearableReturn(provider, currentState, (state, code) => {
        window.handoff.forgetWearableAttempt(attemptKey, state)
        window.received?.push({ state, code })
      })
    }, { attemptKey, provider, otherProvider, state })
    await expect.poll(() => page.evaluate(() => window.received)).toEqual([{ state, code: denied ? null : code }])
    expect(traffic.join()).not.toContain(code)
    expect(traffic.join()).not.toContain(state)
    expect(await page.evaluate(() => ({ storage: JSON.stringify([localStorage, sessionStorage]), pending: window.handoff.hasPendingWearableReturn() })))
      .toEqual({ storage: expect.not.stringContaining(code), pending: false })
    expect(traffic.some(call => call.includes(`"p_provider":"${otherProvider}"`))).toBe(true)
  })
}

test("same-tab routing, duplicate state, expired state and mixed providers", async ({ page, baseURL }) => {
  await load(page, baseURL!)
  const result = await page.evaluate(({ owner, marker, state, unrelated, code }) => {
    const setAttempt = (expiresAt: number) => window.handoff.rememberWearableAttempt(marker, JSON.stringify({ owner, state, expiresAt, revision: 4 }))
    const capture = (url: string) => {
      history.replaceState(null, "", url)
      return window.handoff.captureExternalWearableReturn(true)
    }
    setAttempt(Date.now() + 300_000)
    const sameTab = capture("/?coros_callback=1#state=" + state + "&code=" + code)
    const duplicate = capture("/?coros_callback=1#state=" + state + "&state=" + unrelated + "&code=" + code)
    const scrubbedDuplicate = !location.search && !location.hash
    const mixed = capture("/?coros_callback=1&garmin_callback=1#state=" + state + "&code=" + code)
    const shortState = capture("/?coros_callback=1#state=invalid&code=" + code)
    setAttempt(Date.now() - 1)
    const expired = capture("/?coros_callback=1#state=" + state + "&code=" + code)
    return { sameTab, duplicate, scrubbedDuplicate, mixed, shortState, expired: expired !== null, pending: window.handoff.hasPendingWearableReturn() }
  }, { owner, marker, state, unrelated, code })
  expect(result).toEqual({ sameTab: null, duplicate: "invalid", scrubbedDuplicate: true, mixed: "invalid", shortState: "invalid", expired: true, pending: false })
})
