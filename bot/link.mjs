import {createDecipheriv,createHash,createHmac} from 'node:crypto';
import {validKey,replaceList} from './alerts.mjs';
export const endpoint = 'https://nutella-favorites.link-1797075483901.workers.dev/v1';

export async function receive(code, chatId, status, token, request=fetch) {
  if (!/^[\w-]{43}$/.test(code)) throw Error('Invalid link');
  const key = Buffer.from(code,'base64url');
  const id = createHash('sha256').update(key).digest('base64url');
  const reader = createHmac('sha256',token).update('watch:' + chatId + ':' + id).digest('base64url');
  const res = await request(endpoint,{
    method:'POST', headers:{'Content-Type':'application/json'}, redirect:'manual',
    body:JSON.stringify({id,reader,status,action:'read'}),signal:AbortSignal.timeout(8000)
  });
  if (!res.ok) throw Error('Sync unavailable');
  if (status === 'detached') return;
  const {revision,payload} = await res.json();
  if (!Number.isSafeInteger(revision) || revision < 1) throw Error('Invalid revision');
  const bytes = Buffer.from(payload,'base64url');
  const decipher = createDecipheriv('aes-256-gcm',key,bytes.subarray(0,12));
  decipher.setAuthTag(bytes.subarray(-16));
  decipher.setAAD(Buffer.from(String(revision)));
  const keys = JSON.parse(Buffer.concat([decipher.update(bytes.subarray(12,-16)),decipher.final()]).toString());
  if (!Array.isArray(keys) || keys.length>500 || !keys.every(validKey)) throw Error('Invalid list');
  return {keys,revision};
}

export async function sync(user, chatId, token, code=user.link, request=fetch) {
  const {keys,revision} = await receive(code,chatId,user.paused ? 'paused':'active',token,request);
  if (user.link === code && revision <= user.revision) return;
  replaceList(user,keys);
  user.link = code;
  user.revision = revision;
}
