// USERNAME MASKING (co-founder decision 12, 2026-12-13)
//
// During play the opponent shows as first-three-characters plus
// "###"; the player's own name stays whole. This suite guards
// the shared helper and the main in-match surfaces: the HUD
// seat cards (both directions), the searching screen, the
// quick-chat bubble and the timeout banner. Result cards, the
// bot seat and the pocket-call preview are pinned by source
// here and by their own re-baselined suites. The surfaces that
// must NOT mask (global chat, leaderboard, friends, profile,
// lobby, public bracket) are pinned as not importing the
// helper at all.
//
// Run: node src/game3d/tests/UsernameMaskingTest.js

import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { maskUsername } from "../../../shared/identity/maskUsername.js";
import GameRules from "../game/GameRules.js";
import {
    applySeatNames,
    buildHudModel,
    displaySeatName,
    timeoutMessage
} from "../ui/HudModel.js";
import AppShell from "../ui/AppShell.js";
import EmoteBar from "../ui/EmoteBar.js";
import { makeDocument } from "../ui/tests/ProgressionUiTestSupport.js";

let passed = 0;
let failed = 0;
function check(name, cond, detail = "") {
    if (cond) { passed += 1; console.log(`  PASS  ${name}`); }
    else {
        failed += 1;
        console.log(`  FAIL  ${name}${detail ? "  " + detail : ""}`);
    }
}
function section(title) { console.log(`\n${title}`); }

const ROOT = path.resolve(
    path.dirname(fileURLToPath(import.meta.url)), "../../..");
const read = (rel) => readFileSync(path.join(ROOT, rel), "utf8");

console.log("\nUSERNAME MASKING\n");

section("A. the helper");
{
    check("A1 a normal name keeps three characters",
        maskUsername("RahimRocks42") === "Rah###",
        maskUsername("RahimRocks42"));
    check("A2 exactly four characters still masks the fourth",
        maskUsername("Rahi") === "Rah###");
    check("A3 a three-character name is not revealed whole",
        maskUsername("Rah") === "R###", maskUsername("Rah"));
    check("A4 a two-character name keeps only its first",
        maskUsername("Al") === "A###");
    check("A5 a one-character name keeps it, masked",
        maskUsername("Z") === "Z###");
    check("A6 empty, blank, null and undefined are empty",
        maskUsername("") === "" && maskUsername("   ") === "" &&
        maskUsername(null) === "" && maskUsername(undefined) === "");
    check("A7 a non-string is not stringified into a name",
        maskUsername(42) === "" && maskUsername({}) === "" &&
        maskUsername(["Rahim"]) === "");
    check("A8 padding is trimmed before counting",
        maskUsername("  Rahim  ") === "Rah###");
    check("A9 emoji are whole characters, never sliced",
        maskUsername("😀😀😀😀😀") === "😀😀😀###",
        maskUsername("😀😀😀😀😀"));
    check("A10 combining marks stay with their letter",
        maskUsername("e\u0301e\u0301e\u0301e\u0301") ===
            "e\u0301e\u0301e\u0301###");
    check("A11 non-Latin names mask by character too",
        maskUsername("রহিমউদ্দিন").startsWith("র") &&
        maskUsername("রহিমউদ্দিন").endsWith("###") &&
        !maskUsername("রহিমউদ্দিন").includes("উদ্দিন"),
        maskUsername("রহিমউদ্দিন"));
    check("A12 masking is idempotent, long and short alike",
        maskUsername("Rah###") === "Rah###" &&
        maskUsername(maskUsername("Rahim")) === "Rah###" &&
        maskUsername(maskUsername("Rah")) === "R###");
    check("A13 case is preserved, never folded",
        maskUsername("cue_master") === "cue###" &&
        maskUsername("CueMaster") === "Cue###");
}

