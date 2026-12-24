import sys,re,wiki
for t in sys.argv[1:]:
    n=0;print('@@',t)
    for l in wiki.convert(wiki.load(t)['wt']):
        if l.startswith('〔img:'): n+=1;l=f'!{n} '+re.sub(r'^〔img:[^〕]+〕','',l)
        print(re.sub(r'^## ','+ ',re.sub(r'^### ','++ ',l)))
