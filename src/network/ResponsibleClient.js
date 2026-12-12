import { API_BASE } from "./apiConfig.js";
import AuthClient from "./AuthClient.js";

// ============================================================
// RESPONSIBLE CLIENT - the player's own limit and session numbers
// ============================================================
//
//   getLimits()            GET  /responsible/limits
//   setLimit(period, units) PUT /responsible/limits
//   removeLimit()          PUT  /responsible/limits { remove: true }
//   getSession(minutes)    GET  /responsible/session?minutes=N
//
// The server decides everything here: whether a change applies now
// or in 24 hours, how much of the window is used, what the session
// added up to. This module carries the answers and refuses anything
// that is not the documented shape, so a screen built on it shows
// the server's figures or none.

const REQUEST_TIMEOUT_MS = 10000;

const units = (v) => Number.isSafeInteger(v) && v >= 0;
const PERIODS = ["DAY", "WEEK", "MONTH"];

async function request(path, init = {}) {

    let refreshed = false;

    for (;;) {

        const token = AuthClient.accessToken;

        if (!token) {
            return { ok: false, reason: "UNAUTHENTICATED" };
        }

        const controller = typeof AbortController !== "undefined"
            ? new AbortController()
            : null;
        const timer = controller
            ? setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS)
            : null;

        let response;

        try {
            response = await fetch(`${API_BASE}${path}`, {
                ...init,
                headers: {
                    "Content-Type": "application/json",
                    Authorization: `Bearer ${token}`
                },
                signal: controller ? controller.signal : undefined
            });
        } catch (error) {
            return {
                ok: false,
                reason: error && error.name === "AbortError"
                    ? "TIMEOUT"
                    : "NETWORK"
            };
        } finally {
            if (timer) clearTimeout(timer);
        }

        // An access token that lapsed mid-session: one refresh,
        // one retry - the same rule the wallet client follows.
        if (response.status === 401 && !refreshed &&
            typeof AuthClient.refresh === "function") {
            refreshed = true;
            try {
                await AuthClient.refresh();
            } catch {
                return { ok: false, reason: "UNAUTHENTICATED" };
            }
            continue;
        }

        const body = await response.json().catch(() => null);

        if (!response.ok || !body || body.success !== true) {
            return {
                ok: false,
                reason: (body && typeof body.error === "string")
                    ? body.error
                    : "REQUEST_FAILED",
                status: response.status
            };
        }

        return { ok: true, body };

    }

}

const isLimit = (l) => l === null ||
    (l && PERIODS.includes(l.period) && units(l.amountUnits) &&
        l.amountUnits > 0);

const isPending = (p) => p === null || (p &&
    typeof p.effectiveAt === "string" &&
    (p.remove === true || (p.remove === false && isLimit(p) && p !== null)));

const isUsage = (u) => u === null || (u &&
    PERIODS.includes(u.period) && units(u.limitUnits) &&
    units(u.usedUnits) && units(u.remainingUnits) &&
    typeof u.resetsAt === "string");

/** The documented limits answer, or null. */
export function toLimits(body) {

    if (!body || !isLimit(body.limit) || !isPending(body.pending) ||
        !isUsage(body.usage)) {
        return null;
    }

    return {
        limit: body.limit,
        pending: body.pending,
        usage: body.usage,
        applied: typeof body.applied === "string" ? body.applied : null,
        raiseDelayHours: Number.isFinite(body.raiseDelayHours)
            ? body.raiseDelayHours : 24
    };

}

/** The documented session answer, or null. */
export function toSession(body) {

    if (!body || !Number.isSafeInteger(body.minutes) ||
        !units(body.stakedUnits) || !units(body.paidOutUnits) ||
        !Number.isSafeInteger(body.netUnits)) {
        return null;
    }

    return {
        minutes: body.minutes,
        stakedUnits: body.stakedUnits,
        paidOutUnits: body.paidOutUnits,
        netUnits: body.netUnits
    };

}

const shaped = (result, parse) => {
    if (!result.ok) return result;
    const value = parse(result.body);
    return value ? { ok: true, ...value } : { ok: false, reason: "MALFORMED" };
};

const ResponsibleClient = {

    async getLimits() {
        return shaped(await request("/responsible/limits"), toLimits);
    },

    async setLimit(period, amountUnits) {
        return shaped(await request("/responsible/limits", {
            method: "PUT",
            body: JSON.stringify({ period, amountUnits })
        }), toLimits);
    },

    async removeLimit() {
        return shaped(await request("/responsible/limits", {
            method: "PUT",
            body: JSON.stringify({ remove: true })
        }), toLimits);
    },

    async getSession(minutes) {
        const m = Math.max(1, Math.min(1440, Math.ceil(Number(minutes) || 1)));
        return shaped(
            await request(`/responsible/session?minutes=${m}`), toSession);
    }

};

export default ResponsibleClient;
