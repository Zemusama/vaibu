// Allège les virgules : retire celles qui suivent une simple particule quand le segment est court,
// à condition que le découpage en mots reste identique.
import {raw} from "/tmp/tk.mjs";import fs from "node:fs";
const DIR="/home/claude/gen/";
const CONJ=/^(しかし|でも|だから|そして|また|さらに|つまり|たとえば|例えば|一方|一方で|ところが|すると|それから|そこで|それで|まず|次に|最後に|その後|そのため|実は|もちろん|なぜなら|ただし|特に|もし|ちなみに|さて|では|じゃあ|はい|いいえ|ええ|うん|ああ|あの|えっと|ねえ|おい|さあ|とうとう|やがて|ある日|けれども|なお|むしろ|やはり|やっぱり|結局|それでも|それに|しかも)$/;
let before=0,after=0,ch=0;
function thin(line){
  const toks=raw(line);let off=0;const T=toks.map(t=>{const o={s:t[0],pos:t[1],pd:t[2],b:t[3],o:off};off+=t[0].length;return o});
  const drop=new Set();
  // segments entre ponctuations fortes
  let lastKeep=0,start=0;
  const isEnd=x=>/^[。！？「」『』（）…―：:]+$/.test(x.s);
  for(let i=0;i<T.length;i++){
    if(isEnd(T[i])){lastKeep=T[i].o+T[i].s.length;start=lastKeep;continue}
    if(T[i].s!=="、")continue;
    const p=T[i-1],n=T[i+1];if(!p||!n){continue}
    const gap=T[i].o-lastKeep;let j=i+1;while(j<T.length&&T[j].s!=="、"&&!isEnd(T[j]))j++;
    const nxt=(j<T.length?T[j].o:off)-T[i].o-1;
    const head=line.slice(start,T[i].o);
    let keep=true;
    const weak=p.pos==="助詞"&&(["格助詞","係助詞","連体化","副助詞","副助詞／並立助詞／終助詞","並立助詞"].includes(p.pd)||(p.pd==="副詞化"));
    const adv=p.pos==="副詞"||(p.pos==="名詞"&&p.pd==="副詞可能")||(p.pos==="名詞"&&p.pd==="接尾"&&/^(年|月|日|時|分|後|前|間|ごろ|頃)$/.test(p.s));
    const mod=p.pos==="連体詞"||(p.pos==="形容詞"&&p.s===p.b&&n.pos!=="名詞")||p.s==="の";
    if(CONJ.test(head)) keep=nxt>5||head.length>1; // « しかし、» : usage normal
    else if(p.pos==="名詞"&&["名詞","接頭詞"].includes(n.pos)) keep=true;
    else if(p.s==="たり"||p.s==="だり"||/(ように|ために|ごとに|たびに|うちに|ことに|ほど|くらい|ぐらい|だけで|まま|とともに|として|によって|において|にとって|について)$/.test(line.slice(lastKeep,T[i].o))&&gap>=6&&nxt>=9) keep=true;
    else if(p.pos==="助動詞"&&p.s==="た"&&["名詞","連体詞","接頭詞"].includes(n.pos)&&gap<24) keep=false;
    else if(p.s==="の"||p.s==="を"||p.pos==="連体詞") keep=false;
    else if(p.pos==="形容詞"&&p.s===p.b&&(n.pos==="名詞"||n.pos==="形容詞"||n.pos==="連体詞")&&gap<14) keep=n.pos==="形容詞";
    else if(p.s==="て"&&p.pd==="接続助詞"&&nxt<=7&&["動詞","副詞"].includes(n.pos)&&gap<22) keep=false;
    else if(weak&&["に","で","と","から","まで"].includes(p.s)&&T[i-2]&&(T[i-2].pd==="非自立"||T[i-2].pd==="副詞可能"||(T[i-2].pd==="接尾"&&/^(年|月|日|時|間|頃|後|前|中)$/.test(T[i-2].s)))&&gap>=5&&nxt>=11) keep=true;
    else if(weak){
      const topic=p.s==="は"||p.s==="も";
      if(topic) keep=gap>=9&&nxt>=12||nxt>=22&&gap>=5;
      else if(["と","や","か","とか"].includes(p.s)&&p.pd!=="格助詞") keep=p.s==="か";
      else keep=gap>=14&&nxt>=11;
    }
    else if(adv) keep=(head.length===gap&&gap>=2&&nxt>=9)||gap>=16;
    // sinon (て、ので、が接続、名詞 énumération, 連用中止) : on garde
    else if(p.pos==="名詞"&&n.pos==="名詞") keep=true;
    if(line[T[i].o-1]===line[T[i].o+1]&&!keep) keep=true;
    if(!keep) drop.add(i); else lastKeep=T[i].o+1;
  }
  if(!drop.size)return line;
  // contrôle : même découpage sans la virgule, sinon on la remet
  const want=T.map((t,i)=>({s:t.s,i}));
  for(let it=0;it<6&&drop.size;it++){
    const kept=want.filter(x=>!drop.has(x.i));const txt=kept.map(x=>x.s).join("");
    const bA=new Set();let o=0;for(const x of kept)bA.add(o+=x.s.length);
    const R=raw(txt);let o2=0;const bB=new Set();for(const r of R)bB.add(o2+=r[0].length);
    const bad=[...bA].filter(x=>!bB.has(x)).concat([...bB].filter(x=>!bA.has(x)));
    if(!bad.length)return txt;
    // remettre la virgule la plus proche de chaque divergence
    const pos=[...drop].map(i=>[i,kept.filter(x=>x.i<i).reduce((a,x)=>a+x.s.length,0)]);
    for(const b of bad){pos.sort((a,c)=>Math.abs(a[1]-b)-Math.abs(c[1]-b));if(pos[0])drop.delete(pos[0][0])}
  }
  return drop.size?line:T.map(t=>t.s).join("");
}
const test=process.argv[2]==="--test";let shown=0;
for(const f of fs.readdirSync(DIR).filter(x=>x.endsWith(".jsonl"))){
  const L=fs.readFileSync(DIR+f,"utf8").trim().split("\n").map(JSON.parse);
  for(const o of L){const a=o.text;const b=a.split("\n").map(thin).join("\n");before+=a.split("、").length-1;after+=b.split("、").length-1;ch+=b.length;
    if(test&&process.argv[3]&&o.title.includes(process.argv[3]))console.log(a+"\n---\n"+b+"\n=====");o.text=b}
  if(!test)fs.writeFileSync(DIR+f,L.map(o=>JSON.stringify({level:o.level,main:o.main,title:o.title,text:o.text})).join("\n")+"\n");
}
console.log(before,"→",after,"caractères par virgule",(ch/after).toFixed(1));
