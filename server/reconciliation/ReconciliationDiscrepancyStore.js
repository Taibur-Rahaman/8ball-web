import pool from "../config/database.js";

import {
    DISCREPANCY_STATUS,
    DISCREPANCY_SEVERITY,
    discrepancyIdFor,
    severityFor
} from "../payments/PayoutObservability.js";

// CP195. The audit insert runs on THIS module's transaction
// client, so the SQL lives in its own module while the atomicity
// stays here - where the BEGIN is. See applyReviewTransition.
import {
    recordReviewAudit
} from "./ReconciliationAuditStore.js";

// ============================================================
// DISCREPANCY STORE - THE REPORT, DURABLY
// ============================================================
//
// CP189. Migration 016's table, and the only code that writes it.
//
// ---- WHAT IT MAY DO ----
// Open a discrepancy, read one, list them with bounded filters,
// and move one through CP186's lifecycle.
//
// ---- WHAT IT MAY NOT DO, AND CANNOT ----
// Settle a match, move a wallet, touch an escrow, submit a
// payout, call a provider, or make an HTTP request. It imports
// none of those modules and issues SQL against exactly one
// table. A reconciliation record is a report about money; it is
// never an instruction to move any.
//
// ---- DETECTION IS READ-ONLY; THIS IS THE ONLY WRITE ----
// LedgerReconciliation stays exactly as it is - WalletLedger
// HardeningTest M1-M9 prove it issues no UPDATE, INSERT or
// DELETE, and CP189 does not touch it. The caller passes its
// FINDINGS here. The detector still writes nothing.

/** Stable codes. Safe to return to an authenticated operator. */
export const STORE_ERROR = Object.freeze({
    INVALID_DISCREPANCY: "INVALID_DISCREPANCY",
    DISCREPANCY_NOT_FOUND: "DISCREPANCY_NOT_FOUND",
    INVALID_STATUS: "INVALID_STATUS",
    STALE_DISCREPANCY_STATE: "STALE_DISCREPANCY_STATE",
    INVALID_TRANSITION: "INVALID_TRANSITION",
    INVALID_ACTOR: "INVALID_ACTOR"
});

/** Bounds on the listing endpoint. */
export const LIST_LIMITS = Object.freeze({
    DEFAULT_PAGE_SIZE: 50,
    MAX_PAGE_SIZE: 200
});

/**
 * How a recording run ended.
 *
 * ---- CP190: A STORAGE OUTAGE USED TO LOOK LIKE A CLEAN RUN ----
 *
 * CP189 returned { opened, seen, skipped } and counted BOTH
 * causes of a non-write into `skipped`:
 *
 *   a finding this model cannot name   deterministic. It will be
 *                                      refused again next sweep
 *                                      and forever. Nothing is
 *                                      lost because there was
 *                                      nothing storable.
 *
 *   PostgreSQL threw                   transient. A real finding
 *                                      about real money was
 *                                      detected and is NOT
 *                                      durable. The next sweep
 *                                      will re-detect it.
 *
 * Those are opposite facts and the summary gave them the same
 * number. Worse, the caller's only log line was gated on
 * `opened > 0`, so a total outage - every finding failing to
 * store - printed NOTHING and returned a summary byte-identical
 * to a run in which every finding was malformed.
 *
 * That is a detector that fails open: the reconciliation sweep
 * whose entire purpose is to notice that money disagrees with its
 * ledger could lose every finding it made and say nothing.
 *
 * So `failed` is counted separately and the run states its own
 * outcome. The rule is one line and it is the important one:
 *
 *     failed > 0  =>  PERSISTENCE_FAILURE, whatever else is true
 *
 * A run that stored nine of ten findings is NOT a success with a
 * footnote. It is a run whose result is not durable.
 */
