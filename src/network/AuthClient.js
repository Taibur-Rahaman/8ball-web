// ============================================================
// AUTH CLIENT
// ============================================================
//
// Browser-side authentication.
//
// ---- THE REFRESH TOKEN IS NOT HERE ----
// Phase 6N moved it into an HttpOnly, Secure, SameSite=Strict
// cookie scoped to /api/auth. This file cannot read it, cannot
// write it and never sees it: the browser attaches it to
// /api/auth/refresh by itself, and the server replaces it in the
// response. That is the point - a long-lived credential that mints
// access tokens must not be reachable by a script on the page.
//
// What IS still in localStorage: the 15-minute access token, the
// user id and the username (2026-12-19, Step 184). The access
// token remains script-readable, which is a smaller and
// time-boxed exposure - an XSS gets 15 minutes, not a year, and
// cannot renew. The username is the public display name chat
// already shows everyone; it is kept only so the client can tell
// its own messages from other players' (no Report/Block on your
// own), and is never a credential.
//
// ---- PERSISTENT LOGIN (Sir, 2026-12-23) ----
// Once logged in, a player stays logged in until they log out
// themselves. The refresh cookie lives 365 days and rotates on
// every refresh, each rotation starting a fresh 365 days, so
// reopening the game at least once a year keeps the session
// alive indefinitely - across reloads, browser restarts, server
// restarts and deploys. Only manual logout, password
// reset/change, or admin suspension/revocation ends it. A
// transient failure (offline, 5xx during a deploy, rate limit)
// therefore NEVER clears the session here; only a 401 from the
// refresh endpoint - the server saying the session is dead -
// does. Cold start goes splash -> Home via restoreSession()
// and AppShell, with no login flash.
//
// Automatic refresh is still owned here so every caller gets the
// same lifecycle:
//   login/reload -> schedule refresh -> rotate -> store new token
//
// Every auth request now sends credentials: "include" so the
// cookie travels, and echoes the CSRF token in a header. See
// server/middleware/csrf.js for why both are needed.

import { API_BASE } from "./apiConfig.js";
import { storedRef, deviceId } from "./affiliateRef.js";

export default class AuthClient {

    static REQUEST_TIMEOUT_MS = 15000;

    // Refresh one minute before normal expiry. This avoids waiting
    // for the exact boundary while a request or socket handshake
    // is in flight.
    static REFRESH_SKEW_MS = 60 * 1000;

    // A temporary network outage must not log a player out. Retry
    // the refresh while the refresh token is still present.
    static REFRESH_RETRY_MS = 5000;

    // localStorage marker set by logout()/manualLogout() and
    // cleared by _store(). It stops a session cookie that could
    // not be revoked server-side (offline logout, lost response)
    // from resurrecting the player on the next cold start: the
    // cookie may still exist, but this browser said goodbye.
    static SIGNED_OUT_KEY = "signedOut";

    static _refreshPromise = null;
    static _refreshTimer = null;
    static _retryDelayMs = null;
    static _tokenListeners = new Set();
    static _expiredListeners = new Set();

    static get accessToken() {
        return typeof localStorage !== "undefined"
            ? localStorage.getItem("accessToken")
            : null;
    }

    /**
     * Always null. Kept as a tombstone rather than deleted.
     *
     * The refresh token lives in an HttpOnly cookie and is
     * unreachable from JavaScript by design. This getter exists
     * so that the guarantee is directly assertable, and so any
     * code still reaching for it gets null instead of silently
     * finding a stale value left behind by an older build.
     */
    static get refreshToken() {
        return null;
    }

    /**
     * Whether a refresh session probably exists.
     *
     * Reads the CSRF cookie, which the server sets and clears
     * alongside the refresh cookie. It is NOT the credential and
     * proves nothing on its own - the server decides - but it is
     * the readable signal that replaces the old "is there a
     * refresh token in localStorage" check.
     */
    static get hasSession() {
        return AuthClient._csrfToken() !== null;
    }

    /** True after a deliberate local logout, until next sign-in. */
    static get signedOut() {

        try {
            return typeof localStorage !== "undefined" &&
                localStorage.getItem(
                    AuthClient.SIGNED_OUT_KEY) !== null;
        } catch {
            return false;
        }

    }

