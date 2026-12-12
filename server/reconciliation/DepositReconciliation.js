// ============================================================
// DEPOSIT RECONCILIATION - CP217
// ============================================================
//
// Read-only detection of disagreement between the four records a
// deposit touches:
//
//   deposit_intents      what we promised one user
//   payment_events       what a provider claimed
//   wallet_transactions  the ledger row money moving wrote
//   wallets              the balance itself
//
// ---- IT MOVES NO MONEY, AND CANNOT ----
//
// This module imports no wallet service. Every statement it issues
// is a SELECT. There is no UPDATE, no INSERT against a money
// table, no credit, no reversal and no repair path - deliberately,
// and per CP217 Phase 11: reconciliation that can silently correct
// a balance is a second, unaudited way to move money.
//
// What it produces is FINDINGS. A human decides what they mean.
//
// ---- WHY DEPOSITS NEED THEIR OWN CHECKS ----
//
// The existing reconciliation is about withdrawals: money leaving,
// against a payout rail. Deposits fail in the opposite direction
// and in ways the withdrawal checks cannot see - an event credited
// with no ledger row behind it, an intent consumed by nothing, a
// ceilinged event nobody will ever retry.
//
// ---- THE CEILING IS WHY THIS EXISTS NOW ----
//
// CP217 bounded the recovery sweep at PAYMENT_EVENT_MAX_ATTEMPTS.
// A bounded loop is correct, but a row that has fallen out of it
// is invisible unless something looks: it stays FAILED forever
// with nobody retrying and nobody told. DEPOSIT_RETRY_EXHAUSTED
// below is the thing that looks.

import pool from "../config/database.js";

import {
    PAYMENT_EVENT_MAX_ATTEMPTS
} from "../payments/PaymentEventRecovery.js";


/**
 * Discrepancy codes this module can raise.
 *
 * Severities follow DISCREPANCY_SEVERITY in PayoutObservability:
 * CRITICAL means money may be wrong right now, WARNING means a
 * record disagrees with another, INFO means somebody should look.
 */
export const DEPOSIT_DISCREPANCY = Object.freeze({

    // An event says CREDITED and no ledger row carries its
    // identity. Either money moved without a record or a record
    // was lost. CRITICAL: this is the one that means a balance
    // may be wrong.
    DEPOSIT_CREDITED_WITHOUT_LEDGER:
        "DEPOSIT_CREDITED_WITHOUT_LEDGER",

    // A DEPOSIT ledger row exists whose external identity matches
    // no payment event. Money was credited by something outside
    // this path.
    DEPOSIT_LEDGER_WITHOUT_EVENT: "DEPOSIT_LEDGER_WITHOUT_EVENT",

    // Two ledger rows share one external payment identity. The
    // unique index in migration 007 should make this unreachable;
    // it is checked anyway, because the whole point of
    // reconciliation is to distrust the thing that cannot happen.
    DEPOSIT_DOUBLE_CREDIT: "DEPOSIT_DOUBLE_CREDIT",

    // An intent is CONSUMED and no event resolved to it.
    DEPOSIT_INTENT_CONSUMED_WITHOUT_EVENT:
        "DEPOSIT_INTENT_CONSUMED_WITHOUT_EVENT",

    // A credited event's amount differs from the ledger row it
    // produced. Exact-amount binding should make this impossible.
    DEPOSIT_AMOUNT_MISMATCH: "DEPOSIT_AMOUNT_MISMATCH",

    // The event is out of retries. Nobody is going to pick it up
    // again, so somebody has to be told it exists.
    DEPOSIT_RETRY_EXHAUSTED: "DEPOSIT_RETRY_EXHAUSTED",

    // An event credited to a user whose intent belonged to
    // somebody else. Should be unreachable - the credit reads the
    // user id OUT of the locked intent - and is checked because
    // cross-user attribution is the worst thing that can happen
    // here.
    DEPOSIT_USER_MISMATCH: "DEPOSIT_USER_MISMATCH"

});


