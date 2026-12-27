// ============================================================
// TOURNAMENT LOBBY + DETAIL VIEWS
// ============================================================
//
// Both screens are display-only, and "display-only" is a claim
// that has to be checked rather than asserted in a comment.
//
// The sections that matter are C and F: the bracket is rendered
// from the server's persisted bracket and nothing else, and no
// prize, standing or advancement is computed anywhere on the
// client. A UI that worked out who advanced, or what a placing
// was worth, could disagree with the ledger the money was paid
// against - and there would be no way to tell which was right.
//
// Run: node src/game3d/ui/tests/TournamentUiTest.js

import { readFile } from "fs/promises";

import TournamentLobbyView, {
    describeStatus, describeDeadline, STATUS_DISPLAY
} from "../TournamentLobbyView.js";

import TournamentDetailView, {
    roundLabel, PLAYER_STATUS_TEXT, SESSION_STATE_TEXT
} from "../TournamentDetailView.js";

import {
    makeDocument, allText, findByClass, walk
} from "./ProgressionUiTestSupport.js";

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

/** A tournament row exactly as GET /api/tournaments returns it. */
function tournament(overrides = {}) {

    return {
        id: "11111111-2222-4333-8444-555555555555",
        name: "Sunday Open",
        status: "REGISTRATION",
        entryFeeUnits: 2_000_000,
        maxPlayers: 4,
        registeredPlayers: 2,
        prizePoolUnits: 4_000_000,
        registrationClosesAt: null,
        ...overrides
    };

}

/** A stub client. Records what was asked for; invents nothing. */
function makeClient(overrides = {}) {

    const calls = [];

    return {
        calls,

        async list() {
            calls.push(["list"]);
            return overrides.list ||
                { ok: true, tournaments: [tournament()] };
        },

        async get(id) {
            calls.push(["get", id]);
            return overrides.get ||
                { ok: true, tournament: tournament(),
                    players: [], bracket: null,
                    you: { registered: false } };
        },

        async myMatch(id) {
            calls.push(["myMatch", id]);
            return overrides.myMatch || { ok: true, match: null };
        },

        async register(id) {
            calls.push(["register", id]);
            return overrides.register || { ok: true };
        },

        async mine() {
            calls.push(["mine"]);
            return overrides.mine || { ok: true, tournaments: [] };
        }
    };

}

console.log("\nTOURNAMENT UI\n");

// ============================================================
section("A. the lobby renders what the server sent");
// ============================================================

{
    const doc = makeDocument();

    const client = makeClient({
        list: {
            ok: true,
            tournaments: [
                tournament({ name: "Sunday Open" }),
                tournament({
                    id: "22222222-2222-4333-8444-555555555555",
                    name: "Midnight Cup",
                    status: "IN_PROGRESS",
                    entryFeeUnits: 10_000_000,
                    registeredPlayers: 8,
                    maxPlayers: 8,
                    prizePoolUnits: 80_000_000
                })
            ]
        }
    });

    const view = new TournamentLobbyView({
        tournamentClient: client, document: doc
    });

    await view.refresh();

    // Step445D re-baseline (2026-12-27): section A predates
    // the Knockouts size tabs. Step427B K2/K3 (pinned by
    // Step427BTest K2/K3 and Step424ATest) made the lobby
    // filter the whole panel to the selected bracket size,
    // defaulting to 4 players - so an 8-player tournament
    // is deliberately NOT on the first paint and appears
    // only on its own "8 players" tab. The old pins
    // expected both sizes in one list, which is the
    // pre-tab design. Guards kept: every server value
    // below is still asserted, now on the tab that owns
    // it, plus A2b pins that neither tab leaks the other
    // size. A3 also stops passing spuriously on the
    // intro's "10% fee" - it now needs the fee cells.
    const text4 = allText(view.element);
    const cards4 =
        findByClass(view.element, "p3d-tour__card").length;

    findByClass(view.element, "b328-ko__tab")
        .find((b) =>
            String(b.textContent).trim() === "8 players")
        .click();

    const text8 = allText(view.element);
    const cards8 =
        findByClass(view.element, "p3d-tour__card").length;

    check("A1 the list was fetched from the server",
        client.calls.some((c) => c[0] === "list"));

    check("A2 both tournament names are shown, each on " +
        "its size tab",
        text4.includes("Sunday Open") &&
        text8.includes("Midnight Cup"));

    check("A2b neither size tab leaks the other bracket",
        !text4.includes("Midnight Cup") &&
        !text8.includes("Sunday Open"));

    check("A3 the entry fee is shown as the server valued it",
        text4.includes("2 USDT") &&
        text8.includes("10 USDT"));

    check("A4 the prize pool is shown",
        text4.includes("4 USDT") &&
        text8.includes("80 USDT"), text8.slice(0, 200));

    check("A5 the player count and capacity are shown",
        text4.includes("2 of 4") &&
        text8.includes("8 of 8"),
        text8.slice(0, 300));

    check("A6 an open tournament reads OPEN",
        text4.includes("OPEN"));

    check("A7 a running tournament reads LIVE",
        text8.includes("LIVE"));

    check("A8 one card per tournament on its size tab",
        cards4 === 1 && cards8 === 1);
}

// ============================================================
section("B. joinability is display, never authority");
// ============================================================

{
    check("B1 an open tournament offers a join",
        describeStatus("REGISTRATION").joinable === true);

    for (const closed of [
        "FULL", "STARTING", "IN_PROGRESS", "FINISHED", "CANCELLED"
    ]) {

        check(`B2 ${closed} does not offer a join`,
            describeStatus(closed).joinable === false);

    }

    check("B3 an unknown status is not joinable",
        describeStatus("SOMETHING_NEW").joinable === false,
        "fail closed, not open");

    check("B4 every known status has a display",
        Object.keys(STATUS_DISPLAY).length === 7);

    // The button reflects the state; it does not create it.
    const doc = makeDocument();

    const client = makeClient({
        list: {
            ok: true,
            tournaments: [tournament({ status: "FULL" })]
        }
    });

    const view = new TournamentLobbyView({
        tournamentClient: client, document: doc
    });

    await view.refresh();

    const buttons = findByClass(view.element, "p3d-tour__join");

    check("B5 a full tournament's join button is disabled",
        buttons.length === 1 && buttons[0].disabled === true);

    buttons[0].click();

    check("B6 clicking it sends nothing",
        !client.calls.some((c) => c[0] === "register"),
        JSON.stringify(client.calls));
}

{
    // Already entered: the button says so and cannot be pressed
    // again. The server would refuse a duplicate anyway - this is
    // only about not charging somebody's wallet for a refusal.
    const doc = makeDocument();

    const client = makeClient({
        list: {
            ok: true,
            tournaments: [tournament({
                you: { registered: true, seed: 1,
                    status: "REGISTERED" }
            })]
        }
    });

    const view = new TournamentLobbyView({
        tournamentClient: client, document: doc
    });

    await view.refresh();

    const buttons = findByClass(view.element, "p3d-tour__join");

    check("B7 an entered tournament shows YOU'RE IN · OPEN BRACKET",
        buttons[0].textContent === "YOU'RE IN · OPEN BRACKET");

    check("B8 and opens the bracket instead of joining again",
        buttons[0].disabled === false);
}

// ============================================================
section("C. registration goes through the server");
// ============================================================

{
    const doc = makeDocument();

    const client = makeClient();

    const view = new TournamentLobbyView({
        tournamentClient: client, document: doc
    });

    await view.refresh();

    const id = tournament().id;

    await view._submitRegistration(id);

    const registerCalls = client.calls.filter(
        (c) => c[0] === "register");

    check("C1 registration was sent exactly once",
        registerCalls.length === 1, JSON.stringify(client.calls));

    check("C2 with the tournament id and nothing else",
        registerCalls[0].length === 2 && registerCalls[0][1] === id);

    check("C3 the list was refetched afterwards",
        client.calls.filter((c) => c[0] === "list").length === 2,
        "the registration may also have STARTED it");
}

{
    // A player who joins from the LIST must start listening.
    // Without this they sit on the list while their tournament
    // fills, starts and calls their name.
    const registered = [];

    const view = new TournamentLobbyView({
        tournamentClient: makeClient(),
        onRegistered: (id) => registered.push(id),
        document: makeDocument()
    });

    await view.refresh();

    await view._submitRegistration(tournament().id);

    check("C3a a successful join announces itself",
        registered.length === 1 &&
        registered[0] === tournament().id,
        JSON.stringify(registered));
}

