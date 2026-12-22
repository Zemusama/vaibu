// Corrige les lectures du découpeur : nombres et compteurs (三本 さんぼん, 一人 ひとり, 二十歳 はたち, 一九六九年)
// et homographes fréquents dont la lecture dépend du contexte (店が開く あく, 絵を描く かく, 長い間 あいだ).
// Module pur : reçoit les tokens de nlp.js, renvoie la liste corrigée (les chiffres d'un nombre sont réunis).
const D = { 〇: 0, 零: 0, 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };
const R1 = ["ぜろ", "いち", "に", "さん", "よん", "ご", "ろく", "なな", "はち", "きゅう"];
const UNIT = { 十: 10, 百: 100, 千: 1000 }, BIG = { 万: "まん", 億: "おく", 兆: "ちょう" };
const NUMCH = /^[〇零一二三四五六七八九十百千万億兆]+$/;
const LEAD = { 何: "なん", 数: "すう", 幾: "いく" };
const toAscii = s => s.replace(/[０-９]/g, c => String.fromCharCode(c.charCodeAt(0) - 0xfee0));

// Lecture d'un entier < 10 000 ; parts : [[lecture, « dernier élément »]]
function readSmall(n) {
  const out = [];
  const [m, c, d, u] = [Math.floor(n / 1000), Math.floor(n / 100) % 10, Math.floor(n / 10) % 10, n % 10];
  if (m) out.push([m === 1 ? "せん" : m === 3 ? "さんぜん" : m === 8 ? "はっせん" : R1[m] + "せん", "千"]);
  if (c) out.push([c === 1 ? "ひゃく" : c === 3 ? "さんびゃく" : c === 6 ? "ろっぴゃく" : c === 8 ? "はっぴゃく" : R1[c] + "ひゃく", "百"]);
  if (d) out.push([(d === 1 ? "" : R1[d]) + "じゅう", "十"]);
  if (u) out.push([R1[u], u]);
  return out;
}
// Valeur et lecture d'une suite de chiffres kanji ou arabes. Renvoie { r, last, v } ou null.
export function readNumber(s0) {
  const s = toAscii(s0);
  if (/^\d+$/.test(s)) {
    if (s.length > 1 && s[0] === "0") return { r: [...s].map(c => R1[+c]).join(""), last: +s.at(-1), v: NaN };
    return fromInt(+s);
  }
  if (!NUMCH.test(s)) return null;
  if (/^[〇零一二三四五六七八九]+$/.test(s)) { // notation positionnelle : 一九六九, 七五, 〇七〇
    if (s.length > 1 && (D[s[0]] === 0 || s.length > 4)) return { r: [...s].map(c => R1[D[c]]).join(""), last: D[s.at(-1)], v: NaN };
    return fromInt([...s].reduce((a, c) => a * 10 + D[c], 0));
  }
  let r = "", last = null, v = 0;
  for (const m of s.matchAll(/([〇零一二三四五六七八九十百千]*)([万億兆]?)/g)) {
    if (!m[0]) continue;
    let g = 0, cur = null, digits = "";
    let small = [];
    if (/^[〇零一二三四五六七八九]+$/.test(m[1])) g = [...m[1]].reduce((a, c) => a * 10 + D[c], 0);
    else for (const ch of m[1]) {
      if (ch in UNIT) { g += (cur ?? 1) * UNIT[ch]; cur = null; } else cur = (cur ?? 0) * 10 + D[ch];
    }
    if (cur != null) g += cur;
    if (g > 9999) return null;
    small = readSmall(g);
    if (m[1].startsWith("一千") && small.length) small[0][0] = "いっせん";
    let t = small.map(x => x[0]).join(""); last = small.length ? small.at(-1)[1] : last;
    if (m[2]) {
      if (m[2] === "兆") t = t.replace(/いち$/, "いっ").replace(/はち$/, "はっ").replace(/じゅう$/, "じゅっ");
      t += BIG[m[2]]; last = m[2];
    }
    r += t; v = v * (m[2] ? 1 : 1) + g * ({ 万: 1e4, 億: 1e8, 兆: 1e12 }[m[2]] || 1);
  }
  return { r, last, v };
}
function fromInt(n) {
  if (n === 0) return { r: "ぜろ", last: 0, v: 0 };
  let r = "", last = null, m = n;
  for (const [u, ch] of [[1e12, "兆"], [1e8, "億"], [1e4, "万"], [1, ""]]) {
    const g = Math.floor(m / u); m %= u;
    if (!g) continue;
    if (g > 9999) return null;
    const p = readSmall(g);
    r += p.map(x => x[0]).join("") + (BIG[ch] || ""); last = ch || p.at(-1)[1];
  }
  return { r, last, v: n };
}

