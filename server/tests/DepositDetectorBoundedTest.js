// ============================================================
// BOUNDED DEPOSIT DETECTOR - CP656
// ============================================================
//
// Proves reconcileDepositsBounded (DepositReconciliation.js): seven
// detectors, each bounded by an explicit limit with a deterministic
// total order and LIMIT n+1, run in one READ ONLY REPEATABLE READ
// transaction with a SAVEPOINT per detector, reporting overflow and
// failure BY NAME and never producing a clean-looking result from an
// incomplete one.
//
// ---- HOW ----
// Two kinds of evidence:
//   1. A FAKE client (no real database behaviour) proves the
//      transaction protocol: the statements, the savepoints, what
//      happens after a failed query or a failed rollback, and the
//      overflow arithmetic at its boundaries. The fake models
//      PostgreSQL's rule that a failed statement ABORTS the transaction
//      until it is rolled back to a savepoint.
//   2. The REAL scratch database proves the SQL itself: ordering,
//      LIMIT n+1, determinism over unchanged data, per-detector
//      overflow, and equivalence with the unbounded detector.
//
// ---- WHAT IT IS NOT ----
// Nothing is wired: no scheduler, route or alert, and no provider is
// contacted. A capped detection is NOT exhaustive and this suite does
// not claim it is: with a backlog larger than a limit the same oldest
// rows are returned every run (no anti-join exists).
//
// ---- THE DATABASE ----
// Only the disposable scratch database, decided by the harness first:
// the process is redirected to a scratch database on the verified
// disposable server BEFORE any application module is imported, and
// scratchConnectionProof must confirm the pool is on it. Without the
// disposable-database opt-in every database claim is SKIPPED and the
// suite exits 2.

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
    checkCreateDatabasePermission,
    createScratchDatabase,
    cleanupScratchDatabase,
    migrateScratchDatabase,
    redirectProcessToScratch,
    scratchDatabaseName,
    scratchConnectionProof
} from "./support/scratchDatabase.js";
import { SEVERED_CONNECTION } from "./support/disposableDatabase.js";
import { endPool, runTeardownSteps } from "./support/suiteTeardown.js";

const ROOT = path.resolve(
    path.dirname(fileURLToPath(import.meta.url)), "..", "..");

const read = (relative) =>
    fs.readFileSync(path.join(ROOT, relative), "utf8");

let passed = 0;
let failed = 0;
let skipped = 0;

const real = { log: console.log.bind(console) };

function check(name, condition, detail = "") {

    if (condition) {
        passed += 1;
        console.log(`  PASS  ${name}`);
    } else {
        failed += 1;
        console.log(`  FAIL  ${name}${detail ? `  -> ${detail}` : ""}`);
    }

}

function skip(name, reason) {
    skipped += 1;
    real.log(`  SKIP  ${name}  ${reason}`);
}

function section(title) {
    console.log(`\n  -- ${title} --`);
}

console.log("\nBOUNDED DEPOSIT DETECTOR (CP656)\n");

let scratch = null;
let appPool = null;
let scratchCleanup = { dropped: false };
let poolEndedBeforeDrop = null;

// CP534X.33: the stand-in's module, on the no-opt-in path only.
let injection = null;

// Loaded only after the redirect.
let D = null;          // DepositReconciliation.js
let sweep = null;
let store = null;
let discrepancyStore = null;
let C = null;

let seq = 0;
const tag = () => {
    seq += 1;
    return `${seq}_${crypto.randomBytes(4).toString("hex")}`;
};

const rejects = async (fn, Type) => {
    try { await fn(); return false; } catch (e) { return e instanceof Type; }
};

// ------------------------------------------------------------
// the fake client: a PostgreSQL transaction in miniature
// ------------------------------------------------------------

/**
 * A fake pool/client. It records every statement and models the one rule
 * that matters here: after a statement FAILS, the transaction is ABORTED
 * and every statement except ROLLBACK TO SAVEPOINT / ROLLBACK is refused
 * ("current transaction is aborted") until it is rolled back to a
 * savepoint.
 *
 * `rowsFor(name, params)` returns the rows of one detector; `failOn` is a
 * set of detector indexes (1..7) whose query throws; `rollbackToFails`
 * makes ROLLBACK TO SAVEPOINT throw for the given index.
 */
function fakeDb({ rowsFor = () => [], failOn = new Set(),
    rollbackToFails = new Set(), connectFails = false, beginFails = false,
    rollbackFails = false } = {}) {

    const log = [];
    const releases = [];
    const names = D.BOUNDED_DETECTORS;

    const db = {
        log, releases,
        connect: async () => {

            if (connectFails) { throw new Error("connect refused"); }

            let aborted = false;
            let current = 0;

            return {
                query: async (text, params) => {

                    const sql = String(text).replace(/\s+/g, " ").trim();
                    log.push({ sql, params });

                    if (aborted && !/^ROLLBACK( TO SAVEPOINT .*)?$/.test(sql)) {
                        throw Object.assign(new Error(
                            "current transaction is aborted"),
                            { code: "25P02" });
                    }

                    if (sql.startsWith("BEGIN")) {
                        if (beginFails) { throw new Error("begin refused"); }
                        return { rows: [] };
                    }

                    let m = sql.match(/^SAVEPOINT deposit_detector_(\d)$/);
                    if (m) { current = Number(m[1]); return { rows: [] }; }

                    if (/^RELEASE SAVEPOINT /.test(sql)) { return { rows: [] }; }

                    m = sql.match(/^ROLLBACK TO SAVEPOINT deposit_detector_(\d)$/);
                    if (m) {
                        if (rollbackToFails.has(Number(m[1]))) {
                            throw new Error("rollback to savepoint refused");
                        }
                        aborted = false;
                        return { rows: [] };
                    }

                    if (sql === "ROLLBACK") {
                        if (rollbackFails) { throw new Error("rollback refused"); }
                        aborted = false;
                        return { rows: [] };
                    }

                    // a detector query
                    if (failOn.has(current)) {
                        aborted = true;
                        throw Object.assign(new Error("injected query failure"),
                            { code: "42703" });
                    }

                    return { rows: rowsFor(names[current - 1], params,
                        current) };

                },
                release: (arg) => releases.push(arg)
            };

        }
    };

    return db;

}

const LIMITS_ALL = (n) => D.uniformDetectorLimits(n);

