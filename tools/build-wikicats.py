#!/usr/bin/env python3
"""Range chaque article Wikipédia dans une rubrique lisible, d'après TOUTES ses catégories Wikipédia (pas seulement la première).
Usage : build-wikicats.py wiki-full.jsonl  ->  tools/wikicats.json {defs:[[code,groupe,libellé]], items:{titre:code}}
Chaque catégorie (hors maintenance) vote pour la première règle qui la reconnaît ; la rubrique la plus votée gagne.
À défaut, l'article va dans « Divers » du centre d'intérêt trouvé par build-themes.py."""
import json, re, os, sys, collections, random
HERE = os.path.dirname(os.path.abspath(__file__))
# (code, groupe = lettre de THEMES, libellé, motif). L'ordre compte : la première règle qui correspond l'emporte.
R = [
 ("A", "d", "Personnages de fiction", r"登場人物|登場キャラクター|登場兵器|架空の|キャラクター(?!ゲーム|ソング)|デジモン$|ウルトラ怪獣|機動兵器|ひみつ道具|ポケモンの一覧|サイヤ人|麦わら|怪人|モビルスーツ|ゆるキャラ|マスコット"),
 ("B", "e", "Films d'animation", r"アニメ映画|アニメーション映画|映画作品.*アニメ|ピクサー|長編アニメ"),
 ("C", "d", "Tokusatsu et super-héros", r"特撮|仮面ライダー|戦隊|ウルトラシリーズ|ウルトラマン|マーベル|DCコミックス|スーパーヒーロー"),
 ("D", "e", "Films : horreur, SF, fantastique", r"(ホラー|SF|ファンタジー|怪獣|超常|ゾンビ|吸血鬼|スーパーナチュラル).*映画"),
 ("E", "e", "Films : comédie et romance", r"(コメディ|恋愛|ロマン|青春|ミュージカル|バディ|LGBT).*(映画|ムービー)"),
 ("F", "e", "Films : action et thriller", r"(アクション|スリラー|サスペンス|犯罪|クライム|刑事|冒険|戦争|西部劇|ミステリ|スパイ|ギャング|アドベンチャー).*映画"),
 ("G", "e", "Films : drames et autres", r"映画"),
 ("H", "d", "Jeux vidéo : RPG et aventure", r"RPG|ロールプレイング|アドベンチャーゲーム|ノベルゲーム|美少女ゲーム|恋愛アドベンチャー|ドラゴンクエスト|ファイナルファンタジー|ゼルダ|女神転生|アトリエシリーズ"),
 ("I", "d", "Cartes, plateau et énigmes", r"トランプ|ボードゲーム|カードゲーム|トリックテイキング|テーブルトーク|リプレイ|麻雀|囲碁|将棋|チェス|テーブルゲーム|サイコロ|パズル(?!ゲーム)|双六"),
 ("J", "d", "Autres jeux vidéo", r"ゲーム|用ソフト|PlayStation|ニンテンドー|任天堂|Nintendo|Xbox|Steam|ファミ通|バーチャルコンソール|ボンバーマン|スーパーロボット大戦|妖怪ウォッチ|たまごっち|ポケットモンスター|ファミコン"),
 ("K", "d", "Anime", r"アニメ|OVA|オリジナルビデオ|プリキュア|animanga|ガンダム|宇宙世紀|宇宙戦艦ヤマト|マクロス|エヴァンゲリオン|サザエさん|クレヨンしんちゃん|ドラえもん|アンパンマン"),
 ("L", "d", "Manga", r"漫画|コミック|手塚治虫|デュエル・マスターズ|遊☆戯☆王|ドラゴンボール|ONE PIECE|NARUTO|キン肉マン|聖闘士星矢"),
 ("M", "d", "Light novels", r"ライトノベル|電撃文庫|富士見ファンタジア|角川スニーカー|MF文庫|ガガガ文庫|HJ文庫|GA文庫|ファミ通文庫|スーパーダッシュ|コバルト文庫|小説家になろう|GA ?ノベル"),
 ("N", "e", "Séries et émissions télé", r"ドラマ(?!CD)|テレビ番組|テレビ|ラジオ|時代劇|番組|YouTube|放送|オールナイト|バラエティ|ディズニー・チャンネル"),
 ("O", "b", "Romans policiers et fantastiques", r"(推理|SF|ホラー|ファンタジー|ミステリ|サスペンス|冒険|怪奇|スパイ|幻想).*(小説|作品|シリーズ)|ホームズ|ポアロ|マープル|クトゥルフ|ラヴクラフト|スティーヴン・キング|アシュトン・スミス|エルフ|中つ国|ハリー・ポッター|氷と炎|マイアール"),
 ("P", "b", "Légendes urbaines et mystères", r"都市伝説|妖怪|超常|未解決|UFO|幽霊|怪談|未確認|オカルト|陰謀論|心霊|伝説の生物|鬼$"),
 ("Q", "a", "Contes et livres pour enfants", r"童話|児童文学|絵本|民話|寓話|昔話|おとぎ"),
 ("R", "e", "Théâtre, rakugo et danse", r"戯曲|落語|歌舞伎|能の演目|狂言|文楽|浄瑠璃|舞台作品|宝塚|ミュージカル|オペラ|バレエ|演劇|ダンス|舞踊|シェイクスピア|漫才|サーカス|奇術|マジック"),
 ("S", "a", "Romans et littérature", r"小説|文学|の詩|詩集|歌集|短編集|物語|文庫|和歌|俳句|季語|随筆|日記"),
 ("T", "e", "Artistes et personnalités", r"俳優|女優|男優|声優|タレント|お笑い|アイドル|歌手|ミュージシャン|芸人|所属者|モデル$|映画監督|脚本家|作曲家|アーティスト|音楽家|画家|出身の人物|存命人物|allcinema|Ameba|作家|小説家|詩人"),
 ("U", "e", "Musique", r"アルバム|シングル|楽曲|音楽|楽器|ギター|ピアノ|歌$|バンド|作曲|演奏|記譜|調性|ボーカル|の曲|ボーカロイド|交響曲|ジャズ|ロック(?!マン)|ヒップホップ|和音|音階"),
 ("V", "e", "Art, photo et design", r"絵画|美術|彫刻|写真|デザイン|芸術|工芸|陶磁|書道|浮世絵|色$|色名|カメラ"),
 ("W", "f", "Baseball", r"野球"),
 ("X", "f", "Football et sports de balle", r"サッカー|球技|バスケットボール|バレーボール|ラグビー|テニス|卓球|ゴルフ|アメリカンフットボール|ハンドボール|ビリヤード|バドミントン|ボウリング|ホッケー"),
 ("Y", "f", "Combat, sumo et arts martiaux", r"プロレス|格闘技|相撲|武道|柔道|剣道|空手|ボクシング|武術|忍者|レスリング"),
 ("Z", "f", "Courses et autres sports", r"スポーツ|オリンピック|陸上|競馬|競走馬|ツール・ド|水泳|スキー|スケート|F1|マラソン|体操|登山|自転車競技|選手権|トレーニング|サーフィン"),
 ("0", "o", "Mythologie", r"神話|の神$|マハーバーラタ|女神|円卓|アーサー王|巨人|妖精|伝承|伝説|ラーマーヤナ|英雄"),
 ("1", "o", "Religions et croyances", r"聖書|仏教|キリスト|イスラ|クルアーン|神道|神社|寺院|宗教|悪魔|天使|仏$|如来|菩薩|たとえ話|信仰|禅|聖人|教会|教皇|ユダヤ|ヒンドゥー|占い|タロット|アルカナ|占星|呪|祭祀|葬"),
 ("2", "m", "Pensée et philosophie", r"哲学|思想|倫理|プラトン|論理|認識論|概念$|主義$|誤謬|美学"),
 ("3", "k", "Boissons et alcools", r"ワイン|日本酒|ビール|酒$|カクテル|飲料|飲み物|茶$|コーヒー|ぶどう品種|ブランデー|ウイスキー|醸造"),
 ("4", "k", "Plats et ingrédients", r"料理|食品|食べ物|菓子|調味料|香辛料|パン$|麺|うどん|そば|寿司|果物|野菜|調理|チーズ|食文化|レストラン|食材|食事|食器|ケーキ|デザート|米飯|肉$"),
 ("5", "i", "Animaux", r"動物|哺乳類|鳥類|魚類|昆虫|クモ|恐竜|爬虫類|両生類|犬|猫|家畜|concern|Vulnerable|Endangered|threatened|海水魚|ペット|貝|ウマ|馬$|霊長|ウマ科|サル目|ネコ科|イヌ科|古生物|の個体"),
 ("6", "i", "Plantes et champignons", r"植物|樹木|花$|菌類|ラン科|キノコ|森林|園芸|ハーブ|バラ|木材|農作物|農業"),
 ("7", "h", "Espace", r"天文|天体|惑星|恒星|宇宙|銀河|太陽|月$|ロケット|人工衛星|星座|太陽系"),
 ("8", "i", "Terre, météo et environnement", r"気象|気候|自然災害|地震|火山|地質|鉱物|環境|台風|海洋|天気|地形|岩石|宝石|雲$|津波|水$|季節|地球"),
 ("9", "h", "Véhicules et transports", r"自動車|オートバイ|航空|船|鉄道|車両|自転車|ブレーキ|タイヤ|交通|飛行機|バス$|道路"),
 ("!", "h", "Informatique et internet", r"コンピュータ|プログラ|ソフトウェア|インターネット|情報|アルゴリズム|暗号|データ|ウェブ|人工知能|スマートフォン|電子掲示板|ネットワーク|ネット用語|ネットスラング|マルウェア"),
 ("#", "h", "Maths, physique et chimie", r"数学|物理|化学|InfoCard|元素|化合物|統計|幾何|代数|確率|数論|単位|力学|光学|熱|電磁|量子|測定|科学|定理|法則|数$"),
 ("$", "n", "Corps, santé et psychologie", r"医学|病気|疾患|症|障害|健康|薬|看護|歯科|心理|身体|解剖|栄養|感染|保健|医療|妊娠|性行為|性関連|人体|生理|睡眠|感情|外傷|笑い|精神|性的|セックス"),
 ("%", "i", "Biologie et espèces", r"生物|生態|進化|遺伝|細胞|発生|微生物|種$|Taxonbar"),
 ("&", "h", "Outils, machines et techniques", r"工学|電気|電子|機械|技術|エネルギー|通信|部品|工具|器具|道具|ロボット|材料|照明|実験|模型|ばね|機構|建築構造|製造|金属|繊維|家電|文房具|筆記|容器|玩具"),
 ("(", "g", "Guerres, armes et armées", r"戦争|の戦い|戦闘|軍人|軍事|兵器|戦闘機|戦艦|武器|刀|剣$|軍$|陸軍|海軍|将軍|銃|弾|甲冑|城$|の武将"),
 (")", "g", "Japon historique", r"日本史|江戸|戦国|幕府|明治|平安|鎌倉|室町|武将|大名|藩|武士|奈良時代|飛鳥|昭和時代|日本の歴史|公家|天皇|元号|縄文|弥生"),
 ("*", "g", "Antiquité, rois et empires", r"歴史|古代|中世|近世|王朝|皇帝|国王|革命|帝国|遺跡|考古|貴族|世紀|世界史|ローマ|エジプト|ギリシア|君主|女王|王$|称号|生没年|王国|紀元前|孫権|曹操|王妃|三国"),
 ("+", "j", "Villes, pays et lieux", r"都道府県|市町村|の町$|の村$|都市|の市$|の州$|の国$|地理|駅$|空港|観光|温泉|公園|島$|山$|山岳|川$|河川|湖$|世界遺産|旅行|宿泊|遊園地|ディズニーランド|地域|首都"),
 (",", "j", "Bâtiments et architecture", r"建築|橋$|塔$|住宅|部屋|家屋|建物|土木|宮殿|庭園|家具"),
 (".", "m", "Langues et écriture", r"言語|方言|日本語|英語|文字|仮名|漢字|アブギダ|アブジャド|アルファベット|文法|語源|姓$|人名|ことわざ|慣用句|語句|俗語|約物|記号|音韻|音声|名前|スラング|語$|品詞|会話|挨拶"),
 ("/", "m", "Vêtements et beauté", r"服|衣類|(?<!マル)(?<!フト)ウェア|靴|髪型|化粧|和服|ズボン|ファッション|装身|帽子|下着|スカート|着物|美容|アクセサリ|香水"),
 (":", "m", "Fêtes, coutumes et loisirs", r"年中行事|祭|遊び|冠婚|習慣|マナー|礼|結婚|贈|文化|行事|記念日|儀式|風習|趣味|レクリエーション|暮らし|家庭|生活|育児"),
 (";", "l", "Droit, politique et crimes", r"法$|法律|憲|権利|犯罪|刑|政治|選挙|政党|総理|大統領|警察|裁判|外交|国際|殺人|拷問|処刑|事件|テロ|政府|差別|人権|フェミニズム|社会問題"),
 ("<", "l", "Travail, argent et école", r"経済|経営|企業|会社|金融|銀行|税|商業|労働|職業|教育|学校|大学|契約|会計|保険|貿易|マーケティング|ビジネス|貨幣|小売|社会|家族|人間関係|出版|新聞|雑誌"),
]
DIV = dict(a="Récits, divers", b="Mystère, divers", c="Essais, divers", d="Pop culture, divers", e="Arts, divers", f="Sport, divers", g="Histoire, divers", h="Sciences, divers", i="Nature, divers", j="Lieux, divers", k="Cuisine, divers", l="Société, divers", m="Vie quotidienne, divers", n="Santé, divers", o="Mythes, divers")
RX = [(c, re.compile(p)) for c, g, l, p in R]; GRP = {c: g for c, g, *_ in R}
MAINT = re.compile(r"ページ|記事|項目|ウィキ|リンク|パラメータ|CS1|出典|加筆|正確性|翻訳|独自研究|一覧$|曖昧さ|画像|Infobox|Columns|Reflist|Cite|参照方法|注釈|プロジェクト|style|ISBN|OCLC|サブスタブ|^スタブ|除去|複数の問題|リダイレクト|編集|IMDb|Instagram|Facebook|Twitter|HAudio|座標")
STUB = re.compile(r"に関するスタブ(項目|記事)?$|関連のスタブ(項目|記事)?$|スタブ(項目|記事)?$")

