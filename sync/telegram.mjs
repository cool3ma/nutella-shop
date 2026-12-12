import {createHash,timingSafeEqual} from 'node:crypto';
import {command,status,listSummary,invalidLink,changes,offersFor} from '../bot/alerts.mjs';
import {sync,receive} from '../bot/link.mjs';
import {seal,unseal} from '../bot/storage.mjs';
import {message,telegram,proof,feed} from '../bot/api.mjs';

const ok = () => new Response('OK');
const secretMatches = (a,b) => a && a.length === b.length && /^[\w-]+$/.test(a) &&
  timingSafeEqual(Buffer.from(a),Buffer.from(b));
const chatKey = (token,id) => proof(token,'chat:'+id);
const listKey = link => createHash('sha256').update(Buffer.from(link,'base64url')).digest('base64url');
const pause = ms => new Promise(resolve=>setTimeout(resolve,ms));

async function save(db,token,chat,record,version,answered=null) {
  const value = seal(record,token);
  const statement = version
    ? db.prepare('UPDATE bot_users SET payload=?,version=version+1,answered=COALESCE(?,answered) WHERE chat=? AND version=?')
        .bind(value,answered,chat,version)
    : db.prepare('INSERT OR IGNORE INTO bot_users(chat,payload,answered) VALUES(?,?,?)').bind(chat,value,answered);
  return (await statement.run()).meta.changes === 1;
}

// Telegram delivers one update at a time. Persist the reply until Telegram accepts it.
async function handleCommand(data,db,token,local,send,changed) {
  const tap = data.callback_query;
  const m = tap ? tap.message : data.message;
  const sender = tap ? tap.from : m?.from;
  if (m?.chat?.type !== 'private' || !sender || sender.id !== m.chat.id || sender.is_bot) return ok();
  const action = tap && /^ns:(menu|status|list|help|stop|resume)$/.exec(tap.data)?.[1];
  if (tap ? !action || !tap.id || !m.from?.is_bot || !m.message_id : !m.text) return ok();
  const text = tap ? '/' + (['menu','list'].includes(action) ? 'status' : action) : m.text.trim();
  const page = action === 'list' ? '/list' : text.split(/\s+/,1)[0].toLowerCase();
  const edit = tap && action !== 'menu';
  if (tap) {
    // A replayed callback may already have expired. Its action is still idempotent.
    try { await send(token,'answerCallbackQuery',{callback_query_id:tap.id}); }
    catch { /* Expired tap. Still finish the saved action. */ }
  }
  async function respond(reply,user) {
    const body = message(id,reply,false,user,page);
    if (edit) {
      try {
        return await send(token,'editMessageText',{...body,message_id:m.message_id});
      } catch (error) {
        if (!error.stage?.startsWith('api_400_')) throw error;
      }
    }
    return send(token,'sendMessage',body);
  }
  const id = String(m.chat.id);
  const chat = chatKey(token,id);
  const row = await db.prepare('SELECT payload,version FROM bot_users WHERE chat=?').bind(chat).first();
  const record = row ? unseal(row.payload,token) : {id,user:{keys:[],active:{}}};
  const user = record.user;
  // A tap on an older panel has its own ID, unrelated to the last typed message.
  const key = tap ? 'tap:'+tap.id : 'msg:'+m.message_id;
  const retry = record.reply && (record.pending === key ||
    (!record.pending && !tap && m.message_id === user.lastMessage));
  if (!retry && (tap ? record.taps?.includes(tap.id) : m.message_id <= user.lastMessage)) return ok();
  if (record.reply && !retry) return new Response('Retry',{status:503});
  let version = row?.version ?? 0;
  if (!retry) {
    const pair = text.match(/^\/start s1_([\w-]{43})$/);
    if (!row && (pair || /^\/(sync|add)\b/i.test(text))) {
      const {total} = await db.prepare('SELECT COUNT(*) AS total FROM bot_users').first();
      if (total >= 100) {
        await send(token,'sendMessage',message(id,'Сейчас все 100 мест заняты. Не удалось подключить список.'));
        return ok();
      }
    }
    let reply;
    if (pair) {
      const previous = user.link;
      const updated = {...user,paused:false};
      try {
        await sync(updated,id,token,pair[1],local);
        Object.assign(user,updated);
        reply = status(user,'/start');
        if (previous && previous !== user.link) {
          await receive(previous,id,'detached',token,local).catch(()=>{});
        }
      } catch {
        reply = invalidLink;
      }
    } else {
      reply = command(user,text);
      let stale = false;
      if (user.link && /^\/(start|status|stop|resume)$/i.test(text)) {
        try {
          await sync(user,id,token,user.link,local);
          reply = /^\/start$/i.test(text) ? command(user,text) : status(user);
        } catch {
          stale = true;
        }
      }
      if (action === 'list' && (user.link || user.keys.length)) {
        const snapshot = await db.prepare('SELECT checked,offers FROM shop_snapshot WHERE slot=1').first();
        reply = listSummary(user,snapshot);
      }
      if (stale) reply += '\n\nСайт пока не ответил. Показываю последний сохранённый список.';
    }
    if (!row && !user.keys.length && !user.link) {
      await respond(reply,user);
      return ok();
    }
    if (tap) record.taps = [...(record.taps ?? []).slice(-15),tap.id];
    else user.lastMessage = m.message_id;
    record.pending = key;
    record.reply = reply;
    if (!await save(db,token,chat,record,version)) return new Response('Retry',{status:503});
    version++;
  }
  if (!await respond(record.reply,user)) user.paused = true;
  record.reply = null;
  record.pending = null;
  const saved = await save(db,token,chat,record,version,Date.now());
  if (saved && user.link && !user.paused && user.keys.length && /^\/(?:resume$|start s1_)/i.test(text)) {
    changed?.(listKey(user.link));
  }
  return ok();
}