export const RECONCILIATION_OUTCOME = Object.freeze({
    /** Nothing to store. The sweep found no discrepancy. */
    CLEAN: "CLEAN",

    /** Findings existed and every one of them is now durable. */
    FINDINGS_PRESENT: "FINDINGS_PRESENT",

    /** At least one finding could not be stored. Not clean. */
    PERSISTENCE_FAILURE: "PERSISTENCE_FAILURE"
});

const UUID_SHAPE =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const nonEmpty = (value) =>
    typeof value === "string" && value.trim() !== "";

/**
 * Is this a well-formed discrepancy id?
 *
 * ---- CHECKED BEFORE POSTGRESQL SEES IT ----
 * CP180.5c.1 is the checkpoint that learned why: an id of the
 * wrong shape makes `WHERE id = $1` raise 22P02 rather than
 * return no rows, and a raised error is not a refusal - it
 * surfaces as a 500 where the honest answer is a 400. Every
 * public entry point below validates the shape first, so no
 * malformed id ever reaches the database.
 */
export function isDiscrepancyId(value) {
    return typeof value === "string" && UUID_SHAPE.test(value);
}

/** The columns a caller may ever see. No secrets exist to omit. */
const PUBLIC_COLUMNS = `
    id,
    discrepancy_key,
    discrepancy_type,
    severity,
    status,
    subject_user_id,
    subject_withdrawal_id,
    -- CP235. Null for a ledger finding; migration 023's CHECK
    -- makes the two shapes mutually exclusive, so a reader can
    -- tell which kind of finding this is from these three
    -- columns alone.
    subject_approval_id,
    drift_code,
    drift_direction,
    -- CP245. Null for a ledger or an approval finding. A
    -- control-plane finding names a lifecycle artifact, which
    -- is none of the other three subjects, so migration 032's
    -- shape CHECK keeps all THREE shapes mutually exclusive
    -- rather than only the first two.
    subject_control_plane_id,
    subject_control_plane_kind,
    -- CP257. Null for every other shape. A deposit finding
    -- names a payment event and NOTHING else - not even a
    -- user, because an uncredited event has no beneficiary and
    -- CP255 K5d recorded what happens when a filter assumes it
    -- does. Migration 033's shape CHECK keeps all FOUR shapes
    -- mutually exclusive.
    subject_payment_event_id,
    expected_value,
    observed_value,
    source,
    correlation_id,
    opened_at,
    last_observed_at,
    observation_count,
    acknowledged_at,
    acknowledged_by,
    acknowledgement_note,
    resolved_at,
    resolved_by,
    resolution_note,
    -- CP236. Why the finding was CLOSED, from migration 024's
    -- closed vocabulary. Null for every row closed before that
    -- migration and for a ledger finding, which keeps CP189's
    -- shape. It is a record, never an authorization: nothing in
    -- this repository branches on it.
    resolution_reason,
    created_at,
    updated_at
`;

/**
 * Records one finding, or recognises it as already live.
 *
 * ---- THE DATABASE IS THE DUPLICATE BARRIER ----
 *
 * Not a SELECT-then-INSERT, which is a race two concurrent
 * sweeps both lose. This INSERTs and lets the partial unique
 * index refuse the second one, then treats 23505 as "already
 * open" and bumps the observation counters instead.
 *
 * `ON CONFLICT` is deliberately NOT used: the index is PARTIAL
 * (`WHERE status <> 'RESOLVED'`), and an ON CONFLICT inference
 * on a partial index requires restating its predicate in every
 * caller. Catching the violation by index NAME keeps the
 * predicate in one place - the migration - and matches how
 * createDestination and reserveWithdrawal already handle theirs.
 *
 * @param {object} finding a LedgerReconciliation entry
 * @param {object} [context] { source, correlationId, db }
 * @returns {Promise<{success: boolean, reason?: string,
 *                    created?: boolean, discrepancy?: object}>}
 */
