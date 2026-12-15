// ============================================================
// OPERATIONAL METRICS - BOUNDED, PROVIDER-NEUTRAL, IN-PROCESS
// ============================================================
//
// CP204. Before this module the operational surface was 154
// console sites and no way to ask "how is it going" without
// reading logs. This is the smallest thing that answers that
// question and can later be scraped by Prometheus, OpenTelemetry,
// CloudWatch or a hand-written collector without any of them
// being named here.
//
// ---- THIS MODULE IMPORTS NOTHING ----
//
// Not the database, not express, not the payout provider, not the
// wallet. A metrics layer that can reach the money code is a
// metrics layer that can corrupt it, and one that opens a socket
// is an exfiltration path wearing a monitoring badge. The
// dependency list is empty and the tests assert that it stays
// empty.
//
// ---- EVERYTHING IS BOUNDED, AND UNKNOWN INPUT IS REFUSED ----
//
// Metric names come from a fixed vocabulary. Label values come
// from fixed sets. A name or value outside those sets is REFUSED,
// never silently created. That is not tidiness - it is the whole
// security property:
//
//   * A metrics store that creates a series on demand turns any
//     user-controlled string into unbounded memory growth. Handing
//     an attacker a key generator is a denial-of-service primitive.
//
//   * Metrics endpoints are habitually scraped by infrastructure
//     with far weaker access control than the operator API. A user
//     id, a wallet id or a balance that reaches a label has left
//     the authenticated surface entirely.
//
// So there is no `metric(name, labels)` that accepts whatever it
// is given. Every write is checked against the vocabulary first.
//
// ---- WHAT THESE NUMBERS ARE NOT ----
//
// Operational signals. NOT financial records. The ledger is the
// only authority on balances and the reconciliation subsystem is
// the only authority on financial consistency. A counter here is
// allowed to be wrong after a restart - it is process-local and
// deliberately not persisted - and nothing financial may ever be
// derived from one.
//
// That is why no metric carries an amount. `withdrawal_send_enabled`
// is a posture bit, not money.

// ============================================================
// METRIC VOCABULARY
// ============================================================

/** Monotonic counters. Increment only; never decrease. */
export const COUNTER = Object.freeze({
    PROCESS_RESTARTS: "process_restarts_total",

    HTTP_REQUESTS: "http_requests_total",
    HTTP_ERRORS: "http_errors_total",

    DATABASE_READINESS_FAILURES: "database_readiness_failures_total",
    DATABASE_QUERY_FAILURES: "database_query_failures_total",

    RECONCILIATION_RUNS: "reconciliation_runs_total",
    RECONCILIATION_FINDINGS: "reconciliation_findings_total",
    RECONCILIATION_PERSISTENCE_FAILURES:
        "reconciliation_persistence_failures_total",

    WORKER_ENTRIES: "worker_entries_total",
    WORKER_DRAIN_TIMEOUTS: "worker_drain_timeouts_total",

    SHUTDOWNS: "shutdowns_total",
    SHUTDOWN_DRAIN_TIMEOUTS: "shutdown_drain_timeouts_total"
});

