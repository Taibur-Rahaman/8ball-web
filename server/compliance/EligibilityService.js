// ============================================================
// THE ELIGIBILITY BOUNDARY - CP222
// ============================================================
//
// ONE authoritative evaluator, and one guard that every
// real-money action calls. Not four informal checks in four
// routes: a boundary that exists in several places is one that
// will eventually disagree with itself, and the place it
// disagrees is the place money moves.
//
// ---- IT FAILS CLOSED, AT FOUR SEPARATE HEIGHTS ----
//
//   1. no approved policy      -> UNAVAILABLE   (today, always)
//   2. no freshness policy     -> UNAVAILABLE
//   3. any required check not PASS -> INELIGIBLE
//   4. no compliance record at all -> INELIGIBLE
//
// The first alone is enough to refuse every account in this
// repository, including one whose eight checks all say PASS. That
// is deliberate: verification is not permission.
//
// ---- IT CONTACTS NOBODY ----
//
// No KYC, AML, sanctions or geolocation vendor is selected, and
// this file makes no network call of any kind. It reads a record
// and applies a policy.

import {
    CHECK_STATE,
    ALL_CHECKS,
    ELIGIBILITY,
    ELIGIBILITY_REASON,
    MONEY_ACTION,
    COMPLIANCE_POLICY_CONFIGURED,
    REQUIRED_CHECKS,
    DECISION_MAX_AGE_MS,
    readCheck
} from "./ComplianceModel.js";


/** Own, enumerable properties only. */
const own = (source, key) =>
    Object.prototype.hasOwnProperty.call(Object(source), key)
        ? source[key]
        : undefined;


/**
 * Which client-safe refusal a failing check maps to.
 *
 * Re-derived here rather than exported from the model so the
 * mapping has one reader; see the REASON_FOR note there for why
 * four checks collapse into one code.
 */
const SAFE_REASON = new Map([
    ["IDENTITY", ELIGIBILITY_REASON.VERIFICATION_REQUIRED],
    ["AGE", ELIGIBILITY_REASON.VERIFICATION_REQUIRED],
    ["AML", ELIGIBILITY_REASON.VERIFICATION_REQUIRED],
    ["SANCTIONS", ELIGIBILITY_REASON.VERIFICATION_REQUIRED],
    ["JURISDICTION", ELIGIBILITY_REASON.NOT_AVAILABLE_IN_REGION],
    ["GEO", ELIGIBILITY_REASON.NOT_AVAILABLE_IN_REGION],
    ["SELF_EXCLUSION", ELIGIBILITY_REASON.ACCOUNT_RESTRICTED],
    ["TERMS", ELIGIBILITY_REASON.TERMS_ACCEPTANCE_REQUIRED]
]);


/**
 * Evaluates real-money eligibility.
 *
 * ---- THE RECORD IS SERVER-SIDE DATA ----
 *
 * `record` is what the platform KNOWS about an account, read from
 * its own storage by its caller. It is never a request body. A
 * client cannot construct one: the guard below takes a user id
 * from the authenticated session and loads the record itself, and
 * there is no route anywhere that accepts compliance state as
 * input.
 *
 * ---- THE ANSWER IS SAFE TO RETURN ----
 *
 * `reasons` holds client-safe codes only. It never names which
 * screening failed, never carries a provider's response, never
 * says a person is reviewing the case, and never contains a date
 * of birth, a document, an address or an identifier.
 *
 * @param {object} record the stored compliance record, or null
 * @param {object} [policy] injectable; production passes nothing
 * @returns {{eligible: boolean, status: string,
 *            reasons: string[]}}
 */
