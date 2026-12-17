import express from "express";

import authenticate from "../middleware/authenticate.js";
import {
    describeGatewayPosture,
    GATEWAY_ERROR,
    GATEWAY_NAME
} from "../config/gateway.js";
import { resolveGateway }
    from "../providers/gateway/index.js";
import {
    isValidIdempotencyKey
} from "../providers/gateway/PaymentGateway.js";
import {
    applyGatewayEvent,
    getOwnedTopup,
    toPublicTopup
} from "../providers/gateway/GatewayTopupService.js";

// ============================================================
// GATEWAY TOPUPS - Wave24-C
// ============================================================
//
// Mounted at /api/payments/gateway. One surface for whichever
// gateway the config switch selects:
//
//   GET  /posture                 what is enabled (booleans only)
//   POST /topups                  open a topup (auth, own wallet)
//   GET  /topups/:id              own topup status (auth)
//   POST /topups/:id/demo-action  DEMO only: confirm|fail|expire
//                                 own topup; server signs a webhook
//                                 event and runs the webhook path
//   POST /webhook/:provider       provider IPN (demo|nowpayments),
//                                 signature-verified, idempotent
//
// ---- GATING ----
//
// Switch off (or demo selected without DEMO_TOPUP_ENABLED=true):
// every route answers 404, like the devOnly money endpoints - a
// gateway that is not enabled does not advertise itself.
// NOWPayments selected: posture/webhook shape are live, create
// answers 503 NOWPAYMENTS_NOT_READY until Sir's switch-on steps
// (see NowPaymentsGateway.js). The real-deposit allowlist, the
// compliance boundary on /api/payments/intents, and payouts are
// untouched by everything here.
//
// ---- BENEFICIARY ----
//
// req.userId from the verified token, never the body - the same
// rule as paymentIntents.routes.js.

