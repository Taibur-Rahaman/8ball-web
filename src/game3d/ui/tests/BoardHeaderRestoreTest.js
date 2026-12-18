// Board header restore (Sir, 18 Dec 2026): original pre-Wave-26
// header - rounded gold player cards, circular avatar, pill clock.
// Run: node src/game3d/ui/tests/BoardHeaderRestoreTest.js
import { readFileSync } from "node:fs";
let passed = 0, failed = 0;
const check = (n, c) => { c ? passed++ : failed++;
    console.log(`  ${c ? "PASS" : "FAIL"}  ${n}`); };
const hud = readFileSync(new URL("../GameplayHUD.js", import.meta.url), "utf8");
console.log("\nBOARD HEADER RESTORE\n");
check("H1 no prototype override on player cards",
    !hud.includes(".px.p3d-hud .p3d-player"));
check("H2 no prototype conic-ring clock override",
    !hud.includes(".px.p3d-hud .p3d-turnclock") &&
    !hud.includes("conic-gradient(#C6FF5A var(--left"));
check("H3 original rounded gold card present",
    hud.includes("border-radius: 10px;") &&
    hud.includes("border: 1px solid rgba(196, 160, 92, 0.22)"));
check("H4 original circular avatar + pill clock present",
    hud.includes(".p3d-player__avatar") &&
    hud.includes("border-radius: 999px;"));
check("H5 header buttons restored brown/gold, no clip",
    hud.includes("button.p3d-btn.p3d-hud__exit") &&
    hud.includes("background: rgba(92, 64, 38, 0.85)") &&
    hud.includes("clip-path: none;"));
check("H6 MODEL practice tag + forced EXIT kept",
    hud.includes(".p3d-practice-tag") &&
    hud.includes(".p3d-hud--practice .p3d-hud__exit"));
check("H7 pause/reconnect proto surfaces kept",
    hud.includes(".px.p3d-hud .p3d-over__card") &&
    hud.includes(".px.p3d-hud .p3d-connection"));
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
