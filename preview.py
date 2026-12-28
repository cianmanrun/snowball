"""Read-only local archive. Requires Python 3.10+ and no third-party dependencies."""
from pathlib import Path
from http.server import BaseHTTPRequestHandler,ThreadingHTTPServer
from urllib.parse import urlsplit,parse_qs
import json,hashlib,re,sys,webbrowser,threading
base=Path(__file__).resolve().parent
cfg=json.loads((base/'project.json').read_bytes())
items=json.loads((base/'manifest.json').read_bytes())
origin=cfg['origin']
site=(base/'site').resolve()
aliases={k.split('?')[0]:k for k in items}
def file(item):
    p=(site/item['path']).resolve()
    if not p.is_relative_to(site):raise ValueError('Unsafe path')
    return p
def get(k):return file(items[k]).read_bytes()
def read(k):return json.loads(get(k))
def safe(k,default=''):
    return k if re.fullmatch(r'[A-Za-z0-9]+',k) else default
def verify():
    for k,v in items.items():
        if hashlib.sha256(get(k)).hexdigest()!=v['sha256']:raise ValueError(k)
    print('Verified',len(items),'public responses.')
if '--verify' in sys.argv:verify();sys.exit(0)
fonts={v['source']:k for k,v in items.items() if k.endswith('.woff2')}
logos={v['source']:k for k,v in items.items() if k.startswith('/_vendor/icons/')}
rank={}
for group in ('board','claims'):
    page='/api/'+group+'?page='
    if page+'1' in items:
        unique={}
        for i in range(1,1+read(page+'1')['pages']):
            for row in read(page+str(i))['list']:
                unique.setdefault(row[1 if group=='board' else 3],row)
        if group=='board':
            for key in items:
                if key.startswith('/_roster/'):
                    for row in read(key)['list']:unique.setdefault(row[1],row)
            # Ranking changes between page reads. Rebuild one local order by points.
            rank[group]=[[i,*x[1:]] for i,x in enumerate(sorted(unique.values(),key=lambda x:(-int(x[2]),x[0])),1)]
        else:rank[group]=list(unique.values())
def adapt(k,body):
    if k in ('/_vendor/fonts.css','/_vendor/jupiter-fonts.css'):
        for url,path in fonts.items():body=body.replace(url,path)
    if k=='/app.js':
        body=body.replace('https://plugin.jup.ag/plugin-v1.js','/_vendor/plugin-v1.js')
        body=body.replace('async function restore() {','async function restore() { return;')
    if k.startswith('/_vendor/plugin') and k.endswith('.js'):
        body=body.replace('https://plugin.jup.ag','/_vendor').replace('https://fonts.googleapis.com/css2?family=Inter:wght@100;200;300;400;500;600;700;800;900&family=Poppins&display=swap','/_vendor/jupiter-fonts.css')
        body=body.replace('https://jup.ag/svg/jupiter-logo.svg','/_vendor/jupiter-logo.svg')
        body=body.replace('https://api.jup.ag/_datapi','/_vendor/datapi').replace('https://wsrv.nl/?','/_vendor/image?')
    if items[k]['type'].startswith('text/html'):
        body=re.sub(r'<script\b[^>]*static\.cloudflareinsights\.com[^>]*>.*?</script>','',body,flags=re.S)
        body=re.sub(r'<link\b[^>]*href="https://fonts\.googleapis\.com/css[^>]+>','<link rel="stylesheet" href="/_vendor/fonts.css">',body)
        body=re.sub(r'<link\b[^>]*href="https://fonts\.(?:gstatic|googleapis)\.com"[^>]*>','',body)
        body=body.replace('if (navigator.gpu) try', 'if (false) try').replace('state = await ask(\'/api/state\');', 'state = await ask(\'/api/state\'); if(at === "market" && !stall) void stalls();')
        body=body.replace('async function join(w, silent = false) {',"async function join(w, silent = false) { throw Error('Wallet signing is unavailable in this local archive.');")
        if 'scoopsol' not in origin:
            body=body.replace('</head>','<script src="/__local.js"></script></head>',1)
        else:body=body.replace('<head>', '<head><script src="/__local.js"></script>',1)
    return body
