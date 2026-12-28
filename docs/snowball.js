// Read-only configuration. No API credentials, private keys or wallet permissions.
(() => {
  "use strict";
  const root = "https://raw.githubusercontent.com/cianmanrun/snowball/refs/heads/launch/config.json";
  let cfg = {ca:null,api:null,buyUrl:null}, loaded = 0, inflight;
  let notice = "", phase = "waiting";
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
        const r = await fetch(root+"?v="+Math.floor(now/(cfg.ca&&!cfg.preview?2000:750)),{cache:"no-store",credentials:"omit",signal:AbortSignal.timeout(3500)});
        if(!r.ok) throw Error("configuration unavailable");
        const {ca:official,api,previewCa,previewUntil}=await r.json();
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
    const {ca,api}=await refresh();
    if(path==="coin")return response(cfg);
    const fallback=()=>response({mint:ca,offline:!!ca,rows:[]});
    if(!ca || !api) {
      if(ca)status(cfg.preview?"Test address · Rewards off":"Rewards not active");
      else if(loaded)status("");
      return fallback();
    }
    try{
      const res=await fetch(api+"/api/"+path+".json",{cache:"no-store",credentials:"omit",signal:AbortSignal.timeout(7000)});
      if(!res.ok)throw Error("backend");
      const data=await res.json();
      if(data.mint!==cfg.ca)throw Error("wrong mint");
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
  window.Snowball = {read,get active(){return !!cfg.ca}, get connected(){return !!cfg.api},get note(){return notice}};
  document.addEventListener("visibilitychange",()=>{if(!document.hidden)void refresh()});
})();
