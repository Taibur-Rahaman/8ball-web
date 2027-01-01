import { readFile } from "node:fs/promises";

import TournamentSession, { TOURNAMENT_STATE, SUBSCRIPTION }
    from "../../../tournament/TournamentSession.js";

import TournamentDetailView from "../TournamentDetailView.js";
import TournamentOverlay from "../TournamentOverlay.js";

import { makeDocument, allText } from "./ProgressionUiTestSupport.js";

// ============================================================
// MAIN3D TOURNAMENT WIRING - the composition seam
// ============================================================
//
// The views and the session are each well covered on their own.
// What connects them - main3d.js - was not covered by anything,
// and every gap the Phase 6R/6Q wiring audit found lives there.
//
// This file starts closing that. It covers two gaps:
//
//   G2  A refused bracket ready must NOT be treated as a failed
//       matchmaking search.
//
//   G1  A refused tournament SUBSCRIPTION must not be silent,
//       and must never be mistaken for a successful one.
//
// ---- THE BUG ----
// AppShell binds onPaidMatchError -> _onSearchFailed ->
// _leaveSearching(message) -> VIEW.LOBBY. Correct for a 1v1: the
// player was queuing and the queue failed.
//
// Wrong for a tournament. The bracket refuses a ready with
// NOT_YOUR_MATCH, ELIMINATED or NODE_ALREADY_RESOLVED - none of
// which mean "matchmaking failed" - and the player was dropped
// into the lobby, losing the tournament they are still entered
// in and being told the wrong reason.
//
// ---- HOW THIS IS TESTED ----
// main3d.js boots WebGL and cannot be imported, so the routing
// itself is asserted structurally over its source. Everything it
// delegates TO - the session's decision and the view's notice -
// is imported and executed.
//
// Run: node src/game3d/ui/tests/Main3DTournamentWiringTest.js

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

const tournament = (o = {}) => ({
    id: TID, name: "Cup", status: "IN_PROGRESS",
    entryFeeUnits: 2_000_000, maxPlayers: 4,
    registeredPlayers: 4, prizePoolUnits: 8_000_000, ...o
});

const BRACKET = Object.freeze({
    size: 4, rounds: 2, championId: null,
    matches: [
        { id: "r1m0", round: 1, playerA: ME, playerB: THEM,
            resolved: false, winnerId: null }
    ]
});