export const DEPOSIT_SEVERITY = Object.freeze({
    [DEPOSIT_DISCREPANCY.DEPOSIT_CREDITED_WITHOUT_LEDGER]:
        "CRITICAL",
    [DEPOSIT_DISCREPANCY.DEPOSIT_LEDGER_WITHOUT_EVENT]: "CRITICAL",
    [DEPOSIT_DISCREPANCY.DEPOSIT_DOUBLE_CREDIT]: "CRITICAL",
    [DEPOSIT_DISCREPANCY.DEPOSIT_USER_MISMATCH]: "CRITICAL",
    [DEPOSIT_DISCREPANCY.DEPOSIT_AMOUNT_MISMATCH]: "CRITICAL",
    [DEPOSIT_DISCREPANCY.DEPOSIT_INTENT_CONSUMED_WITHOUT_EVENT]:
        "WARNING",
    [DEPOSIT_DISCREPANCY.DEPOSIT_RETRY_EXHAUSTED]: "WARNING"
});


/** The ledger `type` an external deposit writes. */
const LEDGER_DEPOSIT = "DEPOSIT";


/**
 * A BIGINT column as an exact decimal string, or null.
 *
 * node-postgres already returns BIGINT as a string; String() here
 * only makes that independent of a driver setting, and keeps the
 * value out of Number() where it could lose digits above 2^53.
 */
const decimalString = (value) =>
    value === null || value === undefined ? null : String(value);


/**
 * One finding, in the shape openDiscrepancy already accepts.
 *
 * ---- WHAT IS DELIBERATELY NOT IN IT ----
 *
 * No provider payload, no reference plaintext, no signature, no
 * address, no email, no username. A finding names IDs and
 * amounts; an operator who needs more reads the rows themselves,
 * under whatever authority they already have.
 *
 * `reference` in particular is never carried: it is the token a
 * payment rail would accept, and a discrepancy record is a far
 * easier thing to read than the table it came from.
 */
function finding(code, { userId = null, eventId = null,
    intentId = null, detail = null, key = null,
    ledgerEntryId = null, eventAmount = null, ledgerAmount = null,
    externalProvider = null, externalId = null, rowCount = null,
    eventUserId = null, intentUserId = null } = {}) {

    return Object.freeze({
        code,
        severity: DEPOSIT_SEVERITY[code] || "WARNING",
        userId,
        eventId,
        intentId,
        detail,
        // ---- CP639: STRUCTURED EVIDENCE FOR THE INCIDENT STORE ----
        //
        // Additive. Everything above is unchanged, and so is every
        // detail string: the incident store reads these fields
        // instead of parsing prose. All null where a finding does
        // not have them.
        //
        // ledgerEntryId     the wallet_transactions row (type 2)
        // eventAmount       payment_events.amount, as a decimal STRING
        // ledgerAmount      wallet_transactions.amount, as a decimal
        //                   STRING - never Number(): BIGINT can
        //                   exceed 2^53
        // externalProvider  the provider/external_id pair of a
        // externalId        double credit (type 3). INTERNAL: the
        //                   incident store hashes them for its key
        //                   and never shows them to an operator
        // rowCount          how many ledger rows share that pair
        // eventUserId       the user the event named (type 6)
        // intentUserId      the user the intent named (type 6)
        ledgerEntryId,
        eventAmount,
        ledgerAmount,
        externalProvider,
        externalId,
        rowCount,
        eventUserId,
        intentUserId,
        // CP257. Present only on the findings that name a
        // payment event as their durable subject. Null
        // everywhere else, which keeps the store's caller-key
        // branch unreachable for the findings that have a
        // wallet or a withdrawal to key on.
        key
    });

}


/**
 * Runs every deposit check. Read-only.
 *
 * Each check is a separate query rather than one large join: they
 * answer different questions, they can be read independently, and
 * a change to one cannot silently alter another. The cost is a
 * handful of round trips on a sweep that runs on a timer.
 *
 * @param {object} [options]
 * @param {object} [options.db] injectable pool
 * @param {number} [options.maxAttempts] the recovery ceiling
 * @returns {Promise<{findings: Array, checked: number}>}
 */
