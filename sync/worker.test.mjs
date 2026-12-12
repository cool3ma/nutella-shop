import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {randomBytes, createHash, createCipheriv} from 'node:crypto';
import worker from './worker.mjs';
import {sync,receive} from '../bot/link.mjs';

function testStore() {
  const db = new DatabaseSync(':memory:');
  db.exec(readFileSync(new URL('./schema.sql',import.meta.url),'utf8'));
  const env = {DB:{prepare:sql=>({bind:(...args)=>({
    first:()=>db.prepare(sql).get(...args),run:()=>({meta:db.prepare(sql).run(...args)})
  })})}};
  const request = async (url,options)=>{
    const req = new Request(url,options);
    req.headers.set('content-length',String(options.body.length));
    return worker.fetch(req,env);
  };
  return async data=>request('https://example.test/v1',{method:'POST',
    headers:{'content-type':'application/json'},body:JSON.stringify(data)});
}

test('Browser updates, single Telegram recipient, retries and empty favorites',async()=>{
  const send = testStore();
  const request = (_,options)=>send(JSON.parse(options.body));
  const key = randomBytes(32);
  const code = key.toString('base64url');
  const id = createHash('sha256').update(key).digest('base64url');
  const writer = randomBytes(32).toString('base64url');
  const status = async()=> (await send({action:'status',id,writer})).json();
  const upload = (revision,keys,auth=writer)=>{
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm',key,iv);
    cipher.setAAD(Buffer.from(String(revision)));
    const payload = Buffer.concat([iv,cipher.update(JSON.stringify(keys)),cipher.final(),cipher.getAuthTag()]).toString('base64url');
    return send({action:'write',id,writer:auth,payload,revision});
  };
  const user = {keys:['item:existing'],active:{}};
  const refresh = ()=>sync(user,'123','test',code,request);
  await upload(1,['item:hero']);
  assert.equal((await status()).status,'pending');
  await refresh();
  assert.equal((await status()).status,'active');
  assert.deepEqual(user.keys,['item:hero']);
  await assert.rejects(sync({},'456','test',code,request));
  await upload(2,['item:hero','item:other']);
  await upload(1,['item:old']);
  await upload(7,[],randomBytes(32).toString('base64url'));
  await refresh();
  assert.deepEqual(user.keys,['item:hero','item:other']);
  await upload(3,[]);
  await refresh();
  assert.deepEqual(user.keys,[]);
  user.paused=true;
  await upload(4,['item:back']);
  await refresh();
  assert.equal((await status()).status,'paused');
  assert.deepEqual(user.keys,['item:back']);
  await receive(code,'123','detached','test',request);
  await assert.rejects(refresh());
  assert.equal((await status()).status,'detached');
  assert.deepEqual(user.keys,['item:back']);
});
