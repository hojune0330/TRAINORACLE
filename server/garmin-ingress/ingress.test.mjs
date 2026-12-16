import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHash,createHmac} from 'node:crypto';
import {createServer} from 'node:http';
import {readFileSync} from 'node:fs';
import deployedWorker,{createGarminIngressWorker} from './worker.mjs';
import {createSignedGarminIngress,createIngressReplayCache,signedGarminIngressFromEnvironment} from './signed-ingress.mjs';
import {INGRESS_MODE,INGRESS_VERSION,INGRESS_HEADERS,INGRESS_BODY_MAX_BYTES,signatureText} from './protocol.mjs';
import {authenticateGarminPush,inCidrs} from '../garmin-integration/garmin-starter.mjs';
import {inCidrs as sharedInCidrs} from '../garmin-integration/delivery-source.mjs';

const at=Date.parse('2026-11-05T00:00:00Z'),config={keyId:'synthetic-v1',audience:'synthetic-gateway',secretHex:'ab'.repeat(32)};
const publicUrl='https://synthetic-ingress.example.test/webhooks/garmin',originUrl='https://synthetic-origin.example.test/webhooks/garmin';
const body='{"activities":[{"userId":"synthetic","summaryId":"activity-1"}]}',sourceIp='204.77.162.1';
const hash=value=>createHash('sha256').update(value).digest('hex');
function direct({url=publicUrl,method='POST',payload=body,headers={},cf=true}={}){
  const request=new Request(url,{method,headers:{'content-type':'application/json','cf-connecting-ip':sourceIp,...headers},...(['GET','HEAD'].includes(method)?{}:{body:payload})});
  if(cf)Object.defineProperty(request,'cf',{value:{colo:'ICN'}}); // Synthetic platform fixture, not deployment proof.
  return request;
}
function signed({url=originUrl,payload=body,method='POST',changes={},headers={}}={}){
  const fields={...config,timestamp:String(at/1000),nonce:'01'.repeat(16),sourceIp,bodySha256:hash(payload),clientId:'synthetic-client',...changes};
  const signature=createHmac('sha256',Buffer.from(config.secretHex,'hex')).update(signatureText(fields)).digest('hex');
  const values={'content-type':'application/json','garmin-client-id':fields.clientId,[INGRESS_HEADERS.version]:INGRESS_VERSION,[INGRESS_HEADERS.signature]:signature};
  for(const name of ['keyId','audience','timestamp','nonce','sourceIp','bodySha256'])values[INGRESS_HEADERS[name]]=fields[name];
  return new Request(url,{method,headers:{...values,...headers},...(['GET','HEAD'].includes(method)?{}:{body:payload})});
}
const node=(handler=()=>Response.json({queued:1}),options={})=>createSignedGarminIngress(handler,{...config,now:()=>at,...options});

test('direct workers.dev accepts only an exact IP echo and still gates the signed relay on the Garmin peer',async()=>{
  const url=JSON.parse(readFileSync(new URL('./wrangler.jsonc',import.meta.url),'utf8')).vars.TRAINORACLE_GARMIN_INGRESS_PUBLIC_URL;
  const logs=[],received=[];
  const verifier=node((request,transport)=>{
    received.push(transport.peerAddress);
    return Response.json({queued:1});
  });
  const worker=createGarminIngressWorker({...config,publicUrl:url,originUrl},{
    now:()=>at,logOutcome:event=>logs.push(event),
    fetchImpl:async(target,init)=>{
      assert.equal(target,originUrl);
      assert.equal(init.headers.has('x-real-ip'),false);
      assert.equal(init.headers.has('x-forwarded-for'),false);
      return verifier(new Request(target,init));
    },
  });
  for(const [headers,stage] of [
    [{'cf-worker':'','x-real-ip':sourceIp},'worker_chain'],
    [{'cf-worker':'same.example','x-real-ip':sourceIp},'worker_chain'],
    [{'cf-connecting-ip':'','x-real-ip':sourceIp},'peer_format'],
    [{'cf-connecting-ip':'204.77.162.01','x-real-ip':'204.77.162.01'},'peer_format'],
    [{'cf-connecting-ip':'192.0.2.3','x-real-ip':sourceIp},'proxy_chain'],
    [{'x-real-ip':'204.77.162.2'},'proxy_chain'],
    [{'x-real-ip':''},'proxy_chain'],
    [{'x-real-ip':sourceIp+', '+sourceIp},'proxy_chain'],
    [{'cf-connecting-ip':'192.0.2.3','x-real-ip':'192.0.2.3','x-forwarded-for':sourceIp},'peer_range'],
  ]){
    assert.equal((await worker.fetch(direct({url,headers}))).status,403);
    assert.deepEqual(logs.splice(0),[{event:'garmin_push_rejected',stage,count:1}]);
  }
  assert.deepEqual(received,[]);
  for(const headers of [{},{'x-real-ip':sourceIp}]){
    assert.equal((await worker.fetch(direct({url,headers}))).status,200);
  }
  assert.deepEqual(received,[sourceIp,sourceIp]);
});

