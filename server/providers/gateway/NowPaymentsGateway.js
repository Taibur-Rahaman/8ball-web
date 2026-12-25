// ============================================================
// NOWPAYMENTS GATEWAY - Wave24-C, wired Step 406
// ============================================================
//
// The same PaymentGateway interface as DemoGateway, backed by
// the NOWPayments rail that already exists in this repository
// (providers/nowpayments/: client, adapter, signature, status,
// amount, networks - CP389/CP390). This file adds NO new real
// money path: createTopup refuses while the real-deposit
// allowlist is empty, and it stays empty until Sir verifies
// live NOWPayments and decides otherwise.
//
// ---- STEP 406: createTopup IS WIRED, BEHIND OFF FLAGS ----
//
// createTopup delegates to the CANONICAL deposit rail
// (payments/DepositRailService.openDeposit: intent row bound
// to the authenticated user -> client.createPayment -> pay
// address/amount recorded on the intent). It does NOT open a
// second credit path: the IPN still arrives on
// /api/payments/webhook, is HMAC-verified there, and credits
// through PaymentCreditProcessor with its binding + CP250
// compliance gate. GatewayTopupService still refuses to
// credit a NOWPAYMENTS row itself
// (REAL_MONEY_CREDIT_DISABLED) - that guard is load-bearing
// and stays.
//
// The gateway_topups row here is the idempotency/receipt
// record: opened first with a provisional external id under
// the client's idempotency key, then bound to the provider
// payment_id + pay instructions (migration 083). A retried
// create returns the same row and the same pay address; it
// never opens a second provider payment. A deterministic
// provider refusal fails the provisional row; an
// INDETERMINATE create leaves it waiting for reconciliation
// and is never retried (client.js RETRY_ON_TIMEOUT=false).
//
// Gates, all fail-closed (config/moneyRails.js):
// PAYMENT_GATEWAY=nowpayments (route), NOWPAYMENTS_DEPOSIT_
// ENABLED=true, explicit NOWPAYMENTS_ENV=sandbox|live, API
// key + IPN secret present, network in the effective list
// (sandbox env list in sandbox mode; the EMPTY live source
// allowlist in live mode), deposit maximum configured and
// amount within [minimum, maximum]. Money is OFF today:
// every one of those is unset/empty by default.
//
// getStatus shape is still claimed, not sandbox-verified;
// the sandbox run verifies it (see lane summary).
//
// Webhook verification and parsing below are NOT stubs: they use
// the existing HMAC-SHA512 sorted-JSON IPN verifier and the
// existing amount conversion, and they are exercised by tests
// with dummy secrets. Only the outbound create/status calls wait
// on real keys.

import crypto from "node:crypto";

import { SUPPORTED_DEPOSIT_NETWORKS }
    from "../../config/deposits.js";
import {
    depositLimits,
    depositRailEnabled,
    describeMoneyFees,
    effectiveDepositNetworks,
    isSandboxMode
} from "../../config/moneyRails.js";
import { DEPOSIT_MINIMUM_UNITS } from "../nowpayments/amount.js";
import { GATEWAY_ERROR } from "../../config/gateway.js";
import {
    apiBaseUrl,
    apiKey,
    ipnSecret,
    IPN_SIGNATURE_HEADER
} from "../nowpayments/config.js";
import { verifyNowPaymentsIpn }
    from "../nowpayments/signature.js";
import { decimalTokensToUnits }
    from "../nowpayments/amount.js";
import { GATEWAY_PROVIDER } from "./PaymentGateway.js";

/**
 * getStatus abort timeout (Step 160, 2026-12-18): the same 10 s
 * the NOWPayments client allows createPayment
 * (providers/nowpayments/client.js REQUEST_TIMEOUT_MS), so a
 * hung provider socket cannot hold a caller forever once this
 * is wired. NOWPAYMENTS_STATUS_TIMEOUT_MS overrides it; an
 * unset, non-numeric or non-positive value falls back to the
 * default, the SHUTDOWN_DRAIN_MS convention
 * (config/deployment.js resolveShutdownDrainMs).
 */
