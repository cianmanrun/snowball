'use strict';
// Local operator only. Public config can veto a mismatch, never select a coin.
const {setTimeout:wait}=require('node:timers/promises');
const {connection,yes}=require('./chain.cjs');
const {check}=require('./check-fees.cjs');
const {readLaunch,publish,writeFeed}=require('./launch.cjs');
const {openRelay}=require('./relay.cjs');
const {main}=require('./worker.cjs');

function approved(env,publicMint){
  yes(env.MINT&&env.MODE==='execute'&&env.MINT===env.CONFIRM_MAINNET_MINT,'Local execution approval required');
  yes(!publicMint||publicMint===env.MINT,'Published mint conflicts with local approval');
  yes(env.FUNDING==='pump-sharing'&&env.SHARE_BPS==='10000'&&env.CLAIM_ONLY!=='yes','Expected 100% automatic Pump distribution');
  yes(env.DATA_DIR&&env.SIGNER_PATH&&!env.START_SLOT,'Missing local execution settings');
  yes(env.PUBLIC_ORIGIN||env.TEMPORARY_RELAY==='yes','Provide an explicit read-only transport');
}
async function healthy(origin,mint){
  const r=await fetch(origin+'/api/state.json',{signal:AbortSignal.timeout(6000),cache:'no-store',redirect:'error'});
  const state=await r.json();
  return r.ok&&state.status==='execute'&&state.mint===mint&&!state.offline&&Math.abs(Date.now()-state.updatedAt)<60000;
}
const clean=e=>String(e.message).replace(/https?:\/\/\S+/g,'[endpoint]').slice(0,155);
async function monitor(mint,env,ops={}){
  const local='http://127.0.0.1:'+Number(env.PORT||8826);
  const probe=ops.healthy||healthy,relay=ops.relay||openRelay,write=ops.publish||publish;
  let edge=null,synced=false,failures=0;
  try{
    do{
      try{
        if(edge&&edge.child.exitCode!==null){edge.stop();edge=null;synced=false}
        if(await probe(local,mint)){
          if(!env.PUBLIC_ORIGIN&&!edge)edge=await relay(local);
          const api=env.PUBLIC_ORIGIN||edge.url;
          if(!synced){await write(mint,api,true);synced=true}
          else yes(await probe(api,mint),'Public API unavailable');
          failures=0;
        }
      }catch(e){
        console.warn('Live data sync:',clean(e));
        if(++failures>=3&&edge){edge.stop();edge=null;synced=false;failures=0}
      }
      if(ops.next){if(!await ops.next())break}
      else await wait(synced?20000:5000);
    }while(true);
  }finally{edge?.stop()}
}
async function run(env){
  const current=readLaunch().current;
  if(process.argv[2]==='--check'){
    const report=await check(connection(),env,env.MINT);
    console.log({report,publicMint:current.ca,readOnly:true});
    return;
  }
  yes(process.argv[2]==='--run','Choose --check or explicitly authorize --run');
  approved(env,current.ca);
  const report=await check(connection(),env,env.MINT);
  yes(report.ready&&report.splitVerified,'Funding or creator configuration incomplete');
  writeFeed({ca:env.MINT,api:current.api||null});
  await main(mint=>{void monitor(mint,env).catch(e=>console.error(clean(e)))});
}
if(require.main===module)run(process.env).catch(e=>{console.error('Cannot start:',clean(e));process.exit(1)});
module.exports={approved,monitor,healthy};
