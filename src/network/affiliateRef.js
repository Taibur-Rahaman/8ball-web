// ============================================================
// AFFILIATE REF CAPTURE (client changes 14 Dec §7, 2026-12-15)
// ============================================================
//
// An invite link lands on /?ref=CODE. The code must survive
// until account creation - including a Google OAuth redirect
// that leaves the page entirely - so capture writes it to
// BOTH localStorage (read by the register form / AuthClient)
// and a first-party cookie (sent to /auth/google/start, which
// re-sets it scoped to the callback path; see
// googleAuth.routes.js).
//
// Step460O: the LATEST invite link wins before signup. A
// stored code from an old link silently beating the link
// the player just opened attributed them to the wrong
// inviter; attribution is immutable only once the account
// exists (server-side). The register form shows the code
// and it stays editable. Cleared after a successful
// registration consumes it (clearStoredRef).
//
// The device id is a random per-browser uuid used ONLY as a
// hashed same-device cluster signal at signup. It identifies
// a browser profile, not a person, and the server stores its
// SHA-256, never the raw value.

export const REF_STORAGE_KEY = "affiliateRef";
export const REF_COOKIE = "aff_ref";
export const DEVICE_STORAGE_KEY = "affiliateDeviceId";
const REF_MAX_AGE_SECONDS = 30 * 24 * 60 * 60;

const CODE_PATTERN = /^[A-Z0-9]{6,12}$/;

export function normalizeRefCode(raw) {

    if (typeof raw !== "string") {
        return null;
    }

    const clean = raw.toUpperCase().replace(/[\s-]/g, "");

    return CODE_PATTERN.test(clean) ? clean : null;

}

function storage() {

    try {
        return typeof localStorage !== "undefined"
            ? localStorage : null;
    } catch {
        return null;
    }

}

export function storedRef() {

    const store = storage();

    return store
        ? normalizeRefCode(store.getItem(REF_STORAGE_KEY))
        : null;

}

/**
 * Capture ?ref=CODE from a URL search string. A code in
 * the link overwrites any stored one (latest link wins);
 * no code in the link returns the stored one. Safe to
 * call on every boot / login view open.
 */
export function captureRefFromSearch(search) {

    let code = null;

    try {
        code = normalizeRefCode(
            new URLSearchParams(search || "").get("ref"));
    } catch {
        code = null;
    }

    if (!code) {
        return storedRef();
    }

    const store = storage();

    if (store) {
        try {
            store.setItem(REF_STORAGE_KEY, code);
        } catch {
            // Private mode: the cookie below may still work.
        }
    }

    if (typeof document !== "undefined") {
        document.cookie =
            `${REF_COOKIE}=${encodeURIComponent(code)}; ` +
            `Path=/; Max-Age=${REF_MAX_AGE_SECONDS}; SameSite=Lax`;
    }

    return code;

}

export function captureRefFromLocation() {

    if (typeof window === "undefined" || !window.location) {
        return storedRef();
    }

    return captureRefFromSearch(window.location.search);

}

export function clearStoredRef() {

    const store = storage();

    if (store) {
        try {
            store.removeItem(REF_STORAGE_KEY);
        } catch {
            // Nothing to clear is fine.
        }
    }

    if (typeof document !== "undefined") {
        document.cookie =
            `${REF_COOKIE}=; Path=/; Max-Age=0; SameSite=Lax`;
    }

}

/** Stable random per-browser id for the cluster signal. */
export function deviceId() {

    const store = storage();

    if (!store) {
        return null;
    }

    try {

        let id = store.getItem(DEVICE_STORAGE_KEY);

        if (!id) {
            id = typeof crypto !== "undefined" &&
                typeof crypto.randomUUID === "function"
                ? crypto.randomUUID()
                : `dev-${Date.now()}-` +
                    Math.random().toString(36).slice(2, 12);
            store.setItem(DEVICE_STORAGE_KEY, id);
        }

        return id;

    } catch {
        return null;
    }

}
