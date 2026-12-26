// ============================================================
// MATCH RESULT VIEW
// ============================================================
//
// The result card appears for a TERMINAL match and for nothing
// else, and it renders a different card for each of the two
// terminal shapes.
//
// Section A is the gate: a void, a disconnect, a cancelled
// search and the bare pre-settlement announce must all be
// refused, because a result screen shown for a match that is
// still live is a claim the server has not made.
//
// Section H is CP313.3B: the server's settlement-FAILURE payload
// is terminal and must be shown, but it must be shown as
// pending. Every assertion there exists to stop the card from
// implying that money moved when the server said it did not.
//
// ---- A CORRECTION RECORDED IN THIS FILE ----
// Before CP313.3B, A2 and A3 asserted that a settlementPending
// payload was REFUSED, and section A's title said "ONLY for a
// settled match". Those assertions were not weakened here: they
// encoded the defect. The server emits that payload precisely
// when the game is over and the money did not move, and
// refusing it left the player with no screen at all. They are
// replaced by section H, which is stricter about what may be
// rendered than the old assertions were about what may be
// accepted.
//
// Run: node src/game3d/ui/tests/MatchResultViewTest.js

import MatchResultView, {
    accepts, isSettlementPending
} from "../MatchResultView.js";

import {
    makeDocument, allText, findByClass
} from "./ProgressionUiTestSupport.js";

import { formatUsdt } from "../../../shared/money.js";

let passed = 0;
let failed = 0;

function check(name, cond, detail = "") {
    if (cond) {
        passed += 1;
        console.log(`  PASS  ${name}`);
    } else {
        failed += 1;
        console.log(`  FAIL  ${name}${detail ? "  " + detail : ""}`);
    }
}

function section(t) {
    console.log(`\n  -- ${t} --`);
}

const ME = "me-1";
const THEM = "op-2";

/** A player's committed progression, as RankingService shapes it. */
function side(id, username, ratingBefore, rating, extra = {}) {
    return {
        id,
        username,
        rating,
        ratingBefore,
        ratingDelta: rating - ratingBefore,
        xp: 482,
        xpAwarded: 132,
        level: 4,
        progression: {
            xp: 482, level: 4, intoLevel: 82, levelSpan: 200,
            progress: 0.41, xpToNext: 118
        },
        wins: 19,
        losses: 7,
        currentStreak: 4,
        ...extra
    };
}

/** The real settled pool:gameOver shape. */
function settled(winnerId, over = {}) {
    return {
        matchId: "m-1",
        winnerId,
        settled: true,
        status: "SETTLED",
        totalPot: 20_000_000,
        winnerStake: 10_000_000,
        loserStake: 10_000_000,
        // The pot less the 10% platform fee, as settlement wrote it.
        winnerPayout: 18_000_000,
        platformFee: 2_000_000,
        progression: {
            matchId: "m-1",
            winner: side(winnerId, winnerId === ME
                ? "MyPlayer" : "PlayerTwo", 1356, 1372),
            loser: side(winnerId === ME ? THEM : ME,
                winnerId === ME ? "PlayerTwo" : "MyPlayer",
                1374, 1356, { currentStreak: 0, wins: 12 })
        },
        ...over
    };
}

const make = (extra = {}) => new MatchResultView({
    authClient: { userId: ME },
    document: makeDocument(),
    ...extra
});

console.log("\nMATCH RESULT VIEW\n");

// ============================================================
section("A. it appears ONLY for a terminal match");
// ============================================================