    /**
     * A failure that says nothing about the session itself:
     * offline, a 5xx while the server restarts/deploys, a rate
     * limit, or a proxy's non-JSON answer. These must never log
     * the player out. Only a 401 from /auth/refresh - the server
     * refusing the refresh token - ends the session.
     */
    static isTransientAuthError(error) {

        if (!error) {
            return false;
        }

        if (error.isNetworkError || error.isTransient) {
            return true;
        }

        const status = Number(error.status);

        return status === 429 || status >= 500;

    }

    /**
     * Deletes a refresh token left by a pre-6N build.
     *
     * A browser that used this app before the migration still
     * has a refresh token sitting in localStorage right
     * now. Shipping the fix does not remove it - only this does.
     *
     * The value is dead server-side the moment the user logs in
     * again (rotation revokes it), but until then it is a live
     * credential in the most readable place on the page, so it
     * is cleared eagerly on load rather than at next login.
     *
     * @returns {boolean} whether anything was removed
     */
    static purgeLegacyStorage() {

        if (typeof localStorage === "undefined") {
            return false;
        }

        if (localStorage.getItem("refreshToken") === null) {
            return false;
        }

        localStorage.removeItem("refreshToken");

        console.warn(
            "[auth] removed a refresh token left in " +
            "localStorage by an older build."
        );

        return true;

    }

    /** The CSRF value to echo, from the cookie the server set. */
    static _csrfToken() {

        if (typeof document === "undefined" || !document.cookie) {
            return null;
        }

        for (const piece of document.cookie.split(";")) {

            const index = piece.indexOf("=");

            if (index < 1) {
                continue;
            }

            if (piece.slice(0, index).trim() !== "csrfToken") {
                continue;
            }

            const value = piece.slice(index + 1).trim();

            return value === "" ? null : decodeURIComponent(value);

        }

        return null;

    }

    static get userId() {
        return typeof localStorage !== "undefined"
            ? localStorage.getItem("userId")
            : null;
    }

    /**
     * The signed-in player's username, or null when it is not
     * known (signed out, or a session stored by a build from
     * before Step 184 that never kept it - the next login,
     * register or refresh fills it in). Display identity only:
     * callers must treat null as "unknown", never as a name.
     */
    static get username() {
        if (typeof localStorage === "undefined") {
            return null;
        }
        const name = localStorage.getItem("username");
        return typeof name === "string" && name.trim() !== ""
            ? name.trim()
            : null;
    }

    static _store(result) {

        // refreshToken is deliberately NOT required here. The
        // server no longer returns one - it sets a cookie - and
        // demanding it would reject every valid response.
        if (!result ||
            !result.accessToken ||
            !result.user ||
            !result.user.id) {

            throw new Error("Authentication response is incomplete.");

        }

        // A fresh sign-in/refresh ends any earlier deliberate
        // logout on this browser.
        try {
            localStorage.removeItem(AuthClient.SIGNED_OUT_KEY);
        } catch {
            // Storage refusing writes must not fail sign-in.
        }

        AuthClient._retryDelayMs = null;

        localStorage.setItem(
            "accessToken",
            result.accessToken
        );

        localStorage.setItem(
            "userId",
            result.user.id
        );

        // Step 184: keep the public username beside the id so
        // chat can recognise the player's own messages. A
        // response without one CLEARS any previous player's
        // name instead of leaving it to be mistaken for this
        // session's - unknown identity must stay unknown.
        if (typeof result.user.username === "string" &&
            result.user.username.trim() !== "") {
            localStorage.setItem(
                "username",
                result.user.username.trim()
            );
        } else {
            localStorage.removeItem("username");
        }

        AuthClient.startAutoRefresh();

        for (const listener of AuthClient._tokenListeners) {
            try {
                listener(result.accessToken, result);
            } catch (error) {
                console.error(
                    "[auth] token listener failed:",
                    error
                );
            }
        }

        return result;

    }

    /**
     * Adds a listener for a newly stored access token.
     * Returns an unsubscribe function.
     */
    static onTokenRefreshed(listener) {

        if (typeof listener !== "function") {
            return () => {};
        }

        AuthClient._tokenListeners.add(listener);

        return () => {
            AuthClient._tokenListeners.delete(listener);
        };

    }

    /**
     * Called when automatic refresh can no longer establish a
     * session. Network failures do NOT reach this callback.
     */
    static onSessionExpired(listener) {

        if (typeof listener !== "function") {
            return () => {};
        }

        AuthClient._expiredListeners.add(listener);

        return () => {
            AuthClient._expiredListeners.delete(listener);
        };

    }

    static _notifySessionExpired(error) {

        for (const listener of AuthClient._expiredListeners) {
            try {
                listener(error);
            } catch (listenerError) {
                console.error(
                    "[auth] expiry listener failed:",
                    listenerError
                );
            }
        }

    }

