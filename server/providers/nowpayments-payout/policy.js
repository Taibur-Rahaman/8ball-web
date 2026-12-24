// ============================================================
// INSTANT PAYOUT POLICY (Step 369 skeleton)
// ============================================================
//
// Server-side decision: may this withdrawal be sent instantly,
// does it need an admin's approval first, or is it refused?
//
// ---- FAIL-CLOSED BY CONSTRUCTION ----
//   * Threshold unset/invalid  -> 0: NOTHING is instant, every
//     amount needs admin approval. A typo can never widen the
//     instant lane.
//   * Maximum unset/invalid    -> nothing is submittable at all
//     (PAYOUT_MAX_NOT_CONFIGURED). There is no invented default
//     cap; a human sets it deliberately.
//   * Minimum unset            -> 10 USDT, matching the player
//     flow minimum already documented for withdrawals. An
//     INVALID minimum is a config error, not a silent default.
//   * Incoherent config (min > max, threshold > max) -> every
//     amount refused as PAYOUT_POLICY_CONFIG_INVALID.
//
// ---- UNITS ----
// Amounts cross this boundary as integer minor units
// (UNITS_PER_USDT = 1_000_000), exactly like wallets and
// PayoutProviderContract. Env values are decimal USDT strings
// parsed as TEXT into units - no float ever touches money, and
// more than 6 decimal places is refused rather than rounded.
//
// ---- SELF-APPROVAL BAN ----
// Above the threshold, approval must come from an admin who is
// NOT the requester. The ids compared here must be server-side
// facts at the call site (withdrawal.user_id from the locked
// row, approver id from the verified admin token) - never
// values from a request body. `approverIsAdmin` likewise must
// come from the platform-admin check, not the client.

import { UNITS_PER_USDT } from "../../config/stakes.js";

export const PAYOUT_POLICY_ENV = Object.freeze({
    THRESHOLD: "NOWPAYMENTS_PAYOUT_INSTANT_THRESHOLD_USDT",
    MIN: "NOWPAYMENTS_PAYOUT_MIN_USDT",
    MAX: "NOWPAYMENTS_PAYOUT_MAX_USDT"
});

/** Documented player-flow withdrawal minimum. */
export const DEFAULT_PAYOUT_MIN_USDT = "10";

export const PAYOUT_POLICY_DECISION = Object.freeze({
    INSTANT: "INSTANT",
    ADMIN_APPROVAL_REQUIRED: "ADMIN_APPROVAL_REQUIRED",
    REJECTED: "REJECTED"
});

export const PAYOUT_POLICY_REASON = Object.freeze({
    INVALID_AMOUNT: "PAYOUT_INVALID_AMOUNT",
    BELOW_MINIMUM: "PAYOUT_BELOW_MINIMUM",
    ABOVE_MAXIMUM: "PAYOUT_ABOVE_MAXIMUM",
    MAX_NOT_CONFIGURED: "PAYOUT_MAX_NOT_CONFIGURED",
    CONFIG_INVALID: "PAYOUT_POLICY_CONFIG_INVALID",
    APPROVAL_REQUIRED: "PAYOUT_ADMIN_APPROVAL_REQUIRED",
    APPROVER_NOT_ADMIN: "PAYOUT_APPROVER_NOT_ADMIN",
    SELF_APPROVAL_FORBIDDEN: "PAYOUT_SELF_APPROVAL_FORBIDDEN",
    APPROVER_REQUIRED: "PAYOUT_APPROVER_REQUIRED",
    REQUESTER_REQUIRED: "PAYOUT_REQUESTER_REQUIRED"
});

const DECIMALS = String(UNITS_PER_USDT).length - 1;

/**
 * Decimal USDT text -> integer minor units, or null.
 * Accepts "10", "10.5", "0.000001". Refuses signs, exponents,
 * thousands separators, and precision the ledger cannot hold.
 */
