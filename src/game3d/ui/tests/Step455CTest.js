// Step455C cycle23 batch C pin: gameplay/phone + Claude claims.
// 1. iPhone WebKit CoefficientCombineRule load order: enum was
//    read at PhysicsWorld3D module import, before initRapier().
// 2. Reconnecting \2713: trustShared CSS rides a JS template
//    literal, so "\\2713" in source is the single CSS escape
//    \2713 (checkmark) once evaluated - pinned, not "fixed".
// 3. Side panel opacity over spin/power: HUD mounts after
//    CueBallEnglishUI/AimPowerUI and its ::before/::after rail
//    panel (rgba .72) painted over them (no z-index on either).
// 4. Cue chopped at table edge: skin butt-fade anchored to the
//    original butt, so a rail-clipped cue ended full-opacity.
import { readFileSync } from "node:fs";
import PhysicsWorld3D from "../../physics/PhysicsWorld3D.js";
import { cueRailLength, CUE }
    from "../../gameplay/CueController3D.js";
import { aimHoldMs, aimHoldRemainingMs, CALL_PREVIEW_MS,
    BOT_FIRE_MARGIN_MS } from "../../practice/PracticeMatch.js";
import { QUALITY_RUNGS } from "../../core/qualityLadder.js";
let passed=0,failed=0;const check=(n,c,d="")=>{c?passed++:failed++;
 console.log(`  ${c?"PASS":"FAIL"}  ${n} ${c?"":d}`);};
const read=p=>readFileSync(new URL(p,import.meta.url),"utf8");
const phys=read("../../physics/PhysicsWorld3D.js"),
 trust=read("../trustShared.js"),
 english=read("../CueBallEnglishUI.js"),
 power=read("../AimPowerUI.js"),
 cue=read("../../gameplay/CueController3D.js"),
 hud=read("../GameplayHUD.js"),
 emote=read("../EmoteBar.js");
check("rapier enum NOT read at module top level (455C)",
 !/const CUSHION_RESTITUTION_RULE =\s*\n?\s*RAPIER\.CoefficientCombineRule/.test(phys) &&
 phys.includes("function cushionRestitutionRule()") &&
 phys.includes("rule.Min !== undefined ? rule.Min : 1") &&
 (phys.match(/cushionRestitutionRule\(\)/g)||[]).length>=3);
check("reconnect checkmark single CSS escape after JS eval (455C)",
 (trust.includes('content:"\\\\2713  "') || trust.includes('content:"\\u2713  "')) &&
 !trust.includes('content:"\\\\\\\\2713') &&
 trust.includes("const CSS = `"));
check("spin above HUD side panel z5 (455C)",
 english.includes("Step455C: above the HUD side panel") &&
 /\.p3d-english \{\s*\n(?:.*\n)*?\s*z-index: 5;/.test(english));
check("power + label above HUD side panel z5 (455C)",
 power.includes("Step455C: above the HUD side panel") &&
 (power.match(/z-index: 5;/g)||[]).length>=2 &&
 hud.includes("rgba(22,31,22,.72)"));
check("cue fade re-anchored at clip cut (455C)",
 cue.includes("m.alphaMap.offset.y = -cut / CUE.LENGTH") &&
 cue.includes("transparent: true, opacity: 0.4") &&
 !cue.includes("* 1.32"));
check("cue rail length clips, never exceeds, stub floor",
 cueRailLength({x:0,z:0},{x:0,z:-1})<=CUE.LENGTH &&
 cueRailLength({x:2.4,z:5.0},{x:0,z:1})>=CUE.MIN_VISIBLE_LENGTH &&
 cue.includes("renderOrder = 950") &&
 cue.includes("m.depthTest = false"));
check("bot fire floor 2232ms after popup start (455C)",
 CALL_PREVIEW_MS===2200 && BOT_FIRE_MARGIN_MS===32 &&
 aimHoldMs(520,320,true)+512>=2232 &&
 aimHoldRemainingMs(1000,1000+512,320)>=2232-512);
check("DPR adaptive caps 3/2.5/2.25/2, phone sharp (Step458B)",
 QUALITY_RUNGS.map(r=>r.pixelRatioCap).join(",")==="3,2.5,2.25,2");
check("chat SEND inside panel, input flexes from zero (455C)",
 emote.includes(".p3d-emote--local .p3d-emote__typerow{width:100%") &&
 emote.includes(".p3d-emote__input{flex:1 1 0;width:0") &&
 emote.includes(".p3d-emote__send{flex:0 0 56px;width:56px"));
check("online chat preset+emoji only, typerow local-only",
 emote.includes(".p3d-emote__typerow{display:none") &&
 emote.includes(".p3d-emote--local .p3d-emote__typerow{display:flex}"));
const world=await PhysicsWorld3D.create();
const rules=world.colliders.cushions.map(c=>
 c.restitutionCombineRule ? c.restitutionCombineRule() : null);
check("real cushions carry Min combine rule (1) after init",
 rules.length>0 && rules.every(r=>r===1), JSON.stringify(rules));
console.log(`Step455CTest ${passed}/${passed+failed}`);
if(failed)process.exit(1);