export async function openDiscrepancy(finding, {
    source = "LedgerReconciliation",
    correlationId = null,
    db = pool
} = {}) {

    if (!finding || typeof finding !== "object") {
        return {
            success: false,
            reason: STORE_ERROR.INVALID_DISCREPANCY
        };
    }

    const discrepancyType = finding.code;
    const subjectUserId = finding.userId || null;
    const subjectWithdrawalId = finding.withdrawalId || null;

    // ---- CP235: A THIRD KIND OF SUBJECT ----
    //
    // CP186's identity names a withdrawal or a wallet, and an
    // approval is neither - so `discrepancyIdFor` returned null
    // and this function refused every approval finding outright.
    //
    // CP235 supplies its own deterministic key rather than
    // teaching CP186's function a third subject shape, because
    // the key it needs also carries a DIRECTION, and widening
    // the payout identity to know about approval directions
    // would make one function answer two unrelated questions.
    //
    // The supplied key is validated, not trusted: it has to be
    // the `discrepancy::` shape and it has to come with the
    // approval columns migration 023's CHECK requires.
    const subjectApprovalId = finding.approvalId || null;
    const driftCode = finding.driftCode || null;
    const driftDirection = finding.direction || null;

    // ---- CP245: THE THIRD SUBJECT SHAPE ----
    //
    // Read the same way as CP235's: from the finding, and
    // validated below rather than trusted. A control-plane
    // finding arrives already screened by
    // ControlPlaneRecoveryContract, which is where its severity
    // and its key are DERIVED - this function's job is to store
    // what it is given, and migration 032's CHECK and trigger
    // are what refuse a shape that does not hold together.
    const subjectControlPlaneId =
        finding.controlPlaneId || null;
    const subjectControlPlaneKind =
        finding.controlPlaneKind || null;

    // ---- CP257: THE FIFTH SUBJECT SHAPE ----
    //
    // CP255 and CP256 established, by calling this function,
    // that a deposit finding could not be stored: a payment
    // event is neither a wallet nor a withdrawal, so
    // `discrepancyIdFor` returned null and every
    // DEPOSIT_RETRY_EXHAUSTED finding was refused
    // INVALID_DISCREPANCY. They recorded the gap and widened
    // nothing, exactly as CP244 did before CP245.
    //
    // This is the widening, read the same way as CP235's and
    // CP245's: from the finding, and VALIDATED below rather
    // than trusted. Migration 033's shape CHECK and foreign
    // key are what refuse a shape that does not hold together
    // - in particular an event id naming no row, and a deposit
    // finding that also names a user.
    // ---- WHY THE KEY, AND NOT JUST THE EVENT ID ----
    //
    // Several deposit findings carry an eventId as DETAIL -
    // DEPOSIT_CREDITED_WITHOUT_LEDGER names the event whose
    // ledger row is missing, but its SUBJECT is the wallet that
    // may now be wrong. Treating any eventId as the durable
    // subject would have silently re-keyed those findings and
    // changed behaviour CP257 has no business changing.
    //
    // So the deposit subject is taken only when the finding
    // ALSO supplies the deposit key, which
    // DepositReconciliation does for exactly one code. Every
    // other finding reaches this function shaped exactly as it
    // did before CP257.
    const claimsDepositSubject = nonEmpty(finding.eventId) &&
        nonEmpty(finding.key) &&
        String(finding.key).startsWith(
            "discrepancy::payment_event::");

    const subjectPaymentEventId = claimsDepositSubject
        ? finding.eventId
        : null;

    // ---- A DEPOSIT FINDING NAMES NO BENEFICIARY ----
    //
    // Refused here rather than nulled. Migration 033's shape
    // CHECK would refuse it too, and a store that quietly drops
    // a field a caller supplied is how a caller comes to
    // believe it was stored. INVALID_DISCREPANCY says the
    // finding was wrong, which is true.
    if (claimsDepositSubject &&
        (subjectUserId !== null || subjectWithdrawalId !== null)) {
        return {
            success: false,
            reason: STORE_ERROR.INVALID_DISCREPANCY
        };
    }

    if (subjectPaymentEventId !== null &&
        !UUID_SHAPE.test(subjectPaymentEventId)) {
        return {
            success: false,
            reason: STORE_ERROR.INVALID_DISCREPANCY
        };
    }

    // CP245 joins CP235 on the caller-key branch: a
    // control-plane subject is not a wallet or a withdrawal, so
    // `discrepancyIdFor` cannot name it either. The key is
    // still VALIDATED and not trusted - it has to carry the
    // `discrepancy::` shape, and the columns migration 032's
    // CHECK requires have to be present.
    // CP257 joins CP235 and CP245 on the caller-key branch for
    // the same reason both of them did: `discrepancyIdFor`
    // keys a wallet or a withdrawal, and teaching one function
    // about a fourth unrelated subject shape would make it
    // answer four questions. The key is still VALIDATED and
    // not trusted - it has to carry the `discrepancy::` shape,
    // and the columns migration 033's CHECK requires have to
    // be present.
    const suppliesOwnKey = subjectApprovalId !== null ||
        subjectControlPlaneId !== null ||
        claimsDepositSubject;

    const key = !suppliesOwnKey
        ? discrepancyIdFor({
            discrepancyType,
            userId: subjectUserId,
            withdrawalId: subjectWithdrawalId
        })
        : (nonEmpty(finding.key) &&
            String(finding.key).startsWith("discrepancy::")
            ? finding.key
            : null);

    if (!nonEmpty(key)) {
        return {
            success: false,
            reason: STORE_ERROR.INVALID_DISCREPANCY
        };
    }

    if (subjectUserId !== null && !UUID_SHAPE.test(subjectUserId)) {
        return {
            success: false,
            reason: STORE_ERROR.INVALID_DISCREPANCY
        };
    }

    // ---- CP235: THE FINDING MAY CARRY ITS OWN SEVERITY ----
    //
    // `severityFor` classifies the five LEDGER codes and returns
    // CRITICAL for anything else - correct as a default, and
    // wrong as the answer for the ten approval categories, which
    // genuinely span CRITICAL through INFO.
    //
    // So a finding that brings a severity keeps it, and one that
    // does not is classified the way it always was. The
    // fallback stays CRITICAL either way: a finding nobody has
    // classified is the last thing that should be quiet.
    const severity = nonEmpty(finding.severity)
        ? finding.severity
        : severityFor(discrepancyType);

    const bounded = (value) =>
        value === null || value === undefined
            ? null
            : String(value).slice(0, 80);

    try {

        const inserted = await db.query(
            `
            INSERT INTO reconciliation_discrepancies (
                discrepancy_key, discrepancy_type, severity,
                subject_user_id, subject_withdrawal_id,
                subject_approval_id, drift_code, drift_direction,
                subject_control_plane_id,
                subject_control_plane_kind,
                subject_payment_event_id,
                expected_value, observed_value,
                source, correlation_id
            )
            VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10,
                    $11, $12, $13, $14, $15)
            RETURNING ${PUBLIC_COLUMNS}
            `,
            [
                key, discrepancyType, severity,
                subjectUserId, subjectWithdrawalId,
                subjectApprovalId, driftCode, driftDirection,
                subjectControlPlaneId, subjectControlPlaneKind,
                subjectPaymentEventId,
                bounded(finding.expected),
                bounded(finding.actual ?? finding.observed),
                String(source).slice(0, 60),
                correlationId === null
                    ? null
                    : String(correlationId).slice(0, 80)
            ]
        );

        return {
            success: true,
            created: true,
            discrepancy: inserted.rows[0]
        };

    } catch (error) {

        // Matched by index NAME so a different unique violation -
        // one from some future constraint - is never silently
        // reported as an existing discrepancy.
        if (error.code !== "23505" ||
            !String(error.constraint || "")
                .includes("idx_reconciliation_discrepancies_live")) {

            // ---- CP190: IS THE FINDING BAD, OR IS THE STORE? ----
            //
            // These are opposite facts and CP189 threw for both,
            // which made the caller count them together.
            //
            // A malformed finding is REFUSED BY THE DATA RULES:
            // an unrecognised discrepancy_type hits the CHECK
            // constraint (23514), a subject that no longer exists
            // hits the foreign key (23503), an over-long value
            // hits the column type (22001). CP189's own comment
            // already named those two as skips - "an unrecognised
            // code, a subject that no longer exists" - so this
            // makes the code agree with the intent that was
            // already written down.
            //
            // PostgreSQL classifies them itself, in the first two
            // digits of SQLSTATE:
            //
            //   class 22  data exception
            //   class 23  integrity constraint violation
            //
            // Both mean "this row is not acceptable". They are
            // DETERMINISTIC - the identical finding is refused the
            // identical way next sweep, so nothing is lost by
            // moving on, and nothing is gained by alarming.
            //
            // Everything else - a dropped connection, an
            // unreachable host, a missing table, exhausted
            // resources, a closed pool during shutdown - means the
            // STORE failed while a real finding about real money
            // was waiting to be written. That is not this
            // finding's fault and it must not be quiet. It is
            // rethrown so recordReconciliationFindings counts it
            // as FAILED.
            const sqlstate = String(error.code || "");

            const refusedByTheData =
                /^(22|23)\d{3}$/.test(sqlstate);

            if (!refusedByTheData) {
                throw error;
            }

            return {
                success: false,
                reason: STORE_ERROR.INVALID_DISCREPANCY
            };

        }

        // Already live. It is still happening, so the counters
        // move and nothing else does - the operator's review, the
        // opened_at and any note they wrote are untouched.
        const bumped = await db.query(
            `
            UPDATE reconciliation_discrepancies
            SET last_observed_at = NOW(),
                observation_count = observation_count + 1,
                updated_at = NOW()
            WHERE discrepancy_key = $1
            AND status <> 'RESOLVED'
            RETURNING ${PUBLIC_COLUMNS}
            `,
            [key]
        );

        return {
            success: true,
            created: false,
            discrepancy: bumped.rows[0] || null
        };

    }

}

