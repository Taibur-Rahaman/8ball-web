// ============================================================
// MATCHMAKING ERROR PAYLOAD - WHAT ACTUALLY CROSSES THE SOCKET
// ============================================================
//
// CP165, closing L-1.
//
// Two catch blocks in server.js emitted `{ message: error.message }`
// to the browser. Everything thrown inside them travelled with it:
// MatchService's domain errors, and any pg failure raised in the
// same transaction - constraint names, relation names, connection
// detail.
//
// ---- WHY THIS IS AN INTEGRATION TEST AND NOT A UNIT ONE ----
//
// A helper that returns "SERVER_ERROR" proves nothing about what
// server.js emits. The only assertion worth making is on the
// object a REAL socket.io-client receives from the REAL handler,
// so this drives the actual server: real JWT, real handshake,
// real matchmaking:join, real throw, real emit.
//
// The error is forced without corrupting anything: a wallet with
// ZERO balance joining a permitted stake makes
// MatchService.joinPaidMatch throw "Insufficient USDT balance."
// with code INSUFFICIENT_BALANCE, which lands in the join
// handler's catch - the first of the two sites. Since audit fix
// batch 2 that stable code (and only it) crosses the socket;
// the message and every internal detail still must not. No
// fixture is damaged and the failure is deterministic.
//
// ---- DATABASE SAFETY ----
// Disposable scratch database. redirectProcessToScratch runs
// before any application import. Dropped in `finally`.
//
// ---- SKIP IS NOT PASS ----
// With no PostgreSQL reachable this exits 2 having run NO
// assertions.
//
// Run: node server/tests/MatchmakingErrorPayloadTest.js

import "dotenv/config";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import pg from "pg";
import { io as ioClient } from "socket.io-client";

import {
    assertNotProduction,
    scratchDatabaseName,
    checkCreateDatabasePermission,
    createScratchDatabase,
    migrateScratchDatabase,
    dropScratchDatabase,
    redirectProcessToScratch,
    originalDatabaseName,
    disposableConnection,
    cleanupScratchDatabase
} from "./support/scratchDatabase.js";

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

const REPO_ROOT = path.resolve(
    path.dirname(fileURLToPath(import.meta.url)), "..", "..");

const STAKE = 2_000_000;

/**
 * Anything that must never appear in a socket payload.
 *
 * The first is the exact string MatchService.js:322-324 throws and
 * that this test provably triggers. The rest are the shapes a pg
 * failure in the same transaction produces.
 */
const POISON = [
    // The stable INSUFFICIENT_BALANCE code is EXPECTED now
    // (audit fix batch 2) - it is a code, not a leak. The
    // message text and every internal detail stay poison.
    "Insufficient USDT",
    "wallet",
    "escrow",
    "locked",
    "duplicate key",
    "constraint",
    "relation",
    "SELECT",
    "INSERT",
    "UPDATE",
    "ECONNREFUSED",
    "at Object",
    ".js:",
    "node_modules",
    "/srv/",
    "C:\\",
    "pool_platform"
];

/** Does a serialised payload contain anything it should not? */
function leaksIn(payload) {

    const text = JSON.stringify(payload || null);

    return POISON.filter(
        (p) => text.toLowerCase().includes(p.toLowerCase()));

}

console.log("\nMATCHMAKING ERROR PAYLOAD\n");

// ============================================================
// PRE-FLIGHT - before ANY application module is loaded
// ============================================================

const productionName = originalDatabaseName();

const permission = await checkCreateDatabasePermission();

if (!permission.ok) {

    console.log(`  SKIPPED - ${permission.reason}`);
    console.log(
        "\n  NO payload assertion in this file ran.\n" +
        "  This is SKIPPED, not PASS. No claim about what the\n" +
        "  server emits on a matchmaking failure is supported\n" +
        "  by this run.\n");

    process.exit(2);

}

const scratch = scratchDatabaseName();

assertNotProduction(scratch);

console.log(`  scratch database : ${scratch}`);
console.log("  production       : REFUSED\n");

await createScratchDatabase(scratch);

let harness = null;
let db = null;
const sockets = [];

