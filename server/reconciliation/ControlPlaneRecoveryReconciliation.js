// ============================================================
// CONTROL-PLANE RECOVERY - THE SWEEP - CP245
// ============================================================
//
// Six read-only queries over the CP239-CP242 lifecycle tables,
// and the existing discrepancy store to write what they find.
//
// ---- WHAT THIS IS NOT ----
//
// Not a second reconciler. Not a second timer. Not a second
// discrepancy table, store, audit chain or scheduler. It is a
// function the EXISTING reconciliation tick calls alongside the
// ledger sweep and the approval-drift sweep, and it reports in
// the same shape they do.
//
// ---- DETECTION DOES NOT AUTHORIZE ACTIVATION ----
//
// Every statement below is a SELECT. There is no UPDATE, no
// INSERT and no DELETE anywhere in this file except the one
// call to `recordReconciliationFindings`, which writes to
// `reconciliation_discrepancies` and to nothing else.
//
// It cannot provision an authority, record a decision,
// authorise a handoff, execute anything, register a validator,
// change a rail, resolve its own finding or delete the row it
// is complaining about. `FORBIDDEN_IN_RECOVERY` names those,
// and the CP245 suite asserts none of them appears here.
//
// ---- A SWEEP THAT COULD NOT LOOK SAYS SO ----
//
// The rule the outcome vocabulary exists to enforce: a
// detector that threw must never be reported as a detector
// that found nothing. Six queries run independently; what ran
// is reported, what threw is named, and one failure makes the
// whole run PARTIAL_FAILURE rather than clean.

import pool from "../config/database.js";

import {
    recordReconciliationFindings,
    RECONCILIATION_OUTCOME
} from "./ReconciliationDiscrepancyStore.js";

import {
    RECOVERY_FINDING,
    SUBJECT_KIND,
    RECOVERY_LIMITS,
    RECOVERY_OUTCOME,
    outcomeFor,
    screenFinding,
    isConclusive
} from "./ControlPlaneRecoveryContract.js";


const has = (object, key) =>
    object !== null &&
    typeof object === "object" &&
    Object.prototype.hasOwnProperty.call(object, key);

const own = (object, key) => (has(object, key)
    ? object[key] : undefined);


// ============================================================
// THE FIXTURE ASYMMETRY, MADE EXPLICIT
// ============================================================
//
// CP244 established a fact that this file has to respect or it
// becomes a generator of false incidents.
//
// The two directions of "an artifact and its audit go together"
// are NOT enforced the same way:
//
//   audit -> artifact   a NOT NULL foreign key. Declarative.
//   artifact -> audit   the service's transaction. SQL cannot
//                       demand that a child row exist.
//
// So a row written AROUND a service - by a test fixture, by a
// restore, by a migration - has no audit, and CP244's own
// suite writes several on purpose as the accepted twins of its
// guard tests.
//
// ---- THE EXCLUSION, AND WHY IT IS THIS AND NOT A FLAG ----
//
// The narrow question is: which artifacts is it legitimate to
// find without an audit? The answer cannot be "the ones a test
// made", because nothing in the row says who made it. It also
// must not be an environment check, a caller-supplied flag or a
// name pattern - all three are things an attacker or an
// accident can set.
//
// What the SCHEMA can say is this: `environment`. A PRODUCTION
// artifact is never a fixture, because CP239-CP242's seven
// production locks make a PRODUCTION row impossible to create
// at all. So:
//
//   MISSING_AUDIT is reported for EVERY artifact, in every
//   environment, with exactly one exception: a caller may pass
//   an explicit list of artifact ids to exclude, and only a
//   caller that already knows which rows it wrote can produce
//   one.
//
// The exclusion is therefore:
//
//   * explicit      an array of ids, never a pattern
//   * narrow        ids only; no kinds, no environments, no
//                   wildcards, no regular expressions
//   * structural    non-UUIDs are dropped, so a string like
//                   "*" or "' OR 1=1" excludes nothing
//   * incapable of covering production, because `excludeIds`
//     is intersected with a PRODUCTION guard below and a
//     production artifact cannot be excluded at all
//
// A caller that passes nothing gets every finding, which is
// the behaviour the tick uses.

const UUID_SHAPE =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/**
 * Keeps only well-formed UUIDs, and never more than the run
 * limit. Anything else - a pattern, an object, a number, a
 * SQL fragment - is dropped rather than refused, because an
 * exclusion list that fails closed on a bad entry would let one
 * bad entry hide every finding.
 */
