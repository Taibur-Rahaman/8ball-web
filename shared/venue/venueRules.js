// ============================================================
// VENUE STRICTNESS - higher entry fee, stricter rules
// (client changes 2026-12-14, §5; Wave 3, config-disabled)
// ============================================================
//
// Sir's words: "cueball remove after direction" + "select
// pocket before he take shot". Interpretation (i) is ASSUMED
// here - the aim direction/guide line fades at higher venues
// and the pocket must be selected before the shot - and the
// client has NOT confirmed it yet. That is exactly why this
// ships inert:
//
// ---- DISABLED BY DEFAULT, IDENTICAL TO TODAY ----
//
// The thresholds live in platform_config (the 056 pattern,
// key `venue_strictness`) and the default is null. With a
// null / missing / malformed config, venueRules() returns
// the full guide, no pocket precondition and no label for
// EVERY entry fee - byte-for-byte today's behaviour. No
// illustrative thresholds are baked in: the plan's example
// numbers (full <=8, short <=64, cue-only <=512 USDT) were
// explicitly illustrative, and inventing cutoffs the client
// has not set would silently change money matches. Sir /
// the client set the numbers by one audited config write;
// until then nothing here can bite.
//
// ---- ONE PROFILE PER MATCH, FROM THE FEE ALONE ----
//
// The profile is a pure function of the entry fee, so both
// seats in a match always play the same rules (never
// per-player), and a challenge / tournament derives its
// strictness from its entry fee exactly as a venue does - a
// 512-USDT challenge is as strict as the 512 venue. The
// guide is client-rendered assistance; removing it is
// honest difficulty and the server never trusted it.
//
// Practice is always the full guide (the learning space),
// whatever the config says.
//
// ---- WHAT STRICTNESS DOES NOT CHANGE ----
//
// Break and open-table shots stay exempt from the pocket
// call (the existing exemption; a break call is unusual and
// the plan recommends it stays). Wrong-pocket is already a
// foul. The shot clock is untouched. Strictness only moves
// enforcement timing: at a strict venue SHOOT stays disabled
// until a pocket is selected, visibly ("Select pocket
// first"), instead of the shot being refused after the fact.

/** Guide ladder, most assistance first. */
export const GUIDE_LEVELS = Object.freeze(
    ["full", "short", "cue-only", "none"]);

/**
 * The shipped default: strictness OFF. A stored config of
 * null means the same. Activation is one audited
 * platform_config write once Sir / the client confirm the
 * interpretation and the numbers.
 */
export const DEFAULT_VENUE_STRICTNESS = null;

/** The visible reason SHOOT is held at a strict venue. */
export const SELECT_POCKET_FIRST = "Select pocket first";

const CONFIG_FIELDS = Object.freeze([
    "shortGuideMinUnits",
    "cueOnlyGuideMinUnits",
    "noGuideMinUnits",
    "pocketPreconditionMinUnits"
]);

function isPositiveUnits(value) {
    return Number.isSafeInteger(value) && value > 0;
}

/**
 * Validate a stored / admin-supplied strictness config.
 *
 * null is valid and means DISABLED. An object may set any
 * subset of:
 *   shortGuideMinUnits         fee >= this: short guide
 *   cueOnlyGuideMinUnits       fee >= this: cue line only
 *   noGuideMinUnits            fee >= this: no guide at all
 *   pocketPreconditionMinUnits fee >= this: SHOOT held
 *                              until a pocket is selected
 * Below every set guide threshold the guide is full, so a
 * partial config is safe: setting only noGuideMinUnits
 * leaves every cheaper venue exactly as today. Each
 * threshold is null (that rung never engages) or a positive
 * integer of smallest units (1 USDT = 1,000,000). Guide
 * thresholds must not invert: short <= cueOnly <= noGuide
 * wherever both are set, so a dearer venue never gets MORE
 * assistance than a cheaper one. Unknown keys are
 * refused - a typo'd key must not silently store a config
 * that does nothing while looking applied.
 *
 * @returns {{ok:true, value:object|null} |
 *           {ok:false, error:string, detail:string}}
 */
export function validateVenueStrictness(value) {

    const bad = (detail) => ({
        ok: false, error: "INVALID_VENUE_STRICTNESS", detail
    });

    if (value === null || value === undefined) {
        return { ok: true, value: null };
    }

    if (typeof value !== "object" || Array.isArray(value)) {
        return bad(
            "venueStrictness must be null (disabled) or an " +
            "object of thresholds.");
    }

    for (const key of Object.keys(value)) {
        if (!CONFIG_FIELDS.includes(key)) {
            return bad(`Unknown venueStrictness field: ${key}.`);
        }
    }

    const config = {};
    for (const field of CONFIG_FIELDS) {
        const raw = value[field] ?? null;
        if (raw !== null && !isPositiveUnits(raw)) {
            return bad(
                `${field} must be null or a positive integer ` +
                "of smallest units.");
        }
        config[field] = raw;
    }

    const ladder = ["shortGuideMinUnits",
        "cueOnlyGuideMinUnits", "noGuideMinUnits"]
        .map((field) => config[field])
        .filter((v) => v !== null);

    for (let i = 1; i < ladder.length; i += 1) {
        if (ladder[i] < ladder[i - 1]) {
            return bad(
                "Guide thresholds must not invert: " +
                "shortGuideMinUnits <= cueOnlyGuideMinUnits " +
                "<= noGuideMinUnits.");
        }
    }

    // An object with every threshold null is just disabled;
    // normalise it so "is strictness on?" has one answer.
    if (CONFIG_FIELDS.every((field) => config[field] === null)) {
        return { ok: true, value: null };
    }

    return { ok: true, value: Object.freeze(config) };

}

