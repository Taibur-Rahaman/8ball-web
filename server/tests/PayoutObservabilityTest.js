// ============================================================
// PAYOUT OBSERVABILITY AND RECONCILIATION READINESS
// ============================================================
//
// CP186. What the operational record may say, what it may never
// carry, and the proof that saying it moves no money.
//
// ---- NO DATABASE, AND THAT IS THE POINT ----
// The observability model is pure. It has nothing to reserve,
// settle or reconcile, so this suite needs no PostgreSQL and
// always runs. The accounting invariants it does NOT test are
// tested where they live - WithdrawalAccountingTest,
// WithdrawalCancelTest, ReconciliationWiringTest - and section N
// proves this layer cannot reach them.
//
// ---- THE SECRET TESTS ARE BEHAVIOURAL, NOT LEXICAL ----
// CP186's brief is explicit that scanning comments for the word
// "token" is not a secret test. So section L CONSTRUCTS events
// carrying real-shaped secrets - a JWT, a private key block, an
// EVM-shaped address, a bearer header - and asserts the builder
// refuses them. The one static scan that remains is over
// EXECUTABLE source, and it is paired with an injected violation.
//
// Run: node server/tests/PayoutObservabilityTest.js

// CP534X.31: SEVER THE APPLICATION DATABASE FIRST. This suite reaches
// server/config/database.js (through the modules it imports) and creates
// no scratch database, so its application pool was built from .env's
// DB_* - which the runner hands every suite. No current path queries it;
// severed, a future one fails locally instead of reaching that server.
import "./support/severApplicationDatabase.js";

import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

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

console.log("\nPAYOUT OBSERVABILITY\n");

const OBS = await import("../payments/PayoutObservability.js");

const {
    PAYOUT_EVENT,
    EVENT_ACTOR,
    OBSERVATION_ONLY_ACTORS,
    EVENT_FIELDS,
    DISCREPANCY_FIELDS,
    DISCREPANCY_SEVERITY,
    DISCREPANCY_STATUS,
    DISCREPANCY_RESOLVER,
    METADATA_LIMITS,
    OBSERVABILITY_ERROR,
    CLASSIFIED_DISCREPANCY_TYPES,
    SINK_METHODS,
    TIMESTAMP_FORMAT,
    NullPayoutEventSink,
    NullPayoutAlertSink,
    eventIdFor,
    buildPayoutEvent,
    checkMetadata,
    severityFor,
    discrepancyIdFor,
    buildDiscrepancy,
    discrepancyFromReconciliation,
    canTransitionDiscrepancy,
    implementsEventSink,
    implementsAlertSink,
    observeRecoverySummary,
    recoveryAttemptEvent
} = OBS;

const { WITHDRAWAL_STATE, TRANSITION_ACTOR } =
    await import("../payments/WithdrawalStateMachine.js");

const { PAYOUT_OUTCOME } =
    await import("../payments/PayoutProviderContract.js");

const { resolveProvider, NullPayoutProvider, isSendAvailable } =
    await import("../payments/payoutProvider.js");

const { WITHDRAWAL_SEND_IMPLEMENTED } =
    await import("../config/payments.js");

const {
    createRecordingEventSink,
    createRecordingAlertSink,
    sinksSatisfyContract
} = await import("./support/RecordingPayoutSinks.js");

const obsSource = read("server/payments/PayoutObservability.js");
const obsCode = executable(obsSource);

// ---- THE GUARD TABLES NAME WHAT THEY FORBID ----
//
// FORBIDDEN_KEY is a list of metadata key names that must be
// refused, so it necessarily CONTAINS the strings "api_key",
// "mnemonic", "available_balance" and the rest - as data, in a
// lookup table, not as a use.
//
// A scanner that searched executable source for those words
// would therefore fire on the very code that exists to stop
// them, which is the opposite of what it means. So the guard
// tables are removed before the safety sweeps in sections S and
// W run, and `guardsRemoved` below proves the removal happened -
// otherwise those sweeps would be scanning the whole file and
// passing for the wrong reason.
const withoutGuardTables = (code) => code
    .replace(/const FORBIDDEN_KEY = new Map\(\[[\s\S]*?\]\);/, "")
    .replace(/const FORBIDDEN_VALUE = \[[\s\S]*?\];/, "");

const obsBehaviour = withoutGuardTables(obsCode);

const guardsRemoved = obsCode.length > obsBehaviour.length &&
    /api_key/.test(obsCode) &&
    !/api_key/.test(obsBehaviour);