# indices sûrs donnés par le titre lui-même
TITLE = [("A", r"登場(人物|キャラクター|兵器|メカ)|(キャラクター|架空の人物)\)$"), ("G", r"映画\)$|^劇場版"), ("L", r"漫画\)$"), ("K", r"アニメ\)$"), ("N", r"(テレビドラマ|テレビ番組)\)$"), ("U", r"(アルバム|曲|シングル)\)$"), ("J", r"ゲーム\)$"), ("S", r"小説\)$"), (".", r"(弁|方言|(?<!物)語|語派|語族)$")]
def classify(cats, title=""):
    v, first = collections.Counter(), {}
    n = 1
    for c, r in TITLE:
        if re.search(r, title): v[c] += 2.5; first[c] = 0
    for q in cats:
        stub = STUB.search(q)
        q = STUB.sub("", q)
        if not stub and MAINT.search(q) and not re.search("Taxonbar|animanga|性関連", q): continue
        q = re.sub(r"\s.$|\s*\(.*?\)$", "", q)
        for c, r in RX:
            if r.search(q): v[c] += .4 if "Taxonbar" in q else .6 if stub else 1; first.setdefault(c, n); break
        n += 1
    # un genre précis vaut mieux que « autres » : les votes génériques vont au genre déjà reconnu
    for gen, spec in (("G", "BDEF"), ("J", "HI")):
        best = max((c for c in spec if v[c] > 0), key=lambda c: v[c], default=None)
        if best and v[gen]: v[best] += v[gen]; del v[gen]; first[best] = min(first[best], first[gen])
    return max(v, key=lambda c: (v[c], -first[c])) if v else None

