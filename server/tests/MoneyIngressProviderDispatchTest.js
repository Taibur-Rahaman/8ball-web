// ============================================================
// MONEY-INGRESS PROVIDER DISPATCH (CP391)
// ============================================================
//
// One canonical money-ingress endpoint, two rails behind it.
//
// This suite drives the REAL route over REAL HTTP - the same
// express + rawBody + router wiring server.js uses - and asserts
// what the boundary does, not what its source says it does.
// Source scanning is section S at the end, and every scanner
// there has a negative control.
//
// ---- WHAT "REACHES INGESTION" MEANS WITHOUT A DATABASE ----
//
// Most of this suite needs no PostgreSQL, because the interesting
// claims are REFUSALS and a refusal happens before any query.
//
// The accept paths need one trick. validateEnvelope() runs INSIDE
// ingestPaymentEvent(), and the route answers:
//
//   400 + named reason  -> validateEnvelope REFUSED the envelope
//   500 INGESTION_FAILED -> validateEnvelope PASSED and the
//                           database call then failed
//   200 / 201            -> the whole path worked
//
// So a 500 INGESTION_FAILED is positive evidence that
// authentication, adapter mapping and envelope validation all
// succeeded. That is a real proof of reachability, and it is
// honest about what it does NOT prove: that a row was written.
// CP534X.26D: with no database the 500 alone is no longer taken as
// proof - the in-process stand-in must ALSO have recorded
// ingestPaymentEvent's own db.connect() during that request.
// Those claims are marked DB-gated and SKIPPED when PostgreSQL is
// absent, never reported as passing.

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

import express from "express";

// ============================================================
// CP399: THE ROUTE IS IMPORTED **AFTER** THE DATABASE IS CHOSEN
// ============================================================
//
// This suite used to import the route STATICALLY, here. That was
// a production-safety defect of mine, introduced in CP391.
//
// server/config/database.js builds its shared pool AT MODULE LOAD
// from process.env.DB_NAME, and .env sets DB_NAME to the
// production database. The route calls
// ingestPaymentEvent(envelope, { signatureVerified }) with no
// `db`, so it uses that shared pool. Importing the route before
// choosing a database therefore bound this suite's webhook
// requests to PRODUCTION - and on a host with PostgreSQL actually
// running, R1 and R3 would have inserted payment_events rows
// into it. On a host without PostgreSQL it looked like an
// ordinary connection refusal, which is why it went unnoticed
// through CP391 to CP398.
//
// PaymentEventIngestionTest and PaymentEventFlowTest both carry a
// comment saying "redirectProcessToScratch runs before any
// application import". They were right and this suite was not.
//
// So: decide the database first, redirect, and only then import.
// The imports are dynamic for exactly that reason.
import {
    checkCreateDatabasePermission,
    createScratchDatabase,
    dropScratchDatabase,
    cleanupScratchDatabase,
    migrateScratchDatabase,
    redirectProcessToScratch,
    scratchDatabaseName,
    scratchConnectionProof
} from "./support/scratchDatabase.js";
import { SEVERED_CONNECTION } from "./support/disposableDatabase.js";
import { endPool, runTeardownSteps } from "./support/suiteTeardown.js";
import { closeServer } from "./support/httpTestServer.js";
import {
    SIGNATURE_HEADER
} from "../config/payments.js";
import {
    SUPPORTED_DEPOSIT_NETWORKS,
    DEPOSIT_RAIL_IMPLEMENTED
} from "../config/deposits.js";
import {
    createNowPaymentsIpnSignature
} from "../providers/nowpayments/signature.js";
import {
    IPN_SIGNATURE_HEADER,
    PROVIDER_ID
} from "../providers/nowpayments/config.js";
import {
    toEnvelope
} from "../providers/nowpayments/adapter.js";
import {
    COMPLIANCE_POLICY_CONFIGURED
} from "../compliance/ComplianceModel.js";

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

/**
 * The repository's existing skip mechanism, as demonstrated by
 * RematchAuthorityTest. A skipped assertion did NOT run and must
 * never be reported as passing.
 */
function skip(name, reason) {
    skipped += 1;
    real.log(`  SKIP  ${name}  ${reason}`);
}

function section(title) {
    console.log(`\n  -- ${title} --`);
}

const REPO_ROOT = process.cwd();

const read = (relative) =>
    fs.readFileSync(path.join(REPO_ROOT, relative), "utf8");

/**
 * Executable source only.
 *
 * `//` LINES FIRST, block comments SECOND - the ordering CP352
 * established. The other order lets a `//` line containing a
 * block-comment opener swallow the rest of the file, which
 * silently empties a scan instead of failing it (CP351).
 *
 * This matters more than usual here: the route and the provider
 * modules DISCUSS wallets, ledgers and credit at length while
 * explaining that they touch none of them, and section S scans
 * for exactly those words.
 */
