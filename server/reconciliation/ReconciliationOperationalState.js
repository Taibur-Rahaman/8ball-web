// ============================================================
// RECONCILIATION OPERATIONAL STATE - THE SIGNAL, NOT A PLATFORM
// ============================================================
//
// CP191. CP190 ended by recording RECONCILIATION_ALERTING =
// NOT IMPLEMENTED and naming it a launch blocker. This is the
// narrowest thing that answers it honestly.
//
// ---- WHAT THIS IS ----
//
// Process-local operational state, a bounded event model, and a
// sink. It answers five questions an operator currently cannot
// ask at all:
//
//     has reconciliation run in this process?
//     did the last run complete?
//     was it CLEAN?
//     were its findings persisted?
//     is persistence failing repeatedly?
//
// ---- WHAT THIS IS NOT ----
//
// It is NOT external alert delivery. The Phase 0 audit found no
// metrics library, no alert transport and no logging library in
// this repository - eleven runtime dependencies, none of them
// monitoring - so there is nowhere for an alert to GO that does
// not mean adding a dependency, a credential and an outbound
// network call. All three are forbidden here and all three would
// deserve their own review.
//
// So:
//
//     OPERATIONAL_SIGNAL        IMPLEMENTED   (this file)
//     EXTERNAL_ALERT_DELIVERY   NOT_IMPLEMENTED
//     ALERT_TRANSPORT           NOT_CONFIGURED
//
// A console line is not a page at 3am. Saying otherwise is how a
// launch blocker gets quietly marked done, so the constant below
// says it in the source rather than only in a checkpoint report.
//
// ---- IT MOVES NO MONEY AND CANNOT ----
//
// It imports no wallet, no escrow, no settlement service, no
// payout provider and no database pool. It issues no SQL, opens
// no socket and reads no credential. It receives COUNTS that a
// reconciliation run already produced and remembers a few of
// them. Observation only.

/**
 * The operational events this module can emit.
 *
 * Three, and they are different facts. CP191's brief is explicit
 * that the first two must not be conflated, and the reason is
 * worth keeping next to the definition:
 *
 *   a persisted discrepancy is EVIDENCE
 *   a persistence failure means evidence could not be STORED
 *
 * One is a finding to triage. The other is the detector telling
 * you it has gone blind.
 */
export const RECONCILIATION_SIGNAL = Object.freeze({
    /**
     * Findings were detected and could NOT be durably recorded.
     * RECONCILIATION_OUTCOME === PERSISTENCE_FAILURE.
     */
    RECONCILIATION_PERSISTENCE_FAILURE:
        "RECONCILIATION_PERSISTENCE_FAILURE",

    /**
     * A NEW durable discrepancy was opened - one that was not
     * already live. See the deduplication note below: which run
     * gets to say this is decided by PostgreSQL, not by this
     * process.
     */
    RECONCILIATION_UNRESOLVED: "RECONCILIATION_UNRESOLVED",

    /**
     * Reserved and DELIBERATELY NEVER EMITTED. See
     * RECURRENCE_THRESHOLD.
     */
    RECONCILIATION_RECURRENCE: "RECONCILIATION_RECURRENCE"
});

/**
 * The health of RECONCILIATION. Not of the service.
 *
 * ---- WHY THIS IS NOT ON /readyz ----
 *
 * /readyz decides whether a load balancer keeps sending traffic
 * here. A wallet whose balance disagrees with its ledger is a
 * bookkeeping fact; it says nothing about this process's ability
 * to serve a request. Wiring one to the other would turn an
 * accounting incident into an availability incident - every
 * instance reporting the same discrepancy, every instance pulled
 * from rotation, the site down because the books were wrong.
 *
 * health.routes.js also states the other half of the reason: the
 * health endpoints are UNAUTHENTICATED and deliberately return no
 * inventory - "a health check is a yes/no, not an inventory".
 * Reconciliation status is operator information, so it lives
 * behind the operator's existing authorization instead.
 */
