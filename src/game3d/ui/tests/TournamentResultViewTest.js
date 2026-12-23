import { readFile } from "node:fs/promises";

import TournamentResultView, {
    acceptsTournamentResult, NEXT_TEXT, PROGRESSION, PROGRESSION_TITLE
} from "../TournamentResultView.js";

import { makeDocument, allText }
    from "./ProgressionUiTestSupport.js";

// ============================================================
// TOURNAMENT MATCH RESULT (G6)
// ============================================================
//
// Finishing a bracket match used to say nothing. The screen
// swapped to a bracket, one line of small text differed between
// winning and being knocked out, and the rating and XP the server
// had just committed were received and discarded.
//
// The assertions below are mostly about restraint. A bracket
// match moves no money, so this card must never render a pot or a
// stake; the next match must never be readied from it; and a
// placing must never be guessed when the server did not send one.
//
// Run: node src/game3d/ui/tests/TournamentResultViewTest.js

let passed = 0;
let failed = 0;

function check(name, cond, detail = "") {
    if (cond) {
        passed += 1;
        console.log(`  PASS  ${name}`);
    } else {
        failed += 1;
        console.log(`  FAIL  ${name}${detail ? "  -> " + detail : ""}`);
    }
}

function section(t) {
    console.log(`\n  -- ${t} --`);
}

const read = (relative) => readFile(
    new URL(relative, import.meta.url), "utf8");

const executable = (source) => source
    .replace(/\r\n/g, "\n")
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .split("\n")
    .filter((l) => !l.trim().startsWith("//"))
    .join("\n");

/**
 * Token-exact class test.
 *
 * NOT `className.includes(token)`: ".p3d-tres" is a substring of
 * ".p3d-tres__card" and ".p3d-tres--show", so a substring test
 * would report a card as a scrim and a closed view as open.
 */
const hasClass = (node, token) =>
    String(node.className).split(/\s+/).includes(token);

/**
 * The declaration block for a BASE rule, by brace depth.
 *
 * Depth rather than indentation: a base rule is one that occurs
 * outside any @media or @supports block, however it is laid out,
 * and this must not pick up the same selector from inside the
 * mobile block. Returns "" when the rule is absent, which is why
 * H15 asserts a non-empty body before reading it - an absent
 * selector would otherwise make every "no longer declares"
 * assertion pass for the wrong reason.
 */
function ruleBody(source, selector) {

    const needle = selector + " {";

    let depth = 0;

    for (let i = 0; i < source.length; i += 1) {

        if (depth === 0 && source.startsWith(needle, i)) {

            // Reject a descendant selector ending in this one.
            let j = i - 1;

            while (j >= 0 &&
                (source[j] === " " || source[j] === "\t")) {
                j -= 1;
            }

            if (j < 0 || source[j] === "\n") {

                const close = source.indexOf("}", i);

                if (close > i) {
                    return source.slice(i + needle.length, close);
                }

            }

        }

        if (source[i] === "{") {
            depth += 1;
        } else if (source[i] === "}") {
            depth = Math.max(0, depth - 1);
        }

    }

    return "";

}

const TID = "11111111-2222-4333-8444-555555555555";
const ME = "me-user-id";
const THEM = "them-user-id";

const auth = { user: { id: ME } };

const BRACKET = Object.freeze({
    size: 4,
    rounds: 2,
    championId: null,
    matches: [
        { matchId: "m-semi", round: 1, playerA: ME, playerB: THEM,
            resolved: true, winnerId: ME },
        { matchId: "m-final", round: 2, playerA: ME, playerB: "u3",
            resolved: false, winnerId: null }
    ]
});

const PLAYERS = Object.freeze([
    { userId: ME, username: "Me", seed: 1, status: "PLAYING" },
    { userId: THEM, username: "Rival", seed: 4,
        status: "ELIMINATED" },
    { userId: "u3", username: "Third", seed: 2, status: "PLAYING" }
]);

/** A settled TOURNAMENT_ADVANCE payload, as server.js emits it. */
const advancePayload = (o = {}) => ({
    matchId: "m-semi",
    winnerId: ME,
    settled: true,
    status: "TOURNAMENT_ADVANCE",
    tournamentId: TID,
    totalPot: 0,
    winnerStake: 0,
    loserStake: 0,
    progression: {
        winner: {
            userId: ME, username: "Me",
            ratingBefore: 1200, rating: 1216, ratingDelta: 16,
            xpAwarded: 40, level: 4, wins: 9, currentStreak: 3,
            progression: {
                level: 4, progress: 0.5,
                intoLevel: 120, levelSpan: 240, xp: 900
            }
        },
        loser: {
            userId: THEM, username: "Rival",
            ratingBefore: 1210, rating: 1194, ratingDelta: -16,
            xpAwarded: 10, level: 3, wins: 4, currentStreak: 0,
            progression: {
                level: 3, progress: 0.2,
                intoLevel: 40, levelSpan: 200, xp: 640
            }
        }
    },
    ...o
});

const snapshot = (o = {}) => ({
    tournamentId: TID,
    state: "WAITING",
    tournament: { id: TID, name: "Autumn Cup", status: "IN_PROGRESS" },
    you: { registered: true, seed: 1, status: "PLAYING" },
    bracket: BRACKET,
    players: PLAYERS,
    myMatch: null,
    playing: false,
    championId: null,
    payouts: [],
    ...o
});

const makeView = (extra = {}) => new TournamentResultView({
    authClient: auth,
    document: makeDocument(),
    ...extra
});

console.log("\nTOURNAMENT MATCH RESULT\n");

// ============================================================
section("A. the gate");
// ============================================================

