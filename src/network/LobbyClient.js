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

const LobbyClient = {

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