/** Point-in-time values. May move in either direction. */
export const GAUGE = Object.freeze({
    PROCESS_UPTIME_SECONDS: "process_uptime_seconds",

    RECONCILIATION_UNRESOLVED: "reconciliation_unresolved_total",

    WORKERS_ACTIVE: "workers_active",

    // ---- PAYOUT POSTURE ----
    //
    // Booleans as 0/1, and NOT money. They exist so a dashboard
    // notices the moment the intentionally-disabled state stops
    // being the actual state. Expected, permanently, until a
    // reviewed checkpoint says otherwise: 0, 0, 0.
    WITHDRAWAL_SEND_ENABLED: "withdrawal_send_enabled",
    PAYOUT_PROVIDER_CONFIGURED: "payout_provider_configured",
    PAYOUT_RECOVERY_ACTIVE: "payout_recovery_active",

    // ---- DEPOSIT OPERATIONAL BACKLOG - CP256 ----
    //
    // CP255 found that a deposit event which exhausts its retry
    // attempts is left FAILED and never selected again. Safe,
    // and invisible: nothing counted them and nothing looked.
    //
    // Counts and an age. NOT money, NOT identities - the
    // FORBIDDEN_LABELS check below refuses a user, a wallet, an
    // amount or an address on any series, and these carry no
    // labels at all, so there is exactly one series each.
    //
    // The age is in seconds and is deliberately not called
    // "overdue" or "late": no SLA exists, and a metric that
    // implies one invents policy by naming.
    DEPOSIT_EVENTS_EXHAUSTED: "deposit_events_exhausted",
    DEPOSIT_EVENTS_ACTIVE_RETRYABLE:
        "deposit_events_active_retryable",
    DEPOSIT_OLDEST_EXHAUSTED_AGE_SECONDS:
        "deposit_oldest_exhausted_age_seconds",
    DEPOSIT_MAX_ATTEMPTS_SEEN: "deposit_max_attempts_seen",

    // ---- BACKUP POSTURE - CP225 ----
    //
    // The same shape as the payout posture above: unlabelled
    // booleans as 0/1, one series each, expected to read 0 until
    // a reviewed checkpoint says otherwise.
    //
    // Deliberately UNLABELLED. The interesting dimensions here -
    // which destination, which database, which backup file,
    // which provider replied - are exactly the high-cardinality
    // values that would blow the series ceiling AND put
    // infrastructure detail in a scrape anyone on the network
    // can read. The question "is off-host verified" has one
    // answer for the deployment, and one series is enough to
    // carry it.
    BACKUP_DESTINATION_CONFIGURED: "backup_destination_configured",
    BACKUP_OFF_HOST_VERIFIED: "backup_off_host_verified",
    BACKUP_ENCRYPTION_CONFIGURED: "backup_encryption_configured",
    BACKUP_ENCRYPTION_VERIFIED: "backup_encryption_verified",

    /**
     * 1 when a production RPO measurement exists, 0 otherwise.
     *
     * NOT the RPO itself. Publishing an age in seconds while the
     * value is unmeasured would mean publishing 0, and a
     * dashboard reading "recovery point age: 0s" is worse than
     * one reading "not measured" - it is the same number a
     * perfectly healthy system would show.
     */
    BACKUP_RPO_MEASURED: "backup_rpo_measured",

    // ---- BACKUP OPERATIONAL READINESS - CP226 ----
    //
    // Four more unlabelled 0/1 gauges completing the readiness
    // picture, plus the overall verdict.
    //
    // `backup_rpo_within_target` is 1 ONLY when a real recovery
    // point was measured inside the target. A cadence that could
    // in principle meet the target does NOT set it: that is
    // arithmetic about a schedule, and publishing it here would
    // be the same lie as publishing an RPO age of 0 when nothing
    // has been measured.
    BACKUP_RPO_WITHIN_TARGET: "backup_rpo_within_target",
    BACKUP_RESTORE_REHEARSAL_VERIFIED:
        "backup_restore_rehearsal_verified",
    BACKUP_ALERT_DESTINATION_CONFIGURED:
        "backup_alert_destination_configured",
    BACKUP_ON_CALL_CONFIGURED: "backup_on_call_configured",

    /**
     * The two readiness dimensions that had no gauge.
     *
     * Every other dimension in REQUIRED_FOR_READY was already
     * observable, so an operator watching the dashboard could see
     * eight of the nine reasons `backup_operations_ready` was 0
     * and had to read source for the other two. A verdict whose
     * inputs are only partly visible is a verdict people learn to
     * distrust.
     *
     * `backup_destination_verified` is deliberately SEPARATE from
     * the existing `backup_destination_configured`: CP225's whole
     * finding was that configured and verified are different
     * states, and collapsing them here would undo that in the one
     * place an operator actually looks.
     */
    BACKUP_SCHEDULER_CONFIGURED: "backup_scheduler_configured",
    BACKUP_DESTINATION_VERIFIED: "backup_destination_verified",

    /**
     * The conjunction. Expected 0 until every prerequisite is
     * genuinely satisfied, and it is derived from the readiness
     * contract on every collection rather than set anywhere.
     */
    BACKUP_OPERATIONS_READY: "backup_operations_ready"
});