const DAYS = { 1: "ついたち", 2: "ふつか", 3: "みっか", 4: "よっか", 5: "いつか", 6: "むいか", 7: "なのか", 8: "ようか", 9: "ここのか", 10: "とおか", 14: "じゅうよっか", 20: "はつか", 24: "にじゅうよっか" };
const NATIVE = new Set(["部屋", "晩", "口", "切れ", "組", "袋", "箱", "皿", "束", "粒", "房", "回り", "言", "息", "目", "握り", "塊", "山", "筋", "通り", "揃い"]);
const NATIVE_R = { 目: "め", 口: "くち", 言: "こと", 組: "くみ", 箱: "はこ", 袋: "ふくろ", 皿: "さら", 束: "たば", 息: "いき", 山: "やま", 晩: "ばん", 切れ: "きれ", 粒: "つぶ", 塊: "かたまり", 通り: "とおり", 部屋: "へや", 筋: "すじ", 房: "ふさ", 回り: "まわり", 握り: "にぎり", 揃い: "そろい" };
const YO = new Set(["人", "時", "年", "円", "時間", "年間", "年生", "時半", "日間", "年度", "畳", "時限"]);
const PP = new Set(["分", "分間", "泊", "発", "歩", "班", "版", "拍", "派", "品"]); // 4 (分) et 何 prennent ぷ
const VOICE3 = { 本: 1, 匹: 1, 杯: 1, 階: 1, 軒: 1, 足: 1, 票: 1, 羽: 0, 百: 1, 階建て: 1, 本目: 1, 匹目: 1, 杯目: 1, 階目: 1, 本柱: 1 };
const GEM_K = new Set([1, 6, 8, "十", "百"]), GEM_ST = new Set([1, 8, "十"]);
const HP = { は: "ぱ", ひ: "ぴ", ふ: "ぷ", へ: "ぺ", ほ: "ぽ" }, HB = { は: "ば", ひ: "び", ふ: "ぶ", へ: "べ", ほ: "ぼ", か: "が", け: "げ", そ: "ぞ" };
const unvoice = r => ({ ぼ: "ほ", ぽ: "ほ", び: "ひ", ぴ: "ひ", ば: "は", ぱ: "は", ぷ: "ふ", ぶ: "ふ" }[r[0]] || r[0]) + r.slice(1);
const gem = r => r.replace(/いち$/, "いっ").replace(/ろく$/, "ろっ").replace(/はち$/, "はっ").replace(/じゅう$/, "じゅっ").replace(/ひゃく$/, "ひゃっ").replace(/びゃく$/, "びゃっ").replace(/ぴゃく$/, "ぴゃっ");
const COUNTER_R = { 本: "ほん", 匹: "ひき", 杯: "はい", 分: "ふん", 分間: "ふんかん", 泊: "はく", 階: "かい", 軒: "けん", 人: "にん", 日: "にち", 月: "がつ", 日間: "にちかん", 羽: "わ", 歳: "さい", 頭: "とう", 冊: "さつ", 足: "そく", 歩: "ほ", 発: "はつ", 票: "ひょう", 時: "じ", 年: "ねん", 円: "えん", 行: "ぎょう", 皿: "さら", 通: "つう", 体: "たい", 着: "ちゃく", 隻: "せき", 点: "てん", 台: "だい", 枚: "まい", 個: "こ", 回: "かい", 件: "けん" };

