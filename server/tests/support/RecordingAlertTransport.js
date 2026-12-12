// ============================================================
// RECORDING ALERT TRANSPORT - TESTS ONLY
// ============================================================
//
// CP193 Phase 7.
//
// ---- IT IS NOT REACHABLE FROM PRODUCTION ----
//
// It lives under server/tests/support/, nothing outside
// server/tests/ imports it, and ReconciliationSignalTest asserts
// that - by walking server/ with the tests directory excluded and
// requiring zero references. The production resolver has no
// registry, no name lookup and no environment variable that could
// name a transport, so there is nothing for this to be selected
// BY even if it were imported.
//
// ---- IT MAKES NO NETWORK CALL ----
//
// It has no import, opens no socket and reads no credential. It
// records what it was handed and returns whatever the test asked
// for. That is the entire point: the interesting alert cases are
// "the transport hangs" and "the transport throws", and a real
// transport cannot be asked to do either on demand.
//
// ---- AND IT IS NOT A VENDOR ----
//
// It resembles no provider, names no service and models no
// protocol. CP193 selects no vendor; this is a stub that answers
// a function call.

import {
    ALERT_DELIVERY,
    ALERT_REASON
} from "../../reconciliation/OperationalAlertContract.js";

/**
 * A transport whose behaviour the test chooses.
 *
 * @param {object} [options]
 * @param {string} [options.mode] one of:
 *   "success"   resolves SENT
 *   "reject"    resolves FAILED / TRANSPORT_REJECTED
 *   "throw"     throws, with a message carrying fake secrets so a
 *               test can prove they do not escape
 *   "hang"      never settles, so the timeout is exercised
 *   "malformed" resolves something that is not a known status
 * @param {boolean} [options.configured] default true
 * @param {boolean} [options.activated] default true - presence is
 *   not permission, so a test can set this false to prove the
 *   CONFIGURED_DISABLED state refuses.
 */
export function createRecordingAlertTransport({
    mode = "success",
    configured = true,
    activated = true,
    name = "RecordingAlertTransport"
} = {}) {

    /** Everything the transport was handed, in order. */
    const received = [];

    return {

        name,

        received,

        isConfigured() {
            return configured === true;
        },

        isActivated() {
            return activated === true;
        },

        async send(alert) {

            // Recorded BEFORE any branch, so a test can assert
            // what a throwing or hanging transport was given.
            received.push(alert);

            if (mode === "throw") {
                throw new Error(
                    "POST https://alerts.invalid/hook/T0K3N_abc123 " +
                    "failed: {\"api_key\":\"sk_live_9999\"," +
                    "\"bearer\":\"eyJhbGciOiJIUzI1NiJ9\"}");
            }

            if (mode === "hang") {
                return new Promise(() => {});
            }

            if (mode === "reject") {
                return {
                    status: ALERT_DELIVERY.FAILED,
                    reason: ALERT_REASON.TRANSPORT_REJECTED
                };
            }

            if (mode === "malformed") {
                return {
                    status: { toString: () => ALERT_DELIVERY.SENT }
                };
            }

            if (mode === "undefined") {
                return undefined;
            }

            return { status: ALERT_DELIVERY.SENT };

        }

    };

}

export default createRecordingAlertTransport;
