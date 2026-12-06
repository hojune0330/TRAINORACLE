import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { createCorosMcpStore } from '../functions/_shared/coros-mcp-store.mjs'

const A='a1111111-1111-4111-8111-111111111111', B='b2222222-2222-4222-8222-222222222222'
const SA='a3333333-3333-4333-8333-333333333333'
const key = Buffer.alloc(32,173).toString('base64')
const empty = () => ({generation:0,status:'disconnected',region:null,client:null,pending:null,credential:null,operation:null})
const pending = () => ({...empty(),generation:1,status:'authorizing',pending:{verifier:'synthetic-verifier'}})
const denied = { data:null,error:{code:'42501',message:'DO_NOT_LEAK'} }
function fixture({ initial = null, acceptCas = true } = {}) {
  let state=initial, writes=0, conflicts=0, authReads=0, actions=0, authorized=true
  const registered=[]
  const config = {
    client: { rpc: async (fn,args) => {
      assert.equal(fn, 'authorize_coros_mcp_state')
      assert.deepEqual(Object.keys(args).sort(),['p_owner','p_revision','p_session'])
      authReads++
      return authorized ? {data:['AUTH_OAUTH'],error:null} : denied
    } },
    service: { rpc: async (fn,args) => {
      assert.ok(['access_coros_mcp_state','store_coros_mcp_oauth_return'].includes(fn))
      assert.deepEqual(args.p_channels,['AUTH_OAUTH'])
      actions++
      if (!authorized) return denied
      if(args.p_mode==='read') return {data:state ?? {version:null},error:null}
      if (fn === 'access_coros_mcp_state') assert.equal(args.p_mode,'cas')
      if(!acceptCas || (state?.version ?? null)!==args.p_expected) { conflicts++; return {data:{ok:false},error:null} }
      if (fn === 'store_coros_mcp_oauth_return') registered.push(args)
      writes++
      state={version:args.p_version,iv:args.p_iv,ciphertext:args.p_ciphertext}
      return {data:{ok:true},error:null}
    } }, ownerId:A,sessionId:SA,revision:1,key,
  }
  return {config, registered, setAuthorized(value){authorized=value}, snapshot:()=>state,
    counts:()=>({writes,conflicts,authReads,actions})}
}

test('initial and unchanged reads authorize each time, never create or write data', async()=>{
  const db=fixture()
  const store=await createCorosMcpStore(db.config)
  assert.equal(await store.read(A),null)
  assert.equal(await store.atomic(A,()=>({record:empty(),result:'local-only'})),'local-only')
  const expected=pending()
  assert.equal(await store.atomic(A,()=>({record:expected,result:'pending'})),'pending')
  assert.deepEqual(await store.read(A),expected)
  assert.equal(await store.atomic(A,record=>({record,result:record.generation})),1)
  assert.deepEqual(db.counts(),{writes:1,conflicts:0,authReads:6,actions:6})
  const write=db.snapshot()
  assert.equal(write.iv.length,16)
  assert.match(write.ciphertext,/^[A-Za-z0-9+/]+={0,2}$/u)
  assert.equal(JSON.stringify(write).includes('synthetic-verifier'),false)
  assert.deepEqual(Object.keys(write).sort(),['ciphertext','iv','version'])
})

test('ciphertext and version are bound to the account, consent revision and key',async()=>{
  const db=fixture()
  const store=await createCorosMcpStore(db.config)
  await store.atomic(A,()=>({record:pending()}))
  const encrypted=db.snapshot()
  for(const [config,row] of [
    [{ownerId:B},encrypted],
    [{revision:2},encrypted],
    [{key:Buffer.alloc(32,189).toString('base64')},encrypted],
    [{},{...encrypted,version:crypto.randomUUID()}],
    [{},{...encrypted,iv:Buffer.alloc(12,2).toString('base64')}],
  ]) {
    const bad=fixture({initial:row})
    const reader=await createCorosMcpStore({...bad.config,...config})
    await assert.rejects(reader.read(config.ownerId??A),{message:'COROS_OAUTH_STORE_INVALID'})
  }
})

