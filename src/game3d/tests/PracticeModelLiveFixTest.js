// Live-fix pins 18 Dec: HUD label/exit, refusal retry, bank feasibility, copy.
import fs from "node:fs"; import path from "node:path";
import { fileURLToPath } from "node:url";
import { displaySeatName } from "../ui/HudModel.js";
import { bankCandidates } from "../practice/PracticeAI.js";
import { hudSafeArea } from "../camera/hudSafeArea.js";
const HERE=path.dirname(fileURLToPath(import.meta.url));
const read=r=>fs.readFileSync(path.join(HERE,r),"utf8");
let p=0,f=0; const check=(n,c)=>{c?p++:f++;console.log((c?" PASS ":" FAIL ")+n)};
check("L1 MODEL HARD seat name unmasked",displaySeatName("MODEL HARD",2,1)==="MODEL HARD");
check("L2 practice tag + forced EXIT in HUD",/p3d-practice-tag/.test(read("../ui/GameplayHUD.js"))&&/p3d-hud--practice \.p3d-hud__exit/.test(read("../ui/GameplayHUD.js")));
check("L3 Escape opens practice exit",/Escape/.test(read("../ui/GameplayHUD.js")));
check("L4 refusal retry bounded in PracticeMatch",/_refusals <= 5/.test(read("../practice/PracticeMatch.js")));
check("L5 pocket copy kind-aware",/this\.kind === "eight"/.test(read("../ui/PocketCallUI.js")));
check("L6 desktop safe area reserves controls",hudSafeArea(1920,1008).right>=64&&hudSafeArea(1920,1008).left>=64);
const table={cue:{x:0,z:-1},balls:[{number:1,x:0.4,z:1.2},{number:8,x:-1,z:2.5}],targets:[1],group:"SOLIDS",isBreak:false,eightOn:false};
const banks=bankCandidates(table,0,-1,{sigmaDeg:0.1});
check("L7 banks feasible only (chance/cut/english)",banks.every(b=>b.chance>0.30&&b.cut<=40*Math.PI/180+1e-9&&b.englishX===0),JSON.stringify(banks.map(b=>[b.chance,b.cut])));
console.log(`\n${p} passed, ${f} failed`); process.exit(f?1:0);
