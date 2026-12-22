#!/usr/bin/env python3
"""Attribue un centre d'intérêt à chaque texte du corpus (lettre stockée dans data/real/lite.json par finalize-lite.mjs).
Étape 1 : règles sur la catégorie principale (Wikipédia, Aozora, banque originale). Étape 2 : pour le reste, un
classifieur linéaire appris sur les textes étiquetés par règle. Sortie : .lite/themes.json {id: lettre}."""
import json, re, glob, os, collections, random
import numpy as np
from sklearn.feature_extraction import DictVectorizer
from sklearn.feature_extraction.text import TfidfTransformer
from sklearn.linear_model import SGDClassifier
from sklearn.pipeline import make_pipeline
from sklearn.model_selection import cross_val_predict
from sklearn.metrics import classification_report

HERE = os.path.dirname(os.path.abspath(__file__))
T = dict(a="récits", b="polar/SF/fantastique", c="essais", d="manga/anime/jeux", e="cinéma/musique/arts", f="sport", g="histoire", h="sciences/tech",
         i="nature/animaux", j="voyage/lieux", k="cuisine", l="société/politique/droit", m="langue/culture/vie quotidienne", n="santé", o="mythes/religion")
IA = {"物語": "a", "会話": "a", "ミステリー": "b", "SF": "b", "エッセイ": "c", "文化": "m", "歴史": "g", "科学": "h", "自然": "i", "動物": "i", "食べ物": "k", "旅行": "j", "暮らし": "m", "仕事": "l", "社会": "l", "技術": "h", "スポーツ": "f", "言葉": "m", "芸術": "e", "健康": "n"}
AZ = {"小説": "a", "児童文学": "a", "随筆": "c", "日記・書簡": "c"}
POLAR = re.compile("江戸川乱歩|海野十三|夢野久作|小栗虫太郎|大阪圭吉|浜尾四郎|甲賀三郎|小酒井不木|国枝史郎|蘭郁二郎|久生十蘭|岡本綺堂|ドイル|ポー|ルブラン|黒岩涙香|横溝|田中貢太郎|葛山二郎|平林初之輔|牧逸馬|林不忘|野村胡堂|佐々木味津三")
RULES = [
 ("d", r"漫画|アニメ|コンピュータゲーム|ゲームソフト|用ソフト|ゲーム作品|ゲームボーイ|PlayStation|デジモン|ポケットモンスター|ポケモン|ドラえもん|ドラゴンボール|ガンダム|モビルスーツ|機動兵器|仮面ライダー|戦隊|ウルトラ|プリキュア|トランスフォーマー|ONE PIECE|麦わら|キン肉マン|北斗の拳|声優|ライトノベル|電撃文庫|コミック|カービィ|ゼルダ|ドラゴンクエスト|ファイナルファンタジー|女神転生|アトリエシリーズ|牧場物語|ロックマン|RPG|アクションゲーム|アドベンチャーゲーム|アーケードゲーム|テレビゲーム|トランプゲーム|ボードゲーム|トリックテイキング|麻雀|囲碁|将棋|ディズニーキャラ|セーラームーン|遊☆戯☆王|特撮|怪獣|ひみつ道具|たまごっち|ニンテンドー|任天堂|手塚治虫|宇宙世紀|サイヤ人|ジブリ|マーベル|DCコミックス|コンピュータゲーム用語|パズル|玩具"),
 ("b", r"推理小説|SF小説|ホームズ|ポアロ|ミス・マープル|クトゥルフ|ラヴクラフト|ホラー小説|ファンタジー小説|スティーヴン・キング|ミステリ|アシュトン・スミス|都市伝説|妖怪|超常現象|未解決事件|UFO|幽霊|怪談|エルフ|ハリー・ポッター|中つ国"),
 ("a", r"の小説|日本の小説|短編小説|長編小説|児童文学|童話|戯曲|文学作品|絵本|の詩|武侠小説|民話|歌集|寓話"),
 ("e", r"映画|テレビドラマ|連続ドラマ|昼ドラ|の楽曲|アルバム|シングル|音楽|楽器|男優|女優|俳優|歌手|バンド|ミュージシャン|作曲家|お笑い|タレント|アイドル|テレビ番組|ラジオ|オールナイトニッポン|放送|落語の演目|能の演目|歌舞伎|狂言|宝塚|ミュージカル|オペラ|バレエ|絵画|画家|彫刻|美術|写真家|ビートルズ|YouTube|ダンス|舞踊|文楽|芸能|ドラマ|モーニング娘|AKB|デザイン|サザエさん"),
 ("f", r"野球|サッカー|プロレス|格闘技|相撲|オリンピック|陸上競技|競馬|競走馬|テニス|ゴルフ|バスケットボール|バレーボール|ラグビー|球技|スポーツ|ツール・ド・フランス|水泳|スキー|スケート|武道|柔道|剣道|空手|ボクシング|F1|モータースポーツ|マラソン|卓球|体操|登山|自転車競技|選手権"),
 ("k", r"料理|食品|食べ物|菓子|飲料|飲み物|ワイン|日本酒|ビール|酒$|カクテル|調味料|香辛料|パン$|麺|寿司|果物|野菜|調理|チーズ|茶$|コーヒー|食文化|レストラン|食材|海水魚|ぶどう品種"),
 ("o", r"神話|の神$|旧約聖書|新約聖書|聖書|仏教|キリスト教|イスラ|クルアーン|神道|神社|寺院|宗教|マハーバーラタ|たとえ話|悪魔|天使|仏$|如来|菩薩|円卓の騎士|アーサー王|伝説|占い|タロット|アルカナ|信仰|妖精|禅"),
 ("g", r"歴史|古代|中世|近世|王朝|皇帝|国王|武将|戦国|幕府|江戸時代|明治|昭和時代|平安|鎌倉|室町|戦争|の戦い|事件$|革命|帝国|遺跡|考古|貴族|大名|藩|武士|城$|世紀|人物の一覧|元号|日本史|世界史|軍人|軍事|兵器|戦闘機|戦艦|武器|刀"),
 ("i", r"犬の品種|猫の品種|動物|哺乳類|鳥類|魚類|昆虫|クモ|菌類|植物|樹木|花$|恐竜|爬虫類|両生類|concern|Vulnerable|Endangered|生態|進化|海洋|気象|気候|自然災害|地震|火山|地質|鉱物|環境|生物|台風|属$|科$|目$|品種|家畜|天気"),
 ("h", r"物理|化学|数学|天文|天体|惑星|恒星|小惑星|宇宙|工学|コンピュータ|プログラ|ソフトウェア|インターネット|電気|電子|機械|技術|InfoCard|元素|化合物|統計|幾何|代数|確率|論理|科学|エネルギー|通信|自動車|鉄道車両|航空|船舶|部品|工具|器具|単位|情報|アルゴリズム|暗号|オートバイ|ロボット|ロケット|材料"),
 ("n", r"医学|病気|疾患|症候|障害|健康|薬|看護|歯科|精神医学|心理学|身体|解剖|栄養|感染症|保健|医療|リハビリ|妊娠|性$"),
 ("j", r"都道府県|市町村|の町$|の村$|の都市|の市$|の州$|各国の地理|の国$|地理|駅$|鉄道路線|空港|観光|温泉|公園|島$|山$|川$|湖$|橋|建築物|世界遺産|道路|旅行|会話集|規定でない|vCard|Routebox|Geo|東京都|大阪|京都|北海道|沖縄|県$|ヨーロッパの国|アジアの国"),
 ("l", r"法|憲|権利|犯罪|刑|政治|選挙|政党|総理|大統領|経済|経営|企業|会社|金融|銀行|税|商業|労働|職業|社会|教育|学校|大学|行政|警察|裁判|外交|国際|福祉|人口|契約|物権|会計|簿記|公民|株|保険|貿易|マーケティング|差別|人権|環境問題"),
 ("m", r"言語|方言|日本語|英語|文字|仮名|漢字|アブギダ|文法|語源|姓$|人名|ことわざ|慣用句|俗語|約物|記号|文化|年中行事|祭|服|衣|靴|髪型|化粧|住宅|家具|遊び|子供|冠婚|習慣|マナー|礼|暮らし|生活|国語|漢文|古典|文学|哲学|色$|ファッション|和服|贈"),
]
CR = [(k, re.compile(p)) for k, p in RULES]
NOISE = re.compile(r"^(パラメータ追跡|加筆依頼|正確性|翻訳直後|大ざっぱな|ECHA|放送前|独自研究|出典|外部リンク|ウィキ|曖昧さ|JIS|注釈|その他|完成した資料|日本|アジア|ヨーロッパ|北アメリカ|アフリカ|南アメリカ|オセアニア|中近東|Global Voices|やさしい日本語)")

