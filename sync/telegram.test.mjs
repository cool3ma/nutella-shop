import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {randomBytes,createHash,createCipheriv} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {seal,unseal} from '../bot/storage.mjs';
import {proof,telegram} from '../bot/api.mjs';
import {handleBot} from './telegram.mjs';
import worker from './worker.mjs';

const token='local-test';
const envForTest = ()=>{
  const db = new DatabaseSync(':memory:');
  db.exec(readFileSync(new URL('./schema.sql',import.meta.url),'utf8'));
  const wrap = (sql,args=[])=>({
    bind:(...values)=>wrap(sql,values),
    first:()=>db.prepare(sql).get(...args),
    all:()=>({results:db.prepare(sql).all(...args)}),
    run:()=>({meta:db.prepare(sql).run(...args)})
  });
  return {DB:{prepare:sql=>wrap(sql)},TELEGRAM_BOT_TOKEN:token};
};
const request=(path,data,headers)=>new Request('https://worker.test'+path,{
  method:'POST',headers,body:JSON.stringify(data)
});
const signed=(path,data)=>{
  const body={time:Date.now(),...data};
  return request(path,body,{'X-Shop-Signature':proof(token,path+JSON.stringify(body))});
};
const update=(text,message_id,secret=proof(token,'webhook'))=>request('/telegram',{
  message:{message_id,chat:{type:'private',id:111},from:{id:111},text}
},{'X-Telegram-Bot-Api-Secret-Token':secret});

test('Telegram calls use a Worker-compatible redirect mode and reject redirects',async t=>{
  t.mock.method(globalThis,'fetch',async (url,init)=>{
    assert.equal(init.redirect,'manual');
    return new Response(null,{status:302,headers:{location:'https://example.test/'}});
  });
  await assert.rejects(telegram(token,'getMe',{}),/redirected/);
});

test('Migrated favorites receive ordered commands immediately and preserve pause on retry',async()=>{
  const env=envForTest();
  const replies=[];
  const run=req=>handleBot(req,env,undefined,async (_,method,options)=>{
    assert.equal(method,'sendMessage');
    assert.equal(options.chat_id,111);
    replies.push(options.text);
    return true;
  });
  const state=seal({users:{111:{keys:['item:a'],active:{},paused:true,lastMessage:1}}},token);
  const init=()=>run(signed('/initialize',{state}));
  assert.equal((await init()).status,200);
  assert.equal((await run(update('/resume',2,'bad'))).status,403);
  await run(update('/start',2));
  await run(update('/resume',3));
  await init();
  await run(update('/status',4));
  await run(update('/stop',5));
  await run(update('/stop',5));
  assert.equal(replies.length,4);
  assert.match(replies[0],/на паузе/);
  assert.match(replies[1],/1 предмет/);
  assert.match(replies[2],/1 предмет/);
  assert.match(replies[3],/на паузе/);
  const record=()=>unseal(env.DB.prepare('SELECT payload FROM bot_users').first().payload,token);
  assert.equal(record().user.paused,true);
  assert.deepEqual(record().user.keys,['item:a']);
  const shop=()=>run(signed('/rotation',{offers:[['item:a',{name:'Один',price:800,included:false}]]}));
  await shop();
  assert.equal(replies.length,4);
  await run(update('/resume',6));
  env.DB.prepare("UPDATE bot_checks SET checked=1 WHERE name='lease'").run();
  await shop();
  assert.match(replies.at(-1),/800 В-баксов/);
  assert.equal(replies.length,6);
  await shop();
  assert.equal(replies.length,6);
});

test('A network failure replies through the original webhook and lets the next command through',async()=>{
  const env=envForTest();
  const state=seal({users:{111:{keys:['item:a'],active:{},paused:true}}},token);
  await handleBot(signed('/initialize',{state}),env);
  const run=req=>handleBot(req,env,undefined,async()=>{
    throw Object.assign(Error('offline'),{stage:'network_TypeError'});
  });
  const first=await (await run(update('/help',1))).json();
  assert.equal(first.method,'sendMessage');
  assert.equal(first.chat_id,111);
  assert.match(first.text,/Как связать/);
  assert.equal(await (await run(update('/help',1))).text(),'OK');
  const next=await (await run(update('/resume',2))).json();
  assert.match(next.text,/В списке 1 предмет/);
  assert.equal(unseal(env.DB.prepare('SELECT payload FROM bot_users').first().payload,token).user.paused,false);
});

test('A failed delivery can be retried without repeating the command',async()=>{
  const env=envForTest();
  const state=seal({users:{111:{keys:['item:a'],active:{}}}},token);
  await handleBot(signed('/initialize',{state}),env);
  await assert.rejects(handleBot(update('/stop',1),env,undefined,async()=>{throw Error('offline')}));
  let result;
  await handleBot(update('/stop',1),env,undefined,async(_,method,args)=>{result=args.text;return true});
  assert.match(result,/на паузе/);
});