/**
 * Records every finding of one reconciliation run.
 *
 * ---- ONE FAILURE MUST NOT LOSE THE REST ----
 * Each finding is opened independently. A row that cannot be
 * stored - an unrecognised code, a subject that no longer exists
 * - is counted and skipped rather than aborting the run, because
 * the alternative is that one malformed finding hides every
 * other discrepancy in the sweep.
 *
 * ---- NO TRANSACTION SPANS THE BATCH, DELIBERATELY ----
 *
 * Each finding is its own autocommit statement. Two consequences,
 * both wanted:
 *
 *   1. A batch CAN partially persist. Nine stored, the process
 *      dies, the tenth absent. That is safe here and nowhere
 *      else, because the identity is DETERMINISTIC: the next
 *      sweep re-derives the same discrepancy_key, the partial
 *      unique index recognises the nine, and the tenth opens.
 *      Interruption costs latency, not a finding.
 *
 *   2. One failure does not roll back the others. A single
 *      transaction around the batch would mean one unstorable
 *      finding discards every real one detected alongside it -
 *      and would hold a transaction open across N round trips
 *      during a sweep that already runs without locks.
 *
 * This is why the outcome below matters: partial persistence is
 * ACCEPTABLE only because it is VISIBLE and self-correcting. A
 * partial run that reported success would be neither.
 *
 * @returns {Promise<{status: string, attempted: number,
 *                    opened: number, seen: number,
 *                    skipped: number, failed: number}>}
 */
