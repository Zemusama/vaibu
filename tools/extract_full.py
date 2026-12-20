#!/usr/bin/env python3
"""Extrait le texte complet (nettoyé) des articles déjà sélectionnés, pour pouvoir lire l'article en entier.
Usage : python3 extract_full.py DUMP.json.gz SELECTION.jsonl SORTIE.jsonl [--max 40000]
"""
import gzip, re, sys, argparse, orjson
sys.path.insert(0, __import__("os").path.dirname(__file__))
ap = argparse.ArgumentParser(); ap.add_argument("dump"); ap.add_argument("sel"); ap.add_argument("out"); ap.add_argument("--max", type=int, default=40000)
a = ap.parse_args()
SENT = re.compile(r"(?<=[。！？])")
HIRA = re.compile(r"[\u3041-\u309f]")
PORTAL = re.compile(r"(ポータル [^\s。、]+ ?)+")
def clean(text):
    out = []
    for s in SENT.split(PORTAL.sub("", text)):
        s = s.strip()
        if not (6 <= len(s) <= 220) or not s.endswith(("。", "！", "？")) or not HIRA.search(s): continue
        if s.count("（") > 3 or s.count("、") > 12: continue
        out.append(s)
    return out
want = {}
for line in open(a.sel, "rb"):
    d = orjson.loads(line); want[d["title"]] = d
done = 0
with gzip.open(a.dump, "rb") as f, open(a.out, "wb") as fo:
    for line in f:
        if line.startswith(b'{"index"'): continue
        # filtre rapide sur le titre avant d'analyser tout le document
        i = line.find(b'"title":"')
        if i < 0: continue
        m = re.match(rb'"title":"((?:[^"\\]|\\.)*)"', line[i:i + 1000])
        if not m: continue
        title = orjson.loads(b'"' + m.group(1) + b'"')
        if title not in want: continue
        d = orjson.loads(line)
        sents = clean(d.get("text") or "")
        paras, cur, total = [], [], 0
        for s in sents:
            if total >= a.max: break
            cur.append(s); total += len(s)
            if len(cur) == 3: paras.append("".join(cur)); cur = []
        if cur: paras.append("".join(cur))
        rec = dict(want.pop(title)); rec["text"] = "\n".join(paras)
        fo.write(orjson.dumps(rec) + b"\n"); done += 1
        if done % 2000 == 0: print(f"  {done} articles", file=sys.stderr)
print(f"{done} articles complets, {len(want)} introuvables", file=sys.stderr)
