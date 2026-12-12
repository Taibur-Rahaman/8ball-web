// ============================================================
// APPROVAL DRIFT RECONCILIATION - CP235
// ============================================================
//
// One sweep: discover approvals, verify each through CP234,
// record what drifted, report. Nothing else.
//
// ---- VERIFY -> RECORD -> EXPOSE. NEVER REPAIR ----
//
// Every existing reconciliation in this repository is
// detection-only and says so. CP189's ledger sweep "writes a
// report, never a correction"; CP221's payout worker is
// lookup-only and cannot send. This one holds the same line for
// approvals: it revokes nothing, disables nothing, registers
// nothing, mutates no allowlist and moves no money.
//
// The temptation is sharper here than anywhere else, because
// CP234 can tell you an approved rail is no longer valid, and
// the obvious next line of code turns it off. That line is not
// here on purpose. Detecting drift and acting on it are
// different authorities, and a sweep that could turn a rail off
// is a sweep that could turn one on.
//
// ---- IT REUSES, IT DOES NOT DUPLICATE ----
//
// CP192 run history, CP190's persistence-outcome model, CP189's
// discrepancy store with its deterministic key and partial live
// index, CP186's OPEN/ACKNOWLEDGED/RESOLVED lifecycle, CP191's
// signals and CP223's alert contract. Not one of them is
// reimplemented; CP235 adds the translation between CP234 and
// the store, and the bounded loop around it.
//
// ---- AND IT ADDS NO TIMER ----
//
// server.js already owns a reconciliation cadence - a modulo on
// the reaper tick, chosen deliberately over a second scheduler
// ("no second timer, no scheduler, no cursor state to keep
// correct"). This sweep is called from the same place. A second
// recurring worker would be a second thing to shut down, a
// second thing to prevent overlapping, and a second thing to get
// wrong.

import pool from "../config/database.js";

import {
    verifyApproval,
    summariseVerifications,
    VERIFICATION_STATUS,
    DRIFT
} from "../audit/ApprovalVerificationContract.js";

import {
    productionReaders,
    currentEnvironment,
    evidenceEnvironmentFor
} from "../audit/ApprovalVerificationService.js";

import {
    APPROVAL_EVENT,
    AUDIT_INTEGRITY,
    verifyChain
} from "../audit/ApprovalAuditContract.js";

import {
    findingsFromVerification,
    categoriesOf,
    highestSeverity,
    FINDING_SEVERITY,
    ALERTING_SEVERITIES,
    FINDING_CATEGORY
} from "./ApprovalDriftContract.js";

import {
    recordReconciliationFindings,
    RECONCILIATION_OUTCOME
} from "./ReconciliationDiscrepancyStore.js";

/** Own, enumerable properties only. */
const own = (source, key) =>
    Object.prototype.hasOwnProperty.call(Object(source), key)
        ? source[key]
        : undefined;


/** The source string this sweep stamps on its findings. */
export const DRIFT_SOURCE = "ApprovalDriftReconciliation";


// ============================================================
// PHASE 7 - BOUNDS
// ============================================================

/**
 * What one run is allowed to do.
 *
 * ---- EVERY SWEEP IN THIS REPOSITORY IS BOUNDED ----
 *
 * CP221's payout worker takes a batch; CP218's event recovery
 * takes a limit; CP189's ledger sweep reduced its CADENCE rather
 * than its scope because its scope could not be safely bounded.
 * This one can be, because approvals are discovered in chain
 * order and the cursor is the chain position.
 *
 * The limits are generous relative to reality - there are zero
 * approvals today and there will never be many - and they exist
 * so that "many" cannot become "unbounded" by accident.
 */
export const DRIFT_LIMITS = Object.freeze({
    /** Approvals verified in one run. */
    MAX_APPROVALS: 200,

    /** Findings recorded in one run, across all approvals. */
    MAX_FINDINGS: 500,

    /** Findings from ONE approval. A rail with more than this
     *  wrong with it does not need the rest enumerated. */
    MAX_FINDINGS_PER_APPROVAL: 50,

    /** Wall-clock ceiling. Checked between approvals, never
     *  mid-approval: abandoning a verification half-way would
     *  produce a partial finding set that looks like a healthy
     *  one. */
    MAX_RUN_MS: 30_000,

    /** Consecutive verification failures before the run stops
     *  and says so. A sweep that fails on every approval is
     *  broken, and continuing produces a long report of one
     *  problem. */
    MAX_CONSECUTIVE_FAILURES: 5
});