export function parseUsdtToUnits(value) {

    if (typeof value !== "string") {
        return null;
    }

    const match = /^(\d+)(?:\.(\d+))?$/.exec(value.trim());

    if (!match) {
        return null;
    }

    const fraction = match[2] ?? "";

    if (fraction.length > DECIMALS) {
        return null;
    }

    const units = BigInt(match[1]) * BigInt(UNITS_PER_USDT) +
        BigInt(fraction.padEnd(DECIMALS, "0") || "0");

    if (units > BigInt(Number.MAX_SAFE_INTEGER)) {
        return null;
    }

    return Number(units);

}

/**
 * The effective policy from env. Pure; presence/validity only,
 * safe to log (amounts are policy, not secrets).
 *
 * @returns {{thresholdUnits:number, minUnits:(number|null),
 *   maxUnits:(number|null), configValid:boolean,
 *   problems:string[]}}
 */
export function readPayoutPolicy(env = process.env) {

    const problems = [];

    const rawThreshold = env[PAYOUT_POLICY_ENV.THRESHOLD];
    let thresholdUnits = 0;
    if (rawThreshold !== undefined && String(rawThreshold).trim() !== "") {
        const parsed = parseUsdtToUnits(String(rawThreshold));
        if (parsed === null) {
            // Fail closed: an unreadable threshold means no
            // instant lane, and the problem is named.
            problems.push("THRESHOLD_INVALID_INSTANT_DISABLED");
        } else {
            thresholdUnits = parsed;
        }
    }

    const rawMin = env[PAYOUT_POLICY_ENV.MIN];
    let minUnits = parseUsdtToUnits(DEFAULT_PAYOUT_MIN_USDT);
    if (rawMin !== undefined && String(rawMin).trim() !== "") {
        minUnits = parseUsdtToUnits(String(rawMin));
        if (minUnits === null || minUnits <= 0) {
            problems.push("MIN_INVALID");
            minUnits = null;
        }
    }

    const rawMax = env[PAYOUT_POLICY_ENV.MAX];
    let maxUnits = null;
    if (rawMax !== undefined && String(rawMax).trim() !== "") {
        maxUnits = parseUsdtToUnits(String(rawMax));
        if (maxUnits === null || maxUnits <= 0) {
            problems.push("MAX_INVALID");
            maxUnits = null;
        }
    }

    if (minUnits !== null && maxUnits !== null && minUnits > maxUnits) {
        problems.push("MIN_ABOVE_MAX");
    }
    if (maxUnits !== null && thresholdUnits > maxUnits) {
        problems.push("THRESHOLD_ABOVE_MAX");
    }

    const configValid = !problems.some((p) =>
        p === "MIN_INVALID" || p === "MAX_INVALID" ||
        p === "MIN_ABOVE_MAX" || p === "THRESHOLD_ABOVE_MAX");

    return Object.freeze({
        thresholdUnits,
        minUnits,
        maxUnits,
        configValid,
        problems: Object.freeze(problems)
    });

}

/**
 * Classify one amount. Boundary rule: AT the threshold is
 * instant; strictly ABOVE it needs admin approval.
 *
 * @param {number} amountUnits integer minor units
 * @param {object} [env]
 * @returns {{decision:string, reason:(string|null),
 *   amountUnits:*, thresholdUnits:number,
 *   minUnits:(number|null), maxUnits:(number|null)}}
 */
