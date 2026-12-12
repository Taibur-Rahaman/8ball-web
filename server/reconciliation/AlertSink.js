// ============================================================
// ALERT SINK - THE SEAM BETWEEN SIGNAL AND TRANSPORT
// ============================================================
//
// CP209. CP191 gave `noteReconciliationCompleted` an injectable
// `sink`, defaulting to `consoleSink`. CP193 built the alert
// contract. Nothing ever connected the two, so
// `emitOperationalAlert` had zero production callers: the system
// could describe an alert perfectly and never reach for one.
//
// This module is that connection and nothing else. It creates no
// state machine, changes no reconciliation semantics, and adds no
// vocabulary. It takes the operational event the signal path
// already produces and offers it to the alert contract, which -
// with no transport registered - records NOT_CONFIGURED and
// returns.
//
// ---- WHY A THIRD MODULE ----
//
// Both ReconciliationOperationalState and
// OperationalAlertContract import NOTHING, and each has a test
// asserting that. Importing either into the other would destroy a
// property both modules are designed around. So composition lives
// here, the same shape CP205 used for MetricsCollector.
//
// ---- THE ASYNC HAZARD, HANDLED ----
//
// `emitSignal` calls its sink SYNCHRONOUSLY.
// `emitOperationalAlert` is ASYNC. Calling one from the other
// produces a floating promise, and a floating promise that
// rejects is an unhandled rejection - which, in a process that
// also runs money sweeps, is a genuinely bad way to find out your
// alerting is broken.
//
// So the promise is deliberately not awaited (the signal path
// must not wait on a transport) but IS terminated with a
// `.catch()` that can itself never throw. Fire-and-forget, with
// the forgetting done explicitly.
//
// ---- IT CANNOT BREAK RECONCILIATION ----
//
// Three independent layers:
//   1. this sink wraps everything in try/catch
//   2. the returned promise carries its own .catch()
//   3. emitSignal already wraps sink invocation in try/catch and
//      counts failures
//
// Reconciliation remains authoritative. Alerting is secondary and
// is built so it cannot become otherwise.

import {
    emitOperationalAlert,
    ALERTABLE_SIGNALS
} from "./OperationalAlertContract.js";

/**
 * Signals worth offering to a transport.
 *
 * Restated from the contract's own list rather than re-derived,
 * and asserted equal by the test - the same discipline CP193 used
 * for the signal vocabulary itself.
 */
const ALERTABLE = new Set(ALERTABLE_SIGNALS);

/** Last result, for tests and for describeAlertSink(). */
let lastOffer = null;
let offered = 0;
let skippedNotAlertable = 0;
let sinkFailures = 0;

/**
 * Builds a sink that logs through `baseSink` and then offers the
 * event to the alert contract.
 *
 * @param {function} baseSink the existing console sink
 * @param {object} [options]
 * @param {object} [options.transport] test injection only
 * @returns {function} a sink for noteReconciliationCompleted
 */
export function createAlertingSink(baseSink, { transport } = {}) {

    return function alertingSink(event) {

        // ---- THE EXISTING BEHAVIOUR RUNS FIRST, ALWAYS ----
        //
        // If offering the alert were to go wrong in some way not
        // anticipated here, the operator still gets the log line
        // they have always had.
        baseSink(event);

        try {

            const signal = event && typeof event === "object"
                ? event.event
                : undefined;

            if (!ALERTABLE.has(signal)) {
                skippedNotAlertable += 1;
                return;
            }

            offered += 1;

            // NOT awaited: the reconciliation tick must not block
            // on a transport. The .catch is what stops an
            // unhandled rejection.
            const promise = emitOperationalAlert(
                buildRequest(event),
                transport ? { transport } : {});

            Promise.resolve(promise)
                .then((result) => { lastOffer = result; })
                .catch(() => {
                    // emitOperationalAlert is documented never to
                    // reject. This exists because "documented
                    // never to" and "cannot" are different
                    // claims, and the cost of being wrong here is
                    // an unhandled rejection in a money process.
                    sinkFailures += 1;
                });

        } catch {

            // Any synchronous fault in the offering path. The log
            // line above already happened; reconciliation
            // continues regardless.
            sinkFailures += 1;

        }

    };

}

/**
 * Narrows the operational event to the contract's accepted input.
 *
 * An allowlist, not a spread. Spreading the event would forward
 * whatever a future CP adds to it, and the contract would refuse
 * the unknown field - turning an unrelated change into a silent
 * alerting outage.
 */
function buildRequest(event) {

    const request = { event: event.event };

    for (const field of ["severity", "health", "outcome",
        "classification", "runId", "occurredAt"]) {

        if (Object.prototype.hasOwnProperty.call(event, field) &&
            event[field] !== null &&
            event[field] !== undefined) {

            request[field] = event[field];

        }

    }

    return request;

}

/** Counters only. No payload, no identifiers. */
export function describeAlertSink() {
    return Object.freeze({
        offered,
        skippedNotAlertable,
        sinkFailures,
        lastStatus: lastOffer ? lastOffer.status : null,
        lastReason: lastOffer ? lastOffer.reason : null,
        durable: false
    });
}

/** Tests only. */
export function __resetAlertSink() {
    lastOffer = null;
    offered = 0;
    skippedNotAlertable = 0;
    sinkFailures = 0;
}

export default createAlertingSink;
