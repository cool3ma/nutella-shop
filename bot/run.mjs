import {storage} from './storage.mjs';
import {command, offersFor, changes, status, home, savedUrl, invalidLink, menu} from './alerts.mjs';
import {sync,receive} from './link.mjs';
import {setTimeout as wait} from 'node:timers/promises';

const token = process.env.TELEGRAM_BOT_TOKEN?.trim();
async function telegram(method, body) {
  const response = await fetch('https://api.telegram.org/bot' + token + '/' + method, {
    method:'POST', headers:{'Content-Type':'application/json'}, signal:AbortSignal.timeout(15000),
    redirect:'error', body:JSON.stringify(body)
  });
  const result = await response.json();
  if (response.status === 403 && method === 'sendMessage') return false;
  if (!result.ok) throw Error('Telegram ' + method + ' failed: ' + response.status);
  return result.result;
}

async function feed(language) {
  const res = await fetch('https://fortnite-api.com/v2/shop?language=' + language,
    {signal:AbortSignal.timeout(18000)});
  if (!res.ok) throw Error('Fortnite shop unavailable');
  return (await res.json()).data;
}

async function run() {
  const bot = await telegram('getMe',{});
  if (bot.username?.toLowerCase() !== 'nutellatracker_bot') throw Error('Telegram bot name mismatch');
  const {state,save} = await storage(token);
  if (state.menuVersion !== 2) {
    await telegram('setMyCommands',{commands:menu});
    state.menuVersion = 2;
  }
  const updates = await telegram('getUpdates',{allowed_updates:['message'],limit:40,timeout:0});
  const replies = [];
  const enqueue = (id,text) => replies.push({id,text});
  const statusRequested = new Set();
  for (const update of updates) {
    const m = update.message;
    if (m?.chat?.type !== 'private' || !m.text || m.from?.id !== m.chat.id || m.from.is_bot) continue;
    const id = String(m.chat.id);
    if (!state.users[id] && !/^\/(start|sync|help|status|stop|resume)\b/i.test(m.text)) continue;
    const user = state.users[id] ?? {keys:[], active:{}};
    if (m.message_id <= (user.lastMessage ?? 0)) continue;
    if (!state.users[id] && Object.keys(state.users).length >= 100) {
      enqueue(id,'Пока не могу подключить ещё один список. Бот уже отслеживает избранное 100 человек.');
      continue;
    }
    const pair = m.text.trim().match(/^\/start s1_([\w-]{43})$/);
    if (/^\/(status|resume)$/i.test(m.text.trim())) statusRequested.add(id);
    else statusRequested.delete(id);
    if (pair) {
      const previous = user.link;
      const updated = {...user,paused:false};
      try {
        await sync(updated,id,token,pair[1]);
        Object.assign(user,updated);
        enqueue(id,status(user));
        if (previous && previous !== user.link) {
          await receive(previous,id,'detached',token).catch(()=>{});
        }
      } catch {
        enqueue(id,invalidLink);
      }
    } else {
      enqueue(id,command(user,m.text));
    }
    if (!user.keys.length && !user.link) continue;
    state.users[id] = user;
    user.lastMessage = m.message_id;
  }
  async function send(id,text,shop=false) {
    const button = shop ? {text:'Открыть магазин',url:home} : {text:'Открыть избранное',url:savedUrl};
    return telegram('sendMessage',{chat_id:Number(id),text,parse_mode:'HTML',
      reply_markup:{inline_keyboard:[[button]]},link_preview_options:{is_disabled:true}});
  }
  // Keep the last confirmed list on service errors. Empty lists can become active again.
  const linked = Object.entries(state.users).filter(([,user])=>user.link);
  for (let i=0; i<linked.length; i+=10) {
    await Promise.all(linked.slice(i,i+10).map(async ([id,user])=>{
      try {
        await sync(user,id,token);
        if (statusRequested.has(id)) replies.findLast(r=>r.id===id).text = status(user);
      } catch {
        if (statusRequested.has(id)) replies.findLast(r=>r.id===id).text = 'Пока не могу свериться с сайтом. Последний список у меня есть, но недавние изменения могли не дойти. Попробую ещё раз через 15 минут.' +
          (user.paused ? '\n\n🔕 Уведомления на паузе. Нажми /resume, чтобы включить их.' : '');
        console.warn('List sync unavailable. Keeping the last confirmed list.');
      }
    }));
  }
  // Only confirm subscriptions that were successfully stored.
  await save();
  const answered = new Set();
  for (const {id,text} of replies) {
    if (answered.has(id)) await wait(1100);
    if (!await send(id,text) && state.users[id]) state.users[id].paused = true;
    answered.add(id);
  }
  await save();
  if (updates.length) {
    await telegram('getUpdates',{offset:updates.at(-1).update_id + 1,timeout:0,limit:1});
  }
  const watchers = Object.entries(state.users).filter(([,u]) => !u.paused && u.keys.length);
  if (!watchers.length) return;
  const [ru,en] = await Promise.all([feed('ru'),feed('en').catch(()=>null)]);
  const now = Date.now();
  const offers = offersFor(ru,en,now);
  for (const [id,user] of watchers) {
    const {messages,active} = changes(user,offers,now);
    for (const text of messages) {
      if (answered.has(id) || messages.length > 1) await wait(1100);
      if (!await send(id,text,true)) { user.paused = true; break; }
    }
    user.active = active;
    if (messages.length) await save();
  }
  await save();
  console.log('Checked the current rotation.');
}

if (!token) throw Error('Missing TELEGRAM_BOT_TOKEN');
else run().catch(error => {
  // Never log HTTP URLs, incoming updates, chat IDs or API response bodies.
  console.error(/^(Telegram |GitHub state |Shop not current|Empty shop|Fortnite shop)/.test(error.message)
    ? error.message : 'Alert check failed. Check connectivity and the subscription encryption key.');
  process.exitCode = 1;
});
