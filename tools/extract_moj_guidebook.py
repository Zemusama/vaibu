#!/usr/bin/env python3
"""« 生活・就労ガイドブック » (出入国在留管理庁, version japonaise) -> sections lisibles.
Licence : conditions d'utilisation du site de l'agence (réutilisation libre avec mention de la source et des modifications).
Usage : python3 extract_moj_guidebook.py guide.pdf moj.jsonl
"""
import re, sys, json, subprocess
pdf, out = sys.argv[1], sys.argv[2]
URL = "https://www.moj.go.jp/isa/content/930004717.pdf"
raw = subprocess.run(["pdftotext", "-raw", pdf, "-"], capture_output=True, text=True).stdout
HEAD = re.compile(r"^(\d{1,2}-\d{1,2}|\d{1,2}) ([^\s.．…]{2,30})$")
secs, title, buf = [], None, []
def flush():
    if title and buf:
        text = "".join(buf)
        text = re.sub(r"https?://\S+", "", text)
        sents = [s for s in re.split(r"(?<=[。！？])", text) if re.search(r"[\u3041-\u309f]", s) and 6 <= len(s.strip()) <= 220]
        paras = ["".join(sents[i:i + 3]).strip() for i in range(0, len(sents), 3)]
        body = "\n".join(p for p in paras if p)
        if len(body) >= 300: secs.append({"title": "生活・就労ガイドブック　" + title, "url": URL, "text": body, "main": "生活・就労ガイドブック", "links": 0})
for line in raw.split("\n"):
    l = line.strip()
    if not l or re.fullmatch(r"[\d第章]+|\d+", l) or "...." in l: continue
    m = HEAD.match(l)
    if m:
        flush(); title, buf = f"{m.group(1)} {m.group(2)}", []
        continue
    if l.startswith(("•", "・")): continue  # listes à puces : peu propices à la lecture suivie
    buf.append(l)
flush()
with open(out, "w", encoding="utf-8") as f:
    for s in secs: f.write(json.dumps(s, ensure_ascii=False) + "\n")
print(f"{len(secs)} sections", file=sys.stderr)
