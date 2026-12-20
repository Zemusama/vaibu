#!/usr/bin/env python3
"""Sélectionne des articles lisibles et variés dans un dump CirrusSearch (texte brut de Wikipédia / Wikinews).

Usage : python3 select_cirrus.py DUMP.json.gz SORTIE.jsonl --n 20000 --src wikipedia
        python3 select_cirrus.py jawikinews-...json.gz news.jsonl --n 0 --src wikinews   (0 = tout garder)
Chaque ligne de sortie : {"title", "url", "text" (≈ 2 500 car., paragraphes de 3 phrases), "cats", "links", "score"}
"""
import gzip, re, sys, math, argparse, heapq, collections
import orjson

ap = argparse.ArgumentParser()
ap.add_argument("dump"); ap.add_argument("out")
ap.add_argument("--n", type=int, default=20000)
ap.add_argument("--src", default="wikipedia")
ap.add_argument("--seg", type=int, default=2500)
ap.add_argument("--cap", type=int, default=25, help="articles max par catégorie principale")
a = ap.parse_args()

HOST = {"wikipedia": "ja.wikipedia.org", "wikinews": "ja.wikinews.org", "wikibooks": "ja.wikibooks.org", "wikivoyage": "ja.wikivoyage.org", "wikiversity": "ja.wikiversity.org"}[a.src]
SENT = re.compile(r"(?<=[。！？])")
HIRA = re.compile(r"[\u3041-\u309f]")
KANJI = re.compile(r"[\u3400-\u9fff]")
KATA = re.compile(r"[\u30a0-\u30ff]")
NOISE = re.compile(r"[0-9０-９A-Za-zＡ-Ｚａ-ｚ\u0370-\u03ff\u0400-\u04ff\u0590-\u06ff]")
PORTAL = re.compile(r"(ポータル [^\s。、]+ ?)+")
BAD_TITLE = re.compile(r"一覧|年表|の登場人物|曖昧さ回避|^\d{1,4}年$|^\d+月\d+日$|^[0-9]+$|選挙区|^Category:|の歴代|リスト")
MAINT = re.compile(r"書きかけ|項目|参照方法|雑多|要出典|未改訂|外部リンク|Wikipedia|CS1|記事|ページ|テンプレート|ウィキデータ|出典|Webarchive|ISBN|存命人物|ウィキ|スタブ|画像|座標|典拠|曖昧|告知|公開中|アーカイブ|独自の取材|\d+年\d+月\d+日")

def clean_sentences(text):
    out = []
    for s in SENT.split(text):
        s = s.strip()
        if not (6 <= len(s) <= 220) or not s.endswith(("。", "！", "？")) or not HIRA.search(s):
            continue
        if s.count("（") > 3 or s.count("、") > 12:
            continue
        out.append(s)
    return out

def seg_text(sents, n):
    paras, cur, total = [], [], 0
    for s in sents:
        if total >= n: break
        cur.append(s); total += len(s)
        if len(cur) == 3: paras.append("".join(cur)); cur = []
    if cur: paras.append("".join(cur))
    return "\n".join(paras), total

def features(t):
    n = max(1, len(t))
    sents = max(1, t.count("。") + t.count("！") + t.count("？"))
    return {"kanji": len(KANJI.findall(t)) / n, "kata": len(KATA.findall(t)) / n, "noise": len(NOISE.findall(t)) / n,
            "slen": n / sents, "paren": t.count("（") / sents}

kept = []   # tas des meilleurs candidats
POOL = max(150000, a.n * 8) if a.n else 10**9
seen = 0
def lines(path):
    try:
        with gzip.open(sys.stdin.buffer if path == "-" else path, "rb") as op:
            yield from op
    except EOFError:  # dump tronqué (téléchargement partiel) : on garde ce qui a été lu
        print("  (fichier tronqué : lecture arrêtée)", file=sys.stderr)

for line in lines(a.dump):
    if line.startswith(b'{"index"'):
        continue
    seen += 1
    try:
        d = orjson.loads(line)
    except Exception:
        continue
    if str(d.get("namespace")) != "0":
        continue
    title = d.get("title", "")
    if BAD_TITLE.search(title):
        continue
    cats = d.get("category") or []
    if isinstance(cats, str):
        cats = re.findall(r"'([^']+)'", cats)
    if a.src == "wikinews" and "公開中" not in cats:
        continue
    sents = clean_sentences(PORTAL.sub("", d.get("text") or ""))
    text, total = seg_text(sents, a.seg)
    if total < (400 if a.src == "wikinews" else 1200):
        continue
    f = features(text)
    if f["noise"] > (0.06 if a.src in ("wikibooks", "wikiversity") else 0.2) or f["paren"] > 1.5:  # formules, code, tableaux de chiffres : peu propices à la lecture
        continue
    ease = -(f["kanji"] * 60 + f["slen"] * 0.12 + f["noise"] * 120 + f["paren"] * 4 + max(0, f["kata"] - 0.15) * 30)
    links = int(d.get("incoming_links") or 0)
    score = ease + 1.6 * math.log1p(min(links, 5000))
    main = next((c for c in cats if not MAINT.search(c)), "その他")
    item = (score, seen, title, text, cats[:6], links, main)
    if len(kept) < POOL: heapq.heappush(kept, item)
    elif score > kept[0][0]: heapq.heapreplace(kept, item)  # mémoire bornée : on ne garde que les meilleurs candidats
    if seen % 200000 == 0:
        print(f"  {seen} documents lus, {len(kept)} candidats", file=sys.stderr)
print(f"{seen} documents, {len(kept)} candidats", file=sys.stderr)

kept.sort(key=lambda x: -x[0])
kept = [(k[0],) + k[2:] for k in kept]
per = collections.Counter()
out = []
for k in kept:
    if a.n and len(out) >= a.n: break
    if a.n and per[k[5]] >= a.cap: continue
    per[k[5]] += 1
    out.append(k)
with open(a.out, "wb") as fo:
    for score, title, text, cats, links, main in out:
        url = f"https://{HOST}/wiki/" + title.replace(" ", "_")
        fo.write(orjson.dumps({"title": title, "url": url, "text": text, "cats": cats, "main": main, "links": links, "score": round(score, 2)}) + b"\n")
print(f"{len(out)} articles écrits dans {a.out} ({len(per)} catégories)", file=sys.stderr)