// Accorde le nombre et son compteur. num : { r, last, v } ; lead : 何/数/幾. Renvoie [lecture du nombre, lecture du compteur] ou [lecture fusionnée].
export function joinCounter(num, c, cr0, { lead = null, prevMonth = false } = {}) {
  let cr = COUNTER_R[c] || cr0 || "", r = num.r;
  const v = lead ? NaN : num.v, last = num.last;
  if (!lead) {
    if (c === "人" && v === 1) return ["ひとり"];
    if (c === "人" && v === 2) return ["ふたり"];
    if (c === "日" || c === "日間") {
      if (v === 1) return prevMonth && c === "日" ? ["ついたち"] : [r, c === "日" ? "にち" : "にちかん"];
      if (DAYS[v]) return [DAYS[v] + (c === "日間" ? "かん" : "")];
    }
    if (c === "歳" && v === 20) return ["はたち"];
    if (NATIVE.has(c) && (v === 1 || v === 2) && c !== "目") return [v === 1 ? "ひと" : "ふた", NATIVE_R[c] || cr];
    if (last === 4 && YO.has(c)) r = r.replace(/よん$/, "よ");
    if (last === 7 && (c === "時" || c === "月" || c === "時半")) r = r.replace(/なな$/, "しち");
    if (last === 4 && c === "月") r = r.replace(/よん$/, "し");
    if (last === 9 && (c === "時" || c === "月" || c === "時半")) r = r.replace(/きゅう$/, "く");
    if (last === 9 && c === "時間") r = r.replace(/きゅう$/, "く");
  } else if (c === "日" && lead === "数") return [r, "じつ"];
  if (!cr) return [r, cr];
  if (COUNTER_R[c]) cr = COUNTER_R[c];
  const h = cr[0], three = last === 3 || last === "千" || last === "万" || (lead === "何" && last === null);
  if (/[はひふへほ]/.test(h) && c !== "羽") {
    if (GEM_K.has(last)) return [gem(r), HP[h] + cr.slice(1)];
    if (three) return [r, (VOICE3[c] ? HB[h] : PP.has(c) ? HP[h] : h) + cr.slice(1)];
    if (last === 4 && (c === "分" || c === "分間")) return [r, HP[h] + cr.slice(1)];
  } else if (/[かきくけこカキクケコ]/.test(h)) {
    if (GEM_K.has(last)) return [gem(r), cr];
    if (three && VOICE3[c]) return [r, HB[h] + cr.slice(1)];
  } else if (/[さしすせそたちつてとサシスセソタチツテト]/.test(h)) {
    if (GEM_ST.has(last)) return [gem(r), cr];
    if (three && VOICE3[c]) return [r, HB[h] + cr.slice(1)];
  } else if (/[ぱぴぷぺぽパピプペポ]/.test(h) && GEM_ST.has(last)) return [gem(r), cr];
  return [r, cr];
}

const isNum = t => t && t.pos === "名詞" && t.pd === "数" && (NUMCH.test(t.s) || /^[0-9０-９]+$/.test(t.s));
const isPt = t => t && /^[・.．]$/.test(t.s);
const hasK = s => /[\u3400-\u9fff々〇]/.test(s);
const surf = (T, i, n) => { let o = ""; for (let k = i; k < T.length && o.length < n && !T[k].nl; k++) o += T[k].s; return o; };
const before = (T, i, n) => { let o = ""; for (let k = i - 1; k >= 0 && o.length < n && !T[k].nl; k--) o = T[k].s + o; return o; };

