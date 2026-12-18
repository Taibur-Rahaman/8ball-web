// B4 match HUD (Sir 18 Dec 2026): Claude merged prototype board.
import { readFileSync } from "node:fs";
let passed=0,failed=0;const check=(n,c)=>{c?passed++:failed++;console.log(`  ${c?"PASS":"FAIL"}  ${n}`);};
const hud=readFileSync(new URL("../GameplayHUD.js",import.meta.url),"utf8");
const pow=readFileSync(new URL("../AimPowerUI.js",import.meta.url),"utf8");
const spin=readFileSync(new URL("../CueBallEnglishUI.js",import.meta.url),"utf8");
console.log("\nBOARD B4 HUD\n");
check("B1 cut-corner long cards, lime active",hud.includes("clip-path:polygon(12px 0")&&hud.includes("inset 0 0 0 2px #C6FF5A"));
check("B2 central circular conic timer",hud.includes("conic-gradient(#C6FF5A var(--left")&&hud.includes("insertBefore(this.turnClockEl"));
check("B3 pause II + phrases buttons",hud.includes('"❚❚"')&&hud.includes("p3d-hud__phrases")&&hud.includes("Phrases and emotes"));
check("B4 level badge + setter",hud.includes("p3d-player__level")&&hud.includes("setSeatLevels"));
check("B5 power left, spin right",pow.includes("left: calc(44px")&&spin.includes("right: 44px; left: auto;"));
check("B6 bottom strip + practice tag kept",hud.includes(".px.p3d-hud .p3d-strip{")&&hud.includes(".p3d-practice-tag"));
check("B7 Escape exit sheet all modes",hud.includes('e.key === "Escape" &&')&&!hud.includes('e.key === "Escape" && this._practice'));
console.log(`\n${passed} passed, ${failed} failed`);process.exit(failed?1:0);
