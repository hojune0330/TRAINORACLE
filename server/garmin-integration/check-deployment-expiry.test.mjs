import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {expiryState} from './check-deployment-expiry.mjs';
test('deployment expiry alerts at 14/7/1 days and expired; invalid metadata fails',()=>{
  const expiry='2026-12-04T15:00:00Z',end=Date.parse(expiry);
  for(const [days,level] of [[15,'READY'],[14,'FOURTEEN_DAYS'],[7,'SEVEN_DAYS'],[1,'ONE_DAY'],[0,'EXPIRED']])assert.equal(expiryState(expiry,end-days*86400000).level,level);
  assert.throws(()=>expiryState('invalid'));
});
test('null or undefined expiresAt means non-expiring and stays READY',()=>{
  for(const value of [null,undefined]){
    assert.deepEqual(expiryState(value),{days:null,level:'READY'});
    assert.deepEqual(expiryState(value,Date.parse('2030-01-01T00:00:00Z')),{days:null,level:'READY'});
  }
});
test('checked-in deployment credential metadata is non-expiring and passes',async()=>{
  const metadata=JSON.parse(await readFile(new URL('./deployment-credential.json',import.meta.url),'utf8'));
  assert.equal(metadata.expiresAt,null);
  assert.deepEqual(expiryState(metadata.expiresAt),{days:null,level:'READY'});
});
