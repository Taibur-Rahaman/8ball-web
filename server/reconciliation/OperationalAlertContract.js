// ============================================================
// OPERATIONAL ALERT CONTRACT - AN INTERFACE, NOT A TRANSPORT
// ============================================================
//
// CP192 Phase 9 OPTION B, hardened by CP193.
//
// ---- THE DECISION, STATED FIRST ----
//
//     EXTERNAL_ALERT_DELIVERY = NOT_IMPLEMENTED
//     ALERT_TRANSPORT         = NOT_CONFIGURED
//
// Re-audited in CP193 and unchanged. The repository still has:
//
//   alert dependency        none of the 11 runtime dependencies
//   outbound HTTP           ZERO call sites in production code.
//                           The `webhook` matches are the INBOUND
//                           deposit receiver (RAW_BODY_PATH =
//                           /api/payments/webhook) and its signing
//                           secret; the `got` matches are the
//                           English word in prose. Neither is a
//                           client.
//   credential mechanism    environment variables only
//   documented destination  none
//
// Adding delivery therefore still means a dependency, a
// credential, AND the first outbound network call this server has
// ever made. CP193 does not make any of them.
//
// ---- WHAT CP193 CHANGED, AND WHY ----
//
// CP192 built this interface and CP193 attacked it. Five real
// gaps were found in it, and every one is fixed below. They are
// recorded at the code that fixes them rather than only in a
// report, because the next person to widen this file needs to
// know which shapes were already tried.
//
// ---- IT REFUSES. IT DOES NOT PRETEND. ----
//
// The default implementation returns NOT_CONFIGURED. It never
// returns SENT. A no-op that reported success would be the single
// most dangerous thing in this file: an operator would read
// "alert sent" in a log and believe somebody had been told.
// Nobody was told. There is nothing to tell them with.

/**
 * What happened to one delivery attempt.
 *
 * Four states, and NOT_CONFIGURED is not a kind of success.
 */
export const ALERT_DELIVERY = Object.freeze({
    /** No transport exists. Nothing was attempted or sent. */
    NOT_CONFIGURED: "NOT_CONFIGURED",

    /** A transport accepted it. No shipped implementation does. */
    SENT: "SENT",

    /** A transport existed, was attempted, and did not accept. */
    FAILED: "FAILED",

    /** Deliberately not sent - deduplicated or rate-limited. */
    SUPPRESSED: "SUPPRESSED"
});

/** Why a delivery ended the way it did. Bounded. */
export const ALERT_REASON = Object.freeze({
    NO_TRANSPORT: "NO_TRANSPORT",
    NOT_ACTIVATED: "NOT_ACTIVATED",
    INVALID_EVENT: "INVALID_EVENT",
    UNKNOWN_FIELD: "UNKNOWN_FIELD",
    FIELD_TOO_LONG: "FIELD_TOO_LONG",
    UNKNOWN_SIGNAL: "UNKNOWN_SIGNAL",
    TRANSPORT_REJECTED: "TRANSPORT_REJECTED",
    TRANSPORT_TIMEOUT: "TRANSPORT_TIMEOUT",
    TRANSPORT_THREW: "TRANSPORT_THREW",
    MALFORMED_RESULT: "MALFORMED_RESULT",
    DUPLICATE: "DUPLICATE"
});

/**
 * How far a transport has got towards being usable.
 *
 * ---- CONFIGURED IS NOT ACTIVE ----
 *
 * CP193 requires that a configured transport must NOT
 * automatically become active. So there are two independent
 * conditions and both must hold:
 *
 *   NOT_IMPLEMENTED      no transport module exists at all
 *   NOT_CONFIGURED       a transport exists but nothing selected
 *                        it. TODAY'S PRODUCTION STATE.
 *   CONFIGURED_DISABLED  a transport is registered AND reports
 *                        isConfigured(), but activation was never
 *                        explicitly granted. It will not be used.
 *   CONFIGURED           registered, configured AND explicitly
 *                        activated. Nothing in this repository
 *                        produces this state.
 *
 * The middle state is the point. A future checkpoint can register
 * a transport, deploy it, watch it, and still not send anything -
 * because presence is not permission. One environment variable
 * appearing somewhere cannot flip a deployment into paging
 * people.
 */
