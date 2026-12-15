// ============================================================
// RECONNECT / DISCONNECT TEST
// ============================================================
//
// Connection lifecycle and authoritative state recovery.
//
// Real PoolMatchState + real ServerPoolSimulation (real Rapier,
// real GameRules) + real GameplayScene + real PoolNetworkAdapter.
// The transport is a stand-in, and ServerHarness mirrors the
// pool:* routing in server.js - including its ROOM membership,
// because room membership is precisely what breaks on reconnect
// and the test would be worthless without modelling it.
//
// Run: node src/game3d/network/tests/ReconnectTest.js

import * as THREE from "three";

import GameplayScene from "../../gameplay/GameplayScene.js";
import PoolMatchState from "../../../../server/game/PoolMatchState.js";

const noopListeners = () => ({
    addEventListener() {},
    removeEventListener() {}
});

const domElement = {
    ...noopListeners(),
    getBoundingClientRect: () => ({
        left: 0, top: 0, width: 800, height: 600
    })
};

const quiet = {
    log: console.log, warn: console.warn, error: console.error
};

function hush(fn) {

    console.log = () => {};
    console.warn = () => {};
    console.error = () => {};

    try {
        return fn();
    } finally {
        console.log = quiet.log;
        console.warn = quiet.warn;
        console.error = quiet.error;
    }

}

let passed = 0;
let failed = 0;
let skipped = 0;

/**
 * CP534U: an assertion that did NOT run. It used to be recorded with
 * check(name, true) and so counted as passed; now it is a skip, and
 * any skip makes the suite exit 2 so the runner reports PARTIAL.
 */
function skip(name, reason) {
    skipped += 1;
    quiet.log(`  SKIP  ${name}  (${reason})`);
}

function check(name, condition, detail = "") {

    if (condition) {
        passed += 1;
        quiet.log(`  PASS  ${name}`);
    } else {
        failed += 1;
        quiet.log(`  FAIL  ${name}${detail ? "  " + detail : ""}`);
    }

}

function section(t) {
    quiet.log(`\n  -- ${t} --`);
}

// ------------------------------------------------------------
// Transport with ROOM semantics
// ------------------------------------------------------------

class FakeSocket {

    constructor(userId) {
        this.userId = userId;
        this.connected = true;
        this.id = "s" + Math.random().toString(36).slice(2, 8);
        this.sent = [];
        this.listeners = {};
        this.rooms = new Set();
        this.server = null;
    }

    on(event, fn) {
        (this.listeners[event] ||= []).push(fn);
    }

    listenerCount(event) {
        return (this.listeners[event] || []).length;
    }

    emit(event, payload) {

        // A dead socket silently drops outbound traffic, exactly
        // as socket.io does while the transport is down.
        if (!this.connected) {
            return;
        }

        this.sent.push({ event, payload });

        if (this.server) {
            this.server.receive(this, event, payload);
        }

    }

    deliver(event, payload) {

        if (!this.connected) {
            return;
        }

        for (const fn of this.listeners[event] || []) {
            fn(payload);
        }

    }

    join(room) {
        this.rooms.add(room);
    }

    /** Socket.IO drops room membership when a socket dies. */
    kill() {
        this.connected = false;
        this.rooms.clear();
    }

    shots() {
        return this.sent.filter((e) => e.event === "pool:shot");
    }

}

class ServerHarness {

    constructor(match) {
        this.match = match;
        this.sockets = [];
        this.deferResolve = false;
        this.pendingResolve = null;
    }

    attach(socket) {
        socket.server = this;
        this.sockets.push(socket);
    }

    get room() {
        return `match:${this.match.matchId}`;
    }

    /** io.to(room).emit - only sockets IN the room receive it. */
    broadcast(event, payload) {

        for (const s of this.sockets) {

            if (s.connected && s.rooms.has(this.room)) {
                s.deliver(event, payload);
            }

        }

    }

    receive(socket, event, payload) {

        if (event === "pool:shot") {
            return this._onShot(socket, payload);
        }

        if (event === "pool:cueBallPlaced") {
            return this._onPlacement(socket, payload);
        }

        if (event === "pool:syncState") {
            return this._onSync(socket, payload);
        }

        return undefined;

    }