// ============================================================
// PHASE 11 - THE SUMMARY
// ============================================================

/** Every counter a run reports. Bounded and deterministic. */
export const SUMMARY_FIELDS = Object.freeze([
    "processed", "valid", "invalid", "corrupted", "superseded",
    "revoked", "expired", "notFound",
    "findingsOpened", "findingsSeen", "findingsSkipped",
    "verificationFailures", "persistenceFailures",
    "criticalFindings", "highFindings",
    "limitReached", "status"
]);


const emptySummary = () => ({
    processed: 0, valid: 0, invalid: 0, corrupted: 0,
    superseded: 0, revoked: 0, expired: 0, notFound: 0,
    findingsOpened: 0, findingsSeen: 0, findingsSkipped: 0,
    verificationFailures: 0, persistenceFailures: 0,
    criticalFindings: 0, highFindings: 0,
    limitReached: null, status: RECONCILIATION_OUTCOME.CLEAN
});


// ============================================================
// PHASE 6 - DISCOVERY
// ============================================================

/**
 * Clamps a caller's batch size.
 *
 * ---- EXPORTED SO THE CLAMP CAN BE ASSERTED DIRECTLY ----
 *
 * A mutant that replaced this with `limit` survived: the scratch
 * database holds two approvals, so a clamped read and an
 * unclamped one return the same two rows and no end-to-end
 * assertion can tell them apart without inserting two hundred
 * approvals to prove one `Math.min`.
 *
 * CP234 hit the identical shape with its page size and took the
 * same decision: test the arithmetic where it lives.
 */
export function boundedApprovalLimit(limit) {

    return Math.min(
        Number.isInteger(limit) && limit > 0
            ? limit : DRIFT_LIMITS.MAX_APPROVALS,
        DRIFT_LIMITS.MAX_APPROVALS);

}


/**
 * The approvals worth verifying.
 *
 * ---- CURRENTNESS IS CP233's RULE, NOT A NEW ONE ----
 *
 * The brief forbids inventing an approval-currentness rule, and
 * CP233 already has one: the current state is a fold over
 * immutable events, and only an APPROVED row is a decision that
 * could still be live.
 *
 * So discovery selects APPROVED rows and lets CP234 decide what
 * each one is now - including that a later terminal row ended
 * it. A row that has been revoked still gets verified once and
 * reported as REVOKED, because "this rail was turned off and
 * here is when" is a question an operator asks.
 *
 * ---- PHASE 8: SKIP LOCKED, NOT A NEW LOCK ----
 *
 * Two workers must not verify the same approval at once. The
 * repository already has exactly one answer to that - `FOR
 * UPDATE SKIP LOCKED`, used by CP218's event recovery and
 * CP221's payout sweep - and this uses it rather than inventing
 * a second protocol.
 *
 * The lock is taken on the APPROVAL row. It is never written:
 * migration 022 refuses UPDATE outright, so the lock is purely a
 * claim on the work, which is what SKIP LOCKED is for.
 */