const W = "11111111-1111-4111-8111-111111111111";
const W2 = "22222222-2222-4222-8222-222222222222";
const U = "33333333-3333-4333-8333-333333333333";
const AT = "2026-01-31T12:00:00.000Z";

const base = (over = {}) => ({
    eventType: PAYOUT_EVENT.WITHDRAWAL_RESERVED,
    occurredAt: AT,
    withdrawalId: W,
    actor: EVENT_ACTOR.OWNER,
    ...over
});

// ============================================================
section("A. the event vocabulary");
// ============================================================

check("A0 the extraction is not vacuous",
    obsSource.length > 2000 && obsSource.length > obsCode.length);

check("A1 all twelve required event types exist, and only those",
    JSON.stringify(Object.values(PAYOUT_EVENT).sort()) ===
        JSON.stringify([
            "PAYOUT_FAILED", "PAYOUT_LOOKUP", "PAYOUT_PAID",
            "PAYOUT_RECOVERY_ATTEMPT", "PAYOUT_RECOVERY_EXHAUSTED",
            "PAYOUT_REVIEW_REQUIRED", "PAYOUT_SUBMITTED",
            "PAYOUT_SUBMITTING", "RECONCILIATION_DISCREPANCY",
            "RECONCILIATION_RESOLVED", "WITHDRAWAL_CANCELLED",
            "WITHDRAWAL_RESERVED"
        ]),
    JSON.stringify(Object.values(PAYOUT_EVENT)));

check("A2 no event invents a financial state - the model adds "
    + "NO state name the machine does not define",
    !/'SENDING'|'SENT'|'SETTLED'|'REFUNDED'|'REVERSED'|'HELD'/
        .test(obsCode));

check("A3 the state vocabulary is IMPORTED, not restated",
    /from "\.\/WithdrawalStateMachine\.js"/.test(obsSource) &&
    !/RESERVED:\s*"RESERVED"/.test(obsSource),
    "a second state table is a second truth");

// ============================================================
section("B. the event schema");
// ============================================================

check("B1 a well-formed event is accepted and frozen",
    (() => {
        const built = buildPayoutEvent(base());
        return built.valid === true &&
            Object.isFrozen(built.event) &&
            Object.isFrozen(built.event.metadata);
    })());

check("B2 exactly the fourteen contracted fields, always present",
    JSON.stringify(
        Object.keys(buildPayoutEvent(base()).event).sort()) ===
        JSON.stringify([...EVENT_FIELDS].sort()),
    JSON.stringify(Object.keys(buildPayoutEvent(base()).event)));

check("B3 an UNKNOWN field is REFUSED, not dropped",
    (() => {
        const r = buildPayoutEvent(base({ balance: 5000 }));
        return r.valid === false &&
            r.reason === OBSERVABILITY_ERROR.UNKNOWN_FIELD &&
            r.key === "balance";
    })());

check("B4 a malformed withdrawalId is refused",
    buildPayoutEvent(base({ withdrawalId: "nope" })).valid
        === false &&
    buildPayoutEvent(base({ withdrawalId: null })).valid === false);

check("B5 a malformed timestamp is refused, and the format is "
    + "documented",
    /ISO-8601/.test(TIMESTAMP_FORMAT) &&
    buildPayoutEvent(base({ occurredAt: "2026-01-31T12:00:00Z" }))
        .valid === false &&
    buildPayoutEvent(base({ occurredAt: 1769860800000 })).valid
        === false &&
    buildPayoutEvent(base({ occurredAt: "yesterday" })).valid
        === false);

check("B6 an unknown eventType is refused",
    buildPayoutEvent(base({ eventType: "PAYOUT_VIBES" })).valid
        === false);

check("B7 a state the machine does not define is refused",
    buildPayoutEvent(base({ nextState: "SETTLED" })).valid
        === false &&
    buildPayoutEvent(base({ previousState: "HELD" })).valid
        === false &&
    buildPayoutEvent(base({
        previousState: WITHDRAWAL_STATE.RESERVED,
        nextState: WITHDRAWAL_STATE.CANCELLED
    })).valid === true);

check("B8 a negative or fractional attemptCount is refused",
    buildPayoutEvent(base({ attemptCount: -1 })).valid === false &&
    buildPayoutEvent(base({ attemptCount: 1.5 })).valid === false);

check("B9 a non-object input is refused rather than coerced",
    [null, undefined, "x", 7, []].every(
        (bad) => buildPayoutEvent(bad).valid === false));

// ============================================================
section("C-D. event identity is deterministic, and discriminates");
// ============================================================

check("C1 the same logical event yields the same id, twice",
    buildPayoutEvent(base()).event.eventId ===
        buildPayoutEvent(base()).event.eventId);

