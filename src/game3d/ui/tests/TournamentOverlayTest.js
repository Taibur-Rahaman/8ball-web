import { readFile } from "node:fs/promises";

import TournamentOverlay from "../TournamentOverlay.js";
import TournamentBracket from "../TournamentBracket.js";

import TournamentSession from "../../../tournament/TournamentSession.js";

import { makeDocument, makeNode, allText, findByClass }
    from "./ProgressionUiTestSupport.js";

// ============================================================
// IN-MATCH TOURNAMENT OVERLAY (G5)
// ============================================================
//
// A player in a bracket match could not see the bracket. Leaving
// to look meant abandoning a live real-money game, so in practice
// nobody could tell whether they were in the semi-final or the
// final while they were playing it.
//
// The board is now a LAYER over the running table. That is the
// whole feature, and almost every assertion below is about what
// it must NOT do: it must not leave VIEW.MATCH, must not ready or
// enter a match, must not unsubscribe, and must not become a
// second source of tournament state.
//
// Run: node src/game3d/ui/tests/TournamentOverlayTest.js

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

/** Source with comments stripped and CRLF normalised. */
const executable = (source) => source
    .replace(/\r\n/g, "\n")
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .split("\n")
    .filter((l) => !l.trim().startsWith("//"))
    .join("\n");

const TID = "11111111-2222-4333-8444-555555555555";
const ME = "me-user-id";
const THEM = "them-user-id";

const BRACKET = Object.freeze({
    size: 4,
    rounds: 2,
    championId: null,
    matches: [
        { id: "r1m0", round: 1, playerA: ME, playerB: THEM,
            resolved: true, winnerId: ME },
        { id: "r1m1", round: 1, playerA: "u3", playerB: "u4",
            resolved: true, winnerId: "u3" },
        { id: "r2m0", round: 2, playerA: ME, playerB: "u3",
            resolved: false, winnerId: null }
    ]
});

const PLAYERS = Object.freeze([
    { userId: ME, username: "Me", seed: 1, status: "PLAYING" },
    { userId: THEM, username: "Them", seed: 4, status: "ELIMINATED" },
    { userId: "u3", username: "Third", seed: 2, status: "PLAYING" },
    { userId: "u4", username: "Fourth", seed: 3, status: "ELIMINATED" }
]);

const snapshot = (o = {}) => ({
    tournamentId: TID,
    state: "PLAYING",
    tournament: { id: TID, name: "Autumn Cup", status: "IN_PROGRESS" },
    you: { registered: true, seed: 1, status: "PLAYING" },
    bracket: BRACKET,
    players: PLAYERS,
    myMatch: { matchId: "m1", round: 2 },
    playing: true,
    championId: null,
    payouts: [],
    ...o
});

const auth = { user: { id: ME } };

/** A tournament client that records every call it receives. */
function makeClient() {

    const calls = [];

    return {
        calls,
        async get(id) { calls.push(["get", id]); return { ok: false }; },
        async myMatch(id) {
            calls.push(["myMatch", id]);
            return { ok: false };
        },
        async mine() { calls.push(["mine"]); return { ok: false }; },
        async list() { calls.push(["list"]); return { ok: false }; },
        async register(id) {
            calls.push(["register", id]);
            return { ok: false };
        }
    };

}

function makeOverlay(extra = {}) {

    return new TournamentOverlay({
        authClient: auth,
        document: makeDocument(),
        ...extra
    });

}

console.log("\nIN-MATCH TOURNAMENT OVERLAY\n");

// ============================================================
section("A. it opens, closes, and stays one overlay");
// ============================================================