/** Bucketed distributions. */
export const HISTOGRAM = Object.freeze({
    HTTP_REQUEST_DURATION_MS: "http_request_duration_ms"
});

/**
 * Upper bounds in milliseconds. `Infinity` is the overflow bucket.
 *
 * Buckets rather than a raw series on purpose: one observation per
 * request, kept forever, is exactly the unbounded growth this
 * module exists to prevent.
 */
export const DURATION_BUCKETS_MS = Object.freeze([
    10, 25, 50, 100, 250, 500, 1000, Infinity
]);

/**
 * process_restarts_total cannot be known from inside a process
 * that has just started - it would need durable storage this
 * module refuses to have. Rather than invent a number, the counter
 * exists in the vocabulary and stays at 0, and the snapshot marks
 * it explicitly.
 */
export const NOT_IMPLEMENTED = Object.freeze([
    COUNTER.PROCESS_RESTARTS
]);

// ============================================================
// LABEL VOCABULARY
// ============================================================

/**
 * Every allowed label NAME, with every allowed VALUE.
 *
 * A Map, not an object literal. `Object.freeze({...})` leaves the
 * prototype chain attached, so `labels.constructor` or
 * `labels.toString` would resolve through Object.prototype and a
 * lookup like `TABLE[key]` would return a function instead of
 * undefined. CP167 established this hazard in this codebase; a Map
 * has no prototype keys to reach.
 */
const LABEL_VALUES = new Map([
    ["method", new Set(["GET", "POST", "PUT", "PATCH", "DELETE"])],

    ["status_class", new Set(["2xx", "3xx", "4xx", "5xx"])],

    ["route_group", new Set([
        "health", "readiness", "auth", "lobby", "gameplay",
        "tournament", "reconciliation", "wallet", "withdrawal",
        "payments", "profile",
        // The catch-all. Present in the vocabulary DELIBERATELY,
        // so an unrecognised path has a bounded destination
        // instead of becoming its own series.
        "other"
    ])],

    // The REAL worker vocabulary, from WorkerTracker's WORKER
    // constant. There are six workers, not three - a "settlement"
    // label would be a metric for something that does not exist.
    // CP224 added BACKUP. 2026-12-13 added SEASON_ROLLOVER
    // (season-end rollover) and BOT_FILL (bot-fill sweep);
    // Wave 7 (2026-12-15) added SHARE_TOKEN_SWEEP (replay
    // share-token housekeeping) - all
    // real workers in WorkerTracker. The label vocabulary and
    // WorkerTracker's WORKER constant are asserted EQUAL by
    // OperationalMetricsRuntimeTest K5, so a worker that exists
    // and has no label here is a failing test rather than a
    // silently unobserved worker.
    ["worker", new Set(["REAPER", "ABANDONMENT", "BACKUP",
        "SEASON_ROLLOVER", "BOT_FILL", "SHARE_TOKEN_SWEEP"])],

    ["outcome", new Set([
        "CLEAN", "FINDINGS_PRESENT", "PERSISTENCE_FAILURE"
    ])],

    ["result", new Set(["IDLE", "DRAINED", "TIMED_OUT"])]
]);

/**
 * Label names that must NEVER exist, whatever else changes.
 *
 * Strictly redundant - anything not in LABEL_VALUES is refused
 * already - but written down so the intent survives a future edit
 * that adds a label in a hurry. Each is either a direct identifier
 * for a person or a movement of money, or a value with unbounded
 * cardinality, and most are both.
 */
