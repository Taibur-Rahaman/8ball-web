// ============================================================
// CUE SHOP CLIENT (2026-12-08)
// ============================================================
//
// Talks to /api/cues. It sends a skin id and nothing else: the
// price, who is paying and whether they can afford it are the
// server's. Every call resolves to {ok, ...} or {ok: false, reason}
// and never throws.

import { API_BASE } from "./apiConfig.js";
import AuthClient from "./AuthClient.js";

const REQUEST_TIMEOUT_MS = 15000;

async function request(path, { method = "GET", body } = {}) {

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

        const response = await fetch(`${API_BASE}${path}`, {
            method,
            headers: {
                "Content-Type": "application/json",
                Authorization: `Bearer ${token}`
            },
            body: body ? JSON.stringify(body) : undefined,
            signal: controller ? controller.signal : undefined
        });

        const payload = await response.json().catch(() => null);

        if (!response.ok || !payload || !payload.success) {

            return {
                ok: false,
                status: response.status,
                reason: (payload && payload.error) || "REQUEST_FAILED",
                shortfallUnits: payload && Number.isSafeInteger(payload.shortfallUnits)
                    ? payload.shortfallUnits
                    : null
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

const id = (skinId) => encodeURIComponent(String(skinId || ""));

const CuesClient = {

    /** { equipped, skins: [{id, name, priceUnits, owned, equipped}] } */
    list() {
        return request("/cues");
    },

    /** Buy one skin from the balance. { skinId, priceUnits, availableUnits } */
    purchase(skinId) {
        return request(`/cues/${id(skinId)}/purchase`, { method: "POST" });
    },

    /** Play with a skin you own. { equipped } */
    equip(skinId) {
        return request(`/cues/${id(skinId)}/equip`, { method: "POST" });
    }

};

export default CuesClient;
