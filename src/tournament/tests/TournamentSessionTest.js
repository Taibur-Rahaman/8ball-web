// ============================================================
// TOURNAMENT SESSION - the player's journey, end to end
// ============================================================
//
// The flow this file checks is the whole point of 6H:
//
//   Join -> Entered -> Full -> match ready -> the EXISTING
//   gameplay -> settlement -> advancement -> next match ->
//   final -> finalisation -> payout
//
// Two things matter more than the rest.
//
// First: MATCH READY must walk into the existing 1v1 path and
// nothing else. Section D asserts the session starts no game
// itself - it hands a match id to a callback, which main3d wires
// to the same readyPaidMatch the lobby calls.
//
// Second: every state is DERIVED from server data. Section B
// walks the whole state table, and section H proves that a
// forged socket payload cannot move the session - it triggers a
// refetch and the server's answer wins.
//
// Run: node src/tournament/tests/TournamentSessionTest.js

import { readFile } from "fs/promises";

import TournamentSession, {
    TOURNAMENT_STATE, TERMINAL_STATES,
    deriveState, isMyMatch, isPlayable
} from "../TournamentSession.js";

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

const TID = "11111111-2222-4333-8444-555555555555";
const ME = "me-user-id";
const THEM = "them-user-id";

const tournament = (o = {}) => ({
    id: TID, name: "Cup", status: "IN_PROGRESS",
    entryFeeUnits: 2_000_000, maxPlayers: 4,
    registeredPlayers: 4, prizePoolUnits: 8_000_000, ...o
});

const BRACKET = Object.freeze({
    size: 4, rounds: 2, championId: null,
    matches: [
        { id: "r1m0", round: 1, playerA: ME, playerB: THEM,
            resolved: false, winnerId: null },
        { id: "r1m1", round: 1, playerA: "u3", playerB: "u4",
            resolved: false, winnerId: null },
        { id: "r2m0", round: 2, playerA: null, playerB: null,
            resolved: false, winnerId: null }
    ]
});

/**
 * A stub client. Serves scripted responses and records calls;
 * it invents nothing and derives nothing.
 */
function makeClient(script = {}) {

    const calls = [];

    let detail = script.detail || {
        ok: true,
        tournament: tournament(),
        players: [
            { userId: ME, username: "Me", seed: 1,
                status: "PLAYING" },
            { userId: THEM, username: "Them", seed: 2,
                status: "PLAYING" }
        ],
        bracket: BRACKET,
        you: { registered: true, seed: 1, status: "PLAYING" }
    };

    let match = script.match || { ok: true, match: null };

    return {
        calls,
        setDetail(next) { detail = next; },
        setMatch(next) { match = next; },

        async get(id) {
            calls.push(["get", id]);
            return detail;
        },

        async myMatch(id) {
            calls.push(["myMatch", id]);
            return match;
        },

        async mine() {
            calls.push(["mine"]);
            return script.mine || { ok: true, tournaments: [] };
        },

        async list() {
            calls.push(["list"]);
            return { ok: true, tournaments: [] };
        },

        async register(id) {
            calls.push(["register", id]);
            return script.register || { ok: true };
        }
    };

}

const auth = { userId: ME };

console.log("\nTOURNAMENT SESSION\n");

// ============================================================
section("A. the states exist and are distinct");
// ============================================================

{
    const names = Object.keys(TOURNAMENT_STATE);

    check("A1 all ten player states are declared",
        names.length === 10, JSON.stringify(names));

    for (const required of [
        "REGISTER", "ENTERED", "FULL", "WAITING", "MATCH_READY",
        "PLAYING", "ELIMINATED", "FINAL", "CHAMPION", "FINISHED"
    ]) {

        check(`A2 ${required} is a state`,
            TOURNAMENT_STATE[required] === required);

    }

    check("A3 the terminal states are the three that end it",
        JSON.stringify([...TERMINAL_STATES].sort()) ===
        JSON.stringify(["CHAMPION", "ELIMINATED", "FINISHED"]));

    check("A4 only a ready match is playable",
        isPlayable(TOURNAMENT_STATE.MATCH_READY) &&
        isPlayable(TOURNAMENT_STATE.FINAL));

    check("A5 nothing else is playable",
        [
            "REGISTER", "ENTERED", "FULL", "WAITING", "PLAYING",
            "ELIMINATED", "CHAMPION", "FINISHED"
        ].every((s) => isPlayable(s) === false));
}

