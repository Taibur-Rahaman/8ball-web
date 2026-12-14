// ============================================================
// PREFERENCES CLIENT (client changes 14 Dec §2 + §9,
// 2026-12-15, Wave 3)
// ============================================================
//
// Talks to /api/preferences: the account copy of the Settings
// choices. The device copy lives in localStorage and is owned
// by main3d; this client only fetches and patches the account
// copy. Resolves {ok, preferences} or {ok: false, reason};
// never throws - a failed sync leaves the device copy in
// charge, which is the designed fallback.

import { API_BASE } from "./apiConfig.js";
import AuthClient from "./AuthClient.js";

const REQUEST_TIMEOUT_MS = 15000;

async function request(method, body) {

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
            `${API_BASE}/preferences/me`, {
                method,
                headers: {
                    "Authorization": `Bearer ${token}`,
                    ...(body
                        ? { "Content-Type": "application/json" }
                        : {})
                },
                body: body ? JSON.stringify(body) : undefined,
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

        return { ok: true, preferences: payload.preferences };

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

export default class PreferencesClient {

    static get() {
        return request("GET");
    }

    /** @param {object} patch - validated server-side, strictly */
    static patch(patch) {
        return request("PATCH", patch);
    }

}