export async function reconcileDeposits({
    db = pool,
    maxAttempts = PAYMENT_EVENT_MAX_ATTEMPTS
} = {}) {

    const findings = [];
    let checked = 0;

    // ---- 1. CREDITED with no ledger row ----
    //
    // The ledger carries provider + external_id for an external
    // credit (migration 007), so the join is on the payment
    // identity rather than on a foreign key that does not exist.
    const orphanEvents = await db.query(
        `
        SELECT e.id, e.user_id, e.amount
        FROM payment_events e
        WHERE e.status = 'CREDITED'
        AND NOT EXISTS (
            SELECT 1
            FROM wallet_transactions t
            WHERE t.provider = e.provider
            AND t.external_id = e.external_id
            AND t.type = $1
        )
        `,
        [LEDGER_DEPOSIT]
    );

    checked += orphanEvents.rowCount;

    for (const row of orphanEvents.rows) {
        findings.push(finding(
            DEPOSIT_DISCREPANCY.DEPOSIT_CREDITED_WITHOUT_LEDGER,
            {
                userId: row.user_id,
                eventId: row.id,
                eventAmount: decimalString(row.amount)
            }));
    }

    // ---- 2. DEPOSIT ledger row with no event behind it ----
    //
    // `provider IS NOT NULL` matters: twelve of the fourteen
    // ledger writers are internal and carry NULL there, and an
    // internal DEPOSIT-typed row - a manual correction, a dev
    // credit - is not an external payment gone missing.
    const orphanLedger = await db.query(
        `
        SELECT t.id, t.user_id, t.amount
        FROM wallet_transactions t
        WHERE t.type = $1
        AND t.provider IS NOT NULL
        AND t.external_id IS NOT NULL
        AND NOT EXISTS (
            SELECT 1
            FROM payment_events e
            WHERE e.provider = t.provider
            AND e.external_id = t.external_id
        )
        `,
        [LEDGER_DEPOSIT]
    );

    checked += orphanLedger.rowCount;

    for (const row of orphanLedger.rows) {
        findings.push(finding(
            DEPOSIT_DISCREPANCY.DEPOSIT_LEDGER_WITHOUT_EVENT,
            {
                userId: row.user_id,
                detail: String(row.id),
                ledgerEntryId: row.id,
                ledgerAmount: decimalString(row.amount)
            }));
    }

    // ---- 3. one external payment, two ledger rows ----
    const doubled = await db.query(
        `
        SELECT provider, external_id, COUNT(*)::int AS n,
               MIN(user_id::text) AS any_user
        FROM wallet_transactions
        WHERE type = $1
        AND provider IS NOT NULL
        AND external_id IS NOT NULL
        GROUP BY provider, external_id
        HAVING COUNT(*) > 1
        `,
        [LEDGER_DEPOSIT]
    );

    checked += doubled.rowCount;

    for (const row of doubled.rows) {
        findings.push(finding(
            DEPOSIT_DISCREPANCY.DEPOSIT_DOUBLE_CREDIT,
            {
                userId: row.any_user,
                detail: `${row.n} rows for one external payment`,
                externalProvider: row.provider,
                externalId: row.external_id,
                rowCount: row.n
            }));
    }

    // ---- 4. consumed intent, no event ----
    const consumedOrphans = await db.query(
        `
        SELECT i.id, i.user_id
        FROM deposit_intents i
        WHERE i.status = 'CONSUMED'
        AND NOT EXISTS (
            SELECT 1
            FROM payment_events e
            WHERE e.deposit_intent_id = i.id
        )
        `
    );

    checked += consumedOrphans.rowCount;

    for (const row of consumedOrphans.rows) {
        findings.push(finding(
            DEPOSIT_DISCREPANCY
                .DEPOSIT_INTENT_CONSUMED_WITHOUT_EVENT,
            { userId: row.user_id, intentId: row.id }));
    }

    // ---- 5. credited amount disagrees with the ledger ----
    //
    // Compared in SQL, where both sides are BIGINT. Pulling them
    // into JavaScript to compare would put two values that may
    // exceed 2^53 through Number().
    const amountMismatch = await db.query(
        `
        SELECT e.id, e.user_id, e.amount AS event_amount,
               t.amount AS ledger_amount
        FROM payment_events e
        JOIN wallet_transactions t
          ON t.provider = e.provider
         AND t.external_id = e.external_id
         AND t.type = $1
        WHERE e.status = 'CREDITED'
        AND e.amount <> t.amount
        `,
        [LEDGER_DEPOSIT]
    );

    checked += amountMismatch.rowCount;

    for (const row of amountMismatch.rows) {
        findings.push(finding(
            DEPOSIT_DISCREPANCY.DEPOSIT_AMOUNT_MISMATCH,
            {
                userId: row.user_id,
                eventId: row.id,
                detail: `event=${row.event_amount} `
                    + `ledger=${row.ledger_amount}`,
                eventAmount: decimalString(row.event_amount),
                ledgerAmount: decimalString(row.ledger_amount)
            }));
    }

    // ---- 6. credited to a user the intent did not name ----
    const userMismatch = await db.query(
        `
        SELECT e.id, e.user_id AS event_user,
               i.user_id AS intent_user
        FROM payment_events e
        JOIN deposit_intents i ON i.id = e.deposit_intent_id
        WHERE e.status = 'CREDITED'
        AND e.user_id IS DISTINCT FROM i.user_id
        `
    );

    checked += userMismatch.rowCount;

    for (const row of userMismatch.rows) {
        findings.push(finding(
            DEPOSIT_DISCREPANCY.DEPOSIT_USER_MISMATCH,
            {
                userId: row.intent_user,
                eventId: row.id,
                detail: "event user differs from intent user",
                eventUserId: row.event_user,
                intentUserId: row.intent_user
            }));
    }

    // ---- 7. out of retries, and nobody is coming ----
    //
    // The predicate is the EXACT complement of the sweep's claim
    // predicate: retryable status, at or past the ceiling. A row
    // matching this is one the sweep will never select again.
    const exhausted = await db.query(
        `
        SELECT id, user_id, attempt_count
        FROM payment_events
        WHERE status = ANY(ARRAY['RECEIVED', 'FAILED'])
        AND attempt_count >= $1::int
        `,
        [maxAttempts]
    );

    checked += exhausted.rowCount;

    for (const row of exhausted.rows) {
        findings.push(finding(
            DEPOSIT_DISCREPANCY.DEPOSIT_RETRY_EXHAUSTED,
            {
                // ---- CP257: NAMED BY EVENT, AND BY NOTHING ELSE
                //
                // This used to read `userId: row.user_id`. On an
                // exhausted event that is ALWAYS null - the row
                // never reached CREDITED, so no beneficiary was
                // ever resolved out of the locked intent - and
                // CP255's K5 was silently filtering on it and
                // matching nothing. CP256 found that and re-keyed
                // the assertion to the event.
                //
                // Passing a column that is structurally null was
                // the thing that made the mistake available, so
                // it is gone. Migration 033's shape CHECK now
                // refuses a deposit finding that names a user at
                // all, which turns "it happens to be null" into
                // "it cannot be anything else".
                userId: null,
                eventId: row.id,
                // CP257. The deterministic key. A payment event
                // is neither a wallet nor a withdrawal, so
                // `discrepancyIdFor` cannot build one - the same
                // wall CP235 and CP245 hit, answered the same
                // way. Same event next sweep, same key, so the
                // live-finding index collapses it instead of
                // opening a second row.
                key: "discrepancy::payment_event::" + row.id +
                    "::" +
                    DEPOSIT_DISCREPANCY.DEPOSIT_RETRY_EXHAUSTED,
                detail: `${row.attempt_count} attempts, ceiling `
                    + `${maxAttempts}`
            }));
    }

    return { findings, checked };

}


