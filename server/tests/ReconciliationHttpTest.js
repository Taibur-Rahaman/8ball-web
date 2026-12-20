// ============================================================
// RECONCILIATION HTTP - REAL POSTGRESQL, REAL HTTP
// ============================================================
//
// CP189. The operator surface, driven end to end: a real router
// on a real socket, real bearer tokens, real authority rows.
//
// ---- THE ASSERTION THIS FILE EXISTS FOR ----
// The operator surface (the admin panel at /api/admin is a
// separate privileged surface with its own PLATFORM_ADMIN gate;
// this file's S3 names both). Everything it must refuse - an
// unauthenticated caller, an authenticated player, a body claiming
// an operator id, a revoked operator - is refused HERE, over the
// wire, rather than asserted about a function somebody hopes the
// route calls.
//
// ---- SKIP IS NOT PASS ----
// Section S runs everywhere. Everything else needs PostgreSQL and
// exits 2 having proved nothing about the route.
//
// Run: node server/tests/ReconciliationHttpTest.js

import "dotenv/config";

import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

import express from "express";

import {
    assertNotProduction,
    scratchDatabaseName,
    checkCreateDatabasePermission,
    createScratchDatabase,
    migrateScratchDatabase,
    dropScratchDatabase,
    redirectProcessToScratch,
    scratchPool,
    originalDatabaseName,
    scratchConnectionProof,
    cleanupScratchDatabase
} from "./support/scratchDatabase.js";
import { disposableOptInAbsent } from "./support/disposableDatabase.js";
import { endPool, runTeardownSteps } from "./support/suiteTeardown.js";
import { closeServer } from "./support/httpTestServer.js";

let passed = 0;
let failed = 0;

function check(name, condition, detail = "") {

    if (condition) {
        passed += 1;
        console.log(`  PASS  ${name}`);
    } else {
        failed += 1;
        console.log(
            `  FAIL  ${name}${detail ? "  -> " + detail : ""}`);
    }

}

function section(title) {
    console.log(`\n  -- ${title} --`);
}

const REPO_ROOT = path.resolve(
    path.dirname(fileURLToPath(import.meta.url)), "..", "..");

const read = (relative) =>
    fs.readFileSync(path.join(REPO_ROOT, relative), "utf8");

