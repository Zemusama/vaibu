# Crawl ciblé des pages en やさしい日本語 d'un site municipal (licence vérifiée à part).
# Ne suit que les liens dont le texte porte des furigana entre parenthèses ou « やさしい ».
import re, sys, json, time, urllib.request, urllib.parse, html as H
seeds, host, out, maxp = sys.argv[1].split(","), sys.argv[2], sys.argv[3], int(sys.argv[4])
FURI = re.compile(r'[\u4e00-\u9fff々]+[（(][\u3041-\u309f]+[)）]')
def get(u):
    try:
        with urllib.request.urlopen(urllib.request.Request(u), timeout=30) as r:
            if 'html' not in r.headers.get('content-type', ''): return None
            return r.read().decode('utf-8', 'replace')
    except Exception as e:
        print('ERR', u, e, file=sys.stderr); return None
seen, q, n = set(seeds), list(seeds), 0
with open(out, 'w') as f:
    while q and n < maxp:
        u = q.pop(0); h = get(u); n += 1; time.sleep(0.6)
        if not h: continue
        body = re.sub(r'(?s)<(script|style|nav|header|footer)[^>]*>.*?</\1>', ' ', h)
        f.write(json.dumps({"url": u, "html": body}, ensure_ascii=False) + "\n")
        for href, txt in re.findall(r'(?s)<a [^>]*href="([^"#]+)"[^>]*>(.*?)</a>', body):
            t = H.unescape(re.sub('<[^>]+>', '', txt))
            v = urllib.parse.urljoin(u, href)
            if urllib.parse.urlparse(v).netloc != host or not v.endswith('.html') or v in seen: continue
            if FURI.search(t) or 'やさしい' in t or '<ruby' in txt:
                seen.add(v); q.append(v)
        if n % 25 == 0: print(n, len(q), file=sys.stderr)