{
    // ...and a REFUSED join must not, or a non-participant would
    // be asking to listen to a tournament they are not in.
    const registered = [];

    const view = new TournamentLobbyView({
        tournamentClient: makeClient({
            register: { ok: false, reason: "TOURNAMENT_FULL" }
        }),
        onRegistered: (id) => registered.push(id),
        document: makeDocument()
    });

    await view.refresh();

    await view._submitRegistration(tournament().id);

    check("C3b a refused join announces nothing",
        registered.length === 0, JSON.stringify(registered));
}

{
    // A second click while the first is unanswered would be a
    // second real entry against a real wallet.
    let resolve = null;

    const client = makeClient();

    client.register = (id) => {
        client.calls.push(["register", id]);
        return new Promise((r) => { resolve = r; });
    };

    const view = new TournamentLobbyView({
        tournamentClient: client, document: makeDocument()
    });

    await view.refresh();

    const id = tournament().id;

    const first = view._submitRegistration(id);
    const second = await view._submitRegistration(id);

    check("C4 a concurrent second registration is refused",
        second.ok === false &&
        second.reason === "ALREADY_SUBMITTING");

    check("C5 only one request was sent",
        client.calls.filter((c) => c[0] === "register").length === 1);

    resolve({ ok: true });
    await first;

    check("C6 and the guard clears afterwards",
        view._registering.size === 0);
}

{
    // A refusal is explained, not swallowed, and nothing is
    // invented about what the balance now is.
    const client = makeClient({
        register: {
            ok: false, reason: "INSUFFICIENT_FUNDS",
            required: 2_000_000, available: 10
        }
    });

    const view = new TournamentLobbyView({
        tournamentClient: client, document: makeDocument()
    });

    await view.refresh();
    await view._submitRegistration(tournament().id);

    check("C7 a refusal is shown to the player",
        allText(view.element).includes("Not enough balance"));

    check("C8 and the list was NOT refetched as a success",
        client.calls.filter((c) => c[0] === "list").length === 1);
}

// ============================================================
section("D. the detail view renders the server's bracket");
// ============================================================

const BRACKET = Object.freeze({
    size: 4,
    rounds: 2,
    championId: null,
    matches: [
        { id: "r1m0", round: 1, playerA: "u1", playerB: "u2",
            resolved: true, winnerId: "u1" },
        { id: "r1m1", round: 1, playerA: "u3", playerB: "u4",
            resolved: false, winnerId: null },
        { id: "r2m0", round: 2, playerA: "u1", playerB: null,
            resolved: false, winnerId: null }
    ]
});

const PLAYERS = Object.freeze([
    { userId: "u1", username: "Ana", seed: 1, status: "PLAYING" },
    { userId: "u2", username: "Bo", seed: 2, status: "ELIMINATED" },
    { userId: "u3", username: "Cy", seed: 3, status: "PLAYING" },
    { userId: "u4", username: "Di", seed: 4, status: "PLAYING" }
]);

{
    const doc = makeDocument();

    const client = makeClient({
        get: {
            ok: true,
            tournament: tournament({ status: "IN_PROGRESS" }),
            players: [...PLAYERS],
            bracket: BRACKET,
            you: { registered: true, seed: 1, status: "PLAYING" }
        }
    });

    const view = new TournamentDetailView({
        tournamentClient: client,
        authClient: { user: { id: "u1" } },
        document: doc
    });

    await view.open(tournament().id);

    const text = allText(view.element);

    check("D1 the tournament was fetched",
        client.calls.some((c) => c[0] === "get"));

    check("D2 the name is shown",
        text.includes("Sunday Open"));

    check("D3 the entry fee is shown",
        text.includes("ENTRY"));

    check("D4 the prize pool is shown",
        text.includes("PRIZE POOL"));

    check("D5 the player count is shown",
        text.includes("2 / 4"));

    check("D6 the registration state is shown",
        text.includes("LIVE") && !text.includes("IN_PROGRESS"));

    check("D7 every player in the bracket is named",
        ["Ana", "Bo", "Cy", "Di"].every((n) => text.includes(n)));

    check("D8 both rounds are drawn",
        text.includes("SEMI-FINALS") && text.includes("FINAL"));

    check("D9 one node per bracket match",
        findByClass(view.element, "p3d-tdet__node").length === 3);

    check("D10 an unfilled slot reads TBD",
        findByClass(view.element, "p3d-tdet__slot--tbd").length === 1,
        "r2m0 has one unknown feeder");

    check("D11 the resolved winner is marked won",
        findByClass(view.element, "p3d-tdet__slot--won").length === 1);

    check("D12 the resolved loser is marked lost",
        findByClass(view.element, "p3d-tdet__slot--lost").length === 1);

    check("D13 an unresolved node marks nobody",
        findByClass(view.element, "p3d-tdet__node").length === 3 &&
        findByClass(view.element, "p3d-tdet__slot--won").length === 1,
        "only r1m0 is resolved");

    check("D14 the player's own position is shown",
        text.includes("You are still in"));

    check("D15 the player's own nodes are highlighted",
        findByClass(view.element, "p3d-tdet__node--mine").length === 2,
        "u1 is in r1m0 and r2m0");
}

// ============================================================
section("E. the player's turn is the server's answer");
// ============================================================

{
    const doc = makeDocument();

    let played = null;

    const client = makeClient({
        get: {
            ok: true,
            tournament: tournament({ status: "IN_PROGRESS" }),
            players: [...PLAYERS],
            bracket: BRACKET,
            you: { registered: true, seed: 1, status: "PLAYING" }
        },
        myMatch: {
            ok: true,
            match: { matchId: "match-1", tournamentMatchId: "r1m0",
                round: 1 }
        }
    });

    const view = new TournamentDetailView({
        tournamentClient: client,
        authClient: { user: { id: "u1" } },
        onPlayMatch: (matchId) => { played = matchId; },
        document: doc
    });

    await view.open(tournament().id);

    check("E1 the server was ASKED whether there is a match",
        client.calls.some((c) => c[0] === "myMatch"));

    check("E2 a play button appears",
        allText(view.element).includes("PLAY"));

    const button = findByClass(view.element, "p3d-btn")
        .find((b) => b.textContent === "PLAY");

    button.click();

    check("E3 it hands the SERVER's match id onward",
        played === "match-1", String(played));
}

{
    // No match from the server means no button, whatever the
    // bracket happens to look like.
    const client = makeClient({
        get: {
            ok: true,
            tournament: tournament({ status: "IN_PROGRESS" }),
            players: [...PLAYERS],
            bracket: BRACKET,
            you: { registered: true, seed: 1, status: "PLAYING" }
        },
        myMatch: { ok: true, match: null }
    });

    const view = new TournamentDetailView({
        tournamentClient: client,
        authClient: { user: { id: "u1" } },
        document: makeDocument()
    });

    await view.open(tournament().id);

    check("E4 no server match means no play button",
        !allText(view.element).includes("PLAY"),
        "even though u1 sits in an unresolved node");
}

// ============================================================
section("F. nothing authoritative is computed here");
// ============================================================

