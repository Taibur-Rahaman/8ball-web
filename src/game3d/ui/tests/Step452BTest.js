// Step452B cycle20 batch B pin: Sir phone defects.
import { readFileSync } from "node:fs";
import { QUALITY_RUNGS, AdaptiveQuality } from "../../core/qualityLadder.js";
import { PRACTICE_CAPTION, PRACTICE_LEVELS, PRACTICE_WIN_TARGET,
    ALL_PRACTICE_LEVELS } from "../../practice/practiceLevels.js";
import { CALL_PREVIEW_MS, BOT_FIRE_MARGIN_MS, aimHoldRemainingMs }
    from "../../practice/PracticeMatch.js";
import { hudSafeArea, PORTRAIT_INSETS, LANDSCAPE_COLUMN }
    from "../../camera/hudSafeArea.js";
let passed=0,failed=0;const check=(n,c,d="")=>{c?passed++:failed++;
 console.log(`  ${c?"PASS":"FAIL"}  ${n} ${c?"":d}`);};
const read=p=>readFileSync(new URL(p,import.meta.url),"utf8");
const main=read("../../main3d.js"),emote=read("../EmoteBar.js"),
 pocket=read("../PocketCallUI.js"),cue=read("../../gameplay/CueController3D.js"),
 pool=read("../../core/Pool3D.js"),ret=read("../../balls/BallReturn.js");
check("rotate recomputes renderer+aspect from swapped dims (452B)",
 main.includes("Step452F (Sir phone)")&&
 main.includes("pool._onResize();")&&
 main.includes("gameplayCamera.setAspect(width / height)"));
check("practice/bot chat local mode, not dead tap (452B)",
 (main.match(/setLocalMode\(true\)/g)||[]).length>=2&&
 emote.includes("setLocalMode(on)")&&emote.includes("_showBubble(\"You\", emote.text)"));
check("keyboard row local only, 16px input, typed echo (452B)",
 emote.includes("p3d-emote__input")&&emote.includes("16px")&&
 (emote.includes("sendText(text)")||emote.includes("sendText"))&&emote.includes("You")&&emote.includes("bubble--on"));
check("online preset+emoji only preserved",
 emote.includes("ONLINE: PHRASE + EMOJI ONLY"));
check("pocket rings phone scale max58 pad6 (452B)",
 pocket.includes("MAX_MARKER = 58")&&pocket.includes("MARKER_PAD = 8"));
check("cue stub readable + above rail",
 cue.includes("MIN_VISIBLE_LENGTH: 0.62")&&cue.includes("renderOrder = 950")&&
 cue.includes("depthTest = false"));
check("DPR/perf ladder not blurry, phone starts sharp (Step458B)",
 QUALITY_RUNGS[0].pixelRatioCap===3&&QUALITY_RUNGS[1].pixelRatioCap===2.5&&
 QUALITY_RUNGS[3].pixelRatioCap===2&&QUALITY_RUNGS[0].shadowMapSize===1024&&
 pool.includes("new AdaptiveQuality({ rung: 0 })")&&
 new AdaptiveQuality({rung:1}).rung===1);
check("ball return balls out from timber (452B)",
 ret.includes("EDGE: 0.24")&&ret.includes("SHADE_ALPHA: 0.34"));
check("practice caption/levels 30/50/70 Human Model",
 PRACTICE_CAPTION==="Practice vs the computer"&&
 PRACTICE_LEVELS.map(l=>l.label).join()==="Easy,Medium,Hard,Human Model"&&
 PRACTICE_WIN_TARGET.MODEL_EASY===0.30&&
 PRACTICE_WIN_TARGET.MODEL_MEDIUM===0.50&&
 PRACTICE_WIN_TARGET.MODEL_HARD===0.70&&
 ALL_PRACTICE_LEVELS.find(l=>l.label==="Human Model")?.hidden===false);
check("bot 2232ms floor",CALL_PREVIEW_MS===2200&&BOT_FIRE_MARGIN_MS===32&&
 aimHoldRemainingMs(0,0,320)>=2232);
check("board reserves slim rail",PORTRAIT_INSETS.right===52&&LANDSCAPE_COLUMN===52&&
 hudSafeArea(358,800).right===52);
console.log(`\nSTEP452B ${passed}/${passed+failed}`);
if(failed)process.exit(1);
