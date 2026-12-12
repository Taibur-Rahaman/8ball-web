// ============================================================
// DEPOSIT INCIDENT STORE - CP639 (Phase B)
// ============================================================
//
// The database half of the deposit incident store: it reads and
// writes deposit_incidents and deposit_incident_audit (migrations 034
// and 035) and nothing else. DepositIncidentContract is the pure half
// - what a finding may say, what an operator may see, how an error is
// classified.
//
// ---- WHAT THIS MODULE DOES NOT DO ----
//
// It touches no wallet, ledger, payment event, deposit intent or
// provider, and moves no money. It is called by NOTHING yet: no
// scheduler, no route and no alert transport is wired to it. An
// incident records that two records disagree; it does not decide
// which is right and cannot repair either.
//
// ---- THE TRANSACTIONS ----
//
// Every state change and its audit row are ONE transaction on ONE
// client, and the audit insert comes BEFORE the COMMIT: an incident
// can never change without its record, and a record can never exist
// for a change that did not commit. Every failure path rolls back.
//
// Locking follows applyReviewTransition: SELECT ... FOR UPDATE, then
// an UPDATE that is also guarded on the status read under that lock
// (compare-and-set). The database is still the final barrier - the
// unique indexes and triggers of 034 refuse what this code gets wrong.
//
// ---- THE RACE, AND WHY IT IS RETRIED ----
//
// Two observers of one key can both find "no live incident" and both
// INSERT. The unique indexes let exactly one commit; the other gets
// 23505 on one of three named indexes. That is not an error in the
// data - it is the other observer having won - so the whole
// transaction is rolled back and run again from a fresh read, at most
// THREE attempts in total (decision D12). Nothing else is retried: not
// a duplicate audit key, not an arbitrary unique violation, not a
// trigger refusal (SQLSTATE 23001), not 40001 or 40P01.
//
// ---- WHAT AN OPERATOR SEES ----
//
// Every SELECT and RETURNING names its columns from the contract's
// allowlist. There is no SELECT * and no RETURNING * in this file. The
// raw provider and external id, the detected amounts and the two
// free-text detail columns are stored and never returned (decision
// D11).

import pool from "../config/database.js";

import {
    INCIDENT_STATUS,
    INCIDENT_PUBLIC_COLUMNS,
    AUDIT_PUBLIC_COLUMNS,
    INCIDENT_SEVERITY,
    INCIDENT_TYPE,
    AUDIT_ACTION,
    OBSERVATION_OUTCOME,
    RESOLUTION_REASON,
    STORE_ERROR,
    LIMITS,
    RETRY,
    isUuid,
    isResolutionReason,
    isEvidenceReference,
    isRetryableRace,
    isDuplicateAuditKey,
    isActorForeignKeyViolation,
    isRefusedByData,
    screenFinding,
    screenNote,
    screenCorrelationId,
    observationDetail,
    deriveAuditKey,
    batchStatus,
    screenBounds,
    BATCH_STATUS,
    BOUNDED_LIMIT
} from "./DepositIncidentContract.js";


const DEFAULT_SOURCE = "DepositReconciliation";

const KNOWN = (vocabulary, value) =>
    typeof value === "string" && Object.values(vocabulary).includes(value);


// ------------------------------------------------------------
// a ROLLBACK that cannot poison the pool
// ------------------------------------------------------------

/**
 * ROLLBACK, never throwing. Returns null when it succeeded, or the
 * Error when it did not.
 *
 * ---- WHY A FAILED ROLLBACK MATTERS ----
 *
 * If ROLLBACK itself fails - the connection died, or the server
 * refused it - the transaction state of that connection is UNKNOWN. It
 * may still hold row locks, or still be inside an aborted
 * transaction. Returning such a client to the pool would hand the
 * next caller a connection that fails with "current transaction is
 * aborted", or worse, one still holding locks on incident rows.
 *
 * The caller therefore releases with THIS error, which node-postgres
 * understands as "discard this connection": the pool closes it
 * instead of reusing it, and the server aborts whatever was open. A
 * rollback that succeeded releases normally.
 *
 * The ROLLBACK error is only ever used to release the client. It is
 * never thrown in place of the operation's own error, and it never
 * changes how that error is classified or whether it is retried.
 */