export const RECONCILIATION_HEALTH = Object.freeze({
    /** No run has completed in this process yet. */
    RECONCILIATION_UNKNOWN: "RECONCILIATION_UNKNOWN",

    /** Ran, completed, found nothing. */
    RECONCILIATION_HEALTHY: "RECONCILIATION_HEALTHY",

    /** Ran, found discrepancies, and stored every one of them. */
    RECONCILIATION_FINDINGS: "RECONCILIATION_FINDINGS",

    /** Ran, found discrepancies, could not store them. */
    RECONCILIATION_PERSISTENCE_FAILURE:
        "RECONCILIATION_PERSISTENCE_FAILURE"
});

/**
 * Where an emitted event actually goes.
 *
 * NOT_CONFIGURED, and that is the honest value. Phase 0 found no
 * transport to configure it with.
 */
export const ALERT_TRANSPORT = "NOT_CONFIGURED";

/**
 * How many observations of one discrepancy constitute a
 * recurrence worth its own event.
 *
 * ---- null, ON PURPOSE ----
 *
 * CP189 stores observation_count and last_observed_at, so the
 * EVIDENCE for a recurrence event exists. What does not exist is
 * a reviewed threshold, anywhere in this repository, for how many
 * observations of an unresolved discrepancy should escalate.
 *
 * Picking one here - 5, 10, 96 - would be inventing operational
 * policy inside a visibility checkpoint, and a threshold nobody
 * agreed to is worse than none: it produces an event stream whose
 * meaning no operator can explain, and it is exactly the kind of
 * number that later gets treated as though somebody chose it.
 *
 * So the absence is DOCUMENTED rather than filled.
 * RECONCILIATION_RECURRENCE is defined and never emitted, and
 * observationCount is surfaced in the snapshot so a human can
 * apply their own judgement. Setting a threshold is a product
 * decision and belongs to whichever checkpoint makes it.
 */
export const RECURRENCE_THRESHOLD = null;

/**
 * Bounded failure classification.
 *
 * Derived from counts that a run already produced - never from an
 * error object, and never from a message. A `pg` error names
 * hosts, roles and databases, and this vocabulary is fixed at
 * three values precisely so nothing variable can reach a log line
 * or an HTTP response through it.
 */
export const FAILURE_CLASSIFICATION = Object.freeze({
    /** Nothing failed. */
    NONE: "NONE",

    /** Some findings stored, some did not. */
    PARTIAL_PERSISTENCE_FAILURE: "PARTIAL_PERSISTENCE_FAILURE",

    /** Findings were detected and NOT ONE was stored. */
    TOTAL_PERSISTENCE_FAILURE: "TOTAL_PERSISTENCE_FAILURE"
});

/** The keys an emitted event may carry. Exactly these. */
export const EVENT_FIELDS = Object.freeze([
    "event",
    "severity",
    "outcome",
    "classification",
    "attempted",
    "opened",
    "seen",
    "skipped",
    "failed",
    "consecutiveFailures",
    "occurredAt",
    "transport"
]);

/** The keys the operational snapshot may carry. Exactly these. */
export const SNAPSHOT_FIELDS = Object.freeze([
    "health",
    "lastOutcome",
    "lastClassification",
    "lastStartedAt",
    "lastCompletedAt",
    "runsStarted",
    "runsCompleted",
    "newIncidentsLastRun",
    "observedLastRun",
    "refusedLastRun",
    "failedLastRun",
    "consecutivePersistenceFailures",
    "signalsEmitted",
    "signalsSuppressed",
    "emissionFailures",
    "alertTransport",
    "recurrenceThreshold",
    "processStartedAt",
    "durable"
]);

// ============================================================
// THE STATE
// ============================================================
//
// ---- PROCESS-LOCAL, AND SAID OUT LOUD ----
//
// Every field below is lost on restart. That is not a defect
// being tolerated quietly - the snapshot carries `durable: false`
// so that a reader of the HTTP response cannot mistake it for
// history, and DEPLOYMENT-visible behaviour matches: a freshly
// restarted process reports RECONCILIATION_UNKNOWN until its
// startup sweep completes, which is the truth.
//
// Durable execution history would need a table. CP191's brief
// says to stop and name that rather than sneak a migration in, so
// it is named: see the report's recommended next checkpoint.
//
// ---- BOUNDED ----
//
// Counters and two timestamps. No array, no map, no accumulating
// list of events - this runs in a process that is meant to stay
// up for weeks, and an in-memory event buffer nobody drains is
// how that process eventually dies of a diagnostic.