export async function discoverApprovals({
    client = null,
    limit = DRIFT_LIMITS.MAX_APPROVALS,
    afterChainPosition = 0
} = {}) {

    if (!client || typeof client.query !== "function") {
        throw new Error(
            "discoverApprovals requires a transaction client: " +
            "FOR UPDATE SKIP LOCKED outside a transaction takes " +
            "no lock at all, so two workers would claim the " +
            "same approval.");
    }

    const bounded = boundedApprovalLimit(limit);

    const found = await client.query(
        `
        SELECT
            chain_position AS "chainPosition",
            schema_version AS "schemaVersion",
            record_id AS "recordId",
            environment,
            subject_type AS "subjectType",
            subject_identity AS "subjectIdentity",
            asset, network, provider, direction, event,
            approval_state AS "approvalState",
            evidence_set_identity AS "evidenceSetIdentity",
            evidence_digest AS "evidenceDigest",
            provenance_summary AS "provenanceSummary",
            authority_identity AS "authorityIdentity",
            authority_capability AS "authorityCapability",
            approved_at AS "approvedAt",
            supersedes_record_id AS "supersedesRecordId",
            previous_hash AS "previousHash",
            record_hash AS "recordHash"
        FROM production_approval_audit
        WHERE event = $1
        AND chain_position > $2
        ORDER BY chain_position ASC
        LIMIT $3
        FOR UPDATE SKIP LOCKED
        `,
        [APPROVAL_EVENT.APPROVED, afterChainPosition, bounded]
    );

    return found.rows.map((row) => Object.freeze({
        ...row,
        chainPosition: Number(row.chainPosition),
        approvedAt: row.approvedAt instanceof Date
            ? row.approvedAt.toISOString()
            : row.approvedAt
    }));

}


/**
 * The terminal events for a set of approvals, for lifecycle.
 *
 * Read once for the whole batch rather than per approval: CP234
 * needs the history to decide SUPERSEDED/REVOKED/EXPIRED, and N
 * round trips for a question one query answers is the kind of
 * thing that turns a bounded sweep into a slow one.
 */
export async function loadTerminalEvents({
    client = null,
    limit = DRIFT_LIMITS.MAX_APPROVALS
} = {}) {

    const found = await client.query(
        `
        SELECT event,
               supersedes_record_id AS "supersedesRecordId"
        FROM production_approval_audit
        WHERE event <> $1
        ORDER BY chain_position ASC
        LIMIT $2
        `,
        [APPROVAL_EVENT.APPROVED, limit]
    );

    return found.rows.map((row) => Object.freeze({ ...row }));

}


// ============================================================
// PHASE 5 - THE RUN
// ============================================================

/**
 * Verifies every discoverable approval and records what drifted.
 *
 * ---- SAFE TRANSACTION BOUNDARIES ----
 *
 * PHASE 7 forbids one huge transaction around every approval,
 * and CP189 already explained why in the other direction: each
 * finding is its own autocommit statement so one unstorable
 * finding cannot discard every real one detected alongside it.
 *
 * So the shape is: ONE short transaction to claim and read the
 * batch, released before any verification happens; verification
 * entirely in memory; findings persisted per-finding by CP189's
 * store. No transaction is held across a verification, and none
 * is held across a round trip it does not need.
 *
 * ---- PHASE 11: ONE FAILURE LOSES NOTHING ELSE ----
 *
 * An approval that cannot be verified is counted and skipped.
 * The other approvals' findings are already persisted or will
 * be, and the run reports the failure rather than hiding it.
 *
 * @returns {Promise<object>} frozen summary
 */