async function rollbackSafely(client) {

    try {
        await client.query("ROLLBACK");
        return null;
    } catch (error) {
        return error instanceof Error
            ? error
            : new Error("ROLLBACK failed");
    }

}


// ------------------------------------------------------------
// the audit row (always on the caller's client)
// ------------------------------------------------------------

async function insertAudit(client, {
    incidentId, action, previousStatus, newStatus, actorType,
    actorId = null, reason = null, evidenceReference = null,
    note = null, correlationId = null
}) {

    await client.query(
        `
        INSERT INTO deposit_incident_audit (
            audit_key, incident_id, action,
            previous_status, new_status,
            actor_type, actor_id,
            reason, evidence_reference, note, correlation_id
        )
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
        `,
        [
            deriveAuditKey(incidentId, action), incidentId, action,
            previousStatus, newStatus,
            actorType, actorId,
            reason, evidenceReference, note, correlationId
        ]
    );

}


// ------------------------------------------------------------
// observe: open, count again, or recur
// ------------------------------------------------------------

const INSERT_COLUMNS = [
    "incident_key", "occurrence_number",
    "previous_incident_id", "previous_occurrence_number",
    "incident_type", "incident_class", "severity",
    "subject_kind", "subject_payment_event_id",
    "subject_ledger_entry_id", "subject_deposit_intent_id",
    "subject_external_provider", "subject_external_id",
    "subject_external_hash",
    "affected_user_id", "event_user_id", "intent_user_id",
    "detected_event_amount", "detected_ledger_amount",
    "detected_row_count", "detected_detail",
    "source", "correlation_id", "last_observed_detail"
];

async function insertOccurrence(client, row, occurrence, previous) {

    const values = {
        ...row,
        occurrence_number: occurrence,
        previous_incident_id: previous ? previous.id : null,
        previous_occurrence_number:
            previous ? previous.occurrence_number : null,
        last_observed_detail: row.detected_detail
    };

    const inserted = await client.query(
        `
        INSERT INTO deposit_incidents (${INSERT_COLUMNS.join(", ")})
        VALUES (${INSERT_COLUMNS.map((_, i) => `$${i + 1}`).join(", ")})
        RETURNING ${INCIDENT_PUBLIC_COLUMNS}
        `,
        INSERT_COLUMNS.map((column) => values[column])
    );

    const incident = inserted.rows[0];

    await insertAudit(client, {
        incidentId: incident.id,
        action: AUDIT_ACTION.OPEN,
        previousStatus: null,
        newStatus: INCIDENT_STATUS.OPEN,
        actorType: "SYSTEM",
        correlationId: row.correlation_id
    });

    return incident;

}

/** One attempt, inside the caller's BEGIN. */
async function observeOnce(client, row, finding) {

    // The latest occurrence of this key, locked. If there is none, there
    // is nothing to lock and the unique indexes arbitrate instead.
    const latest = await client.query(
        `
        SELECT id, status, occurrence_number
        FROM deposit_incidents
        WHERE incident_key = $1
        ORDER BY occurrence_number DESC
        LIMIT 1
        FOR UPDATE
        `,
        [row.incident_key]
    );

    if (latest.rows.length === 0) {
        return {
            outcome: OBSERVATION_OUTCOME.OPENED,
            incident: await insertOccurrence(client, row, 1, null)
        };
    }

    const current = latest.rows[0];

    if (current.status !== INCIDENT_STATUS.RESOLVED) {

        // Still happening: the two counters move and nothing else does.
        // The status is NOT touched, so an acknowledged incident stays
        // acknowledged, and nothing about the operator's review changes.
        //
        // last_observed_at never moves backwards. NOW() is the START of
        // this transaction, and an observer that began earlier but waited
        // on the row lock would otherwise overwrite a later value written
        // by one that began after it. clock_timestamp() is the real time
        // of the write, and GREATEST keeps the stored value if it is
        // already later. The column is NOT NULL, so no COALESCE is needed.
        const bumped = await client.query(
            `
            UPDATE deposit_incidents
            SET observation_count = observation_count + 1,
                last_observed_at =
                    GREATEST(last_observed_at, clock_timestamp()),
                last_observed_detail = $2,
                updated_at = NOW()
            WHERE id = $1
            AND status <> 'RESOLVED'
            RETURNING ${INCIDENT_PUBLIC_COLUMNS}
            `,
            [current.id, observationDetail(finding)]
        );

        if (bumped.rowCount !== 1) {
            // The status was read under the row lock, so this cannot be
            // a race. It is an invariant break and must not be quiet.
            throw new Error(
                "deposit incident observation lost its row under lock");
        }

        return {
            outcome: OBSERVATION_OUTCOME.OBSERVED,
            incident: bumped.rows[0]
        };

    }

    // A RESOLVED incident is terminal and never reopens: the same
    // condition detected again is a NEW occurrence linked to it.
    return {
        outcome: OBSERVATION_OUTCOME.RECURRED,
        incident: await insertOccurrence(
            client, row, current.occurrence_number + 1, current)
    };

}

