// ============================================================
// CLIENT SHOT DEDUP TEST - CP41
// ============================================================
//
// The client's half of shot identity.
//
// ---- WHAT IT GUARDS ----
//
// claimShot() is checked first in _startNetworkShot(), before
// anything is touched: a duplicated pool:shotAccepted must not
// strike the cue ball twice. It remembers every shot id it has
// started in _startedShots.
//
// ---- WHAT WAS WRONG (CP39 finding F3, client half) ----
//
// _startedShots had no removal or clearing path at all - not
// resetGame(), not _endPaidMatch(), not disconnect(). It grew for
// the lifetime of the page, across every match played, in a
// dimension where it has no purpose: shot ids are only ever
// compared inside the match that issued them, and the server's own
// seenShotIds lives on the PoolMatchState and dies with it.
//
// ---- WHY disconnect() IS THE RIGHT HOOK ----
//
// Section C is the whole argument. The adapter binds
// socket.on("connect") but NOT socket.on("disconnect"), so a
// dropped connection never reaches disconnect() - it reconnects
// and calls requestSync(). The only production caller is
// GameplayScene._endPaidMatch(), which means disconnect() is a
// MATCH BOUNDARY, not a network event, and clearing there cannot
// weaken same-match replay protection.
//
// Run: node src/game3d/network/tests/ClientShotDedupTest.js

import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

import PoolNetworkAdapter from "../PoolNetworkAdapter.js";

const REPO_ROOT = path.resolve(
    path.dirname(fileURLToPath(import.meta.url)),
    "..", "..", "..", ".."
);

let passed = 0;
let failed = 0;

const real = {
    log: console.log, warn: console.warn, error: console.error
};

function check(name, cond, detail = "") {
    if (cond) {
        passed += 1;
        real.log(`  PASS  ${name}`);
    } else {
        failed += 1;
        real.log(`  FAIL  ${name}${detail ? "  " + detail : ""}`);
    }
}

function section(t) {
    real.log(`\n  -- ${t} --`);
}

/** Enough socket for the adapter to construct and emit. */
function fakeSocket() {
    return {
        connected: true,
        sent: [],
        handlers: {},
        on(event, fn) { this.handlers[event] = fn; },
        emit(event, payload) { this.sent.push({ event, payload }); }
    };
}

function makeAdapter(matchId = "match-1") {

    const socket = fakeSocket();

    const adapter = new PoolNetworkAdapter({ socket });

    adapter.matchId = matchId;
    adapter.localPlayerId = "player-A";
    adapter.currentPlayerId = "player-A";

    return adapter;

}

