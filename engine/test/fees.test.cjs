const test=require('node:test'),a=require('node:assert/strict');
const {Keypair,SystemProgram,TransactionMessage,VersionedTransaction}=require('@solana/web3.js');
const p=require('@pump-fun/pump-sdk');
const {events}=require('../chain.cjs'),{initial,record,receipt,tick,view}=require('../rounds.cjs');
const fees=require('../fees.cjs'),{execute,policy}=require('../executor.cjs');
const {bootstrapFees,scan}=require('../worker.cjs');
const key=Keypair.generate(),mint=Keypair.generate().publicKey,operator=String(key.publicKey);
const coin={mint,address:String(mint),decimals:6},pol={operator,key,share:10000,total:null,perBuy:null,enabled:true,reserve:30000000n};
const route=fees.route(mint);
const pk=()=>String(Keypair.generate().publicKey);
function distribution(){
 const accounts=[p.PUMP_PROGRAM_ID,route.config,mint,route.vault,key.publicKey];
 return {slot:50,blockTime:1000,transaction:{signatures:['receipt'],message:{instructions:[],accountKeys:accounts.map(k=>({pubkey:String(k)}))}},
   meta:{err:null,innerInstructions:[{instructions:[{programId:String(SystemProgram.programId),parsed:{type:'transfer',
      info:{source:String(route.vault),destination:operator,lamports:120000000}}}]}]}};
}
test('only verified mint specific transfers fund the recurring balance',()=>{
 const tx=distribution();
 a.equal(events(tx,coin,pol)[0].sol,120000000n);
 a.equal(events(tx,coin,{...pol,operator:pk()}).length,0);
 for(const change of [t=>t.meta.err='failed',t=>t.transaction.message.accountKeys.shift(),
   t=>t.meta.innerInstructions[0].instructions[0].parsed.info.source=pk(),
   t=>t.meta.innerInstructions[0].instructions[0].programId=pk()]){
    const t=distribution();change(t);a.equal(events(t,coin,pol).length,0);
 }
});
test('pre-activation distributions are recovered once, no stale sell replay',async()=>{
 const t=distribution(),s=initial(coin.address,6,52);
 const c={getSignaturesForAddress:async()=>[{signature:'receipt',slot:50}],_rpcRequest:async()=>({result:t}),getBlocks:async()=>[53],getBlockTime:async()=>1005};
 await bootstrapFees(c,coin,pol,s);await scan(c,coin,pol,s,53);
 a.equal(s.credit,120000000n);a.equal(s.collections,1);a.equal(s.jobs.length,0);
 a.equal(view(s,'execute',false).creatorFees.collectedLamports,'120000000');
});
test('repeat funding, sell-size cap, reserve, hold and finalized payment',()=>{
 const s=initial(coin.address,6,52);
 const sell={kind:'sell',wallet:pk(),sol:500000000n,at:1000001,sig:'sell'};
 record(s,events(distribution(),coin,pol)[0],pol);
 record(s,sell,{...pol,liquid:20000000n});a.equal(s.jobs.length,0);
 record(s,sell,pol);a.equal(s.jobs[0].sol,120000000n);
 receipt(s,s.jobs[0].id,{sol:119000000n,units:1000n,sig:'fill'});
 record(s,{kind:'buy',wallet:pk(),account:pk(),sol:100000000n,units:3500n,at:1000002,sig:'spot'},pol);
 tick(s,1060002);a.equal(s.jobs[0].units,700n);
 receipt(s,s.jobs[0].id,{units:700n,sig:'sent',at:1060003});a.equal(s.carry,300n);
 s.spent+=50000000000n;s.collected+=50000000000n;
 record(s,{kind:'fund',creatorFee:true,sol:800000000n,sig:'new',at:1060004},pol);
 record(s,{...sell,at:1060005,sig:'next'},pol);
 a.equal(s.jobs[0].sol,500000000n);
 a.equal(s.credit+s.spent+s.reserved,s.collected);
});
test('reject wrong share, wrong mint and unexpected prepended instructions',async t=>{
 const sdk=p.PUMP_SDK,split={status:{active:{}},mint,shareholders:[{address:key.publicKey,shareBps:10000}]};
 t.mock.method(sdk,'decodeSharingConfig',()=>split);
 t.mock.method(sdk,'decodeBondingCurve',()=>({creator:route.config}));
 const args=[{owner:p.PUMP_FEE_PROGRAM_ID},{owner:p.PUMP_PROGRAM_ID}];
 const ok=fees.validateSplit(coin,operator,10000,...args);
 a.throws(()=>fees.validateSplit(coin,operator,5000,...args));
 a.throws(()=>fees.validateSplit(coin,pk(),10000,...args));
 const ix=await sdk.distributeCreatorFees({mint,sharingConfig:split,sharingConfigAddress:route.config});
 fees.guard([ix],coin,ok);
 a.throws(()=>fees.guard([ix],{...coin,address:pk()},ok));
 a.throws(()=>fees.guard([SystemProgram.transfer({fromPubkey:key.publicKey,toPubkey:mint,lamports:5}),ix],coin,ok));
});
test('signed claim uses one outbox, ignores idle collection credits until finalized scan',async t=>{
 const s=initial(coin.address,6,49),saved=[],sent=[];
 const store={save(state,pending){this.pending=pending;saved.push(pending)}};
 const tx=new VersionedTransaction(new TransactionMessage({payerKey:key.publicKey,recentBlockhash:pk(),instructions:[]}).compileToV0Message());
 const mock=t.mock.method(fees,'preview',async()=>({ready:true,tx,last:100}));
 let finalized=false;
 const c={getBalance:async()=>50000000,getSignatureStatuses:async()=>({value:[finalized?{confirmationStatus:'finalized'}:null]}),
 getBlockHeight:async()=>75,sendRawTransaction:async raw=>{a.ok(store.pending);sent.push(raw)},
 _rpcRequest:async()=>{const t=distribution();t.transaction.signatures=[store.pending.sig];return {result:t}}};
 await execute(c,coin,pol,s,store);await execute(c,coin,pol,s,store);
 a.equal(mock.mock.callCount(),1);a.deepEqual(sent[0],sent[1]);a.equal(s.credit,0n);
 finalized=true;await execute(c,coin,pol,s,store);
 a.equal(s.feeCheck.status,'finalized');a.equal(s.credit,0n);a.equal(store.pending,null);
 await execute(c,coin,pol,s,store);a.equal(mock.mock.callCount(),1);
});
test('no threshold, no send and no implicit recurring authority',async t=>{
 const s=initial(coin.address,6,1);
 t.mock.method(fees,'preview',async()=>({ready:false,reason:'accruing',amount:999999n}));
 await execute({getBalance:async()=>50000000},coin,pol,s,{save(){}});
 a.equal(s.feeCheck.status,'accruing');
 a.equal(policy({MODE:'observe'},coin).enabled,false);
 a.throws(()=>policy({MODE:'execute',MINT:coin.address,CONFIRM_MAINNET_MINT:pk()},coin));
});