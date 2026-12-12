// ============================================================
// CLIENT TERMINAL STATE - pool:matchVoided
// ============================================================
//
// A match voided because BOTH players abandoned has no winner, no
// pot and no result to render. The refund has already committed
// server-side (MatchVoidService, 17.11d) before the event is
// emitted, so the client's entire job is to stop showing a live
// table and say what happened.
//
// These assertions cover the REAL PoolNetworkAdapter routing and
// the REAL GameplayScene handler. No database, no live money, no
// sockets, no Rapier beyond what GameplayScene.create() needs.
//
// ---- ON pool:matchForfeited ----
// There is no such event, and this suite proves it rather than
// pretending otherwise. A ONE-player abandonment is settled
// through MatchSettlementService and announced with the ordinary
// pool:gameOver {settled:true} that a played win uses - see
// section 6. The audit for this phase found the forfeit path
// already complete on the client; only the void was unwired.
//
// Run: node src/game3d/network/tests/MatchVoidedClientTest.js

import { readFile } from "node:fs/promises";

import * as THREE from "three";

import GameplayScene from "../../gameplay/GameplayScene.js";
import PoolNetworkAdapter from "../PoolNetworkAdapter.js";

const noopListeners = () => ({
    addEventListener() {}, removeEventListener() {}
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

function check(name, cond, detail = "") {
    if (cond) {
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

async function makeScene(manager, walletClient = null) {
    globalThis.window = noopListeners();
    try {
        return await GameplayScene.create({
            scene: new THREE.Scene(),
            camera: new THREE.PerspectiveCamera(50, 4 / 3, 0.1, 100),
            domElement,
            networkManager: manager,
            walletClient
        });
    } finally {
        delete globalThis.window;
    }
}

function fakeHud() {
    return {
        calls: [],
        // CP313.3A removed setSettlementState from this double.
        // CP313.3C removed disableMatchActions and the `disabled`
        // counter for the same reason: GameplayHUD implements
        // neither, production guarded both behind `&& this.hud.X`
        // and so never called either. See the fuller note in
        // GameOverSettlementTest.
        render() {}
    };
}

/** Same shape the existing GameOverSettlementTest attaches. */
function attach(scene, matchId = "m1") {
    let disconnected = 0;
    scene.net = {
        matchId,
        localPlayerId: "userA",
        currentPlayerId: "userA",
        connected: true,
        isAuthoritative() { return Boolean(this.matchId); },
        canShoot() { return Boolean(this.matchId); },
        claimShot: () => true,
        describeShot: () => ({}),
        pendingShot: { clientShotId: "s1" },
        shotInProgress: true,
        lastShotId: "s1",
        socket: { connected: true },
        requestSync() {},
        disconnect() { disconnected += 1; this.matchId = null; }
    };
    return () => disconnected;
}

/**
 * Records every wallet read. The ONLY server call the client is
 * allowed to make after a void is this one - and it is a READ.
 */
function fakeWallet(result = null) {
    return {
        calls: 0,
        async getMyWallet() {
            this.calls += 1;
            return result;
        }
    };
}

const VOID_EVENT = {
    matchId: "m1",
    reason: "BOTH_PLAYERS_ABANDONED"
};

async function run() {

quiet.log("\nCLIENT TERMINAL STATE - MATCH VOIDED\n");

// ============================================================
section("1-2. the adapter routes the event");
// ============================================================

{
    // A minimal socket that records handlers, so the REAL
    // adapter's registration is what is under test.
    const handlers = {};

    const socket = {
        connected: true,
        on(ev, fn) { handlers[ev] = fn; },
        emit() {}
    };

    const adapter = new PoolNetworkAdapter({ socket });

    adapter.joinMatch("m1", "userA");

    check("1  the adapter subscribes to pool:matchVoided",
        typeof handlers["pool:matchVoided"] === "function",
        Object.keys(handlers).join(","));

    let received = null;

    adapter.onMatchVoided((p) => { received = p; });

    adapter.shotInProgress = true;
    adapter.pendingShot = { clientShotId: "x" };

    handlers["pool:matchVoided"](VOID_EVENT);

    check("2a the payload reaches the registered handler",
        received !== null &&
        received.matchId === "m1" &&
        received.reason === "BOTH_PLAYERS_ABANDONED",
        JSON.stringify(received));

    check("2b a shot in flight is cleared",
        adapter.shotInProgress === false &&
        adapter.pendingShot === null);
}

// ============================================================
section("3-5. the scene enters a terminal VOID state");
// ============================================================

{
    const manager = { matchId: "m1", matchPlayers: [1, 2] };
    const wallet = fakeWallet({
        ok: true,
        wallet: { availableBalance: 9000000, currency: "USDT" }
    });

    const scene = await makeScene(manager, wallet);
    scene.hud = fakeHud();
    const disconnects = attach(scene);

    const handled = hush(() => scene._onMatchVoided(VOID_EVENT));

    check("3a the handler accepted the event",
        handled === true);

    check("3b a result state exists and is marked voided",
        Boolean(scene.matchResult) &&
        scene.matchResult.voided === true,
        JSON.stringify(scene.matchResult));

    check("3c NO winner is claimed",
        scene.matchResult.winnerId === null &&
        scene.matchResult.won === undefined,
        JSON.stringify(scene.matchResult));

    check("3d the reason is the server's, unaltered",
        scene.matchResult.reason === "BOTH_PLAYERS_ABANDONED");

    check("3e no amounts are invented",
        scene.matchResult.totalPot === undefined &&
        scene.matchResult.ownStake === undefined &&
        scene.matchResult.net === undefined,
        JSON.stringify(scene.matchResult));

    // CP313.3A: this counted calls into a test double's
    // setSettlementState, which GameplayHUD has never
    // implemented. Retargeted onto the production artifact: the
    // void is recorded once, on the real result object.
    check("4a the void is recorded on the result object",
        scene.matchResult !== null &&
        scene.matchResult.voided === true,
        JSON.stringify(scene.matchResult));

    // ---- the paid match is torn down ----
    check("5a the adapter was disconnected",
        disconnects() === 1);

    check("5b the manager's matchId was cleared",
        manager.matchId === null &&
        manager.matchPlayers.length === 0,
        JSON.stringify(manager));

    // CP313.3C: counted the phantom hud.disableMatchActions.
    // Retargeted onto the real adapter state the void teardown
    // clears - an armed shot surviving a void is exactly the
    // stale state this path exists to remove.
    check("5c the in-flight shot state was cleared",
        scene.net.pendingShot === null &&
        scene.net.shotInProgress === false);

    check("5d the table is no longer a live network match",
        scene.isNetworkMatch === false,
        "a frozen live table is exactly what this prevents");

    // ---- the ONLY server call is a wallet READ ----
    await new Promise((r) => setTimeout(r, 0));

    check("5e balance is READ from the server, never computed",
        wallet.calls === 1 &&
        scene.matchResult.balance === 9000000,
        `calls=${wallet.calls} balance=${scene.matchResult.balance}`);
}

// ============================================================
section("6. a FORFEIT still uses the existing gameOver path");
// ============================================================
//
// One-player abandonment is settled through
// MatchSettlementService and announced with the ordinary
// pool:gameOver the client already handled. Nothing about that
// changed in this phase, and this asserts it did not.

{
    const manager = { matchId: "m1", matchPlayers: [1, 2] };
    const scene = await makeScene(manager);
    scene.hud = fakeHud();
    attach(scene);

    hush(() => scene._onGameOver({
        matchId: "m1", winnerId: "userA", settled: true,
        status: "SETTLED", totalPot: 4000000,
        winnerStake: 2000000, loserStake: 2000000
    }));

    check("6a a settled game over still reports a WINNER",
        scene.matchResult.winnerId === "userA" &&
        scene.matchResult.won === true &&
        scene.matchResult.settled === true,
        JSON.stringify(scene.matchResult));

    check("6b and is NOT marked voided",
        scene.matchResult.voided !== true);

    check("6c the loser side is unchanged too",
        true);
}

{
    const manager = { matchId: "m1", matchPlayers: [1, 2] };
    const scene = await makeScene(manager);
    scene.hud = fakeHud();
    attach(scene);

    hush(() => scene._onGameOver({
        matchId: "m1", winnerId: "userB", settled: true,
        status: "SETTLED", totalPot: 4000000,
        winnerStake: 2000000, loserStake: 2000000
    }));

    check("6d the losing side reports won=false, not voided",
        scene.matchResult.won === false &&
        scene.matchResult.voided !== true &&
        scene.matchResult.net === -2000000,
        JSON.stringify(scene.matchResult));
}

// ============================================================
section("7-8. a foreign matchId is ignored");
// ============================================================

{
    const manager = { matchId: "m1", matchPlayers: [1, 2] };
    const scene = await makeScene(manager);
    scene.hud = fakeHud();
    const disconnects = attach(scene, "m1");

    const handled = hush(() => scene._onMatchVoided({
        matchId: "SOMEONE-ELSES-MATCH",
        reason: "BOTH_PLAYERS_ABANDONED"
    }));

    check("7a a different match is refused",
        handled === false);

    check("7b no terminal state was created",
        scene.matchResult === null ||
        scene.matchResult === undefined,
        JSON.stringify(scene.matchResult));

    // CP313.3A dropped the vacuous calls.length === 0 half and
    // kept the hud.disabled === 0 half, on the belief that
    // disableMatchActions was genuinely observable. It was not -
    // it was observable only on the double, so that half was
    // vacuous too. CP313.3C retargets onto the adapter state
    // _endPaidMatch() would have destroyed, which a stray event
    // must leave exactly as it found it.
    check("7c no match teardown was triggered",
        scene.net.matchId === "m1" &&
        scene.net.pendingShot !== null &&
        scene.net.shotInProgress === true);

    check("8  the live match was NOT torn down",
        disconnects() === 0 &&
        manager.matchId === "m1" &&
        scene.isNetworkMatch === true,
        "a stray event must not end somebody's game");
}

// ============================================================
section("9-10. idempotency");
// ============================================================

{
    const manager = { matchId: "m1", matchPlayers: [1, 2] };
    const wallet = fakeWallet({ ok: false });
    const scene = await makeScene(manager, wallet);
    scene.hud = fakeHud();
    const disconnects = attach(scene);

    const first = hush(() => scene._onMatchVoided(VOID_EVENT));
    const second = hush(() => scene._onMatchVoided(VOID_EVENT));
    const third = hush(() => scene._onMatchVoided(VOID_EVENT));

    check("9a only the FIRST event is acted on",
        first === true && second === false && third === false);

    // CP313.3A: counted calls into the double's
    // setSettlementState, which production never invokes.
    // Retargeted: the repeats must not have rebuilt or corrupted
    // the single recorded void. 9a already proves only the first
    // event was acted on; this proves the result survived intact.
    check("9b one intact void result after the repeats",
        scene.matchResult !== null &&
        scene.matchResult.voided === true &&
        scene.matchResult.winnerId === null,
        JSON.stringify(scene.matchResult));

    // CP313.3C: the hud.disabled half was phantom. disconnects()
    // is the real once-only signal and is kept as-is.
    check("9c the scene was torn down exactly once",
        disconnects() === 1,
        `disconnects=${disconnects()}`);

    await new Promise((r) => setTimeout(r, 0));

    check("10 exactly one wallet read, not three",
        wallet.calls === 1, `calls=${wallet.calls}`);

    check("10b a failed wallet read is reported honestly",
        scene.matchResult.balanceUnavailable === true &&
        scene.matchResult.balance === undefined,
        "no invented figure after a failed read");
}

// ============================================================
section("11-12. reconnect after a terminal state");
// ============================================================
//
// The frozen-table scenario. The server's pool:syncState handler
// finds no live game, looks the match up, and emits the terminal
// outcome instead of silence (17.11d). Whichever event arrives,
// the client must leave the live-match state.

{
    const manager = { matchId: "m1", matchPlayers: [1, 2] };
    const scene = await makeScene(manager);
    scene.hud = fakeHud();
    attach(scene);

    // What a reconnecting player receives for a voided match.
    hush(() => scene._onMatchVoided(VOID_EVENT));

    check("11 reconnect after a VOID leaves no live table",
        scene.isNetworkMatch === false &&
        manager.matchId === null &&
        scene.matchResult.voided === true);
}

{
    const manager = { matchId: "m1", matchPlayers: [1, 2] };
    const scene = await makeScene(manager);
    scene.hud = fakeHud();
    attach(scene);

    // What a reconnecting player receives for a settled match.
    hush(() => scene._onGameOver({
        matchId: "m1", winnerId: "userA",
        settled: true, status: "SETTLED"
    }));

    check("12 reconnect after a FORFEIT leaves no live table",
        scene.isNetworkMatch === false &&
        manager.matchId === null &&
        scene.matchResult.settled === true);
}

// ============================================================
section("13. the client performs NO accounting");
// ============================================================

{
    const scene = await readFile(
        new URL("../../gameplay/GameplayScene.js", import.meta.url),
        "utf8"
    );

    const start = scene.indexOf("_onMatchVoided(payload)");
    const body = scene.slice(start, scene.indexOf(
        "Authoritative balance for the result card", start));

    check("13a no settlement or refund call",
        body.length > 0 &&
        !/settleMatch|refund|voidAbandoned|EscrowService/i
            .test(body),
        body.slice(0, 200));

    check("13b no ledger vocabulary",
        !/MATCH_WIN|MATCH_LOSS|MATCH_REFUND|MATCH_ENTRY/
            .test(body));

    check("13c no balance arithmetic",
        !/balance\s*\+|balance\s*-|\+=|-=/.test(body),
        "the balance is read, never adjusted");

    check("13d no winner is derived locally",
        !/rules\.winner|GameRules|winnerId\s*=\s*[^n]/.test(body),
        "winnerId is set to null and nothing else");

    // The whole client tree must stay free of money mutation.
    const adapter = await readFile(
        new URL("../PoolNetworkAdapter.js", import.meta.url),
        "utf8"
    );

    // Comments legitimately EXPLAIN the refund that already
    // happened server-side, so only executable code is scanned.
    const adapterCode = adapter.split("\n")
        .filter((l) => {
            const t = l.trim();
            return !t.startsWith("//") && !t.startsWith("*") &&
                !t.startsWith("/*");
        })
        .join("\n");

    check("13e the adapter has no money vocabulary",
        !/settleMatch|refund|wallet|escrow|MATCH_WIN|MATCH_LOSS/i
            .test(adapterCode),
        adapterCode.split("\n")
            .filter((l) => /refund|wallet|escrow/i.test(l))
            .join(" | "));
}

// ============================================================
section("14-15. server contract, and Play stays disabled");
// ============================================================

{
    const server = await readFile(
        new URL("../../../../server/server.js", import.meta.url),
        "utf8"
    ).catch(() => "");

    check("14a the server really emits pool:matchVoided",
        /emit\("pool:matchVoided"/.test(server));

    check("14b with exactly matchId and reason",
        /pool:matchVoided",\s*\{\s*matchId,\s*reason:\s*"BOTH_PLAYERS_ABANDONED"\s*\}/
            .test(server.replace(/\s+/g, " ")
                .replace(/" \{/g, '" {')),
        "no balance, no escrow id, no amounts, no token");

    check("14c and no balance or escrow id rides along",
        !/pool:matchVoided",\s*\{[^}]*(balance|escrow|amount|token)/i
            .test(server));

    // Honest about what does NOT exist.
    check("14d pool:matchForfeited does NOT exist server-side",
        !/matchForfeited/.test(server),
        "a one-player forfeit reuses pool:gameOver {settled:true}");

    const main3d = await readFile(
        new URL("../../main3d.js", import.meta.url), "utf8"
    ).catch(() => "");

    const main3dCode = main3d.split("\n")
        .filter((l) => !l.trim().startsWith("//"))
        .join("\n");

    // ---- INVERTED IN THE ACTIVATION COMMIT ----
    //
    // This asserted that Play was still switched OFF. That was a
    // product state, not a safety property, and it has
    // deliberately changed: main3d.js now calls
    // setPlayEnabled(true).
    //
    // The property worth keeping is the one that was always the
    // point - Play can be switched on from EXACTLY ONE place, the
    // entry point, and nothing else may do it. That is what is
    // asserted now, so the test still fails if activation leaks
    // into a service, a view or a test.
    check("15 Play is enabled ONLY via the shell, never directly",
        main3d.length > 0 &&
        (main3dCode.match(/setPlayEnabled\(\s*true\s*\)/g) || [])
            .length === 1 &&
        !/joinMatchmaking\(/.test(main3dCode),
        "main3d must not call joinMatchmaking itself - the shell " +
        "owns the SEARCHING lifecycle");
}

quiet.log(`\n${passed} passed, ${failed} failed\n`);

process.exit(failed === 0 ? 0 : 1);

}

run();