const PROCESS_STARTED_AT = new Date().toISOString();

const initialState = () => ({
    health: RECONCILIATION_HEALTH.RECONCILIATION_UNKNOWN,
    lastOutcome: null,
    lastClassification: FAILURE_CLASSIFICATION.NONE,
    lastStartedAt: null,
    lastCompletedAt: null,
    runsStarted: 0,
    runsCompleted: 0,
    newIncidentsLastRun: 0,
    observedLastRun: 0,
    refusedLastRun: 0,
    failedLastRun: 0,
    consecutivePersistenceFailures: 0,
    signalsEmitted: 0,
    signalsSuppressed: 0,
    emissionFailures: 0
});

let state = initialState();

/**
 * Test-only reset.
 *
 * Refused in production, in the same spirit as __testInternals in
 * server.js: a hook that can be reached from a live process is
 * not a test hook. Nothing in production calls this.
 */
export function __resetOperationalState() {

    if (process.env.NODE_ENV === "production") {
        throw new Error(
            "__resetOperationalState is a test-only accessor and " +
            "must never be used in production.");
    }

    state = initialState();

}

/** A reconciliation run has begun. */
export function noteReconciliationStarted(
    { occurredAt = null } = {}) {

    state.runsStarted += 1;
    state.lastStartedAt = occurredAt || new Date().toISOString();

    return state.lastStartedAt;

}

/**
 * Should THIS process emit a persistence-failure signal now?
 *
 * ---- TWO KINDS OF DEDUPLICATION, AND THEY DIFFER ----
 *
 * 1. NEW INCIDENTS are deduplicated BY THE DATABASE. A finding
 *    opens a row only if the partial unique index lets it, so
 *    exactly one run - in exactly one process - ever sees
 *    `created: true` for a given discrepancy_key. That makes
 *    incident deduplication correct across instances with no
 *    shared state, no lease and no leader election, which is
 *    what CP191 asks for and what the repository already has.
 *
 * 2. PERSISTENCE FAILURE is deduplicated PER PROCESS, and that
 *    is correct rather than a compromise: "this process cannot
 *    write" is a fact ABOUT this process. Another instance that
 *    can write is not covered by, and must not be silenced by,
 *    this one's failure.
 *
 * DEPLOYMENT.md contemplates N instances ("N instances allow
 * roughly N times the configured rate"), and `reaperRunning` is a
 * process-local guard, so two processes CAN sweep at once. Nothing
 * here assumes otherwise.
 *
 * ---- THE BACKOFF ----
 *
 * The sweep runs roughly every fifteen minutes. A database that
 * is down for a day would emit ninety-six identical lines. So the
 * signal fires on the 1st, 2nd, 4th, 8th ... consecutive failure
 * - every transition into failure is always reported, and a
 * continuing outage keeps saying so at a decreasing rate without
 * ever going fully silent.
 */
function shouldEmitFailure(consecutive) {

    if (consecutive < 1) {
        return false;
    }

    if (consecutive === 1) {
        return true;
    }

    // Powers of two: 1, 2, 4, 8, 16, 32 ...
    return (consecutive & (consecutive - 1)) === 0;

}

/** Exported for the test that pins the backoff shape. */
export function isFailureReportable(consecutive) {
    return shouldEmitFailure(consecutive);
}

/**
 * Classify a completed run's persistence result.
 *
 * From counts only. No error object crosses this boundary.
 */
export function classifyRun({ opened = 0, failed = 0 } = {}) {

    if (failed <= 0) {
        return FAILURE_CLASSIFICATION.NONE;
    }

    return opened > 0
        ? FAILURE_CLASSIFICATION.PARTIAL_PERSISTENCE_FAILURE
        : FAILURE_CLASSIFICATION.TOTAL_PERSISTENCE_FAILURE;

}

/**
 * Builds one operational event.
 *
 * ---- AN ALLOWLIST, AND NO SPREAD ----
 *
 * Every field is named. There is no `...summary`, no metadata
 * object and no pass-through of anything a caller handed in, so a
 * future column on the summary cannot arrive here by accident.
 *
 * What is structurally absent: no balance, no amount, no user id,
 * no wallet, no withdrawal, no address, no key, no token, no
 * credential, no provider payload, no error message. The event
 * carries COUNTS and a status.
 *
 * The discrepancy id and key are deliberately NOT included. This
 * event describes a RUN, not a row - and the rows are already
 * durable and already readable through the authorized listing,
 * which is the right place to look at one.
 */
