"""Wikitexte -> texte balisé pour le lecteur (titres, listes, images + légendes), sans rien réécrire."""
import re,json,sys,mwparserfromhell as M
SKIP=re.compile(r'^(脚注|注釈|出典|参考文献|関連文献|外部リンク|関連項目|参照|注|脚注・出典|出典・脚注|注釈・出典|書誌情報|関連書籍|参考資料|文献|関連書)$')
EXT=re.compile(r'\.(jpe?g|png|svg|gif|webp|tiff?)$',re.I)
OPT=re.compile(r'^(thumb|thumbnail|サムネイル|frame|frameless|フレーム|フレームなし|右|左|中央|なし|right|left|center|none|border|upright.*|\d*x?\d+ ?px|alt=.*|代替文=.*|link=.*|lang=.*|baseline|middle|top|bottom|sub|super|page=.*|class=.*|start=.*|end=.*)$',re.I)
def tmpl(t):
    n=str(t.name).strip().lower(); P=[p for p in t.params if not p.showkey]; g=lambda i:(txt(P[i].value) if len(P)>i else '')
    if n in('読み仮名','読み仮名 ruby不使用','ふりがな','ルビ','ruby','読み仮名_ruby不使用'): return g(0)+(f'（{g(1)}）' if g(1) and not n in('ruby','ルビ') else '')
    if n.startswith('lang-'): return g(0)
    if n in('lang','langwithname','unicode','lang2'): return g(-1 if n=='langwithname' else 1) if len(P)>1 else g(0)
    if n in('仮リンク','link-en','日本語版にない記事リンク','ill','ill2'): 
        lab=[p for p in t.params if str(p.name).strip() in('label','redirect')]; return txt(lab[0].value) if lab and str(lab[0].name).strip()=='label' else g(0)
    if n in('補助漢字フォント','cjk','jisx0208フォント','拡張漢字','jis2004フォント','smaller','small','big','nowrap','nobr','jis90フォント','cjkv','cjk統合漢字拡張b','行内引用','和暦','okina'): return g(0)
    if n in('quote','quotation','引用','cquote','blockquote','indent'): return '\n'+(g(0) or ''.join(txt(p.value) for p in t.params if str(p.name).strip() in('text','1')))+'\n'
    if n in('multiple image','複数画像'):
        d={str(p.name).strip():p.value for p in t.params}
        return ''.join(img(str(d[f'image{i}']),str(d.get(f'caption{i}','') or d.get('footer',''))) for i in range(1,11) if str(d.get(f'image{i}','')).strip())
    if n in('center','right','left','nts'): return g(0)
    if n in('convert','cvt'): return g(0)+g(1)
    if n in('color','font color','fontsize'): return g(1)
    if n in('columns-list','col-begin','div col','multicol','列'): return '\n'+'\n'.join(txt(p.value) for p in t.params if str(p.name).strip() in('1','2'))+'\n'
    return ''
def link(l):
    t=str(l.title).strip()
    m=re.match(r':?\s*(ファイル|画像|file|image)\s*:\s*(.+)',t,re.I)
    if m:
        if t.startswith(':'): return ''
        cap=''
        if l.text is not None:
            # découpe aux « | » de premier niveau
            parts,d,c=[],0,''
            for x in re.split(r'(\[\[|\]\]|\{\{|\}\}|\|)',str(l.text)):
                if x in('[[','{{'): d+=1
                elif x in(']]','}}'): d-=1
                if x=='|' and d==0: parts.append(c); c=''
                else: c+=x
            parts.append(c); rest=[p for p in parts if p.strip() and not OPT.match(p.strip())]
            cap=rest[-1] if rest else ''
        return img(m[2],cap)
    if re.match(r':?(category|カテゴリ|[a-z\-]{2,12}):',t,re.I) and not t.startswith(':'): return ''
    return txt(l.text) if l.text is not None else t.lstrip(':').split('#')[0] or t
def img(name,cap):
    name=name.strip().replace('_',' '); name=name[:1].upper()+name[1:]
    if not EXT.search(name): return ''
    c=re.sub(r'\s+',' ',txt(M.parse(cap))).strip()
    return f'\n〔img:{name}〕{c or "図"}\n'
