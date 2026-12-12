// ============================================================
// PENDING-SHOT CORRELATION AND SUBSCRIPTION LIFECYCLE
// ============================================================
//
// CP530A measured two defects in PoolNetworkAdapter and this suite
// recorded them as they were. CP530B fixed both, so the assertions
// are FLIPPED rather than deleted - the experiment still runs, and
// its expected verdict is now the correct behaviour. Nothing here
// is weakened: every claim the old version made about the protocol
// is still asserted, and the two that described the bugs now
// describe their absence.
//
// ---- DEFECT 1: SUBSCRIPTION LEAK (Part A) ----
//
// disconnect() set _bound = false and never called socket.off, so
// connect() subscribed again. One server event then reached the
// single handler slot twice, three times after the next match, and
// so on. Reachable because GameplayScene:444 reuses the adapter
// across matches and :2054 calls disconnect() at the end of one.
//
// ---- DEFECT 2: UNCORRELATED RELEASE (Part B) ----
//
// SHOT_RESULT and SHOT_REJECTED cleared pendingShot
// unconditionally, so a redelivered answer to an older shot
// released a newer one that was still in flight.
//
// ---- A CORRECTION TO THIS SUITE'S OWN FIXTURE ----
//
// The first version delivered `{ shotId: "server-A" }` and called
// it a result. That was wrong, and it is the very mistake the fix
// forbids: `shotId` on a result is NOT a server-side identifier,
// it is the client's own clientShotId echoed back.
//
//   PoolMatchState:721   currentShotId = shot.clientShotId
//   PoolMatchState:740   return { shotId: this.currentShotId, … }
//   PoolMatchState:900   authoritative = { shotId: this.currentShotId, … }
//   server.js:2873       emit("pool:shotResult", { matchId, ...result })
//
// Rejections echo the same value under a different key,
// `clientShotId` (server.js:2598, 2660, 2826, 2849). `serverShotId`
// is a monotonic sequence in a DIFFERENT namespace and is never
// compared against either.
//
// So the fixtures below use the id sendShot() actually returned.

import PoolNetworkAdapter from "../PoolNetworkAdapter.js";

import { WaitingFeedbackTracker } from "../../ui/waitingFeedback.js";

let passed = 0;
let failed = 0;

function check(name, cond, detail = "") {
    if (cond) {
        passed += 1;
        console.log(`  PASS  ${name}`);
        return;
    }
    failed += 1;
    console.log(`  FAIL  ${name}${detail ? `  ${detail}` : ""}`);
}

function section(t) {
    console.log(`\n  -- ${t} --`);
}

/**
 * A socket that COUNTS subscriptions per event and supports off(),
 * which is what socket.io gives the adapter in production.
 */
function fakeSocket() {
    return {
        connected: true,
        sent: [],
        counts: {},
        handlers: {},
        on(event, fn) {
            this.counts[event] = (this.counts[event] || 0) + 1;
            (this.handlers[event] ||= []).push(fn);
        },
        off(event, fn) {
            const list = this.handlers[event] || [];
            const i = list.indexOf(fn);
            if (i >= 0) {
                list.splice(i, 1);
                this.counts[event] -= 1;
            }
        },
        emit(event, payload) { this.sent.push({ event, payload }); }
    };
}

function makeAdapter(matchId = "match-1") {

    const socket = fakeSocket();
    const adapter = new PoolNetworkAdapter({ socket });

    adapter.matchId = matchId;
    adapter.localPlayerId = "player-A";
    adapter.currentPlayerId = "player-A";

    adapter.connect();

    return { adapter, socket };

}

/** Delivers one server event through every bound listener. */
function deliver(socket, event, payload) {

    for (const fn of socket.handlers[event] || []) {
        fn(payload);
    }

}

const SHOT = { direction: { x: 1, z: 0 }, power: 0.5 };

console.log("\nPENDING-SHOT CORRELATION + SUBSCRIPTION LIFECYCLE (CP530B)\n");


// ============================================================
section("A. subscription lifecycle (Part A)");
// ============================================================

{
    const { adapter: net, socket } = makeAdapter();

    check("A1 the first connect() installs exactly ONE subscription "
        + "per event",
        socket.counts["pool:shotResult"] === 1 &&
        socket.counts["pool:playerDisconnected"] === 1 &&
        socket.counts["pool:shotRejected"] === 1 &&
        socket.counts.connect === 1);

    check("A2 a repeat connect() while bound is still a no-op",
        (() => {
            net.connect();
            return socket.counts["pool:shotResult"] === 1;
        })());

    net.disconnect();

    check("A3 THE FIX: disconnect() UNSUBSCRIBES - the listeners do "
        + "not survive the match boundary any more",
        socket.counts["pool:shotResult"] === 0 &&
        socket.counts["pool:playerDisconnected"] === 0 &&
        socket.counts.connect === 0,
        JSON.stringify(socket.counts));

    net.matchId = "match-2";
    net.connect();

    check("A4 THE FIX: connect() after disconnect() does NOT "
        + "duplicate - still one subscription per event",
        socket.counts["pool:shotResult"] === 1 &&
        socket.counts["pool:playerDisconnected"] === 1,
        JSON.stringify(socket.counts));

    let calls = 0;

    net.onPlayerDisconnected(() => { calls += 1; });

    deliver(socket, "pool:playerDisconnected",
        { matchId: "match-2", playerId: "p" });

    check("A5 one server event invokes the handler EXACTLY ONCE "
        + "after a full disconnect/connect cycle",
        calls === 1, `${calls} call(s)`);
}

