import sys,orjson
out=open(sys.argv[1],'ab');n=0
for l in sys.stdin.buffer:
    if len(l)<400: continue
    try: x=orjson.loads(l)
    except Exception: continue
    if x.get('namespace')!=0: continue
    n+=1
    T=x.get('template') or [];q=2 if 'Template:Featured article' in T or 'Template:秀逸な記事' in T else 1 if 'Template:Good article' in T or 'Template:良質な記事' in T else 0
    C=x.get('category') or []
    if any(c.startswith('秀逸な記事') for c in C): q=2
    elif any(c.startswith('良質な記事') for c in C): q=max(q,1)
    p=x.get('popularity_score') or 0;k=x.get('incoming_links') or 0
    if not(q or p>6e-6 or k>2500): continue
    out.write(orjson.dumps({'t':x['title'],'q':q,'p':p,'k':k,'wd':x.get('wikibase_item'),'v':x.get('version'),'ts':x.get('timestamp'),'cats':C,'tags':[w for w in x.get('weighted_tags') or [] if 'articletopic' in w][:8],'h':x.get('heading'),'open':x.get('opening_text'),'text':(x.get('text') or '')[:9000],'len':len(x.get('text') or '')})+b'\n')
print(sys.argv[1],n,file=sys.stderr)
