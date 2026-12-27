import test from 'node:test'
import { createCorosMcpStore } from '../functions/_shared/coros-mcp-store.mjs'
import { createCorosMcpOAuth } from '../functions/_shared/coros-mcp-oauth.mjs'
import { createCorosMcpReadClient } from '../functions/_shared/coros-mcp.mjs'
import assert from 'node:assert/strict'
import { createCorosHandler,corosCallback,projectCorosRecords } from '../functions/_shared/coros-mcp-entry.mjs'

const site='https://trainoracle.io', redirectUri='https://project.supabase.co/functions/v1/coros-oauth-callback', eu='https://mcpeu.coros.com'
const ownerId='00000000-0000-4000-8000-000000000001',sessionId='00000000-0000-4000-8000-000000000002',otherSession='00000000-0000-4000-8000-000000000003'
const json=(x,headers={})=>Response.json(x,{headers})
const record={labelId:'test-activity',sportName:'Run',distanceM:5000,startedAt:'2026-12-01T14:00:01Z',description:'private note',location:'private route',heartRate:130}
const wrap=(result)=>({kind:'UNREVIEWED_PROVIDER_RESULT',provider:'COROS_MCP',result})
function harness({enabled=true,allowedNativeOrigins=[]}={}){
  const records=new Map(), calls=[], mock={auth:{ownerId,sessionId},scope:true,now:Date.parse('2026-12-05T17:00:00Z'),list:{structuredContent:{records:[record]}}}
  const store={read:async id=>{if(!mock.scope)throw Error('COROS_OAUTH_ACCESS_DENIED');return structuredClone(records.get(id))},atomic:async(id,reducer)=>{
    if(!mock.scope)throw Error('COROS_OAUTH_ACCESS_DENIED')
    const s=reducer(structuredClone(records.get(id))??null);records.set(id,s.record);return structuredClone(s.result)
  }}
  const fetchImpl=async(url,options)=>{
    assert.equal(new URL(url).origin,eu); assert.equal(options.redirect,'error')
    const path=new URL(url).pathname;calls.push(path)
    if(path==='/connect/register')return json({...JSON.parse(options.body),client_id:'unit-test-client'})
    if(path==='/oauth2/token')return json({access_token:'mock-only-access',refresh_token:'mock-only-refresh',expires_in:3600,token_type:'Bearer',scope:'mcp.tools'})
    if(path==='/oauth2/revoke')return new Response(null,{status:200})
    if(path.includes('oauth-protected-resource'))return json({resource:eu+'/mcp',authorization_servers:[eu]})
    if(path.includes('oauth-authorization-server'))return json({issuer:eu,authorization_endpoint:eu+'/oauth2/authorize',token_endpoint:eu+'/oauth2/token',registration_endpoint:eu+'/connect/register',revocation_endpoint:eu+'/oauth2/revoke',code_challenge_methods_supported:['S256'],response_types_supported:['code'],token_endpoint_auth_methods_supported:['none'],scopes_supported:['mcp.tools'],grant_types_supported:['authorization_code','refresh_token']})
    const rpc=JSON.parse(options.body)
    assert.equal(options.headers.authorization,'Bearer mock-only-access')
    if(mock.rejectCredentials)return new Response(null,{status:401})
    if(rpc.method==='notifications/initialized')return new Response(null,{status:202})
    let result
    if(rpc.method==='initialize')result={protocolVersion:'2025-03-26',capabilities:{tools:{}}}
    else if(rpc.method==='tools/list')result={tools:[{name:'querySportRecords',inputSchema:{type:'object'}}]}
    else {assert.equal(rpc.method,'tools/call');assert.equal(rpc.params.name,'querySportRecords');assert.deepEqual(rpc.params.arguments,{limit:20});result=mock.list;if(mock.afterFetch)mock.afterFetch()}
    return json({jsonrpc:'2.0',id:rpc.id,result})
  }
  const handler=createCorosHandler({enabled,site,redirectUri,allowedNativeOrigins,fetchImpl,authenticate:async(token,rev)=>token==='mock-session'&&rev===2?mock.auth:null,makeStore:async()=>store,now:()=>mock.now})
  const post=(body,headers={})=>handler(new Request('https://project.supabase.co/functions/v1/coros-mcp',{method:'POST',headers:{origin:site,authorization:'Bearer mock-session','content-type':'application/json','x-trainoracle-storage-revision':'2',...headers},body:JSON.stringify(body)}))
  const begin=async()=>{const r=await post({action:'connect',region:'eu',consent:true});assert.equal(r.status,200);return new URL((await r.json()).authorizationUrl).searchParams.get('state')}
  const complete=(state)=>post({action:'complete',state,code:'sample-test-code'})
  return {handler,mock,post,begin,complete,calls}
}
test('default off, wrong origin/account/consent and invalid commands do not call provider',async()=>{
 const h=harness(),disabled=harness({enabled:false})
 for(const [p,status] of [[disabled.post({action:'connect',region:'eu',consent:true}),503],[h.post({action:'status'},{origin:'https://foreign.test'}),403],[h.post({action:'sync'},{authorization:'Bearer anonymous'}),401],[h.post({action:'sync'},{'x-trainoracle-storage-revision':'0'}),403],[h.post({action:'sync',ownerId}),400],[h.post({action:'connect',consent:false,region:'eu'}),400],[h.post({action:'download',url:'https://elsewhere.test'}),400]])assert.equal((await p).status,status)
 h.mock.scope=false;assert.equal((await h.post({action:'status'})).status,403)
 assert.equal(h.calls.length+disabled.calls.length,0)
})
test('only configured exact native origins support preflight and authenticated requests',async()=>{
 const ios='capacitor://localhost',android='https://localhost',foreign='https://localhost.attacker.test'
 const h=harness({allowedNativeOrigins:[ios,android,foreign,'*']})
 const preflight=(handler,origin)=>handler(new Request('https://project.supabase.co/functions/v1/coros-mcp',{method:'OPTIONS',headers:{origin}}))
 for(const origin of [ios,android]){
   assert.equal((await preflight(harness().handler,origin)).status,403)
   const options=await preflight(h.handler,origin)
   assert.equal(options.status,204)
   assert.equal(options.headers.get('access-control-allow-origin'),origin)
   assert.equal((await h.post({action:'status'},{origin})).status,200)
   assert.equal((await h.post({action:'status'},{origin,authorization:'Bearer anonymous'})).status,401)
 }
 for(const origin of [foreign,'*','null','http://localhost','https://localhost:444','capacitor://localhost.evil']){
   const rejected=await preflight(h.handler,origin)
   assert.equal(rejected.status,403)
   assert.equal(rejected.headers.get('access-control-allow-origin'),null)
 }
})
test('Edge window without DOM supports store, OAuth and MCP; a document always blocks them', async t => {
  for (const name of ['window', 'Deno', 'document']) {
    const descriptor = Object.getOwnPropertyDescriptor(globalThis, name)
    t.after(() => {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor)
      else delete globalThis[name]
    })
  }
  globalThis.window = globalThis
  globalThis.Deno = { env: { get: () => undefined } }
  const rpc = async () => assert.fail('unexpected database call')
  await createCorosMcpStore({ client: { rpc }, service: { rpc }, ownerId, sessionId,
    key: Buffer.alloc(32, 1).toString('base64'), revision: 1 })
  const h = harness()
  const state = await h.begin()
  assert.equal((await h.complete(state)).status, 200)
  assert.equal((await h.post({ action: 'sync' })).status, 200)
  globalThis.document = {}
  await assert.rejects(createCorosMcpStore(), /SERVER_ONLY/)
  assert.throws(() => createCorosMcpOAuth({}), /SERVER_ONLY/)
  assert.throws(() => createCorosMcpReadClient({}), /SERVER_ONLY/)
})

