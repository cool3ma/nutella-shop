import test from 'node:test';
import assert from 'node:assert/strict';
import {command, offersFor, changes} from './alerts.mjs';
import {seal,unseal} from './storage.mjs';

const now = Date.parse('2026-12-12T12:00Z');
const hero = {id:'Hero',name:'Один',type:{value:'outfit'}};
const other = {...hero,id:'Other',name:'Второй'};
const pack = {offerId:'Ab',finalPrice:3000,bundle:{name:'Комплект'},brItems:[hero,other]};
const single = {offerId:'Cd',finalPrice:1200,brItems:[hero]};
const current = (...entries) => offersFor({date:'2026-12-12',entries},null,now);

test('Individual prices take precedence and returning items trigger only once',()=>{
  const user = {keys:[],active:{}};
  command(user,'/sync item:Hero item:Hero item:other');
  assert.equal(user.keys.length,2);
  const offers = current(pack,single);
  const first = changes(user,offers,now);
  assert.match(first.messages[0],/Один\n1\s200/);
  assert.match(first.messages[0],/В составе «Комплект» за 3\s000/);
  user.active = first.active;
  assert.deepEqual(changes(user,offers,now+1).messages,[]);
  user.active = changes(user,current(pack),now+2).active;
  assert.equal(changes(user,offers,now+3).messages.length,1);
  user.active = changes(user,new Map(),now+4).active;
  assert.equal(changes(user,offers,now+5).messages.length,1);
});
test('Stale, future, expired and free offers do not trigger alerts',()=>{
  assert.throws(()=>offersFor({date:'2026-12-11',entries:[pack]},null,now));
  assert.throws(()=>current({...pack,inDate:'2026-12-13'}, {...single,outDate:'2026-12-12'}, {...pack,finalPrice:0}));
});
test('Lists stay separate, invalid input preserves the list and stop pauses alerts',()=>{
  const a = {keys:[],active:{}}, b = {keys:[],active:{}};
  command(a,'/sync item:hero');
  command(b,'/sync offer:ab');
  command(b,'/add item:other');
  command(a,'/sync invalid');
  assert.deepEqual(a.keys,['item:hero']);
  assert.deepEqual(b.keys,['offer:ab','item:other']);
  command(b,'/stop');
  assert.equal(b.paused,true);
  assert.equal(a.paused,false);
});
test('State roundtrips and rejects modified ciphertext',()=>{
  const state = {users:{123:{keys:['item:hero']}}};
  const text = seal(state,'example');
  assert.deepEqual(unseal(text,'example'),state);
  const data = Buffer.from(text,'base64');
  data[30] ^= 1;
  assert.throws(()=>unseal(data.toString('base64'),'example'));
});