export const ALERT_POSTURE = Object.freeze({
    NOT_IMPLEMENTED: "NOT_IMPLEMENTED",
    NOT_CONFIGURED: "NOT_CONFIGURED",
    CONFIGURED_DISABLED: "CONFIGURED_DISABLED",
    CONFIGURED: "CONFIGURED"
});

/**
 * The signals that may be alerted on.
 *
 * ---- DECLARED HERE, ASSERTED EQUAL ELSEWHERE ----
 *
 * This module imports NOTHING - that is a tested property, and it
 * is what lets the boundary be reasoned about on its own. So the
 * vocabulary is restated rather than imported, exactly as CP192's
 * RUN_OUTCOME restates RECONCILIATION_OUTCOME, and
 * ReconciliationSignalTest asserts the two lists are identical so
 * they cannot drift silently.
 *
 * A closed vocabulary also closes the separator hole CP193 found:
 * `alertIdFor("A::1", t)` used to produce `alert::A::1::<bucket>`,
 * which is ambiguous with a different event in a different
 * bucket. No RECONCILIATION_SIGNAL contains "::", and an event
 * outside this list is now refused rather than interpolated.
 */
export const RECONCILIATION_ALERT_SIGNALS = Object.freeze([
    "RECONCILIATION_PERSISTENCE_FAILURE",
    "RECONCILIATION_UNRESOLVED",
    "RECONCILIATION_RECURRENCE"
]);

/**
 * CP224. The backup signals.
 *
 * ---- WHY THE LIST SPLIT RATHER THAN GREW ----
 *
 * Until CP224 there was one producer, so one list was the whole
 * vocabulary and ReconciliationSignalTest AA0 could assert it
 * equalled CP191's RECONCILIATION_SIGNAL exactly. A second
 * producer makes that assertion false - and the tempting repair,
 * loosening AA0 to a subset check, would have quietly given up
 * the property that reconciliation's vocabulary cannot drift.
 *
 * Splitting keeps it: AA0 still asserts EXACT equality against
 * the reconciliation half, AA0b pins this half by name, and AA0c
 * pins the union. Adding a signal to either half now has to say
 * which half it belongs to, in a place a reviewer reads.
 *
 * Three, matching the three backup outcomes an operator can act
 * on. CONFIGURATION_INVALID and NOT_CONFIGURED are deliberately
 * absent: a system alerting every tick that it is unconfigured
 * trains people to ignore the channel.
 */
export const BACKUP_ALERT_SIGNALS = Object.freeze([
    "BACKUP_FAILED",
    "BACKUP_VERIFICATION_FAILED",
    "BACKUP_STORAGE_UNAVAILABLE"
]);

/**
 * Deposit operational signals. CP256.
 *
 * ---- WHY THERE IS EXACTLY ONE ----
 *
 * CP255 established that a deposit event stops being retried at
 * the attempt ceiling and is then left FAILED, with nothing
 * scheduled to look at it again. That backlog is an operational
 * condition, and it is the only deposit condition here that a
 * person can actually act on.
 *
 * DEPOSIT_RETRY_EXHAUSTED_BACKLOG is a CONDITION, not an event:
 * it says "some deposits are out of retries", not "this deposit
 * is". The distinction is what keeps the channel usable - a
 * per-event signal on a backlog is how a channel gets muted,
 * and a muted channel is worse than no channel.
 *
 * There is deliberately no DEPOSIT_RAIL_NOT_CONFIGURED signal,
 * for the same reason BACKUP_ALERT_SIGNALS omits its
 * NOT_CONFIGURED: a system alerting every tick that it is
 * switched off trains people to ignore it.
 */
export const DEPOSIT_ALERT_SIGNALS = Object.freeze([
    "DEPOSIT_RETRY_EXHAUSTED_BACKLOG"
]);

/**
 * Everything that may be alerted on. The union, and the list the
 * sink filters against.
 */
export const ALERTABLE_SIGNALS = Object.freeze([
    ...RECONCILIATION_ALERT_SIGNALS,
    ...BACKUP_ALERT_SIGNALS,
    ...DEPOSIT_ALERT_SIGNALS
]);

/**
 * The fields an alert may ever carry OUT. Exactly these.
 *
 * `summary` is GENERATED from the fields above it - it is never
 * caller text. A free-text field on an object headed for a third
 * party is a leak channel, and a summary somebody types is the
 * one place a wallet id or an address ends up by accident.
 */
