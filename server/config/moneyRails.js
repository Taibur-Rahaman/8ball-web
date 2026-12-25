// ============================================================
// MONEY RAILS POSTURE - Step 406 (launch lane 2, 2026-12-25)
// ============================================================
//
// The single fail-closed switchboard for the NOWPayments rails.
// Everything here is OFF by default and stays off until Sir sets
// each named flag deliberately:
//
//   NOWPAYMENTS_DEPOSIT_ENABLED=true   deposit create may open
//   NOWPAYMENTS_PAYOUT_ENABLED=true    payout submit may open
//   NOWPAYMENTS_ENV=sandbox|live       explicit, no default
//
// ---- SANDBOX NETWORKS, LIVE ALLOWLISTS ----
//
// The live allowlists are source constants and are EMPTY
// (SUPPORTED_DEPOSIT_NETWORKS in config/deposits.js,
// SUPPORTED_PAYOUT_NETWORKS in payments/PayoutProviderContract.js)
// by Sir's 13 Dec 2026 decision. This module never widens them.
//
// For a sandbox run only, Sir may name networks in env:
//
//   NOWPAYMENTS_SANDBOX_DEPOSIT_NETWORKS=USDT_TRON
//   NOWPAYMENTS_SANDBOX_PAYOUT_NETWORKS=USDT_TRON
//
// Those lists are honoured ONLY when NOWPAYMENTS_ENV is exactly
// "sandbox" AND the matching enable flag is the literal "true".
// In live mode the env lists are ignored completely and the
// (empty) source allowlist is the whole answer, so copying a
// sandbox .env onto a live host cannot open a real rail: the
// sandbox base URL, the sandbox keys and the sandbox network
// list all have to agree before anything can move, and what
// moves is fake sandbox USDT.
//
// Turning LIVE on remains a reviewed source change (add the
// network to the source allowlist) plus Sir's live keys and
// compliance programme. That is deliberate: env alone must
// never be able to start real-money movement.
//
// ---- SANDBOX COMPLIANCE BYPASS ----
//
// The compliance programme does not exist yet, so the
// eligibility boundary and the CP250 execution gate refuse
// every real-money action - correctly, for live. A sandbox
// end-to-end test with fake USDT still needs to exercise
// create -> IPN -> credit -> withdraw, so there is one named,
// triple-gated bypass:
//
//   NOWPAYMENTS_ENV=sandbox
//   NOWPAYMENTS_DEPOSIT_ENABLED=true (or payout flag)
//   NOWPAYMENTS_SANDBOX_COMPLIANCE_BYPASS=true
//
// All three, literal, or it does not exist. It can never apply
// in live mode because the first condition fails there. Every
// caller that honours it must say so in its response/log line
// code; sandbox credits land in the staging wallet of a test
// user and are NOT backed by real money - they must never be
// carried into a live launch balance.
//
// ---- FEES: HONEST OR ABSENT ----
//
// No percentage is invented anywhere in this lane. The only
// fee figures this module will state are exact flat USDT
// amounts Sir configured himself:
//
//   NOWPAYMENTS_DEPOSIT_FEE_USDT=<decimal>   (optional)
//   NOWPAYMENTS_PAYOUT_FEE_USDT=<decimal>    (optional)
//
// Unset/invalid -> feeKnown:false and the display text is
// "Shown before you confirm" (the provider's actual pay
// amount / network fee is shown from the provider response
// when it exists). A configured fee is a display figure only;
// it does not change any ledger arithmetic in this lane.
//
// This module imports no provider, wallet, ledger or database
// code. It reads env-shaped objects and returns posture.

import { canonicalNetwork }
    from "../network/CanonicalNetworkDefinitions.js";
import { UNITS_PER_USDT } from "./stakes.js";