export function narrowExclusions(excludeIds) {

    if (!Array.isArray(excludeIds)) {
        return [];
    }

    const kept = [];

    for (const value of excludeIds) {
        if (typeof value === "string" && UUID_SHAPE.test(value)) {
            kept.push(value.toLowerCase());
        }
        if (kept.length >= RECOVERY_LIMITS.MAX_FINDINGS_PER_RUN) {
            break;
        }
    }

    return kept;

}


// ============================================================
// THE SIX DETECTORS
// ============================================================
//
// Each is a named SELECT returning (subjectKind, subjectId,
// detail). Each is bounded, ordered deterministically, and
// parameterised - the only value any of them interpolates is
// the exclusion array, and that goes in as a parameter too.
//
// ---- INDEXES ----
//
// Measured rather than guessed. Every join below is on a
// primary key or on a column that already carries a foreign
// key, and PostgreSQL indexes neither automatically - but the
// lifecycle tables already carry the indexes CP238-CP242 added
// for their own read paths:
//
//   idx_pad_rail, idx_pah_rail, idx_pae_handoff,
//   idx_pae_executor, idx_production_approval_authorities_live
//
// No index is added by CP245. If one of these sweeps ever
// becomes slow the measurement, not the guess, should be what
// adds one.

const DETECTORS = Object.freeze([

    {
        code: RECOVERY_FINDING.REVOKED_UPSTREAM,
        name: "handoff whose activation authority was revoked",
        kind: SUBJECT_KIND.ACTIVATION_HANDOFF,
        sql: `
            SELECT h.id AS subject_id,
                   'authority ' || a.status AS detail
            FROM production_activation_handoffs h
            JOIN production_activation_authorities a
              ON a.id = h.activation_authority_id
            WHERE h.state = 'ELIGIBLE'
              AND a.status <> 'ACTIVE'
            ORDER BY h.id
            LIMIT $1
        `
    },

    {
        code: RECOVERY_FINDING.EXPIRED_UPSTREAM,
        name: "handoff whose activation authority has expired",
        kind: SUBJECT_KIND.ACTIVATION_HANDOFF,
        sql: `
            SELECT h.id AS subject_id,
                   'authority expired' AS detail
            FROM production_activation_handoffs h
            JOIN production_activation_authorities a
              ON a.id = h.activation_authority_id
            WHERE h.state = 'ELIGIBLE'
              AND a.status = 'ACTIVE'
              AND a.expires_at <= now()
            ORDER BY h.id
            LIMIT $1
        `
    },

    {
        code: RECOVERY_FINDING.MISSING_AUDIT,
        name: "handoff with no audit row",
        kind: SUBJECT_KIND.ACTIVATION_HANDOFF,
        excludable: true,
        sql: `
            SELECT h.id AS subject_id,
                   'no handoff audit' AS detail
            FROM production_activation_handoffs h
            LEFT JOIN production_activation_handoff_audit t
              ON t.handoff_id = h.id
            WHERE t.id IS NULL
              AND (h.environment = 'PRODUCTION'
                   OR NOT (h.id = ANY($2::uuid[])))
            ORDER BY h.id
            LIMIT $1
        `
    },

    {
        code: RECOVERY_FINDING.MISSING_AUDIT,
        name: "execution with no audit row",
        kind: SUBJECT_KIND.ACTIVATION_EXECUTION,
        excludable: true,
        sql: `
            SELECT e.id AS subject_id,
                   'no execution audit' AS detail
            FROM production_activation_executions e
            LEFT JOIN production_activation_execution_audit t
              ON t.execution_id = e.id
            WHERE t.id IS NULL
              AND (e.environment = 'PRODUCTION'
                   OR NOT (e.id = ANY($2::uuid[])))
            ORDER BY e.id
            LIMIT $1
        `
    },

    {
        code: RECOVERY_FINDING.SCOPE_DRIFT,
        name: "handoff on a different rail from its decision",
        kind: SUBJECT_KIND.ACTIVATION_HANDOFF,
        sql: `
            SELECT h.id AS subject_id,
                   'scope differs from decision' AS detail
            FROM production_activation_handoffs h
            JOIN production_approval_decisions d
              ON d.id = h.decision_id
            WHERE h.environment IS DISTINCT FROM d.environment
               OR h.direction   IS DISTINCT FROM d.direction
               OR h.network     IS DISTINCT FROM d.network
               OR h.provider    IS DISTINCT FROM d.provider
            ORDER BY h.id
            LIMIT $1
        `
    },

    {
        code: RECOVERY_FINDING.SCOPE_DRIFT,
        name: "execution on a different rail from its handoff",
        kind: SUBJECT_KIND.ACTIVATION_EXECUTION,
        sql: `
            SELECT e.id AS subject_id,
                   'scope differs from handoff' AS detail
            FROM production_activation_executions e
            JOIN production_activation_handoffs h
              ON h.id = e.handoff_id
            WHERE e.environment IS DISTINCT FROM h.environment
               OR e.direction   IS DISTINCT FROM h.direction
               OR e.network     IS DISTINCT FROM h.network
               OR e.provider    IS DISTINCT FROM h.provider
            ORDER BY e.id
            LIMIT $1
        `
    },

    {
        code: RECOVERY_FINDING.ACTOR_DRIFT,
        name: "execution violating a separation of duties",
        kind: SUBJECT_KIND.ACTIVATION_EXECUTION,
        sql: `
            SELECT e.id AS subject_id,
                   CASE
                     WHEN e.executed_by = h.requested_by
                       THEN 'executor is the operator'
                     WHEN e.executed_by = d.approver_id
                       THEN 'executor is the approver'
                     ELSE 'operator is the approver'
                   END AS detail
            FROM production_activation_executions e
            JOIN production_activation_handoffs h
              ON h.id = e.handoff_id
            JOIN production_approval_decisions d
              ON d.id = h.decision_id
            WHERE e.executed_by = h.requested_by
               OR e.executed_by = d.approver_id
               OR h.requested_by = d.approver_id
            ORDER BY e.id
            LIMIT $1
        `
    },

    {
        code: RECOVERY_FINDING.BROKEN_CHAIN,
        name: "execution naming a decision its handoff does not",
        kind: SUBJECT_KIND.ACTIVATION_EXECUTION,
        sql: `
            SELECT e.id AS subject_id,
                   'decision differs from handoff' AS detail
            FROM production_activation_executions e
            JOIN production_activation_handoffs h
              ON h.id = e.handoff_id
            WHERE e.decision_id IS DISTINCT FROM h.decision_id
            ORDER BY e.id
            LIMIT $1
        `
    },

    {
        code: RECOVERY_FINDING.REVOKED_UPSTREAM,
        name: "decision whose approval authority was revoked",
        kind: SUBJECT_KIND.APPROVAL_DECISION,
        sql: `
            SELECT d.id AS subject_id,
                   'approval authority ' || a.status AS detail
            FROM production_approval_decisions d
            JOIN production_approval_authorities a
              ON a.id = d.authority_id
            WHERE d.decision = 'APPROVED'
              AND a.status <> 'ACTIVE'
            ORDER BY d.id
            LIMIT $1
        `
    }

]);