async function run() {

    real.log("\nCLIENT SHOT DEDUP (CP41)\n");

    // ========================================================
    section("A. claimShot still behaves exactly as before");
    // ========================================================
    {
        const net = makeAdapter();

        check("A0 a fresh adapter has an empty dedup set",
            net._startedShots.size === 0);

        check("A1 the first claim of an id succeeds",
            net.claimShot("shot-1") === true);

        check("A2 and the id is remembered",
            net._startedShots.has("shot-1") &&
            net._startedShots.size === 1);

        check("A3 the SAME id is refused - no second strike",
            net.claimShot("shot-1") === false);

        check("A4 a different id is still accepted",
            net.claimShot("shot-2") === true &&
            net._startedShots.size === 2);

        check("A5 repeated refusals do not grow the set",
            net.claimShot("shot-1") === false &&
            net.claimShot("shot-1") === false &&
            net._startedShots.size === 2);
    }

    // ========================================================
    section("B. duplicates stay refused for a LIVE match");
    // ========================================================
    //
    // The protection that must not be weakened. Nothing short of
    // leaving the match may forget an id.
    {
        const net = makeAdapter();

        net.claimShot("live-1");

        // Everything that happens during a match, none of which is
        // a match boundary.
        net.requestSync();

        if (net.socket.handlers.connect) {
            net.socket.handlers.connect();
        }

        check("B1 a reconnect does not forget started shots",
            net._startedShots.has("live-1"),
            "socket.on('connect') must not clear the set");

        check("B2 so a duplicate is still refused after reconnect",
            net.claimShot("live-1") === false);

        check("B3 and the match is still joined",
            net.matchId === "match-1");
    }

    // ========================================================
    section("C. disconnect IS the match boundary");
    // ========================================================
    {
        // Comments stripped first, the way every source-level
        // assertion in this suite family does it: the claim is
        // about what the adapter BINDS, and the prose in
        // disconnect() that explains the rule names the very
        // pattern being searched for.
        const strip = (src) => src
            .split("\n")
            .filter((l) => {
                const t = l.trim();
                return !(t.startsWith("//") || t.startsWith("*") ||
                    t.startsWith("/*"));
            })
            .join("\n");

        const source = strip(await readFile(
            path.join(REPO_ROOT, "src", "game3d", "network",
                "PoolNetworkAdapter.js"), "utf8"));

        check(
            "C1 the adapter binds socket 'connect' but NOT " +
            "'disconnect' - a dropped connection cannot reach it",
            /socket\.on\("connect"/.test(source) &&
            !/socket\.on\("disconnect"/.test(source));

        const scene = await readFile(
            path.join(REPO_ROOT, "src", "game3d", "gameplay",
                "GameplayScene.js"), "utf8");

        // ---- CP313.4C: RE-ANCHORED, NOT RELAXED ----
        //
        // This used to be a proximity match: `_endPaidMatch() {`
        // followed by `this.net.disconnect()` within 400
        // characters, against the UNSTRIPPED source. CP313.4C
        // added an explanatory comment at the top of that
        // function and pushed the call past the window, so the
        // locator failed while the invariant it names was
        // completely intact.
        //
        // The invariant is now measured directly, and more
        // strictly than before: there is exactly ONE
        // this.net.disconnect() in GameplayScene, and its index
        // lies inside _endPaidMatch's body. Comment length
        // cannot affect either.
        const sceneCode = strip(scene);

        const disconnects =
            sceneCode.match(/this\.net\.disconnect\(\)/g) || [];

        const bodyStart = sceneCode.indexOf("_endPaidMatch() {");

        const bodyEnd = sceneCode.indexOf(
            "debugNetworkGame()", bodyStart);

        const callAt =
            sceneCode.indexOf("this.net.disconnect()");

        check(
            "C2 and its only production caller is _endPaidMatch()",
            disconnects.length === 1 &&
            bodyStart > -1 && bodyEnd > bodyStart &&
            callAt > bodyStart && callAt < bodyEnd,
            `calls=${disconnects.length} body=[${bodyStart},` +
            `${bodyEnd}] call=${callAt}`);
    }

    {
        const net = makeAdapter();

        net.claimShot("old-1");
        net.claimShot("old-2");

        check("C3 two ids are held before the boundary",
            net._startedShots.size === 2);

        net.disconnect();

        check("C4 disconnect clears the dedup set",
            net._startedShots.size === 0,
            `size=${net._startedShots.size}`);

        check("C5 and still does what it always did",
            net.matchId === null && net._bound === false);
    }

    // ========================================================
    section("D. a new match starts clean");
    // ========================================================
    {
        const net = makeAdapter("match-1");

        net.claimShot("m1-shot");

        check("D0 match one remembered its shot",
            net._startedShots.has("m1-shot"));

        // The production sequence: _endPaidMatch() disconnects,
        // then initializeNetwork() sets the next match.
        net.disconnect();
        net.matchId = "match-2";

        check("D1 the new match begins with an empty set",
            net._startedShots.size === 0);

        check(
            "D2 so an id from the previous match no longer blocks " +
            "this one - ids are match-scoped on the server too",
            net.claimShot("m1-shot") === true);

        check("D3 and it is remembered under the new match",
            net._startedShots.size === 1);
    }

    {
        // Bounded across many matches, which is the point of F3.
        const net = makeAdapter();

        for (let match = 0; match < 50; match += 1) {

            for (let shot = 0; shot < 20; shot += 1) {
                net.claimShot(`m${match}-s${shot}`);
            }

            net.disconnect();
            net.matchId = `match-${match + 1}`;

        }

        check(
            "D4 fifty matches of twenty shots leave the set empty " +
            "- growth is bounded by the match, not the session",
            net._startedShots.size === 0,
            `size=${net._startedShots.size}`);
    }

    // ========================================================
    section("E. the falsy-id short circuit");
    // ========================================================
    //
    // claimShot returns true for a falsy id, which is why the
    // SERVER now refuses those outright (CP41 part A). Pinned here
    // so the two halves stay describable together: the client is
    // permissive by design, and the server is what makes identity
    // mandatory.
    {
        const net = makeAdapter();

        check("E1 a falsy id is claimed without being remembered",
            net.claimShot(null) === true &&
            net.claimShot(undefined) === true &&
            net.claimShot("") === true &&
            net._startedShots.size === 0);

        check(
            "E2 which is exactly why the server refuses them - " +
            "see INVALID_SHOT_ID in ShotIdentityTest",
            net._startedShots.size === 0);
    }

    // ========================================================
    section("F. sendShot still always names its shot");
    // ========================================================
    {
        const net = makeAdapter();

        const id = net.sendShot({
            direction: { x: 0, z: -1 },
            power: 0.5
        });

        check("F1 sendShot returns a generated id",
            typeof id === "string" && id.length > 0);

        const sent = net.socket.sent.find(
            (m) => m.event === "pool:shot");

        check("F2 and puts it on the wire",
            sent && sent.payload.clientShotId === id);

        check("F3 the id is within the server's bound",
            id.length <= 100, `length=${id.length}`);

        check("F4 and pendingShot holds the same id",
            net.pendingShot.clientShotId === id);

        const second = makeAdapter().sendShot({
            direction: { x: 0, z: -1 }, power: 0.5
        });

        check("F5 each shot gets a distinct id",
            second !== id);
    }

    // ========================================================
    section("G. the mirrored shot sequence (CP216)");
    // ========================================================
    //
    // The client echoes back the authoritative shot sequence the
    // SERVER last stated, so the server can refuse a shot composed
    // against a board it has already moved past.
    //
    // The whole safety of reading a client value there rests on
    // this never being a number the client made up. So: mirrored,
    // never incremented, never guessed, and dropped at the match
    // boundary.
    {
        const net = makeAdapter();

        // The socket handlers only exist once connect() has bound
        // them; makeAdapter deliberately does not, so section G
        // binds for itself and drives the REAL handlers.
        net.connect();

        check("G1 a fresh adapter asserts nothing",
            net.serverShotSequence === null,
            "before the server has spoken there is nothing to echo");

        const first = net.sendShot({
            direction: { x: 0, z: -1 }, power: 0.5
        });

        const firstPayload = net.socket.sent
            .filter((m) => m.event === "pool:shot").pop().payload;

        check("G2 so the first shot carries NO assertion",
            first !== null &&
            !("clientShotSequence" in firstPayload),
            Object.keys(firstPayload).join(","));

        // The server states a sequence, on its own field.
        net.socket.handlers["pool:shotResult"]({ serverShotId: 7 });

        check("G3 the adapter mirrors what the SERVER said",
            net.serverShotSequence === 7);

        net.shotInProgress = false;
        net.pendingShot = null;

        net.sendShot({ direction: { x: 0, z: -1 }, power: 0.5 });

        const second = net.socket.sent
            .filter((m) => m.event === "pool:shot").pop().payload;

        check("G4 and the next shot echoes exactly that number",
            second.clientShotSequence === 7,
            String(second.clientShotSequence));

        check("G5 it was never incremented locally",
            net.serverShotSequence === 7,
            "sending a shot does not advance the client's copy");

        // A result without the field must leave the mirror alone
        // rather than setting it to undefined - a number the
        // server has never held.
        net.socket.handlers["pool:shotResult"]({});

        check("G6 a result missing the field changes nothing",
            net.serverShotSequence === 7);

        check("G7 nor does a non-integer",
            (() => {
                for (const v of [1.5, "8", null, true, {}]) {
                    net.socket.handlers["pool:shotResult"]({
                        serverShotId: v
                    });
                }
                return net.serverShotSequence === 7;
            })(),
            "only an integer from the server moves it");

        // Reconnect: the snapshot is the authority for a client
        // that missed results while away.
        net.socket.handlers["pool:syncState"]({
            currentPlayerId: "player-A",
            gameState: "PLAYING",
            shotSequence: 12
        });

        check("G8 a sync snapshot resyncs the mirror",
            net.serverShotSequence === 12,
            "the reconnect path, where the local count is wrong");

        check("G9 the match boundary drops it",
            (() => {
                net.disconnect();
                return net.serverShotSequence === null;
            })(),
            "match two must not assert match one's number");
    }

    real.log(`\n  ${passed} passed, ${failed} failed\n`);

    process.exit(failed === 0 ? 0 : 1);

}

run().catch((e) => {
    console.log = real.log;
    console.warn = real.warn;
    console.error = real.error;
    console.error(e);
    process.exit(1);
});