function numbers(T) {
  const out = [];
  for (let i = 0; i < T.length; i++) {
    const t = T[i];
    // 「一月」〜「十二月」 et composés reconnus d'un bloc par le découpeur : rien à faire
    let j = i, lead = null, s = "";
    if (LEAD[t.s] && isNum(T[i + 1]) && /^[十百千万億]/.test(T[i + 1].s)) { lead = t.s; j++; }
    else if ((t.s === "何" || t.s === "数") && T[i + 1] && COUNTER_R[T[i + 1].s] && T[i + 1].pd === "接尾") { lead = t.s; j++; }
    else if (t.s === "幾" ) { out.push(t); continue; }
    while (isNum(T[j]) || (T[j]?.s === "〇" && s)) s += T[j++].s;
    if (!lead && !s) { out.push(t); continue; }
    // 千 lu par bloc (二千, 三百…) après 何 : なんぜん, なんびゃく
    let num;
    if (s) num = readNumber(s);
    else num = { r: "", last: null, v: NaN };
    if (!num) { for (let k = i; k < j; k++) out.push(T[k]); i = j - 1; continue; }
    if (lead) {
      let r = num.r;
      if (lead === "何") r = r.replace(/^ひゃく/, "びゃく").replace(/^せん/, "ぜん");
      num = { r: LEAD[lead] + r, last: s ? num.last : null, v: NaN };
    }
    let surfN = (lead || "") + s;
    // décimale : 一・五 → いってんご
    if (!lead && s && isPt(T[j]) && isNum(T[j + 1]) && !(isPt(T[j + 2]) && isNum(T[j + 3])) && !(isPt(T[i - 1]) && isNum(T[i - 2])) && /^[〇零一二三四五六七八九0-9０-９]+$/.test(T[j + 1].s)) {
      const pt = T[j].s; let k = j + 1, dec = "";
      while (isNum(T[k])) dec += T[k++].s;
      if (/^[〇零一二三四五六七八九0-9０-９]+$/.test(dec)) {
        const dg = [...toAscii(dec)].map(c => /\d/.test(c) ? +c : D[c]);
        const head = num.v === 0 ? "れい" : num.r.replace(/いち$/, "いっ").replace(/はち$/, "はっ").replace(/じゅう$/, "じゅっ");
        num = { r: head + "てん" + dg.map(x => R1[x]).join(""), last: dg.at(-1), v: NaN };
        surfN += pt + dec; j = k;
      }
    }
    const tok = { s: surfN, pos: "名詞", pd: "数", b: surfN, r: num.r, sent: t.sent, content: false, key: surfN, rank: t.rank, num: true };
    const c = T[j];
    // « 十分 » avalé par le découpeur après un nombre : 二十分
    const isC = c && !c.nl && !/^平方|^立方/.test(c.s) && c.pd !== "固有名詞" && (c.pd === "接尾" || c.pd === "副詞可能" || COUNTER_R[c.s] || NATIVE.has(c.s) || /^(センチ|キロ|トン|ページ|パーセント|ポンド|ケ所|カ国|カ月|種類|世紀|週間|か所|箇所)/.test(c.s)) && (hasK(c.s) || /^[ァ-ヶー]+$/.test(c.s)) && !isNum(c);
    if (isC && !/^分の/.test(c.s)) {
      const pm = /月$/.test(before(T, i, 3)) ;
      const res = joinCounter(num, c.s, c.r, { lead, prevMonth: pm });
      if (res.length === 1) {
        out.push({ ...tok, s: surfN + c.s, b: surfN + c.s, key: surfN + c.s, r: res[0], entries: undefined, whole: true });
        i = j; continue;
      }
      tok.r = res[0];
      out.push(tok, { ...c, r: hasK(c.s) ? res[1] : c.r });
      i = j; continue;
    }
    out.push(tok); i = j - 1;
  }
  return out;
}

