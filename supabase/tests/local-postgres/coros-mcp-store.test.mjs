import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFileSync, readdirSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto'
import { approveSyntheticOracleStorage,
  setOracleAuth, ORACLE_STORAGE_VERSION } from './oracle-auth-fixture.mjs'

const db=new PGlite({extensions:{pgcrypto}})
const A='a1111111-1111-4111-8111-111111111111', B='b2222222-2222-4222-8222-222222222222'
const SA='a3333333-3333-4333-8333-333333333333', SB='b4444444-4444-4444-8444-444444444444'
const V='a5555555-5555-4555-8555-555555555555', V2='b6666666-6666-4666-8666-666666666666'
const iv=Buffer.alloc(12,4).toString('base64'), blob=Buffer.alloc(64,20).toString('base64')
const root=new URL('../../migrations/',import.meta.url)
const role=async r=> {await db.exec('reset role');await db.exec('set role '+r)}
const value=async(sql,args=[]) => (await db.query(sql,args)).rows[0]?.value
const owner=async(sql,args=[])=>{await db.exec('reset role');return db.query(sql,args)}
const load=name => db.exec(readFileSync(new URL(name,root),'utf8').replaceAll('\r\n','\n'))
const auth=(id=A,sid=SA)=>setOracleAuth(db,id,sid)
const authorize=(id=A,sid=SA,revision=1)=>value('select public.authorize_coros_mcp_state($1,$2,$3) value',[id,sid,revision])
const state=(mode, {id=A,sid=SA,revision=1,channels=['AUTH_OAUTH'],old=null,version=null}={})=>
  value('select public.access_coros_mcp_state($1,$2,$3,$4,$5,$6,$7,$8,$9) value',
    [id,sid,revision,channels,mode,old,version,mode==='cas'?iv:null,mode==='cas'?blob:null])
const count=async id=>(await owner('select count(*)::int n from public.coros_mcp_owner_state where user_id=$1',[id])).rows[0].n
const setGate=(key,flag)=>owner('update public.service_feature_controls set enabled=$2 where feature_key=$1',[key,flag])
const consent=(expected,allowed)=>value('select public.set_account_storage_consent($1,$2,$3,$4,$5,$5) value',
  [A,SA,expected,ORACLE_STORAGE_VERSION,allowed])

before(async()=>{
  await db.exec(`create role anon;create role authenticated;create role service_role bypassrls;
    create schema auth;create schema extensions;
    create table auth.users(id uuid primary key,aud text,role text,email text,encrypted_password text,
      created_at timestamptz,updated_at timestamptz,email_confirmed_at timestamptz,deleted_at timestamptz,
      banned_until timestamptz,is_anonymous boolean default false);
    create table auth.sessions(id uuid primary key,user_id uuid references auth.users(id) on delete cascade,not_after timestamptz);
    create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
    create function auth.jwt() returns jsonb language sql stable as $$select coalesce(nullif(current_setting('request.jwt.claims',true),''),'{}')::jsonb$$;
    grant usage on schema auth to anon,authenticated,service_role;
    grant execute on all functions in schema auth to anon,authenticated,service_role;`);
  // Match the existing OAuth hotfix production-like fixture (0062 optional).
  for(const name of readdirSync(root).filter(name=>/^[0-9]{4}_.+[.]sql$/u.test(name)&&name<'0066'&&!name.startsWith('0062_')).sort()) await load(name)
  for(const name of ['20261104145316_account_legal_version_20261104.sql',
    '20261114035856_oauth_credential_auth_method_fix.sql','20261114042129_password_account_auth_channel.sql',
    '20261104103908_garmin_integration_runtime.sql',
    '20261205123000_coros_mcp_encrypted_store.sql','20261207120000_wearable_oauth_return.sql']) await load(name)
  await approveSyntheticOracleStorage(db)
  for(const name of ['ACCOUNT','AUTH_OAUTH','DEVICE_INTEGRATION']) await setGate(name,true)
  for(const [id,sid] of [[A,SA],[B,SB]]) {
    await owner('insert into auth.users(id,email_confirmed_at) values($1,clock_timestamp())',[id])
    await owner('insert into auth.sessions(id,user_id) values($1,$2)',[sid,id])
    await auth(id,sid)
    assert.equal(await value('select public.claim_beta_seat($1,$2,$3::date,$4,$4) value',[id,sid,'1990-01-01','2026-11-04']),'ADMITTED_NEW')
    const c=await value('select public.set_account_storage_consent($1,$2,0,$3,true,true) value',[id,sid,ORACLE_STORAGE_VERSION])
    assert.equal(c.revision,1)
  }
},{timeout:60000})
after(()=>db.close())

