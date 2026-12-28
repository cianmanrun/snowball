"""Render the site's own SVG logo and link preview using Chromium.
Run after build_pages.py with playwright installed."""
from pathlib import Path
from playwright.sync_api import sync_playwright
from snow_art import FULL, paths, COLORS
out=Path(__file__).resolve().parent/'docs'
font=next(out.rglob('210fbd*.woff2')).as_uri()
font2=next(out.rglob('e683b*.woff2')).as_uri()
css=next(out.rglob('*.css')).as_uri()
shapes=''.join(f'<path fill="{COLORS[c]}" d="{d}"/>' for c,d in paths(FULL).items())
with sync_playwright() as w:
    browser=w.chromium.launch(channel='chrome')
    page=browser.new_page(viewport={'width':1200,'height':630})
    page.route('**/*',lambda r:r.continue_() if r.request.url.endswith(('html','css','woff2')) else r.abort())
    page.goto((out/'index.html').as_uri())
    page.set_content(f'''<!doctype html><link href="{css}" rel="stylesheet"><style>
      body{{margin:0;background:#BDE5FF;color:#152844;display:flex;flex-direction:column;align-items:center;justify-content:center;height:630px;width:1200px}}
      h1{{font:400 106px/1.2 var(--f-cherryBomb);margin:6px 0 28px}}
      p{{font:500 35px/1.3 var(--f-rubik);margin:0}}
      svg path:nth-child(6){{fill:#ff9485}}
    </style><body class="A91mHW_variable ZIerUq_variable">
    <svg width="336" height="192" viewBox="0 0 28 16" shape-rendering="crispEdges">{shapes}</svg>
    <h1>Snowball</h1><p>Every dump starts a snowball.</p></body>''')
    page.evaluate('document.fonts.ready')
    page.screenshot(path=str(out/'opengraph-image.png'))
    page.set_viewport_size({'width':512,'height':512})
    page.set_content(f'<style>body{{margin:0;background:#BDE5FF}}path:nth-child(6){{fill:#ff9485}}</style><svg width="512" height="512" viewBox="10 -1 18 18" shape-rendering="crispEdges">{shapes}</svg>')
    page.screenshot(path=str(out/'logo.png'))
    browser.close()