// ============================================================
// BOUNDED DETECTION - CP656
// ============================================================
//
// A second, ADDITIVE way to run the same seven detectors:
// reconcileDepositsBounded. reconcileDeposits above is unchanged and
// still unbounded; nothing calls either in production.
//
// ---- WHAT IT ADDS ----
//
//   1. Every detector is bounded by an EXPLICIT limit n: its query ends
//      `ORDER BY <total order> LIMIT n+1`. The order ends in a UNIQUE
//      tie-breaker, so the first n rows are the same on every run over
//      unchanged data. If n+1 rows come back, the detector OVERFLOWED:
//      the first n are kept, the extra row is discarded (it only proves
//      that more exist), and the overflow is reported by detector name.
//   2. All seven run in ONE READ ONLY REPEATABLE READ transaction, so
//      they see one snapshot.
//   3. Each detector runs behind its own SAVEPOINT. A failed query puts
//      the transaction in an aborted state until it is rolled back to
//      its savepoint; that is what lets the detectors after it still
//      run, and what lets the ones before it keep their findings. A
//      failure is recorded BY NAME. If the rollback to the savepoint
//      itself fails the transaction is unusable: the detectors not yet
//      run are reported NOT_RUN, never skipped silently.
//
// ---- WHAT IT DOES NOT CHANGE ----
//
// The SELECT lists, the predicates and the finding shapes are the
// unbounded detectors', so amounts stay exact BIGINT decimal strings
// and ids, users and incident identities are identical. Only ordering
// and the limit are added.
//
// ---- WHAT IT NEVER CLAIMS ----
//
// A capped detection is NOT exhaustive. `detection.complete` is true
// only when every detector ran AND none overflowed. A detector that
// overflowed reports the first n findings in a fixed order: with a
// persistent backlog larger than n the same oldest n are returned every
// run and the rest are not seen (no anti-join is attempted here). The
// result therefore says INCOMPLETE and names the detector; it is never
// CLEAN while anything is missing, and an empty findings list from a
// run that did not complete means nothing.