{
    check("A1 a settled payload is accepted",
        accepts(settled(ME)) === true);

    // Every non-terminal state, plus the malformed terminal
    // shapes. A payload that is terminal but unsettled is NOT
    // in this list - see section H.
    const refused = [
        ["the bare pre-settlement announce",
            { matchId: "m", winnerId: ME }],
        ["settled:false with no pending flag",
            { matchId: "m", winnerId: ME, settled: false }],
        ["settlementPending as a string",
            { matchId: "m", winnerId: ME, settled: false,
                settlementPending: "true" }],
        ["settlementPending as 1",
            { matchId: "m", winnerId: ME, settled: false,
                settlementPending: 1 }],
        ["settlementPending:false",
            { matchId: "m", winnerId: ME, settled: false,
                settlementPending: false }],
        ["pending with no winner",
            { matchId: "m", settled: false,
                settlementPending: true }],
        ["pending with no match id",
            { winnerId: ME, settled: false,
                settlementPending: true }],
        ["a voided match",
            { matchId: "m", voided: true }],
        ["no winner",
            { matchId: "m", settled: true }],
        ["no match id",
            { winnerId: ME, settled: true }],
        ["settled as a string",
            { matchId: "m", winnerId: ME, settled: "true" }],
        ["null", null],
        ["undefined", undefined],
        ["an empty object", {}]
    ];

    for (const [label, payload] of refused) {
        check(`A2 ${label} is refused`,
            accepts(payload) === false);
    }

    // show() must also refuse, not just accepts().
    const view = make();

    check("A3 show() refuses the bare announce",
        view.show({ matchId: "m", winnerId: ME }) === false);

    check("A4 and renders nothing",
        view.bodyEl.children.length === 0);

    check("A5 show() refuses a void",
        view.show({ matchId: "m", voided: true }) === false);

    check("A6 show() accepts a settlement",
        view.show(settled(ME)) === true);
}

// ============================================================
section("B. a win");
// ============================================================

{
    const view = make();

    view.show(settled(ME));

    const text = allText(view.element);

    check("B1 the verdict is YOU WON", text.includes("YOU WON"));

    check("B2 it is styled as a win",
        view.verdictEl.className.includes("--win"));

    check("B3 the header names the event",
        text.includes("MATCH COMPLETE"));

    // Decision 12 re-baseline: the result card masks the opponent.
    check("B4 the opponent is named masked",
        text.includes("Pla###") && !text.includes("PlayerTwo"));

    check("B5 the stake renders",
        text.includes(formatUsdt(10_000_000)));

    check("B6 the prize renders for the winner",
        text.includes(formatUsdt(18_000_000)));

    // What the winner is credited, never the pot: a 10 USDT table's
    // winner gets 18, and "20" would overstate it by the fee.
    check("B6b the prize is the payout, not the pot",
        allText(view.prizeEl).includes(formatUsdt(18_000_000)) &&
        !text.includes(formatUsdt(20_000_000)), allText(view.prizeEl));

    check("B7 the rating movement renders",
        view.ratingEl.textContent === "1356 → 1372",
        view.ratingEl.textContent);

    check("B8 the delta is signed and positive",
        view.deltaEl.textContent.includes("+16"));

    check("B9 the delta is styled as a gain",
        view.deltaEl.className.includes("--up"));

    check("B10 the XP earned renders", text.includes("+132"));

    check("B11 the level renders", text.includes("LEVEL 4"));

    check("B12 the XP bar uses the server's progress",
        view.xpFillEl.style.width === "41%",
        view.xpFillEl.style.width);

    check("B13 the XP line shows current / required",
        text.includes("82 / 200"));

    check("B14 updated wins render", text.includes("19"));

    check("B15 the streak renders", text.includes("4"));
}

// ============================================================
section("C. a loss");
// ============================================================