export async function recordReconciliationFindings(findings, {
    source = "LedgerReconciliation",
    correlationId = null,
    db = pool
} = {}) {

    const summary = {
        status: RECONCILIATION_OUTCOME.CLEAN,
        attempted: 0,
        opened: 0,
        seen: 0,

        // REFUSED. The model cannot name this finding, so there
        // was never a row to lose. Deterministic: it will be
        // refused identically next sweep.
        skipped: 0,

        // THREW. A real finding is not durable. Transient, and
        // the reason this function no longer reports success.
        failed: 0
    };

    if (!Array.isArray(findings)) {
        return summary;
    }

    summary.attempted = findings.length;

    for (const finding of findings) {

        try {

            const outcome = await openDiscrepancy(finding, {
                source, correlationId, db
            });

            if (!outcome.success) {
                summary.skipped += 1;
            } else if (outcome.created) {
                summary.opened += 1;
            } else {
                summary.seen += 1;
            }

        } catch {

            // Counts only. The error's detail stays where it was
            // raised - a reconciliation sweep must not turn a
            // storage failure into a log line carrying a user id.
            //
            // CP190: counted as FAILED, not skipped. The two were
            // the same number until this checkpoint, which is how
            // a database outage became indistinguishable from a
            // malformed finding.
            summary.failed += 1;

        }

    }

    // ---- THE ORDER OF THESE TWO TESTS IS THE CONTRACT ----
    //
    // failed is checked FIRST and unconditionally, so there is no
    // combination of counts that reports a lost finding as
    // anything other than a persistence failure. An empty sweep
    // cannot reach it - nothing was attempted, so nothing could
    // fail - which is why CLEAN stays honest.
    if (summary.failed > 0) {
        summary.status = RECONCILIATION_OUTCOME.PERSISTENCE_FAILURE;
    } else if (summary.attempted > 0) {
        summary.status = RECONCILIATION_OUTCOME.FINDINGS_PRESENT;
    }

    return summary;

}

