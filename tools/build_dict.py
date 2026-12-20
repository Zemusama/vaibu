import sqlite3, json, csv, re, collections, sys
c=sqlite3.connect('/home/claude/data/jamdict.db')
def posshort(p):
    p=p.lower()
    if p.startswith('godan') or p.startswith('ichidan') or 'kuru verb' in p or p.startswith('irregular'): return 'v'
    if 'suru verb' in p: return 'vs'
    if 'transitive' in p: return None
    if p.startswith('adjective (keiyoushi)'): return 'adj-i'
    if 'keiyodoshi' in p: return 'adj-na'
    if p.startswith('adverb'): return 'adv'
    if p.startswith('noun or participle which takes'): return 'n-suru'
    if p.startswith("nouns which may take"): return 'n-no'
    if p.startswith('noun'): return 'n'
    if p=='particle': return 'prt'
    if p.startswith('expressions'): return 'exp'
    if p in('suffix','counter','prefix','pronoun','conjunction','copula','numeric'): return {'suffix':'suf','counter':'ctr','prefix':'pref','pronoun':'pn','conjunction':'conj','copula':'cop','numeric':'num'}[p]
    if p.startswith('interjection'): return 'int'
    if p.startswith('auxiliary'): return 'aux'
    if p.startswith('pre-noun'): return 'adj-pn'
    return None
def prank(tags):
    r=60000
    for t in tags:
        if t.startswith('nf'): r=min(r,(int(t[2:])-1)*500+250)
        elif t in('ichi1','news1','spec1','gai1'): r=min(r,16000)
        elif t in('spec2','news2','ichi2'): r=min(r,26000)
    return r
kanji=collections.defaultdict(list); kana=collections.defaultdict(list); pri=collections.defaultdict(set)
for kid,idseq,text in c.execute("select ID,idseq,text from Kanji"): kanji[idseq].append((kid,text))
kjp=collections.defaultdict(set)
for kid,t in c.execute("select kid,text from KJP"): kjp[kid].add(t)
knp=collections.defaultdict(set)
for kid,t in c.execute("select kid,text from KNP"): knp[kid].add(t)
for kid,idseq,text,nok in c.execute("select ID,idseq,text,nokanji from Kana"): kana[idseq].append((kid,text))
senses=collections.defaultdict(list)
sp=collections.defaultdict(list)
for sid,t in c.execute("select sid,text from pos"): sp[sid].append(t)
sm=collections.defaultdict(list)
for sid,t in c.execute("select sid,text from misc"): sm[sid].append(t)
sg=collections.defaultdict(list)
for sid,t in c.execute("select sid,text from SenseGloss where lang='eng'"): sg[sid].append(t)
for sid,idseq in c.execute("select ID,idseq from Sense order by ID"): senses[idseq].append(sid)
# JLPT
jl={}
for lvl in [5,4,3,2,1]:
    for row in csv.DictReader(open(f'/home/claude/data/n{lvl}.csv',encoding='utf-8')):
        exps=[e.strip() for e in re.split('[;；、,]',row['expression']) if e.strip()]
        rds=[e.strip() for e in re.split('[;；、,]',row['reading']) if e.strip()]
        for e in exps:
            e=e.replace('～','').replace('〜','')
            for r in rds or [e]:
                r=r.replace('～','').replace('〜','')
                jl.setdefault((e,r),lvl)
            jl.setdefault((e,None),lvl)
out=[]; used_j=set(); kbest={}
cap={5:400,4:1200,3:2600,2:5000,1:9000}
for (idseq,) in c.execute("select idseq from Entry"):
    ks=kanji.get(idseq,[]); ns=kana.get(idseq,[])
    tags=set()
    for kid,_ in ks: tags|=kjp.get(kid,set())
    for kid,_ in ns: tags|=knp.get(kid,set())
    kf=[t for _,t in ks]; nf=[t for _,t in ns]
    lvl=None
    for k in (kf or nf):
        for r in nf:
            if (k,r) in jl: lvl=max(lvl or 0,jl[(k,r)])
    ukf=any('usually written using kana' in m for sid in senses[idseq] for m in sm.get(sid,[]))
    kanaonly=None
    if (not kf or ukf):
        for r in nf:
            if (r,r) in jl: kanaonly=(r,jl[(r,r)])
    if not tags and lvl is None: continue
    rank=prank(tags)
    if kanaonly:
        best=kbest.get(kanaonly[0])
        if best is None or rank<best[0]: kbest[kanaonly[0]]=(rank,idseq,kanaonly[1])
    if lvl: rank=min(rank,cap[lvl])
    ss=[]
    for sid in senses[idseq][:4]:
        g=sg.get(sid)
        if not g: continue
        ps=[x for x in (posshort(p) for p in sp.get(sid,[])) if x]
        ps=list(dict.fromkeys(ps))
        ss.append([','.join(ps), '; '.join(g[:4])])
    if not ss: continue
    uk=any('usually written using kana' in m for sid in senses[idseq] for m in sm.get(sid,[]))
    e=[idseq, kf[:4], nf[:4], ss, rank]
    if lvl or uk: e.append(lvl or 0)
    if uk: e.append(1)
    out.append(e)
win={v[1]:v[2] for v in kbest.values()}
for e in out:
    if e[0] in win:
        l=win[e[0]]
        while len(e)<6: e.append(0)
        e[5]=max(e[5] or 0,l); e[4]=min(e[4],cap[e[5]])
out.sort(key=lambda e:e[4])
print(len(out), file=sys.stderr)
json.dump(out, open('/home/claude/vaibu/data/dict.json','w',encoding='utf-8'), ensure_ascii=False, separators=(',',':'))
json.dump(out, open('/home/claude/vaibu/tools/dict-base.json','w',encoding='utf-8'), ensure_ascii=False, separators=(',',':'))
# kanji
kj=[]
for cid,lit,sc,grade,freq,jlpt in c.execute("select ID,literal,stroke_count,grade,freq,jlpt from character"):
    if not grade and not freq: continue
    gids=[g for (g,) in c.execute("select ID from rm_group where cid=?",(cid,))]
    on=[];kun=[];fr=[];en=[]
    for g in gids:
        for t,v in c.execute("select r_type,value from reading where gid=?",(g,)):
            if t=='ja_on': on.append(v)
            elif t=='ja_kun': kun.append(v)
        for v,l in c.execute("select value,m_lang from meaning where gid=?",(g,)):
            if l=='fr': fr.append(v)
            elif l=='': en.append(v)
    kj.append([lit, int(grade) if grade else 0, int(freq) if freq else 0, int(jlpt) if jlpt else 0, sc, on[:4], kun[:5], (fr or en)[:4]])
json.dump(kj, open('/home/claude/vaibu/data/kanji.json','w',encoding='utf-8'), ensure_ascii=False, separators=(',',':'))
print(len(kj), file=sys.stderr)
