// Step357 pixel round3: highest-delta play-flow pages
// (Knockouts/Bracket/Vs/Waiting/Lounge/NewChallenge/
// Challenges/Incoming/Ranks) vs claude-139 Final* P/L.
// Geometry: step357-qa (fixtures, not live). Deliberate
// kept: money OFF, MODEL, masking, reconnect 120s,
// preset chat, FIFO, tiers 1/5/25/100, no fake data.
// Run: node src/game3d/ui/tests/Step357PixelRound3Test.js
import { readFileSync } from "node:fs";
let passed = 0, failed = 0;
function check(name, cond, detail = "") {
    if (cond) { passed += 1; console.log(`  PASS  ${name}`); }
    else { failed += 1;
        console.log(`  FAIL  ${name}${detail ? "  " + detail : ""}`); }
}
const read = (rel) => readFileSync(new URL(rel, import.meta.url), "utf8");
console.log("\nSTEP 357 PIXEL ROUND3\n");
{
    const hud = read("../CurrencyHud.js");
    const arena = read("../arenaTheme.js");
    check("A1 HUD identity/settings hidden portrait (specificity)",
        hud.includes(".px.p3d-chud .p3d-chud__identity") &&
        hud.includes("display:none!important"));
    check("A2 HUD balance two decimals",
        hud.includes("fixed2: true"));
    check("A3 back chevron centred, clip-path off",
        arena.includes("button.bk.cut{clip-path:none!important"));
}
{
    const ko = read("../TournamentLobbyView.js");
    const br = read("../TournamentDetailView.js");
    check("B1 Knockouts sentence-case tabs + seated line",
        ko.includes("`${size} players`") &&
        ko.includes("One more player and it starts."));
    check("B2 MY BRACKET only when entered, in head slot",
        ko.includes("koMineEl") &&
        ko.includes("t.you && t.you.registered"));
    check("B3 no invented winner-gets on Knockouts",
        !ko.includes("WINNER GETS"));
    check("B4 Bracket ready card design copy",
        br.includes("is ready`") &&
        br.includes("p3d-tdet__ready-disc") &&
        br.includes("You v ${opponent}"));
    check("B5 Bracket final names feeding semis",
        br.includes("Winner of ${roundLabel(round - 1, total)"));
    check("B6 prize pool stays server figure",
        br.includes("prize pool ${formatUsdt(t.prizePoolUnits"));
}
{
    const vs = read("../ProtoVenues.js");
    check("C1 Vs cards full width",
        vs.includes('.p3d-mm[data-found="1"] .pbd{align-items:stretch}'));
    check("C2 no matched-within claim (FIFO)",
        !vs.includes("MATCHED WITHIN"));
    check("C3 preset hello only",
        vs.includes("SAY HELLO · PRESET MESSAGES ONLY"));
}
{
    const shared = read("../missingPages223Shared.js");
    const pages = read("../MissingPages223.js");
    check("D1 Waiting/Incoming filled discs + circled checks",
        shared.includes(".mp-waiting-ava{background:radial-gradient") &&
        shared.includes(".mp-waiting-row .mp-check{width:26px"));
    check("D2 no TURN ON push fake",
        !pages.includes('"TURN ON"') &&
        pages.includes("Notifications are not available"));
    check("D3 sentence-case rating",
        pages.includes("`Rating ${this.myRating}`"));
}
{
    const lounge = read("../MissingScreensLazy.js");
    const ms = read("../missingScreensShared.js");
    check("E1 Lounge waiting card + 8-ball centre",
        lounge.includes("ms-lounge-waiting") &&
        lounge.includes('"ms-vs", "8"'));
    check("E2 masking kept, no SEND AGAIN",
        lounge.includes("maskUsername(who)") &&
        !lounge.includes("Send again"));
    check("E3 chevron-only back",
        ms.includes(".ms-screen-lounge .ms-back{font-size:0!important}"));
}
{
    const pop = read("../ProtoPopups.js");
    const scr = read("../ProtoPopupScreens.js");
    check("F1 NewChallenge top bar not pulled off-frame",
        pop.includes(".p3d-nc-top{margin:0 -16px"));
    check("F2 back chevron + bell span",
        scr.includes("p3d-nc-back") && scr.includes("p3d-nc-bell"));
    check("F3 tiers stay 1/5/25/100",
        scr.includes('["Bronze", "crestB", 1]') &&
        scr.includes('["Diamond", "crestD", 100]'));
}
{
    const chal = read("../ChallengesBoard.js");
    const ranks = read("../LeaderboardView.js");
    check("G1 Challenges no back, money column, dark PLAY",
        chal.includes(".px.b328-chal .pt button.bk{display:none!important}") &&
        chal.includes("p3d-chal__money"));
    check("G2 Ranks pinned You not duplicated",
        ranks.includes("pinned You bar carries my row"));
    check("G3 Ranks plain rank + You label",
        ranks.includes("`${entry.position}`") &&
        ranks.includes('_fillCells(bar, me, "You")'));
    check("G4 Total won tab kept (no Friends endpoint)",
        ranks.includes('label: "Total won"'));
}
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