if __name__ == "__main__":
    lite = json.load(open(HERE + "/../data/real/lite.json")); th = json.load(open(HERE + "/.lite/themes.json"))
    want = {x[2]: x[0] for x in lite["items"] if x[1] == "wikipedia"}
    items, adult = {}, []
    for l in open(sys.argv[1]):
        a = json.loads(l)
        if a["title"] in want: items[a["title"]] = classify(a["cats"], a["title"])
        if a["title"] in want and re.search(r"アダルト(?!・コンテンポラリー)|ポルノ|AV女優|官能小説|官能映画|性風俗|体位|BDSM|性具", " ".join(a["cats"])): adult.append(a["title"])
    for t, i in want.items():
        if not items.get(t): items[t] = th.get(i, "m")      # code = lettre minuscule du centre d'intérêt : « divers »
    n = collections.Counter(items.values())
    defs = [[c, g, l] for c, g, l, _ in R if n[c]] + [[k, k, l] for k, l in DIV.items() if n[k]]
    json.dump({"defs": defs, "items": items, "adult": sorted(adult)}, open(HERE + "/wikicats.json", "w"), ensure_ascii=False, separators=(",", ":"))
    random.seed(3); by = collections.defaultdict(list)
    for t, c in items.items(): by[c].append(t)
    for c, g, l in defs: print(c, g, l, n[c], "|", " / ".join(t[:16] for t in random.sample(by[c], min(12, n[c]))))
    print("adultes", len(adult), adult[:25])
    print("désaccord avec le centre d'intérêt", sum(GRP.get(c, c) != th.get(want[t]) for t, c in items.items()), "/", len(items))