export function evaluatePayoutPolicy(amountUnits, env = process.env) {

    const policy = readPayoutPolicy(env);
    const base = {
        amountUnits,
        thresholdUnits: policy.thresholdUnits,
        minUnits: policy.minUnits,
        maxUnits: policy.maxUnits
    };

    if (typeof amountUnits !== "number" ||
        !Number.isSafeInteger(amountUnits) || amountUnits <= 0) {
        return Object.freeze({
            ...base,
            decision: PAYOUT_POLICY_DECISION.REJECTED,
            reason: PAYOUT_POLICY_REASON.INVALID_AMOUNT
        });
    }

    if (!policy.configValid) {
        return Object.freeze({
            ...base,
            decision: PAYOUT_POLICY_DECISION.REJECTED,
            reason: PAYOUT_POLICY_REASON.CONFIG_INVALID
        });
    }

    if (policy.maxUnits === null) {
        return Object.freeze({
            ...base,
            decision: PAYOUT_POLICY_DECISION.REJECTED,
            reason: PAYOUT_POLICY_REASON.MAX_NOT_CONFIGURED
        });
    }

    if (amountUnits < policy.minUnits) {
        return Object.freeze({
            ...base,
            decision: PAYOUT_POLICY_DECISION.REJECTED,
            reason: PAYOUT_POLICY_REASON.BELOW_MINIMUM
        });
    }

    if (amountUnits > policy.maxUnits) {
        return Object.freeze({
            ...base,
            decision: PAYOUT_POLICY_DECISION.REJECTED,
            reason: PAYOUT_POLICY_REASON.ABOVE_MAXIMUM
        });
    }

    if (amountUnits <= policy.thresholdUnits) {
        return Object.freeze({
            ...base,
            decision: PAYOUT_POLICY_DECISION.INSTANT,
            reason: null
        });
    }

    return Object.freeze({
        ...base,
        decision: PAYOUT_POLICY_DECISION.ADMIN_APPROVAL_REQUIRED,
        reason: PAYOUT_POLICY_REASON.APPROVAL_REQUIRED
    });

}

const nonEmptyId = (value) =>
    typeof value === "string" && value.trim() !== "";

/**
 * May this payout proceed to submission?
 *
 * INSTANT amounts need no approver. Above-threshold amounts
 * need an approver who (a) is present, (b) is an admin by a
 * server-side check, and (c) is not the requester - the
 * self-approval ban applies even when the requester is an
 * admin approving their own withdrawal.
 *
 * @param {object} input
 * @param {number} input.amountUnits
 * @param {string} input.requesterId withdrawal owner (DB row)
 * @param {string} [input.approverId] verified admin id, if any
 * @param {boolean} [input.approverIsAdmin] server-side check
 * @param {object} [input.env]
 * @returns {{authorized:boolean, decision:string,
 *   reason:(string|null), evaluation:object}}
 */
export function authorizePayout({
    amountUnits,
    requesterId,
    approverId = null,
    approverIsAdmin = false,
    env = process.env
} = {}) {

    const evaluation = evaluatePayoutPolicy(amountUnits, env);

    const deny = (reason) => Object.freeze({
        authorized: false,
        decision: evaluation.decision,
        reason,
        evaluation
    });

    if (evaluation.decision === PAYOUT_POLICY_DECISION.REJECTED) {
        return deny(evaluation.reason);
    }

    if (!nonEmptyId(requesterId)) {
        return deny(PAYOUT_POLICY_REASON.REQUESTER_REQUIRED);
    }

    if (evaluation.decision === PAYOUT_POLICY_DECISION.INSTANT) {
        return Object.freeze({
            authorized: true,
            decision: evaluation.decision,
            reason: null,
            evaluation
        });
    }

    // Above the threshold from here.
    if (!nonEmptyId(approverId)) {
        return deny(PAYOUT_POLICY_REASON.APPROVER_REQUIRED);
    }

    if (approverId.trim() === requesterId.trim()) {
        return deny(PAYOUT_POLICY_REASON.SELF_APPROVAL_FORBIDDEN);
    }

    if (approverIsAdmin !== true) {
        return deny(PAYOUT_POLICY_REASON.APPROVER_NOT_ADMIN);
    }

    return Object.freeze({
        authorized: true,
        decision: evaluation.decision,
        reason: null,
        evaluation
    });

}

export default evaluatePayoutPolicy;