/**
 * Records one finding: opens an incident, counts a repeat of a live one,
 * or opens the next occurrence after a resolved one.
 *
 * @param {object} finding a DepositReconciliation finding
 * @param {object} [options] { source, correlationId, db }
 * @returns {Promise<{success: boolean, reason?: string,
 *                    outcome?: string, incident?: object,
 *                    attempts?: number}>}
 */
export async function recordIncidentObservation(finding, {
    source = DEFAULT_SOURCE,
    correlationId = null,
    db = pool
} = {}) {

    const screened = screenFinding(finding, { source, correlationId });

    if (!screened.ok) {
        return { success: false, reason: screened.reason };
    }

    for (let attempt = 1; attempt <= RETRY.MAX_ATTEMPTS; attempt += 1) {

        const client = await db.connect();

        // Set only when a ROLLBACK fails: the connection is then
        // discarded, not returned to the pool (see rollbackSafely).
        let discard = null;

        try {

            await client.query("BEGIN");

            const observed =
                await observeOnce(client, screened.row, finding);

            await client.query("COMMIT");

            return {
                success: true,
                outcome: observed.outcome,
                incident: observed.incident,
                attempts: attempt
            };

        } catch (error) {

            discard = await rollbackSafely(client);

            // A lost race: the other observer committed first. Run the
            // WHOLE transaction again from a fresh read, up to the cap.
            if (isRetryableRace(error)) {

                if (attempt < RETRY.MAX_ATTEMPTS) {
                    continue;
                }

                return {
                    success: false,
                    reason: STORE_ERROR.CONTENTION_EXHAUSTED,
                    attempts: attempt
                };

            }

            if (isDuplicateAuditKey(error)) {
                return {
                    success: false,
                    reason: STORE_ERROR.DUPLICATE_AUDIT,
                    attempts: attempt
                };
            }

            // The finding is bad (a data exception, a missing subject).
            // Deterministic: the same finding is refused the same way
            // next sweep, so it is counted and skipped, not alarmed.
            if (isRefusedByData(error)) {
                return {
                    success: false,
                    reason: STORE_ERROR.INVALID_FINDING,
                    attempts: attempt
                };
            }

            // Everything else is the STORE failing while a real finding
            // about real money was waiting: never quiet.
            throw error;

        } finally {

            client.release(discard ?? undefined);

        }

    }

    // Unreachable: every path above returns, continues or throws.
    return {
        success: false,
        reason: STORE_ERROR.CONTENTION_EXHAUSTED,
        attempts: RETRY.MAX_ATTEMPTS
    };

}

/**
 * Records every finding of one sweep, each in its OWN transaction.
 *
 * ---- ONE FAILURE MUST NOT LOSE THE REST ----
 *
 * No transaction spans the batch: a finding that cannot be stored does
 * not roll back the ones that were. A batch can therefore partly
 * persist, which is safe only because the key is deterministic (the
 * next sweep finds the same incidents and records the rest) and because
 * it is VISIBLE: the status says PARTIAL.
 *
 * Counters: attempted, opened, observed, recurred, skipped (refused by
 * the data rules - never makes a batch PARTIAL), failed.
 */
export async function recordIncidentObservations(findings, {
    source = DEFAULT_SOURCE,
    correlationId = null,
    db = pool
} = {}) {

    const summary = newSummary();

    if (!Array.isArray(findings)) {
        return summary;
    }

    summary.attempted = findings.length;

    for (const finding of findings) {
        await recordAndTally(finding, { source, correlationId, db }, summary);
    }

    summary.status = batchStatus(summary);

    return summary;

}

