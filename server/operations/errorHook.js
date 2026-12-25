// ============================================================
// ERROR / ALERT HOOK (Step407, launch ops)
// ============================================================
//
// Before this, a 5xx or a crash was a console line in the
// journal and nothing else: nobody is paged, and launch day
// would learn about an outage from players. This is the
// smallest honest hook:
//
//   - every report is one structured JSON log line prefixed
//     [alert], so `journalctl | grep '\[alert\]'` (or any log
//     shipper) can alert on it with zero new dependencies;
//   - if ALERT_WEBHOOK_URL is set (https, or http on
//     localhost for a local relay), the same payload is POSTed
//     fire-and-forget with a 3s timeout. Unset = log only.
//     Point it at Sir's chosen channel (Telegram/Discord/
//     generic webhook relay) at launch; no vendor is baked in.
//
// It NEVER throws and never blocks a request: a broken alert
// path must not become a second outage. It never includes
// request bodies, cookies, Authorization, tokens or secrets -
// only kind, method/path, status, and the error name/message
// (truncated). Stack stays in the existing server-side log.

const SENSITIVE_KEY =
    /token|secret|password|passwd|authorization|cookie|api[-_]?key/i;

export function scrubContext(context = {}) {
    const out = {};
    for (const [key, value] of Object.entries(context || {})) {
        if (SENSITIVE_KEY.test(key)) continue;
        if (typeof value === "string") {
            out[key] = value.slice(0, 200);
        } else if (
            typeof value === "number" ||
            typeof value === "boolean"
        ) {
            out[key] = value;
        }
    }
    return out;
}

export function alertWebhookUrl(env = process.env) {
    const raw = String(env.ALERT_WEBHOOK_URL || "").trim();
    if (!raw) return null;
    try {
        const url = new URL(raw);
        const local = ["localhost", "127.0.0.1", "::1"]
            .includes(url.hostname);
        if (url.protocol === "https:" ||
            (url.protocol === "http:" && local)) {
            return url.toString();
        }
    } catch { /* fall through: invalid = disabled */ }
    return null;
}

/**
 * @param {string} kind e.g. "http_5xx", "uncaught_exception"
 * @param {unknown} error
 * @param {object} [context] non-sensitive scalars only
 * @param {object} [deps] injectable for tests
 * @returns {Promise<object>} the payload that was reported
 */
export async function reportError(kind, error, context = {}, {
    env = process.env,
    fetchImpl = globalThis.fetch,
    log = console.error
} = {}) {
    const payload = {
        alert: true,
        kind: String(kind || "error").slice(0, 64),
        at: new Date().toISOString(),
        errorName: error && error.name
            ? String(error.name).slice(0, 64) : "Error",
        errorMessage: String(
            (error && error.message) || error || ""
        ).slice(0, 300),
        ...scrubContext(context)
    };
    try {
        log("[alert] " + JSON.stringify(payload));
    } catch { /* logging must never throw into a request */ }

    const url = alertWebhookUrl(env);
    if (url && typeof fetchImpl === "function") {
        try {
            await fetchImpl(url, {
                method: "POST",
                headers: { "content-type": "application/json" },
                body: JSON.stringify(payload),
                signal: AbortSignal.timeout(3000)
            });
        } catch { /* fire-and-forget: alerting is best-effort */ }
    }
    return payload;
}

export default reportError;