/** The seven detectors, in the order they run. */
export const BOUNDED_DETECTORS = Object.freeze([
    "CREDITED_WITHOUT_LEDGER",
    "LEDGER_WITHOUT_EVENT",
    "DOUBLE_CREDIT",
    "INTENT_CONSUMED_WITHOUT_EVENT",
    "AMOUNT_MISMATCH",
    "USER_MISMATCH",
    "RETRY_EXHAUSTED"
]);

/** What detection reports when a detector overflowed. */
export const DETECTION_CAP = "DETECTION_CAP";

/** How a detection ended. */
export const DETECTION_OUTCOME = Object.freeze({
    COMPLETE: "COMPLETE",
    INCOMPLETE: "INCOMPLETE",
    DETECTION_FAILED: "DETECTION_FAILED"
});

/** Why a detector produced nothing. */
export const DETECTOR_FAILURE = Object.freeze({
    QUERY_FAILED: "QUERY_FAILED",
    NOT_RUN: "NOT_RUN",
    CONNECT_FAILED: "CONNECT_FAILED",
    TRANSACTION_FAILED: "TRANSACTION_FAILED"
});

// A positive INTEGER that still fits LIMIT n+1 in a 32-bit parameter.
const MAX_DETECTOR_LIMIT = 2_147_483_646;

/**
 * The limits for all seven detectors, validated. Every detector needs
 * its OWN explicit positive integer: there are no defaults, no missing
 * names and no extra ones.
 *
 * @returns {{ok: true, limits: object} | {ok: false, message: string}}
 */