test('real wiring with synthetic OAuth/MCP, one exchange, exact seven-day read, zero raw personal fields, disconnect',async()=>{
 const h=harness(),state=await h.begin(),before=h.calls.length
 h.mock.auth={ownerId,sessionId:otherSession};assert.equal((await h.complete(state)).status,400)
 h.mock.auth={ownerId:otherSession,sessionId};assert.equal((await h.complete(state)).status,400)
 h.mock.auth={ownerId,sessionId};assert.equal(h.calls.length,before)
 assert.equal((await h.complete(state)).status,200);assert.equal((await h.complete(state)).status,400)
 const status=await(await h.post({action:'status'})).json();assert.equal(status.connected,true);assert.doesNotMatch(JSON.stringify(status),/mock-only|credential|test-code/)
 const r=await h.post({action:'sync'});assert.equal(r.status,200);assert.deepEqual(await r.json(),{records:[{id:'test-activity',sport:'달리기',distanceM:5000,startedAt:'2026-12-01T14:00:01.000Z'}]})
 h.mock.list={content:[{type:'text',text:'1. Sport(9807) — today'}]}
 assert.deepEqual(await(await h.post({action:'sync'})).json(),{error:'UNSUPPORTED_FORMAT'})
 assert.equal((await(await h.post({action:'disconnect'})).json()).connected,false);assert.equal((await h.post({action:'sync'})).status,409)
 assert.equal(h.calls.filter(x=>x==='/oauth2/token').length,1)
})
test('provider 401 makes reauthorization possible, no unbounded retry',async()=>{
 const h=harness();await h.complete(await h.begin());h.mock.rejectCredentials=true
 const r=await h.post({action:'sync'});assert.equal(r.status,409);assert.deepEqual(await r.json(),{error:'REAUTH_REQUIRED'})
 const s=await(await h.post({action:'status'})).json();assert.equal(s.connected,false);assert.equal(s.reauthRequired,true)
 assert.ok(await h.begin())
})
test('late consent withdrawal after provider responded cannot release records',async()=>{
 const h=harness();await h.complete(await h.begin());h.mock.afterFetch=()=>{h.mock.scope=false}
 const r=await h.post({action:'sync'});assert.equal(r.status,403);assert.deepEqual(await r.json(),{error:'STORAGE_CONSENT_REQUIRED'})
})
test('public handoff never accepts destination/identity overrides, never echoes provider error text or codes into query',()=>{
 const base=redirectUri+'?state='+'a'.repeat(43)
 for(const suffix of ['&code=abc&code=b','&error=no&code=abc','&error=','&code=','&state=b&code=c'])assert.equal(corosCallback(new Request(base+suffix),{enabled:true,site}).status,400)
 assert.equal(corosCallback(new Request(base+'&code=a'),{enabled:false,site}).status,409)
 const r=corosCallback(new Request(base+'&code=mock&next=https://attacker.test'),{enabled:true,site})
 assert.equal(r.status,303);const url=new URL(r.headers.get('location'));assert.equal(url.origin,site);assert.equal(url.search,'?coros_callback=1');assert.match(url.hash,/code=mock/);assert.equal(r.headers.get('referrer-policy'),'no-referrer')
 assert.doesNotMatch(corosCallback(new Request(base+'&error=private-data'),{enabled:true,site}).headers.get('location'),/private-data/)
})
test('unknown/mixed/unsafe formats reject the entire response, empty structured data is distinguishable',()=>{
 for(const x of [{content:[{type:'text',text:'0 records'}]},{structuredContent:{records:[{}]}},{structuredContent:{records:[record,record]}},{structuredContent:{records:[{...record,sportName:'UNKNOWN'}]}},{structuredContent:{records:[{...record,startedAt:'tomorrow'}]}}])assert.throws(()=>projectCorosRecords(wrap(x)),/UNSUPPORTED_FORMAT/)
 assert.deepEqual(projectCorosRecords(wrap({structuredContent:{records:[]}})),[])
})