{
    check("A1 a settled tournament result is accepted",
        acceptsTournamentResult(advancePayload()) === true);

    check("A2 an ordinary settled 1v1 result is REFUSED",
        acceptsTournamentResult({
            matchId: "m", winnerId: ME, settled: true,
            status: "SETTLED", totalPot: 4_000_000
        }) === false,
        "that payload belongs to MatchResultView");

    check("A3 an unsettled payload is refused",
        acceptsTournamentResult(
            advancePayload({ settled: false })) === false);

    check("A4 a payload with no winner is refused",
        acceptsTournamentResult(
            advancePayload({ winnerId: null })) === false);

    check("A5 a payload with no match id is refused",
        acceptsTournamentResult(
            advancePayload({ matchId: null })) === false);

    check("A6 null and undefined are refused",
        acceptsTournamentResult(null) === false &&
        acceptsTournamentResult(undefined) === false);

    const view = makeView();

    check("A7 show() refuses what the gate refuses",
        view.show({ settled: true, status: "SETTLED",
            matchId: "m", winnerId: ME }) === false &&
        view.isOpen() === false,
        "a 1v1 result must not draw a bracket card");
}

// ============================================================
section("B. victory, defeat, and the round it happened in");
// ============================================================

{
    const view = makeView();

    check("B1 it starts closed", view.isOpen() === false);

    view.show(advancePayload(), snapshot());

    // Step353 batch7 design: an advancing win reads
    // YOU'RE THROUGH (FinalKoResult), not generic VICTORY.
    check("B2 an advancing win reads YOU'RE THROUGH",
        allText(view.element).includes("YOU\u2019RE THROUGH") &&
        !allText(view.element).includes("KNOCKED OUT"));

    check("B3 it names the round from the server's bracket",
        allText(view.element).includes("SEMI-FINALS"),
        allText(view.element).slice(0, 160));

    // Decision 12 re-baseline: result-card opponent masked.
    check("B4 it names the opponent masked",
        allText(view.element).includes("vs Riv###") &&
        !allText(view.element).includes("Rival"));

    // The single NEXT_TEXT sentence became a progression block
    // with a headline, a round and an opponent line. The property
    // asserted is the same - the player is told what happens next
    // - and it is now told in more detail.
    check("B5 it says what happens next",
        allText(view.element).includes(
            PROGRESSION_TITLE.ADVANCED));
}

{
    // The same match from the loser's side. Same payload - one
    // event serves the room - and the card must read it by id.
    const view = new TournamentResultView({
        authClient: { user: { id: THEM } },
        document: makeDocument()
    });

    view.show(advancePayload(), snapshot({
        you: { registered: true, seed: 4, status: "ELIMINATED" },
        state: "ELIMINATED"
    }));

    check("B6 the loser reads KNOCKED OUT",
        allText(view.element).includes("KNOCKED OUT") &&
        !allText(view.element).includes("YOU\u2019RE THROUGH"));

    check("B7 and is told they are out",
        allText(view.element).includes(
            PROGRESSION_TITLE.ELIMINATED));

    check("B8 the loser sees their OWN opponent masked " +
        "(a short name keeps only its first character)",
        allText(view.element).includes("vs M###"),
        allText(view.element).slice(0, 200));

    check("B9 and their OWN rating movement",
        allText(view.element).includes("1,210") &&
        allText(view.element).includes("1,194") &&
        allText(view.element).includes("(-16)"),
        "the loser's half of the payload, picked by id");
}

{
    // A final. FINAL is the round name, not a special case.
    const view = makeView();

    view.show(
        advancePayload({ matchId: "m-final" }),
        snapshot({ state: "FINAL" }));

    check("B10 the final round is named FINAL",
        allText(view.element).includes("FINAL"));
}

{
    // No bracket yet - the refetch has not landed. The card must
    // still draw, without inventing a round.
    const view = makeView();

    view.show(advancePayload(), snapshot({ bracket: null }));

    check("B11 a missing bracket falls back safely",
        view.isOpen() === true &&
        allText(view.element).includes("KNOCKOUT") &&
        allText(view.element).includes("YOU\u2019RE THROUGH"),
        allText(view.element).slice(0, 160));

    check("B12 and no round is guessed",
        !allText(view.element).includes("SEMI-FINALS"));
}

{
    // No snapshot at all.
    const view = makeView();

    check("B13 it draws with no snapshot whatsoever",
        view.show(advancePayload()) === true &&
        allText(view.element).includes("VICTORY"));
}

// ============================================================
section("C. NO FAKE MONEY POT - the whole point");
// ============================================================

