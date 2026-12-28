'use strict';
// SOL sharing only. A direct creator vault is shared across mints and cannot
// prove how much of a withdrawal belongs to this experiment.
const pump=require('@pump-fun/pump-sdk');
const {PublicKey,TransactionMessage,VersionedTransaction,SystemProgram}=require('@solana/web3.js');
const {NATIVE_MINT}=require('@solana/spl-token');
const check=(v,msg)=>{if(!v)throw Error(msg)};
const program=String(pump.PUMP_PROGRAM_ID),swap=String(pump.PUMP_AMM_PROGRAM_ID);
const minClaim=1000000n;
function route(mint){
  const config=pump.feeSharingConfigPda(mint);
  return {config,vault:pump.creatorVaultPda(config),curve:pump.bondingCurvePda(mint)};
}
function validateSplit(coin,operator,share,config,curve){
  const {mint}=coin,{config:key}=route(mint);
  check(config?.owner.equals(pump.PUMP_FEE_PROGRAM_ID)&&curve?.owner.equals(pump.PUMP_PROGRAM_ID),'Missing Pump split or curve');
  const split=pump.PUMP_SDK.decodeSharingConfig(config),state=pump.PUMP_SDK.decodeBondingCurve(curve);
  check(split.mint.equals(mint)&&split.status.active&&state.creator.equals(key),'Inactive or mismatched fee route');
  check(!state.quoteMint||state.quoteMint.equals(PublicKey.default)||state.quoteMint.equals(NATIVE_MINT),'SOL quote required');
  const matches=split.shareholders.filter(x=>String(x.address)===operator);
  check(matches.length===1&&matches[0].shareBps===share&&share>0&&split.shareholders.reduce((a,x)=>a+x.shareBps,0)===10000,'Unexpected Snowball creator share');
  return {bps:share,graduated:state.complete,shareholders:split.shareholders.map(x=>String(x.address))};
}
async function binding(c,coin,pol){
  const {config,curve}=route(coin.mint);
  const infos=await c.getMultipleAccountsInfo([config,curve],'finalized');
  return validateSplit(coin,pol.operator,pol.share,...infos);
}
// A successful system transfer out of this mint-specific Pump PDA to this
// recipient is the receipt. Count even if a third party paid for distribution.
function paidByVault(inner,vault,operator){
  let amount=0n;
  for(const group of inner||[])for(const ix of group.instructions){
    const t=ix.parsed,info=t?.info;
    if(String(ix.programId)===String(SystemProgram.programId)&&t?.type==='transfer'&&
       String(info.source)===String(vault)&&String(info.destination)===operator){
      check(Number.isSafeInteger(info.lamports)&&info.lamports>0,'Invalid fee amount');
      amount+=BigInt(info.lamports);
    }
  }
  return amount;
}
function confirmedFees(tx,coin,pol){
  if(!pol.share||!tx.meta||tx.meta.err)return 0n;
  const keys=tx.transaction.message.accountKeys;
  if(!keys.some(k=>k.pubkey===pol.operator))return 0n;
  const {vault,config}=route(coin.mint);
  if(![program,String(config),coin.address,String(vault)].every(k=>keys.some(x=>x.pubkey===k)))return 0n;
  return paidByVault(tx.meta.innerInstructions,vault,pol.operator);
}
function guard(ixs,coin,split){
  const {config,curve,vault}=route(coin.mint);
  const last=ixs.at(-1);
  check(ixs.length>=1&&ixs.length<=4&&String(last.programId)===program&&last.data.toString('hex')==='a572670079cef751','Unexpected distribution');
  const expected=[coin.address,String(curve),String(config),String(vault)];
  check(expected.every((key,i)=>String(last.keys[i]?.pubkey)===key)&&last.keys.length===7+split.shareholders.length&&
    split.shareholders.every((key,i)=>String(last.keys[7+i]?.pubkey)===key),'Distribution recipients changed');
  for(const i of ixs.slice(0,-1)){
    const id=String(i.programId),name=i.data.toString('hex');
    check((id===program&&name==='20f6bf3408c949ba')||
      (id===swap&&split.graduated&&['20f6bf3408c949ba','8b348655e4e56cf1','01214eb921432c5c'].includes(name)),'Unexpected fee instruction');
  }
}
async function preview(c,coin,pol){
  const split=await binding(c,coin,pol);
  const payer=new PublicKey(pol.operator);
  const {instructions}=await new pump.OnlinePumpSdk(c).buildDistributeCreatorFeesInstructions(coin.mint,{payer});
  guard(instructions,coin,split);
  const {blockhash,lastValidBlockHeight:last}=await c.getLatestBlockhash('confirmed');
  const message=new TransactionMessage({payerKey:payer,recentBlockhash:blockhash,instructions}).compileToV0Message();
  check(message.header.numRequiredSignatures===1,'Unexpected fee signers');
  const tx=new VersionedTransaction(message);
  const before=await c.getBalance(payer,'confirmed');
  const result=await c.simulateTransaction(tx,{sigVerify:false,commitment:'confirmed',innerInstructions:true,
    accounts:{encoding:'base64',addresses:[pol.operator]}});
  const v=result.value;
  if(v.err){
    const detail=JSON.stringify(v.err);
    if((v.logs||[]).some(l=>/NoFeesToDistribute|NotEnoughFeesToDistribute|NoDistributableFees|InsufficientDistributableFees/.test(l)))return {ready:false,reason:'accruing'};
    throw Error('Creator fee simulation failed: '+detail);
  }
  const after=v.accounts?.[0]?.lamports;
  check(Number.isSafeInteger(before)&&Number.isSafeInteger(after),'Missing simulated balance');
  const amount=paidByVault(v.innerInstructions,route(coin.mint).vault,pol.operator);
  const net=BigInt(after)-BigInt(before);
  if(amount<minClaim||net<=0n)return {ready:false,reason:'accruing',amount,net};
  check(net<=amount&&amount-net<=3000000n,'Unexpected fee or concurrent balance change');
  return {ready:true,amount,net,tx,last};
}
module.exports={binding,confirmedFees,guard,preview,route,validateSplit,minClaim};
