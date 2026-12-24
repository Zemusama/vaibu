import json,sys,re
n=int(sys.argv[1]);W=set(sys.argv[2:])
for l in open('/home/claude/wiki/wiki-full.jsonl'):
    a=json.loads(l)
    if a['title'] in W:
        t=re.sub(r'（[^（）]*）|\([^()]*\)|\[[^\]]*\]','',a['text']).replace('\n','')
        s=re.split(r'(?<=。)',t); lead=''.join(s)[:int(n*.55)]; rest=''.join(s)[int(n*.55):]
        # le début puis des phrases réparties sur le reste de l'article
        r=[x for x in re.split(r'(?<=。)',rest) if 25<len(x)<110]; k=max(1,int(len(r)/(n*.45/60)))
        print('##',a['title'],'\n'+lead+'\n…'+''.join(r[::k])[:int(n*.45)])
