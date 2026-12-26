// Step359 pixel round5: Knockouts wide heading clipped
// under fixed topbar + tab label clip + name overflow;
// Challenges/Ranks/Lounge/Search L clip fixes.
// Geometry: step359-qa (fixtures, not live).
// Run: node src/game3d/ui/tests/Step359PixelRound5Test.js
import { readFileSync } from "node:fs";
let passed = 0, failed = 0;
function check(name, cond) {
    if (cond) { passed += 1; console.log(`  PASS  ${name}`); }
    else { failed += 1; console.log(`  FAIL  ${name}`); }
}
const read = (rel) => readFileSync(new URL(rel, import.meta.url), "utf8");
console.log("\nSTEP 359 PIXEL ROUND5\n");
const ko = read("../TournamentLobbyView.js");
check("A1 wide heading clear of topbar",
    ko.includes("@media (min-width:1100px){\n .px.b328-ko .pt{padding-top:108px}"));
check("A2 tab labels centred, not clipped",
    ko.includes(".b328-ko__tab{text-align:center}"));
check("A3 featured name fits art",
    ko.includes("max-width:246px") && ko.includes("text-overflow:ellipsis"));
        // Step420D: WINNER GETS is the server's net figure
        // (winnerGetsUnits, when full); without it the cell
        // falls back to the honest PRIZE POOL label/figure.
        // Nothing is derived client-side.
check("A4 winner-gets server figure, pool fallback kept",
    ko.includes("tournament.winnerGetsUnits") &&
    ko.includes('winner !== null ? "WINNER GETS" : "PRIZE POOL"'));
const ch = read("../ChallengesBoard.js");
check("B1 Challenges L foot space for fixed NEW button",
    ch.includes(".px.b328-chal .pbd{padding-bottom:128px}"));
const rk = read("../LeaderboardView.js");
check("C1 Ranks L last row clear of nav",
    rk.includes(".px.p3d-board .pbd{padding-bottom:96px}"));
const lo = read("../missingScreensShared.js");
check("D1 Lounge L left edge clear",
    lo.includes(".ms-screen-lounge .ms-wrap{padding-left:22px}"));
const se = read("../ProtoVenues.js");
check("E1 Search L radar clear of left edge",
    se.includes('.p3d-mm[data-found="0"] .p3d-mm-hero{margin-left:72px}'));
console.log(`\n${passed} passed, ${failed} failed\n`);
process.exit(failed ? 1 : 0);
