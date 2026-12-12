import {createHmac} from 'node:crypto';
import {home,savedUrl} from './alerts.mjs';
import {endpoint} from './link.mjs';

export const workerURL = new URL(endpoint).origin;
export const proof = (token, purpose) => createHmac('sha256',token).update('nutella-shop:v1:'+purpose).digest('base64url');

export async function telegram(token,method,body) {
  let response;
  const controller = new AbortController();
  const timer = setTimeout(()=>controller.abort(),9000);
  try {
    response = await fetch('https://api.telegram.org/bot' + token + '/' + method, {
      method:'POST', headers:{'Content-Type':'application/json'}, signal:controller.signal,
      redirect:'manual', body:JSON.stringify(body)
    });
  } catch (error) {
    const reason = /not a function/i.test(error.message) ? 'function' : /illegal invocation/i.test(error.message) ? 'invocation' :
      /signal/i.test(error.message) ? 'signal' : /url/i.test(error.message) ? 'url' :
      /fetch failed/i.test(error.message) ? 'fetch' : /connect/i.test(error.message) ? 'connect' : error.name;
    throw Object.assign(Error('Telegram request failed'),{stage:'network_'+reason});
  } finally {
    clearTimeout(timer);
  }
  if (response.status >= 300 && response.status < 400) throw Error('Telegram redirected a request');
  const result = await response.json().catch(()=>null);
  if (!result) throw Object.assign(Error('Telegram invalid response'),{stage:'invalid_'+response.status});
  if (response.status === 403 && method === 'sendMessage') return false;
  if (!result.ok) {
    const reason = /parse entities/i.test(result.description) ? 'markup' :
      /button/i.test(result.description) ? 'button' : /chat not found/i.test(result.description) ? 'chat' : 'error';
    throw Object.assign(Error('Telegram ' + method + ' failed: ' + response.status),{stage:'api_'+response.status+'_'+reason});
  }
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
