// Step450B cycle18 BOARD/PRACTICE + WHOLE-SCREEN ROTATE pin.
// Harness step450B-qa P+L sizes, rotate click P->L and L->P.
import { readFileSync } from "node:fs";
import { hudSafeArea, PORTRAIT_INSETS, LANDSCAPE_COLUMN,
    LANDSCAPE_TOP, LANDSCAPE_BOTTOM } from "../../camera/hudSafeArea.js";
import { applyWholeAppRotation, localDeltaFor,
    rotateWholeScreen } from "../../camera/presentationOrientation.js";
import { measureViewport } from "../../core/viewport.js";
let passed=0,failed=0;const check=(n,c,d="")=>{c?passed++:failed++;
 console.log(`  ${c?"PASS":"FAIL"}  ${n} ${c?"":d}`);};
const read=p=>readFileSync(new URL(p,import.meta.url),"utf8");
const hud=read("../GameplayHUD.js"),emote=read("../EmoteBar.js"),
 main=read("../../main3d.js"),pres=read("../../camera/presentationOrientation.js"),
 levels=read("../../practice/practiceLevels.js");
check("reserves P128/52/48/4 L46/2/52 slim sidebar",
 PORTRAIT_INSETS.top===128&&PORTRAIT_INSETS.right===52&&
 PORTRAIT_INSETS.bottom===48&&PORTRAIT_INSETS.left===4&&
 LANDSCAPE_TOP===46&&LANDSCAPE_BOTTOM===2&&LANDSCAPE_COLUMN===52);
check("heading whose-move VERY TOP portrait + same baseline landscape",
 hud.includes("top:2px!important;left:6px!important;right:6px!important;height:20px")&&
 hud.includes("top:4px!important;left:262px!important;right:262px!important;height:40px"));
check("slim aligned cards P64 L40, controls centred in gutter",
 hud.includes("height:64px!important")&&hud.includes("height:40px!important")&&
 hud.includes("--s448-colx:max(2px,calc((100dvw - var(--s448-tablew))/4 - 24px))"));
check("chat presets+emoji no typing kept",
 emote.includes("Step450B cycle18 chat presets+emoji only, no typing"));
check("practice caption Easy30 Medium50 Hard70 Pro hidden code kept",
 levels.includes('PRACTICE_CAPTION = "Practice vs the computer"')&&
 levels.includes("[PRACTICE_LEVEL.MODEL_EASY]: 0.30")&&
 levels.includes("[PRACTICE_LEVEL.MODEL_MEDIUM]: 0.50")&&
 levels.includes("[PRACTICE_LEVEL.MODEL_HARD]: 0.70")&&levels.includes("hidden: true")&&
 read("../../practice/PracticeAI.js").includes("planShotPro"));
check("rotate click whole screen: fullscreen+lock+fallback wired",
 main.includes("rotateWholeScreen(target)")&&
 pres.includes("requestAppFullscreen")&&
 pres.includes("attemptOrientationLock(orientation, nav)")&&
 pres.includes("p3d-app-rotated-to-landscape")&&
 pres.includes("rotate(90deg)")&&pres.includes("rotate(-90deg)"));
function board(w,h){const s=hudSafeArea(w,h,{}),fw=w-s.left-s.right,
 fh=h-s.top-s.bottom;let bw,bh;
 if(h>w){bw=Math.min(fw,fh/1.8);bh=bw*1.8;}else{bh=Math.min(fh,fw/1.8);bw=bh*1.8;}
 return{w:bw,h:bh};}
for(const[w,h,ew,eh]of[[420,912,364,655],[390,844,334,601],[360,740,304,547],
 [320,568,224,404],[912,420,670,372],[844,390,616,342],[740,360,562,312],[568,320,464,258]]){
 const b=board(w,h);
 check(`board ${w}x${h} = ${ew}x${eh} (bigger than step449)`,
  Math.abs(b.w-ew)<1.5&&Math.abs(b.h-eh)<1.5,JSON.stringify(b));}
// whole-app fallback unit: fake app element
function fakeApp(){const classes=new Set();return{
 classList:{add:c=>classes.add(c),remove:c=>classes.delete(c),
  contains:c=>classes.has(c)},dataset:{},
 style:{props:{},setProperty(k,v){this.props[k]=v},
  removeProperty(k){delete this.props[k]}},_classes:classes};}
const app=fakeApp();
check("fallback P viewport -> landscape app 912x420 rotated",
 applyWholeAppRotation(app,{orientation:"landscape",mode:"letterbox"},420,912)===true&&
 app._classes.has("p3d-app-rotated-to-landscape")&&
 app.style.props["--p3d-app-w"]==="912px"&&
 app.style.props["--p3d-app-h"]==="420px"&&
 app.dataset.p3dRotatedTo==="landscape");
check("fallback removed when physical matches",
 applyWholeAppRotation(app,{orientation:"landscape",mode:"native"},912,420)===false&&
 !app._classes.has("p3d-app-rotated")&&!app.dataset.p3dRotatedTo);
check("fallback L viewport -> portrait app 420x912",
 applyWholeAppRotation(app,{orientation:"portrait",mode:"pillarbox"},912,420)===true&&
 app.style.props["--p3d-app-w"]==="420px");
check("local delta un-rotates pointer axes",
 JSON.stringify(localDeltaFor(app,10,0))===JSON.stringify({x:0,y:10}));
check("renderer measure uses swapped client size when rotated",
 measureViewport({rect:{width:420,height:912},clientWidth:912,
  clientHeight:420,rotated:true}).width===912);
const locked=await rotateWholeScreen("landscape",{
 win:{matchMedia:()=>({matches:true})},
 doc:{fullscreenEnabled:true,documentElement:{requestFullscreen:async()=>{}}},
 nav:{maxTouchPoints:1,screen:{orientation:{lock:async()=>{}}}}});
check("rotateWholeScreen fullscreen+lock path",locked.locked===true);
const refused=await rotateWholeScreen("portrait",{
 win:{matchMedia:()=>({matches:true})},doc:{},nav:{}});
check("rotateWholeScreen fallback when lock unavailable",
 refused.locked===false&&refused.fallback===true);
const cue=read("../../gameplay/CueController3D.js");
check("cue always above board/rail renderOrder950 depth off clip kept",
 cue.includes("_enforceAboveBoard")&&cue.includes("renderOrder = 950")&&
 cue.includes("m.depthTest = false")&&cue.includes("m.depthWrite = false")&&
 cue.includes("this.clipPlane"));
console.log(`\nSTEP450B ${passed}/${passed+failed}`);
process.exit(failed?1:0);
