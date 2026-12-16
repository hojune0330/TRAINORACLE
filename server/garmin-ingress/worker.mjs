import {inCidrs} from '../garmin-integration/delivery-source.mjs';
import {INGRESS_VERSION,INGRESS_HEADERS,IngressError,deny,unavailable,requireConfig,keyFromHex,hex,sourceIpv4,exactIngressUrl,requireIngressRequest,clientIdHeader,signatureText,safeHeaders,ingressResponse,boundedBody} from './protocol.mjs';

/** Direct Garmin -> Cloudflare only. A Worker subrequest can alter client IP
 * headers; CF-Worker is platform-added to fetch subrequests and is rejected.
 * Do not mount behind another CDN, Worker or a service binding. See README. */
export function createGarminIngressWorker({keyId,audience,secretHex,publicUrl,originUrl,gatewayAnonJwt},{fetchImpl=fetch,cryptoImpl=crypto,now=()=>Date.now(),logOutcome=()=>{}}={}){
  requireConfig({keyId,audience,secretHex});publicUrl=exactIngressUrl(publicUrl);originUrl=exactIngressUrl(originUrl,{supabaseOrigin:true});
  if(new URL(publicUrl).origin===new URL(originUrl).origin)unavailable();
  // The direct workers.dev runtime can expose a duplicate internal IP header.
  // Keep the original, stricter rule on Pages, custom hosts and previews.
  const directWorker=publicUrl==='https://trainoracle-garmin-ingress.hojune0330.workers.dev/webhooks/garmin';
  const supabaseOrigin=new URL(originUrl).pathname.startsWith('/functions/v1/');
  if(supabaseOrigin&&(typeof gatewayAnonJwt!=='string'||!/^eyJ[A-Za-z0-9_-]+\.eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(gatewayAnonJwt)))unavailable();
  const rawKey=keyFromHex(secretHex);
  const keyPromise=cryptoImpl.subtle.importKey('raw',rawKey,{name:'HMAC',hash:'SHA-256'},false,['sign']);
  rawKey.fill(0);
  return Object.freeze({async fetch(request){
    // Count rejected POSTs only on the configured URL. They are untrusted
    // traffic, never evidence of a Garmin delivery. Other traffic stays silent.
    let check='request';
    const report=(outcome,status)=>{
      if(request.method!=='POST'||request.url!==publicUrl)return;
      try{
        if(check)logOutcome({event:'garmin_push_rejected',stage:check,count:1});
        else logOutcome({event:'garmin_push_ingress',outcome,status});
      }
      catch{/* Telemetry must not turn a delivery into a failure. */}
    };
    try{
      requireIngressRequest(request);if(request.url!==publicUrl)deny();
      // request.cf is runtime metadata, not a header. Tests explicitly supply a
      // synthetic marker; a normal Request outside Cloudflare fails closed.
      check='runtime';
      if(!request.cf||typeof request.cf!=='object'||typeof request.cf.colo!=='string'||!request.cf.colo)deny();
      check='worker_chain';
      if(request.headers.has('cf-worker'))deny();
      check='peer_format';
      const sourceIp=sourceIpv4(request.headers.get('cf-connecting-ip'));
      // Never authorize from X-Real-IP, X-Forwarded-For or a caller hint.
      // A Worker subrequest may change both IP headers, so the unconditional
      // CF-Worker veto above must run even when these values match.
      check='proxy_chain';
      const duplicate=request.headers.get('x-real-ip');
      if(duplicate!==null&&(!directWorker||duplicate!==sourceIp))deny();
      check='peer_range';
      if(!inCidrs(sourceIp))deny();
      check=null;
      const clientId=clientIdHeader(request),body=await boundedBody(request);
      const nonce=hex(cryptoImpl.getRandomValues(new Uint8Array(16))),timestamp=String(Math.floor(now()/1000));
      const bodySha256=hex(await cryptoImpl.subtle.digest('SHA-256',body));
      const fields={keyId,audience,timestamp,nonce,sourceIp,bodySha256,clientId};
      const signature=hex(await cryptoImpl.subtle.sign('HMAC',await keyPromise,new TextEncoder().encode(signatureText(fields))));
      // Never forward caller authorization/cookies/forwarding/signature headers.
      const headers=safeHeaders(clientId);headers.set(INGRESS_HEADERS.version,INGRESS_VERSION);
      for(const name of ['keyId','audience','timestamp','nonce','sourceIp','bodySha256'])headers.set(INGRESS_HEADERS[name],fields[name]);
      headers.set(INGRESS_HEADERS.signature,signature);
      // The public anon JWT satisfies the platform gateway only. It cannot
      // replace the signed Garmin envelope or a user's authenticated session.
      if(supabaseOrigin)headers.set('authorization',`Bearer ${gatewayAnonJwt}`);
      // Workers before 2026-12-22 reject redirect mode "error" before dispatch.
      // Never follow a Location with the signed body. Reject every 3xx below.
      const response=await fetchImpl(originUrl,{method:'POST',headers,body,redirect:'manual',cache:'no-store',credentials:'omit',signal:AbortSignal.timeout(20000)});
      // ACK only the existing durable ingress handler's 200; do not reflect an
      // origin body, headers, redirects, errors or credentials to the sender.
      if(response.body)void response.body.cancel().catch(()=>{});
      if(response.status!==200){
        const status=[400,403,409,413,415,422,429].includes(response.status)?response.status:503;
        report('upstream_not_acknowledged',status);
        return ingressResponse(status,{error:'INGRESS_UNAVAILABLE'});
      }
      report('upstream_acknowledged',200);
      return ingressResponse(200,{accepted:true});
    }catch(error){
      const ingressError=error instanceof IngressError;
      const status=ingressError?error.status:503;
      report(ingressError?'ingress_rejected':'ingress_unavailable',status);
      return ingressResponse(status,{error:ingressError?error.code:'INGRESS_UNAVAILABLE'});
    }
  }});
}

// Environment objects are stable per deployment in Workers. No credentials are
// written to logs, requests, storage or generated configuration.
const workers=new WeakMap();
export default {async fetch(request,env){
  try{
    let worker=workers.get(env);if(!worker){worker=createGarminIngressWorker({
      keyId:env.TRAINORACLE_GARMIN_INGRESS_KEY_ID,audience:env.TRAINORACLE_GARMIN_INGRESS_AUDIENCE,
      secretHex:env.TRAINORACLE_GARMIN_INGRESS_SECRET_HEX,publicUrl:env.TRAINORACLE_GARMIN_INGRESS_PUBLIC_URL,originUrl:env.TRAINORACLE_GARMIN_INGRESS_ORIGIN_URL,gatewayAnonJwt:env.TRAINORACLE_GARMIN_GATEWAY_JWT??env.SUPABASE_ANON_KEY,
    },{logOutcome:record=>console.info(record)});workers.set(env,worker);}return await worker.fetch(request);
  }catch{return ingressResponse(503,{error:'INGRESS_CONFIGURATION_PENDING'});}
}};
