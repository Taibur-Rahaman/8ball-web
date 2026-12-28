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
// Step 289 (2026-12-22): the prototype QM/venue-chip
// classes (qm/vc family) have no DOM creator in the Final
// home, so their CSS was proven dead and removed whole -
// stronger than the old no-ellipsis pin.
check("A4 dead QM/venue-chip CSS stays removed",
    !/\.qm[\s{:.]/.test(homeSrc) &&
    !homeSrc.includes(".px .vc "));

// B. Step 214 Final Home: hero entry-from/tables, mode
// tiles, no Quick Match tile / format seg (mode-before-
// table: PLAY NOW opens choose-table, never queues).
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
check("B1 mode tiles CHALLENGE/KNOCKOUTS/PRACTICE",
    ["CHALLENGE", "KNOCKOUTS", "PRACTICE",
        "PLAY 1v1", "PLAY NOW"]
        .every((l) => allText(home.element).includes(l)) &&
    !allText(home.element).includes("Quick match"));
check("B2 entry from cheapest tier, 16 tables, demo copy",
    refs.heroEntryEl.textContent.includes("1") &&
    refs.heroEntryEl.textContent.includes("USDT") &&
    refs.heroTablesEl.textContent.includes("16 tables") &&
    // Step424B: pot/fee copy is a real-money promise; at boot
    // (rails unknown = money OFF) the hero says demo beta.
    refs.heroSubEl.textContent.includes("Demo beta") &&
    !refs.heroSubEl.textContent.includes("pot"),
    `${refs.heroEntryEl.textContent} ` +
    `${refs.heroTablesEl.textContent} ` +
    `${refs.heroSubEl.textContent}`);
lobby.setMoneyRails({ depositsEnabled: true,
    payoutsEnabled: true, demoTopupEnabled: false });
check("B2b fee copy returns only when both rails open",
    refs.heroSubEl.textContent.includes("10% fee"),
    refs.heroSubEl.textContent);
lobby.setMoneyRails({ depositsEnabled: false,
    payoutsEnabled: false, demoTopupEnabled: true });
check("B3 win equals modePrizeUnits(entry, 2) exactly",
    modePrizeUnits(STAKE_TIERS[0].entryFeeUnits, 2) ===
    1_800_000);
check("B4 no invented counters at boot",
    !allText(home.element).includes("412") &&
    refs.chatOnlineEl.textContent === "");

// C. PLAY NOW opens play-setup; it does not queue a match.
lobby.setPlayEnabled(true);
refs.heroEl.click();
check("C1 PLAY NOW opens choose-table, no queue",
    lobby.protoPopups.isOpen("play-setup") &&
    played.length === 0,
    JSON.stringify(played));
lobby.protoPopups.closeAll();
refs.knockoutsTile.click();
// Step454F (Sir): direct to Knockout Choose, no
// PLAY SPECIAL intermediate.
check("C2 KNOCKOUTS tile opens choose directly",
    lobby.protoPopups.isOpen("play-setup") &&
    !lobby.protoPopups.isOpen("special") &&
    lobby.currentMode().size === 4 &&
    played.length === 0);
lobby.protoPopups.closeAll();

// E. Knockouts naming, routes/ids untouched.
check("E1 home timed tile says KNOCKOUTS",
    TIMED_TILES.some((t) => t.title === "KNOCKOUTS" &&
        t.id === "tournament"));
check("E2 home tile says KNOCKOUTS, not Tournaments",
    allText(home.element).includes("KNOCKOUTS") &&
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
