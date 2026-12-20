// ============================================================
// OPERATOR RECONCILIATION REVIEW
// ============================================================
//
// CP187 established this boundary; CP188 made its authority
// durable. Who may acknowledge or resolve a reconciliation
// discrepancy, and the proof that doing so moves no money.
//
// ---- CP188: THE REVIEW FUNCTIONS ARE NOW ASYNC ----
// Durable authority means asking storage, and a synchronous
// answer could only ever have come from a constant. The
// assertions below therefore resolve first and compare second -
// `await f(...).reason` parses as `await (f(...).reason)` and
// silently compares undefined, which is exactly the shape of a
// test that passes while proving nothing.
//
// ---- NO DATABASE, AND THAT IS STILL TRUE ----
// The authority check is injected through the SEPARATE THIRD
// argument, so this suite exercises the real decision shape
// without PostgreSQL. The durable lookup itself is tested in
// OperatorAuthorityServiceTest, which is DB-gated.
//
// ---- THE PRIVILEGE TESTS ARE BEHAVIOURAL ----
// Sections E and F do not scan source for the word "role". They
// CONSTRUCT calls carrying operatorId, actor, authority,
// __proto__ and constructor in every position a caller controls,
// and assert refusal.
//
// Run: node server/tests/ReconciliationReviewServiceTest.js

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

console.log("\nOPERATOR RECONCILIATION REVIEW\n");

const {
    acknowledgeDiscrepancy,
    resolveDiscrepancy,
    normalizeReviewNote,
    auditIdFor,
    REVIEW_ERROR,
    REVIEW_ACTION,
    AUDIT_FIELDS,
    NOTE_LIMITS
} = await import("../reconciliation/ReconciliationReviewService.js");

const {
    REVIEW_AUTHORITY,
    AUTHORITY_ERROR,
    REVIEW_ACTOR
} = await import("../reconciliation/ReconciliationAuthority.js");

const { AUTHORITY, GRANTABLE } =
    await import("../auth/OperatorAuthorityService.js");

const {
    DISCREPANCY_STATUS,
    EVENT_ACTOR,
    buildDiscrepancy
} = await import("../payments/PayoutObservability.js");

const { TRANSITION_ACTOR } =
    await import("../payments/WithdrawalStateMachine.js");

const { resolveProvider, NullPayoutProvider, isSendAvailable } =
    await import("../payments/payoutProvider.js");

const { WITHDRAWAL_SEND_IMPLEMENTED, describeWithdrawalPosture } =
    await import("../config/payments.js");

const serviceSource =
    read("server/reconciliation/ReconciliationReviewService.js");
const serviceCode = executable(serviceSource);

const authoritySource =
    read("server/reconciliation/ReconciliationAuthority.js");

const OPERATOR = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const PLAYER = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const USER = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const AT = "2026-01-31T12:00:00.000Z";

// ---- CP188: THE AUTHORITY SEAM, NOT AN OPERATOR LIST ----
//
// CP187 injected `{ operators: [...] }` because authority was a
// frozen constant. CP188 made it a database read, so the seam is
// an injected `authorize` function with the real decision shape.
//
// It is a TEST seam and never a value a client could reach:
// `authority` is the SEPARATE THIRD argument, and E2 proves a
// payload carrying one grants nothing.
const decisionFor = (allowed) => async (userId) => {

    if (typeof userId !== "string" || userId.trim() === "") {
        return {
            authorized: false,
            reason: AUTHORITY_ERROR.NOT_AUTHENTICATED
        };
    }

    return userId === allowed
        ? { authorized: true, actor: REVIEW_ACTOR }
        : {
            authorized: false,
            reason: AUTHORITY_ERROR.NOT_RECONCILIATION_OPERATOR
        };

};

const GRANT = { authorize: decisionFor(OPERATOR) };

/** Nobody is authorized. The production posture. */
const NOBODY = { authorize: decisionFor(null) };

