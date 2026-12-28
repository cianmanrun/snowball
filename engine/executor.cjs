'use strict';
const {Keypair,PublicKey,TransactionMessage,VersionedTransaction}=require('@solana/web3.js');
const {getMint,getAssociatedTokenAddressSync:ata,createTransferCheckedInstruction:send,
  createAssociatedTokenAccountIdempotentInstruction:create,NATIVE_MINT}=require('@solana/spl-token');
const pump=require('@pump-fun/pump-sdk'),swap=require('@pump-fun/pump-swap-sdk');
const BN=require('bn.js'),bs58=require('bs58').default;
const {yes,events,flows,transaction,signatures,ordered}=require('./chain.cjs');
const {receipt}=require('./rounds.cjs');
const fs=require('node:fs'),path=require('node:path');
function policy(env,coin){
  const enabled=env.MODE==='execute';
  if(!enabled)return {enabled:false,operator:env.OPERATOR||null,source:env.FEE_SOURCE||null,total:0n,perBuy:0n};
  yes(env.CONFIRM_MAINNET_MINT===coin.address && env.MINT===coin.address,'Mainnet operator approval missing');
  const operator=new PublicKey(env.OPERATOR).toBase58(),source=new PublicKey(env.FEE_SOURCE).toBase58();
  yes(operator!==source && PublicKey.isOnCurve(operator)&&PublicKey.isOnCurve(source),'Separate funding and execution wallets required');
  const total=BigInt(env.MAX_TOTAL_LAMPORTS),perBuy=BigInt(env.MAX_BUY_LAMPORTS),reserve=BigInt(env.RESERVE_LAMPORTS);
  const bps=Number(env.SLIPPAGE_BPS);
  yes(total>=perBuy && perBuy>=30000000n && reserve>=10000000n && Number.isInteger(bps)&&bps>0&&bps<=300,'Invalid execution limits');
  const filename=fs.realpathSync(env.SIGNER_PATH);
  yes(!filename.startsWith(path.resolve(__dirname,'..')+path.sep),'Signer must be outside the repo');
  if(process.platform!=='win32')yes(!(fs.statSync(filename).mode&0o077),'Signer file permissions must be private');
  const key=Keypair.fromSecretKey(Uint8Array.from(JSON.parse(fs.readFileSync(filename,'utf8'))));
  yes(String(key.publicKey)===operator,'Signer mismatch');
  return {operator,source,total,perBuy,reserve,bps,enabled,key};
}
async function buy(c,coin,user,limit,bps){
  const {mint,tokenProgram}=coin, online=new pump.OnlinePumpSdk(c);
  const state=await online.fetchBuyState(mint,user,tokenProgram);
  yes(state.quoteMint.equals(NATIVE_MINT),'Wrong quote');
  const amount=new BN((limit*10000n/BigInt(10000+bps)).toString());
  if(!state.bondingCurve.complete){
    const [global,feeConfig,info]=await Promise.all([online.fetchGlobal(),online.fetchFeeConfig(),getMint(c,mint,'finalized',tokenProgram)]);
    const tokens=pump.getBuyTokenAmountFromSolAmount({...state,global,feeConfig,mintSupply:new BN(info.supply.toString()),amount});
    yes(tokens.gtn(0),'Empty buy quote');
    return pump.PUMP_SDK.buyInstructions({...state,global,mint,user,amount:tokens,solAmount:new BN(limit.toString()),slippage:0,tokenProgram});
  }
  const pool=await new swap.OnlinePumpAmmSdk(c).swapSolanaState(new PublicKey(coin.pool),user);
  yes(pool.pool.quoteMint.equals(NATIVE_MINT)&&pool.baseMint.equals(mint),'Wrong pool');
  return swap.PUMP_AMM_SDK.buyQuoteInput(pool,amount,bps/100);
}
function payout(coin,user,recipient,units) {
  const to=new PublicKey(recipient),{mint,tokenProgram}=coin;
  const src=ata(mint,user,false,tokenProgram),dst=ata(mint,to,false,tokenProgram);
  yes(!to.equals(user)&&units>0n,'Invalid payout');
  return [create(user,dst,to,mint,tokenProgram),send(src,mint,dst,user,units,coin.decimals,[],tokenProgram)];
}
async function prepare(c,user,ix){
  const {blockhash,lastValidBlockHeight}=await c.getLatestBlockhash('confirmed');
  const message=new TransactionMessage({payerKey:user,recentBlockhash:blockhash,instructions:ix}).compileToV0Message();
  yes(message.header.numRequiredSignatures===1,'Unexpected signers');
  const tx=new VersionedTransaction(message);
  const result=await c.simulateTransaction(tx,{commitment:'confirmed',sigVerify:false});
  yes(!result.value.err,'Preflight failed: '+JSON.stringify(result.value.err));
  return {tx,lastValidBlockHeight};
}
async function leftEarly(c,coin,job,slot){
  // The mint feed may omit unchecked transfers. Audit the credited account before paying.
  const entry=await transaction(c,job.entry);
  const list=await signatures(c,job.source,entry.slot-1,slot);
  const ids=await ordered(c,list);
  yes(ids.includes(job.entry),'Incomplete buyer history');
  for(const id of ids.slice(ids.indexOf(job.entry)+1)){
    const tx=await transaction(c,id);
    if(tx.blockTime*1000>=job.dueAt)continue;
    if(events(tx,coin,{}).some(e=>e.kind==='debit'&&e.wallet===job.wallet))return true;
  }
  return false;
}
async function settle(c,coin,pol,s,job,pending){
  const {sig,raw,last}=pending;
  const status=(await c.getSignatureStatuses([sig],{searchTransactionHistory:true})).value[0];
  if(!status){
    if(await c.getBlockHeight('finalized')>last)throw Error('Unresolved expired signature. Reconcile before retrying.');
    await c.sendRawTransaction(Buffer.from(raw,'base64'),{maxRetries:2,preflightCommitment:'confirmed'});
    return false;
  }
  if(status.confirmationStatus!=='finalized')return false;
  if(status.err){
    if(job.kind==='pay')throw Error('Finalized payout failure. Review required.');
    receipt(s,job.id,{failed:true,sig});return true;
  }
  const tx=await transaction(c,sig);
  yes(!tx.meta.err && tx.transaction.signatures[0]===sig,'Receipt mismatch');
  if(job.kind==='buy'){
    const fill=events(tx,coin,pol).find(x=>x.kind==='buy'&&x.wallet===pol.operator);
    yes(fill,'No verified buy fill');
    receipt(s,job.id,fill);
  }else{
    const delta=flows(tx,coin.address);
    yes(delta.some(b=>b.wallet===pol.operator&&b.delta===-job.units)&&delta.some(b=>b.wallet===job.wallet&&b.delta===job.units),'Transfer mismatch');
    receipt(s,job.id,{units:job.units,sig,at:tx.blockTime*1000});
  }
  return true;
}
async function execute(c,coin,pol,s,store){
  if(!pol.enabled||!s.jobs.length)return;
  const job=s.jobs[0];
  yes(!store.pending||store.pending.id===job.id,'Outbox mismatch');
  if(!store.pending){
    if(job.kind==='buy'&&Date.now()-job.at>60000){
      receipt(s,job.id,{failed:true});store.save(s);return;
    }
    if(job.kind==='pay' && await leftEarly(c,coin,job,s.slot)){
      receipt(s,job.id,{disqualified:true});store.save(s);return;
    }
    const user=pol.key.publicKey;
    yes(BigInt(await c.getBalance(user))>=pol.reserve+(job.sol||0n)+6000000n,'Insufficient operating reserve');
    const ixs=job.kind==='buy'?await buy(c,coin,user,job.sol,pol.bps):payout(coin,user,job.wallet,job.units);
    const {tx,lastValidBlockHeight:last}=await prepare(c,user,ixs);
    if(job.kind==='buy')yes(Date.now()-job.at<=60000,'Stale order');
    tx.sign([pol.key]);
    // Commit before first send. On restart only rebroadcast the same bytes.
    store.save(s,{id:job.id,sig:bs58.encode(tx.signatures[0]),raw:Buffer.from(tx.serialize()).toString('base64'),last});
  }
  if(await settle(c,coin,pol,s,job,store.pending))store.save(s,null);
}
module.exports={policy,buy,payout,prepare,execute,settle,leftEarly};