export function screenDetectorLimits(limits) {

    if (limits === null || typeof limits !== "object" ||
        Array.isArray(limits)) {
        return { ok: false,
            message: "limits must be an object with one limit per detector" };
    }

    const given = Object.keys(limits);

    for (const name of BOUNDED_DETECTORS) {

        const value = limits[name];

        if (typeof value !== "number" || !Number.isSafeInteger(value) ||
            value <= 0 || value > MAX_DETECTOR_LIMIT) {
            return { ok: false,
                message: `limits.${name} must be supplied as a positive ` +
                    `integer no larger than ${MAX_DETECTOR_LIMIT}` };
        }

    }

    const extra = given.filter((name) => !BOUNDED_DETECTORS.includes(name));

    if (extra.length > 0) {
        return { ok: false,
            message: `limits names an unknown detector: ${extra[0]}` };
    }

    return { ok: true, limits: { ...limits } };

}

/** One explicit limit for every detector (a convenience, not a default). */
export function uniformDetectorLimits(limit) {
    return Object.fromEntries(
        BOUNDED_DETECTORS.map((name) => [name, limit]));
}

// The seven bounded queries. `$n` placeholders carry every value; the
// limit parameter is always n + 1.
const BOUNDED_SPECS = Object.freeze([
    {
        name: "CREDITED_WITHOUT_LEDGER",
        sql: `
            SELECT e.id, e.user_id, e.amount
            FROM payment_events e
            WHERE e.status = 'CREDITED'
            AND NOT EXISTS (
                SELECT 1
                FROM wallet_transactions t
                WHERE t.provider = e.provider
                AND t.external_id = e.external_id
                AND t.type = $1
            )
            ORDER BY e.created_at ASC, e.id ASC
            LIMIT $2::int
        `,
        args: (limit) => [LEDGER_DEPOSIT, limit + 1],
        map: (row) => finding(
            DEPOSIT_DISCREPANCY.DEPOSIT_CREDITED_WITHOUT_LEDGER,
            {
                userId: row.user_id,
                eventId: row.id,
                eventAmount: decimalString(row.amount)
            })
    },
    {
        name: "LEDGER_WITHOUT_EVENT",
        sql: `
            SELECT t.id, t.user_id, t.amount
            FROM wallet_transactions t
            WHERE t.type = $1
            AND t.provider IS NOT NULL
            AND t.external_id IS NOT NULL
            AND NOT EXISTS (
                SELECT 1
                FROM payment_events e
                WHERE e.provider = t.provider
                AND e.external_id = t.external_id
            )
            ORDER BY t.created_at ASC, t.id ASC
            LIMIT $2::int
        `,
        args: (limit) => [LEDGER_DEPOSIT, limit + 1],
        map: (row) => finding(
            DEPOSIT_DISCREPANCY.DEPOSIT_LEDGER_WITHOUT_EVENT,
            {
                userId: row.user_id,
                detail: String(row.id),
                ledgerEntryId: row.id,
                ledgerAmount: decimalString(row.amount)
            })
    },
    {
        name: "DOUBLE_CREDIT",
        sql: `
            SELECT provider, external_id, COUNT(*)::int AS n,
                   MIN(user_id::text) AS any_user
            FROM wallet_transactions
            WHERE type = $1
            AND provider IS NOT NULL
            AND external_id IS NOT NULL
            GROUP BY provider, external_id
            HAVING COUNT(*) > 1
            ORDER BY provider ASC, external_id ASC
            LIMIT $2::int
        `,
        args: (limit) => [LEDGER_DEPOSIT, limit + 1],
        map: (row) => finding(
            DEPOSIT_DISCREPANCY.DEPOSIT_DOUBLE_CREDIT,
            {
                userId: row.any_user,
                detail: `${row.n} rows for one external payment`,
                externalProvider: row.provider,
                externalId: row.external_id,
                rowCount: row.n
            })
    },
    {
        name: "INTENT_CONSUMED_WITHOUT_EVENT",
        sql: `
            SELECT i.id, i.user_id
            FROM deposit_intents i
            WHERE i.status = 'CONSUMED'
            AND NOT EXISTS (
                SELECT 1
                FROM payment_events e
                WHERE e.deposit_intent_id = i.id
            )
            ORDER BY i.created_at ASC, i.id ASC
            LIMIT $1::int
        `,
        args: (limit) => [limit + 1],
        map: (row) => finding(
            DEPOSIT_DISCREPANCY.DEPOSIT_INTENT_CONSUMED_WITHOUT_EVENT,
            { userId: row.user_id, intentId: row.id })
    },
    {
        name: "AMOUNT_MISMATCH",
        sql: `
            SELECT e.id, e.user_id, e.amount AS event_amount,
                   t.amount AS ledger_amount
            FROM payment_events e
            JOIN wallet_transactions t
              ON t.provider = e.provider
             AND t.external_id = e.external_id
             AND t.type = $1
            WHERE e.status = 'CREDITED'
            AND e.amount <> t.amount
            ORDER BY e.created_at ASC, e.id ASC, t.id ASC
            LIMIT $2::int
        `,
        args: (limit) => [LEDGER_DEPOSIT, limit + 1],
        map: (row) => finding(
            DEPOSIT_DISCREPANCY.DEPOSIT_AMOUNT_MISMATCH,
            {
                userId: row.user_id,
                eventId: row.id,
                detail: `event=${row.event_amount} `
                    + `ledger=${row.ledger_amount}`,
                eventAmount: decimalString(row.event_amount),
                ledgerAmount: decimalString(row.ledger_amount)
            })
    },
    {
        name: "USER_MISMATCH",
        sql: `
            SELECT e.id, e.user_id AS event_user,
                   i.user_id AS intent_user
            FROM payment_events e
            JOIN deposit_intents i ON i.id = e.deposit_intent_id
            WHERE e.status = 'CREDITED'
            AND e.user_id IS DISTINCT FROM i.user_id
            ORDER BY e.created_at ASC, e.id ASC
            LIMIT $1::int
        `,
        args: (limit) => [limit + 1],
        map: (row) => finding(
            DEPOSIT_DISCREPANCY.DEPOSIT_USER_MISMATCH,
            {
                userId: row.intent_user,
                eventId: row.id,
                detail: "event user differs from intent user",
                eventUserId: row.event_user,
                intentUserId: row.intent_user
            })
    },
    {
        name: "RETRY_EXHAUSTED",
        sql: `
            SELECT id, user_id, attempt_count
            FROM payment_events
            WHERE status = ANY(ARRAY['RECEIVED', 'FAILED'])
            AND attempt_count >= $1::int
            ORDER BY received_at ASC, id ASC
            LIMIT $2::int
        `,
        args: (limit, maxAttempts) => [maxAttempts, limit + 1],
        map: (row, maxAttempts) => finding(
            DEPOSIT_DISCREPANCY.DEPOSIT_RETRY_EXHAUSTED,
            {
                userId: null,
                eventId: row.id,
                key: "discrepancy::payment_event::" + row.id +
                    "::" +
                    DEPOSIT_DISCREPANCY.DEPOSIT_RETRY_EXHAUSTED,
                detail: `${row.attempt_count} attempts, ceiling `
                    + `${maxAttempts}`
            })
    }
]);