/** The counters shared by the unbounded and the bounded batch. */
function newSummary() {
    return {
        status: BATCH_STATUS.CLEAN,
        attempted: 0,
        opened: 0,
        observed: 0,
        recurred: 0,
        skipped: 0,
        failed: 0
    };
}

/**
 * One finding, in its own transaction, tallied into exactly ONE counter:
 * opened, observed or recurred (stored); skipped (refused by the data
 * rules); or failed (a real finding that was not recorded, including a
 * thrown error). The per-finding transaction, classification and retry
 * behavior are recordIncidentObservation's and are not touched here.
 */
async function recordAndTally(finding, options, summary) {

    try {

        const result = await recordIncidentObservation(finding, options);

        if (result.success) {

            if (result.outcome === OBSERVATION_OUTCOME.OPENED) {
                summary.opened += 1;
            } else if (result.outcome === OBSERVATION_OUTCOME.OBSERVED) {
                summary.observed += 1;
            } else {
                summary.recurred += 1;
            }

        } else if (result.reason === STORE_ERROR.INVALID_FINDING) {

            summary.skipped += 1;

        } else {

            // CONTENTION_EXHAUSTED, DUPLICATE_AUDIT: a real finding
            // was not recorded.
            summary.failed += 1;

        }

    } catch {

        summary.failed += 1;

    }

}

/**
 * The same batch, BOUNDED (decision D6): it never starts a finding once
 * a count or a time limit has been reached, and it SAYS SO.
 *
 * ---- THE LIMITS ----
 *
 * Both are REQUIRED and have no defaults - the numbers are undecided:
 *
 *   maxFindings  positive integer. At most this many findings are
 *                STARTED.
 *   budgetMs     positive finite number. A new finding is not started
 *                once `now() - start >= budgetMs`.
 *
 * Invalid or missing limits THROW a RangeError before any finding is
 * touched. A non-array `findings` throws a TypeError: a bounded run that
 * quietly treated a bug as "no findings" could report a false CLEAN.
 *
 * The limits are checked BEFORE each finding, in this order: count, then
 * time. Both are checked only while a finding is waiting, so a batch
 * whose last finding is the one that reaches a limit is COMPLETE, not
 * incomplete. The time budget bounds when new work STARTS; it does not
 * interrupt a finding already in progress (which has its own bounded
 * retries), so a run can end somewhat after the budget.
 *
 * ---- WHAT COMES BACK ----
 *
 *   status      the batch status (see batchStatus)
 *   received    findings.length
 *   attempted   findings actually started
 *   remaining   received - attempted: findings NOT started
 *   truncated   remaining > 0
 *   limit       MAX_FINDINGS | TIME_BUDGET | null
 *   opened, observed, recurred, skipped, failed
 *   maxFindings, budgetMs, elapsedMs
 *
 * Invariants: opened + observed + recurred + skipped + failed ===
 * attempted, and attempted + remaining === received.
 *
 * Unprocessed findings are never discarded or retried here: they simply
 * are not recorded in this run. The key is deterministic, so a later
 * sweep that detects them again records them.
 *
 * @param {Array<object>} findings
 * @param {object} options { maxFindings, budgetMs, source,
 *        correlationId, db, now } - `now` returns milliseconds and is
 *        injectable so tests need no real sleep
 */