test('migration defaults OFF and neither user role nor service can touch the state table directly',async()=>{
  assert.equal((await owner("select public.service_feature_enabled('COROS_MCP') value")).rows[0].value,false)
  await auth()
  await assert.rejects(authorize(),/COROS_MCP_DISABLED/u)
  await assert.rejects(state('read'),/permission denied/u)
  await assert.rejects(db.query('select * from public.coros_mcp_owner_state'),/permission denied/u)
  await role('anon')
  await assert.rejects(authorize(),/permission denied/u)
  await assert.rejects(state('read'),/permission denied/u)
  await role('service_role')
  await assert.rejects(state('cas',{version:V}),/COROS_MCP_DISABLED/u)
  await assert.rejects(db.query('select * from public.coros_mcp_owner_state'),/permission denied/u)
  await assert.rejects(authorize(),/permission denied/u)
})

test('authenticated authority is owner/session/revision-bound, service checks flags and CAS',async()=>{
  await setGate('COROS_MCP',true)
  await auth()
  assert.deepEqual(await authorize(),['AUTH_OAUTH'])
  await assert.rejects(authorize(B,SB),/COROS_MCP_ACCESS_DENIED/u)
  await assert.rejects(authorize(A,SB),/COROS_MCP_ACCESS_DENIED/u)
  await assert.rejects(authorize(A,SA,2),/COROS_MCP_ACCESS_DENIED/u)
  await role('service_role')
  await assert.rejects(state('read',{id:B,sid:SA}),/COROS_MCP_ACCESS_DENIED/u)
  await assert.rejects(state('read',{channels:['AUTH_PASSWORD']}),/COROS_MCP_ACCESS_DENIED/u)
  assert.deepEqual(await state('read'),{version:null})
  assert.deepEqual(await state('cas',{version:V}),{ok:true})
  assert.deepEqual(await state('read'),{version:V,iv,ciphertext:blob})
  assert.deepEqual(await state('cas',{version:V2}),{ok:false})
  assert.deepEqual(await state('cas',{version:V2,old:V}),{ok:true})
  assert.deepEqual(await state('read',{id:B,sid:SB}),{version:null})
  for (const gate of ['COROS_MCP','DEVICE_INTEGRATION','ACCOUNT','AUTH_OAUTH']) {
    await setGate(gate,false)
    await auth()
    await assert.rejects(authorize(),gate==='AUTH_OAUTH'?/COROS_MCP_ACCESS_DENIED/u:/COROS_MCP_DISABLED/u)
    await role('service_role')
    await assert.rejects(state('read'),gate==='AUTH_OAUTH'?/COROS_MCP_ACCESS_DENIED/u:/COROS_MCP_DISABLED/u)
    await setGate(gate,true)
  }
  await owner('update auth.sessions set not_after=clock_timestamp() where id=$1',[SA])
  await role('service_role')
  await assert.rejects(state('read'),/COROS_MCP_ACCESS_DENIED/u)
  await owner('update auth.sessions set not_after=null where id=$1',[SA])
})

