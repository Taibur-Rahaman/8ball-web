// ============================================================
// NOWPAYMENTS GATEWAY (STUB) - Wave24-C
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
// ---- THE SMALL CHANGE THAT TURNS THIS ON LATER ----
//
//   1. Set env (names only; values are Sir's, never in source):
//        PAYMENT_GATEWAY=nowpayments
//        NOWPAYMENTS_API_KEY=...
//        NOWPAYMENTS_IPN_SECRET=...
//        NOWPAYMENTS_ENV=sandbox|live   (existing switch)
//        NOWPAYMENTS_IPN_CALLBACK_URL=https://<host>/api/payments/gateway/webhook/nowpayments
//      and unset DEMO_TOPUP_ENABLED.
//   2. Sir decides a network and it is added to
//      SUPPORTED_DEPOSIT_NETWORKS (config/deposits.js) - the
//      existing activation gate in client.createPayment then
//      stops refusing. Nothing in this file changes for that.
//   3. In createTopup below, replace the NOT_READY refusal with
//      the marked TODO call to client.createPayment and store
//      the returned payment_id as external_id (the row is
//      already opened first, so a provider failure leaves a
//      waiting topup that expires, never a credit).
//   4. Verify getStatus against the live/sandbox API shape
//      (marked TODO) and run one sandbox payment end to end:
//      create -> IPN confirming/confirmed (no credit) ->
//      IPN finished (credit once) -> redelivered IPN (duplicate).
//
// Webhook verification and parsing below are NOT stubs: they use
// the existing HMAC-SHA512 sorted-JSON IPN verifier and the
// existing amount conversion, and they are exercised by tests
// with dummy secrets. Only the outbound create/status calls wait
// on real keys.

import { SUPPORTED_DEPOSIT_NETWORKS }
    from "../../config/deposits.js";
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

export function createNowPaymentsGateway({
    env = process.env,
    fetchImpl = globalThis.fetch
} = {}) {

    return Object.freeze({

        provider: GATEWAY_PROVIDER.NOWPAYMENTS,
        demo: false,

        /**
         * TODO (switch-on step 3): open the gateway_topups row
         * first (openTopup with a provisional external_id), then
         *   const created = await createPayment(
         *       { amountUnits, network, orderId: topup.id },
         *       { env, fetchImpl });
         * from ../nowpayments/client.js, store created.paymentId
         * as external_id, and return the pay address/amount for
         * the UI. Until Sir's decision + keys, this refuses
         * BEFORE any socket: the allowlist check is the same one
         * client.createPayment enforces.
         */
        async createTopup() {
            if (SUPPORTED_DEPOSIT_NETWORKS.length === 0 ||
                apiKey(env) === null ||
                ipnSecret(env) === null) {
                return {
                    ok: false,
                    reason: GATEWAY_ERROR.NOWPAYMENTS_NOT_READY
                };
            }
            // Allowlist + keys present but the TODO above not yet
            // done: still refuse rather than half-open a rail.
            return {
                ok: false,
                reason: GATEWAY_ERROR.NOWPAYMENTS_NOT_READY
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
                    ? { ok: true, status: body.payment_status }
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