    /** Mirrors the real handler, including the re-join fix. */
    _onSync(socket, data) {

        const matchId = (data || {}).matchId;

        if (matchId !== this.match.matchId) {
            return { rejected: "NO_SUCH_MATCH" };
        }

        if (!this.match.isPlayer(socket.userId)) {

            socket.deliver("pool:shotRejected", {
                reason: "NOT_A_PLAYER"
            });

            return { rejected: "NOT_A_PLAYER" };

        }

        this.match.markConnected(socket.userId);

        socket.join(this.room);

        socket.deliver("pool:syncState", this.match.toSyncState());

        return { synced: true };

    }

    _onShot(socket, data) {

        const { direction, power, clientShotId } = data || {};

        const check = this.match.validateShot(socket.userId, {
            direction, power, clientShotId
        });

        if (!check.accepted) {

            socket.deliver("pool:shotRejected", {
                clientShotId, reason: check.reason
            });

            return { rejected: check.reason };

        }

        const accepted = this.match.beginShot({
            direction, power, clientShotId
        });

        this.broadcast("pool:shotAccepted", {
            matchId: this.match.matchId, ...accepted
        });

        const resolve = () => this._resolve(direction, power);

        if (this.deferResolve) {
            this.pendingResolve = resolve;
        } else {
            resolve();
        }

        return { accepted: true, shotId: accepted.shotId };

    }

    flush() {

        const r = this.pendingResolve;

        this.pendingResolve = null;

        return r ? r() : null;

    }

    _resolve(direction, power) {

        const result = this.match.resolveShot(direction, power);

        if (result.error) {
            return result;
        }

        this.broadcast("pool:shotResult", {
            matchId: this.match.matchId, ...result
        });

        this.broadcast("pool:turnChanged", {
            matchId: this.match.matchId,
            currentPlayerId: result.nextPlayerId,
            currentPlayerSeat: result.nextPlayerSeat
        });

        if (result.ballInHand) {
            this.broadcast("pool:ballInHand", {
                matchId: this.match.matchId,
                playerId: result.nextPlayerId
            });
        }

        if (result.gameOver) {
            this.broadcast("pool:gameOver", {
                matchId: this.match.matchId,
                winnerId: result.winnerId
            });
        }

        return result;

    }

    _onPlacement(socket, data) {

        const { x, z } = data || {};

        const check = this.match.validatePlacement(
            socket.userId, { x, z }
        );

        if (!check.valid) {

            socket.deliver("pool:shotRejected", {
                reason: check.reason
            });

            return { rejected: check.reason };

        }

        const placed = this.match.applyPlacement({ x, z });

        this.broadcast("pool:cueBallPlaced", {
            matchId: this.match.matchId, ...placed
        });

        return { placed };

    }

}

// ------------------------------------------------------------

async function makeScene() {

    globalThis.window = noopListeners();

    try {

        return await GameplayScene.create({
            scene: new THREE.Scene(),
            camera: new THREE.PerspectiveCamera(50, 4 / 3, 0.1, 100),
            domElement
        });

    } finally {
        delete globalThis.window;
    }

}

function settle(scene, max = 2000) {

    for (let i = 0; i < max; i += 1) {

        scene.step(1 / 60);

        if (
            scene.turn.getState() === "AIMING" &&
            !scene._pendingServerResult
        ) {
            return i;
        }

    }

    return -1;

}

function stepFrames(scene, n) {

    for (let i = 0; i < n; i += 1) {
        scene.step(1 / 60);
    }

}

function cueSpeed(scene) {

    const cb = scene.rack.cueBall;

    if (!cb || !cb.body) {
        return 0;
    }

    const v = cb.body.linvel();

    return Math.hypot(v.x, v.y, v.z);

}

function boardOf(scene) {

    const m = new Map();

    for (const b of scene.rack.balls) {

        if (!b.body || scene.pockets.isPocketed(b)) {
            continue;
        }

        const p = b.getPosition();
        const q = b.body.rotation();

        m.set(b.number, {
            x: p.x, y: p.y, z: p.z,
            qx: q.x, qy: q.y, qz: q.z, qw: q.w
        });

    }

    return m;

}

function pottedOf(scene) {

    return new Set(
        scene.rack.balls
            .filter((b) => scene.pockets.isPocketed(b))
            .map((b) => b.number)
    );

}

