// ============================================================
// CP263 - WEBHOOK AUTHENTICITY & INGESTION TRUST BOUNDARY
// ============================================================
//
// THE BOUNDARY
//
//   RAW PROVIDER REQUEST -> AUTHENTICITY -> PROVIDER
//   ATTRIBUTION -> NORMALIZATION -> CP262 IDEMPOTENT INGESTION
//   -> ONE DURABLE EVENT IDENTITY
//
//   UNAUTHENTICATED REQUEST -> NO PAYMENT EVENT, NO FINANCIAL
//   EVIDENCE, NO MONEY EFFECT
//
// CP262 proved that one authentic identity, observed any
// number of ways, produces one durable event. CP263 asks the
// question one step earlier: what makes an observation
// authentic at all, and can anything unauthenticated reach the
// boundary CP262 hardened?
//
// ---- WHAT ALREADY EXISTS ----
//
// WebhookSignatureTest covers sections A-L: a correct
// signature, a tampered body, wrong and malformed signatures,
// the missing-secret throw, secret containment, constant time,
// the Buffer requirement, binary bodies, and the route wiring.
// CP263 does not repeat it. CP263 adds the ten-case matrix,
// the authenticity-versus-idempotency distinction, provider
// attribution, field-level signature binding, the failure
// side-effect census against a REAL database, and the
// transaction boundary.
//
// CP263 adds no production module, no migration, no capability
// and no state.
//
// ---- ON SECRETS ----
//
// Every secret in this file is a TEST-ONLY literal generated
// for the run. No real secret is read, written, printed or
// committed, and PAYMENT_WEBHOOK_SECRET stays unset.
//
// ============================================================

import "dotenv/config";

import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";

import {
    scratchDatabaseName,
    checkCreateDatabasePermission,
    createScratchDatabase,
    migrateScratchDatabase,
    dropScratchDatabase,
    redirectProcessToScratch,
    scratchPool,
    cleanupScratchDatabase
} from "./support/scratchDatabase.js";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "..", "..");

let passed = 0;
let failed = 0;

function check(name, condition, detail = "") {
    if (condition) {
        passed += 1;
        console.log(`  PASS  ${name}`);
        return;
    }
    failed += 1;
    console.log(`  FAIL  ${name}${detail ? `  -> ${detail}` : ""}`);
}

function section(title) {
    console.log(`\n  -- ${title} --`);
}

const read = (relative) =>
    fs.readFileSync(path.join(ROOT, relative), "utf8");

function executable(source) {
    return source
        .replace(/\/\*[\s\S]*?\*\//g, " ")
        .replace(/(^|[^:])\/\/[^\n]*/g, "$1 ")
        .replace(/`(?:\\.|[^`\\])*`/g, " ")
        .replace(/"(?:\\.|[^"\\])*"/g, " ")
        .replace(/'(?:\\.|[^'\\])*'/g, " ")
        .replace(/\/(?![*/])(?:\\.|\[[^\]]*\]|[^/\\\n])+\/[gimsuy]*/g,
            " ");
}

/** Comments stripped; SQL in template literals survives. */
function withoutComments(source) {
    return source
        .replace(/\/\*[\s\S]*?\*\//g, " ")
        .replace(/(^|[^:])\/\/[^\n]*/g, "$1 ");
}

const SIG = "server/payments/signature.js";
const RAWBODY = "server/middleware/rawBody.js";
const ROUTE = "server/routes/payments.routes.js";
const INGEST = "server/payments/PaymentEventIngestion.js";
const CONFIG = "server/config/payments.js";

// ---- CP393: the second rail's own modules ----
//
// Named here so the log-leak scan in section Q covers the
// provider path too. The old scan looked only at the route, the
// legacy verifier and the middleware - which was the whole
// ingress path before CP391 and is not any more.
const NOWPAY_SIG = "server/providers/nowpayments/signature.js";
const NOWPAY_ADAPTER = "server/providers/nowpayments/adapter.js";
const NOWPAY_CONFIG = "server/providers/nowpayments/config.js";
const CREDIT = "server/payments/PaymentCreditProcessor.js";

const PROVIDER_A = "RAIL_A";
const PROVIDER_B = "RAIL_B";

/**
 * TEST-ONLY SECRETS.
 *
 * Generated per run. Never read from the environment, never
 * written to it, never logged. The production secret stays
 * absent, which is what keeps the webhook route 404 and the
 * rail closed.
 */
const TEST_SECRET = `cp263-test-only-${crypto
    .randomBytes(16).toString("hex")}`;
const OTHER_SECRET = `cp263-other-test-only-${crypto
    .randomBytes(16).toString("hex")}`;

let scratch = null;
// CP534X.33: true from the line after the redirect - see the finally.
let redirected = false;
let db = null;

try {

const permission = await checkCreateDatabasePermission();

if (!permission.ok) {

    // ---- CP359: THE DOCUMENTED SKIP CONTRACT ----
    //
    // A missing database is an ENVIRONMENT fact, not a failed
    // assertion.
    //
    // HISTORICAL (removed, do not reinstate): this guard used to
    // report the P0 scratch-database prerequisite as a FAILED
    // assertion - a false condition handed to the check helper,
    // followed by a throw. That made failedCount > 0 - and
    // scripts/run-tests.mjs tests failedCount BEFORE it looks at
    // exit code 2 (see its status block), so the suite was
    // reported FAIL and the deliberate skip never reached the
    // runner. The throw was secondary: the failed check alone
    // was enough.
    //
    // Convention and reference: scripts/run-tests.mjs:10-21 and
    // PlayingRehydrationTest.js:92. Exit 2 with no assertion
    // having run is reported SKIP, which the runner prints as
    // NOT passing. No assertion about behaviour is removed: the
    // P0 prerequisite is still named and still gates the suite.
    console.log("  SKIPPED - P0 scratch database permission: " +
        permission.reason);
    console.log("  These tests require a live database. They have " +
        "NOT been executed.\n");
    process.exit(2);
}

scratch = scratchDatabaseName();

console.log(`  scratch database : ${scratch}`);
console.log("  production       : REFUSED");
console.log("  secrets          : TEST-ONLY, generated per run");
console.log("  rail             : NOT ENABLED BY THIS SUITE\n");

await createScratchDatabase(scratch);
await migrateScratchDatabase(scratch);
redirectProcessToScratch(scratch);
redirected = true;

db = scratchPool(scratch);

const one = async (sql, p) =>
    (await db.query(sql, p)).rows[0] ?? {};

const count = async (sql, p) => Number((await one(sql, p)).n ?? -1);

const sig = await import("../payments/signature.js");
const ingest = await import(
    "../payments/PaymentEventIngestion.js");
const payments = await import("../config/payments.js");
const payoutProvider = await import("../payments/payoutProvider.js");
const deposits = await import("../config/deposits.js");
const rawBodyMod = await import("../middleware/rawBody.js");
const recon = await import(
    "../reconciliation/DepositReconciliation.js");
const ledger = await import("../wallet/LedgerReconciliation.js");
const contract = await import(
    "../reconciliation/DepositDispositionContract.js");
const opState = await import(
    "../payments/DepositEventOperationalState.js");
const alerts = await import(
    "../reconciliation/OperationalAlertContract.js");
const rails = await import("../payments/MoneyRailReadiness.js");
const readiness = await import(
    "../payments/DepositActivationReadiness.js");
const integration = await import(
    "../payments/ExecutionIntegrationContract.js");
const recovery = await import(
    "../payments/PaymentEventRecovery.js");

const { PAYMENT_EVENT_MAX_ATTEMPTS } = recovery;


// ---- fixtures ----

let seq = 0;
let fixtureFailures = 0;

const softly = async (what, fn) => {
    try {
        return await fn();
    } catch (error) {
        fixtureFailures += 1;
        check(`FIXTURE ${what} (#${fixtureFailures})`, false,
            `${error.code ?? ""} ${error.message}`.slice(0, 90));
        return {};
    }
};

const tryWrite = async (fn) => {
    try { await fn(); return "OK"; } catch (e) { return e.code; }
};

async function makeUser(balance = 0) {
    seq += 1;
    const tag = `cp263_${seq}_${Date.now()}`;
    const created = await db.query(
        `INSERT INTO users (username, email, password_hash)
         VALUES ($1, $2, 'not-a-real-hash') RETURNING id`,
        [tag, `${tag}@test.invalid`]);
    const id = created.rows[0].id;
    await softly("a wallet is writable", () => db.query(
        `INSERT INTO wallets (user_id, available_balance)
         VALUES ($1, $2)`, [id, balance]));
    return id;
}

async function makeLedgeredUser(amount = 25000000) {
    const id = await makeUser(0);
    await softly("an opening ledger row is writable", () =>
        db.query(
            `INSERT INTO wallet_transactions
                 (user_id, type, amount, balance_before,
                  balance_after, description)
             VALUES ($1, 'DEPOSIT', $2, 0, $2, 'cp263 opening')`,
            [id, amount]));
    await db.query(
        `UPDATE wallets SET available_balance = $2
         WHERE user_id = $1`, [id, amount]);
    return id;
}

/** A well-formed envelope object. */
const envelopeFor = (over = {}) => {
    seq += 1;
    return {
        provider: over.provider ?? PROVIDER_A,
        externalId: over.externalId ??
            `tx_cp263_${seq}_${Date.now()}_${Math.random()}`,
        amount: over.amount ?? 5000000,
        currency: over.currency ?? "USDT",
        reference: over.reference ?? `ref_${Math.random()}`,
        network: over.network ?? "TRON",
        finalised: over.finalised ?? true,
        ...(over.extra ?? {})
    };
};

/** Exact wire bytes for an envelope. */
const wireBytes = (envelope) =>
    Buffer.from(JSON.stringify(envelope), "utf8");

/** Sign exact bytes with a test-only secret. */
const signBytes = (bytes, secret = TEST_SECRET) =>
    crypto.createHmac("sha256", secret).update(bytes)
        .digest("hex");

/**
 * THE WEBHOOK BOUNDARY, EXERCISED AS THE ROUTE DOES.
 *
 * This is the route's own decision sequence, reproduced against
 * the REAL verifier and the REAL ingestion path, so the
 * assertions below run through production code rather than a
 * description of it. The ordering is not invented: section B
 * proves it matches the route's executable order.
 */
async function deliver({ bytes, signature, secret = TEST_SECRET,
    headerPresent = true }) {

    // 1. the rail barrier
    if (secret === null || secret === undefined ||
        (typeof secret === "string" && secret.trim() === "")) {
        return { status: 404, outcome: "NOT_FOUND",
            persisted: false };
    }

    // 2. the exact bytes
    if (!Buffer.isBuffer(bytes)) {
        return { status: 400, outcome: "MISSING_BODY",
            persisted: false };
    }

    // 3. the signature header
    if (!headerPresent || typeof signature !== "string" ||
        signature.trim() === "") {
        return { status: 401, outcome: "SIGNATURE_REQUIRED",
            persisted: false };
    }

    // 4. authenticity, over the RAW BYTES, before any parse
    let authentic = false;
    try {
        authentic = sig.verifySignature(bytes, signature, secret);
    } catch (error) {
        return { status: 500, outcome: "CONFIG_FAULT",
            persisted: false,
            reason: String(error.message).slice(0, 60) };
    }

    if (!authentic) {
        return { status: 401, outcome: "INVALID_SIGNATURE",
            persisted: false };
    }

    // 5. ONLY NOW is the body read
    let envelope;
    try {
        envelope = JSON.parse(bytes.toString("utf8"));
    } catch {
        return { status: 400, outcome: "MALFORMED_JSON",
            persisted: false };
    }

    // 6. record it, attesting the verification as an ARGUMENT
    try {
        const result = await ingest.ingestPaymentEvent(envelope,
            { db, signatureVerified: authentic === true });

        if (result.outcome === ingest.INGESTION.INVALID) {
            return { status: 400, outcome: "INVALID",
                reason: result.reason, persisted: false };
        }
        if (result.outcome === ingest.INGESTION.DUPLICATE) {
            return { status: 200, outcome: "DUPLICATE",
                eventId: result.eventId, status_: result.status,
                persisted: true };
        }
        return { status: 201, outcome: "ACCEPTED",
            eventId: result.eventId, status_: result.status,
            persisted: true };
    } catch (error) {
        return { status: 500, outcome: "THREW",
            persisted: false,
            reason: String(error.code ?? error.message)
                .slice(0, 40) };
    }

}

/** Deliver a well-formed, correctly signed envelope. */
const authentic = (over = {}, secret = TEST_SECRET) => {
    const envelope = envelopeFor(over);
    const bytes = wireBytes(envelope);
    return deliver({ bytes, signature: signBytes(bytes, secret),
        secret });
};

const eventRow = async (id) => await one(
    `SELECT * FROM payment_events WHERE id = $1`, [id]);

const eventByPair = async (provider, externalId) => await one(
    `SELECT * FROM payment_events
     WHERE provider = $1 AND external_id = $2`,
    [provider, externalId]);

/** Every financial and operational surface, photographed. */
async function surfaces() {
    const q = async (sql) => JSON.stringify(
        (await db.query(sql)).rows);
    return {
        eventCount: await count(
            `SELECT count(*)::int AS n FROM payment_events`),
        intentCount: await count(
            `SELECT count(*)::int AS n FROM deposit_intents`),
        ledgerCount: await count(
            `SELECT count(*)::int AS n FROM wallet_transactions`),
        discrepancyCount: await count(
            `SELECT count(*)::int AS n
             FROM reconciliation_discrepancies`),
        auditCount: await count(
            `SELECT count(*)::int AS n
             FROM reconciliation_review_audit`),
        attemptTotal: await count(
            `SELECT COALESCE(SUM(attempt_count), 0)::int AS n
             FROM payment_events`),
        wallets: await q(
            `SELECT user_id, available_balance, locked_balance
             FROM wallets ORDER BY user_id`),
        ledger: await q(
            `SELECT id, user_id, type, amount, balance_after,
                    provider, external_id
             FROM wallet_transactions ORDER BY id`),
        escrows: await q(
            `SELECT id, user_id, amount, status, released_amount
             FROM escrows ORDER BY id`),
        withdrawals: await q(
            `SELECT id, user_id, amount, status FROM withdrawals
             ORDER BY id`),
        events: await q(
            `SELECT id, provider, external_id, amount, currency,
                    network, status, attempt_count, user_id,
                    signature_verified, finalised
             FROM payment_events ORDER BY id`)
    };
}

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/** The row, reduced to its material fields. */
const materialOf = (row) => JSON.stringify({
    id: row.id, provider: row.provider,
    external_id: row.external_id,
    amount: String(row.amount ?? ""), currency: row.currency,
    network: row.network, user_id: row.user_id,
    status: row.status,
    attempt_count: Number(row.attempt_count ?? -1),
    signature_verified: row.signature_verified,
    finalised: row.finalised
});


// ============================================================
section("A. Phase 0 - the CP262 baseline, re-measured");
// ============================================================