export function buildSignalEvent(event, {
    outcome = null,
    classification = FAILURE_CLASSIFICATION.NONE,
    severity = "WARNING",
    attempted = 0,
    opened = 0,
    seen = 0,
    skipped = 0,
    failed = 0,
    consecutiveFailures = 0,
    occurredAt = null
} = {}) {

    const count = (value) =>
        Number.isInteger(value) && value >= 0 ? value : 0;

    return Object.freeze({
        event,
        severity,
        outcome,
        classification,
        attempted: count(attempted),
        opened: count(opened),
        seen: count(seen),
        skipped: count(skipped),
        failed: count(failed),
        consecutiveFailures: count(consecutiveFailures),
        occurredAt: occurredAt || new Date().toISOString(),
        transport: ALERT_TRANSPORT
    });

}

/**
 * The default sink. A structured console line, and nothing else.
 *
 * Stable event code first so a log search is a string match
 * rather than a regex over prose, following the repository's
 * existing `[subsystem]` prefix convention. There is no second
 * logger here: the repository has one convention - console with a
 * prefix - and CP191 uses it rather than introducing another.
 */
export function consoleSink(event) {

    const fields = EVENT_FIELDS
        .filter((key) => key !== "event")
        .map((key) => `${key}=${event[key]}`)
        .join(" ");

    console.error(`[reconciliation] ${event.event} ${fields}`);

}

/**
 * Emits one event, and CANNOT throw.
 *
 * ---- WHY THIS SWALLOWS EVERYTHING ----
 *
 * The caller is a reconciliation sweep that shares a tick with
 * three sweeps that recover money. A visibility mechanism that
 * could throw would be able to stop them, which would make the
 * alerting worse than the silence it replaced.
 *
 * ---- AND WHY IT DOES NOT ALERT ABOUT ITSELF ----
 *
 * A sink failure is counted and logged ONCE, directly, without
 * going back through emit(). Re-entering the emitter to report
 * that the emitter failed is how a diagnostic becomes an infinite
 * loop, and the loop would run inside the money sweep's tick.
 *
 * The failure is still observable: emissionFailures appears in
 * the snapshot, so an operator reading the status sees that the
 * signal path itself is broken.
 *
 * @returns {boolean} true if the sink accepted the event.
 */
export function emitSignal(event, sink = consoleSink) {

    try {

        sink(event);
        state.signalsEmitted += 1;

        return true;

    } catch {

        state.emissionFailures += 1;

        // Directly, not through emitSignal. No recursion, and no
        // detail from the thrown value - a sink is arbitrary code
        // and its message is not a vocabulary this module
        // controls.
        try {
            console.error(
                "[reconciliation] SIGNAL_EMISSION_FAILED " +
                `event=${event && event.event} ` +
                `emissionFailures=${state.emissionFailures}`);
        } catch {
            // Even console is gone. Nothing further is available
            // and nothing further will be attempted.
        }

        return false;

    }

}

/**
 * A reconciliation run has completed. Records it, and signals.
 *
 * ---- THE OUTCOME IS NEVER UPGRADED ----
 *
 * A PERSISTENCE_FAILURE becomes RECONCILIATION_PERSISTENCE_FAILURE
 * health, always, whatever else the run did. CP190 established
 * that a partially persisted batch is a failure and not a success
 * with a footnote; this preserves that rather than restating it.
 *
 * ---- IT MOVES NO MONEY ----
 *
 * It takes counts and returns a snapshot. There is no database
 * handle in this module to move anything with.
 *
 * @param {object} summary a recordReconciliationFindings result
 * @param {object} [options] { sink, occurredAt }
 * @returns {object} the frozen snapshot
 */