export const FORBIDDEN_LABELS = Object.freeze([
    "userId", "user_id", "walletId", "wallet_id",
    "withdrawalId", "withdrawal_id",
    "discrepancyId", "discrepancy_id",
    "matchId", "match_id", "tournamentId", "tournament_id",
    "address", "destination", "providerTxId", "provider_tx_id",
    "username", "email", "ip", "ipAddress", "remoteAddress",
    "balance", "amount", "currency", "value",
    "jwt", "token", "session", "sessionId", "cookie",
    "path", "url", "query", "referer", "userAgent"
]);

const FORBIDDEN_LOOKUP = new Set(
    FORBIDDEN_LABELS.map((n) => n.toLowerCase()));

// ============================================================
// STORE
// ============================================================

const counters = new Map();
const gauges = new Map();
const histograms = new Map();

const COUNTER_NAMES = new Set(Object.values(COUNTER));
const GAUGE_NAMES = new Set(Object.values(GAUGE));
const HISTOGRAM_NAMES = new Set(Object.values(HISTOGRAM));

let startedAt = Date.now();

/** Thrown on any vocabulary violation. */
export class MetricRefused extends Error {
    constructor(message) {
        super(message);
        this.name = "MetricRefused";
    }
}

/**
 * Validates labels and renders them into a deterministic key
 * fragment.
 *
 * ---- WHY SORTED, AND WHY THIS SEPARATOR ----
 *
 * Sorted so `{a, b}` and `{b, a}` are the same series rather than
 * two. The separator is a character that cannot appear in any
 * allowed value, so no combination of legal values can be made to
 * collide with a different combination - CP193 found a separator
 * collision of exactly that shape in the alert contract.
 *
 * @param {object} labels
 * @returns {string}
 */
function renderLabels(labels) {

    if (labels === undefined || labels === null) {
        return "";
    }

    if (typeof labels !== "object" || Array.isArray(labels)) {
        throw new MetricRefused("labels must be a plain object");
    }

    // OWN properties only. An object inheriting `userId` from its
    // prototype must not contribute a label.
    const names = Object.keys(labels).sort();

    const parts = [];

    for (const name of names) {

        if (FORBIDDEN_LOOKUP.has(String(name).toLowerCase())) {
            throw new MetricRefused(
                `label "${name}" is forbidden: it identifies a ` +
                "person, an amount, or an unbounded value");
        }

        if (!LABEL_VALUES.has(name)) {
            throw new MetricRefused(
                `unknown label "${name}"`);
        }

        const value = labels[name];

        if (!LABEL_VALUES.get(name).has(value)) {
            // The VALUE is not echoed back. An error message is a
            // place data leaks from, and the caller already knows
            // what it passed.
            throw new MetricRefused(
                `value for label "${name}" is outside its ` +
                "allowed set");
        }

        parts.push(`${name} ${value}`);

    }

    return parts.join("");

}

const keyFor = (name, labels) => {
    const rendered = renderLabels(labels);
    return rendered === "" ? name : `${name}${rendered}`;
};

// ============================================================
// PRIMITIVES
// ============================================================

/**
 * Increments a counter. Counters never decrease.
 *
 * @param {string} name a COUNTER value
 * @param {object} [labels]
 * @param {number} [by] positive integer
 */
export function incrementCounter(name, labels, by = 1) {

    if (!COUNTER_NAMES.has(name)) {
        throw new MetricRefused(`unknown counter "${name}"`);
    }

    if (!Number.isFinite(by) || by <= 0) {
        // Not merely invalid - a negative "increment" is how a
        // counter silently stops being monotonic.
        throw new MetricRefused(
            "counter increment must be a positive finite number");
    }

    const key = keyFor(name, labels);

    counters.set(key, (counters.get(key) || 0) + by);

    return counters.get(key);

}