export function evaluateRealMoneyEligibility(record, {
    configured = COMPLIANCE_POLICY_CONFIGURED,
    required = REQUIRED_CHECKS,
    maxAgeMs = DECISION_MAX_AGE_MS,
    now = Date.now()
} = {}) {

    const refuse = (status, reason) => ({
        eligible: false,
        status,
        reasons: Object.freeze([reason])
    });

    // ---- 1. IS THERE A POLICY AT ALL ----
    //
    // First, and on its own sufficient. Everything below this line
    // is unreachable in this repository today, which is the
    // intended posture and not dead code: it is the shape the
    // decision will have when a policy exists, written while
    // nobody is under pressure to ship it.
    if (configured !== true) {
        return refuse(
            ELIGIBILITY.UNAVAILABLE,
            ELIGIBILITY_REASON.POLICY_NOT_CONFIGURED);
    }

    // ---- 2. A POLICY WITH NO REQUIREMENTS IS MALFORMED ----
    //
    // An empty or non-array `required` would make the loop below
    // pass trivially - every account eligible, by omission. That
    // is the single most dangerous way this function could be
    // misconfigured, so it is refused rather than obeyed.
    if (!Array.isArray(required) || required.length === 0) {
        return refuse(
            ELIGIBILITY.UNAVAILABLE,
            ELIGIBILITY_REASON.POLICY_NOT_CONFIGURED);
    }

    // ---- 3. NO FRESHNESS POLICY MEANS NO CURRENT DECISION ----
    if (typeof maxAgeMs !== "number" || !(maxAgeMs > 0)) {
        return refuse(
            ELIGIBILITY.UNAVAILABLE,
            ELIGIBILITY_REASON.DECISION_UNAVAILABLE);
    }

    // ---- 4. NO RECORD IS NOT A CLEAN RECORD ----
    if (!record || typeof record !== "object") {
        return refuse(
            ELIGIBILITY.INELIGIBLE,
            ELIGIBILITY_REASON.VERIFICATION_REQUIRED);
    }

    // ---- 5. A STALE DECISION IS NOT A CURRENT ONE ----
    const checkedAt = own(record, "checkedAt");
    const checkedMs = typeof checkedAt === "string"
        ? Date.parse(checkedAt)
        : typeof checkedAt === "number" ? checkedAt : NaN;

    if (!Number.isFinite(checkedMs) ||
        now - checkedMs > maxAgeMs ||
        checkedMs > now) {

        return refuse(
            ELIGIBILITY.UNAVAILABLE,
            ELIGIBILITY_REASON.DECISION_UNAVAILABLE);

    }

    // ---- 6. EVERY REQUIRED CHECK MUST SAY PASS ----
    //
    // Not "must not say FAIL". PENDING, UNKNOWN and
    // REVIEW_REQUIRED all refuse, and REVIEW_REQUIRED refuses
    // with its own status so an operator queue can find it -
    // without the user being told a person is looking at them.
    const reasons = new Set();
    let review = false;

    for (const check of required) {

        const state = readCheck(record, check);

        if (state === CHECK_STATE.PASS) {
            continue;
        }

        if (state === CHECK_STATE.REVIEW_REQUIRED) {
            review = true;
        }

        reasons.add(
            SAFE_REASON.get(check) ||
            ELIGIBILITY_REASON.DECISION_UNAVAILABLE);

    }

    if (reasons.size > 0) {

        return {
            eligible: false,
            status: review
                ? ELIGIBILITY.REVIEW_REQUIRED
                : ELIGIBILITY.INELIGIBLE,
            reasons: Object.freeze([...reasons].sort())
        };

    }

    return {
        eligible: true,
        status: ELIGIBILITY.ELIGIBLE,
        reasons: Object.freeze([])
    };

}


/**
 * Loads an account's compliance record.
 *
 * ---- THERE IS NO STORE YET, AND THAT IS THE ANSWER ----
 *
 * No table, no vendor, no integration. This returns null, which
 * the evaluator treats as "no record" - and even that is
 * unreachable, because the policy gate refuses first.
 *
 * It exists as a named seam so that the day a store is built, the
 * evaluator and every money boundary already call it and nothing
 * about the authorization path has to be rewritten under
 * deadline.
 *
 * It reads NOTHING from the request. The user id comes from the
 * authenticated session, and users.country is deliberately not
 * consulted: it is client-supplied profile text, not evidence of
 * jurisdiction.
 */
export async function loadComplianceRecord(userId) {

    if (typeof userId !== "string" || userId.trim() === "") {
        return null;
    }

    return null;

}


/**
 * The one guard every real-money action calls.
 *
 * @param {string} userId from the authenticated session ONLY
 * @param {string} action a MONEY_ACTION
 * @returns {Promise<{allowed: boolean, status: string,
 *                    reasons: string[]}>}
 */