export const MONEY_RAILS_ENV = Object.freeze({
    DEPOSIT_ENABLED: "NOWPAYMENTS_DEPOSIT_ENABLED",
    PAYOUT_ENABLED: "NOWPAYMENTS_PAYOUT_ENABLED",
    ENV: "NOWPAYMENTS_ENV",
    SANDBOX_DEPOSIT_NETWORKS:
        "NOWPAYMENTS_SANDBOX_DEPOSIT_NETWORKS",
    SANDBOX_PAYOUT_NETWORKS:
        "NOWPAYMENTS_SANDBOX_PAYOUT_NETWORKS",
    SANDBOX_COMPLIANCE_BYPASS:
        "NOWPAYMENTS_SANDBOX_COMPLIANCE_BYPASS",
    DEPOSIT_MAX_USDT: "NOWPAYMENTS_DEPOSIT_MAX_USDT",
    DEPOSIT_FEE_USDT: "NOWPAYMENTS_DEPOSIT_FEE_USDT",
    PAYOUT_FEE_USDT: "NOWPAYMENTS_PAYOUT_FEE_USDT",
    PAYOUT_2FA_REQUIRED: "NOWPAYMENTS_PAYOUT_2FA_REQUIRED"
});

const literalTrue = (value) =>
    typeof value === "string" &&
    value.trim().toLowerCase() === "true";

const present = (value) =>
    typeof value === "string" && value.trim() !== "";

/** "sandbox" | "live" | null. Unset/unknown is null, never live. */
export function nowPaymentsMode(env = process.env) {
    const value = present(env?.[MONEY_RAILS_ENV.ENV])
        ? env[MONEY_RAILS_ENV.ENV].trim().toLowerCase()
        : "";
    return value === "sandbox" || value === "live"
        ? value
        : null;
}

export function isSandboxMode(env = process.env) {
    return nowPaymentsMode(env) === "sandbox";
}

export function depositRailEnabled(env = process.env) {
    return literalTrue(env?.[MONEY_RAILS_ENV.DEPOSIT_ENABLED]) &&
        nowPaymentsMode(env) !== null;
}

export function payoutRailEnabled(env = process.env) {
    return literalTrue(env?.[MONEY_RAILS_ENV.PAYOUT_ENABLED]) &&
        nowPaymentsMode(env) !== null;
}

/**
 * Parse a comma list of canonical network names. Unknown names
 * are dropped (fail closed: a typo narrows, never widens).
 */
export function parseNetworkList(value) {
    if (!present(value)) {
        return Object.freeze([]);
    }
    const networks = [];
    for (const part of value.split(",")) {
        const network = canonicalNetwork(part);
        if (network && !networks.includes(network)) {
            networks.push(network);
        }
    }
    return Object.freeze(networks);
}

/**
 * The networks a deposit may open on in this process.
 * Sandbox: the env list, only with the enable flag.
 * Live: the source allowlist the caller passes (empty today).
 */
export function effectiveDepositNetworks(
    env = process.env,
    liveAllowlist = []
) {
    if (!depositRailEnabled(env)) {
        return Object.freeze([]);
    }
    if (isSandboxMode(env)) {
        return parseNetworkList(
            env[MONEY_RAILS_ENV.SANDBOX_DEPOSIT_NETWORKS]);
    }
    return Object.freeze(
        Array.isArray(liveAllowlist) ? [...liveAllowlist] : []);
}

/** Payout counterpart of effectiveDepositNetworks. */
export function effectivePayoutNetworks(
    env = process.env,
    liveAllowlist = []
) {
    if (!payoutRailEnabled(env)) {
        return Object.freeze([]);
    }
    if (isSandboxMode(env)) {
        return parseNetworkList(
            env[MONEY_RAILS_ENV.SANDBOX_PAYOUT_NETWORKS]);
    }
    return Object.freeze(
        Array.isArray(liveAllowlist) ? [...liveAllowlist] : []);
}

/**
 * Decimal USDT text -> integer minor units, or null.
 * Same exact-text discipline as the payout policy parser:
 * no signs, no exponents, no precision the ledger cannot hold.
 */
