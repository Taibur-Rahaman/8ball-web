// ============================================================
// WAVE 27 GROUP A: Home Quick Match + Knockouts naming
// Run: node src/game3d/ui/tests/Wave27QuickMatchKnockoutsTest.js
// ============================================================

import { readFileSync } from "node:fs";
import LobbyView from "../LobbyView.js";
import { venueNameFontEm, TIMED_TILES } from "../HomeView.js";
import { modePrizeUnits, STAKE_TIERS }
    from "../../../match/StakeConfig.js";
import { makeDocument, allText, walk }
    from "./ProgressionUiTestSupport.js";

let passed = 0, failed = 0;
function check(name, cond, detail = "") {
    if (cond) { passed += 1; console.log(`  PASS  ${name}`); }
    else {
        failed += 1;
        console.log(`  FAIL  ${name}${detail ? "  " + detail : ""}`);
    }
}
const src = (p) => readFileSync(
    new URL(p, import.meta.url), "utf8");

console.log("\nWAVE 27 QUICK MATCH + KNOCKOUTS\n");

// A. Venue-name scaling: long names shrink, never ellipsis.
check("A1 Manhattan scales below the base size",
    venueNameFontEm("Manhattan") < 1.4 &&
    venueNameFontEm("Manhattan") >= 0.95,
    String(venueNameFontEm("Manhattan")));
check("A2 short names keep the base size",
    venueNameFontEm("Rio") === 1.4 &&
    venueNameFontEm("London") === 1.4);
check("A3 Las Vegas scales like Manhattan",
    venueNameFontEm("Las Vegas") ===
    venueNameFontEm("Manhattan"));
const homeSrc = src("../HomeView.js");
check("A4 QM/venue CSS has no ellipsis cut",
    !/\.qm[^{]*\{[^}]*ellipsis/.test(homeSrc) &&
    homeSrc.includes(".px .vc .h{white-space:nowrap"));

// B. Quick Match tile on the real home, real figures.
const played = [];
const lobby = new LobbyView({
    authClient: { userId: "u-27", logout() {} },
    document: makeDocument(),
    onNavigate: () => {},
    onPlay: (fee, tier) => played.push([fee, tier.id]),
    onTournamentPlay: () => {}
});
const home = lobby._protoHome;
const refs = home.refs;
check("B1 Quick Match tile exists beside Play special/Practice",
    Boolean(refs.quickButton) &&
    refs.quickButton.className.includes("qm") &&
    allText(home.element).includes("Quick match") &&
    allText(home.element).includes("Play special") &&
    allText(home.element).includes("Practice"));
check("B2 default venue is London, entry 1, win 1.80 (1.8x)",
    refs.quickVenueEl.textContent.includes("London") &&
    refs.quickVenueEl.textContent.includes("Entry 1") &&
    refs.quickWinEl.textContent === "1.80",
    `${refs.quickVenueEl.textContent} ` +
    `${refs.quickVenueEl.textContent} ` +
    `${refs.quickWinEl.textContent}`);
check("B3 win equals modePrizeUnits(entry, 2) exactly",
    modePrizeUnits(STAKE_TIERS[0].entryFeeUnits, 2) ===
    1_800_000);
check("B4 no invented playing counter without activity",
    refs.quickLiveEl.textContent === "" &&
    !allText(home.element).includes("412"));

// C. Real activity count appears only from the server answer.
lobby._activity = new Map([
    [`2:${STAKE_TIERS[0].entryFeeUnits}`,
        { playing: 3, waiting: 1 }]
]);
lobby._renderActivity();
check("C1 real activity shows playing/waiting",
    refs.quickLiveEl.textContent ===
    "3 playing here · 1 waiting",
    refs.quickLiveEl.textContent);
lobby._activity = null;
lobby._renderActivity();
check("C2 count omitted again with no answer",
    refs.quickLiveEl.textContent === "");

// D. One tap queues through the same guarded onPlay path.
lobby.setPlayEnabled(true);
refs.quickButton.click();
check("D1 tap queues 1 on 1 at the default venue via onPlay",
    played.length === 1 &&
    played[0][0] === STAKE_TIERS[0].entryFeeUnits &&
    played[0][1] === "london",
    JSON.stringify(played));
refs.quickButton.click();
check("D2 double tap cannot queue twice (room debounce)",
    played.length === 1);

// E. Knockouts naming, routes/ids untouched.
check("E1 home timed tile says KNOCKOUTS",
    TIMED_TILES.some((t) => t.title === "KNOCKOUTS" &&
        t.id === "tournament"));
check("E2 home side tile says Knockouts, not Tournaments",
    allText(home.element).includes("Knockouts") &&
    !allText(home.element).includes("Tournaments"));
for (const [file, label] of [
    ["../TournamentLobbyView.js", "lobby"],
    ["../TournamentDetailView.js", "detail"],
    ["../TournamentJoinDialog.js", "join"],
    ["../TournamentResultView.js", "result"],
    ["../TournamentOverlay.js", "overlay"],
    ["../TournamentBracket.js", "bracket"]
]) {
    const text = src(file);
    check(`E3 ${label}: no user-facing Tournament label`,
        !/"[^"\n]*\b[Tt]ournaments?\b[^"\n]*"/.test(
            text.replace(/pool3d-tournament[-\w]*/g, "")
                .replace(/\.\.\/\.\.\/tournament\//g, "")
                .replace(/\btournaments?\./g, "")
                .replace(/"\[tournament\][^"\n]*"/g, "")
                .replace(/Tournament(Client|Bracket|LobbyView|DetailView|Session)/g, "")));
}
check("E4 bracket heading is Knockout bracket",
    src("../TournamentDetailView.js")
        .includes('"Knockout bracket"'));
check("E5 server route/id names unchanged in LobbyView",
    src("../LobbyView.js").includes('id: "tournament"'));

console.log(`\n${passed} passed, ${failed} failed\n`);
process.exit(failed ? 1 : 0);
