// ============================================================
// AFFILIATE CLIENT (client changes 14 Dec §7, 2026-12-15)
// ============================================================
//
// Talks to /api/affiliate. Read-only: own code + stats. There
// is deliberately NO write call - attribution and activity
// events are recorded server-side at account creation and
// inside settlement/deposit transactions, never from a client
// request a player could forge. Resolves {ok, ...} or
// {ok: false, reason}; never throws.

import { API_BASE } from "./apiConfig.js";
import AuthClient from "./AuthClient.js";

const REQUEST_TIMEOUT_MS = 15000;

export default class AffiliateClient {

    /**
     * Step460O: the public invite-reward offer (demo,
     * non-withdrawable) for the login form - no token
     * needed, the payload is the offer and its window
     * only. Never throws.
     */
    static async getInviteReward() {

        try {

            const response = await fetch(
                `${API_BASE}/affiliate/invite-reward`);
            const payload = await response.json()
                .catch(() => null);

            if (!response.ok || !payload ||
                    !payload.success || !payload.offer) {
                return { ok: false, reason: "REQUEST_FAILED" };
            }

            return { ok: true, offer: payload.offer };

        } catch {
            return { ok: false, reason: "NETWORK" };
        }

    }

    static async getStats() {

        const token = AuthClient.accessToken;

        if (!token) {
            return { ok: false, reason: "UNAUTHENTICATED" };
        }

        const controller = typeof AbortController !== "undefined"
            ? new AbortController()
            : null;

        const timer = controller
            ? setTimeout(() => controller.abort(),
                REQUEST_TIMEOUT_MS)
            : null;

        try {

            const response = await fetch(
                `${API_BASE}/affiliate/me`, {
                    headers: {
                        "Authorization": `Bearer ${token}`
                    },
                    signal: controller
                        ? controller.signal : undefined
                });

            const payload = await response.json()
                .catch(() => null);

            if (!response.ok || !payload || !payload.success) {
                return {
                    ok: false,
                    status: response.status,
                    reason: (payload && payload.error) ||
                        "REQUEST_FAILED"
                };
            }

            return { ok: true, ...payload };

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

}