// ============================================================
section("B. every state is derived from server data");
// ============================================================

{
    const entered = { registered: true, seed: 1,
        status: "REGISTERED" };

    check("B1 no tournament at all means REGISTER",
        deriveState({}) === TOURNAMENT_STATE.REGISTER);

    check("B2 not registered means REGISTER",
        deriveState({
            tournament: tournament({ status: "REGISTRATION" }),
            you: { registered: false }
        }) === TOURNAMENT_STATE.REGISTER);

    check("B3 registered and filling means ENTERED",
        deriveState({
            tournament: tournament({ status: "REGISTRATION" }),
            you: entered
        }) === TOURNAMENT_STATE.ENTERED);

    check("B4 a complete field means FULL",
        deriveState({
            tournament: tournament({ status: "FULL" }),
            you: entered
        }) === TOURNAMENT_STATE.FULL);

    check("B5 running with no match means WAITING",
        deriveState({
            tournament: tournament({ status: "IN_PROGRESS" }),
            you: entered, myMatch: null
        }) === TOURNAMENT_STATE.WAITING);

    check("B6 a server-supplied match means MATCH_READY",
        deriveState({
            tournament: tournament(),
            you: entered,
            myMatch: { matchId: "m1", round: 1 },
            bracket: BRACKET
        }) === TOURNAMENT_STATE.MATCH_READY);

    check("B7 a last-round match means FINAL",
        deriveState({
            tournament: tournament(),
            you: entered,
            myMatch: { matchId: "m2", round: 2 },
            bracket: BRACKET
        }) === TOURNAMENT_STATE.FINAL);

    check("B8 an open table means PLAYING",
        deriveState({
            tournament: tournament(),
            you: entered,
            myMatch: { matchId: "m1", round: 1 },
            bracket: BRACKET,
            playing: true
        }) === TOURNAMENT_STATE.PLAYING);

    check("B9 the server's ELIMINATED wins",
        deriveState({
            tournament: tournament(),
            you: { registered: true, status: "ELIMINATED" }
        }) === TOURNAMENT_STATE.ELIMINATED);

    check("B10 a withdrawal reads as ELIMINATED",
        deriveState({
            tournament: tournament({ status: "CANCELLED" }),
            you: { registered: true, status: "WITHDRAWN" }
        }) === TOURNAMENT_STATE.ELIMINATED);

    check("B11 the server's CHAMPION wins",
        deriveState({
            tournament: tournament({ status: "FINISHED" }),
            you: { registered: true, status: "CHAMPION" }
        }) === TOURNAMENT_STATE.CHAMPION);

    check("B12 a finished tournament for a non-winner",
        deriveState({
            tournament: tournament({ status: "FINISHED" }),
            you: { registered: true, status: "PLAYING" }
        }) === TOURNAMENT_STATE.FINISHED);

    // The ordering rule that matters: a knocked-out player must
    // never be offered a game, whatever else is in flight.
    check("B13 ELIMINATED beats a stale playable match",
        deriveState({
            tournament: tournament(),
            you: { registered: true, status: "ELIMINATED" },
            myMatch: { matchId: "m9", round: 1 },
            bracket: BRACKET
        }) === TOURNAMENT_STATE.ELIMINATED,
        "a stale my-match must not resurrect a loser");

    check("B14 CHAMPION beats a stale playable match",
        deriveState({
            tournament: tournament(),
            you: { registered: true, status: "CHAMPION" },
            myMatch: { matchId: "m9", round: 2 },
            bracket: BRACKET
        }) === TOURNAMENT_STATE.CHAMPION);

    check("B15 a match with no id is not a match",
        deriveState({
            tournament: tournament(),
            you: entered, myMatch: {}
        }) === TOURNAMENT_STATE.WAITING);

    check("B16 no bracket means no FINAL claim",
        deriveState({
            tournament: tournament(),
            you: entered,
            myMatch: { matchId: "m1", round: 2 },
            bracket: null
        }) === TOURNAMENT_STATE.MATCH_READY,
        "the round count is the server's, or it is not used");
}

// ============================================================
section("C. Join -> Entered");
// ============================================================

