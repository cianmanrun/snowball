'use strict';
// Read-only readiness report. No transaction signing or send path.
const {PublicKey,SystemProgram}=require('@solana/web3.js');
const {connection,inspect,MAINNET,yes}=require('./chain.cjs');
const {binding,preview,route}=require('./fees.cjs');
async function check(c,env,address){
  yes(await c.getGenesisHash()===MAINNET,'Expected Solana mainnet');
  const pk=new PublicKey(env.OPERATOR);
  yes(PublicKey.isOnCurve(pk),'Expected a wallet');
  const info=await c.getAccountInfo(pk);
  yes(!info||info.owner.equals(SystemProgram.programId)&&!info.data.length&&!info.executable,'Unexpected wallet type');
  const balance=BigInt(info?.lamports||0);
  const pol={operator:String(pk),share:Number(env.SHARE_BPS)};
  const report={operator:pol.operator,balanceLamports:String(balance),
    reserveCovered:balance>=BigInt(env.RESERVE_LAMPORTS)+6000000n,mint:address||null,shareBps:pol.share,ready:false};
  if(!address)return report;
  const coin=await inspect(c,address);
  const split=await binding(c,coin,pol);
  report.venue=split.graduated?'PumpSwap':'Pump curve';
  report.creatorVault=String(route(coin.mint).vault);
  report.splitVerified=true;
  if(report.reserveCovered){
    const sim=await preview(c,coin,pol);
    report.distribution=sim.ready?'claimable':'accruing';
    report.simulatedLamports=String(sim.amount||0n);
    report.ready=true;
  }
  return report;
}
if(require.main===module)check(connection(),process.env,process.argv[2]||process.env.MINT)
 .then(r=>console.log(JSON.stringify(r,null,2)))
 .catch(e=>{console.error(e.message.replace(/https?:\/\/\S+/g,'[endpoint]').slice(0,140));process.exitCode=1});
module.exports={check};