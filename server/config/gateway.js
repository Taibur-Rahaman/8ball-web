// ============================================================
// PAYMENT GATEWAY SWITCH - Wave24-C (2026-12-17, Sir's decision)
// ============================================================
//
// One switch, three positions, fail-closed by default:
//
//   PAYMENT_GATEWAY unset / "off"   no gateway topup exists (404)
//   PAYMENT_GATEWAY=demo            DemoGateway, and ONLY when
//                                   DEMO_TOPUP_ENABLED=true is ALSO
//                                   set explicitly
//   PAYMENT_GATEWAY=nowpayments     NowPaymentsGateway stub; still
//                                   refuses to create a real topup
//                                   while the real-money deposit
//                                   allowlist (config/deposits.js
//                                   SUPPORTED_DEPOSIT_NETWORKS) is
//                                   empty, which it must stay until
//                                   Sir verifies live NOWPayments
//
// ---- WHY TWO FLAGS FOR DEMO ----
//
// A demo gateway credits balance with no money behind it. That is
// exactly what Sir asked for on local/staging-demo, and exactly
// what must never happen by accident on a real deployment. So
// PAYMENT_GATEWAY=demo alone is NOT enough, in any environment:
// DEMO_TOPUP_ENABLED must be the literal string "true" as well.
// In production config (NODE_ENV=production, which staging also
// runs) the same two explicit flags are the ONLY way demo opens -
// there is no third, implicit path, and either flag missing or
// misspelt closes it. This mirrors the fail-closed posture of
// config/deposits.js and config/payments.js.
//
// Step 406: PAYMENT_GATEWAY=nowpayments plus
// NOWPAYMENTS_DEPOSIT_ENABLED=true plus an explicit
// NOWPAYMENTS_ENV (sandbox|live) plus keys plus a network
// (sandbox env list in sandbox mode; the empty live source
// allowlist in live mode) plus a configured deposit maximum
// is the conjunction that allows creation. Any one missing
// closes it. See config/moneyRails.js.
//
// ---- WHAT THIS FILE NEVER DOES ----
//
// It never touches SUPPORTED_DEPOSIT_NETWORKS, the deposit
// posture, compliance eligibility, or payouts. The demo path is a
// separate table, a separate provider name ("DEMO") and a separate
// ledger type ("DEMO_TOPUP"); enabling it opens no real-money
// path, and disabling it closes nothing real.

import {
    depositLimits,
    depositRailEnabled,
    describeMoneyFees,
    effectiveDepositNetworks,
    isSandboxMode,
    nowPaymentsMode
} from "./moneyRails.js";
import { SUPPORTED_DEPOSIT_NETWORKS } from "./deposits.js";

/** Gateway names the switch accepts. Anything else is "off". */
export const GATEWAY_NAME = Object.freeze({
    OFF: "off",
    DEMO: "demo",
    NOWPAYMENTS: "nowpayments"
});

/** Stable refusal codes. Safe to put on the wire. */
export const GATEWAY_ERROR = Object.freeze({
    NOT_ENABLED: "GATEWAY_NOT_ENABLED",
    DEMO_NOT_ENABLED: "DEMO_TOPUP_NOT_ENABLED",
    NOWPAYMENTS_NOT_READY: "NOWPAYMENTS_NOT_READY",
    NETWORK_UNSUPPORTED: "NETWORK_UNSUPPORTED",
    AMOUNT_TOO_SMALL: "DEPOSIT_BELOW_MINIMUM",
    CREATION_IN_PROGRESS: "TOPUP_CREATION_IN_PROGRESS",
    PROVIDER_REFUSED: "PROVIDER_REFUSED",
    PROVIDER_INDETERMINATE: "PROVIDER_INDETERMINATE",
    AMOUNT_INVALID: "AMOUNT_INVALID",
    AMOUNT_TOO_LARGE: "AMOUNT_TOO_LARGE",
    IDEMPOTENCY_KEY_REQUIRED: "IDEMPOTENCY_KEY_REQUIRED",
    TOPUP_NOT_FOUND: "TOPUP_NOT_FOUND",
    SIGNATURE_INVALID: "SIGNATURE_INVALID",
    AMOUNT_MISMATCH: "AMOUNT_MISMATCH"
});

/**
 * Demo topup ceiling, integer USDT units (1 USDT = 1_000_000).
 * A demo credit is for checking the flow, not for minting a
 * fortune; the cap keeps a fat-fingered or scripted demo balance
 * obviously demo-sized. Overridable per deployment, never above
 * the hard ceiling.
 */
export const DEMO_TOPUP_DEFAULT_MAX_UNITS = 100_000_000; // 100 USDT
export const DEMO_TOPUP_HARD_MAX_UNITS = 1_000_000_000; // 1000 USDT

