'use strict';
const test=require('node:test');const assert=require('node:assert/strict');const fs=require('node:fs');const os=require('node:os');const path=require('node:path');
const {createCashStore}=require('../cash');const {removeTemporaryData}=require('./helpers');
function fixture(run){const dir=fs.mkdtempSync(path.join(os.tmpdir(),'private-poker-test-cash-'));try{run(createCashStore(dir,['A','B','C']),dir);}finally{removeTemporaryData(dir);}}
test('cash consent transfers existing chips once and rejects forged approvals',()=>fixture(store=>{
 assert.equal(store.balance('A'),50000);
 assert.throws(()=>store.request('A','B',1.5,['A','B']));assert.throws(()=>store.request('A','A',100,['A','B']));
 const q=store.request('A','B',10000,['A','B']);assert.throws(()=>store.decide('A',q.id,true));
 assert.throws(()=>store.request('A','B',10,['A','B']));store.decide('B',q.id,true);assert.equal(store.balance('A'),50000);
 store.apply(['A','B']);assert.equal(store.balance('A'),60000);assert.equal(store.balance('B'),40000);
 store.apply(['A','B']);assert.equal(store.balance('A'),60000);assert.throws(()=>store.decide('B',q.id,true));
 assert.equal(Object.values(store.state().balances).reduce((a,b)=>a+b),150000);
}));
test('insufficient funds or departure cancels loan without debit; final exit resets and archives',()=>fixture(store=>{
 const q=store.request('A','B',60000,['A','B']);store.decide('B',q.id,true);store.apply(['A','B']);
 assert.equal(store.state().requests[0].status,'cancelled');assert.equal(store.balance('B'),50000);
 const pending=store.request('A','B',1000,['A','B']);store.decide('B',pending.id,true);store.cancel('A');store.apply(['A','B']);
 assert.equal(store.balance('A'),50000);store.end();assert.equal(store.balance('A'),50000);assert.equal(store.history().length,2);
 assert.equal(store.history()[1].requests[1].status,'cancelled');
}));
test('cash restart retains records and clearly marks interrupted session',()=>fixture((store,dir)=>{
 const q=store.request('A','B',1000,['A','B']);store.decide('B',q.id,false);
 const reopened=createCashStore(dir,['A','B','C']);assert.equal(reopened.history()[0].status,'interrupted');assert.equal(reopened.history()[0].requests[0].status,'rejected');assert.equal(reopened.balance('A'),50000);
}));
