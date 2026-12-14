// ============================================================
// PARTNER BADGE - the public mark on influencer accounts
// (client changes 14 Dec §8, 2026-12-15)
// ============================================================
//
// The badge is itself partial disclosure (plan §8): a
// marked account is visibly a partner wherever its name is
// shown - profile, leaderboard row (defensive: partner
// accounts are excluded from the public board), spectate
// seat, winning card. The label wording is Sir/client's to
// confirm; "Partner" is the flagged default and the server
// config (influencer_settings.badge_label) can override it
// without a deploy - payloads carry the resolved label, so
// clients render what the server sent and only fall back
// to this constant for older payloads.

export const ACCOUNT_TYPE_PLAYER = "player";
export const ACCOUNT_TYPE_INFLUENCER = "influencer";

/** Flagged default label; Sir/client to confirm wording. */
export const PARTNER_BADGE_LABEL = "Partner";

/**
 * Is this payload/row a partner account? Accepts the
 * server payload shape ({ accountType, partnerBadge }),
 * a raw row ({ account_type }), or a bare type string.
 */
export function isPartnerAccount(subject) {

    if (typeof subject === "string") {
        return subject === ACCOUNT_TYPE_INFLUENCER;
    }

    if (!subject || typeof subject !== "object") {
        return false;
    }

    return subject.accountType === ACCOUNT_TYPE_INFLUENCER ||
        subject.account_type === ACCOUNT_TYPE_INFLUENCER ||
        Boolean(subject.partnerBadge);

}

/**
 * The badge label to render for a subject, or null when
 * the account is not a partner (render nothing - ordinary
 * players carry no mark and no empty chip).
 */
export function partnerBadgeLabel(subject) {

    if (!isPartnerAccount(subject)) {
        return null;
    }

    const label = subject && typeof subject === "object"
        ? subject.partnerBadge
        : null;

    return typeof label === "string" && label.trim()
        ? label.trim()
        : PARTNER_BADGE_LABEL;

}