test('COROS mailbox binds provider attempts, denies other sessions and clears on encrypted state change',async()=>{
  const first=Buffer.alloc(32,21).toString('hex')
  const second=Buffer.alloc(32,22).toString('hex')
  const envelope=Buffer.alloc(32,24).toString('base64url')
  const arm=(digest,expiry='5 minutes')=>db.query("select public.arm_wearable_oauth_return('coros',$1,clock_timestamp()+$2::interval)",[digest,expiry])
  const read=digest=>value("select public.read_wearable_oauth_return('coros',$1) value",[digest])
  const deposit=digest=>db.query("select public.deposit_wearable_oauth_return('coros',$1,$2)",[digest,envelope])
  const bind=(digest,expected,version)=>value(
    "select public.store_coros_mcp_oauth_return($1,$2,1,array['AUTH_OAUTH'],$3,$4,$5,$6,$7,clock_timestamp()+interval '5 minutes') value",
    [A,SA,expected,version,iv,blob,digest])
  const sameOwnerOtherSession=randomUUID()
  const firstVersion=randomUUID()
  const nextVersion=randomUUID()
  await setGate('COROS_MCP',true)
  await owner('delete from public.coros_mcp_owner_state where user_id=$1',[A])
  await owner('insert into auth.sessions(id,user_id) values($1,$2)',[sameOwnerOtherSession,A])
  await auth()
  await assert.rejects(arm(first),{code:'42501'})
  await assert.rejects(bind(first,null,firstVersion),{code:'42501'})
  await role('service_role')
  assert.deepEqual(await bind(first,null,firstVersion),{ok:true})

  await role('anon')
  await assert.rejects(arm(first),{code:'42501'})
  await deposit(first)
  await auth(B,SB)
  assert.equal(await read(first),null)
  await assert.rejects(arm(first),{code:'42501'})
  await auth(A,sameOwnerOtherSession)
  assert.equal(await read(first),null)
  await assert.rejects(arm(first),{code:'42501'})
  await auth()
  assert.equal(await read(first),null,'an early callback cannot deposit before the initiating session arms it')
  await assert.rejects(arm(first,'11 minutes'),{code:'22023'})
  await assert.rejects(arm(second),{code:'42501'})
  await arm(first)
  await role('anon')
  await deposit(first)
  await auth()
  assert.equal(await read(first),envelope)
  await arm(first)
  assert.equal(await read(first),envelope)
  await role('service_role')
  assert.deepEqual(await bind(second,null,nextVersion),{ok:false},'a stale CAS cannot supersede the active return')
  await auth()
  assert.equal(await read(first),envelope)

  await role('service_role')
  assert.deepEqual(await bind(second,firstVersion,nextVersion),{ok:true})
  await auth()
  await assert.rejects(arm(first),{code:'42501'})
  await arm(second)
  await role('anon')
  await deposit(first)
  await deposit(second)
  await auth()
  assert.equal(await read(first),null)
  assert.equal(await read(second),envelope)
  await owner('update wearable_oauth_private.coros_returns set expires_at=clock_timestamp() where user_id=$1',[A])
  await auth()
  assert.equal(await read(second),null)
  await assert.rejects(arm(second),{code:'42501'})
  await owner('select wearable_oauth_private.erase_expired_returns()')
  assert.equal((await owner('select count(*)::int n from wearable_oauth_private.coros_returns where user_id=$1',[A])).rows[0].n,0)
  await role('service_role')
  assert.deepEqual(await bind(second,nextVersion,firstVersion),{ok:true})
  assert.deepEqual(await state('cas',{old:firstVersion,version:randomUUID()}),{ok:true})
  assert.equal((await owner('select count(*)::int n from wearable_oauth_private.coros_returns where user_id=$1',[A])).rows[0].n,0)
})

test('withdrawal and account deletion erase only the matching credential and invalidate old CAS',async()=>{
  await role('service_role')
  assert.deepEqual(await state('cas',{id:B,sid:SB,version:V}),{ok:true})
  await auth()
  assert.equal((await consent(1,false)).revision,2)
  assert.equal(await count(A),0)
  assert.equal(await count(B),1)
  await role('service_role')
  await assert.rejects(state('cas',{old:V2,version:V}),/COROS_MCP_ACCESS_DENIED/u)
  await auth()
  assert.equal((await consent(2,true)).revision,3)
  await role('service_role')
  await assert.rejects(state('cas',{version:V}),/COROS_MCP_ACCESS_DENIED/u)
  assert.deepEqual(await state('read',{revision:3}),{version:null})
  assert.deepEqual(await state('cas',{revision:3,version:V}),{ok:true})
  await auth()
  await value('select public.request_account_deletion($1) value',[A])
  assert.equal(await count(A),0)
  assert.equal(await count(B),1)
  await role('service_role')
  await assert.rejects(state('read',{revision:3}),/COROS_MCP_ACCESS_DENIED/u)
})