/** Names, for a test that wants to assert the inventory. */
export const DETECTOR_NAMES =
    Object.freeze(DETECTORS.map((d) => d.name));

export const DETECTOR_COUNT = DETECTORS.length;


// ============================================================
// THE SWEEP
// ============================================================

/**
 * Runs the detectors and returns what they found.
 *
 * Read-only. Every detector runs independently: one throwing
 * does not stop the others, and does not let the run claim it
 * is clean.
 */
export async function detectControlPlaneFindings({
    db = pool,
    excludeIds = [],
    limit = RECOVERY_LIMITS.MAX_FINDINGS_PER_RUN
} = {}) {

    const excluded = narrowExclusions(excludeIds);
    const bounded = Number.isInteger(limit) && limit > 0
        ? Math.min(limit, RECOVERY_LIMITS.MAX_FINDINGS_PER_RUN)
        : RECOVERY_LIMITS.MAX_FINDINGS_PER_RUN;

    const findings = [];
    const failed = [];
    let ran = 0;
    let connected = true;

    for (const detector of DETECTORS) {

        try {

            const args = detector.excludable === true
                ? [bounded, excluded]
                : [bounded];

            const result = await db.query(detector.sql, args);
            ran += 1;

            for (const row of result.rows) {

                // Screened on the way OUT as well as in. These
                // rows came from our own SQL, so this is belt
                // and braces - and it is what guarantees the
                // severity is derived and the key is built the
                // one way, for every finding, with no path that
                // skips it.
                const screened = screenFinding({
                    code: detector.code,
                    subjectKind: detector.kind,
                    subjectId: String(own(row, "subject_id")),
                    detail: String(own(row, "detail") ?? "")
                        .slice(0, RECOVERY_LIMITS.MAX_DETAIL)
                });

                if (screened.ok) {
                    findings.push(screened.finding);
                }

            }

        } catch (error) {

            // The NAME of what failed, never the message. A
            // `pg` error names hosts, roles and databases.
            failed.push(detector.name);

            // A connection that is gone takes every remaining
            // detector with it, and the run has to say so
            // rather than reporting five silent successes.
            const code = String(own(error, "code") ?? "");
            if (code === "ECONNREFUSED" || code === "ECONNRESET" ||
                code === "57P01" || code === "57P02" ||
                code === "08006" || code === "08003") {
                connected = false;
            }

        }

    }

    return Object.freeze({
        findings: Object.freeze([...findings]),
        detectorsRun: ran,
        detectorsTotal: DETECTORS.length,
        detectorsFailed: Object.freeze([...failed]),
        connected,
        excluded: excluded.length
    });

}