test('Supabase origin keeps platform JWT and signed Garmin authentication together',async()=>{
  const hosted='https://texspxlpjungyarkvtkc.supabase.co/functions/v1/garmin-integration/webhooks/garmin';
  const gatewayAnonJwt=`eyJhbGciOiJIUzI1NiJ9.${Buffer.from(JSON.stringify({role:'anon',ref:'texspxlpjungyarkvtkc'})).toString('base64url')}.synthetic`;
  let seen;
  const worker=createGarminIngressWorker({...config,publicUrl,originUrl:hosted,gatewayAnonJwt},{now:()=>at,fetchImpl:async(url,options)=>{
    seen={url,options};const rewritten=new Request(originUrl,options);
    return node()(rewritten);
  }});
  assert.equal((await worker.fetch(direct())).status,200);
  assert.equal(seen.url,hosted);assert.equal(seen.options.headers.get('authorization'),`Bearer ${gatewayAnonJwt}`);
  assert.match(seen.options.headers.get(INGRESS_HEADERS.signature),/^[a-f0-9]{64}$/);
  assert.throws(()=>createGarminIngressWorker({...config,publicUrl,originUrl:hosted}));
  assert.throws(()=>createGarminIngressWorker({...config,publicUrl:hosted,originUrl,gatewayAnonJwt}));
  assert.throws(()=>createGarminIngressWorker({...config,publicUrl,originUrl:hosted+'?redirect=other',gatewayAnonJwt}));
});

test('edge signs exact bytes and Node preserves them for existing Garmin source authentication',async()=>{
  const calls=[];
  const handler=node(async(request,transport)=>{
    authenticateGarminPush(request,transport.peerAddress,{clientId:'synthetic-client'});
    assert.equal(request.headers.get('authorization'),null);assert.equal(request.headers.get('cookie'),null);
    assert.equal(request.headers.get('x-trainoracle-peer-ip'),null);assert.equal(request.headers.get('x-forwarded-for'),null);
    assert.equal(request.headers.get(INGRESS_HEADERS.signature),null);
    assert.equal(await request.text(),body);assert.equal(transport.peerAddress,sourceIp);calls.push(1);
    return Response.json({queued:1,syntheticPrivateOriginField:'not-reflected'});
  });
  const worker=createGarminIngressWorker({...config,publicUrl,originUrl},{now:()=>at,fetchImpl:async(url,options)=>{
    assert.equal(url,originUrl);assert.equal(options.redirect,'manual');assert.equal(options.credentials,'omit');
    assert.equal(options.headers.get('authorization'),null);assert.equal(options.headers.get('cf-connecting-ip'),null);
    return handler(new Request(url,options),{peerAddress:'127.0.0.1'});
  }});
  const response=await worker.fetch(direct({headers:{'garmin-client-id':'synthetic-client',authorization:'Bearer synthetic','cookie':'synthetic=yes','x-trainoracle-peer-ip':'1.1.1.1','x-forwarded-for':'1.1.1.1',[INGRESS_HEADERS.signature]:'forged'}}));
  assert.equal(response.status,200);assert.deepEqual(await response.json(),{accepted:true});assert.equal(calls.length,1);
  assert.equal(response.headers.get('cache-control'),'no-store');assert.equal(inCidrs,sharedInCidrs);
});

