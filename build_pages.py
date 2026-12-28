"""Build the two Snowball pages from the immutable source archive."""
from pathlib import Path
import json, hashlib, re
from snow_art import sprite_paths, client_art, icon, COLORS
from snow_copy import copy

base = Path(__file__).resolve().parent
site = base / 'site'
out = base / 'docs'
prefix = '/snowball'
manifest = json.loads((base / 'manifest.json').read_bytes())
theme = dict(zip('1F1B29 FFF4DD FFFCF1 FAE2BA A8A8AC 5E5E5C D4D5D7 EDBE7C CB8B47 DE3B50 F58A93 A92338'.split(),[COLORS[c] for c in 'Kvwcgdlbsrpm']))
theme.update(dict(A7DCC9='#BDE5FF', A7DCC8='#BDE5FF'))
theme.update({'484354':'#384C68','14704A':'#1055BF','B82338':'#C62F49',
              '8CCDB6':'#94CDFB','0F5A3B':'#143E82','EDEEEF':'#E4F7FF',
              'EBC98F':'#76B7EC','C5EBDD':'#DBF4FF','7DBFA7':'#81BEED',
              '6B6675':'#536480','575264':'#38587D'})

def tint(s,css=False):
    palette=theme.copy()
    if css:
        palette.update({'A8A8AC':'#76AADB','D4D5D7':'#D0EAFF','EDBE7C':'#D4EFFF','CB8B47':'#88C4F0'})
    return re.sub(r'#[0-9a-fA-F]{6}\b',lambda m:palette.get(m[0][1:].upper(),m[0]),s)

def replace_once(s,old,new):
    assert old in s,old
    return s.replace(old,new,1)

def frontend(js,home):
    js=client_art(js)
    # Normalize the existing templated strings before sharing the SSR text.
    start=js.index('meta:{title:')
    end=js.index('e.s(["Q"',start)
    head,content,tail=js[:start],js[start:end],js[end:]
    for k,v in [('minSellSol','0.5'),('spots','5'),('minBuySol','0.1'),('capPct','20')]:
        content=re.sub(r'\$\{[ns]\.'+k+r'\}',v,content)
    content=content.replace('$'+'{o}' if home else '$'+'{n}', '1 minute')
    content=content.replace('{TICKER}', '$SNOWBALL').replace('When someone dumps $SNOWBALL','When someone dumps $SCOOP')
    content=content.replace('go first. On $SNOWBALL','go first. On $SCOOP')
    js=copy(head+content+tail)
    js=js.replace('tokensPayouts','tokensScooped')
    js=js.replace('id:"scoops"','id:"rounds"')
    js=js.replace('Minimum buy of $'+'{e.minBuySol} SOL or more','$'+'{e.minBuySol} SOL minimum')
    js=js.replace('href:"/"','href:"/snowball/"').replace('"/paid"','"/snowball/paid/"')
    js=js.replace('===e.href?"page"', '.replace(/\\/?$/,"/")===e.href?"page"')
    for name in ('coin','state','paid'):
        js=js.replace('"/api/'+name+'"','"/snowball/api/'+name+'.json"')
    # The project has no token or payouts. Never send entered addresses to another project.
    if home:
        js=replace_once(js,'d(!0);try{let s=await fetch(','if(!o.y.ca)return u(e.none);d(!0);try{let s=await fetch(')
        js=js.replace('/api/wallet/$'+'{t}',prefix+'/api/wallet/$'+'{t}.json')
    renderer,var,addr,cls,link=('s','i','t','t','n') if home else ('t','l','o','o','s')
    jsx='(0,'+renderer+'.jsx)'
    pending='(0,'+renderer+'.jsxs)("div",{className:"sc-chip prelaunch",children:['+jsx+'("b",{children:"$SNOWBALL"}),'+jsx+'("code",{children:"CA TBA"})]})'
    js=replace_once(js,'if(!'+addr+')return null;let d=async','if(!'+addr+')return '+pending+';let d=async')
    js=replace_once(js,'x:"https://x.com/scooponsol"','x:null')
    js=replace_once(js,var+'.y.links.x&&'+jsx+'("a",',jsx+'("a",')
    js=replace_once(js,'href:'+var+'.y.links.x,target:"_blank",rel:"noopener noreferrer","aria-label":"Snowball on X"',
        'href:'+var+'.y.links.x||void 0,"aria-disabled":!'+var+'.y.links.x||void 0,"aria-label":"Snowball on X",title:"X account pending"')
    if home:
        js=replace_once(js,'children:e}):null},"Z",0,d]', 'children:e}):'+jsx+'("button",{disabled:!0,type:"button",className:t,title:"Waiting for the token launch",children:e})},"Z",0,d]')
    for endpoint in ('coin','state','paid'):
        js=js.replace('fetch("/snowball/api/'+endpoint+'.json",{cache:"no-store"})','window.Snowball.read("'+endpoint+'")')
    js=js.replace('c=l.ca?null:setTimeout(r,5e3)','c=setTimeout(r,l.ca?15000:2200)')
    js=js.replace('r=i.ca?null:setTimeout(c,5e3)','r=setTimeout(c,i.ca?15000:2200)')
    js=js.replace('if(!o.y.ca)return u(e.none);','if(!window.Snowball.active)return u(e.none);if(!window.Snowball.connected)return u("Reward history is not connected yet.");')
    js=js.replace('fetch(`/snowball/api/wallet/\u0024{t}.json`,{cache:"no-store"})','window.Snowball.read("wallet/"+t)')
    js=js.replace('No rewards yet. Snowball has not launched.', 'No rewards for this address yet.')
    js=js.replace('The list is not loading right now. It keeps trying.','Payout history is not connected. Checking again shortly.')
    js=js.replace('d?p?u.open:u.holding:u.idle','d?p?u.open:u.holding:window.Snowball.note||u.idle')
    js=js.replace('After launch, a sell of at least 0.5 SOL can open a round.', 'A sell of at least 0.5 SOL can open a funded round.')
    js=js.replace('Sending…','Awaiting confirmation').replace('coins on the way','payout pending')
    return js

