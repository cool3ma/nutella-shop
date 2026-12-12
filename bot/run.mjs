import {storage,seal} from './storage.mjs';
import {offersFor,menu,profile} from './alerts.mjs';
import {telegram,proof,workerURL,feed} from './api.mjs';

const token = process.env.TELEGRAM_BOT_TOKEN?.trim();
const webhook = workerURL + '/telegram';

async function post(route,data) {
  const body = JSON.stringify({time:Date.now(),...data});
  const response = await fetch(workerURL + route,{
    method:'POST',redirect:'error',signal:AbortSignal.timeout(60000),
    headers:{'Content-Type':'application/json','X-Shop-Signature':proof(token,route+body)},body
  });
  if (!response.ok || await response.text() !== 'OK') throw Error('Worker '+route+' failed: '+response.status);
}

async function run() {
  const bot = await telegram(token,'getMe',{});
  if (bot.username?.toLowerCase() !== 'nutellatracker_bot') throw Error('Telegram bot name mismatch');
  const current = await telegram(token,'getWebhookInfo',{});
  if (current.url && current.url !== webhook) throw Error('Telegram webhook points to a different service');
  if (!current.url) {
    // Bootstrap once from the existing encrypted backup. Keep queued Telegram updates.
    const {state} = await storage(token);
    if (!state.users || !Object.keys(state.users).length) throw Error('GitHub state not found for migration');
    await post('/initialize',{state:seal(state,token)});
  }
  if (!current.url || (current.allowed_updates?.length && !current.allowed_updates.includes('callback_query'))) {
    await telegram(token,'setWebhook',{
      url:webhook,secret_token:proof(token,'webhook'),allowed_updates:['message','callback_query'],
      max_connections:1,drop_pending_updates:false
    });
  }
  if (!current.url || process.env.GITHUB_EVENT_NAME === 'push') {
    await telegram(token,'setMyCommands',{commands:menu});
    // Keep any custom profile text the owner has set in BotFather.
    for (const [field,method] of [['description','MyDescription'],['short_description','MyShortDescription']]) {
      const currentText = await telegram(token,'get'+method,{});
      if (!currentText[field]) await telegram(token,'set'+method,{[field]:profile[field]});
    }
  }
  // The Worker has its own schedule. GitHub also supplies a pre-parsed feed.
  const [ru,en] = await Promise.all([feed('ru'),feed('en').catch(()=>null)]);
  const offers = offersFor(ru,en,Date.now());
  const check = await telegram(token,'getWebhookInfo',{});
  if (check.url !== webhook || (check.allowed_updates?.length && !check.allowed_updates.includes('callback_query'))) {
    throw Error('Telegram did not confirm the webhook and buttons');
  }
  console.log('Telegram webhook active.');
  await post('/rotation',{offers:[...offers],pending:check.pending_update_count});
  console.log('Checked the current rotation.');
}

if (!token) throw Error('Missing TELEGRAM_BOT_TOKEN');
else run().catch(error => {
  console.error(/^(Telegram |Worker |GitHub state |Shop not current|Empty shop|Fortnite shop)/.test(error.message)
    ? error.message : 'Alert check failed. Check connectivity and the subscription encryption key.');
  process.exitCode = 1;
});