export const ALERT_FIELDS = Object.freeze([
    "alertId",
    "signal",
    "severity",
    "health",
    "outcome",
    "classification",
    "runId",
    "occurredAt",
    "summary"
]);

/**
 * The fields an alert request may carry IN.
 *
 * ---- CP193 GAP 1: UNKNOWN FIELDS ARE REFUSED, NOT DROPPED ----
 *
 * CP192 narrowed first and validated the NARROWED object, so a
 * caller passing `walletBalance`, `apiKey` or `rawBody` had them
 * silently discarded and the alert was reported SENT. The test
 * that was supposed to catch this called isDeliverableEvent
 * directly and never exercised the real path, so it passed while
 * the property did not hold.
 *
 * Silent dropping is the wrong behaviour even though nothing
 * leaked: it means a caller can believe it sent context that a
 * transport never received, and it means the day somebody adds a
 * field to the operational event, this boundary says nothing.
 *
 * The CP191 operational event's own fields are listed because
 * they are KNOWN and deliberately not forwarded. Anything outside
 * this list is unknown, and unknown is a refusal.
 */
export const ACCEPTED_REQUEST_FIELDS = Object.freeze([
    // forwarded
    "event", "signal", "severity", "health", "outcome",
    "classification", "runId", "occurredAt",
    // known, and deliberately NOT forwarded
    "attempted", "opened", "seen", "skipped", "failed",
    "consecutiveFailures", "transport"
]);

/**
 * Bounds.
 *
 * ---- CP193 GAP 2: STRINGS WERE UNBOUNDED ----
 *
 * A 100,000-character severity passed straight through and made
 * a 100,016-character alertId. Whatever a transport eventually
 * is, it should not be handed that.
 */
export const FIELD_LIMITS = Object.freeze({
    SIGNAL: 60,
    SEVERITY: 20,
    HEALTH: 40,
    OUTCOME: 30,
    CLASSIFICATION: 40,
    RUN_ID: 36,
    SUMMARY: 200
});

const UUID_SHAPE =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Own, enumerable, string-keyed. Never inherited. */
const ownKeys = (value) => Object.keys(Object(value));

/**
 * Reads an OWN property only.
 *
 * ---- CP193 GAP 3: INHERITED PROPERTIES WERE READ ----
 *
 * `toAlertEvent(Object.create({ event: "INHERITED" }))` used to
 * produce an alert for the inherited value. No pollution occurred
 * - the id is string concatenation - but reading through the
 * prototype chain is the CP167 hazard class, and a boundary that
 * refuses unknown OWN fields while honouring inherited ones is
 * not a boundary.
 */
const own = (source, key) =>
    Object.prototype.hasOwnProperty.call(Object(source), key)
        ? source[key]
        : undefined;

const boundedString = (value, limit) => {

    if (typeof value !== "string") {
        return null;
    }

    const trimmed = value.trim();

    if (trimmed === "" || trimmed.length > limit) {
        return null;
    }

    return trimmed;

};

/**
 * Validates an alert request BEFORE anything is built from it.
 *
 * Refuses, with a reason, rather than repairing. The reasons are
 * a closed vocabulary and name a CATEGORY, never a value - a
 * refusal that echoed the offending field's contents would itself
 * be the leak.
 *
 * @returns {{ok: boolean, reason?: string}}
 */
