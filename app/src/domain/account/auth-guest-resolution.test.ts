import { beforeEach, expect, it, vi } from "vitest"
const mocks = vi.hoisted(() => ({ client: vi.fn(), user: vi.fn(), session: vi.fn(), subscribe: vi.fn() }))
vi.mock("./supabase-client", () => ({ supabase: mocks.client }))
import { currentUser, onAuthChange } from "./auth"

beforeEach(() => {
  vi.resetAllMocks()
  mocks.client.mockResolvedValue({ auth: { getUser: mocks.user, getSession: mocks.session, onAuthStateChange: mocks.subscribe } })
  mocks.user.mockResolvedValue({ data: { user: null }, error: null })
  // A populated local cache must neither identify the user nor rescue a failed server read.
  mocks.session.mockResolvedValue({ data: { session: { user: { id: "cached-unverified-user" } } }, error: null })
  mocks.subscribe.mockReturnValue({ data: { subscription: { unsubscribe: vi.fn() } } })
})

it("returns guest only after a successful server user read with no user", async () => {
  expect(await currentUser({ throwOnFailure: true })).toBeNull()
  expect(mocks.user).toHaveBeenCalledOnce()
  expect(mocks.session).not.toHaveBeenCalled()
})

it("returns the server-verified identity rather than a different cached user", async () => {
  mocks.user.mockResolvedValue({ data: { user: { id: "verified-user", email: "verified@example.invalid", app_metadata: { provider: "email" } } }, error: null })
  await expect(currentUser({ throwOnFailure: true })).resolves.toEqual({ id: "verified-user", email: "verified@example.invalid", phone: null, provider: "email" })
  expect(mocks.user).toHaveBeenCalledOnce()
  expect(mocks.session).not.toHaveBeenCalled()
})

it.each(["response", "rejected", "client", "disabled"])("strict reads fail closed on %s failure while old callers remain compatible", async kind => {
  if (kind === "response") mocks.user.mockResolvedValue({ data: { user: { id: "unverified-user" } }, error: { message: "private error" } })
  if (kind === "rejected") mocks.user.mockRejectedValue(new Error("private error"))
  if (kind === "client") mocks.client.mockRejectedValue(new Error("private error"))
  if (kind === "disabled") mocks.client.mockResolvedValue(null)
  await expect(currentUser({ throwOnFailure: true })).rejects.toThrow("AUTH_UNAVAILABLE")
  await expect(currentUser()).resolves.toBeNull()
  expect(mocks.user).toHaveBeenCalledTimes(kind === "response" || kind === "rejected" ? 2 : 0)
  expect(mocks.session).not.toHaveBeenCalled()
})

it("does not let INITIAL_SESSION null override strict failure; explicit sign-out is accepted", async () => {
  const listener = vi.fn()
  const unsubscribe = onAuthChange(listener, { ignoreInitialSession: true })
  await Promise.resolve()
  const callback = mocks.subscribe.mock.calls[0]![0]
  callback("INITIAL_SESSION", null)
  expect(listener).not.toHaveBeenCalled()
  callback("SIGNED_OUT", null)
  expect(listener).toHaveBeenCalledWith(null)
  unsubscribe()
  callback("SIGNED_OUT", null)
  expect(listener).toHaveBeenCalledTimes(1)
})

it("reports a repeated sign-in before the ordinary listener without suppressing either event", async () => {
  const calls: string[] = []
  const stop = onAuthChange(user => calls.push(`listener:${user?.id}`), { onRepeatedSignIn: owner => calls.push(`repeat:${owner}`) })
  await Promise.resolve()
  const callback = mocks.subscribe.mock.calls[0]![0]
  const session = { user: { id: "owner-a" }, access_token: "synthetic-token", expires_at: Math.floor(Date.now() / 1000) + 600 }
  callback("INITIAL_SESSION", session)
  callback("SIGNED_IN", session)
  callback("SIGNED_IN", session)
  expect(calls).toEqual(["listener:owner-a", "repeat:owner-a", "listener:owner-a", "repeat:owner-a", "listener:owner-a"])
  stop()
  callback("SIGNED_IN", session)
  expect(calls).toHaveLength(5)
})

