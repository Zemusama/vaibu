#!/usr/bin/env python3
"""out/*.txt -> wikif.jsonl. Format : « # n | titre ja | titre fr », puis pour chaque version une ligne « 5 »…« 1 » suivie de ses paragraphes."""
import re,glob,json,sys,os
sys.path.insert(0,'/home/claude/simple')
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
import wiki
CODE={'5':'5','4':'4','3':'3','m':'m','2':'2','1':'1'}; LAB={'5':'N5','4':'N4','3':'N3','m':'N3-N2','2':'N2'}
B={}
for f in sorted(glob.glob('/home/claude/simple/out/*.txt')):   # a* : premiers textes courts ; b* : articles complets, qui les remplacent
    for l in open(f):
        l=l.rstrip('\n')
        if l.startswith('# '):
            n,t,fr=[x.strip() for x in l[2:].split('|')]; cur=dict(n=int(n),t=t,fr=fr,v={},full='/b' in f); assert t not in B or B[t]['n']==cur['n'],t; B[t]=cur
        elif l in CODE: lv=l; cur['v'][lv]=[]
        elif l.strip(): cur['v'][lv].append(l.strip())
B={t:a for t,a in B.items() if a['full']}  # versions courtes retirées : tout ce qui est publié est complet, avec images
# Niveau dérivé : « @1 » (part de l'original) ou « @2 », puis des lignes « ancien => nouveau » (chacune doit exister ; nouveau vide = supprimer)
def source_lines(t):
    n=0;o=[]
    for l in wiki.convert(wiki.load(t)['wt']):
        if l.startswith('〔img:'): n+=1; l=f'!{n} '+re.sub(r'^〔img:[^〕]+〕','',l)
        elif l.startswith('### '): l='++ '+l[4:]
        elif l.startswith('## '): l='+ '+l[3:]
        o.append(l)
    return o
def derive(a):
    for k in ('2','m'):
        L=a['v'].get(k)
        if not L or not L[0].startswith('@'): continue
        T='\n'.join(source_lines(a['t']) if L[0]=='@1' else a['v'][L[0][1]])
        for r in L[1:]:
            x,y=[z.replace('⏎','\n') for z in (r.split(' => ',1) if ' => ' in r else (r[:-3],''))]
            if x not in T: print('   ! introuvable',a['t'],k,x[:40]); continue
            T=T.replace(x,y)
        a['v'][k]=[l for l in T.split('\n') if l.strip()]
for a in B.values(): derive(a)
A=sorted(B.values(),key=lambda a:a['n']); assert len({a['n'] for a in A})==len(A),'doublon'
IMG=json.load(open('/home/claude/simple/imgs.json'))
def mark(l,imgs,a,k):
    if l.startswith('++ '): return '### '+l[3:]
    if l.startswith('+ '): return '## '+l[2:]
    m=re.match(r'!(\d+) (.+)',l)
    if m: assert int(m[1])<=len(imgs),(a['t'],k,l); return f'〔img:{imgs[int(m[1])-1][0]}〕{m[2]}'
    return l
def original(t):
    try: return wiki.convert(wiki.load(t)['wt'])
    except FileNotFoundError: return None
# capfr.txt : titre|légende 1 en français|légende 2… (même ordre que les images de l'article)
CF={l.split('|')[0]:l.rstrip('\n').split('|')[1:] for l in open('/home/claude/simple/capfr.txt') if l.strip()}
def addfr(text,t,imgs):
    assert len(CF.get(t,[]))==len(imgs),(t,'légendes françaises',len(CF.get(t,[])),'images',len(imgs))
    fr={f:c for (f,_),c in zip(imgs,CF.get(t,[]))}
    return re.sub(r'〔img:([^〕|]+)〕',lambda m:f'〔img:{m[1]}|{fr[m[1]]}〕',text)
with open('/home/claude/simple/wikif.jsonl','w') as o:
    for a in A:
        need=set('543m2') if a['full'] else set('5432'); assert set(a['v'])-{'1'}==need,(a['t'],set(a['v']))
        L=original(a['t']); imgs=wiki.images(L) if L else []
        if a['full']:
            H=[sum(l.startswith('+') for l in a['v'][k]) for k in '543m2']; I=[sum(l.startswith('!') for l in a['v'][k]) for k in '543m2']
            print(f"{a['t']} : titres {H}, images {I}/{len(imgs)}, caractères",[sum(map(len,a['v'][k])) for k in '543m2'],'original',sum(map(len,L)))
        base=dict(title=a['t'],fr=a['fr'],wc=OV.get(a['t']) or WC.get(a['t']) or 'm',links=links.get(a['t'],0),url='https://ja.wikipedia.org/wiki/'+a['t'])
        for k in '543m2':
            if k not in a['v']: continue
            a['v'][k]=[l for l in a['v'][k] if not (l.startswith('!') and IMG.get(imgs[int(re.match(r'!(\d+)',l)[1])-1][0]) is False)]
            t=RX.sub(lambda m:f'｜{m[0]}《{R[m[0]]}》','\n'.join(l if l.startswith('〔') else l for l in [mark(l,imgs,a,k) for l in a['v'][k]]))
            t=re.sub(r'〔img:[^〕]*〕',lambda m:re.sub(r'｜([^《]*)《[^》]*》',r'\1',m[0]),t)  # pas de furigana dans les noms de fichiers
            t=addfr(t,a['t'],imgs)
            o.write(json.dumps(dict(base,id=f"wf{a['n']}-{k}",main=LAB[k],text=t),ensure_ascii=False)+'\n')
        if L: L=[l for l in L if not (l.startswith('〔img:') and IMG.get(re.match('〔img:([^〕]+)',l)[1]) is False)]
        o.write(json.dumps(dict(base,id=f"wf{a['n']}-1",main='Original',text=addfr('\n'.join(L),a['t'],imgs) if L else orig(a['t'])),ensure_ascii=False)+'\n')
print(len(A),'articles','articles complets :',sum(a['full'] for a in A))