/** A stub client that records calls and invents nothing. */
function makeClient(script = {}) {

    const calls = [];

    let detail = script.detail || {
        ok: true,
        tournament: tournament(),
        players: [
            { userId: ME, username: "Me", seed: 1,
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
        async get(id) { calls.push(["get", id]); return detail; },
        async myMatch(id) {
            calls.push(["myMatch", id]); return match;
        },
        async mine() { calls.push(["mine"]); return { ok: true, tournaments: [] }; },
        async list() { return { ok: true, tournaments: [] }; },
        async register() { return { ok: true }; }
    };

}

const auth = { userId: ME };

console.log("\nMAIN3D TOURNAMENT WIRING\n");

const main = executable(await read("../../main3d.js"));
const shell = executable(await read("../AppShell.js"));

// ============================================================
section("A. 1v1 behaviour is untouched");
// ============================================================

{
    check("A1 AppShell still binds onPaidMatchError",
        /net\.onPaidMatchError = \(p\) => this\._onSearchFailed\(p\)/
            .test(shell),
        "the 1v1 path must not be rewritten to fix a tournament");

    // ---- A2 RE-POINTED BY CP164 ----
    //
    // This matched the literal `_leaveSearching(message)` - the
    // call WITH an argument. CP164 removed that argument on
    // purpose: `message` was `payload.message`, and server.js's
    // two catch blocks put `error.message` in that field, so the
    // lobby was printing exceptions. The search still leaves
    // SEARCHING exactly as before; only the argument went.
    //
    // So the assertion was pinned to the very thing the security
    // fix removed, and it has been failing since CP164 - unseen
    // for three checkpoints because the verification filters used
    // then (Matchmaking, LobbyView, Feedback, MobileGameplayHUD)
    // match every suite that reads AppShell except this one.
    //
    // Re-pointed at the BEHAVIOUR it names, plus the property
    // CP164 established. That is strictly more coverage than the
    // spelling it replaces, not less.
    const searchFailedFrom = shell.indexOf("_onSearchFailed(payload)");
    const searchFailedTo =
        shell.indexOf("_leaveSearching(message", searchFailedFrom);

    const searchFailedBody =
        searchFailedFrom > -1 && searchFailedTo > searchFailedFrom
            ? shell.slice(searchFailedFrom, searchFailedTo)
            : "";

    check("A2 the _onSearchFailed body was extracted",
        searchFailedBody.length > 0,
        "A2a-A2c below are vacuous without it");

    check("A2a _onSearchFailed still routes out through "
        + "_leaveSearching",
        /this\._leaveSearching\(\s*\)/.test(searchFailedBody),
        searchFailedBody.replace(/\s+/g, " ").slice(0, 120));

    // The CP164 property, stated locally: no argument at all, so
    // nothing payload-derived can reach lobbyView.setStatus.
    check("A2b and passes it NOTHING - no payload-derived message",
        !/_leaveSearching\(\s*[^)\s]/.test(searchFailedBody),
        searchFailedBody.replace(/\s+/g, " ").slice(0, 120));

    check("A2c and still returns the player to the LOBBY",
        /return VIEW\.LOBBY/.test(searchFailedBody));

    // The same property across the whole shell, so a future edit
    // cannot reintroduce the leak through a different route.
    check("A2d AppShell reads payload.message nowhere at all",
        !/payload\.message/.test(shell),
        "CP164's contract is that this field is never read");

    check("A3 _leaveSearching still shows the LOBBY",
        /_leaveSearching\(message = ""\)[\s\S]{0,700}VIEW\.LOBBY/
            .test(shell));

    check("A4 AppShell knows NOTHING about tournaments",
        !/tournament/i.test(shell),
        "the fix must not push bracket logic into the shell");

    // The wrap must DELEGATE, not replace.
    check("A5 main3d captures AppShell's handler first",
        /const shellPaidMatchError = network\.onPaidMatchError/
            .test(main));

    check("A6 and calls it for anything not ours",
        /if \(typeof shellPaidMatchError === "function"\)[\s\S]{0,80}shellPaidMatchError\(payload\)/
            .test(main),
        "a 1v1 error must reach the original handler unchanged");

    const captureAt = main.indexOf(
        "const shellPaidMatchError = network.onPaidMatchError");

    const startAt = main.indexOf("shell.start();");

    check("A7 the capture happens AFTER shell.start()",
        startAt > -1 && captureAt > startAt,
        `start@${startAt} capture@${captureAt} - capturing ` +
        "earlier would read null and silently drop 1v1 errors");
}

// ============================================================
section("B. the routing decision belongs to the session");
// ============================================================

{
    check("B1 main3d asks the session, not the payload",
        /tournamentSession\.handleMatchEntryRefused\(/.test(main));

    check("B2 it routes to the tournament detail view",
        /handled[\s\S]{0,200}VIEW\.TOURNAMENT_DETAIL/.test(main));

    check("B3 it returns before the shell handler when handled",
        /if \(handled\)[\s\S]{0,220}return;/.test(main));

    check("B4 nothing branches on the reason string",
        !/error === "NOT_YOUR_MATCH"|reason === "ELIMINATED"|switch \(reason\)/
            .test(main),
        "the reason is for display; the recovery is identical");

    check("B5 the reason is only read for display",
        /setRefusalNotice\(reason\)/.test(main));

    check("B6 no bracket logic was added to main3d",
        !/isEliminated|advance\(|standings\(|splitPool/.test(main));
}

// ============================================================
section("C. the session decides whose match it is");
// ============================================================

{
    const session = new TournamentSession({
        tournamentClient: makeClient(), authClient: auth
    });

    session.follow(TID);

    check("C1 an unknown match is not ours",
        session.isTournamentMatch("nope") === false);

    check("C2 a missing id is not ours",
        session.isTournamentMatch(null) === false &&
        session.isTournamentMatch(undefined) === false);

    // The window that matters: handleMatchReady enters a match
    // BEFORE refresh() populates myMatch. A refusal arriving in
    // that window must still be attributable.
    session.onEnterMatch = () => {};

    session.handleMatchReady({
        tournamentId: TID, matchId: "m-early", players: [ME, THEM]
    });

    check("C3 a just-entered match is ours before myMatch is set",
        session.myMatch === null &&
        session.isTournamentMatch("m-early") === true,
        "this is the window a myMatch-only check would miss");

    session.myMatch = { matchId: "m-server", round: 1 };

    check("C4 the server's my-match is ours",
        session.isTournamentMatch("m-server") === true);
}

// ============================================================
section("D. a refused ready recovers from the SERVER");
// ============================================================

{
    for (const reason of [
        "NOT_YOUR_MATCH", "ELIMINATED", "NODE_ALREADY_RESOLVED"
    ]) {

        const client = makeClient();

        const entered = [];

        const session = new TournamentSession({
            tournamentClient: client, authClient: auth,
            onEnterMatch: (id) => entered.push(id)
        });

        session.follow(TID);

        session.handleMatchReady({
            tournamentId: TID, matchId: "m1",
            players: [ME, THEM]
        });

        const before = client.calls.filter(
            (c) => c[0] === "get").length;

        const result = session.handleMatchEntryRefused(
            "m1", reason);

        check(`D1 ${reason} is recognised as ours`,
            result !== false);

        check(`D2 ${reason} triggers a server refetch`,
            client.calls.filter((c) => c[0] === "get").length >
            before,
            "the client's picture is stale; the server decides");

        check(`D3 ${reason} clears the playing flag`,
            session.playing === false);

        check(`D4 ${reason} is recorded for display only`,
            session.lastRefusal &&
            session.lastRefusal.reason === reason &&
            session.lastRefusal.matchId === "m1");

        check(`D5 ${reason} does NOT invent a terminal state`,
            session.state !== TOURNAMENT_STATE.ELIMINATED ||
            reason === "ELIMINATED",
            "only the server's you.status may eliminate a player");

        check(`D6 ${reason} allows a legitimate retry`,
            session.isTournamentMatch("m1") === false ||
            session.myMatch !== null,
            "the entered record is cleared so a transient " +
            "refusal cannot lock the player out");
    }
}

{
    // Requirement 6: no tournament context -> safe fallback.
    const session = new TournamentSession({
        tournamentClient: makeClient(), authClient: auth
    });

    check("D7 with no tournament followed, nothing is handled",
        session.handleMatchEntryRefused("some-1v1-match", null)
            === false,
        "a 1v1 error must fall through to the shell");

    check("D8 and no fake tournament state was created",
        session.tournamentId === null &&
        session.tournament === null &&
        session.lastRefusal === null);

    session.follow(TID);

    check("D9 a followed tournament still rejects a foreign match",
        session.handleMatchEntryRefused("not-ours", "ELIMINATED")
            === false,
        "following a tournament does not claim every match");
}

// ============================================================
section("E. the player is told why, in words");
// ============================================================

{
    const view = new TournamentDetailView({
        tournamentClient: makeClient(),
        authClient: { user: { id: ME } },
        document: makeDocument()
    });

    await view.open(TID);

    check("E1 no notice by default",
        view.refusal === null &&
        !allText(view.element).includes("not yours"));

    view.setRefusalNotice("NOT_YOUR_MATCH");

    check("E2 NOT_YOUR_MATCH reads as plain English",
        allText(view.element).includes("not yours to play"),
        allText(view.element).slice(0, 120));

    view.setRefusalNotice("ELIMINATED");

    check("E3 ELIMINATED reads as plain English",
        allText(view.element).includes("out of this knockout"));

    view.setRefusalNotice("NODE_ALREADY_RESOLVED");

    check("E4 NODE_ALREADY_RESOLVED reads as plain English",
        allText(view.element).includes("already been decided"));

    view.setRefusalNotice("SOME_CODE_THE_CLIENT_NEVER_HEARD_OF");

    check("E5 an unknown code does not leak server jargon",
        !allText(view.element).includes("SOME_CODE") &&
        allText(view.element).includes("could not be started"),
        allText(view.element).slice(0, 160));

    view.setRefusalNotice(null);

    check("E6 the notice can be cleared",
        view.refusal === null &&
        !allText(view.element).includes("could not be started"));

    check("E7 the bracket is still drawn alongside the notice",
        (() => {
            view.setRefusalNotice("ELIMINATED");
            const text = allText(view.element);
            return text.includes("out of this knockout") &&
                text.includes("Cup");
        })(),
        "the player needs the reason AND the board");
}

{
    check("E8 a fresh entry attempt clears a stale notice",
        /onEnterMatch:[\s\S]{0,300}setRefusalNotice\(null\)/
            .test(main),
        "a stale refusal must not sit over a starting match");
}

// ============================================================
// G1 - A REFUSED SUBSCRIPTION MUST NOT BE SILENT
// ============================================================
//
// NetworkManager fires onTournamentSubscribed and, before this,
// nothing in main3d.js assigned it. A refusal went to the
// console. The player was left on a detail screen that had
// quietly stopped receiving events, unable to tell a stalled
// tournament from a finished one.
//
// The screen does not become WRONG - the bracket came from REST,
// which does not depend on the socket room - so the fix is to
// say "this is a snapshot now" and re-read. It is not to
// navigate away, and it is not to retry.

// ============================================================
section("F. the subscription is tracked, never assumed");
// ============================================================

{
    const session = new TournamentSession({
        tournamentClient: makeClient(), authClient: auth
    });

    check("F1 an unfollowed session is not subscribed",
        session.isSubscribed === false &&
        session.subscription === SUBSCRIPTION.IDLE);

    session.follow(TID);

    check("F2 following alone does not subscribe",
        session.isSubscribed === false,
        "follow() is local; the room is the server's to grant");

    session.markSubscribePending(TID);

    check("F3 asking is PENDING, not SUBSCRIBED",
        session.subscription === SUBSCRIPTION.PENDING &&
        session.isSubscribed === false,
        "this is the fake-success state the phase forbids");

    session.handleSubscribed({
        tournamentId: TID, subscribed: true
    });

    check("F4 only the server's yes sets SUBSCRIBED",
        session.subscription === SUBSCRIPTION.SUBSCRIBED &&
        session.isSubscribed === true);

    check("F5 a payload for another tournament is ignored",
        session.handleSubscribed({
            tournamentId: "other-id", subscribed: false,
            reason: "NOT_A_PARTICIPANT"
        }) === false &&
        session.isSubscribed === true,
        "someone else's refusal must not unsubscribe us");

    check("F6 a malformed payload is ignored",
        session.handleSubscribed({}) === false &&
        session.handleSubscribed(null) === false &&
        session.isSubscribed === true);
}

// ============================================================
section("G. a refusal degrades to a snapshot, safely");
// ============================================================

{
    for (const reason of [
        "UNAUTHENTICATED", "INVALID_TOURNAMENT_ID",
        "NOT_A_PARTICIPANT", "SUBSCRIPTION_FAILED"
    ]) {

        const client = makeClient();

        const session = new TournamentSession({
            tournamentClient: client, authClient: auth
        });

        session.follow(TID);
        session.markSubscribePending(TID);

        const before = client.calls.filter(
            (c) => c[0] === "get").length;

        const handled = session.handleSubscribed({
            tournamentId: TID, subscribed: false, reason
        });

        check(`G1 ${reason} is recognised`, handled === true);

        check(`G2 ${reason} does NOT fake a subscription`,
            session.isSubscribed === false &&
            session.subscription === SUBSCRIPTION.REFUSED,
            "the whole point of the phase");

        check(`G3 ${reason} refetches from the server`,
            client.calls.filter((c) => c[0] === "get").length >
            before,
            "live updates stopped, so the snapshot must be fresh");

        check(`G4 ${reason} keeps the tournament followed`,
            session.tournamentId === TID,
            "a refusal is not a reason to lose the tournament");

        check(`G5 ${reason} invents no bracket outcome`,
            session.state !== TOURNAMENT_STATE.ELIMINATED &&
            session.state !== TOURNAMENT_STATE.CHAMPION,
            "a transport failure is not a sporting result");

        check(`G6 ${reason} is recorded for display only`,
            session.subscriptionReason === reason);
    }
}

{
    // Requirement: repeated refusals must not storm.
    const client = makeClient();

    const session = new TournamentSession({
        tournamentClient: client, authClient: auth
    });

    session.follow(TID);

    for (let i = 0; i < 5; i += 1) {
        session.handleSubscribed({
            tournamentId: TID, subscribed: false,
            reason: "NOT_A_PARTICIPANT"
        });
    }

    check("G7 repeated refusals do not re-subscribe",
        session.subscription === SUBSCRIPTION.REFUSED);

    check("G8 the session never asks to subscribe itself",
        !/subscribeTournament|emit\(/.test(
            await read("../../../tournament/TournamentSession.js")),
        "no retry path can exist if it cannot reach the socket");
}

{
    // A reconnect is the ONLY thing that clears a refusal, and
    // only because the server named the tournament itself.
    const session = new TournamentSession({
        tournamentClient: makeClient(), authClient: auth
    });

    session.follow(TID);

    session.handleSubscribed({
        tournamentId: TID, subscribed: false,
        reason: "SUBSCRIPTION_FAILED"
    });

    check("G9 an empty resubscribe list changes nothing",
        session.handleResubscribed({ tournamentIds: [] }) ===
        false && session.isSubscribed === false);

    check("G10 a resubscribe naming another tournament is ignored",
        session.handleResubscribed({
            tournamentIds: ["someone-elses-id"]
        }) === false && session.isSubscribed === false);

    check("G11 a resubscribe naming OURS restores live updates",
        session.handleResubscribed({ tournamentIds: [TID] }) ===
        true && session.isSubscribed === true &&
        session.subscriptionReason === null,
        "the server rejoined the room and said so");

    // The reconnect payload really is a different shape.
    check("G12 the two payload shapes are handled separately",
        session.handleResubscribed({
            tournamentId: TID, subscribed: true
        }) === false,
        "tournament:resubscribed carries tournamentIds, not a flag");
}

{
    // Leaving the tournament must not leave a stale belief behind.
    const session = new TournamentSession({
        tournamentClient: makeClient(), authClient: auth
    });

    session.follow(TID);
    session.handleSubscribed({ tournamentId: TID, subscribed: true });
    session.unfollow();

    check("G13 unfollow resets the subscription",
        session.subscription === SUBSCRIPTION.IDLE &&
        session.subscriptionReason === null);

    session.follow(TID);
    session.handleSubscribed({
        tournamentId: TID, subscribed: false,
        reason: "NOT_A_PARTICIPANT"
    });
    session.follow("33333333-4444-4555-8666-777777777777");

    check("G14 following a NEW tournament resets the subscription",
        session.subscription === SUBSCRIPTION.IDLE &&
        session.subscriptionReason === null,
        "a refusal for one tournament must not stain the next");
}

// ============================================================
section("H. the player is told, in words, without jargon");
// ============================================================

{
    const view = new TournamentDetailView({
        tournamentClient: makeClient(),
        authClient: { user: { id: ME } },
        document: makeDocument()
    });

    await view.open(TID);

    check("H1 no notice by default",
        view.subscriptionNotice === null);

    for (const reason of [
        "UNAUTHENTICATED", "INVALID_TOURNAMENT_ID",
        "NOT_A_PARTICIPANT", "SUBSCRIPTION_FAILED"
    ]) {

        view.setSubscriptionNotice(reason);

        const text = allText(view.element);

        check(`H2 ${reason} does not leak the server code`,
            !text.includes(reason),
            text.slice(0, 160));

        check(`H3 ${reason} says something to the player`,
            typeof view.subscriptionNotice === "string" &&
            view.subscriptionNotice.length > 10 &&
            text.includes(view.subscriptionNotice));

        check(`H4 ${reason} still draws the bracket`,
            text.includes("Cup"),
            "a snapshot is still worth showing");
    }

    view.setSubscriptionNotice("SOME_INTERNAL_CODE_V2");

    check("H5 an unknown code falls back to safe wording",
        !allText(view.element).includes("SOME_INTERNAL_CODE") &&
        allText(view.element).includes(
            "Live updates are unavailable"),
        allText(view.element).slice(0, 200));

    view.setSubscriptionNotice(
        "<script>alert(1)</script> raw: ECONNREFUSED 127.0.0.1");

    check("H6 arbitrary server text is never echoed",
        !allText(view.element).includes("ECONNREFUSED") &&
        !allText(view.element).includes("<script>"),
        "the map is a whitelist, not a formatter");

    view.setSubscriptionNotice(null);

    check("H7 the notice can be cleared",
        view.subscriptionNotice === null &&
        !allText(view.element).includes(
            "Live updates are unavailable"));

    // G2 and G1 are different notices about different things and
    // must survive each other.
    view.setRefusalNotice("ELIMINATED");
    view.setSubscriptionNotice("SUBSCRIPTION_FAILED");

    check("H8 a match refusal and a live-update notice coexist",
        allText(view.element).includes("out of this knockout") &&
        allText(view.element).includes("Live updates are unavailable"),
        allText(view.element).slice(0, 260));

    view.setSubscriptionNotice(null);

    check("H9 clearing one does not clear the other",
        view.refusal !== null &&
        allText(view.element).includes("out of this knockout"),
        "G2's behaviour must survive G1");

    check("H10 repeated notices do not stack up",
        (() => {
            view.setRefusalNotice(null);
            for (let i = 0; i < 6; i += 1) {
                view.setSubscriptionNotice("SUBSCRIPTION_FAILED");
            }
            const text = allText(view.element);
            const first = text.indexOf("Live updates are unavailable");
            return first > -1 && text.indexOf(
                "Live updates are unavailable", first + 1) === -1;
        })(),
        "one status line, rewritten - not a growing list");
}

// ============================================================
section("I. main3d actually wires it up");
// ============================================================

{
    check("I1 the previously-dead callback is now assigned",
        /network\.onTournamentSubscribed = /.test(main),
        "this is the gap G1 exists to close");

    check("I2 it asks the session, not the payload",
        /tournamentSession\.handleSubscribed\(/.test(main));

    check("I3 the notice is driven by isSubscribed, not the wire",
        /tournamentSession\.isSubscribed[\s\S]{0,120}subscriptionReason/
            .test(main),
        "a null reason must still count as not subscribed");

    check("I4 nothing branches on the reason string",
        !/reason === "NOT_A_PARTICIPANT"|reason === "UNAUTHENTICATED"/
            .test(main),
        "the reason is for display; the recovery is identical");

    check("I5 a refusal does not navigate the player anywhere",
        !/onTournamentSubscribed[\s\S]{0,700}viewState\.show\(/
            .test(main),
        "the bracket is still valid; only the updates stopped");

    check("I6 a refusal does not retry the subscription",
        !/onTournamentSubscribed[\s\S]{0,700}subscribeTournament\(/
            .test(main),
        "retrying inside the refusal handler is a storm");

    check("I7 every subscribe marks PENDING first",
        (main.match(/markSubscribePending\(/g) || []).length ===
        (main.match(/network\.subscribeTournament\(/g) || []).length,
        "an unmatched subscribe is an unobserved subscribe");

    check("I8 resubscribe clears the notice and restores",
        /onTournamentResubscribed[\s\S]{0,320}handleResubscribed\([\s\S]{0,200}restore\(\)/
            .test(main));

    check("I9 no tournament logic was added to AppShell",
        !/tournament/i.test(shell),
        "still true after G1");

    check("I10 no socket authorization is done on the client",
        !/subscribed = true|subscribed: true/.test(main),
        "the client never asserts its own membership");
}

// ============================================================
// G3 - NOTHING SEATS A PLAYER AT A TABLE THEY DID NOT CHOOSE
// ============================================================
//
// tournament:matchReady used to run straight into
// readyPaidMatch. The bracket moving is not a decision to play:
// entry fees are escrowed at registration, so a player who was
// away from the keyboard when their semi-final came up would be
// seated at a real-money game they never saw and lose it by
// forfeit. The event now OFFERS; the player decides.

// ============================================================
section("J. the 1v1 auto-start is untouched");
// ============================================================

{
    check("J1 AppShell still readies a 1v1 automatically",
        /_sendReadyOnce\(matchId\)/.test(shell),
        "G3 changes tournaments only");

    check("J2 and still guards it with _readySentFor",
        /this\._readySentFor === matchId/.test(shell));

    check("J3 the 1v1 ready still reaches the network manager",
        /this\.networkManager\.readyPaidMatch\(matchId\)/
            .test(shell));

    check("J4 AppShell still knows nothing about tournaments",
        !/tournament/i.test(shell));
}

// ============================================================
section("K. a bracket event opens no table");
// ============================================================

{
    // ONE route from a bracket into a game. Before G3 there were
    // two - the button and the automatic entry - which is exactly
    // how they drift apart. P0-1 (15 Dec 2026) adds a SECOND
    // legitimate site: the challenge board's ENTER TABLE tap
    // (challengesBoard onEnterMatch), also player-action only.
    // The pin is exactly two, both onEnterMatch handlers.
    const readySites = (main.match(
        /network\.readyPaidMatch\(/g) || []).length;

    check("K1 main3d readies in exactly two player-tap places (tournament + challenge ENTER)",
        readySites === 2,
        `found ${readySites} call sites`);

    check("K2 that place is onEnterMatch",
        /onEnterMatch:[\s\S]{0,400}network\.readyPaidMatch\(matchId\)/
            .test(main));

    check("K3 the PLAY button does not ready directly",
        /onPlayMatch:[\s\S]{0,200}tournamentSession[\s\S]{0,40}\.enterMatch\(/
            .test(main),
        "it asks the session, which re-reads first");

    check("K4 the matchReady handler readies nothing",
        !/onTournamentMatchReady[\s\S]{0,300}readyPaidMatch/
            .test(main));

    check("K5 the started handler readies nothing",
        !/onTournamentStarted[\s\S]{0,300}readyPaidMatch/
            .test(main));

    // Window widened: the handler gained a foreign-tournament
    // guard between its head and the navigation. The property
    // asserted is unchanged.
    check("K6 an offer only moves the player to the screen",
        /onMatchOffered:[\s\S]{0,700}VIEW\.TOURNAMENT_DETAIL/
            .test(main));

    check("K7 and never over a match in progress",
        /onMatchOffered:[\s\S]{0,200}VIEW\.MATCH[\s\S]{0,40}return;/
            .test(main),
        "a live table must not be navigated away from");
}

// ============================================================
section("L. the session proves it end to end");
// ============================================================

{
    const client = makeClient();

    client.setMatch({ ok: true, match: { matchId: "m1", round: 1 } });

    const readied = [];
    const shown = [];

    const session = new TournamentSession({
        tournamentClient: client, authClient: auth,
        onEnterMatch: (id) => readied.push(id),
        onMatchOffered: (id) => shown.push(id)
    });

    session.follow(TID);

    // The event arrives.
    session.handleMatchReady({
        tournamentId: TID, matchId: "m1", players: [ME, THEM]
    });

    check("L1 matchReady does NOT call readyPaidMatch",
        readied.length === 0,
        "the whole point of G3");

    check("L2 it offers the match instead",
        shown.length === 1 && shown[0] === "m1");

    // Repeated events - a reconnect replay, or both semis
    // resolving together.
    for (let i = 0; i < 4; i += 1) {
        session.handleMatchReady({
            tournamentId: TID, matchId: "m1", players: [ME, THEM]
        });
    }

    check("L3 repeated events do not duplicate the offer",
        shown.length === 1, JSON.stringify(shown));

    check("L4 and still ready nothing",
        readied.length === 0);

    // The player decides.
    const played = await session.enterMatch("m1");

    check("L5 PLAY MATCH does call readyPaidMatch",
        played === true && readied.length === 1);

    check("L6 a double-click sends no second ready",
        (await session.enterMatch("m1")) === false &&
        readied.length === 1);
}

{
    // A view rendering the same offer repeatedly must not stack
    // buttons - the player must never see two PLAY controls.
    const view = new TournamentDetailView({
        tournamentClient: makeClient(),
        authClient: { user: { id: ME } },
        document: makeDocument()
    });

    await view.open(TID);

    view.myMatch = { matchId: "m1", round: 1 };
    view.you = { registered: true, seed: 1, status: "PLAYING" };

    for (let i = 0; i < 5; i += 1) {
        view._render();
    }

    const buttons = allText(view.element)
        .split("PLAY").length - 1;

    check("L7 repeated renders leave exactly one PLAY button",
        buttons === 1, `found ${buttons}`);
}

{
    // G2 must still route a refusal back to the tournament, and
    // G1 must be untouched by any of it.
    const client = makeClient();

    client.setMatch({ ok: true, match: { matchId: "m1", round: 1 } });

    const session = new TournamentSession({
        tournamentClient: client, authClient: auth,
        onEnterMatch: () => {}
    });

    session.follow(TID);
    session.handleSubscribed({ tournamentId: TID, subscribed: true });

    await session.enterMatch("m1");

    check("L8 G2 still claims a refusal for an entered match",
        session.handleMatchEntryRefused("m1", "ELIMINATED") !==
        false);

    check("L9 and G1's subscription is unaffected",
        session.isSubscribed === true,
        "a refused match is not a refused subscription");
}

// ============================================================
// G5 - THE BRACKET, WITHOUT LEAVING THE TABLE
// ============================================================
//
// A player in a bracket match could not see the bracket without
// abandoning a live real-money game. The board is now a layer
// over the running table. What follows is the wiring: that
// opening it changes no view, that it reads the ONE session, and
// that a finished tournament can no longer pull a player off a
// table mid-shot.

// ============================================================
section("M. the overlay is a layer, not a view");
// ============================================================

{
    check("M1 the overlay exists once, built at boot",
        (main.match(/new TournamentOverlay\(/g) || []).length === 1);

    check("M2 it is never registered with viewState",
        !/viewState\.register\([\s\S]{0,60}tournamentOverlay/
            .test(main),
        "registering it would hide VIEW.MATCH");

    check("M3 no new VIEW constant was invented",
        !/VIEW\.TOURNAMENT_OVERLAY|VIEW\.BRACKET/.test(main));

    check("M4 opening shows no view at all",
        !/onTournamentRequested = \(\) => \{[\s\S]{0,300}viewState\.show/
            .test(main),
        "VIEW.MATCH must remain current underneath");

    check("M5 it is mounted onto the gameplay container",
        /tournamentOverlay\.mount\(container\)/.test(main));

    check("M6 opening reads the existing session snapshot",
        /tournamentOverlay\.show\(\s*tournamentSession\.snapshot\(\)/
            .test(main),
        "no second tournament state source");

    check("M7 still exactly one TournamentSession on the page",
        (main.match(/new TournamentSession\(/g) || []).length === 1);

    check("M8 the overlay is given no tournament client",
        !/new TournamentOverlay\(\{[\s\S]{0,200}tournamentClient/
            .test(main),
        "it cannot fetch if it has nothing to fetch with");
}

// ============================================================
section("N. opening and closing touch no money and no match");
// ============================================================

{
    // Invariants C-G, executed rather than read. The overlay is
    // driven through a real session whose client records
    // everything, and whose callbacks record any ready.
    const client = makeClient();

    const readied = [];

    const session = new TournamentSession({
        tournamentClient: client, authClient: auth,
        onEnterMatch: (id) => readied.push(id)
    });

    session.follow(TID);
    session.handleSubscribed({ tournamentId: TID, subscribed: true });

    const overlay = new TournamentOverlay({
        authClient: { user: { id: ME } },
        document: makeDocument()
    });

    const callsBefore = client.calls.length;

    for (let i = 0; i < 4; i += 1) {
        overlay.show(session.snapshot());
        overlay.close();
    }

    check("N1 opening and closing readies nothing",
        readied.length === 0);

    check("N2 and makes no server call",
        client.calls.length === callsBefore,
        JSON.stringify(client.calls.slice(callsBefore)));

    check("N3 the subscription is untouched",
        session.isSubscribed === true &&
        session.subscriptionReason === null,
        "closing the board must never unsubscribe");

    check("N4 the followed tournament is untouched",
        session.tournamentId === TID);

    check("N5 the ready guard is untouched",
        session._readySentFor === null);

    check("N6 repeated cycles leave one overlay",
        (overlay.element.className.match(/--show/g) || []).length
        === 0 && overlay.isOpen() === false);

    check("N7 and bind no extra listeners",
        overlay.closeButton.listenerCount("click") === 1 &&
        overlay.element.listenerCount("click") === 1);
}

{
    // G1/G2/G3 must all survive the overlay existing.
    const client = makeClient();

    client.setMatch({ ok: true, match: { matchId: "m1", round: 1 } });

    const readied = [];

    const session = new TournamentSession({
        tournamentClient: client, authClient: auth,
        onEnterMatch: (id) => readied.push(id)
    });

    session.follow(TID);
    session.handleSubscribed({ tournamentId: TID, subscribed: true });

    const overlay = new TournamentOverlay({
        authClient: { user: { id: ME } },
        document: makeDocument()
    });

    overlay.show(session.snapshot());

    // G3: a matchReady arriving while the board is open.
    session.handleMatchReady({
        tournamentId: TID, matchId: "m1", players: [ME, THEM]
    });

    check("N8 matchReady while the board is open readies nothing",
        readied.length === 0,
        "G3 must hold with the overlay open");

    check("N9 and the board is still open",
        overlay.isOpen() === true);

    // The board redraws from the session, as main3d's onRefresh
    // would do.
    overlay.update(session.snapshot());

    check("N10 a live update keeps it open and current",
        overlay.isOpen() === true &&
        overlay.snapshot.tournamentId === TID);

    // G1 unaffected.
    check("N11 G1's subscription state is independent",
        session.isSubscribed === true);

    // G2 still routes a refusal.
    await session.enterMatch("m1");

    check("N12 an explicit entry still works with the board open",
        readied.length === 1);

    check("N13 and G2 still claims its refusal",
        session.handleMatchEntryRefused("m1", "ELIMINATED") !==
        false);

    check("N14 closing after all that still readies nothing",
        overlay.close() === true && readied.length === 1);
}

// ============================================================
// G6 - THE BRACKET MATCH RESULT IS WIRED
// ============================================================

// ============================================================
section("O. TOURNAMENT_ADVANCE shows the result card");
// ============================================================

{
    check("O1 the card is built once, at boot",
        (main.match(/new TournamentResultView\(/g) || []).length
        === 1);

    check("O2 it is shown on TOURNAMENT_ADVANCE",
        /TOURNAMENT_ADVANCE[\s\S]{0,900}tournamentResultView\.show\(/
            .test(main));

    check("O3 with the settled payload AND the session snapshot",
        /tournamentResultView\.show\(\s*payload,\s*tournamentSession\.snapshot\(\)/
            .test(main),
        "one state source - the session that already exists");

    check("O4 the session refetch still runs first",
        (() => {
            const at = main.indexOf(
                'payload.status === "TOURNAMENT_ADVANCE"');
            const block = main.slice(at, at + 1200);
            return block.indexOf("handleMatchEnded()") <
                block.indexOf("tournamentResultView.show(");
        })(),
        "myMatch must be cleared before anything renders");

    check("O5 the G5 overlay still closes first",
        (() => {
            const close = main.indexOf("tournamentOverlay.close()");
            const show = main.indexOf("tournamentResultView.show(");
            return close > -1 && show > -1 && close < show;
        })(),
        "the in-match board must not hang over the result");

    check("O6 the card is never registered as a view",
        !/viewState\.register\([\s\S]{0,60}tournamentResultView/
            .test(main));

    check("O7 no new VIEW constant was invented",
        !/VIEW\.TOURNAMENT_RESULT/.test(main));

    check("O8 nothing readies the next match from the card",
        !/tournamentResultView[\s\S]{0,200}(readyPaidMatch|enterMatch)/
            .test(main),
        "G3 stands: the bracket's PLAY button is the only way in");

    check("O9 the card is given no tournament client",
        !/new TournamentResultView\(\{[\s\S]{0,160}tournamentClient/
            .test(main));
}

// ============================================================
section("P. both event orderings reach one card");
// ============================================================

{
    check("P1 a refresh feeds the card the fresh standing",
        /onRefresh:[\s\S]{0,600}tournamentResultView\.applySnapshot\(/
            .test(main));

    check("P2 tournament:finished also feeds it",
        /onFinished:[\s\S]{0,700}tournamentResultView\.applySnapshot\(/
            .test(main));

    check("P3 the J3 guard still protects a live match",
        /onFinished:[\s\S]{0,1100}getCurrentView\(\) === VIEW\.MATCH[\s\S]{0,60}return;/
            .test(main),
        "G5's fix must survive G6");

    check("P4 applySnapshot runs BEFORE the J3 return",
        (() => {
            const f = main.slice(main.indexOf("onFinished:"));
            const apply = f.indexOf(
                "tournamentResultView.applySnapshot(");
            const guard = f.indexOf(
                "getCurrentView() === VIEW.MATCH");
            return apply > -1 && guard > -1 && apply < guard;
        })(),
        "a champion mid-match must still be recorded");
}

// ============================================================
section("Q. the 1v1 result flow is byte-for-byte intact");
// ============================================================

{
    // Step 214 re-baseline: same gate, loss-care branch after it.
    check("Q1 the 1v1 card is still gated by acceptsResult",
        /acceptsResult\(payload\)\) \{[\s\S]{0,400}matchResultView\.show\(payload\)/
            .test(main));

    check("Q2 and still shows VIEW.RESULT",
        /matchResultView\.show\(payload\)\) \{[\s\S]{0,120}VIEW\.RESULT/
            .test(main));

    // ---- CP313.3B: RE-ANCHORED, NOT RELAXED ----
    //
    // This used to locate the 1v1 path by the FIRST textual
    // occurrence of acceptsResult(payload). CP313.3B added a
    // second call to that same predicate in the handler's
    // entry guard, above the tournament branch, so the old
    // locator found the guard instead of the card and the
    // ordering read backwards.
    //
    // The invariant is unchanged and is stated the same way:
    // the tournament branch must return before the money card
    // is shown. It is now measured against the card call
    // itself, which is the thing the invariant is about.
    check("Q3 the tournament branch still returns before it",
        (() => {
            const advance = main.indexOf(
                'payload.status === "TOURNAMENT_ADVANCE"');
            const oneVone = main.indexOf(
                "matchResultView.show(payload)");
            return advance > -1 && oneVone > advance;
        })(),
        "a bracket match must never reach the money card");

    check("Q4 MatchResultView is still constructed",
        /new MatchResultView\(/.test(main));

    check("Q5 AppShell still knows nothing about tournaments",
        !/tournament/i.test(shell));
}

// ============================================================
section("R. placement survives, and is never invented");
// ============================================================

{
    const client = makeClient();

    const session = new TournamentSession({
        tournamentClient: client, authClient: auth
    });

    session.follow(TID);

    await session.handleFinished({
        tournamentId: TID,
        championId: ME,
        payouts: [
            { playerId: ME, amount: 6_222_400, placement: 1 },
            { playerId: THEM, amount: 1_777_600, placement: 2 }
        ]
    });

    check("R1 placement is preserved when the server sends it",
        session.payouts[0].placement === 1 &&
        session.payouts[1].placement === 2,
        JSON.stringify(session.payouts));

    check("R2 and the amounts are unchanged",
        session.payouts[0].amount === 6_222_400 &&
        session.payouts[1].amount === 1_777_600);
}

{
    // The replay branch: wallet_transactions has the money but
    // not the placing.
    const session = new TournamentSession({
        tournamentClient: makeClient(), authClient: auth
    });

    session.follow(TID);

    await session.handleFinished({
        tournamentId: TID,
        championId: ME,
        payouts: [{ playerId: ME, amount: 6_222_400 }]
    });

    check("R3 a replayed payout carries a null placement",
        session.payouts[0].placement === null,
        JSON.stringify(session.payouts));

    check("R4 and is NOT back-filled from array order",
        session.payouts[0].placement !== 1,
        "array order is not evidence of placing");

    check("R5 the money still survives the replay",
        session.payouts[0].amount === 6_222_400);
}

// ============================================================
section("S. PLAY NEXT MATCH reuses the one entry path");
// ============================================================

{
    check("S1 the result card is given a play handler",
        /onPlayNextMatch:/.test(main));

    check("S2 which routes into the EXISTING enterMatch",
        /onPlayNextMatch:[\s\S]{0,500}tournamentSession\.enterMatch\(matchId\)/
            .test(main),
        "the same call the bracket's PLAY button makes");

    check("S3 no second matchmaking route was created",
        !/onPlayNextMatch:[\s\S]{0,400}(joinMatchmaking|readyPaidMatch)/
            .test(main),
        "readying stays inside enterMatch, which re-reads first");

    // Both entry points, one implementation.
    const enterCalls = (main.match(
        /tournamentSession\s*\n?\s*\.?enterMatch\(/g) || []).length;

    check("S4 exactly two callers, one path",
        enterCalls === 2,
        `found ${enterCalls} - bracket PLAY and result-card PLAY`);

    check("S5 the client never picks the match id",
        !/enterMatch\(["'][a-z0-9-]+["']\)/i.test(main),
        "it forwards the server's my-match id");

    check("S6 nothing auto-enters on the result card",
        !/tournamentResultView[\s\S]{0,300}show\([\s\S]{0,120}enterMatch/
            .test(main));
}

// ============================================================
section("T. next-opponent data is derived, not invented");
// ============================================================

{
    const client = makeClient();

    // A 4-player bracket: my semi is won, the other is still
    // being played, so my final has an empty seat.
    const PENDING = {
        size: 4, rounds: 2, championId: null,
        matches: [
            { matchId: "s1", round: 1, playerA: ME, playerB: THEM,
                resolved: true, winnerId: ME },
            { matchId: "s2", round: 1, playerA: "u3", playerB: "u4",
                resolved: false, winnerId: null },
            { matchId: "f1", round: 2, playerA: ME, playerB: null,
                resolved: false, winnerId: null }
        ]
    };

    client.setDetail({
        ok: true,
        tournament: tournament(),
        players: [
            { userId: ME, username: "Me", seed: 1,
                status: "PLAYING" },
            { userId: "u3", username: "Third", seed: 2,
                status: "PLAYING" }
        ],
        bracket: PENDING,
        you: { registered: true, seed: 1, status: "PLAYING" }
    });

    const session = new TournamentSession({
        tournamentClient: client, authClient: auth
    });

    session.follow(TID);

    await session.refresh();

    const snap = session.snapshot();

    check("T1 the next round is read from the bracket",
        snap.nextRound === 2, String(snap.nextRound));

    check("T2 an undecided opponent stays null",
        snap.nextOpponentId === null &&
        snap.nextOpponentName === null,
        "the other half of the draw has not finished");

    // The other semi resolves.
    client.setDetail({
        ok: true,
        tournament: tournament(),
        players: [
            { userId: ME, username: "Me", seed: 1,
                status: "PLAYING" },
            { userId: "u3", username: "Third", seed: 2,
                status: "PLAYING" }
        ],
        bracket: {
            ...PENDING,
            matches: [
                PENDING.matches[0],
                { ...PENDING.matches[1], resolved: true,
                    winnerId: "u3" },
                { ...PENDING.matches[2], playerB: "u3" }
            ]
        },
        you: { registered: true, seed: 1, status: "PLAYING" }
    });

    await session.refresh();

    const after = session.snapshot();

    check("T3 the opponent appears once the SERVER writes it",
        after.nextOpponentId === "u3" &&
        after.nextOpponentName === "Third",
        JSON.stringify({
            id: after.nextOpponentId,
            name: after.nextOpponentName
        }));

    check("T4 a resolved match is never offered as next",
        after.nextRound === 2,
        "the won semi-final must not come back");
}

{
    // An eliminated player has no next node at all.
    const client = makeClient();

    client.setDetail({
        ok: true,
        tournament: tournament(),
        players: [{ userId: ME, username: "Me", seed: 1,
            status: "ELIMINATED" }],
        bracket: {
            size: 4, rounds: 2, championId: null,
            matches: [
                { matchId: "s1", round: 1, playerA: ME,
                    playerB: THEM, resolved: true, winnerId: THEM }
            ]
        },
        you: { registered: true, seed: 1, status: "ELIMINATED" }
    });

    const session = new TournamentSession({
        tournamentClient: client, authClient: auth
    });

    session.follow(TID);

    await session.refresh();

    const snap = session.snapshot();

    check("T5 a knocked-out player has no next match",
        session.nextNode() === null &&
        snap.nextRound === null &&
        snap.nextOpponentId === null);

    check("T6 and the server's status is what says so",
        session.state === TOURNAMENT_STATE.ELIMINATED);
}

{
    // The bracket is never used to manufacture readiness.
    const sessionSrc = executable(
        await read("../../../tournament/TournamentSession.js"));

    check("T7 nextNode is display-only, not a readiness check",
        !/nextNode\([\s\S]{0,400}myMatch\s*=/.test(sessionSrc),
        "myMatch comes from the server, never from the board");

    check("T8 the session still never calls currentMatchFor",
        !/currentMatchFor\(/.test(sessionSrc),
        "that helper is documented server-only");

    check("T9 no opponent is ever defaulted to a name",
        !/opponentId\s*\|\|\s*["']/.test(sessionSrc),
        "an empty seat renders as unknown, not as a placeholder");
}

// ============================================================
section("U. one confirmation, every entry point");
// ============================================================
//
// The list and the detail screen are both ways into a paid
// tournament. Before this the detail screen had none at all, and
// the tempting fix - its own register() call - would have meant
// two join paths where only one warned about the entry fee.

{
    check("U1 the detail screen asks for the shared dialog",
        /onJoin: \(tournament\) => \{[\s\S]{0,160}tournamentJoinDialog\.show\(tournament\)/
            .test(main));

    check("U2 the list asks for the same one",
        /onConfirmJoin: \(tournament\) => \{[\s\S]{0,160}tournamentJoinDialog\.show\(tournament\)/
            .test(main));

    check("U3 there is still exactly one dialog",
        (main.match(/new TournamentJoinDialog\(/g) || []).length
        === 1);

    // The single registration implementation.
    const detailSrc = await read("../TournamentDetailView.js");
    const dialogSrc = await read("../TournamentJoinDialog.js");
    const lobbySrc = await read("../TournamentLobbyView.js");

    check("U4 the detail screen registers nothing itself",
        !/tournamentClient\.register\(/.test(detailSrc));

    check("U5 the dialog owns a register call",
        /this\.tournamentClient\.register\(/.test(dialogSrc));

    // The lobby keeps its own register() as the fallback path the
    // dialog is layered over - that is one implementation with a
    // confirmation in front, not two.
    const registerSites =
        (detailSrc.match(/tournamentClient\.register\(/g) || [])
            .length +
        (dialogSrc.match(/tournamentClient\.register\(/g) || [])
            .length +
        (lobbySrc.match(/tournamentClient\.register\(/g) || [])
            .length;

    check("U6 no third registration implementation appeared",
        registerSites === 2,
        `found ${registerSites} - dialog + lobby fallback`);

    check("U7 no second registration endpoint exists",
        !/fetch\([\s\S]{0,60}register|\/register/.test(dialogSrc),
        "it goes through TournamentClient");
}

{
    check("U8 a join refreshes BOTH screens from the server",
        /onJoined:[\s\S]{0,600}tournamentLobbyView\.refresh\(\)[\s\S]{0,200}tournamentDetailView\.refresh\(\)/
            .test(main),
        "whichever screen the player joined from must update");

    check("U9 nothing is incremented locally on join",
        !/registeredPlayers\s*\+\s*1|registeredPlayers\s*\+\+/
            .test(main));

    check("U10 the join does not enter gameplay",
        !/onJoined:[\s\S]{0,500}(enterMatch|readyPaidMatch)/
            .test(main),
        "registering is not playing");

    check("U11 detail PLAY still routes through enterMatch",
        /onPlayMatch: \(matchId\) => tournamentSession\s*\n?\s*\.enterMatch\(matchId\)/
            .test(main));

    const enterCalls = (main.match(
        /tournamentSession\s*\n?\s*\.?enterMatch\(/g) || []).length;

    check("U12 still two callers, one entry implementation",
        enterCalls === 2,
        `found ${enterCalls} - detail PLAY and result-card PLAY`);
}

// ============================================================
section("V. applyChanged and stale-event isolation");
// ============================================================
//
// applyChanged() is the socket-driven update path, and it is NOT
// safe merely because refresh() is safe - it is a separate
// entrance. Audited here rather than assumed.

const TID_B2 = "77777777-2222-4333-8444-555555555555";

{
    const detailSrc = executable(
        await read("../TournamentDetailView.js"));

    check("V1 applyChanged refuses a foreign tournament",
        /applyChanged\(payload = \{\}\) \{[\s\S]{0,200}payload\.tournamentId !== this\.tournamentId[\s\S]{0,60}return false;/
            .test(detailSrc));

    check("V2 applyFinished refuses one too",
        /applyFinished\(payload = \{\}\) \{[\s\S]{0,220}payload\.tournamentId !== this\.tournamentId[\s\S]{0,60}return false;/
            .test(detailSrc));

    check("V3 applySession refuses one too",
        /applySession\(session\) \{[\s\S]{0,260}session\.tournamentId !== this\.tournamentId[\s\S]{0,60}return false;/
            .test(detailSrc));

    check("V4 applyChanged patches nothing from the payload",
        /applyChanged\(payload = \{\}\) \{[\s\S]{0,260}this\.refresh\(\);/
            .test(detailSrc) &&
        !/applyChanged\([\s\S]{0,260}this\.(bracket|players|you|myMatch) =/
            .test(detailSrc),
        "an event says something changed; the server says what to");
}

{
    // Executed: a stale tournament-A event arriving while B is
    // open must change nothing at all.
    const client = makeClient();

    client.setDetail({
        ok: true,
        tournament: tournament({ name: "Cup B" }),
        players: [{ userId: ME, username: "Me", seed: 1,
            status: "PLAYING" }],
        bracket: { size: 4, rounds: 2, matches: [] },
        you: { registered: true, seed: 1, status: "PLAYING" }
    });

    const view = new TournamentDetailView({
        tournamentClient: client,
        authClient: { user: { id: ME } },
        document: makeDocument()
    });

    await view.open(TID);

    const callsBefore = client.calls.length;

    const stale = {
        tournamentId: TID_B2,
        matchId: "a-match",
        players: [ME, THEM]
    };

    check("V5 a stale A event is refused by applyChanged",
        view.applyChanged(stale) === false);

    check("V6 and triggers NO refetch",
        client.calls.length === callsBefore,
        "a refused event must not even cost a GET");

    check("V7 a stale A finish is refused",
        view.applyFinished({
            tournamentId: TID_B2, championId: THEM,
            payouts: [{ playerId: THEM, amount: 9_000_000 }]
        }) === false);

    const text = allText(view.element);

    check("V8 no foreign champion appeared",
        !text.includes("CHAMPION") || text.includes("Cup B"),
        text.slice(0, 240));

    check("V9 no foreign prize appeared",
        !text.includes("9.0") && view.payouts.length === 0,
        JSON.stringify(view.payouts));

    check("V10 no foreign opponent appeared",
        !text.includes("vs "), text.slice(0, 240));

    check("V11 PLAY was not enabled by a stale event",
        view.playButton === null);

    check("V12 the displayed tournament is still B",
        view.tournamentId === TID &&
        text.includes("Cup B"));
}

{
    // Listener duplication is structurally impossible: the
    // callbacks are single-slot properties, not an emitter.
    const netSrc = executable(
        await read("../../../network/NetworkManager.js"));

    check("V13 tournament events are single-slot callbacks",
        /if \(this\.onTournamentMatchReady\) \{/.test(netSrc) &&
        !/addEventListener\("tournament/.test(netSrc),
        "assignment cannot accumulate handlers");

    const main = executable(await read("../../main3d.js"));

    for (const cb of [
        "onTournamentMatchReady", "onTournamentStarted",
        "onTournamentFinished", "onTournamentRegistrationChanged",
        "onTournamentSubscribed", "onTournamentResubscribed"
    ]) {

        const assigns = (main.match(
            new RegExp(`network\\.${cb}\\s*=`, "g")) || []).length;

        check(`V14 ${cb} is assigned exactly once`,
            assigns === 1, `found ${assigns}`);

    }

    check("V15 subscribing is a server-side room join",
        /network\.subscribeTournament\(/.test(main),
        "membership is granted by the server, not listened for");

    // main3d DOES bind two socket listeners - the terminal-return
    // pair in bindTerminalReturn() - but none of them are
    // tournament events, and they are bound once behind a guard.
    // That guard is the thing worth asserting.
    check("V15a main3d binds no tournament socket listeners",
        !/socket\.on\("tournament/.test(main),
        "tournament events arrive through NetworkManager's slots");

    const socketBinds = (main.match(/network\.socket\.on\(/g) || [])
        .length;

    // 2026-12-08: quick chat's relay and the two answers to a request
    // to watch a friend's match are bound beside them, inside the
    // same guard: five in all. Still no tournament event, still
    // bound once.
    // 2026-12-14 Step 28 (decision #4): match:liveMatch bound
    // beside them in the same guard: six in all.
    // 2026-12-15 §9: spectate:live (lobby strip list) and
    // spectate:watchers (the count) bound in the same guard:
    // eight in all. Still no tournament event, still once.
    // 2026-12-17 run43 re-baseline: Wave24-A binds
    // pool:chatText + pool:chatEligibility (friend/clubmate
    // match free text, server-gated) in the same guard: ten
    // in all. The exact event set is pinned so a new listener
    // cannot slip in under a bare count.
    // 2026-12-20 Step 213 re-baseline: the reconnect overlay
    // binds disconnect + connect (self drop/return),
    // pool:playerDisconnected (opponent notice) and one
    // loop bind over pool:shotResult/pool:turnChanged (proof
    // the opponent is back) - all inside the same
    // terminalBound guard, still no tournament event, still
    // bound once: fourteen binds, fifteen events. The loop
    // 2026-12-20 Step 214 follow-up: pool:playerReconnectDeadline
    // (exact grace deadline for the opponent card) bound in the
    // same guard: fifteen binds, sixteen events.
    // 2026-12-23 reconnect audit: pool:playerReconnected
    // (opponent back at the table; clears the OppAway card)
    // bound in the same guard: sixteen binds, seventeen events.
    // 2026-12-23 Step 349 re-baseline: pool:matchVoidedDetail
    // (the seated player's own void figures, private event;
    // fills the MATCH CANCELLED card rows, spectator-guarded)
    // bound in the same guard: seventeen binds, eighteen
    // events. Still no tournament event, still bound once.
    // Step422 connections: notification:new (challenge/
    // friend/club alerts, preference-gated) in the same
    // guard: eighteen binds, nineteen events.
    // 2027-01-01 re-baseline: pool:chatRejected (a refused chat
    // line, bound since Step460 but never listed here) and
    // pool:playerForfeited (who gave the match up: the winner's
    // table says so before the result page opens), both in the
    // same guard: twenty binds.
    // pair is pinned by its literal array below because the
    // extraction only sees literal event names.
    const boundEvents = [...main.matchAll(
        /network\.socket\.on\("([^"]+)"/g)]
        .map((m) => m[1]).sort();
    check("V15b the only listeners are the terminal-return pair and the table's own extras",
        socketBinds === 20 &&
        boundEvents.join(",") === [
            "connect", "disconnect", "match:liveMatch",
            "notification:new",
            "pool:chatEligibility", "pool:chatRejected",
            "pool:chatText",
            "pool:emote", "pool:gameOver", "pool:matchVoided",
            "pool:matchVoidedDetail",
            "pool:playerDisconnected", "pool:playerForfeited",
            "pool:playerReconnected",
            "pool:playerReconnectDeadline", "spectate:joined",
            "spectate:live", "spectate:refused",
            "spectate:watchers"
        ].sort().join(",") &&
        /for \(const event of \["pool:shotResult", "pool:turnChanged"\]\) \{\s*network\.socket\.on\(event,/.test(main) &&
        main.indexOf('network.socket.on("pool:emote"') > main.indexOf("function bindTerminalReturn()") &&
        main.indexOf('network.socket.on("pool:emote"') < main.indexOf("network.onPaidGameStarted = () => {"),
        `found ${socketBinds}`);

    check("V15c and they are bound exactly once",
        /if \(terminalBound \|\| !network\.socket\) \{\s*\n\s*return false;/
            .test(main) &&
        /terminalBound = true;/.test(main),
        "a duplicate LISTENER would double every future event");
}

{
    // Repeated open/close of the detail screen must not multiply
    // anything, and unsubscribe must name the tournament it left.
    const client = makeClient();

    const subs = [];
    const unsubs = [];

    const view = new TournamentDetailView({
        tournamentClient: client,
        authClient: { user: { id: ME } },
        document: makeDocument(),
        onSubscribe: (id) => subs.push(id),
        onUnsubscribe: (id) => unsubs.push(id)
    });

    await view.open(TID);
    view.leave();
    await view.open(TID);
    view.leave();

    check("V16 each open subscribes exactly once",
        subs.length === 2 && subs.every((s) => s === TID),
        JSON.stringify(subs));

    check("V17 each leave unsubscribes exactly once",
        unsubs.length === 2 && unsubs.every((s) => s === TID),
        JSON.stringify(unsubs));

    check("V18 leaving twice does not unsubscribe twice",
        (() => {
            const n = unsubs.length;
            view.leave();
            return unsubs.length === n;
        })(),
        "leave() is idempotent");

    // Switching tournaments must unsubscribe from the OLD one.
    await view.open(TID);
    await view.open(TID_B2);

    check("V19 switching leaves the previous tournament's room",
        unsubs.includes(TID),
        JSON.stringify(unsubs));

    check("V20 and subscribes to the new one",
        subs.includes(TID_B2));
}

// ============================================================
section("W. a new table retires the previous match's layers");
// ============================================================
//
// startNetworkMatch() is the one authoritative "a table has
// opened" moment. Neither layer closed itself there, and both are
// absolutely positioned over the scene - so a result card left
// open sat on top of the live 3D table showing the PREVIOUS
// match's verdict.

{
    check("W1 the result card is closed when a table opens",
        /function startNetworkMatch\(\)[\s\S]{0,3000}tournamentResultView\.close\(\)/
            .test(main));

    check("W2 the in-match bracket overlay too",
        /function startNetworkMatch\(\)[\s\S]{0,3000}tournamentOverlay\.close\(\)/
            .test(main));

    check("W3 both close BEFORE the table is shown",
        (() => {
            const fn = main.slice(
                main.indexOf("function startNetworkMatch()"));
            const close = fn.indexOf("tournamentResultView.close()");
            const show = fn.indexOf("shell.onMatchStarted()");
            return close > -1 && show > -1 && close < show;
        })(),
        "a stale card must never flash over a live table");

    check("W4 closing readies nothing",
        !/startNetworkMatch\(\)[\s\S]{0,3000}close\(\)[\s\S]{0,200}(enterMatch|readyPaidMatch)/
            .test(main));

    check("W5 PLAY NEXT MATCH still closes on its own way out",
        /this\.close\(\);[\s\S]{0,200}this\.onPlayNextMatch\(matchId\)/
            .test(await read("../TournamentResultView.js")),
        "belt and braces - neither route leaves a card up");
}

// ============================================================
section("X. a foreign tournament cannot hijack the screen");
// ============================================================
//
// A player entered in two tournaments receives events from both.
// onMatchOffered ignored its tournamentId argument and navigated
// unconditionally, so a match becoming ready in tournament A
// showed the TOURNAMENT_DETAIL screen - which was displaying B.
// The player was moved to a screen that had nothing to do with
// the event, and that did not offer the match causing it.

{
    check("X1 the offer handler now receives the tournament id",
        /onMatchOffered: \(matchId, tournamentId\) =>/.test(main),
        "the id was always passed - it was being discarded");

    check("X2 a foreign tournament does not navigate",
        /tournamentId !== tournamentSession\.tournamentId[\s\S]{0,60}return;/
            .test(main));

    check("X3 the guard runs BEFORE the navigation",
        (() => {
            const at = main.indexOf("onMatchOffered:");
            const block = main.slice(at, at + 900);
            return block.indexOf("!== tournamentSession.tournamentId")
                < block.indexOf("viewState.show(VIEW.TOURNAMENT_DETAIL)");
        })());

    check("X4 a live match is still never navigated away from",
        /onMatchOffered:[\s\S]{0,300}VIEW\.MATCH[\s\S]{0,40}return;/
            .test(main),
        "the G5 guard must survive this");

    check("X5 the id is the SERVER's, from the payload",
        /this\.onMatchOffered\(matchId, payload\.tournamentId\)/
            .test(await read("../../../tournament/TournamentSession.js")),
        "never invented client-side");
}

{
    // Executed: the session still RECORDS a foreign offer, so
    // nothing is lost - it simply does not hijack the screen.
    const client = makeClient();

    const offers = [];

    const session = new TournamentSession({
        tournamentClient: client, authClient: auth,
        onMatchOffered: (id, tid) => offers.push([id, tid])
    });

    session.follow(TID);

    const FOREIGN = "88888888-2222-4333-8444-555555555555";

    session.handleMatchReady({
        tournamentId: FOREIGN,
        matchId: "foreign-match",
        players: [ME, THEM]
    });

    check("X6 a foreign offer is still delivered to the caller",
        offers.length === 1 && offers[0][1] === FOREIGN,
        JSON.stringify(offers));

    check("X7 tagged with the tournament that produced it",
        offers[0][0] === "foreign-match");

    check("X8 and it did NOT repaint the followed tournament",
        session.tournamentId === TID,
        "following B must survive an A event");

    // The followed tournament's own offer still works.
    session.handleMatchReady({
        tournamentId: TID, matchId: "mine", players: [ME, THEM]
    });

    check("X9 the followed tournament's offer still fires",
        offers.length === 2 && offers[1][1] === TID,
        JSON.stringify(offers));
}

console.log(`\n  ${passed} passed, ${failed} failed\n`);

process.exitCode = failed === 0 ? 0 : 1;