{
    const client = makeClient({
        detail: {
            ok: true,
            tournament: tournament({ status: "REGISTRATION" }),
            players: [],
            bracket: null,
            you: { registered: true, seed: 1,
                status: "REGISTERED" }
        }
    });

    const seen = [];

    const session = new TournamentSession({
        tournamentClient: client,
        authClient: auth,
        onStateChange: (s) => seen.push(s)
    });

    session.follow(TID);

    await session.refresh();

    check("C1 a registered player reads ENTERED",
        session.state === TOURNAMENT_STATE.ENTERED,
        session.state);

    check("C2 the state change was announced once",
        seen.length === 1 && seen[0] === TOURNAMENT_STATE.ENTERED);

    check("C3 the tournament came from the server",
        session.tournament.id === TID);

    check("C4 the roster came from the server",
        Array.isArray(session.players));
}

// ============================================================
section("D. MATCH READY offers a match - it does not start one");
// ============================================================
//
// This section used to assert the opposite: that a matchReady
// walked straight into readyPaidMatch. That was the G3 defect,
// not a requirement. A bracket event arriving while the player
// is away from the keyboard would seat them at a real-money
// table they never chose to sit at, and lose it for them by
// forfeit. The event is now an OFFER; the player decides.

{
    const client = makeClient();

    const entered = [];
    const offered = [];

    const session = new TournamentSession({
        tournamentClient: client,
        authClient: auth,
        onEnterMatch: (matchId, tid) => entered.push([matchId, tid]),
        onMatchOffered: (matchId, tid) => offered.push([matchId, tid])
    });

    session.follow(TID);

    const mine = session.handleMatchReady({
        tournamentId: TID,
        matchId: "match-1",
        tournamentMatchId: "r1m0",
        players: [ME, THEM]
    });

    check("D1 a matchReady naming this player offers a match",
        mine === true);

    check("D2 it does NOT ready the match",
        entered.length === 0,
        "an event must never open a real-money table");

    check("D1a it offers the SERVER's match id",
        offered.length === 1 && offered[0][0] === "match-1",
        JSON.stringify(offered));

    check("D3 and the tournament it belongs to",
        offered[0][1] === TID);

    check("D3a the offer is recorded for the UI",
        session.matchOffer &&
        session.matchOffer.matchId === "match-1");

    // A replayed or duplicated event must not offer twice.
    session.handleMatchReady({
        tournamentId: TID, matchId: "match-1",
        players: [ME, THEM]
    });

    check("D4 the same match is never offered twice",
        offered.length === 1, JSON.stringify(offered));

    // Somebody else's semi-final.
    const theirs = session.handleMatchReady({
        tournamentId: TID, matchId: "match-2",
        players: ["u3", "u4"]
    });

    check("D5 a matchReady for other players offers nothing",
        theirs === false && offered.length === 1);

    check("D5a and readies nothing either",
        entered.length === 0);

    check("D6 but it still refreshes the bracket",
        client.calls.filter((c) => c[0] === "get").length > 0);
}

// ============================================================
section("D3. PLAY MATCH is the only way into a table");
// ============================================================

{
    // The happy path: offered, then chosen.
    const client = makeClient();
    client.setMatch({ ok: true, match: { matchId: "m1", round: 1 } });

    const entered = [];

    const session = new TournamentSession({
        tournamentClient: client, authClient: auth,
        onEnterMatch: (id, tid) => entered.push([id, tid])
    });

    session.follow(TID);

    session.handleMatchReady({
        tournamentId: TID, matchId: "m1", players: [ME, THEM]
    });

    check("D3a1 the offer readied nothing",
        entered.length === 0);

    const played = await session.enterMatch("m1");

    check("D3a2 PLAY MATCH readies the match",
        played === true && entered.length === 1 &&
        entered[0][0] === "m1",
        JSON.stringify(entered));

    check("D3a3 with the tournament it belongs to",
        entered[0][1] === TID);

    check("D3a4 it re-read the server before acting",
        client.calls.some((c) => c[0] === "myMatch"),
        "a click can arrive long after the offer");

    // Requirement 12: no duplicate ready requests.
    const again = await session.enterMatch("m1");

    check("D3a5 a second click sends no second ready",
        again === false && entered.length === 1,
        "a second ready is an error server-side");
}

{
    // Requirement 7 + 9: the button cannot enter a match the
    // server no longer has for this player.
    const client = makeClient();
    client.setMatch({ ok: true, match: { matchId: "m-current", round: 1 } });

    const entered = [];

    const session = new TournamentSession({
        tournamentClient: client, authClient: auth,
        onEnterMatch: (id) => entered.push(id)
    });

    session.follow(TID);

    check("D3b1 a stale match id is refused",
        (await session.enterMatch("m-old")) === false &&
        entered.length === 0,
        "the screen was behind the server");

    check("D3b2 an empty match id is refused",
        (await session.enterMatch(null)) === false &&
        (await session.enterMatch("")) === false &&
        entered.length === 0);

    check("D3b3 the server's current match is accepted",
        (await session.enterMatch("m-current")) === true);
}