export async function recordIncidentObservationsBounded(findings, {
    maxFindings,
    budgetMs,
    source = DEFAULT_SOURCE,
    correlationId = null,
    db = pool,
    now = Date.now
} = {}) {

    const bounds = screenBounds({ maxFindings, budgetMs });

    if (!bounds.ok) {
        throw new RangeError(bounds.message);
    }

    if (!Array.isArray(findings)) {
        throw new TypeError("findings must be an array");
    }

    if (typeof now !== "function") {
        throw new TypeError("now must be a function returning milliseconds");
    }

    const clock = () => {
        const value = now();

        if (typeof value !== "number" || !Number.isFinite(value)) {
            throw new TypeError("now() must return a finite number");
        }

        return value;
    };

    const summary = newSummary();
    const startedAt = clock();
    let limit = null;
    let index = 0;

    for (; index < findings.length; index += 1) {

        if (summary.attempted >= bounds.maxFindings) {
            limit = BOUNDED_LIMIT.MAX_FINDINGS;
            break;
        }

        if (clock() - startedAt >= bounds.budgetMs) {
            limit = BOUNDED_LIMIT.TIME_BUDGET;
            break;
        }

        summary.attempted += 1;

        await recordAndTally(findings[index],
            { source, correlationId, db }, summary);

    }

    const remaining = findings.length - summary.attempted;

    summary.status = batchStatus({ ...summary, remaining });

    return {
        status: summary.status,
        received: findings.length,
        attempted: summary.attempted,
        remaining,
        truncated: remaining > 0,
        limit: remaining > 0 ? limit : null,
        opened: summary.opened,
        observed: summary.observed,
        recurred: summary.recurred,
        skipped: summary.skipped,
        failed: summary.failed,
        maxFindings: bounds.maxFindings,
        budgetMs: bounds.budgetMs,
        elapsedMs: clock() - startedAt
    };

}


// ------------------------------------------------------------
// operator actions: acknowledge, resolve
// ------------------------------------------------------------

/**
 * Runs `move` under a row lock inside one transaction, with the audit
 * insert inside it. `move` returns {refusal} to roll back with a
 * refusal, or {incident, audit} to commit.
 */
async function lockedTransition(incidentId, db, move) {

    const client = await db.connect();

    // Set only when a ROLLBACK fails: the connection is then
    // discarded, not returned to the pool (see rollbackSafely).
    let discard = null;

    try {

        await client.query("BEGIN");

        const locked = await client.query(
            `
            SELECT id, status
            FROM deposit_incidents
            WHERE id = $1
            FOR UPDATE
            `,
            [incidentId]
        );

        if (locked.rows.length === 0) {
            discard = await rollbackSafely(client);
            return {
                success: false,
                reason: STORE_ERROR.INCIDENT_NOT_FOUND
            };
        }

        const moved = await move(client, locked.rows[0]);

        if (moved.refusal) {
            // The refusal is the operation's outcome; a ROLLBACK that
            // fails here only costs the connection, not the answer.
            discard = await rollbackSafely(client);
            return { success: false, reason: moved.refusal };
        }

        await client.query("COMMIT");

        return { success: true, incident: moved.incident };

    } catch (error) {

        discard = await rollbackSafely(client);

        // An actor who is not a real user: refused, nothing changed.
        if (isActorForeignKeyViolation(error)) {
            return { success: false, reason: STORE_ERROR.INVALID_ACTOR };
        }

        if (isDuplicateAuditKey(error)) {
            return { success: false, reason: STORE_ERROR.DUPLICATE_AUDIT };
        }

        throw error;

    } finally {

        client.release(discard ?? undefined);

    }

}

/**
 * OPEN -> ACKNOWLEDGED, by an operator, with its audit record.
 * An incident that is not OPEN is refused STALE_INCIDENT_STATE.
 */
export async function acknowledgeIncident({
    incidentId,
    actorId,
    note = null,
    correlationId = null,
    db = pool
} = {}) {

    if (!isUuid(incidentId)) {
        return { success: false, reason: STORE_ERROR.INCIDENT_NOT_FOUND };
    }

    if (!isUuid(actorId)) {
        return { success: false, reason: STORE_ERROR.INVALID_ACTOR };
    }

    const screenedNote = screenNote(note);

    if (!screenedNote.ok) {
        return { success: false, reason: screenedNote.reason };
    }

    // Refused when over 80 characters or malformed - never truncated.
    const screenedCorrelation = screenCorrelationId(correlationId);

    if (!screenedCorrelation.ok) {
        return { success: false, reason: screenedCorrelation.reason };
    }

    const correlation = screenedCorrelation.value;

    return lockedTransition(incidentId, db, async (client, locked) => {

        if (locked.status !== INCIDENT_STATUS.OPEN) {
            return { refusal: STORE_ERROR.STALE_INCIDENT_STATE };
        }

        const updated = await client.query(
            `
            UPDATE deposit_incidents
            SET status = 'ACKNOWLEDGED',
                acknowledged_at = NOW(),
                acknowledged_by = $2,
                acknowledgement_note = $3,
                updated_at = NOW()
            WHERE id = $1
            AND status = 'OPEN'
            RETURNING ${INCIDENT_PUBLIC_COLUMNS}
            `,
            [incidentId, actorId, screenedNote.value]
        );

        if (updated.rowCount !== 1) {
            return { refusal: STORE_ERROR.STALE_INCIDENT_STATE };
        }

        await insertAudit(client, {
            incidentId,
            action: AUDIT_ACTION.ACKNOWLEDGE,
            previousStatus: INCIDENT_STATUS.OPEN,
            newStatus: INCIDENT_STATUS.ACKNOWLEDGED,
            actorType: "OPERATOR",
            actorId,
            note: screenedNote.value,
            correlationId: correlation
        });

        return { incident: updated.rows[0] };

    });

}