/** `count` rows shaped like the detector's own row, for each detector. */
function rowsOf(name, count) {

    const rows = [];

    for (let i = 0; i < count; i += 1) {

        const id = `00000000-0000-4000-8000-${String(i + 1).padStart(12, "0")}`;

        switch (name) {
        case "CREDITED_WITHOUT_LEDGER":
            rows.push({ id, user_id: crypto.randomUUID(),
                amount: "9007199254740993" });
            break;
        case "LEDGER_WITHOUT_EVENT":
            rows.push({ id, user_id: crypto.randomUUID(),
                amount: "9223372036854775807" });
            break;
        case "DOUBLE_CREDIT":
            rows.push({ provider: "FAKE", external_id: `x${i}`, n: 2,
                any_user: crypto.randomUUID() });
            break;
        case "INTENT_CONSUMED_WITHOUT_EVENT":
            rows.push({ id, user_id: crypto.randomUUID() });
            break;
        case "AMOUNT_MISMATCH":
            rows.push({ id, user_id: crypto.randomUUID(),
                event_amount: "5000000", ledger_amount: "4000000" });
            break;
        case "USER_MISMATCH":
            rows.push({ id, event_user: crypto.randomUUID(),
                intent_user: crypto.randomUUID() });
            break;
        default:
            rows.push({ id, user_id: null, attempt_count: 12 });
        }

    }

    return rows;

}

// ------------------------------------------------------------
// real-database fixtures
// ------------------------------------------------------------

async function one(text, params = []) {
    return (await appPool.query(text, params)).rows[0];
}

async function many(text, params = []) {
    return (await appPool.query(text, params)).rows;
}

const PROVIDER = "CP656RAIL";

async function creditedEvent(external, over = {}) {
    return (await one(
        `INSERT INTO payment_events
             (provider, external_id, amount, status, user_id,
              processed_at, deposit_intent_id,
              signature_verified, finalised)
         VALUES ($1, $2, $3, 'CREDITED', $4, NOW(), $5, true, true)
         RETURNING id`,
        [PROVIDER, external, over.amount ?? 5000000,
            over.userId ?? crypto.randomUUID(),
            over.intentId ?? null])).id;
}

async function ledgerRow(external, amount = 5000000) {
    return (await one(
        `INSERT INTO wallet_transactions
             (user_id, type, amount, balance_before, balance_after,
              provider, external_id, description)
         VALUES ($1, 'DEPOSIT', $2, 0, $2, $3, $4, 'cp656 fixture')
         RETURNING id`,
        [crypto.randomUUID(), amount, PROVIDER, external])).id;
}

async function makeUser() {
    const name = `cp656_${tag()}`;
    return (await one(
        `INSERT INTO users (username, email, password_hash)
         VALUES ($1, $2, 'not-a-real-hash') RETURNING id`,
        [name, `${name}@test.invalid`])).id;
}

async function intentRow(status = "ACTIVE") {
    const userId = await makeUser();
    return (await one(
        `INSERT INTO deposit_intents
             (user_id, reference_hash, amount, expires_at, status,
              consumed_at)
         VALUES ($1, $2, 5000000, NOW() + INTERVAL '30 minutes', $3::varchar,
                 CASE WHEN $3::varchar = 'CONSUMED' THEN NOW() ELSE NULL END)
         RETURNING id`,
        [userId, crypto.randomBytes(32).toString("hex"),
            status])).id;
}

async function failedEvent(external, attempts) {
    return (await one(
        `INSERT INTO payment_events
             (provider, external_id, amount, status, attempt_count,
              received_at)
         VALUES ($1, $2, 5000000, 'FAILED', $3, NOW()) RETURNING id`,
        [PROVIDER, external, attempts])).id;
}

/** The ids, in the order the detectors must return them. */
const inOrder = async (table, ids, orderBy) => (await many(
    `SELECT id FROM ${table} WHERE id = ANY($1::uuid[])
     ORDER BY ${orderBy}`, [ids])).map((r) => r.id);

// ------------------------------------------------------------
// the suite
// ------------------------------------------------------------