test('Pair and pause commands update the site before the bot replies',async()=>{
  const env=envForTest();
  const key=randomBytes(32);
  const code=key.toString('base64url');
  const id=createHash('sha256').update(key).digest('base64url');
  const iv=randomBytes(12);
  const cipher=createCipheriv('aes-256-gcm',key,iv);
  cipher.setAAD(Buffer.from('1'));
  const payload=Buffer.concat([iv,cipher.update('["item:hero"]'),cipher.final(),cipher.getAuthTag()]).toString('base64url');
  const local=(url,init)=>{
    if (init.headers['Content-Type']) assert.equal(init.redirect,'manual');
    const req=new Request(url,init);
    req.headers.set('content-length',String(init.body.length));
    return worker.fetch(req,env);
  };
  const body=JSON.stringify({id,action:'write',writer:randomBytes(32).toString('base64url'),revision:1,payload});
  await local('https://worker.test/v1',{method:'POST',headers:{'content-type':'application/json'},body});
  const replies=[];
  const run=req=>handleBot(req,env,local,async(_,method,args)=>{
    replies.push([env.DB.prepare('SELECT status FROM lists').first().status,args.text]);
    return true;
  });
  await run(update('/start s1_'+code,1));
  await run(update('/start',2));
  await run(update('/stop',3));
  await run(update('/status',4));
  await run(update('/resume',5));
  assert.deepEqual(replies.map(([s])=>s),['active','active','paused','paused','active']);
  assert.match(replies[0][1],/1 предмет/);
  assert.match(replies[0][1],/Избранное подключено/);
  assert.match(replies[3][1],/паузе/);
  assert.match(replies[4][1],/Уведомления включены/);
});

test('Inline panels edit in place, keep typed commands independent and ignore repeated taps',async()=>{
  const env = envForTest();
  const state = seal({users:{111:{keys:['item:a','item:b'],active:{},lastMessage:20}}},token);
  await handleBot(signed('/initialize',{state}),env);
  const offers = JSON.stringify([['item:a',{name:'A & B',price:800,included:true}],['item:b',{name:'Expired',end:1}]]);
  env.DB.prepare('INSERT INTO shop_snapshot(slot,checked,offers) VALUES(1,?,?)').bind(Date.now(),offers).run();
  const calls = [];
  const run = req=>handleBot(req,env,undefined,async(_,method,args)=>{
    calls.push({method,...args});
    return true;
  });
  const tap = (id,name,actor=111)=>run(request('/telegram',{callback_query:{
    id,from:{id:actor},message:{chat:{type:'private',id:111},from:{is_bot:true},message_id:12},data:'ns:'+name
  }},{'X-Telegram-Bot-Api-Secret-Token':proof(token,'webhook')}));
  const buttons = ()=>calls.at(-1).reply_markup.inline_keyboard.flat().map(b=>b.callback_data);
  await tap('a','stop',222);
  await tap('b','unknown');
  assert.equal(calls.length,0);
  await tap('c','stop');
  assert.deepEqual(calls.map(c=>c.method),['answerCallbackQuery','editMessageText']);
  assert.equal(calls.at(-1).message_id,12);
  assert.ok(buttons().includes('ns:resume'));
  await tap('d','resume');
  assert.ok(buttons().includes('ns:stop'));
  await tap('c','stop');
  assert.equal(calls.at(-1).method,'answerCallbackQuery');
  await tap('e','list');
  assert.match(calls.at(-1).text,/уведомления включены.*[\s\S]*A &amp; B — только в комплекте за 800/);
  assert.doesNotMatch(calls.at(-1).text,/Expired/);
  await tap('f','help');
  assert.ok(buttons().includes('ns:status'));
  await tap('g','menu');
  assert.equal(calls.at(-1).method,'sendMessage');
  await run(update('/status',21));
  assert.match(calls.at(-1).text,/Уведомления включены/);
});

test('Pair and accepted edits check the current shop immediately, without duplicates or paused alerts',async t=>{
  const env=envForTest();
  const pending=[],messages=[];
  const ctx={waitUntil:promise=>pending.push(promise)};
  const run=req=>worker.fetch(req,env,ctx);
  const flush=async()=>Promise.all(pending.splice(0));
  t.mock.method(globalThis,'fetch',async (url,init)=>{
    assert.ok(url.endsWith('/sendMessage'));
    const {chat_id,text}=JSON.parse(init.body);
    assert.equal(chat_id,111);
    messages.push(text);
    return Response.json({ok:true,result:true});
  });
  const offers=[['item:a',{name:'Первый',price:800}],['item:b',{name:'Второй',price:1200}],
    ['item:c',{name:'Снят с продажи',price:300,end:Date.now()-1}]];
  await run(signed('/rotation',{offers}));
  const key=randomBytes(32), writer=randomBytes(32).toString('base64url');
  const id=createHash('sha256').update(key).digest('base64url');
  const write=async(revision,keys)=>{
    const iv=randomBytes(12);
    const cipher=createCipheriv('aes-256-gcm',key,iv);
    cipher.setAAD(Buffer.from(String(revision)));
    const payload=Buffer.concat([iv,cipher.update(JSON.stringify(keys)),cipher.final(),cipher.getAuthTag()]).toString('base64url');
    const body=JSON.stringify({id,action:'write',writer,revision,payload});
    const res=await run(new Request('https://worker.test/v1',{method:'POST',body,
      headers:{'content-type':'application/json','content-length':String(body.length)}}));
    assert.equal(res.status,200);
  };
  await write(1,['item:a']);
  assert.equal(pending.length,0);
  await run(update('/start s1_'+key.toString('base64url'),1));
  await flush();
  assert.match(messages[1],/Первый/);
  const list=['item:a','item:b','item:c'];
  await write(2,list);
  await write(2,list);
  assert.equal(pending.length,1);
  await flush();
  assert.match(messages[2],/Второй/);
  assert.doesNotMatch(messages[2],/Первый|Снят с продажи/);
  await run(signed('/rotation',{offers:offers.slice(0,2)}));
  assert.equal(messages.length,3);
  await run(update('/stop',2));
  await write(3,['item:a']);
  assert.equal(pending.length,0);
  assert.match(messages.at(-1),/паузе/);
});
