'use strict';
const fs = require('node:fs');
const path = require('node:path');
const forge = 'https://riftforge.co.uk';
const outfits = forge + '/outfits/';
const catalog = 'https://fortnite-api.com/v2/cosmetics/br?language=en';
const idOK = id => typeof id === 'string' && /^[a-z0-9_-]{1,140}$/i.test(id);
const lower = id => id.toLowerCase();
function check(ok,msg) { if (!ok) throw new Error(msg); }
function attr(tag,key) { return tag?.match(new RegExp('\\s'+key+'="([^"]*)"'))?.[1]; }
function source(html) {
  const tag=html.match(/<ul\b[^>]*\bdata-cards\b[^>]*>/i)?.[0];
  const src=attr(tag,'data-src'), total=Number(attr(tag,'data-total'));
  check(/^\/outfits\/items\.json(?:\?v=[a-z0-9_-]+)?$/i.test(src) && Number.isInteger(total) && total>2900, 'Unknown outfit feed');
  const cards=[...html.matchAll(/<a\b[^>]*\bdata-id="[^"]+"[^>]*>/gi)].map(([a])=>[attr(a,'data-id'),/\sdata-3d(?:\s|>)/.test(a)]);
  check(cards.length>=20 && cards.some(c=>c[1]) && cards.some(c=>!c[1]),'Missing viewer markers');
  return {url:forge+src,total,cards};
}
function select(src,list,api) {
  check(list?.k?.length===1 && list.k[0]==='outfits' && Array.isArray(list.i) && list.i.length===src.total,'Incomplete feed');
  const ids=new Map();
  for(const row of list.i) {
    check(Array.isArray(row) && row[0]===0 && idOK(row[9]) && [0,2,3,4].includes(row[10]) && !ids.has(lower(row[9])),'Invalid outfit row');
    ids.set(lower(row[9]), {id:row[9],slug:row[1],model:[2,3].includes(row[10])});
  }
  for(const [id,enabled] of src.cards) check(ids.get(lower(id))?.model===enabled,'Viewer flag mismatch');
  const valid=new Set(api.data.filter(i=>i.type?.value==='outfit' && idOK(i.id)).map(i=>lower(i.id)));
  check(valid.size>=3000,'Incomplete game catalog');
  return {count:valid.size,rows:[...ids.values()].filter(r=>r.model && valid.has(lower(r.id)))};
}
function detail(html,id) {
  return [...html.matchAll(/<[^>]*\bdata-src="[^"]+"[^>]*>/gi)].some(([tag]) =>
    attr(tag,'data-id')===id && attr(tag,'data-src').replaceAll('&amp;','&')==='/?outfit='+id+'&intro=0&embed=1');
}
function healthy(ids,baseline) {
  check(Array.isArray(ids) && ids.every(idOK),'Bad IDs');
  const keys=new Set(ids.map(lower));
  check(keys.size===ids.length && keys.size>=450 && baseline.filter(id=>keys.has(lower(id))).length>=baseline.length*0.94,'Abnormal loss of models');
}
async function request(url,format='json') {
  const res=await fetch(url,{redirect:'error',signal:AbortSignal.timeout(25000)});
  check(res.ok,'HTTP '+res.status+' from '+new URL(url).hostname);
  return format==='json'?res.json():res.text();
}
async function collect(previous,get=request) {
  const src=source(await get(outfits,'text'));
  const [list,api]=await Promise.all([get(src.url),get(catalog)]);
  const {count,rows}=select(src,list,api);
  const old=new Set(previous.map(lower));
  healthy(rows.map(r=>r.id),previous);
  const ids=[], pending=[];
  for(const {id,slug} of rows) {
    if(!old.has(lower(id))) {
      if(!/^[a-z0-9-]+$/.test(slug)||!detail(await get(outfits+slug+'/','text'),id)) {pending.push(id);continue}
      await new Promise(resolve=>setTimeout(resolve,300));
    }
    ids.push(id);
  }
  healthy(ids,previous);
  return {version:1,checked:Date.now(),ids:ids.sort(),pending,count};
}
function snapshot(file) {
  const snapshot = JSON.parse(fs.readFileSync(file, 'utf8'));
  check(snapshot.version===1 && Number.isSafeInteger(snapshot.checked) && snapshot.checked>0,'Invalid previous snapshot');
  return snapshot;
}
function baseline() {
  const html=fs.readFileSync(path.resolve(__dirname,'../../index.html'),'utf8');
  const ids=JSON.parse(html.match(/const bundledRiftIds = (\[[^\n]+?\]);/)[1]);
  healthy(ids,ids);
  return ids;
}
async function run(previousFile,output) {
  const seed=baseline();
  const previous=fs.existsSync(previousFile)?snapshot(previousFile):null;
  const before=previous?.ids??seed;
  healthy(before,seed);
  const data=await collect(before);
  healthy(data.ids,seed);
  const added=data.ids.filter(id=>!before.includes(id));
  const removed=before.filter(id=>!data.ids.includes(id));
  const report=[
    '### RiftForge',
    'Verified outfit IDs: '+data.ids.length+' · Catalog: '+data.count,
    'Added: '+added.length+' · Removed: '+removed.length+' · Pending confirmation: '+data.pending.length
  ];
  if(data.pending.length) report.push('Pending IDs: '+data.pending.slice(0,30).join(', '));
  console.log(report.join('\n'));
  if(process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, report.join('\n\n')+'\n');
  if(previous && !added.length && !removed.length) return;
  fs.writeFileSync(output,JSON.stringify({version:1,checked:data.checked,ids:data.ids})+'\n',{flag:'wx'});
}
module.exports={collect,healthy,select,source,detail,baseline};
if(require.main===module) run(...process.argv.slice(2)).catch(error=>{console.error(error);process.exitCode=1});
