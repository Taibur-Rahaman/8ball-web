// Board HUD: B4 (Sir 18 Dec) superseded by FinalMatch header
// (Sir 22 Dec 23:02, Batch F). Pins follow the design he approved.
import { readFileSync } from "node:fs";
let passed=0,failed=0;const check=(n,c)=>{c?passed++:failed++;console.log(`  ${c?"PASS":"FAIL"}  ${n}`);};
const hud=readFileSync(new URL("../GameplayHUD.js",import.meta.url),"utf8");
const pow=readFileSync(new URL("../AimPowerUI.js",import.meta.url),"utf8");
const spin=readFileSync(new URL("../CueBallEnglishUI.js",import.meta.url),"utf8");
console.log("\nBOARD B4 HUD\n");
check("B1 rounded green-black seat cards, lime active (FinalMatch)",hud.includes("border-radius:16px;background:linear-gradient(180deg,#20291a,#0d120d)")&&hud.includes(".p3d-player--active{border-color:#C6FF5A"));
check("B2 shot seconds in active card, centre clock retired visually",hud.includes("` · ${seconds} s`")&&hud.includes(".p3d-hud__players .p3d-turnclock{display:none}")&&hud.includes("insertBefore(this.turnClockEl"));
// Step438 (2026-12-27): EXIT label is plain "EXIT" now (arrow dropped in a later HUD round); phrases button + aria label unchanged.
check("B3 EXIT pill + phrases buttons, both orientations",hud.includes('el("button", "p3d-btn p3d-hud__exit", "EXIT")')&&hud.includes("p3d-hud__phrases")&&hud.includes("Phrases and emotes"));
check("B4 level badge + setter",hud.includes("p3d-player__level")&&hud.includes("setSeatLevels"));
check("B5 FinalMatch rails: portrait spin+power right, landscape spin left",pow.includes("FINAL MATCH RAILS")&&spin.includes("FINAL MATCH RAILS"));
check("B6 bottom strip + practice tag kept",hud.includes(".px.p3d-hud .p3d-strip{")&&hud.includes(".p3d-practice-tag"));
check("B7 Escape exit sheet all modes",hud.includes('e.key === "Escape" &&')&&!hud.includes('e.key === "Escape" && this._practice'));
console.log(`\n${passed} passed, ${failed} failed`);process.exit(failed?1:0);