/**
 * A policy override, for suites only.
 *
 * ---- WHY THIS SEAM EXISTS ----
 *
 * The production policy refuses every account, so with it alone
 * the only thing any route suite could observe is a 503 - and the
 * coverage proving that deposits, withdrawals, matches and
 * tournaments WORK when permitted would be deleted rather than
 * protected. A boundary seen only refusing has not been shown to
 * be the thing doing the guarding.
 *
 * ---- IT CANNOT LEAK INTO PRODUCTION ----
 *
 * null unless a suite sets it, restored by __resetPolicyForTests,
 * and never read from an environment variable or a request.
 * ComplianceEligibilityTest P1-P4 assert that a fresh process
 * resolves COMPLIANCE_POLICY_CONFIGURED false, ALLOWED_
 * JURISDICTIONS empty and this override null.
 */
let TEST_POLICY = null;

/** Installs a policy override. Test-only by construction. */
export function __setPolicyForTests(policy) {
    TEST_POLICY = policy && typeof policy === "object"
        ? policy
        : null;
}

/** Removes it, so one suite cannot leak into the next. */
export function __resetPolicyForTests() {
    TEST_POLICY = null;
}

/** Whether an override is installed. */
export function policyOverrideInstalled() {
    return TEST_POLICY !== null;
}

// ============================================================
// SANDBOX POLICY - DEVELOPMENT ONLY
// ============================================================
//
// The production policy refuses every account, by design, until a
// real compliance programme (identity, age, AML, sanctions,
// jurisdiction, geo, self-exclusion, terms) is configured. That
// is correct for a host holding real balances.
//
// It also meant a developer running `npm run server` could not
// open a deposit, enter a paid match or request a withdrawal with
// SANDBOX funds at all - every money route answered 503
// COMPLIANCE_NOT_AVAILABLE - so the rails could only be exercised
// through test suites, never through the actual client.
//
// This policy passes every check for every account, and applies
// ONLY when NODE_ENV is exactly "development" (what
// start-development.js arms). It is not read from the request, not
// from a flag, and not from any other NODE_ENV: test keeps the
// refusing production policy so every suite still sees it, and
// production is untouched. It mirrors describeWithdrawalPosture's
// "WHY DEVELOPMENT IS UNCHANGED" (config/payments.js).
//
// An explicit `policy` argument and the suites' override both win
// over this.

export const SANDBOX_POLICY_ENV = "development";

/**
 * A pass-everything policy for local development, or null.
 *
 * @param {object} [env] - injectable; defaults to process.env
 * @returns {object|null}
 */
export function sandboxPolicy(env = process.env) {

    if (!env || env.NODE_ENV !== SANDBOX_POLICY_ENV) {
        return null;
    }

    const now = Date.now();

    return Object.freeze({
        sandbox: true,
        configured: true,
        required: REQUIRED_CHECKS,
        maxAgeMs: 24 * 60 * 60_000,
        now,
        record: Object.freeze({
            checkedAt: now,
            checks: Object.freeze(Object.fromEntries(
                ALL_CHECKS.map((c) => [c, CHECK_STATE.PASS])))
        })
    });

}

/** Which policy would decide right now, for logs and /health. */
export function describeCompliancePosture(env = process.env) {

    const sandbox = sandboxPolicy(env) !== null;

    return {
        sandbox,
        configured: sandbox || COMPLIANCE_POLICY_CONFIGURED === true,
        source: TEST_POLICY !== null
            ? "TEST_OVERRIDE"
            : sandbox ? "SANDBOX_DEVELOPMENT" : "PRODUCTION"
    };

}


export async function requireRealMoneyEligibility(userId, action, {
    load = loadComplianceRecord,
    policy = undefined
} = {}) {

    // An action this boundary does not know is refused, not waved
    // through. A new money path must be named here, which is the
    // point: the list is how the boundary knows it covers
    // everything.
    if (!Object.prototype.hasOwnProperty.call(
        MONEY_ACTION, String(action))) {

        return {
            allowed: false,
            status: ELIGIBILITY.UNAVAILABLE,
            reasons: Object.freeze([
                ELIGIBILITY_REASON.DECISION_UNAVAILABLE])
        };

    }

    const resolved = policy !== undefined
        ? policy
        : TEST_POLICY !== null
            ? TEST_POLICY
            : sandboxPolicy() || {};

    const record = resolved.record !== undefined
        ? resolved.record
        : await load(userId);

    const verdict = evaluateRealMoneyEligibility(record, resolved);

    return {
        allowed: verdict.eligible === true,
        status: verdict.status,
        reasons: verdict.reasons
    };

}


export default requireRealMoneyEligibility;
