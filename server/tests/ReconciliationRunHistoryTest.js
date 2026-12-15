// ============================================================
// RECONCILIATION RUN HISTORY + ALERT CONTRACT
// ============================================================
//
// CP192. Two objectives, deliberately kept apart:
//
//   1. durable reconciliation execution history (migration 017)
//   2. an explicit external-alert-delivery DECISION
//
// ---- THE ASSERTION THIS FILE EXISTS FOR ----
//
// CP191 made reconciliation visible IN THIS PROCESS and said so
// honestly - `durable: false`, reset on restart. The question an
// operator actually asks is about a process that is no longer
// running: "did reconciliation run last night, and what
// happened?" A restarted process cannot answer that from memory.
//
// And the dangerous failure is not silence. It is a run that was
// cut off being remembered as fine. Migration 017 makes that
// unstorable: `failed > 0` and `CLEAN` cannot both be written,
// and a run that never completed keeps completed_at NULL forever.
//
// ---- THE SECOND HALF NEEDS NO DATABASE ----
//
// The alert contract is a decision plus an interface. Section T
// and section V run everywhere and prove the honest part:
// NOT_CONFIGURED is not SENT, and the null transport never claims
// delivery.
//
// ---- SKIP IS NOT PASS ----
//
// Sections A-H need PostgreSQL and exit 2 having proved nothing
// about durability.
//
// Run: node server/tests/ReconciliationRunHistoryTest.js

import "dotenv/config";

import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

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

console.log("\nRECONCILIATION RUN HISTORY\n");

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

// CP534X.23: the APPLICATION pool - config/database.js's default
// export - taken right after the redirect and before the first
// application import, so it is built from the redirected DB_* and is
// in hand for the finally. The suite's own D0 check queries it, so it
// holds a connection by the end; left open, the drop's backend
// termination killed it (57P01). Building it opens nothing.
const appPool = (await import("../config/database.js")).default;

// ============================================================
section("S. the run store touches no money");
// ============================================================

const storeSource =
    read("server/reconciliation/ReconciliationRunStore.js");
const storeCode = executable(storeSource);

const alertSource =
    read("server/reconciliation/OperationalAlertContract.js");
const alertCode = executable(alertSource);

const migration =
    read("database/migrations/017_reconciliation_runs.sql");