docs, lab = [], {}
for f in sorted(glob.glob(HERE + "/.lite/profiles-*.jsonl")):
    for l in open(f):
        p = json.loads(l); m = p["main"] or ""; s = p["src"]
        t = None
        if s == "ia": t = IA.get(m, "a")
        elif s == "aozora": t = "b" if AZ.get(m) == "a" and m != "児童文学" and POLAR.search(p.get("author", "")) else AZ.get(m, "a")
        elif s == "osaka": t = "l"
        elif not NOISE.search(m) or s == "wikivoyage":
            if s == "wikivoyage": t = "j"
            else:
                for k, r in CR:
                    if r.search(m): t = k; break
        elif s == "wikinews" and m in ("スポーツ",): t = "f"
        d = dict(p["lem"][:600]); 
        docs.append((p["id"], s, p["title"], m, d)); 
        if t: lab[p["id"]] = t
print("étiquetés par règle", len(lab), "/", len(docs))
print(collections.Counter(T[v] for i, s, *_ in docs if s not in ("aozora", "ia") for v in [lab.get(i)] if v))
random.seed(0)
train = [d for d in docs if d[0] in lab and d[1] != "aozora"]
feat = lambda d: {**{k: 1 + np.log(c) for k, c in d[4].items()}, **{"T:" + g: 2.0 for g in re.findall(r"[ァ-ヶー]{2,}|[一-鿿]{2}", d[2] + " " + ("" if NOISE.search(d[3]) else d[3]))}}
X = [feat(d) for d in train]; y = [lab[d[0]] for d in train]
mk = lambda: make_pipeline(DictVectorizer(), TfidfTransformer(sublinear_tf=False), SGDClassifier(loss="modified_huber", alpha=2e-5, class_weight="balanced", random_state=0, max_iter=30))
# évaluation sans la catégorie dans les traits (cas réel des textes non étiquetés)
Xe = [{k: v for k, v in feat((d[0], d[1], d[2], "", d[4])).items()} for d in train]
pr = cross_val_predict(mk(), Xe, y, cv=4, n_jobs=2)
print(classification_report(y, pr, target_names=[T[k] for k in sorted(set(y))]))
clf = mk().fit(X + Xe, y + y)
rest = [d for d in docs if d[0] not in lab]
for d, p in zip(rest, clf.predict([feat(d) for d in rest])): lab[d[0]] = p
json.dump(lab, open(HERE + "/.lite/themes.json", "w"))
for k in T:
    ex = [d for d in rest if lab[d[0]] == k]; random.shuffle(ex)
    print(T[k], sum(v == k for v in lab.values()), "| prédits:", " / ".join(d[2][:18] for d in ex[:9]))