async function runTests() {

    const NAMES = D.BOUNDED_DETECTORS;

    // ============================================================
    section("D1. the seven detectors and the limits");
    // ============================================================

    {
        check("D1a exactly seven detectors, in a fixed order, each " +
            "named once",
            NAMES.length === 7 && new Set(NAMES).size === 7);

        check("D1b every detector corresponds to one of the seven " +
            "deposit finding codes",
            NAMES.every((n) => D.DEPOSIT_DISCREPANCY["DEPOSIT_" + n]) &&
            Object.keys(D.DEPOSIT_DISCREPANCY).length === 7);

        check("D1c DETECTION_CAP is its own value, and the detection " +
            "outcomes are exactly three",
            D.DETECTION_CAP === "DETECTION_CAP" &&
            D.DETECTION_CAP === C.DETECTION_LIMIT.DETECTION_CAP &&
            JSON.stringify(Object.values(D.DETECTION_OUTCOME).sort()) ===
                JSON.stringify(["COMPLETE", "DETECTION_FAILED",
                    "INCOMPLETE"]));

        const ok = D.screenDetectorLimits(LIMITS_ALL(5));

        check("D1d one explicit positive integer per detector is " +
            "accepted exactly as given",
            ok.ok && NAMES.every((n) => ok.limits[n] === 5));

        const bad = [undefined, null, 0, -1, NaN, Infinity, 1.5, "5",
            true, 2147483647, 2 ** 53];
        let all = true;

        for (const v of bad) {
            for (const name of NAMES) {
                const limits = { ...LIMITS_ALL(5), [name]: v };
                all = all && D.screenDetectorLimits(limits).ok === false;
            }
        }

        check("D1e a missing, zero, negative, fractional, non-finite, " +
            "non-numeric or too-large limit for ANY detector is refused",
            all);

        check("D1f no defaults: missing detectors, an unknown detector, " +
            "no object at all, and an array are refused",
            D.screenDetectorLimits(undefined).ok === false &&
            D.screenDetectorLimits(null).ok === false &&
            D.screenDetectorLimits({}).ok === false &&
            D.screenDetectorLimits([]).ok === false &&
            D.screenDetectorLimits({ CREDITED_WITHOUT_LEDGER: 5 }).ok ===
                false &&
            D.screenDetectorLimits({ ...LIMITS_ALL(5), EXTRA: 1 }).ok ===
                false);

        const db = fakeDb();

        check("D1g invalid limits are a RangeError BEFORE any connection; " +
            "a db without connect() is a TypeError",
            await rejects(() => D.reconcileDepositsBounded({ db }),
                RangeError) &&
            await rejects(() => D.reconcileDepositsBounded({ db,
                limits: { ...LIMITS_ALL(5), DOUBLE_CREDIT: 0 } }),
                RangeError) &&
            await rejects(() => D.reconcileDepositsBounded({
                db: { query: async () => ({ rows: [] }) },
                limits: LIMITS_ALL(5) }), TypeError) &&
            db.log.length === 0);
    }

    // ============================================================
    section("D2. the transaction protocol (fake client)");
    // ============================================================

    {
        const db = fakeDb();
        const limits = { CREDITED_WITHOUT_LEDGER: 2,
            LEDGER_WITHOUT_EVENT: 3, DOUBLE_CREDIT: 4,
            INTENT_CONSUMED_WITHOUT_EVENT: 5, AMOUNT_MISMATCH: 6,
            USER_MISMATCH: 7, RETRY_EXHAUSTED: 8 };
        const r = await D.reconcileDepositsBounded({ db, limits });
        const sqls = db.log.map((e) => e.sql);

        check("D2a ONE read-only repeatable-read transaction: BEGIN " +
            "first, ROLLBACK last, nothing else outside it",
            /^BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY$/
                .test(sqls[0]) && sqls[sqls.length - 1] === "ROLLBACK" &&
            sqls.filter((s) => s.startsWith("BEGIN")).length === 1);

        const expected = [];
        for (let i = 1; i <= 7; i += 1) {
            expected.push(`SAVEPOINT deposit_detector_${i}`, "<query>",
                `RELEASE SAVEPOINT deposit_detector_${i}`);
        }

        const body = sqls.slice(1, -1).map((s) =>
            /^(SAVEPOINT|RELEASE SAVEPOINT) /.test(s) ? s : "<query>");

        check("D2b every detector runs behind its OWN savepoint: " +
            "SAVEPOINT, the query, RELEASE SAVEPOINT - seven times, in order",
            JSON.stringify(body) === JSON.stringify(expected),
            body.join(" | "));

        const queries = db.log.filter((e) =>
            !/^(BEGIN|SAVEPOINT|RELEASE|ROLLBACK)/.test(e.sql));

        check("D2c each detector query has ORDER BY ... and a " +
            "parameterized LIMIT whose value is ITS OWN limit + 1",
            queries.length === 7 && queries.every((q, i) =>
                /ORDER BY .+ LIMIT \$\d::int$/.test(q.sql) &&
                q.params[q.params.length - 1] === limits[NAMES[i]] + 1),
            JSON.stringify(queries.map((q) => q.params)));

        check("D2d every ORDER BY ends in a UNIQUE tie-breaker: the row " +
            "id for six detectors and the group key for the seventh",
            queries.every((q, i) => NAMES[i] === "DOUBLE_CREDIT"
                ? /ORDER BY provider ASC, external_id ASC LIMIT/.test(q.sql)
                : /ORDER BY .*\b(e|t|i)?\.?id ASC(, t\.id ASC)? LIMIT/.test(
                    q.sql)),
            queries.map((q) => q.sql.match(/ORDER BY .+ LIMIT/)[0]).join(" | "));

        check("D2e a clean fake run completes: COMPLETE, nothing failed " +
            "or overflowed, seven detectors run, empty findings",
            r.detection.outcome === "COMPLETE" && r.detection.complete &&
            r.detection.failed.length === 0 &&
            r.detection.overflowed.length === 0 &&
            r.detection.detectorsRun === 7 && r.findings.length === 0 &&
            r.detection.limit === null);

        check("D2f the client is released NORMALLY (no argument) after " +
            "a clean run",
            db.releases.length === 1 && db.releases[0] === undefined);

        check("D2g the queries only ever READ: no write verb, and the " +
            "transaction is READ ONLY",
            !queries.some((q) => /\b(INSERT|UPDATE|DELETE|TRUNCATE)\b/i
                .test(q.sql)));
    }

    // ============================================================
    section("D3. overflow arithmetic (fake client)");
    // ============================================================

    {
        // exactly n, n+1, and a misbehaving n+5
        for (const [label, extra, overflowed] of [
            ["exactly n rows", 0, false], ["n+1 rows", 1, true],
            ["n+5 rows (a misbehaving server)", 5, true]]) {

            const db = fakeDb({ rowsFor: (name) => rowsOf(name, 3 + extra) });
            const r = await D.reconcileDepositsBounded({ db,
                limits: LIMITS_ALL(3) });

            check(`D3 ${label}: ${overflowed ? "every detector reports " +
                "OVERFLOW" : "no overflow"}, and at most n=3 findings ` +
                "are kept per detector",
                r.findings.length === 21 && r.checked === 21 &&
                (r.detection.overflowed.length === 7) === overflowed &&
                NAMES.every((n) => r.detection.detectors[n].returned === 3 &&
                    r.detection.detectors[n].overflow === overflowed) &&
                r.detection.complete === !overflowed,
                JSON.stringify(r.detection.overflowed));
        }

        // the extra row is dropped, not returned
        const db = fakeDb({ rowsFor: (name) => rowsOf(name, 4) });
        const r = await D.reconcileDepositsBounded({ db,
            limits: LIMITS_ALL(3) });
        const credited = r.findings.filter((f) =>
            f.code === "DEPOSIT_CREDITED_WITHOUT_LEDGER");

        check("D3a the (n+1)th row is DISCARDED: the first three are " +
            "returned in order and the fourth is not",
            credited.length === 3 &&
            credited[0].eventId.endsWith("000000000001") &&
            credited[2].eventId.endsWith("000000000003") &&
            !r.findings.some((f) => f.eventId &&
                f.eventId.endsWith("000000000004")));

        check("D3b overflow names the detector and carries DETECTION_CAP",
            r.detection.limit === "DETECTION_CAP" &&
            r.detection.outcome === "INCOMPLETE" &&
            JSON.stringify(r.detection.overflowed) === JSON.stringify(NAMES));

        // overflow in ONE detector only
        const one = fakeDb({ rowsFor: (name) =>
            rowsOf(name, name === "USER_MISMATCH" ? 4 : 1) });
        const o = await D.reconcileDepositsBounded({ db: one,
            limits: LIMITS_ALL(3) });

        check("D3c each detector reports overflow INDEPENDENTLY: only " +
            "USER_MISMATCH overflowed",
            JSON.stringify(o.detection.overflowed) ===
                '["USER_MISMATCH"]' &&
            NAMES.filter((n) => n !== "USER_MISMATCH").every((n) =>
                o.detection.detectors[n].overflow === false) &&
            o.detection.outcome === "INCOMPLETE");

        // overflow of every single detector, one at a time
        let each = true;

        for (const name of NAMES) {
            const d = fakeDb({ rowsFor: (n) => rowsOf(n, n === name ? 4 : 0) });
            const x = await D.reconcileDepositsBounded({ db: d,
                limits: LIMITS_ALL(3) });
            each = each && JSON.stringify(x.detection.overflowed) ===
                JSON.stringify([name]) && x.detection.complete === false;
        }

        check("D3d overflowing ANY ONE of the seven detectors makes " +
            "detection incomplete and names exactly that one",
            each);

        // per-detector limits really are per detector
        const mixed = fakeDb({ rowsFor: (n) => rowsOf(n, 3) });
        const m = await D.reconcileDepositsBounded({ db: mixed, limits: {
            ...LIMITS_ALL(3), AMOUNT_MISMATCH: 2 } });

        check("D3e a smaller limit for one detector overflows only that " +
            "detector (3 rows against a limit of 2), the others (3 " +
            "against 3) do not",
            JSON.stringify(m.detection.overflowed) === '["AMOUNT_MISMATCH"]' &&
            m.detection.detectors.AMOUNT_MISMATCH.returned === 2);
    }

    // ============================================================
    section("D4. failures, savepoints and the aborted transaction");
    // ============================================================

    {
        // one detector fails in the middle
        const db = fakeDb({ rowsFor: (name) => rowsOf(name, 2),
            failOn: new Set([4]) });
        const r = await D.reconcileDepositsBounded({ db,
            limits: LIMITS_ALL(5) });
        const sqls = db.log.map((e) => e.sql);

        check("D4a a detector that FAILS does not hide the others: the " +
            "three before it and the three after it all returned their " +
            "findings",
            r.findings.length === 12 &&
            r.detection.detectors.CREDITED_WITHOUT_LEDGER.ok &&
            r.detection.detectors.RETRY_EXHAUSTED.ok &&
            r.detection.detectors.INTENT_CONSUMED_WITHOUT_EVENT.ok === false,
            JSON.stringify(r.detection.failed));

        check("D4b the failure is recorded BY NAME, with its reason, and " +
            "detection is INCOMPLETE - not COMPLETE, not DETECTION_FAILED",
            JSON.stringify(r.detection.failed) ===
                '["INTENT_CONSUMED_WITHOUT_EVENT"]' &&
            r.detection.detectors.INTENT_CONSUMED_WITHOUT_EVENT.failure ===
                "QUERY_FAILED" &&
            r.detection.outcome === "INCOMPLETE" &&
            r.detection.complete === false && r.detection.detectorsRun === 6);

        const rollbackAt = sqls.indexOf(
            "ROLLBACK TO SAVEPOINT deposit_detector_4");
        const nextSavepoint = sqls.indexOf("SAVEPOINT deposit_detector_5");

        check("D4c the failed detector was rolled back to ITS savepoint " +
            "and the NEXT detector's savepoint came after - the fake " +
            "refuses every other statement while the transaction is " +
            "aborted, so the later detectors ran only because of it",
            rollbackAt > 0 && nextSavepoint > rollbackAt &&
            r.detection.detectors.AMOUNT_MISMATCH.ok &&
            r.detection.detectors.USER_MISMATCH.ok);

        check("D4d the transaction ended with ROLLBACK and the client " +
            "was released normally",
            sqls[sqls.length - 1] === "ROLLBACK" &&
            db.releases.length === 1 && db.releases[0] === undefined);
    }

    {
        // EVERY detector fails
        const db = fakeDb({ failOn: new Set([1, 2, 3, 4, 5, 6, 7]) });
        const r = await D.reconcileDepositsBounded({ db,
            limits: LIMITS_ALL(5) });

        check("D4e ALL seven detectors failing is DETECTION_FAILED: no " +
            "findings, all seven named, nothing complete",
            r.detection.outcome === "DETECTION_FAILED" &&
            r.detection.failed.length === 7 && r.findings.length === 0 &&
            r.detection.detectorsRun === 0 && r.detection.complete === false);
    }

    {
        // the rollback to savepoint itself fails
        const db = fakeDb({ rowsFor: (name) => rowsOf(name, 1),
            failOn: new Set([3]), rollbackToFails: new Set([3]) });
        const r = await D.reconcileDepositsBounded({ db,
            limits: LIMITS_ALL(5) });
        const sqls = db.log.map((e) => e.sql);

        check("D4f when the ROLLBACK TO SAVEPOINT itself fails the " +
            "transaction cannot continue: detectors 1 and 2 keep their " +
            "findings, 3 failed, and 4 to 7 are reported NOT_RUN - not " +
            "skipped silently, not clean",
            r.detection.detectors.CREDITED_WITHOUT_LEDGER.ok &&
            r.detection.detectors.LEDGER_WITHOUT_EVENT.ok &&
            r.detection.detectors.DOUBLE_CREDIT.failure === "QUERY_FAILED" &&
            ["INTENT_CONSUMED_WITHOUT_EVENT", "AMOUNT_MISMATCH",
                "USER_MISMATCH", "RETRY_EXHAUSTED"].every((n) =>
                r.detection.detectors[n].failure === "NOT_RUN" &&
                r.detection.detectors[n].ok === false) &&
            r.detection.outcome === "INCOMPLETE" && r.findings.length === 2,
            JSON.stringify(r.detection.failed));

        check("D4g no later detector query was attempted on the unusable " +
            "transaction",
            !sqls.includes("SAVEPOINT deposit_detector_4"));

        check("D4h the unusable connection is DISCARDED: released with " +
            "the rollback error, not returned to the pool",
            db.releases.length === 1 && db.releases[0] instanceof Error);
    }

    {
        const connectFail = await D.reconcileDepositsBounded({
            db: fakeDb({ connectFails: true }), limits: LIMITS_ALL(5) });

        check("D4i a failed connect: every detector CONNECT_FAILED, " +
            "DETECTION_FAILED",
            connectFail.detection.outcome === "DETECTION_FAILED" &&
            NAMES.every((n) => connectFail.detection.detectors[n].failure ===
                "CONNECT_FAILED") && connectFail.findings.length === 0);

        const beginDb = fakeDb({ beginFails: true });
        const beginFail = await D.reconcileDepositsBounded({ db: beginDb,
            limits: LIMITS_ALL(5) });

        check("D4j a failed BEGIN: every detector TRANSACTION_FAILED, " +
            "DETECTION_FAILED, no detector query, connection discarded",
            beginFail.detection.outcome === "DETECTION_FAILED" &&
            NAMES.every((n) => beginFail.detection.detectors[n].failure ===
                "TRANSACTION_FAILED") &&
            !beginDb.log.some((e) => e.sql.startsWith("SAVEPOINT")) &&
            beginDb.releases[0] instanceof Error);

        const endDb = fakeDb({ rowsFor: (name) => rowsOf(name, 1),
            rollbackFails: true });
        const endFail = await D.reconcileDepositsBounded({ db: endDb,
            limits: LIMITS_ALL(5) });

        check("D4k a failing final ROLLBACK keeps the findings already " +
            "read (a read-only transaction wrote nothing) and discards " +
            "the connection",
            endFail.findings.length === 7 && endFail.detection.complete &&
            endDb.releases[0] instanceof Error);
    }

    // ============================================================
    section("D5. nothing incomplete is CLEAN, and findings keep their shape");
    // ============================================================

    {
        const scenarios = [
            ["a clean run", fakeDb()],
            ["one detector failed", fakeDb({ failOn: new Set([2]) })],
            ["one detector overflowed", fakeDb({ rowsFor: (n) =>
                rowsOf(n, n === "DOUBLE_CREDIT" ? 4 : 0) })],
            ["every detector failed",
                fakeDb({ failOn: new Set([1, 2, 3, 4, 5, 6, 7]) })],
            ["connect failed", fakeDb({ connectFails: true })]
        ];

        const results = [];
        for (const [, db] of scenarios) {
            results.push(await D.reconcileDepositsBounded({ db,
                limits: LIMITS_ALL(3) }));
        }

        check("D5a with NO findings at all, only the genuinely clean " +
            "run is COMPLETE; a failure or an overflow is never " +
            "reported as complete",
            results.map((r) => r.detection.complete).join(",") ===
                "true,false,false,false,false" &&
            [0, 1, 3, 4].every((i) => results[i].findings.length === 0));

        check("D5b the outcome vocabulary is exactly COMPLETE, " +
            "INCOMPLETE and DETECTION_FAILED across them",
            results.map((r) => r.detection.outcome).join(",") ===
                "COMPLETE,INCOMPLETE,INCOMPLETE,DETECTION_FAILED," +
                "DETECTION_FAILED");

        // exact strings and identity
        const db = fakeDb({ rowsFor: (name) => rowsOf(name, 1) });
        const r = await D.reconcileDepositsBounded({ db,
            limits: LIMITS_ALL(5) });
        const byCode = Object.fromEntries(r.findings.map((f) => [f.code, f]));

        check("D5c amounts stay EXACT decimal strings above 2^53 - " +
            "9007199254740993 and 9223372036854775807 - never numbers",
            byCode.DEPOSIT_CREDITED_WITHOUT_LEDGER.eventAmount ===
                "9007199254740993" &&
            byCode.DEPOSIT_LEDGER_WITHOUT_EVENT.ledgerAmount ===
                "9223372036854775807" &&
            typeof byCode.DEPOSIT_CREDITED_WITHOUT_LEDGER.eventAmount ===
                "string");

        check("D5d identities are preserved: the double credit carries " +
            "its provider, external id and row count, the user mismatch " +
            "its two users, the exhausted event its deterministic key",
            byCode.DEPOSIT_DOUBLE_CREDIT.externalProvider === "FAKE" &&
            byCode.DEPOSIT_DOUBLE_CREDIT.externalId === "x0" &&
            byCode.DEPOSIT_DOUBLE_CREDIT.rowCount === 2 &&
            byCode.DEPOSIT_USER_MISMATCH.eventUserId &&
            byCode.DEPOSIT_USER_MISMATCH.intentUserId &&
            byCode.DEPOSIT_USER_MISMATCH.userId ===
                byCode.DEPOSIT_USER_MISMATCH.intentUserId &&
            byCode.DEPOSIT_RETRY_EXHAUSTED.key ===
                "discrepancy::payment_event::" +
                byCode.DEPOSIT_RETRY_EXHAUSTED.eventId +
                "::DEPOSIT_RETRY_EXHAUSTED");

        check("D5e the findings are the unbounded detector's findings: " +
            "the same fields, frozen, with the original detail strings",
            r.findings.every((f) => Object.isFrozen(f)) &&
            byCode.DEPOSIT_AMOUNT_MISMATCH.detail ===
                "event=5000000 ledger=4000000" &&
            byCode.DEPOSIT_USER_MISMATCH.detail ===
                "event user differs from intent user" &&
            byCode.DEPOSIT_RETRY_EXHAUSTED.detail ===
                "12 attempts, ceiling 12");

        // equivalence with the unbounded detector over the SAME canned rows
        const rowsByName = Object.fromEntries(
            NAMES.map((n) => [n, rowsOf(n, 2)]));
        const canned = [
            [/SELECT e\.id, e\.user_id, e\.amount FROM payment_events e/,
                rowsByName.CREDITED_WITHOUT_LEDGER],
            [/SELECT t\.id, t\.user_id, t\.amount FROM wallet_transactions t/,
                rowsByName.LEDGER_WITHOUT_EVENT],
            [/GROUP BY provider, external_id/, rowsByName.DOUBLE_CREDIT],
            [/FROM deposit_intents i/,
                rowsByName.INTENT_CONSUMED_WITHOUT_EVENT],
            [/e\.amount <> t\.amount/, rowsByName.AMOUNT_MISMATCH],
            [/e\.user_id IS DISTINCT FROM i\.user_id/,
                rowsByName.USER_MISMATCH],
            [/attempt_count >= \$1::int/, rowsByName.RETRY_EXHAUSTED]
        ];

        const unboundedDb = { query: async (text) => {
            const sql = String(text).replace(/\s+/g, " ");
            const hit = canned.find(([p]) => p.test(sql));
            return { rows: hit[1], rowCount: hit[1].length };
        } };

        const unbounded = await D.reconcileDeposits({ db: unboundedDb });
        const bounded = await D.reconcileDepositsBounded({
            db: fakeDb({ rowsFor: (name) => rowsByName[name] }),
            limits: LIMITS_ALL(10) });

        const norm = (list) => JSON.stringify(list.map((f) =>
            JSON.stringify(f)).sort());

        check("D5f over the SAME rows the unbounded detector and the " +
            "bounded one return IDENTICAL findings - every field of " +
            "every finding",
            norm(unbounded.findings) === norm(bounded.findings) &&
            unbounded.findings.length === 14 &&
            unbounded.checked === bounded.checked,
            `${unbounded.findings.length}/${bounded.findings.length}`);
    }

    // ============================================================
    section("D6. the real SQL: order, LIMIT n+1, determinism");
    // ============================================================

    // ---- the clean, empty database first: the SQL is valid and CLEAN is reachable
    {
        const empty = await D.reconcileDepositsBounded({ db: appPool,
            limits: LIMITS_ALL(5) });

        check("D6a on an EMPTY database all seven real queries run: " +
            "COMPLETE, no findings, nothing failed or overflowed " +
            "(non-vacuity for every later claim)",
            empty.detection.outcome === "COMPLETE" &&
            empty.detection.detectorsRun === 7 &&
            empty.findings.length === 0 && empty.checked === 0 &&
            empty.detection.limit === null,
            JSON.stringify(empty.detection));

        const clean = await sweep.runDepositIncidentSweep({
            maxFindings: 10, budgetMs: 60000,
            discrepancyMaxFindings: 10, discrepancyBudgetMs: 60000,
            detect: ({ db }) => D.reconcileDepositsBounded({ db,
                limits: LIMITS_ALL(5) }),
            recordIncidents: store.recordIncidentObservationsBounded,
            recordDiscrepancies: discrepancyStore.recordReconciliationFindings,
            lookupLiveIncidents: store.listLiveIncidentActivity,
            db: appPool });

        check("D6b through the SWEEP, a complete empty detection is " +
            "CLEAN - the only way to reach it",
            clean.outcome === "CLEAN" && clean.detection.complete === true &&
            clean.detection.outcome === "COMPLETE");
    }

    // ---- seed n+3 = 7 anomalies for every detector
    const seeded = {
        CREDITED_WITHOUT_LEDGER: [], LEDGER_WITHOUT_EVENT: [],
        DOUBLE_CREDIT: [], INTENT_CONSUMED_WITHOUT_EVENT: [],
        AMOUNT_MISMATCH: [], USER_MISMATCH: [], RETRY_EXHAUSTED: []
    };

    // The unique ledger index makes a double credit impossible; lift it for
    // the length of this suite on the SCRATCH database (as
    // DepositAccountingTest does) and restore it at the end.
    await appPool.query(
        `DROP INDEX idx_wallet_transactions_external_identity`);

    for (let i = 0; i < 7; i += 1) {

        seeded.CREDITED_WITHOUT_LEDGER.push(
            await creditedEvent(`c_${i}_${tag()}`));

        seeded.LEDGER_WITHOUT_EVENT.push(
            await ledgerRow(`l_${i}_${tag()}`));

        const dbl = `d_${i}_${tag()}`;
        await creditedEvent(dbl);
        await ledgerRow(dbl);
        seeded.DOUBLE_CREDIT.push(dbl);
        await ledgerRow(dbl);

        seeded.INTENT_CONSUMED_WITHOUT_EVENT.push(
            await intentRow("CONSUMED"));

        const mm = `m_${i}_${tag()}`;
        seeded.AMOUNT_MISMATCH.push(await creditedEvent(mm));
        await ledgerRow(mm, 4000000);

        const intent = await intentRow("ACTIVE");
        const um = `u_${i}_${tag()}`;
        seeded.USER_MISMATCH.push(await creditedEvent(um,
            { intentId: intent }));
        await ledgerRow(um);

        seeded.RETRY_EXHAUSTED.push(
            await failedEvent(`r_${i}_${tag()}`, 12));

    }

    const limitsN = (n) => LIMITS_ALL(n);

    {
        const r = await D.reconcileDepositsBounded({ db: appPool,
            limits: limitsN(4) });

        check("D6c seven matching anomalies per detector with a limit " +
            "of 4: EVERY detector returned exactly 4 findings and " +
            "reported OVERFLOW",
            NAMES.every((n) => r.detection.detectors[n].returned === 4 &&
                r.detection.detectors[n].overflow === true) &&
            r.findings.length === 28 && r.detection.overflowed.length === 7 &&
            r.detection.outcome === "INCOMPLETE" &&
            r.detection.limit === "DETECTION_CAP",
            JSON.stringify(NAMES.map((n) => r.detection.detectors[n].returned)));

        const byCode = (code) => r.findings.filter((f) => f.code === code);

        const creditedExpected = (await inOrder("payment_events",
            seeded.CREDITED_WITHOUT_LEDGER, "created_at, id")).slice(0, 4);
        const ledgerExpected = (await inOrder("wallet_transactions",
            seeded.LEDGER_WITHOUT_EVENT, "created_at, id")).slice(0, 4);
        const intentExpected = (await inOrder("deposit_intents",
            seeded.INTENT_CONSUMED_WITHOUT_EVENT, "created_at, id"))
            .slice(0, 4);
        const exhaustedExpected = (await inOrder("payment_events",
            seeded.RETRY_EXHAUSTED, "received_at, id")).slice(0, 4);

        check("D6d the four returned are the FIRST four in the " +
            "documented order (oldest first, id as the tie-breaker) for " +
            "the id-ordered detectors",
            JSON.stringify(byCode("DEPOSIT_CREDITED_WITHOUT_LEDGER")
                .map((f) => f.eventId)) === JSON.stringify(creditedExpected) &&
            JSON.stringify(byCode("DEPOSIT_LEDGER_WITHOUT_EVENT")
                .map((f) => f.ledgerEntryId)) ===
                JSON.stringify(ledgerExpected) &&
            JSON.stringify(byCode(
                "DEPOSIT_INTENT_CONSUMED_WITHOUT_EVENT")
                .map((f) => f.intentId)) === JSON.stringify(intentExpected) &&
            JSON.stringify(byCode("DEPOSIT_RETRY_EXHAUSTED")
                .map((f) => f.eventId)) === JSON.stringify(exhaustedExpected));

        const doubleKeys = byCode("DEPOSIT_DOUBLE_CREDIT")
            .map((f) => f.externalId);
        const doubleExpected = [...seeded.DOUBLE_CREDIT].sort().slice(0, 4);

        check("D6e the double-credit detector returns the first four " +
            "(provider, external id) pairs in ascending order",
            JSON.stringify(doubleKeys) === JSON.stringify(doubleExpected),
            JSON.stringify(doubleKeys));

        const again = await D.reconcileDepositsBounded({ db: appPool,
            limits: limitsN(4) });

        check("D6f DETERMINISTIC: a second run over unchanged data " +
            "returns the identical findings in the identical order, and " +
            "the identical overflow",
            JSON.stringify(again.findings) === JSON.stringify(r.findings) &&
            JSON.stringify(again.detection.overflowed) ===
                JSON.stringify(r.detection.overflowed));
    }

    {
        const full = await D.reconcileDepositsBounded({ db: appPool,
            limits: limitsN(10) });

        check("D6g with a limit above the seven anomalies nothing " +
            "overflows: all seven per detector, COMPLETE",
            NAMES.every((n) => full.detection.detectors[n].returned === 7 &&
                full.detection.detectors[n].overflow === false) &&
            full.findings.length === 49 && full.detection.complete &&
            full.detection.outcome === "COMPLETE");

        const exactly = await D.reconcileDepositsBounded({ db: appPool,
            limits: limitsN(7) });

        check("D6h a limit of EXACTLY seven (the number present) is " +
            "not an overflow - the n+1 row does not exist",
            exactly.detection.overflowed.length === 0 &&
            exactly.findings.length === 49 && exactly.detection.complete);

        const six = await D.reconcileDepositsBounded({ db: appPool,
            limits: limitsN(6) });

        check("D6i a limit of six against seven IS an overflow for " +
            "all seven detectors",
            six.detection.overflowed.length === 7 &&
            six.findings.length === 42);
    }

    {
        // ONE detector bounded, the rest generous
        const one = await D.reconcileDepositsBounded({ db: appPool,
            limits: { ...limitsN(10), AMOUNT_MISMATCH: 3 } });

        check("D6j detectors overflow INDEPENDENTLY on real data: with " +
            "AMOUNT_MISMATCH at 3 and the rest at 10 only AMOUNT_MISMATCH " +
            "overflows, and the other six return all seven",
            JSON.stringify(one.detection.overflowed) ===
                '["AMOUNT_MISMATCH"]' &&
            one.detection.detectors.AMOUNT_MISMATCH.returned === 3 &&
            NAMES.filter((n) => n !== "AMOUNT_MISMATCH").every((n) =>
                one.detection.detectors[n].returned === 7));
    }

    {
        // equivalence with the unbounded detector over real rows
        const unbounded = await D.reconcileDeposits({ db: appPool });
        const bounded = await D.reconcileDepositsBounded({ db: appPool,
            limits: limitsN(100) });

        const key = (f) => `${f.code}|${f.eventId}|${f.intentId}|` +
            `${f.ledgerEntryId}|${f.externalId}`;
        const norm = (list) => JSON.stringify(list.map((f) =>
            JSON.stringify(f)).sort());

        check("D6k over the real seeded database the bounded detector " +
            "(limits far above the data) returns EXACTLY the unbounded " +
            "detector's findings - same count, same fields, every one",
            unbounded.findings.length === 49 &&
            norm(unbounded.findings) === norm(bounded.findings) &&
            new Set(bounded.findings.map(key)).size === 49,
            `${unbounded.findings.length}/${bounded.findings.length}`);

        check("D6l and the seven finding codes are all represented, " +
            "seven findings each",
            Object.values(D.DEPOSIT_DISCREPANCY).every((code) =>
                bounded.findings.filter((f) => f.code === code).length === 7));

        const big = await creditedEvent(`big_${tag()}`,
            { amount: "9007199254740993" });
        const withBig = await D.reconcileDepositsBounded({ db: appPool,
            limits: limitsN(100) });
        const bigFinding = withBig.findings.find((f) => f.eventId === big);

        check("D6m a BIGINT above 2^53 read from the real table is an " +
            "exact decimal string in the finding",
            bigFinding && bigFinding.eventAmount === "9007199254740993" &&
            typeof bigFinding.eventAmount === "string",
            JSON.stringify(bigFinding));

        await appPool.query(`DELETE FROM payment_events WHERE id = $1`,
            [big]);
    }

    // ============================================================
    section("D7. overflow and processing truncation, through the sweep");
    // ============================================================

    {
        const detect = ({ db }) => D.reconcileDepositsBounded({ db,
            limits: limitsN(4) });

        const run = (over = {}) => sweep.runDepositIncidentSweep({
            maxFindings: 1000, budgetMs: 120000,
            discrepancyMaxFindings: 1000, discrepancyBudgetMs: 120000, detect,
            recordIncidents: store.recordIncidentObservationsBounded,
            recordDiscrepancies: discrepancyStore.recordReconciliationFindings,
            lookupLiveIncidents: store.listLiveIncidentActivity,
            db: appPool, ...over });

        const a = await run();

        check("D7a every detector overflowed (limit 4 of 7) but every " +
            "returned finding was RECORDED: the sweep is INCOMPLETE, not " +
            "FINDINGS_RECORDED, with seven detectors overflowed and the " +
            "processing fields clean",
            a.outcome === "INCOMPLETE" &&
            a.detection.overflowed.length === 7 &&
            a.detection.limit === "DETECTION_CAP" &&
            a.truncated === false && a.limit === null && a.remaining === 0 &&
            a.incidents.opened === 24 && a.retryExhausted.opened === 4,
            JSON.stringify([a.outcome, a.totals]));

        const b = await run({ maxFindings: 6 });

        check("D7b detector overflow AND processing truncation together " +
            "are reported INDEPENDENTLY: detection.limit DETECTION_CAP, " +
            "top-level limit MAX_FINDINGS, and the unprocessed count " +
            "counts only findings that WERE detected",
            b.outcome === "INCOMPLETE" &&
            b.detection.limit === "DETECTION_CAP" &&
            b.limit === "MAX_FINDINGS" && b.truncated === true &&
            b.remaining === 18 && b.incidents.attempted === 6,
            JSON.stringify([b.limit, b.remaining, b.incidents.attempted]));

        const failedDetect = ({ db }) => D.reconcileDepositsBounded({
            db: fakeDb({ rowsFor: (n) => rowsOf(n, 1), failOn: new Set([2]) }),
            limits: limitsN(4) });
        const c = await sweep.runDepositIncidentSweep({
            maxFindings: 1000, budgetMs: 120000,
            discrepancyMaxFindings: 1000, discrepancyBudgetMs: 120000, detect: failedDetect,
            recordIncidents: async (list) => ({
                status: "FINDINGS_RECORDED", received: list.length,
                attempted: list.length, remaining: 0, truncated: false,
                limit: null, opened: list.length, observed: 0, recurred: 0,
                skipped: 0, failed: 0, maxFindings: 1000, budgetMs: 1,
                elapsedMs: 0 }),
            recordDiscrepancies: async (list) => ({ status: "OK",
                attempted: list.length, opened: list.length, seen: 0,
                skipped: 0, failed: 0 }),
            db: appPool });

        check("D7c a detector FAILURE (one of seven) with everything " +
            "else recorded is INCOMPLETE through the sweep, naming it",
            c.outcome === "INCOMPLETE" &&
            JSON.stringify(c.detection.failed) ===
                '["LEDGER_WITHOUT_EVENT"]' && c.detection.detectorsRun === 6);
    }

    // ---- restore the schema this suite changed
    await appPool.query(
        `DELETE FROM wallet_transactions WHERE external_id LIKE 'd\\_%'`);
    await appPool.query(
        `CREATE UNIQUE INDEX idx_wallet_transactions_external_identity
         ON wallet_transactions (provider, external_id)
         WHERE external_id IS NOT NULL`);

    {
        const restored = await one(
            `SELECT COUNT(*)::int AS n FROM pg_indexes
             WHERE indexname = 'idx_wallet_transactions_external_identity'`);

        check("D8 the unique ledger index this suite lifted on the " +
            "scratch database is RESTORED",
            restored.n === 1);
    }

}

