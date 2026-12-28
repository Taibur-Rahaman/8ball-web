// Step453B cycle21 batch B pin: board/phone/gameplay.
// Root causes found on the merged Step452 tree (live 7886a22c):
// 1. Step452B rail CSS for POWER/SPIN was appended inside JS
//    pct template strings: POWER label read "55% /* Step452B..."
//    and the rail fix never applied; spin aria-label likewise.
// 2. Local chat keyboard row sat below the panel scroll fold
//    on short phones (568 portrait / 320 landscape).
// 3. Shadow-caster check built a 16-number string per caster
//    per frame on the phone render path.
import { readFileSync } from "node:fs";
import { QUALITY_RUNGS, AdaptiveQuality } from "../../core/qualityLadder.js";
import { PRACTICE_CAPTION, PRACTICE_LEVELS, PRACTICE_WIN_TARGET,
    ALL_PRACTICE_LEVELS } from "../../practice/practiceLevels.js";
let passed=0,failed=0;const check=(n,c,d="")=>{c?passed++:failed++;
 console.log(`  ${c?"PASS":"FAIL"}  ${n} ${c?"":d}`);};
const read=p=>readFileSync(new URL(p,import.meta.url),"utf8");
const aim=read("../AimPowerUI.js"),english=read("../CueBallEnglishUI.js"),
 emote=read("../EmoteBar.js"),pool=read("../../core/Pool3D.js"),
 main=read("../../main3d.js"),pocket=read("../PocketCallUI.js"),
 cue=read("../../gameplay/CueController3D.js");
// CSS const is the first template literal in each rail file;
// the Step453B rule must live inside it, not in a pct string.
const cssOf=s=>s.slice(s.indexOf("const CSS"),s.indexOf("function ensureStyle"));
check("power pct is a clean percent, rail CSS in stylesheet (453B)",
 aim.includes("const pct = `${Math.round(p * 100)}%`;")&&
 cssOf(aim).includes("Step453B: rail-inside rule")&&
 cssOf(aim).includes(".p3d-power__grip{width:32px!important")&&
 !aim.includes("Step452B rail inside"));
check("spin pct clean, english rail CSS in stylesheet (453B)",
 english.includes("const pct = (v) => `${Math.round(Math.abs(v) * 100)}%`;")&&
 cssOf(english).includes("Step453B: rail-inside rule")&&
 cssOf(english).includes(".p3d-english{right:6px!important}")&&
 !english.includes("Step452B rail inside"));
check("local keyboard row sticky-visible on short phones (453B)",
 emote.includes(".p3d-emote--local .p3d-emote__typerow{position:sticky")&&
 emote.includes("Step453B: on short phones"));
check("online preset+emoji only, local keyboard only (453B)",
 emote.includes("ONLINE: PHRASE + EMOJI ONLY")&&
 emote.includes(".p3d-emote--local .p3d-emote__typerow{display:flex}")&&
 emote.includes("sendText(text)")&&emote.includes("16px"));
check("shadow caster compare numeric, no per-frame string (453B)",
 pool.includes("Float32Array.from(elements)")&&
 !pool.includes("object.matrixWorld.elements.join"));
check("rotate recomputes renderer+aspect swapped dims",
 main.includes("pool._onResize();")&&
 main.includes("gameplayCamera.setAspect(width / height)")&&
 main.includes("emoteBar.close()"));
check("pocket rings phone scale max58, cue above rail",
 pocket.includes("MAX_MARKER = 58")&&
 cue.includes("MIN_VISIBLE_LENGTH: 0.62")&&
 cue.includes("renderOrder = 950")&&cue.includes("depthTest = false"));
check("DPR adaptive caps not blurry, phone starts sharp (Step458B)",
 QUALITY_RUNGS[0].pixelRatioCap===3&&QUALITY_RUNGS[1].pixelRatioCap===2.5&&
 QUALITY_RUNGS[2].pixelRatioCap===2.25&&QUALITY_RUNGS[3].pixelRatioCap===2&&
 pool.includes("new AdaptiveQuality({ rung: 0 })")&&
 new AdaptiveQuality({rung:1}).rung===1);
check("practice caption/levels 30/50/70 Human Model",
 PRACTICE_CAPTION==="Practice vs the computer"&&
 PRACTICE_LEVELS.map(l=>l.label).join()==="Easy,Medium,Hard,Human Model"&&
 PRACTICE_WIN_TARGET.MODEL_EASY===0.30&&
 PRACTICE_WIN_TARGET.MODEL_MEDIUM===0.50&&
 PRACTICE_WIN_TARGET.MODEL_HARD===0.70&&
 ALL_PRACTICE_LEVELS.find(l=>l.label==="Human Model")?.hidden===false);
console.log(`\nSTEP453B ${passed}/${passed+failed}`);
if(failed)process.exit(1);