check("C2 the id survives a restart - it is derived, not minted",
    !/randomUUID|Math\.random|Date\.now|uuidv4/.test(obsCode),
    "a random id makes one observation two rows after a crash");

check("C3 an attempt-scoped event is separated BY ATTEMPT",
    eventIdFor({
        eventType: PAYOUT_EVENT.PAYOUT_RECOVERY_ATTEMPT,
        withdrawalId: W, attemptCount: 4
    }) !== eventIdFor({
        eventType: PAYOUT_EVENT.PAYOUT_RECOVERY_ATTEMPT,
        withdrawalId: W, attemptCount: 5
    }));

check("C4 and an attempt-scoped event WITHOUT an attempt is "
    + "refused - defaulting would collapse every attempt into one",
    eventIdFor({
        eventType: PAYOUT_EVENT.PAYOUT_RECOVERY_ATTEMPT,
        withdrawalId: W
    }) === null);

check("D1 different withdrawals yield different ids",
    eventIdFor({ eventType: PAYOUT_EVENT.PAYOUT_PAID,
        withdrawalId: W }) !==
    eventIdFor({ eventType: PAYOUT_EVENT.PAYOUT_PAID,
        withdrawalId: W2 }));

check("D2 different event types on ONE withdrawal differ",
    new Set(Object.values(PAYOUT_EVENT).map((t) =>
        eventIdFor({ eventType: t, withdrawalId: W,
            attemptCount: 1 }))).size ===
        Object.values(PAYOUT_EVENT).length,
    "twelve types must yield twelve ids");

check("D3 eventIdFor refuses what it cannot name",
    eventIdFor(null) === null &&
    eventIdFor({ eventType: "NOPE", withdrawalId: W }) === null &&
    eventIdFor({ eventType: PAYOUT_EVENT.PAYOUT_PAID }) === null);

// ============================================================
section("E-F. withdrawalId is the operation identity");
// ============================================================

check("E1 withdrawalId is REQUIRED on every event",
    Object.values(PAYOUT_EVENT).every((eventType) =>
        buildPayoutEvent({
            eventType, occurredAt: AT, actor: EVENT_ACTOR.SYSTEM,
            attemptCount: 1
        }).valid === false));

check("E2 the model defines no SECOND payout operation identity",
    !/operationId|payoutId|providerIdempotencyKey|externalOperationId/
        .test(obsCode),
    JSON.stringify(obsCode.match(/operationId|payoutId/g)));

check("F1 eventId and withdrawalId are distinct fields, and the "
    + "event carries both",
    (() => {
        const e = buildPayoutEvent(base()).event;
        return e.eventId !== e.withdrawalId &&
            e.withdrawalId === W &&
            e.eventId.includes(W);
    })());

check("F2 many events belong to ONE withdrawal - the identities "
    + "are not interchangeable",
    (() => {
        const ids = [
            PAYOUT_EVENT.WITHDRAWAL_RESERVED,
            PAYOUT_EVENT.PAYOUT_SUBMITTED,
            PAYOUT_EVENT.PAYOUT_PAID
        ].map((eventType) =>
            buildPayoutEvent(base({ eventType })).event.eventId);

        return new Set(ids).size === 3;
    })());

// ============================================================
section("G-H. SUBMITTED != PAID, UNKNOWN != FAILED");
// ============================================================

check("G1 the two event types are distinct",
    PAYOUT_EVENT.PAYOUT_SUBMITTED !== PAYOUT_EVENT.PAYOUT_PAID &&
    buildPayoutEvent(base({
        eventType: PAYOUT_EVENT.PAYOUT_SUBMITTED
    })).event.eventId !==
    buildPayoutEvent(base({
        eventType: PAYOUT_EVENT.PAYOUT_PAID
    })).event.eventId);

check("G2 and CP185's outcomes are still distinct - the "
    + "observability model did not collapse them",
    PAYOUT_OUTCOME.SUBMITTED !== PAYOUT_OUTCOME.PAID &&
    PAYOUT_OUTCOME.UNKNOWN !== PAYOUT_OUTCOME.FAILED);

check("H1 there is no event type meaning 'unknown became failed'",
    !Object.values(PAYOUT_EVENT).some((t) =>
        /UNKNOWN.*FAIL|FAIL.*UNKNOWN/i.test(t)));

