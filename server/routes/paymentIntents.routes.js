import express from "express";

import authenticate from "../middleware/authenticate.js";
import {
    INTENT_ERROR
} from "../payments/DepositIntentService.js";
import {
    openDeposit as realOpenDeposit,
    describeDeposit,
    listDeposits,
    RAIL_ERROR
} from "../payments/DepositRailService.js";
import {
    describeDepositPosture,
    DEPOSITS_UNAVAILABLE
} from "../config/deposits.js";

import {
    requireRealMoneyEligibility
} from "../compliance/EligibilityService.js";

import { MONEY_ACTION } from "../compliance/ComplianceModel.js";
import { sandboxComplianceBypass }
    from "../config/moneyRails.js";

// ============================================================
// DEPOSIT INTENTS - AUTHENTICATED, USER-BOUND
// ============================================================
//
// The only way a deposit reference comes into existence, and the
// only place a beneficiary is ever chosen.
//
// ---- THE BENEFICIARY IS THE TOKEN, NOT THE BODY ----
// openDeposit() is called with req.userId, which
// authenticate.js:21 set from a verified bearer token, and
// DepositRailService forwards that same userId to createIntent().
// The request body is passed as a SEPARATE argument and reaches
// only the amount, currency and network validators. There is no
// code path here by which request JSON can name a user, and no
// branch that reads req.body.userId, .walletId, .email or
// .username.
//
// ---- THIS MOVES NO MONEY ----
// It imports no wallet module. Creating an intent is a statement
// of intent to pay; nothing here changes a balance, writes a
// ledger row or touches an escrow.
//
// ---- WHY IT IS NOT devOnly ----
// It is a real player-facing endpoint, like tournament
// registration. Its gate is authentication, not the environment.
//
// ---- RATE LIMITING ----
// Deliberately NOT the rateLimit middleware. That keys on req.ip
// (rateLimit.js:192) and holds counters in one process's memory
// (rateLimit.js:12), so it can express neither "per authenticated
// user" nor anything that survives a second instance. The
// approved limit - 5 creations per user per 10 minutes - is
// counted in the database inside the same transaction that takes
// the user's lock. See DepositIntentService.createIntent.

/**
 * Build the deposit-intent router.
 *
 * ---- WHY A FACTORY (13 Dec 2026, NETWORK_UNSUPPORTED fix) ----
 *
 * The production router is built with no argument, so it calls
 * the real openDeposit against the real allowlist and the real
 * provider - exactly as before. A test builds one with an
 * openDeposit that carries the test allowlist and a stand-in
 * provider (see server/tests/support/fakeDepositProvider.js), so
 * the HTTP intent path is exercisable without activating a real
 * chain or a live provider. The factory changes nothing about
 * what the route does: authentication, the compliance boundary,
 * the posture gate and the response shape are the same function
 * either way. This mirrors createChallengeRouter, which takes
 * its service the same way for the same reason.
 *
 * @param {object} [deps]
 * @param {Function} [deps.openDeposit] deposit opener; defaults
 *   to the production DepositRailService.openDeposit. The
 *   parameter deliberately shadows the import under the same
 *   name, so the call site below stays `openDeposit(` and the
 *   ordering pins that read this file (the posture refusal must
 *   precede the opening call) keep working verbatim.
 */
