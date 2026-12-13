// ============================================================
// PENDING-SHOT ACK TIMEOUT (P0 deadlock fix 4b)
// ============================================================
//
// sendShot() locks pendingShot + shotInProgress pre-emit and
// only a matching result/rejection, a syncState saying no shot
// is in flight, a void, or match end releases it. One lost
// answer used to block canShoot() for the rest of the match.
//
// The ack timer requests a sync after SHOT_ACK_TIMEOUT_MS and
// re-arms a bounded number of times while the same shot stays
// pending. It never clears pendingShot locally - the server
// may have accepted, and syncState is the repair. The timer
// is disarmed wherever pending clears (result, rejection,
// sync, void, game over, disconnect) so it cannot leak across
// matches. GAME_OVER now clears pendingShot too.
//
// Timers are injected fakes: no real waiting, and "firing" is
// explicit, so every assertion is about ordering, not clocks.
//
// Run: node src/game3d/network/tests/ShotAckTimeoutTest.js

import PoolNetworkAdapter, {
    SHOT_ACK_TIMEOUT_MS,
    SHOT_ACK_MAX_RESYNCS
} from "../PoolNetworkAdapter.js";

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

function fakeSocket() {
    return {
        connected: true,
        sent: [],
        handlers: {},
        on(event, fn) {
            (this.handlers[event] ||= []).push(fn);
        },
        off(event, fn) {
            const list = this.handlers[event] || [];
            const i = list.indexOf(fn);
            if (i >= 0) {
                list.splice(i, 1);
            }
        },
        emit(event, payload) { this.sent.push({ event, payload }); }
    };
}

/** Manual timers: fire() runs the oldest live callback. */
function fakeTimers() {
    const live = new Map();
    let nextId = 1;
    return {
        live,
        setTimeoutFn(fn, ms) {
            const id = nextId++;
            live.set(id, { fn, ms });
            return id;
        },
        clearTimeoutFn(id) { live.delete(id); },
        fire() {
            const first = live.entries().next();
            if (first.done) {
                return false;
            }
            const [id, t] = first.value;
            live.delete(id);
            t.fn();
            return true;
        }
    };
}

function makeAdapter() {

    const socket = fakeSocket();
    const timers = fakeTimers();
    const adapter = new PoolNetworkAdapter({ socket }, timers);

    adapter.matchId = "match-1";
    adapter.localPlayerId = "player-A";
    adapter.currentPlayerId = "player-A";
    adapter.connect();

    return { adapter, socket, timers };

}

function deliver(socket, event, payload) {
    for (const fn of socket.handlers[event] || []) {
        fn(payload);
    }
}

const SHOT = { direction: { x: 1, z: 0 }, power: 0.5 };
const syncs = (socket) =>
    socket.sent.filter((s) => s.event === "pool:syncState").length;

console.log("\nPENDING-SHOT ACK TIMEOUT\n");

// Expiry requests a sync, keeps the lock, re-arms boundedly.
{
    const { adapter, socket, timers } = makeAdapter();

    const id = adapter.sendShot(SHOT);

    check("A1 sendShot arms exactly one ack timer",
        id !== null && timers.live.size === 1 &&
        [...timers.live.values()][0].ms === SHOT_ACK_TIMEOUT_MS);

    timers.fire();

    check("A2 expiry requests a sync",
        syncs(socket) === 1, `syncs=${syncs(socket)}`);

    check("A3 pendingShot is NOT blindly cleared",
        adapter.pendingShot !== null &&
        adapter.pendingShot.clientShotId === id &&
        adapter.canShoot() === false);

    check("A4 timer re-armed while still pending",
        timers.live.size === 1);

    // Drain the remaining re-arms.
    let fires = 1;
    while (timers.fire()) {
        fires += 1;
    }

    check("A5 re-arms are bounded at SHOT_ACK_MAX_RESYNCS",
        fires === SHOT_ACK_MAX_RESYNCS &&
        syncs(socket) === SHOT_ACK_MAX_RESYNCS &&
        timers.live.size === 0,
        `fires=${fires} syncs=${syncs(socket)}`);

    check("A6 lock still held after the bound (sync is the repair)",
        adapter.pendingShot !== null);
}

