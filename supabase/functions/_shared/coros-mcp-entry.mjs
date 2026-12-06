import { createCorosMcpOAuth } from './coros-mcp-oauth.mjs'
import { createCorosMcpReadClient, COROS_MCP_REGIONS } from './coros-mcp.mjs'

const ownerUUID = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i
const statePattern = /^[A-Za-z0-9_-]{43}$/
const codePattern = /^[\x21-\x7e]{1,4096}$/
const common = { 'cache-control':'no-store', 'referrer-policy':'no-referrer', 'x-content-type-options':'nosniff', 'content-security-policy':"default-src 'none'; frame-ancestors 'none'; base-uri 'none'" }
const plain = (status, text) => new Response(text,{status,headers:{...common,'content-type':'text/plain; charset=utf-8'}})
const fail = message => { throw new Error(message) }
const obj = input => !!input && typeof input === 'object' && !Array.isArray(input)
const validSite = v => v === 'https://trainoracle.io' || v === 'https://www.trainoracle.io'

// This public GET has no authority to link accounts. The application scrubs the
// fragment before general auth handling, verifies the initiating tab and session,
// and posts to the authenticated completion action. No cookies or stored tokens here.
export function corosCallback(req,{enabled, site}) {
  if(req.method !== 'GET') return plain(405,'GET required')
  const q = new URL(req.url).searchParams
  if(!q.size || enabled !== true || !validSite(site)) return plain(q.size ? 409 : 200,'TrainOracle 계정 화면에서 COROS 연결을 시작해 주세요.')
  const state=q.get('state'), code=q.get('code'), denied=q.get('error')
  if(q.getAll('state').length!==1 || !statePattern.test(state || '') ||
    (q.has('error') ? q.getAll('error').length!==1 || !denied || q.has('code') : q.getAll('code').length!==1 || !codePattern.test(code || ''))) return plain(400,'잘못된 COROS 연결 요청이에요.')
  const to = new URL('/',site); to.searchParams.set('coros_callback','1')
  to.hash = new URLSearchParams(denied ? {state,error:'access_denied'} : {state,code}).toString()
  return new Response(null,{status:303,headers:{...common,location:to.href}})
}

const sports = new Map(Object.entries({running:'달리기',run:'달리기',trailrunning:'트레일 러닝',trailrun:'트레일 러닝',indoorrun:'실내 달리기',trackrun:'트랙 달리기',cycling:'자전거',roadbike:'자전거',walking:'걷기',walk:'걷기',swimming:'수영',poolswim:'수영',openwaterswim:'수영',strength:'근력 운동',hiking:'하이킹'}))
// No interpretation of unidentified sport numbers, prose, empty text or dates
// without time zone. Project only the minimum approved list; never return raw text.
export function projectCorosRecords(wrapper) {
  const unknown = () => fail('UNSUPPORTED_FORMAT')
  if(wrapper?.kind !== 'UNREVIEWED_PROVIDER_RESULT' || wrapper.provider !== 'COROS_MCP') return unknown()
  const output=wrapper.result
  if(!obj(output) || output.isError) return unknown()
  let data=output.structuredContent
  if(!data && Array.isArray(output.content) && output.content.length===1 && output.content[0]?.type==='text'){
    try{data=JSON.parse(output.content[0].text)} catch{return unknown()}
  }
  const list=Array.isArray(data) ? data : data?.records
  if(!Array.isArray(list) || list.length>20) return unknown()
  const seen=new Set()
  return list.map(r=>{
    if(!obj(r) || typeof r.labelId!=='string' || !/^[A-Za-z0-9._:-]{1,128}$/.test(r.labelId) || seen.has(r.labelId)) return unknown()
    const label=r.sportName ?? (typeof r.sportType==='string'?r.sportType:null)
    const sport=typeof label==='string' ? sports.get(label.toLowerCase().replace(/[ _-]/g,'')) : null
    if(!sport) return unknown()
    seen.add(r.labelId)
    const view={id:r.labelId,sport}
    if(r.startedAt!==undefined){
      if(typeof r.startedAt!=='string' || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,3})?(?:Z|[+-]\d\d:\d\d)$/.test(r.startedAt) || !Number.isFinite(Date.parse(r.startedAt))) return unknown()
      view.startedAt=new Date(r.startedAt).toISOString()
    }
    for(const [key,max] of [['distanceM',2000000],['durationS',2678400]]){
      if(r[key]===undefined) continue
      if(!Number.isFinite(r[key]) || r[key]<0 || r[key]>max) return unknown()
      view[key]=r[key]
    }
    return view
  })
}