def html(s):
    s=tint(copy(sprite_paths(s))).replace('/_next/',prefix+'/_next/')
    s=s.replace('href="/"','href="/snowball/"').replace('href="/paid"','href="/snowball/paid/"')
    s=s.replace('id="scoops"','id="rounds"')
    s=s.replace('/favicon.svg','/snowball/favicon.svg').replace('/logo.png','/snowball/logo.png')
    s=replace_once(s,'<a class="sc-x" href="https://x.com/scooponsol" target="_blank" rel="noopener noreferrer"',
        '<div class="sc-chip prelaunch"><b>$SNOWBALL</b><code>CA TBA</code></div><a class="sc-x" aria-disabled="true" title="X account pending"')
    s=s.replace('</dl></div></section>','</dl><button disabled="" type="button" class="sc-btn" title="Waiting for the token launch">Buy $SNOWBALL</button></div></section>')
    for asset in ("1ct550z-8g09p.css","2kos_0dg8y6xy.js","3gtdg9bb1rzau.js","favicon.svg","logo.png"):
        s=s.replace('/'+asset,'/'+asset+'?v=snowball2')
    s=s.replace('After launch, a sell of at least 0.5 SOL can open a round.', 'A sell of at least 0.5 SOL can open a funded round.')
    return s.replace('<head>','<head><script src="/snowball/snowball.js?v=2"></script>',1)

for key,row in manifest.items():
    src=site/row['path']
    data=src.read_bytes()
    if hashlib.sha256(data).hexdigest()!=row['sha256']:raise ValueError(key)
    if key.startswith(('/api/','/_previous/')) or src.name in ('logo.png','opengraph-image'): continue
    dest=out/row['path']
    if src.suffix=='.html':data=html(data.decode()).encode()
    elif src.suffix=='.js':
        js=data.decode().replace('/_next/',prefix+'/_next/')
        if 'scooponsol' in js:js=frontend(js,'2kos' in src.name)
        data=js.encode()
    elif src.suffix=='.css':
        data=(tint(data.decode(),True)+'\n'+(base/'snow.css').read_text(encoding='utf-8-sig')).encode()
    elif src.name=='favicon.svg':data=icon().encode()
    dest.parent.mkdir(parents=True,exist_ok=True)
    dest.write_bytes(data)
(out/'api').mkdir(exist_ok=True)
for key,value in {'state':{},'coin':{'ca':None,'buyUrl':None},'paid':{'rows':[],'offline':False}}.items():
    (out/'api'/f'{key}.json').write_text(json.dumps(value)+'\n',encoding='utf8')
(out/'.nojekyll').touch()
print('Built Snowball pages.')