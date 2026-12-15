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
//
// ---- PENDING PATCH (audit fix, 2026-12-15) ----
// A failed PATCH used to be silently lost: nothing retried
// it, and the next account-first read (boot, sign-in,
// Settings entry) fetched the stale account copy and
// reverted the player's local choice on screen. Now a
// failed patch is persisted as a dirty pending patch in
// localStorage, bound to the account that made it, and
// main3d retries it inside refreshAccountPreferences -
// which already runs on boot, on sign-in/token refresh and
// on Settings entry - BEFORE the account read, overlaying
// it on that read if the retry still fails, so the local
// choice can never be reverted by a stale account copy.
//
// Binding matters: a pending patch is only ever sent for
// the account that made it. Another account signing in on
// the same device neither inherits nor overwrites it (the
// store is keyed by user id). A change made signed-out has
// no account to bind to and is not persisted here - the
// device copy carries it, as before.
//
// A patch the server refuses as invalid (400/422) is NOT
// persisted: retrying it would fail forever. Network,
// timeout, auth-expiry and server failures are persisted,
// because those are exactly the ones a later retry fixes.

import { API_BASE } from "./apiConfig.js";
import AuthClient from "./AuthClient.js";
import { validatePreferencePatch }
    from "../../shared/preferences/preferences.js";

const REQUEST_TIMEOUT_MS = 15000;

/** localStorage key for dirty pending patches, by user id. */
export const PENDING_PREFERENCES_STORAGE_KEY =
    "arena.preferences.pending";

function storage() {
    try {
        return typeof localStorage !== "undefined"
            ? localStorage : null;
    } catch {
        return null;
    }
}

/** Every persisted pending patch: { [userId]: patch }. */
function readPendingMap() {

    const store = storage();
    if (!store) {
        return {};
    }

    try {

        const raw = store.getItem(
            PENDING_PREFERENCES_STORAGE_KEY);
        const parsed = raw ? JSON.parse(raw) : null;

        if (!parsed || typeof parsed !== "object" ||
            Array.isArray(parsed)) {
            return {};
        }

        const map = {};
        for (const [userId, patch] of Object.entries(parsed)) {
            const validated = validatePreferencePatch(patch);
            if (userId && validated.ok) {
                map[userId] = validated.patch;
            }
        }
        return map;

    } catch {
        return {};
    }

}

function writePendingMap(map) {

    const store = storage();
    if (!store) {
        return;
    }

    try {
        if (Object.keys(map).length === 0) {
            store.removeItem(PENDING_PREFERENCES_STORAGE_KEY);
        } else {
            store.setItem(
                PENDING_PREFERENCES_STORAGE_KEY,
                JSON.stringify(map));
        }
    } catch {
        // Private window: the dirty flag is lost with the
        // visit, exactly as the device copy would be.
    }

}

/** The current account's pending patch, or null. */
function pendingPatchFor(userId) {
    if (!userId) {
        return null;
    }
    return readPendingMap()[userId] || null;
}

function persistPending(userId, patch) {
    if (!userId) {
        return;
    }
    const map = readPendingMap();
    map[userId] = patch;
    writePendingMap(map);
}

/**
 * Clears the pending patch only if everything still stored
 * was covered by what was sent - a newer change persisted
 * while the request was in flight (a field the sent patch
 * does not carry, or a different value) must not be cleared
 * by the older success. A merged patch covers the pending
 * patch it merged over, so its success clears the flag.
 */
function clearPendingIfCovered(userId, sentPatch) {

    const map = readPendingMap();
    const current = map[userId];

    if (current && Object.entries(current).every(
        ([key, value]) => sentPatch[key] === value)) {
        delete map[userId];
        writePendingMap(map);
    }

}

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

/** True when a failure is worth retrying later. */
function retryable(result) {
    return !(result &&
        (result.status === 400 || result.status === 422));
}

export default class PreferencesClient {

    static get() {
        return request("GET");
    }

    /** The signed-in account's dirty pending patch, or null. */
    static pendingPatch() {
        return pendingPatchFor(AuthClient.userId);
    }

    static hasPendingPatch() {
        return PreferencesClient.pendingPatch() !== null;
    }

    /**
     * @param {object} patch - validated server-side, strictly.
     *   Sent merged over any pending patch for this account,
     *   so an earlier failed change rides along and one
     *   success clears the dirty flag. On a retryable failure
     *   the merged patch is persisted for retryPending().
     */
    static async patch(patch) {

        const validated = validatePreferencePatch(patch);
        if (!validated.ok) {
            return { ok: false, reason: "INVALID_PATCH" };
        }

        const userId = AuthClient.userId;
        const merged = {
            ...(pendingPatchFor(userId) || {}),
            ...validated.patch
        };

        const result = await request("PATCH", merged);

        if (result.ok) {
            clearPendingIfCovered(userId, merged);
        } else if (retryable(result)) {
            persistPending(userId, merged);
        }

        return result;

    }

    /**
     * Retries the signed-in account's pending patch, if any.
     * Resolves {ok: true, skipped: true} when there is
     * nothing to retry, the PATCH result when there was.
     * Called by main3d on boot, sign-in and Settings entry,
     * before the account read.
     */
    static async retryPending() {

        const userId = AuthClient.userId;
        const pending = pendingPatchFor(userId);

        if (!pending) {
            return { ok: true, skipped: true };
        }

        const result = await request("PATCH", pending);

        if (result.ok) {
            clearPendingIfCovered(userId, pending);
        }

        return { ...result, pending: true };

    }

}