/** One discrepancy by its surrogate id, or a refusal. */
export async function getDiscrepancy(discrepancyId, {
    db = pool
} = {}) {

    if (!isDiscrepancyId(discrepancyId)) {
        return {
            success: false,
            reason: STORE_ERROR.DISCREPANCY_NOT_FOUND
        };
    }

    const found = await db.query(
        `
        SELECT ${PUBLIC_COLUMNS}
        FROM reconciliation_discrepancies
        WHERE id = $1
        `,
        [discrepancyId]
    );

    if (found.rows.length === 0) {
        return {
            success: false,
            reason: STORE_ERROR.DISCREPANCY_NOT_FOUND
        };
    }

    return { success: true, discrepancy: found.rows[0] };

}

/**
 * A bounded page of discrepancies.
 *
 * ---- BOUNDED, AND NOT A QUERY LANGUAGE ----
 *
 * Three optional filters, each matched against a closed
 * vocabulary, and a page size clamped to MAX_PAGE_SIZE. There is
 * no free-text search, no operator syntax, no column parameter
 * and no ORDER BY the caller can influence - every one of those
 * is a way for a listing endpoint to become an arbitrary query
 * engine over a money-adjacent table.
 *
 * A filter value outside its vocabulary is IGNORED rather than
 * refused, because an unknown status is not an attack, it is a
 * stale bookmark - and returning the unfiltered page is safer
 * than an error the caller retries.
 */
