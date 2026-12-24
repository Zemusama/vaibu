"""fetch.py titres… : récupère le wikitexte d'articles précis dans le dump multistream officiel (lecture par plage d'octets)."""
import sys,bz2,subprocess,re,os,html,json
B='https://dumps.wikimedia.org/jawiki/latest/jawiki-latest-pages-articles-multistream.xml.bz2'
W={t for t in sys.argv[1:] if not os.path.exists(f'wt/{t.replace("/","_")}.json')}
if not W: sys.exit('déjà là')
off={};last=None;nxt={}
for l in bz2.open('idx.bz2','rt'):
    o,i,t=l.rstrip('\n').split(':',2);o=int(o)
    if o!=last:
        if last is not None: nxt[last]=o
        last=o
    if t in W: off[t]=o
print('absents:',W-set(off))
for o in sorted(set(off.values())):
    x=bz2.decompress(subprocess.run(['curl','-sf','-r',f'{o}-{nxt[o]-1}',B],capture_output=True,check=True).stdout).decode()
    for pg in re.findall(r'<page>.*?</page>',x,re.S):
        t=html.unescape(re.search('<title>(.*?)</title>',pg)[1])
        if t in off:
            r=re.search(r'<redirect title="(.*?)"',pg)
            json.dump(dict(t=t,redir=r and html.unescape(r[1]),rev=re.search(r'<revision>\s*<id>(\d+)',pg)[1],ts=re.search('<timestamp>(.*?)<',pg)[1],wt=html.unescape(re.search(r'<text[^>]*>(.*?)</text>',pg,re.S)[1])),open(f'wt/{t.replace("/","_")}.json','w'),ensure_ascii=False)
