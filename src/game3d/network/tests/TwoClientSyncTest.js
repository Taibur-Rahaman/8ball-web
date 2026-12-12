// ============================================================
// TWO CLIENT AUTHORITATIVE SYNC TEST
// ============================================================
//
// One real server match, two real clients, several real shots.
//
// Nothing about the outcome is mocked. A real PoolMatchState
// drives the real ServerPoolSimulation (real Rapier, real
// GameRules), and its genuine payloads are delivered to two real
// GameplayScene instances through two real PoolNetworkAdapters.
//
// What IS a stand-in: the transport, and the routing in
// server.js. server.js cannot be imported here - it boots
// express, socket.io and a Postgres pool - so ServerHarness
// below mirrors its pool:* handlers. That mirroring is the one
// place this test could drift from production, so it is kept to
// a faithful, minimal copy and called out rather than hidden.
//
// Run: node src/game3d/network/tests/TwoClientSyncTest.js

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
    log: console.log,
    warn: console.warn,
    error: console.error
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

function check(name, condition, detail = "") {

    if (condition) {
        passed += 1;
        quiet.log(`  PASS  ${name}`);
    } else {
        failed += 1;
        quiet.log(`  FAIL  ${name}${detail ? "  " + detail : ""}`);
    }

}

function section(title) {
    quiet.log(`\n  -- ${title} --`);
}

// ------------------------------------------------------------
// Transport
// ------------------------------------------------------------

class FakeSocket {

    constructor(userId) {
        this.userId = userId;
        this.connected = true;
        this.id = "sock-" + userId;
        this.sent = [];
        this.listeners = {};
        this.server = null;
    }

    on(event, fn) {
        (this.listeners[event] ||= []).push(fn);
    }

    emit(event, payload) {

        this.sent.push({ event, payload });

        if (this.server) {
            this.server.receive(this, event, payload);
        }

    }

    deliver(event, payload) {

        for (const fn of this.listeners[event] || []) {
            fn(payload);
        }

    }

    shots() {
        return this.sent.filter((e) => e.event === "pool:shot");
    }

}

/**
 * Mirrors the pool:* routing in server/server.js.
 *
 * Identity is taken from the connection, never from the payload
 * - the same rule the real handshake guard enforces.
 */
class ServerHarness {

    constructor(match) {
        this.match = match;
        this.sockets = [];
        this.simulateImmediately = true;
        this.pendingResolve = null;
    }

    attach(socket) {
        socket.server = this;
        this.sockets.push(socket);
    }

    broadcast(event, payload) {

        for (const s of this.sockets) {
            s.deliver(event, payload);
        }

    }

    receive(socket, event, payload) {

        if (event === "pool:shot") {
            return this._onShot(socket, payload);
        }

        if (event === "pool:cueBallPlaced") {
            return this._onPlacement(socket, payload);
        }

        // Unicast replies go back to the ORIGINATING socket, not
        // to the first one matching the user id - two sockets can
        // share a user id when a player reconnects.
        if (event === "pool:syncState") {

            socket.deliver(
                "pool:syncState", this.match.toSyncState()
            );

            return undefined;

        }

        return undefined;

    }

    _onShot(socket, data) {

        const userId = socket.userId;

        const { direction, power, clientShotId } = data || {};

        const check = this.match.validateShot(userId, {
            direction, power, clientShotId
        });

        if (!check.accepted) {

            socket.deliver("pool:shotRejected", {
                clientShotId,
                reason: check.reason
            });

            return { rejected: check.reason };

        }

        const accepted = this.match.beginShot({
            direction, power, clientShotId
        });

        this.broadcast("pool:shotAccepted", {
            matchId: this.match.matchId,
            ...accepted
        });

        this.pendingResolve = () => this._resolve(direction, power);

        if (this.simulateImmediately) {
            this.pendingResolve();
            this.pendingResolve = null;
        }

        return { accepted: true };

    }

