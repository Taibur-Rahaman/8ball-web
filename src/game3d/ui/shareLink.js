// ============================================================
// REPLAY SHARE LINK - the recipient's way in (2026-12-15)
// ============================================================
//
// A minted share token used to be handed out as the raw API
// path (/api/replays/share/<token>): the recipient opened
// JSON (or a 401), and Ws5Client.getSharedReplay had zero
// callers, so nobody could actually watch a shared replay in
// the UI. The link a player sends is now a page link:
//
//   <origin>/#replay-share=<token>
//
// The fragment shape follows the password-reset link
// (#reset=<token>): the token never reaches a server log,
// main3d reads it once at boot, wipes it from the address
// bar, and opens ReplaysView in recipient mode. This module
// is deliberately tiny and dependency-free so main3d can
// import the parser statically without pulling the lazy
// ReplaysView chunk into the boot bundle.
//
// parseShareToken also accepts what a recipient might paste
// by hand: the bare token, the page link, a ?replay-share=
// link, and the old API-path link already sent to people.

/** 32 random bytes, base64url: exactly 43 characters. */
const TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;

/**
 * The share token in a boot fragment, or null. Pure.
 * "#replay-share=<43 chars>" and nothing else - a fragment
 * with extra text is not a link this page minted.
 */
export function readShareTokenFromHash(hash) {
    const m = /^#replay-share=([A-Za-z0-9_-]{43})$/
        .exec(String(hash || ""));
    return m ? m[1] : null;
}

/**
 * The token in anything a recipient pastes: a bare token,
 * the page link (fragment or query form), or the legacy
 * /api/replays/share/<token> link. Null when none of those
 * shapes carries a well-formed token. Pure; never throws.
 */
export function parseShareToken(input) {
    if (typeof input !== "string") {
        return null;
    }
    const text = input.trim();
    if (TOKEN_PATTERN.test(text)) {
        return text;
    }
    const patterns = [
        /[#?&]replay-share=([A-Za-z0-9_-]{43})(?:[&#]|$)/,
        /\/api\/replays\/share\/([A-Za-z0-9_-]{43})(?:[?#]|$)/
    ];
    for (const pattern of patterns) {
        const m = pattern.exec(text);
        if (m) {
            return m[1];
        }
    }
    return null;
}

/** The link a player sends: the page, token in the fragment. */
export function shareLinkFor(token, origin = "") {
    return `${origin}/#replay-share=${token}`;
}