/**
 * OPEN or ACKNOWLEDGED -> RESOLVED, by an operator, with a reason from
 * the closed vocabulary and a well-formed evidence reference, and its
 * audit record. `expectedStatus` is the compare-and-set: if the
 * incident is no longer in it, the call is refused and nothing changes.
 */
export async function resolveIncident({
    incidentId,
    expectedStatus,
    actorId,
    reason,
    evidenceReference,
    note = null,
    correlationId = null,
    db = pool
} = {}) {

    if (!isUuid(incidentId)) {
        return { success: false, reason: STORE_ERROR.INCIDENT_NOT_FOUND };
    }

    if (!isUuid(actorId)) {
        return { success: false, reason: STORE_ERROR.INVALID_ACTOR };
    }

    if (expectedStatus !== INCIDENT_STATUS.OPEN &&
        expectedStatus !== INCIDENT_STATUS.ACKNOWLEDGED) {
        return { success: false, reason: STORE_ERROR.INVALID_STATUS };
    }

    if (!isResolutionReason(reason)) {
        return { success: false, reason: STORE_ERROR.INVALID_REASON };
    }

    if (!isEvidenceReference(evidenceReference)) {
        return {
            success: false,
            reason: STORE_ERROR.INVALID_EVIDENCE_REFERENCE
        };
    }

    const screenedNote = screenNote(note);

    if (!screenedNote.ok) {
        return { success: false, reason: screenedNote.reason };
    }

    // Refused when over 80 characters or malformed - never truncated.
    const screenedCorrelation = screenCorrelationId(correlationId);

    if (!screenedCorrelation.ok) {
        return { success: false, reason: screenedCorrelation.reason };
    }

    const correlation = screenedCorrelation.value;

    return lockedTransition(incidentId, db, async (client, locked) => {

        if (locked.status !== expectedStatus) {
            return { refusal: STORE_ERROR.STALE_INCIDENT_STATE };
        }

        const updated = await client.query(
            `
            UPDATE deposit_incidents
            SET status = 'RESOLVED',
                resolved_at = NOW(),
                resolved_by = $3,
                resolution_note = $4,
                resolution_reason = $5,
                evidence_reference = $6,
                updated_at = NOW()
            WHERE id = $1
            AND status = $2
            RETURNING ${INCIDENT_PUBLIC_COLUMNS}
            `,
            [incidentId, expectedStatus, actorId, screenedNote.value,
                reason, evidenceReference]
        );

        if (updated.rowCount !== 1) {
            return { refusal: STORE_ERROR.STALE_INCIDENT_STATE };
        }

        await insertAudit(client, {
            incidentId,
            action: AUDIT_ACTION.RESOLVE,
            previousStatus: expectedStatus,
            newStatus: INCIDENT_STATUS.RESOLVED,
            actorType: "OPERATOR",
            actorId,
            reason,
            evidenceReference,
            note: screenedNote.value,
            correlationId: correlation
        });

        return { incident: updated.rows[0] };

    });

}


// ------------------------------------------------------------
// reads (operator projection only)
// ------------------------------------------------------------

/** One incident by id, in the operator projection, or a refusal. */
export async function getIncident(incidentId, { db = pool } = {}) {

    if (!isUuid(incidentId)) {
        return { success: false, reason: STORE_ERROR.INCIDENT_NOT_FOUND };
    }

    const found = await db.query(
        `
        SELECT ${INCIDENT_PUBLIC_COLUMNS}
        FROM deposit_incidents
        WHERE id = $1
        `,
        [incidentId]
    );

    if (found.rows.length === 0) {
        return { success: false, reason: STORE_ERROR.INCIDENT_NOT_FOUND };
    }

    return { success: true, incident: found.rows[0] };

}