export function createPaymentIntentsRouter(deps = {}) {

    const openDeposit = deps.openDeposit ?? realOpenDeposit;

    const router = express.Router();

    router.post("/intents", authenticate, async (req, res) => {

        // ---- CP222: THE COMPLIANCE BOUNDARY ----
        //
        // Before anything else this handler does, and before any
        // row is written. The user id comes from the authenticated
        // session; nothing about compliance is read from the
        // request.
        //
        // 503, like the capability gate beside it: no approved
        // compliance policy exists, so the platform cannot decide
        // that ANY account is eligible. That is a fact about the
        // product, not about this caller.
        //
        // `reasons` carries client-safe codes only - no screening
        // result, no provider, no reviewer, no PII.
        // Step 406: triple-gated sandbox bypass (fake USDT,
        // sandbox mode only). Live mode can never take it.
        const eligibility =
            sandboxComplianceBypass(process.env, "deposit")
                ? { allowed: true, reasons: [] }
                : await requireRealMoneyEligibility(
                    req.userId, MONEY_ACTION.DEPOSIT_INTENT);

        if (!eligibility.allowed) {

            return res.status(503).json({
                success: false,
                error: "COMPLIANCE_NOT_AVAILABLE",
                reasons: eligibility.reasons
            });

        }

        // ---- CP217: THE GATE COMES BEFORE THE DATABASE ----
        //
        // Returned BEFORE createIntent is called, so a refused request
        // writes no row at all. That ordering is the whole point:
        // Phase 12's rule is that a refusal must not leave behind a
        // deposit intent which could later become an accidental
        // credit, and an intent created and then apologised for is
        // exactly such a row - live for its full TTL, consumable by
        // any authenticated event that quotes its reference.
        //
        // 503, not 403: the capability is absent, not forbidden to
        // this caller. Nothing about the user decides this.
        const posture = describeDepositPosture();

        if (!posture.creationAllowed) {

            // `missing` names WHICH prerequisite is absent. It carries
            // no secret, no provider credential and no address - the
            // four values it can hold are fixed strings in
            // config/deposits.js.
            return res.status(503).json({
                success: false,
                error: DEPOSITS_UNAVAILABLE,
                missing: posture.missing
            });

        }

        try {

            // req.userId FIRST and separately. The body never gets a
            // vote on whose intent this is.
            const outcome = await openDeposit(req.userId, req.body);

            if (!outcome.success) {

                const status =
                    outcome.reason === INTENT_ERROR.RATE_LIMITED
                        ? 429
                        : outcome.reason ===
                            INTENT_ERROR.TOO_MANY_ACTIVE_INTENTS ||
                          outcome.reason ===
                            INTENT_ERROR.DEPOSIT_LIMIT_REACHED
                            ? 409
                            : outcome.reason ===
                                INTENT_ERROR.WALLET_NOT_FOUND
                                ? 404
                                : outcome.reason ===
                                    RAIL_ERROR.PROVIDER_REFUSED ||
                                  outcome.reason ===
                                    RAIL_ERROR.PROVIDER_INDETERMINATE
                                    ? 502
                                    : 400;

                // A refusal under the player's own deposit limit also
                // says where they stand against it - their own limit,
                // used and remaining amounts and when it resets - so the
                // screen can explain it in figures instead of guessing.
                return res.status(status).json({
                    success: false,
                    error: outcome.reason,
                    ...(outcome.reason === INTENT_ERROR.DEPOSIT_LIMIT_REACHED &&
                        outcome.limit
                        ? { limit: outcome.limit }
                        : {})
                });

            }

            // ---- THE ONLY TIME THE PLAINTEXT IS EVER RETURNED ----
            //
            // Only the hash was stored, so this response is the sole
            // copy the user will ever receive. It is not recoverable
            // afterwards by anyone, including this server.
            return res.status(201).json({
                success: true,
                reference: outcome.reference,
                intentId: outcome.intent.id,
                amount: String(outcome.intent.amount),
                currency: outcome.intent.currency,
                status: outcome.intent.status,
                expiresAt: outcome.intent.expires_at,
                deposit: outcome.deposit
            });

        } catch (error) {

            // The reference, the body and the PostgreSQL detail all
            // stay out of this line. Only the failure is reported.
            console.error(
                "[payments] intent creation failed:", error.message);

            return res.status(500).json({
                success: false, error: "INTENT_CREATION_FAILED"
            });

        }

    });


    // Step506 defect8: own deposit history (incl. expired
    // sandbox intents, which have no ledger row).
    router.get("/intents", authenticate, async (req, res) => {
        try {
            const deposits = await listDeposits(req.userId, {
                limit: req.query.limit
            });
            return res.json({ success: true, deposits });
        } catch (error) {
            console.error(
                "[payments] deposit list failed:", error.message);
            return res.status(500).json({
                success: false, error: "INTENT_LIST_FAILED"
            });
        }
    });

    router.get("/intents/:id", authenticate, async (req, res) => {

        try {
            const described = await describeDeposit(
                req.userId, req.params.id);
            if (!described) {
                return res.status(404).json({
                    success: false, error: "NOT_FOUND"
                });
            }
            return res.json({ success: true, ...described });
        } catch (error) {
            console.error(
                "[payments] intent lookup failed:", error.message);
            return res.status(500).json({
                success: false, error: "INTENT_LOOKUP_FAILED"
            });
        }

    });

    return router;

}

const router = createPaymentIntentsRouter();

export default router;