// Lectures fixes, sans contexte : le découpeur choisit une lecture rare ou erronée.
const FIX = Object.fromEntries(`正しく ただしく|一言 ひとこと|黒帯 くろおび|年月 ねんげつ|雹 ひょう|倭 わ|緑色 みどりいろ|茶色 ちゃいろ|入り口 いりぐち|木の下 きのした|洗濯物 せんたくもの|目覚まし時計 めざましどけい|死海 しかい|港町 みなとまち|首里 しゅり|四つ葉 よつば|大喜び おおよろこび|脱衣所 だついじょ|花々 はなばな|神々 かみがみ|木々 きぎ|島々 しまじま|国々 くにぐに|台詞 せりふ|正倉 しょうそう|白髪 しらが|宝物 たからもの|大掃除 おおそうじ|山道 やまみち|行き先 いきさき|その間 そのあいだ|この間 このあいだ|或る ある|傍 そば|今 いま|電燈 でんとう|燈火 とうか|燈 とう|留置場 りゅうちじょう|所謂 いわゆる|丈け たけ|支那 しな|小供 こども|斯う こう|其 その|其の その|其処 そこ|迚も とても|天皇 てんのう|明智 あけち|右腕 みぎうで|左腕 ひだりうで|田舎者 いなかもの|日中 にっちゅう|琴 こと|奴 やつ|様式 ようしき|猿人 えんじん|父母 ふぼ|獣 けもの|隙 すき|祖父さん じいさん|祖母さん ばあさん|父さま とうさま|母さま かあさま|健診 けんしん|大勢 おおぜい|夜中 よなか|柵 さく|図形 ずけい|金星 きんせい|閘門 こうもん|地熱 ちねつ|この辺 このへん|もち米 もちごめ|何の なんの|何という なんという|何と なんと|何故 なぜ|一昨日 おととい|明後日 あさって|明け方 あけがた|あけ方 あけがた|夕方 ゆうがた|昨夜 さくや|昨晩 さくばん|田舎 いなか|二十歳 はたち|北魏 ほくぎ|不可触 ふかしょく|百済 くだら|正倉院 しょうそういん`.split("|").map(x => x.split(" ")));
// Mots coupés en plusieurs tokens : lecture de chaque morceau (« ~ » : ne pas afficher de furigana sur ce morceau).
const MULTI = new Map(`避難/所 ひなん/じょ|味/蕾 み/らい|米/作り こめ/づくり|踊り/手 おどり/て|担ぎ/手 かつぎ/て|取引/所 とりひき/じょ|一番/上 いちばん/うえ|日本/犬 にほん/けん|大通/公園 おおどおり/こうえん|制/振 せい/しん|鍼/灸 しん/きゅう|先々/週 せんせん/しゅう|洗濯/物 せんたく/もの|目覚まし/時計 めざまし/どけい|腕/時計 うで/どけい|鳩/時計 はと/どけい|死/海 し/かい|首/里 しゅ/り|四つ/葉 よつ/ば|大/喜び おお/よろこび|大/掃除 おお/そうじ|大/騒ぎ おお/さわぎ|大/雨 おお/あめ|大/雪 おお/ゆき|大/通り おお/どおり|大/声 おお/ごえ|大/男 おお/おとこ|脱衣/所 だつい/じょ|花/々 はな/ばな|神/々 かみ/がみ|木/々 き/ぎ|昔/々 むかし/むかし|島/々 しま/じま|国/々 くに/ぐに|正倉/院 しょうそう/いん|もち/米 もち/ごめ|健/診 けん/しん|父/さま とう/さま|母/さま かあ/さま|父/さん とう/さん|母/さん かあ/さん|祖父/さん じい/さん|祖母/さん ばあ/さん|姉/さん ねえ/さん|兄/さん にい/さん|或/る あ/る|電/燈 でん/とう|燈/火 とう/か|留置/場 りゅうち/じょう|所/謂 いわ/ゆる|丈/け た/け|支/那 し/な|小/供 こ/ども|斯/う こ/う|迚/も とて/も|田舎/者 いなか/もの|猿/人 えん/じん|北/魏 ほく/ぎ|様/式 よう/しき|百/済 くだ/ら|あけ/方 あけ/がた|明け/方 あけ/がた|閘/門 こう/もん|カツ/丼 かつ/どん|天/丼 てん/どん|牛/丼 ぎゅう/どん|親子/丼 おやこ/どん|肉/球 にく/きゅう|水/場 みず/ば|岩/壁 がん/ぺき|高/潮 たか/しお|塩/湖 えん/こ|睡眠/不足 すいみん/ぶそく|栄養/不足 えいよう/ぶそく|人手/不足 ひとで/ぶそく|運動/不足 うんどう/ぶそく|水/不足 みず/ぶそく|寝/不足 ね/ぶそく|食料/不足 しょくりょう/ぶそく|人材/不足 じんざい/ぶそく|子ども/部屋 こども/べや|子供/部屋 こども/べや|空き/部屋 あき/べや|勉強/部屋 べんきょう/べや|相撲/部屋 すもう/べや|隕/石 いん/せき|喧/嘩 けん/か|徳川/家 とくがわ/け|天皇/家 てんのう/け|山手/線 やまのて/せん|この/辺 この/へん|その/辺 その/へん|長/着 なが/ぎ|満ち/引き みち/ひき|折りたたみ/傘 おりたたみ/がさ|元/寇 げん/こう|魏/志 ぎ/し|硫黄/泉 いおう/せん|舒/明 じょ/めい|簡/体 かん/たい|河/向う かわ/むこう|世話/好き せわ/ずき|見世物/小屋 みせもの/ごや|山/小屋 やま/ごや|犬/小屋 いぬ/ごや|伊能/忠敬 いのう/ただたか|ちらし/寿司 ちらし/ずし|回転/寿司 かいてん/ずし|握り/寿司 にぎり/ずし|ねぶた/祭 ねぶた/まつり`.split("|").map(x => { const [a, b] = x.split(" "); return [a.replaceAll("/", "|"), b.split("/")]; }));
// Verbes et adjectifs : [forme de base, début de lecture erroné, début correct]
const STEM = { 甘い: ["うま", "あま"], 正しい: ["まさ", "ただ"], 割る: ["われ", "わ"], 弾く: ["はじ", "ひ"], 冠る: ["かんむり", "かぶ"] };
const NIN = /(管理|依頼|料理|世話|案内|代理|保証|弁護|支配|見物|通行|相続|差出|受取|受取り|同居|付添|使用|奉公|怪我|けが|苦労|小作|発起|仲介|立会|公証|保管|鑑定|証|商|職|病|罪|芸)$/;
const COLOR = /(オレンジ|レモン|クリーム|ピンク|チョコレート|コーヒー|ベージュ|バラ|ばら|肌|桃|水|空|灰|茶|緑|金|銀|鼠|ねずみ|小麦|虹|紫|黄|紅|藍|夕焼け|ブドウ|エメラルド|ワイン)$/;