/**
 * Runs the seven detectors, bounded (see the header above).
 *
 * @param {object} options
 * @param {object} options.limits one explicit positive integer per
 *        detector - see screenDetectorLimits; REQUIRED
 * @param {object} [options.db] must provide connect()
 * @param {number} [options.maxAttempts] the recovery ceiling
 * @returns {Promise<{findings: Array, checked: number, detection: {
 *     outcome: string, complete: boolean, limit: string|null,
 *     failed: string[], overflowed: string[], detectorsRun: number,
 *     detectorsTotal: number, detectors: object}}>}
 * @throws {RangeError} missing or invalid limits
 * @throws {TypeError} a db without connect()
 */
export async function reconcileDepositsBounded({
    db = pool,
    limits,
    maxAttempts = PAYMENT_EVENT_MAX_ATTEMPTS
} = {}) {

    const screened = screenDetectorLimits(limits);

    if (!screened.ok) {
        throw new RangeError(screened.message);
    }

    if (!db || typeof db.connect !== "function") {
        throw new TypeError("db must provide connect()");
    }

    const detectors = {};

    for (const name of BOUNDED_DETECTORS) {
        detectors[name] = {
            ok: false, returned: 0, overflow: false,
            limit: screened.limits[name],
            failure: DETECTOR_FAILURE.NOT_RUN
        };
    }

    const findings = [];
    let checked = 0;

    let client = null;
    let discard = null;
    let usable = false;

    try {
        client = await db.connect();
    } catch {
        for (const name of BOUNDED_DETECTORS) {
            detectors[name].failure = DETECTOR_FAILURE.CONNECT_FAILED;
        }
    }

    if (client !== null) {

        try {

            await client.query(
                "BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ, " +
                "READ ONLY");
            usable = true;

        } catch (error) {

            discard = error instanceof Error
                ? error : new Error("BEGIN failed");

            for (const name of BOUNDED_DETECTORS) {
                detectors[name].failure =
                    DETECTOR_FAILURE.TRANSACTION_FAILED;
            }

        }

        for (let index = 0; usable && index < BOUNDED_SPECS.length;
            index += 1) {

            const spec = BOUNDED_SPECS[index];
            const limit = screened.limits[spec.name];
            const savepoint = `deposit_detector_${index + 1}`;

            try {

                await client.query(`SAVEPOINT ${savepoint}`);

                const result = await client.query(
                    spec.sql, spec.args(limit, maxAttempts));

                const rows = result.rows;
                const kept = rows.slice(0, limit);
                const mapped = kept.map((row) =>
                    spec.map(row, maxAttempts));

                await client.query(`RELEASE SAVEPOINT ${savepoint}`);

                // Only after the savepoint released cleanly: a detector
                // contributes findings only if it finished cleanly.
                findings.push(...mapped);
                checked += kept.length;

                detectors[spec.name] = {
                    ok: true,
                    returned: kept.length,
                    overflow: rows.length > limit,
                    limit,
                    failure: null
                };

            } catch {

                detectors[spec.name].failure = DETECTOR_FAILURE.QUERY_FAILED;

                try {
                    await client.query(`ROLLBACK TO SAVEPOINT ${savepoint}`);
                } catch (error) {
                    // The transaction cannot be continued. The detectors
                    // after this one are reported NOT_RUN, and the
                    // connection is discarded.
                    discard = error instanceof Error
                        ? error : new Error("ROLLBACK TO SAVEPOINT failed");
                    usable = false;
                }

            }

        }

        if (client !== null) {

            try {
                await client.query("ROLLBACK");
            } catch (error) {
                discard = discard ?? (error instanceof Error
                    ? error : new Error("ROLLBACK failed"));
            }

            client.release(discard ?? undefined);

        }

    }

    const failed = BOUNDED_DETECTORS.filter((n) => !detectors[n].ok);
    const overflowed = BOUNDED_DETECTORS.filter(
        (n) => detectors[n].ok && detectors[n].overflow);
    const detectorsRun = BOUNDED_DETECTORS.length - failed.length;
    const complete = failed.length === 0 && overflowed.length === 0;

    return {
        findings,
        checked,
        detection: {
            outcome: detectorsRun === 0
                ? DETECTION_OUTCOME.DETECTION_FAILED
                : complete
                    ? DETECTION_OUTCOME.COMPLETE
                    : DETECTION_OUTCOME.INCOMPLETE,
            complete,
            limit: overflowed.length > 0 ? DETECTION_CAP : null,
            failed,
            overflowed,
            detectorsRun,
            detectorsTotal: BOUNDED_DETECTORS.length,
            detectors
        }
    };

}

export default reconcileDeposits;