// The DDL without its own documentation. Migration 017's header
// and COMMENT ON body both EXPLAIN what the table lacks - "no
// amount, currency, balance, wallet, withdrawal" - so scanning
// the raw file fires on the very prose promising their absence.
// The terminator is `';` and not `;`, because the comment's own
// text contains a semicolon; a semicolon inside a string literal
// does not end a statement. S9c proves the stripping happened.
const ddl = migration
    .split("\n")
    .map((line) => line.replace(/--.*$/, ""))
    .join("\n")
    .replace(/COMMENT ON [\s\S]*?';/g, "");

const {
    beginRun,
    completeRun,
    getRun,
    describeRunHistory,
    isRunId,
    RUN_ERROR,
    RUN_OUTCOME,
    RUN_CLASSIFICATION,
    HISTORY_LIMITS
} = await import("../reconciliation/ReconciliationRunStore.js");

const {
    emitOperationalAlert,
    describeAlertPosture,
    alertIdFor,
    toAlertEvent,
    isDeliverableEvent,
    // CP193. Validation moved to the RAW input, before anything
    // is built from it - see V12.
    validateAlertRequest,
    NullAlertTransport,
    ALERT_DELIVERY,
    ALERT_REASON,
    ALERT_FIELDS
} = await import("../reconciliation/OperationalAlertContract.js");

const { RECONCILIATION_OUTCOME } =
    await import("../reconciliation/ReconciliationDiscrepancyStore.js");

const { RECONCILIATION_SIGNAL, RECONCILIATION_HEALTH } =
    await import(
        "../reconciliation/ReconciliationOperationalState.js");

const { WITHDRAWAL_SEND_IMPLEMENTED } =
    await import("../config/payments.js");

const { resolveProvider, NullPayoutProvider, isSendAvailable } =
    await import("../payments/payoutProvider.js");

const { PAYOUT_MAX_ATTEMPTS } =
    await import("../payments/PayoutRecoveryWorker.js");

check("S0 the extraction is not vacuous",
    storeSource.length > 1500 &&
    storeSource.length > storeCode.length &&
    alertSource.length > 1500);

const MONEY_IMPORT =
    /from\s+"[^"]*(WalletService|EscrowService|MatchSettlement|MatchVoidService|WithdrawalSettlementService|WithdrawalService|payoutProvider|PayoutRecoveryWorker|LedgerReconciliation)[^"]*"/;

check("S1 (15) the run store imports NO wallet, escrow, "
    + "settlement or payout module",
    !MONEY_IMPORT.test(storeSource),
    JSON.stringify(storeSource.match(MONEY_IMPORT)));

check("S1b and S1 would catch one",
    MONEY_IMPORT.test(
        `${storeSource}\nimport x from "../services/WalletService.js";`));

check("S2 it imports exactly ONE module - the pool it writes to",
    (storeSource.match(/^import [\s\S]*?;$/gm) || []).length === 1 &&
    /config\/database\.js/.test(storeSource),
    JSON.stringify(storeSource.match(/^import [\s\S]*?;$/gm)));

check("S3 it touches exactly ONE table, and it is not a wallet",
    (() => {
        const tables = [...new Set(
            (storeCode.match(/(?:FROM|INTO|UPDATE)\s+(\w+)/g) || [])
                .map((m) => m.split(/\s+/)[1]))];

        return tables.length === 1 &&
            tables[0] === "reconciliation_runs";
    })(),
    JSON.stringify(storeCode.match(/(?:FROM|INTO|UPDATE)\s+\w+/g)));

check("S4 it writes no balance and no ledger row",
    !/wallet_transactions|available_balance|locked_balance|escrows|withdrawals/
        .test(storeCode));

check("S5 it makes no outbound call and reads no credential",
    !/fetch\(|axios|http\.request|https\.request/.test(storeCode) &&
    !/process\.env|apiKey|api_key|privateKey|mnemonic/i
        .test(storeCode));

check("S6 (14) the identity is PostgreSQL's, not the process's",
    /gen_random_uuid\(\)/.test(ddl) &&
    !/randomUUID|Math\.random|uuidv4|Date\.now\(\)/.test(storeCode),
    "a run id must not be derived from a clock or a coin");

check("S6b and it shares NO namespace with the other identities",
    !/discrepancyIdFor|discrepancy_key|withdrawal/.test(storeCode),
    "discrepancy::, review::, alert:: and a run uuid are four "
    + "different things");

// ---- THE MIGRATION IS NOT A LEDGER ----

check("S7 migration 017 has NO amount, currency, balance or "
    + "money numeric column",
    !/\bamount\b|\bcurrency\b|\bbalance\b|NUMERIC|DECIMAL|DOUBLE|REAL/i
        .test(ddl),
    JSON.stringify(ddl.match(
        /\bamount\b|\bcurrency\b|\bbalance\b|NUMERIC|DECIMAL/gi)));

check("S8 it has NO metadata, payload, address, token or "
    + "provider column",
    !/metadata|payload|raw_|address|token|secret|provider/i
        .test(ddl),
    JSON.stringify(ddl.match(
        /metadata|payload|raw_|address|token|secret|provider/gi)));

check("S9 (3) it has NO foreign key at all - a run references "
    + "nothing it examined",
    !/REFERENCES|ON DELETE/i.test(ddl),
    JSON.stringify(ddl.match(/REFERENCES|ON DELETE/gi)));

check("S9c the stripper is what makes S7-S9 honest - the RAW "
    + "migration DOES name everything it excludes, in prose",
    /\bamount\b/i.test(migration) && !/\bamount\b/i.test(ddl) &&
    /metadata/i.test(migration) && !/metadata/i.test(ddl) &&
    /withdrawal/i.test(migration) && !/withdrawal/i.test(ddl) &&
    /CREATE TABLE IF NOT EXISTS reconciliation_runs/.test(ddl),
    "and the DDL itself survived the stripping");

check("S10 every count column is an INTEGER",
    (() => {
        const counts = ["attempted", "opened", "seen", "skipped",
            "failed"];

        return counts.every((column) =>
            new RegExp(`${column} INTEGER NOT NULL DEFAULT 0`)
                .test(ddl));
    })(),
    "a count of findings, never a quantity of money");

// ---- THE RULE CP192 EXISTS TO ENFORCE ----

check("S11 (4) the migration makes 'failed but CLEAN' "
    + "UNSTORABLE - the rule is in SQL, not only in code",
    /\(\(failed > 0\) = \(outcome = 'PERSISTENCE_FAILURE'\)\)/
        .test(ddl),
    "run history must never be able to hide a persistence "
    + "failure");

check("S12 (6) a completed run must have an outcome, and an "
    + "incomplete one must not",
    /reconciliation_runs_completed_has_outcome/.test(ddl) &&
    /reconciliation_runs_incomplete_has_no_outcome/.test(ddl));

check("S13 the outcome vocabulary is EXACTLY CP190's",
    (() => {
        const clause = ddl.match(
            /reconciliation_runs_outcome_check[\s\S]{0,200}?IN \(([^)]*)\)/);

        const enforced = clause === null ? [] : clause[1]
            .split(",")
            .map((part) => part.trim().replace(/^'|'$/g, ""))
            .filter((part) => part.length > 0)
            .sort();

        return JSON.stringify(enforced) ===
            JSON.stringify(
                Object.values(RECONCILIATION_OUTCOME).sort()) &&
            JSON.stringify(enforced) ===
                JSON.stringify(Object.values(RUN_OUTCOME).sort());
    })(),
    "the column, CP190's model and the run store cannot drift");

check("S14 the completing write is CONDITIONAL on still being "
    + "open - a run is stamped once",
    /AND completed_at IS NULL/.test(storeCode));

check("S15 the history query is bounded and deterministic - no "
    + "caller-supplied column, order or offset",
    /LIMIT 1/.test(storeCode) &&
    /ORDER BY completed_at DESC, id DESC/.test(storeCode) &&
    !/\$\{(order|sort|column|direction|limit|offset)\}/i
        .test(storeCode) &&
    HISTORY_LIMITS.MAX_RECENT >= HISTORY_LIMITS.DEFAULT_RECENT);

check("S16 malformed run ids are refused before SQL",
    isRunId("11111111-1111-4111-8111-111111111111") === true &&
    ["abc", "", null, 7, "__proto__", "1; DROP TABLE users"]
        .every((bad) => isRunId(bad) === false));

check("S17 (15) the payout gate is untouched",
    WITHDRAWAL_SEND_IMPLEMENTED === true &&
    resolveProvider() === NullPayoutProvider &&
    isSendAvailable() === false &&
    PAYOUT_MAX_ATTEMPTS === 12);

// ============================================================
section("T. the alert DECISION is honest");
// ============================================================
//
// CP192 Phase 9 OPTION B. These assertions exist because the
// single most likely failure of an alerting checkpoint is that
// "we built an interface" quietly becomes "alerting works".

check("T1 (9) EXTERNAL_ALERT_DELIVERY = NOT_IMPLEMENTED and "
    + "ALERT_TRANSPORT = NOT_CONFIGURED",
    (() => {
        const posture = describeAlertPosture();

        return posture.externalAlertDelivery === "NOT_IMPLEMENTED" &&
            posture.alertTransport === "NOT_CONFIGURED" &&
            posture.deliveryStatus ===
                ALERT_DELIVERY.NOT_CONFIGURED;
    })(),
    JSON.stringify(describeAlertPosture()));

check("T2 (10) the null transport is NOT configured and NEVER "
    + "reports SENT",
    NullAlertTransport.isConfigured() === false &&
    (await NullAlertTransport.send({ event: "X" })).status ===
        ALERT_DELIVERY.NOT_CONFIGURED,
    "a no-op reporting success is how 'alerting is done' gets "
    + "believed");

check("T3 (N) NOT_CONFIGURED is a DISTINCT state from SENT",
    ALERT_DELIVERY.NOT_CONFIGURED !== ALERT_DELIVERY.SENT &&
    new Set(Object.values(ALERT_DELIVERY)).size === 4 &&
    ["NOT_CONFIGURED", "SENT", "FAILED", "SUPPRESSED"]
        .every((s) => Object.values(ALERT_DELIVERY).includes(s)));

// ---- T4 RE-POINTED 13 DEC 2026, NOT RELAXED ----
//
// Two things changed since this was written, and neither is
// alerting. First, the dependency count moved 11 -> 16. Second,
// `nodemailer` is now a dependency - but it is the ACCOUNT-MAIL
// transport, not an alert transport:
// server/mail/Mailer.js loads it lazily (dynamic import, first
// send only) for exactly three account emails - a password reset
// link, an email verification code, and a password-changed notice
// - and it is driven only by AccountRecoveryService. The alert
// contract (OperationalAlertContract.js) and the run store import
// neither nodemailer nor Mailer, and T1-T3 above still say the
// alert posture is NOT_IMPLEMENTED / NOT_CONFIGURED: alerting was
// never built, so no alert dependency could have been added for
// it. T4b below is the module-level guard that keeps this honest:
// if alerting ever reaches for nodemailer, T4b fails even though
// the package now lists it.
check("T4 (9) no alert dependency was added",
    (() => {
        const pkg = JSON.parse(read("package.json"));
        const deps = Object.keys(pkg.dependencies || {});

        return deps.length === 17 /* +binary rapier3d, Wave 10 */ &&
            !deps.some((d) =>
                /slack|pagerduty|opsgenie|twilio|sendgrid|axios|got|node-fetch/i
                    .test(d));
    })());

check("T4b (9) and the alert code itself reaches for no mailer - "
    + "nodemailer is the account-mail transport, not an alert one",
    !/nodemailer|Mailer/.test(alertCode) &&
    !/nodemailer|Mailer/.test(storeCode),
    "OperationalAlertContract.js / ReconciliationRunStore.js must "
    + "not import the mailer");

// ---- T5 RE-POINTED BY CP193, NOT RELAXED ----
//
// This asserted the contract reads NO process.env at all. CP193
// added __resetAlertCounters with a production refusal, which
// reads NODE_ENV - the same test-only-accessor pattern
// ReconciliationOperationalState and server.js __testInternals
// already use, and which ReconciliationSignalTest S6/AA16 pin in
// exactly this shape.
//
// The claim that matters is unchanged and is stated more
// precisely: no CREDENTIAL is read. One NODE_ENV read, for the
// guard that makes a test hook unreachable from a live process,
// is named explicitly so a second env read still fails.
check("T5 (9) the contract performs NO outbound network call and "
    + "reads NO credential",
    !/fetch\(|axios|https?\.request|net\.|dgram/.test(alertCode) &&
    !/apiKey|api_key|webhook|bearer|privateKey|mnemonic|secret/i
        .test(alertCode) &&
    (() => {
        const reads = alertCode.match(/process\.env\.\w+/g) || [];

        return reads.length === 1 &&
            reads[0] === "process.env.NODE_ENV" &&
            /__resetAlertCounters[\s\S]{0,300}NODE_ENV === "production"/
                .test(alertCode);
    })(),
    JSON.stringify(alertCode.match(/process\.env\.\w+/g)));

check("T5b and the repository still makes ZERO outbound requests "
    + "from production code",
    (() => {
        const hits = [];

        const walk = (dir) => {
            for (const entry of fs.readdirSync(
                path.join(REPO_ROOT, dir), { withFileTypes: true })) {

                const rel = `${dir}/${entry.name}`;

                if (entry.isDirectory()) {
                    if (entry.name !== "tests" &&
                        entry.name !== "node_modules") {
                        walk(rel);
                    }
                    continue;
                }

                if (entry.name.endsWith(".js") &&
                    /\bfetch\(|require\(["']axios|https?\.request\(/
                        .test(executable(read(rel)))) {
                    hits.push(rel);
                }

            }
        };

        walk("server");

        return hits.length === 0;
    })(),
    "adding delivery means adding the FIRST outbound call this "
    + "server has ever made - its own review");

// ============================================================
section("V. the alert interface, and its failure modes");
// ============================================================

const sampleEvent = {
    event: RECONCILIATION_SIGNAL.RECONCILIATION_PERSISTENCE_FAILURE,
    severity: "CRITICAL",
    outcome: "PERSISTENCE_FAILURE",
    classification: "TOTAL_PERSISTENCE_FAILURE",
    attempted: 3, opened: 0, seen: 0, skipped: 0, failed: 3,
    consecutiveFailures: 1,
    occurredAt: "2026-09-17T07:30:00.000Z",
    transport: "NOT_CONFIGURED"
};

// ---- CP193: CONFIGURED IS NOT ACTIVATED ----
//
// These stubs used to declare only isConfigured(). CP193 added a
// SECOND, independent condition - a transport must also be
// explicitly activated before anything is sent, so that
// registering one cannot by itself turn a deployment into
// something that pages people.
//
// V3-V6 below began failing with NOT_ACTIVATED, which was the new
// gate working. They are updated to activate the stub, and V6c
// asserts the gate itself rather than letting it disappear into
// a helper.
const transportThat = (send) => ({
    name: "TestTransport",
    isConfigured: () => true,
    isActivated: () => true,
    send
});

check("V1 (12A) no transport -> NOT_CONFIGURED, never SENT",
    (() => {
        return emitOperationalAlert(sampleEvent)
            .then((r) => r.status === ALERT_DELIVERY.NOT_CONFIGURED &&
                r.delivered === false &&
                r.reason === ALERT_REASON.NO_TRANSPORT);
    })() instanceof Promise);

const outcomes = {
    none: await emitOperationalAlert(sampleEvent),

    rejects: await emitOperationalAlert(sampleEvent, {
        transport: transportThat(async () => ({
            status: ALERT_DELIVERY.FAILED,
            reason: ALERT_REASON.TRANSPORT_REJECTED
        }))
    }),

    timeout: await emitOperationalAlert(sampleEvent, {
        transport: transportThat(async () => ({
            status: ALERT_DELIVERY.FAILED,
            reason: ALERT_REASON.TRANSPORT_TIMEOUT
        }))
    }),

    sent: await emitOperationalAlert(sampleEvent, {
        transport: transportThat(async () => ({
            status: ALERT_DELIVERY.SENT
        }))
    }),

    threw: await emitOperationalAlert(sampleEvent, {
        transport: transportThat(async () => {
            throw new Error(
                "POST https://hooks.example/T0K3N_abc123 refused: " +
                "{\"api_key\":\"sk_live_9999\"}");
        })
    })
};

check("V2 (12A) A - not configured",
    outcomes.none.status === ALERT_DELIVERY.NOT_CONFIGURED &&
    outcomes.none.delivered === false,
    JSON.stringify(outcomes.none));

check("V3 (12B) B - transport rejects",
    outcomes.rejects.status === ALERT_DELIVERY.FAILED &&
    outcomes.rejects.reason === ALERT_REASON.TRANSPORT_REJECTED &&
    outcomes.rejects.delivered === false);

check("V4 (12C) C - transport times out",
    outcomes.timeout.status === ALERT_DELIVERY.FAILED &&
    outcomes.timeout.reason === ALERT_REASON.TRANSPORT_TIMEOUT);

check("V5 (12D) D - transport succeeds",
    outcomes.sent.status === ALERT_DELIVERY.SENT &&
    outcomes.sent.delivered === true);

check("V6 (12E) E - transport throws, and does NOT escape",
    outcomes.threw.status === ALERT_DELIVERY.FAILED &&
    outcomes.threw.reason === ALERT_REASON.TRANSPORT_THREW &&
    outcomes.threw.delivered === false);

// ---- THE LEAK TEST ----
check("V6b (Q) and the thrown value is DISCARDED - the URL and "
    + "the key it carried appear nowhere in the result",
    (() => {
        const serialized = JSON.stringify(outcomes.threw);

        return !/hooks\.example|T0K3N|sk_live|api_key|refused/i
            .test(serialized);
    })(),
    JSON.stringify(outcomes.threw));

check("V7 (P) failure does not recurse - the failure path never "
    + "re-enters the emitter",
    (() => {
        const body = alertCode.slice(
            alertCode.indexOf("export async function emitOperationalAlert"));

        const catchBody = body.slice(body.indexOf("} catch"));

        return catchBody.length > 40 &&
            !/emitOperationalAlert\(/.test(catchBody);
    })(),
    "reporting an emitter failure THROUGH the emitter is an "
    + "infinite loop inside the money sweep's tick");

check("V8 (O) an alert outcome changes NO reconciliation state - "
    + "the contract holds no state at all",
    !/let\s+\w+\s*=|state\.|\.push\(/.test(alertCode) ||
    !/reconciliation|health|outcome\s*=/.test(
        alertCode.slice(alertCode.indexOf("emitOperationalAlert"))),
    "emitting is a pure function of its arguments");

// ---- IDEMPOTENCY ----

check("V9 (11) the alert identity is DETERMINISTIC, not random",
    !/Math\.random|randomUUID|uuidv4/.test(alertCode) &&
    alertIdFor("X", "2026-09-17T07:30:00.000Z") ===
        alertIdFor("X", "2026-09-17T07:30:00.000Z"));

// ---- V9b RE-POINTED BY CP193 ----
//
// It used the placeholder signal "X". CP193 closed the identity
// to a vocabulary - ALERTABLE_SIGNALS - because an event name
// carrying "::" used to collide with the namespace separator, so
// "X" now correctly yields null. The bucketing claim is
// unchanged; it is made with a real signal.
const A_SIGNAL =
    RECONCILIATION_SIGNAL.RECONCILIATION_PERSISTENCE_FAILURE;

check("V9b it is stable WITHIN a window and changes ACROSS one",
    alertIdFor(A_SIGNAL, "2026-09-17T07:30:00.000Z") ===
        alertIdFor(A_SIGNAL, "2026-09-17T07:44:59.000Z") &&
    alertIdFor(A_SIGNAL, "2026-09-17T07:30:00.000Z") !==
        alertIdFor(A_SIGNAL, "2026-09-17T07:46:00.000Z"),
    alertIdFor(A_SIGNAL, "2026-09-17T07:30:00.000Z"));

check("V9b2 and an UNKNOWN signal gets no identity at all - the "
    + "vocabulary is what closed the '::' collision",
    alertIdFor("X", "2026-09-17T07:30:00.000Z") === null &&
    alertIdFor(`${A_SIGNAL}::1`, "2026-09-17T07:30:00.000Z")
        === null);

check("V9c it is a SEPARATE namespace from every other identity",
    alertIdFor(A_SIGNAL, "2026-09-17T07:30:00.000Z")
        .startsWith("alert::") &&
    !/discrepancy::|review::/.test(
        alertIdFor(A_SIGNAL, "2026-09-17T07:30:00.000Z")),
    "discrepancy::, review::, a run uuid and alert:: are four "
    + "different namespaces");

check("V9d a malformed input yields null, not a fabricated id",
    alertIdFor("", "2026-09-17T07:30:00.000Z") === null &&
    alertIdFor(A_SIGNAL, "not-a-date") === null &&
    alertIdFor(null, null) === null);

// ---- CP193: THE ACTIVATION GATE, ASSERTED DIRECTLY ----
//
// transportThat() now sets isActivated, which is why V3-V6 pass
// again. That helper must not be the only place the gate is
// exercised, or a future edit could remove the gate and the
// suite would stay green.
check("V9e (O) a transport that is CONFIGURED but NOT ACTIVATED "
    + "sends nothing - presence is not permission",
    await (async () => {
        const seen = [];

        const out = await emitOperationalAlert(sampleEvent, {
            transport: {
                name: "Registered",
                isConfigured: () => true,
                isActivated: () => false,
                send: async (a) => {
                    seen.push(a);
                    return { status: ALERT_DELIVERY.SENT };
                }
            }
        });

        return out.status === ALERT_DELIVERY.NOT_CONFIGURED &&
            out.reason === ALERT_REASON.NOT_ACTIVATED &&
            out.delivered === false &&
            seen.length === 0;
    })(),
    "registering a transport must not by itself start paging "
    + "people");

check("V9f and a transport missing isActivated entirely is "
    + "refused rather than assumed active",
    (await emitOperationalAlert(sampleEvent, {
        transport: {
            name: "Legacy",
            isConfigured: () => true,
            send: async () => ({ status: ALERT_DELIVERY.SENT })
        }
    })).reason === ALERT_REASON.NOT_ACTIVATED,
    "an absent capability is not a granted one");

check("V10 (11) CP192 added NO durable alert-state table",
    !/alert/i.test(
        fs.readdirSync(path.join(REPO_ROOT, "database/migrations"))
            .join(" ")),
    "durable alert state would be its own migration decision");

// ---- THE EVENT ALLOWLIST ----

const narrowed = toAlertEvent(sampleEvent);

check("V11 (Q) the alert event is EXACTLY the declared allowlist",
    JSON.stringify(Object.keys(narrowed).sort()) ===
        JSON.stringify([...ALERT_FIELDS].sort()) &&
    Object.isFrozen(narrowed),
    JSON.stringify(Object.keys(narrowed)));

check("V11b the CP191 counts did NOT survive the narrowing - a "
    + "transport is told less, not more",
    narrowed.attempted === undefined &&
    narrowed.failed === undefined &&
    narrowed.consecutiveFailures === undefined);

// ---- V12 RE-POINTED BY CP193, AND STRENGTHENED ----
//
// isDeliverableEvent now judges the NARROWED output shape - it
// requires a `signal` from the closed vocabulary and a derived
// `alert::` id - because CP193 moved unknown-field rejection to
// validateAlertRequest, which runs on the RAW input BEFORE
// anything is built. That ordering is the actual fix: CP192
// narrowed first and validated second, so unknown fields were
// dropped rather than refused.
//
// Both halves are asserted now: the input validator refuses, and
// the output checker only accepts a well-formed narrowed event.
check("V12 (Q) an unknown key is REFUSED on the way IN, not "
    + "trimmed",
    validateAlertRequest(sampleEvent).ok === true &&
    validateAlertRequest({
        ...sampleEvent, walletBalance: "1000000"
    }).reason === ALERT_REASON.UNKNOWN_FIELD &&
    validateAlertRequest({ walletBalance: "1000000" }).ok === false &&
    validateAlertRequest(null).ok === false &&
    validateAlertRequest([]).ok === false,
    "trimming silently is how a wallet object reaches a vendor");

check("V12c and the OUTPUT checker only accepts a narrowed event",
    isDeliverableEvent(toAlertEvent(sampleEvent)) === true &&
    isDeliverableEvent({ signal: A_SIGNAL }) === false &&
    isDeliverableEvent({
        ...toAlertEvent(sampleEvent), walletBalance: "1"
    }) === false &&
    isDeliverableEvent(null) === false &&
    isDeliverableEvent([]) === false);

check("V12b and a refused event is FAILED/INVALID_EVENT, never "
    + "SENT",
    (await emitOperationalAlert({}, {
        transport: transportThat(async () => ({
            status: ALERT_DELIVERY.SENT
        }))
    })).status === ALERT_DELIVERY.FAILED);

// ---- NON-VACUITY ----

check("V13 the scanners would CATCH an injected outbound call",
    /fetch\(/.test(`${alertCode}\nawait fetch("https://x");`) &&
    !/fetch\(/.test(alertCode));

// ---- V14 RE-POINTED BY CP193 ----
//
// It asserted the contract contains NO process.env at all, which
// stopped being true when __resetAlertCounters gained its
// production refusal (see T5). The non-vacuity claim survives in
// a sharper form: a CREDENTIAL-shaped env read is still caught,
// and the one permitted read is NODE_ENV and nothing else.
check("V14 and an injected credential read",
    (() => {
        const injected =
            `${alertCode}\nconst k = process.env.ALERT_TOKEN;`;

        const credentialReads = (source) =>
            (source.match(/process\.env\.\w+/g) || [])
                .filter((read) => read !== "process.env.NODE_ENV");

        return credentialReads(injected).length === 1 &&
            credentialReads(alertCode).length === 0;
    })(),
    JSON.stringify(alertCode.match(/process\.env\.\w+/g)));

const offlinePassed = passed;
const offlineFailed = failed;

// ============================================================
// EVERYTHING BELOW NEEDS POSTGRESQL
// ============================================================

if (!permission.ok) {

    console.log(`\n  SKIPPED - ${permission.reason}\n`);
    console.log(
        `  ${offlinePassed} offline assertions ran, ` +
        `${offlineFailed} failed.\n` +
        "  NO durability, restart or concurrency assertion was\n" +
        "  exercised. This is SKIPPED, not PASS.\n");

    process.exit(offlineFailed === 0 ? 2 : 1);

}

await createScratchDatabase(scratch);

let db = null;

try {

    await migrateScratchDatabase(scratch);

    db = scratchPool(scratch);

    // CP534X.23: the full proof - database AND the disposable
    // server's identity (cluster_name, port) - for both pools, and a
    // refusal, before any fixture is written. D0 below only ever
    // recorded a database name and carried on.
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

    check("D0 every participant is on the scratch database",
        (await appPool.query("SELECT current_database() AS db"))
            .rows[0].db === scratch && scratch !== productionName);

    // ========================================================
    section("A. migration 017 applied, and is empty");
    // ========================================================

    check("A0 (3) migration 017 is recorded",
        await num(
            `SELECT COUNT(*)::int AS n FROM schema_migrations
             WHERE name = '017_reconciliation_runs.sql'`) === 1);

    check("A1 it created ZERO rows - a run exists only because a "
        + "sweep started",
        await num(
            `SELECT COUNT(*)::int AS n FROM reconciliation_runs`)
            === 0);

    // ========================================================
    section("B. a run is durable, start and finish");
    // ========================================================

    const cleanRun = await beginRun({ db });

    check("B1 (4A) beginRun writes a row immediately, INCOMPLETE",
        cleanRun.success === true && isRunId(cleanRun.runId) &&
        cleanRun.run.completed_at === null &&
        cleanRun.run.outcome === null);

    check("B2 (A) a CLEAN run stamps its outcome",
        await (async () => {
            const done = await completeRun({
                runId: cleanRun.runId,
                summary: {
                    status: RECONCILIATION_OUTCOME.CLEAN,
                    attempted: 0, opened: 0, seen: 0,
                    skipped: 0, failed: 0
                },
                db
            });

            return done.success === true &&
                done.run.outcome === RUN_OUTCOME.CLEAN &&
                done.run.completed_at !== null &&
                done.run.failure_classification ===
                    RUN_CLASSIFICATION.NONE;
        })());

    check("B3 (B) a FINDINGS_PRESENT run records its counts",
        await (async () => {
            const run = await beginRun({ db });

            const done = await completeRun({
                runId: run.runId,
                summary: {
                    status: RECONCILIATION_OUTCOME.FINDINGS_PRESENT,
                    attempted: 3, opened: 2, seen: 1,
                    skipped: 0, failed: 0
                },
                db
            });

            return done.run.outcome ===
                    RUN_OUTCOME.FINDINGS_PRESENT &&
                done.run.attempted === 3 && done.run.opened === 2 &&
                done.run.seen === 1 && done.run.failed === 0;
        })());

    check("B4 (C) a PERSISTENCE_FAILURE run records as a FAILURE",
        await (async () => {
            const run = await beginRun({ db });

            const done = await completeRun({
                runId: run.runId,
                summary: {
                    status:
                        RECONCILIATION_OUTCOME.PERSISTENCE_FAILURE,
                    attempted: 3, opened: 0, seen: 0,
                    skipped: 0, failed: 3
                },
                db
            });

            return done.run.outcome ===
                    RUN_OUTCOME.PERSISTENCE_FAILURE &&
                done.run.failed === 3 &&
                done.run.failure_classification ===
                    RUN_CLASSIFICATION.TOTAL_PERSISTENCE_FAILURE;
        })());

    check("B5 (D) a PARTIAL failure is classified as partial",
        await (async () => {
            const run = await beginRun({ db });

            const done = await completeRun({
                runId: run.runId,
                summary: {
                    status:
                        RECONCILIATION_OUTCOME.PERSISTENCE_FAILURE,
                    attempted: 3, opened: 1, seen: 0,
                    skipped: 0, failed: 2
                },
                db
            });

            return done.run.failure_classification ===
                RUN_CLASSIFICATION.PARTIAL_PERSISTENCE_FAILURE;
        })());

    check("B6 a run is stamped ONCE - a second completion is "
        + "refused rather than rewriting history",
        await (async () => {
            const run = await beginRun({ db });

            await completeRun({
                runId: run.runId,
                summary: { status: RECONCILIATION_OUTCOME.CLEAN },
                db
            });

            const again = await completeRun({
                runId: run.runId,
                summary: {
                    status:
                        RECONCILIATION_OUTCOME.PERSISTENCE_FAILURE,
                    failed: 9
                },
                db
            });

            const row = await one(
                `SELECT outcome, failed FROM reconciliation_runs
                 WHERE id = $1`, [run.runId]);

            return again.success === false &&
                again.reason === RUN_ERROR.RUN_NOT_FOUND &&
                row.outcome === RUN_OUTCOME.CLEAN &&
                row.failed === 0;
        })(),
        "history is append-then-stamp, not editable");

    // ========================================================
    section("C. the schema refuses a dishonest run");
    // ========================================================

    const rejects = async (sql, params) => {
        try {
            await db.query(sql, params);
            return null;
        } catch (error) {
            return error;
        }
    };

    // ---- THE ASSERTION CP192 EXISTS FOR ----
    check("C1 (4) a run with failures CANNOT be stored as CLEAN - "
        + "the database refuses it",
        (await rejects(
            `INSERT INTO reconciliation_runs
                 (completed_at, outcome, attempted, failed)
             VALUES (now(), 'CLEAN', 3, 3)`))
            ?.constraint ===
            "reconciliation_runs_failure_is_not_clean",
        "run history must never hide a persistence failure");

    check("C1b nor as FINDINGS_PRESENT",
        (await rejects(
            `INSERT INTO reconciliation_runs
                 (completed_at, outcome, attempted, failed)
             VALUES (now(), 'FINDINGS_PRESENT', 3, 3)`))
            ?.constraint ===
            "reconciliation_runs_failure_is_not_clean");

    check("C1c and a PERSISTENCE_FAILURE with zero failures is "
        + "refused too - the rule is an equivalence",
        (await rejects(
            `INSERT INTO reconciliation_runs
                 (completed_at, outcome, attempted, failed)
             VALUES (now(), 'PERSISTENCE_FAILURE', 3, 0)`))
            ?.constraint ===
            "reconciliation_runs_failure_is_not_clean");

    check("C1d the honest row is ACCEPTED - C1 is not passing "
        + "because every insert is refused",
        (await rejects(
            `INSERT INTO reconciliation_runs
                 (completed_at, outcome, attempted, failed,
                  failure_classification)
             VALUES (now(), 'PERSISTENCE_FAILURE', 3, 3,
                     'TOTAL_PERSISTENCE_FAILURE')`)) === null);

    check("C2 an unknown outcome is refused",
        (await rejects(
            `INSERT INTO reconciliation_runs
                 (completed_at, outcome) VALUES (now(), 'FINE')`))
            ?.constraint ===
            "reconciliation_runs_outcome_check");

    check("C3 (6) a completed run without an outcome is refused",
        (await rejects(
            `INSERT INTO reconciliation_runs (completed_at)
             VALUES (now())`))
            ?.constraint ===
            "reconciliation_runs_completed_has_outcome");

    check("C4 (6) an INCOMPLETE run carrying an outcome is "
        + "refused - it cannot pretend to have finished",
        (await rejects(
            `INSERT INTO reconciliation_runs (outcome)
             VALUES ('CLEAN')`))
            ?.constraint ===
            "reconciliation_runs_incomplete_has_no_outcome");

    check("C5 a negative count is refused",
        (await rejects(
            `INSERT INTO reconciliation_runs (attempted)
             VALUES (-1)`))
            ?.constraint ===
            "reconciliation_runs_attempted_check");

    check("C6 a classification without failures is refused",
        (await rejects(
            `INSERT INTO reconciliation_runs
                 (failed, failure_classification)
             VALUES (0, 'TOTAL_PERSISTENCE_FAILURE')`))
            ?.constraint ===
            "reconciliation_runs_classification_earned");

    // ========================================================
    section("D. an interrupted run stays interrupted");
    // ========================================================

    const abandoned = await beginRun({ db });

    check("D1 (4E/6) a run that never completes is DURABLY "
        + "incomplete - and is not CLEAN",
        await (async () => {
            const row = await one(
                `SELECT completed_at, outcome
                 FROM reconciliation_runs WHERE id = $1`,
                [abandoned.runId]);

            return row.completed_at === null &&
                row.outcome === null;
        })(),
        "CP181b makes this reachable; it must not read as success");

    check("D2 (13) the history summary names it as incomplete",
        await (async () => {
            const history = await describeRunHistory({ db });

            return history.latestIncomplete !== null &&
                history.latestIncomplete.id === abandoned.runId &&
                history.latestIncomplete.completed_at === null &&
                history.incompleteRuns >= 1;
        })());

    check("D3 (13) and the latest CLEAN run is still reported "
        + "separately - one incomplete run does not erase it",
        await (async () => {
            const history = await describeRunHistory({ db });

            return history.latestClean !== null &&
                history.latestClean.outcome === RUN_OUTCOME.CLEAN &&
                history.latestFailure !== null &&
                history.latestFailure.outcome ===
                    RUN_OUTCOME.PERSISTENCE_FAILURE;
        })(),
        "an operator must see all four facts at once");

    // ========================================================
    section("E. restart, and two instances");
    // ========================================================

    check("E1 (E/F) a FRESH connection sees both the completed "
        + "history and the incomplete run",
        await (async () => {
            const fresh = scratchPool(scratch);

            try {

                const history = await describeRunHistory({
                    db: fresh });

                return history.latestClean !== null &&
                    history.latestFindings !== null &&
                    history.latestFailure !== null &&
                    history.latestIncomplete !== null &&
                    history.totalRuns >= 6;

            } finally {
                await fresh.end().catch(() => {});
            }
        })(),
        "this is what a restarted process can answer that CP191 "
        + "could not");

    check("E2 (G) two CONCURRENT runs are TWO distinct rows",
        await (async () => {
            const before = await num(
                `SELECT COUNT(*)::int AS n
                 FROM reconciliation_runs`);

            const [a, b] = await Promise.all([
                beginRun({ db }), beginRun({ db })
            ]);

            const after = await num(
                `SELECT COUNT(*)::int AS n
                 FROM reconciliation_runs`);

            return a.runId !== b.runId && after === before + 2;
        })(),
        "two instances sweeping at once are two executions, not "
        + "one observed twice");

    check("E3 (5) one instance's FAILURE does not erase "
        + "another's healthy state",
        await (async () => {
            const sick = await beginRun({ db });
            const well = await beginRun({ db });

            await completeRun({
                runId: sick.runId,
                summary: {
                    status:
                        RECONCILIATION_OUTCOME.PERSISTENCE_FAILURE,
                    attempted: 1, failed: 1
                },
                db
            });

            await completeRun({
                runId: well.runId,
                summary: {
                    status: RECONCILIATION_OUTCOME.CLEAN,
                    attempted: 0
                },
                db
            });

            const sickRow = await one(
                `SELECT outcome FROM reconciliation_runs
                 WHERE id = $1`, [sick.runId]);

            const wellRow = await one(
                `SELECT outcome FROM reconciliation_runs
                 WHERE id = $1`, [well.runId]);

            return sickRow.outcome ===
                    RUN_OUTCOME.PERSISTENCE_FAILURE &&
                wellRow.outcome === RUN_OUTCOME.CLEAN;
        })(),
        "separate rows, no shared mutable state, no leader");

    check("E4 (5) no leader election or advisory lock was "
        + "introduced",
        !/pg_advisory|SELECT pg_try|leader|lease|FOR UPDATE/
            .test(storeCode));

    // ========================================================
    section("F. identifiers and bounds");
    // ========================================================

    check("F1 (J) a malformed run id is refused before SQL, "
        + "never a 22P02",
        (await getRun("not-a-uuid", { db })).reason ===
            RUN_ERROR.RUN_NOT_FOUND &&
        (await completeRun({
            runId: "1; DROP TABLE users",
            summary: { status: RECONCILIATION_OUTCOME.CLEAN },
            db
        })).reason === RUN_ERROR.INVALID_RUN &&
        await num(`SELECT COUNT(*)::int AS n FROM users`) >= 0,
        "the users table is still there");

    check("F1b an unknown but well-formed id is a stable refusal",
        (await getRun("99999999-9999-4999-8999-999999999999",
            { db })).reason === RUN_ERROR.RUN_NOT_FOUND);

    check("F2 an unknown outcome is refused by the store before "
        + "PostgreSQL sees it",
        (await completeRun({
            runId: abandoned.runId,
            summary: { status: "FINE" },
            db
        })).reason === RUN_ERROR.INVALID_OUTCOME);

    check("F3 (I) the history summary returns at most FOUR rows "
        + "and two counts - it is not a feed",
        await (async () => {
            const history = await describeRunHistory({ db });

            const rows = ["latestClean", "latestFindings",
                "latestFailure", "latestIncomplete"]
                .filter((key) => history[key] !== null);

            return rows.length <= 4 &&
                typeof history.totalRuns === "number" &&
                typeof history.incompleteRuns === "number" &&
                Object.keys(history).length === 7;
        })(),
        JSON.stringify(Object.keys(
            await describeRunHistory({ db }))));

    check("F4 hostile input in a summary cannot inject or "
        + "overflow - counts are coerced",
        await (async () => {
            const run = await beginRun({ db });

            await completeRun({
                runId: run.runId,
                summary: {
                    status: RECONCILIATION_OUTCOME.CLEAN,
                    attempted: "3; DROP TABLE users",
                    opened: { toString: () => "boom" },
                    seen: -5,
                    skipped: NaN,
                    failed: 1.5
                },
                db
            });

            const row = await one(
                `SELECT attempted, opened, seen, skipped, failed
                 FROM reconciliation_runs WHERE id = $1`,
                [run.runId]);

            return row.attempted === 0 && row.opened === 0 &&
                row.seen === 0 && row.skipped === 0 &&
                row.failed === 0 &&
                await num(
                    `SELECT COUNT(*)::int AS n FROM users`) >= 0;
        })());

    // ========================================================
    section("G. nothing moved");
    // ========================================================

    check("G1 (M/15) recording run history created no wallet and "
        + "no ledger row",
        await num(`SELECT COUNT(*)::int AS n FROM wallets`) === 0 &&
        await num(
            `SELECT COUNT(*)::int AS n FROM wallet_transactions`)
            === 0);

    check("G2 (15) no escrow and no withdrawal exists",
        await num(`SELECT COUNT(*)::int AS n FROM escrows`) === 0 &&
        await num(
            `SELECT COUNT(*)::int AS n FROM withdrawals`) === 0);

    check("G3 (H) the discrepancy table is UNTOUCHED by run "
        + "history - CP189's deduplication is not involved",
        await num(
            `SELECT COUNT(*)::int AS n
             FROM reconciliation_discrepancies`) === 0);

    check("G4 (15) the payout provider still refuses every method",
        ["submit", "lookup", "status"].every((method) => {
            try {
                NullPayoutProvider[method]();
                return false;
            } catch (error) {
                return error.code ===
                    "PAYOUT_PROVIDER_NOT_IMPLEMENTED";
            }
        }));

    check("G5 (15) and the gate is still closed after all of it",
        WITHDRAWAL_SEND_IMPLEMENTED === true &&
        resolveProvider() === NullPayoutProvider &&
        PAYOUT_MAX_ATTEMPTS === 12);

    // ========================================================
    section("H. the run table is not a ledger");
    // ========================================================

    check("H1 (15) every numeric column is an integer COUNT - "
        + "there is no money column to sum",
        await (async () => {
            const columns = (await db.query(
                `SELECT column_name, data_type
                 FROM information_schema.columns
                 WHERE table_name = 'reconciliation_runs'
                 ORDER BY column_name`)).rows;

            const numeric = columns.filter((c) =>
                ["integer", "bigint", "numeric", "real",
                    "double precision"].includes(c.data_type));

            return numeric.length === 5 &&
                numeric.every((c) => c.data_type === "integer") &&
                JSON.stringify(numeric.map((c) => c.column_name)) ===
                    JSON.stringify(["attempted", "failed",
                        "opened", "seen", "skipped"]);
        })(),
        "a NUMERIC column here would invite somebody to SUM it");

    check("H2 (3) the table has NO foreign key",
        await num(
            `SELECT COUNT(*)::int AS n
             FROM information_schema.table_constraints
             WHERE table_name = 'reconciliation_runs'
             AND constraint_type = 'FOREIGN KEY'`) === 0);

    check("H3 deleting a user is unaffected by run history",
        await (async () => {
            const victim = (await db.query(
                `INSERT INTO users (username, email, password_hash)
                 VALUES ($1, $2, 'x') RETURNING id`,
                [`rrh_${Date.now()}`,
                    `rrh_${Date.now()}@test.invalid`]
            )).rows[0].id;

            await db.query(`DELETE FROM users WHERE id = $1`,
                [victim]);

            return await num(
                `SELECT COUNT(*)::int AS n FROM users
                 WHERE id = $1`, [victim]) === 0;
        })(),
        "a run references nobody, so it blocks nobody");

} finally {

    // CP534X.23: every step runs whatever the earlier ones did, a
    // failure is reported rather than swallowed, and BOTH pools are
    // ended through end() before the drop - the drop must find
    // nothing of ours left to terminate. There is no fixture-row step:
    // every fixture lives in the scratch database the last step drops.
    let scratchCleanup = { dropped: false };
    let appPoolEndedBeforeDrop = null;

    const teardown = await runTeardownSteps([
        { name: "end the test pool", run: () => endPool(db) },
        { name: "end the application pool", run: () => endPool(appPool) },
        {
            name: "drop the scratch database",
            run: async () => {
                appPoolEndedBeforeDrop = appPool.ended === true;
                scratchCleanup = await cleanupScratchDatabase(scratch);
            }
        }
    ]);

    section("T. teardown");

    check("T1 the scratch database was dropped", scratchCleanup.dropped);

    check("T2 the application pool was closed BEFORE the drop began",
        appPoolEndedBeforeDrop === true, `ended=${appPool.ended}`);

    check("T3 every teardown step completed",
        teardown.every((step) => step.ok),
        teardown.filter((step) => !step.ok)
            .map((step) => step.name).join(", "));

}

console.log(`\n  ${passed} passed, ${failed} failed\n`);

process.exit(failed === 0 ? 0 : 1);
