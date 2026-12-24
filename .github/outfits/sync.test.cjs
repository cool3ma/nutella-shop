const test=require('node:test');
const assert=require('node:assert/strict');
const sync=require('./sync.cjs');
const old=Array.from({length:506},(_,i)=>'Test_'+i);
function fixture(){
 const rows=Array.from({length:3100},(_,i)=>[0,'test-'+i,,,,,,,,'Test_'+i,i<=506?2:4]);
 const html='<ul data-cards data-src="/outfits/items.json?v=2" data-total="3100">'+[...rows.slice(0,21),rows[508]].map(row=>'<a data-id="'+row[9]+'" '+(row[10]===2?'data-3d':'data-fr')+'>').join('');
 const api={data:rows.map(r=>({type:{value:'outfit'},id:r[9]}))};
 const src=sync.source(html), list={k:['outfits'],i:rows};
 const get=async url=>{
   if(url===src.url)return list;
   if(url.startsWith('https://fortnite-api.com/'))return api;
   if(url.endsWith('/outfits/'))return html;
   assert.ok(url.endsWith('/test-506/'));
   return '<div data-src="/?outfit=Test_506&amp;intro=0&amp;embed=1" data-id="Test_506">';
 };
 return {rows,api,src,list,get};
}
test('new viewer confirmed by ID, static render ignored',async()=>{
 const {get}=fixture();
 const result=await sync.collect(old,get);
 assert.equal(result.ids.length,507);
 assert.ok(result.ids.includes('Test_506'));
});
test('a different ID in the viewer cannot replace the outfit',async()=>{
 const {get}=fixture();
 const result=await sync.collect(old,async url=>url.endsWith('506/')?'<div data-src="/?outfit=Other&amp;intro=0&amp;embed=1" data-id="Test_506">':get(url));
 assert.equal(result.ids.length,506);
 assert.deepEqual(result.pending,['Test_506']);
});
test('non-outfits and removed viewers are excluded',async()=>{
 const {api,rows,get}=fixture();
 api.data[506].type.value='pickaxe';rows[505][10]=4;
 const result=await sync.collect(old,get);
 assert.equal(result.ids.length,505);
 assert.ok(!result.ids.includes('Test_505')&&!result.ids.includes('Test_506'));
});
test('partial feed, new flags, duplicate keys and major regression fail closed',()=>{
 const {src,list,api,rows}=fixture();
 assert.throws(()=>sync.source('<ul data-cards data-src="https://other.invalid">'));
 assert.throws(()=>sync.healthy(old.slice(0,470),old));
 rows[0][10]=4;
 assert.throws(()=>sync.select(src,list,api),/flag mismatch/);
 rows[0][10]=2;rows[40][10]=9;
 assert.throws(()=>sync.select(src,list,api),/Invalid/);
 rows[40][10]=2;rows[40][9]=rows[41][9];
 assert.throws(()=>sync.select(src,list,api),/Invalid/);
 rows.pop();
 assert.throws(()=>sync.select(src,list,api),/Incomplete/);
});
test('outage leaves the built-in IDs intact',async()=>{
 const seed=sync.baseline();
 const before=[...seed];
 await assert.rejects(sync.collect(seed,async()=>{throw new Error('offline')}),/offline/);
 assert.deepEqual(seed,before);
});