{
    // Requirement 8: an eliminated player has no playable match.
    const client = makeClient({
        detail: {
            ok: true,
            tournament: tournament({ status: "IN_PROGRESS" }),
            players: [],
            bracket: BRACKET,
            you: { registered: true, seed: 1, status: "ELIMINATED" }
        }
    });

    client.setMatch({ ok: true, match: { matchId: "m1", round: 1 } });

    const entered = [];

    const session = new TournamentSession({
        tournamentClient: client, authClient: auth,
        onEnterMatch: (id) => entered.push(id)
    });

    session.follow(TID);

    const played = await session.enterMatch("m1");

    check("D3c1 an eliminated player cannot enter a match",
        played === false && entered.length === 0,
        `state=${session.state}`);

    check("D3c2 and the refusal came from the SERVER's you row",
        session.state === TOURNAMENT_STATE.ELIMINATED);
}

{
    // Requirement 11 + 12: a refused ready must lift the guard,
    // or a transient refusal locks the player out for good.
    const client = makeClient();
    client.setMatch({ ok: true, match: { matchId: "m1", round: 1 } });

    const entered = [];

    const session = new TournamentSession({
        tournamentClient: client, authClient: auth,
        onEnterMatch: (id) => entered.push(id)
    });

    session.follow(TID);

    await session.enterMatch("m1");

    check("D3d1 the first ready went out", entered.length === 1);

    await session.handleMatchEntryRefused("m1", "MATCH_NOT_FOUND");

    check("D3d2 a refusal is still routed to the tournament",
        session.lastRefusal &&
        session.lastRefusal.reason === "MATCH_NOT_FOUND",
        "G2 must survive G3");

    check("D3d3 and a legitimate retry is possible",
        (await session.enterMatch("m1")) === true &&
        entered.length === 2,
        "the ready guard must lift on refusal");
}

{
    // Requirement 10: G1 is untouched by any of this.
    const client = makeClient();
    client.setMatch({ ok: true, match: { matchId: "m1", round: 1 } });

    const session = new TournamentSession({
        tournamentClient: client, authClient: auth,
        onEnterMatch: () => {}
    });

    session.follow(TID);
    session.handleSubscribed({ tournamentId: TID, subscribed: true });

    session.handleMatchReady({
        tournamentId: TID, matchId: "m1", players: [ME, THEM]
    });

    check("D3e1 an offer does not disturb the subscription",
        session.isSubscribed === true);

    await session.enterMatch("m1");

    check("D3e2 nor does entering a match",
        session.isSubscribed === true &&
        session.subscriptionReason === null);

    session.handleSubscribed({
        tournamentId: TID, subscribed: false,
        reason: "SUBSCRIPTION_FAILED"
    });

    check("D3e3 and a subscription refusal does not clear the match",
        session.isSubscribed === false &&
        session._readySentFor === "m1",
        "the two are independent");
}

// ============================================================
section("D4. two clicks cannot enter one match twice");
// ============================================================
//
// enterMatch() checked its dedupe flag BEFORE awaiting refresh()
// but only SET it afterwards, leaving the whole round trip
// unguarded. Two clicks inside that window both read a null flag
// and both fired onEnterMatch - two readies for one real-money
// match. The flag is now claimed synchronously.

{
    const client = makeClient();
    client.setMatch({ ok: true, match: { matchId: "m1", round: 1 } });

    const entered = [];

    const session = new TournamentSession({
        tournamentClient: client, authClient: auth,
        onEnterMatch: (id) => entered.push(id)
    });

    session.follow(TID);

    // Both clicks are fired WITHOUT awaiting the first, which is
    // exactly what a double-tap produces.
    const a = session.enterMatch("m1");
    const b = session.enterMatch("m1");

    const [ra, rb] = await Promise.all([a, b]);

    check("D4a only ONE of two concurrent clicks enters",
        entered.length === 1,
        `fired ${entered.length} times: ${JSON.stringify(entered)}`);

    check("D4b exactly one call reports success",
        (ra === true) !== (rb === true),
        `a=${ra} b=${rb}`);

    check("D4c the guard is held after entering",
        session._readySentFor === "m1");

    // A third click, now sequential, must still be refused.
    check("D4d a later click is still refused",
        (await session.enterMatch("m1")) === false &&
        entered.length === 1);
}