// ------------------------------------------------------------
// the database decision, then the suite, then cleanup
// ------------------------------------------------------------

try {

    {
        const permission = await checkCreateDatabasePermission();

        if (permission.ok) {

            scratch = scratchDatabaseName();

            await createScratchDatabase(scratch);
            await migrateScratchDatabase(scratch);

            redirectProcessToScratch(scratch);

            console.log(`  scratch database : ${scratch}`);
            console.log("  production       : REFUSED");

        } else {

            Object.assign(process.env, SEVERED_CONNECTION);

            // CP534X.33: NO REDIRECT, SO NO REAL POOL. Without the
            // opt-in the redirect above never runs, and the
            // config/database.js import below would evaluate the
            // application pool from the inherited DB_* (.env's
            // server and role). The sever above replaces every
            // DB_*, and the hook below answers every import of
            // config/database.js with the in-process stand-in, so
            // no pg.Pool is built at all. Same pattern as
            // TournamentPlayabilityTest.
            injection = await import("./support/injectRejectingDatabase.js");

            console.log("  no scratch database: " + permission.reason);
            console.log("  the database claims will be SKIPPED, not passed.");

        }
    }

    if (scratch !== null) {

        appPool = (await import("../config/database.js")).default;

        section("0. the application pool is on the scratch database");

        const proof = await scratchConnectionProof(appPool, scratch);

        check("0a the APPLICATION pool is on the disposable scratch " +
            "database, on the disposable server",
            proof.ok, proof.problems.join("; "));

        if (!proof.ok) {
            throw new Error("REFUSING TO CONTINUE: the application pool " +
                "is not on the scratch database.");
        }

        C = await import("../reconciliation/DepositIncidentContract.js");
        D = await import("../reconciliation/DepositReconciliation.js");
        store = await import("../reconciliation/DepositIncidentStore.js");
        sweep = await import("../reconciliation/DepositIncidentSweep.js");
        discrepancyStore = await import(
            "../reconciliation/ReconciliationDiscrepancyStore.js");

        await runTests();

    } else {

        for (const area of [
            "D1 the seven detectors and the limits",
            "D2 the transaction protocol",
            "D3 overflow arithmetic",
            "D4 failures, savepoints and the aborted transaction",
            "D5 nothing incomplete is CLEAN",
            "D6 the real SQL",
            "D7 overflow and processing truncation through the sweep",
            "D8 the restored index"
        ]) {
            skip(area, "no disposable database - this did NOT run");
        }

    }

} finally {

    const teardown = await runTeardownSteps([
        {
            name: "end the application pool",
            run: async () => endPool(appPool)
        },
        {
            name: "drop the scratch database",
            run: async () => {
                poolEndedBeforeDrop =
                    appPool === null || appPool.ended === true;
                if (scratch !== null) {
                    scratchCleanup = await cleanupScratchDatabase(scratch);
                }
            }
        }
    ]);

    section("T. teardown");

    if (scratch !== null) {
        check("T1 the scratch database was dropped", scratchCleanup.dropped);
    } else {
        skip("T1 the scratch database was dropped",
            "no scratch database was created, so there was none to drop");
    }

    check("T2 the application pool was closed BEFORE the drop began",
        poolEndedBeforeDrop === true || poolEndedBeforeDrop === null,
        `ended=${poolEndedBeforeDrop}`);

    check("T3 every teardown step completed",
        teardown.every((step) => step.ok),
        teardown.filter((step) => !step.ok)
            .map((step) => step.name).join(", "));

}

console.log(
    `\n  ${passed} passed, ${failed} failed, ${skipped} skipped\n`
);

if (skipped > 0) {
    console.log(
        "  NOTE: skipped assertions did NOT run and must not be " +
        "reported as passing.\n");
}

process.exit(failed > 0 ? 1 : (skipped > 0 ? 2 : 0));