export function validateAlertRequest(request) {

    if (!request || typeof request !== "object" ||
        Array.isArray(request)) {
        return { ok: false, reason: ALERT_REASON.INVALID_EVENT };
    }

    for (const key of ownKeys(request)) {

        if (!ACCEPTED_REQUEST_FIELDS.includes(key)) {
            return {
                ok: false,
                reason: ALERT_REASON.UNKNOWN_FIELD
            };
        }

    }

    // `event` is CP191's name for it; `signal` is this contract's.
    // Either is accepted on the way in, one is emitted.
    const signal = own(request, "signal") ?? own(request, "event");

    if (typeof signal !== "string") {
        return { ok: false, reason: ALERT_REASON.INVALID_EVENT };
    }

    if (signal.length > FIELD_LIMITS.SIGNAL) {
        return { ok: false, reason: ALERT_REASON.FIELD_TOO_LONG };
    }

    if (!ALERTABLE_SIGNALS.includes(signal)) {
        return { ok: false, reason: ALERT_REASON.UNKNOWN_SIGNAL };
    }

    const bounded = [
        ["severity", FIELD_LIMITS.SEVERITY],
        ["health", FIELD_LIMITS.HEALTH],
        ["outcome", FIELD_LIMITS.OUTCOME],
        ["classification", FIELD_LIMITS.CLASSIFICATION]
    ];

    for (const [field, limit] of bounded) {

        const value = own(request, field);

        if (value === undefined || value === null) {
            continue;
        }

        if (typeof value !== "string") {
            return { ok: false, reason: ALERT_REASON.INVALID_EVENT };
        }

        if (value.length > limit) {
            return {
                ok: false,
                reason: ALERT_REASON.FIELD_TOO_LONG
            };
        }

    }

    const runId = own(request, "runId");

    if (runId !== undefined && runId !== null &&
        (typeof runId !== "string" || !UUID_SHAPE.test(runId))) {
        return { ok: false, reason: ALERT_REASON.INVALID_EVENT };
    }

    const occurredAt = own(request, "occurredAt");

    if (occurredAt !== undefined && occurredAt !== null &&
        (typeof occurredAt !== "string" ||
            !Number.isFinite(Date.parse(occurredAt)))) {
        return { ok: false, reason: ALERT_REASON.INVALID_EVENT };
    }

    return { ok: true };

}

/**
 * Deterministic alert identity.
 *
 * ---- SEPARATE FROM EVERY OTHER IDENTITY IN THE SYSTEM ----
 *
 *   discrepancy::...   CP186, the recurring condition
 *   review::...        CP187, the operator action
 *   <uuid>             CP192, a reconciliation run
 *   alert::...         here
 *
 * It deliberately does NOT contain a discrepancy key, a
 * discrepancy id, a run id or a withdrawal id. An alert is about
 * a CONDITION being true during a window, not about a row - so
 * two processes observing the same condition in the same window
 * derive the same identity and a future transport can refuse the
 * second without either process knowing about the other.
 *
 * ---- WHY A WINDOW, AND WHY NOT RANDOM ----
 *
 * A random id would make every observation a new alert, which is
 * how a transport delivers ninety-six pages overnight. Bucketing
 * the timestamp makes the identity stable across instances with
 * no shared state - CP189's reasoning for the discrepancy key,
 * applied to a different noun.
 *
 * ---- CP193: THE SIGNAL MUST BE ONE OF THE KNOWN ONES ----
 *
 * Unvalidated input used to be interpolated, so an event named
 * "A::1" produced `alert::A::1::<bucket>` - structurally
 * ambiguous with another event in another bucket. A closed
 * vocabulary removes the ambiguity rather than escaping it.
 *
 * No storage is implied. This is a value a transport MAY use to
 * deduplicate; CP193 adds no durable alert-state table.
 *
 * @returns {string|null} null for anything it will not name
 */
export function alertIdFor(signal, occurredAt, windowMs = 900_000) {

    if (typeof signal !== "string" ||
        !ALERTABLE_SIGNALS.includes(signal)) {
        return null;
    }

    const at = Date.parse(occurredAt);

    if (!Number.isFinite(at) || !Number.isFinite(windowMs) ||
        windowMs <= 0) {
        return null;
    }

    return `alert::${signal}::${Math.floor(at / windowMs)}`;

}

/**
 * A short, human-safe line.
 *
 * GENERATED from the allowlisted fields and bounded. There is no
 * caller-supplied text anywhere in it, so there is nothing in it
 * that was not already going to be sent.
 */
function summarise({ signal, severity, outcome, classification }) {

    const parts = [`${severity} ${signal}`];

    if (outcome) {
        parts.push(`outcome=${outcome}`);
    }

    if (classification && classification !== "NONE") {
        parts.push(classification);
    }

    return parts.join(" ").slice(0, FIELD_LIMITS.SUMMARY);

}

/**
 * Narrows a validated request to the alert allowlist.
 *
 * Field by field, from OWN properties only. There is no spread,
 * so a field added to the operational event does not reach a
 * transport until somebody adds it here deliberately - and
 * validateAlertRequest refuses it in the meantime rather than
 * dropping it quietly.
 *
 * @returns {object|null} null if the request is not valid
 */