{
    const view = make();

    view.show(settled(THEM));

    const text = allText(view.element);

    check("C1 the verdict names the masked winner (Step421E1)",
        text.includes("PLA### WON THIS ONE"));

    check("C2 it is styled as a loss",
        view.verdictEl.className.includes("--loss"));

    check("C3 the opponent is the winner, named masked",
        text.includes("PLA### WON THIS ONE") &&
        !text.includes("PlayerTwo"));

    check("C4 the rating movement is the loser's",
        view.ratingEl.textContent === "1374 → 1356",
        view.ratingEl.textContent);

    check("C5 the delta is negative",
        view.deltaEl.textContent.includes("-18"));

    check("C6 and styled as a loss",
        view.deltaEl.className.includes("--down"));

    check("C7 XP is still awarded", text.includes("+132"));

    // A loser was not paid. A zero prize would read as "you were
    // paid nothing"; a dash says "this was not yours".
    check("C8 no prize is claimed for the loser",
        view.prizeEl && allText(view.prizeEl).includes("—"),
        allText(view.prizeEl));

    check("C9 the pot figure is not shown as the loser's",
        !allText(view.prizeEl).includes(formatUsdt(20_000_000)));
}

// ============================================================
section("D. nothing is calculated client-side");
// ============================================================

{
    // A payload with NO progression at all: the card must still
    // render the outcome and simply omit what it was not told.
    const view = make();

    view.show({
        matchId: "m", winnerId: ME, settled: true,
        totalPot: 4_000_000, winnerStake: 2_000_000,
        winnerPayout: 3_600_000
    });

    const text = allText(view.element);

    check("D1 it still renders the verdict",
        text.includes("YOU WON"));

    check("D2 no rating movement is invented",
        !view.ratingEl && !view.deltaEl);

    check("D3 no XP is invented", !text.includes("XP"));

    check("D4 the stake and prize still render",
        text.includes(formatUsdt(2_000_000)) &&
        text.includes(formatUsdt(3_600_000)));

    // Told the pot but not the payout, the card does not work one
    // out from the other or show the pot in its place: no prize.
    const potOnly = make();

    potOnly.show({
        matchId: "m", winnerId: ME, settled: true,
        totalPot: 4_000_000, winnerStake: 2_000_000
    });

    check("D4b without the payout there is no prize, and no pot",
        !potOnly.prizeEl &&
        !allText(potOnly.element).includes(formatUsdt(4_000_000)),
        allText(potOnly.element).slice(0, 160));

    // The server's delta is displayed verbatim, even if it
    // disagrees with what Elo would predict.
    const odd = make();

    odd.show(settled(ME, {
        progression: {
            winner: side(ME, "MyPlayer", 1000, 1003),
            loser: side(THEM, "PlayerTwo", 1000, 997)
        }
    }));

    check("D5 the server's delta is shown verbatim",
        odd.deltaEl.textContent.includes("+3"),
        odd.deltaEl.textContent);

    const source = await (await import("node:fs/promises"))
        .readFile(
            new URL("../MatchResultView.js", import.meta.url),
            "utf8");

    const code = source.split("\n")
        .filter((l) => !l.trim().startsWith("//") &&
            !l.trim().startsWith("*"))
        .join("\n");

    check("D6 the view imports no rating calculator",
        !/EloSystem|XpSystem/.test(code));

    check("D7 and computes no delta itself",
        !/rating\s*-\s*ratingBefore|after\s*-\s*before/.test(code));
}

// ============================================================
section("E. buttons use the existing paths");
// ============================================================

