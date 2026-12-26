// ============================================================
// REWARDS CLIENT (2026-12-12, plan §12/§13)
// ============================================================
//
// Talks to /api/rewards. It sends an id, a use name or nothing
// at all: the prices, the reward and who is claiming are the
// server's. Every call resolves to {ok, ...} or
// {ok: false, reason} and never throws.
//
// There is deliberately NO earn call here: Coins are earned
// server-side only (match finish, daily claim), never from a
// client request — a client that could mint its own Coins would
// be a client that could mint money-adjacent value.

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
                "Authorization": `Bearer ${token}`
            },
            body: body ? JSON.stringify(body) : undefined,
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

const id = (value) => encodeURIComponent(String(value || ""));

const RewardsClient = {

    /** Coins, streak, today's reward, inventory, boards, prize. */
    me() {
        return request("/rewards/me");
    },

    /** Claim today's daily reward. */
    claimDaily() {
        return request("/rewards/daily/claim", { method: "POST" });
    },

    /** Spend Coins on an allowlisted use (practice, bracket...). */
    spendCoins(use) {
        return request("/rewards/coins/spend", {
            method: "POST",
            body: { use }
        });
    },

    /** Rent a temporary skin with Coins (days 1-7). */
    rentSkin(skinId, days) {
        return request(`/rewards/skins/${id(skinId)}/rent`, {
            method: "POST",
            body: { days }
        });
    },

    /** Play with a board design you own. { equipped } */
    equipBoard(designId) {
        return request(`/rewards/boards/${id(designId)}/equip`, {
            method: "POST"
        });
    },

    /** Buy a permanent board design with USDT. */
    purchaseBoard(designId) {
        return request(`/rewards/boards/${id(designId)}/purchase`, {
            method: "POST"
        });
    }

};

export default RewardsClient;