{
    const overlay = makeOverlay();

    check("A1 it starts closed",
        overlay.isOpen() === false &&
        !/--show/.test(overlay.element.className),
        overlay.element.className);

    overlay.show(snapshot());

    check("A2 showing opens it",
        overlay.isOpen() === true &&
        /p3d-tover--show/.test(overlay.element.className));

    check("A3 it drew the server's bracket",
        allText(overlay.element).includes("Third"),
        allText(overlay.element).slice(0, 200));

    check("A4 and named the tournament",
        allText(overlay.element).includes("AUTUMN CUP"));

    // Requirement I: repeated opens must not stack.
    for (let i = 0; i < 5; i += 1) {
        overlay.show(snapshot());
    }

    // ---- A5 COUNTS PER FAMILY SINCE CP171 ----
    //
    // This counted every "--show" in the className and required
    // exactly one. The element now carries the shared .p3d-scrim
    // classes alongside its own, so an open board legitimately
    // has two: p3d-scrim--show and p3d-tover--show.
    //
    // The claim is unchanged - repeated opens must not STACK a
    // modifier - so it is now counted per family. Asserting a
    // total of two would let the two families drift (one stacked,
    // one missing) while the sum stayed right.
    const scrimShows = (overlay.element.className
        .match(/p3d-scrim--show/g) || []).length;

    const toverShows = (overlay.element.className
        .match(/p3d-tover--show/g) || []).length;

    check("A5 repeated opens do not stack the view modifier",
        toverShows === 1, `found ${toverShows}`);

    check("A5b nor the shared one",
        scrimShows === 1, `found ${scrimShows}`);

    check("A5c and both are present - the shared class is not "
        // .p3d-scrim carries pointer-events; losing it on a
        // rewrite would leave the board unable to be clicked.
        + "dropped by the className rewrite",
        /(^| )p3d-scrim( |$)/.test(overlay.element.className) &&
        /(^| )p3d-tover( |$)/.test(overlay.element.className),
        overlay.element.className);

    const boards = overlay.card.children.filter(
        (c) => c === overlay.bracketView.element).length;

    check("A6 repeated opens leave exactly one board",
        boards === 1, `found ${boards}`);

    const rounds = allText(overlay.element)
        .split("SEMI-FINALS").length - 1;

    check("A7 and draw each round exactly once",
        rounds === 1, `found ${rounds}`);

    check("A8 closing closes it",
        overlay.close() === true &&
        overlay.isOpen() === false &&
        !/--show/.test(overlay.element.className));

    check("A9 closing twice is harmless and reports honestly",
        overlay.close() === false &&
        overlay.isOpen() === false);

    check("A10 it can be reopened after closing",
        overlay.show(snapshot()) === true &&
        overlay.isOpen() === true);
}

{
    // Listeners are bound once at construction, never per open.
    const overlay = makeOverlay();

    const before = overlay.closeButton.listenerCount("click");

    for (let i = 0; i < 6; i += 1) {
        overlay.show(snapshot());
        overlay.close();
    }

    check("A11 open/close cycles bind no extra listeners",
        overlay.closeButton.listenerCount("click") === before &&
        before === 1,
        `before=${before} after=${overlay.closeButton
            .listenerCount("click")}`);

    check("A12 nor on the backdrop",
        overlay.element.listenerCount("click") === 1);
}

// ============================================================
section("B. every way of closing it works");
// ============================================================

{
    const closed = [];

    const overlay = makeOverlay({ onClose: () => closed.push(1) });

    overlay.show(snapshot());

    overlay.closeButton.click();

    check("B1 the CLOSE button closes it",
        overlay.isOpen() === false && closed.length === 1);

    // Escape.
    overlay.show(snapshot());

    check("B2 Escape closes it",
        overlay.handleKeydown({ key: "Escape" }) === true &&
        overlay.isOpen() === false);

    overlay.show(snapshot());

    check("B3 another key does not",
        overlay.handleKeydown({ key: "a" }) === false &&
        overlay.isOpen() === true);

    check("B4 Escape while closed does nothing",
        overlay.close() === true &&
        overlay.handleKeydown({ key: "Escape" }) === false);

    // Click-outside: only the backdrop itself, never a click that
    // landed on the card.
    overlay.show(snapshot());

    for (const fn of overlay.element.listeners.click || []) {
        fn({ target: overlay.card });
    }

    check("B5 a click on the card does NOT close it",
        overlay.isOpen() === true,
        "clicking the bracket must not dismiss it");

    for (const fn of overlay.element.listeners.click || []) {
        fn({ target: overlay.element });
    }

    check("B6 a click on the backdrop closes it",
        overlay.isOpen() === false);
}

// ============================================================
section("C. it is READ-ONLY, structurally");
// ============================================================