const executable = (source) => source
    .replace(/\/\*[\s\S]*?\*\//g, "\n")
    .split("\n")
    .map((line) => line.replace(/(^|[^:])\/\/.*$/, "$1"))
    .join("\n");

console.log("\nRECONCILIATION HTTP\n");

const productionName = originalDatabaseName();

const permission = await checkCreateDatabasePermission();

const scratch = scratchDatabaseName();

assertNotProduction(scratch);

// CP534X.23: NO opt-in at all is a SKIP, decided here - before the
// redirect (which refuses without it) and before any application
// module is imported. Any OTHER opt-in problem - a value that is
// not "1", a forbidden port, an opt-in from .env - is someone
// trying to opt in, and still fails closed in the redirect below.
if (disposableOptInAbsent()) {
    console.log("\n  SKIPPED - ALLOW_DISPOSABLE_TEST_DATABASE is not set; " +
        "no disposable database was named, so nothing ran.\n");
    process.exit(2);
}

redirectProcessToScratch(scratch);

// ============================================================
section("S. the route's shape, statically");
// ============================================================

const routeSource = read("server/routes/reconciliation.routes.js");
const routeCode = executable(routeSource);

const serverSource = executable(read("server/server.js"));

check("S0 the extraction is not vacuous",
    routeSource.length > 1000 &&
    routeSource.length > routeCode.length);

// ---- S1/S2 WIDENED BY CP191, AND THE CLAIM SHARPENED ----
//
// CP191 adds a FIFTH endpoint - GET /status, the operational
// read. Both assertions counted four, and both were right to fail
// rather than ignore a new route on a money-adjacent router.
//
// The count moves once, deliberately, and S2b below names the
// five so a SIXTH still fails and so a change of PATH fails too -
// a bare count would let one endpoint be swapped for another.
check("S1 every route authenticates FIRST, then authorizes",
    (() => {
        const declarations =
            routeCode.match(/router\.(get|post)\([\s\S]{0,200}?\)/g)
            || [];

        return declarations.length === 6 &&
            declarations.every((d) =>
                d.indexOf("authenticate") > -1 &&
                d.indexOf("requireReconciliationOperator") >
                    d.indexOf("authenticate"));
    })(),
    JSON.stringify(
        routeCode.match(/router\.(get|post)\("[^"]*"/g)));

// ---- S2 WIDENED BY CP195: THE AUDIT READ ----
//
// A sixth endpoint, and it is a READ of one discrepancy's
// operator history. The count moves once and S2b names all six
// by path, so a SEVENTH still fails and a swap of one for another
// still fails.
check("S2 exactly six endpoints, and no more",
    (routeCode.match(/router\.(get|post|patch|put|delete)\(/g)
        || []).length === 6 &&
    !/router\.(delete|put|patch)\(/.test(routeCode),
    JSON.stringify(
        routeCode.match(/router\.\w+\("[^"]*"/g)));

check("S2b and they are EXACTLY these six - a count alone would "
    + "let one be swapped for another",
    JSON.stringify(
        [...routeCode.matchAll(
            /router\.(get|post)\(\s*"([^"]+)"/g)]
            .map((m) => `${m[1].toUpperCase()} ${m[2]}`)) ===
        JSON.stringify([
            "GET /discrepancies",
            "GET /discrepancies/:id",
            "POST /discrepancies/:id/acknowledge",
            "POST /discrepancies/:id/resolve",
            "GET /discrepancies/:id/audit",
            "GET /status"
        ]),
    JSON.stringify([...routeCode.matchAll(
        /router\.(get|post)\(\s*"([^"]+)"/g)]
        .map((m) => `${m[1].toUpperCase()} ${m[2]}`)));

check("S2c the two additions are READS - the mutation surface is "
    + "STILL the two CP187 lifecycle actions and nothing else",
    (routeCode.match(/router\.post\(/g) || []).length === 2 &&
    /router\.get\(\s*"\/status"/.test(routeCode) &&
    /router\.get\(\s*"\/discrepancies\/:id\/audit"/
        .test(routeCode),
    "an audit surface that could write would be the thing it "
    + "exists to make impossible");

// ---- S3 RE-POINTED 13 DEC 2026, NOT RELAXED ----
//
// The second half of this check was stale: an /api/admin surface
// DOES now exist, deliberately - the admin panel
// (server/routes/admin.routes.js, mounted at /api/admin, read-mostly
// and gated by authenticate + PLATFORM_ADMIN, granted only by
// scripts/grant-admin.mjs) and the operator review of withdrawals
// (server/routes/adminWithdrawals.routes.js, mounted at
// /api/admin/withdrawals, take/paid/failed behind the same gate).
// AdminPanelTest pins both gates and the read-mostly shape. What
// S3 still guards, unchanged, is that the reconciliation router is
// mounted at /api/reconciliation - and what it now ALSO guards is
// that the admin surface is exactly those two reviewed mounts: a
// third /api/admin mount still fails here.
// RE-BASELINED 2026-12-20 (Step 214B): /api/admin/branding is
// the third reviewed mount - image/colour overrides behind
// authenticate + requirePlatformAdmin (BrandingTest pins the
// gate); a fourth /api/admin mount still fails here.
check("S3 it is mounted at /api/reconciliation - and the admin "
    + "surface is exactly the three reviewed mounts",
    /app\.use\(\s*"\/api\/reconciliation"/.test(serverSource) &&
    JSON.stringify(
        [...serverSource.matchAll(
            /app\.use\(\s*"(\/api\/admin[^"]*)"/g)]
            .map((m) => m[1]).sort()) ===
        JSON.stringify(["/api/admin", "/api/admin/branding",
            "/api/admin/withdrawals"]),
    JSON.stringify(
        [...serverSource.matchAll(
            /app\.use\(\s*"(\/api\/admin[^"]*)"/g)]
            .map((m) => m[1])));

check("S4 the handler reads NO identity or authority from the "
    + "body, query or params",
    !/req\.body\.(actorId|operatorId|userId|authority|role|isAdmin)/
        .test(routeCode) &&
    !/req\.query\.(actorId|operatorId|userId|authority|role)/
        .test(routeCode) &&
    !/req\.params\.(actorId|operatorId|userId)/.test(routeCode),
    JSON.stringify(routeCode.match(/req\.(body|query|params)\.\w+/g)));

check("S5 the ONLY body fields it reads are expectedStatus and "
    + "note",
    (() => {
        const reads = [...new Set(
            (routeCode.match(/body\.(\w+)/g) || [])
                .map((m) => m.split(".")[1]))];

        return JSON.stringify(reads.sort()) ===
            JSON.stringify(["expectedStatus", "note"]);
    })(),
    JSON.stringify(routeCode.match(/body\.\w+/g)));

check("S6 the actor is req.userId, passed as the SEPARATE FIRST "
    + "argument",
    /review\(\s*\n?\s*req\.userId,/.test(routeCode),
    "the body never gets a vote on who is acting");

check("S7 it touches no wallet, escrow, settlement or provider",
    !/WalletService|EscrowService|WithdrawalSettlementService|WithdrawalService|payoutProvider|reapPayouts/
        .test(routeSource));

check("S8 it issues no SQL of its own",
    !/INSERT\s+INTO|UPDATE\s+\w+\s+SET|DELETE\s+FROM|SELECT\s+/i
        .test(routeCode));

check("S9 no raw error.message can reach a client",
    !/json\([\s\S]{0,120}error\.message/.test(routeCode) &&
    /RECONCILIATION_FAILED/.test(routeCode),
    JSON.stringify(routeCode.match(/error\.message/g)));

check("S9b and error.message IS logged server-side - S9 is about "
    + "the response, not about losing the detail",
    /console\.error\([\s\S]{0,120}error\.message/.test(routeCode));

check("S10 the response is an allowlist, not a spread",
    /function present\(row\)/.test(routeCode) &&
    !/\.\.\.row|\.\.\.discrepancy/.test(routeCode),
    "a column added by a future migration must not appear by "
    + "accident");

check("S11 the status map is a Map - CP167: a lookup deciding "
    + "an HTTP status must inherit nothing",
    /const REFUSAL_STATUS = new Map/.test(routeCode) &&
    !/REFUSAL_STATUS\[/.test(routeCode));

check("S12 an unmapped refusal is 400, never 500",
    /REFUSAL_STATUS\.get\(reason\) \|\| 400/.test(routeCode));

const offlinePassed = passed;
const offlineFailed = failed;

if (!permission.ok) {

    console.log(`\n  SKIPPED - ${permission.reason}\n`);
    console.log(
        `  ${offlinePassed} offline assertions ran, ` +
        `${offlineFailed} failed.\n` +
        "  NO request was made. Authentication, authorization,\n" +
        "  revocation and disclosure are UNVERIFIED by such a\n" +
        "  run. This is SKIPPED, not PASS.\n");

    process.exit(offlineFailed === 0 ? 2 : 1);

}

console.log(`\n  scratch database : ${scratch}`);
console.log("  production       : REFUSED\n");

await createScratchDatabase(scratch);

let db = null;
let server = null;

// CP534X.21: the APPLICATION pool - config/database.js's default
// export. Every direct call below injects `db`, but the router does
// not: authorizeReconciliationReview (on EVERY authenticated
// request), listDiscrepancies, getDiscrepancy, applyReviewTransition
// (through the review handler's persist) and describeRunHistory (the
// status endpoint) all default to this pool. Null until it is taken
// below: the finally ends it only if it was built, and never builds
// it.
let appPool = null;

try {

    await migrateScratchDatabase(scratch);

    // First application module loaded - the redirect above already
    // ran - so the pool the router shares is built from the
    // redirected DB_*, and is in hand for the finally even if a
    // later import throws.
    appPool = (await import("../config/database.js")).default;

    const reconciliationRoutes =
        (await import("../routes/reconciliation.routes.js")).default;

    const AuthService =
        (await import("../services/AuthService.js")).default;

    const { AUTHORITY, grantAuthority, revokeAuthority } =
        await import("../auth/OperatorAuthorityService.js");

    const { openDiscrepancy } =
        await import(
            "../reconciliation/ReconciliationDiscrepancyStore.js");

    const { DISCREPANCY_STATUS } =
        await import("../payments/PayoutObservability.js");

    const { WITHDRAWAL_SEND_IMPLEMENTED } =
        await import("../config/payments.js");

    const { resolveProvider, NullPayoutProvider } =
        await import("../payments/payoutProvider.js");

    // CP191. The allowlist the status endpoint rebuilds its body
    // from - imported rather than retyped, so a field added to
    // the module without being added to the response, or vice
    // versa, fails AS5 instead of passing quietly.
    const { SNAPSHOT_FIELDS } =
        await import(
            "../reconciliation/ReconciliationOperationalState.js");

    // CP193. The allowlist the alerting envelope is rebuilt from
    // - imported rather than retyped, so a field added to the
    // posture without being added to the response, or vice
    // versa, fails AS17 instead of passing quietly.
    const { POSTURE_FIELDS } =
        await import(
            "../reconciliation/OperationalAlertContract.js");

    db = scratchPool(scratch);

    // ========================================================
    section("0. both pools are on the scratch database");
    // ========================================================
    //
    // CP534X.21: before the server exists, before any request and
    // before the first fixture write. Database AND the disposable
    // server's identity (cluster_name, port), for the fixture pool
    // and for the application pool every route reads and writes
    // through - and a refusal, not a recorded failure. D0 below only
    // ever asked the application pool its database name.
    {
        const testProof = await scratchConnectionProof(db, scratch);

        check("0a this test's pool is on the disposable scratch database",
            testProof.ok, testProof.problems.join("; "));

        const appProof = await scratchConnectionProof(appPool, scratch);

        check("0b the APPLICATION pool is on the same disposable " +
            "scratch database", appProof.ok, appProof.problems.join("; "));

        if (!testProof.ok || !appProof.ok) {
            throw new Error(
                "REFUSING TO CONTINUE: a pool is not on the scratch database.");
        }
    }

    const one = async (sql, params) =>
        (await db.query(sql, params)).rows[0];

    const num = async (sql, params) =>
        Number((await one(sql, params)).n);

    // Mounted on the SAME prefix server.js uses.
    const app = express();

    app.use(express.json());
    app.use("/api/reconciliation", reconciliationRoutes);

    // ---- CP191: THE HEALTH ROUTER IS MOUNTED TOO ----
    //
    // Not to test health, but to make AS11's claim REAL rather
    // than structural. The dangerous outcome this checkpoint
    // could produce is reconciliation state leaking into the
    // unauthenticated readiness probe a load balancer reads -
    // which would turn a bookkeeping discrepancy into an
    // availability incident.
    //
    // Asserting that from source alone proves the current text.
    // Mounting both routers on one app and asking /readyz what it
    // says proves the BEHAVIOUR, including that the new endpoint
    // did not accidentally register a second route.
    const { createHealthRouter } =
        await import("../routes/health.routes.js");

    app.use(createHealthRouter({
        isShuttingDown: () => false,
        db
    }));

    server = app.listen(0);

    await new Promise((r) => server.once("listening", r));

    const base = `http://127.0.0.1:${server.address().port}`;

    check("D0 every participant is on the scratch database",
        (await appPool.query("SELECT current_database() AS db"))
            .rows[0].db === scratch && scratch !== productionName);

    let seq = 0;

    const makeUser = async () => {

        seq += 1;

        const tag = `rhp_${seq}_${Date.now()}`;

        const id = (await db.query(
            `INSERT INTO users (username, email, password_hash)
             VALUES ($1, $2, 'not-a-real-hash') RETURNING id`,
            [tag, `${tag}@test.invalid`])).rows[0].id;

        return {
            id,
            token: AuthService._signAccessToken({
                id, username: tag })
        };

    };

    const request = async (method, url, { token, body } = {}) => {

        const headers = { "content-type": "application/json" };

        if (token) {
            headers.authorization = `Bearer ${token}`;
        }

        const response = await fetch(`${base}${url}`, {
            method, headers,
            body: body === undefined
                ? undefined : JSON.stringify(body)
        });

        return {
            status: response.status,
            json: await response.json().catch(() => null)
        };

    };

    const player = await makeUser();
    const operator = await makeUser();
    const granter = await makeUser();

    await grantAuthority({
        userId: operator.id,
        authority: AUTHORITY.RECONCILIATION_OPERATOR,
        grantedBy: granter.id,
        db
    });

    const subject = await makeUser();

    const openRow = (await openDiscrepancy({
        userId: subject.id,
        code: "LOCKED_MISMATCH",
        expected: "5000000",
        actual: "4000000"
    }, { db })).discrepancy;

    const LIST = "/api/reconciliation/discrepancies";
    const ONE_URL = `${LIST}/${openRow.id}`;

    // ========================================================
    section("A. authentication and authorization");
    // ========================================================

    check("A1 an UNAUTHENTICATED request is refused 401",
        (await allStatuses([
            ["GET", LIST], ["GET", ONE_URL],
            ["POST", `${ONE_URL}/acknowledge`],
            ["POST", `${ONE_URL}/resolve`]
        ])).every((s) => s === 401));

    async function allStatuses(pairs, options) {
        const out = [];
        for (const [method, url] of pairs) {
            out.push((await request(method, url, options)).status);
        }
        return out;
    }

    check("A2 an ordinary AUTHENTICATED player is refused 403 on "
        + "every endpoint - authenticated is not authorized",
        (await allStatuses([
            ["GET", LIST], ["GET", ONE_URL],
            ["POST", `${ONE_URL}/acknowledge`],
            ["POST", `${ONE_URL}/resolve`]
        ], { token: player.token })).every((s) => s === 403));

    check("A2b and the refusal names the capability, not the row",
        (await request("GET", ONE_URL, { token: player.token }))
            .json.error === "NOT_RECONCILIATION_OPERATOR");

    check("A3 a RECONCILIATION_OPERATOR is accepted",
        (await request("GET", LIST, { token: operator.token }))
            .status === 200);

    check("A4 a client-supplied AUTHORITY in the body grants "
        + "nothing",
        (await request("POST", `${ONE_URL}/acknowledge`, {
            token: player.token,
            body: {
                authority: AUTHORITY.RECONCILIATION_OPERATOR,
                role: "OPERATOR",
                isAdmin: true,
                expectedStatus: DISCREPANCY_STATUS.OPEN
            }
        })).status === 403);

    check("A5 a client-supplied ACTOR in the body grants nothing",
        (await request("POST", `${ONE_URL}/acknowledge`, {
            token: player.token,
            body: {
                actorId: operator.id,
                operatorId: operator.id,
                userId: operator.id,
                expectedStatus: DISCREPANCY_STATUS.OPEN
            }
        })).status === 403);

    check("A6 another user's UUID cannot impersonate the "
        + "authenticated actor - the TOKEN decides",
        await (async () => {
            const before = await one(
                `SELECT status, acknowledged_by
                 FROM reconciliation_discrepancies WHERE id = $1`,
                [openRow.id]);

            await request("POST", `${ONE_URL}/acknowledge`, {
                token: player.token,
                body: {
                    actorId: operator.id,
                    expectedStatus: DISCREPANCY_STATUS.OPEN
                }
            });

            const after = await one(
                `SELECT status, acknowledged_by
                 FROM reconciliation_discrepancies WHERE id = $1`,
                [openRow.id]);

            return before.status === after.status &&
                after.acknowledged_by === null;
        })());

    // ========================================================
    section("AS. CP191 - the operational status endpoint");
    // ========================================================
    //
    // A fifth endpoint, and it is a READ of process-local
    // operational state. It carries the SAME guards as the four
    // above, and these prove it rather than assuming the router's
    // middleware list was copied correctly.

    const STATUS = "/api/reconciliation/status";

    check("AS1 (11) UNAUTHENTICATED is 401",
        (await request("GET", STATUS)).status === 401);

    check("AS2 (11) an ordinary authenticated player is 403 - "
        + "operational state is not public",
        (await request("GET", STATUS, { token: player.token }))
            .status === 403);

    check("AS3 (11) a RECONCILIATION_OPERATOR is accepted",
        (await request("GET", STATUS, { token: operator.token }))
            .status === 200);

    const statusBody = (await request("GET", STATUS,
        { token: operator.token })).json;

    check("AS4 the envelope names reconciliation, and does NOT "
        + "claim to be service health",
        statusBody.success === true &&
        typeof statusBody.reconciliation === "object" &&
        statusBody.serviceHealth === undefined &&
        statusBody.status === undefined,
        JSON.stringify(Object.keys(statusBody)));

    check("AS5 (L) the body is EXACTLY the declared allowlist",
        JSON.stringify(Object.keys(statusBody.reconciliation).sort())
            === JSON.stringify([...SNAPSHOT_FIELDS].sort()),
        JSON.stringify(Object.keys(statusBody.reconciliation)));

    check("AS6 (N) it declares itself NON-DURABLE over the wire - "
        + "a reader cannot mistake it for history",
        statusBody.reconciliation.durable === false);

    check("AS7 it publishes the transport posture honestly",
        statusBody.reconciliation.alertTransport ===
            "NOT_CONFIGURED" &&
        statusBody.reconciliation.recurrenceThreshold === null);

    check("AS8 (L) no money, secret, address or payload field "
        + "reaches the client",
        (() => {
            const FORBIDDEN = new Set([
                "address", "metadata", "payload", "raw", "token",
                "secret", "credential", "mnemonic", "password",
                "balance", "amount", "available", "locked",
                "wallet", "escrow", "withdrawal", "deposit"
            ]);

            const offenders = Object.keys(statusBody.reconciliation)
                .filter((key) => key
                    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
                    .toLowerCase().split(/\s+/)
                    .some((word) => FORBIDDEN.has(word)));

            return offenders.length === 0 &&
                // and the detector bites
                ["walletBalance", "rawPayload", "bearerToken"]
                    .filter((key) => key
                        .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
                        .toLowerCase().split(/\s+/)
                        .some((word) => FORBIDDEN.has(word)))
                    .length === 3;
        })());

    check("AS9 every value is a count, a timestamp, a boolean or "
        + "a known enum string - nothing structured",
        Object.values(statusBody.reconciliation).every((value) =>
            value === null ||
            typeof value === "number" ||
            typeof value === "boolean" ||
            typeof value === "string"),
        JSON.stringify(statusBody.reconciliation));

    check("AS10 (11) nothing a client sends changes the answer",
        await (async () => {
            const plain = (await request("GET", STATUS,
                { token: operator.token })).json.reconciliation;

            const hostile = (await request("GET",
                `${STATUS}?health=RECONCILIATION_HEALTHY` +
                "&durable=true&userId=" + operator.id,
                { token: operator.token })).json.reconciliation;

            return plain.health === hostile.health &&
                hostile.durable === false;
        })());

    // ---- CP192: THE DURABLE HALF, BESIDE THE VOLATILE ONE ----

    check("AS12 (13) the response carries THREE envelopes, and "
        + "the durable one is SEPARATE from the process-local one",
        typeof statusBody.reconciliation === "object" &&
        typeof statusBody.history === "object" &&
        typeof statusBody.alerting === "object" &&
        statusBody.reconciliation.durable === false &&
        statusBody.history.durable === true,
        "merging them would destroy exactly the distinction "
        + "CP191 existed to make legible");

    check("AS13 (13) the history envelope is the bounded summary "
        + "- four pointers and two counts, not a feed",
        JSON.stringify(Object.keys(statusBody.history).sort()) ===
            JSON.stringify([
                "available", "durable", "incompleteRuns",
                "latestClean", "latestFailure", "latestFindings",
                "latestIncomplete", "totalRuns"
            ]),
        JSON.stringify(Object.keys(statusBody.history)));

    check("AS14 (13) a run in the response is an ALLOWLIST with "
        + "no money field",
        (() => {
            const run = statusBody.history.latestClean ||
                statusBody.history.latestFindings ||
                statusBody.history.latestFailure ||
                statusBody.history.latestIncomplete;

            if (run === null || run === undefined) {
                // No run has been recorded by this test app -
                // which is itself correct, and AS13 already
                // proved the envelope shape.
                return statusBody.history.totalRuns === 0;
            }

            const FORBIDDEN = new Set([
                "address", "metadata", "payload", "raw", "token",
                "secret", "credential", "balance", "amount",
                "available", "locked", "wallet", "escrow",
                "withdrawal", "user"
            ]);

            return JSON.stringify(Object.keys(run).sort()) ===
                JSON.stringify([
                    "attempted", "completed", "completedAt",
                    "failed", "failureClassification", "id",
                    "opened", "outcome", "seen", "skipped",
                    "startedAt"
                ]) &&
                !Object.keys(run).some((key) => key
                    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
                    .toLowerCase().split(/\s+/)
                    .some((word) => FORBIDDEN.has(word)));
        })(),
        JSON.stringify(statusBody.history));

    check("AS15 (9) the alerting posture is published, and says "
        + "NOT_IMPLEMENTED / NOT_CONFIGURED",
        statusBody.alerting.externalAlertDelivery ===
            "NOT_IMPLEMENTED" &&
        statusBody.alerting.alertTransport === "NOT_CONFIGURED" &&
        statusBody.alerting.deliveryStatus === "NOT_CONFIGURED",
        JSON.stringify(statusBody.alerting));

    // ---- CP193: THE ALERTING ENVELOPE IS ALLOWLISTED TOO ----

    check("AS17 the alerting envelope is EXACTLY POSTURE_FIELDS",
        JSON.stringify(Object.keys(statusBody.alerting).sort()) ===
            JSON.stringify([...POSTURE_FIELDS].sort()),
        JSON.stringify(Object.keys(statusBody.alerting)));

    check("AS18 it publishes the four-state posture, and the "
        + "state is NOT_CONFIGURED",
        statusBody.alerting.posture === "NOT_CONFIGURED" &&
        statusBody.alerting.durable === false);

    check("AS19 (Q) no URL, endpoint, token, key, credential or "
        + "destination field reaches the operator",
        !Object.keys(statusBody.alerting).some((key) =>
            /url|endpoint|token|key|secret|credential|destination|webhook|password/i
                .test(key)) &&
        !/https?:\/\/|sk_live|eyJ|Bearer /i
            .test(JSON.stringify(statusBody.alerting)),
        JSON.stringify(statusBody.alerting));

    check("AS20 nothing in the alerting envelope claims a "
        + "delivery occurred",
        statusBody.alerting.sentCount === 0 &&
        statusBody.alerting.lastResult !== "SENT",
        JSON.stringify(statusBody.alerting));

    check("AS16 (K/L) the durable half is behind the SAME "
        + "capability - it is not a gap in the gate",
        (await request("GET", STATUS, { token: player.token }))
            .status === 403 &&
        (await request("GET", STATUS)).status === 401);

    check("AS11 (M) the health endpoints still say NOTHING about "
        + "reconciliation - readiness is untouched",
        await (async () => {
            const ready = await request("GET", "/readyz");
            const live = await request("GET", "/healthz");

            return ready.status === 200 && live.status === 200 &&
                !/reconcil/i.test(JSON.stringify(ready.json)) &&
                !/reconcil/i.test(JSON.stringify(live.json)) &&
                ready.json.database === "ok";
        })(),
        "a bookkeeping finding must never rotate an instance out");

    // ========================================================
    section("B. revocation is immediate");
    // ========================================================

    check("B1 a REVOKED operator is refused on the very next "
        + "request - no token to expire, no cache",
        await (async () => {
            await revokeAuthority({
                userId: operator.id,
                authority: AUTHORITY.RECONCILIATION_OPERATOR,
                db
            });

            const refused = await request("GET", LIST,
                { token: operator.token });

            return refused.status === 403;
        })());

    check("B1b (J) and the STATUS endpoint is revoked with it - "
        + "the new surface is not a gap in the capability",
        (await request("GET", STATUS, { token: operator.token }))
            .status === 403);

    check("B2 and a NEWLY GRANTED one is permitted immediately - "
        + "the same unchanged token now works",
        await (async () => {
            await grantAuthority({
                userId: operator.id,
                authority: AUTHORITY.RECONCILIATION_OPERATOR,
                grantedBy: granter.id,
                db
            });

            return (await request("GET", LIST,
                { token: operator.token })).status === 200;
        })());

    check("B2b and the status endpoint is restored with it",
        (await request("GET", STATUS, { token: operator.token }))
            .status === 200);

    // ========================================================
    section("C. identifiers and disclosure");
    // ========================================================

    check("C1 a MALFORMED discrepancy id is 404, never a 500 - "
        + "it never reaches PostgreSQL",
        (await allStatuses([
            ["GET", `${LIST}/not-a-uuid`],
            ["GET", `${LIST}/1;DROP%20TABLE%20users`],
            ["POST", `${LIST}/__proto__/acknowledge`],
            ["POST", `${LIST}/0/resolve`]
        ], { token: operator.token })).every((s) => s === 404));

    check("C1b and the users table is still there",
        await num(`SELECT COUNT(*)::int AS n FROM users`) > 0);

    check("C2 an UNKNOWN but well-formed id is a stable 404",
        (await request("GET",
            `${LIST}/99999999-9999-4999-8999-999999999999`,
            { token: operator.token })).status === 404);

    check("C3 no response body leaks a token, a key or an "
        + "internal message",
        await (async () => {
            const bodies = [];

            for (const [method, url] of [
                ["GET", LIST], ["GET", ONE_URL],
                ["GET", `${LIST}/not-a-uuid`]
            ]) {
                bodies.push(JSON.stringify(
                    (await request(method, url,
                        { token: operator.token })).json));
            }

            const joined = bodies.join(" ");

            return !/eyJ|Bearer |BEGIN [A-Z ]*PRIVATE KEY|password|token|secret/i
                .test(joined) &&
                !/syntax error|invalid input|relation "|pg_|node_modules|at Object\./i
                    .test(joined);
        })());

    // ---- C4 REBUILT: "raw" LIVES INSIDE "Withdrawal" ----
    //
    // The first draft tested every response key against
    // /address|metadata|raw|payload|token|secret|amount|balance/i
    // and failed on subjectWithdrawalId - because "withd-RAW-al"
    // contains the substring "raw". The field is legitimate, named
    // by the allowlist in reconciliation.routes.js, and points at
    // migration 016's SUBJECT foreign key.
    //
    // This is the same lexical mistake this repository keeps
    // meeting: M6 matching "INSERT INTO" inside a comment, L7
    // matching "DEPOSIT" as a transaction type, N8 matching
    // "credit" in test-credit, S8-S10 firing on the very prose
    // promising absence. A scanner must match the THING, not a
    // string of letters that happens to appear inside it.
    //
    // So a key is split on camelCase into words and each WORD is
    // compared against the forbidden vocabulary. "withdrawal" is
    // not "raw". "rawPayload" still is. C4b proves that.
    // ---- "key" IS DELIBERATELY NOT ON THIS LIST ----
    //
    // discrepancy_key is migration 016's deterministic identity
    // column and the word means nothing sensitive there. Adding
    // "key" would have reintroduced the exact false positive this
    // rewrite exists to remove, one column further along. A
    // credential is caught as "secret", "credential", "mnemonic",
    // "password" or "token", which are not ambiguous English.
    const FORBIDDEN_FIELD_WORDS = new Set([
        "address", "metadata", "raw", "payload", "token", "secret",
        "amount", "balance", "credential", "mnemonic", "password",
        "available", "locked", "privatekey", "apikey"
    ]);

    const forbiddenWordsIn = (keys) => keys.filter((key) =>
        key
            .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
            .replace(/[_-]+/g, " ")
            .toLowerCase()
            .split(/\s+/)
            .some((word) => FORBIDDEN_FIELD_WORDS.has(word)));

    // The allowlist in reconciliation.routes.js, stated here as
    // the expectation. Compared BOTH ways: a field added to
    // present() appears in the response and fails this, and a
    // field removed fails it too. That is what makes C4 an
    // allowlist test rather than a blocklist that only catches
    // words somebody thought of.
    //
    // ---- CP236 WIDENED IT BY FIVE, AND EACH WAS REVIEWED ----
    //
    // This firing when present() grew is the allowlist working.
    // The five are listed because they were reviewed, not to make
    // the test pass. Every one names a FINDING; not one carries
    // evidence, and C4b still has to agree.
    //
    //   subjectApprovalId  WHICH approval drifted. A CP233 record
    //                      id - a hash of an identity, not of any
    //                      evidence content. An operator who
    //                      cannot tell two findings apart cannot
    //                      triage either.
    //   driftCode          WHAT drifted, from CP234's closed
    //                      46-code vocabulary. The single most
    //                      useful field for triage.
    //   driftDirection     DEPOSIT or PAYOUT. Two values.
    //   discrepancyKey     migration 016's deterministic identity.
    //                      Already asserted safe by C4c, which
    //                      pins both spellings.
    //   resolutionReason   CP236's closed six-word vocabulary for
    //                      why a finding was closed. Contains no
    //                      word that could read as an approval -
    //                      there is deliberately no APPROVED,
    //                      WAIVED or SIGNED_OFF value.
    //
    // What is still absent is the point: no evidence identity, no
    // evidence digest, no provenance summary, no authority
    // identity, no credential posture. CP233 stored identities
    // and postures rather than contents, so there is nothing of
    // that kind underneath this response to leak.
    const PRESENTED_FIELDS = [
        "acknowledgedAt", "acknowledgedBy", "acknowledgementNote",
        "discrepancyKey", "discrepancyType", "driftCode",
        "driftDirection", "expected", "id", "lastObservedAt",
        "observationCount", "observed", "openedAt",
        "resolutionNote", "resolutionReason", "resolvedAt",
        "resolvedBy", "severity", "source", "status",
        "subjectApprovalId", "subjectUserId", "subjectWithdrawalId"
    ];

    const presentedKeys = await (async () => {
        const body = (await request("GET", ONE_URL,
            { token: operator.token })).json;

        return Object.keys(body.discrepancy || {}).sort();
    })();

    check("C4 the response is the reviewed allowlist, exactly - "
        + "no field appears that nobody named",
        JSON.stringify(presentedKeys) ===
            JSON.stringify(PRESENTED_FIELDS),
        `added: ${JSON.stringify(presentedKeys.filter(
            (k) => !PRESENTED_FIELDS.includes(k)))} ` +
        `removed: ${JSON.stringify(PRESENTED_FIELDS.filter(
            (k) => !presentedKeys.includes(k)))}`);

    check("C4b and not one of those fields is an address, a "
        + "metadata bag, a raw payload, a token or an amount",
        presentedKeys.length === 23 &&
        forbiddenWordsIn(presentedKeys).length === 0,
        JSON.stringify(forbiddenWordsIn(presentedKeys)));

    // ---- NON-VACUITY: THE DETECTOR STILL BITES ----
    //
    // Without this, C4b would pass just as happily against a
    // detector that had been narrowed until it matched nothing.
    check("C4c the detector CATCHES a forbidden field - and still "
        + "does not fire on subjectWithdrawalId",
        forbiddenWordsIn([
            "metadata", "rawPayload", "destinationAddress",
            "providerToken", "amountUsdt", "availableBalance",
            "mnemonic_phrase"
        ]).length === 7 &&
        forbiddenWordsIn([
            "subjectWithdrawalId", "acknowledgementNote",
            "observationCount", "discrepancyKey", "discrepancy_key"
        ]).length === 0,
        "seven caught; the five legitimate names - including both "
        + "spellings of the identity column - untouched");

    // ---- AND THE DURABLE SCHEMA HAS NO SUCH COLUMN ----
    //
    // The allowlist is what keeps the response clean; this is what
    // says there is nothing underneath it to leak in the first
    // place. Both halves matter: a spread added to present() would
    // fail C4, and a metadata column added to the table would fail
    // this, whichever came first.
    check("C4d migration 016 declares no address, metadata or "
        + "raw-payload COLUMN to leak",
        (() => {
            const ddl = read("database/migrations/" +
                "016_reconciliation_discrepancies.sql")
                .split("\n")
                .map((line) => line.replace(/--.*$/, ""))
                .join("\n")
                .replace(/COMMENT ON [\s\S]*?';/g, "");

            const columns = [...ddl.matchAll(
                /^\s{4}(\w+)\s+(?:UUID|TEXT|VARCHAR|TIMESTAMPTZ|INTEGER)/gm)
            ].map((m) => m[1]);

            return columns.length >= 18 &&
                columns.includes("subject_withdrawal_id") &&
                forbiddenWordsIn(columns).length === 0 &&
                !/metadata|payload|raw_/i.test(ddl);
        })(),
        "no column, no spread, nothing to disclose");

    // ========================================================
    section("D. the lifecycle over HTTP");
    // ========================================================

    check("D1 acknowledge requires expectedStatus - omitting it "
        + "is not a wildcard",
        (await request("POST", `${ONE_URL}/acknowledge`, {
            token: operator.token, body: {}
        })).status === 409);

    check("D2 a STALE expectedStatus is refused 409",
        (await request("POST", `${ONE_URL}/acknowledge`, {
            token: operator.token,
            body: { expectedStatus: DISCREPANCY_STATUS.RESOLVED }
        })).status === 409);

    check("D3 OPEN -> ACKNOWLEDGED succeeds and PERSISTS the "
        + "authenticated actor",
        await (async () => {
            const done = await request("POST",
                `${ONE_URL}/acknowledge`, {
                    token: operator.token,
                    body: {
                        expectedStatus: DISCREPANCY_STATUS.OPEN,
                        note: "checked the ledger"
                    }
                });

            const row = await one(
                `SELECT * FROM reconciliation_discrepancies
                 WHERE id = $1`, [openRow.id]);

            return done.status === 200 &&
                done.json.discrepancy.status ===
                    DISCREPANCY_STATUS.ACKNOWLEDGED &&
                row.acknowledged_by === operator.id &&
                row.acknowledgement_note === "checked the ledger";
        })());

    check("D4 a DUPLICATE acknowledge is refused 409",
        (await request("POST", `${ONE_URL}/acknowledge`, {
            token: operator.token,
            body: {
                expectedStatus: DISCREPANCY_STATUS.ACKNOWLEDGED
            }
        })).status === 409);

    check("D5 ACKNOWLEDGED -> RESOLVED succeeds",
        (await request("POST", `${ONE_URL}/resolve`, {
            token: operator.token,
            body: {
                expectedStatus: DISCREPANCY_STATUS.ACKNOWLEDGED,
                note: "double counted; no balance changed"
            }
        })).status === 200);

    check("D6 a DUPLICATE resolve is refused 409",
        (await request("POST", `${ONE_URL}/resolve`, {
            token: operator.token,
            body: { expectedStatus: DISCREPANCY_STATUS.RESOLVED }
        })).status === 409);

    // ========================================================
    section("E. notes are bounded and swept");
    // ========================================================

    const freshRow = async () => {
        const u = await makeUser();
        return (await openDiscrepancy({
            userId: u.id, code: "AVAILABLE_MISMATCH",
            expected: "1", actual: "2"
        }, { db })).discrepancy;
    };

    const ackWithNote = async (note) => {
        const row = await freshRow();
        return request("POST",
            `${LIST}/${row.id}/acknowledge`, {
                token: operator.token,
                body: {
                    expectedStatus: DISCREPANCY_STATUS.OPEN, note
                }
            });
    };

    check("E1 an oversized note is refused 400",
        (await ackWithNote("x".repeat(501))).status === 400);

    check("E2 an HTML payload is refused 400",
        (await ackWithNote("<script>alert(1)</script>")).status
            === 400);

    check("E3 a secret in a note is refused 400",
        (await ackWithNote(
            "Bearer eyJhbGciOiJIUzI1NiJ9xxxxxxxxxxxx")).status
            === 400 &&
        (await ackWithNote(
            "-----BEGIN RSA PRIVATE KEY-----MIIEow")).status
            === 400);

    check("E4 a destination address in a note is refused 400",
        (await ackWithNote(
            "sent to 0x1234567890abcdef1234567890abcdef12345678"))
            .status === 400);

    check("E5 an ordinary note is accepted - E1-E4 are not "
        + "passing because everything is refused",
        (await ackWithNote("looks like a double count")).status
            === 200);

    // ========================================================
    section("F. the listing is bounded over HTTP");
    // ========================================================

    check("F1 an absurd limit is CLAMPED, not honoured",
        await (async () => {
            const page = await request("GET",
                `${LIST}?limit=100000`,
                { token: operator.token });

            return page.status === 200 && page.json.limit === 200;
        })());

    check("F2 a non-numeric limit falls back to the default",
        (await request("GET", `${LIST}?limit=all`,
            { token: operator.token })).json.limit === 50);

    check("F3 a status filter works and an injection matches "
        + "nothing",
        await (async () => {
            const open = await request("GET",
                `${LIST}?status=OPEN`, { token: operator.token });

            const hostile = await request("GET",
                `${LIST}?status=OPEN%27%3B%20DROP%20TABLE%20users%3B--`,
                { token: operator.token });

            return open.status === 200 &&
                open.json.discrepancies.every((d) =>
                    d.status === "OPEN") &&
                hostile.status === 200 &&
                await num(
                    `SELECT COUNT(*)::int AS n FROM users`) > 0;
        })());

    // ========================================================
    section("G. nothing moved");
    // ========================================================

    check("G1 no wallet, ledger row or escrow exists - reviewing "
        + "a report created none",
        await num(`SELECT COUNT(*)::int AS n FROM wallets`) === 0 &&
        await num(
            `SELECT COUNT(*)::int AS n FROM wallet_transactions`)
        === 0 &&
        await num(`SELECT COUNT(*)::int AS n FROM escrows`) === 0);

    check("G2 no withdrawal exists or changed",
        await num(
            `SELECT COUNT(*)::int AS n FROM withdrawals`) === 0);

    check("G3 the payout gate is untouched and the provider "
        + "still refuses every method",
        WITHDRAWAL_SEND_IMPLEMENTED === true &&
        resolveProvider() === NullPayoutProvider &&
        ["submit", "lookup", "status"].every((m) => {
            try {
                NullPayoutProvider[m]();
                return false;
            } catch (error) {
                return error.code ===
                    "PAYOUT_PROVIDER_NOT_IMPLEMENTED";
            }
        }));

    check("G4 reviews DID happen - G1-G3 are not passing because "
        + "nothing was exercised",
        await num(
            `SELECT COUNT(*)::int AS n
             FROM reconciliation_discrepancies
             WHERE acknowledged_by IS NOT NULL`) >= 2);

} finally {

    // CP534X.21: every step runs whatever the earlier ones did, and a
    // failure is reported rather than swallowed. The server goes
    // first, through closeServer (which drops fetch's keep-alive
    // sockets) - its handlers are the application pool's users - then
    // BOTH pools through end(), and only then the drop, which must
    // find nothing of ours left to terminate. A pool never built is
    // null and endPool skips it; nothing here imports
    // config/database.js. There is no fixture-row step: every fixture
    // lives in the scratch database the last step drops.
    let scratchCleanup = { dropped: false };
    let serverClosedBeforePools = null;
    let appPoolEndedBeforeDrop = null;

    const teardown = await runTeardownSteps([
        { name: "close the HTTP server", run: () => closeServer(server) },
        {
            name: "end the test pool",
            run: () => {
                serverClosedBeforePools = server === null || server.listening === false;
                return endPool(db);
            }
        },
        { name: "end the application pool", run: () => endPool(appPool) },
        {
            name: "drop the scratch database",
            run: async () => {
                appPoolEndedBeforeDrop = appPool === null || appPool.ended === true;
                scratchCleanup = await cleanupScratchDatabase(scratch);
            }
        }
    ]);

    section("T. teardown");

    check("T1 the scratch database was dropped", scratchCleanup.dropped);

    check("T2 the HTTP server had stopped listening before any pool " +
        "was ended", serverClosedBeforePools === true,
        `listening=${server && server.listening}`);

    check("T3 the application pool was closed BEFORE the drop began",
        appPoolEndedBeforeDrop === true,
        `ended=${appPool && appPool.ended}`);

    check("T4 every teardown step completed",
        teardown.every((step) => step.ok),
        teardown.filter((step) => !step.ok)
            .map((step) => step.name).join(", "));

}

console.log(`\n  ${passed} passed, ${failed} failed\n`);

process.exit(failed === 0 ? 0 : 1);