test('conflicts are retried across independent factories without lost writes',async()=>{
  const db=fixture()
  const p=await createCorosMcpStore(db.config)
  const q=await createCorosMcpStore(db.config)
  const increment=record=>{const generation=(record?.generation??0)+1;return {record:{...pending(),generation},result:generation}}
  const results=await Promise.all([p.atomic(A,increment),q.atomic(A,increment)])
  assert.deepEqual(results.sort(),[1,2])
  assert.equal((await p.read(A)).generation,2)
  assert.equal(db.counts().writes,2)
  assert.ok(db.counts().conflicts>=1)
})

test('contention has a bounded outcome; a reducer cannot bypass the account owner',async()=>{
  const db=fixture({acceptCas:false})
  const store=await createCorosMcpStore(db.config)
  await assert.rejects(store.atomic(B,()=>assert.fail('reducer was invoked')),{message:'COROS_OAUTH_ACCESS_DENIED'})
  assert.equal(db.counts().actions,0)
  await assert.rejects(store.atomic(A,()=>({record:pending()})),{message:'COROS_OAUTH_BUSY'})
  assert.equal(db.counts().conflicts,5)
})

test('withdrawal between read and CAS denies without rerunning or disclosing errors',async()=>{
  const db=fixture()
  const store=await createCorosMcpStore(db.config)
  await assert.rejects(store.atomic(A,()=>{
    db.setAuthorized(false)
    return {record:pending()}
  }),{message:'COROS_OAUTH_ACCESS_DENIED'})
  assert.equal(db.counts().writes,0)
  await assert.rejects(store.read(A),{message:'COROS_OAUTH_ACCESS_DENIED'})
})

test('bad key/revision and oversized ciphertext candidates are rejected',async()=>{
  const db=fixture()
  await assert.rejects(createCorosMcpStore({...db.config,key:key.slice(0,-1)}),{message:'COROS_OAUTH_INVALID_CONFIG'})
  await assert.rejects(createCorosMcpStore({...db.config,revision:0}),{message:'COROS_OAUTH_INVALID_CONFIG'})
  const store=await createCorosMcpStore(db.config)
  await assert.rejects(store.atomic(A,()=>({record:{oversized:'x'.repeat(50000)}})),{message:'COROS_OAUTH_STORE_INVALID'})
  assert.equal(db.counts().writes,0)
})

test('only the allowlisted rollout-off database error is distinguished from a transient failure',async()=>{
  const db=fixture()
  const client={rpc:async()=>({error:{code:'P0001',message:'COROS_MCP_DISABLED'}})}
  const store=await createCorosMcpStore({...db.config,client})
  await assert.rejects(store.read(A),{message:'COROS_OAUTH_DISABLED'})
  const service={rpc:async()=>({error:{code:'P0001',message:'SYNTHETIC_PRIVATE_DETAILS'}})}
  const storeWithServiceError=await createCorosMcpStore({...db.config,service})
  await assert.rejects(storeWithServiceError.read(A),{message:'COROS_OAUTH_FAILED'})
})

test('authorizing CAS only sends the digest of the new pending state with original session and expiry',async()=>{
  const db=fixture()
  const store=await createCorosMcpStore(db.config)
  const state='a'.repeat(43)
  const expiresAt=Date.now()+300000
  const authorization={...pending(),pending:{state,expiresAt,sessionId:SA,verifier:'synthetic-verifier'}}
  await store.atomic(A,()=>({record:authorization}))
  await store.atomic(A,record=>({record}))
  assert.equal(db.registered.length,1)
  const bind=db.registered[0]
  assert.equal(bind.p_owner,A)
  assert.equal(bind.p_session,SA)
  assert.equal(bind.p_digest,createHash('sha256').update(state).digest('hex'))
  assert.equal(bind.p_expires_at,new Date(expiresAt).toISOString())
  assert.equal(JSON.stringify(bind).includes(state),false)
  assert.equal(JSON.stringify(bind).includes('synthetic-verifier'),false)
});