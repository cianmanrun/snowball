// Read-only configuration. No API credentials, private keys or wallet permissions.
(() => {
  "use strict";
  const root = "https://raw.githubusercontent.com/cianmanrun/snowball/refs/heads/launch/config.json";
  let cfg = {ca:null,api:null,buyUrl:null}, loaded = 0, inflight;
  let notice = "", phase = "waiting";
  let feed, lastSigned=0, retryAfter=0;
  const json = async (url,ms) => {
    const r=await fetch(url,{cache:"no-store",credentials:"omit",redirect:"error",signal:AbortSignal.timeout(ms)});
    if(!r.ok)throw Error("Unavailable");
    return r.json();
  };
  async function config(now) {
    if(now>=retryAfter)try{
      if(!feed||feed.until<now){
        const d=await json(root.replace("config.json","live.json")+"?v="+Math.floor(now/30000),2500);
        if(!/^https:\/\/[a-z0-9-]+\.trycloudflare\.com$/.test(d.origin))throw Error("Invalid feed");
        const key=await crypto.subtle.importKey("jwk",d.publicKey,{name:"ECDSA",namedCurve:"P-256"},false,["verify"]);
        feed={key,origin:d.origin,until:now+60000};
      }
      const signed=await json(feed.origin+"/api/launch.json",2000);
      const bytes=Uint8Array.from(atob(signed.signature),x=>x.charCodeAt(0));
      if(!await crypto.subtle.verify({name:"ECDSA",hash:"SHA-256"},feed.key,bytes,new TextEncoder().encode(signed.payload)))throw Error("Invalid signature");
      const body=JSON.parse(signed.payload);
      if(!Number.isSafeInteger(body.now)||body.now<lastSigned||Math.abs(Date.now()-body.now)>45000)throw Error("Stale feed");
      lastSigned=body.now;
      return body;
    }catch{feed=null;retryAfter=now+5000}
    const backup=await json(root+"?v="+Math.floor(now/2000),3000);
    if(lastSigned&&(!backup.ca||cfg.ca&&!cfg.preview&&cfg.ca!==backup.ca))return cfg.preview?{ca:null,api:null}:cfg;
    return backup;
  }
  const response = data => new Response(JSON.stringify(data),{headers:{"Content-Type":"application/json"}});
  function status(text) {
    notice = text;
    const target = document.querySelector(".sc-chip");
    if(target) {
      target.dataset.status = text;
      target.title = text;
    }
    const hint = document.querySelector(".sc-counter-head h2");
    if(hint && !document.querySelector(".sc-ticket .sc-tx")) hint.textContent = text || "Five spots, waiting for launch";
    const root=document.documentElement;
    root.dataset.rewardsUnavailable=String(!!cfg.ca&&(!cfg.api||phase==="paused"||text==="Reward data unavailable"));
  }
  async function refresh() {
    const now = Date.now();
    if (inflight) return inflight;
    if (now-loaded < (cfg.ca&&!cfg.preview?1800:500) || (document.hidden && loaded)) return cfg;
    inflight = (async()=>{
      try {
        const {ca:official,api,previewCa,previewUntil}=await config(now);
        const preview=official===null&&!api&&!!previewCa&&Number.isSafeInteger(previewUntil)&&previewUntil>Date.now();
        const ca=preview?previewCa:official;
        if(ca!==null && !/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(ca)) throw Error("bad mint");
        if(api && (new URL(api).protocol!=="https:" || new URL(api).origin!==api)) throw Error("bad API origin");
        if(cfg.ca!==ca || cfg.api!==api || !!cfg.preview!==preview) {
          if(cfg.ca&&!cfg.preview&&cfg.ca!==ca){location.reload();return cfg;}
          cfg={ca,api,preview,buyUrl:ca?"https://pump.fun/coin/"+ca:null};
          document.documentElement.toggleAttribute("data-ca-test",preview);
          status(!ca?"":api?"Checking reward service…":"Rewards not active");
        }
        loaded=now;
      }catch{ if(!loaded)status("Checking launch status…"); }
      return cfg;
    })().finally(()=>{inflight=null});
    return inflight;
  }
  async function read(path) {
    const {ca,api}=path==="coin"||!loaded?await refresh():cfg;
    if(path==="coin")return response(cfg);
    const fallback=()=>response({mint:ca,offline:!!ca,rows:[]});
    if(!ca || !api) {
      if(ca)status(cfg.preview?"Test address · Rewards off":"Rewards not active");
      else if(loaded)status("");
      return fallback();
    }
    try{
      const res=await fetch(api+"/api/"+path+".json",{cache:"no-store",credentials:"omit",redirect:"error",signal:AbortSignal.timeout(3500)});
      if(!res.ok)throw Error("backend");
      const data=await res.json();
      if(data.mint!==cfg.ca||api!==cfg.api)throw Error("wrong feed");
      if(data.updatedAt && Math.abs(Date.now()-data.updatedAt)>30000)throw Error("stale data");
      if(path==="state"){
        const stale=!data.updatedAt || Math.abs(Date.now()-data.updatedAt)>60000;
        phase=(stale||data.offline)?"paused":data.status;
        status(phase==="execute"?(data.scoop?.potSol>=0.03?"Waiting for a sell":"Waiting for funding"):
          phase==="observe"?"Monitoring only":"Rewards paused");
        if(stale)return fallback();
      }
      if(path.startsWith("wallet/") && data.offline)throw Error("History offline");
      return response(data);
    }catch{
      phase="paused";
      status("Reward data unavailable");
      return path.startsWith("wallet/")?new Response(null,{status:503}):fallback();
    }
  }
  window.Snowball = {read,get active(){return !!cfg.ca}, get connected(){return !!cfg.api},get note(){return notice},get lastSigned(){return lastSigned}};
  document.addEventListener("visibilitychange",()=>{if(!document.hidden)void refresh()});
})();