{
    let playAgain = 0;
    let lobby = 0;

    const view = make({
        onPlayAgain: () => { playAgain += 1; },
        onReturnToLobby: () => { lobby += 1; }
    });

    view.show(settled(ME));

    check("E1 both buttons exist",
        Boolean(view.playAgainButton) && Boolean(view.lobbyButton));

    check("E2 they are labelled (REMATCH carries entry, Step421E1)",
        view.playAgainButton.textContent === "REMATCH \u00b7 10 USDT" &&
        view.lobbyButton.textContent === "BACK TO TABLES");

    view.playAgainButton.click();

    check("E3 play again calls its handler", playAgain === 1);

    view.lobbyButton.click();

    check("E4 return to lobby calls its handler", lobby === 1);

    const source = await (await import("node:fs/promises"))
        .readFile(
            new URL("../MatchResultView.js", import.meta.url),
            "utf8");

    // The card must not queue a match itself - there is exactly
    // one way into matchmaking and it is the lobby.
    check("E5 the view never joins matchmaking",
        !/joinMatchmaking|readyPaidMatch|matchmaking:join/
            .test(source));

    check("E6 and holds no NetworkManager",
        !/NetworkManager|socket/.test(source));

    // ---- PLAY AGAIN names the table it replays (2026-12-07) ----
    let asked = 0;
    const named = make({
        onPlayAgain: () => { playAgain += 1; },
        playAgainInfo: () => { asked += 1; return { table: "2X \u00b7 DOWNTOWN LONDON", fee: "1 USDT" }; }
    });

    named.show(settled(ME));

    check("E7 PLAY AGAIN carries the entry the lobby names",
        named.playAgainButton.textContent === "REMATCH \u00b7 1 USDT",
        named.playAgainButton.textContent);

    check("E8 and the table is named above the buttons",
        named.tableEl.textContent === "2X \u00b7 DOWNTOWN LONDON" &&
        named.tableEl.style.display === "");

    check("E9 the lobby is asked afresh for every card",
        asked === 1 && (named.show(settled(THEM)), asked === 2));

    check("E10 PLAY AGAIN is the main action, RETURN TO LOBBY the secondary",
        /p3d-result__again/.test(named.playAgainButton.className) &&
        !/p3d-btn--ghost/.test(named.playAgainButton.className) &&
        /p3d-btn--ghost/.test(named.lobbyButton.className));

    const before = playAgain;
    named.playAgainButton.click();

    check("E11 the named button still only calls its handler",
        playAgain === before + 1);

    const nothing = make({ playAgainInfo: () => null });
    nothing.show(settled(ME));

    check("E12 no lobby info: entry from match stake, no table line",
        nothing.playAgainButton.textContent === "REMATCH \u00b7 10 USDT" &&
        nothing.tableEl.style.display === "none");

    const broken = make({ playAgainInfo: () => { throw new Error("lobby gone"); } });

    check("E13 a lobby that throws cannot stop the card",
        broken.show(settled(ME)) === true &&
        broken.playAgainButton.textContent === "REMATCH \u00b7 10 USDT");

    // Amounts grouped like the HUD and the lobby: 1,843.2 not 1843.2.
    const big = make();
    big.show(settled(ME, { totalPot: 2_048_000_000, winnerPayout: 1_843_200_000, winnerStake: 1_024_000_000, loserStake: 1_024_000_000 }));
    const bigText = allText(big.bodyEl);

    check("E14 large amounts are grouped by thousands",
        bigText.includes("1,843.2 USDT") && bigText.includes("1,024 USDT"),
        bigText.slice(0, 200));
}

// ============================================================
section("F. no private data is rendered");
// ============================================================