export async function listDiscrepancies({
    status = null,
    severity = null,
    discrepancyType = null,
    limit = LIST_LIMITS.DEFAULT_PAGE_SIZE,
    offset = 0,
    db = pool
} = {}) {

    const known = (value, vocabulary) =>
        nonEmpty(value) && Object.values(vocabulary).includes(value)
            ? value
            : null;

    const wantedStatus = known(status, DISCREPANCY_STATUS);
    const wantedSeverity = known(severity, DISCREPANCY_SEVERITY);

    const wantedType =
        nonEmpty(discrepancyType) &&
        /^[A-Z_]{1,40}$/.test(discrepancyType)
            ? discrepancyType
            : null;

    const size = Number.isInteger(limit) && limit > 0
        ? Math.min(limit, LIST_LIMITS.MAX_PAGE_SIZE)
        : LIST_LIMITS.DEFAULT_PAGE_SIZE;

    const skip = Number.isInteger(offset) && offset > 0
        ? Math.min(offset, 100_000)
        : 0;

    // Deterministic ordering. created_at alone is not a total
    // order - two rows written by one transaction share it
    // exactly - so id breaks the tie, the same way
    // LedgerReconciliation orders its own ledger read.
    const page = await db.query(
        `
        SELECT ${PUBLIC_COLUMNS}
        FROM reconciliation_discrepancies
        WHERE ($1::text IS NULL OR status = $1::text)
        AND ($2::text IS NULL OR severity = $2::text)
        AND ($3::text IS NULL OR discrepancy_type = $3::text)
        ORDER BY created_at DESC, id DESC
        LIMIT $4::int OFFSET $5::int
        `,
        [wantedStatus, wantedSeverity, wantedType, size, skip]
    );

    return {
        success: true,
        discrepancies: page.rows,
        limit: size,
        offset: skip
    };

}

/**
 * Moves one discrepancy through the lifecycle, atomically.
 *
 * ---- THE TRANSITION IS A CONDITIONAL WRITE UNDER A LOCK ----
 *
 * SELECT ... FOR UPDATE, then an UPDATE guarded on the status
 * read under that lock. Two operators acting at once therefore
 * serialise: the first moves the row, the second re-reads the new
 * status and is refused with STALE_DISCREPANCY_STATE rather than
 * overwriting a decision it never saw.
 *
 * CP187 specified `expectedStatus` as exactly this compare-and-
 * set, calling it "the WHERE clause a durable write needs". This
 * is that write. The contract did not need redesigning.
 *
 * ---- IT DOES NOT DECIDE WHAT IS LEGAL ----
 * The caller has already asked CP186's canTransitionDiscrepancy.
 * This re-checks the FROM status because the row may have moved
 * since, and refuses anything the caller did not expect - but the
 * transition TABLE lives in one place and it is not here.
 *
 * @returns {Promise<{success: boolean, reason?: string,
 *                    discrepancy?: object}>}
 */
