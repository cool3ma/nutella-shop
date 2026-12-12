import {createCipheriv, createDecipheriv, hkdfSync, randomBytes} from 'node:crypto';

const branch = 'telegram-state';
const file = 'subscriptions.enc';
const key = token => hkdfSync('sha256', token, 'nutella-shop', 'telegram-state:v1', 32);
export function seal(state, token) {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key(token), iv);
  const data = Buffer.concat([cipher.update(Buffer.from(JSON.stringify(state))), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), data]).toString('base64');
}
export function unseal(text, token) {
  const data = Buffer.from(text, 'base64');
  const cipher = createDecipheriv('aes-256-gcm', key(token), data.subarray(0,12));
  cipher.setAuthTag(data.subarray(12,28));
  return JSON.parse(Buffer.concat([cipher.update(data.subarray(28)), cipher.final()]).toString());
}

async function github(path, body, method = body ? 'POST' : 'GET') {
  const res = await fetch('https://api.github.com/repos/' + process.env.GITHUB_REPOSITORY + '/' + path, {
    method, signal:AbortSignal.timeout(15000), redirect:'error',
    headers:{Authorization:'Bearer ' + process.env.GITHUB_TOKEN, 'Content-Type':'application/json'},
    body:JSON.stringify(body)
  });
  if (res.status === 404 && path === 'git/ref/heads/' + branch) return null;
  if (!res.ok) throw Error('GitHub state request failed: ' + res.status);
  return res.json();
}

// Only encrypted data is committed. A failed read must never initialize a blank subscription list.
export async function storage(token) {
  const exists = await github('git/ref/heads/' + branch);
  const entry = exists ? await github('contents/' + file + '?ref=' + branch) : null;
  const state = exists ? unseal(Buffer.from(entry.content, 'base64').toString(),token) : {users:{}};
  let sha = entry?.sha;
  let previous = JSON.stringify(state);
  return {state, async save() {
    const next = JSON.stringify(state);
    if (previous === next) return;
    const message = 'Update encrypted subscriptions';
    const content = seal(state,token);
    if (!sha) {
      const tree = await github('git/trees',{tree:[{path:file,mode:'100644',type:'blob',content}]});
      const commit = await github('git/commits',{tree:tree.sha,message,parents:[]});
      await github('git/refs',{ref:'refs/heads/' + branch,sha:commit.sha});
      sha = tree.tree[0].sha;
    } else {
      const result = await github('contents/' + file, {
        branch, message, sha, content:Buffer.from(content).toString('base64')
      },'PUT');
      sha = result.content.sha;
    }
    previous = next;
  }};
}
