import { readFileSync } from "node:fs";
let passed=0,failed=0;
const check=(n,c)=>{if(c){passed++;console.log("  PASS  "+n)}else{failed++;console.error("  FAIL  "+n)}};
const read=p=>readFileSync(new URL(p,import.meta.url),"utf8");
const currency=read("../CurrencyHud.js");
const hud=read("../GameplayHUD.js");
const spin=read("../CueBallEnglishUI.js");
const pocket=read("../PocketCallUI.js");
console.log("\nBOARD RESPONSIVE / HUD COLLISION\n");
// Live blank B4 HUD 18 Dec: CurrencyHud shared GameplayHUD's
// STYLE_ID and root class; its .p3d-hud{display:none} hid the
// match HUD and its stylesheet suppressed GameplayHUD's.
check("R1 CurrencyHud style id distinct",/pool3d-currency-hud-style/.test(currency)&&!/pool3d-hud-style/.test(currency));
check("R2 CurrencyHud no bare p3d-hud class",!/p3d-hud/.test(currency));
check("R3 GameplayHUD explicit display block",/\.px\.p3d-hud\{display:block\}/.test(hud));
check("R4 inactive still hides HUD",/\.p3d-hud\.p3d-hud--inactive \{\s*display: none;/.test(hud));
// The row FOLLOW/DRAW/LEFT/RIGHT/CENTRE lay over the table: out 2 Jan 2027.
const sheets=["../arenaTheme.js","../missingScreensShared.js","../phone-fixes.css","../../camera/presentationOrientation.js"];
check("R5 no spin row in the control or any stylesheet",![spin,...sheets.map(read)].some(s=>/p3d-english(__preset|--presets)/.test(s)));
check("R6 spin takes a finger 14px outside the ball",/\.p3d-english--interactive::after \{[^}]*inset: -14px;/.test(spin));
check("R7 called chip above presets desktop",/bottom: calc\(204px/.test(pocket));
check("R8 called chip above presets phone",/bottom: calc\(198px/.test(pocket));
check("R9 FinalMatch header exit+phrases present",/p3d-hud__exit/.test(hud)&&/p3d-hud__phrases/.test(hud));
check("R10 phone header targets 44px",/width:84px;height:44px/.test(hud)&&/width:44px;height:44px/.test(hud));
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed?1:0);
