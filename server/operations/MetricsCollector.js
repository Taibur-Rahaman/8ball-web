// ============================================================
// METRICS COLLECTOR - PULL, NOT PUSH
// ============================================================
//
// CP205. CP204 built the metric store and left it unwired. The
// obvious way to fill it is to go into WorkerTracker, the
// reconciliation state and the payout config and add
// `incrementCounter(...)` calls at each interesting moment.
//
// This module does the opposite, for one reason:
//
//     A PULL CANNOT ALTER THE THING IT OBSERVES.
//
// Every subsystem here already keeps the numbers - WorkerTracker
// has `started` and `inFlight`, the reconciliation state has
// `runsStarted` and `runsCompleted`. Those counts are maintained
// by code that is already tested and already correct. Editing
// that code to announce itself to a metrics layer would put new
// statements inside working lifecycle paths to learn something
// readable from outside.
//
// So this module calls the existing describe*() functions, which
// are pure readers, and copies what they return into bounded
// metrics. WorkerTracker is not modified. The reconciliation
// subsystem is not modified. The payout gate is not modified.
//
// ---- WHAT THIS MODULE MAY AND MAY NOT DO ----
//
// It imports read-only describe/resolve functions. It does NOT
// import the database pool, the wallet, escrow, settlement, or an
// HTTP client, and it never writes to any subsystem it reads.
//
// ---- HONEST LIMITS ----
//
// Pulling gets fewer metrics than pushing would, and the gaps are
// named rather than papered over. `describeWorkerTracker()`
// reports `started` across ALL workers, not per worker - so
// worker_entries_total is recorded WITHOUT a worker label. A
// per-worker figure would require push instrumentation inside
// WorkerTracker, which is exactly the edit this design avoids.
// Recording an aggregate under a worker label would be a lie with
// good formatting.
//
// UNAVAILABLE_BY_PULL below lists every metric this approach
// cannot supply and why.

import {
    describeWorkerTracker,
    DRAIN_RESULT
} from "../lifecycle/WorkerTracker.js";

import {
    describeReconciliationHealth
} from "../reconciliation/ReconciliationOperationalState.js";

import {
    WITHDRAWAL_SEND_IMPLEMENTED
} from "../config/payments.js";

import {
    resolveProvider,
    isSendAvailable
} from "../payments/payoutProvider.js";

import {
    describeBackupReadiness
} from "./BackupDestinationContract.js";

import {
    ENCRYPTION_MECHANISM,
    computeRpoEvidence
} from "./BackupJobContract.js";

import {
    RPO_RELATION,
    READINESS_STATE,
    describeBackupOperations
} from "./BackupOperationalReadiness.js";

import {
    COUNTER,
    GAUGE,
    setGauge,
    syncCounter,
    incrementCounter,
    snapshotMetrics
} from "./OperationalMetrics.js";

/**
 * Metrics the pull approach genuinely cannot supply, with the
 * reason. Present in the snapshot so an operator reading a
 * dashboard sees a stated gap rather than a silent zero.
 */
export const UNAVAILABLE_BY_PULL = Object.freeze({
    "reconciliation_runs_total{outcome}":
        "describeReconciliationHealth reports lastOutcome only, " +
        "not a cumulative count per outcome",

    reconciliation_findings_total:
        "newIncidentsLastRun is per-run, not cumulative",

    reconciliation_persistence_failures_total:
        "consecutivePersistenceFailures RESETS on success, so it " +
        "is not a cumulative total",

    reconciliation_unresolved_total:
        "REQUIRES_POSTGRESQL - an open-discrepancy count is a " +
        "database query, not process state",

    "worker_entries_total{worker}":
        "describeWorkerTracker aggregates started across workers",

    worker_drain_timeouts_total:
        "lastDrainResult describes only the most recent drain",

    process_restarts_total:
        "NOT IMPLEMENTED - unknowable without durable storage"
});

/**
 * Reads every available source and updates the metric store.
 *
 * Safe to call on any schedule, including per-scrape: it performs
 * no I/O, acquires no lock and mutates nothing outside the metric
 * store.
 *
 * Never throws. A monitoring fault must not propagate into
 * whatever called it - and the most likely caller is a request
 * handler.
 *
 * @returns {{collected: string[], failed: string[]}}
 */
