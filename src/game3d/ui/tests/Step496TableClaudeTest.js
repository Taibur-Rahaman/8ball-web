// Step496: Claude FinalMatch table same-to-same audit
// (claude-139 at-the-table spec + racked/play images vs the
// step494 tree at 390x844, 844x390, 1440x900).
// Gaps fixed: silver pocket plates on classic venues (Step455A
// wood plate repainted silver in applyDecor), cloth roundel side
// arcs, spots/head string dimmed
// under the cloth-art overlay, portrait sound icon in the heading
// corner, 42px spin ball, 50px stacked landscape EXIT, PC power
// track capped at 180px.
// Deliberate deltas kept: rotate hidden (Step460A), beside cards
// (board maximum), SHOOT/ZOOM, practice pill/heading, called
// pocket box in the right column, no money/fake anything.
// Run: node src/game3d/ui/tests/Step496TableClaudeTest.js
import { readFileSync } from "node:fs";
let passed = 0, failed = 0;
const check = (n, c) => { c ? passed++ : failed++;
    console.log(`  ${c ? "PASS" : "FAIL"}  ${n}`); };
const read = (p) => readFileSync(new URL(p, import.meta.url), "utf8");
const pool = read("../../table/PoolTable.js");
const mats = read("../../table/TableMaterials.js");
const rails = read("../../table/RailsAndCushions.js");
const rack = read("../../balls/RackUnderTable.js");
const phone = read("../phone-fixes.css");
const block = phone.slice(phone.indexOf("Step496 Claude FinalMatch"));

check("pocket caps wood below premium, brass above",
    pool.includes("Step496, Claude FinalMatch: wood runs") &&
    /goldTrim\s*\?\s*this\.materials\.brass\s*:\s*this\.materials\.railWood/
        .test(pool));
check("wood caps not dimmed by metal smoothing",
    rails.includes("Step496: wood caps") &&
    rails.includes("!(from.metalness > 0.4)) continue"));
// The owner wants his metal wire rack, not a tray. He asked for it on
// 2026-12-31, on 2027-01-01 (after Step496-499) and on 2027-01-02 at
// 09:18 (after the tray of 07:04). Ask him before you change this.
check("metal wire rack in the table's own trim, no tray",
    rack.includes("BallReturnWires") && rack.includes("materials.silver") && !rack.includes("BallReturnSlab"));
check("cloth roundel single ring, no side arcs",
    mats.includes("single faint circle") &&
    !mats.includes("bezierCurveTo(-75"));
check("spots/head string above cloth art, line readable",
    pool.includes("spot.renderOrder = 2") &&
    pool.includes("line.renderOrder = 2") &&
    pool.includes("lineMaterial.opacity = 0.30"));
check("portrait sound in row-2 rotate slot 40x38",
    block.includes(".p3d-fit--roomy .p3d-hud .p3d-sound") &&
    block.includes("right:54px!important;width:40px!important;" +
        "height:38px!important"));
check("spin ball Claude 46px portrait + beside",
    (block.match(/width:46px!important;height:46px!important/g) ||
        []).length === 2);
check("beside EXIT Claude 68px in a row",
    block.includes("width:68px!important;min-width:68px!important;" +
        "flex-direction:row!important"));
check("PC power track stretches, no 180px cap in block",
    block.includes(
        "height:max(76px,calc(var(--pcbh) - 336px))!important") &&
    !/height:min\(180px/.test(block));
check("no money/fake change in block",
    !/USDT|prizeText|winnerPayout|deposit/i.test(block));

console.log(`\nSTEP496 TABLE ${passed}/${passed + failed}`);
process.exit(failed ? 1 : 0);