export function toAlertEvent(request = {}, {
    windowMs = 900_000
} = {}) {

    if (!validateAlertRequest(request).ok) {
        return null;
    }

    const signal = boundedString(
        own(request, "signal") ?? own(request, "event"),
        FIELD_LIMITS.SIGNAL);

    const occurredAtRaw = own(request, "occurredAt");

    const occurredAt = typeof occurredAtRaw === "string" &&
        Number.isFinite(Date.parse(occurredAtRaw))
        ? occurredAtRaw
        : new Date().toISOString();

    const severity =
        boundedString(own(request, "severity"),
            FIELD_LIMITS.SEVERITY) || "WARNING";

    const outcome =
        boundedString(own(request, "outcome"),
            FIELD_LIMITS.OUTCOME);

    const classification =
        boundedString(own(request, "classification"),
            FIELD_LIMITS.CLASSIFICATION);

    const health =
        boundedString(own(request, "health"), FIELD_LIMITS.HEALTH);

    const runIdRaw = own(request, "runId");

    const runId = typeof runIdRaw === "string" &&
        UUID_SHAPE.test(runIdRaw)
        ? runIdRaw
        : null;

    return Object.freeze({
        alertId: alertIdFor(signal, occurredAt, windowMs),
        signal,
        severity,
        health,
        outcome,
        classification,
        runId,
        occurredAt,
        summary: summarise({
            signal, severity, outcome, classification
        })
    });

}

/**
 * Is this narrowed event safe to hand to a transport?
 *
 * An allowlist check on the OUTPUT side. Kept as a separate,
 * exported function so a future transport can assert the shape it
 * is handed rather than trusting its caller.
 */
export function isDeliverableEvent(event) {

    if (!event || typeof event !== "object" ||
        Array.isArray(event)) {
        return false;
    }

    const keys = ownKeys(event);

    return keys.length > 0 &&
        keys.every((key) => ALERT_FIELDS.includes(key)) &&
        typeof event.signal === "string" &&
        ALERTABLE_SIGNALS.includes(event.signal) &&
        typeof event.alertId === "string" &&
        event.alertId.startsWith("alert::");

}

/**
 * How long a transport may take before it is abandoned.
 *
 * ---- CP193 GAP 7: THERE WAS NO TIMEOUT ----
 *
 * A transport returning a promise that never settled hung
 * emitOperationalAlert forever. Nothing in production called it
 * yet, so this was latent rather than live - but the sweep that
 * WOULD have called it sets `reaperRunning = true` for its
 * duration, and a permanently pending alert would therefore have
 * wedged every subsequent tick of the reaper. The three sweeps
 * that recover money share that tick.
 *
 * A diagnostic that can stop money recovery by hanging is worse
 * than one that can stop it by throwing, because nothing in the
 * logs would ever say so.
 */
export const TRANSPORT_TIMEOUT_MS = 5_000;

/**
 * The transport this deployment has.
 *
 * ---- IT HAS NONE, AND SAYS SO ----
 *
 * isConfigured() returns false and send() returns NOT_CONFIGURED.
 * Neither reads an environment variable, because there is no
 * variable that could turn a transport on - there is no transport
 * to turn on. A flag here would be a switch wired to nothing,
 * which is worse than no switch.
 */
export const NullAlertTransport = Object.freeze({

    name: "NullAlertTransport",

    /** @returns {boolean} always false. */
    isConfigured() {
        return false;
    },

    /** @returns {boolean} always false. Presence is not permission. */
    isActivated() {
        return false;
    },

    /**
     * Refuses, every time.
     *
     * NOT_CONFIGURED - never SENT. A no-op reporting success is
     * how "alerting is done" gets believed.
     */
    async send() {
        return Object.freeze({
            delivered: false,
            status: ALERT_DELIVERY.NOT_CONFIGURED,
            reason: ALERT_REASON.NO_TRANSPORT,
            transport: "NullAlertTransport"
        });
    }

});

// ============================================================
// DELIVERY ATTEMPT COUNTERS - PROCESS-LOCAL, AND SAID SO
// ============================================================
//
// Bounded: five integers and two short strings. No array, no map,
// no accumulating list - this runs in a process meant to stay up
// for weeks.
//
// Lost on restart, and describeAlertPosture says `durable: false`
// in its own payload so an HTTP reader cannot mistake it for
// history.