check("H2 every CP185 outcome can be represented - REVIEW "
    + "included",
    [
        [PAYOUT_OUTCOME.SUBMITTED, PAYOUT_EVENT.PAYOUT_SUBMITTED],
        [PAYOUT_OUTCOME.PAID, PAYOUT_EVENT.PAYOUT_PAID],
        [PAYOUT_OUTCOME.FAILED, PAYOUT_EVENT.PAYOUT_FAILED],
        [PAYOUT_OUTCOME.REVIEW_REQUIRED,
            PAYOUT_EVENT.PAYOUT_REVIEW_REQUIRED],
        [PAYOUT_OUTCOME.UNKNOWN,
            PAYOUT_EVENT.PAYOUT_REVIEW_REQUIRED]
    ].every(([, eventType]) =>
        Object.values(PAYOUT_EVENT).includes(eventType)));

check("H3 no provider-SPECIFIC outcome leaked in",
    !/stripe|coinbase|paypal|binance|circle/i.test(obsSource));

// ============================================================
section("I. the actor model reuses the existing vocabulary");
// ============================================================

check("I1 the three transitioning actors are the state machine's "
    + "OWN strings - not a parallel enum",
    EVENT_ACTOR.OWNER === TRANSITION_ACTOR.OWNER &&
    EVENT_ACTOR.WORKER === TRANSITION_ACTOR.WORKER &&
    EVENT_ACTOR.OPERATOR === TRANSITION_ACTOR.OPERATOR,
    JSON.stringify({ EVENT_ACTOR, TRANSITION_ACTOR }));

check("I2 every TRANSITION_ACTOR value is an EVENT_ACTOR value",
    Object.values(TRANSITION_ACTOR).every((a) =>
        Object.values(EVENT_ACTOR).includes(a)));

check("I3 PROVIDER and SYSTEM are observation-only - neither is "
    + "a transition actor",
    OBSERVATION_ONLY_ACTORS.every((a) =>
        !Object.values(TRANSITION_ACTOR).includes(a)) &&
    OBSERVATION_ONLY_ACTORS.includes("PROVIDER") &&
    OBSERVATION_ONLY_ACTORS.includes("SYSTEM"));

check("I4 an unknown actor is refused",
    buildPayoutEvent(base({ actor: "ADMIN" })).valid === false &&
    buildPayoutEvent(base({ actor: "USER" })).valid === false,
    "USER is refused because the machine calls them OWNER");

check("I5 all five actors are accepted",
    Object.values(EVENT_ACTOR).every((actor) =>
        buildPayoutEvent(base({ actor })).valid === true));

// ============================================================
section("J-L. privacy: what may never ride along");
// ============================================================
//
// Behavioural. Every case below CONSTRUCTS an event carrying a
// real-shaped secret and asserts refusal.

const refusesMetadata = (label, metadata) =>
    check(label,
        (() => {
            const r = buildPayoutEvent(base({ metadata }));
            return r.valid === false &&
                [
                    OBSERVABILITY_ERROR.FORBIDDEN_METADATA,
                    OBSERVABILITY_ERROR.METADATA_TOO_LARGE
                ].includes(r.reason);
        })(),
        JSON.stringify(buildPayoutEvent(base({ metadata }))));

check("J1 a benign metadata object is ACCEPTED - the guards "
    + "below are not simply refusing everything",
    buildPayoutEvent(base({
        metadata: { reason: "grace elapsed", sweep: 3, ok: true }
    })).valid === true);

refusesMetadata("J2 a raw provider payload by key",
    { rawResponse: "{\"balance\":100}" });

refusesMetadata("J3 a nested object - an unbounded document "
    + "wearing a small name",
    { detail: { nested: "anything" } });

refusesMetadata("J4 a response body",
    { body: "whatever the rail said" });

check("K1 an API key is refused BY KEY",
    buildPayoutEvent(base({ metadata: { apiKey: "abc" } }))
        .valid === false &&
    buildPayoutEvent(base({ metadata: { api_key: "abc" } }))
        .valid === false);

check("K2 a bearer token is refused BY VALUE, under an innocent "
    + "key name",
    buildPayoutEvent(base({
        metadata: { note: "Bearer eyJhbGciOiJIUzI1NiJ9xxxxxxxx" }
    })).valid === false);

check("K3 a JWT is refused under an innocent key name",
    buildPayoutEvent(base({
        metadata: {
            note: "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9." +
                "eyJzdWIiOiIxMjM0NTY3ODkwIn0.abc"
        }
    })).valid === false);

check("K4 a private key block is refused",
    buildPayoutEvent(base({
        metadata: {
            note: "-----BEGIN RSA PRIVATE KEY-----MIIEow"
        }
    })).valid === false);

