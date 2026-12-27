// Step358 pixel round4: remaining highest deltas
// (Knockouts/Bracket/Vs/Waiting/Search/Lounge/
// NewChallenge/Challenges/Ranks) vs claude-139 Final* P/L.
// Geometry: step358-qa (fixtures, not live). Deliberate
// kept: money OFF DEPOSIT SOON, MODEL, masking, reconnect
// 120s, preset chat, FIFO, tiers 1/5/25/100, server prize
// pool, no fake data/prices/counters/push.
// Run: node src/game3d/ui/tests/Step358PixelRound4Test.js
import { readFileSync } from "node:fs";
let passed = 0, failed = 0;
function check(name, cond, detail = "") {
    if (cond) { passed += 1; console.log(`  PASS  ${name}`); }
    else { failed += 1;
        console.log(`  FAIL  ${name}${detail ? "  " + detail : ""}`); }
}
const read = (rel) => readFileSync(new URL(rel, import.meta.url), "utf8");
console.log("\nSTEP 358 PIXEL ROUND4\n");
{
    const ko = read("../TournamentLobbyView.js");
    check("A1 Knockouts segmented tab tray",
        ko.includes(".b328-ko__tabs{background:#10160f"));
    check("A2 art centred 274, not full width",
        ko.includes(".b328-ko__art{width:min(274px,100%)"));
    check("A3 SEATED label+count row in panel",
        ko.includes("cell:nth-child(3){grid-column:1/-1"));
    check("A4 L head/tabs right column, JOIN in frame",
        ko.includes(".px.b328-ko .pt{padding-left:61%}") &&
        ko.includes("align-self:flex-end"));
        // Step420D: WINNER GETS is the server's net figure
        // (winnerGetsUnits, when full); without it the cell
        // falls back to the honest PRIZE POOL label/figure.
        // Nothing is derived client-side.
    check("A5 winner-gets server figure, pool fallback kept",
        ko.includes("tournament.winnerGetsUnits") &&
        ko.includes('winner !== null ? "WINNER GETS" : "PRIZE POOL"'));
}
{
    const br = read("../TournamentDetailView.js");
    // Step438 (2026-12-27): selectors gained the .px.p3d-tdet
    // scope and the compact prize row is a 2-col grid now;
    // heading-hidden intent unchanged.
    check("B1 prize block one compact row, heading hidden",
        br.includes(".px.p3d-tdet .b328-prize-sec{display:none}") &&
        br.includes(
            ".px.p3d-tdet .pbd>.cut.pad.c{display:grid;" +
            "grid-template-columns:1fr 1fr"));
    check("B2 L list spans both columns, SF beside ready",
        br.includes('grid-template-areas:"hero hero" "you you" "list list"') &&
        br.includes(".p3d-tdet__list{margin-top:-88px}"));
    check("B3 subtitle money trimmed, pool server figure",
        br.includes("`entry ${formatUsdt(t.entryFeeUnits)}") &&
        br.includes("`winner gets ${formatUsdt(") && br.includes("t.winnerGetsUnits"));
}
{
    const vs = read("../ProtoVenues.js");
    check("C1 money trimmed whole, winner two decimals",
        vs.includes("u % 1000000 ? { fixed2: true } : {}"));
    check("C2 Search radar rings + cancel in L fold",
        vs.includes("0 0 0 69px rgba(198,255,90") &&
        vs.includes('.p3d-mm[data-found="0"] .p3d-mm-cancel{grid-row:4}'));
    check("C3 no rating-range / matched-within (FIFO)",
        !vs.includes("MATCHED WITHIN") &&
        !vs.includes("Rated "));
    check("C4 preset hello only, label sr-only in L",
        vs.includes("SAY HELLO · PRESET MESSAGES ONLY") &&
        vs.includes('.p3d-mm-hello .lb{position:absolute'));
}
{
    const shared = read("../missingPages223Shared.js");
    const pages = read("../MissingPages223.js");
    check("D1 Waiting L leave note right column under cancel",
        shared.includes(".mp-waiting-leave{grid-column:2;grid-row:7"));
    // Step421P0 re-baseline: TURN ON = real browser
    // permission; unsupported copy + push-not-open kept.
    check("D2 TURN ON real permission, no push fake",
        pages.includes('"TURN ON"') &&
        pages.includes("api.requestPermission()") &&
        pages.includes("Notifications are not available"));
}
{
    const ms = read("../missingScreensShared.js");
    const lounge = read("../MissingScreensLazy.js");
    check("E1 Lounge L ribbon pill auto-width centred",
        ms.includes(".ms-lounge-ribbon{grid-column:1/-1;grid-row:2;justify-self:center;width:auto}"));
    check("E2 Lounge L seats left, waiting/actions right",
        ms.includes(".ms-lounge-waiting{grid-column:2;grid-row:3") &&
        ms.includes(".ms-actions{grid-column:2;grid-row:4/6"));
    check("E3 masking kept, no SEND AGAIN",
        lounge.includes("maskUsername(who)") &&
        !lounge.includes("Send again"));
}
{
    const pop = read("../ProtoPopups.js");
    check("F1 NewChallenge compact rows, note clear of footer",
        pop.includes(".p3d-nc-friend{min-height:42px}") &&
        pop.includes(".p3d-nc .kv{padding:4px 0}"));
    check("F2 footer SEND only (Cancel hidden)",
        pop.includes('.df .b.q{display:none}'));
}
{
    const chal = read("../ChallengesBoard.js");
    check("G1 Challenges L grid minmax(0,1fr), no overflow",
        chal.includes("grid-template-columns:minmax(0,1fr) minmax(0,1fr)") &&
        chal.includes(".pbd>*{min-width:0}"));
}
{
    const ranks = read("../LeaderboardView.js");
    check("H1 Ranks back really hidden (tab page)",
        ranks.includes(".pt button.bk.cut{display:none}"));
    check("H2 blue active tab really paints (.tb)",
        ranks.includes(".pst .sg button.on") &&
        ranks.includes("background:#8ccbff"));
    check("H3 row pitch 49, pinned clear of last row",
        ranks.includes(".p3d-board__list{gap:0}") &&
        ranks.includes(".p3d-board__youslot{margin-top:10px}"));
    check("H4 Friends tab server order, Total won kept",
        ranks.includes('id: "friends", label: "Friends"') &&
        ranks.includes("sort=friends") &&
        ranks.includes("Total won"));
}
console.log(`\n${passed} passed, ${failed} failed\n`);
if (failed) process.exit(1);
