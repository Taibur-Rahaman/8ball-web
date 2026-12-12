// ============================================================
// FAIR PLAY CLIENT - send a report about a match
// ============================================================
//
// One call: POST /api/fairplay/matches/:matchId/report. The server
// decides whether this player was seated in that match and who is
// being reported; the client sends a match id and one of four
// reasons, and is told only that the report arrived.
//
// Same request shape as FriendsClient: the access token from
// AuthClient, a timeout, and a plain { ok, reason } answer that
// never throws.

import { API_BASE } from "./apiConfig.js";
import AuthClient from "./AuthClient.js";

const REQUEST_TIMEOUT_MS = 15000;

/** The reasons the server accepts, with the words a player sees. */
export const REPORT_REASONS = Object.freeze([
    Object.freeze({ id: "CHEATING", label: "Suspected cheating" }),
    Object.freeze({ id: "STALLING", label: "Stalling or wasting time" }),
    Object.freeze({ id: "NAME", label: "Abusive name" }),
    Object.freeze({ id: "OTHER", label: "Something else" })
]);

/** Paid matches have a UUID; a practice game does not, and cannot be reported. */
export const MATCH_ID_PATTERN =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const FairPlayClient = {

    /**
     * @param {string} matchId
     * @param {string} reason - one of REPORT_REASONS' ids
     * @returns {Promise<{ok: boolean, already?: boolean, reason?: string}>}
     */
    async reportMatch(matchId, reason) {

        const token = AuthClient.accessToken;

        if (!token) {
            return { ok: false, reason: "UNAUTHENTICATED" };
        }

        if (typeof matchId !== "string" || !MATCH_ID_PATTERN.test(matchId)) {
            return { ok: false, reason: "INVALID_MATCH" };
        }

        const controller = typeof AbortController !== "undefined"
            ? new AbortController()
            : null;
        const timer = controller
            ? setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS)
            : null;

        try {

            const response = await fetch(
                `${API_BASE}/fairplay/matches/${encodeURIComponent(matchId)}/report`,
                {
                    method: "POST",
                    headers: {
                        "Content-Type": "application/json",
                        Authorization: `Bearer ${token}`
                    },
                    body: JSON.stringify({ reason }),
                    signal: controller ? controller.signal : undefined
                });

            const payload = await response.json().catch(() => null);

            if (!response.ok || !payload || !payload.success) {
                return {
                    ok: false,
                    status: response.status,
                    reason: (payload && payload.error) || "REQUEST_FAILED"
                };
            }

            return { ok: true, already: payload.already === true };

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

export default FairPlayClient;