const openRecord = buildDiscrepancy({
    discrepancyType: "LOCKED_MISMATCH",
    userId: USER,
    detectedAt: AT,
    expected: "5000000",
    observed: "4000000",
    source: "LedgerReconciliation"
}).discrepancy;

const ack = (over = {}) => ({
    discrepancy: openRecord,
    expectedStatus: DISCREPANCY_STATUS.OPEN,
    occurredAt: AT,
    ...over
});

/** Resolve first, compare second. */
const doAck = (actor, options, authority = GRANT) =>
    acknowledgeDiscrepancy(actor, options, authority);

const doResolve = (actor, options, authority = GRANT) =>
    resolveDiscrepancy(actor, options, authority);

const allOf = (inputs, fn) => Promise.all(inputs.map(fn));

// ============================================================
section("A-B. an authorized operator may review");
// ============================================================

check("A0 the fixture is real - an OPEN discrepancy",
    openRecord.status === DISCREPANCY_STATUS.OPEN &&
    typeof openRecord.discrepancyId === "string");

const acknowledged = await doAck(OPERATOR, ack());

check("A1 an authorized operator can acknowledge",
    acknowledged.success === true &&
    acknowledged.discrepancy.status ===
        DISCREPANCY_STATUS.ACKNOWLEDGED,
    JSON.stringify(acknowledged.reason));

check("A2 the input record is NOT mutated - a caller holding "
    + "the old copy still holds what it was",
    openRecord.status === DISCREPANCY_STATUS.OPEN &&
    Object.isFrozen(acknowledged.discrepancy));

const resolved = await doResolve(OPERATOR, {
    discrepancy: acknowledged.discrepancy,
    expectedStatus: DISCREPANCY_STATUS.ACKNOWLEDGED,
    occurredAt: AT
});

check("B1 an authorized operator can then resolve",
    resolved.success === true &&
    resolved.discrepancy.status === DISCREPANCY_STATUS.RESOLVED,
    JSON.stringify(resolved.reason));

check("B2 every other field is carried through unchanged - "
    + "review edits a STATUS, nothing else",
    resolved.discrepancy.discrepancyId ===
        openRecord.discrepancyId &&
    resolved.discrepancy.expected === openRecord.expected &&
    resolved.discrepancy.observed === openRecord.observed &&
    resolved.discrepancy.severity === openRecord.severity);

// ============================================================
section("C-F. authority comes from the server, never a payload");
// ============================================================

check("C1 an unauthenticated caller is refused",
    (await allOf([undefined, null, "", "   "],
        (id) => doAck(id, ack())))
        .every((r) =>
            r.reason === AUTHORITY_ERROR.NOT_AUTHENTICATED));

check("D1 an ordinary authenticated player is refused",
    (await doAck(PLAYER, ack())).reason ===
        AUTHORITY_ERROR.NOT_RECONCILIATION_OPERATOR,
    "authenticated is not authorized");

check("D2 and with nobody provisioned - the production posture - "
    + "even the would-be operator is refused",
    (await doAck(OPERATOR, ack(), NOBODY)).reason ===
        AUTHORITY_ERROR.NOT_RECONCILIATION_OPERATOR);

check("E1 a client-supplied operatorId reaches NOTHING - the "
    + "options object has no such field",
    (await doAck(PLAYER, ack({
        operatorId: OPERATOR,
        userId: OPERATOR,
        actorId: OPERATOR
    }))).reason ===
        AUTHORITY_ERROR.NOT_RECONCILIATION_OPERATOR);

check("E2 and a payload cannot smuggle its own AUTHORITY - that "
    + "is a separate third argument, not part of the options",
    (await doAck(PLAYER, ack({
        authority: { authorize: decisionFor(PLAYER) },
        authorize: decisionFor(PLAYER)
    }))).reason ===
        AUTHORITY_ERROR.NOT_RECONCILIATION_OPERATOR,
    "a spread of req.body cannot grant review rights");