export async function reconcileApprovalDrift({
    db = pool,
    now = null,
    checkedAt = null,
    readers = null,
    environmentContext = null,
    currentEvidence = null,
    grantedAuthorities = [],
    reconciliationProvisioned = false,
    limit = DRIFT_LIMITS.MAX_APPROVALS,
    maxFindings = DRIFT_LIMITS.MAX_FINDINGS,
    maxRunMs = DRIFT_LIMITS.MAX_RUN_MS,
    clock = () => Date.now(),
    correlationId = null
} = {}) {

    const summary = emptySummary();
    const startedAt = clock();

    const results = [];
    const allFindings = [];

    let approvals = [];
    let terminals = [];

    // ---- 1. CLAIM AND READ, THEN LET GO ----
    const client = await db.connect();

    try {
        await client.query("BEGIN");
        approvals = await discoverApprovals({ client, limit });
        terminals = await loadTerminalEvents({ client });
        await client.query("COMMIT");
    } catch (error) {
        try { await client.query("ROLLBACK"); } catch { /* the
            connection is already unusable; the throw below is
            the thing that matters */ }
        throw error;
    } finally {
        client.release();
    }

    const resolved = readers || productionReaders();

    const environment = environmentContext || currentEnvironment();

    const evidenceEnvironment =
        evidenceEnvironmentFor(environment);

    let consecutiveFailures = 0;

    // ---- 2. VERIFY, IN MEMORY, HOLDING NOTHING ----
    for (const approval of approvals) {

        if (clock() - startedAt > maxRunMs) {
            summary.limitReached = "MAX_RUN_MS";
            break;
        }

        if (allFindings.length >= maxFindings) {
            summary.limitReached = "MAX_FINDINGS";
            break;
        }

        if (consecutiveFailures >=
            DRIFT_LIMITS.MAX_CONSECUTIVE_FAILURES) {
            summary.limitReached = "MAX_CONSECUTIVE_FAILURES";
            break;
        }

        let result = null;

        try {

            result = verifyApproval({
                record: approval,
                history: terminals,
                currentEvidence,
                environment: evidenceEnvironment,
                now,
                checkedAt,
                grantedAuthorities,
                reconciliationProvisioned,
                ...resolved
            });

            consecutiveFailures = 0;

        } catch {

            // ---- A VERIFICATION FAILURE IS NOT A FINDING ----
            //
            // It means the verifier could not answer, which is
            // different from answering "this drifted". Recording
            // it as drift would put a bug in the operator's
            // discrepancy queue wearing an approval's name.
            //
            // No exception text is captured: PHASE 1 forbids
            // transient exception text in a finding, and this
            // counter is what the run reports instead.
            summary.verificationFailures += 1;
            consecutiveFailures += 1;
            continue;

        }

        summary.processed += 1;
        results.push(result);

        const state = own(result, "currentState");

        if (state === VERIFICATION_STATUS.VALID) { summary.valid += 1; }
        if (state === VERIFICATION_STATUS.INVALID) { summary.invalid += 1; }
        if (state === VERIFICATION_STATUS.CORRUPTED) { summary.corrupted += 1; }
        if (state === VERIFICATION_STATUS.SUPERSEDED) { summary.superseded += 1; }
        if (state === VERIFICATION_STATUS.REVOKED) { summary.revoked += 1; }
        if (state === VERIFICATION_STATUS.EXPIRED) { summary.expired += 1; }
        if (state === VERIFICATION_STATUS.NOT_FOUND) { summary.notFound += 1; }

        const translated = findingsFromVerification(result, {
            maxFindings: DRIFT_LIMITS.MAX_FINDINGS_PER_APPROVAL
        });

        summary.findingsSkipped += translated.skipped.length;

        for (const finding of translated.findings) {
            if (allFindings.length < maxFindings) {
                allFindings.push(finding);
            } else {
                summary.findingsSkipped += 1;
            }
        }

    }

    summary.criticalFindings = allFindings.filter((finding) =>
        finding.severity === FINDING_SEVERITY.CRITICAL).length;

    summary.highFindings = allFindings.filter((finding) =>
        finding.severity === FINDING_SEVERITY.HIGH).length;

    // ---- 3. PERSIST, THROUGH CP189's STORE ----
    //
    // PHASE 10. `recordReconciliationFindings` already
    // distinguishes a finding the data rules refuse from a store
    // that failed, and reports PERSISTENCE_FAILURE for the
    // second. That distinction is CP190's and is used verbatim
    // rather than re-derived.
    let persistence = {
        status: RECONCILIATION_OUTCOME.CLEAN,
        opened: 0, seen: 0, skipped: 0, failed: 0
    };

    if (allFindings.length > 0) {

        persistence = await recordReconciliationFindings(
            allFindings, {
                source: DRIFT_SOURCE,
                correlationId,
                db
            });

    }

    summary.findingsOpened = persistence.opened || 0;
    summary.findingsSeen = persistence.seen || 0;
    summary.findingsSkipped += persistence.skipped || 0;
    summary.persistenceFailures = persistence.failed || 0;

    // ---- 4. THE RUN'S OWN OUTCOME ----
    //
    // A persistence failure OUTRANKS findings being present.
    // PHASE 10: a run that could not store what it found must
    // not report success, and must not report merely
    // "findings present" either - the operator's queue is
    // incomplete and that is the more important fact.
    summary.status = summary.persistenceFailures > 0
        ? RECONCILIATION_OUTCOME.PERSISTENCE_FAILURE
        : allFindings.length > 0
            ? RECONCILIATION_OUTCOME.FINDINGS_PRESENT
            : RECONCILIATION_OUTCOME.CLEAN;

    return Object.freeze({
        ...summary,
        findings: Object.freeze([...allFindings]),
        categories: categoriesOf(allFindings),
        highestSeverity: highestSeverity(allFindings),
        verification: summariseVerifications(results),

        // Said out loud, because a drift report is the object
        // most likely to be mistaken for a licence to act on it.
        repairedAnything: false,
        approvalsMutated: false,
        railsDisabled: false,
        approvalsRevoked: false,
        configurationMutated: false,
        providerContacted: false
    });

}