export async function applyReviewTransition({
    discrepancyId,
    expectedStatus,
    nextStatus,
    actorId,
    note = null,
    // ---- CP236: WHY, FROM A CLOSED VOCABULARY ----
    //
    // Written by a RESOLUTION and by nothing else - see the stamp
    // below, where the column appears in one branch only. An
    // acknowledgement cannot carry one even if a caller supplies
    // it, which is the store half of migration 024's
    // `reason_is_earned` CHECK.
    //
    // The store does not judge the VALUE. The review service has
    // already asked ReviewIntegrityContract, and the database's
    // own CHECK is the backstop - two places, both of which own
    // the vocabulary, and neither of which is a restatement of it
    // that could drift.
    resolutionReason = null,
    // ---- CP195: THE AUDIT JOINS THIS TRANSACTION ----
    //
    // `audit` carries the deterministic key and action CP187
    // derived. When supplied, the audit row is INSERTed on the
    // SAME client, inside the SAME BEGIN, before the COMMIT - so
    // the status change and its record land together or not at
    // all.
    //
    // The two failures this prevents are the whole point of
    // CP195: a status that moved with no record of who moved it,
    // and a record describing a move that never happened.
    //
    // Optional, so every existing caller and test that does not
    // care about audit behaves exactly as before.
    audit = null,
    db = pool
} = {}) {

    if (!isDiscrepancyId(discrepancyId)) {
        return {
            success: false,
            reason: STORE_ERROR.DISCREPANCY_NOT_FOUND
        };
    }

    if (!isDiscrepancyId(actorId)) {
        return { success: false, reason: STORE_ERROR.INVALID_ACTOR };
    }

    if (!Object.values(DISCREPANCY_STATUS).includes(nextStatus) ||
        !Object.values(DISCREPANCY_STATUS).includes(expectedStatus)) {
        return { success: false, reason: STORE_ERROR.INVALID_STATUS };
    }

    const client = await db.connect();

    try {

        await client.query("BEGIN");

        const locked = await client.query(
            `
            SELECT id, status
            FROM reconciliation_discrepancies
            WHERE id = $1
            FOR UPDATE
            `,
            [discrepancyId]
        );

        if (locked.rows.length === 0) {

            await client.query("ROLLBACK");

            return {
                success: false,
                reason: STORE_ERROR.DISCREPANCY_NOT_FOUND
            };

        }

        if (locked.rows[0].status !== expectedStatus) {

            await client.query("ROLLBACK");

            return {
                success: false,
                reason: STORE_ERROR.STALE_DISCREPANCY_STATE
            };

        }

        // Hardcoded per target, called only after the status is
        // known - the same shape stampFor() uses in
        // WithdrawalSettlementService, and for the same reason:
        // the columns a transition writes are a property of the
        // transition, not a parameter.
        const acknowledging =
            nextStatus === DISCREPANCY_STATUS.ACKNOWLEDGED;

        // ---- THE REASON APPEARS IN ONE BRANCH ONLY ----
        //
        // Not passed-and-ignored on the acknowledge path, and not
        // bound as an unreferenced parameter either - PostgreSQL
        // refuses a bind carrying more parameters than the
        // statement uses, so the argument list is built per branch
        // alongside the SQL that reads it.
        const stamp = acknowledging
            ? `acknowledged_at = NOW(),
               acknowledged_by = $3,
               acknowledgement_note = $4,`
            : `resolved_at = NOW(),
               resolved_by = $3,
               resolution_note = $4,
               resolution_reason = $6,`;

        const args = [discrepancyId, nextStatus, actorId, note,
            expectedStatus];

        if (!acknowledging) {
            args.push(resolutionReason);
        }

        const moved = await client.query(
            `
            UPDATE reconciliation_discrepancies
            SET status = $2,
                ${stamp}
                updated_at = NOW()
            WHERE id = $1
            AND status = $5
            RETURNING ${PUBLIC_COLUMNS}
            `,
            args
        );

        if (moved.rowCount !== 1) {

            // The lock should make this impossible. It rolls back
            // and refuses rather than retrying, because a row
            // that moved under a held lock is a fact nobody has
            // explained.
            await client.query("ROLLBACK");

            return {
                success: false,
                reason: STORE_ERROR.STALE_DISCREPANCY_STATE
            };

        }

        // ---- CP195: THE AUDIT, BEFORE THE COMMIT ----
        //
        // Same client, same transaction, and therefore the same
        // fate. A refusal here ROLLS BACK the transition that was
        // just written - the row goes back to its previous status
        // and the caller is told why, rather than being left with
        // a status change nothing recorded.
        //
        // This is the ordering CP195 asks for: the status moves,
        // the record is appended, and only then does either
        // become visible to anybody else.
        let appended = null;

        if (audit) {

            const recorded = await recordReviewAudit({
                auditKey: audit.auditKey,
                discrepancyId,
                actorId,
                action: audit.action,
                previousStatus: expectedStatus,
                nextStatus
            }, { client });

            if (!recorded.success) {

                await client.query("ROLLBACK");

                return {
                    success: false,
                    reason: recorded.reason
                };

            }

            appended = recorded.audit;

        }

        await client.query("COMMIT");

        return {
            success: true,
            discrepancy: moved.rows[0],
            audit: appended
        };

    } catch (error) {

        await client.query("ROLLBACK").catch(() => {});

        throw error;

    } finally {

        client.release();

    }

}

export default openDiscrepancy;