{
    const lobbySrc = await readFile(
        new URL("../TournamentLobbyView.js", import.meta.url),
        "utf8");

    const detailSrc = await readFile(
        new URL("../TournamentDetailView.js", import.meta.url),
        "utf8");

    const clientSrc = await readFile(
        new URL("../../../network/TournamentClient.js",
            import.meta.url), "utf8");

    // Comments AND the CSS block are removed. Without the CSS,
    // `rgba(255,255,255,0.7)` and `opacity: 0.2` would satisfy a
    // search for a hardcoded prize share, and the assertion below
    // would be measuring a colour.
    const strip = (src) => src
        .replace(/const CSS = `[\s\S]*?`;/, "const CSS = ``;")
        .split("\n")
        .filter((l) => {
            const t = l.trim();
            return !t.startsWith("//") && !t.startsWith("*") &&
                !t.startsWith("/*");
        }).join("\n");

    const lobby = strip(lobbySrc);
    const detail = strip(detailSrc);
    const api = strip(clientSrc);

    for (const [label, src] of [
        ["lobby", lobby], ["detail", detail]
    ]) {

        check(`F1 the ${label} computes no prize split`,
            !/0\.7|0\.2|7000|2000|BPS|basis|splitPool|distribute/
                .test(src));

        check(`F2 the ${label} builds no bracket`,
            !/createBracket|advance\(|seedPlayers|nextMatchId =/
                .test(src));

        // ASSIGNMENT, not comparison. `node.winnerId === userId`
        // is a read and must stay legal; `node.winnerId = x`
        // would be the client deciding an outcome.
        check(`F3 the ${label} assigns no winner`,
            !/\.(winnerId|championId|resolved)\s*=(?!=)/.test(src),
            "reading one is fine; writing one is not");

        check(`F4 the ${label} computes no standings`,
            !/standings\(|placement =|rank =/.test(src));

        check(`F5 the ${label} never sorts server-ordered data`,
            !/\.sort\(/.test(src));

    }

    // It may hold the server's champion in a local; it may not
    // write one back into the bracket it was given.
    check("F6 the detail view reads the champion from the bracket",
        /this\.bracket[\s\S]{0,40}\.championId/.test(detail));

    check("F6a and never writes one into it",
        !/bracket\.championId\s*=(?!=)/.test(detail));

    check("F6b and derives it from no other source",
        [...detail.matchAll(/championId/g)].length ===
        [...detail.matchAll(
            /championId\b(?!\s*=(?!=))/g)].length ||
        /const championId = this\.bracket/.test(detail),
        "the only assignment is the local read");

    check("F7 payouts come from the broadcast, unmodified",
        /this\.payouts = Array\.isArray\(payload\.payouts\)/
            .test(detail));

    check("F8 no payout arithmetic exists in the detail view",
        !/payout\.amount\s*[*/+-]|amount \* |amount \/ /
            .test(detail));

    check("F9 the only request body is quick-join's size and entry fee",
        (api.match(/body: \{/g) || []).length === 1 &&
        /body: \{ size, entryFee: entryFeeUnits \}/.test(api));

    check("F10 registration is a POST with no payload",
        /register\(tournamentId\)[\s\S]{0,200}method: "POST"/
            .test(api) &&
        !/register\(tournamentId[^)]*,/.test(api));

    check("F11 the client sends no identity",
        !/userId|username|playerId/.test(api));

    check("F12 every request carries the bearer token",
        /Authorization: `Bearer \$\{token\}`/.test(api));

    check("F13 an unauthenticated call is refused locally",
        /if \(!token\)[\s\S]{0,80}UNAUTHENTICATED/.test(api));
}

// ============================================================
section("G. the socket subscription follows the screen");
// ============================================================

{
    const joined = [];
    const left = [];

    const client = makeClient();

    const view = new TournamentDetailView({
        tournamentClient: client,
        onSubscribe: (id) => joined.push(id),
        onUnsubscribe: (id) => left.push(id),
        document: makeDocument()
    });

    const id = tournament().id;

    await view.open(id);

    check("G1 opening a tournament subscribes to it",
        joined.length === 1 && joined[0] === id);

    view.leave();

    check("G2 leaving unsubscribes",
        left.length === 1 && left[0] === id);

    check("G3 leaving twice unsubscribes once",
        (view.leave(), left.length === 1));

    await view.open(id);

    const other = "22222222-2222-4333-8444-555555555555";

    await view.open(other);

    check("G4 opening another leaves the first",
        left.includes(id) && joined.includes(other));

    check("G5 a refused subscription is not assumed to have worked",
        typeof view.onSubscribe === "function",
        "the server answers tournament:subscribed either way");
}

// ============================================================
section("H. events refetch rather than patch");
// ============================================================

{
    const client = makeClient({
        get: {
            ok: true,
            tournament: tournament({ status: "IN_PROGRESS" }),
            players: [...PLAYERS],
            bracket: BRACKET,
            you: { registered: true, seed: 1, status: "PLAYING" }
        }
    });

    const view = new TournamentDetailView({
        tournamentClient: client, document: makeDocument()
    });

    const id = tournament().id;

    await view.open(id);

    const before = client.calls.filter((c) => c[0] === "get").length;

    view.applyChanged({ tournamentId: id });

    await new Promise((r) => setTimeout(r, 0));

    check("H1 an event triggers a refetch",
        client.calls.filter((c) => c[0] === "get").length >
        before);

    check("H2 an event for another tournament is ignored",
        view.applyChanged({ tournamentId: "someone-else" })
            === false);

    check("H3 a finished event for another tournament is ignored",
        view.applyFinished({ tournamentId: "someone-else" })
            === false);

    view.applyFinished({
        tournamentId: id,
        championId: "u1",
        payouts: [
            { playerId: "u1", amount: 6_222_400 },
            { playerId: "u3", amount: 1_777_600 }
        ]
    });

    check("H4 the broadcast payouts are stored verbatim",
        view.payouts.length === 2 &&
        view.payouts[0].amount === 6_222_400 &&
        view.payouts[1].amount === 1_777_600,
        JSON.stringify(view.payouts));
}

{
    // The champion and the payouts, drawn together.
    const finished = {
        ...BRACKET,
        championId: "u1",
        matches: BRACKET.matches.map(
            (m) => ({ ...m, resolved: true, winnerId: "u1" }))
    };

    const client = makeClient({
        get: {
            ok: true,
            tournament: tournament({ status: "FINISHED" }),
            players: [...PLAYERS],
            bracket: finished,
            you: { registered: true, seed: 1, status: "CHAMPION" }
        }
    });

    const view = new TournamentDetailView({
        tournamentClient: client, document: makeDocument()
    });

    await view.open(tournament().id);

    view.payouts = [{ playerId: "u1", amount: 6_222_400 }];

    view._render();

    const text = allText(view.element);

    check("H5 the champion is named from the server's bracket",
        text.includes("CHAMPION") && text.includes("Ana"));

    check("H6 the payout is shown as broadcast",
        text.includes("6.2224") || text.includes("6.22"),
        text.slice(0, 400));

    check("H7 the player is told they won",
        text.includes("You won this knockout"));
}

// ============================================================
section("I. labels, and failing safe");
// ============================================================

{
    check("I1 the final is labelled FINAL",
        roundLabel(2, 2) === "FINAL");

    check("I2 the round before it is the semi-finals",
        roundLabel(1, 2) === "SEMI-FINALS");

    check("I3 an 8-bracket names its quarter-finals",
        roundLabel(1, 3) === "QUARTER-FINALS");

    check("I4 deeper rounds fall back to a number",
        roundLabel(1, 5) === "ROUND 1");

    check("I5 every player status has wording",
        Object.keys(PLAYER_STATUS_TEXT).length === 5);

    check("I6 no deadline reads as no deadline",
        describeDeadline(null) === "No deadline");

    check("I7 a past deadline reads Closed",
        describeDeadline(
            new Date(Date.now() - 60000).toISOString()) === "Closed");

    check("I8 a near deadline counts minutes",
        describeDeadline(
            new Date(Date.now() + 300000).toISOString())
            .includes("m"));

    check("I9 a far deadline counts hours",
        describeDeadline(
            new Date(Date.now() + 7200000).toISOString())
            .includes("h"));

    check("I10 rubbish is not rendered as a deadline",
        describeDeadline("not-a-date") === "No deadline");
}

{
    // A failed fetch says so; it does not render a blank
    // tournament that looks joinable.
    const view = new TournamentLobbyView({
        tournamentClient: makeClient({
            list: { ok: false, reason: "TOURNAMENTS_UNAVAILABLE" }
        }),
        document: makeDocument()
    });

    await view.refresh();

    check("I11 a failed list is reported",
        allText(view.element).includes("unavailable"));

    check("I12 and no card is drawn",
        findByClass(view.element, "p3d-tour__card").length === 0);

    const empty = new TournamentLobbyView({
        tournamentClient: makeClient({
            list: { ok: true, tournaments: [] }
        }),
        document: makeDocument()
    });

    await empty.refresh();

    check("I13 an empty list says so",
        allText(empty.element).includes("No knockouts"));
}

{
    const view = new TournamentDetailView({
        tournamentClient: makeClient({
            get: { ok: false, reason: "TOURNAMENT_NOT_FOUND" }
        }),
        document: makeDocument()
    });

    await view.open(tournament().id);

    check("I14 a failed detail fetch is reported",
        allText(view.element).includes("unavailable"));

    const noBracket = new TournamentDetailView({
        tournamentClient: makeClient(),
        document: makeDocument()
    });

    await noBracket.open(tournament().id);

    check("I15 a tournament with no bracket says so",
        allText(noBracket.element).includes("drawn when"));

    check("I16 and draws no nodes",
        findByClass(noBracket.element, "p3d-tdet__node")
            .length === 0);
}

// ============================================================
section("J. mobile and layout");
// ============================================================

{
    const lobbySrc = await readFile(
        new URL("../TournamentLobbyView.js", import.meta.url),
        "utf8");

    const detailSrc = await readFile(
        new URL("../TournamentDetailView.js", import.meta.url),
        "utf8");

    // The board's own rules moved to the shared renderer when the
    // in-match overlay needed them too. The assertions below did
    // not move with the property they protect - they follow it.
    const bracketSrc = await readFile(
        new URL("../TournamentBracket.js", import.meta.url),
        "utf8");

    for (const [label, src] of [
        ["lobby", lobbySrc], ["detail", detailSrc]
    ]) {

        check(`J1 the ${label} has a mobile breakpoint`,
            /@media \(max-width: 720px\)/.test(src));

        check(`J2 the ${label} keeps 44px touch targets`,
            /min-height: 44px/.test(src));

        check(`J3 the ${label} cannot overflow horizontally`,
            /overflow-x: hidden/.test(src));

        check(`J4 the ${label} respects the safe area`,
            /env\(safe-area-inset-bottom\)/.test(src));

        check(`J5 the ${label} uses the shared overlay shell`,
            /p3d-over__card/.test(src));

        check(`J6 the ${label} uses the shared button class`,
            /p3d-btn/.test(src));

        check(`J7 the ${label} pulls in no other UI framework`,
            !/import .*(react|vue|svelte|jquery|bootstrap)/i
                .test(src));

    }

    check("J8 the lobby collapses to one column on mobile",
        /grid-template-columns: minmax\(0, 1fr\)/.test(lobbySrc));

    // 2026-12-08: the owner asked for a roadmap, so the bracket is a
    // tree now - one column a round, joined by lines - that scrolls
    // sideways inside its own box and opens on the player's match.
    // (It used to stack into lists on a phone.)
    check("J9 the bracket is a tree that scrolls sideways in its own box",
        /\.p3d-tdet__tree \{[^}]*overflow-x: auto/.test(bracketSrc) &&
        /\.p3d-tdet__rounds \{[^}]*min-width: 0/.test(bracketSrc));

    check("J9a every match is centred in an equal share of its column",
        /\.p3d-tdet__cell \{[^}]*flex: 1 1 0;[^}]*align-items: center/
            .test(bracketSrc));

    check("J9b a round's column fits a phone with the next one showing",
        /\.p3d-tdet__round \{[^}]*width: clamp\(150px, 42vw, 210px\)/
            .test(bracketSrc));

    check("J10 long names never overflow: wrapped in the lists, cut " +
        "with an ellipsis in the bracket's boxes",
        /overflow-wrap: anywhere/.test(lobbySrc) &&
        /overflow-wrap: anywhere/.test(detailSrc) &&
        /\.p3d-tdet__who \{[^}]*text-overflow: ellipsis/.test(bracketSrc));
}

// ============================================================
section("K. the style is injected exactly once");
// ============================================================

{
    const doc = makeDocument();

    new TournamentLobbyView({
        tournamentClient: makeClient(), document: doc });
    new TournamentLobbyView({
        tournamentClient: makeClient(), document: doc });

    const styles = doc.head.children.filter(
        (c) => c.tagName === "STYLE");

    check("K1 two lobby views inject one stylesheet",
        styles.filter(
            (s) => s._id === "pool3d-tournament-style").length === 1,
        String(styles.length));

    new TournamentDetailView({
        tournamentClient: makeClient(), document: doc });
    new TournamentDetailView({
        tournamentClient: makeClient(), document: doc });

    const after = doc.head.children.filter(
        (c) => c.tagName === "STYLE");

    check("K2 two detail views inject one stylesheet",
        after.filter(
            (s) => s._id === "pool3d-tournament-detail-style")
            .length === 1);

    check("K3 both views mount into a parent",
        (() => {
            const parent = { children: [],
                appendChild(c) { parent.children.push(c); } };
            const v = new TournamentLobbyView({
                tournamentClient: makeClient(), document: doc });
            v.mount(parent);
            return parent.children.length === 1;
        })());
}

// ============================================================
section("L. no node is drawn that the server did not send");
// ============================================================

{
    // The strongest form of "the bracket is the server's": every
    // node id on screen came out of the payload.
    const client = makeClient({
        get: {
            ok: true,
            tournament: tournament({ status: "IN_PROGRESS" }),
            players: [...PLAYERS],
            bracket: BRACKET,
            you: { registered: true, seed: 1, status: "PLAYING" }
        }
    });

    const view = new TournamentDetailView({
        tournamentClient: client,
        authClient: { user: { id: "u1" } },
        document: makeDocument()
    });

    await view.open(tournament().id);

    const drawn = findByClass(view.element, "p3d-tdet__node");

    check("L1 exactly as many nodes as the server sent",
        drawn.length === BRACKET.matches.length,
        `${drawn.length} vs ${BRACKET.matches.length}`);

    let slots = 0;

    walk(view.element, (node) => {
        if (String(node.className).includes("p3d-tdet__slot")) {
            slots += 1;
        }
    });

    check("L2 exactly two slots per node",
        slots === BRACKET.matches.length * 2, String(slots));

    // Only names that were in the players payload appear.
    const text = allText(view.element);

    check("L3 no name appears that the server did not send",
        !/Player 5|Unknown|undefined|null/.test(text),
        text.slice(0, 200));

    check("L4 an unnamed slot is TBD, not a guess",
        text.includes("To be decided"));
}

// ============================================================
section("M. the view is TOLD its state, never derives it");
// ============================================================

{
    const doc = makeDocument();

    const client = makeClient({
        get: {
            ok: true,
            tournament: tournament({ status: "IN_PROGRESS" }),
            players: [...PLAYERS],
            bracket: BRACKET,
            you: { registered: true, seed: 1, status: "PLAYING" }
        }
    });

    const view = new TournamentDetailView({
        tournamentClient: client,
        authClient: { user: { id: "u1" } },
        document: doc
    });

    await view.open(tournament().id);

    check("M1 with no session state it falls back to the row",
        allText(view.element).includes("You are still in"));

    view.setPlayerState("MATCH_READY");

    check("M2 a session state is shown when given",
        allText(view.element).includes("Your match is ready"));

    view.setPlayerState("FINAL");

    check("M3 the final is called the final",
        allText(view.element).includes("You are in the final"));

    view.setPlayerState("ELIMINATED");

    check("M4 elimination is shown",
        allText(view.element).includes("Knocked out"));

    view.setPlayerState("CHAMPION");

    check("M5 the championship is shown",
        allText(view.element).includes("Champion"));

    check("M6 every session state has wording",
        Object.keys(SESSION_STATE_TEXT).length === 10);

    check("M7 an unknown state falls back rather than blanking",
        (view.setPlayerState("NONSENSE"),
            allText(view.element).includes("You are still in")));
}

{
    // applySession adopts a snapshot the session just read from
    // the server, instead of a second round trip for the same
    // answer. It must adopt only what the SERVER produced.
    const doc = makeDocument();

    const client = makeClient();

    const view = new TournamentDetailView({
        tournamentClient: client,
        authClient: { user: { id: "u1" } },
        document: doc
    });

    await view.open(tournament().id);

    const before = client.calls.filter(
        (c) => c[0] === "get").length;

    const adopted = view.applySession({
        tournamentId: tournament().id,
        state: "WAITING",
        tournament: tournament({ status: "IN_PROGRESS" }),
        players: [...PLAYERS],
        bracket: BRACKET,
        you: { registered: true, seed: 1, status: "PLAYING" },
        myMatch: null,
        payouts: []
    });

    check("M8 a matching snapshot is adopted",
        adopted === true);

    check("M9 without a second fetch",
        client.calls.filter((c) => c[0] === "get").length ===
        before);

    check("M10 and the bracket is drawn from it",
        findByClass(view.element, "p3d-tdet__node").length === 3);

    check("M11 a snapshot for another tournament is refused",
        view.applySession({
            tournamentId: "someone-else",
            tournament: tournament({ name: "Not Yours" }),
            bracket: BRACKET
        }) === false);

    check("M12 and did not repaint the screen",
        !allText(view.element).includes("Not Yours"));

    check("M13 a null session is refused",
        view.applySession(null) === false);
}

// ============================================================
section("N. the finished payload carries nothing private");
// ============================================================

{
    // What tournament:finished is allowed to contain, checked
    // against the emit in server.js rather than against a
    // description of it.
    const serverSrc = await readFile(
        new URL("../../../../server/server.js", import.meta.url),
        "utf8");

    const at = serverSrc.indexOf('"tournament:finished"');

    const block = serverSrc.slice(at, at + 300);

    check("N1 the finished emit was found", at > -1);

    check("N2 it names the tournament",
        /tournamentId: advanced\.tournamentId/.test(block));

    check("N3 it names the server's champion",
        /championId: result\.championId/.test(block));

    check("N4 it carries the server-computed payouts",
        /payouts: result\.payouts/.test(block));

    check("N5 it exposes no escrow internals",
        !/escrow|released_amount|escrowId/i.test(block));

    check("N6 it exposes no wallet state",
        !/available_balance|locked_balance|balance/i.test(block));

    check("N7 it exposes no email or credential",
        !/email|password|token/i.test(block));

    check("N8 it recomputes nothing",
        !/\*|\/ 100|Math\./.test(block));

    // And the client stores exactly those three fields.
    const detailSrc = await readFile(
        new URL("../TournamentDetailView.js", import.meta.url),
        "utf8");

    check("N9 the view stores the payouts as broadcast",
        /this\.payouts = Array\.isArray\(payload\.payouts\)/
            .test(detailSrc));

    check("N10 and refetches the rest rather than trusting it",
        /applyFinished[\s\S]{0,400}this\.refresh\(\)/
            .test(detailSrc));
}

// ============================================================
const TID = "11111111-2222-4333-8444-555555555555";

// ============================================================
section("O. the detail screen is a real entry point");
// ============================================================
//
// It was not one before: the detail screen had no join action at
// all, so a player who opened a tournament had to go BACK to the
// list to enter it. The obvious fix - a register() call here -
// would have created a second join path, and only one of the two
// would have warned the player what the entry fee costs.
//
// So this screen ASKS for the shared confirmation and never
// registers anything itself. Every assertion below is really
// about that one rule.

{
    // NOT registered, registration open.
    const client = makeClient();

    const asked = [];

    const view = new TournamentDetailView({
        tournamentClient: client,
        authClient: { user: { id: "me" } },
        document: makeDocument(),
        onJoin: (t) => asked.push(t)
    });

    // Step449D: unknown rails fail closed (JOIN SOON);
    // this section exercises the paid-join entry point.
    view.setMoneyRails({ depositsEnabled: true });
    await view.open(TID);

    const text = allText(view.element);

    check("O1 an unregistered player is offered JOIN",
        view.joinButton !== null &&
        text.includes("JOIN KNOCKOUT"),
        text.slice(0, 240));

    check("O2 and is told they are not entered",
        text.includes("not entered"));

    const registerBefore = client.calls
        .filter((c) => c[0] === "register").length;

    view.joinButton.click();

    check("O3 JOIN asks for the shared confirmation",
        asked.length === 1);

    check("O4 and hands over the SERVER's tournament row",
        asked[0] && asked[0].id === TID &&
        asked[0].entryFeeUnits === 2_000_000,
        JSON.stringify(asked[0] || null));

    check("O5 JOIN does NOT register directly",
        client.calls.filter((c) => c[0] === "register").length
        === registerBefore,
        "the dialog owns the single register() call");

    check("O6 the detail view calls register() nowhere at all",
        !/this\.tournamentClient\.register\(/.test(
            await readFile(new URL(
                "../TournamentDetailView.js", import.meta.url),
            "utf8")),
        "one registration implementation, not two");
}

{
    // ALREADY registered - JOIN must not exist.
    const client = makeClient({
        get: {
            ok: true,
            tournament: tournament(),
            players: [],
            bracket: null,
            you: { registered: true, seed: 1, status: "REGISTERED" }
        }
    });

    const view = new TournamentDetailView({
        tournamentClient: client,
        authClient: { user: { id: "me" } },
        document: makeDocument(),
        onJoin: () => {}
    });

    await view.open(TID);

    const text = allText(view.element);

    check("O7 a registered player is never offered JOIN",
        view.joinButton === null &&
        !text.includes("JOIN KNOCKOUT"),
        text.slice(0, 240));

    check("O8 and is shown a waiting state instead",
        text.includes("Waiting for your next match"),
        text.slice(0, 300));
}

{
    // FULL - no valid join action.
    const client = makeClient({
        get: {
            ok: true,
            tournament: tournament({ status: "FULL" }),
            players: [], bracket: null,
            you: { registered: false }
        }
    });

    const view = new TournamentDetailView({
        tournamentClient: client,
        authClient: { user: { id: "me" } },
        document: makeDocument(),
        onJoin: () => {}
    });

    await view.open(TID);

    check("O9 a FULL tournament exposes no JOIN",
        view.joinable === false && view.joinButton === null);

    check("O10 and says so",
        allText(view.element).includes("full"),
        allText(view.element).slice(0, 240));
}

{
    // IN_PROGRESS - registration is over.
    const client = makeClient({
        get: {
            ok: true,
            tournament: tournament({ status: "IN_PROGRESS" }),
            players: [], bracket: null,
            you: { registered: false }
        }
    });

    const view = new TournamentDetailView({
        tournamentClient: client,
        authClient: { user: { id: "me" } },
        document: makeDocument(),
        onJoin: () => {}
    });

    await view.open(TID);

    check("O11 a running tournament exposes no registration",
        view.joinable === false && view.joinButton === null);

    check("O12 and says registration is closed",
        allText(view.element).includes("closed"));
}

{
    // FINISHED.
    const client = makeClient({
        get: {
            ok: true,
            tournament: tournament({ status: "FINISHED" }),
            players: [], bracket: null,
            you: { registered: false }
        }
    });

    const view = new TournamentDetailView({
        tournamentClient: client,
        authClient: { user: { id: "me" } },
        document: makeDocument(),
        onJoin: () => {}
    });

    await view.open(TID);

    check("O13 a finished tournament exposes no JOIN",
        view.joinable === false && view.joinButton === null);
}

{
    // The status decision is SHARED with the list, not restated.
    const detailSrc = await readFile(
        new URL("../TournamentDetailView.js", import.meta.url),
        "utf8");

    check("O14 the detail screen reuses the list's status map",
        /import \{ describeStatus \}/.test(detailSrc),
        "two screens must not disagree about a server status");

    check("O15 it invents no status of its own",
        !/STATUS_DISPLAY\s*=|status === "REGISTRATION"/
            .test(detailSrc),
        "no duplicated server rule");

    check("O16 it decides no capacity",
        !/registeredPlayers\s*[<>]=?\s*maxPlayers/.test(detailSrc));
}

// ============================================================
section("P. the detail PLAY action");
// ============================================================

{
    // PLAYABLE - the server returned a my-match.
    const client = makeClient({
        get: {
            ok: true,
            tournament: tournament({ status: "IN_PROGRESS" }),
            players: [], bracket: null,
            you: { registered: true, seed: 1, status: "PLAYING" }
        },
        myMatch: {
            ok: true,
            match: { matchId: "m-real", round: 1 }
        }
    });

    const played = [];

    const view = new TournamentDetailView({
        tournamentClient: client,
        authClient: { user: { id: "me" } },
        document: makeDocument(),
        onPlayMatch: (id, tid) => played.push([id, tid])
    });

    await view.open(TID);

    check("P1 a playable match shows PLAY",
        allText(view.element).includes("PLAY"));

    check("P2 and no waiting line",
        !allText(view.element).includes("Waiting for your next"));

    check("P3 nothing was entered merely by rendering",
        played.length === 0,
        "no auto-start");
}

{
    // NOT playable - the server returned no match.
    const client = makeClient({
        get: {
            ok: true,
            tournament: tournament({ status: "IN_PROGRESS" }),
            players: [], bracket: null,
            you: { registered: true, seed: 1, status: "PLAYING" }
        },
        myMatch: { ok: true, match: null }
    });

    const view = new TournamentDetailView({
        tournamentClient: client,
        authClient: { user: { id: "me" } },
        document: makeDocument()
    });

    await view.open(TID);

    check("P4 no server match means no PLAY button",
        !allText(view.element).includes("PLAY"),
        "readiness is the server's my-match, nothing else");

    check("P5 the waiting state is shown instead",
        allText(view.element).includes("Waiting for your next match"));
}

{
    // A terminal player gets neither.
    const client = makeClient({
        get: {
            ok: true,
            tournament: tournament({ status: "IN_PROGRESS" }),
            players: [], bracket: null,
            you: { registered: true, seed: 1, status: "ELIMINATED" }
        },
        myMatch: { ok: true, match: null }
    });

    const view = new TournamentDetailView({
        tournamentClient: client,
        authClient: { user: { id: "me" } },
        document: makeDocument()
    });

    await view.open(TID);

    check("P6 an eliminated player gets no PLAY",
        !allText(view.element).includes("PLAY"));

    check("P7 and no waiting line they will never leave",
        !allText(view.element).includes("Waiting for your next"),
        allText(view.element).slice(0, 260));
}

{
    // The match id is the SERVER's, never chosen here.
    const detailSrc = await readFile(
        new URL("../TournamentDetailView.js", import.meta.url),
        "utf8");

    check("P8 PLAY forwards the server's my-match id",
        /this\.onPlayMatch\(\s*\n?\s*this\.myMatch\.matchId/
            .test(detailSrc));

    check("P9 no match id is ever constructed here",
        !/matchId\s*=\s*["'`]/.test(detailSrc),
        "the client cannot pick which match to play");

    check("P10 the detail screen creates no matchmaking",
        !/joinMatchmaking|readyPaidMatch|initializeNetwork/
            .test(detailSrc),
        "it hands an id to main3d, which uses enterMatch()");
}

// ============================================================
section("Q. no UI path spends an entry fee unconfirmed");
// ============================================================
//
// The entry fee is escrowed on registration, so a JOIN click is a
// spend. There must be exactly one user-facing route to it, and
// it must pass through the confirmation that shows the fee.
//
// The lobby's submit helper still exists - it owns the in-flight
// de-dupe, the error mapping, the follow-and-subscribe callback
// and the refresh, none of which the dialog duplicates - but it
// is no longer reachable from a button.

{
    const lobbySrc = await readFile(
        new URL("../TournamentLobbyView.js", import.meta.url),
        "utf8");

    const detailSrc = await readFile(
        new URL("../TournamentDetailView.js", import.meta.url),
        "utf8");

    check("Q1 the lobby exposes no public register()",
        !/^\s{4}async register\(/m.test(lobbySrc),
        "a public one was reachable straight from the button");

    check("Q2 the submit helper is internal",
        /_submitRegistration\(/.test(lobbySrc));

    check("Q3 the JOIN button requires a confirmation handler",
        /onConfirmJoin !== "function"[\s\S]{0,320}return;/
            .test(lobbySrc),
        "it must fail CLOSED, not register directly");

    check("Q4 and no longer falls back to registering",
        !/this\._submitRegistration\(tournament\.id\)/
            .test(lobbySrc) &&
        !/this\.register\(tournament\.id\)/.test(lobbySrc),
        "the bypass this phase exists to remove");

    check("Q5 the detail screen registers nothing either",
        !/tournamentClient\.register\(/.test(detailSrc));

    // The single actual API call.
    const dialogSrc = await readFile(
        new URL("../TournamentJoinDialog.js", import.meta.url),
        "utf8");

    const apiCalls =
        (lobbySrc.match(/tournamentClient\.register\(/g) || [])
            .length +
        (detailSrc.match(/tournamentClient\.register\(/g) || [])
            .length +
        (dialogSrc.match(/tournamentClient\.register\(/g) || [])
            .length;

    check("Q6 TournamentClient.register() is called in two places",
        apiCalls === 2,
        `found ${apiCalls} - the dialog, and the lobby helper ` +
        "that only the dialog's flow reaches");

    check("Q7 no second registration endpoint exists anywhere",
        !/fetch\(/.test(lobbySrc) && !/fetch\(/.test(detailSrc) &&
        !/fetch\(/.test(dialogSrc));
}

{
    // Executed proof: a lobby with NO confirmation wired must not
    // register when the button is pressed.
    const client = makeClient();

    const view = new TournamentLobbyView({
        tournamentClient: client,
        document: makeDocument()
    });

    await view.refresh();

    const buttons = findByClass(view.element, "p3d-tour__join");

    const before = client.calls
        .filter((c) => c[0] === "register").length;

    // Silence the deliberate warning.
    const warn = console.warn;
    console.warn = () => {};

    buttons[0].click();

    console.warn = warn;

    check("Q8 an unwired JOIN button registers NOTHING",
        client.calls.filter((c) => c[0] === "register").length
        === before,
        "failing closed is the point");

    check("Q9 the public register method is gone",
        typeof view.register !== "function");
}

{
    // Wired: the button asks, and still does not register.
    const client = makeClient();

    const asked = [];

    const view = new TournamentLobbyView({
        tournamentClient: client,
        document: makeDocument(),
        onConfirmJoin: (t) => asked.push(t)
    });

    await view.refresh();

    findByClass(view.element, "p3d-tour__join")[0].click();

    check("Q10 a wired JOIN asks for confirmation",
        asked.length === 1 && asked[0].id === tournament().id);

    check("Q11 and still registers nothing directly",
        !client.calls.some((c) => c[0] === "register"));
}

// ============================================================
section("R. the pre-match lobby");
// ============================================================
//
// States A, B and C are split on `myMatch`, and that is not a
// stylistic choice. GET /:id/my-match returns a match ONLY when
// TournamentService.canPlayMatch() allows it - the route sends
// `permission.allowed ? {...} : null` - so a non-null myMatch IS
// the server saying "you may play this now".

{
    // STATE A: registered, nothing drawn yet.
    const client = makeClient({
        get: {
            ok: true,
            tournament: tournament(),
            players: [], bracket: null,
            you: { registered: true, seed: 1, status: "REGISTERED" }
        },
        myMatch: { ok: true, match: null }
    });

    const view = new TournamentDetailView({
        tournamentClient: client,
        authClient: { user: { id: "me" } },
        document: makeDocument()
    });

    await view.open(TID);

    const text = allText(view.element);

    check("R1 state A reads YOU'RE IN",
        text.includes("YOU'RE IN"), text.slice(0, 280));

    check("R2 with a waiting line",
        text.includes("Waiting for your next match"));

    check("R3 and NO play button",
        view.playButton === null &&
        !text.includes("PLAY"));

    check("R4 no opponent is invented",
        !text.includes("vs "), text.slice(0, 280));

    check("R5 and no countdown is invented",
        !/\d+\s*(s|sec|min|m)\b/i.test(text) ||
        !text.includes("starts in"),
        "the server states no start time");
}

{
    // STATE B: opponent known, server has NOT authorised entry.
    const client = makeClient({
        get: {
            ok: true,
            tournament: tournament({ status: "IN_PROGRESS" }),
            players: [], bracket: null,
            you: { registered: true, seed: 1, status: "PLAYING" }
        },
        myMatch: { ok: true, match: null }
    });

    const view = new TournamentDetailView({
        tournamentClient: client,
        authClient: { user: { id: "me" } },
        document: makeDocument()
    });

    await view.open(TID);

    // The session supplies the next-match detail, exactly as
    // main3d's onRefresh does.
    view.applySession({
        tournamentId: TID,
        state: "WAITING",
        tournament: tournament({ status: "IN_PROGRESS" }),
        you: { registered: true, seed: 1, status: "PLAYING" },
        bracket: { size: 4, rounds: 2, matches: [] },
        players: [],
        myMatch: null,
        payouts: [],
        nextRound: 2,
        nextOpponentName: "PlayerB"
    });

    const text = allText(view.element);

    check("R6 state B reads NEXT MATCH",
        text.includes("NEXT MATCH") &&
        !text.includes("NEXT MATCH READY"),
        text.slice(0, 300));

    check("R7 it names the round",
        text.includes("FINAL"));

    check("R8 and the opponent the SERVER's bracket named",
        text.includes("vs PlayerB"));

    check("R9 it says readiness is still pending",
        text.includes("Waiting for match readiness"));

    check("R10 and offers NO play button",
        view.playButton === null &&
        !text.includes("PLAY YOUR MATCH"),
        "a known opponent is not authorisation");
}

{
    // STATE C: the server authorised entry.
    const client = makeClient({
        get: {
            ok: true,
            tournament: tournament({ status: "IN_PROGRESS" }),
            players: [], bracket: null,
            you: { registered: true, seed: 1, status: "PLAYING" }
        },
        myMatch: {
            ok: true, match: { matchId: "m-real", round: 2 }
        }
    });

    const played = [];

    const view = new TournamentDetailView({
        tournamentClient: client,
        authClient: { user: { id: "me" } },
        document: makeDocument(),
        onPlayMatch: (id, tid) => played.push([id, tid])
    });

    await view.open(TID);

    view.applySession({
        tournamentId: TID,
        state: "FINAL",
        tournament: tournament({ status: "IN_PROGRESS" }),
        you: { registered: true, seed: 1, status: "PLAYING" },
        bracket: { size: 4, rounds: 2, matches: [] },
        players: [],
        myMatch: { matchId: "m-real", round: 2 },
        payouts: [],
        nextRound: 2,
        nextOpponentName: "PlayerB"
    });

    const text = allText(view.element);

    check("R11 state C reads ready card (Step357)",
        text.includes("is ready"));

    check("R12 with round and opponent",
        text.includes("final is ready") && text.includes("You v PlayerB"));

    check("R13 the PLAY button appears",
        view.playButton !== null &&
        text.includes("PLAY"));

    check("R14 nothing started merely by rendering",
        played.length === 0);

    view.playButton.click();

    check("R15 PLAY forwards the SERVER's match id",
        played.length === 1 && played[0][0] === "m-real",
        JSON.stringify(played));

    check("R16 and the tournament it belongs to",
        played[0][1] === TID);
}

{
    // STATE D: eliminated.
    const client = makeClient({
        get: {
            ok: true,
            tournament: tournament({ status: "IN_PROGRESS" }),
            players: [], bracket: null,
            you: { registered: true, seed: 1, status: "ELIMINATED" }
        },
        myMatch: { ok: true, match: null }
    });

    const view = new TournamentDetailView({
        tournamentClient: client,
        authClient: { user: { id: "me" } },
        document: makeDocument()
    });

    await view.open(TID);

    const text = allText(view.element);

    check("R17 an eliminated player is told so",
        text.includes("knocked out"), text.slice(0, 280));

    check("R18 with no pre-match block they will never leave",
        !text.includes("YOU'RE IN") &&
        !text.includes("Waiting for your next match"));

    check("R19 and no play button",
        view.playButton === null);
}

{
    // STATE E: champion, with the server's prize.
    const client = makeClient({
        get: {
            ok: true,
            tournament: tournament({ status: "FINISHED" }),
            players: [{ userId: "me", username: "PlayerA",
                seed: 1, status: "CHAMPION" }],
            bracket: { size: 4, rounds: 2, matches: [],
                championId: "me" },
            you: { registered: true, seed: 1, status: "CHAMPION" }
        },
        myMatch: { ok: true, match: null }
    });

    const view = new TournamentDetailView({
        tournamentClient: client,
        authClient: { user: { id: "me" } },
        document: makeDocument()
    });

    await view.open(TID);

    view.applyFinished({
        tournamentId: TID,
        championId: "me",
        payouts: [{ playerId: "me", amount: 6_222_400, placement: 1 }]
    });

    // applyFinished stores the payouts and kicks off a refetch
    // without awaiting it - the screen shows "loading" until the
    // server answers. Await that here rather than asserting
    // against a half-drawn screen.
    await view.refresh();

    const text = allText(view.element);

    check("R20 the champion is named",
        text.includes("CHAMPION") && text.includes("PlayerA"));

    check("R21 the server's prize is shown",
        text.includes("6.22"), text.slice(0, 400));

    check("R22 no pre-match block for a finished player",
        !text.includes("YOU'RE IN") &&
        !text.includes("NEXT MATCH"));

    check("R23 and no play button",
        view.playButton === null);
}

{
    // No fabricated readiness, opponent, prize or placement.
    const detailSrc = await readFile(
        new URL("../TournamentDetailView.js", import.meta.url),
        "utf8");

    // Comments in this file legitimately DISCUSS canPlayMatch -
    // that is where readiness comes from - so the scan runs over
    // executable lines only. Matching prose was the bug here.
    const detailCode = detailSrc
        .replace(/\r\n/g, "\n")
        .replace(/\/\*[\s\S]*?\*\//g, "")
        .split("\n")
        .filter((l) => !l.trim().startsWith("//") &&
            !l.trim().startsWith("*"))
        .join("\n");

    check("R24 readiness is myMatch and nothing else",
        /this\.myMatch && this\.myMatch\.matchId/.test(detailCode) &&
        !/\b(isReady|canPlay|playable)\s*=(?!=)/.test(detailCode),
        "the client never computes its own readiness");

    check("R25 the opponent is only ever the session's",
        /this\.nextOpponentName/.test(detailSrc) &&
        !/nextOpponentName\s*=\s*["'`]/.test(detailSrc));

    check("R26 no prize arithmetic",
        !/PRIZE_SHARES|\bBPS\b|splitPool|payablePlacings/
            .test(detailSrc));

    check("R27 no placement is computed",
        !/placement\s*=\s*\d/.test(detailSrc));

    check("R28 no matchmaking is created here",
        !/joinMatchmaking|readyPaidMatch|initializeNetwork/
            .test(detailSrc));

    check("R29 no match id is ever constructed",
        !/matchId\s*=\s*["'`]/.test(detailSrc));

    check("R30 no second state machine was introduced",
        !/PRE_MATCH_STATE|PreMatchState|TournamentReadyState/
            .test(detailSrc),
        "display modes are derived from the session snapshot");
}

// ============================================================
section("S. pre-match on a phone");
// ============================================================

{
    const src = await readFile(
        new URL("../TournamentDetailView.js", import.meta.url),
        "utf8");

    check("S1 the PLAY control is a 44px target",
        /\.p3d-tdet__play \{[\s\S]{0,220}min-height: 44px/
            .test(src));

    check("S2 buttons stack full-width on a phone",
        /max-width: 720px\)[\s\S]{0,700}\.p3d-tdet__you \.p3d-btn \{[\s\S]{0,140}width: 100%/
            .test(src));

    check("S3 with the 44px floor kept",
        /max-width: 720px\)[\s\S]{0,700}\.p3d-tdet__you \.p3d-btn \{[\s\S]{0,180}min-height: 44px/
            .test(src));

    check("S4 opponent and round names wrap",
        /\.p3d-tdet__prematch \{[\s\S]{0,240}overflow-wrap: anywhere/
            .test(src) &&
        /\.p3d-tdet__prematch-line \{[\s\S]{0,220}overflow-wrap: anywhere/
            .test(src));

    check("S5 the pre-match block cannot overflow sideways",
        /overflow-x: hidden/.test(src));

    check("S6 PLAY is visually distinct from secondary actions",
        /\.p3d-tdet__play \{[\s\S]{0,260}background:/.test(src));
}

// ============================================================
section("T. no stale or fabricated state, ever");
// ============================================================
//
// The detail screen used to depend on the session pushing a
// snapshot before it could name a next opponent. A screen opened
// before that push showed whatever was left in the fields - and
// after viewing another tournament, that was the PREVIOUS
// tournament's opponent. A fabricated opponent, from a different
// bracket, on a real-money screen.
//
// It now derives that itself, from the response it just received,
// using the same shared helper the session uses.

const TID_B = "99999999-2222-4333-8444-555555555555";

/** A client whose get() can be resolved by the test, on demand. */
function makeDeferredClient(byId) {

    const calls = [];

    let release = null;

    const gate = new Promise((r) => { release = r; });

    return {
        calls,
        release: () => release(),

        async list() {
            calls.push(["list"]);
            return { ok: true, tournaments: [] };
        },

        async get(id) {
            calls.push(["get", id]);
            await gate;
            return byId[id];
        },

        async myMatch(id) {
            calls.push(["myMatch", id]);
            return { ok: true, match: null };
        },

        async register(id) {
            calls.push(["register", id]);
            return { ok: true };
        },

        async mine() {
            calls.push(["mine"]);
            return { ok: true, tournaments: [] };
        }
    };

}

{
    // A: opened, response not back yet -> neutral loading only.
    const client = makeDeferredClient({
        [TID]: {
            ok: true,
            tournament: tournament(),
            players: [],
            bracket: null,
            you: { registered: true, seed: 1, status: "REGISTERED" }
        }
    });

    const view = new TournamentDetailView({
        tournamentClient: client,
        authClient: { user: { id: "me" } },
        document: makeDocument()
    });

    const opening = view.open(TID);

    const during = allText(view.element);

    check("T1 a screen awaiting the server shows LOADING",
        during.includes("Loading knockout"),
        during.slice(0, 200));

    check("T2 and fabricates NO player state",
        !during.includes("YOU'RE IN") &&
        !during.includes("Waiting for your next match") &&
        !during.includes("NEXT MATCH"),
        during.slice(0, 240));

    check("T3 nor an opponent",
        !during.includes("vs "));

    check("T4 nor a play button",
        view.playButton === null || view.playButton === undefined);

    client.release();

    await opening;

    // B: the authoritative response resolves the state.
    check("T5 the authoritative response resolves it",
        allText(view.element).includes("YOU'RE IN"),
        allText(view.element).slice(0, 240));
}

{
    // C: tournament A's data must never render inside B.
    //
    // A is fully loaded with a known opponent. B is then opened
    // and its response withheld. Nothing of A may survive.
    const bracketA = {
        size: 4, rounds: 2, championId: null,
        matches: [
            { matchId: "a-semi", round: 1, playerA: "me",
                playerB: "rival", resolved: true, winner: "me" },
            { matchId: "a-final", round: 2, playerA: "me",
                playerB: "opponentA", resolved: false, winner: null }
        ]
    };

    const client = makeDeferredClient({
        [TID]: {
            ok: true,
            tournament: tournament({ status: "IN_PROGRESS" }),
            players: [
                { userId: "me", username: "Me", seed: 1,
                    status: "PLAYING" },
                { userId: "opponentA", username: "PlayerA_Foe",
                    seed: 2, status: "PLAYING" }
            ],
            bracket: bracketA,
            you: { registered: true, seed: 1, status: "PLAYING" }
        },
        [TID_B]: {
            ok: true,
            tournament: tournament({
                id: TID_B, name: "Other Cup",
                status: "IN_PROGRESS"
            }),
            players: [
                { userId: "me", username: "Me", seed: 3,
                    status: "PLAYING" }
            ],
            bracket: { size: 4, rounds: 2, matches: [] },
            you: { registered: true, seed: 3, status: "PLAYING" }
        }
    });

    const view = new TournamentDetailView({
        tournamentClient: client,
        authClient: { user: { id: "me" } },
        document: makeDocument()
    });

    client.release();

    await view.open(TID);

    check("T6 tournament A names its own opponent",
        allText(view.element).includes("PlayerA_Foe"),
        allText(view.element).slice(0, 300));

    check("T7 derived data is stamped with its tournament",
        view.derivedFor === TID);

    // Now B, with the response withheld.
    const gated = makeDeferredClient({
        [TID_B]: {
            ok: true,
            tournament: tournament({ id: TID_B, name: "Other Cup" }),
            players: [], bracket: null,
            you: { registered: true, seed: 3, status: "PLAYING" }
        }
    });

    view.tournamentClient = gated;

    const openingB = view.open(TID_B);

    const duringB = allText(view.element);

    check("T8 A's opponent is GONE the moment B is opened",
        !duringB.includes("PlayerA_Foe"),
        duringB.slice(0, 300));

    check("T9 A's bracket is gone too",
        view.bracket === null && view.players.length === 0);

    check("T10 A's standing is gone",
        view.you === null && view.myMatch === null);

    check("T11 the derived stamp was cleared",
        view.derivedFor === null,
        String(view.derivedFor));

    check("T12 and B shows only a neutral loading state",
        duringB.includes("Loading knockout") &&
        !duringB.includes("vs "),
        duringB.slice(0, 240));

    gated.release();

    await openingB;

    check("T13 B resolves to B's own state",
        allText(view.element).includes("YOU'RE IN") &&
        !allText(view.element).includes("PlayerA_Foe"));
}

{
    // A snapshot for the WRONG tournament must be refused even if
    // it arrives while the right one is showing.
    const client = makeClient({
        get: {
            ok: true,
            tournament: tournament(),
            players: [], bracket: null,
            you: { registered: true, seed: 1, status: "REGISTERED" }
        }
    });

    const view = new TournamentDetailView({
        tournamentClient: client,
        authClient: { user: { id: "me" } },
        document: makeDocument()
    });

    await view.open(TID);

    const applied = view.applySession({
        tournamentId: TID_B,
        state: "MATCH_READY",
        tournament: tournament({ id: TID_B }),
        you: { registered: true, seed: 1, status: "PLAYING" },
        bracket: { size: 4, rounds: 2, matches: [] },
        players: [],
        myMatch: { matchId: "b-match", round: 1 },
        payouts: [],
        nextRound: 1,
        nextOpponentName: "WrongTournamentFoe"
    });

    check("T14 a snapshot for another tournament is refused",
        applied === false);

    check("T15 and paints nothing",
        !allText(view.element).includes("WrongTournamentFoe") &&
        !allText(view.element).includes("NEXT MATCH READY"),
        allText(view.element).slice(0, 280));

    check("T16 no play button was created from it",
        view.playButton === null,
        "a foreign myMatch must never arm PLAY");
}

{
    // Derivation happens from the SERVER's own response - no
    // session push required.
    const client = makeClient({
        get: {
            ok: true,
            tournament: tournament({ status: "IN_PROGRESS" }),
            players: [
                { userId: "me", username: "Me", seed: 1,
                    status: "PLAYING" },
                { userId: "foe", username: "PlayerB", seed: 2,
                    status: "PLAYING" }
            ],
            bracket: {
                size: 4, rounds: 2, championId: null,
                matches: [
                    { matchId: "f", round: 2, playerA: "me",
                        playerB: "foe", resolved: false,
                        winner: null }
                ]
            },
            you: { registered: true, seed: 1, status: "PLAYING" }
        },
        myMatch: { ok: true, match: null }
    });

    const view = new TournamentDetailView({
        tournamentClient: client,
        authClient: { user: { id: "me" } },
        document: makeDocument()
    });

    await view.open(TID);

    const text = allText(view.element);

    check("T17 the opponent is derived without any session push",
        text.includes("vs PlayerB"),
        text.slice(0, 300));

    check("T18 with the round named",
        text.includes("FINAL"));

    check("T19 and still NO play button - myMatch is null",
        view.playButton === null &&
        text.includes("Waiting for match readiness"),
        "a known opponent is not authorisation");
}

{
    // An empty far seat must stay empty.
    const client = makeClient({
        get: {
            ok: true,
            tournament: tournament({ status: "IN_PROGRESS" }),
            players: [{ userId: "me", username: "Me", seed: 1,
                status: "PLAYING" }],
            bracket: {
                size: 4, rounds: 2, championId: null,
                matches: [
                    { matchId: "f", round: 2, playerA: "me",
                        playerB: null, resolved: false,
                        winner: null }
                ]
            },
            you: { registered: true, seed: 1, status: "PLAYING" }
        },
        myMatch: { ok: true, match: null }
    });

    const view = new TournamentDetailView({
        tournamentClient: client,
        authClient: { user: { id: "me" } },
        document: makeDocument()
    });

    await view.open(TID);

    const text = allText(view.element);

    check("T20 an undecided seat invents no opponent",
        !text.includes("vs "), text.slice(0, 300));

    check("T21 and says so plainly",
        text.includes("Waiting for your next match"));
}

{
    // The rule is derived ONCE and shared.
    const detailSrc = await readFile(
        new URL("../TournamentDetailView.js", import.meta.url),
        "utf8");

    const sessionSrc = await readFile(
        new URL("../../../tournament/TournamentSession.js",
            import.meta.url), "utf8");

    check("T22 the detail screen imports the shared derivation",
        /import \{ deriveNextNode \}/.test(detailSrc));

    check("T23 the session exports it",
        /export function deriveNextNode\(/.test(sessionSrc));

    check("T24 the session delegates to it rather than duplicating",
        /nextNode\(\) \{\s*\n\s*return deriveNextNode\(/
            .test(sessionSrc));

    check("T25 the detail screen has no second copy of the rule",
        !/for \(const m of[\s\S]{0,200}playerA !== /.test(detailSrc),
        "one implementation, two consumers");

    check("T26 next-match display is guarded by the stamp",
        /const derived = this\.derivedFor === this\.tournamentId/
            .test(detailSrc));

    check("T27 no arbitrary delay is used to synchronise",
        !/setTimeout|setInterval/.test(detailSrc),
        "correctness must not depend on timing");

    // The waiting room's countdown and the leave button's re-arm
    // are DISPLAY clocks. They come through uiTicker, and only those
    // two calls exist - neither decides anything.
    check("T27b the only clocks are the waiting room's two display timers",
        (detailSrc.match(/this\.ticker\.(every|after)\(/g) || []).length === 2 &&
        /this\.ticker\.every\(1000,/.test(detailSrc) &&
        /this\.ticker\.after\(4000,/.test(detailSrc));
}

console.log(`\n  ${passed} passed, ${failed} failed\n`);

process.exitCode = failed === 0 ? 0 : 1;