section("B. the HUD seat cards");
{
    const rules = new GameRules();
    applySeatNames(rules, [
        { userId: "u-a", seatNumber: 1, username: "javed_pool" },
        { userId: "u-b", seatNumber: 2, username: "RahimRocks42" }
    ]);

    const asSeat1 = buildHudModel(rules, { localSeat: 1 });
    check("B1 my own seat is whole, the opponent is masked",
        asSeat1.player1Name === "javed_pool" &&
        asSeat1.player2Name === "Rah###",
        `${asSeat1.player1Name} / ${asSeat1.player2Name}`);

    const asSeat2 = buildHudModel(rules, { localSeat: 2 });
    check("B2 from the other chair the mask swaps seats",
        asSeat2.player1Name === "jav###" &&
        asSeat2.player2Name === "RahimRocks42",
        `${asSeat2.player1Name} / ${asSeat2.player2Name}`);

    const unknown = buildHudModel(rules);
    check("B3 no known local seat (hot-seat, spectator): " +
        "no opponent is invented, names pass through",
        unknown.player1Name === "javed_pool" &&
        unknown.player2Name === "RahimRocks42");

    rules.currentPlayerId = 2;
    check("B4 the current-player name follows the same mask",
        buildHudModel(rules, { localSeat: 1 })
            .currentPlayerName === "Rah###" &&
        buildHudModel(rules, { localSeat: 2 })
            .currentPlayerName === "RahimRocks42");

    rules.winner = 2;
    check("B5 the winner banner masks an opponent winner, " +
        "never my own win",
        buildHudModel(rules, { localSeat: 1 }).winnerName ===
            "Rah###" &&
        buildHudModel(rules, { localSeat: 2 }).winnerName ===
            "RahimRocks42");

    check("B6 the raw seat names are untouched - masking is " +
        "display-layer only",
        rules.players[0].name === "javed_pool" &&
        rules.players[1].name === "RahimRocks42");

    check("B7 generic labels are not usernames and stay whole: " +
        "the disclosed practice COMPUTER, placeholders, fallback",
        displaySeatName("COMPUTER", 2, 1) === "COMPUTER" &&
        displaySeatName("Player 2", 2, 1) === "Player 2" &&
        displaySeatName("OPPONENT", 2, 1) === "OPPONENT");
}

section("C. the timeout banner");
{
    const theirs = timeoutMessage({
        seq: 1, mine: false, name: "RahimRocks42",
        streak: 1, limit: 3, breakPassed: false, forfeit: false
    });
    check("C1 an opponent timeout names them masked",
        theirs.detail.includes("Rah###") &&
        !theirs.detail.includes("RahimRocks42"),
        theirs.detail);

    const mine = timeoutMessage({
        seq: 2, mine: true, name: "javed_pool",
        streak: 1, limit: 3, breakPassed: false, forfeit: false
    });
    check("C2 my own timeout never prints my name at all",
        !mine.detail.includes("javed_pool") &&
        !mine.detail.includes("jav###"),
        mine.detail);
}

section("D. the searching screen (AppShell)");
{
    const shown = [];
    const shell = new AppShell({
        viewState: null,
        authClient: { userId: "me" },
        networkManager: null,
        loginView: null,
        lobbyView: null,
        searchingView: {
            setOpponent(name, rating, myRating) {
                shown.push({ name, rating, myRating });
            }
        }
    });

    const ok = shell._showOpponent([
        { userId: "me", username: "javed_pool", rating: 1200 },
        { userId: "them", username: "cue_master", rating: 1210 }
    ]);

    check("D1 the found opponent reaches the screen masked",
        ok === true && shown.length === 1 &&
        shown[0].name === "cue###",
        JSON.stringify(shown));
    check("D2 ratings still ride along, mine and theirs",
        shown[0].rating === 1210 && shown[0].myRating === 1200);
    check("D3 my own name is never handed to the opponent seat",
        !JSON.stringify(shown).includes("javed_pool"));
}