check("K5 a seed phrase key is refused",
    buildPayoutEvent(base({ metadata: { mnemonic: "x" } }))
        .valid === false &&
    buildPayoutEvent(base({ metadata: { seedPhrase: "x" } }))
        .valid === false &&
    buildPayoutEvent(base({ metadata: { password: "x" } }))
        .valid === false);

check("L1 a destination address is refused BY KEY",
    ["address", "destination", "memo", "tag", "iban"].every((key) =>
        buildPayoutEvent(base({ metadata: { [key]: "x" } }))
            .valid === false));

check("L2 an EVM-shaped address is refused BY VALUE, under an "
    + "innocent key name",
    buildPayoutEvent(base({
        metadata: {
            note: "0x1234567890abcdef1234567890abcdef12345678"
        }
    })).valid === false);

check("L3 wallet balances are refused",
    ["balance", "available", "locked", "available_balance",
        "lockedBalance", "amount"].every((key) =>
        buildPayoutEvent(base({ metadata: { [key]: 1 } }))
            .valid === false));

check("L4 metadata is BOUNDED - too many keys, or too long a "
    + "value, is refused",
    (() => {
        const many = {};
        for (let i = 0; i <= METADATA_LIMITS.MAX_KEYS; i += 1) {
            many[`k${i}`] = i;
        }
        const long = {
            note: "x".repeat(METADATA_LIMITS.MAX_VALUE_LENGTH + 1)
        };
        return buildPayoutEvent(base({ metadata: many }))
            .valid === false &&
            buildPayoutEvent(base({ metadata: long }))
                .valid === false;
    })());

check("L5 checkMetadata accepts absence - metadata is optional",
    checkMetadata(undefined).ok === true &&
    checkMetadata(null).ok === true &&
    buildPayoutEvent(base()).valid === true);

check("L6 providerReference and providerTxId ARE first-class - "
    + "they are the rail identity, not a secret",
    buildPayoutEvent(base({
        eventType: PAYOUT_EVENT.PAYOUT_PAID,
        provider: "SOME_RAIL",
        providerReference: "ref_1",
        providerTxId: "tx_1"
    })).valid === true);

check("L7 provider fields are OPTIONAL and default to null",
    (() => {
        const e = buildPayoutEvent(base()).event;
        return e.provider === null &&
            e.providerReference === null &&
            e.providerTxId === null &&
            e.attemptCount === null &&
            e.correlationId === null;
    })());

// ============================================================
section("M-N. the event sink");
// ============================================================

check("M1 the production default sink is a NO-OP, not a buffer",
    implementsEventSink(NullPayoutEventSink) === true &&
    !("events" in NullPayoutEventSink) &&
    Object.isFrozen(NullPayoutEventSink));

check("M2 the recording sink records",
    (() => {
        const sink = createRecordingEventSink();
        sink.record(buildPayoutEvent(base()).event);
        return sink.events.length === 1 &&
            sink.events[0].withdrawalId === W;
    })());

check("M3 recordMany records many",
    (() => {
        const sink = createRecordingEventSink();
        const n = sink.recordMany([
            buildPayoutEvent(base({
                eventType: PAYOUT_EVENT.WITHDRAWAL_RESERVED
            })).event,
            buildPayoutEvent(base({
                eventType: PAYOUT_EVENT.PAYOUT_SUBMITTED
            })).event
        ]);
        return n === 2 && sink.events.length === 2;
    })());

check("M4 both sinks satisfy the declared interfaces",
    sinksSatisfyContract() === true &&
    JSON.stringify([...SINK_METHODS]) ===
        JSON.stringify(["record", "recordMany"]));

check("N1 a DUPLICATE event identity is dropped, not doubled - "
    + "at-least-once delivery must not corrupt a count",
    (() => {
        const sink = createRecordingEventSink();
        const event = buildPayoutEvent(base()).event;

        const first = sink.record(event);
        const second = sink.record(event);

        return first === true && second === false &&
            sink.events.length === 1 &&
            sink.duplicateCount === 1;
    })());

check("N2 and a duplicate does not THROW - an operational "
    + "recorder that crashed would take down what it watches",
    (() => {
        const sink = createRecordingEventSink();
        const event = buildPayoutEvent(base()).event;
        try {
            sink.record(event);
            sink.record(event);
            sink.record(event);
            return sink.events.length === 1;
        } catch {
            return false;
        }
    })());

check("N3 two genuinely different events are both kept - N1 is "
    + "not passing because the sink drops everything",
    (() => {
        const sink = createRecordingEventSink();
        sink.record(buildPayoutEvent(base()).event);
        sink.record(buildPayoutEvent(
            base({ withdrawalId: W2 })).event);
        return sink.events.length === 2 &&
            sink.duplicateCount === 0;
    })());