export const DEFAULT_STATUS_TIMEOUT_MS = 10_000;

export function resolveStatusTimeoutMs(env = process.env) {
    const raw = env.NOWPAYMENTS_STATUS_TIMEOUT_MS;
    if (raw === undefined || String(raw).trim() === "") {
        return DEFAULT_STATUS_TIMEOUT_MS;
    }
    const text = String(raw).trim();
    if (!/^\d+$/.test(text) || Number(text) <= 0) {
        return DEFAULT_STATUS_TIMEOUT_MS;
    }
    return Number(text);
}

export const PROVISIONAL_EXTERNAL_PREFIX = "np_pending_";

export function createNowPaymentsGateway({
    env = process.env,
    fetchImpl = globalThis.fetch,
    db = undefined,
    // Injectable for tests; production lazily imports the
    // canonical rail so pure verify/parse suites never bind
    // the application pool (DemoGateway discipline).
    openDeposit = null,
    networks = undefined
} = {}) {

    const effectiveNetworks = () => networks ??
        effectiveDepositNetworks(env, SUPPORTED_DEPOSIT_NETWORKS);

    return Object.freeze({

        provider: GATEWAY_PROVIDER.NOWPAYMENTS,
        demo: false,

        /**
         * Open a NOWPayments deposit. See header: canonical
         * intent rail, gateway row as idempotency receipt,
         * credit only via the signed IPN path.
         *
         * @returns {ok:true, topup, replayed, deposit, fees,
         *   sandbox} | {ok:false, reason, ...}
         */
        async createTopup({
            userId, amountUnits, idempotencyKey, network
        } = {}) {

            const allowed = effectiveNetworks();
            if (!depositRailEnabled(env) ||
                allowed.length === 0 ||
                apiKey(env) === null ||
                ipnSecret(env) === null) {
                return {
                    ok: false,
                    reason: GATEWAY_ERROR.NOWPAYMENTS_NOT_READY
                };
            }

            const chosenNetwork =
                typeof network === "string" &&
                network.trim() !== ""
                    ? network.trim().toUpperCase()
                    : allowed.length === 1
                        ? allowed[0]
                        : null;
            if (!chosenNetwork ||
                !allowed.includes(chosenNetwork)) {
                return {
                    ok: false,
                    reason: GATEWAY_ERROR.NETWORK_UNSUPPORTED,
                    supportedNetworks: [...allowed]
                };
            }

            if (!Number.isSafeInteger(amountUnits) ||
                amountUnits <= 0) {
                return {
                    ok: false,
                    reason: GATEWAY_ERROR.AMOUNT_INVALID
                };
            }
            if (amountUnits < DEPOSIT_MINIMUM_UNITS) {
                return {
                    ok: false,
                    reason: GATEWAY_ERROR.AMOUNT_TOO_SMALL,
                    minimumUnits: DEPOSIT_MINIMUM_UNITS
                };
            }
            const limits = depositLimits(env);
            if (!limits.maxConfigured) {
                return {
                    ok: false,
                    reason: GATEWAY_ERROR.NOWPAYMENTS_NOT_READY,
                    missing: ["DEPOSIT_MAX_NOT_CONFIGURED"]
                };
            }
            if (amountUnits > limits.maxUnits) {
                return {
                    ok: false,
                    reason: GATEWAY_ERROR.AMOUNT_TOO_LARGE,
                    maxUnits: limits.maxUnits
                };
            }

            const {
                openTopup, bindTopupPayment,
                failProvisionalTopup
            } = await import("./GatewayTopupService.js");

            const provisionalExternalId =
                PROVISIONAL_EXTERNAL_PREFIX +
                crypto.randomUUID().replaceAll("-", "");

            const opened = await openTopup({
                userId,
                provider: GATEWAY_PROVIDER.NOWPAYMENTS,
                externalId: provisionalExternalId,
                idempotencyKey,
                amountUnits,
                ...(db ? { db } : {})
            });

            if (opened.conflict || !opened.topup) {
                return {
                    ok: false,
                    reason: "IDEMPOTENCY_CONFLICT"
                };
            }

            const fees = describeMoneyFees(env).deposit;
            const sandbox = isSandboxMode(env);

            if (opened.replayed) {
                const existing = opened.topup;
                if (Number(existing.amount_units) !==
                    amountUnits) {
                    return {
                        ok: false,
                        reason: "IDEMPOTENCY_CONFLICT"
                    };
                }
                if (existing.status === "failed" ||
                    existing.status === "expired" ||
                    existing.status === "refunded") {
                    return {
                        ok: false,
                        reason: GATEWAY_ERROR.PROVIDER_REFUSED,
                        topup: existing,
                        replayed: true
                    };
                }
                if (existing.external_id.startsWith(
                    PROVISIONAL_EXTERNAL_PREFIX)) {
                    // First create is still in flight, or its
                    // outcome was indeterminate. Never open a
                    // second provider payment for this key.
                    return {
                        ok: false,
                        reason:
                            GATEWAY_ERROR.CREATION_IN_PROGRESS,
                        topup: existing,
                        replayed: true
                    };
                }
                return {
                    ok: true,
                    topup: existing,
                    replayed: true,
                    sandbox,
                    fees,
                    deposit: {
                        provider:
                            GATEWAY_PROVIDER.NOWPAYMENTS,
                        paymentId: existing.external_id,
                        network: existing.network,
                        payAddress: existing.pay_address,
                        payAmount: existing.pay_amount
                    }
                };
            }

            const open = openDeposit ??
                (await import(
                    "../../payments/DepositRailService.js"
                )).openDeposit;

            let outcome;
            try {
                outcome = await open(userId, {
                    amount: amountUnits,
                    currency: "USDT",
                    network: chosenNetwork
                }, {
                    env,
                    networks: allowed,
                    fetchImpl,
                    ...(db ? { pool: db } : {})
                });
            } catch (error) {
                // Unknown whether a payment exists: leave the
                // provisional row waiting for reconciliation.
                console.error(
                    "[gateway] deposit open indeterminate:",
                    error.message);
                return {
                    ok: false,
                    reason:
                        GATEWAY_ERROR.PROVIDER_INDETERMINATE,
                    topup: opened.topup
                };
            }

            if (!outcome.success) {
                if (outcome.reason ===
                    GATEWAY_ERROR.PROVIDER_INDETERMINATE) {
                    return {
                        ok: false,
                        reason: outcome.reason,
                        providerReason:
                            outcome.providerReason ?? null,
                        topup: opened.topup
                    };
                }
                // Deterministic refusal (provider refused,
                // intent refused): no payment exists to pay
                // to, so the provisional row is failed.
                const failed = await failProvisionalTopup({
                    topupId: opened.topup.id,
                    provisionalExternalId,
                    ...(db ? { db } : {})
                }).catch(() => null);
                return {
                    ok: false,
                    reason: outcome.reason,
                    providerReason:
                        outcome.providerReason ?? null,
                    ...(outcome.limit
                        ? { limit: outcome.limit }
                        : {}),
                    topup: failed ?? opened.topup
                };
            }

            const bound = await bindTopupPayment({
                topupId: opened.topup.id,
                provisionalExternalId,
                externalId: outcome.deposit.paymentId,
                network: outcome.deposit.network,
                payAddress: outcome.deposit.payAddress,
                payAmount: outcome.deposit.payAmount,
                depositIntentId: outcome.intent.id,
                ...(db ? { db } : {})
            });

            return {
                ok: true,
                topup: bound ?? opened.topup,
                replayed: false,
                sandbox,
                fees,
                deposit: outcome.deposit
            };
        },

        /**
         * Payment status check. Shape per NOWPayments docs:
         *   GET {apiBase}/v1/payment/{payment_id}
         *   header x-api-key: <NOWPAYMENTS_API_KEY>
         *   -> { payment_id, payment_status, actually_paid, ... }
         * TODO (switch-on step 4): verify this shape against the
         * sandbox API with a real sandbox key before relying on
         * it; today it refuses without a key and is only driven
         * by tests with an injected fetch.
         */
        async getStatus(topup) {
            const key = apiKey(env);
            if (key === null || !topup?.external_id) {
                return {
                    ok: false,
                    reason: GATEWAY_ERROR.NOWPAYMENTS_NOT_READY
                };
            }
            // Abort on timeout (Step 160): the timer covers the
            // body read too, and an abort lands in the same catch
            // as every other transport failure, so callers still
            // see exactly { ok: false, reason: STATUS_UNAVAILABLE }.
            const controller = new AbortController();
            const timer = setTimeout(
                () => controller.abort(),
                resolveStatusTimeoutMs(env));
            try {
                const response = await fetchImpl(
                    `${apiBaseUrl(env)}/v1/payment/` +
                    encodeURIComponent(topup.external_id),
                    {
                        headers: { "x-api-key": key },
                        signal: controller.signal
                    });
                if (!response || response.status !== 200) {
                    return { ok: false, reason: "STATUS_UNAVAILABLE" };
                }
                const body = await response.json();
                return typeof body?.payment_status === "string"
                    ? {
                        ok: true,
                        status: body.payment_status,
                        // Claimed shape, read defensively:
                        // absent fields stay null, never
                        // invented (sandbox run verifies).
                        payAddress:
                            typeof body.pay_address ===
                                "string"
                                ? body.pay_address
                                : null,
                        payAmount:
                            body.pay_amount === undefined ||
                            body.pay_amount === null
                                ? null
                                : String(body.pay_amount),
                        actuallyPaid:
                            body.actually_paid === undefined ||
                            body.actually_paid === null
                                ? null
                                : String(body.actually_paid)
                    }
                    : { ok: false, reason: "STATUS_UNAVAILABLE" };
            } catch {
                return { ok: false, reason: "STATUS_UNAVAILABLE" };
            } finally {
                clearTimeout(timer);
            }
        },

        /**
         * IPN verification: HMAC-SHA512 over recursively
         * key-sorted JSON, header x-nowpayments-sig, secret
         * NOWPAYMENTS_IPN_SECRET. Delegates to the existing
         * verifier; throws only when OUR secret is missing.
         */
        verifyWebhook(payload, headers = {}) {
            return verifyNowPaymentsIpn(
                payload,
                headers[IPN_SIGNATURE_HEADER],
                ipnSecret(env) ?? "");
        },

        /**
         * Normalise an IPN body. actually_paid is converted with
         * the existing exact decimal conversion; a value that
         * cannot convert exactly becomes amountUnits=null, which
         * the credit path treats as "no trusted amount": a
         * finished event with a null or different amount HOLDS
         * as AMOUNT_MISMATCH and credits nothing (2026-12-17
         * run43 - see GatewayTopupService), and operators
         * reconcile partially_paid by hand.
         */
        parseWebhook(payload) {
            if (!payload || typeof payload !== "object" ||
                payload.payment_id === undefined ||
                payload.payment_id === null ||
                typeof payload.payment_status !== "string") {
                return null;
            }
            const converted = payload.actually_paid === undefined
                ? { valid: false }
                : decimalTokensToUnits(
                    typeof payload.actually_paid === "number" &&
                    !Number.isSafeInteger(payload.actually_paid)
                        ? String(payload.actually_paid)
                        : payload.actually_paid);
            return {
                provider: GATEWAY_PROVIDER.NOWPAYMENTS,
                externalId: String(payload.payment_id),
                status: payload.payment_status,
                amountUnits: converted.valid
                    ? Number(converted.units)
                    : null,
                orderId: typeof payload.order_id === "string"
                    ? payload.order_id
                    : null
            };
        }

    });

}

export default createNowPaymentsGateway;