def txt(code):
    o=''
    for n in (code.nodes if hasattr(code,'nodes') else M.parse(str(code)).nodes):
        k=type(n).__name__
        if k=='Text': o+=str(n)
        elif k=='Template': o+=tmpl(n)
        elif k=='Wikilink': o+=link(n)
        elif k=='ExternalLink': o+=txt(n.title) if n.title else ''
        elif k=='HTMLEntity': o+=n.normalize()
        elif k=='Heading': 
            t=re.sub(r'\s+',' ',txt(n.title)).strip(); o+=f'\n{"#"*min(n.level,3)} {t}\n'
        elif k=='Tag':
            g=str(n.tag).lower().strip()
            if g=='gallery':
                for l in str(n.contents).split('\n'):
                    a=l.split('|',1); f=re.sub(r'^\s*(ファイル|画像|file|image)\s*:\s*','',a[0],flags=re.I)
                    if f.strip(): o+=img(f,a[1] if len(a)>1 else '')
            elif g in('ref','references','table','timeline','math','score','syntaxhighlight','source','imagemap','sup'): 
                if g=='table':
                    # tableaux de données : une ligne de liste par rangée, puis les images
                    if 'wikitable' in str(n.attributes):
                        for r in n.contents.filter_tags(recursive=False,matches=lambda x:str(x.tag)=='tr') or []:
                            c=[re.sub(r'\s+|〔img:[^〕]*〕',' ',txt(x.contents)).strip() for x in r.contents.filter_tags(recursive=False) if str(x.tag) in('td','th')]
                            if any(c): o+='\n・'+'／'.join(x for x in c if x)
                        # rangée d'en-tête sans |-
                        o+='\n'
                    for w in n.contents.filter_wikilinks(): 
                        s=link(w) 
                        if '〔img:' in s: o+=s
            elif g=='br': o+=' '
            elif g in('li','dd','dt'): o+= '\x01' if n.self_closing or not n.contents else '\n・'+txt(n.contents)
            elif g=='rt' or g=='rp': pass
            elif n.contents is not None: o+=txt(n.contents)
    return o
def convert(w):
    w=re.sub(r'<!--.*?-->','',w,flags=re.S); w=re.sub(r'__[A-Z]+__','',w)
    w=re.sub(r'<ref[^>/]*/>|<ref[^>]*>.*?</ref>','',w,flags=re.S)
    T=txt(M.parse(w)); T=re.sub(r'\x01[\x01 ]*','・',T)
    out=[];skip=0
    for l in T.split('\n'):
        l=re.sub(r"'{2,}",'',l); l=re.sub(r'[ \t\u00a0]+',' ',l).strip()
        l=re.sub(r'（[、,\s]*）|\(\s*\)','',l)
        m=re.match(r'(#{2,3}) (.+)',l)
        if m:
            lv=len(m[1]); 
            if skip and lv>skip: continue
            skip=lv if SKIP.match(m[2].strip()) else 0
        if skip or not l or l in('・','図'): continue
        if not re.search(r'[\u3040-\u30ff\u4e00-\u9fff]',l): continue
        out.append(l)
    # titres sans contenu
    r=[]
    for i,l in enumerate(out):
        if l.startswith('#'):
            nx=out[i+1] if i+1<len(out) else ''
            if not nx or (nx.startswith('#') and len(nx.split(' ')[0])<=len(l.split(' ')[0])): continue
        r.append(l)
    while r and r[-1].startswith('#'): r.pop()
    return r
def images(lines): return [re.match(r'〔img:([^〕]+)〕(.*)',l).groups() for l in lines if l.startswith('〔img:')]
def load(t): return json.load(open(f'/home/claude/simple/wt/{t.replace("/","_")}.json'))
if __name__=='__main__':
    for t in sys.argv[1:]:
        L=convert(load(t)['wt']); n=0; print('@@',t,sum(map(len,L)))
        for l in L:
            if l.startswith('〔img:'): n+=1; l=f'!{n} '+re.sub(r'〔img:[^〕]+〕','',l)
            print(l)