/**
 * Syncs a counter to an authoritative cumulative TOTAL.
 *
 * ---- WHY THIS EXISTS ----
 *
 * Several subsystems already keep their own cumulative counts -
 * WorkerTracker's `started`, the reconciliation state's
 * `runsCompleted`. Instrumenting them with push calls would mean
 * editing working lifecycle code to tell the metrics layer
 * something it could simply read. Reading is strictly safer: a
 * pull cannot alter the thing it observes.
 *
 * ---- MONOTONICITY IS PRESERVED, NOT WAIVED ----
 *
 * This takes the MAXIMUM of the stored and incoming values, so a
 * source that resets - a restarted subsystem, a counter cleared
 * mid-process - can never drag the metric backwards. A counter
 * that can go down is not a counter, and "the source said so" is
 * not a reason to break that.
 *
 * @param {string} name a COUNTER value
 * @param {number} total cumulative, non-negative
 * @param {object} [labels]
 */
export function syncCounter(name, total, labels) {

    if (!COUNTER_NAMES.has(name)) {
        throw new MetricRefused(`unknown counter "${name}"`);
    }

    if (!Number.isFinite(total) || total < 0) {
        throw new MetricRefused(
            "counter total must be a non-negative finite number");
    }

    const key = keyFor(name, labels);
    const current = counters.get(key) || 0;

    counters.set(key, Math.max(current, total));

    return counters.get(key);

}

/** Reads a counter. Absent series read as 0, never undefined. */
export function readCounter(name, labels) {

    if (!COUNTER_NAMES.has(name)) {
        throw new MetricRefused(`unknown counter "${name}"`);
    }

    return counters.get(keyFor(name, labels)) || 0;

}

/**
 * Sets a gauge.
 *
 * @param {string} name a GAUGE value
 * @param {number} value finite
 * @param {object} [labels]
 */
export function setGauge(name, value, labels) {

    if (!GAUGE_NAMES.has(name)) {
        throw new MetricRefused(`unknown gauge "${name}"`);
    }

    if (typeof value !== "number" || !Number.isFinite(value)) {
        throw new MetricRefused("gauge value must be finite");
    }

    gauges.set(keyFor(name, labels), value);

    return value;

}

/** Reads a gauge. Absent series read as 0. */
export function readGauge(name, labels) {

    if (!GAUGE_NAMES.has(name)) {
        throw new MetricRefused(`unknown gauge "${name}"`);
    }

    return gauges.get(keyFor(name, labels)) || 0;

}

/**
 * Records one observation into its bucket.
 *
 * The observation itself is NOT retained - only the bucket counts
 * and a running total. That is what keeps memory flat regardless
 * of request volume.
 */
export function observeDuration(name, ms, labels) {

    if (!HISTOGRAM_NAMES.has(name)) {
        throw new MetricRefused(`unknown histogram "${name}"`);
    }

    if (typeof ms !== "number" || !Number.isFinite(ms) || ms < 0) {
        throw new MetricRefused(
            "duration must be a non-negative finite number");
    }

    const key = keyFor(name, labels);

    let entry = histograms.get(key);

    if (!entry) {
        entry = {
            buckets: DURATION_BUCKETS_MS.map(() => 0),
            count: 0,
            sum: 0
        };
        histograms.set(key, entry);
    }

    for (let i = 0; i < DURATION_BUCKETS_MS.length; i += 1) {
        if (ms <= DURATION_BUCKETS_MS[i]) {
            entry.buckets[i] += 1;
            break;
        }
    }

    entry.count += 1;
    entry.sum += ms;

    return entry;

}

/** Reads a histogram, or null. */
export function readHistogram(name, labels) {

    if (!HISTOGRAM_NAMES.has(name)) {
        throw new MetricRefused(`unknown histogram "${name}"`);
    }

    const entry = histograms.get(keyFor(name, labels));

    if (!entry) {
        return null;
    }

    return {
        buckets: entry.buckets.slice(),
        count: entry.count,
        sum: entry.sum
    };

}

