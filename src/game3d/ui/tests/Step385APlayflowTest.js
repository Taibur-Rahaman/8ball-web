// Step385A play-flow: Vs/Bracket/Search/Lounge/
// Challenges/Ranks/NewChallenge/Incoming/Waiting/
// Knockouts vs claude-139 Final geometry + tokens.css/
// motion.css. CSS-only token fixes; deliberate deltas
// kept (money OFF, tiers 1/5/25/100, FIFO, masking,
// MODEL, preset chat, no fake data).
// Geometry: step385A-qa (fixtures, not live).
// Run: node src/game3d/ui/tests/Step385APlayflowTest.js
import { readFileSync } from "node:fs";
let passed = 0, failed = 0;
function check(name, cond) {
    if (cond) { passed += 1; console.log(`  PASS  ${name}`); }
    else { failed += 1; console.log(`  FAIL  ${name}`); }
}
const read = (rel) => readFileSync(new URL(rel, import.meta.url), "utf8");
console.log("\nSTEP 385A PLAYFLOW\n");
const pv = read("../ProtoVenues.js");
check("A1 VS gold 58/800", pv.includes(
    ".p3d-mm-vs{color:#F7D250;font-size:58px;font-weight:800}"));
check("A2 preset chips 13/700 r18", pv.includes(
    "font:700 13px Barlow,sans-serif;border-radius:18px"));
check("A3 Search cancel ink-on-dark, not red", pv.includes(
    ".p3d-mm-cancel{color:#EEF1E8"));
check("A4 no matched-within claim (FIFO honesty)",
    !pv.includes("MATCHED WITHIN"));
const ch = read("../ChallengesBoard.js");
check("B1 section label lime ls1.76", ch.includes(
    "letter-spacing:1.76px;color:#C6FF5A"));
check("B2 buttons 18/800 r14 lime token", ch.includes(
    ".p3d-btn{font-size:18px;font-weight:800;letter-spacing:1.08px;border-radius:14px"));
const ko = read("../TournamentLobbyView.js");
check("C1 JOIN 18/800 lime token", ko.includes(
    ".p3d-tour__join{font-size:18px;font-weight:800"));
check("C2 server prize pool kept", ko.includes('"PRIZE POOL"'));
const br = read("../TournamentDetailView.js");
check("D1 status pills r8 ink", br.includes(
    ".tg.k{border-radius:8px;font-size:11.5px"));
const lo = read("../missingScreensShared.js");
check("E1 lounge timer 12/700 Barlow", lo.includes(
    ".ms-count{font:700 12px Barlow,sans-serif"));
check("E2 lounge chips r18 13/700", lo.includes(
    ".ms-lounge-chip{font:700 13px Barlow,sans-serif;border-radius:18px"));
const mp = read("../missingPages223Shared.js");
check("F1 countdown 800 + lime token buttons",
    mp.includes(".mp-count,.mp-vs,.mp-waiting-who{font-weight:800}")
    && mp.includes(".mp-btn--lime{background:linear-gradient(180deg,#D9FF8C"));
const nc = read("../ProtoPopups.js");
check("G1 stake Barlow 15/700, tiers untouched",
    nc.includes(".p3d-nc-stake{font:700 15px Barlow,sans-serif"));
const rk = read("../LeaderboardView.js");
check("H1 points Barlow 14/700 lime", rk.includes(
    ".p3d-board__rating{font:700 14px Barlow,sans-serif"));
console.log(`\n${passed} passed, ${failed} failed\n`);
process.exit(failed ? 1 : 0);
