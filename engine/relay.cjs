'use strict';
// Optional temporary HTTPS transport for the read-only public JSON API.
// No signer access, arbitrary proxy paths, forwarded credentials or write endpoints.
const http=require('node:http'),crypto=require('node:crypto');
const {spawn}=require('node:child_process');
const {setTimeout:wait}=require('node:timers/promises');
const allow=/^\/api\/(?:state|paid|wallet\/[1-9A-HJ-NP-Za-km-z]{32,44})\.json$/;
function publicServer(origin,nonce,feed){
  return http.createServer(async(req,res)=>{
    res.setHeader('Cache-Control','no-store');
    res.setHeader('Access-Control-Allow-Origin','*');
    res.setHeader('X-Content-Type-Options','nosniff');
    res.setHeader('Content-Type','application/json');
    const reply=(code,body)=>{res.writeHead(code);res.end(JSON.stringify(body))};
    if(req.method!=='GET')return reply(405,{error:'GET only'});
    if(req.url==='/ready/'+nonce)return reply(200,{nonce});
    if(req.url==='/api/launch.json'&&feed){
      try{return reply(200,feed())}catch{return reply(503,{offline:true})}
    }
    if(!allow.test(req.url)||!origin)return reply(404,{error:'Not found'});
    try{
      const r=await fetch(origin+req.url,{signal:AbortSignal.timeout(4000),redirect:'error'});
      if(!r.ok)return reply(503,{offline:true});
      const value=await r.json();
      if(!value.mint)return reply(503,{offline:true});
      reply(200,value);
    }catch{reply(503,{offline:true})}
  });
}
async function openRelay(origin,feed){
  const nonce=crypto.randomUUID(),svc=publicServer(origin,nonce,feed);
  await new Promise((ok,no)=>svc.once('error',no).listen(0,'127.0.0.1',ok));
  const child=spawn('cloudflared',['tunnel','--no-autoupdate','--protocol','http2','--url','http://127.0.0.1:'+svc.address().port],
    {windowsHide:true,stdio:['ignore','pipe','pipe']});
  let url,reason='';
  const parse=chunk=>{
    const m=String(chunk).match(/https:\/\/[a-z0-9-]+\.trycloudflare\.com/);
    if(m)url=m[0];
    if(/ERR/.test(chunk))reason=String(chunk).split('ERR').at(-1).replace(/https?:\/\/\S+/g,'[edge]').slice(0,110);
  };
  child.stderr.on('data',parse);child.stdout.on('data',parse);
  child.on('error',e=>{reason=e.code});
  let closed=false;
  const stop=()=>{
    if(closed)return;
    closed=true;process.removeListener('exit',stop);
    child.kill();svc.closeAllConnections();svc.close();
  };
  process.once('exit',stop);
  const deadline=Date.now()+50000;
  while(Date.now()<deadline&&child.exitCode===null){
    await wait(1000);
    if(!url)continue;
    try{
      const r=await fetch(url+'/ready/'+nonce,{redirect:'error',signal:AbortSignal.timeout(5000)});
      if(r.ok&&(await r.json()).nonce===nonce)return {url,stop,child};
    }catch{}
  }
  stop();throw Error('HTTPS relay unavailable '+reason);
}
async function run(){
  const probe=process.argv[2]==='--probe',port=Number(process.env.PORT||8827);
  if(!probe){
    const health=await fetch('http://127.0.0.1:'+port+'/api/state.json',{signal:AbortSignal.timeout(3000)});
    const v=await health.json();
    if(!health.ok||!process.env.MINT||v.mint!==process.env.MINT||v.offline)throw Error('Local worker unavailable or wrong mint');
  }
  const r=await openRelay(probe?null:'http://127.0.0.1:'+port);
  if(probe){
    try{
      for(const [path,method,code] of [['/health','GET',404],['/api/state.json','POST',405],['/creator.json','GET',404]]){
        const v=await fetch(r.url+path,{method,signal:AbortSignal.timeout(8000)});
        if(v.status!==code)throw Error('Unexpected relay status '+v.status);
      }
      console.log('Disposable HTTPS probe passed. No wallet or worker attached.');
    }finally{r.stop()}
  }else{
    console.log('Temporary read-only API:',r.url);
    r.child.once('exit',()=>{console.error('Relay disconnected');process.exit(1)});
  }
}
if(require.main===module)run().catch(e=>{console.error(e.message.slice(0,180));process.exitCode=1});
module.exports={publicServer,openRelay};
