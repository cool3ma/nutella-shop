import {timingSafeEqual} from 'node:crypto';
import {command,status,invalidLink,changes,offersFor} from '../bot/alerts.mjs';
import {sync,receive} from '../bot/link.mjs';
import {seal,unseal} from '../bot/storage.mjs';
import {message,telegram,proof,feed} from '../bot/api.mjs';

const ok = () => new Response('OK');
const secretMatches = (a,b) => a && a.length === b.length && /^[\w-]+$/.test(a) &&
  timingSafeEqual(Buffer.from(a),Buffer.from(b));
const chatKey = (token,id) => proof(token,'chat:'+id);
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
async function handleCommand(data,db,token,local,send) {
  const m = data.message;
  if (m?.chat?.type !== 'private' || !m.text || m.from?.id !== m.chat.id || m.from.is_bot) return ok();
  const id = String(m.chat.id);
  const chat = chatKey(token,id);
  const row = await db.prepare('SELECT payload,version FROM bot_users WHERE chat=?').bind(chat).first();
  const record = row ? unseal(row.payload,token) : {id,user:{keys:[],active:{}}};
  const user = record.user;
  if (m.message_id < user.lastMessage || (m.message_id === user.lastMessage && !record.reply)) return ok();
  let version = row?.version ?? 0;
  if (m.message_id !== user.lastMessage) {
    const text = m.text.trim();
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
        reply = status(user);
        if (previous && previous !== user.link) {
          await receive(previous,id,'detached',token,local).catch(()=>{});
        }
      } catch {
        reply = invalidLink;
      }
    } else {
      reply = command(user,text);
      if (user.link && /^\/(start|status|stop|resume)$/i.test(text)) {
        try {
          await sync(user,id,token,user.link,local);
          if (/^\/(start|status)$/i.test(text)) reply = command(user,text);
          if (/^\/resume$/i.test(text)) reply = status(user);
        } catch {
          reply += '\n\nНе удалось свериться с сайтом. Последние изменения могут появиться позже.';
        }
      }
    }
    if (!row && !user.keys.length && !user.link) {
      await send(token,'sendMessage',message(id,reply));
      return ok();
    }
    user.lastMessage = m.message_id;
    record.reply = reply;
    if (!await save(db,token,chat,record,version)) return new Response('Retry',{status:503});
    version++;
  }
  if (!await send(token,'sendMessage',message(id,record.reply))) user.paused = true;
  record.reply = null;
  await save(db,token,chat,record,version,Date.now());
  return ok();
}

async function stamp(db,name) {
  await db.prepare('INSERT INTO bot_checks(name,checked) VALUES(?,?) ON CONFLICT(name) DO UPDATE SET checked=excluded.checked')
    .bind(name,Date.now()).run();
}

async function importOnce(db,token,payload) {
  if (await db.prepare("SELECT checked FROM bot_checks WHERE name='import'").first()) return;
  const {users} = unseal(payload,token);
  for (const [id,user] of Object.entries(users)) {
    await save(db,token,chatKey(token,id),{id,user},0);
  }
  await stamp(db,'import');
}

async function checkShop(db,token,local,send,provided=null) {
  const now = Date.now();
  // A scheduled check and a GitHub backup can coincide. Only one should send alerts.
  const lock = await db.prepare("INSERT INTO bot_checks(name,checked) VALUES('lease',?) ON CONFLICT(name) DO UPDATE SET checked=excluded.checked WHERE checked<?")
    .bind(now,now-120000).run();
  if (!lock.meta.changes) return;
  const rows = await db.prepare('SELECT chat,payload,version FROM bot_users').all();
  let offers = provided;
  for (const row of rows.results) {
    const record = unseal(row.payload,token);
    const {id,user} = record;
    if (user.paused || record.reply) continue;
    const before = JSON.stringify(user);
    if (user.link) await sync(user,id,token,user.link,local).catch(()=>{});
    if (user.keys.length && !offers) {
      const [ru,en] = await Promise.all([feed('ru'),feed('en').catch(()=>null)]);
      offers = offersFor(ru,en,now);
    }
    const {messages,active} = changes(user,offers,now);
    user.active = active;
    if (before === JSON.stringify(user) && !messages.length) continue;
    if (messages.length) {
      const latest = await db.prepare('SELECT version FROM bot_users WHERE chat=?').bind(row.chat).first();
      if (latest?.version !== row.version) continue;
      for (const [n,text] of messages.entries()) {
        if (n) await pause(1100);
        if (!await send(token,'sendMessage',message(id,text,true))) {user.paused=true; break;}
      }
    }
    await save(db,token,row.chat,record,row.version);
  }
  await stamp(db,'rotation');
}

export async function scheduled(env,local) {
  const token = env.TELEGRAM_BOT_TOKEN?.trim();
  if (!token || !await env.DB.prepare("SELECT checked FROM bot_checks WHERE name='import'").first()) return;
  await checkShop(env.DB,token,local,telegram);
}

export async function handleBot(req,env,local,send=telegram) {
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
        if (!error.stage?.startsWith('network_') || method !== 'sendMessage') throw error;
        // Telegram also accepts a Bot API call in the webhook response.
        await stamp(env.DB,'inline_'+error.stage);
        responseBody = {method,...args};
        return true;
      }
    };
    try {
      const result = await handleCommand(await req.json(),env.DB,token,local,reply);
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
