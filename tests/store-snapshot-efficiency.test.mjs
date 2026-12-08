import {test} from 'node:test';
import assert from 'node:assert/strict';
import {makeRepo,memoryAdapter} from '../lib/store.mjs';
test('mutator errors do not change persisted snapshot',async()=>{
 const a=memoryAdapter(), r=makeRepo(a,{noSeed:true}); await r.insert({id:'one',canonical_url:'a',title:'before',created_at:'2026-01-01'});
 await assert.rejects(r.mutate(lib=>{lib.items[0].title='not committed';throw new Error('stop')}));assert.equal((await r.list())[0].title,'before');
});
test('retry after CAS conflict reads new snapshot and keeps concurrent edits',async()=>{
 const backing=memoryAdapter();let conflict=false;
 const adapter={read:()=>backing.read(),write:async(data,version)=>{if(conflict){conflict=false;const current=await backing.read();current.data.items[0].title='concurrent edit';await backing.write(current.data,current.version);return false}return backing.write(data,version)}};
 const r=makeRepo(adapter,{noSeed:true});await r.insert({id:'one',canonical_url:'a',title:'old',collection:'',created_at:'2026-01-01'});conflict=true;await r.update('one',{collection:'LDS'});const item=(await r.list())[0];assert.equal(item.title,'concurrent edit');assert.equal(item.collection,'LDS');
});
test('large library concurrent changes preserve all entries',async()=>{
 const r=makeRepo(memoryAdapter(),{noSeed:true});await r.insertMany(Array.from({length:700},(_,i)=>({id:String(i),canonical_url:String(i),title:'x'.repeat(1500),collection:'',created_at:'2026-01-01'})));
 await Promise.all(Array.from({length:8},(_,i)=>r.update(String(i),{collection:'C'+i})));const all=await r.list();assert.equal(all.length,700);for(let i=0;i<8;i++)assert.equal(all.find(x=>x.id===String(i)).collection,'C'+i);
});