export function noteReconciliationCompleted(summary = {}, {
    sink = consoleSink,
    occurredAt = null
} = {}) {

    const at = occurredAt || new Date().toISOString();

    const outcome = typeof summary.outcome === "string"
        ? summary.outcome
        : summary.status;

    const attempted = Number(summary.attempted) || 0;
    const opened = Number(summary.opened) || 0;
    const seen = Number(summary.seen) || 0;
    const skipped = Number(summary.skipped) || 0;
    const failed = Number(summary.failed) || 0;

    state.runsCompleted += 1;
    state.lastCompletedAt = at;
    state.lastOutcome = outcome || null;
    state.newIncidentsLastRun = opened;
    state.observedLastRun = seen;
    state.refusedLastRun = skipped;
    state.failedLastRun = failed;
    state.lastClassification = classifyRun({ opened, failed });

    const isFailure = failed > 0 ||
        outcome === RECONCILIATION_HEALTH
            .RECONCILIATION_PERSISTENCE_FAILURE;

    if (isFailure) {

        state.consecutivePersistenceFailures += 1;
        state.health = RECONCILIATION_HEALTH
            .RECONCILIATION_PERSISTENCE_FAILURE;

    } else {

        // Only a run that actually persisted everything clears
        // the streak. A CLEAN run does clear it: it proves the
        // store was reachable.
        state.consecutivePersistenceFailures = 0;

        state.health = attempted > 0
            ? RECONCILIATION_HEALTH.RECONCILIATION_FINDINGS
            : RECONCILIATION_HEALTH.RECONCILIATION_HEALTHY;

    }

    // ---- SIGNAL 1: PERSISTENCE FAILURE ----
    if (isFailure) {

        if (shouldEmitFailure(state.consecutivePersistenceFailures)) {

            emitSignal(buildSignalEvent(
                RECONCILIATION_SIGNAL
                    .RECONCILIATION_PERSISTENCE_FAILURE, {
                    outcome,
                    classification: state.lastClassification,
                    severity: "CRITICAL",
                    attempted, opened, seen, skipped, failed,
                    consecutiveFailures:
                        state.consecutivePersistenceFailures,
                    occurredAt: at
                }), sink);

        } else {

            state.signalsSuppressed += 1;

        }

    }

    // ---- SIGNAL 2: A NEW UNRESOLVED DISCREPANCY ----
    //
    // Gated on `opened`, which counts rows the DATABASE agreed to
    // create. A recurrence bumps a counter and returns
    // created:false, so it does not arrive here - which is the
    // whole deduplication story, decided by the partial unique
    // index rather than by anything this process remembers.
    if (opened > 0) {

        emitSignal(buildSignalEvent(
            RECONCILIATION_SIGNAL.RECONCILIATION_UNRESOLVED, {
                outcome,
                classification: state.lastClassification,
                severity: "WARNING",
                attempted, opened, seen, skipped, failed,
                consecutiveFailures:
                    state.consecutivePersistenceFailures,
                occurredAt: at
            }), sink);

    }

    return describeReconciliationHealth();

}

/**
 * The operational snapshot, as an allowlist.
 *
 * Counts, two timestamps and a health string. No user id, no
 * balance, no amount, no discrepancy contents - the discrepancies
 * themselves are already readable through the authorized listing,
 * which is where they belong.
 */
export function describeReconciliationHealth() {

    return Object.freeze({
        health: state.health,
        lastOutcome: state.lastOutcome,
        lastClassification: state.lastClassification,
        lastStartedAt: state.lastStartedAt,
        lastCompletedAt: state.lastCompletedAt,
        runsStarted: state.runsStarted,
        runsCompleted: state.runsCompleted,
        newIncidentsLastRun: state.newIncidentsLastRun,
        observedLastRun: state.observedLastRun,
        refusedLastRun: state.refusedLastRun,
        failedLastRun: state.failedLastRun,
        consecutivePersistenceFailures:
            state.consecutivePersistenceFailures,
        signalsEmitted: state.signalsEmitted,
        signalsSuppressed: state.signalsSuppressed,
        emissionFailures: state.emissionFailures,
        alertTransport: ALERT_TRANSPORT,
        recurrenceThreshold: RECURRENCE_THRESHOLD,
        processStartedAt: PROCESS_STARTED_AT,

        // Said in the payload, not only in a comment. A reader of
        // this response must not mistake it for history.
        durable: false
    });

}

export default describeReconciliationHealth;
