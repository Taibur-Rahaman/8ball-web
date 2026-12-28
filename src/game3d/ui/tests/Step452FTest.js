// Step452F cycle20 batch F pin: Sir-phone quality/perf, chat
// keyboard/emoji, whole-screen rotate, pocket rings, rail.
import { readFileSync } from "node:fs";
import { AdaptiveQuality, QUALITY_RUNGS, QUALITY_THRESHOLDS }
    from "../../core/qualityLadder.js";
import { snapshotViewport } from "../../core/viewport.js";
import { BALL_RETURN } from "../../balls/BallReturn.js";
import { BALL_RADIUS } from "../../physics/PhysicsConstants.js";
let passed=0,failed=0;const check=(n,c,d="")=>{c?passed++:failed++;
 console.log(`  ${c?"PASS":"FAIL"}  ${n} ${c?"":d}`);};
const read=p=>readFileSync(new URL(p,import.meta.url),"utf8");
const main=read("../../main3d.js"),emote=read("../EmoteBar.js"),
 pocket=read("../PocketCallUI.js"),pool=read("../../core/Pool3D.js"),
 theme=read("../arenaTheme.js"),pres=read("../../camera/presentationOrientation.js"),
 ballTex=read("../../balls/BallTextures.js");

// Rotate root: button rotate fires no window resize, so
// applyOrientationNow itself must re-measure the renderer.
check("rotate recomputes renderer/camera dims (no squash)",
 /applyOrientationNow[\s\S]{0,1400}pool\._onResize\(\)/.test(main)&&
 main.includes("squashed narrow strip, ellipse pockets"));
for(const[w,h,ow,oh]of[[360,800,800,360],[390,844,844,390],
 [800,360,360,800],[844,390,390,844]]){
 const v=snapshotViewport({rect:{width:w,height:h},
  clientWidth:ow,clientHeight:oh,innerWidth:w,innerHeight:h,
  rotated:true});
 check(`rotated viewport ${w}x${h} -> ${ow}x${oh}`,
  v.width===ow&&v.height===oh&&
  Math.abs(v.aspect-ow/oh)<1e-9,JSON.stringify(v));}
check("fallback transform rotate90 swapped vars kept",
 pres.includes("rotate(90deg)")&&pres.includes("--p3d-app-w"));

// Quality: starts full DPR, steps down only on proven slow.
check("quality starts rung0 DPR3, anisotropy ladder",
 new AdaptiveQuality().rung===0&&
 QUALITY_RUNGS[0].pixelRatioCap===3&&
 QUALITY_RUNGS.map(r=>r.anisotropy).join()==="16,8,8,4"&&
 pool.includes("material.map.anisotropy = rung.anisotropy"));
check("slow proof faster: down22 severe34 cooldown2000",
 QUALITY_THRESHOLDS.DOWN_AVG_MS===22&&
 QUALITY_THRESHOLDS.SEVERE_AVG_MS===34&&
 QUALITY_THRESHOLDS.COOLDOWN_MS===2000);
{const q=new AdaptiveQuality();let ch=null;
 for(let i=0;i<200&&!ch;i++)ch=q.sample(16.7);
 check("60fps never steps down (not blurry by default)",
  q.rung===0&&ch===null);}
check("ball textures 1280x640 aniso16 (Step458B)",
 ballTex.includes("const WIDTH = 1280;")&&
 ballTex.includes("texture.anisotropy = 16;"));

// Chat: practice/bot local keyboard+emoji; online preset only.
// Step460E: entry + post-engine re-apply per local table
// (first-entry race left chat dead); online/watching clear.
check("practice+bot local chat, online clears local",
 (main.match(/emoteBar\.setLocalMode\(true\)/g)||[]).length===4&&
 (main.match(/emoteBar\.setLocalMode\(false\)/g)||[]).length===2);
check("keyboard row 44px 16px click-through, local only",
 emote.includes("p3d-emote__typerow")&&
 emote.includes("min-height:44px")&&
 emote.includes('font:400 16px')&&
 emote.includes("pointer-events:auto")&&
 /sendText\(text\) \{[\s\S]{0,300}!this\.localMode/.test(emote));

// Pocket rings + rail labels + rack.
check("pocket ring capped 58 pad8 breathe1.10 clamped",
 pocket.includes("const MAX_MARKER = 58;")&&
 pocket.includes("const MARKER_PAD = 8;")&&
 pocket.includes("scale(1.10)")&&
 pocket.includes("clamp the whole ring inside"));
check("rail labels inside, SHOOT clear, chat tap 44",
 theme.includes("Step452F Sir-phone rail")&&
 theme.includes(".p3d-fineaim::before{left:auto!important;right:0!important")&&
 theme.includes("p3d-hud__phrases{right:4px!important;width:44px!important}"));
check("rack raised, ball top below ledge below cloth",
 BALL_RETURN.FLOOR_Y===-0.34&&BALL_RETURN.LEDGE_TOP===-0.04&&
 BALL_RETURN.FLOOR_Y+2*BALL_RADIUS<BALL_RETURN.LEDGE_TOP&&
 BALL_RETURN.LEDGE_TOP<0);
console.log(`\nSTEP452F ${passed}/${passed+failed}`);
if(failed)process.exit(1);
