import {handleBot,scheduled,checkFavorites} from './telegram.mjs';
const site = 'https://cool3ma.github.io';
const isKey = value => typeof value === 'string' && /^[A-Za-z0-9_-]{43}$/.test(value);
const headers = {
  'Access-Control-Allow-Origin':site,
  'Access-Control-Allow-Methods':'POST, OPTIONS',
  'Access-Control-Allow-Headers':'Content-Type',
  'Cache-Control':'no-store'
};
const reply = (data, status=200) => Response.json(data,{headers,status});
const digest = async value => btoa(String.fromCharCode(...new Uint8Array(
  await crypto.subtle.digest('SHA-256',new TextEncoder().encode(value))
)));

const local = env => (url,init) => lists(new Request(url,init),env,true);
export default {
  async scheduled(event,env,ctx) {
    ctx.waitUntil(scheduled(env,local(env)));
  },
  async fetch(req,env,ctx) {
    const changed = id => ctx?.waitUntil(checkFavorites(env,local(env),id));
    if (new URL(req.url).pathname === '/v1') return lists(req,env,false,changed);
    try { return await handleBot(req,env,local(env),undefined,changed); }
    catch { return new Response('Retry',{status:503}); }
  }
};

async function lists(req,env,internal=false,changed) {
    if (new URL(req.url).pathname !== '/v1') return reply({},404);
    const origin = req.headers.get('Origin');
    if (origin && origin !== site) return reply({},403);
    if (req.method === 'OPTIONS') return new Response(null,{status:204,headers});
    if (req.method !== 'POST' || !req.headers.get('content-type')?.startsWith('application/json')) return reply({},415);
    if (!internal && !(Number(req.headers.get('content-length')) > 0 && Number(req.headers.get('content-length')) <= 180000)) return reply({},413);
    const data = await req.json().catch(()=>null);
    if (!isKey(data?.id)) return reply({},400);
    const {id, action, revision, payload} = data;
    const db = env.DB;
    const now = Date.now();
    // The browser is the only writer. The list table stores no chat IDs or AES keys.
    if (action === 'write' || action === 'status') {
      if (!isKey(data.writer)) return reply({},400);
      const writer = await digest(data.writer);
      let accepted = false;
      if (action === 'write') {
        if (!Number.isSafeInteger(revision) || revision < 1 || typeof payload !== 'string' ||
            !/^[A-Za-z0-9_-]{40,175000}$/.test(payload)) return reply({},400);
        const result = await db.prepare(`INSERT INTO lists(id,writer,payload,revision,created) VALUES(?,?,?,?,?)
          ON CONFLICT(id) DO UPDATE SET payload=excluded.payload,revision=excluded.revision
          WHERE lists.writer=excluded.writer AND lists.revision<excluded.revision AND lists.status!='detached'`)
          .bind(id,writer,payload,revision,now).run();
        accepted = result.meta.changes === 1;
      }
      const row = await db.prepare('SELECT revision,status,created FROM lists WHERE id=? AND writer=?').bind(id,writer).first();
      if (!row) return reply({},404);
      if (row.status === 'pending' && row.created < now - 86400000) return reply({status:'expired'});
      if (accepted && row.status === 'active' && row.revision === revision) changed?.(id);
      return reply({status:row.status, revision:row.revision});
    }
    if (!isKey(data.reader) || action !== 'read' || !['active','paused','detached'].includes(data.status)) return reply({},400);
    const reader = await digest(data.reader);
    const current = await db.prepare('SELECT reader,status,created FROM lists WHERE id=?').bind(id).first();
    if (!current) return reply({},404);
    if (current.reader && current.reader !== reader) return reply({},403);
    if (current.status === 'detached' || (!current.reader && current.created < now - 86400000)) return reply({},410);
    if (current.status !== data.status) {
      await db.prepare(`UPDATE lists SET reader=?,status=? WHERE id=? AND (reader IS NULL OR reader=?) AND status!='detached'`)
        .bind(reader,data.status,id,reader).run();
    }
    const row = await db.prepare('SELECT payload,revision FROM lists WHERE id=? AND reader=?').bind(id,reader).first();
    return row ? reply(row) : reply({},403);
}