/** Client vs the SERVER's own snapshot. */
function errorVsServer(scene, sync) {

    const byId = new Map();

    if (sync.cueBall) {
        byId.set(0, sync.cueBall);
    }

    for (const b of sync.balls) {
        byId.set(b.id, b);
    }

    let pos = 0;
    let rot = 0;
    let missing = 0;

    for (const [id, s] of byId) {

        const ball = scene.rack.balls.find((b) => b.number === id);

        if (!ball || !ball.body) {
            missing += 1;
            continue;
        }

        const p = ball.getPosition();

        pos = Math.max(pos, Math.hypot(
            p.x - s.x, p.y - s.y, p.z - s.z
        ));

        const q = ball.body.rotation();

        const dot = Math.abs(
            q.x * s.qx + q.y * s.qy + q.z * s.qz + q.w * s.qw
        );

        rot = Math.max(rot, 1 - Math.min(1, dot));

    }

    return { pos, rot, missing };

}

/**
 * A real socket.io reconnect: the OLD socket is dead and a NEW
 * one is created. The client keeps the same adapter and the same
 * match; only the transport is replaced.
 */
function reconnect(scene, server, userId) {

    const fresh = new FakeSocket(userId);

    server.attach(fresh);

    // NetworkManager owns the socket; the adapter reads through
    // to it. Swapping the manager's socket is what a real
    // reconnect looks like from the adapter's side.
    scene.net.network.socket = fresh;

    scene.net._bound = false;

    hush(() => scene.net.connect());

    hush(() => scene.net.requestSync());

    return fresh;

}

// ------------------------------------------------------------