{
    const { adapter: net, socket } = makeAdapter();

    for (let i = 0; i < 5; i += 1) {
        net.disconnect();
        net.matchId = `match-${i}`;
        net.connect();
    }

    let calls = 0;

    net.onPlayerDisconnected(() => { calls += 1; });

    deliver(socket, "pool:playerDisconnected",
        { matchId: "m", playerId: "p" });

    check("A6 FIVE cycles still leave one subscription and one "
        + "invocation - the leak does not accumulate",
        socket.counts["pool:playerDisconnected"] === 1 &&
        calls === 1,
        `count=${socket.counts["pool:playerDisconnected"]} calls=${calls}`);
}

{
    const { adapter: net, socket } = makeAdapter();

    let first = 0;
    let second = 0;

    net.onPlayerDisconnected(() => { first += 1; });
    net.onPlayerDisconnected(() => { second += 1; });

    deliver(socket, "pool:playerDisconnected", { playerId: "p" });

    check("A7 HANDLER REPLACEMENT: registering twice replaces the "
        + "slot - the first callback is not also invoked",
        first === 0 && second === 1,
        `first=${first} second=${second}`);

    net.disconnect();

    second = 0;

    deliver(socket, "pool:playerDisconnected", { playerId: "p" });

    check("A8 FINAL TEARDOWN: after disconnect() no listener remains, "
        + "so a late server event reaches nothing",
        second === 0 && socket.counts["pool:playerDisconnected"] === 0);

    check("A9 and the handler SLOT survives teardown on purpose - "
        + "GameplayScene registers before joinMatch(), so clearing "
        + "it here would drop a live callback",
        typeof net.handlers.onPlayerDisconnected === "function");
}

{
    const socket = fakeSocket();
    const net = new PoolNetworkAdapter({ socket });

    check("A10 disconnect() on an adapter that never connected is "
        + "safe - no throw, nothing to remove",
        (() => {
            net.disconnect();
            return Array.isArray(net._subscriptions) &&
                net._subscriptions.length === 0;
        })());
}

{
    // An EventEmitter-shaped socket with no off(), to prove the
    // removeListener fallback is real and not decorative.
    const removed = [];
    const socket = {
        connected: true, handlers: {},
        on(e, fn) { (this.handlers[e] ||= []).push(fn); },
        removeListener(e, fn) { removed.push(e); },
        emit() {}
    };

    const net = new PoolNetworkAdapter({ socket });

    net.connect();
    net.disconnect();

    check("A11 a socket exposing removeListener instead of off is "
        + "still torn down",
        removed.includes("pool:shotResult") &&
        removed.includes("connect"),
        removed.join(","));
}


// ============================================================
section("B. pending-shot correlation (Part B)");
// ============================================================

{
    const { adapter: net, socket } = makeAdapter();

    const a = net.sendShot(SHOT);

    check("B1 a shot is pending under the id sendShot returned",
        typeof a === "string" && net.pendingShot.clientShotId === a);

    deliver(socket, "pool:shotResult", { shotId: a, serverShotId: 1 });

    check("B2 A MATCHING RESULT clears its own pending request",
        net.pendingShot === null && net.canShoot() === true);

    const b = net.sendShot(SHOT);

    check("B3 shot B is now the shot in flight",
        net.pendingShot.clientShotId === b && b !== a);

    deliver(socket, "pool:shotResult", { shotId: a, serverShotId: 1 });

    check("B4 THE FIX: a STALE result for shot A does NOT clear "
        + "pending shot B",
        net.pendingShot !== null &&
        net.pendingShot.clientShotId === b,
        JSON.stringify(net.pendingShot && net.pendingShot.clientShotId));

    check("B5 and canShoot() stays false, so no second shot can go "
        + "out while B is unanswered",
        net.canShoot() === false);

    check("B6 the mismatch is counted rather than silent",
        net.unmatchedShotResponses === 1,
        String(net.unmatchedShotResponses));

    deliver(socket, "pool:shotResult", { shotId: b, serverShotId: 2 });

    check("B7 B's own result still releases it - refusing the stale "
        + "one does not wedge the state",
        net.pendingShot === null);
}

