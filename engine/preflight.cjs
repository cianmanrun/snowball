// No signing or submission path. Optional mint must be a SOL-quoted Pump token.
const {connection,inspect,transaction,events,MAINNET,yes}=require('./chain.cjs');
const {buy}=require('./executor.cjs');
const {Keypair}=require('@solana/web3.js');
const {configUrl}=require('./worker.cjs');
(async()=>{
 const c=connection();
 yes(await c.getGenesisHash()===MAINNET,'Wrong network');
 const slot=await c.getSlot('finalized');
 const cfg=await (await fetch(configUrl+'?probe='+Date.now(),{signal:AbortSignal.timeout(10000)})).json();
 console.log('RPC finalized slot',slot,'Public mint',cfg.ca||'TBA');
 const mint=process.argv[2]||cfg.ca;
 if(!mint)return;
 const coin=await inspect(c,mint);
 const ix=await buy(c,coin,Keypair.generate().publicKey,30000000n,100);
 console.log('Read-only inspection',coin.complete?'PumpSwap':'Pump curve','unsigned instructions',ix.length);
 if(process.argv[3]){
  const tx=await transaction(c,process.argv[3]);
  console.log('Finalized events',events(tx,coin,{}).map(x=>[x.kind,String(x.sol||0),String(x.units||0)]));
 }
})().catch(e=>{console.error(e.message.replace(/https?:\/\/\S+/g,'[RPC]').slice(0,140));process.exitCode=1});
