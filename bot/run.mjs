import {storage} from './storage.mjs';
import {command, offersFor, changes} from './alerts.mjs';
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
  const updates = await telegram('getUpdates',{allowed_updates:['message'],limit:40,timeout:0});
  const replies = new Map();
  for (const update of updates) {
    const m = update.message;
    if (m?.chat?.type !== 'private' || !m.text || m.from?.id !== m.chat.id || m.from.is_bot) continue;
    const id = m.chat.id;
    if (!state.users[id] && !/^\/(start|sync|help|status|stop)\b/i.test(m.text)) continue;
    const user = state.users[id] ?? {keys:[], active:{}};
    if (m.message_id <= (user.lastMessage ?? 0)) continue;
    replies.set(id,command(user,m.text));
    // Starting the bot or asking for help does not create a subscription.
    if (!user.keys.length) continue;
    if (!state.users[id] && Object.keys(state.users).length >= 100) {
      replies.set(id,'Сейчас все места для подписок заняты. Список не сохранён.');
      continue;
    }
    state.users[id] = user;
    user.lastMessage = m.message_id;
  }
  async function send(id,text) {
    return telegram('sendMessage',{chat_id:Number(id),text,link_preview_options:{is_disabled:true}});
  }
  // Only confirm subscriptions that were successfully stored.
  await save();
  for (const [id,text] of replies) {
    if (!await send(id,text) && state.users[id]) state.users[id].paused = true;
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
      if (replies.has(Number(id)) || messages.length > 1) await wait(1100);
      if (!await send(id,text)) { user.paused = true; break; }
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
