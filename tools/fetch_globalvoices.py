#!/usr/bin/env python3
"""Récupère les articles de Global Voices en japonais (licence CC BY 3.0) via l'API WordPress du site.
Usage : python3 fetch_globalvoices.py gv.jsonl
Sortie : {"title", "url", "text", "main", "links": 0, "date"} par ligne (même format que select_cirrus.py).
"""
import json, re, sys, time, html, urllib.request
OUT = sys.argv[1]
API = "https://jp.globalvoices.org/wp-json/wp/v2/posts?per_page=100&page={}&_fields=id,date,link,title,content,categories"
UA = {"User-Agent": "Vaibu-corpus-builder/0.1 (lecture graduée du japonais)"}
SENT = re.compile(r"(?<=[。！？])")
HIRA = re.compile(r"[\u3041-\u309f]")

def get(url, tries=5):
    for t in range(tries):
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=60) as r:
                return json.load(r), r.headers.get("X-WP-TotalPages")
        except urllib.error.HTTPError as e:
            if e.code == 400: return None, None  # au-delà de la dernière page
            time.sleep(3 * (t + 1))
        except Exception:
            time.sleep(3 * (t + 1))
    return None, None

def clean(content):
    # tweets et autres contenus intégrés retirés ; les autres <blockquote> sont gardés (réponses d'interview, citations traduites)
    c = re.sub(r"<blockquote[^>]*class=\"[^\"]*(twitter|instagram|tiktok|facebook|embed)[\s\S]*?</blockquote>", " ", content)
    c = re.sub(r"<(figure|script|style|iframe|table)[\s\S]*?</\1>", " ", c)  # légendes, scripts
    paras = []
    for p in re.findall(r"<p[^>]*>([\s\S]*?)</p>", c):
        t = html.unescape(re.sub(r"<[^>]+>", "", p)).strip()
        t = re.sub(r"\s+", " ", t)
        if not t or t.startswith(("原文", "翻訳", "校正", "※", "Note", "[")): continue
        sents = [s.strip() for s in SENT.split(t) if s.strip()]
        sents = [s for s in sents if HIRA.search(s) and len(s) <= 220]
        if sents: paras.append("".join(sents))
    # garde-fou : une interview dont il ne resterait que les questions (lignes « ― ») est écartée
    isq = [x.startswith(("―", "—", "－")) for x in paras]
    q = sum(isq)
    orphan = sum(1 for i, v in enumerate(isq) if v and (i + 1 == len(isq) or isq[i + 1]))  # question sans réponse derrière
    if q >= 3 and orphan > q * 0.5: return ""
    return "\n".join(paras)

n = 0
with open(OUT, "w", encoding="utf-8") as fo:
    page, total = 1, None
    while True:
        data, tp = get(API.format(page))
        if total is None and tp: total = int(tp)
        if not data: break
        for p in data:
            text = clean(p["content"]["rendered"])
            if len(text) < 400: continue
            title = html.unescape(re.sub(r"<[^>]+>", "", p["title"]["rendered"])).strip()
            fo.write(json.dumps({"title": title, "url": p["link"], "text": text[:40000], "main": "Global Voices", "links": 0, "date": p["date"][:10]}, ensure_ascii=False) + "\n")
            n += 1
        print(f"  page {page}/{total} — {n} articles", file=sys.stderr)
        if total and page >= total: break
        page += 1
        time.sleep(1.0)
print(f"{n} articles Global Voices", file=sys.stderr)