{
    // A REFUSED entry must release the claim, or a transient
    // refusal would lock the player out of a match they are in.
    const client = makeClient();

    // No match: the refresh will find nothing playable.
    client.setMatch({ ok: true, match: null });

    const entered = [];

    const session = new TournamentSession({
        tournamentClient: client, authClient: auth,
        onEnterMatch: (id) => entered.push(id)
    });

    session.follow(TID);

    check("D4e an unplayable match is refused",
        (await session.enterMatch("m1")) === false &&
        entered.length === 0);

    check("D4f and the claim was RELEASED",
        session._readySentFor === null,
        "a refusal must not lock the button forever");

    // The server now offers the match. The same click must work.
    client.setMatch({ ok: true, match: { matchId: "m1", round: 1 } });

    check("D4g so a legitimate retry still succeeds",
        (await session.enterMatch("m1")) === true &&
        entered.length === 1);
}

{
    // A mismatched id must also release.
    const client = makeClient();
    client.setMatch({ ok: true, match: { matchId: "other", round: 1 } });

    const session = new TournamentSession({
        tournamentClient: client, authClient: auth,
        onEnterMatch: () => {}
    });

    session.follow(TID);

    check("D4h a stale match id is refused",
        (await session.enterMatch("m1")) === false);

    check("D4i and releases the claim for the real one",
        session._readySentFor === null);

    check("D4j so the server's actual match can be entered",
        (await session.enterMatch("other")) === true);
}

{
    check("D7 a payload with no players list is not mine",
        isMyMatch({ matchId: "m" }, ME) === false);

    check("D8 a payload naming somebody else is not mine",
        isMyMatch({ players: [THEM, "u3"] }, ME) === false);

    check("D9 a payload naming me is mine",
        isMyMatch({ players: [THEM, ME] }, ME) === true);

    check("D10 with no user id nothing is mine",
        isMyMatch({ players: [ME] }, null) === false);
}