test('Worker requires direct Cloudflare ingress and rejects spoofed/Worker source variants before forwarding',async()=>{
  let forwards=0;
  const worker=createGarminIngressWorker({...config,publicUrl,originUrl},{now:()=>at,fetchImpl:async()=>{forwards++;return Response.json({});}});
  for(const options of [
    {cf:false}, {headers:{'cf-worker':'attacker.example.test'}}, {headers:{'cf-worker':''}},
    {headers:{'x-real-ip':sourceIp}}, {headers:{'cf-connecting-ip':'203.0.113.2','x-forwarded-for':sourceIp}},
    {headers:{'cf-connecting-ip':'2a06:98c0:3600::103'}}, {headers:{'cf-connecting-ip':`${sourceIp}, 1.1.1.1`}},
    {headers:{'cf-connecting-ip':'204.077.162.1'}}, {headers:{origin:'https://synthetic-app.example.test'}},
    {url:publicUrl+'?destination=elsewhere'}, {url:publicUrl.replace('synthetic-ingress','another-ingress')}, {method:'GET'},
  ])assert.equal((await worker.fetch(direct(options))).status,403,JSON.stringify(options));
  assert.equal(forwards,0);
});

test('signed mode rejects direct bypass even from Garmin CIDR and ignores forged hosting proxy headers',async()=>{
  let calls=0;const handler=node(()=>{calls++;return Response.json({});});
  for(const peerAddress of [sourceIp,'127.0.0.1','::ffff:127.0.0.1']){
    assert.equal((await handler(direct({url:originUrl,headers:{'x-trainoracle-peer-ip':sourceIp,'cf-connecting-ip':sourceIp}}),{peerAddress})).status,403);
  }
  assert.equal(calls,0);
});

test('HMAC binds audience/key/source/nonce/time/client metadata and exact request route',async()=>{
  let calls=0;
  for(const options of [
    {headers:{[INGRESS_HEADERS.signature]:'ff'.repeat(32)}}, {headers:{[INGRESS_HEADERS.signature]:'aa'}},
    {headers:{[INGRESS_HEADERS.keyId]:'other'}}, {headers:{[INGRESS_HEADERS.audience]:'other'}},
    {headers:{[INGRESS_HEADERS.sourceIp]:'204.77.162.2'}}, {headers:{[INGRESS_HEADERS.nonce]:'02'.repeat(16)}},
    {headers:{[INGRESS_HEADERS.timestamp]:String(at/1000-1)}}, {headers:{'garmin-client-id':'tampered'}},
    {headers:{[INGRESS_HEADERS.bodySha256]:'ff'.repeat(32)}}, {headers:{[INGRESS_HEADERS.version]:'V2'}},
    {changes:{sourceIp:'203.0.113.1'}}, {changes:{audience:'other'}}, {changes:{keyId:'other'}},
    {url:originUrl+'?extra=1'}, {method:'PUT'},
  ]){
    const response=await node(()=>{calls++;return Response.json({});})(signed(options));
    assert.equal(response.status,403,JSON.stringify(options));
  }
  const good=signed(),headers=new Headers(good.headers);assert.equal((await node()(new Request(originUrl,{method:'POST',headers,body:body+' '}))).status,403);
  assert.equal(calls,0);
});

test('old/future signatures fail and signed time is rechecked after streaming the body',async()=>{
  for(const delta of [-121,11])assert.equal((await node()(signed({changes:{timestamp:String(at/1000+delta)}}))).status,403);
  for(const delta of [-120,10])assert.equal((await node()(signed({changes:{timestamp:String(at/1000+delta)}}))).status,200);
  let reads=0;
  assert.equal((await node(undefined,{now:()=>++reads===1?at:at+121000})(signed())).status,403);
  assert.equal(reads,2);
});