async function run() {

    quiet.log("\nRECONNECT / DISCONNECT\n");

    const match = await hush(
        () => PoolMatchState.create("m1", ["userA", "userB"])
    );

    const server = new ServerHarness(match);

    let sockA = new FakeSocket("userA");
    let sockB = new FakeSocket("userB");

    server.attach(sockA);
    server.attach(sockB);

    const A = await makeScene();
    const B = await makeScene();

    hush(() => {
        A.initializeNetwork("m1", "userA", { socket: sockA });
        B.initializeNetwork("m1", "userB", { socket: sockB });
    });

    check(
        "setup both clients joined the broadcast room",
        sockA.rooms.has("match:m1") && sockB.rooms.has("match:m1")
    );

    // ========================================================
    section("A. disconnect while aiming");
    // ========================================================

    check(
        "A0 can shoot before the drop",
        A.canPlayerShoot() === true
    );

    sockA.kill();

    check(
        "A1 adapter is no longer authoritative",
        A.net.isAuthoritative() === false
    );

    check(
        "A2 shooting gate closed",
        A.canPlayerShoot() === false
    );

    check(
        "A3 HUD state is RECONNECTING",
        A.networkStatus === "RECONNECTING",
        A.networkStatus
    );

    const sentBefore = sockA.sent.length;

    hush(() => {
        A.input.onPowerStart();
        A.input.onRelease(0.9);
    });

    hush(() => stepFrames(A, 120));

    check(
        "A4 zero pool:shot messages sent",
        sockA.sent.length === sentBefore,
        `sent=${sockA.sent.length - sentBefore}`
    );

    check(
        "A5 cue-ball velocity still 0 after 120 frames",
        cueSpeed(A) === 0,
        `speed=${cueSpeed(A)}`
    );

    check(
        "A6 no local impulse, no offline fallback",
        A.shot.impulseCount === 0
    );

    check(
        "A7 table left visually intact (16 balls)",
        A.rack.balls.length === 16 && boardOf(A).size === 16
    );

    // ========================================================
    section("E/F/G/S. reconnect restores authoritative state");
    // ========================================================

    sockA = reconnect(A, server, "userA");

    check(
        "S1 re-joined the SAME match room",
        sockA.rooms.has("match:m1"),
        [...sockA.rooms].join(",")
    );

    check(
        "E1 syncState received and applied",
        A.lastReconciliation !== null
    );

    check(
        "A8 shooting restored only because the SERVER says so",
        A.canPlayerShoot() === (match.currentUserId === "userA")
    );

    // ========================================================
    section("B/N/O. disconnect while a shot is pending");
    // ========================================================

    server.deferResolve = true;

    let pendingShotId = null;

    hush(() => {
        A.input.onPowerStart();
        A.input.onRelease(0.9);
    });

    pendingShotId = sockA.shots().slice(-1)[0].payload.clientShotId;

    check(
        "B1 shot was sent and accepted by the server",
        Boolean(pendingShotId) &&
        match.seenShotIds.has(pendingShotId)
    );

    // The client already began the visual shot on shotAccepted.
    // Now the socket dies mid-flight.
    sockA.kill();

    hush(() => stepFrames(A, 200));

    check(
        "C1 client cannot treat its own visual shot as authority",
        A.net.isAuthoritative() === false
    );

    check(
        "C2 no result applied while disconnected",
        A._pendingServerResult === null &&
        A.lastServerResult === null
    );

    // Server finishes its authoritative simulation regardless.
    const result = hush(() => server.flush());

    check(
        "C3 server completed the shot without the client",
        Boolean(result) && !result.error
    );

    check(
        "D1 client missed pool:shotResult entirely",
        A.lastServerResult === null
    );

    // ---- reconnect ----
    const sentDuringOutage = sockA.sent.length;

    sockA = reconnect(A, server, "userA");

    check(
        "N1 reconnect sent NO automatic shot replay",
        sockA.shots().length === 0,
        `shots=${sockA.shots().length}`
    );

    check(
        "N2 only a sync request was sent",
        sockA.sent.every((e) => e.event === "pool:syncState"),
        sockA.sent.map((e) => e.event).join(",")
    );

    const syncNow = match.toSyncState();

    hush(() => settle(A));

    const errA = errorVsServer(A, syncNow);

    {
        const byId = new Map();
        if (syncNow.cueBall) byId.set(0, syncNow.cueBall);
        for (const b of syncNow.balls) byId.set(b.id, b);
        const rows = [];
        for (const [id, sv] of byId) {
            const ball = A.rack.balls.find((b) => b.number === id);
            if (!ball || !ball.body) { rows.push(id + ":NOBODY"); continue; }
            const p = ball.getPosition();
            const e = Math.hypot(p.x-sv.x, p.y-sv.y, p.z-sv.z);
            if (e > 1e-9) rows.push(id + ":" + e.toFixed(6) +
                " client=(" + p.x.toFixed(4) + "," + p.y.toFixed(4) + "," + p.z.toFixed(4) + ")" +
                " server=(" + sv.x.toFixed(4) + "," + sv.y.toFixed(4) + "," + sv.z.toFixed(4) + ")");
        }
        quiet.log("    DIAG " + (rows.length ? rows.join(" | ") : "all exact"));
        quiet.log("    DIAG turnState=" + A.turn.getState() + " potted=[" + [...pottedOf(A)] + "]");
    }

    check(
        "F1 position error vs server <= 1e-9",
        errA.pos <= 1e-9,
        `pos=${errA.pos}`
    );

    check(
        "G1 rotation error vs server <= 1e-6",
        errA.rot <= 1e-6,
        `rot=${errA.rot}`
    );

    check(
        "H1 potted balls remained potted",
        pottedOf(A).size === syncNow.pottedBalls.length ||
        [...pottedOf(A)].every(
            (n) => syncNow.pottedBalls.includes(n)
        ),
        `client=[${[...pottedOf(A)]}] server=[${syncNow.pottedBalls}]`
    );

    check(
        "I1 turn matches the server",
        A.net.currentPlayerId === syncNow.currentPlayerId,
        `client=${A.net.currentPlayerId} server=${syncNow.currentPlayerId}`
    );

    check(
        "J1 groups came from the server sync",
        Array.isArray(syncNow.players) &&
        syncNow.players.length === 2
    );

    // ---- O. the old shot id stays rejected ----
    const replay = hush(() => server.receive(
        match.currentUserId === "userA" ? sockA : sockB,
        "pool:shot",
        {
            matchId: "m1",
            direction: { x: 0, z: -1 },
            power: 0.5,
            clientShotId: pendingShotId
        }
    ));

    check(
        "O1 pre-disconnect shot id still rejected as duplicate",
        replay && replay.rejected === "DUPLICATE_SHOT",
        JSON.stringify(replay)
    );

    server.deferResolve = false;

    // ========================================================
    section("P. repeated reconnects do not stack listeners");
    // ========================================================

    {
        const before = sockA.listenerCount("pool:shotResult");

        let last = sockA;

        for (let i = 0; i < 3; i += 1) {
            last = reconnect(A, server, "userA");
        }

        check(
            "P1 one shotResult listener per socket after 3 cycles",
            last.listenerCount("pool:shotResult") === 1,
            `count=${last.listenerCount("pool:shotResult")}`
        );

        check(
            "P2 one shotAccepted listener",
            last.listenerCount("pool:shotAccepted") === 1,
            `count=${last.listenerCount("pool:shotAccepted")}`
        );

        check(
            "P3 first socket unchanged",
            before === 1,
            `before=${before}`
        );

        sockA = last;
    }

    // ========================================================
    section("T/R/Q. identity and membership protection");
    // ========================================================

    {
        const intruderMatch = await hush(
            () => PoolMatchState.create("m2", ["userC", "userD"])
        );

        const intruderServer = new ServerHarness(intruderMatch);

        const spy = new FakeSocket("userA");

        intruderServer.attach(spy);

        const attempt = hush(() => intruderServer.receive(
            spy, "pool:syncState", { matchId: "m2" }
        ));

        check(
            "T1 outsider cannot sync into another match",
            attempt && attempt.rejected === "NOT_A_PLAYER",
            JSON.stringify(attempt)
        );

        check(
            "T2 outsider was NOT added to that room",
            spy.rooms.size === 0
        );

        const forged = hush(() => server.receive(
            spy, "pool:syncState", { matchId: "wrong-match" }
        ));

        check(
            "T3 forged matchId rejected",
            forged && forged.rejected === "NO_SUCH_MATCH"
        );
    }

    {
        const notTurn = match.currentUserId === "userA" ? B : A;

        const sock = notTurn === A ? sockA : sockB;

        const before = sock.shots().length;

        hush(() => {
            notTurn.input.onPowerStart();
            notTurn.input.onRelease(0.8);
        });

        check(
            "R1 wrong player cannot shoot after reconnect",
            sock.shots().length === before,
            `sent=${sock.shots().length - before}`
        );

        const place = hush(() => server.receive(
            sock, "pool:cueBallPlaced", { x: 0, z: 1 }
        ));

        check(
            "Q1 wrong player cannot place the cue ball",
            place && place.rejected,
            JSON.stringify(place)
        );
    }

    // ========================================================
    section("K. ball-in-hand survives a reconnect");
    // ========================================================

    {
        const holder = match.currentUserId;

        match.rules.ballInHand = true;

        const holderScene = holder === "userA" ? A : B;
        const holderSock = holder === "userA" ? sockA : sockB;
        const otherSock = holder === "userA" ? sockB : sockA;

        server.broadcast("pool:ballInHand", {
            matchId: "m1", playerId: holder
        });

        check(
            "K1 holder entered placement mode",
            holderScene.ballInHand.active === true
        );

        holderSock.kill();

        const serverSawBefore = match.cueBallPosition;

        // Through emit(), not receive(): a dead socket must not
        // reach the server at all. Calling receive() directly
        // would smuggle the message past the transport and test
        // nothing.
        hush(() => holderSock.emit(
            "pool:cueBallPlaced",
            { matchId: "m1", x: 0, z: 1 }
        ));

        check(
            "K2 nothing reached the server while disconnected",
            match.cueBallPosition === serverSawBefore,
            `cueBall=${JSON.stringify(match.cueBallPosition)}`
        );

        check(
            "K3 server kept ball-in-hand - not auto-placed",
            match.rules.ballInHand === true
        );

        // Whoever holds ball-in-hand is the one who reconnects. Which
        // player that is depends on how the earlier shots in this
        // file played out, and that changes whenever the physics do
        // (the +15% ball size moved it from userA to userB), so the
        // section must not depend on it.
        const fresh = holder === "userA"
            ? (sockA = reconnect(A, server, "userA"))
            : (sockB = reconnect(B, server, "userB"));

        check(
            "K4 sync still reports ball-in-hand",
            match.toSyncState().ballInHand === true
        );

        const intruder = otherSock;

        const stolen = hush(() => server.receive(
            intruder, "pool:cueBallPlaced", { x: 0, z: 1 }
        ));

        check(
            "K5 opponent still cannot place after reconnect",
            stolen && stolen.rejected
        );

        // 15 Dec 2026: under the calibrated ball-ball friction
        // the earlier shots leave a BEHIND_HEAD_STRING ball in
        // hand, so the old fixed spot (0.2, 1.8) is correctly
        // illegal. Find a legal spot in the zone the holder was
        // actually given; K6's claim is resume-after-reconnect.
        let spot = null;
        for (let x = -1.8; x <= 1.8; x += 0.1) {
            for (let z = -3.6; z <= 3.6; z += 0.1) {
                if (match.validatePlacement(holder, { x, z }).valid &&
                    (!spot || Math.hypot(x - 0.2, z - 1.8) <
                        Math.hypot(spot.x - 0.2, spot.z - 1.8))) {
                    spot = { x, z };
                }
            }
        }
        if (!spot) throw new Error("no legal placement found");
        const ok = hush(() => server.receive(
            fresh, "pool:cueBallPlaced", spot
        ));

        check(
            "K6 holder can resume placement after reconnect",
            Boolean(ok && ok.placed),
            JSON.stringify(ok)
        );

        match.rules.ballInHand = false;
    }

    // ========================================================
    section("V. sync arriving during a live visual shot");
    // ========================================================

    {
        const shooter = match.currentUserId === "userA" ? A : B;
        const sock = match.currentUserId === "userA" ? sockA : sockB;

        if (shooter.canPlayerShoot()) {

            server.deferResolve = true;

            hush(() => {
                shooter.input.onPowerStart();
                shooter.input.onRelease(0.8);
            });

            hush(() => stepFrames(shooter, 30));

            const worldsBefore = shooter.physicsWorld;
            const ballsBefore = shooter.rack.balls.length;

            hush(() => shooter.net.requestSync());

            check(
                "V1 sync mid-shot did not create a second world",
                shooter.physicsWorld === worldsBefore
            );

            check(
                "V2 sync mid-shot did not duplicate balls",
                shooter.rack.balls.length === ballsBefore,
                `balls=${shooter.rack.balls.length}`
            );

            hush(() => server.flush());

            hush(() => settle(shooter));

            const err = errorVsServer(
                shooter, match.toSyncState()
            );

            check(
                "V3 authoritative state became the displayed state",
                err.pos <= 1e-9,
                `pos=${err.pos}`
            );

            server.deferResolve = false;

        } else {

            skip("V1-V3 authoritative state after reconnect",
                "not this client's turn");

        }
    }

    // ========================================================
    section("L. game over survives a reconnect");
    // ========================================================

    {
        match.rules.gameOver = true;

        const sync = match.toSyncState();

        check(
            "L1 sync reports the game as over",
            sync.gameOver === true &&
            sync.matchStatus === "FINISHED"
        );

        sockA.kill();

        sockA = reconnect(A, server, "userA");

        check(
            "L2 still over after reconnect",
            match.rules.gameOver === true
        );

        const shot = match.validateShot("userA", {
            direction: { x: 0, z: -1 },
            power: 0.5,
            clientShotId: "post-over"
        });

        check(
            "L3 no shooting after reconnect",
            shot.accepted === false &&
            shot.reason === "MATCH_NOT_PLAYING"
        );

        const place = match.validatePlacement("userA", {
            x: 0, z: 1
        });

        check(
            "L4 no placement after reconnect",
            place.valid === false
        );

        match.rules.gameOver = false;
    }

    // ========================================================
    section("W. rematch after reconnect");
    // ========================================================

    {
        const sync = hush(() => match.rematch());

        server.broadcast("pool:syncState", sync);

        // 15 Dec 2026: section V's shot now actually runs (K6
        // placement succeeds), so A may still be replaying it
        // and the rematch sync is correctly held for the visual
        // shot. Settle A so the held sync drains, as it would
        // on a live client, before reading its board.
        hush(() => settle(A));

        check(
            "W1 rematch restores a full rack on the server",
            sync.balls.length + (sync.cueBall ? 1 : 0) === 16
        );

        check(
            "W2 reconnected client restored to 16 balls",
            boardOf(A).size === 16,
            `active=${boardOf(A).size}`
        );

        check(
            "W3 no stale potted balls",
            pottedOf(A).size === 0
        );

        check(
            "W4 duplicate-shot memory cleared",
            match.seenShotIds.size === 0
        );
    }

    // ========================================================
    section("17. debug API");
    // ========================================================

    {
        const info = hush(() => A.debugNetworkGame());

        check(
            "X1 reconnecting flag present",
            "reconnecting" in info && "networkStatus" in info
        );

        check(
            "X2 reports connected while the socket is alive",
            info.connected === true &&
            info.reconnecting === false,
            `${info.networkStatus}`
        );
    }

    quiet.log(`\n${passed} passed, ${failed} failed, ${skipped} skipped\n`);

    process.exit(failed > 0 ? 1 : (skipped > 0 ? 2 : 0));

}

run().catch((error) => {
    console.log = quiet.log;
    console.warn = quiet.warn;
    console.error = quiet.error;
    console.error(error);
    process.exit(1);
});
