// ============================================================
// LEAGUE CLIENT - this week's table and the daily streak
// ============================================================
//
//   getLeague()   GET  /api/league          the week, me, last week
//   getStreak()   GET  /api/league/streak   my streak as it stands
//   checkIn()     POST /api/league/streak   count today (no body)
//
// Nothing is sent but the access token: the server decides what day
// it is, what week it is, and what a streak or a place has earned.
// Same request shape as FriendsClient - a timeout and a plain
// { ok, reason } answer that never throws.

import { API_BASE } from "./apiConfig.js";
import AuthClient from "./AuthClient.js";

const REQUEST_TIMEOUT_MS = 15000;

async function request(path, { method = "GET" } = {}) {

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
            reason: error && error.name === "AbortError" ? "TIMEOUT" : "NETWORK"
        };

    } finally {

        if (timer) {
            clearTimeout(timer);
        }

    }

}

const LeagueClient = {

    /** { weekStart, weekEnd, entries, me, reward, lastWeek } */
    getLeague() {
        return request("/league");
    },

    /** { streak, best, next } */
    getStreak() {
        return request("/league/streak");
    },

    /** { streak, best, day, next, granted } - counts today, once. */
    checkIn() {
        return request("/league/streak", { method: "POST" });
    }

};

export default LeagueClient;