export function createGatewayTopupRouter(deps = {}) {

    const router = express.Router();
    const env = deps.env ?? process.env;
    const gatewayFor = deps.resolveGateway ??
        (() => resolveGateway(env, deps));

    const posture = () => describeGatewayPosture(env);

    /** 404 unless a gateway is actually selected/enabled. */
    function requireGateway(req, res, next) {
        const gateway = gatewayFor();
        if (!gateway) {
            return res.status(404).json({
                success: false, error: "NOT_FOUND"
            });
        }
        req.gateway = gateway;
        return next();
    }

    router.get("/posture", (req, res) => {
        const p = posture();
        // Booleans + the gateway name only. No secrets, no
        // network names, nothing about how a rail would work.
        return res.json({
            success: true,
            gateway: p.gateway,
            demoTopupEnabled: p.demoEnabled,
            creationAllowed: p.creationAllowed
        });
    });

    router.post("/topups", requireGateway, authenticate,
        async (req, res) => {

            const p = posture();
            const amountUnits = req.body?.amountUnits;
            const idempotencyKey = req.body?.idempotencyKey;

            if (!Number.isSafeInteger(amountUnits) ||
                amountUnits <= 0) {
                return res.status(400).json({
                    success: false,
                    error: GATEWAY_ERROR.AMOUNT_INVALID
                });
            }

            if (!isValidIdempotencyKey(idempotencyKey)) {
                return res.status(400).json({
                    success: false,
                    error: GATEWAY_ERROR.IDEMPOTENCY_KEY_REQUIRED
                });
            }

            if (p.demoEnabled &&
                amountUnits > p.demoMaxUnits) {
                return res.status(400).json({
                    success: false,
                    error: GATEWAY_ERROR.AMOUNT_TOO_LARGE,
                    demoMaxUnits: p.demoMaxUnits
                });
            }

            try {
                const outcome = await req.gateway.createTopup({
                    userId: req.userId,
                    amountUnits,
                    idempotencyKey: idempotencyKey.trim()
                });

                if (!outcome.ok) {
                    const status =
                        outcome.reason ===
                            GATEWAY_ERROR.NOWPAYMENTS_NOT_READY
                            ? 503
                            : outcome.reason ===
                                "IDEMPOTENCY_CONFLICT"
                                ? 409
                                : 400;
                    return res.status(status).json({
                        success: false, error: outcome.reason
                    });
                }

                return res.status(outcome.replayed ? 200 : 201)
                    .json({
                        success: true,
                        replayed: outcome.replayed === true,
                        topup: toPublicTopup(outcome.topup)
                    });

            } catch (error) {
                console.error(
                    "[gateway] topup creation failed:",
                    error.message);
                return res.status(500).json({
                    success: false, error: "TOPUP_CREATION_FAILED"
                });
            }

        });

    router.get("/topups/:id", requireGateway, authenticate,
        async (req, res) => {
            try {
                const topup = await getOwnedTopup(
                    req.userId, req.params.id, deps.db);
                if (!topup) {
                    return res.status(404).json({
                        success: false,
                        error: GATEWAY_ERROR.TOPUP_NOT_FOUND
                    });
                }
                return res.json({
                    success: true,
                    topup: toPublicTopup(topup)
                });
            } catch (error) {
                console.error(
                    "[gateway] topup lookup failed:",
                    error.message);
                return res.status(500).json({
                    success: false, error: "TOPUP_LOOKUP_FAILED"
                });
            }
        });

    /**
     * DEMO ONLY. The owner asks the demo gateway to finish /
     * fail / expire their own topup. The server signs the event
     * and runs verify -> parse -> apply, exactly as an external
     * webhook delivery would, so the duplicate and no-credit
     * guards proven here are the real ones.
     */
    router.post("/topups/:id/demo-action", requireGateway,
        authenticate, async (req, res) => {

            if (!posture().demoEnabled ||
                typeof req.gateway.signedEvent !== "function") {
                return res.status(404).json({
                    success: false, error: "NOT_FOUND"
                });
            }

            const status = req.gateway.actions?.[req.body?.action];
            if (!status) {
                return res.status(400).json({
                    success: false, error: "ACTION_INVALID"
                });
            }

            try {
                const topup = await getOwnedTopup(
                    req.userId, req.params.id, deps.db);
                if (!topup) {
                    return res.status(404).json({
                        success: false,
                        error: GATEWAY_ERROR.TOPUP_NOT_FOUND
                    });
                }

                const { payload, headers } =
                    req.gateway.signedEvent(topup, status);

                const result = await deliverWebhook(
                    req.gateway, payload, headers, deps.db);

                return res.status(result.httpStatus).json(
                    result.body);

            } catch (error) {
                console.error(
                    "[gateway] demo action failed:",
                    error.message);
                return res.status(500).json({
                    success: false, error: "DEMO_ACTION_FAILED"
                });
            }

        });

    /**
     * Provider webhook / IPN. No user auth: the signature is the
     * credential. The provider in the path must match the
     * selected gateway - a demo signature can never be presented
     * as NOWPayments or the reverse.
     */
    router.post("/webhook/:provider", requireGateway,
        async (req, res) => {

            const expected = posture().gateway;
            if (req.params.provider !== expected ||
                (expected !== GATEWAY_NAME.DEMO &&
                 expected !== GATEWAY_NAME.NOWPAYMENTS)) {
                return res.status(404).json({
                    success: false, error: "NOT_FOUND"
                });
            }

            try {
                const result = await deliverWebhook(
                    req.gateway, req.body, req.headers, deps.db);
                return res.status(result.httpStatus)
                    .json(result.body);
            } catch (error) {
                // A missing OUR secret throws in the verifier:
                // that is misconfiguration, answered 503 without
                // detail, and nothing is ingested unverified.
                console.error(
                    "[gateway] webhook failed:", error.message);
                return res.status(503).json({
                    success: false, error: "WEBHOOK_UNAVAILABLE"
                });
            }

        });

    return router;

}

/**
 * The single webhook pipeline: verify -> parse -> apply.
 * Shared by the external IPN route and the demo-action route.
 */
async function deliverWebhook(gateway, payload, headers, db) {

    if (!gateway.verifyWebhook(payload, headers)) {
        return {
            httpStatus: 401,
            body: {
                success: false,
                error: GATEWAY_ERROR.SIGNATURE_INVALID
            }
        };
    }

    const event = gateway.parseWebhook(payload);
    if (!event) {
        return {
            httpStatus: 400,
            body: { success: false, error: "EVENT_INVALID" }
        };
    }

    const result = await applyGatewayEvent(event, db);

    if (result.outcome === "NOT_FOUND") {
        return {
            httpStatus: 404,
            body: {
                success: false,
                error: GATEWAY_ERROR.TOPUP_NOT_FOUND
            }
        };
    }

    if (result.outcome === "AMOUNT_MISMATCH") {
        // 200 so the provider stops retrying a payment we have
        // recorded and held; the outcome names the hold.
        return {
            httpStatus: 200,
            body: {
                success: true,
                outcome: result.outcome,
                topup: toPublicTopup(result.topup)
            }
        };
    }

    return {
        httpStatus: 200,
        body: {
            success: true,
            outcome: result.outcome,
            topup: toPublicTopup(result.topup),
            ...(result.wallet
                ? {
                    wallet: {
                        available_balance:
                            result.wallet.available_balance,
                        locked_balance:
                            result.wallet.locked_balance,
                        currency: result.wallet.currency
                    }
                }
                : {})
        }
    };

}

const router = createGatewayTopupRouter();

export default router;
