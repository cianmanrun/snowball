'use strict';
const t=require('node:test'),a=require('node:assert/strict');
const {Keypair}=require('@solana/web3.js'),pump=require('@pump-fun/pump-sdk'),BN=require('bn.js'),bs58=require('bs58').default;
const {initial,record}=require('../rounds.cjs');
const {scan,server}=require('../worker.cjs');
const {approved,monitor}=require('../operate.cjs');
const {publicServer}=require('../relay.cjs');
const {settle,policy}=require('../executor.cjs');
const {check}=require('../check-fees.cjs');
const {MAINNET}=require('../chain.cjs');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const wallet=Keypair.generate(),mint=Keypair.generate().publicKey,coin={address:String(mint),mint,decimals:6},operator=String(wallet.publicKey);
const pol={enabled:true,operator,key:wallet,total:null,perBuy:null};
t('no remote activation or conflicting mint can enable the operator',()=>{
 const env={MINT:coin.address,CONFIRM_MAINNET_MINT:coin.address,MODE:'execute',SHARE_BPS:'10000',
   FUNDING:'pump-sharing',DATA_DIR:'private',SIGNER_PATH:'private',TEMPORARY_RELAY:'yes'};
 approved(env,null);approved(env,coin.address);
 a.throws(()=>approved(env,operator));
 for(const edit of [{MODE:'observe'},{CONFIRM_MAINNET_MINT:''},{SHARE_BPS:'9999'},{TEMPORARY_RELAY:''},{MINT:''}]){
   a.throws(()=>approved({...env,...edit},coin.address));
 }
});
t('disconnected relay renews once for same mint, paused worker never publishes',async()=>{
 let frame=0,seq=0,edge;
 const published=[];
 await monitor(coin.address,{PORT:'8827'},{
   healthy:async()=>frame>0,
   relay:async()=>edge={url:'https://test'+(++seq)+'.invalid',child:{exitCode:null},stop(){}},
   publish:async(m,api,strict)=>{a.equal(m,coin.address);a.equal(strict,true);published.push([frame,api])},
   next:async()=>{if(++frame===3)edge.child.exitCode=1;return frame<5}
 });
 a.deepEqual(published,[[1,'https://test1.invalid'],[3,'https://test2.invalid']]);
});
function fixture(sig,slot){
 const program=pump.PUMP_SDK.offlinePumpProgram,name='tradeEvent';
 const event=Object.fromEntries(program.idl.types.find(t=>t.name===name).type.fields.map(f=>
   [f.name,({pubkey:mint,bool:false,string:'buy',u64:new BN(0),i64:new BN(0)})[f.type]??[]]));
 Object.assign(event,{user:wallet.publicKey,isBuy:true,solAmount:new BN(49000000),tokenAmount:new BN(1000000)});
 const data=bs58.encode(Buffer.concat([Buffer.from('e445a52e51cb9a1d','hex'),Buffer.from(program.idl.events.find(e=>e.name===name).discriminator),
    program.coder.types.encode(name,event)]));
 const programId=String(pump.PUMP_PROGRAM_ID);
 const ix=(type,lamports)=>({program:'system',parsed:{type,info:{source:operator,lamports}}});
 return {slot,blockTime:100,transaction:{signatures:[sig],message:{instructions:[{programId}],accountKeys:[{pubkey:operator,signer:true},{pubkey:'userATA'}]}},
   meta:{postTokenBalances:[{accountIndex:1,owner:operator,mint:coin.address,uiTokenAmount:{amount:'1000000'}}],
    innerInstructions:[{index:0,instructions:[ix('createAccount',682375),ix('transfer',49000000),ix('transfer',450000),ix('transfer',50000),{programId,data}]}]}};
}
t('operator buy receipt accounts for venue fees and excludes rent',async()=>{
 const s=initial(coin.address,6,5);
 record(s,{kind:'fund',sol:50000000n,at:50000},pol);
 record(s,{kind:'sell',wallet:'seller',sol:500000000n,sig:'sell',at:50001},pol);
 const c={getSignatureStatuses:async()=>({value:[{confirmationStatus:'finalized'}]}),_rpcRequest:async()=>({result:fixture('fill',6)})};
 a.equal(await settle(c,coin,pol,s,s.jobs[0],{sig:'fill'}),true);
 a.equal(s.spent,49500000n);a.equal(s.credit,500000n);a.equal(s.reserved,0n);a.equal(s.bought,1000000n);
});
t('RPC outage during an ordered batch leaves no partial checkpoint; replay matches one pass',async()=>{
 const s=initial(coin.address,6,4);
 let outage=true;
 const c={getSignaturesForAddress:async()=>[6,5].map(slot=>({signature:String(slot),slot})),getBlockTime:async()=>101,
  _rpcRequest:async(_,args)=>{const slot=Number(args[0]);if(slot===5)await new Promise(ok=>setTimeout(ok,20));if(outage&&slot===6)throw Error('offline');return {result:fixture(args[0],slot)}}};
 await a.rejects(scan(c,coin,pol,s,6),/offline/);a.equal(s.slot,4);a.equal(s.observed,0);
 outage=false;await scan(c,coin,pol,s,6);await scan(c,coin,pol,s,6);
 a.equal(s.slot,6);a.equal(s.observed,2);a.equal(s.now,101000);
});
t('a capped catchup window cannot advance hold timers beyond its last scanned slot',async()=>{
 const s=initial(coin.address,6,4);
 const c={getSignaturesForAddress:async()=>Array.from({length:14},(_,i)=>({signature:String(i+5),slot:i+5})),
 getBlockTime:async slot=>100+slot,_rpcRequest:async(_,args)=>({result:fixture(args[0],Number(args[0]))})};
 await scan(c,coin,pol,s,18);a.equal(s.slot,16);a.equal(s.now,116000);a.equal(s.observed,12);
});
t('local mandate rejects wrong token, wrong signer, duplicate sources and missing limits',async()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'snow-test-')),file=path.join(dir,'ephemeral.json');
 try{
  fs.writeFileSync(file,JSON.stringify([...wallet.secretKey]),{mode:0o600});
  const env={MODE:'execute',FUNDING:'pump-sharing',SHARE_BPS:'10000',OPERATOR:operator,MINT:coin.address,CONFIRM_MAINNET_MINT:coin.address,
    MAX_TOTAL_LAMPORTS:'received-fees',MAX_BUY_LAMPORTS:'sell-size',RESERVE_LAMPORTS:'30000000',SLIPPAGE_BPS:'100',SIGNER_PATH:file};
  const p=policy(env,coin);a.equal(p.share,10000);a.equal(p.total,null);
  for(const cfg of [{MINT:''},{FEE_SOURCE:operator},{OPERATOR:String(mint)},{MAX_TOTAL_LAMPORTS:''},{SHARE_BPS:'0'},{CLAIM_ONLY:'yes'}])
    a.throws(()=>policy({...env,...cfg},coin));
  const result=await check({getGenesisHash:async()=>MAINNET,getAccountInfo:async()=>null},env);
  a.equal(result.ready,false);a.equal(result.reserveCovered,false);
 }finally{fs.unlinkSync(file);fs.rmdirSync(dir)}
});
t('relay exposes only exact read paths and strips caller context',async()=>{
 const s=initial(coin.address,6,3);s.now=Date.now();
 const open=async srv=>{await new Promise(ok=>srv.listen(0,'127.0.0.1',ok));return 'http://127.0.0.1:'+srv.address().port};
 const backend=server(()=>({s,mode:'observe',key:'forbidden'})),relay=publicServer(await open(backend),'test');
 const url=await open(relay);
 try{
  for(const r of ['/api/state.json','/api/paid.json','/api/wallet/'+operator+'.json']){
    const res=await fetch(url+r);a.equal(res.status,200);a.equal((await res.json()).mint,coin.address)}
  for(const r of ['/api/state.json?key=none','/health','/creator.json','/api/wallet/invalid','/api/config.json'])
    a.equal((await fetch(url+r)).status,404);
  a.equal((await fetch(url+'/api/state.json',{method:'POST'})).status,405);
 }finally{relay.close();backend.close()}
});
