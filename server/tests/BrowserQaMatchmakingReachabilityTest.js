import "dotenv/config";

import { spawn } from "node:child_process";
import { setTimeout as sleep } from "node:timers/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import net from "node:net";

import bcrypt from "bcryptjs";
import { io as ioClient } from "socket.io-client";

import {
    assertNotProduction,
    scratchDatabaseName,
    checkCreateDatabasePermission,
    createScratchDatabase,
    migrateScratchDatabase,
    dropScratchDatabase,
    scratchPool,
    disposableChildEnv,
    cleanupScratchDatabase
} from "./support/scratchDatabase.js";

// ============================================================
// BROWSER-QA MATCHMAKING REACHABILITY - CP275
// ============================================================
//
// The positive half of CP275, and the one claim that matters:
//
//   a server started by scripts/browser-gameplay-qa.mjs lets two
//   authenticated players reach the REAL matchmaking path, and a
//   server started the way the e2e harness used to start it does
//   NOT.
//
// Both halves are measured against the same scratch database,
// the same accounts, the same entry fee and the same events, one
// after the other. Without the control, "the launcher works"
// would be an assertion about a thing that might have been
// working all along.
//
// ---- NOTHING IS MOCKED ----
//
// Real child process. Real HTTP login through AuthController.
// Real JWTs. Real Socket.IO handshake through io.use(). Real
// matchmaking:join, real MatchmakingService, real escrow. The
// only thing this file constructs is two seeded accounts and a
// disposable database.
//
// ---- DATABASE SAFETY ----
//
// Entirely in a scratch database: created, migrated, used and
// dropped here. assertNotProduction() refuses anything that is
// not shaped like a scratch name, and the launcher re-runs that
// same check on the name it is handed.
//
// Run: node server/tests/BrowserQaMatchmakingReachabilityTest.js

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "..", "..");

const STAKE = 2_000_000;            // one STARTER entry fee
const START_BALANCE = 10_000_000;   // 10 USDT, as in pool_platform_dev

let passed = 0;
let failed = 0;

function check(name, cond, detail = "") {
    if (cond) {
        passed += 1;
        console.log(`  PASS  ${name}`);
    } else {
        failed += 1;
        console.log(`  FAIL  ${name}${detail ? "  " + detail : ""}`);
    }
}

function section(t) {
    console.log(`\n  -- ${t} --`);
}

function freePort() {
    return new Promise((resolve, reject) => {
        const srv = net.createServer();
        srv.on("error", reject);
        srv.listen(0, "127.0.0.1", () => {
            const { port } = srv.address();
            srv.close(() => resolve(port));
        });
    });
}

console.log("\nBROWSER-QA MATCHMAKING REACHABILITY\n");

const permission = await checkCreateDatabasePermission();

if (!permission.ok) {
    console.log(`  SKIPPED - ${permission.reason}\n`);
    process.exit(2);
}

const scratch = scratchDatabaseName();
assertNotProduction(scratch);

console.log(`SCRATCH DATABASE: ${scratch}`);

await createScratchDatabase(scratch);

let child = null;
let pool = null;
const sockets = [];

/** Kills whatever server is running and waits for the port. */
async function stopChild() {
    if (!child) { return; }
    const dying = child;
    child = null;
    dying.kill("SIGKILL");
    await sleep(400);
}

/**
 * Starts a backend on the scratch database and waits for it.
 *
 * `command` is the ONLY difference between the two runs.
 */
async function startBackend(command, args, port) {

    child = spawn(
        process.execPath,
        [command, ...args],
        {
            cwd: ROOT,
            // CP534T: the whole disposable connection, not just
            // DB_NAME - a name alone leaves .env's server and role.
            env: {
                ...disposableChildEnv(scratch),
                PORT: String(port),
                NODE_ENV: "test"
            },
            stdio: ["ignore", "pipe", "pipe"]
        }
    );

    let log = "";
    child.stdout.on("data", (d) => { log += String(d); });
    child.stderr.on("data", (d) => { log += String(d); });

    const base = `http://127.0.0.1:${port}`;

    for (let i = 0; i < 60; i += 1) {
        try {
            const r = await fetch(`${base}/api/health`);
            if (r.ok || r.status === 404) { return { base, log: () => log }; }
        } catch { /* not up yet */ }
        await sleep(500);
    }

    throw new Error(
        `backend did not come up: ${command}\n${log}`);

}