async function limitedBody(req) {
  if(req.headers.get('content-type')?.split(';')[0].trim().toLowerCase()!=='application/json' ||
     Number(req.headers.get('content-length'))>8192) return fail('INVALID_INPUT')
  const reader=req.body?.getReader()
  if(!reader) return fail('INVALID_INPUT')
  const decoder=new TextDecoder('utf-8',{fatal:true});let text='', n=0
  try {
    for(;;){const {done,value}=await reader.read();if(done)break;n+=value.byteLength;if(n>8192){void reader.cancel().catch(()=>{});return fail('INVALID_INPUT')}text+=decoder.decode(value,{stream:true})}
    return JSON.parse(text+decoder.decode())
  }catch{return fail('INVALID_INPUT')}finally{reader.releaseLock()}
}
function checked(v) {
  if(!obj(v)) return fail('INVALID_INPUT')
  const shapes={status:[],sync:[],disconnect:[],connect:['consent','region'],complete:['state',Object.hasOwn(v,'error')?'error':'code']}
  if(typeof v.action!=='string'||!Object.hasOwn(shapes,v.action)) return fail('INVALID_INPUT')
  const keys=['action',...shapes[v.action]]
  if(Object.keys(v).length!==keys.length || !keys.every(k=>Object.hasOwn(v,k))) return fail('INVALID_INPUT')
  if(v.action==='connect' && (v.consent!==true || !Object.hasOwn(COROS_MCP_REGIONS,v.region))) return fail('INVALID_INPUT')
  if(v.action==='complete' && (typeof v.state!=='string' || !statePattern.test(v.state) || (Object.hasOwn(v,'error') ? v.error!=='access_denied' : typeof v.code!=='string' || !codePattern.test(v.code))))return fail('CALLBACK_INVALID')
  return v
}
const errors = {
  AUTH_REQUIRED:401, STORAGE_CONSENT_REQUIRED:403, DISABLED:503, INVALID_INPUT:400,
  BUSY:409, STALE:409, REAUTH_REQUIRED:409, CALLBACK_INVALID:400, UNSUPPORTED_FORMAT:422,
  PROVIDER_UNAVAILABLE:502, FORBIDDEN_ORIGIN:403, METHOD_NOT_ALLOWED:405, TIMEOUT:504
}
function errorCode(e) {
  const c=e instanceof Error ? e.message : ''
  if(Object.hasOwn(errors,c)) return c
  if(c==='COROS_OAUTH_DISABLED')return 'DISABLED'
  if(c==='COROS_OAUTH_ACCESS_DENIED')return 'STORAGE_CONSENT_REQUIRED'
  if(c==='COROS_OAUTH_BUSY')return 'BUSY'
  if(['COROS_OAUTH_STALE','COROS_MCP_DISABLED_OR_STALE'].includes(c))return 'STALE'
  if(['COROS_OAUTH_REAUTH_REQUIRED','COROS_MCP_REAUTH_REQUIRED'].includes(c))return 'REAUTH_REQUIRED'
  if(['COROS_OAUTH_CALLBACK_REJECTED','COROS_OAUTH_TRANSACTION_EXPIRED'].includes(c))return 'CALLBACK_INVALID'
  return 'PROVIDER_UNAVAILABLE'
}