test('authenticated duplicate is rejected atomically and legitimate provider retry receives a fresh nonce',async()=>{
  let calls=0,release;const pending=new Promise(resolve=>{release=resolve;});
  const handler=node(async()=>{calls++;await pending;return Response.json({queued:1});});
  const first=handler(signed());await new Promise(resolve=>setImmediate(resolve));
  assert.equal((await handler(signed())).status,409);assert.equal(calls,1);release();assert.equal((await first).status,200);
  assert.equal((await handler(signed({changes:{nonce:'03'.repeat(16)}}))).status,200);assert.equal(calls,2);
});

test('bounded replay cache fails closed at capacity and expires only out-of-window entries',async()=>{
  let clock=at;const handler=node(undefined,{now:()=>clock,replayCache:createIngressReplayCache({maxEntries:1})});
  assert.equal((await handler(signed())).status,200);
  assert.equal((await handler(signed({changes:{nonce:'02'.repeat(16)}}))).status,503);
  assert.equal((await handler(signed())).status,409);
  clock+=121000;
  assert.equal((await handler(signed({changes:{timestamp:String(clock/1000),nonce:'02'.repeat(16)}}))).status,200);
  assert.equal((await handler(signed())).status,403);
});

test('bounded bytes reject excess/encoding/false Content-Length, with no handler or edge forward',async()=>{
  let calls=0;
  const handler=node(()=>{calls++;return Response.json({});});
  for(const options of [
    {headers:{'content-length':String(INGRESS_BODY_MAX_BYTES+1)}},
    {headers:{'content-length':'10'}}, {headers:{'content-encoding':'gzip'}},
    {headers:{'content-type':'text/plain'}}, {payload:'x'.repeat(INGRESS_BODY_MAX_BYTES+1)},
  ])assert.ok([413,415,422].includes((await handler(signed(options))).status));
  const worker=createGarminIngressWorker({...config,publicUrl,originUrl},{now:()=>at,fetchImpl:async()=>{calls++;return Response.json({});}});
  assert.equal((await worker.fetch(direct({headers:{'content-length':String(INGRESS_BODY_MAX_BYTES+1)}}))).status,413);
  assert.equal((await worker.fetch(direct({payload:'x'.repeat(INGRESS_BODY_MAX_BYTES+1)}))).status,413);
  assert.equal(calls,0);
});

test('origin failure/redirect/network exception never becomes ACK and raw origin data is not reflected',async()=>{
  for(const status of [204,301,302,303,307,308,400,403,409,413,422,429,500,503]){
    const calls=[];
    const worker=createGarminIngressWorker({...config,publicUrl,originUrl},{now:()=>at,fetchImpl:async(url,options)=>{
      calls.push([url,options.redirect]);
      return new Response(status===204?null:'SYNTHETIC_PRIVATE',{status,headers:{location:'https://elsewhere.example.test','set-cookie':'private=yes'}});
    }});
    const response=await worker.fetch(direct());assert.notEqual(response.status,200);assert.equal(response.headers.get('set-cookie'),null);assert.equal(response.headers.get('location'),null);assert.equal((await response.text()).includes('SYNTHETIC_PRIVATE'),false);
    assert.deepEqual(calls,[[originUrl,'manual']]);
    if(status>=300&&status<400)assert.equal(response.status,503);
  }
  const worker=createGarminIngressWorker({...config,publicUrl,originUrl},{now:()=>at,fetchImpl:async()=>{throw new Error('SYNTHETIC_SECRET');}});
  assert.deepEqual(await (await worker.fetch(direct())).json(),{error:'INGRESS_UNAVAILABLE'});
});

