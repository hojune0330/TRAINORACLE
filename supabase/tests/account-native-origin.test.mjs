import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {stripTypeScriptTypes} from 'node:module';
import {createProfileComparisonHandler} from '../functions/_shared/oracle-profile-comparison-handler.mjs';
import {createAccountPlanCollectionHandler} from '../functions/_shared/account-plan-collection-handler.mjs';
import {createAccountDataRightsHandler} from '../functions/_shared/account-data-rights-handler.mjs';

for (const [name, factory] of [['account-plan-collection',createAccountPlanCollectionHandler],
  ['account-data-rights',createAccountDataRightsHandler],
  ['oracle-profile-comparison',createProfileComparisonHandler]]) {
  test(name + ' checks exact native and web origins before authentication', async () => {
    const source = await readFile(new URL('../functions/'+name+'/index.ts', import.meta.url),'utf8');
    const env = {TRAINORACLE_CANONICAL_ORIGIN:' https://trainoracle.io ',
      TRAINORACLE_JOURNAL_ALLOWED_ORIGINS:' https://web.example, * '};
    let handler;
    new Function('Deno',factory.name,stripTypeScriptTypes(source.replace(/^import.*$/gm,'')))(
      {env:{get:key=>env[key]},serve:fn=>{handler=fn;}},factory);
    const send = (origin,method='OPTIONS') => handler(new Request('https://example.test/'+name,{
      method,headers:{origin,'Content-Type':'application/json','Access-Control-Request-Method':'POST',
        'Access-Control-Request-Headers':'authorization,apikey,content-type,x-client-info'+
          (name==='account-plan-collection'?',x-trainoracle-storage-revision':'')}}));
    const native = ['capacitor://localhost','https://localhost'];
    for (const value of [undefined,'false','TRUE']) {
      env.TRAINORACLE_JOURNAL_NATIVE_ENABLED=value;
      for (const origin of native) assert.equal((await send(origin)).status,403);
    }
    env.TRAINORACLE_JOURNAL_NATIVE_ENABLED='true';
    const webOnly = name === 'oracle-profile-comparison';
    if (webOnly) for (const origin of native) assert.equal((await send(origin)).status,403);
    for (const origin of [...(webOnly ? [] : native),'https://trainoracle.io','https://web.example']) {
      const res=await send(origin);
      assert.equal(res.status,204);
      assert.equal(res.headers.get('access-control-allow-origin'),origin);
      assert.equal(res.headers.get('access-control-allow-credentials'),null);
      assert.equal((await send(origin,'POST')).status,401);
    }
    delete env.TRAINORACLE_CANONICAL_ORIGIN;
    assert.equal((await send('https://trainoracle.io')).status,403);
    assert.equal((await send('https://web.example')).status,204);
    for (const origin of ['*','null','http://localhost','capacitor://localhost/','https://localhost:3000','capacitor://localhost.example']) {
      const res=await send(origin);
      assert.equal(res.status,403);
      assert.equal(res.headers.get('access-control-allow-origin'),null);
    }
  });
}