// ============================================================
section("O-Q. the discrepancy model");
// ============================================================

const discrepancy = (over = {}) => ({
    discrepancyType: "LOCKED_MISMATCH",
    userId: U,
    detectedAt: AT,
    expected: "5000000",
    observed: "4000000",
    source: "LedgerReconciliation",
    ...over
});

check("O1 a well-formed discrepancy is accepted and frozen",
    (() => {
        const d = buildDiscrepancy(discrepancy());
        return d.valid === true && Object.isFrozen(d.discrepancy);
    })());

check("O2 exactly the twelve contracted fields",
    JSON.stringify(Object.keys(
        buildDiscrepancy(discrepancy()).discrepancy).sort()) ===
        JSON.stringify([...DISCREPANCY_FIELDS].sort()));

check("O3 an unknown field is refused",
    buildDiscrepancy(discrepancy({ head: "1" })).reason ===
        OBSERVABILITY_ERROR.UNKNOWN_FIELD,
    "the reconciler's head/holding/escrow aggregates stay in its "
    + "own report");

check("O4 identity is deterministic and discriminating",
    discrepancyIdFor(discrepancy()) ===
        discrepancyIdFor(discrepancy()) &&
    discrepancyIdFor(discrepancy()) !==
        discrepancyIdFor(discrepancy({
            discrepancyType: "AVAILABLE_MISMATCH" })) &&
    discrepancyIdFor(discrepancy()) !==
        discrepancyIdFor(discrepancy({ userId: W2 })));

check("O5 a reconciler finding normalizes, mapping actual -> "
    + "observed",
    (() => {
        const d = discrepancyFromReconciliation({
            userId: U, code: "AVAILABLE_MISMATCH",
            expected: "100", actual: "90", delta: "-10",
            detail: "x", head: "100", holding: "0"
        }, { detectedAt: AT });

        return d.valid === true &&
            d.discrepancy.observed === "90" &&
            d.discrepancy.expected === "100" &&
            d.discrepancy.severity ===
                DISCREPANCY_SEVERITY.CRITICAL;
    })(),
    "head and holding must NOT survive the normalization");

check("O6 and the aggregates really are dropped",
    (() => {
        const d = discrepancyFromReconciliation({
            userId: U, code: "LOCKED_MISMATCH",
            expected: "1", actual: "2", escrow: "1", reserved: "0"
        }, { detectedAt: AT }).discrepancy;

        return !("escrow" in d) && !("reserved" in d) &&
            !("delta" in d);
    })());

check("P1 severity is bounded to three values",
    JSON.stringify(Object.values(DISCREPANCY_SEVERITY).sort()) ===
        JSON.stringify(["CRITICAL", "INFO", "WARNING"]));

check("P2 an out-of-range severity is refused",
    buildDiscrepancy(discrepancy({ severity: "APOCALYPTIC" }))
        .valid === false);

// ---- THE SINGLE VOCABULARY, ENFORCED HERE ----
//
// PayoutObservability deliberately does NOT import
// LedgerReconciliation: that file builds a database pool at
// module load, and a pure module must not reach one by
// transitivity. The cost of writing the five code strings out is
// that they could drift.
//
// This is where that cost is paid back. The test CAN import the
// reconciler - it is a test, a pool it never queries is
// harmless - so the two are made provably identical. Adding a
// sixth code to LedgerReconciliation turns this red.
const { RECONCILIATION_CODES } =
    await import("../wallet/LedgerReconciliation.js");

check("P3 every reconciler code is classified, and nothing "
    + "extra is",
    JSON.stringify([...CLASSIFIED_DISCREPANCY_TYPES].sort()) ===
        JSON.stringify(Object.values(RECONCILIATION_CODES).sort()),
    JSON.stringify({
        classified: [...CLASSIFIED_DISCREPANCY_TYPES].sort(),
        actual: Object.values(RECONCILIATION_CODES).sort()
    }));

check("P4 an UNCLASSIFIED code is CRITICAL, not INFO - a finding "
    + "nobody has triaged is the last thing that should be quiet",
    severityFor("SOMETHING_NOBODY_HAS_SEEN") ===
        DISCREPANCY_SEVERITY.CRITICAL);

check("Q1 the lifecycle is bounded to three states",
    JSON.stringify(Object.values(DISCREPANCY_STATUS).sort()) ===
        JSON.stringify(["ACKNOWLEDGED", "OPEN", "RESOLVED"]));

check("Q2 OPEN is the default",
    buildDiscrepancy(discrepancy()).discrepancy.status ===
        DISCREPANCY_STATUS.OPEN);

