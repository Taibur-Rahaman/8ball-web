// ============================================================
// DEMO GATEWAY - Wave24-C (Sir, 2026-12-17: "demo gateway বানাও,
// locally topup + সব check")
// ============================================================
//
// A clearly-labelled DEMO topup gateway for local / staging-demo
// checking. It implements the same PaymentGateway interface as
// NowPaymentsGateway and drives the SAME webhook -> credit path,
// so what Sir verifies here is the flow NOWPayments will run.
//
// ---- HOW A DEMO TOPUP COMPLETES ----
//
//   1. createTopup opens a gateway_topups row (provider DEMO,
//      status waiting). No balance moves.
//   2. The owner explicitly confirms / fails / expires it from
//      the wallet UI (authenticated, own topup only). The server
//      then builds a webhook payload, SIGNS it, and runs it
//      through the identical verify + apply path an external
//      webhook takes. The secret never reaches the client.
//   3. "finished" credits once (GatewayTopupService); a repeated
//      confirm/webhook is a duplicate no-op; failed/expired
//      never credit.
//
// ---- THE SIGNING SECRET ----
//
// DEMO_GATEWAY_WEBHOOK_SECRET when set. When unset, a random
// per-process secret is generated: the internal confirm still
// works, an external caller cannot forge a demo webhook (they
// do not know the secret), and a restart simply invalidates
// signatures nobody legitimate is holding. There is deliberately
// NO default secret string in source - a known default would be
// a forgeable webhook on any deployment that forgot to set one.
// Scheme: HMAC-SHA512 over recursively key-sorted JSON, the same
// canonicalisation NOWPayments IPN uses, so the verify code path
// is shared rather than imitated.
//
// ---- GATING ----
//
// This module assumes the caller already checked
// describeGatewayPosture().demoEnabled (PAYMENT_GATEWAY=demo AND
// DEMO_TOPUP_ENABLED=true). The route enforces it on every
// request; nothing here opens on its own. Ledger rows say
// DEMO_TOPUP / provider DEMO / "no real money" forever, so demo
// balance is always distinguishable from a real deposit.

import crypto from "node:crypto";

import {
    createNowPaymentsIpnSignature,
    verifyNowPaymentsIpn
} from "../nowpayments/signature.js";
import { GATEWAY_PROVIDER, TOPUP_STATUS }
    from "./PaymentGateway.js";
// GatewayTopupService is imported lazily inside the methods:
// it binds the application pool at module load, and suites that
// import this gateway for its pure verify/parse shape must not
// bind a pool before redirecting to their scratch database
// (the CP399 tripwire discipline).

export const DEMO_SIGNATURE_HEADER = "x-demo-gateway-sig";

let processSecret = null;

function demoSecret(env = process.env) {
    const configured = env.DEMO_GATEWAY_WEBHOOK_SECRET;
    if (typeof configured === "string" &&
        configured.trim() !== "") {
        return configured;
    }
    if (processSecret === null) {
        processSecret = crypto.randomBytes(32).toString("hex");
    }
    return processSecret;
}

export function createDemoGateway({ env = process.env, db } = {}) {

    return Object.freeze({

        provider: GATEWAY_PROVIDER.DEMO,
        demo: true,

        async createTopup({ userId, amountUnits, idempotencyKey }) {
            const { openTopup } =
                await import("./GatewayTopupService.js");
            const externalId =
                "demo_" + crypto.randomUUID().replaceAll("-", "");
            const { topup, replayed, conflict } = await openTopup({
                userId,
                provider: GATEWAY_PROVIDER.DEMO,
                externalId,
                idempotencyKey,
                amountUnits,
                ...(db ? { db } : {})
            });
            if (conflict || !topup) {
                return { ok: false, reason: "IDEMPOTENCY_CONFLICT" };
            }
            return { ok: true, topup, replayed };
        },

        async getStatus(topup) {
            const { getOwnedTopup } =
                await import("./GatewayTopupService.js");
            // The demo provider's word is the row itself: there is
            // no external system to ask. (NOWPayments asks its API.)
            const row = topup?.id
                ? await getOwnedTopup(
                    topup.user_id, topup.id, db)
                : topup;
            return row
                ? { ok: true, status: row.status }
                : { ok: false, reason: "TOPUP_NOT_FOUND" };
        },

        verifyWebhook(payload, headers = {}) {
            return verifyNowPaymentsIpn(
                payload,
                headers[DEMO_SIGNATURE_HEADER],
                demoSecret(env));
        },

        parseWebhook(payload) {
            if (!payload || typeof payload !== "object" ||
                typeof payload.external_id !== "string" ||
                typeof payload.status !== "string") {
                return null;
            }
            return {
                provider: GATEWAY_PROVIDER.DEMO,
                externalId: payload.external_id,
                status: payload.status,
                amountUnits:
                    Number.isSafeInteger(payload.amount_units)
                        ? payload.amount_units
                        : null
            };
        },

        /**
         * Build + sign the webhook event for an explicit demo
         * action ("finished" | "failed" | "expired"). Server-side
         * only; the route feeds the result through the same
         * verify/parse/apply path as an external delivery, so a
         * repeat confirm proves the duplicate guard, not a
         * shortcut around it.
         */
        signedEvent(topup, status) {
            const payload = {
                external_id: topup.external_id,
                status,
                amount_units: Number(topup.amount_units),
                demo: true
            };
            return {
                payload,
                headers: {
                    [DEMO_SIGNATURE_HEADER]:
                        createNowPaymentsIpnSignature(
                            payload, demoSecret(env))
                }
            };
        },

        /** Demo actions the UI may ask for, by name. */
        actions: Object.freeze({
            confirm: TOPUP_STATUS.FINISHED,
            fail: TOPUP_STATUS.FAILED,
            expire: TOPUP_STATUS.EXPIRED
        })

    });

}

export default createDemoGateway;