const initialCounters = () => ({
    attempts: 0,
    sent: 0,
    failed: 0,
    notConfigured: 0,
    suppressed: 0,
    lastAttemptAt: null,
    lastResult: null
});

let counters = initialCounters();

/** Test-only reset. Refused in production, like __testInternals. */
export function __resetAlertCounters() {

    if (process.env.NODE_ENV === "production") {
        throw new Error(
            "__resetAlertCounters is a test-only accessor and " +
            "must never be used in production.");
    }

    counters = initialCounters();

}

const record = (status, at) => {

    counters.attempts += 1;
    counters.lastAttemptAt = at;
    counters.lastResult = status;

    if (status === ALERT_DELIVERY.SENT) {
        counters.sent += 1;
    } else if (status === ALERT_DELIVERY.NOT_CONFIGURED) {
        counters.notConfigured += 1;
    } else if (status === ALERT_DELIVERY.SUPPRESSED) {
        counters.suppressed += 1;
    } else {
        counters.failed += 1;
    }

};

const refuse = (status, reason, alertId, at) => {

    record(status, at);

    return Object.freeze({
        delivered: false,
        status,
        reason,
        alertId: alertId || null
    });

};

/**
 * Emits one operational alert through whatever transport exists.
 *
 * ---- IT CANNOT THROW ----
 *
 * The caller is a reconciliation sweep sharing a tick with three
 * sweeps that recover money. Every failure mode returns a result
 * object; none propagates.
 *
 * ---- IT CANNOT HANG ----
 *
 * CP193 races the send against TRANSPORT_TIMEOUT_MS. See the
 * constant for why a hang was the more dangerous of the two.
 *
 * ---- IT CANNOT ALERT ABOUT ITSELF ----
 *
 * A transport that fails produces a FAILED result and nothing
 * else. There is no path from any failure handler back into
 * emitOperationalAlert, so a broken transport cannot generate an
 * infinite stream of alerts about being broken.
 *
 * ---- IT MOVES NO MONEY, AND CHANGES NO RECONCILIATION STATE ----
 *
 * It returns a status string. It holds no database handle, no
 * service, and it never touches the reconciliation outcome - that
 * outcome is authoritative and an alert result is a side effect
 * of reporting it.
 *
 * @returns {Promise<{delivered: boolean, status: string,
 *                    reason?: string, alertId?: string}>}
 */
