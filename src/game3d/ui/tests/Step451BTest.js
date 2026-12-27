// Step451B cycle19 batch B pin: real practice game P+L
// (screenshot before every shot), chat list visible, spin
// re-shown after practice restart/next level.
import { readFileSync } from "node:fs";
import { hudSafeArea, PORTRAIT_INSETS, LANDSCAPE_COLUMN,
    LANDSCAPE_TOP, LANDSCAPE_BOTTOM } from "../../camera/hudSafeArea.js";
import { PRACTICE_CAPTION, PRACTICE_LEVELS, ALL_PRACTICE_LEVELS,
    PRACTICE_WIN_TARGET } from "../../practice/practiceLevels.js";
import { aimHoldMs, aimHoldRemainingMs, CALL_PREVIEW_MS,
    BOT_FIRE_MARGIN_MS } from "../../practice/PracticeMatch.js";
let passed=0,failed=0;const check=(n,c,d="")=>{c?passed++:failed++;
 console.log(`  ${c?"PASS":"FAIL"}  ${n} ${c?"":d}`);};
const read=p=>readFileSync(new URL(p,import.meta.url),"utf8");
const emote=read("../EmoteBar.js"),scene=read("../../gameplay/GameplayScene.js"),
 practice=read("../../practice/PracticeMatch.js"),
 cue=read("../../gameplay/CueController3D.js"),
 main=read("../../main3d.js"),pres=read("../../camera/presentationOrientation.js");
check("chat open list VISIBLE (anchor opacity restored, 451B)",
 emote.includes("#app .p3d-emote.p3d-emote--open{opacity:1!important}")&&
 emote.includes("Step451B: the open list was INVISIBLE"));
check("chat presets+emoji only, no typing input",
 emote.includes("chat presets+emoji only, no typing")&&
 !/<input|<textarea/.test(emote.split("root.append(button, list)")[0].slice(-2000)));
check("spin re-shown on re-arm after practice stop/start (451B)",
 scene.includes("Step451B: re-arm means VISIBLE again")&&
 /_rearmEnglishUI\(\) \{[\s\S]{0,900}englishUI\.setVisible\(true\)/.test(scene)&&
 practice.includes("g.hideShotControls()"));
check("practice caption/levels 30/50/70 Pro hidden code kept",
 PRACTICE_CAPTION==="Practice vs the computer"&&
 PRACTICE_LEVELS.map(l=>l.label).join()==="Easy,Medium,Hard"&&
 PRACTICE_WIN_TARGET.MODEL_EASY===0.30&&
 PRACTICE_WIN_TARGET.MODEL_MEDIUM===0.50&&
 PRACTICE_WIN_TARGET.MODEL_HARD===0.70&&
 ALL_PRACTICE_LEVELS.find(l=>l.label==="Pro")?.hidden===true&&
 read("../../practice/PracticeAI.js").includes("planShotPro"));
check("bot never fires before called-pocket popup (2232ms floor)",
 CALL_PREVIEW_MS===2200&&BOT_FIRE_MARGIN_MS===32&&
 [220,520,800].every(s=>s===520||aimHoldMs(s,320,true)>=0)&&
 aimHoldRemainingMs(0,512,320)>=2232-512&&
 aimHoldRemainingMs(0,0,320)>=2232);
check("cue above rail renderOrder950 depth off clip kept",
 cue.includes("renderOrder = 950")&&cue.includes("depthTest = false")&&
 cue.includes("cueRailLength"));
check("rotate whole screen fullscreen+lock+fallback wired",
 main.includes("rotateWholeScreen(target)")&&
 pres.includes("p3d-app-rotated-to-landscape")&&
 pres.includes("rotate(90deg)"));
check("board reserves P128/52/48/4 L46/2/52",
 PORTRAIT_INSETS.top===128&&PORTRAIT_INSETS.right===52&&
 PORTRAIT_INSETS.bottom===48&&PORTRAIT_INSETS.left===4&&
 LANDSCAPE_TOP===46&&LANDSCAPE_BOTTOM===2&&LANDSCAPE_COLUMN===52);
function board(w,h){const s=hudSafeArea(w,h,{}),fw=w-s.left-s.right,
 fh=h-s.top-s.bottom;let bw,bh;
 if(h>w){bw=Math.min(fw,fh/1.8);bh=bw*1.8;}else{bh=Math.min(fh,fw/1.8);bw=bh*1.8;}
 return{w:bw,h:bh};}
for(const[w,h,ew,eh]of[[420,912,364,655],[844,390,616,342],[912,420,670,372]]){
 const b=board(w,h);
 check(`board ${w}x${h} = ${ew}x${eh}`,
  Math.abs(b.w-ew)<1.5&&Math.abs(b.h-eh)<1.5,JSON.stringify(b));}
console.log(`\nSTEP451B ${passed}/${passed+failed}`);
if(failed)process.exit(1);
