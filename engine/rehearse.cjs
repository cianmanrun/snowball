'use strict';
// Reads public accounts only. No signer file, wallet adapter or send method.
// Supply a liquid reference mint to rehearse before launch without publishing it.
const {PublicKey,Keypair}=require('@solana/web3.js');
const {getAssociatedTokenAddressSync,unpackAccount}=require('@solana/spl-token');
const {connection,inspect,events,yes}=require('./chain.cjs');
const {buy,payout,prepare}=require('./executor.cjs');
async function rehearse(c,mint,user){
  const coin=await inspect(c,mint);
  const amount=30000000n;
  const ix=await buy(c,coin,user,amount,100);
  const {tx}=await prepare(c,user,ix);
  const target=getAssociatedTokenAddressSync(coin.mint,user,false,coin.tokenProgram);
  const before=await c.getAccountInfo(target,'confirmed');
  const initial=before?unpackAccount(target,before,coin.tokenProgram).amount:0n;
  const r=(await c.simulateTransaction(tx,{sigVerify:false,commitment:'confirmed',innerInstructions:true,
    accounts:{encoding:'base64',addresses:[String(target)]}})).value;
  yes(!r.err&&r.accounts[0],'Missing simulated output');
  const acc=r.accounts[0];
  const units=unpackAccount(target,{...acc,owner:new PublicKey(acc.owner),data:Buffer.from(acc.data[0],'base64')},coin.tokenProgram).amount;
  const keys=tx.message.staticAccountKeys.map((k,i)=>({pubkey:String(k),signer:i===0}));
  const index=keys.findIndex(k=>k.pubkey===String(target));
  const balance=value=>({accountIndex:index,owner:String(user),mint,uiTokenAmount:{amount:String(value)}});
  const preview={blockTime:1,transaction:{signatures:['unsigned'],message:{accountKeys:keys,
    instructions:ix.map(i=>({programId:String(i.programId)}))}},meta:{err:null,
    preTokenBalances:[balance(initial)],postTokenBalances:[balance(units)],
    innerInstructions:r.innerInstructions,logMessages:r.logs}};
  const fill=events(preview,coin,{operator:String(user)}).find(e=>e.kind==='buy');
  yes(fill&&fill.units===units-initial&&fill.spend>=fill.sol&&fill.spend<=amount,'Cannot verify simulated buy');
  const send=payout(coin,user,String(Keypair.generate().publicKey),1n);
  const combined=await prepare(c,user,[...ix,...send]);
  for(const item of [tx,combined.tx])yes(item.signatures.every(a=>a.every(n=>n===0))&&item.serialize().length<=1232,'Unexpected signature or size');
  return {mint,venue:coin.complete?'PumpSwap':'Pump curve',spendLamports:String(fill.spend),
    tokensRaw:String(fill.units),unsignedBuyAndTransferBytes:combined.tx.serialize().length};
}
if(require.main===module)(async()=>{
  const c=connection(),user=new PublicKey(process.env.OPERATOR);
  yes(process.argv[2],'Provide a SOL-quoted Pump reference mint');
  for(const mint of process.argv.slice(2))console.log(await rehearse(c,mint,user));
})().catch(e=>{console.error(e.message.replace(/https?:\/\/\S+/g,'[RPC]').slice(0,175));process.exitCode=1});
module.exports={rehearse};
