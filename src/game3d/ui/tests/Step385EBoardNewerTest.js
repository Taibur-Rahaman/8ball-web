// Step385E board/newer pixel audit: worst measured mismatches
// vs claude-139 FinalMatchP/L geometry (layout/CSS only).
// Pins: P strip in chat-bubble slot (not full-width over EXIT),
// sound toggle off opponent card/avatar/WINNER, P SHOOT clear of
// FINE AIM, Leave sheet reachable in phone landscape, token
// deltas (name 13.5 P, prize ls, phrases ink, EXIT danger fill,
// group opacity, potted chip solid ghost ring).
// Run: node src/game3d/ui/tests/Step385EBoardNewerTest.js
import { readFileSync } from "node:fs";
let passed = 0, failed = 0;
function check(name, cond) {
    if (cond) { passed += 1; console.log(`  PASS  ${name}`); }
    else { failed += 1; console.log(`  FAIL  ${name}`); }
}
const th = readFileSync(new URL("../arenaTheme.js", import.meta.url), "utf8");
const block = th.slice(th.indexOf("Step385E board/newer pixel audit"));
console.log("\nSTEP385E BOARD/NEWER PIXEL FIXES\n");
check("A1 Step385E block present, after Step361 block",
    block.length > 0 &&
    th.indexOf("Step385E board/newer") > th.indexOf("Step361 board pixel"));
check("A2 P strip pinned to chat slot with !important",
    block.includes(".p3d-strip{left:88px!important;right:106px!important"));
check("A3 P SHOOT in 748 gap, clear of fine aim 651..747",
    block.includes(".p3d-shoot{top:748px;bottom:auto;height:34px"));
check("A4 sound moved P/L/wide off card, avatar and prize",
    block.includes(".p3d-sound{top:156px;left:10px") &&
    block.includes(".p3d-sound{top:10px;left:498px") &&
    block.includes(".p3d-sound{top:144px;right:26px"));
check("A5 Leave card capped + scrollable in landscape",
    block.includes(".p3d-exit .p3d-over__card{max-height:calc(100dvh - 16px);overflow-y:auto}"));
check("A6 token deltas: name 13.5, prize ls, phrases ink, EXIT fill",
    block.includes(".p3d-player__name{font-size:13.5px") &&
    block.includes(".p3d-hud__prize-amount{letter-spacing:normal}") &&
    block.includes(".p3d-hud__phrases{color:#EEF1E8;box-shadow:none}") &&
    block.includes("background:#1A0F0D"));
check("A7 group opacity + potted chip solid ghost ring",
    block.includes(".p3d-player__group{opacity:1}") &&
    block.includes(".p3d-chip--potted{border-style:solid}"));
check("A8 deliberate kept: no 90s reconnect, no money change in block",
    !/90 seconds|prizeUnits|winnerPayout/.test(block));
console.log(`\n${passed} passed, ${failed} failed\n`);
process.exit(failed ? 1 : 0);