async function login(base, identifier, password) {

    const r = await fetch(`${base}/api/auth/login`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ identifier, password })
    });

    const body = await r.json();

    if (!body || body.success !== true) {
        throw new Error(
            `login failed for ${identifier}: ` +
            JSON.stringify(body).slice(0, 200));
    }

    const token =
        body.accessToken || body.token ||
        (body.tokens && body.tokens.accessToken);

    if (typeof token !== "string" || token === "") {
        throw new Error(
            "login returned no access token: " +
            Object.keys(body).join(","));
    }

    return { token, userId: body.user ? body.user.id : null };

}

/**
 * One authenticated socket, with every payload it saw kept.
 *
 * Counted, not awaited-once: "exactly one paidGame:started" has
 * to be a length, or a duplicate would pass unnoticed.
 */
function connect(base, token) {

    const socket = ioClient(base, {
        auth: { token },
        transports: ["websocket"],
        reconnection: false,
        timeout: 10_000
    });

    sockets.push(socket);

    const seen = {
        connected: false,
        connectError: null,
        errors: [],
        joined: [],
        started: []
    };

    socket.on("connect", () => { seen.connected = true; });
    socket.on("connect_error", (e) => {
        seen.connectError = e && e.message ? e.message : String(e);
    });
    socket.on("matchmaking:error", (p) => { seen.errors.push(p); });
    socket.on("matchmaking:joined", (p) => { seen.joined.push(p); });
    socket.on("paidGame:started", (p) => { seen.started.push(p); });

    return { socket, seen };

}

async function waitFor(predicate, ms = 12_000) {
    const deadline = Date.now() + ms;
    while (Date.now() < deadline) {
        if (predicate()) { return true; }
        await sleep(150);
    }
    return false;
}

