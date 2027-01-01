// ============================================================
// LEGAL / TRUST CONFIGURATION (Step 409, launch lane 5)
// ============================================================
//
// One place for the launch decisions only Sir/legal can make.
// Nothing here invents a legal entity, jurisdiction, licence,
// support address or approved country: unset values stay null
// and are reported as blockers by describeLegalPosture().
//
// ---- WHAT THIS DOES AND DOES NOT DO ----
// This module is CONFIG + PURE DECISIONS only. It does not turn
// money on (deposits/payouts stay governed by
// server/config/deposits.js + payments.js, both OFF), it does
// not verify anyone's age or location, and it is not yet wired
// into deposit/match-entry enforcement. Wiring it there needs
// a trusted country signal (not a client-sent header) and a
// Sir/legal decision on the lists below - see
// evaluateGeoEligibility(): with no allowlist configured it
// answers NOT_CONFIGURED, never "allowed".
//
// Age gate: the existing product behaviour is a self-declared
// 18+ checkbox at registration (users.age_confirmed_at,
// migration 044; AuthService refuses without it). That stays
// the default mode here. It proves nothing about age - the
// stronger modes are named so the launch decision is explicit,
// not so this file can pretend they exist.

/** Age-gate modes, weakest to strongest. Only the first exists. */
export const AGE_GATE_MODES = Object.freeze([
    "self_declaration", // ticked 18+ box (live today)
    "date_of_birth",    // DOB collected + checked (not built)
    "document_kyc"      // ID/KYC provider check (not built)
]);

export const DEFAULT_MIN_AGE = 18;
export const TERMS_VERSION = "beta-2027-01-01";
export const KYC_STATUSES = Object.freeze(["not_started","pending","verified","rejected","expired"]);
/** Real-money gate: verified KYC only, fail closed. */
export function evaluateKycEligibility(status){return status==="verified"?{eligible:true,reason:"KYC_VERIFIED"}:{eligible:false,reason:"KYC_NOT_VERIFIED"};}

/** Self-exclusion request durations offered, in days. */
export const SELF_EXCLUSION_DAYS = Object.freeze(
    [1, 7, 30, 90, 180, 365]);

const clean = (v) =>
    typeof v === "string" && v.trim() ? v.trim() : null;

/** "bd, US ,xx" -> ["BD","US"]; junk entries dropped. */
export function parseCountryList(value) {
    if (typeof value !== "string") return Object.freeze([]);
    const out = [];
    for (const part of value.split(",")) {
        const code = part.trim().toUpperCase();
        if (/^[A-Z]{2}$/.test(code) && !out.includes(code)) {
            out.push(code);
        }
    }
    return Object.freeze(out);
}

/**
 * The legal posture from env. Every field Sir/legal must fill
 * is null/empty until they do; `blockers` names each gap in
 * the same words the in-app draft uses.
 *
 * Env: LEGAL_ENTITY_NAME, LEGAL_JURISDICTION,
 * LEGAL_GOVERNING_LAW, LEGAL_LICENCE_REFERENCE,
 * LEGAL_EFFECTIVE_DATE, SUPPORT_EMAIL, PRIVACY_EMAIL,
 * LEGAL_MIN_AGE, AGE_GATE_MODE, GEO_ALLOWED_COUNTRIES,
 * GEO_BLOCKED_COUNTRIES.
 */
export function describeLegalPosture(env = process.env) {
    const minAgeRaw = Number(env.LEGAL_MIN_AGE);
    const minAge = Number.isInteger(minAgeRaw) &&
        minAgeRaw >= DEFAULT_MIN_AGE && minAgeRaw <= 99
        ? minAgeRaw : DEFAULT_MIN_AGE;
    const modeRaw = clean(env.AGE_GATE_MODE);
    const ageGateMode = AGE_GATE_MODES.includes(modeRaw)
        ? modeRaw : "self_declaration";
    const posture = {
        entityName: clean(env.LEGAL_ENTITY_NAME),
        jurisdiction: clean(env.LEGAL_JURISDICTION),
        governingLaw: clean(env.LEGAL_GOVERNING_LAW),
        licenceReference: clean(env.LEGAL_LICENCE_REFERENCE),
        effectiveDate: clean(env.LEGAL_EFFECTIVE_DATE),
        supportEmail: clean(env.SUPPORT_EMAIL),
        privacyEmail: clean(env.PRIVACY_EMAIL),
        minAge,
        ageGateMode,
        // A stronger mode named in env is a decision record,
        // not an implementation: only self_declaration is built.
        ageGateImplemented: ageGateMode === "self_declaration",
        allowedCountries:
            parseCountryList(env.GEO_ALLOWED_COUNTRIES),
        blockedCountries:
            parseCountryList(env.GEO_BLOCKED_COUNTRIES)
    };
    const blockers = [];
    if (!posture.entityName) blockers.push("legal entity name");
    if (!posture.jurisdiction) blockers.push("jurisdiction");
    if (!posture.governingLaw) blockers.push("governing law");
    if (!posture.effectiveDate) blockers.push("effective date");
    if (!posture.supportEmail) blockers.push("support email");
    if (!posture.privacyEmail) blockers.push("privacy email");
    if (!posture.allowedCountries.length) {
        blockers.push("geo allowed-country list");
    }
    if (!posture.ageGateImplemented) {
        blockers.push(
            `age gate mode "${ageGateMode}" is not built`);
    }
    return Object.freeze({
        ...posture,
        launchReady: blockers.length === 0,
        blockers: Object.freeze(blockers)
    });
}

/**
 * Pure geo decision for a TRUSTED country code (server-side
 * signal only - never trust a client-sent country). Fail
 * closed: no allowlist configured, or no country known, is
 * never "allowed" for real-money play.
 *
 * @returns {{eligible: boolean, reason: string}}
 */
export function evaluateGeoEligibility(countryCode, posture) {
    const p = posture || describeLegalPosture({});
    const code = typeof countryCode === "string"
        ? countryCode.trim().toUpperCase() : "";
    if (!p.allowedCountries.length) {
        return { eligible: false, reason: "GEO_NOT_CONFIGURED" };
    }
    if (!/^[A-Z]{2}$/.test(code)) {
        return { eligible: false, reason: "GEO_UNKNOWN" };
    }
    if (p.blockedCountries.includes(code)) {
        return { eligible: false, reason: "GEO_BLOCKED" };
    }
    if (!p.allowedCountries.includes(code)) {
        return { eligible: false, reason: "GEO_NOT_ALLOWED" };
    }
    return { eligible: true, reason: "GEO_ALLOWED" };
}

/** True only for a duration the self-exclusion request offers. */
export function isSelfExclusionDays(value) {
    return SELF_EXCLUSION_DAYS.includes(value);
}
