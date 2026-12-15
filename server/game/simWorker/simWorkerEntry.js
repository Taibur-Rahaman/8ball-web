// ============================================================
// SIM WORKER ENTRY - one authoritative simulation per thread
// ============================================================
//
// Defect sweep 2026-12-15, item 6: "Sim worker not built -
// physics on main thread". On the server that means
// ServerPoolSimulation.executeShot() runs its whole stepping
// loop synchronously on the event loop: while one match's shot
// simulates, every other match, socket and HTTP request waits.
// The pool:shot handler already defers resolveShot() into a
// setImmediate, which moves the block one tick later; it does
// not remove it.
//
// ---- WHAT THIS FILE IS ----
//
// The worker-thread half of the smallest safe step: a thread
// that owns exactly ONE ServerPoolSimulation for its whole
// life and answers plain-data requests about it. State
// affinity is the design, not an accident: the simulation is
// stateful across shots (rack, pocketed bodies, GameRules
// turn/groups/ball-in-hand) and the codebase has NO
// serialize/restore of that full state - snapshot() is ball
// positions only. A pooled stateless worker would need a new
// state codec plus a determinism proof for restore; a
// worker-per-simulation needs neither, because the state
// never moves. It only changes which thread steps it.
//
// ---- WHAT THIS FILE IS NOT ----
//
// It is not wired into PoolMatchState or server.js, and
// nothing in production imports it. Wiring it in changes
// resolveShot() from synchronous to asynchronous, and that
// contract is load-bearing in places this scaffold must not
// disturb blind: shotInProgress release semantics
// (ShotFailureContainmentTest), the setImmediate window
// canRematch() reasons about, abandonment/timeout ordering
// against a shot in flight, and every synchronous read of
// this.rules in PoolMatchState (currentUserId, validateShot,
// toSyncState). Those need their own reviewed change, with
// the rules state mirrored back after each operation (the
// rulesState request below exists to make that cost concrete)
// and a crash story: if this thread dies mid-match, the
// match state dies with it, so the wiring change must decide
// what the players are told before it ships, not after.
//
// The client is deliberately out of scope. Browser physics is
// stepped per animation frame inside GameplayScene, coupled
// to meshes, rules and HUD; moving it to a Web Worker is a
// rendering-architecture rewrite with per-frame state
// transfer and interpolation, not an offload of this loop.
//
// ---- WHY A SUBDIRECTORY ----
//
// scripts/physics-digest.mjs derives its PHYSICS-TEXT scope
// from the .js files directly inside server/game/ (and the
// physics/gameplay directories). These two files contain no
// physics, no constants and no rules - only transport and
// lifecycle around ServerPoolSimulation, which stays in the
// digest scope unchanged. Putting transport in the digest
// would move PHYSICS-TEXT for a change that cannot alter a
// trajectory; PHYSICS-SIM still covers the simulation this
// thread runs, and SimWorkerScaffoldTest proves the worker
// produces byte-identical outcomes to the in-process path.
//
// Protocol: { id, type, payload } in, { id, ok, value } or
// { id, ok:false, error:{message, stack} } out. Every value
// crossing the boundary is plain structured-cloneable data:
// executeShot already returns plain result/stats/state
// objects, which is what makes this seam possible at all.

import { parentPort } from "node:worker_threads";

import ServerPoolSimulation from "../ServerPoolSimulation.js";

if (!parentPort) {
    throw new Error(
        "simWorkerEntry.js must run as a worker thread, " +
        "not be imported by the main thread");
}

let simulation = null;

function requireSimulation() {
    if (!simulation) {
        throw new Error(
            "sim worker has no simulation yet - " +
            "send { type: \"create\" } first");
    }
    return simulation;
}

// The plain-data mirror of everything PoolMatchState reads
// synchronously from this.rules today. A future wiring change
// has to keep a copy of exactly this shape current on the
// main thread (or make those reads async); returning it here
// keeps that requirement visible and testable instead of
// discovered mid-refactor.
function rulesState() {

    const rules = requireSimulation().rules;

    return {
        describe: rules.describe(),
        currentPlayerId: rules.currentPlayerId,
        players: rules.players.map((player) => ({
            id: player.id,
            group: player.group
        })),
        openTable: rules.openTable,
        pottedBalls: [...rules.pottedBalls],
        ballInHand: rules.ballInHand,
        ballInHandZone: rules.ballInHandZone,
        gameOver: rules.gameOver,
        winner: rules.winner
    };

}

const handlers = {

    async create() {
        if (simulation) {
            throw new Error(
                "sim worker already owns a simulation - " +
                "one worker, one simulation, for its whole life");
        }
        simulation = await ServerPoolSimulation.create();
        return { created: true };
    },

    executeShot(payload) {
        const {
            direction, power,
            englishX = 0, englishY = 0, calledPocket = null
        } = payload || {};
        return requireSimulation().executeShot(
            direction, power, englishX, englishY, calledPocket);
    },

    snapshot() {
        return requireSimulation().snapshot();
    },

    placeCueBall(payload) {
        return requireSimulation().placeCueBall(
            payload.x, payload.z);
    },

    canPlaceCueBall(payload) {
        return requireSimulation().canPlaceCueBall(
            payload.x, payload.z, payload.zone);
    },

    rulesState() {
        return rulesState();
    },

    reset() {
        return requireSimulation().reset();
    },

    ping() {
        return { pong: true, hasSimulation: !!simulation };
    },

    dispose() {
        if (simulation) {
            simulation.dispose();
            simulation = null;
        }
        return { disposed: true };
    }

};

// Requests are handled strictly one at a time, in arrival
// order. executeShot is synchronous and long; without this
// chain a second message could interleave with the await in
// create() and observe a half-built simulation. The client
// also serializes, but ordering is a property of the state
// owner, so it is enforced here where the state lives.
let chain = Promise.resolve();

parentPort.on("message", (message) => {

    chain = chain.then(async () => {

        const { id, type, payload } = message || {};

        try {

            const handler = handlers[type];

            if (!handler) {
                throw new Error(
                    `unknown sim worker request type: ${type}`);
            }

            const value = await handler(payload);

            parentPort.postMessage({ id, ok: true, value });

        } catch (error) {

            parentPort.postMessage({
                id,
                ok: false,
                error: {
                    message: error && error.message
                        ? error.message : String(error),
                    stack: error && error.stack
                        ? error.stack : null
                }
            });

        }

    });

});
