import { readFileSync } from "node:fs";
let passed=0,failed=0;
const check=(n,c)=>{if(c){passed++;console.log("  PASS  "+n)}else{failed++;console.error("  FAIL  "+n)}};
const read=p=>readFileSync(new URL(p,import.meta.url),"utf8");
const hud=read("../GameplayHUD.js"), chal=read("../ChallengesBoard.js"),
  pocket=read("../PocketCallUI.js"), scene=read("../../gameplay/GameplayScene.js"),
  main=read("../../main3d.js");
console.log("\nEXIT SHEET CLIPPING + CALLED POCKET CHIP\n");
// Live 18 Dec 19:56: ChallengesBoard .px .p3d-over__card (full-screen,
// padding 0) matched the HUD exit card -> edge-to-edge clipped sheet.
check("E1 challenges card scoped to tour root",/\.px\.p3d-tour \.p3d-over__card/.test(chal)&&!/^\.px \.p3d-over__card/m.test(chal));
check("E2 HUD overlay above HUD controls",/\.px\.p3d-hud \.p3d-over \{[^}]*z-index: 80/.test(hud));
check("E3 exit card centred max-width safe margins",/width: min\(440px, calc\(100vw - 32px\)\)/.test(hud));
check("E4 exit card padding + border-box",/\.px\.p3d-hud \.p3d-over__card \{[^}]*padding: clamp\(18px/.test(hud)&&/box-sizing: border-box; display: block/.test(hud));
check("E5 pause rows wrap",/\.p3d-pause__row \{[^}]*flex-wrap: wrap/.test(hud));
check("E6 pause values wrap not clip",/\.p3d-pause__value \{[^}]*overflow-wrap: anywhere/.test(hud));
check("E7 chip persistent flag",/setChipVisible\(visible\)/.test(pocket)&&/shown \|\| this\.chipVisible/.test(pocket));
check("E8 scene shows chip in match",/setChipVisible\(true\)/.test(scene));
check("E9 main hides chip off-match",/setChipVisible\(false\)/.test(main));
check("E10 honest not-called copy",/"Not called"/.test(pocket));
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed?1:0);