    static _decodeExpiry(token) {

        if (!token || typeof token !== "string") {
            return null;
        }

        try {

            const parts = token.split(".");

            if (parts.length !== 3) {
                return null;
            }

            const base64 =
                parts[1]
                    .replace(/-/g, "+")
                    .replace(/_/g, "/");

            const padded =
                base64 + "=".repeat((4 - base64.length % 4) % 4);

            const json = JSON.parse(
                atob(padded)
            );

            return Number.isFinite(json.exp)
                ? Number(json.exp) * 1000
                : null;

        } catch {

            return null;

        }

    }

    /**
     * Schedules the next refresh from the access token's exp claim.
     * The exp claim is only a scheduling hint - the server remains
     * the authority for token validity.
     */
    static startAutoRefresh() {

        AuthClient.stopAutoRefresh();

        const token = AuthClient.accessToken;

        // The refresh token is in an HttpOnly cookie and cannot
        // be inspected. hasSession reads the CSRF cookie the
        // server sets beside it, which is the readable proxy for
        // "a refresh session exists".
        if (!token || !AuthClient.hasSession ||
            AuthClient.signedOut) {
            return false;
        }

        const expiresAt = AuthClient._decodeExpiry(token);

        if (!expiresAt) {
            // Test tokens and malformed local sessions have no
            // trustworthy expiry to schedule from. A real JWT
            // produced by the server always has exp.
            return false;
        }

        const delay = Math.max(
            0,
            expiresAt -
            Date.now() -
            AuthClient.REFRESH_SKEW_MS
        );

        AuthClient._refreshTimer = setTimeout(
            () => {

                AuthClient._refreshTimer = null;

                AuthClient.refresh()
                    .catch((error) =>
                        AuthClient._onAutoRefreshFailure(error));

            },
            delay
        );

        // Never keep a Node test process alive just for a browser
        // refresh timer. Browsers do not expose unref().
        if (AuthClient._refreshTimer &&
            typeof AuthClient._refreshTimer.unref === "function") {

            AuthClient._refreshTimer.unref();

        }

        return true;

    }

    static _onAutoRefreshFailure(error) {

        // Offline / deploy 5xx / rate limit: temporary. Keep the
        // session and try again with backoff - a server restart
        // must never log a player out.
        if (AuthClient.isTransientAuthError(error)) {
            AuthClient._scheduleRetry();
            return;
        }

        // A rejected/expired/replayed refresh token (401) means
        // the server has ended this session: manual logout
        // elsewhere, password reset, or admin revocation.
        AuthClient.logout();
        AuthClient._notifySessionExpired(error);

    }

    static _scheduleRetry() {

        AuthClient.stopAutoRefresh();

        if (!AuthClient.hasSession || AuthClient.signedOut) {
            return;
        }

        // 5s, doubling to a 60s cap: a deploy or a longer outage
        // is retried patiently instead of hammered.
        const delay = AuthClient._retryDelayMs ||
            AuthClient.REFRESH_RETRY_MS;

        AuthClient._retryDelayMs = Math.min(delay * 2, 60000);

        AuthClient._refreshTimer = setTimeout(
            () => {

                AuthClient._refreshTimer = null;

                AuthClient.refresh()
                    .catch((error) =>
                        AuthClient._onAutoRefreshFailure(error));

            },
            delay
        );

        if (AuthClient._refreshTimer &&
            typeof AuthClient._refreshTimer.unref === "function") {

            AuthClient._refreshTimer.unref();

        }

    }

    static stopAutoRefresh() {

        if (AuthClient._refreshTimer !== null) {

            clearTimeout(AuthClient._refreshTimer);
            AuthClient._refreshTimer = null;

        }

    }

