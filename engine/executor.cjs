'use strict';
const {Keypair,PublicKey,TransactionMessage,VersionedTransaction}=require('@solana/web3.js');
const {getMint,getAssociatedTokenAddressSync:ata,createTransferCheckedInstruction:send,
  createAssociatedTokenAccountIdempotentInstruction:create,NATIVE_MINT}=require('@solana/spl-token');
const pump=require('@pump-fun/pump-sdk'),swap=require('@pump-fun/pump-swap-sdk');
const BN=require('bn.js'),bs58=require('bs58').default;
const {yes,events,flows,transaction,signatures,ordered}=require('./chain.cjs');
const {receipt}=require('./rounds.cjs');
const fs=require('node:fs'),path=require('node:path');
const fees=require('./fees.cjs');
function policy(env,coin){
  const enabled=env.MODE==='execute';
  if(!enabled)return {enabled:false,operator:env.OPERATOR||null,source:env.FEE_SOURCE||null,total:0n,perBuy:0n};
  yes(env.CONFIRM_MAINNET_MINT===coin.address && env.MINT===coin.address,'Mainnet operator approval missing');
  const operator=new PublicKey(env.OPERATOR).toBase58();
  const sharing=env.FUNDING==='pump-sharing';
  const share=sharing?Number(env.SHARE_BPS):0;
  const source=sharing?null:new PublicKey(env.FEE_SOURCE).toBase58();
  yes(PublicKey.isOnCurve(operator),'Invalid payer');
  if(sharing)yes(!env.FEE_SOURCE&&Number.isInteger(share)&&share>0&&share<=10000,'Invalid Pump share or mixed funding');
  else yes(operator!==source&&PublicKey.isOnCurve(source),'Separate funding and execution wallets required');
  const recurring=sharing&&env.MAX_TOTAL_LAMPORTS==='received-fees';
  const total=recurring?null:BigInt(env.MAX_TOTAL_LAMPORTS);
  const perBuy=recurring&&env.MAX_BUY_LAMPORTS==='sell-size'?null:BigInt(env.MAX_BUY_LAMPORTS);
  const reserve=BigInt(env.RESERVE_LAMPORTS);
  const bps=Number(env.SLIPPAGE_BPS);
  const claimOnly=sharing&&env.CLAIM_ONLY==='yes'&&total===0n&&perBuy===0n;
  yes((claimOnly||((perBuy===null||perBuy>=30000000n)&&(recurring||total>=perBuy)))&&reserve>=10000000n&&Number.isInteger(bps)&&bps>0&&bps<=300,'Invalid execution limits');
  yes(env.CLAIM_ONLY!=='yes'||claimOnly,'Claim-only mode requires zero limits');
  const filename=fs.realpathSync(env.SIGNER_PATH);
  yes(!filename.startsWith(path.resolve(__dirname,'..')+path.sep),'Signer must be outside the repo');
  if(process.platform!=='win32')yes(!(fs.statSync(filename).mode&0o077),'Signer file permissions must be private');
  const key=Keypair.fromSecretKey(Uint8Array.from(JSON.parse(fs.readFileSync(filename,'utf8'))));
  yes(String(key.publicKey)===operator,'Signer mismatch');
  return {operator,source,total,perBuy,reserve,bps,enabled,key,share,claimOnly};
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
    if(job.kind==='claim'){
      s.feeCheck={at:Date.now(),status:'failed',sig};
      s.claimFailures=(s.claimFailures||0)+1;
      return true;
    }
    if(job.kind==='pay')throw Error('Finalized payout failure. Review required.');
    receipt(s,job.id,{failed:true,sig});return true;
  }
  const tx=await transaction(c,sig);
  yes(!tx.meta.err && tx.transaction.signatures[0]===sig,'Receipt mismatch');
  if(job.kind==='claim'){
    const amount=fees.confirmedFees(tx,coin,pol);
    yes(amount>0n,'No confirmed Pump split. Review signature before resuming.');
    // The finalized scan alone posts the credit, including externally initiated distributions.
    s.claimFailures=0;
    s.feeCheck={at:Date.now(),status:'finalized',sig,lamports:String(amount)};
    return true;
  }
  if(job.kind==='buy'){
    const fill=events(tx,coin,pol).find(x=>x.kind==='buy'&&x.wallet===pol.operator);
    yes(fill,'No verified buy fill');
    yes(fill.spend>=fill.sol&&fill.spend<=job.sol,'Exact buy cost cannot be reconciled');
    receipt(s,job.id,{...fill,sol:fill.spend});
  }else{
    const delta=flows(tx,coin.address);
    yes(delta.some(b=>b.wallet===pol.operator&&b.delta===-job.units)&&delta.some(b=>b.wallet===job.wallet&&b.delta===job.units),'Transfer mismatch');
    receipt(s,job.id,{units:job.units,sig,at:tx.blockTime*1000});
  }
  return true;
}
async function collect(c,coin,pol,s,store){
  const job={id:'pump-claim',kind:'claim'};
  if(!store.pending){
    yes((s.claimFailures||0)<3,'Review repeated claim failures');
    if(Date.now()-(s.feeCheck?.at||0)<30000)return;
    const balance=BigInt(await c.getBalance(pol.key.publicKey));
    yes(balance>=pol.reserve+6000000n,'Fund the operating reserve before collecting');
    const result=await fees.preview(c,coin,pol);
    if(!result.ready){
      s.feeCheck={at:Date.now(),status:result.reason,lamports:String(result.amount||0n)};
      store.save(s);return;
    }
    const {tx,last}=result;
    tx.sign([pol.key]);
    const sig=bs58.encode(tx.signatures[0]);
    s.feeCheck={at:Date.now(),status:'pending',sig};
    store.save(s,{id:job.id,sig,raw:Buffer.from(tx.serialize()).toString('base64'),last});
  }
  if(await settle(c,coin,pol,s,job,store.pending))store.save(s,null);
}
async function execute(c,coin,pol,s,store){
  if(!pol.enabled)return;
  if(pol.share&&(store.pending?.id==='pump-claim'||(!store.pending&&!s.jobs.length)))return collect(c,coin,pol,s,store);
  if(!s.jobs.length)return;
  yes(!pol.claimOnly,'Outstanding buy or payout requires review');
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
    if(pol.share)await fees.binding(c,coin,pol);
    if(BigInt(await c.getBalance(user))<pol.reserve+(job.sol||0n)+6000000n){
      if(job.kind==='buy'){receipt(s,job.id,{failed:true});store.save(s);return}
      throw Error('Insufficient operating reserve');
    }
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