export function createCorosHandler({enabled,site,redirectUri,authenticate,makeStore,allowedNativeOrigins=[],fetchImpl=fetch,now=Date.now}) {
  const nativeOrigins = new Set(allowedNativeOrigins.filter(origin => origin === 'capacitor://localhost' || origin === 'https://localhost'))
  return async req => {
    const origin=req.headers.get('origin')
    const cors=validSite(site)&&(origin===site||nativeOrigins.has(origin)) ? {'access-control-allow-origin':origin,'vary':'Origin','access-control-allow-methods':'POST, OPTIONS','access-control-allow-headers':'authorization, apikey, content-type, x-trainoracle-storage-revision'} : {}
    const json=(status,value)=>new Response(JSON.stringify(value),{status,headers:{...common,...cors,'content-type':'application/json; charset=utf-8'}})
    try {
      if(!cors.vary) return fail('FORBIDDEN_ORIGIN')
      if(req.method==='OPTIONS')return new Response(null,{status:204,headers:{...common,...cors}})
      if(req.method!=='POST')return fail('METHOD_NOT_ALLOWED')
      if(enabled!==true) return fail('DISABLED')
      const token=/^Bearer ([A-Za-z0-9_=.\-]{1,8192})$/.exec(req.headers.get('authorization')??'')?.[1]
      if(!token) return fail('AUTH_REQUIRED')
      const rev=req.headers.get('x-trainoracle-storage-revision')
      if(!/^[1-9]\d{0,12}$/.test(rev??''))return fail('STORAGE_CONSENT_REQUIRED')
      const input=checked(await limitedBody(req))
      const auth=await authenticate(token,Number(rev))
      if(!ownerUUID.test(auth?.ownerId??'') || !ownerUUID.test(auth?.sessionId??''))return fail('AUTH_REQUIRED')
      const accountId=auth.ownerId, sessionId=auth.sessionId
      const store=await makeStore(auth,Number(rev))
      const oauth=createCorosMcpOAuth({store,redirectUris:[redirectUri],enabled:true,fetchImpl,now})
      switch(input.action) {
        case 'status':return json(200,await oauth.status(accountId))
        case 'connect':return json(200,await oauth.begin({accountId,sessionId,region:input.region,redirectUri}))
        case 'complete':{
          const s=await store.read(accountId), p=s?.pending
          if(s?.status!=='authorizing' || !p || p.sessionId!==sessionId || p.redirect!==redirectUri) return fail('CALLBACK_INVALID')
          return json(200,await oauth.complete({accountId,sessionId,region:p.region,clientId:p.clientId,redirectUri,generation:p.generation,state:input.state,code:input.code,error:input.error}))
        }
        case 'disconnect': return json(200,await oauth.disconnect(accountId))
        case 'sync': {
          const original=await store.read(accountId)
          if(original?.status!=='connected'||!original.credential)return fail('REAUTH_REQUIRED')
          if(original.credential.expiresAt<=now()+30000)await oauth.refresh(accountId)
          const current=async()=>{
            const live=await store.read(accountId)
            if(live?.status!=='connected'|| live.generation!==original.generation ||live.region!==original.region|| live.credential?.scope!=='mcp.tools'|| !(live.credential.expiresAt>now())) return fail('STALE')
            return live
          }
          // Check the durable generation/consent before every send via tokenProvider
          // and once after the final network response. No cached authorization.
          let sentToken=null
          const read=createCorosMcpReadClient({region:original.region,ownerId:accountId,enabled:true,fetchImpl,
            isCurrent:()=>!req.signal.aborted,tokenProvider:async()=>(sentToken=(await current()).credential.accessToken)})
          try {
            await read.initialize(accountId);await read.listReadTools(accountId)
            const result=await read.read(accountId,'querySportRecords',{limit:20})
            const records=projectCorosRecords(result)
            await current()
            return json(200,{records})
          }catch(e){
            // A revoked token must let the user reconnect. A concurrent refresh
            // or reconnect must never be invalidated by an older request's 401.
            if(e?.message==='COROS_MCP_REAUTH_REQUIRED' && sentToken) {
              await store.atomic(accountId,s=>{
                if(!s)return fail('STALE')
                if(s.status==='connected' && s.generation===original.generation && s.region===original.region && s.credential?.accessToken===sentToken){
                  s.status='reauth_required';s.credential=null;s.pending=null;s.operation=null
                }
                return {record:s,result:null}
              })
            }
            throw e
          }finally{sentToken=null;read.close()}
        }
      }
    }catch(e){const code=errorCode(e);return json(errors[code],{error:code})}
  }
}
