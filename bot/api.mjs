import {createHmac} from 'node:crypto';
import {home,savedUrl} from './alerts.mjs';
import {endpoint} from './link.mjs';

export const workerURL = new URL(endpoint).origin;
export const proof = (token, purpose) => createHmac('sha256',token).update('nutella-shop:v1:'+purpose).digest('base64url');

export async function telegram(token,method,body) {
  const response = await fetch('https://api.telegram.org/bot' + token + '/' + method, {
    method:'POST', headers:{'Content-Type':'application/json'}, signal:AbortSignal.timeout(9000),
    redirect:'error', body:JSON.stringify(body)
  });
  const result = await response.json();
  if (response.status === 403 && method === 'sendMessage') return false;
  if (!result.ok) throw Error('Telegram ' + method + ' failed: ' + response.status);
  return result.result;
}

export function message(chat,text,shop=false) {
  const button = shop ? {text:'Открыть магазин',url:home} : {text:'Открыть избранное',url:savedUrl};
  return {chat_id:Number(chat),text,parse_mode:'HTML',reply_markup:{inline_keyboard:[[button]]},
    link_preview_options:{is_disabled:true}};
}

export async function feed(language) {
  const res = await fetch('https://fortnite-api.com/v2/shop?language=' + language,
    {signal:AbortSignal.timeout(18000)});
  if (!res.ok) throw Error('Fortnite shop unavailable');
  return (await res.json()).data;
}