export function collectOperationalMetrics() {

    const collected = [];
    const failed = [];

    // Each source is isolated: a throw in one must not prevent
    // the others from being read.
    const attempt = (label, fn) => {
        try {
            fn();
            collected.push(label);
        } catch {
            // The error is deliberately not rethrown and not
            // logged with its message - a describe() failure is
            // an observability problem, and turning it into
            // console noise during an incident helps nobody.
            failed.push(label);
        }
    };

    attempt("process", () => {
        setGauge(GAUGE.PROCESS_UPTIME_SECONDS,
            Math.floor(process.uptime()));
    });

    attempt("workers", () => {

        const w = describeWorkerTracker();

        setGauge(GAUGE.WORKERS_ACTIVE, w.inFlight);

        // Aggregate, unlabelled - see the note at the top.
        syncCounter(COUNTER.WORKER_ENTRIES, w.started);

        // lastDrainResult is a point observation, so it can only
        // ever raise the timeout counter by the single most
        // recent drain. Recorded as an observation of the last
        // drain, not as a cumulative history.
        if (w.lastDrainResult === DRAIN_RESULT.TIMED_OUT) {
            syncCounter(COUNTER.SHUTDOWN_DRAIN_TIMEOUTS, 1,
                { result: "TIMED_OUT" });
        }

    });

    attempt("reconciliation", () => {

        const r = describeReconciliationHealth();

        // runsCompleted IS cumulative for the process lifetime.
        syncCounter(COUNTER.RECONCILIATION_RUNS, r.runsCompleted);

    });

    attempt("backup-posture", () => {

        // ---- CP225. DERIVED, NEVER DECLARED ----
        //
        // Read through describeBackupReadiness every collection
        // rather than cached at import, for the reason the payout
        // posture below gives: a cached posture keeps reporting
        // the old value after the underlying one changes, which
        // is the single failure these gauges exist to catch.
        //
        // Called with no descriptor and no evidence, which is the
        // production state. It is NOT hard-coded to zero - the
        // function computes it, so the day a real descriptor
        // arrives these move on their own.
        const readiness = describeBackupReadiness({
            encryptionMechanism: ENCRYPTION_MECHANISM
        });

        setGauge(GAUGE.BACKUP_DESTINATION_CONFIGURED,
            readiness.BACKUP_DESTINATION_CONFIGURED ? 1 : 0);

        setGauge(GAUGE.BACKUP_OFF_HOST_VERIFIED,
            readiness.BACKUP_OFF_HOST_VERIFIED ? 1 : 0);

        setGauge(GAUGE.BACKUP_ENCRYPTION_CONFIGURED,
            readiness.BACKUP_ENCRYPTION_CONFIGURED ? 1 : 0);

        setGauge(GAUGE.BACKUP_ENCRYPTION_VERIFIED,
            readiness.BACKUP_ENCRYPTION_VERIFIED ? 1 : 0);

        // The RPO evidence grade, reduced to one bit. Computed
        // from an empty run history, which is what exists.
        setGauge(GAUGE.BACKUP_RPO_MEASURED,
            computeRpoEvidence([]).measured === true ? 1 : 0);

        // ---- CP226. THE READINESS CONTRACT, DERIVED ----
        //
        // Called with no evidence, which is the production
        // state. Nothing here is hard-coded to zero: the
        // contract computes it, so the day real evidence exists
        // these gauges move on their own.
        const ops = describeBackupOperations();

        setGauge(GAUGE.BACKUP_RPO_WITHIN_TARGET,
            ops.rpoRelation === RPO_RELATION.MEASURED_WITHIN_TARGET
                ? 1
                : 0);

        setGauge(GAUGE.BACKUP_RESTORE_REHEARSAL_VERIFIED,
            ops.restoreRehearsal === READINESS_STATE.VERIFIED
                ? 1
                : 0);

        setGauge(GAUGE.BACKUP_ALERT_DESTINATION_CONFIGURED,
            ops.alerting === READINESS_STATE.CONFIGURED ? 1 : 0);

        setGauge(GAUGE.BACKUP_ON_CALL_CONFIGURED,
            ops.onCall === READINESS_STATE.CONFIGURED ? 1 : 0);

        setGauge(GAUGE.BACKUP_SCHEDULER_CONFIGURED,
            ops.scheduler === READINESS_STATE.CONFIGURED ? 1 : 0);

        // VERIFIED, not CONFIGURED. The existing
        // backup_destination_configured gauge answers a different
        // question and both are published, because CP225's
        // finding was that those are different states.
        setGauge(GAUGE.BACKUP_DESTINATION_VERIFIED,
            ops.destination === READINESS_STATE.VERIFIED ? 1 : 0);

        setGauge(GAUGE.BACKUP_OPERATIONS_READY,
            ops.ready === true ? 1 : 0);

    });

    attempt("payout-posture", () => {

        // ---- THE SAFETY SIGNAL ----
        //
        // Read from the real modules every time rather than
        // cached at import. A cached posture would keep reporting
        // "closed" after the underlying value changed, which is
        // the one failure this metric exists to catch.
        setGauge(GAUGE.WITHDRAWAL_SEND_ENABLED,
            WITHDRAWAL_SEND_IMPLEMENTED === true ? 1 : 0);

        setGauge(GAUGE.PAYOUT_PROVIDER_CONFIGURED,
            resolveProvider().implemented === true ? 1 : 0);

        // Payout recovery is intentionally unwired; there is no
        // running recovery loop to report.
        setGauge(GAUGE.PAYOUT_RECOVERY_ACTIVE,
            isSendAvailable() === true ? 1 : 0);

    });

    return { collected, failed };

}

/** Records that a readiness probe failed. Never throws. */
export function noteReadinessFailure() {
    try {
        incrementCounter(COUNTER.DATABASE_READINESS_FAILURES);
    } catch {
        // See above: metrics must not disturb a health endpoint.
    }
}

/** Records that a shutdown began. Never throws. */
export function noteShutdownStarted() {
    try {
        incrementCounter(COUNTER.SHUTDOWNS);
    } catch {
        // A shutdown must not be able to fail because of a
        // counter.
    }
}

/**
 * Records a drain outcome. Never throws.
 *
 * @param {string} result a DRAIN_RESULT value
 */
export function noteDrainResult(result) {
    try {
        if (result === DRAIN_RESULT.TIMED_OUT) {
            incrementCounter(COUNTER.SHUTDOWN_DRAIN_TIMEOUTS,
                { result: "TIMED_OUT" });
        }
    } catch {
        // Never during shutdown.
    }
}

/**
 * Collects, then returns a snapshot with the stated gaps attached.
 */
export function operationalSnapshot() {

    const { collected, failed } = collectOperationalMetrics();

    return {
        ...snapshotMetrics(),
        sourcesCollected: collected,
        sourcesFailed: failed,
        unavailableByPull: UNAVAILABLE_BY_PULL
    };

}

export default operationalSnapshot;