export async function emitOperationalAlert(request, {
    transport = NullAlertTransport,
    windowMs = 900_000,
    timeoutMs = TRANSPORT_TIMEOUT_MS
} = {}) {

    const at = new Date().toISOString();

    // ---- VALIDATE THE RAW REQUEST FIRST ----
    //
    // Before narrowing, so an unknown field is REFUSED rather
    // than dropped. CP193 gap 1.
    const valid = validateAlertRequest(request);

    if (!valid.ok) {
        return refuse(ALERT_DELIVERY.FAILED, valid.reason, null, at);
    }

    const alert = toAlertEvent(request, { windowMs });

    if (alert === null || !isDeliverableEvent(alert)) {
        return refuse(ALERT_DELIVERY.FAILED,
            ALERT_REASON.INVALID_EVENT, null, at);
    }

    // ---- NO TRANSPORT IS NOT A FAILURE, AND NOT A SUCCESS ----
    //
    // It is its own state. Reporting it as FAILED would produce
    // an error condition on every healthy deployment; reporting
    // it as SENT would be a lie.
    if (!transport || typeof transport.isConfigured !== "function" ||
        !transport.isConfigured()) {

        return refuse(ALERT_DELIVERY.NOT_CONFIGURED,
            ALERT_REASON.NO_TRANSPORT, alert.alertId, at);

    }

    // ---- CONFIGURED IS NOT ACTIVATED ----
    //
    // A transport that exists and is configured still does not
    // send until activation is explicitly granted. Presence is
    // not permission.
    if (typeof transport.isActivated !== "function" ||
        !transport.isActivated()) {

        return refuse(ALERT_DELIVERY.NOT_CONFIGURED,
            ALERT_REASON.NOT_ACTIVATED, alert.alertId, at);

    }

    let result;

    try {

        let timer = null;

        const timeout = new Promise((resolve) => {
            timer = setTimeout(
                () => resolve({ __timedOut: true }), timeoutMs);
        });

        try {
            result = await Promise.race([
                Promise.resolve(transport.send(alert)),
                timeout
            ]);
        } finally {
            if (timer !== null) {
                clearTimeout(timer);
            }
        }

    } catch {

        // The thrown value is DISCARDED, not logged and not
        // returned. A transport is arbitrary code, possibly
        // third-party, and its error text is not a vocabulary
        // this module controls - it could carry a URL, a token or
        // a response body.
        return refuse(ALERT_DELIVERY.FAILED,
            ALERT_REASON.TRANSPORT_THREW, alert.alertId, at);

    }

    if (result && result.__timedOut === true) {
        return refuse(ALERT_DELIVERY.FAILED,
            ALERT_REASON.TRANSPORT_TIMEOUT, alert.alertId, at);
    }

    // ---- CP193 GAP 6: A MALFORMED RESULT USED TO ESCAPE ----
    //
    // A transport returning `{ status: { toString() {...} } }`
    // put a non-string status into the result object this
    // function returns. The status is now required to be one of
    // the four known strings; anything else is FAILED with
    // MALFORMED_RESULT, and the transport's own value is
    // discarded rather than forwarded.
    const reported = result && typeof result === "object"
        ? result.status
        : undefined;

    if (typeof reported !== "string" ||
        !Object.values(ALERT_DELIVERY).includes(reported)) {

        return refuse(ALERT_DELIVERY.FAILED,
            ALERT_REASON.MALFORMED_RESULT, alert.alertId, at);

    }

    record(reported, at);

    const reason = typeof result.reason === "string" &&
        Object.values(ALERT_REASON).includes(result.reason)
        ? result.reason
        : undefined;

    return Object.freeze({
        delivered: reported === ALERT_DELIVERY.SENT,
        status: reported,
        reason,
        alertId: alert.alertId
    });

}

/**
 * The posture, for an operator and for a test.
 *
 * ---- WHAT IT DELIBERATELY DOES NOT CONTAIN ----
 *
 * No URL, no endpoint, no credential, no token, no key, no
 * destination and no transport configuration object. A future
 * transport's settings are not operator-readable through this,
 * and there is nothing here to redact because nothing is
 * collected.
 */
export function describeAlertPosture({
    transport = NullAlertTransport
} = {}) {

    const exists = Boolean(transport) &&
        typeof transport.isConfigured === "function";

    const configured = exists && transport.isConfigured();

    const activated = configured &&
        typeof transport.isActivated === "function" &&
        transport.isActivated();

    const posture = !exists
        ? ALERT_POSTURE.NOT_IMPLEMENTED
        : !configured
            ? ALERT_POSTURE.NOT_CONFIGURED
            : !activated
                ? ALERT_POSTURE.CONFIGURED_DISABLED
                : ALERT_POSTURE.CONFIGURED;

    return Object.freeze({
        externalAlertDelivery: activated
            ? "IMPLEMENTED"
            : "NOT_IMPLEMENTED",

        alertTransport: activated
            ? String(transport.name || "CONFIGURED")
                .slice(0, FIELD_LIMITS.SIGNAL)
            : "NOT_CONFIGURED",

        posture,

        deliveryStatus: activated
            ? null
            : ALERT_DELIVERY.NOT_CONFIGURED,

        lastAttemptAt: counters.lastAttemptAt,
        lastResult: counters.lastResult,
        attempts: counters.attempts,
        sentCount: counters.sent,
        failedCount: counters.failed,
        notConfiguredCount: counters.notConfigured,
        suppressedCount: counters.suppressed,

        // Said in the payload, not only in a comment.
        durable: false
    });

}

/** The keys describeAlertPosture may return. Exactly these. */
export const POSTURE_FIELDS = Object.freeze([
    "externalAlertDelivery",
    "alertTransport",
    "posture",
    "deliveryStatus",
    "lastAttemptAt",
    "lastResult",
    "attempts",
    "sentCount",
    "failedCount",
    "notConfiguredCount",
    "suppressedCount",
    "durable"
]);

export default emitOperationalAlert;
