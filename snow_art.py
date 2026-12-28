"""Pixel maps shared by SSR, React, inline diagrams, icons and social cards."""
import re, json
from collections import defaultdict

# The public pages use the existing sprite slots (including their transform origins).
# K outline, v powder, w highlight, c ice, g shadow, d rosy cheeks, l bright snow.
FULL = [
".................KKKKK......",
"...............KKvvvvvKK....",
"..............KvwwwwvvvcK...",
"......KKKK...KvwwwwwwvvvcK..",
"............KvwwwwwwwwvvvcK.",
"..KK..KKKK.gKwwwwwwwwwwwvcK.",
"...........KvwwwwKwwwwKwwvcK",
"....KKKKK..KvwwwwKwwwwKwwvcK",
"...........KvwwddwwwwwwddvcK",
"KK.....KKK.KvwwwwwKwwKwwvvcK",
"....K.......KvvwwwwKKwwvvcK.",
"........KK..KcvvwwwwwwvvcgK.",
"..KKKK.......KccvvvvvvccgK..",
"........KKK...KgccccccggK.l.",
".....l....ll...KKgggggKK....",
"........l..llllllKKKKKlll...",
]
IDLE = [
"............................",
"..................KKKKK.....",
"...........K....KKgggggKK...",
"...............KgggggggggK..",
"....K.........KgggggggggggK.",
"...KgK........KgggggggggggK.",
"....K........KggggKggggKgggK",
".........K...KggggKggggKgggK",
".............KggggggggggggdK",
".....K..KK...KgggggKKKKggddK",
"..............KgggggggggddK.",
"...KK....KK...KgggggggddddK.",
"......KK.......KdddddddddK..",
"...KK....KKK....KKdddddKK...",
"...........lll....KKKKKlll..",
"........llll.lllllllllll....",
]
BALL = [
"....KKKK....",
"..KKvvvvKK..",
".KvwwwwvvcK.",
".KwwwwwwwcK.",
"KvwwwwwwwvcK",
"KvwwKwwKwvcK",
"KvwwwwwwwvcK",
"KcvwwwwwvccK",
".KcvvvvcccK.",
".KccccccccK.",
"..KKccccKK..",
"....KKKK....",
]
SNOWMAN = [
".....KKKK.....",
"...KKbbbbKK...",
"..KbbbbbbbbK..",
"..KbbbbbbbbK..",
".KbbbKbbKbbbK.",
".KbbbKbbKbbbK.",
".KbbbbssbbbbK.",
"..KbbbbbbbbK..",
"...KKbbbbKK...",
"..KssssssssK..",
"..KKssssssKK..",
".KbKKKKKKssKK.",
".KbbbbKbbssbK.",
"KbbbbbbbbssbbK",
"KbbbbbKbbKKbbK",
"KbbbbbbbbbbbbK",
"KbbbbbKbbbbbbK",
".KbbbbbbbbbbK.",
"..KKbbbbbbKK..",
"....KKKKKK....",
]
for rows,w in [(FULL,28),(IDLE,28),(BALL,12),(SNOWMAN,14)]:
    for row in rows:
        assert len(row)==w, (row,len(row))
COLORS = dict(K='#152844', v='#E5F6FF', w='#FFFFFF', c='#A5D8FA',g='#F8FCFF',
              d='#86C1EB',l='#71ADE1', b='#FDFEFF',s='#EE5145',
              r='#EA455B',p='#FFA4B3',m='#B62D4D')
# Idle art uses the same indexed palette as the other sprites.


def paths(rows,x=0,y=0):
    p=defaultdict(str)
    for i,row in enumerate(rows):
        for m in re.finditer(r'(.)\1*',row):
            color=m[1]
            if color=='.':continue
            size=len(m[0])
            p[color]+=f'M{x+m.start()} {y+i}h{size}v1h-{size}z'
    return p

def sprite_paths(page):
    # Reuse identical paths in the DOM and serialized server component tree.
    pat=r'<path fill="(#[0-9A-F]{6})" d="([^"]+)"></path>'
    hits=list(re.finditer(pat,page))
    repl={}
    for i,hit in enumerate(hits):
        color, d=hit.groups()
        if color!='#1F1B29':continue
        match=re.match(r'M(\d+) (\d+)h(\d+)v1h-',d)
        if not match:continue
        x,y,w=map(int,match.groups())
        if w==14 and len(d)>490:
            sprite=paths(SNOWMAN,x,y)
            order='Kbs'
        elif w==4 and len(d)==531:
            sprite=paths(FULL,x-5,y)
            order='Kvwcgdl'
        elif d.startswith("M12 6h2v1h-2zM16 6h11"):
            sprite=paths(IDLE)
            order='Kgdl'
        elif w==4 and 270<=len(d)<=340:
            sprite=paths(BALL,x-4,y)
            order='Kvwc'
        else:continue
        assert len(sprite)==len(order)
        repl[d]=[sprite[k] for k in order]
    queue=[]
    deferred={}
    def switch(m):
        if m.start() in deferred:return deferred[m.start()]
        if m[0] in repl:
            assert not queue
            queue.extend(repl[m[0]])
        if not queue:return m[0]
        result=queue.pop(0)
        # React may stream the tail of an SVG in separate records.
        following=page[m.end():m.end()+140]
        refs=re.match(r'\\"\}\](?:,\\"\$L[0-9a-f]+\\")+',following)
        if refs:
            for ref in re.findall(r'\$L([0-9a-f]+)',refs[0]):
                if not queue:break
                line=page.index('\\n'+ref+':')
                offset=page.index('M',line)
                deferred[offset]=queue.pop(0)
        return result
    revised=re.sub(r'(?<=")M[\d vhMz-]+(?=\\?")',switch,page)
    assert not queue
    return revised

def client_art(js):
    assignment=re.search(r'e.s\(\["\$",0,(\w),"L",0,(\w),"x",0,(\w),"k",0,(\w),"S",0,(\w)\],21248\)',js)
    small,man,empty,full,gen=assignment.groups()
    a=js.index('{K:"#1F1B29"')
    z=js.index('function '+gen+'(',a)
    js=js[:a]+json.dumps(COLORS)+','+','.join(k+'='+json.dumps(v) for k,v in
        [(full,FULL),(empty,IDLE),(small,BALL),(man,SNOWMAN)])+';'+js[z:]
    return js

def icon():
    art=''.join(f'<path fill="{COLORS[c]}" d="{d}"/>' for c,d in paths(FULL).items())
    return '<svg xmlns="http://www.w3.org/2000/svg" width="128" height="128" viewBox="10 -1 18 18" shape-rendering="crispEdges">'+art+'</svg>'

