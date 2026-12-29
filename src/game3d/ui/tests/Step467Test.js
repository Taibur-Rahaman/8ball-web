import fs from "node:fs";
import { AdaptiveQuality, QUALITY_THRESHOLDS } from "../../core/qualityLadder.js";
import { BALL_RETURN } from "../../balls/BallReturn.js";
const read=(r)=>fs.readFileSync(new URL(r,import.meta.url),"utf8");
let p=0,f=0; const c=(n,ok)=>{ok?p++:f++; console.log((ok?"PASS ":"FAIL ")+n)};
c("eval fast",QUALITY_THRESHOLDS.EVAL_MS<=800);
c("cooldown fast",QUALITY_THRESHOLDS.COOLDOWN_MS<=800);
{const q=new AdaptiveQuality({rung:1});let ch=null;for(let i=0;i<40&&!ch;i++)ch=q.sample(50,{critical:true});
 c("severe step-down applies mid-shot",!!ch&&ch.rung===2);}
{const q=new AdaptiveQuality({rung:1});let ch=null;for(let i=0;i<200&&!ch;i++)ch=q.sample(25,{critical:true});
 c("mild step-down still held mid-shot",!ch&&q.pendingRung===2);}
const pool=read("../../core/Pool3D.js");
c("phone coarse starts balanced",pool.includes('pointer: coarse')&&pool.includes("rung: coarse ? 1 : 0"));
c("emergency draw skip >50ms",pool.includes("delta > 0.05")&&pool.includes("_emergencySkip"));
c("pocket return visual on",read("../../main3d.js").includes("visual: true"));
c("return rail on top rail (Step468 supersede)",BALL_RETURN.FLOOR_Y>0&&BALL_RETURN.LEDGE_TOP>0.33&&BALL_RETURN.SHADE_ALPHA===0);
console.log(`Step467: ${p} passed, ${f} failed`);process.exit(f?1:0);