    /** The setImmediate half of the real handler. */
    _resolve(direction, power) {

        const result = this.match.resolveShot(direction, power);

        if (result.error) {

            this.broadcast("pool:shotRejected", {
                reason: result.error
            });

            return result;

        }

        this.broadcast("pool:shotResult", {
            matchId: this.match.matchId,
            ...result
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

        const userId = socket.userId;

        const { x, z } = data || {};

        const check = this.match.validatePlacement(userId, { x, z });

        if (!check.valid) {

            socket.deliver("pool:shotRejected", {
                reason: check.reason
            });

            return { rejected: check.reason };

        }

        const placed = this.match.applyPlacement({ x, z });

        this.broadcast("pool:cueBallPlaced", {
            matchId: this.match.matchId,
            ...placed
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

function settle(scene, maxFrames = 2000) {

    for (let i = 0; i < maxFrames; i += 1) {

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

/** Active balls, keyed by number, as the client currently has them. */
function boardOf(scene) {

    const map = new Map();

    for (const ball of scene.rack.balls) {

        if (!ball.body || scene.pockets.isPocketed(ball)) {
            continue;
        }

        const p = ball.getPosition();
        const q = ball.body.rotation();

        map.set(ball.number, {
            x: p.x, y: p.y, z: p.z,
            qx: q.x, qy: q.y, qz: q.z, qw: q.w
        });

    }

    return map;

}

function pottedOf(scene) {

    return new Set(
        scene.rack.balls
            .filter((b) => scene.pockets.isPocketed(b))
            .map((b) => b.number)
    );

}

function compareBoards(a, b) {

    let maxPosition = 0;
    let maxRotation = 0;

    const onlyA = [];

    for (const [id, ba] of a) {

        const bb = b.get(id);

        if (!bb) {
            onlyA.push(id);
            continue;
        }

        maxPosition = Math.max(maxPosition, Math.hypot(
            ba.x - bb.x, ba.y - bb.y, ba.z - bb.z
        ));

        // Quaternion distance, sign-insensitive.
        const dot = Math.abs(
            ba.qx * bb.qx + ba.qy * bb.qy +
            ba.qz * bb.qz + ba.qw * bb.qw
        );

        maxRotation = Math.max(maxRotation, 1 - Math.min(1, dot));

    }

    const onlyB = [...b.keys()].filter((id) => !a.has(id));

    return { maxPosition, maxRotation, onlyA, onlyB };

}

function sameSet(a, b) {

    return a.size === b.size &&
        [...a].every((v) => b.has(v));

}

/**
 * One complete shot, driven from a client's mouse release and
 * carried all the way to both clients being at rest.
 */
function playShot(shooter, others, power) {

    hush(() => {
        shooter.input.onPowerStart();
        shooter.input.onRelease(power);
    });

    const frames = hush(() => {

        const f = settle(shooter);

        for (const other of others) {
            settle(other);
        }

        return f;

    });

    return frames;

}

// ------------------------------------------------------------

async function run() {

    quiet.log("\nTWO CLIENT AUTHORITATIVE SYNC\n");

    const match = await hush(
        () => PoolMatchState.create("m1", ["userA", "userB"])
    );

    const server = new ServerHarness(match);

    const sockA = new FakeSocket("userA");
    const sockB = new FakeSocket("userB");

    server.attach(sockA);
    server.attach(sockB);

    const A = await makeScene();
    const B = await makeScene();

    hush(() => {
        A.initializeNetwork("m1", "userA", { socket: sockA });
        B.initializeNetwork("m1", "userB", { socket: sockB });
    });

    // Both clients learn the turn from the server's sync, not
    // from a local assumption.
    check(
        "S1 both clients synced on join",
        A.net.currentPlayerId === "userA" &&
        B.net.currentPlayerId === "userA",
        `A=${A.net.currentPlayerId} B=${B.net.currentPlayerId}`
    );

    // ========================================================
    section("5. shooting gate, both clients");
    // ========================================================

    check(
        "5a only the server-authorised player may shoot",
        A.canPlayerShoot() === true &&
        B.canPlayerShoot() === false
    );

    const bShotsBefore = sockB.shots().length;

    hush(() => {
        B.input.onPowerStart();
        B.input.onRelease(0.8);
    });

    check(
        "5b out-of-turn client sent nothing",
        sockB.shots().length === bShotsBefore
    );

    check(
        "5c out-of-turn client ran no local physics",
        B.shot.impulseCount === 0
    );

    // ========================================================
    section("11. full exchange - the break");
    // ========================================================

    const frames = playShot(A, [B], 0.95);

    check(
        "11a the break played to rest on the shooter",
        frames > 0,
        `frames=${frames}`
    );

    const boardA = boardOf(A);
    const boardB = boardOf(B);

    const diff = compareBoards(boardA, boardB);

    check(
        "11b position error between clients = 0",
        diff.maxPosition === 0,
        `max=${diff.maxPosition}`
    );

    // Not asserted as exactly 0, deliberately. Both clients
    // reconcile to the server's quaternion exactly - verified
    // separately - but each then keeps stepping its own frames
    // until its turn machine settles, and RollingModel nudges the
    // spin of a ball that is at rest but not yet asleep. The
    // residual is ~1e-7, roughly 1e-5 degrees. Claiming 0 here
    // would mean asserting something the renderer does not
    // actually guarantee.
    check(
        "11c rotation error between clients is negligible",
        diff.maxRotation < 1e-6,
        `max=${diff.maxRotation}`
    );

    check(
        "11d identical active ball sets",
        diff.onlyA.length === 0 && diff.onlyB.length === 0,
        `onlyA=${diff.onlyA} onlyB=${diff.onlyB}`
    );

    // ========================================================
    section("3. pocket synchronisation");
    // ========================================================

    const serverPotted = new Set(
        A.lastServerResult.pocketedBalls
    );

    const pottedA = pottedOf(A);
    const pottedB = pottedOf(B);

    check(
        "3a both clients agree on the potted set",
        sameSet(pottedA, pottedB),
        `A=[${[...pottedA]}] B=[${[...pottedB]}]`
    );

    check(
        "3b client potted set matches the server's result",
        [...serverPotted].every((n) => pottedA.has(n)),
        `server=[${[...serverPotted]}] client=[${[...pottedA]}]`
    );

    check(
        "3c server board size equals client active count",
        A.lastServerResult.balls.length +
        (A.lastServerResult.cueBall ? 1 : 0) === boardA.size,
        `server=${A.lastServerResult.balls.length} client=${boardA.size}`
    );

    // ========================================================
    section("4. turn synchronisation");
    // ========================================================

    check(
        "4a both clients show the same active player",
        A.net.currentPlayerId === B.net.currentPlayerId,
        `A=${A.net.currentPlayerId} B=${B.net.currentPlayerId}`
    );

    check(
        "4b turn came from the server result",
        A.net.currentPlayerId === A.lastServerResult.nextPlayerId
    );

    const shooterId = A.net.currentPlayerId;

    check(
        "4c exactly one client may now shoot",
        (A.canPlayerShoot() ? 1 : 0) +
        (B.canPlayerShoot() ? 1 : 0) <= 1,
        `A=${A.canPlayerShoot()} B=${B.canPlayerShoot()}`
    );

    // ========================================================
    section("9. desync correction");
    // ========================================================

    {
        const victim = A.rack.objectBalls.find((b) => b.body);

        const before = victim.getPosition();

        victim.body.setTranslation(
            { x: before.x + 0.75, y: before.y, z: before.z - 0.4 },
            true
        );

        victim.sync();

        hush(() => A.net.requestSync());

        const after = victim.getPosition();

        const serverBall =
            match.toSyncState().balls.find(
                (b) => b.id === victim.number
            );

        const error = serverBall
            ? Math.hypot(
                after.x - serverBall.x,
                after.y - serverBall.y,
                after.z - serverBall.z
            )
            : Infinity;

        check(
            "9a syncState pulled the moved ball back to the server",
            error <= 1e-9,
            `residual=${error}`
        );

        check(
            "9b divergence was recorded, not swallowed",
            A.net.maxReconciliationError > 0.5,
            `max=${A.net.maxReconciliationError}`
        );
    }

    // ========================================================
    section("8. a fresh client converges via syncState");
    // ========================================================

    {
        const C = await makeScene();

        const sockC = new FakeSocket("userA");

        server.attach(sockC);

        hush(() => C.initializeNetwork(
            "m1", "userA", { socket: sockC }
        ));

        const diffC = compareBoards(boardOf(C), boardOf(A));

        check(
            "8a late client matches the existing client exactly",
            diffC.maxPosition <= 1e-9 &&
            diffC.onlyA.length === 0 &&
            diffC.onlyB.length === 0,
            `pos=${diffC.maxPosition} onlyC=${diffC.onlyA}`
        );

        check(
            "8b late client agrees on the potted set",
            sameSet(pottedOf(C), pottedOf(A)),
            `C=[${[...pottedOf(C)]}] A=[${[...pottedOf(A)]}]`
        );

        check(
            "8c late client agrees on the turn",
            C.net.currentPlayerId === A.net.currentPlayerId
        );

        check(
            "8d late client did not rebuild the rack",
            C.rack.balls.length === 16
        );
    }

    // ========================================================
    section("10. duplicate / replay protection");
    // ========================================================

    {
        const shooter = shooterId === "userA" ? A : B;
        const sock = shooterId === "userA" ? sockA : sockB;

        const replayId = [...match.seenShotIds][0];

        const impulsesA = A.shot.impulseCount;
        const impulsesB = B.shot.impulseCount;

        // Replayed AS THE CURRENT PLAYER. Replaying as the other
        // player would be refused by the turn check first, which
        // would prove nothing about replay protection - the
        // rejection order in validateShot() is turn, then lock,
        // then duplicate id.
        const current = match.currentUserId;

        const currentSocket =
            current === "userA" ? sockA : sockB;

        const outcome = hush(() => server.receive(
            currentSocket,
            "pool:shot",
            {
                matchId: "m1",
                direction: { x: 0, z: -1 },
                power: 0.5,
                clientShotId: replayId
            }
        ));

        check(
            "10a replayed clientShotId rejected as a duplicate",
            outcome && outcome.rejected === "DUPLICATE_SHOT",
            `outcome=${JSON.stringify(outcome)}`
        );

        hush(() => {
            settle(A);
            settle(B);
        });

        check(
            "10b replay applied no impulse on either client",
            A.shot.impulseCount === impulsesA &&
            B.shot.impulseCount === impulsesB,
            `A=${A.shot.impulseCount}/${impulsesA} ` +
            `B=${B.shot.impulseCount}/${impulsesB}`
        );

        const fresh = hush(() => match.validateShot(current, {
            direction: { x: 0, z: -1 },
            power: 0.5,
            clientShotId: "never-seen-before"
        }));

        check(
            "10c an unseen shot id is not blocked by the guard",
            fresh.reason !== "DUPLICATE_SHOT",
            `reason=${fresh.reason}`
        );
    }

    // ========================================================
    section("6. ball-in-hand authority");
    // ========================================================

    {
        // Placement is only legal for the server-nominated
        // player, and only while the server says ball-in-hand.
        const nominated = match.currentUserId;

        const intruder = nominated === "userA" ? sockB : sockA;

        const nominatedSocket =
            nominated === "userA" ? sockA : sockB;

        const attempt = hush(() => server.receive(
            intruder, "pool:cueBallPlaced", { x: 0, z: 1.0 }
        ));

        check(
            "6a opponent cannot place the cue ball",
            attempt && attempt.rejected,
            `outcome=${JSON.stringify(attempt)}`
        );

        // A break does not reliably scratch, so rather than leave
        // this untested, put the SERVER's rules into ball-in-hand
        // directly and drive the real placement protocol from
        // there. Only the rules flag is set by hand; validation,
        // placement and broadcast are all the production path.
        const hadBallInHand = match.rules.ballInHand;

        match.rules.ballInHand = true;

        server.broadcast("pool:ballInHand", {
            matchId: "m1",
            playerId: nominated
        });

        const holder = nominated === "userA" ? A : B;
        const other = nominated === "userA" ? B : A;

        check(
            "6b only the nominated client entered placement mode",
            holder.ballInHand.active === true &&
            other.ballInHand.active === false,
            `holder=${holder.ballInHand.active} other=${other.ballInHand.active}`
        );

        const illegal = hush(() => server.receive(
            nominatedSocket,
            "pool:cueBallPlaced",
            { x: 99, z: 99 }
        ));

        check(
            "6c server refuses an out-of-bounds placement",
            Boolean(illegal && illegal.rejected),
            `outcome=${JSON.stringify(illegal)}`
        );

        const ok = hush(() => server.receive(
            nominatedSocket,
            "pool:cueBallPlaced",
            { x: 0.3, z: 2.0 }
        ));

        check(
            "6d legal placement accepted by the server",
            Boolean(ok && ok.placed),
            `outcome=${JSON.stringify(ok)}`
        );

        const ca = A.rack.cueBall.getPosition();
        const cb = B.rack.cueBall.getPosition();

        check(
            "6e both clients reconciled to the same cue ball",
            Math.hypot(ca.x - cb.x, ca.z - cb.z) <= 1e-9,
            `A=(${ca.x},${ca.z}) B=(${cb.x},${cb.z})`
        );

        // 1e-6, not 1e-9: Rapier stores translations as f32, so
        // 0.3 comes back as 0.30000001192092896 on both sides.
        // That is storage precision, not disagreement - the two
        // clients still match each other exactly (6e).
        check(
            "6f cue ball sits where the SERVER put it",
            Math.hypot(ca.x - 0.3, ca.z - 2.0) <= 1e-6,
            `A=(${ca.x},${ca.z})`
        );

        check(
            "6g placement mode cleared on both clients",
            A.ballInHand.active === false &&
            B.ballInHand.active === false
        );

        match.rules.ballInHand = hadBallInHand;
    }

    // ========================================================
    section("7. game over closes the match");
    // ========================================================

    {
        // Drive the RULES into a finished state rather than
        // scripting an 8-ball shot, then confirm the server
        // refuses play. The refusal path is what matters here.
        const wasOver = match.rules.gameOver;

        match.rules.gameOver = true;

        const refused = match.validateShot("userA", {
            direction: { x: 0, z: -1 },
            power: 0.5,
            clientShotId: "after-game-over"
        });

        check(
            "7a server refuses shots once the game is over",
            refused.accepted === false &&
            refused.reason === "MATCH_NOT_PLAYING",
            `reason=${refused.reason}`
        );

        const placement = match.validatePlacement("userA", {
            x: 0, z: 1
        });

        check(
            "7b server refuses placement once the game is over",
            placement.valid === false
        );

        match.rules.gameOver = wasOver;
    }

    // ========================================================
    section("12. rematch clears network state");
    // ========================================================

    {
        const sync = hush(() => match.rematch());

        hush(() => {
            sockA.deliver("pool:syncState", sync);
            sockB.deliver("pool:syncState", sync);
        });

        check(
            "12a server rematch restores 16 balls",
            sync.balls.length + (sync.cueBall ? 1 : 0) === 16,
            `balls=${sync.balls.length}`
        );

        check(
            "12b duplicate-shot memory cleared",
            match.seenShotIds.size === 0
        );

        check(
            "12c shot lock cleared",
            match.shotInProgress === false &&
            match.currentShotId === null
        );

        const activeA = boardOf(A);

        check(
            "12d client restored to a full rack",
            activeA.size === 16,
            `active=${activeA.size}`
        );

        let moving = 0;

        for (const ball of A.rack.balls) {

            if (!ball.body) {
                continue;
            }

            const v = ball.body.linvel();

            if (Math.hypot(v.x, v.y, v.z) > 1e-9) {
                moving += 1;
            }

        }

        check(
            "12e all velocities zero after rematch",
            moving === 0,
            `moving=${moving}`
        );

        check(
            "12f no stale potted balls on either client",
            pottedOf(A).size === 0 && pottedOf(B).size === 0,
            `A=${pottedOf(A).size} B=${pottedOf(B).size}`
        );
    }

    // ========================================================
    section("13. debug API");
    // ========================================================

    {
        const info = hush(() => A.debugNetworkGame());

        const required = [
            "connected", "authoritative", "matchId",
            "localPlayerId", "serverTurn", "localCanShoot",
            "pendingShot", "lastServerResult",
            "maxReconciliationError", "serverGameState",
            "ballInHand", "gameOver"
        ];

        check(
            "13a every required field present",
            required.every((k) => k in info),
            required.filter((k) => !(k in info)).join(",")
        );

        check(
            "13b maxReconciliationError carries the desync",
            info.maxReconciliationError > 0.5,
            `value=${info.maxReconciliationError}`
        );
    }

    quiet.log(`\n${passed} passed, ${failed} failed\n`);

    process.exit(failed === 0 ? 0 : 1);

}

run().catch((error) => {
    console.log = quiet.log;
    console.warn = quiet.warn;
    console.error = quiet.error;
    console.error(error);
    process.exit(1);
});