it("isolates subscriptions, remembers an ignored initial event, and never lets a callback error suppress revalidation", async () => {
  const listener = vi.fn(), other = vi.fn(), repeated = vi.fn(() => { throw new Error("synthetic callback failure") })
  const stop = onAuthChange(listener, { ignoreInitialSession: true, onRepeatedSignIn: repeated })
  const stopOther = onAuthChange(other)
  await Promise.resolve()
  const callback = mocks.subscribe.mock.calls[0]![0], otherCallback = mocks.subscribe.mock.calls[1]![0]
  const session = { user: { id: "owner-a" }, access_token: "synthetic-token", expires_at: Math.floor(Date.now() / 1000) + 600 }
  callback("INITIAL_SESSION", session)
  expect(listener).not.toHaveBeenCalled()
  otherCallback("SIGNED_IN", session)
  callback("SIGNED_IN", session)
  expect(repeated).toHaveBeenCalledExactlyOnceWith("owner-a")
  expect(listener).toHaveBeenCalledOnce()
  expect(other).toHaveBeenCalledOnce()
  stop(); stopOther()
})

type SessionFixture = { user: { id: string }; access_token: string; expires_at: number }
it.each([
  ["changed owner", (s: SessionFixture) => ["SIGNED_IN", { ...s, user: { id: "owner-b" } }]],
  ["changed access token", (s: SessionFixture) => ["SIGNED_IN", { ...s, access_token: "other-token" }]],
  ["changed expiry", (s: SessionFixture) => ["SIGNED_IN", { ...s, expires_at: s.expires_at + 1 }]],
  ["missing token", (s: SessionFixture) => ["SIGNED_IN", { ...s, access_token: "" }]],
  ["missing owner", (s: SessionFixture) => ["SIGNED_IN", { ...s, user: { id: "" } }]],
  ["expired session", (s: SessionFixture) => ["SIGNED_IN", { ...s, expires_at: Math.floor(Date.now() / 1000) - 1 }]],
  ["other event", (s: SessionFixture) => ["TOKEN_REFRESHED", s]],
  ["sign out", () => ["SIGNED_OUT", null]],
])("does not treat %s as a repeated sign-in", async (_name, event) => {
  const listener = vi.fn(), repeated = vi.fn()
  const stop = onAuthChange(listener, { onRepeatedSignIn: repeated })
  await Promise.resolve()
  const callback = mocks.subscribe.mock.calls[0]![0]
  const session = { user: { id: "owner-a" }, access_token: "synthetic-token", expires_at: Math.floor(Date.now() / 1000) + 600 }
  callback("INITIAL_SESSION", session)
  const [kind, value] = event(session)
  callback(kind, value)
  expect(repeated).not.toHaveBeenCalled()
  expect(listener).toHaveBeenCalledTimes(2)
  stop()
})

it("forgets prior identity after sign-out or another auth event", async () => {
  const listener = vi.fn(), repeated = vi.fn()
  const stop = onAuthChange(listener, { onRepeatedSignIn: repeated })
  await Promise.resolve()
  const callback = mocks.subscribe.mock.calls[0]![0]
  const session = { user: { id: "owner-a" }, access_token: "synthetic-token", expires_at: Math.floor(Date.now() / 1000) + 600 }
  callback("INITIAL_SESSION", session); callback("SIGNED_OUT", null); callback("SIGNED_IN", session)
  callback("TOKEN_REFRESHED", session); callback("SIGNED_IN", session)
  expect(repeated).not.toHaveBeenCalled()
  expect(listener).toHaveBeenCalledTimes(5)
  stop()
})
