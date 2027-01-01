// ============================================================
// PUBLIC UID (Step452H, Sir 2026-12-28)
// ============================================================
//
// The player-facing UID is 8 hexadecimal digits, ALL CAPITAL,
// DISPLAYED grouped 4-hyphen-4 (e.g. "A3F9-0C1B", Sir
// 2027-01-01) so it is easy to memorize/read out. Storage
// stays canonical 8 chars, no hyphen. Every input/search/
// lookup accepts BOTH forms (and spaces, any case): input
// is normalized by stripping hyphen/spaces before matching.
//
// ---- STORAGE / MAPPING ----
// users.id stays the internal UUID primary key; nothing that
// keys off it (wallet, matches, friendships, tokens) changes.
// The public UID lives in users.public_uid (migration 084):
// unique, NOT NULL, ^[0-9A-F]{8}$. Backfill seeds each row
// from the first 8 hex digits of its UUID (so the new UID is
// recognisably the head of the old one) and probes a
// deterministic hash only when that seed is already taken.
// A BEFORE INSERT trigger assigns one to every new account,
// whichever signup path created it.
//
// ---- OLD UID LOOKUP ----
// The old UID was the full UUID. Friend search still accepts
// it verbatim, and also as 32 hex digits with no hyphens.
// Display code that only has an old payload (no publicUid
// field yet) derives the seed form - first 8 hex, capital -
// which matches the stored UID except for the rare probed
// collision rows; the server value always wins when present.

/** The one true STORED shape of a public UID (canonical). */
export const PUBLIC_UID_PATTERN = /^[0-9A-F]{8}$/;

/** The one true DISPLAY shape: XXXX-XXXX. */
export const PUBLIC_UID_DISPLAY_PATTERN =
    /^[0-9A-F]{4}-[0-9A-F]{4}$/;

/** Canonical 8-char UID -> "XXXX-XXXX" display form. */
export function formatPublicUid(value) {
    const uid = normalizePublicUid(value);
    return uid ? `${uid.slice(0, 4)}-${uid.slice(4)}` : null;
}

const HEX8 = /^[0-9a-f]{8}$/i;
const HEX32 = /^[0-9a-f]{32}$/i;
const UUID =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Step460D: a UID copied from chat/profile/share text
// arrives as "UID A3F90C1B" / "UID: A3F90C1B", sometimes
// with invisible zero-width characters or fullwidth hex
// from another keyboard - all rejected before, so the
// exact text the app itself shows ("UID ....") could not
// be pasted back into add-by-UID. Clean those paste
// artefacts only; the hex identity checks stay strict.
function cleanUidText(value) {
    return value.normalize("NFKC")
        .replace(/[\u00AD\u200B-\u200F\u2060\uFEFF]/g, "")
        .trim()
        .replace(/^uid[\s:#-]+(?=[0-9a-f])/i, "");
}

/**
 * Any UID-ish value -> the canonical 8-digit capital hex
 * form (no hyphen; storage/matching), or null when it
 * carries no hex identity at all.
 * Accepts: stored public UID (any case), old full UUID,
 * old 32-hex form. Spaces/hyphen grouping typed by a player
 * ("a3f9 0c1b") is tolerated for the 8-digit form.
 */
export function normalizePublicUid(value) {

    if (typeof value !== "string") return null;

    const v = cleanUidText(value);
    if (!v) return null;

    if (UUID.test(v) || HEX32.test(v)) {
        return v.replace(/-/g, "").slice(0, 8).toUpperCase();
    }

    const compact = v.replace(/[\s-]/g, "");
    if (HEX8.test(compact)) return compact.toUpperCase();
    // Step459D: a legacy UID read out in groups
    // ("a3f9 0c1b 1234 ...") is the same identity as the
    // 32-hex form - grouping was tolerated for 8 digits
    // but rejected for the full legacy form.
    if (HEX32.test(compact)) {
        return compact.slice(0, 8).toUpperCase();
    }

    return null;

}

/**
 * Step453C: while a player types/pastes a UID into a
 * name-or-UID search box, show hex in ALL CAPITAL as they
 * go (the UID's one true form) without touching a username
 * being typed. Only a value that is entirely hex digits
 * (plus space/hyphen grouping) is uppercased; the caller
 * restores the caret, so the input node never refreshes.
 */
export function uppercaseUidTyping(value) {
    if (typeof value !== "string" || !value) return value;
    // Step460D: pasted "UID a3f90c1b" uppercases too.
    return /^[0-9a-f\s-]+$/i.test(value) ||
            /^uid[\s:#-]+[0-9a-f\s-]*$/i.test(value)
        ? value.toUpperCase() : value;
}

/**
 * First candidate that yields a UID, in DISPLAY form
 * "XXXX-XXXX" (Sir 2027-01-01), else null. Every surface
 * that shows a UID goes through here; every input path
 * normalizes the hyphen away again (normalizePublicUid /
 * classifyUidQuery), so copy-paste of the shown form works.
 */
export function displayUid(...candidates) {

    for (const c of candidates) {
        const uid = formatPublicUid(c);
        if (uid) return uid;
    }
    return null;

}

/**
 * Classify a friend-search query's UID side:
 *   { kind: "public", uid }        8 hex digits, any case
 *   { kind: "legacy", uuid }       old full UUID, or the
 *                                  32-hex no-hyphen form
 *   null                           not a UID query
 * A bare 8-hex string is ALSO a legal username, so search
 * matches both and ranks the exact UID hit first.
 */
export function classifyUidQuery(query) {

    if (typeof query !== "string") return null;

    const q = cleanUidText(query);
    if (!q) return null;

    if (UUID.test(q)) {
        return { kind: "legacy", uuid: q.toLowerCase() };
    }

    if (HEX32.test(q)) {
        const h = q.toLowerCase();
        return {
            kind: "legacy",
            uuid: `${h.slice(0, 8)}-${h.slice(8, 12)}-` +
                `${h.slice(12, 16)}-${h.slice(16, 20)}-` +
                h.slice(20)
        };
    }

    const compact = q.replace(/[\s-]/g, "");
    if (HEX8.test(compact)) {
        return { kind: "public", uid: compact.toUpperCase() };
    }
    // Step459D: grouped legacy form, as in normalize.
    if (HEX32.test(compact)) {
        const h = compact.toLowerCase();
        return {
            kind: "legacy",
            uuid: `${h.slice(0, 8)}-${h.slice(8, 12)}-` +
                `${h.slice(12, 16)}-${h.slice(16, 20)}-` +
                h.slice(20)
        };
    }

    return null;

}
