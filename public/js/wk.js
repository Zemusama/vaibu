// Synchronisation WaniKani (API v2, jeton personnel en lecture seule).
// Les mots au stade « Guru » ou plus sont considérés comme connus.
import { state, word, touchWord, touchCore } from "./store.js";

const API = "https://api.wanikani.com/v2/";

async function getAll(url, token, onPage) {
  const out = [];
  let next = url;
  while (next) {
    const r = await fetch(next, { headers: { Authorization: "Bearer " + token, "Wanikani-Revision": "20170710" } });
    if (r.status === 401) throw new Error("Jeton WaniKani refusé.");
    if (!r.ok) throw new Error("WaniKani : HTTP " + r.status);
    const j = await r.json();
    out.push(...j.data);
    onPage?.(out.length, j.total_count);
    next = j.pages?.next_url;
  }
  return out;
}

export async function syncWaniKani(token, onProgress) {
  const asg = await getAll(API + "assignments?subject_types=vocabulary,kana_vocabulary,kanji&srs_stages=5,6,7,8,9", token, (n, t) => onProgress?.(`Assignations : ${n}/${t}`));
  const ids = asg.map(a => a.data.subject_id);
  const subjects = [];
  for (let i = 0; i < ids.length; i += 1000) {
    subjects.push(...await getAll(API + "subjects?ids=" + ids.slice(i, i + 1000).join(","), token, (n) => onProgress?.(`Sujets : ${subjects.length + n}/${ids.length}`)));
  }
  return applyWaniKaniWords(subjects.filter(s => s.object !== "kanji").map(s => s.data.characters), subjects.filter(s => s.object === "kanji").length);
}

export function applyWaniKaniWords(chars, kanjiCount = 0) {
  let n = 0;
  for (let c of chars) {
    if (!c) continue;
    c = c.replace(/[〜～]/g, "");
    const w = word(c, true);
    if (w.s !== "known") { w.s = "known"; w.src = "wk"; n++; touchWord(c); }
  }
  state.wk = { lastSync: Date.now(), words: chars.length, kanji: kanjiCount };
  touchCore();
  return { added: n, total: chars.length };
}

// Script à exécuter dans la console de wanikani.com (si l'appel direct est bloqué par le navigateur).
export const WK_CONSOLE_SNIPPET = `(async()=>{const t=prompt("Jeton API WaniKani (lecture)");const g=async u=>{let o=[];while(u){const r=await fetch(u,{headers:{Authorization:"Bearer "+t}});const j=await r.json();o.push(...j.data);u=j.pages.next_url}return o};const a=await g("https://api.wanikani.com/v2/assignments?subject_types=vocabulary,kana_vocabulary&srs_stages=5,6,7,8,9");const ids=a.map(x=>x.data.subject_id);let w=[];for(let i=0;i<ids.length;i+=1000){w.push(...(await g("https://api.wanikani.com/v2/subjects?ids="+ids.slice(i,i+1000).join(","))).map(s=>s.data.characters))}copy(JSON.stringify({vaibuWaniKani:w}));console.log(w.length+" mots copiés dans le presse-papiers")})()`;
