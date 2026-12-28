const test=require('node:test'),a=require('node:assert/strict'), fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {initial,tick,record,receipt,view,wallet}=require('../rounds.cjs');
const {ordered}=require('../chain.cjs');
const {Store,server}=require('../worker.cjs');
const {settle,policy,payout}=require('../executor.cjs');
const {Keypair}=require('@solana/web3.js');
const {TOKEN_2022_PROGRAM_ID}=require('@solana/spl-token');
const pol={enabled:true,operator:'o',source:'f',perBuy:120000000n,total:500000000n};
const fresh=()=>initial('m',6,123);
let seq=0;
function push(s,kind,wallet,sol=100000000n,at=1000,units=1000n){
  record(s,{wallet,account:'a'+wallet,kind,sol,at,units,sig:'s'+seq++},pol);
}
function open(){
  const s=fresh();
  push(s,'fund','f',200000000n);push(s,'sell','seller',500000000n);
  return s;
}
function fill(s,units=1001n){
  receipt(s,s.jobs[0].id,{sig:'tx',sol:100000000n,units});
}
test('no purchase below trigger, on stale observations, without minimum fees or in monitor mode',()=>{
  const s=fresh();push(s,'fund','f',29999999n);push(s,'sell','a',500000000n);push(s,'fund','f',1n);
  push(s,'sell','a',499999999n);
  for(const options of [{enabled:false},{stale:true}])record(s,{kind:'sell',wallet:'x',sol:500000000n,at:1},{...pol,...options});
  a.equal(s.jobs.length,0);push(s,'sell','a',500000000n);a.equal(s.jobs[0].sol,30000000n);
});
test('five unique buyers, exclude seller/operator and subminimum buys',()=>{
 const s=open();fill(s);push(s,'buy','seller');push(s,'buy','o');push(s,'buy','dust',99999999n);
 for(const w of ['a','b','b','c','d','e','f2'])push(s,'buy',w);
 a.deepEqual(s.rounds[0].spots.map(p=>p.wallet),['a','b','c','d','e']);
 tick(s,60999);a.equal(s.jobs.length,0);tick(s,61000);
 a.equal(s.jobs.length,5);a.equal(s.carry,1n);a.equal(s.credit,100000000n);
});
test('same round grows and leftovers roll into the next funded round',()=>{
 const s=open();fill(s);push(s,'sell','b',600000000n);a.equal(s.rounds.length,1);
 receipt(s,s.jobs[0].id,{sig:'second',sol:80000000n,units:99n});
 push(s,'buy','buyer');tick(s,62000);
 a.equal(s.carry,900n);a.equal(s.jobs[0].units,200n);
 push(s,'fund','f',80000000n,63000);push(s,'sell','seller',800000000n,64000);
 a.equal(s.rounds[0].tokens,900n);a.equal(s.carry,0n);
});
test('hold runs per purchase, token transfer forfeits, no early payout',()=>{
 const s=open();fill(s);push(s,'buy','a');push(s,'buy','b',100000000n,51000);
 push(s,'debit','a',0n,56000);tick(s,62000);a.equal(s.jobs.length,0);tick(s,111000);
 a.deepEqual(s.jobs.map(j=>j.wallet),['b']);a.equal(s.carry,801n);
});
test('proportional split floors base units, finalized receipts only, replay is idempotent',()=>{
 const s=open();fill(s,103n);push(s,'buy','a');push(s,'buy','b',300000000n);tick(s,61000);
 a.deepEqual(s.jobs.map(x=>x.units),[25n,77n]);a.equal(s.carry,1n);
 for(const job of [...s.jobs]){
  a.throws(()=>receipt(s,job.id,{units:job.units}));
  const r={units:job.units,at:62000,sig:'sig'+job.wallet};
  a.equal(receipt(s,job.id,r),true);a.equal(receipt(s,job.id,r),false);
 }
 a.equal(s.paid+s.carry,s.bought);a.equal(wallet(s,'a').scoop.got,0.000025);
 a.equal(view(s,'execute').scoop.current,null);
});
test('failed buy releases reservation and creates no payout',()=>{
 const s=open();receipt(s,s.jobs[0].id,{failed:true});a.equal(s.credit,200000000n);a.equal(s.paid,0n);a.equal(s.reserved,0n);
});
test('outbox and slot survive restart, concurrent workers locked',()=>{
 const file=path.join(fs.mkdtempSync(path.join(os.tmpdir(),'snowtest-')),'test.db');
 const db=new Store(file,'a');db.save(open(),{id:'test',sig:'public'});a.throws(()=>new Store(file,'a'));db.close();
 const db2=new Store(file,'a');a.equal(db2.state.slot,123);a.equal(db2.pending.sig,'public');a.equal(db2.state.reserved,120000000n);db2.close();
});
test('same slot order and repeated signatures',async()=>{
 const c={_rpcRequest:async()=>({result:{signatures:['b','a']}})};
 const ids=await ordered(c,[{slot:2,signature:'a'},{slot:2,signature:'b'},{slot:2,signature:'a'},{slot:1,signature:'c'}]);
 a.deepEqual(ids,['c','b','a']);
});
test('ambiguous send never re-signs or reports a payout',async()=>{
 const s=open(), job=s.jobs[0],p={id:job.id,sig:'unknown',raw:'AQ==',last:90};
 const c={getSignatureStatuses:async()=>({value:[null]}),getBlockHeight:async()=>91};
 await a.rejects(settle(c,{},pol,s,job,p),/expired/);a.equal(s.jobs.length,1);
 c.getBlockHeight=async()=>80;c.sendRawTransaction=async b=>a.equal(b.toString('hex'),'01');
 a.equal(await settle(c,{},pol,s,job,p),false);a.equal(s.bought,0n);
});
test('operator explicit opt-in, transfer checked for exact units',()=>{
 a.equal(policy({},{}).enabled,false);a.throws(()=>policy({MODE:'execute'},{address:'mint'}));
 const key=()=>Keypair.generate().publicKey;
 const pair=payout({mint:key(),tokenProgram:TOKEN_2022_PROGRAM_ID,decimals:6},key(),key(),8765n);
 a.equal(pair[1].data.readBigUInt64LE(1),8765n);a.equal(pair[1].data[9],6);
});
test('only GET and no signer details on status, state, history or wallet endpoint',async()=>{
 const s=fresh();s.now=Date.now();
 const api=server(()=>({s,mode:'observe'}));await new Promise(ok=>api.listen(0,'127.0.0.1',ok));
 try{
 const base='http://127.0.0.1:'+api.address().port;
 for(const route of ['/api/paid.json','/api/wallet/'+'1'.repeat(32)+'.json','/api/state.json']){
 const r=await fetch(base+route);a.equal(r.status,200);a.equal((await r.json()).mint,'m');}
 a.equal((await fetch(base+'/api/submit',{method:'POST'})).status,405);
 a.equal((await fetch(base+'/secret')).status,404);
 }finally{api.close()}
});