const present = (value) =>
    typeof value === "string" && value.trim() !== "";

/**
 * The configured gateway name, normalised. Unknown values are
 * "off", never a guess: a typo must close the switch, not open a
 * rail nobody chose.
 */
export function paymentGatewayName(env = process.env) {
    const value = present(env.PAYMENT_GATEWAY)
        ? env.PAYMENT_GATEWAY.trim().toLowerCase()
        : "";
    return Object.values(GATEWAY_NAME).includes(value)
        ? value
        : GATEWAY_NAME.OFF;
}

/** Is the explicit demo flag set? Literal "true" only. */
export function demoTopupFlag(env = process.env) {
    return present(env.DEMO_TOPUP_ENABLED) &&
        env.DEMO_TOPUP_ENABLED.trim().toLowerCase() === "true";
}

/** Demo ceiling for this deployment, clamped to the hard cap. */
export function demoTopupMaxUnits(env = process.env) {
    const raw = Number(env.DEMO_TOPUP_MAX_UNITS);
    if (!Number.isSafeInteger(raw) || raw <= 0) {
        return DEMO_TOPUP_DEFAULT_MAX_UNITS;
    }
    return Math.min(raw, DEMO_TOPUP_HARD_MAX_UNITS);
}

/**
 * May a gateway topup be created / a webhook be honoured in this
 * process, right now? Read per call, like describeDepositPosture,
 * so one suite can drive every posture by behaviour.
 *
 * @param {object} [env] injectable
 * @returns {{gateway: string, production: boolean,
 *   demoEnabled: boolean, nowpaymentsSelected: boolean,
 *   creationAllowed: boolean, missing: string[],
 *   reason: (string|null), demoMaxUnits: number}}
 */
export function describeGatewayPosture(env = process.env) {

    const gateway = paymentGatewayName(env);
    const production = env.NODE_ENV === "production";
    const missing = [];

    // Demo opens only on BOTH explicit flags, in every
    // environment. Production gets no extra implicit path and
    // development gets no shortcut: the pair is the decision.
    const demoEnabled =
        gateway === GATEWAY_NAME.DEMO && demoTopupFlag(env);

    if (gateway === GATEWAY_NAME.DEMO && !demoTopupFlag(env)) {
        missing.push("DEMO_TOPUP_ENABLED_NOT_TRUE");
    }

    const nowpaymentsSelected =
        gateway === GATEWAY_NAME.NOWPAYMENTS;

    let nowpaymentsReady = false;
    if (nowpaymentsSelected) {
        // Named, not valued: which prerequisite is absent is
        // operator information; the values are secrets.
        if (!present(env.NOWPAYMENTS_API_KEY)) {
            missing.push("NOWPAYMENTS_API_KEY_NOT_SET");
        }
        if (!present(env.NOWPAYMENTS_IPN_SECRET)) {
            missing.push("NOWPAYMENTS_IPN_SECRET_NOT_SET");
        }
        if (nowPaymentsMode(env) === null) {
            missing.push("NOWPAYMENTS_ENV_NOT_SET");
        }
        if (!depositRailEnabled(env)) {
            missing.push("NOWPAYMENTS_DEPOSIT_NOT_ENABLED");
        }
        // Step 406: effective networks - sandbox env list in
        // sandbox mode, the (empty) live source allowlist in
        // live mode. This file still cannot open the live
        // rail: the live list is a source constant.
        if (effectiveDepositNetworks(
            env, SUPPORTED_DEPOSIT_NETWORKS).length === 0) {
            missing.push(isSandboxMode(env)
                ? "SANDBOX_DEPOSIT_NETWORKS_EMPTY"
                : "REAL_DEPOSIT_ALLOWLIST_EMPTY");
        }
        if (!depositLimits(env).maxConfigured) {
            missing.push("DEPOSIT_MAX_NOT_CONFIGURED");
        }
        nowpaymentsReady = missing.length === 0;
    }

    const creationAllowed = demoEnabled || nowpaymentsReady;

    return {
        gateway,
        production,
        demoEnabled,
        nowpaymentsSelected,
        nowpaymentsReady,
        sandbox: isSandboxMode(env),
        depositMaxUnits: depositLimits(env).maxUnits,
        fees: describeMoneyFees(env),
        creationAllowed,
        missing: Object.freeze(missing),
        reason: creationAllowed
            ? null
            : gateway === GATEWAY_NAME.DEMO
                ? GATEWAY_ERROR.DEMO_NOT_ENABLED
                : nowpaymentsSelected
                    ? GATEWAY_ERROR.NOWPAYMENTS_NOT_READY
                    : GATEWAY_ERROR.NOT_ENABLED,
        demoMaxUnits: demoTopupMaxUnits(env)
    };

}

export default describeGatewayPosture;