try {

    await migrateScratchDatabase(scratch);

    // MUST precede every application import below.
    redirectProcessToScratch(scratch);

    // CP222. Eligibility now guards matchmaking:join; this suite
    // exercises the acceptance path, so it installs an approved
    // policy for its own process. See support/compliancePolicy.js.
    await (await import("./support/compliancePolicy.js"))
        .allowRealMoneyForTests();

    process.env.POOL_SERVER_NO_AUTOSTART = "1";

    const serverModule = await import("../server.js");
    const AuthService =
        (await import("../services/AuthService.js")).default;

    db = new pg.Pool({
        ...disposableConnection(),
        database: scratch,
        connectionTimeoutMillis: 5000
    });

    // ========================================================
    section("0. pointed at the scratch database");
    // ========================================================

    {
        const where = await db.query(
            "SELECT current_database() AS db");

        check("0a this test's pool is on the scratch database",
            where.rows[0].db === scratch, where.rows[0].db);

        check("0b DB_NAME no longer names production",
            process.env.DB_NAME === scratch &&
            process.env.DB_NAME !== productionName,
            process.env.DB_NAME);

        const appPool =
            (await import("../config/database.js")).default;

        const appWhere = await appPool.query(
            "SELECT current_database() AS db");

        check("0c the APPLICATION's pool is on it too",
            appWhere.rows[0].db === scratch,
            `${appWhere.rows[0].db} - if this says ` +
            `"${productionName}" the redirect came too late`);
    }

    harness = await serverModule.startServer({
        port: 0,
        startSweeps: false
    });

    const BASE = `http://127.0.0.1:${harness.port}`;

    check("0d the server is listening on an ephemeral port",
        harness.port > 0 && harness.port !== 3000,
        String(harness.port));

    // --------------------------------------------------------
    // helpers
    // --------------------------------------------------------

    let seq = 0;

    async function makeUser(balance) {

        seq += 1;

        const username = `mep_${seq}_${Date.now()}`.slice(0, 30);

        const r = await db.query(
            `INSERT INTO users (username, email, password_hash)
             VALUES ($1, $2, 'x') RETURNING id`,
            [username, `${username}@t.invalid`]);

        const id = r.rows[0].id;

        await db.query(
            `INSERT INTO wallets (user_id, available_balance)
             VALUES ($1, $2)`, [id, balance]);

        return { id, username };

    }

    const token = (user) => AuthService._signAccessToken({
        id: user.id, username: user.username
    });

    function connect(user) {

        return new Promise((resolve, reject) => {

            const s = ioClient(BASE, {
                auth: { token: token(user) },
                transports: ["websocket"],
                reconnection: false,
                forceNew: true
            });

            sockets.push(s);

            s.on("connect", () => resolve(s));
            s.on("connect_error", reject);

            setTimeout(
                () => reject(new Error("connect timed out")), 8000);

        });

    }

    /** Resolves with the FIRST payload for `event`. */
    function once(socket, event, ms = 8000) {

        return new Promise((resolve, reject) => {

            const timer = setTimeout(
                () => reject(new Error(`${event} timed out`)), ms);

            socket.once(event, (payload) => {
                clearTimeout(timer);
                resolve(payload);
            });

        });

    }

    // ========================================================
    section("A. an INTERNAL failure on matchmaking:join");
    // ========================================================
    //
    // Zero balance, permitted stake. joinPaidMatch throws, the
    // join handler catches, and whatever it emits is what a
    // browser would receive.

    const broke = await makeUser(0);
    const sBroke = await connect(broke);

    const waitError = once(sBroke, "matchmaking:error");

    sBroke.emit("matchmaking:join", {
        mode: "1V1",
        entryFee: STAKE
    });

    const payload = await waitError;

    check("A1 the real handler emitted matchmaking:error",
        payload !== null && typeof payload === "object",
        JSON.stringify(payload));

    check("A2 it carries the stable INSUFFICIENT_BALANCE code, "
        + "not flattened SERVER_ERROR (audit fix batch 2)",
        payload.code === "INSUFFICIENT_BALANCE",
        JSON.stringify(payload));

    check("A3 and reason INSUFFICIENT_BALANCE - the field the "
        + "client actually reads",
        payload.reason === "INSUFFICIENT_BALANCE",
        JSON.stringify(payload));

    // ---- THE ASSERTION THIS FILE EXISTS FOR ----
    check("A4 there is NO message key at all",
        !Object.prototype.hasOwnProperty.call(payload, "message"),
        JSON.stringify(payload));

    check("A5 nor a stack, error object or detail",
        !Object.prototype.hasOwnProperty.call(payload, "stack") &&
        !Object.prototype.hasOwnProperty.call(payload, "detail") &&
        typeof payload.error !== "object",
        JSON.stringify(payload));

    check("A6 NOT ONE poison string appears in the serialised "
        + "payload",
        leaksIn(payload).length === 0,
        JSON.stringify(leaksIn(payload)));

    check("A7 the payload carries ONLY the two code fields",
        JSON.stringify(Object.keys(payload).sort()) ===
            JSON.stringify(["code", "reason"]),
        JSON.stringify(Object.keys(payload)));

    // ---- A8: NON-VACUITY ----
    //
    // A6 passes trivially if the throw never happened. Prove the
    // error was real by proving the join did NOT succeed: no
    // match, no escrow, and the wallet untouched.
    {
        const matches = await db.query(
            `SELECT COUNT(*)::int AS n FROM match_players
             WHERE user_id = $1`, [broke.id]);

        const escrows = await db.query(
            `SELECT COUNT(*)::int AS n FROM escrows
             WHERE user_id = $1`, [broke.id]);

        const wallet = await db.query(
            `SELECT available_balance, locked_balance
             FROM wallets WHERE user_id = $1`, [broke.id]);

        check("A8 the join genuinely failed - no seat taken",
            matches.rows[0].n === 0, String(matches.rows[0].n));

        check("A8b no escrow was created",
            escrows.rows[0].n === 0, String(escrows.rows[0].n));

        check("A8c and the wallet is untouched at zero",
            String(wallet.rows[0].available_balance) === "0" &&
            String(wallet.rows[0].locked_balance) === "0",
            JSON.stringify(wallet.rows[0]));
    }

    check("A9 the poison list would catch a leak if one occurred",
        leaksIn({ message: "Insufficient USDT balance. wallet" })
            .length > 0,
        "A6 is vacuous - the detector does not bite");

    // ========================================================
    section("B. a KNOWN domain code still keeps its meaning");
    // ========================================================
    //
    // The cancel handler has always been right: it logs the error
    // and emits a fixed code. Sanitising the other two must not
    // have flattened this one into SERVER_ERROR.

    {
        const player = await makeUser(10_000_000);
        const s = await connect(player);

        const waitCancel = once(s, "matchmaking:error");

        s.emit("matchmaking:cancel", {
            matchId: "00000000-0000-4000-8000-000000000000"
        });

        const cancelPayload = await waitCancel;

        check("B1 cancelling a match that does not exist still "
            + "reports NOT_FOUND, not SERVER_ERROR",
            cancelPayload.reason === "NOT_FOUND",
            JSON.stringify(cancelPayload));

        check("B2 and leaks nothing either",
            leaksIn(cancelPayload).length === 0,
            JSON.stringify(leaksIn(cancelPayload)));

        check("B3 with no message key",
            !Object.prototype.hasOwnProperty.call(
                cancelPayload, "message"),
            JSON.stringify(cancelPayload));
    }

    // ========================================================
    section("C. the successful path is unchanged");
    // ========================================================

    {
        const funded = await makeUser(10_000_000);
        const s = await connect(funded);

        const waitJoined = once(s, "matchmaking:joined");

        s.emit("matchmaking:join", {
            mode: "1V1",
            entryFee: STAKE
        });

        const joined = await waitJoined;

        check("C1 a funded join still succeeds",
            joined && joined.success === true,
            JSON.stringify(joined));

        check("C2 and still creates the match",
            Boolean(joined.match && joined.match.id),
            JSON.stringify(joined && joined.match));

        const wallet = await db.query(
            `SELECT available_balance, locked_balance
             FROM wallets WHERE user_id = $1`, [funded.id]);

        check("C3 with the stake moved available -> locked",
            String(wallet.rows[0].locked_balance) === String(STAKE),
            JSON.stringify(wallet.rows[0]));
    }

    // ========================================================
    section("D. source: neither catch reaches for the exception");
    // ========================================================
    //
    // Supplementary to the behavioural assertions above, and the
    // only coverage of the SECOND site: paidMatch:ready's catch
    // needs a mid-ready failure that cannot be forced without
    // corrupting a live match, so it is asserted structurally
    // here and reported as a gap.

    {
        const source = fs.readFileSync(
            path.join(REPO_ROOT, "server/server.js"), "utf8");

        const emits = [
            ...source.matchAll(
                /socket\.emit\(\s*\n?\s*["'](matchmaking:error|paidMatch:error)["'][\s\S]{0,400}?\)\s*;/g)
        ].map((m) => m[0]);

        check("D0 both error emits were found in the source",
            emits.length >= 4, String(emits.length));

        const offenders = emits.filter((e) =>
            /error\.message|err\.message|error\.stack|err\.stack/
                .test(e));

        check("D1 NO matchmaking/paidMatch error emit references "
            + "the exception",
            offenders.length === 0,
            JSON.stringify(offenders.map(
                (o) => o.replace(/\s+/g, " ").slice(0, 90))));

        check("D2 the scan is not vacuous - it would catch one",
            /error\.message/.test(
                "socket.emit(\"paidMatch:error\", { message: "
                + "error.message });"),
            "D1 proves nothing");

        check("D3 paidMatch:ready's catch emits a fixed code",
            /paidMatch:error[\s\S]{0,200}code:\s*["']SERVER_ERROR["']/
                .test(source),
            "the second site was not sanitised");
    }

    // ========================================================
    section("E. production was never reachable");
    // ========================================================

    check("E1 the scratch name is not production",
        scratch !== productionName);

    check("E2 the harness still refuses production outright",
        (() => {
            try {
                assertNotProduction("pool_platform");
                return false;
            } catch {
                return true;
            }
        })());

} finally {

    for (const s of sockets) {
        try { s.close(); } catch { /* already gone */ }
    }

    if (harness && typeof harness.close === "function") {
        await harness.close({ closePool: true }).catch(() => {});
    }

    if (db) {
        await db.end().catch(() => {});
    }

    await cleanupScratchDatabase(scratch);

}

console.log(`\n  ${passed} passed, ${failed} failed\n`);

process.exitCode = failed === 0 ? 0 : 1;
