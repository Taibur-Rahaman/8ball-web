import {
    implementsEventSink,
    implementsAlertSink
} from "../../payments/PayoutObservability.js";

// ============================================================
// RECORDING SINKS - TEST ONLY
// ============================================================
//
// CP186. In-memory sinks, so a test can assert what was observed.
//
// ---- WHY THEY LIVE HERE AND NOT IN server/payments/ ----
//
// The same reasoning that put MockPayoutProvider under
// server/tests/support/ in CP185. An unbounded in-memory array
// on a process that runs for weeks is a leak, and the production
// defaults are therefore no-ops. A recording sink is a test
// instrument; putting it in the production tree would make
// "the production sink stores nothing" a claim needing an
// exception rather than a fact.
//
// ---- THEY MOVE NO MONEY ----
// No database client, no pool, no wallet, no ledger, no network,
// no credential. They push onto an array.

/**
 * An event sink that remembers.
 *
 * ---- DUPLICATE IDENTITY IS DROPPED, NOT DOUBLED ----
 * CP186's whole reason for deterministic event ids is that the
 * same logical observation can be emitted twice - a process dies
 * between observing attempt 4 and committing what came next, the
 * sweep runs again, and attempt 4 is seen a second time.
 *
 * This sink keeps the FIRST and counts the rest. It does not
 * throw: a duplicate observation is a normal consequence of
 * at-least-once delivery, not an error, and an operational
 * recorder that crashed on one would take down the thing it was
 * supposed to be watching.
 */
export function createRecordingEventSink() {

    const events = [];
    const seen = new Map();

    let duplicates = 0;

    return {

        name: "RECORDING_EVENT_SINK",
        isTestSink: true,

        events,

        get duplicateCount() {
            return duplicates;
        },

        record(event) {

            if (!event || typeof event !== "object" ||
                typeof event.eventId !== "string") {
                return false;
            }

            if (seen.has(event.eventId)) {
                duplicates += 1;
                return false;
            }

            seen.set(event.eventId, true);
            events.push(event);

            return true;

        },

        recordMany(list) {

            if (!Array.isArray(list)) {
                return 0;
            }

            let accepted = 0;

            for (const event of list) {
                if (this.record(event)) {
                    accepted += 1;
                }
            }

            return accepted;

        },

        ofType(eventType) {
            return events.filter((e) => e.eventType === eventType);
        },

        reset() {
            events.length = 0;
            seen.clear();
            duplicates = 0;
        }

    };

}

/**
 * An alert sink that remembers.
 *
 * It signals nowhere - no email, no chat, no webhook, no
 * outbound HTTP - because CP186's requirement is the SEAM:
 * a discrepancy can become an operational signal without moving
 * money. Where that signal goes is a deployment decision nobody
 * has made.
 */
export function createRecordingAlertSink() {

    const alerts = [];

    return {

        name: "RECORDING_ALERT_SINK",
        isTestSink: true,

        alerts,

        alert(discrepancy) {

            if (!discrepancy || typeof discrepancy !== "object") {
                return false;
            }

            alerts.push(discrepancy);

            return true;

        },

        ofSeverity(severity) {
            return alerts.filter((d) => d.severity === severity);
        },

        reset() {
            alerts.length = 0;
        }

    };

}

/** Both satisfy the interfaces the production module declares. */
export function sinksSatisfyContract() {

    return implementsEventSink(createRecordingEventSink()) &&
        implementsAlertSink(createRecordingAlertSink());

}

export default createRecordingEventSink;
