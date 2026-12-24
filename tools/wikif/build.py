#!/usr/bin/env python3
"""out/*.txt -> wikif.jsonl. Format : « # n | titre ja | titre fr », puis pour chaque version une ligne « 5 »…« 1 » suivie de ses paragraphes."""
import re,glob,json,sys,os
sys.path.insert(0,'/home/claude/vaibu/tools')
R=dict(l.split() for l in open('/home/claude/simple/ruby.txt') if l.strip())
WC=json.load(open('/home/claude/vaibu/tools/wikicats.json'))['items']
OV=dict(l.rstrip('\n').split('\t') for l in open('/home/claude/simple/cats.txt') if l.strip())
KEY=sorted(R,key=len,reverse=True); RX=re.compile('|'.join(map(re.escape,KEY)))
links={}
for l in open('/home/claude/wiki/wiki-full.jsonl'):
    a=json.loads(l); links[a['title']]=a['links']
# texte complet de l'article, tel qu'il est déjà dans le corpus (clean_text.mjs)
LI={x[2]:x for x in json.load(open('/home/claude/vaibu/data/real/lite.json'))['items'] if x[1]=='wikipedia'}; SH={}
def orig(t):
    x=LI[t]; s=SH.setdefault(x[4],json.load(open('/home/claude/vaibu/data/real/'+x[4])) if x[4] not in SH else None)
    T='\n'.join(s[x[0]+(f'~{i}' if i else '')] for i in range(x[12]))
    T=re.sub(r'^プロジェクト[ \xa0]\S+ |この項目には、一部のコンピュータや[^。]*。|（(?:英語|中国語|韓国語|フランス語|ドイツ語|スペイン語|イタリア語|ロシア語)版）','',T)
    P=[''.join(q for q in re.split(r'(?<=。)',l) if not re.search(r'ISBN|ISSN|doi:|JIS X 0',q)) for l in T.split('\n')]
    P=[l for l in P if l.strip()]
    while P and not re.search(r'[。」）]$',P[-1]): P.pop()
    return '\n'.join(P)
A=[];cur=None;lv=None
for f in sorted(glob.glob('/home/claude/simple/out/a*.txt')):
    for l in open(f):
        l=l.rstrip('\n')
        if l.startswith('# '): n,t,fr=[x.strip() for x in l[2:].split('|')]; cur=dict(n=int(n),t=t,fr=fr,v={}); A.append(cur)
        elif re.fullmatch('[1-5]',l): lv=int(l); cur['v'][lv]=[]
        elif l.strip(): cur['v'][lv].append(l.strip())
assert len({a['n'] for a in A})==len(A) and len({a['t'] for a in A})==len(A),'doublon'
with open('/home/claude/simple/wikif.jsonl','w') as o:
    for a in A:
        assert set(a['v'])>={2,3,4,5},a['t']
        for k in (5,4,3,2):
            t=RX.sub(lambda m:f'｜{m[0]}《{R[m[0]]}》','\n'.join(a['v'][k]))
            o.write(json.dumps(dict(id=f"wf{a['n']}-{k}",title=a['t'],fr=a['fr'],main=f'N{k}',wc=OV.get(a['t']) or WC.get(a['t']) or 'm',links=links.get(a['t'],0),url='https://ja.wikipedia.org/wiki/'+a['t'],text=t),ensure_ascii=False)+'\n')
        # dernier niveau : le vrai article, mot pour mot (seuls la bibliographie et les renvois techniques sont retirés)
        o.write(json.dumps(dict(id=f"wf{a['n']}-1",title=a['t'],fr=a['fr'],main='Original',wc=OV.get(a['t']) or WC.get(a['t']) or 'm',links=links.get(a['t'],0),url='https://ja.wikipedia.org/wiki/'+a['t'],text=orig(a['t'])),ensure_ascii=False)+'\n')
print(len(A),'articles',5*len(A),'textes', {a['t']:OV.get(a['t']) or WC.get(a['t']) for a in A})
