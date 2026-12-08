import {test} from 'node:test';
import assert from 'node:assert/strict';
import {makeRepo,memoryAdapter} from '../lib/store.mjs';
test('guarded recovery preserves other changes and rejects conflicting edits',async()=>{
 const repo=makeRepo(memoryAdapter(),{noSeed:true}); await repo.insert({id:'x',canonical_url:'x',collection:'',tags:['old'],title:'original',created_at:'2026-01-01'});
 await repo.update('x',{title:'new'});let saved=await repo.updateOrganizeIfUnchanged('x',{collection:'LDS'},{collection:''});assert.equal(saved.title,'new');assert.equal(saved.collection,'LDS');
 await repo.update('x',{tags:['other']});await assert.rejects(repo.updateOrganizeIfUnchanged('x',{tags:['old','new']},{tags:['old']}),e=>e.code==='ORGANIZE_CONFLICT');let current=(await repo.list())[0];assert.deepEqual(current.tags,['other']);assert.equal(current.collection,'LDS');
});
test('guarded API returns 409 on changed fields without overwriting them',async()=>{
 const {handler}=await import('../lib/api-core.mjs'); const {fakeD1}=await import('./helpers.mjs');const {d1Adapter}=await import('../lib/store.mjs');const env={DB:fakeD1(),NO_SEED:'1'};const repo=makeRepo(d1Adapter(env.DB),{noSeed:true});await repo.insert({id:'abc',canonical_url:'x',collection:'Health',tags:[],created_at:'2026-01-01'});
 const req=new Request('https://example.com/api/items/abc',{method:'PATCH',headers:{'content-type':'application/json'},body:JSON.stringify({collection:'LDS',organize_expected:{collection:''}})});const res=await handler(req,env);assert.equal(res.status,409);assert.equal((await repo.list())[0].collection,'Health');
});
test('targeted lookup and successful guarded edit use item-only D1 queries',async()=>{
 const {handler}=await import('../lib/api-core.mjs');const {fakeD1}=await import('./helpers.mjs');const {d1Adapter}=await import('../lib/store.mjs');const env={DB:fakeD1(),NO_SEED:'1'};const repo=makeRepo(d1Adapter(env.DB),{noSeed:true});await repo.insert({id:'abc',canonical_url:'x',collection:'',tags:['old'],created_at:'2026-01-01'});
 let response=await handler(new Request('https://example.com/api/items/abc'),env);assert.equal(response.status,200);assert.equal((await response.json()).id,'abc');
 response=await handler(new Request('https://example.com/api/items/abc',{method:'PATCH',headers:{'content-type':'application/json'},body:JSON.stringify({collection:'New',organize_expected:{collection:''}})}),env);assert.equal(response.status,200);assert.equal((await response.json()).collection,'New');assert.ok(env.DB._calls.some(([,sql])=>sql.includes('json_each')));assert.ok(env.DB._calls.some(([,sql])=>sql.includes('json_set')));
});