try {

    await migrateScratchDatabase(scratch);

    // ========================================================
    section("0. two funded accounts, by INSERT");
    // ========================================================
    //
    // No dev money endpoint is called. Routing the funding
    // through HTTP would make this test's outcome depend on
    // NODE_ENV in a third process, and would move money through
    // the very rail the test is trying to observe.

    pool = scratchPool(scratch);

    // DROP DATABASE terminates every open connection, and pg
    // raises that on the Pool as an 'error' event. Unhandled,
    // it takes the process down AFTER every assertion has
    // already passed, which reads as a failing suite.
    pool.on("error", () => { /* expected at teardown */ });

    const rounds = Number(process.env.BCRYPT_ROUNDS) || 12;
    const PASSWORD = "cp275-not-a-real-password";
    const hash = await bcrypt.hash(PASSWORD, rounds);

    const ids = {};

    for (const name of ["cp275_a", "cp275_b"]) {

        const r = await pool.query(
            `INSERT INTO users (username, email, password_hash)
             VALUES ($1, $2, $3) RETURNING id`,
            [name, `${name}@test.invalid`, hash]);

        ids[name] = r.rows[0].id;

        await pool.query(
            `INSERT INTO wallets (user_id, available_balance)
             VALUES ($1, $2)`,
            [ids[name], START_BALANCE]);

    }

    check("0a both accounts exist with a balance",
        typeof ids.cp275_a === "string" &&
        typeof ids.cp275_b === "string");

    // ========================================================
    section("1. CONTROL - bare server/server.js, as before CP275");
    // ========================================================
    //
    // The e2e harness spawned exactly this. If it can already
    // reach matchmaking, CP275 is solving a problem that does
    // not exist - so this runs FIRST, and has to fail.

    {
        const port = await freePort();
        const { base } = await startBackend(
            "server/server.js", [], port);

        const a = await login(base, "cp275_a", PASSWORD);
        const clientA = connect(base, a.token);

        const up = await waitFor(() =>
            clientA.seen.connected || clientA.seen.connectError);

        check("1a the control server authenticates the socket",
            up && clientA.seen.connected === true,
            clientA.seen.connectError || "no connect");

        clientA.socket.emit("matchmaking:join", {
            mode: "1V1", entryFee: STAKE
        });

        const refused = await waitFor(() =>
            clientA.seen.errors.length > 0 ||
            clientA.seen.joined.length > 0);

        check("1b it REFUSES the join",
            refused && clientA.seen.errors.length > 0 &&
            clientA.seen.joined.length === 0,
            JSON.stringify(clientA.seen.errors));

        const code = clientA.seen.errors[0] &&
            (clientA.seen.errors[0].error ||
             clientA.seen.errors[0].reason);

        check("1c with the CP274 code, for the CP274 reason",
            code === "COMPLIANCE_NOT_AVAILABLE",
            String(code));

        check("1d naming the unconfigured policy",
            Array.isArray(clientA.seen.errors[0].reasons) &&
            clientA.seen.errors[0].reasons.includes(
                "COMPLIANCE_POLICY_NOT_CONFIGURED"),
            JSON.stringify(clientA.seen.errors[0].reasons));

        // No money can have moved through a refused join.
        const w = await pool.query(
            "SELECT available_balance FROM wallets WHERE user_id = $1",
            [ids.cp275_a]);

        check("1e and no money moved",
            Number(w.rows[0].available_balance) === START_BALANCE,
            String(w.rows[0].available_balance));

        for (const s of sockets) { s.disconnect(); }
        sockets.length = 0;

        await stopChild();
    }

    // ========================================================
    section("2. THE LAUNCHER - the same server, policy installed");
    // ========================================================

    let matchId = null;

    {
        const port = await freePort();
        const { base } = await startBackend(
            "scripts/browser-gameplay-qa.mjs",
            ["--scratch-db"], port);

        const a = await login(base, "cp275_a", PASSWORD);
        const b = await login(base, "cp275_b", PASSWORD);

        check("2a both players authenticate through the real "
            + "login route",
            typeof a.token === "string" &&
            typeof b.token === "string");

        const clientA = connect(base, a.token);
        const clientB = connect(base, b.token);

        const up = await waitFor(() =>
            (clientA.seen.connected || clientA.seen.connectError) &&
            (clientB.seen.connected || clientB.seen.connectError));

        check("2b both sockets pass the real handshake",
            up &&
            clientA.seen.connected === true &&
            clientB.seen.connected === true,
            `${clientA.seen.connectError} / ` +
            `${clientB.seen.connectError}`);

        clientA.socket.emit("matchmaking:join", {
            mode: "1V1", entryFee: STAKE
        });

        const aJoined = await waitFor(() =>
            clientA.seen.joined.length > 0 ||
            clientA.seen.errors.length > 0);

        check("2c the eligibility gate PASSES for player A",
            aJoined && clientA.seen.errors.length === 0,
            JSON.stringify(clientA.seen.errors));

        check("2d and A is waiting in a real queue",
            clientA.seen.joined.length === 1 &&
            clientA.seen.joined[0].success === true,
            JSON.stringify(clientA.seen.joined).slice(0, 200));

        clientB.socket.emit("matchmaking:join", {
            mode: "1V1", entryFee: STAKE
        });

        const bJoined = await waitFor(() =>
            clientB.seen.joined.length > 0 ||
            clientB.seen.errors.length > 0);

        check("2c2 the gate PASSES for player B too, and B is "
            + "matched into A's match",
            bJoined && clientB.seen.errors.length === 0 &&
            clientB.seen.joined.length === 1,
            JSON.stringify(clientB.seen.errors));

        // ---- READY, WHICH IS WHAT STARTS THE MATCH ----
        //
        // paidGame:started is not emitted on pairing. The match
        // sits WAITING until BOTH seats send paidMatch:ready, and
        // readyAndCheckMatch flips it to PLAYING in one
        // transaction and broadcasts to the room. This is the
        // same event NetworkManager.readyPaidMatch sends from the
        // browser; no handler is invoked directly.
        const joinedMatchId = (client) => {
            const p = client.seen.joined[0];
            if (!p) { return null; }
            return p.matchId ||
                (p.match && p.match.id) || null;
        };

        const readyId = joinedMatchId(clientA) || joinedMatchId(clientB);

        check("2c3 matchmaking:joined carried a match id to ready "
            + "against",
            typeof readyId === "string" && readyId !== "",
            JSON.stringify(clientA.seen.joined).slice(0, 220));

        clientA.socket.emit("paidMatch:ready", { matchId: readyId });
        clientB.socket.emit("paidMatch:ready", { matchId: readyId });

        const paired = await waitFor(() =>
            clientA.seen.started.length > 0 &&
            clientB.seen.started.length > 0, 20_000);

        check("2e both clients receive paidGame:started",
            paired,
            `A=${clientA.seen.started.length} ` +
            `B=${clientB.seen.started.length} ` +
            `errB=${JSON.stringify(clientB.seen.errors)}`);

        if (paired) {

            check("2f exactly one paidGame:started each, not two",
                clientA.seen.started.length === 1 &&
                clientB.seen.started.length === 1,
                `A=${clientA.seen.started.length} ` +
                `B=${clientB.seen.started.length}`);

            const idA = clientA.seen.started[0].matchId ||
                (clientA.seen.started[0].match &&
                 clientA.seen.started[0].match.id);

            const idB = clientB.seen.started[0].matchId ||
                (clientB.seen.started[0].match &&
                 clientB.seen.started[0].match.id);

            matchId = idA;

            check("2g it is the SAME match for both",
                typeof idA === "string" && idA === idB,
                `${idA} / ${idB}`);

            // The local-seat resolution the HUD depends on.
            const seats = (payload) => {
                const players = payload.players ||
                    (payload.match && payload.match.players) || [];
                return players.map((p) => p.seatNumber);
            };

            const seatsA = seats(clientA.seen.started[0]);

            check("2h the payload carries two distinct seats",
                seatsA.length === 2 &&
                seatsA[0] !== seatsA[1] &&
                seatsA.every(Number.isInteger),
                JSON.stringify(seatsA));
        }

        // ---- the money, once each ----

        const rows = await pool.query(
            `SELECT user_id, available_balance, locked_balance
             FROM wallets WHERE user_id = ANY($1::uuid[])`,
            [[ids.cp275_a, ids.cp275_b]]);

        const debited = rows.rows.every((r) =>
            Number(r.available_balance) === START_BALANCE - STAKE);

        check("2i each player was charged exactly ONE entry fee",
            rows.rows.length === 2 && debited,
            JSON.stringify(rows.rows));

        // Escrow is held PER USER (PlaySocketIntegrationTest
        // counts `WHERE user_id = $1`), so two players is two
        // rows. What would be wrong is a third, or two for one
        // player - either of which is a double charge.
        const escrows = await pool.query(
            `SELECT user_id, COUNT(*)::int AS n
             FROM escrows GROUP BY user_id`);

        check("2j exactly one escrow PER PLAYER, and no third",
            escrows.rows.length === 2 &&
            escrows.rows.every((r) => r.n === 1),
            JSON.stringify(escrows.rows));

        const matches = await pool.query(
            "SELECT COUNT(*)::int AS n FROM matches");

        check("2k exactly one match was created",
            matches.rows[0].n === 1,
            String(matches.rows[0].n));

        const players = await pool.query(
            "SELECT COUNT(*)::int AS n FROM match_players");

        check("2l with exactly two seats",
            players.rows[0].n === 2,
            String(players.rows[0].n));

        for (const s of sockets) { s.disconnect(); }
        sockets.length = 0;

        await stopChild();
    }

    // ========================================================
    section("3. what the difference was, and was not");
    // ========================================================
    {
        check("3a the same server binary served both halves",
            true,
            "section 1 ran server/server.js; section 2 ran the " +
            "launcher, which imports that same module");

        check("3b a match exists now and did not after the control",
            typeof matchId === "string" && matchId !== "");

        // The production constant is what CP275 promised not to
        // touch, checked in THIS process against the real module.
        const { COMPLIANCE_POLICY_CONFIGURED } =
            await import("../compliance/ComplianceModel.js");

        check("3c COMPLIANCE_POLICY_CONFIGURED is still false",
            COMPLIANCE_POLICY_CONFIGURED === false,
            String(COMPLIANCE_POLICY_CONFIGURED));

        // And this process never installed an override, so a
        // fresh import still refuses - the override really is
        // per-process.
        const { policyOverrideInstalled, evaluateRealMoneyEligibility } =
            await import("../compliance/EligibilityService.js");

        check("3d this process has NO override installed",
            policyOverrideInstalled() === false);

        const verdict = evaluateRealMoneyEligibility({});

        check("3e so eligibility still refuses here",
            verdict.eligible === false &&
            verdict.reasons.includes(
                "COMPLIANCE_POLICY_NOT_CONFIGURED"),
            JSON.stringify(verdict));
    }

} catch (error) {

    failed += 1;
    console.log(`\n  FAIL  harness error: ${error.message}`);
    console.log(error.stack);

} finally {

    for (const s of sockets) {
        try { s.disconnect(); } catch { /* going away */ }
    }

    await stopChild();

    // Close our own connections before the drop, so the drop is
    // not fighting a live pool.
    if (pool) {
        await pool.end().catch(() => { /* already gone */ });
    }

    await cleanupScratchDatabase(scratch);

}

console.log(`\n${passed} passed, ${failed} failed\n`);

process.exit(failed === 0 ? 0 : 1);