/** An incident's audit history, oldest first. */
export async function getIncidentHistory(incidentId, {
    limit = LIMITS.DEFAULT_PAGE_SIZE,
    db = pool
} = {}) {

    if (!isUuid(incidentId)) {
        return { success: false, reason: STORE_ERROR.INCIDENT_NOT_FOUND };
    }

    const size = Number.isInteger(limit) && limit > 0
        ? Math.min(limit, LIMITS.MAX_PAGE_SIZE)
        : LIMITS.DEFAULT_PAGE_SIZE;

    const history = await db.query(
        `
        SELECT ${AUDIT_PUBLIC_COLUMNS}
        FROM deposit_incident_audit
        WHERE incident_id = $1
        ORDER BY occurred_at ASC, id ASC
        LIMIT $2::int
        `,
        [incidentId, size]
    );

    return { success: true, history: history.rows, limit: size };

}

/**
 * A page of incidents, newest first. Filters that are not in the
 * closed vocabularies are ignored, never interpolated.
 */
export async function listIncidents({
    status = null,
    severity = null,
    incidentType = null,
    limit = LIMITS.DEFAULT_PAGE_SIZE,
    offset = 0,
    db = pool
} = {}) {

    const wantedStatus = KNOWN(INCIDENT_STATUS, status) ? status : null;
    const wantedSeverity =
        KNOWN(INCIDENT_SEVERITY, severity) ? severity : null;
    const wantedType = KNOWN(INCIDENT_TYPE, incidentType)
        ? incidentType
        : null;

    const size = Number.isInteger(limit) && limit > 0
        ? Math.min(limit, LIMITS.MAX_PAGE_SIZE)
        : LIMITS.DEFAULT_PAGE_SIZE;

    const skip = Number.isInteger(offset) && offset > 0
        ? Math.min(offset, LIMITS.MAX_OFFSET)
        : 0;

    const page = await db.query(
        `
        SELECT ${INCIDENT_PUBLIC_COLUMNS}
        FROM deposit_incidents
        WHERE ($1::text IS NULL OR status = $1::text)
        AND ($2::text IS NULL OR severity = $2::text)
        AND ($3::text IS NULL OR incident_type = $3::text)
        ORDER BY created_at DESC, id DESC
        LIMIT $4::int OFFSET $5::int
        `,
        [wantedStatus, wantedSeverity, wantedType, size, skip]
    );

    return {
        success: true,
        incidents: page.rows,
        limit: size,
        offset: skip
    };

}

/**
 * For ORDERING only (CP654): which of these incident keys have a LIVE
 * incident (OPEN or ACKNOWLEDGED), and when each was last observed.
 *
 * It is an INTERNAL read - two columns, never an operator projection -
 * used by the deposit sweep to process findings that have no live
 * incident first, then the ones observed longest ago, so a capped sweep
 * cannot starve the tail. It reads; it moves, closes and writes nothing.
 * A RESOLVED incident is not live, so a recurrence counts as a new one.
 *
 * @param {string[]} incidentKeys
 * @returns {Promise<{success: boolean, reason?: string,
 *     live?: Array<{incident_key: string, last_observed_at: Date}>}>}
 */
export async function listLiveIncidentActivity(incidentKeys, {
    db = pool
} = {}) {

    if (!Array.isArray(incidentKeys) || incidentKeys.some((key) =>
        typeof key !== "string" || key === "" || key.includes("\u0000"))) {
        return { success: false, reason: STORE_ERROR.INVALID_KEYS };
    }

    if (incidentKeys.length === 0) {
        return { success: true, live: [] };
    }

    const found = await db.query(
        `
        SELECT incident_key, last_observed_at
        FROM deposit_incidents
        WHERE incident_key = ANY($1::text[])
        AND status <> 'RESOLVED'
        `,
        [incidentKeys]
    );

    return { success: true, live: found.rows };

}

export { RESOLUTION_REASON };

export default recordIncidentObservation;