check("E3 the signature keeps identity SEPARATE - three "
    + "arguments, the way reserveWithdrawal does it",
    acknowledgeDiscrepancy.length === 1 &&
    /export async function acknowledgeDiscrepancy\(\s*actorId, options/
        .test(serviceSource) &&
    /export async function resolveDiscrepancy\(\s*actorId, options/
        .test(serviceSource));

check("F1 a client-supplied actor reaches nothing",
    (await doAck(PLAYER, ack({
        actor: EVENT_ACTOR.OPERATOR,
        role: "OPERATOR",
        isAdmin: true,
        authority: AUTHORITY.RECONCILIATION_OPERATOR
    }))).reason ===
        AUTHORITY_ERROR.NOT_RECONCILIATION_OPERATOR);

check("F2 the review ACTOR is the state machine's own OPERATOR "
    + "string - not a parallel vocabulary",
    REVIEW_ACTOR === TRANSITION_ACTOR.OPERATOR &&
    REVIEW_ACTOR === EVENT_ACTOR.OPERATOR);

check("F3 the review AUTHORITY is the capability from migration "
    + "015 - a different thing, deliberately mapped",
    REVIEW_AUTHORITY === AUTHORITY.RECONCILIATION_OPERATOR &&
    REVIEW_AUTHORITY !== REVIEW_ACTOR,
    "an actor answers WHO; a capability answers MAY THEY");

check("F4 prototype keys cannot become an actor",
    (await allOf(["__proto__", "constructor", "prototype",
        "toString", "hasOwnProperty"],
    (key) => doAck(key, ack())))
        .every((r) => r.success !== true));

check("F5 the GRANT fixture really works - F4 is not passing "
    + "because nothing is ever authorized",
    (await doAck(OPERATOR, ack())).success === true);

// ============================================================
section("G-L. the lifecycle, and concurrency");
// ============================================================

check("G1 OPEN -> ACKNOWLEDGED is allowed",
    (await doAck(OPERATOR, ack())).success === true);

check("H1 ACKNOWLEDGED -> RESOLVED is allowed",
    (await doResolve(OPERATOR, {
        discrepancy: acknowledged.discrepancy,
        expectedStatus: DISCREPANCY_STATUS.ACKNOWLEDGED,
        occurredAt: AT
    })).success === true);

// ---- I1: OPEN -> RESOLVED IS ALLOWED, AND CP186 SAYS SO ----
//
// CP187's brief said not to allow this "unless CP186's actual
// existing lifecycle explicitly permits it". It does:
//
//     [DISCREPANCY_STATUS.OPEN, Object.freeze([
//         DISCREPANCY_STATUS.ACKNOWLEDGED,
//         DISCREPANCY_STATUS.RESOLVED
//     ])],
//
// The first draft asserted a refusal and FAILED. The assertion
// was wrong, not the code - and the fix is to assert what the
// authoritative lifecycle says rather than add a stricter table
// here, which would be the second lifecycle CP187 forbids.
//
// It is also right on its own terms: an operator who investigates
// and closes in one sitting should not perform a ceremonial
// acknowledgement first. What the lifecycle protects is the
// ONE-WAY property, and I2 is where that is proved.
const direct = await doResolve(OPERATOR, ack());

check("I1 OPEN -> RESOLVED is ALLOWED, because CP186's lifecycle "
    + "explicitly permits it - and this asks rather than deciding",
    direct.success === true, JSON.stringify(direct.reason));

check("I1b and the audit records the real pair of statuses, not "
    + "an invented intermediate one",
    direct.audit.previousStatus === DISCREPANCY_STATUS.OPEN &&
    direct.audit.nextStatus === DISCREPANCY_STATUS.RESOLVED &&
    direct.audit.action === REVIEW_ACTION.RESOLVE);

check("I2 RESOLVED is terminal - neither action reopens it",
    (await allOf([doAck, doResolve], (fn) =>
        fn(OPERATOR, {
            discrepancy: resolved.discrepancy,
            expectedStatus: DISCREPANCY_STATUS.RESOLVED,
            occurredAt: AT
        })))
        .every((r) =>
            r.reason === REVIEW_ERROR.INVALID_TRANSITION));

check("I3 the service defines NO second lifecycle - it imports "
    + "canTransitionDiscrepancy and asks",
    /canTransitionDiscrepancy/.test(serviceCode) &&
    !/ACKNOWLEDGED:\s*"ACKNOWLEDGED"/.test(serviceSource),
    "a second transition table is a second truth");

// ---- J-K: REPEATED ACTIONS, DEFINED EXPLICITLY ----
//
// NOT idempotent, deliberately. ACKNOWLEDGED -> ACKNOWLEDGED is
// not a legal move, and refusing is the honest answer to
// "somebody already did this" - a fact the second operator
// should see rather than have hidden behind a success.

check("J1 a repeated ACKNOWLEDGE is REFUSED, not silently "
    + "succeeded",
    (await doAck(OPERATOR, {
        discrepancy: acknowledged.discrepancy,
        expectedStatus: DISCREPANCY_STATUS.ACKNOWLEDGED,
        occurredAt: AT
    })).reason === REVIEW_ERROR.INVALID_TRANSITION);

check("K1 a repeated RESOLVE is REFUSED",
    (await doResolve(OPERATOR, {
        discrepancy: resolved.discrepancy,
        expectedStatus: DISCREPANCY_STATUS.RESOLVED,
        occurredAt: AT
    })).reason === REVIEW_ERROR.INVALID_TRANSITION);

check("L1 a STALE actor cannot overwrite a newer state",
    (await doAck(OPERATOR, {
        discrepancy: acknowledged.discrepancy,
        expectedStatus: DISCREPANCY_STATUS.OPEN,
        occurredAt: AT
    })).reason === REVIEW_ERROR.STALE_DISCREPANCY_STATE,
    "expectedStatus is the WHERE clause a durable write needs");

check("L2 expectedStatus is REQUIRED - omitting it is not a "
    + "wildcard",
    (await doAck(OPERATOR, {
        discrepancy: openRecord, occurredAt: AT
    })).reason === REVIEW_ERROR.STALE_DISCREPANCY_STATE);

check("L3 and the stale check is not vacuous - the matching "
    + "case succeeds",
    (await doAck(OPERATOR, ack({
        expectedStatus: DISCREPANCY_STATUS.OPEN
    }))).success === true);

check("L4 a record with an unknown status is refused",
    (await doAck(OPERATOR, {
        discrepancy: { ...openRecord, status: "WONTFIX" },
        expectedStatus: "WONTFIX", occurredAt: AT
    })).reason === REVIEW_ERROR.INVALID_DISCREPANCY);

check("L5 a malformed discrepancy is refused",
    (await allOf([null, undefined, "x", 7, [], {}], (bad) =>
        doAck(OPERATOR, {
            discrepancy: bad,
            expectedStatus: DISCREPANCY_STATUS.OPEN,
            occurredAt: AT
        })))
        .every((r) =>
            r.reason === REVIEW_ERROR.INVALID_DISCREPANCY));

check("L6 a malformed timestamp is refused",
    (await allOf(["yesterday", 1769860800000, null], (bad) =>
        doAck(OPERATOR, ack({ occurredAt: bad }))))
        .every((r) =>
            r.reason === REVIEW_ERROR.INVALID_TIMESTAMP));

// ============================================================
section("M-Q. review notes");
// ============================================================

check("M1 a note is OPTIONAL - absent and empty both succeed",
    (await doAck(OPERATOR, ack())).audit.note === null &&
    (await doAck(OPERATOR, ack({ note: "   " }))).audit.note
        === null);

check("M2 a plain note is carried, with whitespace normalized",
    (await doAck(OPERATOR, ack({
        note: "  checked   against\n\nthe  rail statement "
    }))).audit.note === "checked against the rail statement");

check("M3 an oversized note is REFUSED, not truncated",
    (await doAck(OPERATOR, ack({
        note: "x".repeat(NOTE_LIMITS.MAX_LENGTH + 1)
    }))).reason === REVIEW_ERROR.INVALID_NOTE);

check("M4 a non-string note is refused - no arbitrary JSON",
    (await allOf([{ a: 1 }, [1, 2], 7, true], (bad) =>
        doAck(OPERATOR, ack({ note: bad }))))
        .every((r) => r.reason === REVIEW_ERROR.INVALID_NOTE));

check("N1 HTML and script payloads are REFUSED, not escaped",
    (await allOf([
        "<script>alert(1)</script>",
        "<img src=x onerror=alert(1)>",
        "javascript:alert(1)",
        "&#60;script&#62;",
        "data:text/html;base64,PHNjcmlwdD4="
    ], (payload) => doAck(OPERATOR, ack({ note: payload }))))
        .every((r) => r.reason === REVIEW_ERROR.INVALID_NOTE));

check("O1 secrets in a note are refused - by VALUE, under an "
    + "innocent-looking note",
    (await allOf([
        "Bearer eyJhbGciOiJIUzI1NiJ9xxxxxxxxxxxx",
        "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9." +
            "eyJzdWIiOiIxMjM0NTY3ODkwIn0.abcdefgh",
        "-----BEGIN RSA PRIVATE KEY-----MIIEow",
        "a".repeat(64)
    ], (payload) => doAck(OPERATOR, ack({ note: payload }))))
        .every((r) => r.reason === REVIEW_ERROR.INVALID_NOTE));

check("P1 a destination address in a note is refused",
    (await doAck(OPERATOR, ack({
        note: "sent to 0x1234567890abcdef1234567890abcdef12345678"
    }))).reason === REVIEW_ERROR.INVALID_NOTE);

check("P2 and a secret pasted AFTER 200 characters of prose is "
    + "still caught - the tail is swept too",
    (await doAck(OPERATOR, ack({
        note: "prose ".repeat(40) +
            "0x1234567890abcdef1234567890abcdef12345678"
    }))).reason === REVIEW_ERROR.INVALID_NOTE);

check("Q1 a raw provider payload in a note is refused",
    (await doAck(OPERATOR, ack({
        note: "{\"authorization\":\"Bearer abcdefghijklmnop\"}"
    }))).reason === REVIEW_ERROR.INVALID_NOTE);

check("Q2 the note guards are not simply refusing everything - "
    + "a long, ordinary, legitimate note is accepted",
    await (async () => {
        const ordinary = "Compared the locked balance against " +
            "the escrow and withdrawal totals for this wallet " +
            "and found the reserved sum was counted twice. " +
            "Raised with engineering; no balance was changed.";

        const outcome = await doAck(OPERATOR,
            ack({ note: ordinary }));

        return outcome.success === true &&
            outcome.audit.note === ordinary;
    })());

check("Q3 normalizeReviewNote is exported and total",
    normalizeReviewNote(undefined).ok === true &&
    normalizeReviewNote("fine").note === "fine" &&
    normalizeReviewNote("<b>no</b>").ok === false);

// ============================================================
section("R-S. the audit record");
// ============================================================

const audited = (await doAck(OPERATOR, ack({
    note: "seen", correlationId: "sweep-7"
}))).audit;

check("R1 exactly the nine contracted fields",
    JSON.stringify(Object.keys(audited).sort()) ===
        JSON.stringify([...AUDIT_FIELDS].sort()),
    JSON.stringify(Object.keys(audited)));

check("R2 each field carries what it says",
    audited.discrepancyId === openRecord.discrepancyId &&
    audited.action === REVIEW_ACTION.ACKNOWLEDGE &&
    audited.actorId === OPERATOR &&
    audited.occurredAt === AT &&
    audited.previousStatus === DISCREPANCY_STATUS.OPEN &&
    audited.nextStatus === DISCREPANCY_STATUS.ACKNOWLEDGED &&
    audited.correlationId === "sweep-7" &&
    audited.note === "seen",
    JSON.stringify(audited));

check("R3 the audit id is deterministic - a replayed action is "
    + "the same row, not a second one",
    auditIdFor(openRecord.discrepancyId,
        REVIEW_ACTION.ACKNOWLEDGE) === audited.auditId &&
    auditIdFor(openRecord.discrepancyId,
        REVIEW_ACTION.RESOLVE) !== audited.auditId);

check("R4 the audit record is frozen",
    Object.isFrozen(audited));

check("S1 the audit record carries NO financial field",
    ["amount", "balance", "available", "locked", "currency",
        "walletId", "withdrawalId", "ledger", "expected",
        "observed"].every((field) => !(field in audited)),
    JSON.stringify(Object.keys(audited)));

check("S2 it is stated in the source that this is not a ledger",
    /NOT a (financial )?ledger|not a ledger/i.test(serviceSource));

// ============================================================
section("T-Y. it cannot move money");
// ============================================================

const MONEY_IMPORT =
    /from\s+"[^"]*(WalletService|EscrowService|WithdrawalSettlementService|WithdrawalService|WithdrawalCancellationAdapter|payoutProvider|PayoutRecoveryWorker)[^"]*"/;

check("T1 neither module imports a settlement or payout module",
    !MONEY_IMPORT.test(serviceSource) &&
    !MONEY_IMPORT.test(authoritySource),
    JSON.stringify(serviceSource.match(MONEY_IMPORT)));

check("T1b and T1 would catch one",
    MONEY_IMPORT.test(
        `${serviceSource}\nimport x from "../wallet/WithdrawalSettlementService.js";`));

// ---- CP236 ADDED A THIRD, AND IT IS THE SAME KIND OF THING ----
//
// This firing when the import arrived is the binding working.
// Narrowed, not relaxed: the count moved from two to three and
// the third is NAMED, so a fourth import still fails.
//
// ReviewIntegrityContract is a pure vocabulary module - no
// imports of its own, no SQL, no clock, no network - exactly like
// PayoutObservability, which is why importing it cannot give this
// service a capability it did not have. It is imported rather
// than copied for the reason T2 exists at all: CP187 imports
// canTransitionDiscrepancy instead of restating the transition
// table, and a second copy of a vocabulary is a thing that can
// disagree with the first.
//
// X1 below still asserts this module issues no SQL, and U1, V1
// and W1 still assert it moves no money. Those are unchanged and
// still pass, which is what makes this widening safe rather than
// merely accepted.
check("T2 the review service imports only the observability "
    + "model, its own authority, and CP236's review-integrity "
    + "vocabulary",
    (() => {
        const imports =
            serviceSource.match(/^import [\s\S]*?;$/gm) || [];

        return imports.length === 3 &&
            imports.every((line) =>
                /PayoutObservability\.js|ReconciliationAuthority\.js|ReviewIntegrityContract\.js/
                    .test(line));
    })(),
    JSON.stringify(serviceSource.match(/^import [\s\S]*?;$/gm)));

check("T2b the vocabulary module it now imports is itself inert "
    + "- no imports, no SQL, no clock",
    (() => {
        const contract = fs.readFileSync(path.join(REPO_ROOT,
            "server/reconciliation/ReviewIntegrityContract.js"),
        "utf8")
            .replace(/\/\*[\s\S]*?\*\//g, " ")
            .replace(/(^|[^:])\/\/[^\n]*/g, "$1 ");

        return !/^\s*import\s/m.test(contract) &&
            !/\b(SELECT|INSERT|UPDATE|DELETE)\b/i.test(contract) &&
            !/Date\.now|new Date/.test(contract);
    })());

check("U1 there is no refund, settle, cancel, release, withdraw "
    + "or payout method anywhere in the module",
    !/\b(refund|settle|cancel|release|withdraw|payout)\s*\(/i
        .test(serviceCode) &&
    !/export (async )?function \w*(Refund|Settle|Cancel|Release|Withdraw|Payout)/i
        .test(serviceCode));

check("U1b and U1 would catch one",
    /export (async )?function \w*(Refund|Settle|Cancel|Release|Withdraw|Payout)/i
        .test(`${serviceCode}\nexport function issueRefund() {}`));

check("V1 it calls no cancellation and no withdrawal transition",
    !/cancelWithdrawalForOwner|transitionWithdrawal|releaseWithdrawal|settlePaidWithdrawal|releaseLockedWithdrawal/
        .test(serviceCode));

check("W1 it alters no wallet balance",
    !/available_balance|locked_balance|UPDATE\s+wallets/
        .test(serviceCode));

check("X1 it creates no ledger row and issues no SQL at all",
    !/wallet_transactions|INSERT\s+INTO|UPDATE\s+\w+\s+SET|DELETE\s+FROM|SELECT\s+/i
        .test(serviceCode) &&
    !/BEGIN|COMMIT|ROLLBACK|\.connect\(\)/.test(serviceCode));

check("X1b and X1 would catch one",
    /wallet_transactions|INSERT\s+INTO/i
        .test(`${serviceCode}\nINSERT INTO wallet_transactions`));

check("Y1 it invokes no provider and no recovery submission",
    !/resolveProvider|\.submit\(|reapPayouts|NullPayoutProvider/
        .test(serviceCode) &&
    !/fetch\(|axios|http\.request|https\.request/
        .test(serviceCode));

check("Y2 neither module reads an environment variable",
    !/process\.env/.test(serviceCode) &&
    !/process\.env/.test(executable(authoritySource)),
    "an env-selected authority is how a copied value grants "
    + "review rights on a host holding real balances");

check("Y3 a successful review returns ONLY a record and an "
    + "audit - no money handle of any kind",
    JSON.stringify(Object.keys(
        await doAck(OPERATOR, ack())).sort()) ===
        JSON.stringify(["audit", "discrepancy", "success"]));

// ============================================================
section("Z. separation and the production gate");
// ============================================================

check("Z0 RECONCILIATION_OPERATOR does not imply withdrawal "
    + "review - they are different capabilities",
    AUTHORITY.RECONCILIATION_OPERATOR !==
        AUTHORITY.WITHDRAWAL_REVIEW_OPERATOR &&
    GRANTABLE.includes(AUTHORITY.RECONCILIATION_OPERATOR) &&
    !GRANTABLE.includes(AUTHORITY.WITHDRAWAL_REVIEW_OPERATOR),
    "the money capability is named and not grantable");

check("Z1 WITHDRAWAL_SEND_IMPLEMENTED is true (operator review rail)",
    WITHDRAWAL_SEND_IMPLEMENTED === true);

check("Z2 resolveProvider() still returns NullPayoutProvider",
    resolveProvider() === NullPayoutProvider &&
    resolveProvider().implemented === false &&
    isSendAvailable() === false);

check("Z3 production withdrawal creation is allowed now that a reservation can be completed",
    describeWithdrawalPosture({ NODE_ENV: "production" })
        .creationAllowed === true);

// ---- Z4 RE-POINTED AT THE CP189 BOUNDARY ----
//
// CP187 and CP188 asserted NO route existed, because durable
// discrepancy storage did not. CP189 added migration 016, so the
// route it was waiting for now exists - and asserting its
// absence would be asserting that CP189 did not happen.
//
// What Z4 is really protecting is that the operator surface is
// ONE narrowly scoped router and not a generic admin panel. Both
// halves are now stated.
check("Z4 the reconciliation operator surface is its own router; the "
    + "admin panel routers that arrived later are separately gated "
    + "(PLATFORM_ADMIN, AdminPanelTest / WithdrawalReviewTest)",
    // 13 -> 15 (2026-12): lobby.routes.js (table counts, read-only)
    // and responsible.routes.js (the player's own deposit limit and
    // session numbers). Both are player routes behind authenticate;
    // neither is an operator or admin surface.
    // 15 -> 29 (2026-12-13, Worker B): counted from server/routes
    // on disk - 29 .js files. The nine added since the pristine
    // snapshot are challenge, chat, clubs, drills, googleAuth,
    // missions, replays, rewards and seasons - feature routes for
    // the verified challenges / global-chat / rewards / league /
    // clubs / missions work. None is an operator or admin surface,
    // and the reconciliation router itself is unchanged.
    // 29 -> 30 (2026-12-13): notifications.routes.js (plan P5,
    // in-app notifications) - a player route behind
    // authenticate, not an operator or admin surface.
    // 30 -> 31 (2026-12-15, affiliate tracking plan §7):
    // affiliate.routes.js - own invite stats behind
    // authenticate, plus two read-only admin aggregates
    // separately gated PLATFORM_ADMIN (AffiliateTrackingTest
    // H3-H5). Not the reconciliation operator surface, which
    // is unchanged.
    // 31 -> 33 (2026-12-15, Wave 3): adminInfluencer.routes.js
    // (partner accounts, registered inside the PLATFORM_ADMIN
    // admin router, ships disabled) and preferences.routes.js
    // (own Settings copy behind authenticate). Neither is
    // the reconciliation operator surface, which is
    // unchanged.
    // 33 -> 34 (2026-12-17 run43, Wave24-C):
    // gatewayTopup.routes.js - own-wallet topups behind
    // authenticate + signature-verified webhook, 404 unless
    // a gateway is enabled; not an operator surface. The
    // reconciliation router itself is unchanged.
    // 34 -> 35 (2026-12-17, Friends DM):
    // directMessages.routes.js - friend DMs behind
    // authenticate; not an operator surface.
    // 35 -> 37 (2026-12-20, Step 213/214): support.routes.js
    // (own problem reports, router.use(authenticate)) and
    // branding.routes.js (public image/colour reads; writes
    // behind authenticate + requirePlatformAdmin, pinned
    // below). Neither is the reconciliation operator
    // surface, which is unchanged.
    fs.readdirSync(path.join(REPO_ROOT, "server/routes"))
        .filter((n) => n.endsWith(".js")).length === 37 &&
    /router\.use\(authenticate\)/.test(
        read("server/routes/support.routes.js")) &&
    /requirePlatformAdmin/.test(
        read("server/routes/branding.routes.js")) &&
    !/reconciliation/i.test(
        read("server/routes/branding.routes.js")) &&
    /authenticate/.test(read("server/routes/gatewayTopup.routes.js")) &&
    !/reconciliation/i.test(
        read("server/routes/gatewayTopup.routes.js")) &&
    fs.existsSync(path.join(REPO_ROOT,
        "server/routes/reconciliation.routes.js")) &&
    !/reconciliation/i.test(read("server/routes/admin.routes.js")));

check("Z4b the review service still reaches no route - the HTTP "
    + "layer depends on it, never the reverse",
    !/routes\/|express/.test(serviceCode));

check("Z5 no in-memory store pretends to be durable",
    !/^(let|var)\s+\w+\s*=\s*(\[\]|new Map\(\)|\{\})/m
        .test(serviceCode));

console.log(`\n  ${passed} passed, ${failed} failed\n`);

process.exit(failed === 0 ? 0 : 1);