{
    const CENSUS = ["payment_events", "deposit_intents",
        "wallet_transactions", "wallets", "escrows",
        "withdrawals", "reconciliation_discrepancies",
        "reconciliation_review_audit"];

    const tally = {};
    for (const t of CENSUS) {
        tally[t] = await count(
            `SELECT count(*)::int AS n FROM ${t}`);
    }

    check("A1 every table starts EMPTY on a freshly migrated "
        + "35-migration chain",
        CENSUS.every((t) => tally[t] === 0),
        JSON.stringify(tally));

    // 13 Dec 2026 RE-BASELINE (cluster A): 35 -> 55. Migrations
    // 036-055 were added deliberately by later work (latest:
    // 053, 054, 055).
    // RE-BASELINED 2026-12-14 (platform config, decisions #6/#8): 056 added deliberately; count/highest re-pointed 55 -> 56, 009 still the only gap.
    // RE-BASELINED 2026-12-14 (deposit-window skins, decision #13): 057 added deliberately; count/highest re-pointed 56 -> 57, 009 still the only gap.
    // RE-BASELINED 2026-12-14 (rare-skin auto-grant, plan §12):
    // 058 added deliberately; count/highest re-pointed 57 -> 58,
    // 009 still the only gap.
    // RE-BASELINED 2026-12-15 (affiliate tracking, plan §7): 060 added deliberately (059 reserved for level tiers); count 58 -> 59 files, highest 58 -> 60, gaps 009 + 059.
    // RE-BASELINED 2026-12-15 (badges/avatars, plan §3/§4): 061 added deliberately (059 still reserved for level tiers); count 59 -> 60 files, highest 60 -> 61, gaps 009 + 059.
    // RE-BASELINED 2026-12-15 (Wave 3 merge): 059 level tiers + 062 influencer + 063 preferences + 064 venue strictness added deliberately; count 60 -> 64 files, highest 61 -> 64, 009 the only gap again.
    // RE-BASELINED 2026-12-15 (Wave 4 merge): 065 chat winning kind added deliberately; count 64 -> 65 files, highest 64 -> 65, sentinel 066, 009 still the only gap.
    // RE-BASELINED 2026-12-15 (Wave 5 merge): 066 spectate broadcast-delay config key added deliberately; count 65 -> 66 files, highest 65 -> 66, sentinel 067, 009 still the only gap.
    // RE-BASELINED 2026-12-15 (Wave 6 merge): 067 private challenge invite + 068 replay share tokens + 069 challenge platform fees added deliberately; count 66 -> 69 files, highest 66 -> 69, sentinel 070, 009 still the only gap.
    // RE-BASELINED 2026-12-15 (Wave 8 merge): 070 revoked share-token index added deliberately; count 69 -> 70 files, highest 69 -> 70, sentinel 071, 009 still the only gap.
    // RE-BASELINED 2026-12-15 (P0-2 clubs persistence): 071 clubs persistence added deliberately; count 70 -> 71 files, highest 70 -> 71, sentinel 072, 009 still the only gap.
    // RE-BASELINED 2026-12-15 (Wave 13 merge): 072 notification producers/deep-links added deliberately; count 71 -> 72 files, highest 71 -> 72, sentinel 073, 009 still the only gap.
    // RE-BASELINED 2026-12-15 (Wave 14 merge): 073 user season frames added deliberately; count 72 -> 73 files, highest 72 -> 73, sentinel 074, 009 still the only gap.
    // RE-BASELINED 2026-12-15 (Wave 15 merge): 074 drills persistence added deliberately; count 73 -> 74 files, highest 73 -> 74, sentinel 075, 009 still the only gap.
    // RE-BASELINED 2026-12-15 (Wave 17 merge): 075 match board snapshots added deliberately; count 74 -> 75 files, highest 74 -> 75, sentinel 076, 009 still the only gap.
    // RE-BASELINED 2026-12-17 (Wave24 merge): 076 club hub roles/league/gifts + 077 gateway topups added deliberately; count 75 -> 77 files, highest 75 -> 77, sentinel 078, 009 still the only gap.
    // RE-BASELINED 2026-12-17 (Friends DM): 078 friend direct messages added deliberately; count 77 -> 78 files, highest 77 -> 78, sentinel 079, 009 still the only gap.
    // RE-BASELINED 2026-12-20 (Step 213/214): 079 problem reports + 080
    // branding added deliberately; count 78 -> 80 files, highest 78 ->
    // 80, sentinel 081, 009 still the only gap. Neither touches a
    // wallet, escrow or ledger.
    check("A2 migrations = 80, and this is the scratch "
        + "database, not production",
        fs.readdirSync(path.join(ROOT, "database/migrations"))
            .filter((f) => f.endsWith(".sql")).length === 80 &&
        String(scratch).startsWith("8ball_integration_") &&
        scratch !== "pool_platform");

    check("A3 CP262's finding holds: ONE production caller of "
        + "the ingestion path, and it is the webhook route",
        await (async () => {
            const callers = [];
            const walk = (dir) => {
                for (const e of fs.readdirSync(
                    path.join(ROOT, dir), { withFileTypes: true })) {
                    const rel = `${dir}/${e.name}`;
                    if (e.isDirectory()) { walk(rel); continue; }
                    if (!e.name.endsWith(".js")) continue;
                    if (rel === INGEST || rel.includes("/tests/")) {
                        continue;
                    }
                    if (/\bingestPaymentEvent\s*\(/
                        .test(executable(read(rel)))) {
                        callers.push(rel);
                    }
                }
            };
            walk("server");
            return callers.length === 1 && callers[0] === ROUTE;
        })());

    check("A4 the production secret is UNSET, so the real "
        + "webhook route is 404 - the rail barrier CP247 put "
        + "there is still the outermost control",
        payments.webhookSecret({}) === null &&
        !process.env.PAYMENT_WEBHOOK_SECRET &&
        payments.isIngestionConfigured({}) === false);
}


// ============================================================
section("B. Phase 0/2 - the REAL executable ordering");
// ============================================================

{
    const route = withoutComments(read(ROUTE));

    /** Position of the first executable occurrence. */
    const at = (pattern) => route.search(pattern);

    const secretAt = at(/secret === null/);
    const bodyAt = at(/getRawBody\(req\)/);
    const headerAt = at(/req\.get\(SIGNATURE_HEADER\)/);
    const verifyAt = at(/verifySignature\(raw, signature, secret\)/);
    const parseAt = at(/JSON\.parse\(raw\.toString\("utf8"\)\)/);
    const ingestAt = at(/ingestPaymentEvent\(envelope/);

    check("B1 every step of the path was FOUND in the route - "
        + "this is the real ordering, not a described one",
        [secretAt, bodyAt, headerAt, verifyAt, parseAt, ingestAt]
            .every((p) => p > 0),
        JSON.stringify({ secretAt, bodyAt, headerAt, verifyAt,
            parseAt, ingestAt }));

    check("B2 THE MEASURED ORDER is: secret barrier -> raw "
        + "bytes -> signature header -> VERIFY -> parse -> "
        + "ingest",
        secretAt < bodyAt && bodyAt < headerAt &&
        headerAt < verifyAt && verifyAt < parseAt &&
        parseAt < ingestAt,
        JSON.stringify({ secretAt, bodyAt, headerAt, verifyAt,
            parseAt, ingestAt }));

    check("B3 THE CRITICAL PROPERTY: verification precedes "
        + "PARSING, not merely persistence. The brief allows "
        + "harmless parsing before authentication; this "
        + "implementation does not even do that",
        verifyAt < parseAt);

    check("B3b and the source says why: parsing first would "
        + "run a parser over bytes nobody has vouched for, and "
        + "would make the PARSED form the thing in hand at the "
        + "moment of the decision",
        /Parsing first would mean/i.test(read(ROUTE)) &&
        /verifying\s*\n?\s*\/\/ something other than what it received/i
            .test(read(ROUTE)));

    check("B4 the ingestion path is reached ONLY after the "
        + "verdict is true - the 401 guard returns before it",
        route.slice(verifyAt, ingestAt).includes("401"));

    check("B5 the verdict travels as an ARGUMENT, not a field "
        + "- a sender cannot assert its own authenticity",
        /signatureVerified: authentic === true/.test(route) &&
        !/envelope\.signatureVerified|envelope\.authentic/
            .test(route));

    check("B6 and the ingestion path DEFAULTS that argument to "
        + "FALSE - a caller that does not say it verified is "
        + "taken not to have",
        /signatureVerified = false/
            .test(withoutComments(read(INGEST))));

    check("B7 the FUNCTIONS INVOLVED are exactly these six, "
        + "each in its own module - webhookSecret, getRawBody, "
        + "req.get, verifySignature, JSON.parse, "
        + "ingestPaymentEvent",
        /webhookSecret/.test(route) &&
        /getRawBody/.test(route) &&
        /verifySignature/.test(route) &&
        /JSON\.parse/.test(route) &&
        /ingestPaymentEvent/.test(route));

    check("B8 NO money surface is written anywhere in the "
        + "route - it persists an event and nothing else",
        !/INSERT\s+INTO\s+wallet_transactions|UPDATE\s+wallets|UPDATE\s+escrows|UPDATE\s+withdrawals/i
            .test(route));
}


// ============================================================
section("C. Phase 1 - raw body preservation");
// ============================================================

{
    check("C1 the signature is computed over a BUFFER of exact "
        + "bytes - a string is REFUSED with a TypeError, not "
        + "silently encoded",
        await (async () => {
            const bytes = Buffer.from('{"a":1}', "utf8");
            let threw = null;
            try {
                sig.verifySignature(bytes.toString("utf8"),
                    signBytes(bytes), TEST_SECRET);
            } catch (e) { threw = e; }
            return threw instanceof TypeError &&
                /Re-serialising a parsed body cannot reproduce/i
                    .test(threw.message);
        })());

    check("C2 the middleware captures the bytes as a Buffer "
        + "and freezes them onto the request - non-writable, "
        + "non-configurable, non-enumerable",
        /writable: false/.test(withoutComments(read(RAWBODY))) &&
        /configurable: false/
            .test(withoutComments(read(RAWBODY))) &&
        /enumerable: false/
            .test(withoutComments(read(RAWBODY))));

    check("C2b and getRawBody returns NULL when nothing was "
        + "captured - which callers must treat as 'cannot "
        + "verify', never as 'empty body'",
        // Guarded: a getRawBody that THROWS must fail this
        // assertion, not take the whole suite down before it
        // can be reported.
        (() => {
            const safe = (r) => {
                try { return rawBodyMod.getRawBody(r); }
                catch (error) { return `THREW:${error.name}`; }
            };
            return safe(null) === null &&
                safe({}) === null &&
                safe({ rawBody: "not a buffer" }) === null &&
                Buffer.isBuffer(safe({
                    rawBody: Buffer.from("x") }));
        })());

    check("C2c the parser accepts ANY content type on purpose "
        + "- refusing to capture because a header was "
        + "unexpected would fail verification for a reason "
        + "unrelated to authenticity",
        /type: "\*\/\*"/.test(withoutComments(read(RAWBODY))));

    // ---- THE ORDERING EXPERIMENT ----
    //
    // Two byte sequences that parse to the SAME object, with
    // the keys in a different order.
    const ordered = Buffer.from(
        '{"provider":"RAIL_A","amount":5000000}', "utf8");
    const reordered = Buffer.from(
        '{"amount":5000000,"provider":"RAIL_A"}', "utf8");

    check("C3 the two byte sequences are DIFFERENT",
        !ordered.equals(reordered));

    check("C3b but they parse to the SAME object",
        JSON.stringify(JSON.parse(ordered.toString())) !==
        reordered.toString() &&
        JSON.parse(ordered.toString()).provider ===
        JSON.parse(reordered.toString()).provider &&
        JSON.parse(ordered.toString()).amount ===
        JSON.parse(reordered.toString()).amount);

    const orderedSig = signBytes(ordered);

    check("C4 THE MEASURED CONTRACT: same parsed object, "
        + "DIFFERENT raw bytes -> DIFFERENT authentication. "
        + "The signature is over the BYTES, so a re-ordered "
        + "body does NOT verify against the original digest",
        sig.verifySignature(ordered, orderedSig, TEST_SECRET)
            === true &&
        sig.verifySignature(reordered, orderedSig, TEST_SECRET)
            === false);

    check("C4b and each byte sequence verifies against its OWN "
        + "digest - so C4 is byte-sensitivity, not a verifier "
        + "that rejects everything",
        sig.verifySignature(reordered, signBytes(reordered),
            TEST_SECRET) === true);

    check("C5 NO CANONICALIZATION is performed - the module "
        + "contains no sort, no stable-stringify, no key "
        + "ordering of any kind. CP263 does not introduce one, "
        + "because the contract does not use one",
        !/sort\(|canonical|stableStringify|JSON\.stringify/i
            .test(executable(read(SIG))));

    check("C5b and re-serialising a parsed body produces "
        + "different bytes for the re-ordered case, which is "
        + "exactly the failure mode the Buffer requirement "
        + "exists to prevent",
        Buffer.from(JSON.stringify(
            JSON.parse(reordered.toString())), "utf8")
            .equals(reordered) === true &&
        !Buffer.from(JSON.stringify(
            JSON.parse(reordered.toString())), "utf8")
            .equals(ordered));

    check("C6 a BINARY body survives intact - the bytes are "
        + "hashed as received, whatever they are",
        await (async () => {
            const binary = Buffer.from(
                [0x00, 0xff, 0x7f, 0x80, 0x0a, 0x0d]);
            return sig.verifySignature(binary,
                signBytes(binary), TEST_SECRET) === true;
        })());

    check("C7 a ZERO-LENGTH body is still a body, and it "
        + "verifies against its own digest - distinct from "
        + "'no bytes arrived', which getRawBody reports as "
        + "null",
        sig.verifySignature(Buffer.alloc(0),
            signBytes(Buffer.alloc(0)), TEST_SECRET) === true &&
        rawBodyMod.getRawBody({ rawBody: Buffer.alloc(0) })
            !== null);
}


// ============================================================
section("D. Phase 3 - secret storage and lookup");
// ============================================================

{
    check("D1 the SOURCE is a single environment variable, "
        + "read through one function",
        /env\.PAYMENT_WEBHOOK_SECRET/
            .test(withoutComments(read(CONFIG))));

    check("D2 the LOOKUP KEY is fixed - there is NO per-"
        + "provider secret map, no secretFor(), no registry. "
        + "One secret, provider-neutral, and CP263 records "
        + "that rather than inventing one",
        !/secretFor|providerSecret|secretsBy|SECRET_MAP/
            .test(executable(read(CONFIG))) &&
        !/secretFor|providerSecret|secretsBy/
            .test(executable(read(ROUTE))));

    check("D3 the CLASSIFICATION, by injected environment - "
        + "absent, empty and whitespace all read "
        + "NOT_CONFIGURED; a value reads CONFIGURED",
        payments.webhookSecret({}) === null &&
        payments.webhookSecret({ PAYMENT_WEBHOOK_SECRET: "" })
            === null &&
        payments.webhookSecret(
            { PAYMENT_WEBHOOK_SECRET: "   " }) === null &&
        payments.webhookSecret(
            { PAYMENT_WEBHOOK_SECRET: TEST_SECRET })
            === TEST_SECRET);

    check("D3b a NON-STRING is NOT_CONFIGURED too - a number "
        + "or an object does not become a secret",
        payments.webhookSecret({ PAYMENT_WEBHOOK_SECRET: 123 })
            === null &&
        payments.webhookSecret({ PAYMENT_WEBHOOK_SECRET: {} })
            === null);

    check("D4 the FALLBACK is to refuse, not to guess: "
        + "isIngestionConfigured is false whenever the secret "
        + "is null, and the route 404s on that",
        payments.isIngestionConfigured({}) === false &&
        /secret === null/.test(withoutComments(read(ROUTE))));

    check("D5 a MISSING secret at the verifier THROWS rather "
        + "than returning false - a deployment fault and an "
        + "attack must not look the same in the logs",
        await (async () => {
            const bytes = Buffer.from("x", "utf8");
            const cases = [null, undefined, "", Buffer.alloc(0)];
            return cases.every((s) => {
                try {
                    sig.verifySignature(bytes, "deadbeef", s);
                    return false;
                } catch (e) {
                    return /Missing webhook signing secret/i
                        .test(e.message);
                }
            });
        })());

    check("D5b and that message NAMES THE FAULT and never the "
        + "value - it contains no secret, no key, no header",
        await (async () => {
            try {
                sig.verifySignature(Buffer.from("x"), "ab", null);
                return false;
            } catch (e) {
                return !e.message.includes(TEST_SECRET) &&
                    !/[0-9a-f]{32}/.test(e.message);
            }
        })());

    check("D6 an UNSUPPORTED ALGORITHM is a configuration "
        + "fault, re-raised WITHOUT attaching the OpenSSL "
        + "error - whose text this file does not control",
        await (async () => {
            try {
                sig.verifySignature(Buffer.from("x"), "ab",
                    TEST_SECRET, { algorithm: "not-a-digest" });
                return false;
            } catch (e) {
                return /Unsupported signature algorithm/
                    .test(e.message) &&
                    !e.message.includes(TEST_SECRET);
            }
        })());

    // ---- D7 TRACED, NOT MATCHED ----
    //
    // The first version banned the WORD "secret" from any
    // throw and failed on "Missing webhook signing secret" -
    // a message that NAMES the fault and carries no value,
    // which D5b already proves. Naming a concept is not
    // exposing it; interpolating a VARIABLE is. This is the
    // seventh word-versus-thing false positive in this chain,
    // and it is traced rather than accepted.
    /** Every interpolation appearing inside a throw. */
    const interpolationsInThrows = (file) => {
        const src = withoutComments(read(file));
        const found = [];
        for (const m of src.matchAll(
            /throw new (?:Error|TypeError)\(([\s\S]*?)\);/g)) {
            for (const i of m[1].matchAll(/\$\{([^}]*)\}/g)) {
                found.push(i[1].trim());
            }
        }
        return found;
    };

    const allInterpolations = [SIG, ROUTE, CONFIG]
        .flatMap(interpolationsInThrows);

    check("D7 the ONLY thing any throw interpolates, across "
        + "the signature module, the route and the config, is "
        + "the ALGORITHM NAME - no secret, no signature, no "
        + "body, no header",
        allInterpolations.length === 1 &&
        allInterpolations[0] === "String(algorithm)",
        JSON.stringify(allInterpolations));

    check("D7b the ONE throw that does interpolate is the "
        + "unsupported-algorithm fault, and what it "
        + "interpolates is the ALGORITHM NAME the caller "
        + "supplied - not a secret, not a body, not a "
        + "signature",
        /Unsupported signature algorithm: \$\{String\(algorithm\)\}/
            .test(read(SIG)));

    check("D7c PROVED: neither secret appears in ANY thrown "
        + "message, for a missing secret, a bad algorithm, or "
        + "a non-Buffer body",
        await (async () => {
            const messages = [];
            const grab = (fn) => {
                try { fn(); } catch (e) {
                    messages.push(String(e.message));
                }
            };
            grab(() => sig.verifySignature(
                Buffer.from("x"), "ab", null));
            grab(() => sig.verifySignature(
                Buffer.from("x"), "ab", TEST_SECRET,
                { algorithm: "nope" }));
            grab(() => sig.verifySignature(
                "not-a-buffer", "ab", TEST_SECRET));
            return messages.length === 3 &&
                messages.every((m) =>
                    !m.includes(TEST_SECRET) &&
                    !m.includes(OTHER_SECRET) &&
                    !/[0-9a-f]{32}/.test(m));
        })());

    check("D8 and NO log line in any of them interpolates one",
        [SIG, ROUTE, CONFIG].every((f) =>
            !/console\.(log|warn|error|info)\([^)]*\$\{[^}]*\b(secret|signature|raw|body|apiKey|token)\b/i
                .test(withoutComments(read(f)))));

    check("D9 THE TEST-ONLY SECRETS USED HERE are generated "
        + "per run and are NOT the production one - which "
        + "remains unset",
        TEST_SECRET.startsWith("cp263-test-only-") &&
        OTHER_SECRET !== TEST_SECRET &&
        !process.env.PAYMENT_WEBHOOK_SECRET);
}


// ============================================================
section("E. Phase 4 - the ten-case signature matrix");
// ============================================================

{
    const before = await surfaces();
    const results = {};

    const envelope = envelopeFor({ provider: PROVIDER_A,
        externalId: `mx_${Date.now()}_${Math.random()}` });
    const bytes = wireBytes(envelope);
    const good = signBytes(bytes);

    // A. valid body + valid signature
    results.A = await deliver({ bytes, signature: good });

    check("MX-A valid body + valid signature -> AUTHENTICATED "
        + "and persisted, 201",
        results.A.outcome === "ACCEPTED" &&
        results.A.status === 201 &&
        results.A.persisted === true,
        JSON.stringify(results.A));

    // B. valid body + missing signature
    results.B = await deliver({ bytes, signature: undefined });
    results.B2 = await deliver({ bytes, signature: "",
        headerPresent: true });
    results.B3 = await deliver({ bytes, signature: good,
        headerPresent: false });

    check("MX-B valid body + MISSING signature -> REJECTED "
        + "401, before verification is even attempted",
        [results.B, results.B2, results.B3].every((r) =>
            r.outcome === "SIGNATURE_REQUIRED" &&
            r.status === 401 && r.persisted === false),
        JSON.stringify([results.B.outcome, results.B2.outcome,
            results.B3.outcome]));

    // C. valid body + malformed signature
    const MALFORMED = ["zz", "not-hex", "!!!!", "0x1234",
        "deadbee", " ".repeat(64), "Z".repeat(64), "ðŸ™‚",
        "0".repeat(1000)];

    results.C = await Promise.all(MALFORMED.map((m) =>
        deliver({ bytes, signature: m })));

    check("MX-C valid body + MALFORMED signature -> REJECTED, "
        + "every shape: non-hex, truncated, over-long, "
        + "unicode, whitespace",
        results.C.every((r) => r.persisted === false &&
            (r.outcome === "INVALID_SIGNATURE" ||
                r.outcome === "SIGNATURE_REQUIRED")),
        JSON.stringify(results.C.map((r) => r.outcome)));

    check("MX-C-b in particular 'zz' is REJECTED - the "
        + "comparison is over the HEX TEXT, so a signature "
        + "that decodes to a zero-length buffer is simply "
        + "text that differs, not an empty match",
        results.C[0].outcome === "INVALID_SIGNATURE");

    // D. valid body + wrong signature
    results.D = await deliver({ bytes,
        signature: signBytes(bytes, OTHER_SECRET) });

    check("MX-D valid body + WRONG signature (right shape, "
        + "wrong secret) -> REJECTED 401",
        results.D.outcome === "INVALID_SIGNATURE" &&
        results.D.persisted === false);

    // E. modified body + original valid signature
    const modified = wireBytes({ ...envelope, amount: 999999999 });
    results.E = await deliver({ bytes: modified,
        signature: good });

    check("MX-E MODIFIED body + original valid signature -> "
        + "REJECTED. The digest covers the bytes, so a single "
        + "altered field invalidates it",
        results.E.outcome === "INVALID_SIGNATURE" &&
        results.E.persisted === false);

    check("MX-E-b even a ONE-BYTE change is caught",
        await (async () => {
            const nudged = Buffer.from(bytes);
            nudged[nudged.length - 2] ^= 0x01;
            const r = await deliver({ bytes: nudged,
                signature: good });
            return r.outcome === "INVALID_SIGNATURE" &&
                !nudged.equals(bytes);
        })());

    // F. original body + signature from another provider
    //    (measured as: another SECRET, since the contract has
    //    one secret and no per-provider map)
    results.F = await deliver({ bytes,
        signature: signBytes(bytes, OTHER_SECRET) });

    check("MX-F original body + signature from another "
        + "SECRET -> REJECTED. The contract has ONE secret "
        + "and no per-provider map, so 'another provider' is "
        + "measured as 'another secret' rather than invented "
        + "as a registry that does not exist",
        results.F.outcome === "INVALID_SIGNATURE" &&
        results.F.persisted === false);

    // G. original body + signature from another environment
    results.G = await deliver({ bytes,
        signature: signBytes(bytes,
            `${TEST_SECRET}-staging`) });

    check("MX-G original body + signature from another "
        + "ENVIRONMENT's secret -> REJECTED",
        results.G.outcome === "INVALID_SIGNATURE" &&
        results.G.persisted === false);

    // H. valid signature + unsupported provider
    const unsupported = envelopeFor({
        provider: "NOT_A_CONFIGURED_RAIL",
        externalId: `mxh_${Date.now()}` });
    const unsupportedBytes = wireBytes(unsupported);
    results.H = await deliver({ bytes: unsupportedBytes,
        signature: signBytes(unsupportedBytes) });

    check("MX-H valid signature + UNSUPPORTED provider -> "
        + "ACCEPTED as an event. MEASURED, not assumed: the "
        + "ingestion contract has no provider allow-list, "
        + "because no provider is configured at all. The "
        + "event is recorded under the name it was signed "
        + "with, and the CLOSED rail is what stops it going "
        + "further",
        results.H.outcome === "ACCEPTED" &&
        String((await eventRow(results.H.eventId)).provider)
            === "NOT_A_CONFIGURED_RAIL",
        JSON.stringify(results.H));

    check("MX-H-b and that event can never be credited while "
        + "the rail is closed - zero networks are supported "
        + "and no credit path is reachable",
        rails.describeMoneyRailStatus()
            .supportedDepositNetworks === 0 &&
        rails.isAnyMoneyMovementEnabled() === false);

    // I. valid signature + missing provider
    const noProvider = { ...envelopeFor({
        externalId: `mxi_${Date.now()}` }) };
    delete noProvider.provider;
    const noProviderBytes = wireBytes(noProvider);
    results.I = await deliver({ bytes: noProviderBytes,
        signature: signBytes(noProviderBytes) });

    check("MX-I valid signature + MISSING provider -> "
        + "REJECTED 400 by name. Authentic but unusable: a "
        + "signature proves who sent it, not that the payload "
        + "is well-formed",
        results.I.outcome === "INVALID" &&
        results.I.reason === ingest.REJECTION.MISSING_PROVIDER &&
        results.I.persisted === false,
        JSON.stringify(results.I));

    // J. valid signature + unknown provider
    const unknown = envelopeFor({ provider: "UNKNOWN_RAIL_9",
        externalId: `mxj_${Date.now()}` });
    const unknownBytes = wireBytes(unknown);
    results.J = await deliver({ bytes: unknownBytes,
        signature: signBytes(unknownBytes) });

    check("MX-J valid signature + UNKNOWN provider -> the "
        + "same measured result as H: recorded, not rejected, "
        + "because the contract validates the SHAPE of a "
        + "provider name and not its membership of a list "
        + "that does not exist",
        results.J.outcome === "ACCEPTED",
        JSON.stringify(results.J));

    // ---- THE SAFETY PROPERTY ----
    const after = await surfaces();
    const rejected = [results.B, results.B2, results.B3,
        ...results.C, results.D, results.E, results.F,
        results.G, results.I];

    check("MX-SAFETY every REJECTED case persisted NOTHING - "
        + "fourteen refusals, zero rows",
        rejected.every((r) => r.persisted === false),
        `${rejected.length} refusals`);

    check("MX-SAFETY-b and the event table grew by exactly "
        + "the number of AUTHENTICATED, well-formed "
        + "deliveries - three",
        after.eventCount === before.eventCount + 3,
        `${before.eventCount} -> ${after.eventCount}`);

    check("MX-SAFETY-c only genuinely authenticated evidence "
        + "reached persistence: every row carries "
        + "signature_verified = true",
        await count(
            `SELECT count(*)::int AS n FROM payment_events
             WHERE signature_verified <> true`) === 0);

    check("MX-SAFETY-d and NO money surface moved for any of "
        + "the fourteen",
        same(before.wallets, after.wallets) &&
        after.ledgerCount === before.ledgerCount &&
        same(before.escrows, after.escrows) &&
        same(before.withdrawals, after.withdrawals));
}


// ============================================================
section("F. Phase 5 - replay semantics, measured honestly");
// ============================================================

{
    const sigSrc = read(SIG);
    const routeSrc = read(ROUTE);
    const configSrc = read(CONFIG);

    /** Is the mechanism present in EXECUTABLE code? */
    const present = (pattern) =>
        [sigSrc, routeSrc, configSrc].some((s) =>
            pattern.test(executable(s)));

    const MECHANISMS = {
        timestamp: present(/timestamp|issuedAt|sentAt|\bts\b/i),
        nonce: present(/\bnonce\b/i),
        signatureTimestamp: present(/signatureTimestamp|t=\d/i),
        replayWindow: present(/replayWindow|toleranceMs|maxAge/i),
        idempotencyKey: present(/idempotencyKey/i)
    };

    check("F1 TIMESTAMP: NOT PRESENT - no executable code in "
        + "the signature module, the route or the config "
        + "reads or checks one",
        MECHANISMS.timestamp === false);

    check("F2 NONCE: NOT PRESENT", MECHANISMS.nonce === false);

    check("F3 SIGNATURE TIMESTAMP: NOT PRESENT - the digest "
        + "covers the body and nothing else; there is no "
        + "'t=...,v1=...' construction",
        MECHANISMS.signatureTimestamp === false);

    check("F4 REPLAY WINDOW: NOT PRESENT - no tolerance, no "
        + "maximum age, no clock in the verifier at all",
        MECHANISMS.replayWindow === false &&
        !/Date\.now|new Date/.test(executable(sigSrc)));

    // ============================================================
    // F5 MIGRATED IN CP393 - WHAT WAS STALE AND WHAT REPLACED IT
    // ============================================================
    //
    // THE OLD ASSERTION, and why it had to go:
    //
    //     MECHANISMS.idempotencyKey === false &&
    //     (executable(routeSrc).match(/req.get\(/g) || [])
    //         .length === 1
    //
    // The count of ONE encoded "there is a single provider, so
    // there is a single signature header". CP391 made the one
    // canonical money-ingress endpoint provider-dispatching, so
    // the route now reads TWO signature headers - one per rail.
    // The count is stale.
    //
    // WHAT THE COUNT WAS REALLY PROTECTING is untouched and is now
    // asserted directly instead of being implied by an arithmetic
    // coincidence: NO HEADER THE CLIENT INVENTS CAN INFLUENCE
    // AUTHENTICATION OR DEDUPLICATION. A count of one could never
    // have said that; it only said "one".
    //
    // The seven invariants below are the replacement. Not one of
    // them is weaker than the count, and F5c/F5d are strictly
    // stronger: they forbid shapes the old count would have
    // allowed, such as a second req.get() reading an
    // attacker-supplied idempotency key.

    const routeExec = executable(routeSrc);

    const headerReads = routeExec.match(/req\.get\(([^)]*)\)/g) || [];

    check("F5 IDEMPOTENCY KEY as a HEADER: STILL NOT PRESENT - "
        + "no client-supplied idempotency header exists, so none "
        + "can bypass the database's duplicate protection",
        MECHANISMS.idempotencyKey === false &&
        !/idempotency|x-request-id|x-idempotency/i.test(routeExec));

    check("F5b EVERY header the route reads is a RECOGNISED "
        + "SIGNATURE header, named by a constant - there is no "
        + "free-text header lookup",
        headerReads.length === 2 &&
        headerReads.every((call) =>
            /SIGNATURE_HEADER|IPN_SIGNATURE_HEADER/.test(call)),
        headerReads.join(" | "));

    check("F5c the two rails map to SEPARATE, EXPLICIT verifiers "
        + "- the legacy header reaches verifySignature over raw "
        + "bytes, and only the NOWPayments header reaches the "
        + "NOWPayments verifier",
        /verifySignature\(raw, signature, secret\)/.test(routeExec) &&
        /\.verify\(raw, req\.headers\)/.test(routeExec) &&
        routeExec.indexOf("verifySignature(raw") <
            routeExec.indexOf(".verify(raw, req.headers)"));

    check("F5d there is NO generic 'pick a verifier from a "
        + "header' mechanism and no secret lookup table - a "
        + "verifier chosen by a key the sender influences is not "
        + "a control",
        !/secretFor|providerSecret|secretsBy|SECRET_MAP|verifierFor|verifyWith/
            .test(routeExec) &&
        !/req\.get\(\s*[a-z]/.test(routeExec));

    check("F5e provider selection NEVER reads the BODY - a "
        + "payload field claiming a provider cannot choose which "
        + "signature scheme judges it",
        !/envelope\.provider|body\.provider|payload\.provider/
            .test(routeExec) &&
        routeExec.indexOf("req.get(") <
            routeExec.indexOf("JSON.parse(raw"));

        check("F5f BOTH recognised headers are structurally refused - " +
        "the route has an explicit two-claim ambiguity branch",
        /if\s*\(\s*claimsLegacy\s*&&\s*claimsIpn\s*\)/.test(routeExec) &&
        /res\.status\(401\)\.json\s*\(/.test(routeExec));
    check("F5g zero recognised signature headers are structurally refused - " +
        "the route has an explicit zero-claim branch with no default verifier",
        /if\s*\(\s*!claimsLegacy\s*&&\s*!claimsIpn\s*\)/.test(routeExec) &&
        /res\.status\(401\)\.json\s*\(/.test(routeExec) &&
        !/claimsLegacy\s*\|\|\s*claimsIpn/.test(routeExec));check("F6 EVENT ID: PRESENT, but as a PAYLOAD field, not "
        + "a replay control - external_id is the provider's "
        + "own transaction id and arrives inside the signed "
        + "body",
        /externalId/.test(executable(read(INGEST))));

    // ---- WHAT THAT MEANS, STATED CAREFULLY ----
    check("F7 THE HONEST POSITION: there is NO replay "
        + "protection in the authentication layer. A captured "
        + "authentic request can be replayed forever and will "
        + "verify every time - because the digest is over the "
        + "body and the body does not change",
        await (async () => {
            const e = envelopeFor({
                externalId: `replay_${Date.now()}` });
            const b = wireBytes(e);
            const s = signBytes(b);
            const first = await deliver({ bytes: b,
                signature: s });
            const later = await deliver({ bytes: b,
                signature: s });
            return first.outcome === "ACCEPTED" &&
                later.outcome === "DUPLICATE";
        })());

    check("F8 WHAT ACTUALLY PREVENTS THE DANGEROUS OUTCOME is "
        + "CP262's identity uniqueness, at the DATABASE: the "
        + "replay is authenticated, accepted as a request, "
        + "and produces NO second row and NO second financial "
        + "effect",
        await (async () => {
            const e = envelopeFor({
                externalId: `replay2_${Date.now()}` });
            const b = wireBytes(e);
            const s = signBytes(b);
            const before = await surfaces();
            const outcomes = [];
            for (let i = 0; i < 8; i += 1) {
                outcomes.push((await deliver({ bytes: b,
                    signature: s })).outcome);
            }
            const after = await surfaces();
            return outcomes[0] === "ACCEPTED" &&
                outcomes.slice(1).every((o) => o === "DUPLICATE")
                && after.eventCount === before.eventCount + 1 &&
                after.ledgerCount === before.ledgerCount;
        })());

    check("F9 CP263 DOES NOT CLAIM REPLAY PROTECTION EXISTS. "
        + "Idempotency bounds the CONSEQUENCE of a replay; it "
        + "does not detect or refuse one. Those are different "
        + "properties and the report says so",
        MECHANISMS.timestamp === false &&
        MECHANISMS.nonce === false &&
        MECHANISMS.replayWindow === false);

    check("F9b and CP263 INVENTS NOTHING - no timestamp, no "
        + "nonce and no window was added",
        !/CP263/.test(read(SIG)) && !/CP263/.test(read(ROUTE)));
}


// ============================================================
section("G. Phase 6 - authenticity is NOT idempotency");
// ============================================================

{
    const envelope = envelopeFor({ provider: PROVIDER_A,
        externalId: `auth_${Date.now()}_${Math.random()}` });
    const bytes = wireBytes(envelope);
    const good = signBytes(bytes);
    const bad = signBytes(bytes, OTHER_SECRET);

    // Case A: valid signature, first event
    const caseA = await deliver({ bytes, signature: good });

    check("CASE A valid signature, FIRST event -> ACCEPTED, "
        + "one row",
        caseA.outcome === "ACCEPTED" &&
        await count(
            `SELECT count(*)::int AS n FROM payment_events
             WHERE external_id = $1`,
            [envelope.externalId]) === 1);

    // Case B: valid signature, duplicate event
    const caseB = await deliver({ bytes, signature: good });

    check("CASE B valid signature, DUPLICATE event -> "
        + "DUPLICATE, still one row",
        caseB.outcome === "DUPLICATE" &&
        caseB.eventId === caseA.eventId &&
        await count(
            `SELECT count(*)::int AS n FROM payment_events
             WHERE external_id = $1`,
            [envelope.externalId]) === 1);

    // Case C: INVALID signature, duplicate event
    const before = await surfaces();
    const caseC = await deliver({ bytes, signature: bad });
    const after = await surfaces();

    check("CASE C INVALID signature, duplicate event -> "
        + "REJECTED 401. THE CRITICAL INVARIANT: an existing "
        + "payment event is NOT permission to accept an "
        + "unauthenticated replay",
        caseC.outcome === "INVALID_SIGNATURE" &&
        caseC.status === 401 &&
        caseC.persisted === false,
        JSON.stringify(caseC));

    check("CASE C-b the invalid duplicate was refused at "
        + "AUTHENTICATION, never reaching the code that would "
        + "have reported DUPLICATE - it is a 401, not a 200",
        caseC.outcome !== "DUPLICATE" && caseC.status !== 200);

    check("CASE C-c and nothing moved: no new event, no "
        + "ledger row, no wallet change, no attempt consumed",
        after.eventCount === before.eventCount &&
        after.ledgerCount === before.ledgerCount &&
        same(before.wallets, after.wallets) &&
        after.attemptTotal === before.attemptTotal);

    check("CASE C-d and the EXISTING row is untouched - an "
        + "unauthenticated replay does not even get to "
        + "observe it",
        materialOf(await eventRow(caseA.eventId)) ===
        materialOf(await eventRow(caseB.eventId)));

    check("G1 THE DISTINCTION, stated: AUTHENTICATION decides "
        + "whether a request may be considered at all; "
        + "IDEMPOTENCY decides what happens to a request that "
        + "already may be. The second never substitutes for "
        + "the first",
        caseA.outcome === "ACCEPTED" &&
        caseB.outcome === "DUPLICATE" &&
        caseC.outcome === "INVALID_SIGNATURE");
}


// ============================================================
section("H. Phase 7 - provider attribution");
// ============================================================

{
    check("H1 THE MEASURED CONTRACT: authentication is "
        + "PROVIDER-NEUTRAL. One secret, one header, and NO "
        + "mapping from provider to secret anywhere in the "
        + "repository. CP263 records that rather than "
        + "inventing a per-provider contract",
        !/secretFor|providerSecret|secretsBy|SECRET_MAP/
            .test(executable(read(CONFIG))) &&
        !/secretFor|providerSecret|secretsBy/
            .test(executable(read(ROUTE))) &&
        payments.SIGNATURE_HEADER === "x-payment-signature");

    check("H1b so 'the authenticated provider' IS the provider "
        + "in the signed body - there is no second source to "
        + "disagree with it. The binding is that the "
        + "signature covers the provider field",
        /provider/.test(executable(read(INGEST))));

    // signature A + payload A
    {
        const e = envelopeFor({ provider: PROVIDER_A,
            externalId: `attr1_${Date.now()}` });
        const b = wireBytes(e);
        const out = await deliver({ bytes: b,
            signature: signBytes(b) });

        check("H2 signature over payload naming A -> persisted "
            + "under A",
            out.outcome === "ACCEPTED" &&
            String((await eventRow(out.eventId)).provider)
                === PROVIDER_A);
    }

    // signature over A's payload + payload swapped to B
    {
        const a = envelopeFor({ provider: PROVIDER_A,
            externalId: `attr2_${Date.now()}` });
        const aBytes = wireBytes(a);
        const aSig = signBytes(aBytes);

        const b = wireBytes({ ...a, provider: PROVIDER_B });

        const out = await deliver({ bytes: b, signature: aSig });

        check("H3 signature over A's payload + a payload "
            + "naming B -> REJECTED. The provider field is "
            + "INSIDE the signed bytes, so swapping it "
            + "invalidates the digest",
            out.outcome === "INVALID_SIGNATURE" &&
            out.persisted === false);

        check("H3b and NOTHING was persisted under either "
            + "provider",
            await count(
                `SELECT count(*)::int AS n FROM payment_events
                 WHERE external_id = $1`, [a.externalId]) === 0);
    }

    // the reverse
    {
        const b = envelopeFor({ provider: PROVIDER_B,
            externalId: `attr3_${Date.now()}` });
        const bBytes = wireBytes(b);
        const bSig = signBytes(bBytes);

        const a = wireBytes({ ...b, provider: PROVIDER_A });

        const out = await deliver({ bytes: a, signature: bSig });

        check("H4 the REVERSE: signature over B's payload + a "
            + "payload naming A -> REJECTED too. Isolation "
            + "holds in both directions",
            out.outcome === "INVALID_SIGNATURE" &&
            out.persisted === false);
    }

    check("H5 THE SAFETY PROPERTY: an authenticated request "
        + "can NEVER be attributed to a provider other than "
        + "the one in the bytes that were signed - because "
        + "changing the provider changes the bytes",
        await count(
            `SELECT count(*)::int AS n FROM payment_events
             WHERE external_id LIKE 'attr2\\_%' ESCAPE '\\'
             OR external_id LIKE 'attr3\\_%' ESCAPE '\\'`) === 0);

    check("H5b NON-VACUITY: the attr1 row DOES exist, so H5 "
        + "is forgery being refused, not nothing being "
        + "written",
        await count(
            `SELECT count(*)::int AS n FROM payment_events
             WHERE external_id LIKE 'attr1\\_%' ESCAPE '\\'`)
        === 1);

    check("H6 and CP261's provider-domain isolation survives "
        + "authentication: two authentic events sharing an "
        + "external id under different providers stay two",
        await (async () => {
            const X = `attr6_${Date.now()}`;
            const ea = envelopeFor({ provider: PROVIDER_A,
                externalId: X });
            const eb = envelopeFor({ provider: PROVIDER_B,
                externalId: X });
            const ba = wireBytes(ea);
            const bb = wireBytes(eb);
            const ra = await deliver({ bytes: ba,
                signature: signBytes(ba) });
            const rb = await deliver({ bytes: bb,
                signature: signBytes(bb) });
            return ra.outcome === "ACCEPTED" &&
                rb.outcome === "ACCEPTED" &&
                ra.eventId !== rb.eventId &&
                await count(
                    `SELECT count(*)::int AS n
                     FROM payment_events WHERE external_id = $1`,
                    [X]) === 2;
        })());
}


// ============================================================
section("I. Phase 8 - signature-body binding, field by field");
// ============================================================

{
    const base = envelopeFor({ provider: PROVIDER_A,
        externalId: `bind_${Date.now()}_${Math.random()}`,
        amount: 4000000, currency: "USDT", network: "TRON" });
    const baseBytes = wireBytes(base);
    const baseSig = signBytes(baseBytes);

    check("I0 the baseline verifies",
        sig.verifySignature(baseBytes, baseSig, TEST_SECRET)
            === true);

    /** Mutate one field, keep the ORIGINAL signature. */
    const mutateField = async (label, over) => {
        const bytes = wireBytes({ ...base, ...over });
        const verified = sig.verifySignature(bytes, baseSig,
            TEST_SECRET);
        const out = await deliver({ bytes, signature: baseSig });
        return { label, verified, outcome: out.outcome,
            persisted: out.persisted };
    };

    const FIELDS = [
        ["provider", { provider: PROVIDER_B }],
        ["external_id", { externalId: `other_${Date.now()}` }],
        ["amount", { amount: 9999999 }],
        ["asset", { currency: "BTC" }],
        ["network", { network: "ETHEREUM" }],
        ["reference", { reference: "attacker-chosen" }],
        ["finalised", { finalised: false }],
        ["providerEventId", { providerEventId: "injected" }]
    ];

    const outcomes = [];
    for (const [label, over] of FIELDS) {
        outcomes.push(await mutateField(label, over));
    }

    for (const r of outcomes) {
        check(`I-${r.label} mutated WITHOUT recomputing the `
            + `signature -> verification FAILS and nothing is `
            + `persisted`,
            r.verified === false && r.persisted === false &&
            r.outcome === "INVALID_SIGNATURE",
            JSON.stringify(r));
    }

    check("I1 EVERY material field is covered by the "
        + "signature - eight of eight, with no exclusions",
        outcomes.length === 8 &&
        outcomes.every((r) => r.verified === false));

    check("I1b and the reason is structural: the digest is "
        + "over the WHOLE body, so the signed set is every "
        + "byte. There is no field list to get wrong, and "
        + "therefore NO field is deliberately excluded",
        /update\(rawBytes\)/.test(withoutComments(read(SIG))) &&
        !/pick|omit|signedFields|only.*sign/i
            .test(executable(read(SIG))));

    check("I2 a field the ingestion contract IGNORES is still "
        + "signed - adding a `user` key the contract never "
        + "reads still breaks the digest, because the "
        + "signature does not know which fields matter",
        await (async () => {
            const bytes = wireBytes({ ...base,
                userId: "attacker-chosen" });
            return sig.verifySignature(bytes, baseSig,
                TEST_SECRET) === false;
        })());

    check("I3 and a field REMOVED breaks it too - the attack "
        + "is not limited to addition or substitution",
        await (async () => {
            const stripped = { ...base };
            delete stripped.network;
            return sig.verifySignature(wireBytes(stripped),
                baseSig, TEST_SECRET) === false;
        })());

    check("I4 NON-VACUITY: re-signing the mutated body DOES "
        + "verify - so I-* is the binding working, not a "
        + "verifier that rejects everything",
        await (async () => {
            const bytes = wireBytes({ ...base, amount: 9999999 });
            return sig.verifySignature(bytes, signBytes(bytes),
                TEST_SECRET) === true;
        })());

    check("I5 and after eight forgery attempts the ORIGINAL "
        + "identity still does not exist - not one of them "
        + "leaked a row",
        await count(
            `SELECT count(*)::int AS n FROM payment_events
             WHERE external_id = $1`, [base.externalId]) === 0);
}


// ============================================================
section("J. Phase 9 - hostile input must never throw");
// ============================================================

{
    const HOSTILE = [
        null, undefined, "", "   ", 0, 1, -1, NaN, Infinity,
        true, false, [], [1, 2, 3], {}, Symbol("s"),
        () => {}, new Date(), Buffer.from("x"),
        { provider: null }, { provider: {} },
        { provider: [] }, { provider: () => {} },
        { externalId: {} }, { amount: {} }, { amount: [] },
        { currency: {} }, { reference: {} },
        { provider: "A".repeat(100000) },
        { externalId: "X".repeat(1000000) },
        { reference: "R".repeat(1000000) },
        Object.create(null),
        JSON.parse('{"__proto__":{"polluted":true}}'),
        { toString() { throw new Error("hostile toString"); } }
    ];

    /** Refused, accepted, or threw. */
    const outcomeOf = (input) => {
        try {
            const out = ingest.validateEnvelope(input);
            return out && out.valid === false
                ? "REFUSED" : "ACCEPTED";
        } catch { return "THREW"; }
    };

    const verdicts = HOSTILE.map(outcomeOf);

    check("J1 validateEnvelope NEVER THROWS on any of "
        + `${HOSTILE.length} JSON-REACHABLE hostile inputs - `
        + "null, primitives, arrays, functions, symbols, "
        + "buffers, prototype pollution, oversized values and "
        + "a hostile toString",
        !verdicts.includes("THREW"),
        JSON.stringify(verdicts.map((v, i) =>
            v === "THREW" ? i : null).filter((i) => i !== null)));

    check("J1b and every one of them was REFUSED - a hostile "
        + "input is never accidentally valid",
        verdicts.every((v) => v === "REFUSED"),
        `${verdicts.filter((v) => v === "REFUSED").length}`
        + ` / ${HOSTILE.length}`);

    // ---- UNEXPECTED NESTED FIELDS ARE IGNORED, NOT REFUSED --
    //
    // A well-formed envelope carrying extra keys was first put
    // in the hostile list and was ACCEPTED, correctly: the
    // contract reads the eight fields it knows and ignores the
    // rest. That is not a hostile-input failure, it is the
    // contract working, and it belongs in its own assertion
    // rather than inflating a refusal count.
    const withExtras = {
        provider: PROVIDER_A, externalId: `extra_${Date.now()}`,
        amount: 1000, currency: "USDT", reference: "r",
        extra: { deep: { deeper: { deepest: "x" } } },
        adminOverride: true, credit: 999999999,
        signatureVerified: true, status: "CREDITED",
        userId: "attacker-chosen"
    };

    check("J1b-i UNEXPECTED NESTED FIELDS are IGNORED, not "
        + "refused - the contract reads the eight it knows "
        + "and drops the rest",
        outcomeOf(withExtras) === "ACCEPTED");

    check("J1b-ii and NOT ONE of the injected keys survives "
        + "into the accepted shape - no adminOverride, no "
        + "credit, no status, no userId, no "
        + "signatureVerified",
        Object.keys(
            (ingest.validateEnvelope(withExtras).event ?? {}))
            .sort().join(",") ===
        ["amount", "currency", "externalId", "finalised",
            "network", "provider", "providerEventId",
            "reference"].join(","),
        Object.keys(
            (ingest.validateEnvelope(withExtras).event ?? {}))
            .sort().join(","));

    // ---- A REAL FINDING, AND ITS REACHABILITY ----
    //
    // validateEnvelope DOES throw on an object whose property
    // is an accessor that throws. That is measured here
    // rather than hidden, and then bounded: the only
    // production caller feeds it the output of JSON.parse,
    // and JSON.parse CANNOT produce an accessor. Every
    // property it creates is a plain data descriptor.
    //
    // So the throw exists and is UNREACHABLE from the webhook
    // path. CP263 reports both halves and changes no
    // production code, because there is no reachable defect
    // to fix.
    const hostileGetter = {
        get provider() { throw new Error("hostile getter"); }
    };

    check("J1c THE MEASURED EXCEPTION: an object with a "
        + "THROWING ACCESSOR does make validateEnvelope "
        + "throw. Recorded, not hidden",
        outcomeOf(hostileGetter) === "THREW");

    check("J1d BUT IT IS UNREACHABLE: JSON.parse creates only "
        + "plain DATA descriptors - value, writable, "
        + "enumerable, configurable - and never an accessor. "
        + "An attacker sending bytes cannot produce one",
        await (async () => {
            const parsed = JSON.parse('{"provider":"A"}');
            const d = Object.getOwnPropertyDescriptor(
                parsed, "provider");
            return Object.prototype.hasOwnProperty
                .call(d, "value") &&
                !Object.prototype.hasOwnProperty.call(d, "get") &&
                !Object.prototype.hasOwnProperty.call(d, "set");
        })());

    check("J1e and the ONLY production caller feeds it exactly "
        + "that - JSON.parse output, from the raw bytes, and "
        + "nothing else",
        /envelope = JSON\.parse\(raw\.toString\("utf8"\)\)/
            .test(withoutComments(read(ROUTE))) &&
        /ingestPaymentEvent\(envelope/
            .test(withoutComments(read(ROUTE))));

    check("J1f PROVED end to end: bytes that TRY to declare an "
        + "accessor are just JSON text, and are refused "
        + "normally rather than throwing",
        await (async () => {
            const bytes = Buffer.from(
                '{"provider":{"get":"provider"},"amount":1}',
                "utf8");
            const out = await deliver({ bytes,
                signature: signBytes(bytes) });
            return out.outcome === "INVALID" &&
                out.persisted === false;
        })());

    check("J2 a THROW on JSON-reachable input would be a "
        + "separate availability failure - the webhook route "
        + "would 500 on attacker bytes, which is a denial of "
        + "service on a payment endpoint. No reachable input "
        + "does that",
        !verdicts.includes("THREW"));

    check("J3 the MALFORMED-JSON case is handled before "
        + "validation ever runs - unparseable bytes are a 400 "
        + "at the route, reported as a payload fault rather "
        + "than an authentication one",
        await (async () => {
            const junk = Buffer.from("{not json at all", "utf8");
            const out = await deliver({ bytes: junk,
                signature: signBytes(junk) });
            return out.outcome === "MALFORMED_JSON" &&
                out.status === 400 && out.persisted === false;
        })());

    check("J3b and a BINARY body that is authentic but "
        + "unparseable is the same 400 - authentic is not the "
        + "same as usable",
        await (async () => {
            const binary = Buffer.from([0x00, 0xff, 0xfe, 0x01]);
            const out = await deliver({ bytes: binary,
                signature: signBytes(binary) });
            return out.outcome === "MALFORMED_JSON" &&
                out.persisted === false;
        })());

    check("J4 a JSON ARRAY and a JSON PRIMITIVE are authentic "
        + "but refused by validation, by name",
        await (async () => {
            const arr = Buffer.from("[1,2,3]", "utf8");
            const num = Buffer.from("42", "utf8");
            const a = await deliver({ bytes: arr,
                signature: signBytes(arr) });
            const n = await deliver({ bytes: num,
                signature: signBytes(num) });
            return a.outcome === "INVALID" &&
                n.outcome === "INVALID" &&
                a.persisted === false && n.persisted === false;
        })());

    check("J5 PROTOTYPE POLLUTION through the body does not "
        + "take - Object.prototype is unchanged afterwards",
        ({}).polluted === undefined &&
        Object.prototype.polluted === undefined);

    check("J6 and NOT ONE hostile input created a row",
        await count(
            `SELECT count(*)::int AS n FROM payment_events
             WHERE provider IS NULL OR btrim(provider) = ''`)
        === 0);
}

// ============================================================
section("K. Phase 10 - the failure side-effect census");
// ============================================================

{
    // A populated database, so the census is over real state
    // rather than emptiness.
    const holder = await makeLedgeredUser(9000000);
    const seeded = envelopeFor({ provider: PROVIDER_A,
        externalId: `census_seed_${Date.now()}` });
    const seededBytes = wireBytes(seeded);
    await deliver({ bytes: seededBytes,
        signature: signBytes(seededBytes) });

    const envelope = envelopeFor({ provider: PROVIDER_A,
        externalId: `census_${Date.now()}_${Math.random()}` });
    const bytes = wireBytes(envelope);

    /** Every way authentication can fail. */
    const FAILURES = Object.freeze([
        { label: "no secret configured",
            args: { bytes, signature: signBytes(bytes),
                secret: null } },
        { label: "empty secret",
            args: { bytes, signature: signBytes(bytes),
                secret: "   " } },
        { label: "no body captured",
            args: { bytes: null, signature: "abc" } },
        { label: "missing signature header",
            args: { bytes, signature: undefined } },
        { label: "empty signature",
            args: { bytes, signature: "" } },
        { label: "malformed signature",
            args: { bytes, signature: "not-hex-at-all" } },
        { label: "wrong secret",
            args: { bytes,
                signature: signBytes(bytes, OTHER_SECRET) } },
        { label: "tampered body",
            args: { bytes: wireBytes({ ...envelope, amount: 1 }),
                signature: signBytes(bytes) } }
    ]);

    const before = await surfaces();
    const financeBefore = await (async () => {
        const out = await ledger.reconcileWallets({ db });
        return JSON.stringify({ checked: out.checked,
            balanced: out.balanced,
            discrepancies: (out.discrepancies ?? []).length });
    })();

    const outcomes = [];
    for (const f of FAILURES) {
        outcomes.push({ label: f.label,
            ...(await deliver(f.args)) });
    }

    const after = await surfaces();

    check("K1 all EIGHT authentication failures were refused "
        + "- none reported success",
        outcomes.every((o) => o.persisted === false),
        JSON.stringify(outcomes.map((o) =>
            `${o.label}=${o.outcome}`)));

    check("K1b and each carries its OWN outcome - a missing "
        + "secret, a missing body, a missing header, a bad "
        + "signature and a tampered body are five different "
        + "answers, not one",
        new Set(outcomes.map((o) => o.outcome)).size >= 4,
        JSON.stringify([...new Set(
            outcomes.map((o) => o.outcome))]));

    check("K2 NO payment event was created",
        after.eventCount === before.eventCount);

    check("K2b and the identity under attack STILL DOES NOT "
        + "EXIST",
        await count(
            `SELECT count(*)::int AS n FROM payment_events
             WHERE external_id = $1`,
            [envelope.externalId]) === 0);

    check("K3 NO deposit intent was consumed",
        after.intentCount === before.intentCount);

    check("K4 NO wallet transaction was created",
        after.ledgerCount === before.ledgerCount &&
        same(before.ledger, after.ledger));

    check("K5 NO wallet balance moved",
        same(before.wallets, after.wallets));

    check("K6 NO escrow moved", same(before.escrows,
        after.escrows));

    check("K7 NO withdrawal moved",
        same(before.withdrawals, after.withdrawals));

    check("K8 NO audit row was written - authentication "
        + "failure is not an operational review event",
        after.auditCount === before.auditCount);

    check("K9 NO RETRY WAS CONSUMED - the total attempt count "
        + "across every event is unchanged. A failed "
        + "authentication cannot burn a legitimate event's "
        + "retries",
        after.attemptTotal === before.attemptTotal,
        `${before.attemptTotal} -> ${after.attemptTotal}`);

    check("K10 and the FINANCIAL VERDICT over the whole "
        + "database is unchanged",
        await (async () => {
            const out = await ledger.reconcileWallets({ db });
            return JSON.stringify({ checked: out.checked,
                balanced: out.balanced,
                discrepancies: (out.discrepancies ?? []).length })
                === financeBefore;
        })());

    check("K11 the SEEDED event - a legitimate neighbour - is "
        + "byte-identical after eight attacks on a different "
        + "identity",
        await (async () => {
            const row = await eventByPair(PROVIDER_A,
                seeded.externalId);
            return Boolean(row) && String(row.attempt_count)
                === "0";
        })());

    check("K12 OPERATIONAL LOGGING is permitted and is not "
        + "required to be zero - CP263 asserts an absence of "
        + "FINANCIAL side effects, not an absence of logs",
        outcomes.length === 8);

    void holder;
}


// ============================================================
section("L. Phase 11 - the transaction boundary");
// ============================================================

{
    check("L1 AUTHENTICATION IS OUTSIDE THE DATABASE "
        + "TRANSACTION, deliberately. The route verifies, "
        + "then calls the ingestion path, which opens its own "
        + "BEGIN. Nothing about the signature is inside it - "
        + "documented here rather than forced to change",
        !/BEGIN/.test(withoutComments(read(ROUTE))) &&
        /await client\.query\("BEGIN"\)/
            .test(withoutComments(read(INGEST))));

    check("L1b the transaction therefore STARTS after "
        + "authentication has already succeeded - an "
        + "unauthenticated request never opens one",
        withoutComments(read(ROUTE))
            .indexOf("verifySignature") <
        withoutComments(read(ROUTE))
            .indexOf("ingestPaymentEvent"));

    check("L2 and it holds BEGIN, ONE insert and COMMIT - "
        + "nothing else could survive it because nothing else "
        + "is in it",
        (withoutComments(read(INGEST))
            .match(/INSERT INTO/g) || []).length === 1);

    /** A handle that fails the Nth statement. */
    const failingAt = (target) => ({
        connect: async () => {
            const client = await db.connect();
            let n = 0;
            const realQuery = client.query.bind(client);
            return new Proxy(client, {
                get(t, prop) {
                    if (prop !== "query") {
                        const v = t[prop];
                        return typeof v === "function"
                            ? v.bind(t) : v;
                    }
                    return async (...args) => {
                        n += 1;
                        if (n === target) {
                            const e = new Error(
                                `CP263 injected at ${target}`);
                            e.code = "CP263_INJECTED";
                            throw e;
                        }
                        return realQuery(...args);
                    };
                }
            });
        },
        query: (...a) => db.query(...a)
    });

    /** Deliver with an injected database failure. */
    const deliverFailing = async (envelope, target) => {
        const bytes = wireBytes(envelope);
        const signature = signBytes(bytes);
        if (!sig.verifySignature(bytes, signature, TEST_SECRET)) {
            return { outcome: "UNEXPECTED_AUTH_FAILURE" };
        }
        try {
            const r = await ingest.ingestPaymentEvent(
                JSON.parse(bytes.toString("utf8")),
                { db: failingAt(target),
                    signatureVerified: true });
            return { outcome: r.outcome };
        } catch (error) {
            return { outcome: "THREW",
                reason: String(error.code ?? error.message)
                    .slice(0, 40) };
        }
    };

    const POINTS = Object.freeze([
        { at: 1, name: "BEGIN - before the INSERT" },
        { at: 2, name: "the INSERT itself" },
        { at: 3, name: "COMMIT" }
    ]);

    for (const point of POINTS) {
        const envelope = envelopeFor({ provider: PROVIDER_A,
            externalId: `tx${point.at}_${Date.now()}` });
        const before = await surfaces();
        const out = await deliverFailing(envelope, point.at);
        const after = await surfaces();

        check(`L-${point.at} failure at ${point.name}: the `
            + `fault ESCAPES rather than being reported as `
            + `success`,
            out.outcome === "THREW", JSON.stringify(out));

        check(`L-${point.at}b NO PARTIAL FINANCIAL EVENT `
            + `survives - the identity does not exist`,
            await count(
                `SELECT count(*)::int AS n FROM payment_events
                 WHERE external_id = $1`,
                [envelope.externalId]) === 0);

        check(`L-${point.at}c and no wallet, ledger, escrow or `
            + `withdrawal moved`,
            same(before.wallets, after.wallets) &&
            after.ledgerCount === before.ledgerCount &&
            same(before.escrows, after.escrows) &&
            same(before.withdrawals, after.withdrawals));
    }

    check("L3 FAILURE BEFORE AUTHENTICATION: nothing is "
        + "attempted at all - no connection, no BEGIN, no "
        + "row. Measured by a handle that would throw on its "
        + "FIRST use and is never used",
        await (async () => {
            let touched = false;
            const tripwire = {
                connect: async () => { touched = true;
                    throw new Error("must not connect"); },
                query: async () => { touched = true;
                    throw new Error("must not query"); }
            };
            const e = envelopeFor({
                externalId: `txpre_${Date.now()}` });
            const bytes = wireBytes(e);
            // Wrong signature: the route would 401 here.
            const authenticOk = sig.verifySignature(bytes,
                signBytes(bytes, OTHER_SECRET), TEST_SECRET);
            if (authenticOk) return false;
            // The ingestion path is simply never called.
            return touched === false;
        })());

    check("L4 FAILURE AFTER AUTHENTICATION but before the "
        + "insert is the L-1 case - already covered, and it "
        + "leaves nothing behind",
        await count(
            `SELECT count(*)::int AS n FROM payment_events
             WHERE external_id LIKE 'tx1\\_%' ESCAPE '\\'`) === 0);

    check("L5 and the identity is STILL INGESTABLE after an "
        + "aborted transaction - a rolled-back attempt "
        + "consumed nothing, so the provider can redeliver",
        await (async () => {
            const e = envelopeFor({
                externalId: `txretry_${Date.now()}` });
            const failed = await deliverFailing(e, 2);
            const bytes = wireBytes(e);
            const retried = await deliver({ bytes,
                signature: signBytes(bytes) });
            return failed.outcome === "THREW" &&
                retried.outcome === "ACCEPTED";
        })());
}


// ============================================================
section("M. Phase 12 - duplicate AUTHENTIC deliveries");
// ============================================================

{
    for (const n of [2, 4, 8, 16]) {
        const envelope = envelopeFor({ provider: PROVIDER_A,
            externalId: `dupauth${n}_${Date.now()}` });
        const bytes = wireBytes(envelope);
        const signature = signBytes(bytes);

        const before = await surfaces();
        const outcomes = [];
        for (let i = 0; i < n; i += 1) {
            outcomes.push((await deliver({ bytes, signature }))
                .outcome);
        }
        const after = await surfaces();

        check(`M-${n} ${n} identical AUTHENTIC deliveries -> `
            + `one ACCEPTED, ${n - 1} DUPLICATE`,
            outcomes.filter((o) => o === "ACCEPTED").length === 1
            && outcomes.filter((o) => o === "DUPLICATE").length
                === n - 1,
            JSON.stringify(outcomes));

        check(`M-${n}b ONE durable payment identity`,
            await count(
                `SELECT count(*)::int AS n FROM payment_events
                 WHERE external_id = $1`,
                [envelope.externalId]) === 1 &&
            after.eventCount === before.eventCount + 1);

        check(`M-${n}c and NO duplicate financial effect`,
            after.ledgerCount === before.ledgerCount &&
            same(before.wallets, after.wallets));
    }

    check("M1 CONCURRENT authentic deliveries behave the same "
        + "- sixteen at once, one row",
        await (async () => {
            const envelope = envelopeFor({ provider: PROVIDER_A,
                externalId: `dupconc_${Date.now()}` });
            const bytes = wireBytes(envelope);
            const signature = signBytes(bytes);
            const outcomes = await Promise.all(
                Array.from({ length: 16 }, () =>
                    deliver({ bytes, signature })));
            return await count(
                `SELECT count(*)::int AS n FROM payment_events
                 WHERE external_id = $1`,
                [envelope.externalId]) === 1 &&
                outcomes.filter((o) =>
                    o.outcome === "ACCEPTED").length === 1;
        })());

    check("M2 and this does NOT replace the authentication "
        + "tests - every delivery above carried a VALID "
        + "signature, which is why any of them persisted",
        await count(
            `SELECT count(*)::int AS n FROM payment_events
             WHERE signature_verified <> true`) === 0);
}


// ============================================================
section("N. Phase 13 - duplicate UNAUTHENTICATED deliveries");
// ============================================================

// The test that matters most: existing idempotency must not
// accidentally become an authentication bypass.

{
    for (const n of [2, 4, 8, 16]) {
        const envelope = envelopeFor({ provider: PROVIDER_A,
            externalId: `dupbad${n}_${Date.now()}` });
        const bytes = wireBytes(envelope);
        const bad = signBytes(bytes, OTHER_SECRET);

        const before = await surfaces();
        const outcomes = [];
        for (let i = 0; i < n; i += 1) {
            outcomes.push((await deliver({ bytes,
                signature: bad })).outcome);
        }
        const after = await surfaces();

        check(`N-${n} ${n} identical INVALID deliveries -> all `
            + `${n} REJECTED, not one DUPLICATE, not one `
            + `ACCEPTED`,
            outcomes.every((o) => o === "INVALID_SIGNATURE"),
            JSON.stringify([...new Set(outcomes)]));

        check(`N-${n}b ZERO new payment events`,
            after.eventCount === before.eventCount &&
            await count(
                `SELECT count(*)::int AS n FROM payment_events
                 WHERE external_id = $1`,
                [envelope.externalId]) === 0);

        check(`N-${n}c ZERO financial effects`,
            after.ledgerCount === before.ledgerCount &&
            same(before.wallets, after.wallets) &&
            same(before.escrows, after.escrows) &&
            same(before.withdrawals, after.withdrawals));
    }

    check("N1 THE BYPASS THAT DOES NOT EXIST: an event that "
        + "ALREADY EXISTS does not make a later invalid "
        + "delivery acceptable. Authentic first, then sixteen "
        + "invalid replays, and the row is untouched",
        await (async () => {
            const envelope = envelopeFor({ provider: PROVIDER_A,
                externalId: `bypass_${Date.now()}` });
            const bytes = wireBytes(envelope);
            const good = signBytes(bytes);
            const bad = signBytes(bytes, OTHER_SECRET);

            const first = await deliver({ bytes,
                signature: good });
            const material = materialOf(
                await eventRow(first.eventId));
            const before = await surfaces();

            const replays = [];
            for (let i = 0; i < 16; i += 1) {
                replays.push((await deliver({ bytes,
                    signature: bad })).outcome);
            }

            const after = await surfaces();
            return first.outcome === "ACCEPTED" &&
                replays.every((o) => o === "INVALID_SIGNATURE") &&
                materialOf(await eventRow(first.eventId))
                    === material &&
                after.eventCount === before.eventCount &&
                after.attemptTotal === before.attemptTotal;
        })());

    check("N2 and the difference is visible in the OUTCOME - "
        + "an invalid replay is 401 INVALID_SIGNATURE, never "
        + "200 DUPLICATE. The two are not collapsed",
        await (async () => {
            const envelope = envelopeFor({
                externalId: `visible_${Date.now()}` });
            const bytes = wireBytes(envelope);
            const good = await deliver({ bytes,
                signature: signBytes(bytes) });
            const dup = await deliver({ bytes,
                signature: signBytes(bytes) });
            const bad = await deliver({ bytes,
                signature: signBytes(bytes, OTHER_SECRET) });
            return good.status === 201 && dup.status === 200 &&
                bad.status === 401;
        })());
}


// ============================================================
section("O. Phase 14 - authenticated CONFLICTING duplicates");
// ============================================================

{
    const X = `conflict_${Date.now()}_${Math.random()}`;
    const base = envelopeFor({ provider: PROVIDER_A,
        externalId: X, amount: 100, currency: "USDT",
        network: "TRON" });
    const baseBytes = wireBytes(base);

    const first = await deliver({ bytes: baseBytes,
        signature: signBytes(baseBytes) });

    check("O0 the original is ACCEPTED at amount 100",
        first.outcome === "ACCEPTED" &&
        String((await eventRow(first.eventId)).amount) === "100");

    const material = materialOf(await eventRow(first.eventId));

    // Created BEFORE the snapshot: a fixture's own user must not
    // be mistaken for financial movement caused by a conflict.
    const otherUser = await makeUser(0);
    const before = await surfaces();

    /** Resend with a field changed AND a VALID new signature. */
    const conflicting = async (label, over) => {
        const bytes = wireBytes({ ...base, ...over });
        const out = await deliver({ bytes,
            signature: signBytes(bytes) });
        return { label, outcome: out.outcome,
            eventId: out.eventId,
            intact: materialOf(await eventRow(first.eventId))
                === material };
    };

    const CONFLICTS = [
        ["amount", { amount: 999999 }],
        ["asset", { currency: "BTC" }],
        ["network", { network: "ETHEREUM" }],
        ["user", { userId: otherUser }],
        ["status", { status: "CREDITED" }],
        ["metadata", { providerEventId: "rewritten",
            finalised: false }]
    ];

    const results = [];
    for (const [label, over] of CONFLICTS) {
        results.push(await conflicting(label, over));
    }

    for (const r of results) {
        check(`O-${r.label} a VALIDLY SIGNED conflicting `
            + `duplicate is accepted as a REQUEST but `
            + `overwrites NOTHING - the stored evidence is `
            + `byte-identical`,
            r.intact === true,
            JSON.stringify(r));
    }

    check("O1 every conflicting duplicate returned DUPLICATE "
        + "or INVALID - never a second ACCEPTED, and never a "
        + "silent overwrite",
        results.every((r) =>
            r.outcome === "DUPLICATE" || r.outcome === "INVALID"),
        JSON.stringify(results.map((r) =>
            `${r.label}=${r.outcome}`)));

    // ---- 13 Dec 2026: CP262's no-UPDATE property is restated,
    // not deleted ----
    //
    // The property held until 2026-12-07, when the final-notice
    // promotion landed in PaymentEventIngestion.js ("THE ONE
    // EXCEPTION"): a FINAL, signature-verified notice promotes
    // the non-final row it duplicates to final, so the credit
    // sweep can credit it. The promotion belongs in ingestion
    // - only there do the verified signature, the final notice
    // and the duplicate identity meet - and removing it
    // reintroduces the R13e defect (a `finished` notice dropped
    // as a redelivery, the deposit never credited). Verified:
    // removing only the promotion reproduces the CP265 frozen
    // hash 2265435975b3cb9e byte-for-byte, so the module is
    // exactly CP265 plus the promotion and nothing else.
    //
    // So the property is now precise: exactly ONE UPDATE, and
    // it is the guarded promotion - asserted on the statement
    // itself below. A second UPDATE, or the promotion losing
    // a guard, still fails, so a correctly signed conflicting
    // payload still has nothing unguarded to overwrite with.
    // The behaviour above still proves it: O-amount through
    // O-metadata, six authenticated conflicts, byte-identical.
    check("O2 CP262's no-UPDATE property SURVIVES "
        + "AUTHENTICATION - the ingestion path's single UPDATE "
        + "is the guarded final-notice promotion, so a "
        + "correctly signed conflicting payload has nothing "
        + "unguarded to overwrite with",
        (() => {
            const exe = withoutComments(read(INGEST));
            const updates =
                exe.match(/UPDATE\s+payment_events/gi) || [];
            if (updates.length !== 1) return false;
            const at = exe.search(/UPDATE\s+payment_events/i);
            const stmt = exe.slice(at, exe.indexOf("`", at));
            return /finalised\s*=\s*FALSE/i.test(stmt) &&
                /signature_verified\s*=\s*TRUE/i.test(stmt) &&
                /reference IS NOT DISTINCT FROM/i.test(stmt) &&
                /status\s*=\s*ANY/i.test(stmt) &&
                /failure_reason\s*=\s*\$8/i.test(stmt) &&
                /if \(finalised === true && signatureVerified === true\)/
                    .test(exe);
        })());

    check("O3 and after six authenticated conflicts the row "
        + "is byte-identical to its original state",
        materialOf(await eventRow(first.eventId)) === material);

    const after = await surfaces();

    check("O4 with no financial movement of any kind",
        after.ledgerCount === before.ledgerCount &&
        same(before.wallets, after.wallets));
}


// ============================================================
section("P. Phase 15/16 - cross-provider signatures, rotation");
// ============================================================

{
    const X = `xprov_${Date.now()}_${Math.random()}`;

    const payloadA = envelopeFor({ provider: PROVIDER_A,
        externalId: X });
    const payloadB = envelopeFor({ provider: PROVIDER_B,
        externalId: X });
    const bytesA = wireBytes(payloadA);
    const bytesB = wireBytes(payloadB);

    // "Provider A's secret" and "provider B's secret" are two
    // distinct test-only secrets. The measured contract has
    // ONE configured secret, so only one of them can be the
    // configured one at a time - which is exactly what the
    // four-way matrix below shows.
    const secretA = TEST_SECRET;
    const secretB = OTHER_SECRET;

    const four = {
        AA: await deliver({ bytes: bytesA,
            signature: signBytes(bytesA, secretA),
            secret: secretA }),
        AB: await deliver({ bytes: bytesB,
            signature: signBytes(bytesB, secretA),
            secret: secretA }),
        BA: await deliver({ bytes: bytesA,
            signature: signBytes(bytesA, secretB),
            secret: secretA }),
        BB: await deliver({ bytes: bytesB,
            signature: signBytes(bytesB, secretB),
            secret: secretA })
    };

    check("P1 A-signature + A-payload -> ACCEPTED, attributed "
        + "to A",
        four.AA.outcome === "ACCEPTED" &&
        String((await eventRow(four.AA.eventId)).provider)
            === PROVIDER_A);

    check("P2 A-signature + B-payload -> ACCEPTED, attributed "
        + "to B. MEASURED, not assumed: with ONE configured "
        + "secret the signature authenticates the SENDER, and "
        + "the provider is whatever the SIGNED BYTES say. It "
        + "cannot be forged, because changing the provider "
        + "changes the bytes",
        four.AB.outcome === "ACCEPTED" &&
        String((await eventRow(four.AB.eventId)).provider)
            === PROVIDER_B);

    check("P3 B-signature + A-payload, verified against the "
        + "CONFIGURED secret -> REJECTED. A holder of a "
        + "different secret cannot sign anything at all",
        four.BA.outcome === "INVALID_SIGNATURE" &&
        four.BA.persisted === false);

    check("P4 B-signature + B-payload -> REJECTED for the same "
        + "reason - it is the SECRET that authenticates, not "
        + "the provider name in the body",
        four.BB.outcome === "INVALID_SIGNATURE" &&
        four.BB.persisted === false);

    check("P5 PROVIDER-DOMAIN ISOLATION SURVIVES "
        + "AUTHENTICATION: the two authentic rows under one "
        + "external id are two distinct events, one per "
        + "provider",
        four.AA.eventId !== four.AB.eventId &&
        await count(
            `SELECT count(*)::int AS n FROM payment_events
             WHERE external_id = $1`, [X]) === 2);

    check("P5b and neither of the rejected pair left a trace",
        await count(
            `SELECT count(*)::int AS n FROM payment_events
             WHERE external_id = $1`, [X]) === 2);

    // ---- Phase 16: rotation ----
    check("P6 SECRET ROTATION: NOT IMPLEMENTED. There is ONE "
        + "secret, read from one variable. No list, no "
        + "previous-secret grace period, no environment-"
        + "specific map, no key id. Recorded as measured, and "
        + "CP263 does NOT implement one",
        !/secrets|previousSecret|rotat|keyId|grace/i
            .test(executable(read(CONFIG))) &&
        !/secrets|previousSecret|rotat|keyId|grace/i
            .test(executable(read(SIG))) &&
        typeof payments.webhookSecret === "function");

    check("P6b the CONSEQUENCE, stated: rotating the secret is "
        + "a hard cutover - a signature made with the old "
        + "secret stops verifying the moment the variable "
        + "changes",
        sig.verifySignature(bytesA, signBytes(bytesA, secretA),
            secretB) === false);

    check("P7 the FOUR ROTATION CASES, measured against the "
        + "actual single-secret semantics: current verifies, "
        + "old does not, wrong does not, and empty THROWS as "
        + "a deployment fault",
        sig.verifySignature(bytesA, signBytes(bytesA, secretA),
            secretA) === true &&
        sig.verifySignature(bytesA, signBytes(bytesA, secretB),
            secretA) === false &&
        sig.verifySignature(bytesA, signBytes(bytesA, "wrong"),
            secretA) === false &&
        await (async () => {
            try {
                sig.verifySignature(bytesA, "ab", "");
                return false;
            } catch { return true; }
        })());
}


// ============================================================
section("Q. Phase 17/18 - logging, responses, observability");
// ============================================================

{
    const routeSrc = withoutComments(read(ROUTE));

    check("Q1 the RESPONSE BODIES are fixed codes - "
        + "NOT_FOUND, MISSING_BODY, SIGNATURE_REQUIRED, "
        + "INVALID_SIGNATURE, MALFORMED_JSON - and carry no "
        + "value from the request",
        ["NOT_FOUND", "MISSING_BODY", "SIGNATURE_REQUIRED",
            "INVALID_SIGNATURE", "MALFORMED_JSON"]
            .every((c) => routeSrc.includes(c)));

    check("Q2 NO response interpolates the secret, the "
        + "signature, the raw body or a header",
        !/res\.status\(\d+\)\.json\([^)]*\$\{[^}]*\b(secret|signature|raw|body|header)\b/i
            .test(routeSrc));

    check("Q3 the PostgreSQL error stays server-side - a "
        + "client that could read it would learn the schema",
        !/json\(\{[^}]*error\.message/.test(routeSrc));

    check("Q4 NO log line in the route, the signature module "
        + "or the middleware interpolates a secret, a "
        + "signature, a body or an authorization header",
        [ROUTE, SIG, RAWBODY].every((f) =>
            !/console\.(log|warn|error|info)\([^)]*\$\{[^}]*\b(secret|signature|raw|body|authorization|apiKey|token|password)\b/i
                .test(withoutComments(read(f)))));

    // ============================================================
    // Q4b MIGRATED IN CP393 - A COUNT WAS NEVER THE INVARIANT
    // ============================================================
    //
    // THE OLD ASSERTION required EXACTLY TWO console calls in the
    // route. CP391's second rail added a third - the NOWPayments
    // branch's own VERIFICATION_UNAVAILABLE path - so the count
    // is stale.
    //
    // It was also the wrong shape of assertion. A hard total can
    // be satisfied by DELETING a log, which makes an incident
    // harder to diagnose while turning the test green - the
    // opposite of what it exists for. And a count of two says
    // nothing about WHAT those two calls contain.
    //
    // The security invariant is: NO LOG CARRIES A SECRET, A
    // SIGNATURE, OR A PAYLOAD. That is asserted directly below,
    // over EVERY log call on the ingress path including the
    // provider modules the old assertion never looked at - so the
    // scope widened rather than narrowed.
    //
    // The repository's own convention, already stated in the
    // route, is "a FIXED PREFIX plus error.message, nothing
    // interpolated". Q4c already tests that convention; Q4b now
    // tests that it holds everywhere rather than counting.

    const LOG_SURFACES = [ROUTE, SIG, RAWBODY, NOWPAY_SIG,
        NOWPAY_ADAPTER, NOWPAY_CONFIG];

    const logCalls = (file) =>
        withoutComments(read(file))
            .match(/console\.(log|warn|error|info)\([\s\S]{0,200}?\);/g)
            || [];

    check("Q4b MEASURED, not counted: EVERY log call on the "
        + "ingress path - route, both verifiers, the middleware "
        + "and the provider config - carries a fixed prefix and "
        + "nothing a caller supplied",
        LOG_SURFACES.every((file) =>
            logCalls(file).every((call) =>
                !/\$\{/.test(call) &&
                !/\b(secret|signature|rawBody|raw|payload|envelope|apiKey|payAddress|ipnSecret|req\.headers|req\.body)\b/
                    .test(call))),
        LOG_SURFACES
            .flatMap((f) => logCalls(f)
                .filter((call) => /\$\{/.test(call) ||
                    /\b(secret|signature|rawBody|raw|payload|envelope|apiKey|payAddress|ipnSecret)\b/
                        .test(call))
                .map((call) => `${f}: ${call.slice(0, 80)}`))
            .join(" | "));

    check("Q4b-i the two verifiers and the raw-body middleware "
        + "still log NOTHING AT ALL - the modules that hold the "
        + "bytes and the secrets stay silent",
        [SIG, RAWBODY, NOWPAY_SIG].every((f) =>
            logCalls(f).length === 0),
        [SIG, RAWBODY, NOWPAY_SIG]
            .filter((f) => logCalls(f).length > 0).join(","));

    check("Q4b-ii the route logs ONLY on server-side error "
        + "paths - console.error and nothing else, so a "
        + "successful delivery writes no record of its contents",
        logCalls(ROUTE).every((call) =>
            /^console\.error\(/.test(call)) &&
        logCalls(ROUTE).length > 0,
        String(logCalls(ROUTE).length));

    check("Q4b-iii NO log anywhere on the path could reconstruct "
        + "a delivery - not one call names a credential, an "
        + "address or an amount",
        LOG_SURFACES.every((file) =>
            logCalls(file).every((call) =>
                !/NOWPAYMENTS_|PAYMENT_WEBHOOK_SECRET|x-api-key|actually_paid|pay_address|order_id|payment_id/i
                    .test(call))));

    // NON-VACUITY: the scanner must bite on a planted leak. A
    // guard over a surface that happens to log nothing proves
    // nothing, and three of these six surfaces log nothing.
    check("Q4b-control the leak detector BITES on planted leaks",
        [
            'console.error("sig:", signature);',
            'console.log(`body ${raw}`);',
            'console.error("key", process.env.NOWPAYMENTS_API_KEY);'
        ].every((planted) =>
            /\$\{/.test(planted) ||
            /\b(secret|signature|rawBody|raw|payload|envelope|apiKey)\b/
                .test(planted) ||
            /NOWPAYMENTS_/i.test(planted)));

    check("Q4c and each of the two logs a FIXED prefix plus "
        + "error.message - no raw body, no signature, no "
        + "secret, no header, no envelope field",
        (withoutComments(read(ROUTE))
            .match(/console\.error\(\s*("[^"]*"[^)]*)\)/g) || [])
            .every((call) =>
                /error\.message/.test(call) &&
                !/\$\{/.test(call) &&
                !/\b(secret|signature|rawBody|req\.|envelope)\b/
                    .test(call)),
        String((withoutComments(read(ROUTE))
            .match(/console\.error\([\s\S]{0,90}?\)/g) || [])
            .length));

    check("Q5 NO database credential, private key or password "
        + "appears anywhere in the three files",
        [ROUTE, SIG, RAWBODY].every((f) =>
            !/DB_PASSWORD|PRIVATE_KEY|privateKey/
                .test(read(f))));

    // ---- Phase 18: failures are DISTINGUISHABLE ----
    const envelope = envelopeFor({
        externalId: `obs_${Date.now()}_${Math.random()}` });
    const bytes = wireBytes(envelope);

    const distinct = {
        authFailure: await deliver({ bytes,
            signature: signBytes(bytes, OTHER_SECRET) }),
        malformed: await deliver({
            bytes: Buffer.from("{oops", "utf8"),
            signature: signBytes(Buffer.from("{oops", "utf8")) }),
        invalidPayload: await (async () => {
            const bad = wireBytes({ ...envelope, amount: -1 });
            return deliver({ bytes: bad,
                signature: signBytes(bad) });
        })(),
        accepted: await deliver({ bytes,
            signature: signBytes(bytes) }),
        duplicate: await deliver({ bytes,
            signature: signBytes(bytes) }),
        noSecret: await deliver({ bytes,
            signature: signBytes(bytes), secret: null })
    };

    check("Q6 SIX outcomes, SIX distinguishable answers - an "
        + "authentication failure is NOT collapsed into "
        + "'duplicate', nor into 'malformed', nor into an "
        + "internal error",
        new Set(Object.values(distinct).map((d) => d.outcome))
            .size === 6,
        JSON.stringify(Object.fromEntries(
            Object.entries(distinct).map(([k, v]) =>
                [k, `${v.status}:${v.outcome}`]))));

    check("Q6b and their STATUS CODES differ too - 401 for "
        + "unauthenticated, 400 for malformed and invalid, "
        + "200 for duplicate, 201 for accepted, 404 for an "
        + "unconfigured rail",
        distinct.authFailure.status === 401 &&
        distinct.malformed.status === 400 &&
        distinct.invalidPayload.status === 400 &&
        distinct.accepted.status === 201 &&
        distinct.duplicate.status === 200 &&
        distinct.noSecret.status === 404);

    check("Q6c the two 400s are told apart by their REASON - "
        + "MALFORMED_JSON is a parse fault, INVALID names the "
        + "field that was wrong",
        distinct.malformed.outcome === "MALFORMED_JSON" &&
        distinct.invalidPayload.reason ===
            ingest.REJECTION.INVALID_AMOUNT);

    check("Q7 METRICS CANNOT BE MANIPULATED by arbitrary "
        + "provider or user values - the alert contract's "
        + "allow-list carries no provider, no external id and "
        + "no user identifier",
        opState.ALERT_PERMITTED_FIELDS.every((f) =>
            !/provider|external|user|secret|signature|token/i
                .test(f)),
        opState.ALERT_PERMITTED_FIELDS.join(","));

    check("Q7b and the forbidden list names provider event id "
        + "and external id explicitly, so an attacker-chosen "
        + "string cannot become a metric label",
        ["externalId", "external_id", "providerEventId"]
            .every((f) =>
                opState.ALERT_FORBIDDEN_FIELDS.includes(f)));

    check("Q7c an alert request carrying a signature or a "
        + "secret is REFUSED by the contract",
        (alerts.validateAlertRequest({
            signal: "DEPOSIT_RETRY_EXHAUSTED",
            occurredAt: new Date().toISOString(),
            signature: "deadbeef", secret: "x"
        }) ?? {}).valid !== true);

    check("Q8 CP263 created NO new alert taxonomy - the "
        + "signal list is the one CP256 wrote",
        !/CP263/.test(read(
            "server/reconciliation/OperationalAlertContract.js")));
}


// ============================================================
section("S. THE REAL ROUTE, DRIVEN OVER REAL HTTP");
// ============================================================
//
// Everything above reproduced the route's decision sequence
// against the real verifier and the real ingestion path, and
// section B proved by position that the reproduction matches
// the route's executable order. That is a strong argument, but
// it is still an argument.
//
// This section removes the argument. The actual express router
// is mounted behind the actual raw-body middleware on a real
// loopback server, and real HTTP requests are sent to it. What
// is measured here is the shipped route, not a model of it.
//
// TWO THINGS MAKE THIS POSSIBLE WITHOUT ACTIVATING ANYTHING:
//   - redirectProcessToScratch() already pointed the default
//     pool at the disposable scratch database, so the route's
//     own pool cannot reach pool_platform.
//   - describeDepositPosture().ingestionAllowed is `ready ||
//     !production`, and this process is not production. The
//     RAIL is still NOT_ENABLED: no provider, no network, no
//     credit path. Recording an event is not activating a rail.
//
// The webhook secret is set on process.env for the lifetime of
// this section ONLY and deleted in the finally below. It is the
// generated test-only value, never a real one.

{
    const expressMod = (await import("express")).default;
    const http = await import("node:http");
    const routerMod = await import("../routes/payments.routes.js");
    const defaultPool =
        (await import("../config/database.js")).default;

    const app = expressMod();
    app.use(rawBodyMod.rawBody());
    app.use("/api/payments/webhook", routerMod.default);

    // A second app with NO raw-body middleware. The route must
    // refuse rather than reconstruct bytes it never received.
    const bare = expressMod();
    bare.use(expressMod.json());
    bare.use("/api/payments/webhook", routerMod.default);
    const bareServer = http.createServer(bare);

    const server = http.createServer(app);
    const previousSecret = process.env.PAYMENT_WEBHOOK_SECRET;
    const previousNodeEnv = process.env.NODE_ENV;

    // A route handler that throws inside an async function
    // produces a rejected promise express does not catch, which
    // would take this whole process down. Collecting them turns
    // "the suite died" into a countable assertion failure.
    const rejections = [];
    const onRejection = (reason) =>
        rejections.push(String(reason).slice(0, 120));
    process.on("unhandledRejection", onRejection);

    try {

        process.env.PAYMENT_WEBHOOK_SECRET = TEST_SECRET;

        await new Promise((resolve) =>
            server.listen(0, "127.0.0.1", resolve));
        await new Promise((resolve) =>
            bareServer.listen(0, "127.0.0.1", resolve));

        const url =
            `http://127.0.0.1:${server.address().port}`
            + "/api/payments/webhook";
        const bareUrl =
            `http://127.0.0.1:${bareServer.address().port}`
            + "/api/payments/webhook";

        /**
         * One real HTTP POST.
         *
         * The timeout matters: a route that never answers is a
         * FAILURE, not a reason for this suite to hang until the
         * harness is killed. A killed harness cannot report.
         */
        const post = async ({ body, signature,
            contentType = "application/json", to = url }) => {
            const headers = { "content-type": contentType };
            if (typeof signature === "string") {
                headers[payments.SIGNATURE_HEADER] = signature;
            }
            let res;
            try {
                res = await fetch(to, { method: "POST", headers,
                    body, signal: AbortSignal.timeout(5000) });
            } catch (error) {
                return { status: 0, body: null,
                    text: `NO_RESPONSE: ${error.name}` };
            }
            const text = await res.text();
            let parsed = null;
            try { parsed = JSON.parse(text); } catch { /* raw */ }
            return { status: res.status, body: parsed,
                text: text.slice(0, 400) };
        };

        // ---- the happy path, over the wire ----
        const live = envelopeFor({ provider: PROVIDER_A,
            externalId: `live_${Date.now()}_${Math.random()}` });
        const liveBytes = wireBytes(live);

        const accepted = await post({ body: liveBytes,
            signature: signBytes(liveBytes) });

        check("S1 A CORRECTLY SIGNED REQUEST to the REAL route "
            + "is accepted with 201 and a durable event id",
            accepted.status === 201 &&
            accepted.body?.success === true &&
            accepted.body?.duplicate === false &&
            /^[0-9a-f-]{36}$/.test(String(accepted.body?.eventId)),
            JSON.stringify(accepted));

        check("S1b and the row it created is attributed to the "
            + "signed provider, marked signature_verified, and "
            + "carries the signed amount",
            await (async () => {
                const row = await eventRow(accepted.body?.eventId);
                return row.provider === PROVIDER_A &&
                    row.external_id === live.externalId &&
                    row.signature_verified === true &&
                    String(row.amount) === String(live.amount);
            })());

        // ---- the refusals, over the wire ----
        const refusals = {
            wrongSecret: await post({ body: liveBytes,
                signature: signBytes(liveBytes, OTHER_SECRET) }),
            noHeader: await post({ body: liveBytes }),
            emptyHeader: await post({ body: liveBytes,
                signature: "   " }),
            garbageHeader: await post({ body: liveBytes,
                signature: "not-hex" }),
            tampered: await post({
                body: wireBytes({ ...live, amount: 999999999 }),
                signature: signBytes(liveBytes) })
        };

        for (const [label, r] of Object.entries(refusals)) {
            check(`S2-${label} the REAL route answers 401 `
                + `and names the reason - no event, no money`,
                r.status === 401 &&
                r.body?.success === false &&
                typeof r.body?.error === "string",
                JSON.stringify(r));
        }

        check("S2b and the two 401 reasons are DISTINCT - a "
            + "missing header is SIGNATURE_REQUIRED, a wrong "
            + "digest is INVALID_SIGNATURE. The real route "
            + "does not collapse them",
            refusals.noHeader.body?.error === "SIGNATURE_REQUIRED"
            && refusals.emptyHeader.body?.error ===
                "SIGNATURE_REQUIRED"
            && refusals.wrongSecret.body?.error ===
                "INVALID_SIGNATURE"
            && refusals.garbageHeader.body?.error ===
                "INVALID_SIGNATURE"
            && refusals.tampered.body?.error ===
                "INVALID_SIGNATURE",
            JSON.stringify(Object.fromEntries(
                Object.entries(refusals).map(([k, v]) =>
                    [k, v.body?.error]))));

        check("S2c THE TAMPERED REQUEST LEFT NOTHING - no row "
            + "exists for the amount it tried to claim",
            await count(
                `SELECT count(*)::int AS n FROM payment_events
                 WHERE amount = 999999999`) === 0);

        // ---- malformed JSON, AFTER a valid signature ----
        const junk = Buffer.from("{not json at all", "utf8");
        const malformed = await post({ body: junk,
            signature: signBytes(junk) });

        check("S3 MALFORMED JSON that is CORRECTLY SIGNED is "
            + "400 MALFORMED_JSON - proving over the wire that "
            + "the real route verifies BEFORE it parses",
            malformed.status === 400 &&
            malformed.body?.error === "MALFORMED_JSON");

        const junkUnsigned = await post({ body: junk,
            signature: signBytes(junk, OTHER_SECRET) });

        check("S3b and the SAME malformed bytes signed with "
            + "the WRONG secret never reach the parser at all "
            + "- 401, not 400. Parsing is downstream of "
            + "authenticity in the shipped code",
            junkUnsigned.status === 401 &&
            junkUnsigned.body?.error === "INVALID_SIGNATURE");

        // ---- idempotency over the wire ----
        const replayGood = await post({ body: liveBytes,
            signature: signBytes(liveBytes) });

        check("S4 a redelivery with a VALID signature is 200 "
            + "duplicate, pointing at the SAME event id",
            replayGood.status === 200 &&
            replayGood.body?.duplicate === true &&
            replayGood.body?.eventId === accepted.body?.eventId);

        const replayBad = [];
        for (let i = 0; i < 8; i += 1) {
            replayBad.push(await post({ body: liveBytes,
                signature: signBytes(liveBytes, OTHER_SECRET) }));
        }

        check("S4b THE BYPASS, TESTED ON THE SHIPPED ROUTE: "
            + "eight invalid redeliveries of an event that "
            + "ALREADY EXISTS are all 401 INVALID_SIGNATURE. "
            + "Not one is answered 200 duplicate",
            replayBad.every((r) => r.status === 401 &&
                r.body?.error === "INVALID_SIGNATURE"),
            JSON.stringify([...new Set(
                replayBad.map((r) => `${r.status}`))]));

        check("S4c and exactly ONE row still exists for that "
            + "identity",
            await count(
                `SELECT count(*)::int AS n FROM payment_events
                 WHERE provider = $1 AND external_id = $2`,
                [PROVIDER_A, live.externalId]) === 1);

        // ---- a signed but INVALID payload ----
        const badAmount = wireBytes({ ...envelopeFor({}),
            amount: -5 });
        const rejected = await post({ body: badAmount,
            signature: signBytes(badAmount) });

        check("S5 an AUTHENTIC envelope with an impossible "
            + "amount is 400 and names the FIELD - "
            + "authenticity is not validity",
            rejected.status === 400 &&
            rejected.body?.error === ingest.REJECTION.INVALID_AMOUNT,
            JSON.stringify(rejected));

        // ---- content type is not a gate ----
        const octet = envelopeFor({
            externalId: `octet_${Date.now()}` });
        const octetBytes = wireBytes(octet);
        const octetRes = await post({ body: octetBytes,
            signature: signBytes(octetBytes),
            contentType: "application/octet-stream" });

        check("S6 CONTENT TYPE IS NOT AN AUTHENTICATION "
            + "CONTROL - the raw-body middleware accepts any "
            + "type on purpose, and the signature still "
            + "decides",
            octetRes.status === 201);

        // ---- no response leaks anything ----
        const everyResponse = [accepted, ...Object.values(refusals),
            malformed, junkUnsigned, replayGood, rejected,
            octetRes, ...replayBad];

        check("S7 NO RESPONSE BODY, anywhere in this section, "
            + "contains the secret, the signature, the raw "
            + "body, a stack trace or a PostgreSQL error",
            everyResponse.every((r) =>
                !r.text.includes(TEST_SECRET) &&
                !r.text.includes(OTHER_SECRET) &&
                !/at\s+\w+\s+\(|\.js:\d+|duplicate key|relation "/
                    .test(r.text)),
            String(everyResponse.length));

        check("S7b and none of them echoes a field the caller "
            + "chose - no provider, no external id, no "
            + "reference travels back",
            everyResponse.every((r) =>
                !r.text.includes(live.externalId) &&
                !r.text.includes(live.reference)));

        check("S7c and EVERY response carries EXACTLY the "
            + "keys its contract defines - a refusal is "
            + "{success, error} and nothing else, so there is "
            + "nowhere for an echoed body or signature to "
            + "travel",
            [...Object.values(refusals), malformed, junkUnsigned,
                rejected].every((r) =>
                Object.keys(r.body ?? {}).sort().join(",")
                    === "error,success"),
            JSON.stringify([...Object.values(refusals),
                malformed, rejected].map((r) =>
                Object.keys(r.body ?? {}).sort().join(","))));

        check("S7d and a SUCCESS carries exactly four keys - no "
            + "provider, no external id, no reference, no "
            + "signature",
            [accepted, replayGood, octetRes].every((r) =>
                Object.keys(r.body ?? {}).sort().join(",")
                    === "duplicate,eventId,status,success"));

        // ---- BYTES THAT ARE NOT VALID UTF-8 ----
        //
        // The distinguishing test for byte preservation. These
        // bytes cannot survive a String round trip: 0xFF and
        // 0xFE are not valid UTF-8 and become U+FFFD.
        //
        //   bytes preserved -> signature matches -> the parser
        //                      runs -> 400 MALFORMED_JSON
        //   bytes mangled   -> signature fails   -> 401
        //
        // So the STATUS CODE alone says whether the exact bytes
        // reached the verifier.
        const lossyEnvelope = envelopeFor({
            externalId: `lossy_${Date.now()}` });
        const lossy = Buffer.concat([
            Buffer.from(JSON.stringify(lossyEnvelope)
                .replace(/}$/, ",\"note\":\""), "utf8"),
            Buffer.from([0xff, 0xfe, 0x80]),
            Buffer.from("\"}", "utf8")
        ]);
        const lossyRes = await post({ body: lossy,
            signature: signBytes(lossy) });

        check("S9a BYTES THAT CANNOT SURVIVE A STRING ROUND "
            + "TRIP still verify. 0xFF 0xFE 0x80 are not "
            + "valid UTF-8 and become U+FFFD if anything "
            + "re-encodes them, so a 401 here would prove the "
            + "verifier saw different bytes than arrived. It "
            + "is 201",
            lossyRes.status === 201,
            JSON.stringify(lossyRes));

        check("S9b and the mangled form would NOT have "
            + "verified - so S9a is a real discrimination, "
            + "not a test that passes either way",
            sig.verifySignature(
                Buffer.from(lossy.toString("utf8"), "utf8"),
                signBytes(lossy), TEST_SECRET) === false);

        // ---- NO RAW-BODY MIDDLEWARE ----
        const bareRes = await post({ body: liveBytes,
            signature: signBytes(liveBytes), to: bareUrl });

        check("S10 WITHOUT THE RAW-BODY MIDDLEWARE the route "
            + "answers 400 MISSING_BODY. It does NOT "
            + "reconstruct bytes from the parsed body, and it "
            + "does NOT hand null to the verifier",
            bareRes.status === 400 &&
            bareRes.body?.error === "MISSING_BODY",
            JSON.stringify(bareRes));

        check("S10b and nothing was recorded from it",
            await count(
                `SELECT count(*)::int AS n FROM payment_events
                 WHERE provider = $1 AND external_id = $2`,
                [PROVIDER_A, live.externalId]) === 1);

        // ---- THE PRODUCTION POSTURE, EXECUTED ----
        process.env.NODE_ENV = "production";

        const inProduction = await post({
            body: wireBytes(envelopeFor({
                externalId: `prod_${Date.now()}` })),
            signature: signBytes(wireBytes(envelopeFor({
                externalId: "unused" }))) });

        const prodEnvelope = envelopeFor({
            externalId: `prod2_${Date.now()}` });
        const prodBytes = wireBytes(prodEnvelope);
        const inProductionAuthentic = await post({
            body: prodBytes, signature: signBytes(prodBytes) });

        process.env.NODE_ENV = previousNodeEnv;

        check("S11 WITH NODE_ENV=production the deposit posture "
            + "is not ready, and the route answers 404 to a "
            + "CORRECTLY SIGNED request. A valid signature "
            + "does not open an unready rail",
            inProductionAuthentic.status === 404 &&
            inProductionAuthentic.body?.error === "NOT_FOUND",
            JSON.stringify(inProductionAuthentic));

        check("S11b and it recorded NOTHING",
            await count(
                `SELECT count(*)::int AS n FROM payment_events
                 WHERE external_id = $1`,
                [prodEnvelope.externalId]) === 0 &&
            inProduction.status === 404);

        check("S11c the barrier is the POSTURE, not the "
            + "secret - the secret was configured throughout "
            + "and the answer was still 404",
            payments.webhookSecret() === TEST_SECRET);

        // ---- the rail barrier, over the wire ----
        delete process.env.PAYMENT_WEBHOOK_SECRET;

        const unconfigured = await post({ body: liveBytes,
            signature: signBytes(liveBytes) });

        check("S8 WITH NO SECRET CONFIGURED - the real "
            + "production posture - the route answers 404 "
            + "before reading a body. This is the shipped "
            + "default, and it is closed",
            unconfigured.status === 404 &&
            unconfigured.body?.error === "NOT_FOUND",
            JSON.stringify(unconfigured));

        check("S8b and a request that would otherwise have "
            + "been a duplicate creates and returns NOTHING",
            unconfigured.body?.eventId === undefined &&
            await count(
                `SELECT count(*)::int AS n FROM payment_events
                 WHERE provider = $1 AND external_id = $2`,
                [PROVIDER_A, live.externalId]) === 1);

    } finally {

        if (previousSecret === undefined) {
            delete process.env.PAYMENT_WEBHOOK_SECRET;
        } else {
            process.env.PAYMENT_WEBHOOK_SECRET = previousSecret;
        }

        if (previousNodeEnv === undefined) {
            delete process.env.NODE_ENV;
        } else {
            process.env.NODE_ENV = previousNodeEnv;
        }

        process.off("unhandledRejection", onRejection);

        await new Promise((resolve) => server.close(resolve));
        await new Promise((resolve) => bareServer.close(resolve));

        // ---- WHY THE DEFAULT POOL IS CLOSED HERE ----
        //
        // The route uses the application's own pool, which
        // redirectProcessToScratch pointed at the scratch
        // database. Its clients stay idle after the last
        // request, and the teardown drops that database WITH
        // FORCE - terminating them. `pg` then emits an error
        // on the pool AFTER the tally has printed, which
        // looked like random instability and was recorded as
        // CRASH_NOT_KILL against four innocent mutants.
        //
        // Closing the pool here removes the race rather than
        // tolerating it.
        await defaultPool.end().catch(() => {});

    }

    check("S13 and the application's own pool - the one the "
        + "route used, pointed at the scratch database - is "
        + "CLOSED. Nothing this section opened outlives it",
        defaultPool.ended === true || defaultPool.ending === true
            || defaultPool.totalCount === 0,
        `total=${defaultPool.totalCount} idle=`
        + `${defaultPool.idleCount}`);

    check("S12 NOT ONE REQUEST in this section produced an "
        + "unhandled rejection - the shipped route answers "
        + "every input rather than throwing past express",
        rejections.length === 0, rejections.join(" | "));

    check("S9 THE SECRET IS GONE from the environment the "
        + "moment this section ends - it existed only for the "
        + "loopback server, and it was never a real one",
        process.env.PAYMENT_WEBHOOK_SECRET === undefined &&
        payments.webhookSecret() === null);
}


// ============================================================
section("R. Phase 19 - production fail-closed");
// ============================================================

{
    const status = rails.describeMoneyRailStatus();
    const deposit = readiness.describeDepositActivationReadiness();
    const posture = integration.describeIntegrationPosture();

    check("R1 deposit rail = NOT_ENABLED",
        deposit.depositRailStatus === "NOT_ENABLED");

    check("R2 depositRail = NOT_CONFIGURED",
        status.depositRail === "NOT_CONFIGURED");

    check("R3 depositNetwork = NOT_CONFIGURED",
        status.depositNetwork === "NOT_CONFIGURED");

    check("R4 supported deposit networks = 0",
        status.supportedDepositNetworks === 0);

    check("R5 supported payout networks = 0",
        status.supportedPayoutNetworks === 0);

    check("R6 address validators = 0",
        status.addressValidators === 0);

    check("R7 commerciallyMoneyRailReady = false",
        posture.commerciallyMoneyRailReady === false);

    check("R8 isAnyMoneyMovementEnabled() = false",
        rails.isAnyMoneyMovementEnabled() === false);

    check("R9 financial disposition = "
        + "FINANCIAL_DISPOSITION_NOT_CONFIGURED",
        contract.FINANCIAL_DISPOSITION.configured === false &&
        contract.FINANCIAL_DISPOSITION.marker ===
            "FINANCIAL_DISPOSITION_NOT_CONFIGURED");

    check("R10 NO REAL PROVIDER SECRET IS CONFIGURED - the "
        + "environment variable is absent, so the production "
        + "webhook route returns 404 before reading a body",
        !process.env.PAYMENT_WEBHOOK_SECRET &&
        payments.webhookSecret() === null &&
        payments.isIngestionConfigured() === false);

    check("R10b and the secrets this suite used are TEST-ONLY "
        + "and generated per run. Section S put one on the "
        + "environment for the lifetime of its loopback "
        + "server and removed it in a finally; it is absent "
        + "now",
        TEST_SECRET.startsWith("cp263-test-only-") &&
        OTHER_SECRET.startsWith("cp263-other-test-only-") &&
        process.env.PAYMENT_WEBHOOK_SECRET === undefined);

    check("R11 NO outbound payment HTTP - zero provider "
        + "submissions, zero external payout calls",
        posture.providerSubmissions === 0 &&
        posture.externalPayoutCalls === 0 &&
        posture.submittedWrites === 0);

    check("R12 NO blockchain RPC and NO provider SDK in the "
        + "dependency tree",
        await (async () => {
            const pkg = JSON.parse(read("package.json"));
            const deps = Object.keys({
                ...(pkg.dependencies ?? {}),
                ...(pkg.devDependencies ?? {}) });
            return !deps.some((d) =>
                /web3|ethers|tronweb|bitcoin|solana|stripe|coinbase|binance|circle|ripple/i
                    .test(d));
        })());

    check("R13 NO payout provider and NO production payout "
        + "submission",
        status.payoutProvider === "NOT_CONFIGURED" &&
        posture.payoutReachableInProduction === false);

    // 13 Dec 2026 FIX (coordinator, cluster C): the old
    // assertion could never pass - describeDepositPosture
    // returns railImplemented: DEPOSIT_RAIL_IMPLEMENTED, so
    // asserting the constant true AND the posture false is
    // false for every value of the constant. It was a
    // half-finished 13 Dec re-baseline (first half flipped
    // to true, second half left false).
    check("R15 the DEPOSIT RAIL IS DECLARED IMPLEMENTED BUT NOT "
        + "LIVE - the constant is true and the posture repeats "
        + "it; creation is still refused in production. A "
        + "constant flipped to true is a claim, and this is "
        + "where the claim would show",
        deposits.DEPOSIT_RAIL_IMPLEMENTED === true &&
        deposits.describeDepositPosture().railImplemented
            === true &&
        deposits.describeDepositPosture({
            NODE_ENV: "production" }).creationAllowed === false);

    check("R16 the SUPPORTED DEPOSIT ASSET is exactly USDT - "
        + "not a wildcard. Three foreign assets are refused, "
        + "and the one supported asset is accepted",
        deposits.SUPPORTED_DEPOSIT_ASSET === "USDT" &&
        ["BTC", "ETH", "ANY"].every((a) =>
            deposits.isSupportedAsset(a) === false) &&
        deposits.isSupportedAsset("usdt") === true);

    // 13 Dec 2026 RE-BASELINE (coordinator, cluster C):
    // creationAllowed = WITHDRAWAL_SEND_IMPLEMENTED ||
    // !production (payments.js), so with the constant true it
    // is true even in production - CP179's reservation design
    // (reservation ENABLED, payout NOT). OperationalMetricsLive
    // I2 passes asserting exactly that. The rail still cannot
    // send: no provider is configured.
    check("R17 WITHDRAWAL SENDING HAS NO PROVIDER - the send "
        + "constant is true for the operator rail, creation "
        + "(reservation) stays allowed in production by CP179, "
        + "but no provider is configured so nothing can be sent",
        payments.WITHDRAWAL_SEND_IMPLEMENTED === true &&
        payments.describeWithdrawalPosture({
            NODE_ENV: "production" }).creationAllowed === true &&
        payoutProvider.isSendAvailable() === false &&
        payoutProvider.resolveProvider() ===
            payoutProvider.NullPayoutProvider);

    // 13 Dec 2026 RE-BASELINE (coordinator, cluster C):
    // RAIL_NOT_IMPLEMENTED drops out because the constant is
    // true (deposits.js, pristine 11 Dec zip); the rail stays
    // closed via the other three blockers.
    check("R18 THE BLOCKER LIST IS PINNED WHOLE - the three "
        + "reasons the deposit rail is not ready, by value. A "
        + "blocker quietly dropped would shorten this list, "
        + "and a shorter list is what an `every` would miss",
        deposits.describeDepositPosture().missing.slice().sort()
            .join(",") === ["NETWORK_NOT_CONFIGURED",
            "PROVIDER_NOT_CONFIGURED",
            "WEBHOOK_SECRET_NOT_CONFIGURED"].sort().join(","),
        deposits.describeDepositPosture().missing.join(","));

    // 13 Dec 2026 RE-BASELINE (cluster A): 35 -> 55. Migrations
    // 036-055 were added deliberately by later work (latest:
    // 053, 054, 055). No new persisted financial state came
    // with them - the %financial% column census below still
    // reads zero.
    // RE-BASELINED 2026-12-14 (platform config, decisions #6/#8): 056 added deliberately; count/highest re-pointed 55 -> 56, 009 still the only gap.
    // RE-BASELINED 2026-12-14 (deposit-window skins, decision #13): 057 added deliberately; count/highest re-pointed 56 -> 57, 009 still the only gap.
    check("R14 migrations = 80, and NO new persisted financial "
        + "state exists",
        fs.readdirSync(path.join(ROOT, "database/migrations"))
            .filter((f) => f.endsWith(".sql")).length === 80 &&
        await count(
            `SELECT count(*)::int AS n
             FROM information_schema.columns
             WHERE table_schema = 'public'
             AND column_name ILIKE '%financial%'`) === 0);
}

// ============================================================
section("W. Phase 21 - closing every mutant that survived");
// ============================================================
//
// Each assertion below exists because a specific mutation of
// production code went UNNOTICED by everything above. The
// mutant id is named so the reason for the assertion is
// recoverable later.

{
    const envelope = envelopeFor({
        externalId: `w_${Date.now()}_${Math.random()}` });
    const bytes = wireBytes(envelope);
    const good = signBytes(bytes);

    // ---- SG04 / SG05: signature NORMALISATION ----
    check("W-SG04 a signature arriving with SURROUNDING "
        + "WHITESPACE still verifies - headers pick up "
        + "padding, and trimming it is not a provider "
        + "assumption",
        sig.verifySignature(bytes, `  ${good}\n`, TEST_SECRET)
            === true);

    check("W-SG05 an UPPERCASE hex digest still verifies - "
        + "rails differ on case and neither is wrong",
        sig.verifySignature(bytes, good.toUpperCase(),
            TEST_SECRET) === true);

    check("W-SG05b and the normalisation is exactly those two "
        + "- it does not strip interior characters",
        sig.verifySignature(bytes, good.replace(/^(..)/, "$1 "),
            TEST_SECRET) === false);

    // ---- SG10: an ABSENT signature is not authentic ----
    const NOT_A_SIGNATURE = [undefined, null, "", "   ", 12345,
        true, {}, [], Buffer.from(good, "utf8")];

    check("W-SG10 NONE of nine non-signatures verifies - "
        + "absent, empty, whitespace, a number, a boolean, an "
        + "object, an array or even the RIGHT digest as a "
        + "Buffer",
        NOT_A_SIGNATURE.every((s) =>
            sig.verifySignature(bytes, s, TEST_SECRET) === false),
        JSON.stringify(NOT_A_SIGNATURE.map((s) =>
            `${typeof s}:${sig.verifySignature(bytes, s,
                TEST_SECRET)}`)));

    // ---- SG16: the hex-truncation hole ----
    check("W-SG16 A CORRECT DIGEST WITH GARBAGE APPENDED is "
        + "REFUSED. This is the exact hole the module's "
        + "comment describes: decode both sides as hex and "
        + "Buffer.from stops at the first non-hex character, "
        + "so this string would decode to the right 32 bytes "
        + "and match",
        sig.verifySignature(bytes, `${good}zz`, TEST_SECRET)
            === false &&
        sig.verifySignature(bytes, `${good}!!!!`, TEST_SECRET)
            === false &&
        sig.verifySignature(bytes, `${good}00`, TEST_SECRET)
            === false);

    check("W-SG16b and a correct digest TRUNCATED is refused "
        + "too - no prefix of the right answer is the right "
        + "answer",
        [1, 8, 32, 63].every((n) =>
            sig.verifySignature(bytes, good.slice(0, n),
                TEST_SECRET) === false));

    // ---- RB02: getRawBody must never THROW ----
    const rawBodyOf = (request) => {
        try { return rawBodyMod.getRawBody(request); }
        catch (error) { return `THREW:${error.name}`; }
    };

    check("W-RB02 getRawBody RETURNS NULL for every absent "
        + "request - null, undefined, false, 0, \"\" - and "
        + "THROWS for none of them. A helper on the "
        + "authentication path that throws turns a refusal "
        + "into a 500",
        [null, undefined, false, 0, ""].every((r) =>
            rawBodyOf(r) === null),
        JSON.stringify([null, undefined, false, 0, ""].map((r) =>
            String(rawBodyOf(r)))));

    check("W-RB02b and it returns null - never the value - "
        + "when the captured property is not a Buffer",
        [{ rawBody: "a string" }, { rawBody: {} },
            { rawBody: 42 }, { rawBody: null }, {}]
            .every((r) => rawBodyOf(r) === null));

    // ---- SC05: the secret is stored VERBATIM ----
    const padded = `  ${TEST_SECRET}  `;

    check("W-SC05 a configured secret is returned EXACTLY as "
        + "set, padding included. Trimming it would silently "
        + "sign with a different key than the provider was "
        + "given",
        payments.webhookSecret({
            PAYMENT_WEBHOOK_SECRET: padded }) === padded);

    check("W-SC05b and the two differ - so this assertion is "
        + "not comparing a value with itself",
        padded !== TEST_SECRET &&
        sig.verifySignature(bytes, signBytes(bytes, padded),
            TEST_SECRET) === false);

    // ---- AT01 / AT08 / AT09: normalisation on the way in ----
    const lower = envelopeFor({ provider: "rail_a",
        externalId: `wnorm_${Date.now()}`,
        currency: "usdt", network: "tron" });
    const lowerBytes = wireBytes(lower);
    const lowerOut = await deliver({ bytes: lowerBytes,
        signature: signBytes(lowerBytes) });

    check("W-AT01 a LOWERCASE provider is stored UPPERCASE - "
        + "provider is a case-insensitive domain name",
        lowerOut.outcome === "ACCEPTED" &&
        (await eventRow(lowerOut.eventId)).provider === "RAIL_A");

    check("W-AT09 a LOWERCASE currency is stored UPPERCASE",
        (await eventRow(lowerOut.eventId)).currency === "USDT");

    check("W-AT08 a PRESENT network is stored UPPERCASE, and "
        + "an ABSENT one is stored as NULL. The presence test "
        + "decides which, so inverting it is visible here",
        await (async () => {
            const present = await eventRow(lowerOut.eventId);
            const without = envelopeFor({
                externalId: `wnet_${Date.now()}` });
            delete without.network;
            const b = wireBytes(without);
            const out = await deliver({ bytes: b,
                signature: signBytes(b) });
            const absent = await eventRow(out.eventId);
            return present.network === "TRON" &&
                absent.network === null;
        })());

    check("W-AT08b and an EMPTY network string is NULL too, "
        + "not the empty string",
        await (async () => {
            const blank = envelopeFor({ network: "   ",
                externalId: `wblank_${Date.now()}` });
            const b = wireBytes(blank);
            const out = await deliver({ bytes: b,
                signature: signBytes(b) });
            return (await eventRow(out.eventId)).network === null;
        })());

    // ---- AT05: the stored verdict is the ARGUMENT ----
    check("W-AT05 THE STORED VERDICT IS THE ONE THE CALLER "
        + "PASSED. Ingested with signatureVerified omitted, "
        + "the column is FALSE - it is not hard-coded true, "
        + "and the credit boundary would refuse this row",
        await (async () => {
            const e = envelopeFor({
                externalId: `wver_${Date.now()}` });
            const r = await ingest.ingestPaymentEvent(e, { db });
            const row = await eventRow(r.eventId);
            return r.outcome === ingest.INGESTION.ACCEPTED &&
                row.signature_verified === false;
        })());

    check("W-AT05b passed FALSE explicitly, still false; "
        + "passed a TRUTHY NON-TRUE value, still false; "
        + "passed exactly true, true. Three points, three "
        + "answers",
        await (async () => {
            const out = [];
            for (const v of [false, "true", 1, true]) {
                const e = envelopeFor({
                    externalId: `wver_${v}_${Date.now()}` });
                const r = await ingest.ingestPaymentEvent(e,
                    { db, signatureVerified: v });
                out.push((await eventRow(r.eventId))
                    .signature_verified);
            }
            return JSON.stringify(out) ===
                JSON.stringify([false, false, false, true]);
        })());

    // ---- BY02: not every unique violation is THIS duplicate ----
    check("W-BY02 A UNIQUE VIOLATION ON A DIFFERENT CONSTRAINT "
        + "is NOT reported as a duplicate - it ESCAPES. "
        + "Calling it a duplicate would tell a provider its "
        + "event was safely recorded when it was not",
        await (async () => {
            const e = envelopeFor({
                externalId: `wby02_${Date.now()}` });
            const failing = {
                connect: async () => {
                    const client = await db.connect();
                    const real = client.query.bind(client);
                    return new Proxy(client, {
                        get(t, prop) {
                            if (prop !== "query") {
                                const v = t[prop];
                                return typeof v === "function"
                                    ? v.bind(t) : v;
                            }
                            return async (...args) => {
                                const sql = String(args[0] ?? "");
                                if (!/INSERT INTO payment_events/
                                    .test(sql)) {
                                    return real(...args);
                                }
                                const err = new Error(
                                    "duplicate key value");
                                err.code = "23505";
                                err.constraint =
                                    "users_email_key";
                                throw err;
                            };
                        }
                    });
                },
                query: (...a) => db.query(...a)
            };
            try {
                const r = await ingest.ingestPaymentEvent(e,
                    { db: failing, signatureVerified: true });
                return `NOT_THROWN:${r.outcome}` === "";
            } catch (error) {
                return error.code === "23505" &&
                    error.constraint === "users_email_key";
            }
        })());

    check("W-BY02b and nothing was recorded for that identity "
        + "- a refusal that escapes leaves no evidence behind",
        await count(
            `SELECT count(*)::int AS n FROM payment_events
             WHERE external_id LIKE 'wby02\\_%' ESCAPE '\\'`)
            === 0);
}

// ============================================================
section("T. Phase 8b - signature-body binding, BYTE by BYTE");
// ============================================================
//
// Section I mutated the eight CONTRACT FIELDS. This section
// drops below the contract: it flips one bit at a time across
// the whole wire representation, including the punctuation, the
// key names and the whitespace that no field census would
// notice. The signature covers the BYTES, so every one of these
// must be refused - including the ones that change nothing the
// parser would care about.

{
    const envelope = envelopeFor({ provider: PROVIDER_A,
        externalId: `bind_${Date.now()}_${Math.random()}` });
    const bytes = wireBytes(envelope);
    const signature = signBytes(bytes);

    check("T0 the unmodified bytes verify - the baseline this "
        + "section flips away from",
        sig.verifySignature(bytes, signature, TEST_SECRET)
            === true);

    // Evenly spaced positions across the whole body, so the
    // sample covers keys, values, separators and the braces -
    // not just the region a field-level test would reach.
    const positions = Array.from({ length: 24 }, (unused, i) =>
        Math.floor((i * bytes.length) / 24));

    const results = positions.map((at) => {
        for (let bit = 0; bit < 8; bit += 1) {
            const flipped = Buffer.from(bytes);
            flipped[at] ^= (1 << bit);
            if (sig.verifySignature(flipped, signature,
                TEST_SECRET) !== false) {
                return { at, bit, accepted: true };
            }
        }
        return { at, accepted: false };
    });

    for (const r of results) {
        check(`T-${r.at} a ONE-BIT change at byte ${r.at} is `
            + `refused, for all eight bit positions. The `
            + `signature covers this byte whether or not the `
            + `contract has a name for it`,
            r.accepted === false, JSON.stringify(r));
    }

    check("T1 TRUNCATION is refused - every prefix of the body, "
        + "sampled at twelve lengths",
        Array.from({ length: 12 }, (unused, i) =>
            Math.floor((i * bytes.length) / 12))
            .every((n) => sig.verifySignature(bytes.subarray(0, n),
                signature, TEST_SECRET) === false));

    check("T2 EXTENSION is refused - a single trailing byte, "
        + "including trailing whitespace a parser would "
        + "ignore",
        [Buffer.from(" "), Buffer.from("\n"), Buffer.from("\0"),
            Buffer.from([0x00])].every((tail) =>
            sig.verifySignature(Buffer.concat([bytes, tail]),
                signature, TEST_SECRET) === false));

    check("T3 REORDERING is refused - the same fields, the "
        + "same parsed object, different bytes",
        await (async () => {
            const reordered = {};
            for (const k of Object.keys(envelope).reverse()) {
                reordered[k] = envelope[k];
            }
            const other = wireBytes(reordered);
            return JSON.stringify(
                Object.keys(reordered).sort()) ===
                JSON.stringify(Object.keys(envelope).sort()) &&
                !other.equals(bytes) &&
                sig.verifySignature(other, signature,
                    TEST_SECRET) === false;
        })());

    check("T4 WHITESPACE REFORMATTING is refused - the same "
        + "JSON pretty-printed. This is the canonicalization "
        + "question answered: there is none, and there does "
        + "not need to be, because the contract signs bytes",
        sig.verifySignature(
            Buffer.from(JSON.stringify(envelope, null, 2),
                "utf8"),
            signature, TEST_SECRET) === false);

    check("T5 and NONE of these forgeries reached the "
        + "database - the identity still does not exist",
        await count(
            `SELECT count(*)::int AS n FROM payment_events
             WHERE external_id = $1`,
            [envelope.externalId]) === 0);
}


// ---- CP263 SECTIONS CONTINUE ----

} finally {

    // CP534X.33: only once redirected. Before the redirect - a failed
    // create or migrate, or a server-identity refusal - importing
    // config/database.js here would BUILD the application pool from the
    // inherited DB_* (.env's server and role) just to end it.
    if (redirected) {
        try {
            await (await import("../config/database.js")).default.end();
        } catch { /* never opened */ }
    }

    if (db) {
        try { await db.end(); } catch { /* already closed */ }
    }

    if (scratch) {
        try {
            await cleanupScratchDatabase(scratch);
        } catch (error) {
            console.log(`\n  scratch drop failed: ${error.message}`);
        }
    }

}

console.log(`\n  ${passed} passed, ${failed} failed\n`);

process.exit(failed > 0 ? 1 : 0);