export function parseUsdtDecimalToUnits(value) {
    if (typeof value !== "string") {
        return null;
    }
    const match = /^(\d+)(?:\.(\d+))?$/.exec(value.trim());
    if (!match) {
        return null;
    }
    const decimals = String(UNITS_PER_USDT).length - 1;
    const fraction = match[2] ?? "";
    if (fraction.length > decimals) {
        return null;
    }
    const units = BigInt(match[1]) * BigInt(UNITS_PER_USDT) +
        BigInt(fraction.padEnd(decimals, "0") || "0");
    if (units > BigInt(Number.MAX_SAFE_INTEGER)) {
        return null;
    }
    return Number(units);
}

/**
 * Deposit ceiling. Fail-closed: when the deposit rail is
 * enabled, an unset/invalid maximum means NO deposit may open
 * (maxUnits null + configured false). There is no invented
 * default cap for real or sandbox money.
 */
export function depositLimits(env = process.env) {
    const raw = env?.[MONEY_RAILS_ENV.DEPOSIT_MAX_USDT];
    const maxUnits = present(raw)
        ? parseUsdtDecimalToUnits(raw)
        : null;
    return Object.freeze({
        maxUnits: maxUnits !== null && maxUnits > 0
            ? maxUnits
            : null,
        maxConfigured: maxUnits !== null && maxUnits > 0
    });
}

/**
 * The triple-gated sandbox compliance bypass. See header.
 * `rail` is "deposit" or "payout" - the matching enable flag
 * must also be on, so one rail's test cannot borrow the
 * other's bypass.
 */
export function sandboxComplianceBypass(env = process.env, rail) {
    if (!isSandboxMode(env) ||
        !literalTrue(
            env?.[MONEY_RAILS_ENV.SANDBOX_COMPLIANCE_BYPASS])) {
        return false;
    }
    return rail === "payout"
        ? payoutRailEnabled(env)
        : depositRailEnabled(env);
}

/** Does the provider account require a 2FA verify per batch? */
export function payout2faRequired(env = process.env) {
    return literalTrue(env?.[MONEY_RAILS_ENV.PAYOUT_2FA_REQUIRED]);
}

function feeDescriptor(env, name) {
    const raw = env?.[name];
    const units = present(raw)
        ? parseUsdtDecimalToUnits(raw)
        : null;
    if (units === null) {
        return Object.freeze({
            feeKnown: false,
            feeUnits: null,
            feeText: "Shown before you confirm"
        });
    }
    return Object.freeze({
        feeKnown: true,
        feeUnits: units,
        feeText: null
    });
}

/**
 * Honest fee display figures. No percentage exists here and
 * none may be derived by a caller from these fields.
 */
export function describeMoneyFees(env = process.env) {
    return Object.freeze({
        deposit: feeDescriptor(
            env, MONEY_RAILS_ENV.DEPOSIT_FEE_USDT),
        payout: feeDescriptor(
            env, MONEY_RAILS_ENV.PAYOUT_FEE_USDT)
    });
}

/**
 * Presence-only posture for logs, evidence and the public
 * money-rails endpoint. Booleans and policy amounts only:
 * no secret value, prefix or length ever leaves here.
 */
export function describeMoneyRailsPosture(env = process.env, {
    liveDepositNetworks = [],
    livePayoutNetworks = []
} = {}) {
    const mode = nowPaymentsMode(env);
    const depositNetworks =
        effectiveDepositNetworks(env, liveDepositNetworks);
    const payoutNetworks =
        effectivePayoutNetworks(env, livePayoutNetworks);
    const limits = depositLimits(env);
    return Object.freeze({
        mode,
        sandbox: mode === "sandbox",
        depositEnabled: depositRailEnabled(env) &&
            depositNetworks.length > 0 &&
            limits.maxConfigured,
        payoutEnabled: payoutRailEnabled(env) &&
            payoutNetworks.length > 0,
        depositNetworkCount: depositNetworks.length,
        payoutNetworkCount: payoutNetworks.length,
        depositMaxUnits: limits.maxUnits,
        depositMaxConfigured: limits.maxConfigured,
        sandboxComplianceBypass:
            sandboxComplianceBypass(env, "deposit") ||
            sandboxComplianceBypass(env, "payout"),
        payout2faRequired: payout2faRequired(env),
        fees: describeMoneyFees(env)
    });
}

export default describeMoneyRailsPosture;