    static async _post(path, body) {

        const controller =
            typeof AbortController !== "undefined"
                ? new AbortController()
                : null;

        const timer = controller
            ? setTimeout(
                () => controller.abort(),
                AuthClient.REQUEST_TIMEOUT_MS
            )
            : null;

        let response;

        try {

            const headers = {
                "Content-Type": "application/json"
            };

            // ---- CSRF DOUBLE SUBMIT ----
            //
            // Echoes the value from the readable CSRF cookie. A
            // cross-site page can cause the browser to SEND our
            // cookies but cannot READ them, so it cannot produce
            // this header - which is what makes the pair a proof
            // of same-origin.
            //
            // Absent on the very first login, when no cookie
            // exists yet. That is fine: login and register are
            // not CSRF-protected, precisely because there is
            // nothing to double-submit before a session exists.
            const csrf = AuthClient._csrfToken();

            if (csrf) {
                headers["X-CSRF-Token"] = csrf;
            }

            response = await fetch(
                `${API_BASE}${path}`,
                {
                    method: "POST",
                    headers,
                    body: JSON.stringify(body),

                    // The refresh cookie is HttpOnly, so this is
                    // the ONLY way it reaches the server. In
                    // development the page is :5173 and the API
                    // is :3000 - a different ORIGIN, so this is
                    // required there; in the same-origin
                    // production deployment it is harmless.
                    credentials: "include",

                    signal: controller
                        ? controller.signal
                        : undefined
                }
            );

        } catch (error) {

            const networkError = new Error(
                error && error.name === "AbortError"
                    ? `No response from ${API_BASE} within ` +
                      `${AuthClient.REQUEST_TIMEOUT_MS}ms.`
                    : `Could not reach ${API_BASE}.`
            );

            networkError.isNetworkError = true;
            networkError.cause = error;

            throw networkError;

        } finally {

            if (timer !== null) {
                clearTimeout(timer);
            }

        }

        let data;

        try {
            data = await response.json();
        } catch {

            // A proxy/deploy error page is not the auth server
            // refusing the session.
            const error = new Error(
                `Request returned invalid JSON (${response.status}).`
            );

            error.status = response.status;
            error.isTransient = true;

            throw error;

        }

        if (!response.ok || !data.success) {

            const error = new Error(
                data.message || `Request failed: ${response.status}`
            );

            error.status = response.status;
            error.code = data.code || null;

            // Only a plain 4xx refusal is a verdict on the
            // credentials/session. 429, 5xx and anything else is
            // the server being unavailable, not a logout.
            error.isTransient = !(
                response.status >= 400 &&
                response.status < 500 &&
                response.status !== 429
            );

            throw error;

        }

        return data;

    }

    static async login(identifier, password) {

        const result = await AuthClient._post(
            "/auth/login",
            { identifier, password }
        );

        AuthClient._store(result);

        console.log(
            "Logged in as",
            result.user.username,
            `(${result.user.id})`
        );

        return result;

    }

    /**
     * @param {object} [options]
     * @param {boolean} [options.ageConfirmed] - the create-account
     *   form's "I'm 18 or older" box. The server refuses the account
     *   unless this is exactly true.
     * @param {string} [options.referralCode] - invite code typed
     *   at signup (plan §7); falls back to the code captured
     *   from an invite link. Attribution only, never money.
     */
    static async register(username, email, password, options = {}) {

        const result = await AuthClient._post(
            "/auth/register",
            {
                username,
                email,
                password,
                ageConfirmed: Boolean(options && options.ageConfirmed === true),
                termsAccepted: Boolean(options && options.termsAccepted === true),
                referralCode: (options && options.referralCode) ||
                    storedRef() || undefined,
                deviceId: deviceId() || undefined
            }
        );

        AuthClient._store(result);

        console.log(
            "Registered",
            result.user.username,
            `(${result.user.id})`
        );

        return result;

    }

    static async refresh() {

        if (AuthClient._refreshPromise) {
            return AuthClient._refreshPromise;
        }

        // No token is read or sent. The browser attaches the
        // HttpOnly refresh cookie to this path by itself, and the
        // server rotates it in the response.
        if (!AuthClient.hasSession) {
            throw new Error("No session to refresh.");
        }

        const run = () => AuthClient._post("/auth/refresh", {})
            .then((result) => {

                AuthClient._store(result);

                return result;

            });

        // Cross-tab single-flight. Two tabs refreshing at once
        // would both present the same cookie; the second would
        // look like a replay. The Web Lock serialises them, and
        // because the cookie jar is shared, the waiting tab then
        // refreshes with the NEW cookie the first tab received.
        // (The server also has a short rotation grace window for
        // browsers without Web Locks and for lost responses.)
        const locks = typeof navigator !== "undefined"
            ? navigator.locks
            : null;

        const attempt = locks &&
            typeof locks.request === "function"
            ? locks.request("8ball-auth-refresh", run)
            : run();

        AuthClient._refreshPromise = attempt.finally(() => {

            AuthClient._refreshPromise = null;

        });

        return AuthClient._refreshPromise;

    }