const executable = (source) => source
    .replace(/\r\n/g, "\n")
    .split("\n")
    .filter((line) => !line.trim().startsWith("//"))
    .join("\n")
    .replace(/\/\*[\s\S]*?\*\//g, "");

/** Strings removed too, where a literal would be a false match. */
const withoutStrings = (source) => executable(source)
    .replace(/"(?:[^"\\]|\\.)*"/g, '""')
    .replace(/'(?:[^'\\]|\\.)*'/g, "''")
    .replace(/`(?:[^`\\]|\\.)*`/g, "``");

console.log("\nMONEY-INGRESS PROVIDER DISPATCH\n");

// ============================================================
// CP399: DATABASE FIRST, THEN THE APPLICATION
// ============================================================
//
// Tripwire A (scripts/run-tests.mjs) already gives every suite a
// DB_NAME that is not a real database, so forgetting this block
// can no longer reach production. This block is what lets the
// DB-backed claims actually RUN: without a scratch database they
// are reported as SKIPPED, never as passing.

let scratch = null;

// Read before the try, so the restore after it can see them.
const savedLegacy = process.env.PAYMENT_WEBHOOK_SECRET;
const savedIpn = process.env.NOWPAYMENTS_IPN_SECRET;

// CP534X.19: the APPLICATION pool - config/database.js's default
// export. The route calls ingestPaymentEvent with no db, so every
// request that reaches ingestion runs on it; this suite has no pool
// of its own because nothing here queries the database directly.
// Null until the database decision below: the finally ends it only
// if it was built, and never builds it.
let appPool = null;

// CP534X.19: every server request() starts. Each closes its own in a
// finally; the teardown closes any a failure left behind BEFORE the
// pool its handlers ingest through is ended.
const openServers = new Set();

// CP534X.26D: set on the no-opt-in path ONLY - the module-resolution
// hook and the in-process rejecting stand-in it substitutes for
// config/database.js. Null on the disposable-database path, which
// keeps the REAL pool and proves it on the scratch database.
let injection = null;
let standIn = null;

// CP534V: one try from the scratch decision to the cleanup. Every
// path after createScratchDatabase - a failed migration, a throwing
// import, a failing claim - now reaches the finally that drops it.
try {

    {
        const permission = await checkCreateDatabasePermission();

        if (permission.ok) {

            scratch = scratchDatabaseName();

            await createScratchDatabase(scratch);
            await migrateScratchDatabase(scratch);

            // Only now may DB_NAME name a usable database.
            redirectProcessToScratch(scratch);

            console.log(`  scratch database : ${scratch}`);
            console.log("  production       : REFUSED");

        } else {

            // CP534X.19: SEVERED, not left to .env. Without this the
            // route below was imported with nothing redirected, and
            // config/database.js filled every unset DB_* from .env -
            // so the probe and R1/R3 ingested into .env's database on
            // its server. The sever (now 127.0.0.1:1, CP534X.26A) stays
            // as a second layer under the stand-in below.
            Object.assign(process.env, SEVERED_CONNECTION);

            // CP534X.26D: the application pool is not a pool at all on
            // this path. injectRejectingDatabase.js answers every import
            // of config/database.js with the in-process rejecting
            // stand-in, so ingestion's db.connect() is refused without
            // any socket, port or DNS lookup - no reliance on 127.0.0.1:1
            // being unused. Registered HERE: after the decision, before
            // the first import of config/database.js just below, and
            // before every application module that reaches it (none of
            // this file's static imports does). It throws without
            // registerHooks - fail-closed, never a silent fallback.
            injection = await import("./support/injectRejectingDatabase.js");
            standIn = await import("./support/rejectingApplicationDatabase.js");

            console.log(
                "  no scratch database: " + permission.reason);
            console.log(
                "  the DB-backed claims will be SKIPPED, not passed.");

        }
    }

    // CP534X.19: first application module loaded, so the pool the
    // route ingests through is built from the DB_* just decided - and
    // is in hand for the finally even if a later import throws.
    appPool = (await import("../config/database.js")).default;

    // ============================================================
    section("0. the application pool is where this run put it");
    // ============================================================
    //
    // CP534X.19: before the probe below, which is this suite's first
    // write. A refusal, not a recorded failure.
    if (scratch !== null) {

        const appProof = await scratchConnectionProof(appPool, scratch);

        check("0a the APPLICATION pool - the one the route ingests " +
            "through - is on the disposable scratch database",
            appProof.ok, appProof.problems.join("; "));

        if (!appProof.ok) {
            throw new Error(
                "REFUSING TO CONTINUE: the application pool is not on the scratch database.");
        }

    } else {

        // No database to ask. CP534X.26D: the application pool must be
        // the in-process rejecting stand-in, and the real database
        // module must never have been loaded - so no request below can
        // open a socket, let alone reach a server. Read without
        // connecting.
        const injected = standIn !== null && injection !== null &&
            appPool === standIn.default &&
            appPool[standIn.REJECTING_DATABASE] === true &&
            injection.realDatabaseLoads().length === 0;

        check("0b with no scratch database the APPLICATION pool is the " +
            "in-process REJECTING stand-in and the real config/database.js " +
            "was never loaded, so no request below opens any connection",
            injected);

        if (!injected) {
            throw new Error(
                "REFUSING TO CONTINUE: the application pool is not the in-process stand-in.");
        }

    }

    // ---- THE APPLICATION, IMPORTED AFTER THE DECISION ----
    const { rawBody, RAW_BODY_PATH } =
        await import("../middleware/rawBody.js");

    const paymentsRoutes =
        (await import("../routes/payments.routes.js")).default;


    const LEGACY_SECRET = "cp391-legacy-secret";
    const IPN_SECRET = "cp391-ipn-secret";

    process.env.PAYMENT_WEBHOOK_SECRET = LEGACY_SECRET;
    process.env.NOWPAYMENTS_IPN_SECRET = IPN_SECRET;

    /** The legacy rail signs the EXACT WIRE BYTES, HMAC-SHA256 hex. */
    const legacySign = (bytes, secret = LEGACY_SECRET) =>
        crypto.createHmac("sha256", secret).update(bytes).digest("hex");

    /** A valid provider-neutral envelope for the legacy rail. */
    const legacyEnvelope = {
        provider: "LEGACYRAIL",
        externalId: "cp391-legacy-0001",
        amount: 25_000_000,
        currency: "USDT",
        reference: "deposit-ref-0001",
        finalised: true
    };

    /** A finished NOWPayments IPN. */
    const ipnPayload = {
        payment_id: "CP391-7001",
        payment_status: "finished",
        pay_currency: "usdttrc20",
        price_currency: "USDT",
        price_amount: 25,
        pay_amount: 25,
        actually_paid: 25,
        order_id: "deposit-ref-7001",
        pay_address: "TAddressPlaceholder00000000"
    };

    /**
     * One server, one request, torn down afterwards.
     *
     * Mounted exactly as server.js mounts it - rawBody on
     * RAW_BODY_PATH above express.json(), then the router on the SAME
     * constant - so this exercises the real wiring rather than a
     * convenient approximation.
     */
    async function request(body, headers) {

        const app = express();

        app.use(RAW_BODY_PATH, rawBody());
        app.use(express.json());
        app.use(RAW_BODY_PATH, paymentsRoutes);

        const server = app.listen(0);

        openServers.add(server);

        await new Promise((resolve) => server.once("listening", resolve));

        // CP534X.26D: on the no-opt-in path, every call the stand-in
        // receives while THIS request runs - requests are sequential,
        // so the window is exact.
        const callsBefore = standIn ? standIn.rejectingDatabaseCalls().length : 0;

        try {

            const response = await fetch(
                `http://127.0.0.1:${server.address().port}${RAW_BODY_PATH}`,
                {
                    method: "POST",
                    headers: { "content-type": "application/json",
                        ...headers },
                    body
                });

            let payload = null;

            try {
                payload = await response.json();
            } catch {
                payload = null;
            }

            return {
                status: response.status,
                body: payload,
                poolCalls: standIn
                    ? standIn.rejectingDatabaseCalls().slice(callsBefore)
                    : null
            };

        } finally {

            await new Promise((resolve) => server.close(resolve));

            openServers.delete(server);

        }

    }

    /** Signed legacy request. */
    const legacyRequest = (envelope = legacyEnvelope,
        secret = LEGACY_SECRET) => {

        const body = JSON.stringify(envelope);

        return request(body, {
            [SIGNATURE_HEADER]: legacySign(Buffer.from(body, "utf8"),
                secret)
        });

    };

    /** Signed NOWPayments request. */
    const ipnRequest = (payload = ipnPayload, secret = IPN_SECRET) => {

        const body = JSON.stringify(payload);

        return request(body, {
            [IPN_SIGNATURE_HEADER]:
                createNowPaymentsIpnSignature(payload, secret)
        });

    };

    /**
     * Did the request get PAST authentication, adapter and envelope
     * validation? See the header for why a 500 proves it.
     */
    // CP534X.26D: on the no-opt-in path a 500 alone is not proof - it
    // counts only if the stand-in recorded ingestPaymentEvent's own
    // db.connect() DURING this request. An error from anywhere else
    // (or no attempt at all) is not "reached ingestion".
    const ingestionConnected = (result) => Array.isArray(result.poolCalls) &&
        result.poolCalls.some((call) => call.operation === "connect" &&
            call.caller === "PaymentEventIngestion.js");

    const reachedIngestion = (result) =>
        result.status === 200 || result.status === 201 ||
        (result.status === 500 &&
            result.body?.error === "INGESTION_FAILED" &&
            (standIn === null || ingestionConnected(result)));

    /**
     * Is a real database behind this run?
     *
     * Decided by whether a SCRATCH database could be created, not by
     * probing whatever DB_NAME happens to point at. The probe below
     * then confirms the route can actually reach it.
     */
    let databaseAvailable = false;

    {
        const probe = await legacyRequest();
        databaseAvailable = probe.status === 200 || probe.status === 201;

        if (scratch !== null && !databaseAvailable) {
            console.log(
                "  NOTE: a scratch database was created but the route "
                + "could not reach it - the DB-backed claims below are "
                + "reported as skipped, never as passing.");
        }
    }

    // ============================================================
    section("R1-R2. the legacy rail is unchanged");
    // ============================================================

    {
        const result = await legacyRequest();

        check("R1 a VALID legacy request still reaches ingestion - " +
            "the existing rail was not disturbed",
            reachedIngestion(result),
            JSON.stringify(result));

        if (databaseAvailable) {

            check("R1b and with a database it is RECORDED",
                result.status === 201 || result.status === 200,
                JSON.stringify(result));

        } else {

            skip("R1b legacy event is recorded",
                "PostgreSQL unavailable - ingestion reached but the " +
                "row was not written, so this did NOT run");

        }

        if (standIn !== null) {

            // CP534X.26D: the proof R1 rests on, made explicit - one
            // call, ingestPaymentEvent's own db.connect(), refused
            // in-process.
            check("R1c with no database the request reached the REAL " +
                "ingestion operation - the stand-in received exactly one " +
                "call, ingestPaymentEvent's db.connect(), and refused it",
                Array.isArray(result.poolCalls) && result.poolCalls.length === 1 &&
                    result.poolCalls[0].operation === "connect" &&
                    result.poolCalls[0].caller === "PaymentEventIngestion.js",
                JSON.stringify(result.poolCalls));

        }
    }

    check("R2 an INVALID legacy signature is refused 401",
        await (async () => {

            const result = await legacyRequest(
                legacyEnvelope, "the-wrong-secret");

            // CP534X.26D: and, with no database, refused BEFORE the
            // pool - the stand-in saw nothing.
            return result.status === 401 &&
                result.body.error === "INVALID_SIGNATURE" &&
                (standIn === null || (Array.isArray(result.poolCalls) &&
                    result.poolCalls.length === 0));

        })());

    check("R2b a TAMPERED legacy body is refused 401 - the bytes " +
        "are signed, not the meaning",
        await (async () => {

            const body = JSON.stringify(legacyEnvelope);

            const result = await request(
                JSON.stringify({ ...legacyEnvelope, amount: 99_000_000 }),
                {
                    [SIGNATURE_HEADER]:
                        legacySign(Buffer.from(body, "utf8"))
                });

            return result.status === 401;

        })());

    // ============================================================
    section("R3-R5. the NOWPayments rail");
    // ============================================================

    {
        const result = await ipnRequest();

        check("R3 a VALID NOWPayments IPN passes verification, the " +
            "adapter AND validateEnvelope - it reaches ingestion",
            reachedIngestion(result),
            JSON.stringify(result));

        if (databaseAvailable) {

            check("R3b and with a database it is RECORDED",
                result.status === 201 || result.status === 200,
                JSON.stringify(result));

        } else {

            skip("R3b NOWPayments event is recorded",
                "PostgreSQL unavailable - ingestion reached but the " +
                "row was not written, so this did NOT run");

        }
    }

    check("R4 an INVALID NOWPayments signature is refused 401",
        await (async () => {

            const result = await ipnRequest(ipnPayload, "wrong-secret");

            return result.status === 401 &&
                result.body.error === "INVALID_SIGNATURE";

        })());

    check("R5 a MODIFIED NOWPayments payload is refused 401",
        await (async () => {

            const body = JSON.stringify(
                { ...ipnPayload, actually_paid: 9999 });

            const result = await request(body, {
                [IPN_SIGNATURE_HEADER]:
                    createNowPaymentsIpnSignature(ipnPayload, IPN_SECRET)
            });

            return result.status === 401;

        })());

    // ============================================================
    section("R6-R9. dispatch cannot be gamed");
    // ============================================================

    check("R6 an UNKNOWN provider header is refused - it is not a " +
        "signature this endpoint recognises",
        await (async () => {

            const result = await request(JSON.stringify(ipnPayload), {
                "x-someprovider-signature": "deadbeef"
            });

            return result.status === 401 &&
                result.body.error === "SIGNATURE_REQUIRED";

        })());

    check("R7 a MISSING provider claim is refused",
        await (async () => {

            const result = await request(JSON.stringify(ipnPayload), {});

            return result.status === 401 &&
                result.body.error === "SIGNATURE_REQUIRED";

        })());

    check("R7b a body field claiming a provider changes NOTHING - " +
        "the sender does not choose its verifier",
        await (async () => {

            const result = await request(
                JSON.stringify({ ...ipnPayload, provider: "NOWPAYMENTS" }),
                {});

            return result.status === 401;

        })());

    check("R8 a NOWPayments payload CANNOT fall through to legacy " +
        "verification - its own signature is not a legacy signature",
        await (async () => {

            const body = JSON.stringify(ipnPayload);

            const result = await request(body, {
                [SIGNATURE_HEADER]:
                    createNowPaymentsIpnSignature(ipnPayload, IPN_SECRET)
            });

            return result.status === 401 &&
                result.body.error === "INVALID_SIGNATURE";

        })());

    check("R9 a legacy payload CANNOT be judged by the NOWPayments " +
        "verifier - a raw-byte signature is not a canonical one",
        await (async () => {

            const body = JSON.stringify(legacyEnvelope);

            const result = await request(body, {
                [IPN_SIGNATURE_HEADER]:
                    legacySign(Buffer.from(body, "utf8"))
            });

            return result.status === 401 &&
                result.body.error === "INVALID_SIGNATURE";

        })());

    check("R9b BOTH headers at once is refused as AMBIGUOUS - two " +
        "signatures is not two chances to authenticate",
        await (async () => {

            const body = JSON.stringify(ipnPayload);

            const result = await request(body, {
                [SIGNATURE_HEADER]: legacySign(Buffer.from(body, "utf8")),
                [IPN_SIGNATURE_HEADER]:
                    createNowPaymentsIpnSignature(ipnPayload, IPN_SECRET)
            });

            return result.status === 401 &&
                result.body.error === "PROVIDER_AMBIGUOUS";

        })());

    // ============================================================
    section("R10. validateEnvelope cannot be bypassed");
    // ============================================================

    check("R10 an AUTHENTIC NOWPayments IPN whose envelope is bad " +
        "is refused 400 by validateEnvelope, with ITS named reason",
        await (async () => {

            const result = await ipnRequest(
                { ...ipnPayload, price_currency: "BTC" });

            return result.status === 400 &&
                result.body.error === "UNSUPPORTED_CURRENCY";

        })(),
        "a provider-neutral refusal code proves the shared validator ran");

    check("R10b a zero amount is refused by the SHARED validator, " +
        "not by the adapter",
        await (async () => {

            const result = await ipnRequest(
                { ...ipnPayload, actually_paid: 0 });

            return result.status === 400 &&
                result.body.error === "INVALID_AMOUNT";

        })());

    check("R10c the route passes the ADAPTER's envelope, never the " +
        "raw IPN - no NOWPayments field name survives the boundary",
        (() => {

            const mapped = toEnvelope(
                Buffer.from(JSON.stringify(ipnPayload), "utf8"));

            const keys = Object.keys(mapped.envelope);

            return mapped.valid === true &&
                !keys.some((key) => /_/.test(key)) &&
                !keys.includes("payment_id") &&
                !keys.includes("actually_paid") &&
                !keys.includes("pay_currency") &&
                !keys.includes("order_id");

        })());

    // ============================================================
    section("R11-R12. no provider credits anything");
    // ============================================================

    const ROUTE_SOURCE = read("server/routes/payments.routes.js");

    const PROVIDER_SOURCES = fs
        .readdirSync(path.join(REPO_ROOT, "server/providers/nowpayments"))
        .filter((name) => name.endsWith(".js"))
        .map((name) => ({
            name,
            source: read(`server/providers/nowpayments/${name}`)
        }));

    check("R11 NO wallet balance mutation is reachable from the " +
        "ingress or from any provider module",
        !/UPDATE\s+wallets|available_balance\s*=|WalletService/i
            .test(withoutStrings(ROUTE_SOURCE)) &&
        PROVIDER_SOURCES.every(({ source }) =>
            !/UPDATE\s+wallets|available_balance\s*=|WalletService/i
                .test(withoutStrings(source))),
        PROVIDER_SOURCES
            .filter(({ source }) => /WalletService/i
                .test(withoutStrings(source)))
            .map(({ name }) => name).join(", "));

    check("R12 NO ledger credit is reachable either",
        !/INSERT\s+INTO\s+wallet_transactions|LedgerReconciliation|credit\(/i
            .test(withoutStrings(ROUTE_SOURCE)) &&
        PROVIDER_SOURCES.every(({ source }) =>
            !/INSERT\s+INTO\s+wallet_transactions|LedgerReconciliation|credit\(/i
                .test(withoutStrings(source))));

    check("R12b and neither imports a wallet, ledger or settlement " +
        "module at all - the guarantee is structural, not reviewed",
        !/from\s+["'][^"']*(wallet|ledger|settlement|escrow)[^"']*["']/i
            .test(executable(ROUTE_SOURCE)) &&
        PROVIDER_SOURCES.every(({ source }) =>
            !/from\s+["'][^"']*(wallet|ledger|settlement|escrow)[^"']*["']/i
                .test(executable(source))));

    // ============================================================
    section("R13. duplicate delivery");
    // ============================================================

    if (databaseAvailable) {

        const first = await ipnRequest();
        const second = await ipnRequest();

        check("R13 a DUPLICATE NOWPayments IPN is idempotent - the " +
            "second delivery is a 200, not a second event",
            (first.status === 201 || first.status === 200) &&
            second.status === 200 && second.body.duplicate === true,
            JSON.stringify({ first, second }));

    } else {

        skip("R13 duplicate NOWPayments IPN is idempotent",
            "PostgreSQL unavailable - the unique index IS the " +
            "idempotency check, so this cannot be proved without it");
    }

    // R13b tests the ADAPTER's derived IDs ONLY. It does not touch the
    // database and says nothing about what is persisted; R13c-R13g
    // below cover persistence.
    check("R13b the adapter-DERIVED event identity (payment_id:status, " +
        "locally derived, not provider-guaranteed) differs across a " +
        "status transition and is stable across a redelivery - this " +
        "checks adapter output only, NOT database persistence",
        (() => {

            const idOf = (payload) => toEnvelope(Buffer.from(
                JSON.stringify(payload), "utf8")).envelope.providerEventId;

            return idOf(ipnPayload) === idOf(ipnPayload) &&
                idOf(ipnPayload) !==
                    idOf({ ...ipnPayload, payment_status: "confirming" });

        })());

    // ---- R13c-R13g: confirming -> finished, persisted state ----
    //
    // REGRESSION: a signed `confirming` IPN followed by a signed
    // `finished` IPN for the SAME payment_id/order_id must leave the
    // persisted payment_events row finalised. The unique
    // (provider, external_id) index is NOT weakened by this test: it
    // still means one row per payment, so the finished notification
    // has to be reflected on that row. If the implementation answers
    // the second delivery as a duplicate and leaves finalised false,
    // R13e FAIL - that failure is the defect, not a test error.
    //
    // Read-only against wallets and wallet_transactions. No recovery,
    // no credit processor, no money-moving call is made.

    if (databaseAvailable) {

        const transitionId = `CP601-${crypto.randomUUID()}`;
        const transitionOrder = `deposit-ref-${transitionId}`;

        const confirmingPayload = {
            ...ipnPayload,
            payment_id: transitionId,
            order_id: transitionOrder,
            payment_status: "confirming"
        };

        const finishedPayload = {
            ...confirmingPayload,
            payment_status: "finished"
        };

        // Read-only. Every wallet's own balance columns (per the
        // wallets schema: user_id, available_balance, locked_balance),
        // not an aggregate, so a movement between wallets cannot
        // cancel out. BIGINT is cast to text to avoid precision loss.
        const moneyState = async () => {

            const wallets = await appPool.query(
                "SELECT user_id::text AS user_id, " +
                "available_balance::text AS available_balance, " +
                "locked_balance::text AS locked_balance " +
                "FROM wallets ORDER BY user_id");

            const ledger = await appPool.query(
                "SELECT COUNT(*)::text AS n FROM wallet_transactions");

            return JSON.stringify({
                wallets: wallets.rows,
                ledger: ledger.rows[0]
            });

        };

        const readEvents = () => appPool.query(
            "SELECT finalised, reference " +
            "FROM payment_events " +
            "WHERE provider = $1 AND external_id = $2",
            [PROVIDER_ID, transitionId]);

        const moneyBefore = await moneyState();

        const confirming = await ipnRequest(confirmingPayload);
        const afterConfirming = await readEvents();

        check("R13c a signed `confirming` IPN is accepted and recorded " +
            "as ONE payment_events row with finalised = false",
            (confirming.status === 201 || confirming.status === 200) &&
            afterConfirming.rows.length === 1 &&
            afterConfirming.rows[0].finalised === false &&
            afterConfirming.rows[0].reference === transitionOrder,
            JSON.stringify({ confirming, rows: afterConfirming.rows }));

        const finished = await ipnRequest(finishedPayload);
        const afterFinished = await readEvents();

        check("R13d the unique (provider, external_id) identity still " +
            "holds - exactly ONE row exists for the payment after the " +
            "finished IPN",
            afterFinished.rows.length === 1,
            JSON.stringify({ finished, rows: afterFinished.rows }));

        check("R13e after the signed `finished` IPN for the same " +
            "payment_id/order_id the persisted row is finalised = true",
            afterFinished.rows.length === 1 &&
            afterFinished.rows[0].finalised === true,
            JSON.stringify({ finished, rows: afterFinished.rows }));

        check("R13f the `finished` IPN did not change the row's " +
            "correlation - reference is still the order_id",
            afterFinished.rows.length === 1 &&
            afterFinished.rows[0].reference === transitionOrder,
            JSON.stringify({ finished, rows: afterFinished.rows }));

        const moneyAfter = await moneyState();

        check("R13g the confirming/finished sequence left EVERY " +
            "wallet's available_balance and locked_balance unchanged " +
            "and wrote NO wallet_transactions row",
            moneyAfter === moneyBefore,
            `before=${moneyBefore} after=${moneyAfter}`);

    } else {

        skip("R13c-R13g confirming -> finished transition is persisted",
            "PostgreSQL unavailable - the persisted payment_events row " +
            "cannot be read, so this did NOT run");

    }

    // ============================================================
    section("R14. the network activation gate stays closed");
    // ============================================================

    // 13 Dec 2026 (DP2d decision): Sir emptied the deposit
    // allowlist - deposits OFF. The rail constant stays true.
    check("R14 SUPPORTED_DEPOSIT_NETWORKS is EMPTY - deposits off "
        + "(Sir's decision 13 Dec 2026); the rail constant stays true",
        SUPPORTED_DEPOSIT_NETWORKS.length === 0 &&
        DEPOSIT_RAIL_IMPLEMENTED === true);

    check("R14b an authentic, well-formed IPN on an UNMAPPED " +
        "network is still refused - the envelope records UNRESOLVED",
        (() => {

            const mapped = toEnvelope(Buffer.from(JSON.stringify(
                { ...ipnPayload, pay_currency: "usdtmystery" }), "utf8"));

            return mapped.envelope.network === "UNRESOLVED";

        })());

    // ============================================================
    section("R15. correlation is ours, never the sender's");
    // ============================================================

    check("R15 a MISSING order_id is refused - there is no " +
        "correlation anchor, so nothing could ever be credited",
        await (async () => {

            const payload = { ...ipnPayload };
            delete payload.order_id;

            const result = await ipnRequest(payload);

            return result.status === 400 &&
                result.body.error === "MISSING_ORDER_ID";

        })());

    check("R15b a user id or email in the IPN is IGNORED - it " +
        "reaches no envelope field and selects no beneficiary",
        (() => {

            const mapped = toEnvelope(Buffer.from(JSON.stringify({
                ...ipnPayload,
                user_id: "victim-account",
                email: "attacker@example.com",
                userId: 1234
            }), "utf8"));

            const serialised = JSON.stringify(mapped.envelope);

            return !serialised.includes("victim-account") &&
                !serialised.includes("attacker@example.com") &&
                !serialised.includes("1234") &&
                mapped.envelope.reference === "deposit-ref-7001";

        })());

    // ============================================================
    section("R16-R19. the provider-neutral envelope");
    // ============================================================

    const mappedEnvelope = toEnvelope(
        Buffer.from(JSON.stringify(ipnPayload), "utf8")).envelope;

    check("R16 the envelope carries the CANONICAL provider name",
        mappedEnvelope.provider === PROVIDER_ID &&
        mappedEnvelope.provider === "NOWPAYMENTS" &&
        mappedEnvelope.provider.length <= 30);

    check("R17 externalId comes from payment_id",
        mappedEnvelope.externalId === "CP391-7001");

    check("R18 amount is an EXACT integer minor-unit conversion",
        mappedEnvelope.amount === 25_000_000 &&
        Number.isSafeInteger(mappedEnvelope.amount));

    check("R18b a fractional provider amount converts exactly",
        toEnvelope(Buffer.from(JSON.stringify(
            { ...ipnPayload, actually_paid: 25.5 }), "utf8"))
            .envelope.amount === 25_500_000);

    // ---- R19: the CP391 §13 precision proof ----
    //
    // The literal must survive long enough to be REFUSED. It must not
    // quietly become 10.123456 (truncated) or 10.123457 (rounded).

    const PRECISE = '"actually_paid": 10.123456789';

    const preciseBody = JSON.stringify(ipnPayload)
        .replace('"actually_paid":25', PRECISE);

    check("R19 EXCESS PRECISION is refused, not truncated and not " +
        "rounded - 10.123456789 produces no amount at all",
        (() => {

            const mapped = toEnvelope(
                Buffer.from(preciseBody, "utf8"));

            return mapped.valid === false &&
                mapped.reason === "AMOUNT_PRECISION_EXCEEDED";

        })(),
        JSON.stringify(toEnvelope(Buffer.from(preciseBody, "utf8"))));

    check("R19b and it is NOT 10123456 (truncated) nor 10123457 " +
        "(rounded) - neither value is produced anywhere",
        (() => {

            const mapped = toEnvelope(Buffer.from(preciseBody, "utf8"));
            const serialised = JSON.stringify(mapped);

            return !serialised.includes("10123456") &&
                !serialised.includes("10123457");

        })());

    check("R19c over HTTP the same payload is a 400, so no event " +
        "row could carry a damaged amount",
        await (async () => {

            const payload = { ...ipnPayload, actually_paid: 1 };
            const body = JSON.stringify(payload)
                .replace('"actually_paid":1', PRECISE);

            // Signed over the payload the canonicaliser will see, so
            // this is an AUTHENTIC request with a bad amount - the
            // refusal is about precision, not authentication.
            const result = await request(body, {
                [IPN_SIGNATURE_HEADER]: createNowPaymentsIpnSignature(
                    JSON.parse(body), IPN_SECRET)
            });

            return result.status === 400 &&
                result.body.error === "AMOUNT_PRECISION_EXCEEDED";

        })());

    // ============================================================
    section("R20. production and approval state unchanged");
    // ============================================================

    check("R20 compliance policy is still unconfigured while the " +
        "deposit rail is implemented - so the execution gate must refuse",
        COMPLIANCE_POLICY_CONFIGURED === false &&
        DEPOSIT_RAIL_IMPLEMENTED === true);

    check("R20b server/payments is 36 entries (WithdrawalReviewService, " +
        "TronAddressValidator and registerPayoutValidators added), " +
        "with no rail-named file among them",
        (() => {

            const entries = fs.readdirSync(
                path.join(REPO_ROOT, "server/payments"));

            return entries.length === 36 &&
                entries.every((entry) => !/nowpayment|cryptomus|oxapay/i
                    .test(entry));

        })(),
        String(fs.readdirSync(
            path.join(REPO_ROOT, "server/payments")).length));

    check("R20c server/payments/signature.js is untouched - the " +
        "legacy verifier was not generalised",
        crypto.createHash("sha256")
            .update(read("server/payments/signature.js"))
            .digest("hex").toUpperCase() ===
            "3810DADD467B356B1C386AD5187A07A552835E4C1074D8916865E4CF" +
            "F77EE8D5");

    // ============================================================
    section("S. source guards, each with a negative control");
    // ============================================================

    check("S1 exactly ONE money-ingress route exists",
        (ROUTE_SOURCE.match(
            /router\.(get|post|put|patch|delete)\(/g) || []).length === 1);

    check("S1n and the detector BITES on a planted second route",
        ("router.post(\"/\", a);\nrouter.post(\"/ipn\", b);"
            .match(/router\.(get|post|put|patch|delete)\(/g) || [])
            .length !== 1);

    check("S2 exactly ONE raw-body capture serves it",
        (read("server/server.js").match(
            /app\.use\(RAW_BODY_PATH/g) || []).length === 1);

    check("S2n and the detector BITES on a planted second capture",
        ("app.use(RAW_BODY_PATH, rawBody());\n" +
            "app.use(RAW_BODY_PATH, rawBody());"
            .match(/app\.use\(RAW_BODY_PATH/g) || []).length !== 1);

    check("S3 NO other router references the reserved path",
        fs.readdirSync(path.join(REPO_ROOT, "server/routes"))
            .filter((name) => name.endsWith(".js") &&
                name !== "payments.routes.js")
            .every((name) =>
                !read(`server/routes/${name}`).includes(RAW_BODY_PATH)));

    check("S4 EVERY rail has its own explicit verifier named in the " +
        "ingress",
        /verifySignature\(raw, signature, secret\)/
            .test(executable(ROUTE_SOURCE)) &&
        /\.verify\(raw, req\.headers\)/.test(executable(ROUTE_SOURCE)));

    check("S4n and the detector BITES when a verifier is missing",
        !/verifySignature\(raw, signature, secret\)/
            .test("const ok = true; ingestPaymentEvent(envelope, {});"));

    check("S5 there is NO generic verifier mode and NO secret map",
        !/secretFor|providerSecret|secretsBy|SECRET_MAP|verifierFor|verifyWith/
            .test(executable(ROUTE_SOURCE)));

    check("S5n and the detector BITES on a planted secret map",
        /secretFor|providerSecret|secretsBy|SECRET_MAP/
            .test("const s = secretFor(envelope.provider);"));

    check("S6 BOTH rails converge on one ingestPaymentEvent call",
        (executable(ROUTE_SOURCE).match(/ingestPaymentEvent\(/g) || [])
            .length === 1);

    check("S6n and the detector BITES on a planted second credit path",
        ("ingestPaymentEvent(a, {});\ningestPaymentEvent(b, {});"
            .match(/ingestPaymentEvent\(/g) || []).length !== 1);

    check("S7 the wallet-mutation detector BITES on a planted " +
        "mutation - R11 is not vacuous",
        /UPDATE\s+wallets|available_balance\s*=|WalletService/i
            .test("await db.query(\"UPDATE wallets SET x = 1\");") &&
        /UPDATE\s+wallets|available_balance\s*=|WalletService/i
            .test("WalletService.credit(userId, 1);"));

    check("S8 the comment stripper is LOAD-BEARING - the sources DO " +
        "discuss wallets and credit while touching neither",
        /wallet|credit/i.test(ROUTE_SOURCE) &&
        !/UPDATE\s+wallets|WalletService/i
            .test(withoutStrings(ROUTE_SOURCE)),
        "a scan without stripping would fire on the route's own prose");

    // ============================================================
    section("R21. the legacy rail cannot claim the adapter's provider identity");
    // ============================================================
    //
    // CP618. ROUTE-LEVEL cross-rail isolation, and nothing more. These
    // checks establish that a request signed with the LEGACY secret
    // cannot record an event under the provider identity the
    // NOWPayments adapter owns, and that the adapter's own identity
    // stays authoritative. They say nothing about payment finality,
    // amounts or credit.
    //
    // The same real router and the same request() harness as every
    // section above - there is no replica of the route here. Database
    // claims run only on the disposable scratch database
    // (databaseAvailable) and are otherwise SKIPPED, never reported as
    // passing. Every identity is unique per run, so nothing here
    // depends on or disturbs an earlier section.

    {

        const reserved = PROVIDER_ID;

        const unique = () => `CP618-${crypto.randomUUID()}`;

        /** A legacy envelope naming the given provider and payment id. */
        const claim = (provider, externalId) =>
            ({ ...legacyEnvelope, provider, externalId });

        const rowsFor = (provider, externalId) => appPool.query(
            "SELECT id::text AS id, provider, external_id, reference, " +
            "status, finalised, signature_verified, attempt_count, " +
            "updated_at::text AS updated_at " +
            "FROM payment_events WHERE provider = $1 AND external_id = $2",
            [provider, externalId]);

        const rowsForId = (externalId) => appPool.query(
            "SELECT provider FROM payment_events WHERE external_id = $1",
            [externalId]);

        // The same read-only shape as R13's snapshot: every wallet's own
        // balance columns plus the ledger row count, BIGINT as text.
        const moneyState21 = async () => {

            const wallets = await appPool.query(
                "SELECT user_id::text AS user_id, " +
                "available_balance::text AS available_balance, " +
                "locked_balance::text AS locked_balance " +
                "FROM wallets ORDER BY user_id");

            const ledger = await appPool.query(
                "SELECT COUNT(*)::text AS n FROM wallet_transactions");

            return JSON.stringify({
                wallets: wallets.rows,
                ledger: ledger.rows[0]
            });

        };

        /**
         * Refused by the reserved-provider check and never handed to
         * ingestion. On the no-database path the rejecting stand-in
         * records every pool call a request makes, so none at all proves
         * ingestion was not reached; on the scratch-database path the
         * row checks below carry that proof instead.
         */
        const refusedBeforeIngestion = (result) =>
            result.status === 400 &&
            result.body?.error === "RESERVED_PROVIDER" &&
            (result.poolCalls === null || result.poolCalls.length === 0);

        /** Exactly {success:false, error} - nothing about any stored row. */
        const bareRefusal = (result) =>
            JSON.stringify(Object.keys(result.body ?? {}).sort()) ===
                '["error","success"]' &&
            result.body.success === false;

        const moneyBefore21 = databaseAvailable
            ? await moneyState21() : null;

        // ---- R21a: the exact claim ----
        {
            const id = unique();

            const result = await legacyRequest(claim(reserved, id));

            check("R21a a legacy-signed claim to the reserved provider is " +
                "refused 400 RESERVED_PROVIDER, never handed to ingestion",
                refusedBeforeIngestion(result),
                JSON.stringify({ status: result.status, body: result.body }));

            check("R21a and the refusal names no provider, no event id, " +
                "no duplicate flag and no status",
                bareRefusal(result), JSON.stringify(result.body));

            if (databaseAvailable) {
                check("R21a and no row was inserted for it",
                    (await rowsForId(id)).rows.length === 0);
            } else {
                skip("R21a no row was inserted for the refused claim",
                    "PostgreSQL unavailable - no row can be read");
            }
        }

        // ---- R21b: variants that normalise to the reserved identity ----
        {
            const variants = [
                ["lower case", "nowpayments"],
                ["mixed case", "NowPayments"],
                ["whitespace padded", "  NOWPAYMENTS  "],
                ["no-break-space padded", " NOWPAYMENTS "],
                ["U+017F (long s) variant", "NOWPAYMENTſ"]
            ];

            for (const [label, provider] of variants) {

                const id = unique();

                const result = await legacyRequest(claim(provider, id));

                check(`R21b ${label}: normalises to the reserved provider ` +
                    "and is refused 400 RESERVED_PROVIDER",
                    refusedBeforeIngestion(result),
                    JSON.stringify({
                        status: result.status, body: result.body
                    }));

                if (databaseAvailable) {
                    check(`R21b ${label}: no row was inserted under any ` +
                        "provider name",
                        (await rowsForId(id)).rows.length === 0);
                }

            }

            if (!databaseAvailable) {
                skip("R21b no row was inserted for any normalising variant",
                    "PostgreSQL unavailable - no row can be read");
            }
        }

        // ---- R21c: look-alikes stay distinct identifiers ----
        //
        // No confusable folding is defined anywhere in this system
        // (ProviderDomainEvidenceTest I8, CP261), and this check does not
        // invent one. These are therefore NOT refused as reserved: they
        // are different provider names, they are stored under their own
        // name, and they cannot occupy the reserved identity.
        {
            const lookalikes = [
                ["fullwidth",
                    "ＮＯＷＰＡＹＭＥ" +
                    "ＮＴＳ"],
                ["zero-width", "NOW​PAYMENTS"]
            ];

            for (const [label, provider] of lookalikes) {

                const id = unique();

                const result = await legacyRequest(claim(provider, id));

                check(`R21c ${label} look-alike is not refused as reserved ` +
                    "- it is a distinct identifier and reaches ingestion",
                    result.body?.error !== "RESERVED_PROVIDER" &&
                    reachedIngestion(result),
                    JSON.stringify({
                        status: result.status, body: result.body
                    }));

                if (databaseAvailable) {

                    const own =
                        await rowsFor(provider.trim().toUpperCase(), id);
                    const squatted = await rowsFor(reserved, id);

                    check(`R21c ${label} look-alike is stored under its own ` +
                        "name and does not occupy the reserved identity",
                        own.rows.length === 1 && squatted.rows.length === 0,
                        `own=${own.rows.length} reserved=${squatted.rows.length}`);

                    const authentic = await ipnRequest({
                        ...ipnPayload,
                        payment_id: id,
                        order_id: `deposit-ref-${id}`
                    });

                    check(`R21c ${label} look-alike: an authentic NOWPayments ` +
                        "IPN with the same payment id is a NEW event, not a " +
                        "duplicate",
                        authentic.status === 201 &&
                        authentic.body?.duplicate === false,
                        JSON.stringify({
                            status: authentic.status, body: authentic.body
                        }));

                } else {
                    skip(`R21c ${label} look-alike does not occupy the ` +
                        "reserved identity",
                        "PostgreSQL unavailable - no row can be read");
                }

            }
        }

        // ---- R21d: the squatting sequence ----
        {
            const id = unique();
            const order = `deposit-ref-${id}`;

            const refused = await legacyRequest(claim(reserved, id));

            check("R21d the squatting claim to the reserved provider with a " +
                "NOWPayments payment id is refused",
                refusedBeforeIngestion(refused),
                JSON.stringify({
                    status: refused.status, body: refused.body
                }));

            if (databaseAvailable) {

                const authentic = await ipnRequest({
                    ...ipnPayload,
                    payment_id: id,
                    order_id: order
                });

                const rows = await rowsFor(reserved, id);

                check("R21d the authentic NOWPayments IPN that follows is " +
                    "accepted as a NEW event, not a duplicate",
                    authentic.status === 201 &&
                    authentic.body?.duplicate === false,
                    JSON.stringify({
                        status: authentic.status, body: authentic.body
                    }));

                check("R21d exactly one reserved-provider row exists, " +
                    "correlated to the authentic order reference and " +
                    "recorded as signature-verified",
                    rows.rows.length === 1 &&
                    rows.rows[0].reference === order &&
                    rows.rows[0].signature_verified === true,
                    JSON.stringify(rows.rows));

            } else {
                skip("R21d the authentic IPN after a refused squat is a NEW " +
                    "event with exactly one correctly correlated row",
                    "PostgreSQL unavailable - no row can be read");
            }
        }

        // ---- R21e: the adapter's identity is authoritative ----
        {
            const id = unique();
            const order = `deposit-ref-${id}`;

            const result = await ipnRequest({
                ...ipnPayload,
                payment_id: id,
                order_id: order,
                provider: "LEGACYRAIL"
            });

            check("R21e a NOWPayments-signed body naming another provider " +
                "is still an authentic NOWPayments IPN and is not refused",
                result.body?.error !== "RESERVED_PROVIDER" &&
                reachedIngestion(result),
                JSON.stringify({ status: result.status, body: result.body }));

            if (databaseAvailable) {

                const all = await rowsForId(id);

                check("R21e the stored provider is the adapter's own, " +
                    "whatever the signed body claimed",
                    all.rows.length === 1 && all.rows[0].provider === reserved,
                    JSON.stringify(all.rows));

            } else {
                skip("R21e the stored provider is the adapter's own",
                    "PostgreSQL unavailable - no row can be read");
            }
        }

        // ---- R21f: a claim against an existing authentic identity ----
        if (databaseAvailable) {

            const id = unique();

            const first = await ipnRequest({
                ...ipnPayload,
                payment_id: id,
                order_id: `deposit-ref-${id}`
            });

            const before = await rowsFor(reserved, id);

            const refused = await legacyRequest(claim(reserved, id));

            const after = await rowsFor(reserved, id);

            check("R21f the authentic identity exists before the legacy claim",
                first.status === 201 && before.rows.length === 1,
                JSON.stringify({ status: first.status }));

            check("R21f a legacy claim against it is refused 400 " +
                "RESERVED_PROVIDER, never handed to ingestion",
                refusedBeforeIngestion(refused),
                JSON.stringify({
                    status: refused.status, body: refused.body
                }));

            check("R21f and the refusal leaks no event id, no duplicate " +
                "flag and no stored status",
                bareRefusal(refused) &&
                !JSON.stringify(refused.body).includes(
                    String(first.body?.eventId)),
                JSON.stringify(refused.body));

            check("R21f and the existing authentic row is unchanged",
                JSON.stringify(before.rows) === JSON.stringify(after.rows),
                JSON.stringify({ before: before.rows, after: after.rows }));

        } else {
            skip("R21f a legacy claim against an existing authentic " +
                "identity is refused without leaking it",
                "PostgreSQL unavailable - no row can be read");
        }

        // ---- R21g: other provider names are unaffected ----
        {
            for (const provider of ["LEGACYRAIL", "TESTRAIL",
                "UNKNOWN_RAIL_9", "NOT_A_CONFIGURED_RAIL"]) {

                const id = unique();

                const result = await legacyRequest(claim(provider, id));

                check(`R21g the non-reserved provider ${provider} is still ` +
                    "accepted by the legacy rail",
                    result.body?.error !== "RESERVED_PROVIDER" &&
                    reachedIngestion(result),
                    JSON.stringify({
                        status: result.status, body: result.body
                    }));

                if (databaseAvailable) {
                    check(`R21g ${provider} is recorded under its own name`,
                        result.status === 201 &&
                        (await rowsFor(provider, id)).rows.length === 1,
                        JSON.stringify({ status: result.status }));
                }

            }

            if (!databaseAvailable) {
                skip("R21g non-reserved providers are recorded under " +
                    "their own name",
                    "PostgreSQL unavailable - no row can be read");
            }
        }

        // ---- R21h: authentication comes before the reserved check ----
        {
            const id = unique();
            const body = JSON.stringify(claim(reserved, id));

            const wrong = await request(body, {
                [SIGNATURE_HEADER]: legacySign(
                    Buffer.from(body, "utf8"), "cp618-not-the-secret")
            });

            const missing = await request(body, {});

            check("R21h a reserved claim with a WRONG signature is 401 " +
                "INVALID_SIGNATURE, not the reserved refusal",
                wrong.status === 401 &&
                wrong.body?.error === "INVALID_SIGNATURE",
                JSON.stringify({ status: wrong.status, body: wrong.body }));

            check("R21h a reserved claim with NO signature is 401 " +
                "SIGNATURE_REQUIRED, not the reserved refusal",
                missing.status === 401 &&
                missing.body?.error === "SIGNATURE_REQUIRED",
                JSON.stringify({
                    status: missing.status, body: missing.body
                }));

            if (databaseAvailable) {
                check("R21h and neither request left a row",
                    (await rowsForId(id)).rows.length === 0);
            } else {
                skip("R21h neither unauthenticated request left a row",
                    "PostgreSQL unavailable - no row can be read");
            }
        }

        // ---- R21i: no wallet or ledger movement ----
        if (databaseAvailable) {

            const moneyAfter21 = await moneyState21();

            check("R21i none of the R21 requests changed any wallet " +
                "balance or wrote a wallet_transactions row",
                moneyAfter21 === moneyBefore21,
                `before=${moneyBefore21} after=${moneyAfter21}`);

        } else {
            skip("R21i wallets and the ledger are unchanged across R21",
                "PostgreSQL unavailable - balances cannot be read");
        }

        // ---- R21j: the order of the checks, in the real route source ----
        {
            const routeExecutable =
                executable(read("server/routes/payments.routes.js"));

            const orderHolds = (source) => {

                const authenticated = source.indexOf("if (!authentic)");
                const parsed = source.indexOf("JSON.parse(raw");
                const reservedCheck = source.indexOf('"RESERVED_PROVIDER"');
                const ingested = source.indexOf("ingestPaymentEvent(envelope");

                return authenticated >= 0 &&
                    authenticated < parsed &&
                    parsed < reservedCheck &&
                    reservedCheck < ingested;

            };

            check("R21j in the route source, authentication comes before " +
                "the body is parsed, the reserved check comes after the " +
                "parse, and ingestion comes after the reserved check",
                orderHolds(routeExecutable));

            check("R21jn and the order detector BITES on a planted reserved " +
                "check that runs after ingestion",
                !orderHolds("if (!authentic) {}\nJSON.parse(raw)\n" +
                    'ingestPaymentEvent(envelope, {})\n"RESERVED_PROVIDER"'));

            check("R21jn2 and on a planted reserved check that runs before " +
                "authentication",
                !orderHolds('"RESERVED_PROVIDER"\nif (!authentic) {}\n' +
                    "JSON.parse(raw)\ningestPaymentEvent(envelope, {})"));

            check("R21k the reserved list is built from the imported " +
                "PROVIDER_ID, with no hard-coded provider literal in the " +
                "route's executable source",
                /LEGACY_RESERVED_PROVIDERS\s*=\s*Object\.freeze\(\[PROVIDER_ID\]\)/
                    .test(routeExecutable) &&
                !/["'`]NOWPAYMENTS["'`]/i.test(routeExecutable));
        }

    }

    // ============================================================

} finally {

    // ---- CP399: cleanup touches ONLY the scratch database ----
    //
    // dropScratchDatabase() calls assertNotProduction() itself, so a
    // bug here cannot drop anything else even if `scratch` were
    // somehow wrong. CP534V: cleanupScratchDatabase reports "dropped"
    // only for a verified drop, and never throws over a test error.
    //
    // CP534X.19: every step runs whatever the earlier ones did, and a
    // failure is reported rather than swallowed. Any server a failure
    // left open goes first - its handlers ingest through the
    // application pool - then that pool through end(), and only then
    // the drop. A pool never built is null and endPool skips it;
    // nothing here imports config/database.js.
    let scratchCleanup = { dropped: false };
    let serversOpenAtPoolEnd = null;
    let appPoolEndedBeforeDrop = null;

    const teardown = await runTeardownSteps([
        {
            name: "close any HTTP server still open",
            run: async () => {
                for (const server of [...openServers]) {
                    await closeServer(server);
                    openServers.delete(server);
                }
            }
        },
        {
            name: "end the application pool",
            run: () => {
                serversOpenAtPoolEnd = openServers.size;
                return endPool(appPool);
            }
        },
        {
            name: "drop the scratch database",
            run: async () => {
                appPoolEndedBeforeDrop = appPool === null || appPool.ended === true;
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

    check("T2 no HTTP server was still open when the application pool " +
        "was ended", serversOpenAtPoolEnd === 0,
        `open=${serversOpenAtPoolEnd}`);

    check("T3 the application pool was closed BEFORE the drop began",
        appPoolEndedBeforeDrop === true,
        `ended=${appPool && appPool.ended}`);

    check("T4 every teardown step completed",
        teardown.every((step) => step.ok),
        teardown.filter((step) => !step.ok)
            .map((step) => step.name).join(", "));

}

if (savedLegacy === undefined) {
    delete process.env.PAYMENT_WEBHOOK_SECRET;
} else {
    process.env.PAYMENT_WEBHOOK_SECRET = savedLegacy;
}

if (savedIpn === undefined) {
    delete process.env.NOWPAYMENTS_IPN_SECRET;
} else {
    process.env.NOWPAYMENTS_IPN_SECRET = savedIpn;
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