test('fixed HTTPS destinations and explicit signed mode reject malformed configuration',async()=>{
  for(const change of [{secretHex:''},{keyId:'bad\nid'},{audience:''},{publicUrl:publicUrl+'?q=1'},{originUrl:'http://origin.example.test/webhooks/garmin'},{originUrl:originUrl+'#fragment'},{originUrl:originUrl.replace('https://','https://user:pass@')},{originUrl:publicUrl}])assert.throws(()=>createGarminIngressWorker({...config,publicUrl,originUrl,...change}));
  const handler=()=>Response.json({});assert.equal(signedGarminIngressFromEnvironment(handler,{}),handler);
  assert.throws(()=>signedGarminIngressFromEnvironment(handler,{TRAINORACLE_GARMIN_INGRESS_MODE:'UNKNOWN'}));
  assert.throws(()=>signedGarminIngressFromEnvironment(handler,{TRAINORACLE_GARMIN_INGRESS_MODE:INGRESS_MODE}));
  const wrapped=signedGarminIngressFromEnvironment(handler,{TRAINORACLE_GARMIN_INGRESS_MODE:INGRESS_MODE,TRAINORACLE_GARMIN_INGRESS_KEY_ID:config.keyId,TRAINORACLE_GARMIN_INGRESS_AUDIENCE:config.audience,TRAINORACLE_GARMIN_INGRESS_SECRET_HEX:config.secretHex});
  assert.equal((await wrapped(direct({url:originUrl}))).status,403);
});

test('other account/API routes retain their original transport and body',async()=>{
  const transport={peerAddress:'127.0.0.1'},request=new Request('https://origin.example.test/api/account-journal',{method:'POST',body:'synthetic'});
  const response=await node(async(received,peer)=>{assert.equal(received,request);assert.equal(peer,transport);return Response.json({ok:true});})(request,transport);
  assert.equal(response.status,200);
});

