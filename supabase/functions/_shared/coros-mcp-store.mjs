import { isCorosServerRuntime } from './coros-runtime.mjs'

// Server-only COROS OAuth state. Supabase RPCs serialize the revision-bound CAS
// with storage withdrawal/deletion. Only encrypted state leaves this module.
const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/u
const MAX_CIPHERTEXT = 65536
const MAX_ATTEMPTS = 5
const encoder = new TextEncoder()
const decoder = new TextDecoder('utf-8', { fatal: true })
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value)
const fail = code => new Error('COROS_OAUTH_' + code)
const channelNames = new Set(['AUTH_OAUTH', 'AUTH_PASSWORDLESS', 'AUTH_PASSWORD'])
const isUuid = value => typeof value === 'string' && UUID.test(value)
const validRevision = value => Number.isSafeInteger(value) && value >= 1 && value <= 9007199254740990

function base64(bytes) {
  // Avoid argument limits and retain compatibility with Deno and Node.
  let binary = ''
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return btoa(binary)
}

function decodeBase64(value, maxLength) {
  if (typeof value !== 'string' || value.length > maxLength || value.length % 4 !== 0
    || !/^[A-Za-z0-9+/]+={0,2}$/u.test(value)) throw fail('STORE_INVALID')
  const bytes = Uint8Array.from(atob(value), char => char.charCodeAt(0))
  if (base64(bytes) !== value) throw fail('STORE_INVALID')
  return bytes
}

async function rpc(client, method, input) {
  let response
  try { response = await client.rpc(method, input) }
  catch { throw fail('FAILED') }
  if (response?.error?.code === 'P0001' && response.error.message === 'COROS_MCP_DISABLED') throw fail('DISABLED')
  if (response?.error?.code === '42501') throw fail('ACCESS_DENIED')
  if (!object(response) || response.error) throw fail('FAILED')
  return response.data
}

function isFreshEmpty(record) {
  // status() on an account without a link must not create retained state.
  return Object.keys(record).length === 7 && record.generation === 0
    && record.status === 'disconnected' && record.region === null && record.client === null
    && record.pending === null && record.credential === null && record.operation === null
}

export async function createCorosMcpStore({ client, service, ownerId, sessionId, key, revision } = {}) {
  if (!isCorosServerRuntime()) throw fail('SERVER_ONLY')
  if (typeof client?.rpc !== 'function' || typeof service?.rpc !== 'function'
    || !isUuid(ownerId) || !isUuid(sessionId) || !validRevision(revision)) throw fail('INVALID_CONFIG')
  let material, raw
  try {
    raw = decodeBase64(key, 44)
    if (raw.byteLength !== 32) throw fail('INVALID_CONFIG')
    material = await crypto.subtle.importKey('raw', raw, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt'])
  } catch { throw fail('INVALID_CONFIG') }
  finally { raw?.fill(0) }
  const owner = { p_owner: ownerId, p_session: sessionId, p_revision: revision }
  function checkAccount(accountId) {
    if (accountId !== ownerId) throw fail('ACCESS_DENIED')
  }
  async function access(mode, expected = null, envelope = null, pending = null) {
    const channels = await rpc(client, 'authorize_coros_mcp_state', owner)
    if (!Array.isArray(channels) || !channels.length || channels.length > 3
      || new Set(channels).size !== channels.length || !channels.every(name => channelNames.has(name))) {
      throw fail('ACCESS_DENIED')
    }
    const write = {
      ...owner, p_channels: channels, p_expected: expected,
      p_version: envelope?.version ?? null, p_iv: envelope?.iv ?? null, p_ciphertext: envelope?.ciphertext ?? null,
    }
    if (pending) {
      const hashed = new Uint8Array(await crypto.subtle.digest('SHA-256', encoder.encode(pending.state)))
      const digest = Array.from(hashed, byte => byte.toString(16).padStart(2, '0')).join('')
      return rpc(service, 'store_coros_mcp_oauth_return', {
        ...write, p_digest: digest, p_expires_at: new Date(pending.expiresAt).toISOString(),
      })
    }
    return rpc(service, 'access_coros_mcp_state', { ...write, p_mode: mode })
  }
  const aad = version => encoder.encode(JSON.stringify(['TrainOracle', 'COROS_MCP', 1, ownerId, revision, version]))
  async function readSnapshot() {
    const row = await access('read')
    if (!object(row)) throw fail('STORE_INVALID')
    if (row.version === null && Object.keys(row).length === 1) return { version: null, record: null, plain: null }
    if (!isUuid(row.version)) throw fail('STORE_INVALID')
    try {
      const iv = decodeBase64(row.iv, 16)
      const bytes = decodeBase64(row.ciphertext, MAX_CIPHERTEXT)
      if (iv.byteLength !== 12 || bytes.byteLength < 17) throw fail('STORE_INVALID')
      const plain = decoder.decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv,
        additionalData: aad(row.version), tagLength: 128 }, material, bytes))
      const record = JSON.parse(plain)
      if (!object(record)) throw fail('STORE_INVALID')
      return { version: row.version, record, plain }
    } catch { throw fail('STORE_INVALID') }
  }
  async function encrypt(plain) {
    const encoded = encoder.encode(plain)
    if (encoded.byteLength > MAX_CIPHERTEXT * 3 / 4 - 16) throw fail('STORE_INVALID')
    try {
      const version = crypto.randomUUID()
      const iv = crypto.getRandomValues(new Uint8Array(12))
      const encrypted = await crypto.subtle.encrypt({ name: 'AES-GCM', iv,
        additionalData: aad(version), tagLength: 128 }, material, encoded)
      return { version, iv: base64(iv), ciphertext: base64(new Uint8Array(encrypted)) }
    } catch { throw fail('FAILED') }
    finally { encoded.fill(0) }
  }
  return Object.freeze({
    async read(accountId) {
      checkAccount(accountId)
      return (await readSnapshot()).record
    },
    async atomic(accountId, fn) {
      checkAccount(accountId)
      if (typeof fn !== 'function') throw fail('STORE_INVALID')
      for (let i = 0; i < MAX_ATTEMPTS; i++) {
        const snapshot = await readSnapshot()
        // Pure synchronous reducer. It may be re-evaluated on CAS contention.
        // Never re-run the OAuth network call as part of a retry.
        const next = fn(snapshot.record)
        if (!object(next) || !object(next.record)) throw fail('STORE_INVALID')
        let plain
        try { plain = JSON.stringify(next.record) } catch { throw fail('STORE_INVALID') }
        if (typeof plain !== 'string') throw fail('STORE_INVALID')
        if (plain === snapshot.plain || (snapshot.version === null && isFreshEmpty(next.record))) return next.result
        const pending = next.record.status === 'authorizing' && next.record.pending?.sessionId === sessionId
          ? next.record.pending : null
        const response = await access('cas', snapshot.version, await encrypt(plain), pending)
        if (response?.ok === true) return next.result
        if (response?.ok !== false) throw fail('STORE_INVALID')
      }
      throw fail('BUSY')
    },
  })
}