check("Q3 the lifecycle is one-way",
    canTransitionDiscrepancy(DISCREPANCY_STATUS.OPEN,
        DISCREPANCY_STATUS.ACKNOWLEDGED,
        EVENT_ACTOR.OPERATOR) === true &&
    canTransitionDiscrepancy(DISCREPANCY_STATUS.ACKNOWLEDGED,
        DISCREPANCY_STATUS.RESOLVED,
        EVENT_ACTOR.OPERATOR) === true &&
    canTransitionDiscrepancy(DISCREPANCY_STATUS.RESOLVED,
        DISCREPANCY_STATUS.OPEN,
        EVENT_ACTOR.OPERATOR) === false);

check("Q4 only an OPERATOR may move one - and no operator "
    + "surface exists, which is documented, not invented",
    JSON.stringify([...DISCREPANCY_RESOLVER]) ===
        JSON.stringify([EVENT_ACTOR.OPERATOR]) &&
    [EVENT_ACTOR.OWNER, EVENT_ACTOR.WORKER, EVENT_ACTOR.SYSTEM,
        EVENT_ACTOR.PROVIDER].every((actor) =>
        canTransitionDiscrepancy(DISCREPANCY_STATUS.OPEN,
            DISCREPANCY_STATUS.RESOLVED, actor) === false));

// ============================================================
section("R-S. the alert boundary");
// ============================================================

check("R1 the production default alert sink signals nowhere",
    implementsAlertSink(NullPayoutAlertSink) === true &&
    Object.isFrozen(NullPayoutAlertSink));

check("R2 the recording alert sink receives a discrepancy",
    (() => {
        const sink = createRecordingAlertSink();
        sink.alert(buildDiscrepancy(discrepancy()).discrepancy);
        return sink.alerts.length === 1 &&
            sink.ofSeverity(DISCREPANCY_SEVERITY.CRITICAL)
                .length === 1;
    })());

const MONEY = /wallet_transactions|available_balance|locked_balance|WalletService|INSERT\s+INTO|UPDATE\s+\w+\s+SET|\.connect\(\)|config\/database|transitionWithdrawal/;

check("S1 alerting performs NO money operation - the sinks take "
    + "no client, open no transaction, touch no wallet",
    !MONEY.test(executable(
        read("server/tests/support/RecordingPayoutSinks.js"))) &&
    !MONEY.test(obsBehaviour),
    JSON.stringify(obsBehaviour.match(MONEY)));

check("S1a the guard tables were removed before S1 ran - "
    + "otherwise S1 scans the list of words it forbids and "
    + "fails for the wrong reason",
    guardsRemoved === true);

check("S1b and S1 would catch a real money operation",
    MONEY.test(`${obsBehaviour}\nawait transitionWithdrawal({})`) &&
    MONEY.test(`${obsBehaviour}\nINSERT INTO wallet_transactions`));

check("S2 a CRITICAL severity is a STRING, not a trigger - "
    + "nothing here can settle, refund, cancel or mark PAID",
    typeof severityFor("AVAILABLE_MISMATCH") === "string" &&
    !/settlePaidWithdrawal|releaseLockedWithdrawal|cancelWithdrawal|refund/
        .test(obsCode));

// ============================================================
section("T. recovery observability changed no recovery");
// ============================================================

check("T1 PayoutRecoveryWorker.js does NOT import the "
    + "observability model - CP186 left it byte-identical",
    !/PayoutObservability/.test(
        read("server/payments/PayoutRecoveryWorker.js")));

const { PAYOUT_MAX_ATTEMPTS, RECOVERABLE_STATES } =
    await import("../payments/PayoutRecoveryWorker.js");

check("T2 the twelve-attempt ceiling and the recoverable states "
    + "are untouched",
    PAYOUT_MAX_ATTEMPTS === 12 &&
    JSON.stringify([...RECOVERABLE_STATES].sort()) ===
        JSON.stringify(["SUBMITTED", "SUBMITTING"]),
    JSON.stringify({ PAYOUT_MAX_ATTEMPTS, RECOVERABLE_STATES }));

check("T3 a sweep summary is observable as COUNTS - a sweep is "
    + "not a withdrawal and gets no withdrawalId",
    (() => {
        const observed = observeRecoverySummary({
            claimed: 3, settled: 1, released: 1, review: 1,
            escalated: 1, unresolved: 0
        }, { occurredAt: AT });

        return observed !== null &&
            observed.counts.claimed === 3 &&
            observed.counts.escalated === 1 &&
            Object.isFrozen(observed);
    })());