// A matching result disarms; no sync is ever requested.
{
    const { adapter, socket, timers } = makeAdapter();
    const id = adapter.sendShot(SHOT);

    deliver(socket, "pool:shotResult", { shotId: id });

    check("B1 result clears pending and disarms the timer",
        adapter.pendingShot === null && timers.live.size === 0);

    check("B2 nothing left to fire, no sync requested",
        timers.fire() === false && syncs(socket) === 0);
}

// A matching rejection disarms. An unmatched one does not.
{
    const { adapter, socket, timers } = makeAdapter();
    const id = adapter.sendShot(SHOT);

    deliver(socket, "pool:shotRejected",
        { clientShotId: "someone-else", reason: "STALE_TURN" });

    check("C1 unmatched rejection keeps pending and timer",
        adapter.pendingShot !== null && timers.live.size === 1);

    deliver(socket, "pool:shotRejected",
        { clientShotId: id, reason: "NOT_YOUR_TURN" });

    check("C2 matching rejection clears pending and timer",
        adapter.pendingShot === null && timers.live.size === 0);
}

// syncState with no shot in flight is the repair the timer
// asks for; with a shot in flight it must not disarm.
{
    const { adapter, socket, timers } = makeAdapter();
    adapter.sendShot(SHOT);
    timers.fire();

    deliver(socket, "pool:syncState", {
        currentPlayerId: "player-A",
        gameState: null,
        shotInProgress: true
    });

    check("D1 sync saying in-flight keeps pending and timer",
        adapter.pendingShot !== null && timers.live.size === 1);

    deliver(socket, "pool:syncState", {
        currentPlayerId: "player-A",
        gameState: null,
        shotInProgress: false
    });

    check("D2 sync saying idle clears pending and timer",
        adapter.pendingShot === null && timers.live.size === 0);
}

// GAME_OVER and MATCH_VOIDED clear pending + timer.
{
    const a = makeAdapter();
    a.adapter.sendShot(SHOT);
    deliver(a.socket, "pool:gameOver", {});

    check("E1 gameOver clears pendingShot and the timer",
        a.adapter.pendingShot === null &&
        a.adapter.shotInProgress === false &&
        a.timers.live.size === 0);

    const b = makeAdapter();
    b.adapter.sendShot(SHOT);
    deliver(b.socket, "pool:matchVoided", {});

    check("E2 matchVoided clears pendingShot and the timer",
        b.adapter.pendingShot === null &&
        b.timers.live.size === 0);
}

// disconnect() is the match boundary: no timer or pending
// shot leaks into the next match on the reused adapter.
{
    const { adapter, socket, timers } = makeAdapter();
    adapter.sendShot(SHOT);

    adapter.disconnect();

    check("F1 disconnect clears pending and timer",
        adapter.pendingShot === null && timers.live.size === 0);

    check("F2 no sync fires after disconnect",
        timers.fire() === false && syncs(socket) === 0);
}

// A second shot gets a fresh timer and a fresh resync budget.
{
    const { adapter, socket, timers } = makeAdapter();
    const id1 = adapter.sendShot(SHOT);
    timers.fire();
    deliver(socket, "pool:shotResult", { shotId: id1 });

    adapter.currentPlayerId = "player-A";
    const id2 = adapter.sendShot(SHOT);

    check("G1 second shot arms a fresh timer",
        id2 !== null && id2 !== id1 && timers.live.size === 1);

    let fires = 0;
    while (timers.fire()) {
        fires += 1;
    }

    check("G2 second shot gets the full resync budget",
        fires === SHOT_ACK_MAX_RESYNCS,
        `fires=${fires}`);
}

console.log(`\n  ${passed} passed, ${failed} failed\n`);

process.exitCode = failed === 0 ? 0 : 1;