// ============================================================
// PHASE 12/13 - WHEN TO ALERT
// ============================================================

/**
 * Which operational signals this run should raise.
 *
 * ---- TRANSITIONS, NOT OCCURRENCES ----
 *
 * PHASE 13. The same unchanged finding must not alert every
 * sweep, and CP189's store already distinguishes the two cases
 * it needs: `opened` counts findings that were NEW, `seen`
 * counts ones that were already live and merely had their
 * counters bumped.
 *
 * So an alert follows `opened` and never `seen`. A rail that has
 * been broken for a month produces one alert, not thirty - and
 * the fact that it is still broken is visible in the
 * observation count, where it belongs.
 *
 * ---- AND IT DECIDES, IT DOES NOT EMIT ----
 *
 * This returns which signals apply. CP223's contract owns
 * emission, deduplication windows and transport, and calling it
 * from here would mean two places deciding what an alert is.
 *
 * @returns {object} frozen { signals, severity }
 */
export function alertDecisionFor(summary) {

    const signals = [];

    if (summary === null || typeof summary !== "object") {
        return Object.freeze({
            signals: Object.freeze([]), severity: null
        });
    }

    // A persistence failure is always worth saying. The operator
    // queue is incomplete, which is the one condition where
    // silence is actively misleading.
    if (own(summary, "persistenceFailures") > 0) {
        signals.push("RECONCILIATION_PERSISTENCE_FAILURE");
    }

    // Repeated verification failure: the verifier could not
    // answer, which is a bug rather than drift.
    if (own(summary, "limitReached") ===
        "MAX_CONSECUTIVE_FAILURES") {
        signals.push("RECONCILIATION_PERSISTENCE_FAILURE");
    }

    // NEW findings only. A finding that was already live is not
    // news, however loud it is.
    const opened = own(summary, "findingsOpened") || 0;

    if (opened > 0 && ALERTING_SEVERITIES.includes(
        own(summary, "highestSeverity"))) {
        signals.push("RECONCILIATION_UNRESOLVED");
    }

    return Object.freeze({
        signals: Object.freeze([...new Set(signals)]),
        severity: own(summary, "highestSeverity") || null
    });

}


// ============================================================
// PHASE 14 - METRICS
// ============================================================

/**
 * Bounded counters for a status surface.
 *
 * ---- NO HIGH-CARDINALITY LABEL, AND NONE IS POSSIBLE ----
 *
 * PHASE 14 forbids labelling a metric with an approval id,
 * provider, network or user. None of those appears here: every
 * key is a fixed counter name or a member of a closed
 * vocabulary, so the series count is bounded by the size of
 * FINDING_CATEGORY and FINDING_SEVERITY no matter how many
 * approvals exist.
 *
 * The reason is worth stating: an approval id is a sha256, so
 * one metric labelled with one produces a new time series per
 * approval forever.
 */
export function driftMetrics(summary) {

    const base = Object.fromEntries(
        SUMMARY_FIELDS
            .filter((field) => field !== "status" &&
                field !== "limitReached")
            .map((field) => [field,
                Number(own(summary, field)) || 0]));

    // A metric is a report, not a parser. A malformed summary
    // yields zeros rather than throwing - a monitoring path that
    // can crash on bad input is a monitoring path that goes dark
    // exactly when something is already wrong.
    const raw = own(summary, "findings");
    const findings = Array.isArray(raw) ? raw : [];

    const byCategory = Object.fromEntries(
        Object.values(FINDING_CATEGORY).map((category) => [
            category,
            findings.filter((f) => own(f, "code") === category).length
        ]));

    const bySeverity = Object.fromEntries(
        Object.values(FINDING_SEVERITY).map((severity) => [
            severity,
            findings.filter((f) =>
                own(f, "severity") === severity).length
        ]));

    return Object.freeze({
        ...base,
        status: own(summary, "status") ||
            RECONCILIATION_OUTCOME.CLEAN,
        byCategory: Object.freeze(byCategory),
        bySeverity: Object.freeze(bySeverity),

        // Never labelled, never emitted.
        approvalIdsIncluded: false,
        providerLabelsIncluded: false,
        networkLabelsIncluded: false
    });

}