section("E. the quick-chat bubble (in-match only)");
{
    const doc = makeDocument();
    doc.createTextNode = (text) => ({ textContent: text, children: [] });
    const bar = new EmoteBar({
        doc,
        onSend: () => {},
        storage: { getItem: () => null, setItem: () => {} },
        ticker: { after: () => () => {} }
    });
    bar.mount(doc.createElement("div"));
    bar.setActive(true);

    const who = {
        myId: "me",
        nameOf: (id) => (id === "them" ? "Rafi_88" : null)
    };

    check("E1 the opponent's phrase is masked like their seat",
        bar.receive({ userId: "them", id: "gg" }, who) &&
        bar.bubbleText === "Raf###: Good game",
        bar.bubbleText);
    check("E2 my own phrase still says You",
        bar.receive({ userId: "me", id: "nice" }, who) &&
        bar.bubbleText === "You: Nice shot",
        bar.bubbleText);
}

section("F. the remaining in-match surfaces mask at display");
{
    check("F1 BotMatch seats the bot masked, fallback OPPONENT",
        /p2\.name = maskUsername\(this\.botInfo\.username\)/.test(
            read("src/game3d/bots/BotMatch.js")));
    // RE-BASELINED 2026-12-20 (batch C FinalWin/Loss):
    // "You beat <masked>" / "<masked> won this one".
    // Step421E1: masked once into maskedOpp, verdict is
    // "<MASKED> WON THIS ONE"; masking itself unchanged.
    check("F2 the match result card masks its vs line",
        /maskedOpp = theirs && theirs\.username\s*\n?\s*\? maskUsername\(theirs\.username\)/.test(
            read("src/game3d/ui/MatchResultView.js")) &&
        /You beat \$\{maskedOpp\}/.test(
            read("src/game3d/ui/MatchResultView.js")) &&
        /\$\{maskedOpp\.toUpperCase\(\)\} WON THIS ONE/.test(
            read("src/game3d/ui/MatchResultView.js")));
    check("F3 the tournament result card masks opponent and next",
        /maskUsername\(theirs\.username\)/.test(
            read("src/game3d/ui/TournamentResultView.js")) &&
        /maskUsername\(snap\.nextOpponentName\)/.test(
            read("src/game3d/ui/TournamentResultView.js")));
    check("F4 main3d's searching seat masks whoever calls it",
        /maskUsername\(name\) \|\| "OPPONENT"/.test(
            read("src/game3d/main3d.js")));
    check("F5 the pocket-call preview names the opponent masked",
        /displaySeatName\(\s*shooter\.name, shooter\.id, this\.localSeat/.test(
            read("src/game3d/gameplay/GameplayScene.js")));
    // Re-baselined 2026-12-18 (Step 169): Practice MODEL tiers
    // changed the call to computerName(level), which returns
    // only disclosed labels ("MODEL EASY/MEDIUM/HARD" for model
    // levels, "COMPUTER" otherwise) - still no username to mask,
    // and maskUsername must still not appear in PracticeMatch.
    check("F6 PracticeMatch keeps the disclosed COMPUTER label " +
        "(no username to mask)",
        /p2\.name = computerName\(level\)/.test(
            read("src/game3d/practice/PracticeMatch.js")) &&
        !/maskUsername/.test(
            read("src/game3d/practice/PracticeMatch.js")));
}

section("G. outside a match, names stay whole");
{
    const unmasked = [
        "src/game3d/ui/GlobalChatView.js",
        "src/game3d/ui/LeaderboardView.js",
        "src/game3d/ui/FriendsView.js",
        "src/game3d/ui/ProfileView.js",
        "src/game3d/ui/LobbyView.js",
        "src/game3d/ui/TournamentBracket.js",
        "src/game3d/ui/TournamentDetailView.js"
    ];
    for (const rel of unmasked) {
        check(`G ${rel.split("/").pop()} does not mask`,
            !/maskUsername/.test(read(rel)));
    }
}

console.log(`\n${passed} passed, ${failed} failed\n`);
process.exit(failed === 0 ? 0 : 1);