// ============================================================
// ROUTE GROUPING
// ============================================================

/**
 * Maps a request path to one of the bounded route groups.
 *
 * ---- THE RAW PATH NEVER BECOMES A LABEL ----
 *
 * `/api/match/6f1c.../join` carries a match id; `/api/wallet?token=...`
 * carries a token. Either one used as a label would create a
 * series per match and leak an identifier into a scrape endpoint.
 * So the path is classified into a fixed set and then discarded.
 *
 * Anything unrecognised becomes "other" - a real member of the
 * vocabulary, so the classification is total and no caller has to
 * handle a miss.
 *
 * @param {string} path
 * @returns {string} a route_group value
 */
export function routeGroupFor(path) {

    if (typeof path !== "string" || path === "") {
        return "other";
    }

    // Query string and fragment are discarded before matching -
    // they are the most likely carriers of a token or an id.
    const clean = path.split("?")[0].split("#")[0];

    if (clean === "/healthz") {
        return "health";
    }

    if (clean === "/readyz") {
        return "readiness";
    }

    // Ordered longest-prefix-first where prefixes overlap.
    const PREFIXES = [
        ["/api/reconciliation", "reconciliation"],
        ["/api/withdrawals", "withdrawal"],
        ["/api/tournaments", "tournament"],
        ["/api/payments", "payments"],
        ["/api/profile", "profile"],
        ["/api/wallet", "wallet"],
        ["/api/match", "gameplay"],
        ["/api/auth", "auth"],
        ["/api/lobby", "lobby"]
    ];

    for (const [prefix, group] of PREFIXES) {
        if (clean === prefix || clean.startsWith(`${prefix}/`)) {
            return group;
        }
    }

    return "other";

}

/**
 * Maps an HTTP status code to its bounded class.
 *
 * Anything outside 100-599 becomes "5xx": an out-of-range status
 * is a fault, and silently dropping the observation would hide it.
 */
export function statusClassFor(status) {

    const code = Number(status);

    if (!Number.isFinite(code) || code < 100 || code > 599) {
        return "5xx";
    }

    if (code < 200) {
        return "2xx";
    }

    return `${Math.floor(code / 100)}xx`;

}

/** Normalises a method, or "GET" if it is not one we track. */
export function methodFor(method) {

    const upper = String(method || "").toUpperCase();

    return LABEL_VALUES.get("method").has(upper) ? upper : "GET";

}

// ============================================================
// HTTP RECORDING
// ============================================================

/**
 * Records one completed request.
 *
 * Deliberately takes primitives rather than (req, res): a function
 * handed the request object could reach headers, cookies and the
 * body, and the safest way to guarantee it does not is to never
 * give it the chance.
 *
 * @param {{method: string, path: string, status: number,
 *          durationMs: number}} request
 */
export function recordHttpRequest({
    method,
    path,
    status,
    durationMs
} = {}) {

    const labels = {
        method: methodFor(method),
        route_group: routeGroupFor(path),
        status_class: statusClassFor(status)
    };

    incrementCounter(COUNTER.HTTP_REQUESTS, labels);

    if (labels.status_class === "5xx" || labels.status_class === "4xx") {
        incrementCounter(COUNTER.HTTP_ERRORS, labels);
    }

    if (typeof durationMs === "number" && Number.isFinite(durationMs) &&
        durationMs >= 0) {

        observeDuration(HISTOGRAM.HTTP_REQUEST_DURATION_MS, durationMs, {
            route_group: labels.route_group
        });

    }

    return labels;

}