// ============================================================
// PHASE 15/17 - THE READ SURFACE
// ============================================================

/**
 * What is currently open, and what stopped being observed.
 *
 * ---- CP235 DOES NOT AUTO-RESOLVE, AND THE SCHEMA SAYS WHY ----
 *
 * The obvious behaviour when drift disappears is to resolve the
 * finding. Migration 016 forbids it: `resolved_by` is a NOT NULL
 * foreign key into `users`, so a RESOLVED row means A PERSON
 * resolved it. Auto-resolving would need a synthetic user, which
 * is inventing an operator to make a status column agree with a
 * sweep.
 *
 * That is CP186/CP187's semantics and CP235 consumes them rather
 * than competing. So when drift disappears the finding simply
 * stops being OBSERVED - `last_observed_at` stops advancing and
 * `observation_count` stops climbing - and this surface makes
 * that visible without changing a row.
 *
 * A finding that has gone stale is the operator's signal that it
 * is now safe to resolve. Resolution stays a human act, which is
 * also what keeps it distinguishable from approval.
 *
 * ---- RECURRENCE FALLS OUT OF THE EXISTING INDEX ----
 *
 * 016's live unique index is partial on `status <> 'RESOLVED'`.
 * A resolved finding is therefore outside it, so the same drift
 * returning re-opens as a NEW row while the resolved one stays
 * exactly as the operator left it. History is preserved by the
 * index, not by discipline.
 *
 * Read-only. Every query here is a SELECT.
 */
export async function describeApprovalDriftPosture({
    db = pool,
    staleAfterMs = 3_600_000,
    now = null,
    limit = 200
} = {}) {

    const at = now === null ? new Date() : new Date(now);

    const open = await db.query(
        `
        SELECT
            discrepancy_type AS "category",
            drift_code AS "driftCode",
            drift_direction AS "direction",
            severity,
            status,
            observation_count AS "observationCount",
            opened_at AS "openedAt",
            last_observed_at AS "lastObservedAt"
        FROM reconciliation_discrepancies
        WHERE subject_approval_id IS NOT NULL
        AND status <> 'RESOLVED'
        ORDER BY severity, drift_code
        LIMIT $1
        `,
        [Math.min(Number(limit) || 200, 500)]
    );

    const rows = open.rows;

    const stale = rows.filter((row) => {
        const seen = row.lastObservedAt instanceof Date
            ? row.lastObservedAt.getTime()
            : Date.parse(row.lastObservedAt);
        return Number.isFinite(seen) &&
            at.getTime() - seen > staleAfterMs;
    });

    const bySeverity = Object.fromEntries(
        Object.values(FINDING_SEVERITY).map((severity) => [
            severity,
            rows.filter((row) => row.severity === severity).length
        ]));

    const byCategory = Object.fromEntries(
        Object.values(FINDING_CATEGORY).map((category) => [
            category,
            rows.filter((row) => row.category === category).length
        ]));

    return Object.freeze({
        openFindings: rows.length,

        // Open, and NOT seen in recent sweeps: the underlying
        // drift is probably gone and an operator may now resolve
        // it. Reported, never acted on.
        staleFindings: stale.length,

        unresolvedCritical: rows.filter((row) =>
            row.severity === FINDING_SEVERITY.CRITICAL).length,

        bySeverity: Object.freeze(bySeverity),
        byCategory: Object.freeze(byCategory),

        // What this surface is not.
        readOnly: true,
        autoResolves: false,
        repairsDrift: false,
        revokesApprovals: false,
        disablesRails: false,
        approvalIdsIncluded: false
    });

}


export default reconcileApprovalDrift;
