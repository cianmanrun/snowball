"""Export the original read-only Scoop archive for project Pages."""
from pathlib import Path
import json, hashlib

base = Path(__file__).resolve().parent
site = base / 'site'
out = base / 'docs'
prefix = '/snowball'
manifest = json.loads((base / 'manifest.json').read_bytes())
for key, row in manifest.items():
    src = site / row['path']
    data = src.read_bytes()
    if hashlib.sha256(data).hexdigest() != row['sha256']:
        raise ValueError(key)
    dest = out / row['path']
    if key.startswith('/api/'):
        dest = out / (key[1:] + '.json')
    if src.name == 'opengraph-image':
        dest = out / 'opengraph-image.png'
    if src.suffix in ('.js', '.html'):
        s = data.decode('utf8').replace('/_next/', prefix + '/_next/')
        if src.suffix == '.html':
            s = s.replace('href="/"', f'href="{prefix}/"').replace('href="/paid"', f'href="{prefix}/paid/"')
            for name in ('favicon.svg','logo.png'):
                s = s.replace('/' + name, prefix + '/' + name)
            s = s.replace('https://scoopsol.fun/opengraph-image', 'https://cianmanrun.github.io' + prefix + '/opengraph-image.png')
            s = s.replace('</head>', '''<style>body::after{content:"Scoop archive \\00b7  28 Dec 2026 \\00b7  Read only";position:fixed;z-index:9999;bottom:5px;right:6px;background:#1f1b29;color:#fffcf1;border-radius:4px;padding:3px 7px;font:11px/1.4 sans-serif;pointer-events:none}</style></head>''')
        elif '"/api/coin"' in s:
            for name in ('coin','state','paid'):
                s = s.replace('"/api/' + name + '"', '"' + prefix + '/api/' + name + '.json"')
            wallet = '/api/wallet/$' + '{t}'
            s = s.replace(wallet, prefix + wallet + '.json')
            s = s.replace('href:"/"','href:"' + prefix + '/"').replace('"/paid"', '"' + prefix + '/paid/"')
            s = s.replace('===e.href?"page"', '.replace(/\\/?$/,"/")===e.href?"page"')
        data = s.encode('utf8')
    dest.parent.mkdir(parents=True,exist_ok=True)
    dest.write_bytes(data)
(out / '.nojekyll').touch()
print('Exported',len(manifest),'responses to docs/')