test('real local HTTP hop preserves signed bytes; direct network bypass is denied',async()=>{
  let accepted=0,transportError;
  const handler=node(async(request,transport)=>{authenticateGarminPush(request,transport.peerAddress,{clientId:'synthetic-client'});assert.equal(await request.text(),body);accepted++;return Response.json({queued:1});});
  const server=createServer(async(req,res)=>{
    const request=new Request(`http://localhost${req.url}`,{method:req.method,headers:req.headers,body:req,duplex:'half'});
    const response=await handler(request,{peerAddress:req.socket.remoteAddress});res.writeHead(response.status,Object.fromEntries(response.headers));res.end(await response.text());
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));const local=`http://127.0.0.1:${server.address().port}/webhooks/garmin`;
  try{
    const worker=createGarminIngressWorker({...config,publicUrl,originUrl},{now:()=>at,fetchImpl:async(_url,options)=>{try{return await fetch(local,options);}catch(error){transportError=error;throw error;}}});
    assert.equal((await worker.fetch(direct({headers:{'garmin-client-id':'synthetic-client'}}))).status,200,transportError?`${transportError.name}: ${transportError.cause?.code??transportError.message}`:undefined);
    assert.equal((await fetch(local,{method:'POST',headers:{'content-type':'application/json','cf-connecting-ip':sourceIp,'x-trainoracle-peer-ip':sourceIp},body})).status,403);
    assert.equal(accepted,1);
  }finally{server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
});

test('only exact POST prechecks emit a fixed rejection counter, with direct-peer protections intact',async()=>{
  const logs=[];
  let forwarded=0;
  const worker=createGarminIngressWorker({...config,publicUrl,originUrl},{
    logOutcome:value=>logs.push(value),fetchImpl:async()=>{forwarded++;return new Response(null,{status:200});},
  });
  for(const [input,stage,status=403] of [
    [{headers:{'content-type':'text/private'}},'request',415],
    [{headers:{origin:'https://private.example.test'}},'request'],
    [{cf:false},'runtime'],
    [{headers:{'cf-worker':'private.example.test','x-real-ip':sourceIp}},'worker_chain'],
    [{headers:{'x-real-ip':sourceIp}},'proxy_chain'],
    [{headers:{'cf-connecting-ip':'private-malformed'}},'peer_format'],
    [{headers:{'cf-connecting-ip':'192.0.2.3','x-forwarded-for':sourceIp}},'peer_range'],
  ]){
    const response=await worker.fetch(direct({...input,payload:'private-health-payload'}));
    assert.equal(response.status,status);
    assert.deepEqual(logs.splice(0),[{event:'garmin_push_rejected',stage,count:1}]);
    assert.equal((await response.text()).includes(stage),false);
  }
  assert.equal(forwarded,0);
});

test('Garmin ingress separates sanitized outcomes for verified sources and ignores unrelated traffic',async()=>{
  const logs=[];
  const privateInput='private-health-payload';
  const headers={'garmin-client-id':'private-client',authorization:'Bearer private-token',cookie:'private-cookie'};
  const replies=[
    ()=>new Response('private-origin-body',{status:200}),
    ()=>new Response('private-origin-error',{status:429}),
    ()=>new Response('private-origin-error',{status:502}),
    ()=>{throw new Error('private-origin-exception');},
  ];
  let forwarded=0;
  const worker=createGarminIngressWorker({...config,publicUrl,originUrl},{
    now:()=>at,
    logOutcome:fields=>logs.push(fields),
    fetchImpl:async()=>replies[forwarded++](),
  });
  for(const input of [
    {url:publicUrl+'/'},
    {url:publicUrl+'?diagnostic=private-query'},
    {method:'GET'},
    {method:'OPTIONS'},
    {url:publicUrl.replace('synthetic-ingress','private-preview'),cf:false},
  ])assert.equal((await worker.fetch(direct(input))).ok,false);
  assert.deepEqual(logs,[]);
  assert.equal(forwarded,0);

  for(const expected of [200,429,503,503]){
    const res=await worker.fetch(direct({payload:privateInput,headers}));
    assert.equal(res.status,expected);
  }
  const invalidClient=await worker.fetch(direct({headers:{'garmin-client-id':'private?bad-client'}}));
  assert.equal(invalidClient.status,403);
  assert.deepEqual(logs,[
    {event:'garmin_push_ingress',outcome:'upstream_acknowledged',status:200},
    {event:'garmin_push_ingress',outcome:'upstream_not_acknowledged',status:429},
    {event:'garmin_push_ingress',outcome:'upstream_not_acknowledged',status:503},
    {event:'garmin_push_ingress',outcome:'ingress_unavailable',status:503},
    {event:'garmin_push_ingress',outcome:'ingress_rejected',status:403},
  ]);
  assert.doesNotMatch(JSON.stringify(logs),/private|204\.77|https:|\/webhooks|synthetic/i);
});

test('telemetry failure does not change a Garmin ACK',async()=>{
  const worker=createGarminIngressWorker({...config,publicUrl,originUrl},{
    now:()=>at,
    logOutcome:()=>{throw new Error('telemetry offline');},
    fetchImpl:async()=>new Response(null,{status:200}),
  });
  const response=await worker.fetch(direct());
  assert.equal(response.status,200);
  assert.deepEqual(await response.json(),{accepted:true});
  assert.equal((await worker.fetch(direct({headers:{'x-real-ip':sourceIp}}))).status,403);
});

test('deployed Worker sends the redacted event to the console',async(t)=>{
  const env={
    TRAINORACLE_GARMIN_INGRESS_KEY_ID:config.keyId,
    TRAINORACLE_GARMIN_INGRESS_AUDIENCE:config.audience,
    TRAINORACLE_GARMIN_INGRESS_SECRET_HEX:config.secretHex,
    TRAINORACLE_GARMIN_INGRESS_PUBLIC_URL:publicUrl,
    TRAINORACLE_GARMIN_INGRESS_ORIGIN_URL:originUrl,
  };
  const logger=t.mock.method(console,'info',()=>{});
  const fetchMock=t.mock.method(globalThis,'fetch',async()=>new Response(null,{status:200}));
  assert.equal((await deployedWorker.fetch(direct({url:publicUrl+'?private-query'}),env)).status,403);
  assert.equal((await deployedWorker.fetch(direct({headers:{'x-real-ip':sourceIp}}),env)).status,403);
  assert.equal((await deployedWorker.fetch(direct(),env)).status,200);
  assert.equal(fetchMock.mock.callCount(),1);
  assert.equal(logger.mock.callCount(),2);
  assert.deepEqual(logger.mock.calls[0].arguments,[{event:'garmin_push_rejected',stage:'proxy_chain',count:1}]);
  assert.deepEqual(logger.mock.calls[1].arguments,[{
    event:'garmin_push_ingress',outcome:'upstream_acknowledged',status:200,
  }]);
});
