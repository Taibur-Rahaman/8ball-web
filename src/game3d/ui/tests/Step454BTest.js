// Step454B cycle22 batch B pin: board/phone/gameplay.
// Self-found on merged Step453 (live 79ac5356):
// 1. FINE AIM three buttons in an 86/80px column shrank to
//    ~26px tall tap targets; power track foot hid behind it
//    on tall portrait phones.
// 2. Chat keyboard shrink re-resolved Auto orientation:
//    short portrait (375x667 -> 375x360) flipped the whole
//    screen to landscape mid-typing; forced-rotated fallback
//    dims shrank to keyboard height.
// 3. Rotated whole-screen: orbit drag read physical dx (wrong
//    axis) and power-pull room measured to the physical
//    bottom, shrinking full-power travel to the 90px floor.
import { readFileSync } from "node:fs";
import { editableFocused, localDeltaFor }
    from "../../camera/presentationOrientation.js";
import { QUALITY_RUNGS } from "../../core/qualityLadder.js";
import { PRACTICE_CAPTION, PRACTICE_LEVELS, PRACTICE_WIN_TARGET }
    from "../../practice/practiceLevels.js";
let passed=0,failed=0;const check=(n,c,d="")=>{c?passed++:failed++;
 console.log(`  ${c?"PASS":"FAIL"}  ${n} ${c?"":d}`);};
const read=p=>readFileSync(new URL(p,import.meta.url),"utf8");
const fine=read("../FineAim.js"),aim=read("../AimPowerUI.js"),
 input=read("../../gameplay/InputController3D.js"),
 main=read("../../main3d.js"),
 pres=read("../../camera/presentationOrientation.js"),
 cue=read("../../gameplay/CueController3D.js"),
 pocket=read("../PocketCallUI.js");
check("fine aim stack 118/112px buttons flex (454B)",
 fine.includes("Step454B: three buttons")&&
 fine.includes("height:118px!important")&&
 fine.includes("height:112px!important")&&
 fine.includes(".p3d-fineaim__btn{flex:1 1 0;min-height:0}"));
check("power track ends above fine stack, bh-keyed (454B)",
 aim.includes("Step454B: power track ends above")&&
 aim.includes("var(--s449-bh,600px) - 288px")&&
 aim.includes("var(--s449-bh,400px) - 268px"));
check("rotated fine/power mirror taller stack (454B)",
 pres.includes("p3d-app-rotated-to-landscape .p3d-fineaim.p3d-fineaim")&&
 pres.includes("height:112px!important}")&&
 pres.includes("var(--s449-bh) - 124px"));
check("keyboard shrink cannot flip orientation (454B)",
 main.includes("editableFocused(document)")&&
 main.includes("chat keyboard up - the shrink is not a")&&
 main.includes('document.addEventListener("focusout"')&&
 editableFocused({activeElement:{tagName:"INPUT"}})===true&&
 editableFocused({activeElement:{tagName:"BUTTON"}})===false&&
 editableFocused({activeElement:null})===false&&
 editableFocused(null)===false);
check("orbit drag in app-local axes (454B)",
 input.includes("localDeltaFor(this.element")&&
 input.includes("local.x * ORBIT_SENSITIVITY"));
check("power pull room along pull axis (454B)",
 aim.includes("appRotationDegrees(this.root)")&&
 aim.includes("room = this._startX - PULL_BOTTOM_MARGIN"));
check("localDelta rotation math intact",
 (()=>{const el={closest:()=>({dataset:{p3dRotatedTo:"landscape"}})};
  const d=localDeltaFor(el,10,4);return d.x===4&&d.y===-10;})());
check("cue above rail, pocket rings phone scale",
 cue.includes("MIN_VISIBLE_LENGTH: 0.62")&&
 cue.includes("renderOrder = 950")&&
 pocket.includes("MAX_MARKER = 58"));
check("DPR caps not blurry",
 QUALITY_RUNGS.map(r=>r.pixelRatioCap).join()==="2.5,2,1.75,1.5");
check("practice caption/levels 30/50/70",
 PRACTICE_CAPTION==="Practice vs the computer"&&
 PRACTICE_LEVELS.map(l=>l.label).join()==="Easy,Medium,Hard,Human Model"&&
 PRACTICE_WIN_TARGET.MODEL_EASY===0.30&&
 PRACTICE_WIN_TARGET.MODEL_MEDIUM===0.50&&
 PRACTICE_WIN_TARGET.MODEL_HARD===0.70);
console.log(`\nSTEP454B ${passed}/${passed+failed}`);
if(failed)process.exit(1);