    /**
     * Cold-start session restore: splash -> Home, no login
     * flash, and never a stuck splash.
     *
     * @param {object} [options]
     * @param {number} [options.timeoutMs] - how long to wait for
     *   a refresh before reporting "unavailable" (the refresh
     *   itself continues in the background).
     * @returns {Promise<{status: string, via?: string,
     *   error?: Error}>} "restored" (enter Home), "signed-out"
     *   (show login; no session or the server ended it), or
     *   "unavailable" (show login for now but KEEP the session -
     *   offline/deploy; a later retry restores it).
     */
    static async restoreSession({ timeoutMs = 8000 } = {}) {

        if (AuthClient.signedOut) {
            return { status: "signed-out" };
        }

        const token = AuthClient.accessToken;
        const expiresAt = AuthClient._decodeExpiry(token);

        // Stored access token still good: enter immediately, no
        // network on the splash path. The socket handshake is
        // the server's verdict, and auto-refresh is re-armed.
        if (token && expiresAt &&
            expiresAt > Date.now() + AuthClient.REFRESH_SKEW_MS) {

            AuthClient.startAutoRefresh();

            return { status: "restored", via: "stored" };

        }

        if (!AuthClient.hasSession) {

            // A token with no readable expiry (never a real
            // server JWT) still gets its handshake verdict.
            return token
                ? { status: "restored", via: "stored" }
                : { status: "signed-out" };

        }

        // Access token aged out (or localStorage was cleared)
        // but the persistent refresh cookie is here: rotate it.
        let timer = null;

        try {

            const result = await Promise.race([
                AuthClient.refresh(),
                new Promise((_, reject) => {

                    timer = setTimeout(() => {

                        const error = new Error(
                            "Session restore timed out.");

                        error.isTransient = true;

                        reject(error);

                    }, timeoutMs);

                    if (timer &&
                        typeof timer.unref === "function") {
                        timer.unref();
                    }

                })
            ]);

            return {
                status: "restored",
                via: "refresh",
                user: result && result.user
            };

        } catch (error) {

            if (AuthClient.isTransientAuthError(error)) {

                // Keep the session; retry in the background.
                AuthClient._scheduleRetry();

                return { status: "unavailable", error };

            }

            // The server refused the refresh token: this session
            // was ended (logout elsewhere, password reset, admin
            // revocation, or a year of inactivity).
            AuthClient.logout();

            return { status: "signed-out", error };

        } finally {

            if (timer !== null) {
                clearTimeout(timer);
            }

        }

    }

    /** Clears local session keys and marks this browser out. */
    static _clearLocalSession() {

        AuthClient.stopAutoRefresh();

        if (typeof localStorage !== "undefined") {
            localStorage.removeItem("accessToken");
            localStorage.removeItem("userId");
            localStorage.removeItem("username");

            // Nothing writes this any more. Removed anyway so a
            // browser carrying a token from a pre-6N build does
            // not keep it forever - see purgeLegacyStorage().
            localStorage.removeItem("refreshToken");

            // Deliberate goodbye marker: blocks cold-start
            // restore until the next sign-in, even if the
            // session cookie could not be revoked server-side.
            try {
                localStorage.setItem(
                    AuthClient.SIGNED_OUT_KEY, "1");
            } catch {
                // Nothing more can be done locally.
            }
        }

    }

    /**
     * Manual logout: the ONLY ordinary way a session ends.
     *
     * Revokes the refresh token server-side (POST /auth/logout,
     * which also clears the cookies) and clears the local
     * session. The signed-out marker is set FIRST, so even if
     * the request is lost (offline, tab closed) the next cold
     * start shows login instead of resurrecting the player.
     * Safe to call after logout() has already cleared local
     * keys - the cookie is what the server needs, not storage.
     *
     * @returns {Promise<boolean>} whether the server confirmed.
     */
    static async manualLogout() {

        AuthClient._clearLocalSession();

        if (!AuthClient._csrfToken()) {
            return true;
        }

        try {

            await AuthClient._post("/auth/logout", {});

            return true;

        } catch {

            // Marker already protects this browser; the server
            // row dies at its (long) expiry or the next
            // password reset / logout-all.
            return false;

        } finally {

            AuthClient._clearLocalSession();

        }

    }

    /**
     * Clears the local session and marks this browser signed
     * out. Used for expiry (the server already ended the
     * session) and as the first half of manual logout - see
     * manualLogout() for the server-side revocation.
     */
    static logout() {

        AuthClient._clearLocalSession();

        console.log("Cleared local session.");

    }

}

export { AuthClient };
