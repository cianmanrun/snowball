'use strict';
// Push the public launch record locally. Never accept an HTTP write.
// The HTTPS endpoint can serve only signed status. Its temporary signing
// key is independent from Solana and exists in RAM for this process only.
const {generateKeyPairSync,sign}=require('node:crypto');
const {execFileSync}=require('node:child_process');
const {setTimeout:wait}=require('node:timers/promises');
const {openRelay}=require('./relay.cjs');
const {readLaunch,writeFeed}=require('./launch.cjs');
const fs=require('node:fs');
function register(origin,publicKey){
 const path='repos/cianmanrun/snowball/contents/live.json';
 const args=['api',path+'?ref=launch'];
 let sha;
 try{sha=JSON.parse(execFileSync('gh',args,{encoding:'utf8',stdio:['pipe','pipe','pipe']})).sha}
 catch(e){if(!String(e.stderr).includes('404'))throw Error('Discovery unavailable')}
 const content=Buffer.from(JSON.stringify({origin,publicKey})+'\n').toString('base64');
 const input=JSON.stringify({branch:'launch',sha,content,message:'Register public read-only launch feed'});
 const result=JSON.parse(execFileSync('gh',['api','--method','PUT',path,'--input','-'],{input,encoding:'utf8'}));
 console.log('Registered public feed',result.commit.sha);
}
function signer(source){
 const {publicKey,privateKey}=generateKeyPairSync('ec',{namedCurve:'prime256v1'});
 let last=null;
 return {publicKey:publicKey.export({format:'jwk'}),feed:()=>{
   const now=Date.now();
   if(last&&now-last.at<100)return last.value;
   const raw=source();
   const payload=JSON.stringify({now,ca:raw.ca,api:raw.api,previewCa:raw.previewCa,previewUntil:raw.previewUntil});
   const signature=sign('sha256',Buffer.from(payload),{key:privateKey,dsaEncoding:'ieee-p1363'}).toString('base64');
   const value={payload,signature};last={at:now,value};return value;
 }};
}
async function run(){
 const file=process.env.PUBLIC_FEED_FILE;
 if(!file)throw Error('Missing public feed file');
 const current=readLaunch().current;
 writeFeed(current);
 const {feed,publicKey}=signer(()=>JSON.parse(fs.readFileSync(file,'utf8')));
 for(;;){
   let r;
   try{
     r=await openRelay(null,feed);
     register(r.url,publicKey);
     console.log('Read-only feed online',r.url);
     let bad=0;
     while(r.child.exitCode===null&&bad<3){
       await wait(20000);
       try{
         const v=await fetch(r.url+'/api/launch.json',{redirect:'error',signal:AbortSignal.timeout(6000)});
         if(!v.ok||!(await v.json()).signature)throw Error('Unavailable');
         bad=0;
       }catch{bad++}
     }
   }catch(e){console.warn('Retrying public feed',e.message.slice(0,90))}
   finally{r?.stop()}
   await wait(12000);
 }
}
if(require.main===module)run().catch(e=>{console.error(e.message.slice(0,120));process.exitCode=1});
module.exports={signer};