{
    // The session must not contain gameplay. It hands over an id.
    const src = await readFile(
        new URL("../TournamentSession.js", import.meta.url),
        "utf8");

    const code = src.split("\n")
        .filter((l) => {
            const t = l.trim();
            return !t.startsWith("//") && !t.startsWith("*") &&
                !t.startsWith("/*");
        }).join("\n");

    check("D11 the session opens no socket",
        !/io\(|socket|emit\(/i.test(code));

    check("D12 the session touches no DOM",
        !/document|createElement|innerHTML/.test(code));

    check("D13 the session contains no gameplay",
        !/Rapier|PhysicsWorld|shoot|cueBall|Pool3D|initializeNetwork/
            .test(code));

    check("D14 the session computes no payout",
        !/0\.7|7000|splitPool|distribute|BPS/.test(code));

    // Holding the server's champion in a field is fine. What
    // must not exist is a WRITE into the bracket, or a champion
    // sourced from anywhere but the broadcast.
    check("D15 the session never writes into the bracket",
        !/bracket[\s\S]{0,20}\.(championId|winnerId|resolved|matches)\s*=(?!=)/
            .test(code));

    check("D15a it runs no advancement",
        !/\badvance\(|playableMatches\(|createBracket\(/
            .test(code));

    const championWrites = [...code.matchAll(
        /championId\s*=\s*([^;]+);/g)].map((m) => m[1].trim());

    check("D15b every champion assignment was found",
        championWrites.length === 3,
        JSON.stringify(championWrites));

    check("D15c a champion is only ever null or the broadcast one",
        championWrites.every(
            (rhs) => rhs === "null" ||
                rhs === "payload.championId || null"),
        JSON.stringify(championWrites));

    check("D15d no winner is ever assigned at all",
        !/\bwinnerId\s*=(?!=)/.test(code));

    check("D16 the session never sorts server-ordered data",
        !/\.sort\(/.test(code));
}

// ============================================================
section("D2. round one behaves exactly like round three");
// ============================================================

{
    // The bracket is seeded and round one arrives on
    // tournament:started, not tournament:matchReady. A player
    // must reach their first match the same way they reach
    // their third - through one path, not two.
    const client = makeClient();

    const entered = [];
    const offered = [];

    const session = new TournamentSession({
        tournamentClient: client,
        authClient: auth,
        onEnterMatch: (id) => entered.push(id),
        onMatchOffered: (id) => offered.push(id)
    });

    session.follow(TID);

    const mine = session.handleStarted({
        tournamentId: TID,
        matches: [
            { matchId: "semi-1", tournamentMatchId: "r1m0",
                players: [ME, THEM] },
            { matchId: "semi-2", tournamentMatchId: "r1m1",
                players: ["u3", "u4"] }
        ]
    });

    check("D2a a start naming this player offers their match",
        mine === true);

    check("D2b exactly one match was offered",
        offered.length === 1 && offered[0] === "semi-1",
        JSON.stringify(offered));

    check("D2b1 and round one readies nothing by itself",
        entered.length === 0,
        "the first match must be chosen like the third");

    check("D2c the other semi-final was not offered",
        !offered.includes("semi-2"));

    // Replayed on reconnect.
    session.handleStarted({
        tournamentId: TID,
        matches: [{ matchId: "semi-1", players: [ME, THEM] }]
    });

    check("D2d a replayed start offers nothing twice",
        offered.length === 1);

    const notMine = session.handleStarted({
        tournamentId: TID,
        matches: [{ matchId: "semi-3", players: ["u5", "u6"] }]
    });

    check("D2e a start naming nobody relevant offers nothing",
        notMine === false && offered.length === 1 &&
        entered.length === 0);

    check("D2f a start with no tournament id is ignored",
        session.handleStarted({}) === false);

    check("D2g a start with no matches offers nothing",
        session.handleStarted({ tournamentId: TID }) === false);
}

// ============================================================
section("E. playing, ending, and advancing");
// ============================================================

{
    const client = makeClient();

    client.setMatch({
        ok: true,
        match: { matchId: "match-1", tournamentMatchId: "r1m0",
            round: 1 }
    });

    const session = new TournamentSession({
        tournamentClient: client, authClient: auth
    });

    session.follow(TID);

    await session.refresh();

    check("E1 a server match makes the player MATCH_READY",
        session.state === TOURNAMENT_STATE.MATCH_READY,
        session.state);

    session.markPlaying(true);

    check("E2 an open table makes them PLAYING",
        session.state === TOURNAMENT_STATE.PLAYING);

    // The bracket match ends. The server has advanced it; the
    // session must ASK rather than conclude.
    client.setMatch({
        ok: true,
        match: { matchId: "match-3", tournamentMatchId: "r2m0",
            round: 2 }
    });

    const before = client.calls.filter(
        (c) => c[0] === "get").length;

    await session.handleMatchEnded();

    check("E3 the end of a match triggers a refetch",
        client.calls.filter((c) => c[0] === "get").length > before);

    check("E4 the winner advances to the FINAL",
        session.state === TOURNAMENT_STATE.FINAL,
        session.state);

    check("E5 the table is no longer open",
        session.playing === false);
}

{
    // The loser's side of the same moment.
    const client = makeClient();

    client.setMatch({
        ok: true,
        match: { matchId: "match-1", round: 1 }
    });

    const session = new TournamentSession({
        tournamentClient: client, authClient: auth
    });

    session.follow(TID);

    await session.refresh();

    session.markPlaying(true);

    client.setDetail({
        ok: true,
        tournament: tournament(),
        players: [],
        bracket: BRACKET,
        you: { registered: true, seed: 1, status: "ELIMINATED" }
    });

    client.setMatch({ ok: true, match: null });

    await session.handleMatchEnded();

    check("E6 a knocked-out player becomes ELIMINATED",
        session.state === TOURNAMENT_STATE.ELIMINATED,
        session.state);

    check("E7 and is offered no further match",
        session.myMatch === null);

    // Even a later matchReady naming them must not seat them.
    // The server would refuse it too - canPlayMatch is checked
    // on ready - but the client should not be asking.
    const entered = [];

    session.onEnterMatch = (id) => entered.push(id);

    client.setMatch({ ok: true, match: null });

    await session.refresh();

    check("E8 an eliminated player stays ELIMINATED on refresh",
        session.state === TOURNAMENT_STATE.ELIMINATED);

    check("E9 and the server offers them nothing to enter",
        entered.length === 0);
}

// ============================================================
section("F. the final, finalisation and the payout");
// ============================================================

{
    const client = makeClient();

    const finished = [];

    const session = new TournamentSession({
        tournamentClient: client,
        authClient: auth,
        onFinished: (snap) => finished.push(snap)
    });

    session.follow(TID);

    await session.refresh();

    client.setDetail({
        ok: true,
        tournament: tournament({ status: "FINISHED" }),
        players: [
            { userId: ME, username: "Me", seed: 1,
                status: "CHAMPION" }
        ],
        bracket: { ...BRACKET, championId: ME },
        you: { registered: true, seed: 1, status: "CHAMPION" }
    });

    client.setMatch({ ok: true, match: null });

    await session.handleFinished({
        tournamentId: TID,
        championId: ME,
        payouts: [
            { playerId: ME, amount: 6_222_400 },
            { playerId: THEM, amount: 1_777_600 }
        ]
    });

    check("F1 the winner reads CHAMPION",
        session.state === TOURNAMENT_STATE.CHAMPION,
        session.state);

    check("F2 the completion was announced",
        finished.length === 1);

    check("F3 the champion is the server's",
        session.championId === ME);

    check("F4 the payouts are stored exactly as broadcast",
        session.payouts.length === 2 &&
        session.payouts[0].amount === 6_222_400 &&
        session.payouts[1].amount === 1_777_600,
        JSON.stringify(session.payouts));

    check("F5 the payout total is not recomputed",
        session.payouts.reduce((a, p) => a + p.amount, 0) ===
        8_000_000,
        "stored verbatim; this only reads them back");

    check("F6 the status was re-read from the server",
        client.calls.filter((c) => c[0] === "get").length >= 2,
        "you.status becomes CHAMPION in the paying transaction");

    check("F7 the snapshot carries the payout for display",
        finished[0].payouts.length === 2 &&
        finished[0].championId === ME);
}

{
    // A finished event for a tournament we are not following.
    const session = new TournamentSession({
        tournamentClient: makeClient(), authClient: auth
    });

    session.follow(TID);

    check("F8 a finished event for another cup is ignored",
        session.handleFinished({
            tournamentId: "other", championId: "x",
            payouts: [{ playerId: "x", amount: 999 }]
        }) === false);

    check("F9 and stored no payout",
        session.payouts.length === 0);

    check("F10 and named no champion",
        session.championId === null);
}

// ============================================================
section("G. reconnect restores from the server");
// ============================================================

{
    const client = makeClient({
        mine: {
            ok: true,
            tournaments: [
                { ...tournament({ status: "FINISHED" }),
                    id: "old-cup" },
                { ...tournament({ status: "IN_PROGRESS" }) }
            ]
        }
    });

    client.setMatch({
        ok: true,
        match: { matchId: "match-7", round: 1 }
    });

    const entered = [];
    const offered = [];

    const session = new TournamentSession({
        tournamentClient: client,
        authClient: auth,
        onEnterMatch: (id) => entered.push(id),
        onMatchOffered: (id) => offered.push(id)
    });

    const snapshot = await session.restore();

    check("G1 the live tournament was chosen, not the old one",
        session.tournamentId === TID, String(session.tournamentId));

    check("G2 the membership list came from the server",
        client.calls.some((c) => c[0] === "mine"));

    check("G3 the state was re-read, not remembered",
        client.calls.some((c) => c[0] === "get") &&
        client.calls.some((c) => c[0] === "myMatch"));

    check("G4 a match that was waiting is offered again",
        offered.length === 1 && offered[0] === "match-7",
        JSON.stringify(offered));

    check("G4a but a reconnect readies nothing",
        entered.length === 0,
        "reloading the page is not a decision to play");

    check("G5 the snapshot reports the recovered state",
        snapshot && snapshot.state === TOURNAMENT_STATE.MATCH_READY,
        snapshot ? snapshot.state : "null");
}

{
    // Nothing to come back to.
    const session = new TournamentSession({
        tournamentClient: makeClient({
            mine: { ok: true, tournaments: [] }
        }),
        authClient: auth
    });

    check("G6 no tournaments means nothing is restored",
        (await session.restore()) === null);

    check("G7 and nothing is being followed",
        session.tournamentId === null);
}

{
    // An eliminated player reconnecting must not be seated.
    const client = makeClient({
        mine: {
            ok: true,
            tournaments: [tournament({ status: "IN_PROGRESS" })]
        },
        detail: {
            ok: true,
            tournament: tournament(),
            players: [],
            bracket: BRACKET,
            you: { registered: true, seed: 1, status: "ELIMINATED" }
        }
    });

    // Even if my-match were somehow to answer, the state is
    // terminal and nothing may be entered.
    client.setMatch({
        ok: true, match: { matchId: "match-9", round: 2 }
    });

    const entered = [];

    const session = new TournamentSession({
        tournamentClient: client,
        authClient: auth,
        onEnterMatch: (id) => entered.push(id)
    });

    await session.restore();

    check("G8 an eliminated player reconnects as ELIMINATED",
        session.state === TOURNAMENT_STATE.ELIMINATED,
        session.state);

    check("G9 and is NOT walked into a match",
        entered.length === 0, JSON.stringify(entered));
}

// ============================================================
section("H. a forged payload cannot move the session");
// ============================================================

{
    const client = makeClient();

    const session = new TournamentSession({
        tournamentClient: client, authClient: auth
    });

    session.follow(TID);

    await session.refresh();

    const truth = session.state;

    // Everything an attacker could put in a socket payload.
    session.handleMatchReady({
        tournamentId: TID,
        matchId: "forged",
        players: [THEM],
        status: "CHAMPION",
        you: { status: "CHAMPION" },
        prizePoolUnits: 999_999_999,
        payouts: [{ playerId: THEM, amount: 999_999_999 }],
        bracket: { championId: THEM, rounds: 99, matches: [] }
    });

    await new Promise((r) => setTimeout(r, 0));

    check("H1 a forged status did not become the state",
        session.state === truth, session.state);

    check("H2 a forged bracket was not adopted",
        session.bracket.rounds === 2,
        String(session.bracket.rounds));

    check("H3 a forged pool was not adopted",
        session.tournament.prizePoolUnits === 8_000_000);

    check("H4 forged payouts were not stored",
        session.payouts.length === 0);

    check("H5 a forged champion was not named",
        session.championId === null);

    check("H6 the session refetched instead of believing it",
        client.calls.filter((c) => c[0] === "get").length >= 2);
}

{
    // A payload that names me for a match I am not in still
    // enters - and that is fine, because readying is
    // re-authorised server-side against the persisted bracket.
    // What matters is that nothing about my STATE moved.
    const client = makeClient();

    const session = new TournamentSession({
        tournamentClient: client, authClient: auth,
        onEnterMatch: () => {}
    });

    session.follow(TID);

    await session.refresh();

    session.handleMatchReady({
        tournamentId: TID, matchId: "not-really-mine",
        players: [ME]
    });

    await new Promise((r) => setTimeout(r, 0));

    check("H7 the state still comes from the server",
        session.state === TOURNAMENT_STATE.WAITING,
        session.state);

    check("H8 you.status is still the server's",
        session.you.status === "PLAYING");
}

// ============================================================
section("I. following, unfollowing and staleness");
// ============================================================

{
    const client = makeClient();

    const session = new TournamentSession({
        tournamentClient: client, authClient: auth
    });

    check("I1 with no tournament a refresh does nothing",
        (await session.refresh()).reason === "NO_TOURNAMENT");

    session.follow(TID);

    await session.refresh();

    check("I2 following a different cup clears the entered set",
        (session.follow("other"), session._entered.size === 0));

    session.follow(TID);

    session.unfollow();

    check("I3 unfollowing resets to REGISTER",
        session.state === TOURNAMENT_STATE.REGISTER);

    check("I4 and forgets the tournament",
        session.tournamentId === null &&
        session.tournament === null);

    check("I5 a snapshot is inert",
        JSON.stringify(session.snapshot().tournamentId) === "null");
}

{
    // A response arriving for a tournament we have left must not
    // repaint the session.
    let release = null;

    const client = makeClient();

    client.get = (id) => {
        client.calls.push(["get", id]);
        return new Promise((r) => { release = r; });
    };

    const session = new TournamentSession({
        tournamentClient: client, authClient: auth
    });

    session.follow(TID);

    const pending = session.refresh();

    session.unfollow();

    release({
        ok: true,
        tournament: tournament(),
        players: [],
        bracket: BRACKET,
        you: { registered: true, status: "CHAMPION" }
    });

    const outcome = await pending;

    check("I6 a stale response is discarded",
        outcome.reason === "STALE", JSON.stringify(outcome));

    check("I7 and did not change the state",
        session.state === TOURNAMENT_STATE.REGISTER,
        session.state);
}

console.log(`\n  ${passed} passed, ${failed} failed\n`);

process.exitCode = failed === 0 ? 0 : 1;