/**
 * Express middleware recording every request on completion.
 *
 * ---- NOT WIRED INTO server.js BY CP204 ----
 *
 * Returning a factory rather than installing itself. Adding
 * middleware to the request path of a live money application is a
 * production behaviour change that should be verified against a
 * running server and a real database, neither of which was
 * available when this was written. The same judgement CP200 made
 * about the preflight: build it, test it, leave the wiring as an
 * explicit, reviewable step.
 *
 * To wire it, after the security headers and before the routers:
 *
 *     app.use(httpMetricsMiddleware());
 *
 * It never calls next() with an error and never throws into the
 * request: a metrics failure must not become a request failure.
 */
export function httpMetricsMiddleware() {

    return function metricsMiddleware(req, res, next) {

        const startedAtMs = Date.now();

        res.once("finish", () => {

            try {

                recordHttpRequest({
                    method: req.method,
                    // req.route?.path would be lower cardinality
                    // still, but is not populated for 404s. The
                    // classifier handles a raw path safely.
                    path: req.originalUrl || req.url,
                    status: res.statusCode,
                    durationMs: Date.now() - startedAtMs
                });

            } catch {
                // A refused metric is a bug in this module, not a
                // reason to disturb a request that already
                // succeeded.
            }

        });

        next();

    };

}

// ============================================================
// SNAPSHOT
// ============================================================

/**
 * A bounded, structured view of everything recorded.
 *
 * Rebuilt on each call from the stores, so a caller cannot mutate
 * internal state through the value it receives.
 */
export function snapshotMetrics() {

    const flatten = (store) => {

        const out = [];

        for (const [key, value] of store) {
            const [name, rendered] = key.split("");
            out.push({
                name,
                labels: parseRenderedLabels(rendered),
                value
            });
        }

        return out.sort((a, b) => a.name.localeCompare(b.name));

    };

    const histogramOut = [];

    for (const [key, entry] of histograms) {
        const [name, rendered] = key.split("");
        histogramOut.push({
            name,
            labels: parseRenderedLabels(rendered),
            buckets: DURATION_BUCKETS_MS.map((bound, i) => ({
                le: bound === Infinity ? "+Inf" : bound,
                count: entry.buckets[i]
            })),
            count: entry.count,
            sum: entry.sum
        });
    }

    return {
        counters: flatten(counters),
        gauges: flatten(gauges),
        histograms: histogramOut.sort(
            (a, b) => a.name.localeCompare(b.name)),
        notImplemented: NOT_IMPLEMENTED.slice(),
        collectedAtMs: Date.now(),
        processUptimeSeconds: Math.floor((Date.now() - startedAt) / 1000)
    };

}

function parseRenderedLabels(rendered) {

    if (!rendered) {
        return {};
    }

    // Object.create(null): the returned bag is data, and must not
    // answer to `toString` or `constructor`.
    const out = Object.create(null);

    for (const part of rendered.split("")) {
        const [name, value] = part.split(" ");
        out[name] = value;
    }

    return out;

}

/**
 * How many distinct series exist. The number a cardinality alarm
 * would watch.
 */
export function seriesCount() {
    return counters.size + gauges.size + histograms.size;
}

/**
 * The ceiling on series count, computed from the vocabulary.
 *
 * Its existence is the point: because names and label values are
 * both finite, the number of possible series is a finite number
 * that can be stated in advance. An unbounded store has no such
 * number.
 */
export function maxSeriesBound() {

    let total = 0;

    const combinations = (names) => names.reduce(
        (n, label) => n * (LABEL_VALUES.get(label)?.size || 1), 1);

    // Worst case per metric family, using its widest label set.
    total += combinations(["method", "route_group", "status_class"]) * 2;
    total += combinations(["route_group"]);
    total += combinations(["worker"]) * 2;
    total += combinations(["outcome"]) * 3;
    total += combinations(["result"]);
    total += Object.values(GAUGE).length;
    total += Object.values(COUNTER).length;

    return total;

}

/** Clears everything. For tests. */
export function __resetMetrics() {
    counters.clear();
    gauges.clear();
    histograms.clear();
    startedAt = Date.now();
}

export default snapshotMetrics;
