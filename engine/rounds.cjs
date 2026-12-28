'use strict';
// Amounts are lamports and raw token units throughout. Conversion is for display only.
const MIN_SELL=500000000n, MIN_BUY=100000000n, MIN_FEES=30000000n;
const min=(...xs)=>xs.reduce((x,y)=>x<y?x:y);
function initial(mint,decimals,slot) {
  return {mint,decimals,slot,now:0,credit:0n,reserved:0n,spent:0n,bought:0n,paid:0n,
    carry:0n,nextId:1,rounds:[],jobs:[],payouts:[],observed:0,skipped:0};
}
function close(s,r){
  r.status='holding';
}
function tick(s,now) {
  s.now=Math.max(s.now,now);
  for(const r of s.rounds) {
    if(r.status==='done') continue;
    if(r.status==='open' && r.closesAt && s.now>=r.closesAt) close(s,r);
    if(r.status!=='holding'||r.pending) continue;
    if(r.spots.some(p=>p.dueAt>s.now)) continue;
    if(!r.allocated){
      r.allocated=true;
      const sum=r.spots.reduce((a,p)=>a+p.sol,0n);
      let rest=r.tokens;
      for(const p of r.spots) {
        // A lost spot's share rolls forward, never redistributed to other buyers.
        p.tokens=p.state==='sold'?0n:min(r.tokens*p.sol/sum,p.units/5n);
        if(!p.tokens){if(p.state!=='sold')p.state='missed';continue}
        rest-=p.tokens;
        p.state='sending';
        s.jobs.push({kind:'pay',id:'pay-'+r.id+'-'+p.wallet,round:r.id,wallet:p.wallet,
          units:p.tokens,source:p.account,entry:p.sig,dueAt:p.dueAt});
      }
      s.carry+=rest;r.rolled=rest;
    }
    if(!r.spots.some(p=>p.state==='sending'))r.status='done';
  }
}
function record(s,x,policy) {
  tick(s,x.at);
  if(x.kind==='fund'){
    if(x.creatorFee){
      s.collected=(s.collected||0n)+x.sol;
      s.collections=(s.collections||0)+1;
      s.recentFees=[{sig:x.sig,at:x.at,sol:String(x.sol)},...(s.recentFees||[])].slice(0,50);
    }
    s.credit+=x.sol;return
  }
  if(x.kind==='debit'||x.kind==='sell'){
    for(const r of s.rounds){
      if(r.status==='done')continue;
      for(const p of r.spots)if(p.wallet===x.wallet && x.at<p.dueAt && p.state==='holding')p.state='sold';
    }
  }
  if(x.kind!=='sell' && x.kind!=='buy')return;
  s.observed++;
  if(x.wallet===policy.operator || x.wallet===policy.source)return;
  let r=s.rounds.find(r=>r.status==='open');
  if(x.kind==='sell'&&x.sol>=MIN_SELL){
    const remaining=policy.total===null?s.credit:policy.total-s.spent-s.reserved;
    const budget=min(s.credit,remaining,policy.perBuy??x.sol,x.sol,policy.liquid??s.credit);
    if(!policy.enabled||budget<MIN_FEES||policy.stale){s.skipped++;return}
    if(!r){
      r={id:s.nextId++,at:x.at,status:'open',closesAt:null,spots:[],dumps:[],buys:[],
        pending:0,tokens:s.carry,sol:0n};
      s.carry=0n;s.rounds.unshift(r);
    }
    r.dumps.push(x);r.pending++;s.credit-=budget;s.reserved+=budget;
    s.jobs.push({kind:'buy',id:'buy-'+x.sig,round:r.id,sol:budget,at:x.at});
  }
  if(!r || x.kind!=='buy'||x.sol<MIN_BUY||!x.account||x.units<=0n)return;
  if(r.dumps.some(d=>d.wallet===x.wallet)||r.spots.some(p=>p.wallet===x.wallet))return;
  const spot={...x,dueAt:x.at+60000,state:'holding',sentSig:null,tokens:null};
  r.spots.push(spot);r.closesAt??=spot.dueAt;
  if(r.spots.length===5)close(s,r);
}
function receipt(s,id,result){
  const i=s.jobs.findIndex(j=>j.id===id);
  if(i<0)return false;
  const job=s.jobs[i],r=s.rounds.find(r=>r.id===job.round);
  if(!result.failed && !result.disqualified && !result.sig)throw Error('Missing finalized signature');
  if(job.kind==='buy'){
    if(!result.failed && (!(result.units>0n)||!(result.sol>0n)||result.sol>job.sol))throw Error('Unexpected buy fill');
    const spent=result.failed?0n:result.sol, units=result.failed?0n:result.units;
    s.spent+=spent;s.bought+=units;s.credit+=job.sol-spent;s.reserved-=job.sol;
    r.pending--;r.sol+=spent;r.tokens+=units;
    r.buys.push({status:result.failed?'missed':'bought',sol:spent,tokens:units,sig:result.sig||null});
    if(!r.pending&&!r.tokens)close(s,r);
  }else{
    const p=r.spots.find(p=>p.wallet===job.wallet);
    if(result.disqualified){s.carry+=p.tokens;r.rolled+=p.tokens;p.tokens=0n;p.state='sold'}
    else{
      if(result.failed||result.units!==job.units)throw Error('Unverified payout');
      p.state='sent';p.sentSig=result.sig;s.paid+=job.units;
      s.payouts.unshift({wallet:p.wallet,units:job.units,token:'SNOWBALL',time:result.at,sig:result.sig,reason:'Round '+r.id});
    }
  }
  s.jobs.splice(i,1);tick(s,s.now);return true;
}
function view(s,mode,issue){
  const units=v=>v===null?null:Number(v)/10**s.decimals;
  const money=v=>Number(v)/1e9;
  const rounds=s.rounds.slice(0,30).map(r=>({
    id:r.id,at:r.at,status:r.status,closesAt:r.closesAt,tokens:units(r.tokens),sol:money(r.sol),
    dumps:r.dumps.map(d=>({wallet:d.wallet,sol:money(d.sol),at:d.at,sig:d.sig})),
    buys:[...r.buys.map(b=>({...b,sol:money(b.sol),tokens:units(b.tokens)})),...(r.pending?[{status:'buying',sol:0,tokens:0}]:[])],
    spots:r.spots.map(p=>({wallet:p.wallet,at:p.at,sig:p.sig,sol:money(p.sol),
      dueAt:p.dueAt,state:p.state,tokens:units(p.tokens),sentSig:p.sentSig}))
  }));
  return {mint:s.mint,status:issue?'paused':mode,slot:s.slot,updatedAt:s.now,observed:s.observed,
    creatorFees:{collectedLamports:String(s.collected||0n),distributions:s.collections||0,
      recent:(s.recentFees||[]).map(({sig,at,sol})=>({sig,at,lamports:sol})),lastCheck:s.feeCheck||null},
    skipped:s.skipped,offline:!!issue,scoop:{minSellSol:0.5,spots:5,minBuySol:0.1,capPct:20,holdMin:1,
      potSol:money(s.credit),stockTokens:units(s.carry),current:rounds.find(r=>r.status!=='done')||null,
      scoops:rounds,totals:{scoops:s.nextId-1,solSpent:money(s.spent),tokensScooped:units(s.bought),
        tokensGiven:units(s.paid),wallets:new Set(s.payouts.map(x=>x.wallet)).size}}};
}
function wallet(s,address){
  const spots=s.rounds.flatMap(r=>r.spots.filter(p=>p.wallet===address).map(p=>({id:r.id,
    state:p.state,tokens:p.tokens===null?null:Number(p.tokens)/10**s.decimals,dueAt:p.dueAt})));
  return {scoop:{spots,got:Number(s.payouts.reduce((v,p)=>p.wallet===address?v+p.units:v,0n))/10**s.decimals}};
}
module.exports={initial,tick,record,receipt,view,wallet};