/**
 * Detects, then makes what it found durable.
 *
 * The persistence path is the existing store's, unchanged: the
 * deterministic key means a recurring finding UPDATES the live
 * row rather than making a second one, and a finding that has
 * gone away is left alone. Resolution is an operator's act,
 * and CP236 owns it.
 */
export async function reconcileControlPlane({
    db = pool,
    excludeIds = [],
    limit = RECOVERY_LIMITS.MAX_FINDINGS_PER_RUN,
    correlationId = null,
    source = "ControlPlaneRecovery"
} = {}) {

    const detected = await detectControlPlaneFindings({
        db, excludeIds, limit });

    let persistence = {
        status: RECONCILIATION_OUTCOME.CLEAN,
        attempted: 0, opened: 0, seen: 0, skipped: 0, failed: 0
    };

    if (detected.findings.length > 0) {

        persistence = await recordReconciliationFindings(
            detected.findings.map((finding) => ({
                code: finding.code,
                severity: finding.severity,
                key: finding.key,
                controlPlaneId: finding.subjectId,
                controlPlaneKind: finding.subjectKind,
                observed: finding.detail
            })),
            { source, correlationId, db });

    }

    const outcome = outcomeFor({
        detectorsRun: detected.detectorsRun,
        detectorsFailed: detected.detectorsFailed.length,
        findings: detected.findings.length,
        persistenceFailures: persistence.failed || 0,
        connected: detected.connected
    });

    return Object.freeze({
        outcome,
        conclusive: isConclusive(outcome),

        detectorsRun: detected.detectorsRun,
        detectorsTotal: detected.detectorsTotal,
        detectorsFailed: detected.detectorsFailed,

        findingsDetected: detected.findings.length,
        findingsOpened: persistence.opened || 0,
        findingsSeen: persistence.seen || 0,
        findingsSkipped: persistence.skipped || 0,
        persistenceFailures: persistence.failed || 0,

        excluded: detected.excluded,

        // The findings themselves, for a caller that wants to
        // alert on them. Frozen, and carrying no row, no actor
        // name, no scope value and no evidence - a subject id, a
        // code and a bounded detail.
        findings: detected.findings
    });

}


/**
 * The standing posture, measured.
 *
 * Counts come from the database. A posture that asserted its
 * own numbers would be a comment.
 */
export async function describeControlPlaneRecovery({
    db = pool
} = {}) {

    const row = (await db.query(`
        SELECT
        (SELECT count(*)::int
         FROM reconciliation_discrepancies
         WHERE discrepancy_type LIKE 'CONTROL\\_PLANE\\_%'
           AND status <> 'RESOLVED') AS live,
        (SELECT count(*)::int
         FROM reconciliation_discrepancies
         WHERE discrepancy_type LIKE 'CONTROL\\_PLANE\\_%')
           AS total
    `)).rows[0];

    return Object.freeze({
        detectors: DETECTORS.length,
        liveDiscrepancies: Number(own(row, "live")),
        totalDiscrepancies: Number(own(row, "total")),

        // What this module is allowed to do, stated where a
        // reader looks for it.
        detects: true,
        resolves: false,
        activates: false,
        deletes: false
    });

}


export default reconcileControlPlane;
