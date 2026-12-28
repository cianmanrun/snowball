'use strict';
const {Connection,PublicKey}=require('@solana/web3.js');
const {unpackMint,NATIVE_MINT,TOKEN_PROGRAM_ID,TOKEN_2022_PROGRAM_ID}=require('@solana/spl-token');
const pump=require('@pump-fun/pump-sdk'), amm=require('@pump-fun/pump-swap-sdk');
const bs58=require('bs58').default;
const {confirmedFees}=require('./fees.cjs');
const MAINNET='5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d';
const program=String(pump.PUMP_PROGRAM_ID),swap=String(pump.PUMP_AMM_PROGRAM_ID);
const coders={[program]:pump.PUMP_SDK.offlinePumpProgram.coder.events,[swap]:amm.OFFLINE_PUMP_AMM_PROGRAM.coder.events};
const yes=(v,msg)=>{if(!v)throw Error(msg)};
function connection(){
  const rpc=process.env.SOLANA_RPC_URL||'https://api.mainnet-beta.solana.com';
  yes(new URL(rpc).protocol==='https:','Use HTTPS RPC');
  return new Connection(rpc,{commitment:'finalized',disableRetryOnRateLimit:true,
    fetch:async(url,opt)=>{
      for(let i=0;;i++){
        const res=await fetch(url,{...opt,signal:AbortSignal.timeout(18000)});
        if(res.status!==429||i===3)return res;
        const retry=Number(res.headers.get('retry-after')||0);
        await res.body?.cancel();
        await new Promise(ok=>setTimeout(ok,1000*Math.min(25,Math.max(retry,2**(i+1)))));
      }
    }});
}
async function inspect(c,address) {
  yes(await c.getGenesisHash()===MAINNET,'Expected Solana mainnet');
  const mint=new PublicKey(address);
  yes(String(mint)===address,'Invalid mint');
  const [info,curve]=await c.getMultipleAccountsInfo([mint,pump.bondingCurvePda(mint)]);
  yes(info&&[TOKEN_PROGRAM_ID,TOKEN_2022_PROGRAM_ID].some(p=>p.equals(info.owner)),'Invalid SPL mint');
  const token=unpackMint(mint,info,info.owner);
  yes(token.isInitialized&&token.decimals===6 && !token.freezeAuthority,'Unsupported mint or freeze authority');
  yes(curve?.owner.equals(pump.PUMP_PROGRAM_ID),'No Pump curve');
  const state=pump.PUMP_SDK.decodeBondingCurve(curve);
  yes(!state.quoteMint||state.quoteMint.equals(PublicKey.default)||state.quoteMint.equals(NATIVE_MINT),'Only SOL pairs are supported');
  const pool=pump.canonicalPumpPoolPda(mint);
  if(state.complete)yes((await c.getAccountInfo(pool))?.owner.equals(pump.PUMP_AMM_PROGRAM_ID),'Migration incomplete');
  return {mint,address,decimals:token.decimals,tokenProgram:info.owner,creator:String(state.creator),pool:String(pool),complete:state.complete};
}
async function rpc(c,method,params) {
  const res=await c._rpcRequest(method,params);
  yes(res && !res.error && res.result!=null,method+' unavailable '+(res?.error?.code||''));
  return res.result;
}
const transaction=(c,sig)=>rpc(c,'getTransaction',[sig,{commitment:'finalized',encoding:'jsonParsed',maxSupportedTransactionVersion:1}]);
function instructions(tx){return [...tx.transaction.message.instructions,...(tx.meta.innerInstructions||[]).flatMap(x=>x.instructions)]}
function flows(tx,mint) {
  const rows=new Map(),keys=tx.transaction.message.accountKeys;
  for(const [which,bals] of [['pre',tx.meta.preTokenBalances],['post',tx.meta.postTokenBalances]]){
    for(const b of bals||[]){
      if(b.mint!==mint||!b.owner)continue;
      const account=keys[b.accountIndex].pubkey, k=b.owner+':'+account;
      if(!rows.has(k))rows.set(k,{account,wallet:b.owner,pre:0n,post:0n});
      rows.get(k)[which]=BigInt(b.uiTokenAmount.amount);
    }
  }
  return [...rows.values()].map(v=>({...v,delta:v.post-v.pre}));
}
function trades(tx){
  // Prefer authenticated Anchor CPI events. A log line alone can be spoofed by a different program.
  const cpi=[];
  for(const {instructions:ix} of tx.meta.innerInstructions||[])for(const i of ix){
    const coder=coders[i.programId];if(!coder||!i.data)continue;
    const buf=Buffer.from(bs58.decode(i.data));
    if(buf.subarray(0,8).toString('hex')!=='e445a52e51cb9a1d')continue;
    const event=coder.decode(buf.subarray(8).toString('base64'));
    if(event)cpi.push({...event,program:String(i.programId)});
  }
  if(cpi.some(x=>/^(buy|sell|trade)Event$/.test(x.name)))return cpi;
  const stack=[],logs=[];
  for(const line of tx.meta.logMessages||[]){
    const m=line.match(/^Program (\w+) (invoke|success|failed)/);
    if(m){if(m[2]==='invoke')stack.push(m[1]);else stack.pop();continue}
    const id=stack.at(-1);
    if(coders[id]&&line.startsWith('Program data: ')){
      const e=coders[id].decode(line.slice(14));if(e)logs.push({...e,program:id});
    }
  }
  return logs;
}
function events(tx,coin,policy){
  if(!tx.meta || tx.meta.err)return [];
  const sig=tx.transaction.signatures[0],at=tx.blockTime*1000;
  yes(at>0,'Missing block time');
  const out=[],bals=flows(tx,coin.address),keys=tx.transaction.message.accountKeys;
  const add=e=>out.push({...e,sig,at,slot:tx.slot});
  const paid=confirmedFees(tx,coin,policy);
  if(paid)add({kind:'fund',sol:paid,creatorFee:true});
  // Only direct, signed transfers from the designated source fund the fee ledger.
  for(const i of tx.transaction.message.instructions){
    const p=i.parsed?.info;
    if(policy.source&&i.program==='system'&&i.parsed?.type==='transfer'&&
       p.source===policy.source&&p.destination===policy.operator&&keys.some(k=>k.signer&&k.pubkey===p.source))
      add({kind:'fund',sol:BigInt(p.lamports)});
  }
  for(const b of bals){
    if(b.delta<0n||instructions(tx).some(i=>i.parsed?.info?.source===b.account && ['transfer','transferChecked','transferCheckedWithFee'].includes(i.parsed.type)))
      add({kind:'debit',wallet:b.wallet,account:b.account});
  }
  if(!bals.length)return out;
  const relevant=trades(tx).filter(e=>e.program===program?e.name==='tradeEvent'&&String(e.data.mint)===coin.address:
    ['buyEvent','sellEvent'].includes(e.name)&&String(e.data.pool)===coin.pool);
  // Exclude ambiguous multi-leg swaps and program-owned routers from rewards.
  for(const event of relevant){
    const d=event.data,wallet=String(d.user);
    if(!keys.some(k=>k.pubkey===wallet&&k.signer)||relevant.filter(e=>String(e.data.user)===wallet).length!==1)continue;
    const buy=event.name==='tradeEvent'?d.isBuy:event.name==='buyEvent';
    const units=BigInt(String(d.tokenAmount??(buy?d.baseAmountOut:d.baseAmountIn)));
    const sol=BigInt(String(event.name==='tradeEvent'?(d.solAmount.isZero()?d.quoteAmount:d.solAmount):(buy?d.userQuoteAmountIn:d.quoteAmountOut)));
    const b=bals.find(b=>b.wallet===wallet&&b.delta===(buy?units:-units));
    if(b&&units>0n&&sol>0n){
      let spend=sol;
      if(buy&&event.name==='tradeEvent'&&wallet===policy.operator){
        // Curve solAmount excludes the protocol and creator fees. PumpSwap's
        // userQuoteAmountIn already includes them. Do not count rent or gas.
        spend=0n;
        for(const group of tx.meta.innerInstructions||[]){
          if(tx.transaction.message.instructions[group.index]?.programId!==program)continue;
          for(const ix of group.instructions){
            const info=ix.parsed?.info;
            if(ix.program==='system'&&ix.parsed?.type==='transfer'&&info.source===wallet){
              yes(Number.isSafeInteger(info.lamports)&&info.lamports>=0,'Invalid buy transfer');
              spend+=BigInt(info.lamports);
            }
          }
        }
      }
      add({kind:buy?'buy':'sell',wallet,account:b.account,sol,units,spend});
    }
  }
  return out;
}
async function signatures(c,key,from,through,before){
  const records=[];
  for(;;){
    const limit=before?1000:100;
    const rows=await c.getSignaturesForAddress(new PublicKey(key),{before,limit,minContextSlot:through},'finalized');
    for(const r of rows)if(!r.err && r.slot>from && r.slot<=through)records.push(r);
    if(rows.length<limit||rows.at(-1).slot<=from)return records;
    yes(before!==rows.at(-1).signature,'RPC cursor stalled');
    before=rows.at(-1).signature;
  }
}
async function ordered(c,entries){
  const list=[...new Map(entries.map(x=>[x.signature,x])).values()];
  const bySlot=new Map();
  for(const x of list){
    if(!bySlot.has(x.slot))bySlot.set(x.slot,[]);
    bySlot.get(x.slot).push(x.signature);
  }
  const order=[];
  for(const slot of [...bySlot.keys()].sort((a,b)=>a-b)){
    const ids=bySlot.get(slot);
    if(ids.length>1){
      const block=await rpc(c,'getBlock',[slot,{commitment:'finalized',transactionDetails:'signatures',rewards:false,maxSupportedTransactionVersion:1}]);
      const index=new Map(block.signatures.map((s,i)=>[s,i]));
      yes(ids.every(s=>index.has(s)),'Incomplete finalized block');
      ids.sort((a,b)=>index.get(a)-index.get(b));
    }
    order.push(...ids);
  }
  return order;
}
module.exports={connection,inspect,events,flows,transaction,signatures,ordered,yes,MAINNET};