check("T4 and an unobservable summary returns null, not a "
    + "fabricated event",
    observeRecoverySummary(null, { occurredAt: AT }) === null &&
    observeRecoverySummary({ claimed: 1 }, {}) === null);

check("T5 a per-withdrawal recovery attempt IS an event, and an "
    + "exhausted one is a DIFFERENT type",
    (() => {
        const attempt = recoveryAttemptEvent({
            withdrawalId: W, attemptCount: 4, occurredAt: AT });

        const done = recoveryAttemptEvent({
            withdrawalId: W, attemptCount: 12, occurredAt: AT,
            exhausted: true });

        return attempt.valid === true &&
            attempt.event.eventType ===
                PAYOUT_EVENT.PAYOUT_RECOVERY_ATTEMPT &&
            attempt.event.actor === EVENT_ACTOR.WORKER &&
            done.valid === true &&
            done.event.eventType ===
                PAYOUT_EVENT.PAYOUT_RECOVERY_EXHAUSTED;
    })());

check("T6 observing a sweep submits nothing - the model has no "
    + "submit path at all",
    !/\.submit\s*\(|reapPayouts\s*\(/.test(obsCode));

// ============================================================
section("U-W. the production safety gate is unmoved");
// ============================================================

check("U1 resolveProvider() still returns NullPayoutProvider",
    resolveProvider() === NullPayoutProvider &&
    resolveProvider().implemented === false);

check("V1 the send capability is on (operator rail) but no automated send is available",
    WITHDRAWAL_SEND_IMPLEMENTED === true &&
    isSendAvailable() === false);

check("W1 the observability model makes no outbound call and "
    + "reads no credential",
    !/fetch\(|axios|http\.request|https\.request|WebSocket|net\.|grpc/
        .test(obsBehaviour) &&
    !/process\.env|apiKey|api_key|privateKey|mnemonic/i
        .test(obsBehaviour),
    JSON.stringify(obsBehaviour.match(
        /process\.env|apiKey|api_key|privateKey|mnemonic/gi)));

check("W1b and W1 would catch one",
    /fetch\(/.test(`${obsBehaviour}\nawait fetch(url)`) &&
    /process\.env/.test(`${obsBehaviour}\nprocess.env.X`));

// ---- W2 IS ABOUT IMPORTS, NOT MENTIONS ----
//
// The module attributes a normalized discrepancy to its source
// with the string "LedgerReconciliation" - provenance, so an
// operator reading a record knows which detector produced it.
// That is a value, not a dependency.
//
// What matters is that the module does not IMPORT that file,
// because LedgerReconciliation.js imports a pool from
// config/database.js and builds it at module load. A file
// claiming to touch no database must not reach one by
// transitivity either - CP179.1 is the checkpoint that learned
// what import-time pool construction costs.
check("W2 it imports only from within this repository, and "
    + "imports NOTHING that would open a database pool",
    (obsSource.match(/^import [\s\S]*?;$/gm) || [])
        .every((line) => /from "\.\.?\//.test(line)) &&
    !/^import[\s\S]*?from\s+"[^"]*(config\/database|LedgerReconciliation)[^"]*";/m
        .test(obsSource),
    JSON.stringify(obsSource.match(/^import [\s\S]*?;$/gm)));

check("W2b it imports EXACTLY one module, the state machine - "
    + "so the transitive surface is knowable by inspection",
    (obsSource.match(/^import [\s\S]*?;$/gm) || []).length === 1 &&
    /WithdrawalStateMachine\.js/.test(obsSource));

check("W2c and W2 would catch a pool-opening import",
    /^import[\s\S]*?from\s+"[^"]*(config\/database|LedgerReconciliation)[^"]*";/m
        .test(`${obsSource}\nimport pool from "../config/database.js";`));

check("W3 no production file imports the test sinks",
    (() => {
        const importers = [];

        const walk = (dir) => {
            for (const entry of fs.readdirSync(
                path.join(REPO_ROOT, dir),
                { withFileTypes: true })) {

                const rel = `${dir}/${entry.name}`;

                if (entry.isDirectory()) {
                    if (entry.name !== "tests" &&
                        entry.name !== "node_modules") {
                        walk(rel);
                    }
                    continue;
                }

                if (entry.name.endsWith(".js") &&
                    /RecordingPayoutSinks/.test(read(rel))) {
                    importers.push(rel);
                }

            }
        };

        walk("server");

        return importers.length === 0;
    })());

console.log(`\n  ${passed} passed, ${failed} failed\n`);

process.exit(failed === 0 ? 0 : 1);
