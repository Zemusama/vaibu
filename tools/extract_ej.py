# Pages municipales en やさしい日本語 -> jsonl {title,url,text,main,date}
# Les lectures entre parenthèses « 漢字（かんじ） » deviennent des furigana d'auteur ｜漢字《かんじ》.
import re, sys, json, html as H
src_files, out = sys.argv[1:-1], sys.argv[-1]
KAN = r'[\u4e00-\u9fff々〆ヶ]'
FURI = re.compile(rf'({KAN}+)[（(]([\u3041-\u309fー]+)[)）]')
KATA = re.compile(r'([\u30a0-\u30ffー・]+)[（(][\u3041-\u309fー・]+[)）]')
def clean(frag):
    frag = re.sub(r'(?i)<br\s*/?>|</(p|li|h[1-6]|div|tr)>', '\n', frag)
    t = H.unescape(re.sub(r'<[^>]+>', '', frag)).replace('\u3000', ' ')
    t = KATA.sub(r'\1', t)
    t = FURI.sub(lambda m: f'｜{m[1]}《{m[2]}》' if len(m[2]) <= 4 * len(m[1]) else m[1], t)  # lecture d'un groupe entier : on la retire
    lines = [re.sub(r'[ \t]+', ' ', l).strip() for l in t.split('\n')]
    return '\n'.join(l for l in lines if l and not re.fullmatch(r'[\d\-－:：()（）\s]+', l))
seen, n = set(), 0
with open(out, 'w') as f:
    for fn in src_files:
        for line in open(fn):
            d = json.loads(line); h = d['html']; u = d['url'].split('?')[0]
            if '/page/' not in u or u in seen: continue
            m = re.search(r'(?s)<h1[^>]*>(.*?)</h1>', h); i = h.find('id="mol_contents"')
            if not m or i < 0: continue
            body = h[i:]
            j = min([k for k in (body.find('class="mol_contact'), body.find('このページへの'), body.find('id="pagetop'), body.find('class="mol_attachfile')) if k > 0] or [len(body)])
            text = clean(body[:j].split('>', 1)[1]); title = clean(m[1]).replace('\n', ' ')
            plain = re.sub(r'｜(.+?)《.+?》', r'\1', text)
            nf = text.count('《')
            if len(plain) < 250 or nf < len(plain) / 60 or plain.count('。') < 4: continue  # listes de liens exclues  # pas assez de furigana : pas en やさしい日本語
            dm = re.search(r'(\d{4})年(\d{1,2})月(\d{1,2})日', h)
            seen.add(u); n += 1
            f.write(json.dumps({"title": re.sub(r'｜(.+?)《.+?》', r'\1', title).replace('やさしい日本語 ', '').strip(), "url": u, "text": text, "main": "やさしい日本語",
                                "date": f"{dm[1]}-{int(dm[2]):02d}-{int(dm[3]):02d}" if dm else None}, ensure_ascii=False) + "\n")
print(n, 'pages')