{
    // Requirements C-G: nothing the overlay does can reach the
    // network, the session or the match.
    const src = executable(await read("../TournamentOverlay.js"));

    for (const forbidden of [
        "enterMatch", "readyPaidMatch", "subscribeTournament",
        "unsubscribeTournament", "markSubscribePending",
        "handleMatchReady", "joinMatchmaking"
    ]) {

        check(`C1 the overlay never calls ${forbidden}`,
            !new RegExp(`${forbidden}\\s*\\(`).test(src));

    }

    check("C2 it constructs no TournamentSession",
        !/new TournamentSession/.test(src),
        "there must be exactly one session on the page");

    check("C3 it opens no socket",
        !/io\(|\.emit\(|socket/i.test(src));

    check("C4 it holds no tournament client",
        !/tournamentClient/.test(src),
        "no client means no possible fetch");

    check("C5 it calls no session lifecycle method",
        !/\.(refresh|restore|follow|unfollow|leave)\s*\(/.test(src));

    check("C6 it navigates nowhere",
        !/viewState|VIEW\.|\.show\(VIEW/.test(src),
        "the match underneath is never left");

    // Deliberately NOT matching bare decimals: "0.7" also occurs
    // in every rgba() alpha in the stylesheet, which is how this
    // assertion first failed against a colour. Prize logic is
    // named, so match the names.
    check("C7 it computes no prize",
        !/\bPRIZE_SHARES|\bBPS\b|splitPool|payablePlacings|formatUsdt|entryFeeUnits|prizePoolUnits/
            .test(src),
        "the board shows who played whom, not what it paid");

    check("C8 it derives no tournament state",
        !/deriveState|isPlayable|isMyMatch/.test(src),
        "state arrives on the snapshot, already decided");
}

{
    // The same, proven by execution rather than by reading: a
    // client handed to the SESSION must see no traffic caused by
    // the overlay.
    const client = makeClient();

    const session = new TournamentSession({
        tournamentClient: client, authClient: { userId: ME }
    });

    session.follow(TID);

    const callsBefore = client.calls.length;

    const overlay = makeOverlay();

    overlay.show(session.snapshot());
    overlay.update(session.snapshot());
    overlay.close();
    overlay.show(session.snapshot());
    overlay.close();

    check("C9 opening and closing causes NO network calls",
        client.calls.length === callsBefore,
        JSON.stringify(client.calls.slice(callsBefore)));

    check("C10 and does not disturb the session's subscription",
        session.subscription === "IDLE" &&
        session.subscriptionReason === null);

    check("C11 nor its ready guard",
        session._readySentFor === null,
        "opening a board is not readying a match");

    check("C12 nor the tournament it follows",
        session.tournamentId === TID);
}

// ============================================================
section("D. it reads the ONE session, live");
// ============================================================

{
    const overlay = makeOverlay();

    overlay.show(snapshot());

    check("D1 it shows the player's state in words",
        allText(overlay.element).includes("Your match is under way"),
        allText(overlay.element).slice(0, 220));

    check("D2 it never shows the raw state code",
        !allText(overlay.element).includes("MATCH_READY") &&
        !allText(overlay.element).includes("IN_PROGRESS"));

    // The bracket moves while the board is open.
    const advanced = {
        ...BRACKET,
        championId: ME,
        matches: BRACKET.matches.map((m) => m.round === 2
            ? { ...m, resolved: true, winnerId: ME }
            : m)
    };

    overlay.update(snapshot({
        bracket: advanced, state: "CHAMPION"
    }));

    check("D3 a live update redraws the board",
        overlay.isOpen() === true &&
        allText(overlay.element).includes("Champion"));

    // Per family since CP171 - see A5. The element carries the
    // shared .p3d-scrim classes as well as its own.
    check("D4 and does not reopen or duplicate it",
        (overlay.element.className.match(/p3d-tover--show/g) || [])
            .length === 1 &&
        (overlay.element.className.match(/p3d-scrim--show/g) || [])
            .length === 1 &&
        (allText(overlay.element).split("FINAL").length - 1) >= 1,
        overlay.element.className);

    check("D5 an update with no snapshot keeps the last one",
        overlay.update(null) === true &&
        allText(overlay.element).includes("Champion"),
        "a null update must not blank a live board");

    check("D6 an unknown state shows nothing rather than a code",
        (() => {
            overlay.update(snapshot({ state: "WAT_IS_THIS" }));
            return !allText(overlay.element).includes("WAT_IS_THIS");
        })());
}

{
    // No tournament at all - the overlay must fail readable.
    const overlay = makeOverlay();

    overlay.show(null);

    check("D7 with no snapshot it says so plainly",
        allText(overlay.element).includes("No knockout"),
        allText(overlay.element).slice(0, 160));

    check("D8 and still opened without throwing",
        overlay.isOpen() === true);
}

{
    // An empty bracket is a real server state - the field has not
    // filled yet - and must not render as a broken board.
    const overlay = makeOverlay();

    overlay.show(snapshot({ bracket: null }));

    check("D9 an undrawn bracket explains itself",
        allText(overlay.element).includes("drawn when the"),
        allText(overlay.element).slice(0, 200));
}

// ============================================================
section("E. it is not a view, and does not become one");
// ============================================================

{
    const main = executable(await read("../../main3d.js"));

    check("E1 the overlay is never registered with viewState",
        !/viewState\.register\([\s\S]{0,60}tournamentOverlay/
            .test(main),
        "registering it would HIDE VIEW.MATCH");

    check("E2 no new VIEW constant was invented for it",
        !/VIEW\.TOURNAMENT_OVERLAY|VIEW\.BRACKET/.test(main));

    // ViewState's own comments have always said "overlay" and
    // "bracket" - it describes itself as an overlay switcher - so
    // a keyword scan proves nothing. What matters is the VIEW
    // enum, which is the actual contract, and that the file has no
    // knowledge of the new component.
    const viewSrc = await read("../ViewState.js");

    const viewNames = [...viewSrc.matchAll(/^\s{4}([A-Z_]+):\s*"/gm)]
        .map((m) => m[1]);

    // ---- CP215: the bare count was replaced by a named set ----
    //
    // This read `viewNames.length === 9`, which pinned the TOTAL
    // number of views in the product to a number this suite has no
    // opinion about. CP215 added VIEW.WALLET - a legitimate view,
    // nothing to do with tournaments - and a test about the
    // tournament overlay failed.
    //
    // The pin is kept, but as an explicit set rather than an
    // integer: a new view still has to be added here deliberately,
    // and now the diff says which one and the failure names it.
    // The clause that actually carries this suite's meaning - no
    // view was invented FOR THE OVERLAY - is unchanged.
    // 2026-12-07: FRIENDS, the friends screen - a legitimate
    // view with nothing to do with tournaments.
    // 2026-12-12: CHAT (Global Chat, migration 051) and CHALLENGES
    // (the challenge board, migration 049) - legitimate views with
    // nothing to do with tournaments.
    // 2026-12-13: SEASONS, CLUBS, REPLAYS (WS5 views) and
    // NOTIFICATIONS (plan P5, the in-app list) - legitimate views
    // with nothing to do with tournaments. None of the four is
    // an overlay view: each is a lobby-reachable screen on the
    // same running scene, like CHALLENGES (ViewState.js).
    // 2026-12-15: AFFILIATE (the INVITE screen, client
    // changes §7) - a legitimate lobby-reachable view with
    // nothing to do with tournaments, not an overlay view.
    // 2026-12-15: SETTINGS (orientation/sound/vibration/
    // watch opt-out, client changes section 2) - same.
    // 2026-12-20: ADMIN_REPORTS (Step 203 admin reports UI) - a
    // deliberate admin view with nothing to do with tournaments,
    // not an overlay view. Run75 flagged it as unexpected here
    // because Step 203 added the view without re-baselining this
    // pin; admitted deliberately in Step 205.
    const KNOWN_VIEWS = [
        "LOGIN", "LOBBY", "SEARCHING", "MATCH", "RESULT",
        "PROFILE", "LEADERBOARD", "FRIENDS", "WALLET",
        // Step422: CHAT view removed - chat is ChatDrawer.
        "TOURNAMENT", "TOURNAMENT_DETAIL", "CHALLENGES",
        "SEASONS", "CLUBS", "REPLAYS", "COACH", "NOTIFICATIONS", "AFFILIATE", // COACH added 15 Dec 2026 (coach/drills entry), not for the overlay
        "SETTINGS", "SHOP", "VENUES", // SHOP Wave24-B, VENUES Wave 26 (all-16 page) - neither for the overlay
        "ADMIN_REPORTS", // Step 203 admin reports UI, 2026-12-20 - not for the overlay
        // 2026-12-20 Step 213 Final design: YOUR_GAME /
        // MATCH_HISTORY (profile doors), REPORT_PROBLEM /
        // HELP / ADD_TO_HOME (trust pages) - deliberate
        // lobby-reachable screens, none an overlay view;
        // the OVERLAY|BRACKET ban below still stands.
        "YOUR_GAME", "MATCH_HISTORY", "REPORT_PROBLEM",
        "HELP", "ADD_TO_HOME",
        // 2026-12-20 Step214 missing screens: loss care /
        // streak-goals / private lounge / buy-avatar -
        // deliberate screens, none an overlay view.
        "LOSS_CARE", "STREAK_GOALS", "PRIVATE_LOUNGE",
        "BUY_AVATAR",
        // 2026-12-20 Step 223D missing pages: DAILY_SPIN
        // (full page, was a Home popup), FIRST_GAME (guide,
        // had no screen) and INCOMING_CHALLENGE (dedicated
        // page, was a board card state) - deliberate
        // lobby-reachable screens, none an overlay view.
        // Admitted deliberately after verifying main3d
        // registers all three, maps them in PAGE_OF_VIEW
        // ("none") and excludes them from the fixed
        // CurrencyHud; run87 flagged them here because
        // Step 223D added the views without re-baselining
        // this pin.
        "DAILY_SPIN", "FIRST_GAME", "INCOMING_CHALLENGE",
        // 2026-12-21 Step 247 (backlog A7): PRACTICE -
        // practice level picker full page (was a Home
        // popup; Daily Spin already a page since 223D) -
        // deliberate lobby-reachable screen, not an
        // overlay view. Admitted after verifying main3d
        // registers it, maps it in PAGE_OF_VIEW ("none")
        // and excludes it from the fixed CurrencyHud.
        "PRACTICE",
        // 2026-12-23 Step 345 remaining screens: ACCOUNT /
        // SUPPORT / BLOCKED / TERMS_PRIVACY - deliberate
        // task pages behind Settings/Help/Login, none an
        // overlay view. Admitted deliberately after
        // verifying main3d registers all four, maps them
        // in PAGE_OF_VIEW (null, chrome.json task pages)
        // and excludes them from the fixed CurrencyHud;
        // run138 flagged them here because Step 345 added
        // the views without re-baselining this pin.
        "ACCOUNT", "SUPPORT", "BLOCKED", "TERMS_PRIVACY",
        // Step357b: CHALLENGE_SENT (Step353 batch3 waiting
        // page) - deliberate task page, admitted after
        // verifying main3d registers it + PAGE_OF_VIEW
        // null (E3b below now covers it too).
        "CHALLENGE_SENT",
        // Step480 cycle48 (2026-12-30) re-baseline:
        // FOUNDING_TABLE / PLAYER_PASSPORT are the
        // Step454G marketing pages (Own Your Table founding
        // reservation, interest-only; Player Passport real
        // stamps) - deliberate full pages, neither an
        // overlay view. Admitted after verifying main3d
        // registers both and maps both in PAGE_OF_VIEW
        // ("none"); E3c below pins that so these cannot
        // become stray enum entries admitted just to
        // silence E3.
        "FOUNDING_TABLE", "PLAYER_PASSPORT"
    ];

    const unexpected = viewNames.filter(
        (n) => !KNOWN_VIEWS.includes(n));

    check("E3 ViewState gained no view for the overlay",
        unexpected.length === 0 &&
        KNOWN_VIEWS.every((n) => viewNames.includes(n)) &&
        !viewNames.some((n) => /OVERLAY|BRACKET/.test(n)),
        `unexpected: [${unexpected.join(",")}] all: `
        + viewNames.join(","));

    check("E3a and does not know the component exists",
        !/TournamentOverlay/.test(viewSrc));

    // Step 347: the four Step 345 views admitted above
    // must stay real registered task pages (element
    // registered, PAGE_OF_VIEW null), not stray enum
    // entries admitted just to silence E3.
    check("E3b Step345 views registered task pages, PAGE null",
        ["ACCOUNT", "SUPPORT", "BLOCKED", "TERMS_PRIVACY",
            "CHALLENGE_SENT"]
            .every((n) =>
                new RegExp(
                    `viewState\\.register\\(\\s*VIEW\\.${n},`)
                    .test(main) &&
                new RegExp(`\\[VIEW\\.${n}\\]: null`)
                    .test(main)));

    // Step480 cycle48: same guard as E3b for the Step454G
    // pages admitted above (registered + PAGE_OF_VIEW
    // "none", bar shown, no tab current).
    check("E3c Step454G views registered pages, PAGE none",
        ["FOUNDING_TABLE", "PLAYER_PASSPORT"]
            .every((n) =>
                new RegExp(
                    `viewState\\.register\\(\\s*VIEW\\.${n},`)
                    .test(main) &&
                new RegExp(`\\[VIEW\\.${n}\\]: "none"`)
                    .test(main)));

    check("E4 opening it shows no view",
        !/onTournamentRequested = \(\) => \{[\s\S]{0,300}viewState\.show/
            .test(main),
        "the player must stay exactly where they are");

    check("E5 opening reads the existing session's snapshot",
        /tournamentOverlay\.show\(\s*tournamentSession\.snapshot\(\)/
            .test(main),
        "one state source, not two");

    check("E6 the button is only offered on a bracket match",
        /setTournamentAvailable\(isBracketMatch\)/.test(main));

    check("E7 and that is decided by the session's own my-match",
        /isBracketMatch = Boolean\([\s\S]{0,200}myMatch\.matchId === matchId/
            .test(main),
        "never from anything in the payload");
}

// ============================================================
section("F. live events while the board is open");
// ============================================================

{
    const main = executable(await read("../../main3d.js"));

    // pool:gameOver - requirement L.
    check("F1 a settled gameOver closes the board",
        /settled !== true[\s\S]{0,400}tournamentOverlay\.close\(\)/
            .test(main));

    check("F2 it closes BEFORE any navigation",
        (() => {
            const close = main.indexOf("tournamentOverlay.close()");
            const advance = main.indexOf(
                'payload.status === "TOURNAMENT_ADVANCE"');
            return close > -1 && advance > -1 && close < advance;
        })(),
        "a board left open would hang over the next screen");

    check("F3 the existing advancement behaviour is untouched",
        /TOURNAMENT_ADVANCE[\s\S]{0,300}handleMatchEnded\(\)[\s\S]{0,200}VIEW\.TOURNAMENT_DETAIL/
            .test(main));

    // ---- CP313.3B: RE-ANCHORED, AND NARROWED HONESTLY ----
    //
    // This asserted the literal text of the old guard,
    // `payload.settled !== true`, and was named for the claim
    // that NO unsettled gameOver gets past it.
    //
    // That claim is no longer true, and the change was
    // deliberate. The server's settlement-FAILURE payload
    // (settled:false + settlementPending:true) is terminal: the
    // match is over and will not resume. It now proceeds, so
    // the board closes and the pending result card is shown -
    // leaving the board open over a finished match is the bug
    // F2 exists to prevent, and it applied to this shape too.
    //
    // What F4 guards is unchanged and is what the detail line
    // always said: the early return still guards everything
    // below it, for every payload that is NOT terminal. The
    // bare pre-settlement announce is the case that proves it.
    check("F4 a non-terminal gameOver still closes nothing",
        /if \(!payload \|\|\s*\n?\s*\(payload\.settled !== true && !acceptsResult\(payload\)\)\) \{\s*return;/
            .test(main),
        "the early return still guards everything below it");

    // tournament:matchReady - requirement K.
    check("F5 matchReady still does not auto-enter",
        !/onTournamentMatchReady[\s\S]{0,300}(readyPaidMatch|enterMatch)/
            .test(main));

    check("F6 and still does not navigate away from a live match",
        /onMatchOffered:[\s\S]{0,200}VIEW\.MATCH[\s\S]{0,40}return;/
            .test(main));

    // A live update reaches the open board without polling.
    check("F7 a refresh redraws an open board",
        /onRefresh:[\s\S]{0,400}tournamentOverlay\.isOpen\(\)[\s\S]{0,120}update\(/
            .test(main));

    check("F8 and only when it is actually open",
        /if \(tournamentOverlay &&\s*\n?\s*tournamentOverlay\.isOpen\(\)\)/
            .test(main));

    // RE-BASELINED 2026-12-15 (Wave 3, section 2): main3d's
    // one interval is the presentation-switch recheck, not
    // tournament polling; a second interval, or a timeout
    // driving the overlay, still fails here.
    // RE-BASELINED 2026-12-20 (missing screens): second
    // interval is ball-in-hand poll, not overlay polling.
    // Step420A: third interval is the 20s venues-activity
    // refresh (Sir: venues counts/refresh), not overlay.
    check("F9 no polling was introduced",
        (main.match(/setInterval/g) || []).length === 3 &&
        /presentationTimer = setInterval/.test(main) &&
        /bihTimer = setInterval/.test(main) &&
        /venuesActivityTimer = setInterval/.test(main) &&
        !/setTimeout\([\s\S]{0,40}tournamentOverlay/
            .test(main));
}

// ============================================================
section("G. J3 - a finished tournament cannot yank a live match");
// ============================================================

{
    const main = executable(await read("../../main3d.js"));

    check("G1 onFinished now checks VIEW.MATCH before navigating",
        /onFinished:[\s\S]{0,900}getCurrentView\(\) === VIEW\.MATCH[\s\S]{0,60}return;/
            .test(main),
        "this guard is the J3 fix");

    check("G2 the finished payload is still delivered",
        /onFinished:[\s\S]{0,300}applyFinished\(/.test(main),
        "deferring navigation must not drop the result");

    const finished = main.slice(main.indexOf("onFinished:"));

    const guardAt = finished.indexOf(
        "getCurrentView() === VIEW.MATCH");

    const applyAt = finished.indexOf("applyFinished(");

    check("G3 the payload is applied BEFORE the guard returns",
        applyAt > -1 && guardAt > -1 && applyAt < guardAt,
        `apply@${applyAt} guard@${guardAt} - the champion and ` +
        "payouts must be waiting when the match ends");

    check("G4 normal behaviour is preserved off a live table",
        /return;\s*\n\s*\}\s*\n\s*viewState\.show\(VIEW\.TOURNAMENT_DETAIL\);/
            .test(finished),
        "not in a match: still goes straight to the bracket");
}

// ============================================================
section("H. the button cannot cost a shot");
// ============================================================

{
    const hud = await read("../GameplayHUD.js");

    check("H1 the HUD root still ignores pointers",
        /\.p3d-hud \{[\s\S]{0,300}pointer-events: none/.test(hud),
        "controls opt IN; everything else stays transparent");

    check("H2 the button opts in through the shared class",
        /p3d-btn p3d-hud__tournament/.test(hud) &&
        /\.p3d-btn \{[\s\S]{0,120}pointer-events: auto/.test(hud));

    check("H3 it is hidden until a tournament match starts",
        /this\.tournamentBtn\.style\.display = "none"/.test(hud));

    check("H4 it uses the existing callback pattern",
        /this\.onTournament = options\.onTournament \|\| null/
            .test(hud));

    check("H5 the HUD readies nothing and knows no tournament",
        !/readyPaidMatch|enterMatch|TournamentSession|tournamentClient/
            .test(hud),
        "it forwards a button press and stops");

    check("H6 a 44px touch target on every platform",
        /\.p3d-hud__tournament \{[\s\S]{0,200}min-height: 44px/
            .test(hud));

    check("H7 and explicitly at the mobile breakpoint",
        /@media \(max-width: 720px\) \{\s*\n[\s\S]{0,400}\.p3d-hud__tournament \{[\s\S]{0,160}min-height: 44px/
            .test(hud));

    check("H8 it is positioned clear of the player panels",
        /\.p3d-hud__tournament \{[\s\S]{0,200}left: var\(--pad\)/
            .test(hud) &&
        /\.p3d-hud__players \{[\s\S]{0,200}left: 50%/.test(hud),
        "top-left vs centred - they cannot overlap");
}

{
    const scene = await read("../../gameplay/GameplayScene.js");

    check("H9 the scene only forwards the request",
        /onTournament: \(\) => \{[\s\S]{0,220}this\.onTournamentRequested\(\)/
            .test(scene));

    check("H10 the scene gained no tournament knowledge",
        !/TournamentSession|tournamentClient|readyPaidMatch|enterMatch/
            .test(scene));
}

// ============================================================
section("I. mobile and the safe area");
// ============================================================

{
    const src = await read("../TournamentOverlay.js");

    check("I1 the overlay has the shared mobile breakpoint",
        /@media \(max-width: 720px\)/.test(src));

    check("I2 the close control is a 44px touch target",
        /\.p3d-tover__close \{[\s\S]{0,300}min-height: 44px/
            .test(src) &&
        /min-width: 44px/.test(src));

    check("I3 it respects the safe area",
        /env\(safe-area-inset-bottom\)/.test(src));

    // ---- I4 / I5 FOLLOW THE RULES INTO THE PRIMITIVE ----
    //
    // CP171 moved overflow-x and the pointer-events pair into
    // overlayPrimitive.js. The claims are unchanged, so the
    // assertions follow the rules rather than the file - and
    // they are now made in TWO places, which the originals could
    // not do: the rule exists, AND the element actually carries
    // the class that delivers it. A source-only check would have
    // passed even if the class were never applied.
    const primitive = await read("../overlayPrimitive.js");

    check("I4 it cannot overflow horizontally",
        /\.p3d-panel \{[\s\S]{0,200}overflow-x: hidden/
            .test(primitive),
        "the shared panel must bound its own width");

    check("I4b and the card actually carries .p3d-panel",
        /(^| )p3d-panel( |$)/.test(makeOverlay().card.className),
        "the rule is useless if the class is never applied");

    check("I5 a closed board never swallows a pointer",
        /\.p3d-scrim \{[\s\S]{0,300}pointer-events: none/
            .test(primitive) &&
        /\.p3d-scrim--show \{[\s\S]{0,120}pointer-events: auto/
            .test(primitive),
        "this is what stops it stealing a shot while hidden");

    check("I5b and the closed element carries .p3d-scrim WITHOUT "
        + "the --show modifier",
        (() => {
            const o = makeOverlay();
            return /(^| )p3d-scrim( |$)/.test(o.element.className) &&
                !/p3d-scrim--show/.test(o.element.className);
        })(),
        "a closed board must not be clickable");

    // The ordering the primitive's header calls load-bearing:
    // equal specificity means the LATER sheet wins, so the shared
    // one must be injected first for a view to override it.
    check("I5c the primitive is injected BEFORE the view's sheet",
        (() => {
            const doc = makeDocument();
            makeOverlay({ document: doc });
            const ids = doc.head.children.map((n) => n.id);
            const shared = ids.indexOf("p3d-overlay-primitive");
            const own = ids.indexOf("pool3d-tournament-overlay-style");
            return shared > -1 && own > -1 && shared < own;
        })(),
        "a view could not override the shared rules");

    check("I6 long tournament names wrap",
        /overflow-wrap: anywhere/.test(src));

    check("I7 it goes full-bleed on a phone",
        /max-width: 720px\)[\s\S]{0,400}width: 100vw/.test(src));
}

// ============================================================
section("J. the shared bracket renderer");
// ============================================================

{
    const src = executable(await read("../TournamentBracket.js"));

    check("J1 the renderer has no client",
        !/tournamentClient|fetch\(|await /.test(src));

    check("J2 it opens no socket",
        !/io\(|\.emit\(|socket/i.test(src));

    check("J3 it navigates nowhere",
        !/viewState|VIEW\./.test(src));

    check("J4 it readies and enters nothing",
        !/readyPaidMatch|enterMatch|subscribe/i.test(src));

    check("J5 it computes no prize",
        !/0\.7|7000|BPS|splitPool|formatUsdt|entryFee/.test(src));

    // The renderer used to compare node.winnerId. The PERSISTED
    // bracket - what GET /api/tournaments/:id returns, unmapped -
    // stores `winner`, so that comparison never matched real
    // server data and the won/lost styling silently never
    // applied. The property asserted is unchanged: a winner is
    // READ, never assigned.
    check("J6 it decides no winner - it reads one",
        /nodeWinner === userId/.test(src) &&
        !/\bwinner\w*\s*=(?!=)\s*(playerA|playerB|me|userId)/
            .test(src));

    check("J6a it reads the bracket's authoritative field",
        /n\.winner !== undefined/.test(src),
        "`winner` is what advance() writes into the bracket");

    check("J6b and still accepts the legacy winnerId shape",
        /n\.winnerId/.test(src),
        "callers already passing that shape keep working");

    check("J7 it runs no advancement",
        !/advance\(|createBracket\(|playableMatches\(/.test(src));
}

{
    // Both consumers get the same board from the same code.
    const bracket = new TournamentBracket({
        document: makeDocument()
    });

    bracket.render({
        bracket: BRACKET, players: PLAYERS, userId: ME
    });

    const text = allText(bracket.element);

    check("J8 it labels rounds from the end",
        text.includes("SEMI-FINALS") && text.includes("FINAL"));

    check("J9 it draws the server's names and seeds",
        text.includes("Me") && text.includes("Third") &&
        text.includes("#1"));

    // ---- 2026-12-13: no JSON.stringify of the tree ----
    //
    // These checks used to stringify bracket.element.children
    // and search the JSON for the class. That worked only while
    // the DOM stub set no parentNode: now that it does - the
    // 13 Dec reporting/blocking push made it faithful, and
    // production code reads parentNode (TournamentBracket.js
    // :568, GlobalChatView.js:619) - every child points back
    // at its parent, the tree is circular, and stringify throws
    // before J10 runs. A real DOM is circular the same way, so
    // the stringify was the unfaithful layer, not the stub.
    // findByClass walks the live tree and reads className
    // directly, which is what these checks always meant: a
    // node carries the class. Each slot row carries --won or
    // --lost at most once (TournamentBracket.js:642-644), so
    // the counts below are the counts the JSON split counted.
    check("J10 it marks the player's own node",
        findByClass(bracket.element, "p3d-tdet__node--mine")
            .length > 0);

    check("J11 a resolved node reads the server's winner",
        findByClass(bracket.element, "p3d-tdet__slot--won")
            .length > 0);

    // Re-rendering must replace, never append.
    bracket.render({
        bracket: BRACKET, players: PLAYERS, userId: ME
    });

    const semis = allText(bracket.element)
        .split("SEMI-FINALS").length - 1;

    check("J12 re-rendering replaces rather than stacks",
        semis === 1, `found ${semis}`);

    // ---- THE REAL SERVER SHAPE ----
    //
    // Every fixture above uses `winnerId`, which is how the bug
    // hid: the persisted bracket uses `winner`, so on live data no
    // node ever matched and nobody was ever drawn as having won.
    // This renders the shape the server actually sends.
    {
        const live = new TournamentBracket({
            document: makeDocument()
        });

        live.render({
            bracket: {
                size: 4, rounds: 2, championId: null,
                matches: [
                    { id: "r1m0", round: 1, playerA: ME,
                        playerB: THEM, resolved: true, winner: ME },
                    { id: "r2m0", round: 2, playerA: ME,
                        playerB: null, resolved: false, winner: null }
                ]
            },
            players: PLAYERS,
            userId: ME
        });

        check("J12a the server's `winner` field marks the winner",
            findByClass(live.element, "p3d-tdet__slot--won")
                .length > 0,
            "this is what the winnerId-only comparison missed");

        check("J12b and the loser",
            findByClass(live.element, "p3d-tdet__slot--lost")
                .length > 0);

        check("J12c an unresolved node marks neither",
            findByClass(live.element, "p3d-tdet__slot--won")
                .length === 1,
            "only the resolved match has a winner");
    }

    check("J13 an unknown player renders safely",
        (() => {
            bracket.render({
                bracket: {
                    rounds: 1,
                    matches: [{ round: 1, playerA: "ghost",
                        playerB: null, resolved: false }]
                },
                players: [], userId: ME
            });
            const t = allText(bracket.element);
            return t.includes("Player") &&
                (t.includes("TBD") ||
                 t.includes("To be decided"));
        })());
}

// ============================================================
section("K. 1v1 is untouched");
// ============================================================

{
    const shell = await read("../AppShell.js");
    const main = executable(await read("../../main3d.js"));

    check("K1 AppShell still knows nothing about tournaments",
        !/tournament/i.test(shell));

    check("K2 AppShell has no overlay of its own",
        !/tournamentOverlay|TournamentOverlay/.test(shell));

    check("K3 the 1v1 auto-ready is unchanged",
        /_sendReadyOnce\(matchId\)/.test(shell) &&
        /this\._readySentFor === matchId/.test(shell));

    check("K4 the result card path is unchanged",
        /acceptsResult\(payload\)[\s\S]{0,120}matchResultView\.show\(payload\)/
            .test(main));

    check("K5 a 1v1 table is offered no tournament button",
        /setTournamentAvailable\(isBracketMatch\)/.test(main) &&
        !/setTournamentAvailable\(true\)/.test(main),
        "availability is computed, never assumed");

    check("K6 the overlay is built once, at boot",
        (main.match(/new TournamentOverlay\(/g) || []).length === 1);

    check("K7 exactly one TournamentSession exists",
        (main.match(/new TournamentSession\(/g) || []).length === 1);
}

console.log(`\n  ${passed} passed, ${failed} failed\n`);

process.exitCode = failed === 0 ? 0 : 1;
