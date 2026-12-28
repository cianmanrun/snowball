'use strict';
const {execFileSync}=require('node:child_process');
const {connection,inspect,yes}=require('./chain.cjs');
const fs=require('node:fs');
function writeFeed({ca,api,previewCa,previewUntil}){
  const file=process.env.PUBLIC_FEED_FILE;
  if(!file)return;
  yes(require('node:path').basename(file)==='public-launch.json','Expected dedicated public feed file');
  const temp=file+'.'+process.pid+'.tmp';
  fs.writeFileSync(temp,JSON.stringify({ca,api,previewCa,previewUntil}),{flag:'wx',flush:true});
  fs.renameSync(temp,file);
}
function github(args,input){
  return JSON.parse(execFileSync('gh',['api',...args],{input,encoding:'utf8'}));
}
function readLaunch(){
  const path='repos/cianmanrun/snowball/contents/config.json';
  const f=github([path+'?ref=launch']);
  const current=JSON.parse(Buffer.from(f.content,'base64'));
  return {path,current,f};
}
async function publish(address,origin=null,strict=false){
  const {current,f,path}=readLaunch();
  if(!address){console.log('Public launch configuration',current);return}
  yes(!current.ca||current.ca===address,'Refusing mint substitution');
  const c=connection();
  const startSlot=current.startSlot||await c.getSlot('finalized');
  const coin=await inspect(c,address);
  const api=origin||current.api;
  if(api){
    const u=new URL(api);
    yes(u.origin===api&&u.protocol==='https:','Provide only a public HTTPS API origin');
    const check=await fetch(api+'/api/state.json',{redirect:'error',signal:AbortSignal.timeout(6000)});
    const state=await check.json();
    yes(check.ok&&state.mint===address&&!state.offline&&Math.abs(Date.now()-state.updatedAt)<60000,'API is not ready for this mint');
    if(strict)yes(state.status==='execute','Reward service is not executing');
  }
  const cfg={ca:address,startSlot,api};
  writeFeed(cfg);
  if(JSON.stringify(cfg)===JSON.stringify(current)){console.log('Already published');return}
  const body={branch:'launch',sha:f.sha,message:'Publish validated Snowball mint and read-only data origin',
    content:Buffer.from(JSON.stringify(cfg)+'\n').toString('base64')};
  const result=github(['--method','PUT',path,'--input','-'],JSON.stringify(body));
  console.log(result.commit.sha,coin.address,coin.complete?'PumpSwap':'Pump curve',api?'API linked':'CA and buy link only');
}
if(require.main===module)publish(process.argv[2],process.argv[3]).catch(e=>{console.error(e.message.replace(/https?:\/\/\S+/g,'[endpoint]').slice(0,150));process.exitCode=1});
module.exports={readLaunch,publish,writeFeed};
