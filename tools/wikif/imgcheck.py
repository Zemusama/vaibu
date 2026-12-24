"""Vérifie que les images des articles existent sur Commons (404 = fichier propre à ja.wikipedia, souvent non libre : exclu). Résultat gardé dans imgs.json."""
import json,glob,os,subprocess,time,urllib.parse,wiki
C=json.load(open('imgs.json')) if os.path.exists('imgs.json') else {}
F=[]
import re
PUB={l.split('|')[1].strip() for g in glob.glob('out/*.txt') for l in open(g) if l.startswith('# ')}
for f in [f'wt/{t}.json' for t in PUB]:
    for n,_ in wiki.images(wiki.convert(json.load(open(f))['wt'])): 
        if n not in C and n not in F: F.append(n)
print(len(F),'à vérifier')
for n in F:
    c=subprocess.run(['curl','-s','-m','20','-A','VaibuReader/1.0 (https://vaibu.zer0mune.workers.dev)','-o','/dev/null','-w','%{http_code}','-I','https://commons.wikimedia.org/wiki/Special:FilePath/'+urllib.parse.quote(n.replace(' ','_'))],capture_output=True,text=True).stdout
    if c in('404','200','301','302','307'): C[n]=c!='404'
    time.sleep(.7)
json.dump(C,open('imgs.json','w'),ensure_ascii=False,indent=0)
print('absentes de Commons :',[n for n,v in C.items() if not v],'| indéterminées :',sum(n not in C for n in F))