{
    const { adapter: net, socket } = makeAdapter();

    const a = net.sendShot(SHOT);

    deliver(socket, "pool:shotRejected",
        { clientShotId: a, reason: "NOT_YOUR_TURN" });

    check("B8 A MATCHING REJECTION clears its own pending request",
        net.pendingShot === null);

    const b = net.sendShot(SHOT);

    deliver(socket, "pool:shotRejected",
        { clientShotId: a, reason: "NOT_YOUR_TURN" });

    check("B9 THE FIX: a STALE rejection for shot A does NOT clear "
        + "pending shot B",
        net.pendingShot !== null &&
        net.pendingShot.clientShotId === b);
}

{
    const { adapter: net, socket } = makeAdapter();

    const a = net.sendShot(SHOT);

    deliver(socket, "pool:shotRejected", { reason: "NOT_A_PLAYER" });

    check("B10 MISSING ID: an id-less rejection releases nothing - "
        + "server.js:3235/:3280/:3424 refuse a syncState or rematch, "
        + "not a shot",
        net.pendingShot !== null &&
        net.pendingShot.clientShotId === a);

    deliver(socket, "pool:shotResult", {});

    check("B11 MISSING ID on a result releases nothing either",
        net.pendingShot !== null);

    for (const bad of [null, undefined, 0, "", {}, []]) {
        deliver(socket, "pool:shotResult", { shotId: bad });
    }

    check("B12 MALFORMED IDS - null, undefined, 0, \"\", {} and [] - "
        + "none of them releases the pending request",
        net.pendingShot !== null &&
        net.pendingShot.clientShotId === a);

    check("B13 NON-VACUITY: the real id still releases it, so B10-B12 "
        + "are not passing because delivery is broken",
        (() => {
            deliver(socket, "pool:shotResult", { shotId: a });
            return net.pendingShot === null;
        })());
}

{
    const { adapter: net, socket } = makeAdapter();

    net.sendShot(SHOT);

    deliver(socket, "pool:shotResult", { shotId: "99", serverShotId: 99 });

    check("B14 NAMESPACES ARE NOT MIXED: a serverShotId value is not "
        + "accepted as a clientShotId match",
        net.pendingShot !== null);
}


// ============================================================
section("C. the recovery valve, and the guards that remain");
// ============================================================

{
    const { adapter: net, socket } = makeAdapter();

    const a = net.sendShot(SHOT);

    check("C1 a shot is pending and the answer never arrives",
        net.pendingShot.clientShotId === a);

    deliver(socket, "pool:syncState",
        { currentPlayerId: "player-A", shotInProgress: false });

    check("C2 THE VALVE: an authoritative snapshot saying no shot is "
        + "in progress releases the stale lock, so correlation "
        + "cannot soft-lock the client",
        net.pendingShot === null && net.canShoot() === true);
}

{
    const { adapter: net, socket } = makeAdapter();

    const a = net.sendShot(SHOT);

    deliver(socket, "pool:syncState",
        { currentPlayerId: "player-A", shotInProgress: true });

    check("C3 but a snapshot saying a shot IS in progress leaves the "
        + "pending state alone - the valve is authoritative, not a "
        + "blanket reset",
        net.pendingShot !== null &&
        net.pendingShot.clientShotId === a);
}

{
    const { adapter: net, socket } = makeAdapter();

    net.sendShot(SHOT);

    deliver(socket, "pool:matchVoided", {});

    check("C4 MATCH_VOIDED still clears unconditionally - a voided "
        + "match has no shot to wait for",
        net.pendingShot === null && net.shotInProgress === false);
}

{
    const { adapter: net, socket } = makeAdapter();

    deliver(socket, "pool:shotResult",
        { shotId: "x", serverShotId: 7 });

    check("C5 THE SEQUENCE GUARD REMAINS: serverShotId is still "
        + "recorded from the result for the CP216 echo",
        net.serverShotSequence === 7);

    net.claimShot("dup-1");

    check("C6 THE DEDUP GUARD REMAINS: _startedShots still holds "
        + "claimed ids",
        net._startedShots.has("dup-1"));

    net.disconnect();

    check("C7 and disconnect() still clears it per match",
        net._startedShots.size === 0);
}


// ============================================================
section("D. the reducer still agrees with the adapter");
// ============================================================

{
    const t = new WaitingFeedbackTracker();

    t.shotSent("A");
    t.answered("A");
    t.shotSent("B");

    check("D1 the tracker refuses a stale answer, exactly as the "
        + "adapter now does",
        t.answered("A") === false && t.isWaiting === true);

    check("D2 and both agree the wait is over once B is answered",
        t.answered("B") === true && t.isWaiting === false);
}


console.log(`\n  ${passed} passed, ${failed} failed\n`);

process.exitCode = failed === 0 ? 0 : 1;
