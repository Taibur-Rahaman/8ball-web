// ============================================================
// AUTHED REQUEST - one authenticated JSON call, with the
// 401 refresh-retry every client needs (fix-all round 3)
// ============================================================
//
// The access token lives 15 minutes. WalletClient and
// AccountClient always coped: on a 401 they rotate the token
// through AuthClient.refresh() once and retry. LeagueClient,
// FriendsClient and Ws5Client captured whatever token was
// stored and never retried, so a panel opened after the token
// aged out failed - League "unavailable, retry", Clubs
// UNAUTHENTICATED while signed in, Friends search empty -
// until some other screen happened to refresh the token.
//
// This helper is that pattern, shared. The contract is the
// one those clients already promised their callers, and it
// never throws:
//
//   success        { ok: true, ...payload }
//   HTTP refusal   { ok: false, status, reason }
//                  reason is the server's payload.error, or
//                  REQUEST_FAILED when it sent none
//   dead session   { ok: false, reason: "UNAUTHENTICATED" }
//                  (status: 401 when the server said so)
//   timeout        { ok: false, reason: "TIMEOUT" }
//   unreachable    { ok: false, reason: networkReason }
//
// networkReason defaults to "NETWORK" (League/Friends);
// Ws5Client passes its historical "NETWORK_ERROR" so no
// caller-visible string changes.
//
// The refresh happens at most once per call, in either of
// the two situations a live session can look dead:
//
//   - no stored token but AuthClient.hasSession (the CSRF
//     cookie beside the HttpOnly refresh cookie says a
//     session exists): refresh first, then send.
//   - the server answers 401: refresh, then retry the exact
//     same request with the new token. Retrying a write is
//     safe here - the auth middleware refuses before any
//     handler runs, so the first attempt did nothing.
//
// A second 401, or a refresh that itself fails, is a real
// UNAUTHENTICATED. AuthClient.refresh() is single-flight,
// so parallel panels share one rotation.

import { API_BASE } from "./apiConfig.js";
import AuthClient from "./AuthClient.js";

export const AUTHED_REQUEST_TIMEOUT_MS = 15000;

function reasonOf(payload) {

    if (payload && typeof payload.error === "string" &&
        payload.error !== "") {
        return payload.error;
    }

    // The auth rate limiter answers { error: { code } }.
    if (payload && payload.error &&
        typeof payload.error.code === "string") {
        return payload.error.code;
    }

    return "REQUEST_FAILED";

}

/**
 * @param {string} path - under API_BASE, e.g. "/league"
 * @param {object} [options]
 * @param {string} [options.method]
 * @param {object} [options.body] - JSON body; omitted when falsy,
 *        exactly as the migrated clients behaved
 * @param {string} [options.networkReason]
 * @param {number} [options.timeoutMs]
 */
export async function authedRequest(path, {
    method = "GET",
    body,
    networkReason = "NETWORK",
    timeoutMs = AUTHED_REQUEST_TIMEOUT_MS
} = {}) {

    let refreshed = false;

    for (;;) {

        const token = AuthClient.accessToken;

        if (!token) {

            if (!refreshed && AuthClient.hasSession &&
                !AuthClient.signedOut &&
                typeof AuthClient.refresh === "function") {

                refreshed = true;

                try {
                    await AuthClient.refresh();
                } catch (error) {

                    // Offline/deploy: the session is kept, the
                    // call simply could not be made.
                    if (typeof AuthClient.isTransientAuthError ===
                            "function" &&
                        AuthClient.isTransientAuthError(error)) {

                        return {
                            ok: false,
                            status: error.status,
                            reason: networkReason
                        };

                    }

                    return { ok: false, reason: "UNAUTHENTICATED" };
                }

                continue;

            }

            return { ok: false, reason: "UNAUTHENTICATED" };

        }

        const controller = typeof AbortController !== "undefined"
            ? new AbortController()
            : null;

        const timer = controller
            ? setTimeout(() => controller.abort(), timeoutMs)
            : null;

        let response;

        try {

            response = await fetch(`${API_BASE}${path}`, {
                method,
                headers: {
                    "Content-Type": "application/json",
                    Authorization: `Bearer ${token}`
                },
                body: body ? JSON.stringify(body) : undefined,
                signal: controller ? controller.signal : undefined
            });

        } catch (error) {

            return {
                ok: false,
                reason: error && error.name === "AbortError"
                    ? "TIMEOUT"
                    : networkReason
            };

        } finally {

            if (timer) {
                clearTimeout(timer);
            }

        }

        if (response.status === 401 && !refreshed &&
            typeof AuthClient.refresh === "function") {

            refreshed = true;

            try {
                await AuthClient.refresh();
            } catch (error) {

                if (typeof AuthClient.isTransientAuthError ===
                        "function" &&
                    AuthClient.isTransientAuthError(error)) {

                    return {
                        ok: false,
                        status: error.status,
                        reason: networkReason
                    };

                }

                return {
                    ok: false,
                    status: 401,
                    reason: "UNAUTHENTICATED"
                };
            }

            continue;

        }

        const payload = await response.json().catch(() => null);

        if (!response.ok || !payload || !payload.success) {

            return {
                ok: false,
                status: response.status,
                // A 401 that survived the refresh (or arrived
                // with no refresh left) is a dead session,
                // whatever shape the refusal body took - the
                // auth middleware sends { code, message },
                // no error field at all.
                reason: response.status === 401
                    ? "UNAUTHENTICATED"
                    : reasonOf(payload),
                // Step503: bespoke clients surfaced these; keep them.
                ...((payload && payload.message)
                    ? { message: payload.message } : {}),
                ...((payload && payload.howToEarn)
                    ? { howToEarn: payload.howToEarn } : {})
            };

        }

        return { ok: true, ...payload };

    }

}

export default authedRequest;
