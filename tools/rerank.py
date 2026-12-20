#!/usr/bin/env python3
"""Affine les rangs de fréquence du dictionnaire avec les fréquences observées dans le corpus réel.

JMdict ne donne un rang précis (bandes nf01-nf48, journaux des années 90) qu'à ~24 000 mots ; les autres
mots « courants » (ichi1/news1/spec1) avaient tous le même rang par défaut (16 000), ce qui sous-estimait
beaucoup la connaissance des apprenants. On combine donc :
  - rang nf connu  -> moyenne géométrique (rang nf, rang corpus) ;
  - rang par défaut -> rang corpus ;
puis on réapplique les plafonds JLPT. Met à jour data/dict.json et les rangs de data/real/index.json.
Usage : python3 tools/rerank.py
"""
import json, math, collections, os
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
dict_path = os.path.join(ROOT, "data/dict.json")
idx_path = os.path.join(ROOT, "data/real/index.json")
sent_path = os.path.join(ROOT, "data/real/sentences.json")
base_path = os.path.join(ROOT, "tools/dict-base.json")  # rangs JMdict d'origine (copie de build_dict.py)
D = json.load(open(base_path if os.path.exists(base_path) else dict_path, encoding="utf-8"))
I = json.load(open(idx_path, encoding="utf-8"))
L = I["lemmas"]

def decode(lz):
    out, prev, i = [], 0, 0
    while i < len(lz):
        v = lz[i]; d, c = v // 8, v % 8
        prev += d
        if c == 0: i += 1; c = lz[i]
        out.append((prev, c)); i += 1
    return out

cnt = collections.Counter()
docs = collections.Counter()
for s in I["segs"]:
    pairs = decode(s["lz"]) if "lz" in s else list(zip(s["lem"][::2], s["lem"][1::2]))
    for li, c in pairs:
        cnt[li] += c; docs[li] += 1
if os.path.exists(sent_path):
    for it in json.load(open(sent_path, encoding="utf-8"))["items"]:
        for k in range(5, len(it), 2):
            cnt[it[k]] += it[k + 1] * 3   # les phrases Tatoeba reflètent mieux la langue courante
            docs[it[k]] += 1
# fréquence robuste : on atténue les mots concentrés dans quelques textes (noms de personnages, sujets d'articles)
# passage aux clés (lemmes) + corpus léger (Wikipédia / Wikinews complets) s'il a été analysé
kc, kd = collections.Counter(), collections.Counter()
for li, c in cnt.items(): kc[L[li][0]] += c; kd[L[li][0]] += docs[li]
lite_dir = os.path.join(ROOT, "tools/.lite")
if os.path.isdir(lite_dir):
    for f in os.listdir(lite_dir):
        if f.startswith("counts-"):
            for key, (c, d) in json.load(open(os.path.join(lite_dir, f), encoding="utf-8")).items():
                kc[key] += c; kd[key] += d
score = {k: c * min(1.0, kd[k] / 8) for k, c in kc.items()}
order = sorted(score, key=lambda k: -score[k])
crank = {k: r + 1 for r, k in enumerate(order)}

CAP = {5: 400, 4: 1200, 3: 2600, 2: 5000, 1: 9000}
DEFAULTS = {16000, 26000, 60000}
def key(e):  # même règle que entryKey() côté app
    k, r = e[1], e[2]
    uk = len(e) > 6 and e[6]
    return k[0] if k and not uk else r[0]

changed = 0
for e in D:
    old = e[4]
    cr = crank.get(key(e))
    jl = e[5] if len(e) > 5 else 0
    base = old
    if jl and old == CAP.get(jl):  # plafond JLPT appliqué : on ne connaît pas le rang d'origine
        base = None
    if cr is None:
        new = old
    elif base is None:
        new = min(CAP[jl], cr)
    elif base in DEFAULTS:
        new = cr
    else:
        new = round(math.sqrt(base * cr))
    if jl: new = min(new, CAP[jl])
    new = max(1, int(new))
    if new != old: changed += 1
    e[4] = new
D.sort(key=lambda e: e[4])
best = {}
for e in D:
    best.setdefault(key(e), e[4])
for l in L:
    if l[0] in best: l[1] = best[l[0]]
    elif l[0] in crank: l[1] = max(crank[l[0]] * 2, 20000)  # hors dictionnaire : noms, formes rares
json.dump(D, open(dict_path, "w", encoding="utf-8"), ensure_ascii=False, separators=(",", ":"))
json.dump(I, open(idx_path, "w", encoding="utf-8"), ensure_ascii=False, separators=(",", ":"))
print(f"{changed} rangs modifiés sur {len(D)} entrées ; {len(crank)} lemmes classés dans le corpus")
