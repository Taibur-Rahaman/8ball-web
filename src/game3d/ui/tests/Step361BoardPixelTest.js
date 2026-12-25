// Step361 pixel round7: landscape At-the-table vs Claude
// spec (claude-139 at-the-table.landscape.json). Geometry:
// step361-qa before/after (fixtures, not live): self card
// 16,7 263.5x44 -> 10,7 235x44 [spec 10,7 234.1x44],
// status x187 -> name-right+6, bubble x357.7 -> 353
// [352.5], callout centre y215 -> 206 [tableNorm .4601].
// Run: node src/game3d/ui/tests/Step361BoardPixelTest.js
import { readFileSync } from "node:fs";
let passed = 0, failed = 0;
function check(name, cond) {
    if (cond) { passed += 1; console.log(`  PASS  ${name}`); }
    else { failed += 1; console.log(`  FAIL  ${name}`); }
}
const read = (rel) => readFileSync(new URL(rel, import.meta.url), "utf8");
console.log("\nSTEP 361 BOARD PIXEL ROUND7\n");
const th = read("../arenaTheme.js");
// Step385E appends its own block after this one; slice to it.
const block = th.slice(th.indexOf("Step361 board pixel round7"),
    th.indexOf("Step385E board/newer pixel audit"));
check("A1 landscape-only block (portrait untouched)",
    block.includes(
        "@media (orientation:landscape) and (max-height:520px)") &&
    !block.includes("orientation:portrait"));
check("A2 cards two flex rows beside absolute avatar",
    block.includes("display:flex;flex-wrap:wrap") &&
    block.includes(".p3d-player__avatar{position:absolute;left:3px;top:3px}") &&
    block.includes("padding:4px 10px 5px 46px"));
check("A3 spec card widths 235/247 (234.1/246.4 + wrap guard)",
    block.includes("width:235px;max-width:235px") &&
    block.includes("width:247px;max-width:247px"));
check("A4 opp mirrored row-reverse, avatar right",
    block.includes("flex-direction:row-reverse") &&
    block.includes("padding:4px 46px 5px 10px"));
check("A5 row order name/status/chips/group, chips 117",
    block.includes(".p3d-player__name{order:1;flex:0 1 auto") &&
    block.includes(".p3d-player__status{order:2") &&
    block.includes(".p3d-player__chips{order:3;flex:0 0 117px}") &&
    block.includes(".p3d-player__row{order:4}"));
check("A6 stale left:6px offset cleared, cards flush",
    block.includes(".p3d-player{left:auto;right:auto") &&
    block.includes("margin-left:0!important") &&
    block.includes("margin-right:0!important"));
check("B1 bubble/strip slot between cards, not screen centre",
    block.includes(".p3d-emote__bubble{left:calc(50% - 69px);transform:none}") &&
    block.includes(".p3d-strip{left:calc(50% - 69px);transform:none"));
check("B2 bubble entrance has no -50% translate in L",
    block.includes(".p3d-emote__bubble--on{animation-name:fm-bubble-p}"));
check("B3 callout centre to tableNorm y .4601",
    block.includes(".p3d-banner{top:calc(46% - 9px)}"));
check("C1 card entrance still in L (spec: board still)",
    block.includes(".p3d-player:first-child{margin-left:0!important;animation:none}") &&
    block.includes(".p3d-player:last-child{margin-right:0!important;animation:none}"));
check("D1 deliberate kept: SHOOT/power/fineaim rules intact",
    th.includes(".p3d-shoot{right:34px;bottom:8px;width:64px") &&
    th.includes(".p3d-power{right:51px;top:132px;width:30px;height:194px") &&
    th.includes("p3d-fineaim__btn--zoom"));
console.log(`\n${passed} passed, ${failed} failed\n`);
process.exit(failed ? 1 : 0);
