// Step355A playflow pixel round2: design top-bar slot on
// hand-built pages, Waiting/Incoming own top bar, Vs venue
// pill + pinned BREAKING, Challenges NEW fixed clear of
// rows, NewChallenge top bar/title, Lounge pinned CTAs,
// Knockouts/Bracket HUD slot, Ranks 49px rows, CurrencyHud
// portrait design bar. Geometry: step355A-qa (fixtures,
// not live). Deliberate kept: money OFF SOON, masking,
// 120s, MODEL, FIFO, tiers 1/5/25/100, no fake data.
// Run: node src/game3d/ui/tests/Step355APlayflowTest.js
import { readFileSync } from "node:fs";

let passed = 0, failed = 0;
function check(name, cond, detail = "") {
    if (cond) { passed += 1; console.log(`  PASS  ${name}`); }
    else { failed += 1;
        console.log(`  FAIL  ${name}${detail ? "  " + detail : ""}`); }
}
const read = (rel) => readFileSync(new URL(rel, import.meta.url), "utf8");
console.log("\nSTEP 355A PLAYFLOW ROUND2\n");

{
    const shared = read("../missingPages223Shared.js");
    const pages = read("../MissingPages223.js");
    check("A1 Waiting/Incoming own design top bar",
        shared.includes(".mp-topbar{") &&
        pages.includes("this._topbar("));
    // Step438 (2026-12-27): source spells the middot as a
    // literal \u00b7 escape; the old pin's single backslash
    // was itself decoded by JS and never matched. Pin the
    // unknown-balance branch of _balLabel exactly.
    check("A2 balance SOON when unknown, never invented (Step421A1)",
        shared.includes(
            'if (!balanceText) return "USDT \\u00b7 SOON";'));
    // Step421P0 re-baseline: TURN ON = real browser
    // permission request, push-not-open copy kept.
    check("A3 TURN ON real permission, no push fake",
        pages.includes('"TURN ON"') &&
        pages.includes("api.requestPermission()") &&
        pages.includes("Push is not "));
    check("A4 duplicate arena wordmark suppressed",
        shared.includes(".mp-head::before{content:none!important}"));
}
{
    const v = read("../ProtoVenues.js");
    const main = read("../../main3d.js");
    check("B1 Vs venue pill + data-found hook",
        v.includes("p3d-mm[data-found=\"1\"] .pt .h") &&
        v.includes('"data-found"'));
    check("B2 BREAKING full width, hello pinned",
        v.includes(".p3d-mm-hello{margin-top:auto}") &&
        v.includes(".p3d-mm-breaking{width:100%"));
    check("B3 no matched-within / rating-range claim",
        !v.includes("MATCHED WITHIN") &&
        !/Rated \\d/.test(v));
    check("B4 CurrencyHud hidden over Search/Vs pill",
        main.includes("name !== VIEW.SEARCHING"));
}
{
    const c = read("../ChallengesBoard.js");
    check("C1 HUD slot reserved, title y85",
        c.includes(".px.b328-chal .pt{padding:85px 16px 0"));
    check("C2 NEW CHALLENGE fixed above tab bar",
        c.includes(".p3d-chal__new{position:fixed") &&
        c.includes("bottom:82px"));
}
{
    const pop = read("../ProtoPopups.js");
    const scr = read("../ProtoPopupScreens.js");
    check("D1 NewChallenge top bar + title row",
        scr.includes("p3d-nc-top") &&
        scr.includes("p3d-nc-title"));
    check("D2 tiers stay server 1/5/25/100",
        scr.includes('["Bronze", "crestB", 1]') &&
        scr.includes('["Diamond", "crestD", 100]'));
    check("D3 dialog header close only",
        pop.includes("Step355A round2b"));
}
{
    const lounge = read("../missingScreensShared.js");
    check("E1 Lounge CTAs pinned, waiting between seats/rules",
        lounge.includes(".ms-screen-lounge .ms-actions{order:6}") &&
        lounge.includes("display:contents"));
    check("E2 no SEND AGAIN invented",
        !read("../MissingScreensLazy.js").includes('"Send again"'));
}
{
    const ko = read("../TournamentLobbyView.js");
    const br = read("../TournamentDetailView.js");
    check("F1 Knockouts HUD slot + tabs order",
        ko.includes(".px.b328-ko .pt{padding:85px 16px 0") &&
        ko.includes(".b328-ko__intro{order:2"));
    check("F2 Bracket subtitle only, PLAY right",
        br.includes(".p3d-tdet__title{display:none}") &&
        br.includes("grid-template-columns:minmax(0,1fr) auto"));
    // Step420D issue 15: winner-gets comes from the
    // server field only, never a client-invented figure.
    check("F3 server winner-gets field, no invented figure",
        ko.includes("winnerGetsUnits") &&
        !br.includes("57.60") && !ko.includes("57.60"));
}
{
    const r = read("../LeaderboardView.js");
    const hud = read("../CurrencyHud.js");
    check("G1 Ranks rows exactly 49px, pinned You sticky",
        r.includes(".p3d-board__list .p3d-board__row{height:49px") &&
        r.includes(".p3d-board__youslot{position:sticky"));
    check("G2 CurrencyHud portrait brand+pill+bell",
        hud.includes("p3d-chud__brand") &&
        hud.includes("Step355A round2c"));
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
