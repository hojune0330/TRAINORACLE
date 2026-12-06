import { createClient } from 'npm:@supabase/supabase-js@2.109.0'
import { createCorosHandler } from '../_shared/coros-mcp-entry.mjs'
import { createCorosMcpStore } from '../_shared/coros-mcp-store.mjs'

const get = (name: string) => Deno.env.get(name) ?? ''
const options={persistSession:false, autoRefreshToken:false, detectSessionInUrl:false}
// The service credential never leaves this isolate. Project and public callback
// are derived exclusively from server configuration, never a user supplied URL.
Deno.serve((request: Request) => {
  const project=get('SUPABASE_URL'), site=get('TRAINORACLE_CANONICAL_ORIGIN')
  const key=get('COROS_MCP_STORE_KEY_BASE64'), serviceKey=get('SUPABASE_SERVICE_ROLE_KEY')
  return createCorosHandler({
    site, redirectUri:project+'/functions/v1/coros-oauth-callback',
    allowedNativeOrigins:get('COROS_MCP_ALLOWED_NATIVE_ORIGINS').split(',').map(origin => origin.trim()),
    enabled:get('COROS_MCP_ENABLED')==='true' && !!serviceKey && !!key && /^https:\/\/[a-z0-9-]+\.supabase\.co$/.test(project),
    authenticate:async(token:string,revision:number)=>{
      const client=createClient(project,get('SUPABASE_ANON_KEY'),{auth:options,
        global:{headers:{Authorization:'Bearer '+token,'x-trainoracle-storage-revision':String(revision)}}})
      const {data,error}=await client.auth.getUser(token)
      if(error || !data.user) return null
      // getUser has authenticated this exact token with Supabase before the
      // signed payload is decoded. No unverified account/session from the browser.
      let claims
      try{const input=token.split('.')[1].replaceAll('-','+').replaceAll('_','/');claims=JSON.parse(atob(input))}catch{return null}
      if(claims.sub!==data.user.id || typeof claims.session_id!=='string')return null
      return {ownerId:data.user.id,sessionId:claims.session_id,client}
    },
    makeStore:async (actor:{ownerId:string;sessionId:string;client:ReturnType<typeof createClient>},revision:number)=>
      createCorosMcpStore({...actor,revision,key,service:createClient(project,serviceKey,{auth:options})})
  })(request)
})