{
    const view = make();

    view.show(settled(ME, {
        progression: {
            winner: side(ME, "MyPlayer", 1356, 1372, {
                email: "me@test.local",
                password_hash: "$2b$10$hash",
                availableBalance: 987_654_321
            }),
            loser: side(THEM, "PlayerTwo", 1374, 1356)
        }
    }));

    const text = allText(view.element);

    check("F1 no email is rendered",
        !text.includes("me@test.local"));

    check("F2 no password hash is rendered",
        !text.includes("2b$10$hash"));

    check("F3 no balance is rendered",
        !text.includes("987654321"));

    check("F4 the legitimate figures still render",
        text.includes("YOU WON") && text.includes("1372"));

    const source = await (await import("node:fs/promises"))
        .readFile(
            new URL("../MatchResultView.js", import.meta.url),
            "utf8");

    check("F5 nothing iterates the payload",
        !/Object\.(keys|entries|values)\(\s*(p|mine|payload)/
            .test(source));

    check("F6 and never writes innerHTML",
        !/innerHTML/.test(source));
}

// ============================================================
section("G. repeated and mobile-safe");
// ============================================================

{
    const view = make();

    view.show(settled(ME));
    view.show(settled(THEM));

    const text = allText(view.element);

    check("G1 a second result replaces the first",
        text.includes("WON THIS ONE") && !text.includes("YOU WON"));

    check("G2 buttons are not stacked",
        findByClass(view.element, "p3d-result__buttons").length === 1);

    const source = await (await import("node:fs/promises"))
        .readFile(
            new URL("../MatchResultView.js", import.meta.url),
            "utf8");

    check("G3 mobile touch targets are at least 44px",
        /min-height: 44px/.test(source));

    check("G4 the card fits a small screen",
        /max-width: 900px[\s\S]{0,400}width: 100vw/.test(source));
}

// ============================================================
section("H. terminal but UNSETTLED (CP313.3B)");
// ============================================================

/**
 * The server's settlement-FAILURE payload, verbatim from
 * server/server.js - the emit inside the catch around
 * settleMatch. These four fields are the WHOLE payload: no
 * pot, no stake, no progression, no timing.
 */
function pending(winnerId, over = {}) {
    return {
        matchId: "m-1",
        winnerId,
        settled: false,
        settlementPending: true,
        ...over
    };
}

// Anything that would state or imply that money moved.
const MONEY_CLAIM =
    /\b(paid|credited|debited|withdrawn|settled|payout|refunded|transferred)\b/i;

// Anything that would promise WHEN it will move.
const ETA_CLAIM =
    /\b(soon|shortly|momentarily|minute|minutes|hour|hours|second|seconds|day|days|shortly|within|awaiting|processing)\b/i;

{
    check("H1 the settlement-failure payload is accepted",
        accepts(pending(ME)) === true);

    check("H2 and is classified as pending",
        isSettlementPending(pending(ME)) === true);

    check("H3 a settled payload is NOT classified as pending",
        isSettlementPending(settled(ME)) === false);

    check("H4 a refused payload is not classified as pending",
        isSettlementPending({ matchId: "m", winnerId: ME })
            === false);
}

{
    const view = make();

    check("H5 show() renders it", view.show(pending(ME)) === true);

    check("H6 the view records the pending branch",
        view.pending === true);

    const text = allText(view.element);

    check("H7 the header does NOT claim completion",
        text.includes("MATCH ENDED") &&
        !text.includes("MATCH COMPLETE"),
        text);

    check("H8 the pending state is named explicitly",
        text.includes("SETTLEMENT PENDING"));

    check("H9 the authoritative winner is still shown",
        text.includes("YOU WON"));

    check("H10 and is styled as a win",
        view.verdictEl.className.includes("--win"));

    // The single most important assertion in this file: the
    // card carries NO figure. Not a pot, not a stake, not a
    // rating, not a level - there is no number anywhere in it,
    // so there is nothing a player could read as an amount.
    check("H11 NO number of any kind is rendered",
        /\d/.test(text) === false, text);

    check("H12 it never claims money moved",
        MONEY_CLAIM.test(text) === false, text);

    check("H13 it never promises a settlement time",
        ETA_CLAIM.test(text) === false, text);

    check("H14 the money grid is not built",
        findByClass(view.element, "p3d-result__grid").length === 0);

    check("H15 no money cell exists",
        findByClass(view.element, "p3d-result__cell").length === 0);

    check("H16 the rating block is not built",
        view.ratingEl === null && view.deltaEl === null);

    check("H17 the XP bar is not built",
        findByClass(view.element, "p3d-bar").length === 0 &&
        view.xpFillEl === null);

    check("H18 the prize element is not built",
        view.prizeEl === null);

    check("H19 the existing buttons are reused, once",
        findByClass(view.element, "p3d-result__buttons").length === 1
        && view.playAgainButton && view.lobbyButton);
}

{
    // The loser of an unsettled match is the case that had no
    // screen at all before CP313.3B.
    const view = make();

    view.show(pending(THEM));

    const text = allText(view.element);

    check("H20 the loser sees the verdict",
        text.includes("LOSS") && !text.includes("YOU WON"));

    check("H21 the loser is also told settlement is pending",
        text.includes("SETTLEMENT PENDING"));

    check("H22 and is shown no number either",
        /\d/.test(text) === false, text);
}

{
    // ---- HOSTILE PAYLOAD ----
    //
    // The real server never sends money on this shape. If some
    // future emitter did, the card must STILL not print it -
    // the flag decides the card, not the fields present.
    const view = make();

    view.show(pending(ME, {
        totalPot: 20_000_000,
        winnerStake: 10_000_000,
        loserStake: 10_000_000,
        progression: settled(ME).progression
    }));

    const text = allText(view.element);

    check("H23 a pot attached to a pending payload is not shown",
        text.includes(formatUsdt(20_000_000)) === false, text);

    check("H24 a stake attached to it is not shown",
        text.includes(formatUsdt(10_000_000)) === false, text);

    check("H25 progression attached to it is not shown",
        text.includes("PlayerTwo") === false &&
        text.includes("RATING") === false, text);

    check("H26 still no number of any kind",
        /\d/.test(text) === false, text);
}

{
    // ---- PENDING IS A WAYPOINT ----
    // A settled payload arriving later upgrades the card in
    // place. Nothing of the pending card may survive.
    const view = make();

    view.show(pending(ME));
    view.show(settled(ME));

    const text = allText(view.element);

    check("H27 a later settlement replaces the pending card",
        text.includes("MATCH COMPLETE") &&
        !text.includes("SETTLEMENT PENDING"));

    // The prize as credited (the pot less the fee), not the pot.
    check("H28 the money appears on the upgrade",
        text.includes(formatUsdt(18_000_000)));

    check("H29 the pending flag clears",
        view.pending === false);

    check("H30 the pending handles are dropped",
        view.pendingEl === null && view.pendingNoteEl === null);

    check("H31 buttons are still not stacked",
        findByClass(view.element, "p3d-result__buttons").length === 1);
}

{
    const source = await (await import("node:fs/promises"))
        .readFile(
            new URL("../MatchResultView.js", import.meta.url),
            "utf8");

    const start = source.indexOf("_renderPending() {");
    const end = source.indexOf("\n    _render() {");

    check("H32 the pending renderer exists and precedes _render",
        start > -1 && end > start);

    const body = source.slice(start, end);

    for (const field of [
        "totalPot", "winnerStake", "loserStake", "progression",
        "ratingDelta", "xpAwarded", "formatUsdt", "winnerPayout"
    ]) {
        check(`H33 the pending renderer never reads ${field}`,
            body.includes(field) === false);
    }

    check("H34 the branch is taken from the exported predicate",
        /this\.pending\s*=\s*isSettlementPending\(payload\)/
            .test(source));

    check("H35 the money renderer is only reached when NOT pending",
        /if \(this\.pending\) \{\s*this\._renderPending\(\);\s*\} else \{\s*this\._render\(\);/
            .test(source));

    // CP313.3A's resolution must hold: the HUD is not a second
    // settlement surface, and this checkpoint did not become an
    // excuse to make it one.
    const hud = await (await import("node:fs/promises"))
        .readFile(
            new URL("../GameplayHUD.js", import.meta.url),
            "utf8");

    check("H36 GameplayHUD is still not a settlement surface",
        hud.includes("setSettlementState") === false &&
        /settlementPending/.test(hud) === false);

    // The gate in main3d must admit the shape, or every
    // assertion above describes a screen nobody can reach.
    const main = await (await import("node:fs/promises"))
        .readFile(
            new URL("../../main3d.js", import.meta.url),
            "utf8");

    const handler = main.slice(
        main.indexOf('network.socket.on("pool:gameOver"'),
        main.indexOf('network.socket.on("pool:matchVoided"'));

    check("H37 the socket gate defers to the same predicate",
        /payload\.settled !== true && !acceptsResult\(payload\)/
            .test(handler), handler.slice(0, 200));

    // Step 214 re-baseline: the gate is acceptsResult, then
    // showResult() reaches the card (loss care may replace it
    // on a real third loss; wins/pending go straight there).
    check("H38 the handler still reaches the result card",
        /acceptsResult\(payload\)\) \{[\s\S]{0,400}matchResultView\.show\(payload\)/
            .test(handler));
}

// ============================================================
section("I. CHALLENGE A FRIEND opens the private friend picker");
// ============================================================
//
// Wave13-C (2026-12-15): the result payload names no invitee,
// so the button must not create a challenge (the old one-tap
// open PRACTICE post let anyone take the seat). It hands the
// payload to onChallengeFriend and main3d opens the friend
// picker; picking a friend composes the private invitee-only
// challenge (mig 067). The view never calls the network.
{
    let handed = null;
    const view = make({
        onChallengeFriend: (payload) => { handed = payload; }
    });

    view.show(settled(ME));

    check("I1 the button exists and is labelled",
        Boolean(view.challengeButton) &&
        view.challengeButton.textContent === "CHALLENGE A FRIEND");

    view.challengeButton.click();

    check("I2 it hands the match payload to the app",
        handed && handed.matchId === "m-1" && handed.winnerId === ME);

    check("I3 the status line starts empty",
        view.challengeStatusEl.textContent === "");

    view.setChallengeStatus("Could not throw that challenge: TOO_MANY_OPEN", "bad");

    check("I4 a refusal is written on the card, in words",
        view.challengeStatusEl.textContent ===
            "Could not throw that challenge: TOO_MANY_OPEN" &&
        /p3d-result__challenge-status--bad/
            .test(view.challengeStatusEl.className));

    view.setChallengeStatus("Private challenge sent.", "good");

    check("I5 a success line carries the good tone",
        view.challengeStatusEl.textContent ===
            "Private challenge sent." &&
        /p3d-result__challenge-status--good/
            .test(view.challengeStatusEl.className));

    view.setChallengeStatus("");

    check("I6 clearing the line leaves no tone behind",
        view.challengeStatusEl.textContent === "" &&
        !/--bad|--good/.test(view.challengeStatusEl.className));

    const source = await (await import("node:fs/promises"))
        .readFile(
            new URL("../MatchResultView.js", import.meta.url),
            "utf8");

    check("I7 the view never sends the challenge itself",
        !/ChallengeClient|fetch\(/.test(source));

    const main = await (await import("node:fs/promises"))
        .readFile(
            new URL("../../main3d.js", import.meta.url),
            "utf8");

    const hook = main.slice(main.indexOf("onChallengeFriend:"));
    const hookBody = hook.slice(0, hook.indexOf("});"));
    check("I8 the app opens the friend picker, creates nothing",
        /viewState\.show\(VIEW\.FRIENDS\)/.test(hookBody) &&
        /friendsView\.showChallengeHint\(\)/.test(hookBody) &&
        /friendsView\.refresh\(\)/.test(hookBody) &&
        !/ChallengeClient\.create/.test(hookBody),
        hookBody.slice(0, 300));
    check("I9 no open-board challenge constants remain",
        !/CHALLENGE_FRIEND_CATEGORY|CHALLENGE_FRIEND_ENTRY_FEE/.test(main));
    check("I10 the picker path leads to the private compose",
        /challengesBoard\.openForFriend\(/.test(main));
}

console.log(`\n  ${passed} passed, ${failed} failed\n`);

process.exitCode = failed === 0 ? 0 : 1;
