'use strict';
const {DatabaseSync}=require('node:sqlite');
const fs=require('node:fs'),path=require('node:path'),http=require('node:http');
const {serialize,deserialize}=require('node:v8');
const {initial,tick,record,view,wallet}=require('./rounds.cjs');
const {connection,inspect,transaction,events,signatures,yes}=require('./chain.cjs');
const {policy,execute}=require('./executor.cjs');
const {binding}=require('./fees.cjs');
const {setTimeout:wait}=require('node:timers/promises');
const configUrl='https://raw.githubusercontent.com/cianmanrun/snowball/launch/config.json';
class Store{
  constructor(file,identity){
    this.lock=new DatabaseSync(file+'.lock');
    this.lock.exec('BEGIN EXCLUSIVE');
    this.db=new DatabaseSync(file);
    this.db.exec('PRAGMA synchronous=FULL;CREATE TABLE IF NOT EXISTS checkpoints (id INTEGER PRIMARY KEY, payload BLOB NOT NULL)');
    const row=this.db.prepare('SELECT payload FROM checkpoints WHERE id=1').get();
    this.identity=identity;
    if(row){
      const data=deserialize(row.payload);
      yes(data.identity===identity,'Wallet or mint changed. Review checkpoint.');
      this.pending=data.pending;this.state=data.state;
    }
  }
  save(state,pending=this.pending){
    this.db.prepare('INSERT OR REPLACE INTO checkpoints VALUES(1,?)').run(serialize({identity:this.identity,state,pending}));
    this.pending=pending;this.state=state;
  }
  close(){this.db.close();this.lock.close()}
}
// Recover any distributions that someone else triggered before activation.
// Never replay old trading signals or count a SOL top-up as a distribution.
async function bootstrapFees(c,coin,pol,s){
  // The dedicated recipient is typically far quieter than the fee PDA.
  const rows=await signatures(c,pol.operator,0,s.slot);
  const seen=new Set();
  for(const row of rows.reverse()){
    if(seen.has(row.signature))continue;
    seen.add(row.signature);
    const tx=await transaction(c,row.signature);
    yes(tx.slot===row.slot&&tx.transaction.signatures[0]===row.signature,'Fee checkpoint mismatch');
    for(const e of events(tx,coin,pol))if(e.creatorFee)record(s,e,pol);
  }
}
async function scan(c,coin,pol,s,through,window=120) {
  if(through<=s.slot)return;
  let end=Math.min(through,s.slot+window);
  const addresses=[coin.address];
  if(pol.operator)addresses.push(pol.operator);
  let before;
  if(through-end>120){
    const blocks=await c.getBlocks(end+1,end+100,'finalized');
    if(blocks.length){
      const b=await c._rpcRequest('getBlock',[blocks[0],{commitment:'finalized',transactionDetails:'signatures',rewards:false,maxSupportedTransactionVersion:1}]);
      before=b.result?.signatures?.[0];
    }
  }
  const [batches,clock]=await Promise.all([
    Promise.all(addresses.map(k=>signatures(c,k,s.slot,end,before))),
    blockClock(c,s.slot,end)
  ]);
  const rows=batches.flat();
  const groups=new Map();
  for(const row of rows){
    if(!groups.has(row.slot))groups.set(row.slot,new Set());
    groups.get(row.slot).add(row.signature);
  }
  // Bound the retry window and preserve canonical order inside busy slots.
  const slots=[...groups.keys()].sort((a,b)=>a-b);
  if(slots.length>12)end=slots[11];
  const selected=slots.slice(0,12);
  const fetchSlot=async slot=>{
    const ids=groups.get(slot);
    if(ids.size===1)return [await transaction(c,[...ids][0])];
    const {result:block}=await c._rpcRequest('getBlock',[slot,{commitment:'finalized',encoding:'jsonParsed',rewards:false,maxSupportedTransactionVersion:1}]);
    yes(block?.transactions,'Missing block');
    return block.transactions.filter(tx=>ids.has(tx.transaction.signatures[0])).map(tx=>({...tx,slot,blockTime:block.blockTime}));
  };
  let available;
  for(let i=0;i<selected.length;i+=3){
   const batch=selected.slice(i,i+3);
   // Concurrent reads, deterministic commit order even if an RPC finishes late.
   const results=await Promise.all(batch.map(fetchSlot));
   for(const [j,txs] of results.entries()){
    const slot=batch[j],ids=groups.get(slot);
    for(const tx of txs){
      yes(tx.slot===slot&&ids.delete(tx.transaction.signatures[0]),'Unexpected transaction');
      for(const e of events(tx,coin,pol)){
        const stale=Date.now()-e.at>60000;
        let liquid;
        if(pol.enabled&&pol.share&&e.kind==='sell'&&e.sol>=500000000n&&!stale&&s.credit>=30000000n){
          available??=BigInt(await c.getBalance(pol.key.publicKey,'finalized'))-pol.reserve-6000000n;
          liquid=available-s.reserved;
        }
        record(s,e,{...pol,stale,liquid});
      }
    }
    yes(!ids.size,'Missing transactions');
   }
  }
  const stamp=clock.slot>end?await c.getBlockTime(end):clock.stamp;
  // A skipped slot has no local clock. Never advance a hold timer using wall time.
  if(stamp)tick(s,stamp*1000);
  s.slot=end;
}
async function blockClock(c,from,end){
  try{
    const stamp=await c.getBlockTime(end);
    if(stamp)return {slot:end,stamp};
  }catch(e){if(e.code!==-32007)throw e}
  const blocks=await c.getBlocks(Math.max(from+1,end-20),end,'finalized');
  return blocks.length?{slot:blocks.at(-1),stamp:await c.getBlockTime(blocks.at(-1))}:{slot:from,stamp:null};
}
function server(get){
  return http.createServer((req,res)=>{
    res.setHeader('Access-Control-Allow-Origin','*');
    res.setHeader('Cache-Control','no-store');
    res.setHeader('Content-Type','application/json');
    res.setHeader('X-Content-Type-Options','nosniff');
    const send=(code,body)=>{res.writeHead(code);res.end(JSON.stringify(body))};
    if(req.method!=='GET')return send(405,{error:'GET only'});
    const route=req.url.split('?')[0];
    const {s,mode,issue}=get();
    if(route==='/health') {
      const stale=!!s&&Date.now()-s.now>60000;
      return send(issue||stale?503:200,{mode,slot:s?.slot||null,paused:!!issue||stale});
    }
    if(!s)return send(503,{status:'waiting'});
    const offline=issue||Date.now()-s.now>60000;
    const meta={mint:s.mint,updatedAt:s.now,slot:s.slot,offline:!!offline};
    if(route==='/api/state.json')return send(200,view(s,mode,offline));
    if(route==='/api/paid.json')return send(200,{...meta,rows:s.payouts.slice(0,200).map(({units,...v})=>({...v,amount:Number(units)/10**s.decimals}))});
    const m=route.match(/^\/api\/wallet\/([1-9A-HJ-NP-Za-km-z]{32,44})\.json$/);
    if(m)return send(200,{...meta,...wallet(s,m[1])});
    send(404,{error:'Not found'});
  });
}
async function waitConfig(){
  for(;;){
    try{
      const r=await fetch(configUrl+'?t='+Math.floor(Date.now()/5000),{signal:AbortSignal.timeout(8000)});
      if(r.ok){
        const j=await r.json();
        if(j.ca && Number.isSafeInteger(j.startSlot)&&j.startSlot>0)return j;
      }
    }catch{}
    await wait(5000);
  }
}
async function main(onBound){
  const dir=path.resolve(process.env.DATA_DIR||'runtime');
  fs.mkdirSync(dir,{recursive:true,mode:0o700});
  let current={mode:'waiting'};
  const svc=server(()=>current);
  svc.on('error',err=>{console.error(err.code);process.exit(1)});
  await new Promise(ok=>svc.listen(Number(process.env.PORT||8826),'127.0.0.1',ok));
  console.log('Read-only API on loopback. Waiting for a validated mint.');
  const env=process.env;
  yes(env.MODE!=='execute'||env.MINT,'Trading cannot follow a remotely selected mint');
  const config=env.MINT?{ca:env.MINT,startSlot:Number(env.START_SLOT)||null}:await waitConfig();
  const c=connection();
  let coin;
  while(!coin){
    try{coin=await inspect(c,config.ca)}
    catch{console.warn('Mint or RPC not verified. Retrying.');await wait(12000)}
  }
  const pol=policy(env,coin),mode=pol.enabled?'execute':'observe';
  if(pol.share)await binding(c,coin,pol);
  const store=new Store(path.join(dir,coin.address+(pol.enabled?'.execution':'.observer')+'.sqlite'),[coin.address,pol.operator,pol.source].join('/')+(pol.share?'/split-'+pol.share:''));
  if(!store.state){
    yes(!pol.enabled || !config.startSlot,'A new execution ledger must start at the live tip');
    const slot=config.startSlot||await c.getSlot('finalized');
    yes(slot>0&&Number.isSafeInteger(slot),'Invalid start slot');
    const s=initial(coin.address,coin.decimals,slot-1);
    if(pol.share)await bootstrapFees(c,coin,pol,s);
    store.save(s);
  }
  yes(store.state.mint===coin.address,'Wrong database');
  console.log('Verified',coin.address,mode,store.state.slot);
  if(onBound)onBound(coin.address);
  let delay=2000;
  while(true){
    try{
      const s=structuredClone(store.state);
      if(pol.enabled&&pol.total!==null)yes(s.reserved+s.spent<=pol.total,'Budget lowered below commitments');
      if(pol.share)yes((s.collected||0n)===s.spent+s.reserved+s.credit,'Fee ledger out of balance');
      const started=Date.now();
      const through=await c.getSlot('finalized');
      const paused=fs.existsSync(path.join(dir,'PAUSE'));
      await scan(c,coin,paused?{...pol,enabled:false}:pol,s,through);
      store.save(s);
      if(!paused && !fs.existsSync(path.join(dir,'PAUSE')) && s.slot===through && Math.abs(Date.now()-s.now)<60000)await execute(c,coin,pol,structuredClone(s),store);
      current={s:store.state,mode,issue:paused||(!pol.enabled&&!!store.pending)};
      delay=s.slot<through?200:Math.max(250,2000-(Date.now()-started));
    }catch(e){
      current={s:store.state,mode,issue:true};
      console.error(new Date().toISOString(),'Paused, retrying:',e.message.replace(/https?:\/\/\S+/g,'[RPC]').slice(0,130));
      delay=Math.min(delay*2,30000);
    }
    await wait(delay);
  }
}
if(require.main===module)main().catch(e=>{console.error('Startup aborted:',e.message.replace(/https?:\/\/\S+/g,'[RPC]').slice(0,125));process.exit(1)});
module.exports={Store,scan,server,configUrl,bootstrapFees,main};