/**
 * The rule profile for a match at this entry fee.
 *
 * Pure and total: any fee, any config (including garbage a
 * hand-edited row might hold) yields a profile, and every
 * degenerate case - disabled config, practice, a zero /
 * non-integer fee - yields today's behaviour exactly:
 * full guide, no precondition, no label.
 *
 * @param {number} entryFeeUnits smallest units, integer
 * @param {object|null} [config] validated or raw config;
 *   re-validated here, malformed = disabled
 * @param {object} [options]
 * @param {boolean} [options.practice] practice: always full
 * @returns {{guideLevel:string, pocketPrecondition:boolean,
 *   strict:boolean, label:string|null}}
 */
export function venueRules(entryFeeUnits, config = null,
    options = {}) {

    const today = Object.freeze({
        guideLevel: "full",
        pocketPrecondition: false,
        strict: false,
        label: null
    });

    if (options?.practice === true) {
        return today;
    }

    if (!Number.isSafeInteger(entryFeeUnits) ||
        entryFeeUnits <= 0) {
        return today;
    }

    const validated = validateVenueStrictness(config);
    if (!validated.ok || validated.value === null) {
        return today;
    }

    const c = validated.value;

    // The strictest rung whose floor the fee reaches wins.
    // Below every set floor the guide stays full, and a
    // config that sets ONLY the pocket precondition never
    // strips the guide as a side effect.
    let guideLevel = "full";
    if (c.noGuideMinUnits !== null &&
        entryFeeUnits >= c.noGuideMinUnits) {
        guideLevel = "none";
    } else if (c.cueOnlyGuideMinUnits !== null &&
        entryFeeUnits >= c.cueOnlyGuideMinUnits) {
        guideLevel = "cue-only";
    } else if (c.shortGuideMinUnits !== null &&
        entryFeeUnits >= c.shortGuideMinUnits) {
        guideLevel = "short";
    }

    const pocketPrecondition =
        c.pocketPreconditionMinUnits !== null &&
        entryFeeUnits >= c.pocketPreconditionMinUnits;

    const strict = guideLevel !== "full" || pocketPrecondition;

    return Object.freeze({
        guideLevel,
        pocketPrecondition,
        strict,
        label: strict
            ? venueRuleLabel({ guideLevel, pocketPrecondition })
            : null
    });

}

/**
 * The pre-entry rule line for a venue card ("No aim guide ·
 * Call pocket every shot"), or null when nothing stricter
 * than today applies - a card shows no label at all while
 * strictness is disabled, so the lobby is unchanged.
 */
export function venueRuleLabel(profile) {

    if (!profile) {
        return null;
    }

    const parts = [];

    if (profile.guideLevel === "short") {
        parts.push("Short aim guide");
    } else if (profile.guideLevel === "cue-only") {
        parts.push("Cue line only");
    } else if (profile.guideLevel === "none") {
        parts.push("No aim guide");
    }

    if (profile.pocketPrecondition === true) {
        parts.push("Call pocket every shot");
    }

    return parts.length > 0 ? parts.join(" · ") : null;

}

/**
 * The strict-venue pocket precondition, as one pure gate.
 *
 * Returns ready:true whenever strictness is off, the venue
 * is not strict, a pocket is already selected, or the shot
 * is exempt (break / open table - the existing exemption
 * stays). Only a strict venue, a shot that owes a call, and
 * no selection hold SHOOT, with the visible reason.
 *
 * This is an ADDITIONAL term beside the existing
 * pocketReady gate in ShotInput, never a replacement: with
 * the config disabled it is always ready, so canShootInput
 * is unchanged.
 *
 * @param {object} state
 * @param {object} state.profile venueRules() result
 * @param {boolean} state.mustCallPocket this shot owes a call
 * @param {number|null} state.calledPocket selected pocket
 * @param {boolean} [state.isBreak] break shot (exempt)
 * @param {boolean} [state.openTable] open table (exempt)
 * @returns {{ready:boolean, reason:string|null}}
 */
export function pocketPreconditionGate({
    profile,
    mustCallPocket,
    calledPocket,
    isBreak = false,
    openTable = false
} = {}) {

    const ready = Object.freeze({ ready: true, reason: null });

    if (!profile || profile.pocketPrecondition !== true) {
        return ready;
    }

    if (isBreak === true || openTable === true) {
        return ready;
    }

    if (mustCallPocket !== true) {
        return ready;
    }

    if (Number.isInteger(calledPocket)) {
        return ready;
    }

    return Object.freeze({
        ready: false,
        reason: SELECT_POCKET_FIRST
    });

}

export default venueRules;
