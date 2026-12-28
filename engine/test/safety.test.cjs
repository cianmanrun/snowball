const test=require('node:test'),a=require('node:assert/strict');
const {events,MAINNET,inspect}=require('../chain.cjs');
const {scan}=require('../worker.cjs');
const {initial,record}=require('../rounds.cjs');
const {Keypair}=require('@solana/web3.js');
const ints=require('../int-bytes/index.cjs');
test('unsigned layout round trips without native bindings',()=>{
 for(const width of [1,8,16,24,32])for(const endian of ['LE','BE']){
  for(const n of [0n,1n,(1n<<BigInt(width*8))-1n]){
   const bytes=ints['toBuffer'+endian](n,width);
   a.equal(bytes.length,width);a.equal(ints['toBigInt'+endian](bytes),n);
  }
 }
 a.throws(()=>ints.toBufferLE(-1n,8));a.throws(()=>ints.toBufferBE(256n,1));
});
test('wrong chain cannot arm',async()=>{
 await a.rejects(inspect({getGenesisHash:async()=>MAINNET+'1'},'bad'),/mainnet/);
});
function funding(sig,slot,from='source',signed=true){
 return {slot,blockTime:120,meta:{err:null,innerInstructions:[]},transaction:{signatures:[sig],message:{accountKeys:[{pubkey:from,signer:signed}],instructions:[{program:'system',parsed:{type:'transfer',info:{source:from,destination:'operator',lamports:70000000}}}]}}};
}
const policy={operator:'operator',source:'source'};
test('only allowlisted successful signed SOL deposits count',()=>{
 for(const tx of [funding('a',5,'other'),funding('a',5,'source',false),{...funding('a',5),meta:{err:{}}}]){
  a.equal(events(tx,{},policy).length,0)
 }
 a.equal(events(funding('a',5),{},policy)[0].sol,70000000n);
});
test('same transaction in both address streams, cursor advance and RPC outage',async()=>{
 const key=()=>Keypair.generate().publicKey.toString();
 const coin={address:key()},pol={...policy,operator:key()};
 const tx=funding('a',5);tx.transaction.message.instructions[0].parsed.info.destination=pol.operator;
 const c={getSignaturesForAddress:async()=>[{signature:'a',slot:5}],_rpcRequest:async()=>({result:tx}),getBlocks:async()=>[5],getBlockTime:async()=>120};
 const s=initial(coin.address,6,4);
 await scan(c,coin,pol,s,5);await scan(c,coin,pol,s,5);
 a.equal(s.credit,70000000n);a.equal(s.slot,5);
 c.getSignaturesForAddress=async()=>{throw Error('disconnected')};
 await a.rejects(scan(c,coin,pol,s,6));a.equal(s.slot,5);
});
test('multiple signed buys cannot oversubscribe the lifetime budget',()=>{
 const s=initial('m',6,1);s.credit=1000000000n;
 for(let n=1;n<=4;n++)record(s,{at:n,kind:'sell',wallet:'s',sig:String(n),sol:500000000n},{...policy,perBuy:50000000n,total:90000000n,enabled:true});
 a.equal(s.reserved,90000000n);a.equal(s.jobs.length,2);
});
