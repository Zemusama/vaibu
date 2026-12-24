// hard.mjs titre niveau : mots rares de cette version absents de la version plus simple
import fs from "node:fs"; import { loadRanks } from "/home/claude/vaibu/tools/ranks.mjs";
const r=loadRanks(),[,, t,k,lim]=process.argv,P=fs.readFileSync("/home/claude/vaibu/tools/.lite/profiles-7.jsonl","utf8").trim().split("\n").map(JSON.parse).filter(p=>p.title===t);
const g=x=>new Map(P.find(p=>p.id.endsWith("-"+x))?.lem||[]);const lo=g("543m21"["543m21".indexOf(k)-1]);
console.log([...g(k).keys()].filter(w=>!lo.has(w)&&r(w)>(+lim||3000)).sort((a,b)=>r(b)-r(a)).map(w=>w+":"+r(w)).join(" "));