async function stamp(db,name,time=Date.now()) {
  await db.prepare('INSERT INTO bot_checks(name,checked) VALUES(?,?) ON CONFLICT(name) DO UPDATE SET checked=excluded.checked')
    .bind(name,time).run();
}

async function importOnce(db,token,payload) {
  if (await db.prepare("SELECT checked FROM bot_checks WHERE name='import'").first()) return;
  const {users} = unseal(payload,token);
  for (const [id,user] of Object.entries(users)) {
    await save(db,token,chatKey(token,id),{id,user},0);
  }
  await stamp(db,'import');
}

const interval = 15 * 60 * 1000;
async function shopOffers(db,provided,now,allowCache) {
  const today = new Date(now).toISOString().slice(0,10);
  if (allowCache) {
    const snapshot = await db.prepare('SELECT checked,offers FROM shop_snapshot WHERE slot=1').first();
    if (snapshot && now - snapshot.checked < interval &&
        new Date(snapshot.checked).toISOString().startsWith(today)) {
      return new Map(JSON.parse(snapshot.offers).filter(([,offer]) =>
        (!offer.end || offer.end > now) && (!offer.start || offer.start <= now)));
    }
  }
  let offers = provided;
  if (!offers) {
    const [ru,en] = await Promise.all([feed('ru'),feed('en').catch(()=>null)]);
    offers = offersFor(ru,en,now);
  }
  if (!offers.size) throw Error('Empty shop');
  await db.prepare('INSERT INTO shop_snapshot(slot,checked,offers) VALUES(1,?,?) ON CONFLICT(slot) DO UPDATE SET checked=excluded.checked,offers=excluded.offers')
    .bind(now,JSON.stringify([...offers])).run();
  return offers;
}

async function checkShop(db,token,local,send,provided=null,target=null) {
  const now = Date.now();
  // Serialize scheduled checks, GitHub backups and on-change delivery.
  const lock = await db.prepare("INSERT INTO bot_checks(name,checked) VALUES('lease',?) ON CONFLICT(name) DO UPDATE SET checked=excluded.checked WHERE checked<?")
    .bind(now,now-120000).run();
  if (!lock.meta.changes) return false;
  try {
    await deliver(db,token,local,send,provided,target,now);
    await stamp(db,target ? 'favorites' : 'rotation',now);
    return true;
  } finally {
    await db.prepare("UPDATE bot_checks SET checked=0 WHERE name='lease' AND checked=?").bind(now).run();
  }
}