notice=b"""(function(){
const msg='Local archive / Read only. No wallet, mining or transaction is active.';
function inform(){
 const toast=document.createElement('div');
 toast.setAttribute('role','status');toast.textContent=msg;
 toast.style.cssText='position:fixed;bottom:20px;left:50%;transform:translateX(-50%);z-index:2147483647;max-width:90%;padding:12px 18px;border-radius:9px;background:#21232a;color:white;font:14px/1.5 Arial;pointer-events:none';
 (document.querySelector('dialog[open]')||document.body).append(toast);setTimeout(()=>toast.remove(),3500);
}
document.addEventListener('click',e=>{
 const el=e.target.closest('[data-w],[data-demo],#startStop,#bench,#jup button,#jup [role="button"]');
 if(el){e.preventDefault();e.stopImmediatePropagation();inform();return}
 const a=e.target.closest('a[href]');
 if(a && a.href.startsWith('https://'+location.hostname+'/'))return;
 if(a && a.hostname==='rushpad.io' && a.pathname==='/'){e.preventDefault();location.assign('/')}
},true);
document.addEventListener('DOMContentLoaded',()=>{
 const tag=document.createElement('span');
 tag.textContent='Local archive  /  Read only';
 tag.style.cssText='position:fixed;right:6px;bottom:4px;pointer-events:none;z-index:99999;opacity:.82;background:#202128;color:#fff;font:11px/1.45 Arial,sans-serif;padding:2px 7px;border-radius:4px';
 if(location.port && document.querySelector('#startStop') && innerWidth<760)tag.style.bottom='68px';
 document.body.append(tag);
});
})();"""
def lookup(raw):
    u=urlsplit(raw);path=u.path.rstrip('/') or '/'
    q={k:v[0] for k,v in parse_qs(u.query).items() if v}
    if path=='/__local.js':return notice,'text/javascript'
    if path=='/__archive':return json.dumps(cfg).encode(),'application/json'
    if path.startswith('/api/') and path[5:] in rank:
        group=path[5:]
        page=int(q.get('page','1')[:6]) if q.get('page','1').isdigit() else 1
        rows=rank[group]
        find=q.get('find','').strip().lower()
        if find:
            rows=[r for r in rows if str(r[1]).lower().startswith(find) or str(r[1]).lower().endswith(find)]
            pages=max(1,(len(rows)+9)//10);page=max(1,min(page,pages))
            response={'all':len(rank[group]),'page':page,'list':rows[(page-1)*10:page*10],'found':len(rows),'pages':pages,'me':None}
            return json.dumps(response).encode(),'application/json'
        pages=max(1,(len(rows)+9)//10);page=max(1,min(page,pages))
        response={'all':len(rows),'page':page,'list':rows[(page-1)*10:page*10],'found':len(rows),'pages':pages,'me':None}
        return json.dumps(response).encode(),'application/json'
    if path=='/api/proofs':path='/api/proofs?after=0'
    if path.startswith('/plugin-') or path=='/scoped-preflight-v4.css':path='/_vendor'+path
    if path=='/_vendor/datapi/v1/assets/search':path='/_vendor/data/search-'+safe(q.get('query',''))+'.json'
    if path=='/_vendor/datapi/v1/shield':path='/_vendor/data/shield-'+safe(q.get('mints',''))+'.json'
    if path=='/_vendor/image':path=logos.get(q.get('url'), '/_vendor/jupiter-logo.svg')
    if path.endswith('/index.html'):path=path[:-11] or '/'
    key=raw if raw in items else (path if path in items else aliases.get(path))
    if not key:return None,None
    ct=items[key]['type']
    data=get(key)
    if key.endswith(('.mjs','.js')):ct='text/javascript; charset=utf-8'
    elif key.endswith('.wasm'):ct='application/wasm'
    elif key.endswith('.woff2'):ct='font/woff2'
    if ct.startswith('text/html') or key.endswith(('.js','.css')):
        data=adapt(key,data.decode('utf-8')).encode('utf-8')
    return data,ct
class Handler(BaseHTTPRequestHandler):
    def log_message(self,*args):pass
    def output(self,code,data,ct):
        self.send_response(code)
        self.send_header('Content-Type',ct)
        self.send_header('Content-Length',str(len(data)))
        self.send_header('X-Content-Type-Options','nosniff')
        self.send_header('Cache-Control','no-store')
        self.send_header('Referrer-Policy','no-referrer')
        self.send_header('Content-Security-Policy',"default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; font-src 'self' data:; img-src 'self' blob: data:; connect-src 'self'; object-src 'none'; base-uri 'self'; form-action 'none'; worker-src 'none'; frame-ancestors 'self'")
        self.end_headers()
        if self.command!='HEAD':
            try:self.wfile.write(data)
            except (ConnectionError,OSError):pass
    def do_GET(self):
        if self.headers.get('Host','').split(':')[0] not in ('127.0.0.1','localhost'):
            return self.output(403,b'Forbidden','text/plain')
        try:data,ct=lookup(self.path)
        except Exception:data,ct=None,None
        if data is None:return self.output(404,b'{"error":"No matching public record in this snapshot."}','application/json')
        self.output(200,data,ct)
    do_HEAD=do_GET
    def do_POST(self):self.output(403,b'{"error":"Read-only local archive."}','application/json')
if __name__=='__main__':
    port=cfg['port']
    try:srv=ThreadingHTTPServer(('127.0.0.1',port),Handler)
    except OSError:
        from urllib.request import urlopen
        try:
            if json.load(urlopen('http://127.0.0.1:%d/__archive'%port,timeout=2))==cfg:
                if '--quiet' not in sys.argv:webbrowser.open('http://127.0.0.1:%d/'%port)
                sys.exit(0)
        except Exception:pass
        srv=ThreadingHTTPServer(('127.0.0.1',0),Handler)
    address='http://127.0.0.1:%d/'%srv.server_port
    print(cfg['name'],address,'(local, read only)',flush=True)
    if '--quiet' not in sys.argv:threading.Timer(.5,webbrowser.open,args=(address,)).start()
    try:srv.serve_forever()
    except KeyboardInterrupt:pass
    finally:srv.server_close()