const AKU = /(店|ドア|扉|窓|戸|門|口|穴|目|席|箱|ふた|蓋|幕|ビン|びん|鍵|改札|シャッター|カーテン|ボトル|缶|図書館|銀行|郵便局|市場|カフェ|部屋)(が|は|も)[、]?$/;
const FOODY = /(料理|カレー|スープ|ソース|味|食べ|唐辛子|キムチ|ラーメン|鍋|大根|わさび|スパイス|甘|塩)/;
const PIC = /(絵|図|漫画|マンガ|イラスト|似顔絵|顔|線|丸|円|地図|落書き|デザイン)[をもは]?[、]?$/;

function homographs(T) {
  const N = T.length;
  const locked = new Set();
  for (let i = 0; i < N - 1; i++) {
    const m = MULTI.get(T[i].s + "|" + T[i + 1].s);
    if (m) for (const k of [0, 1]) { T[i + k].r = m[k]; locked.add(T[i + k]); }
  }
  for (let i = 0; i < N; i++) {
    const t = T[i];
    if (locked.has(t)) continue;
    if (!t.r || !hasK(t.s)) continue;
    const p = T[i - 1], n = T[i + 1], set = r => { t.r = r; };
    if (FIX[t.s]) set(FIX[t.s]);
    if (/[\u3400-\u9fff]/.test(t.r)) { set(""); continue; } // caractère inconnu du découpeur : pas de furigana plutôt qu'un faux
    const st = STEM[t.b];
    if (st && t.r.startsWith(st[0])) set(st[1] + t.r.slice(st[0].length));
    if (t.r.includes("にっぽん")) set(t.r.replace("にっぽん", "にほん"));
    switch (t.s) {
      case "十分": {
        const a = surf(T, i + 1, 4), b = before(T, i, 3);
        if (/^(間|後|前|ほど|ぐらい|くらい|たっ|たつ|経|かか|おき|ごと|も(歩|待|かか|た|あ)|以上|以内|で(着|行|終|作|で|食))/.test(a) || /[時一-九]$/.test(b)) { set("じゅっぷん"); t.key = t.s; t.content = false; t.entry = t.entries = undefined; }
        break;
      }
      case "米": case "お米": if (t.s === "米" && (p?.s === "お" || n?.pos === "助詞") && t.r !== "まい") set("こめ"); break;
      case "辛い": case "辛く": case "辛かっ": case "辛さ": if (FOODY.test(before(T, i, 14).split(/[。、」]/).pop() + surf(T, i + 1, 8).split(/[。、「]/)[0])) set("から" + t.r.replace(/^つら/, "")); break;
      case "開い": if (AKU.test(before(T, i, 9))) set("あい"); break;
      case "開く": if (AKU.test(before(T, i, 9))) set("あく"); break;
      case "開か": if (AKU.test(before(T, i, 9)) && !/^(れ|せ)/.test(n?.s || "")) set("あか"); break;
      case "描い": case "描く": case "描き": case "描か": case "描け": case "描こ":
        if (PIC.test(before(T, i, 5))) set("か" + t.s.slice(1)); break;
      case "端": if (/^は(した|じ)$/.test(t.r)) set("はし"); break;
      case "何": {
        const a = surf(T, i + 1, 3);
        if (n?.pos === "名詞" && !/^(者|事|語|色|か|より|人|ら|もの|ひとつ|一つ)/.test(n.s)) { set("なん"); break; }
        if (/^(で(?!き)|でも|の|だ|です|でしょ|という|と(?!か)|て|なの|なん|ら)/.test(a)) set("なん");
        else if (/^(か|も|を|が|に|から|より|しろ|とか|やら|ゆえ|は|し|ひと)/.test(a)) set("なに");
        break;
      }
      case "行っ": if (/^おこな/.test(t.r) && /(に|へ)[、]?$/.test(before(T, i, 2)) && !/^た(の|こ)?(調|研|実)/.test(surf(T, i + 1, 4)) && !/(ため|よう|もと|年|日|中|前|後|間|的|時)に[、]?$/.test(before(T, i, 4))) set("いっ"); break;
      case "人": if (t.pd === "接尾" && NIN.test(before(T, i, 3))) set("にん"); break;
      case "色": if (COLOR.test(before(T, i, 6))) set("いろ"); break;
      case "会社": if (/[ァ-ヶー保険証券生命鉄道子]$/.test(before(T, i, 2)) && /(タクシー|バス|ガス|ゲーム|ビール|レコード|保険|鉄道|子|映画|建設|証券|電力|航空)$/.test(before(T, i, 5))) set("がいしゃ"); break;
      case "傘": if (/(ビニール|日|雨)$/.test(before(T, i, 4)) && p?.pos === "名詞" && t.pd !== "非自立") set("がさ"); break;
      case "都": if (n?.pos === "助詞" && t.r === "と" && /(の|古い|新しい|は|、|い)$/.test(before(T, i, 3)) || /^(だ|で(し|あ|す))/.test(surf(T, i + 1, 2)) && !/(東京|京)$/.test(before(T, i, 3))) set("みやこ"); break;
      case "町中": if (/^(が|の人|に響|に広)/.test(surf(T, i + 1, 2))) set("まちじゅう"); break;
      case "一寸": if (!/^(法師|の虫|先|四方)/.test(surf(T, i + 1, 2))) set("ちょっと"); break;
      case "風": if (/(そういう|こういう|どういう|という|こんな|そんな|どんな|あんな|いった|云う|と云った|言う)$/.test(before(T, i, 5)) && /^[にのなで]/.test(n?.s || "")) set("ふう"); break;
      case "語": if (t.r === "かたり") set("ご"); break;
      case "山": if (t.pd === "接尾" && /(火|鉱|登)$/.test(p?.s || "")) set("ざん"); break;
      case "後": if (t.r === "のち") set(p?.s === "その" ? "ご" : "あと"); break;
      case "間":
        if (/^(も(な|無)|違|際|近|借)/.test(surf(T, i + 1, 2)) || /^「?間」/.test((p?.s || "") + "間" + (n?.s || "")) || /(少し|しばらく|妙な|微妙な|少しの|一瞬の)$/.test(before(T, i, 4)) && /^(が|の後|を|、)/.test(surf(T, i + 1, 2))) { set("ま"); break; }
        if (t.r === "ま" && !/(という|つかの|いつの)$/.test(before(T, i, 5)) && !/^(を置|をお|を取|があい|が空|に合|もな|が悪)/.test(surf(T, i + 1, 4))) set("あいだ");
        break;
      case "中":
        if (t.pd === "接尾" && t.r === "ちゅう" && /(日本|世界|町|村|国|家|体|学校|島|部屋|会場|クラス|都市|年|晩|日|東京|街|県|空|教室|アジア|ヨーロッパ)$/.test(before(T, i, 5))) set("じゅう");
        break;
      case "他": if (/^(の|に|と|は)/.test(n?.s || "") && t.r === "た") set("ほか"); break;
      case "角": if (/^[をにで]/.test(n?.s || "") && /(の|曲がり|四つ)$/.test(before(T, i, 3)) && !/三角|六角/.test(before(T, i, 3))) set("かど"); break;
      case "市場": if (/(魚|野菜|朝|卸売|果物|水産|食品|の)$/.test(before(T, i, 3)) && /(魚|野菜|果物|売|買|店|朝|食)/.test(before(T, i, 25) + surf(T, i + 1, 25)) && !/(規模|株|企業|経済|労働|金融|輸出|製品|シェア)/.test(before(T, i, 25) + surf(T, i + 1, 25))) set("いちば"); break;
      case "水上": if (t.pd === "固有名詞") set("すいじょう"); break;
      case "高山": if (n?.s === "病" || n?.s === "植物") set("こうざん"); break;
      case "山下": if (t.r === "やました") t.proper = true; break;
      case "土": if (t.r === "ど" && !/[「」・]/.test(p?.s || "") && n?.pos === "助詞" && p?.s !== "・") set("つち"); break;
      case "金": if (t.r === "きむ") set("きん");
        if (t.r === "きん" && t.pd === "一般" && /^(が|を|も|は|で|の(ない|ある|こと|ため))/.test(surf(T, i + 1, 3)) && !/(掘|鉱|採|銀|銅|メダル|鉄|溶|純|輝|発見|色|宝石|価格|相場)/.test(before(T, i, 20) + surf(T, i + 1, 15))) set("かね");
        break;
      case "仏": if (t.r === "ふつ" && n?.pos === "助詞") set("ほとけ"); break;
      case "方": if (t.r === "かた" && /(る|た|い|の|な|か|どちら|どっち)$/.test(before(T, i, 2)) && /^(が(い|良|よ|好|早|速|大|小|多|少|安|高|楽|簡|難|ず|も|お|ま|い)|に(向|行|歩|走|目|体|顔)|へ|から(聞|声|音|来))/.test(surf(T, i + 1, 4))) set("ほう"); break;
    }
    // 音便 du compteur isolé 「〜本」 déjà traité ; 〇 seul
    if (t.s === "〇") set("ぜろ");
  }
  return T;
}

export const fixReadings = tokens => homographs(numbers(tokens));
