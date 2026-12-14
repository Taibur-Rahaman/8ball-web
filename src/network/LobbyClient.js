import { API_BASE } from "./apiConfig.js";
import AuthClient from "./AuthClient.js";

// ============================================================
// LOBBY CLIENT - how many people are at the tables
// ============================================================
//
// One read-only call: GET /api/lobby/activity. The server answers
// with counts per table - { size, entryFeeUnits, playing, waiting }
// - and nothing that names anyone.
//
// The lobby shows those numbers exactly as they arrive. Nothing
// here adds to them, estimates them or rounds them up, and a
// failure of any kind - no session, network, timeout, an answer
// that is not the documented shape - comes back as { ok: false },
// which the lobby renders as no numbers at all rather than old or
// invented ones.

const REQUEST_TIMEOUT_MS = 8000;

const LOBBY_SIZES = Object.freeze([2, 4, 8, 16]);

const count = (value) => Number.isSafeInteger(value) && value >= 0;

/**
 * The documented shape, or null. A row that is not exactly a lobby
 * size, a positive whole entry fee and two counts is dropped; an
 * answer that is not a list is refused whole.
 */
export function toActivity(payload) {

    if (!payload || payload.success !== true ||
        !Array.isArray(payload.tables)) {
        return null;
    }

    const tables = payload.tables
        .filter((row) => row &&
            LOBBY_SIZES.includes(row.size) &&
            Number.isSafeInteger(row.entryFeeUnits) &&
            row.entryFeeUnits > 0 &&
            count(row.playing) && count(row.waiting))
        .map((row) => ({
            size: row.size,
            entryFeeUnits: row.entryFeeUnits,
            playing: row.playing,
            waiting: row.waiting
        }));

    return {
        asOf: typeof payload.asOf === "string" ? payload.asOf : null,
        tables,
        // Players with a live socket (2026-12-07). A whole number
        // or null - never a guess when the server sent none.
        online: count(payload.online) ? payload.online : null
    };

}

/**
 * The public fee answer, or null. Exactly the documented
 * shape: success plus an integer fee inside the admin bounds
 * (0-5000 bps, PlatformConfigService). Anything else - a
 * string, a float, a fee outside the bounds - is refused
 * whole, and the caller keeps the 1000 display default.
 */
export function toPlatformFee(payload) {

    if (!payload || payload.success !== true ||
        !Number.isInteger(payload.feeBps) ||
        payload.feeBps < 0 || payload.feeBps > 5000) {
        return null;
    }

    return { feeBps: payload.feeBps };

}

/** The money-rails answer, or null: success plus two booleans. */
export function toMoneyRails(payload) {

    if (!payload || payload.success !== true ||
        typeof payload.depositsEnabled !== "boolean" ||
        typeof payload.payoutsEnabled !== "boolean") {
        return null;
    }

    return {
        depositsEnabled: payload.depositsEnabled,
        payoutsEnabled: payload.payoutsEnabled
    };

}

// The configured fee, fetched once and cached for the page:
// it changes only when an admin changes it, and a reload
// re-reads it. A failed fetch is NOT cached - the next call
// asks again - but concurrent calls share one request.
let feeCache = null;
let feePending = null;

/** Test seam: forget the cached fee. */
export function resetPlatformFeeCache() {
    feeCache = null;
    feePending = null;
}

const LobbyClient = {

    /**
     * The platform fee the lobby displays (2026-12-14):
     * GET /api/lobby/fee, public, fee bps only. Never blocks
     * gameplay - every failure comes back { ok: false } and
     * the display keeps its 1000 bps default.
     *
     * @returns {Promise<{ok: true, feeBps: number} |
     *                    {ok: false, reason: string}>}
     */
    async getPlatformFee() {

        if (feeCache !== null) {
            return { ok: true, feeBps: feeCache };
        }

        if (feePending) {
            return feePending;
        }

        feePending = (async () => {

            const controller = typeof AbortController !== "undefined"
                ? new AbortController()
                : null;

            const timer = controller
                ? setTimeout(
                    () => controller.abort(), REQUEST_TIMEOUT_MS)
                : null;

            try {

                const response = await fetch(
                    `${API_BASE}/lobby/fee`, {
                        method: "GET",
                        signal: controller
                            ? controller.signal : undefined
                    });

                const payload = await response.json()
                    .catch(() => null);
                const fee = response.ok
                    ? toPlatformFee(payload) : null;

                if (!fee) {
                    return {
                        ok: false,
                        reason: "UNAVAILABLE",
                        status: response.status
                    };
                }

                feeCache = fee.feeBps;

                return { ok: true, feeBps: fee.feeBps };

            } catch (error) {

                return {
                    ok: false,
                    reason: error && error.name === "AbortError"
                        ? "TIMEOUT"
                        : "NETWORK"
                };

            } finally {

                if (timer) {
                    clearTimeout(timer);
                }

                feePending = null;

            }

        })();

        return feePending;

    },

    /**
     * Whether the deposit/payout rails are open (2026-12-14):
     * GET /api/lobby/money-rails, public, two booleans derived
     * server-side from the enforced allowlists. Every failure
     * is { ok: false } and the caller keeps DEPOSIT/WITHDRAW
     * in their honest SOON state - a rail is only shown live
     * when the server said so.
     */
    async getMoneyRails() {

        const controller = typeof AbortController !== "undefined"
            ? new AbortController()
            : null;

        const timer = controller
            ? setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS)
            : null;

        try {

            const response = await fetch(
                `${API_BASE}/lobby/money-rails`, {
                    method: "GET",
                    signal: controller ? controller.signal : undefined
                });

            const payload = await response.json().catch(() => null);
            const rails = response.ok ? toMoneyRails(payload) : null;

            return rails
                ? { ok: true, ...rails }
                : { ok: false, reason: "UNAVAILABLE",
                    status: response.status };

        } catch (error) {

            return {
                ok: false,
                reason: error && error.name === "AbortError"
                    ? "TIMEOUT"
                    : "NETWORK"
            };

        } finally {

            if (timer) {
                clearTimeout(timer);
            }

        }

    },

    /** @returns {Promise<{ok: true, asOf, tables} | {ok: false, reason}>} */
    async getActivity() {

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

        try {

            const response = await fetch(`${API_BASE}/lobby/activity`, {
                method: "GET",
                headers: { Authorization: `Bearer ${token}` },
                signal: controller ? controller.signal : undefined
            });

            const payload = await response.json().catch(() => null);
            const activity = response.ok ? toActivity(payload) : null;

            return activity
                ? { ok: true, ...activity }
                : { ok: false, reason: "UNAVAILABLE", status: response.status };

        } catch (error) {

            return {
                ok: false,
                reason: error && error.name === "AbortError"
                    ? "TIMEOUT"
                    : "NETWORK"
            };

        } finally {

            if (timer) {
                clearTimeout(timer);
            }

        }

    }

};

export default LobbyClient;