{
    const view = makeView();

    view.show(advancePayload(), snapshot());

    const text = allText(view.element);

    check("C1 no pot is shown",
        !text.includes("POT") && !text.includes("TOTAL POT"));

    check("C2 no stake is shown",
        !text.includes("STAKE"));

    // Design row: paid this round is honestly 0.00 with
    // the pot-after-final note; no other zero figure.
    check("C3 zero only as paid-this-round with its note",
        text.includes(
            "0.00, the pot is paid after the final") &&
        !/\b0 USDT\b/.test(text),
        text.slice(0, 240));

    check("C4 no PRIZE block without a paid prize",
        !text.includes("PRIZE"),
        "nothing was paid yet - the bracket is still running");

    const src = executable(await read("../TournamentResultView.js"));

    check("C5 the card reads no pot field from the payload",
        !/payload\.totalPot|p\.totalPot|winnerStake|loserStake/
            .test(src),
        "those fields are zero for a bracket match by design");

    check("C6 it computes no prize split",
        !/PRIZE_SHARES|\bBPS\b|splitPool|payablePlacings/.test(src));

    // Server figures only: own prize + snapshot prize
    // pool (winner-gets row); nothing derived.
    check("C7 money formatted is server prize/pool only",
        /formatUsdt\(prize\.amount/.test(src) &&
        /formatUsdt\(pool/.test(src) &&
        !/formatUsdt\(payload/.test(src));
}

// ============================================================
section("D. the player's OWN prize, and only theirs");
// ============================================================

{
    const view = makeView();

    view.show(advancePayload(), snapshot({
        state: "CHAMPION",
        you: { registered: true, seed: 1, status: "CHAMPION" },
        championId: ME,
        payouts: [
            { playerId: ME, amount: 6_222_400, placement: 1 },
            { playerId: "u3", amount: 1_777_600, placement: 2 }
        ]
    }));

    const text = allText(view.element);

    check("D1 the champion's own prize is shown",
        text.includes("6.2224") || text.includes("6.22"),
        text.slice(0, 300));

    check("D2 with the server's placing",
        text.includes("1ST PLACE"));

    check("D3 nobody else's payout is shown",
        !text.includes("1.7776") && !text.includes("Third:"),
        "this is a personal result, not a prize table");
}

{
    // ---- THE REPLAY CASE ----
    // A reconnect after finalisation rebuilds payouts from
    // wallet_transactions, which stores the money but not the
    // placing. The amount must still show; the placing must not
    // be invented.
    const view = makeView();

    view.show(advancePayload(), snapshot({
        state: "CHAMPION",
        you: { registered: true, seed: 1, status: "CHAMPION" },
        championId: ME,
        payouts: [
            { playerId: ME, amount: 6_222_400, placement: null }
        ]
    }));

    const text = allText(view.element);

    check("D4 a replayed payout still shows the money",
        text.includes("6.22"), text.slice(0, 280));

    check("D5 and shows a bare PRIZE label",
        text.includes("PRIZE"));

    check("D6 no placing is guessed when the server sent none",
        !text.includes("1ST PLACE") &&
        !text.includes("2ND PLACE") &&
        !text.includes("PLACE 1"),
        "array order is not evidence of placing");
}

{
    // A player who won nothing must see no prize block at all.
    const view = new TournamentResultView({
        authClient: { user: { id: THEM } },
        document: makeDocument()
    });

    view.show(advancePayload(), snapshot({
        state: "ELIMINATED",
        championId: ME,
        payouts: [{ playerId: ME, amount: 8_000_000, placement: 1 }]
    }));

    check("D7 an unpaid player sees no prize block",
        !allText(view.element).includes("PRIZE"),
        allText(view.element).slice(0, 200));

    check("D8 and never sees the winner's amount",
        !allText(view.element).includes("8.0"),
        "a knocked-out player is not shown what they missed");
}

{
    // A zero payout is not a prize.
    const view = makeView();

    view.show(advancePayload(), snapshot({
        payouts: [{ playerId: ME, amount: 0, placement: 3 }]
    }));

    check("D9 a zero payout renders no prize block",
        !allText(view.element).includes("PRIZE"));
}

// ============================================================
section("E. rating and XP that used to be thrown away");
// ============================================================

{
    const view = makeView();

    view.show(advancePayload(), snapshot());

    const text = allText(view.element);

    check("E1 XP earned is shown",
        text.includes("+40"));

    check("E2 the rating movement is shown",
        text.includes("1,200") && text.includes("1,216"));

    check("E3 with its signed delta",
        text.includes("(+16)"));

    check("E4 level, wins and streak are shown",
        text.includes("LEVEL") && text.includes("WINS") &&
        text.includes("STREAK"));

    check("E5 the XP bar reflects the server's progress",
        view.xpFillEl && view.xpFillEl.style.width === "50%",
        view.xpFillEl ? view.xpFillEl.style.width : "no bar");

    // The numbers must be REPORTED, not derived. A card that did
    // its own Elo or XP arithmetic could disagree with the rows
    // the server already committed.
    const src = executable(await read("../TournamentResultView.js"));

    check("E6 no rating or XP arithmetic is performed",
        !/ratingDelta\s*=(?!=)|xpAwarded\s*=(?!=)|\bK_FACTOR\b|Math\.pow/
            .test(src),
        "these are read from the payload, never computed");

    check("E7 the delta is the server's, only formatted",
        /mine\.ratingDelta/.test(src) &&
        !/rating - ratingBefore|rating- ratingBefore/.test(src));
}

{
    // A payload with no progression at all must not break.
    const view = makeView();

    view.show(
        advancePayload({ progression: null }), snapshot());

    check("E8 a missing progression is survivable",
        view.isOpen() === true &&
        allText(view.element).includes("YOU\u2019RE THROUGH"));

    check("E9 and renders no rating block",
        !allText(view.element).includes("RATING"));
}

{
    // Partial progression - the server sent some fields only.
    const view = makeView();

    view.show(advancePayload({
        progression: { winner: { userId: ME, username: "Me" },
            loser: { userId: THEM, username: "Rival" } }
    }), snapshot());

    check("E10 partial progression renders what exists",
        view.isOpen() === true &&
        !allText(view.element).includes("XP EARNED") &&
        !allText(view.element).includes("RATING"),
        "absent numbers are omitted, never zero-filled");
}

// ============================================================
section("F. CHAMPION, in either event order");
// ============================================================

{
    // Order 1: tournament:finished arrives FIRST, so the snapshot
    // already says CHAMPION when the card is shown.
    const view = makeView();

    view.show(advancePayload({ matchId: "m-final" }), snapshot({
        state: "CHAMPION",
        you: { registered: true, seed: 1, status: "CHAMPION" },
        championId: ME,
        payouts: [{ playerId: ME, amount: 6_222_400, placement: 1 }]
    }));

    check("F1 finished-first renders CHAMPION immediately",
        allText(view.element).includes("CHAMPION") &&
        !allText(view.element).includes("VICTORY"),
        allText(view.element).slice(0, 200));

    check("F2 and says they won the tournament",
        allText(view.element).includes(
            PROGRESSION_TITLE.CHAMPION));
}

{
    // Order 2: TOURNAMENT_ADVANCE arrives first. The card says
    // VICTORY, then the finished snapshot upgrades it in place.
    const view = makeView();

    view.show(advancePayload({ matchId: "m-final" }),
        snapshot({ state: "FINAL" }));

    check("F3 advance-first initially reads VICTORY",
        allText(view.element).includes("VICTORY"));

    const upgraded = view.applySnapshot(snapshot({
        state: "CHAMPION",
        you: { registered: true, seed: 1, status: "CHAMPION" },
        championId: ME,
        payouts: [{ playerId: ME, amount: 6_222_400, placement: 1 }]
    }));

    check("F4 the finished snapshot upgrades it in place",
        upgraded === true &&
        allText(view.element).includes("CHAMPION") &&
        !allText(view.element).includes("VICTORY"));

    check("F5 the prize appears with the upgrade",
        allText(view.element).includes("6.22"));

    check("F6 there is still exactly ONE card",
        (view.element.className.match(/p3d-tres--show/g) || [])
            .length === 1
        && view.isOpen() === true);

    const verdicts = allText(view.element)
        .split("CHAMPION").length - 1;

    check("F7 and one verdict, not a stack of them",
        verdicts <= 2, `found ${verdicts} (label + next-text)`);
}

{
    // A snapshot arriving while nothing is showing must not open
    // a card out of nowhere.
    const view = makeView();

    check("F8 applySnapshot on a closed card opens nothing",
        view.applySnapshot(snapshot({ state: "CHAMPION" }))
        === false && view.isOpen() === false);

    check("F9 a null snapshot is refused",
        view.applySnapshot(null) === false);
}

{
    // Losing the final: the OTHER player must not read CHAMPION.
    const view = new TournamentResultView({
        authClient: { user: { id: "u3" } },
        document: makeDocument()
    });

    view.show(advancePayload({ matchId: "m-final" }), snapshot({
        state: "FINISHED",
        you: { registered: true, seed: 2, status: "ELIMINATED" },
        championId: ME,
        payouts: [
            { playerId: ME, amount: 6_222_400, placement: 1 },
            { playerId: "u3", amount: 1_777_600, placement: 2 }
        ]
    }));

    const text = allText(view.element);

    check("F10 the runner-up does not read CHAMPION",
        !text.includes("CHAMPION") &&
        text.includes("KNOCKED OUT"),
        text.slice(0, 200));

    check("F11 but is shown their own 2nd-place prize",
        text.includes("2ND PLACE") && text.includes("1.77"),
        text.slice(0, 300));
}

// ============================================================
section("G. it starts no match, and readies nothing");
// ============================================================

{
    const src = executable(await read("../TournamentResultView.js"));

    for (const forbidden of [
        "enterMatch", "readyPaidMatch", "subscribeTournament",
        "unsubscribeTournament", "handleMatchReady", "refresh",
        "joinMatchmaking"
    ]) {

        check(`G1 the card never calls ${forbidden}`,
            !new RegExp(`${forbidden}\\s*\\(`).test(src));

    }

    check("G2 it constructs no TournamentSession",
        !/new TournamentSession/.test(src));

    check("G3 it holds no tournament client",
        !/tournamentClient/.test(src));

    check("G4 it opens no socket",
        !/io\(|\.emit\(|socket/i.test(src));

    check("G5 it navigates nowhere itself",
        !/viewState|VIEW\./.test(src),
        "dismissing reveals the bracket underneath");

    // G6 asserted there was NO play button at all. There is one
    // now, by design - but the guarantee that mattered is
    // unchanged and is asserted more precisely below and in
    // section J: the card starts nothing itself, and the button
    // exists only when the SERVER has authorised a match.
    check("G6 the card starts no match itself",
        !/readyPaidMatch|enterMatch|joinMatchmaking/.test(src),
        "it hands a server match id to main3d and stops");

    check("G6a there is no 1v1 PLAY AGAIN on a bracket card",
        !/PLAY AGAIN/.test(src));

    check("G6b the button is gated on the server's myMatch",
        /PROGRESSION\.READY &&\s*\n?\s*snap && snap\.myMatch && snap\.myMatch\.matchId/
            .test(src),
        "never on the bracket's appearance");

    check("G6c and hands over the SERVER's match id",
        /this\.snapshot\.myMatch\s*\n?\s*\? this\.snapshot\.myMatch\.matchId/
            .test(src),
        "the client never chooses which match to play");

    check("G7 it decides no winner - it reads one",
        /payload\.winnerId === myId/.test(src) &&
        !/winnerId\s*=(?!=)/.test(src));

    check("G8 champion comes from the server's you.status",
        /you\.status === "CHAMPION"/.test(src));
}

// ============================================================
section("H. dismissing, and mobile");
// ============================================================

{
    const dismissed = [];

    const view = makeView({ onViewBracket: () => dismissed.push(1) });

    view.show(advancePayload(), snapshot());

    view.bracketButton.click();

    check("H1 VIEW BRACKET dismisses the card",
        view.isOpen() === false && dismissed.length === 1);

    check("H2 closing twice is honest",
        view.close() === false);

    view.show(advancePayload(), snapshot());

    check("H3 Escape dismisses it",
        view.handleKeydown({ key: "Escape" }) === true &&
        view.isOpen() === false);

    check("H4 another key does not",
        view.show(advancePayload(), snapshot()) === true &&
        view.handleKeydown({ key: "x" }) === false &&
        view.isOpen() === true);

    const lobby = [];

    const view2 = makeView({ onReturnToLobby: () => lobby.push(1) });

    view2.show(advancePayload(), snapshot());
    view2.lobbyButton.click();

    check("H5 RETURN TO LOBBY closes and hands over",
        view2.isOpen() === false && lobby.length === 1);
}

{
    const view = makeView();

    const before = view.bracketButton
        ? view.bracketButton.listenerCount("click")
        : null;

    for (let i = 0; i < 5; i += 1) {
        view.show(advancePayload(), snapshot());
        view.close();
    }

    check("H6 repeated shows leave one card",
        (view.element.className.match(/--show/g) || []).length === 0
        && view.isOpen() === false);

    const text = allText(view.element);

    check("H7 and one verdict, not five",
        (text.split("YOU\u2019RE THROUGH").length - 1) === 1,
        `found ${text.split("YOU\u2019RE THROUGH").length - 1}`);

    check("H8 buttons are rebuilt, never accumulated",
        view.bracketButton.listenerCount("click") === 1,
        String(view.bracketButton.listenerCount("click")));
}

{
    const src = await read("../TournamentResultView.js");

    check("H9 it has the shared mobile breakpoint",
        /@media \(max-width: 720px\)/.test(src));

    check("H10 buttons are 44px touch targets",
        /\.p3d-tres__btn \{[\s\S]{0,300}min-height: 44px/.test(src));

    check("H11 it respects the safe area",
        /env\(safe-area-inset-bottom\)/.test(src));

    // ---- H12 / H13 FOLLOW THE RULES INTO THE PRIMITIVE ----
    //
    // CP172 moved overflow-x and the pointer-events pair into
    // overlayPrimitive.js. The claims are unchanged, so the
    // assertions follow the rules rather than the file - and are
    // now made in TWO places, which the originals could not do:
    // the rule exists, AND the element actually carries the class
    // that delivers it. A source-only check would still pass if
    // the class were never applied.
    const primitive = await read("../overlayPrimitive.js");

    check("H12 it cannot overflow horizontally",
        /\.p3d-panel \{[\s\S]{0,200}overflow-x: hidden/
            .test(primitive));

    check("H12b and the card actually carries .p3d-panel",
        hasClass(makeView().card, "p3d-panel"),
        makeView().card.className);

    check("H13 a hidden card swallows no pointer",
        /\.p3d-scrim \{[\s\S]{0,300}pointer-events: none/
            .test(primitive) &&
        /\.p3d-scrim--show \{[\s\S]{0,120}pointer-events: auto/
            .test(primitive));

    check("H13b a closed card carries .p3d-scrim WITHOUT the "
        + "--show modifier",
        (() => {
            const v = makeView();
            return hasClass(v.element, "p3d-scrim") &&
                !hasClass(v.element, "p3d-scrim--show");
        })(),
        makeView().element.className);

    check("H14 long names wrap",
        /overflow-wrap: anywhere/.test(src));

    // ---- H15: THE SHARED DECLARATIONS ARE GONE FROM HERE ----
    //
    // A migration that ADDED the classes while leaving the old
    // declarations behind would pass every assertion above and
    // reduce no duplication at all. Read from the view's own two
    // rules by brace depth, not by indentation.
    const scrimRule = ruleBody(src, ".p3d-tres");
    const cardRule = ruleBody(src, ".p3d-tres__card");

    check("H15 both view rules were found - H15b/c are not "
        + "vacuous",
        scrimRule.length > 0 && cardRule.length > 0,
        `${scrimRule.length} / ${cardRule.length}`);

    for (const prop of [
        "position", "inset", "display", "place-items",
        "opacity", "pointer-events"
    ]) {

        check(`H15b .p3d-tres no longer declares ${prop}`,
            !new RegExp(`(^|;|\\s)${prop}\\s*:`).test(scrimRule),
            scrimRule.replace(/\s+/g, " "));

    }

    for (const prop of [
        "overflow-x", "overflow-y", "border", "box-shadow"
    ]) {

        check(`H15c .p3d-tres__card no longer declares ${prop}`,
            !new RegExp(`(^|;|\\s)${prop}\\s*:`).test(cardRule),
            cardRule.replace(/\s+/g, " "));

    }

    // ---- H16: AND THE VIEW-SPECIFIC ONES SURVIVED ----
    check("H16 the view keeps its own backdrop, timing, stacking",
        /background: rgba\(6, 8, 10, 0\.72\)/.test(scrimRule) &&
        /transition: opacity 200ms ease/.test(scrimRule) &&
        /z-index: 45/.test(scrimRule),
        scrimRule.replace(/\s+/g, " "));

    check("H16b and the card keeps its own size and frame",
        /width: min\(460px, 94vw\)/.test(cardRule) &&
        /max-height: 90vh/.test(cardRule) &&
        /padding: clamp\(18px, 2\.4vw, 30px\)/.test(cardRule) &&
        /border-radius: 14px/.test(cardRule) &&
        /text-align: center/.test(cardRule) &&
        /background: rgba\(20, 15, 12, 0\.96\)/.test(cardRule),
        cardRule.replace(/\s+/g, " "));

    // The shadow MOVED here, unlike TournamentJoinDialog which
    // uses 0.65 and had to keep its own. Prove the rendered value
    // is unchanged rather than trusting that reading.
    check("H16c the shadow moved to the primitive at the SAME "
        + "value the view used",
        /box-shadow: 0 18px 50px rgba\(0, 0, 0, 0\.6\)/
            .test(primitive),
        "moving it must not have changed how the card looks");

    check("H17 the primitive is injected BEFORE this sheet",
        (() => {
            const doc = makeDocument();
            makeView({ document: doc });
            const ids = doc.head.children.map((n) => n.id);
            const shared = ids.indexOf("p3d-overlay-primitive");
            const own = ids.indexOf("pool3d-tournament-result-style");
            return shared > -1 && own > -1 && shared < own;
        })(),
        "this view could not override the shared rules");
}

// ============================================================
section("J. progression - where the player now stands");
// ============================================================
//
// The four things a player can be after a bracket match, and the
// one rule that matters: a PLAY button may exist ONLY when the
// server has a match for them. The bracket's appearance is never
// evidence of that - the shared bracket module says so in its own
// comments - so every READY assertion below is really an
// assertion about myMatch.

{
    // WON, next opponent not yet decided. The other semi-final is
    // still being played.
    const view = makeView();

    view.show(advancePayload(), snapshot({
        state: "WAITING",
        myMatch: null,
        bracket: {
            size: 4, rounds: 2, championId: null,
            matches: [
                { matchId: "m-semi", round: 1, playerA: ME,
                    playerB: THEM, resolved: true, winnerId: ME },
                { matchId: "m-s2", round: 1, playerA: "u3",
                    playerB: "u4", resolved: false, winnerId: null },
                { matchId: "m-final", round: 2, playerA: ME,
                    playerB: null, resolved: false, winnerId: null }
            ]
        },
        nextRound: 2,
        nextOpponentId: null,
        nextOpponentName: null
    }));

    const text = allText(view.element);

    check("J1 an advanced player reads YOU'RE THROUGH",
        view.progression === PROGRESSION.ADVANCED &&
        text.includes(PROGRESSION_TITLE.ADVANCED),
        text.slice(0, 220));

    check("J2 and is told the opponent is not yet known",
        text.includes("opponent not decided yet"));

    check("J3 NO opponent name is invented",
        !text.includes("Opponent:") && !text.includes("vs Thi###") &&
        !text.includes("Third"),
        "an undecided seat stays undecided");

    check("J4 there is NO play button without a server match",
        view.playButton === null &&
        !text.includes("PLAY NEXT MATCH"),
        "this is the fake-ready state the design forbids");

    check("J5 the next round is still named",
        text.includes("FINAL"));

    check("J6 OPEN THE BRACKET is offered while waiting",
        text.includes("OPEN THE BRACKET"));
}

{
    // WON, opponent now decided - but the server has still not
    // authorised a match. Known opponent must NOT imply ready.
    const view = makeView();

    view.show(advancePayload(), snapshot({
        state: "WAITING",
        myMatch: null,
        nextRound: 2,
        nextOpponentId: "u3",
        nextOpponentName: "Third"
    }));

    const text = allText(view.element);

    check("J7 a known opponent is named masked",
        text.includes("against Thi###") &&
        !text.includes("Third"));

    check("J8 but a known opponent is NOT readiness",
        view.progression === PROGRESSION.ADVANCED &&
        view.playButton === null,
        "only the server's my-match makes a match playable");
}

{
    // The server says the match is playable.
    const played = [];

    const view = makeView({
        onPlayNextMatch: (id) => played.push(id)
    });

    view.show(advancePayload(), snapshot({
        state: "MATCH_READY",
        myMatch: { matchId: "m-final", round: 2 },
        nextRound: 2,
        nextOpponentId: "u3",
        nextOpponentName: "Third"
    }));

    const text = allText(view.element);

    check("J9 the ready state reads NEXT MATCH READY",
        view.progression === PROGRESSION.READY &&
        text.includes(PROGRESSION_TITLE.READY));

    check("J10 with the round and the opponent",
        text.includes("FINAL") && text.includes("vs Thi###"));

    check("J11 the PLAY NEXT MATCH button appears",
        view.playButton !== null &&
        text.includes("PLAY NEXT MATCH"));

    // It must NOT start anything by itself.
    check("J12 nothing was entered merely by showing the card",
        played.length === 0,
        "no auto-start - the player presses it");

    view.playButton.click();

    check("J13 clicking hands over the SERVER's match id",
        played.length === 1 && played[0] === "m-final",
        JSON.stringify(played));

    check("J14 and dismisses the card",
        view.isOpen() === false);
}

{
    // FINAL is playable too, and is still a ready state.
    const view = makeView();

    view.show(advancePayload(), snapshot({
        state: "FINAL",
        myMatch: { matchId: "m-final", round: 2 },
        nextOpponentName: "Third"
    }));

    check("J15 FINAL with a server match is READY",
        view.progression === PROGRESSION.READY &&
        view.playButton !== null);
}

{
    // A MATCH_READY state with NO myMatch is a contradiction the
    // client must resolve in the safe direction.
    const view = makeView();

    view.show(advancePayload(), snapshot({
        state: "MATCH_READY",
        myMatch: null
    }));

    check("J16 MATCH_READY without a server match shows no button",
        view.playButton === null,
        "state alone is not authorisation");
}

{
    // ELIMINATED.
    const view = new TournamentResultView({
        authClient: { user: { id: THEM } },
        document: makeDocument()
    });

    view.show(advancePayload(), snapshot({
        state: "ELIMINATED",
        you: { registered: true, seed: 4, status: "ELIMINATED" },
        myMatch: null
    }));

    const text = allText(view.element);

    check("J17 an eliminated player reads TOURNAMENT OVER",
        view.progression === PROGRESSION.ELIMINATED &&
        text.includes(PROGRESSION_TITLE.ELIMINATED));

    check("J18 with the round they went out in",
        text.includes("Eliminated in SEMI-FINALS"),
        text.slice(0, 300));

    // The same shape the SERVER actually persists. The fixtures
    // above use winnerId; the live bracket uses `winner`, which
    // is why this lookup previously fell through to the generic
    // message on real data.
    {
        const live = new TournamentResultView({
            authClient: { user: { id: THEM } },
            document: makeDocument()
        });

        live.show(advancePayload(), snapshot({
            state: "ELIMINATED",
            you: { registered: true, seed: 4, status: "ELIMINATED" },
            myMatch: null,
            bracket: {
                size: 4, rounds: 2, championId: null,
                matches: [
                    { matchId: "m-semi", round: 1, playerA: ME,
                        playerB: THEM, resolved: true, winner: ME }
                ]
            }
        }));

        check("J18a the server's `winner` field finds the round",
            allText(live.element).includes(
                "Eliminated in SEMI-FINALS"),
            allText(live.element).slice(0, 300));
    }

    check("J19 no placement is claimed",
        !text.includes("3rd") && !text.includes("4th") &&
        !text.includes("Place"),
        "the server only computes placings it pays");

    check("J20 no play button for a knocked-out player",
        view.playButton === null &&
        !text.includes("PLAY NEXT MATCH"));

    check("J21 both exits are offered",
        text.includes("OPEN THE BRACKET") &&
        text.includes("HOME"));
}

{
    // CHAMPION.
    const view = makeView();

    view.show(advancePayload({ matchId: "m-final" }), snapshot({
        state: "CHAMPION",
        you: { registered: true, seed: 1, status: "CHAMPION" },
        championId: ME,
        myMatch: null,
        payouts: [
            { playerId: ME, amount: 6_222_400, placement: 1 }
        ]
    }));

    const text = allText(view.element);

    check("J22 the champion reads TOURNAMENT CHAMPION",
        view.progression === PROGRESSION.CHAMPION &&
        text.includes("TOURNAMENT CHAMPION"));

    check("J23 with the trophy",
        text.includes("\u{1F3C6}"));

    check("J24 and their own name",
        text.includes("Me"));

    check("J25 their prize and placing are shown",
        text.includes("6.22") && text.includes("1ST PLACE"));

    check("J26 a champion is offered no next match",
        view.playButton === null);
}

{
    // A champion with NO payout data must not invent one.
    const view = makeView();

    view.show(advancePayload({ matchId: "m-final" }), snapshot({
        state: "CHAMPION",
        you: { registered: true, seed: 1, status: "CHAMPION" },
        championId: ME,
        payouts: []
    }));

    check("J27 no prize is invented when none was sent",
        !allText(view.element).includes("PRIZE"),
        allText(view.element).slice(0, 240));

    check("J28 but they are still the champion",
        view.progression === PROGRESSION.CHAMPION);
}

// ============================================================
section("K. live updates converge on one card");
// ============================================================

{
    // The full arc: won -> waiting -> opponent known -> ready.
    // Each step is a fresh SERVER snapshot pushed in; the card
    // must follow it without ever stacking a second one.
    const played = [];

    const view = makeView({
        onPlayNextMatch: (id) => played.push(id)
    });

    view.show(advancePayload(), snapshot({
        state: "WAITING", myMatch: null,
        nextRound: 2, nextOpponentId: null, nextOpponentName: null
    }));

    check("K1 first it is waiting",
        view.progression === PROGRESSION.ADVANCED &&
        view.playButton === null);

    // The other semi resolves - a tournament socket event caused
    // a refresh, which produced this snapshot.
    view.applySnapshot(snapshot({
        state: "WAITING", myMatch: null,
        nextRound: 2, nextOpponentId: "u3", nextOpponentName: "Third"
    }));

    check("K2 the opponent becomes known, still not ready",
        allText(view.element).includes("against Thi###") &&
        view.playButton === null);

    // The server creates the match.
    view.applySnapshot(snapshot({
        state: "MATCH_READY",
        myMatch: { matchId: "m-final", round: 2 },
        nextRound: 2, nextOpponentId: "u3", nextOpponentName: "Third"
    }));

    check("K3 the button appears when the server authorises it",
        view.playButton !== null &&
        allText(view.element).includes(PROGRESSION_TITLE.READY));

    const text = allText(view.element);

    check("K4 there is still exactly ONE card",
        (view.element.className.match(/p3d-tres--show/g) || [])
            .length === 1
        && view.isOpen() === true);

    check("K5 and one headline, not three stacked",
        (text.split(PROGRESSION_TITLE.READY).length - 1) === 1 &&
        !text.includes(PROGRESSION_TITLE.ADVANCED),
        "each redraw replaces the block");

    check("K6 no duplicate play buttons accumulated",
        (text.split("PLAY NEXT MATCH").length - 1) === 1);

    check("K7 nothing auto-started along the way",
        played.length === 0);

    check("K8 the verdict survived every update",
        text.includes("YOU\u2019RE THROUGH"));
}

{
    // No polling anywhere in the card.
    const src = executable(await read("../TournamentResultView.js"));

    check("K9 the card polls nothing",
        !/setInterval|setTimeout/.test(src),
        "updates arrive on existing tournament events");

    check("K10 and invents no countdown",
        !/countdown|secondsLeft|deadline|expiresAt/i.test(src),
        "the backend provides no deadline to show");
}

// ============================================================
section("L. mobile");
// ============================================================

{
    const src = await read("../TournamentResultView.js");

    check("L1 the progression block wraps long names",
        /\.p3d-tres__next \{[\s\S]{0,220}overflow-wrap: anywhere/
            .test(src));

    check("L2 buttons stack full-width on a phone",
        /max-width: 720px\)[\s\S]{0,600}\.p3d-tres__buttons \{ flex-direction: column; \}/
            .test(src),
        "three side-by-side targets are too small to hit");

    check("L3 and keep the 44px floor",
        /max-width: 720px\)[\s\S]{0,700}\.p3d-tres__btn \{ min-height: 44px/
            .test(src));

    check("L4 the ready state is not colour-only",
        /p3d-tres__next--ready/.test(src) &&
        /NEXT MATCH READY/.test(src),
        "it carries its own words too");
}

// ============================================================
section("I. the 1v1 card is untouched");
// ============================================================

{
    const resultSrc = await read("../MatchResultView.js");

    // ---- CP313.3B: RE-ANCHORED, NOT RELAXED ----
    //
    // accepts() was one expression and is now two statements:
    // an identity guard that both terminal shapes must clear,
    // and settled === true for the MONEY card. The requirement
    // this assertion names - settled plus a match and a winner
    // before any figure is shown - is unchanged, so it is now
    // measured against both statements instead of the single
    // expression that used to hold them.
    check("I1 MatchResultView still gates on settled + winner",
        /!payload \|\| !payload\.matchId \|\| !payload\.winnerId/
            .test(resultSrc) &&
        /if \(payload\.settled === true\) \{\s*\n?\s*return true;/
            .test(resultSrc));

    check("I1b and the money card is unreachable without it",
        /this\.pending\s*=\s*isSettlementPending\(payload\)/
            .test(resultSrc) &&
        /if \(this\.pending\) \{\s*\n?\s*this\._renderPending\(\);/
            .test(resultSrc));

    check("I2 it still shows STAKE and PRIZE",
        /"STAKE"/.test(resultSrc) && /"PRIZE"/.test(resultSrc));

    // RE-BASELINED 2026-12-20 (batch C FinalWin): REMATCH.
    check("I3 it still has REMATCH",
        /"REMATCH"/.test(resultSrc));

    check("I4 it knows nothing about tournaments",
        !/tournament/i.test(resultSrc),
        "G6 must not have leaked into the 1v1 card");

    check("I5 the two cards have separate stylesheets",
        /pool3d-result-style/.test(resultSrc) &&
        !/pool3d-tournament-result-style/.test(resultSrc));
}

// ============================================================
section("M. the card is safe before its snapshot arrives");
// ============================================================
//
// pool:gameOver and the tournament refetch are separate round
// trips, so the card can be shown before the session has said
// where the player now stands. It must show the RESULT - which
// the payload already proves - and claim nothing about
// progression until the server has spoken.

{
    // Shown with no snapshot at all.
    const view = makeView();

    view.show(advancePayload());

    const text = allText(view.element);

    check("M1 the verdict is shown - the payload proves it",
        text.includes("VICTORY"));

    check("M2 but NO progression state is fabricated",
        view.progression === PROGRESSION.NONE &&
        !text.includes("YOU'RE THROUGH") &&
        !text.includes("Waiting for your next opponent") &&
        !text.includes("NEXT MATCH READY") &&
        !text.includes("TOURNAMENT OVER"),
        text.slice(0, 300));

    check("M3 no opponent is invented",
        !text.includes("Opponent:"));

    check("M4 and no play button is armed",
        view.playButton === null,
        "readiness is the server's myMatch, which has not arrived");

    // The refresh lands and resolves it.
    view.applySnapshot(snapshot({
        state: "MATCH_READY",
        myMatch: { matchId: "m-next", round: 2 },
        nextOpponentName: "PlayerB"
    }));

    check("M5 the authoritative snapshot resolves the state",
        view.progression === PROGRESSION.READY &&
        allText(view.element).includes(PROGRESSION_TITLE.READY));

    check("M6 and arms PLAY only then",
        view.playButton !== null);
}

{
    // The dangerous ordering: the server has ALREADY declared a
    // champion, and the snapshot arrives after the card is up. It
    // must never flash a waiting state on the way.
    const view = makeView();

    view.show(advancePayload({ matchId: "m-final" }));

    check("M7 no waiting state is shown pre-snapshot",
        !allText(view.element).includes("YOU'RE THROUGH") &&
        !allText(view.element).includes("Waiting"),
        allText(view.element).slice(0, 260));

    view.applySnapshot(snapshot({
        state: "CHAMPION",
        you: { registered: true, seed: 1, status: "CHAMPION" },
        championId: ME,
        myMatch: null,
        payouts: [{ playerId: ME, amount: 6_222_400, placement: 1 }]
    }));

    const text = allText(view.element);

    check("M8 the champion state lands cleanly",
        view.progression === PROGRESSION.CHAMPION &&
        text.includes("TOURNAMENT CHAMPION"));

    check("M9 with no waiting state left behind",
        !text.includes("YOU'RE THROUGH") &&
        !text.includes("Waiting for your next opponent"));

    check("M10 and still ONE card",
        (view.element.className.match(/p3d-tres--show/g) || [])
            .length === 1);
}

{
    // Elimination through the same delayed path.
    const view = new TournamentResultView({
        authClient: { user: { id: THEM } },
        document: makeDocument()
    });

    view.show(advancePayload());

    check("M11 a defeat shows before its snapshot too",
        allText(view.element).includes("DEFEAT") &&
        view.progression === PROGRESSION.NONE);

    view.applySnapshot(snapshot({
        state: "ELIMINATED",
        you: { registered: true, seed: 4, status: "ELIMINATED" },
        myMatch: null
    }));

    check("M12 elimination lands after the refresh",
        view.progression === PROGRESSION.ELIMINATED &&
        allText(view.element).includes(
            PROGRESSION_TITLE.ELIMINATED));

    check("M13 with no invented placement",
        !allText(view.element).includes("Place"),
        allText(view.element).slice(0, 280));
}

{
    // Repeated snapshots must not stack cards or listeners.
    const view = makeView();

    view.show(advancePayload());

    const before = view.bracketButton
        ? view.bracketButton.listenerCount("click") : null;

    for (let i = 0; i < 6; i += 1) {
        view.applySnapshot(snapshot({ state: "WAITING" }));
    }

    const text = allText(view.element);

    check("M14 repeated snapshots leave ONE card",
        (view.element.className.match(/p3d-tres--show/g) || [])
            .length === 1
        && view.isOpen() === true);

    check("M15 and one headline",
        (text.split(PROGRESSION_TITLE.ADVANCED).length - 1) === 1,
        `found ${text.split(PROGRESSION_TITLE.ADVANCED).length - 1}`);

    check("M16 buttons are rebuilt, never accumulated",
        view.bracketButton.listenerCount("click") === 1 &&
        before === 1);

    const src = executable(await read("../TournamentResultView.js"));

    check("M17 no timer is used to synchronise",
        !/setTimeout|setInterval/.test(src),
        "correctness must not depend on timing");
}

console.log(`\n  ${passed} passed, ${failed} failed\n`);

process.exitCode = failed === 0 ? 0 : 1;
