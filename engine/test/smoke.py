"""Local-only browser rehearsal. All CA/API requests are intercepted, with no remote writes."""
from playwright.sync_api import sync_playwright
from pathlib import Path
from urllib.parse import urlsplit
import json,subprocess,time
base=Path(__file__).resolve().parents[1]
docs=base.parent/'docs'
fixtures=json.loads(subprocess.check_output(['node','-e',"""
const {record,receipt,tick,initial,view,wallet}=require('./rounds.cjs')
const pk=()=>require('@solana/web3.js').Keypair.generate().publicKey.toString()
const mint=pk(),operator=pk(),buyer=pk(),s=initial(mint,6,1),t=Date.now(),pol={operator,enabled:true,total:null,perBuy:null};
record(s,{kind:'fund',creatorFee:true,sig:'deposit',sol:100000000n,at:t},pol)
record(s,{kind:'sell',wallet:pk(),sig:'sale',sol:500000000n,at:t},pol)
receipt(s,s.jobs[0].id,{sig:'buy',sol:99000000n,units:750000000n})
record(s,{kind:'buy',wallet:buyer,account:pk(),sig:'entry',units:1500000000n,sol:120000000n,at:t},pol)
const active=view(s,'execute',false)
tick(s,t+61000);receipt(s,s.jobs[0].id,{sig:'paid',units:s.jobs[0].units,at:t+62000})
const paid=s.payouts.map(({units,...x})=>({...x,amount:Number(units)/1e6,time:t}))
console.log(JSON.stringify({mint,buyer,active,finished:view(s,'execute',false),user:wallet(s,buyer),paid}))
"""],cwd=base))
with sync_playwright() as pw:
 browser=pw.chromium.launch(channel='chrome',headless=True)
 for width in [1440,390]:
  ctx=browser.new_context(viewport={'width':width,'height':850},service_workers='block')
  page=ctx.new_page()
  page.set_default_timeout(12000)
  errors=[]
  page.on('pageerror',lambda e:errors.append(str(e)[:120]))
  mode='waiting'
  def handler(route):
   url=urlsplit(route.request.url)
   path=url.path
   mint=fixtures['mint']
   if url.netloc=='local.test':
    f=docs/path.removeprefix('/snowball/')
    if f.is_dir():f=f/'index.html'
    if f.is_file() and f.resolve().is_relative_to(docs):return route.fulfill(path=f)
    return route.fulfill(status=404)
   if url.netloc=='raw.githubusercontent.com':
    data={'ca':None,'api':None} if mode=='waiting' else {'ca':mint,'api':'https://api.test'}
   elif url.netloc=='api.test':
    if mode=='outage':return route.abort()
    if path=='/api/state.json':data=dict(fixtures['active' if mode=='active' else 'finished'],updatedAt=int(time.time()*1000))
    elif path=='/api/paid.json':data={'mint':mint,'rows':fixtures['paid'],'offline':False}
    elif path=='/api/wallet/'+fixtures['buyer']+'.json':data=dict(fixtures['user'],mint=mint,offline=False)
    else: return route.fulfill(status=404)
   else:return route.abort()
   route.fulfill(json=data,headers={'Access-Control-Allow-Origin':'*'})
  ctx.route('**/*',handler)
  page.goto('https://local.test/snowball/')
  page.wait_for_timeout(500)
  assert 'CA TBA' in page.locator('body').inner_text()
  mode='active'
  start=time.monotonic()
  page.wait_for_selector('a[href="https://pump.fun/coin/'+fixtures['mint']+'"]',state='attached')
  print(width,'CA hot update seconds',round(time.monotonic()-start,2),flush=True)
  page.wait_for_selector('a[href="https://solscan.io/tx/sale"]',state='attached')
  print('round',page.locator('.sc-counter-head').inner_text()[:100],errors,flush=True)
  assert page.evaluate('document.documentElement.scrollWidth<=innerWidth+1')
  mode='outage'
  page.wait_for_function("window.Snowball.note==='Reward data unavailable'")
  mode='finished'
  page.wait_for_selector('a[href="https://solscan.io/tx/paid"]',state='attached')
  page.locator('.sc-look input').fill(fixtures['buyer'])
  page.locator('.sc-look button').first.click()
  page.wait_for_function("document.querySelector('.sc-look').innerText.includes('300')")
  page.goto('https://local.test/snowball/paid/')
  page.wait_for_selector('a[href="https://solscan.io/tx/paid"]',state='attached')
  assert page.evaluate('document.documentElement.scrollWidth<=innerWidth+1')
  assert not errors,errors
  print(width,'PASS open, offline, reconnect, wallet lookup, history',flush=True)
  ctx.close()
 browser.close()