async function deliver(db,token,local,send,provided,target,now) {
  const rows = await db.prepare('SELECT chat,payload,version FROM bot_users').all();
  let offers = target ? null : await shopOffers(db,provided,now,false);
  let retry = false;
  for (const row of rows.results) {
    const record = unseal(row.payload,token);
    const {id,user} = record;
    if (target && (!user.link || listKey(user.link) !== target)) continue;
    if (user.paused) continue;
    if (record.reply) { retry=true; continue; }
    const before = JSON.stringify(user);
    if (user.link) {
      try { await sync(user,id,token,user.link,local); }
      catch { retry=true; continue; }
    }
    if (user.keys.length && !offers) offers = await shopOffers(db,null,now,true);
    const {messages,active} = changes(user,offers,now);
    user.active = active;
    if (before === JSON.stringify(user) && !messages.length) continue;
    if (messages.length) {
      const latest = await db.prepare('SELECT version FROM bot_users WHERE chat=?').bind(row.chat).first();
      if (latest?.version !== row.version) { retry=true; continue; }
      for (const [n,text] of messages.entries()) {
        if (n) await pause(1100);
        if (!await send(token,'sendMessage',message(id,text,true))) {user.paused=true; break;}
      }
    }
    if (!await save(db,token,row.chat,record,row.version)) retry=true;
  }
  if (retry) await stamp(db,'retry');
}

export async function checkFavorites(env,local,target,send=telegram) {
  const token = env.TELEGRAM_BOT_TOKEN?.trim();
  if (!token || !target) return;
  const db = env.DB;
  try {
    // Let rapid heart edits settle and avoid two messages in the same second after pairing.
    for (const delay of [1100,1500,3000]) {
      await pause(delay);
      if (await checkShop(db,token,local,send,null,target)) return;
    }
  } catch {
    await stamp(db,'favorites_error');
  }
  await stamp(db,'retry');
}

export async function scheduled(env,local) {
  const token = env.TELEGRAM_BOT_TOKEN?.trim();
  if (!token || !await env.DB.prepare("SELECT checked FROM bot_checks WHERE name='import'").first()) return;
  const last = await env.DB.prepare("SELECT checked FROM bot_checks WHERE name='rotation'").first();
  const retry = await env.DB.prepare("SELECT checked FROM bot_checks WHERE name='retry'").first();
  if (last && Date.now()-last.checked < interval-60000 && !(retry?.checked >= last.checked)) return;
  try { await checkShop(env.DB,token,local,telegram); }
  catch { await stamp(env.DB,'rotation_error'); throw Error('Shop check failed'); }
}

export async function handleBot(req,env,local,send=telegram,changed) {
  const token = env.TELEGRAM_BOT_TOKEN?.trim();
  if (!token || req.method !== 'POST') return new Response(null,{status:404});
  const route = new URL(req.url).pathname;
  const header = req.headers.get('X-Telegram-Bot-Api-Secret-Token');
  if (route === '/telegram') {
    if (!secretMatches(header,proof(token,'webhook'))) return new Response(null,{status:403});
    let responseBody;
    const reply = async (token,method,args) => {
      try {
        return await send(token,method,args);
      } catch (error) {
        if (!error.stage?.startsWith('network_') || !['sendMessage','editMessageText'].includes(method)) throw error;
        // Telegram also accepts a Bot API call in the webhook response.
        await stamp(env.DB,'inline_'+error.stage);
        responseBody = {method,...args};
        return true;
      }
    };
    try {
      const result = await handleCommand(await req.json(),env.DB,token,local,reply,changed);
      return responseBody && result.ok ? Response.json(responseBody) : result;
    } catch (error) {
      await stamp(env.DB,'delivery_'+(error.stage || error.name));
      throw error;
    }
  }
  if (route !== '/initialize' && route !== '/rotation') return new Response(null,{status:404});
  const body = await req.text();
  if (!secretMatches(req.headers.get('X-Shop-Signature'),proof(token,route+body))) return new Response(null,{status:403});
  const data = JSON.parse(body);
  if (Math.abs(data.time-Date.now()) > 120000) return new Response(null,{status:400});
  if (route === '/initialize') await importOnce(env.DB,token,data.state);
  else {
    if (Number.isInteger(data.pending)) await stamp(env.DB,data.pending ? 'telegram_backlog' : 'telegram_caught_up');
    await checkShop(env.DB,token,local,send,new Map(data.offers));
  }
  return ok();
}
