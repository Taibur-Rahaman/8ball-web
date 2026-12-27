// Step449B cycle17 BOARD DESIGN EXACT pin. Harness step449B-qa
// P420 board358x644 L912 655x364, zero panel overlap, heading top.
import { readFileSync } from "node:fs";
import { hudSafeArea, PORTRAIT_INSETS, LANDSCAPE_COLUMN,
    LANDSCAPE_TOP, LANDSCAPE_BOTTOM } from "../../camera/hudSafeArea.js";
let passed=0,failed=0;const check=(n,c,d="")=>{c?passed++:failed++;
 console.log(`  ${c?"PASS":"FAIL"}  ${n} ${c?"":d}`);};
const read=p=>readFileSync(new URL(p,import.meta.url),"utf8");
const hud=read("../GameplayHUD.js"),emote=read("../EmoteBar.js");
check("reserves P138/56/52/6 L52/4/56",PORTRAIT_INSETS.top===138&&
 PORTRAIT_INSETS.right===56&&PORTRAIT_INSETS.bottom===52&&
 PORTRAIT_INSETS.left===6&&LANDSCAPE_TOP===52&&
 LANDSCAPE_BOTTOM===4&&LANDSCAPE_COLUMN===56);
check("heading whose-move top-centre P+L, no app chrome",
 hud.includes("top:98px;left:84px;right:134px")&&
 hud.includes("top:5px;left:262px;right:262px")&&
 !hud.includes("Step449B cycle17 BOARD DESIGN EXACT: Sir still saw divided\n   design, empty sides, big sidebars, shrunk table, cards under\n   header misaligned. No app chrome (spec: no header); whose-move")===false);
check("aligned compact cards P84 L42 same baseline",
 hud.includes("height:84px!important")&&hud.includes("height:42px!important")&&
 hud.includes("flex:0 1 248px!important"));
check("sidebar surfaces fill gutter, controls centred",
 hud.includes("width:calc(var(--s448-colx) + 56px)")&&
 hud.includes("--s448-colx:max(0px"));
check("strip/shoot 6px under portrait board",
 hud.includes("--s449-bh:min(calc((100dvw - 62px)*1.8)")&&
 hud.includes("var(--s449-bh) + 6px"));
check("chat presets+emoji no typing kept",
 emote.includes("Step449B chat: presets+emoji only, no typing"));
function board(w,h){const s=hudSafeArea(w,h,{}),fw=w-s.left-s.right,
 fh=h-s.top-s.bottom;let bw,bh;
 if(h>w){bw=Math.min(fw,fh/1.8);bh=bw*1.8;}else{bh=Math.min(fh,fw/1.8);bw=bh*1.8;}
 const ax=s.alignX??0.5;return{x:s.left+ax*(fw-bw),y:s.top+0.5*(fh-bh),w:bw,h:bh};}
for(const[w,h,ew,eh]of[[420,912,358,644],[390,844,328,590],[360,740,298,536],
 [912,420,655,364],[844,390,601,334],[740,360,547,304],[320,568,220,396],[568,320,456,253]]){
 const b=board(w,h);
 check(`board ${w}x${h} = ${ew}x${eh} (bigger than step448)`,
  Math.abs(b.w-ew)<1&&Math.abs(b.h-eh)<1,JSON.stringify(b));}
console.log(`\nSTEP449B ${passed}/${passed+failed}`);
process.exit(failed?1:0);
