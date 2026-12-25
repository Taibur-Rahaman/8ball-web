import express from "express";
import WalletService from "../services/WalletService.js";
import BonusWalletService from "../services/BonusWalletService.js";
import authenticate from "../middleware/authenticate.js";
import { devMoneyEndpointsEnabled } from "../config/environment.js";

const router = express.Router();

// ============================================================
// WALLET ROUTES - ACCESS CONTROL
// ============================================================
//
// This router previously had NO authentication of any kind. Every
// endpoint below took a user id straight out of the URL or body,
// so an unauthenticated caller could read any player's balance and
// full ledger, lock their funds, credit or debit them, and settle
// a real match while naming themselves the winner.
//
// Nothing in the client ever called these - grep for "api/wallet"
// across src/ finds only the mount point - so hardening them
// breaks no legitimate caller.
//
// Two rules now apply:
//
//   1. Identity comes from req.userId, set by the verified bearer
//      token. Never from req.params or req.body.
//   2. Anything that MOVES money is development-only. It responds
//      ONLY when NODE_ENV is exactly "development" or "test"
//      (CP532A). Unset, "production" or any other value -> 404.
//
// The real money paths are matchmaking (lock) and the authoritative
// game-over settlement. Neither goes through this router.

// Snapshotted at module load, so mutating process.env at runtime
// cannot open it later.
const DEV_MONEY_ENDPOINTS = devMoneyEndpointsEnabled(process.env.NODE_ENV);

/**
 * Hard block for dev/test endpoints.
 *
 * Deliberately a 404, not a 403: an endpoint that does not exist
 * outside development should not advertise itself.
 */
function devOnly(req, res, next) {

    if (!DEV_MONEY_ENDPOINTS) {

        return res.status(404).json({
            success: false,
            message: "Not found."
        });

    }

    return next();

}

/**
 * Rejects a URL user id that is not the authenticated user.
 *
 * Kept only so existing dev tooling that hard-codes /:userId does
 * not silently break. New code should use /me.
 */
function ownUserOnly(req, res, next) {

    if (req.params.userId !== req.userId) {

        return res.status(403).json({
            success: false,
            message: "You may only access your own wallet."
        });

    }

    return next();

}

// ============================================================
// SECURE ENDPOINTS - the ones a real client should use
// ============================================================
//
// Declared BEFORE /:userId. Express matches in order, and
// "/me" would otherwise be captured as a userId parameter.

router.get("/me", authenticate, async (req, res) => {

    try {

        // req.userId only - there is no way for a caller to name
        // a different wallet on this route.
        const wallet =
            await WalletService.getWallet(req.userId);

        if (!wallet) {

            return res.status(404).json({
                success: false,
                message: "Wallet not found."
            });

        }

        // Step411: cash vs bonus, withdrawable = cash only.
        const balances = await BonusWalletService.balances(req.userId)
            .catch(() => null);
        res.json({ success: true, wallet, balances });

    } catch (error) {

        console.error(error);

        res.status(500).json({
            success: false,
            message: "Failed to get wallet."
        });

    }

});

router.get("/me/transactions", authenticate, async (req, res) => {

    try {

        const transactions =
            await WalletService.getTransactions(req.userId);

        res.json({
            success: true,
            transactions
        });

    } catch (error) {

        console.error(error);

        res.status(500).json({
            success: false,
            message: "Failed to get transactions."
        });

    }

});

// ============================================================
// GET WALLET
// ============================================================

router.get("/:userId", authenticate, ownUserOnly, async (req, res) => {

    try {

        const { userId } = req.params;

        const wallet =
            await WalletService.getWallet(userId);

        if (!wallet) {

            return res.status(404).json({
                success: false,
                message: "Wallet not found."
            });

        }

        res.json({
            success: true,
            wallet
        });

    } catch (error) {

        console.error(error);

        res.status(500).json({
            success: false,
            message: "Failed to get wallet."
        });

    }

});


// ============================================================
// CREATE WALLET
// ============================================================

router.post("/:userId/create", devOnly, authenticate, ownUserOnly, async (req, res) => {

    try {

        const { userId } = req.params;

        const wallet =
            await WalletService.createWallet(userId);

        res.json({
            success: true,
            wallet
        });

    } catch (error) {

        console.error(error);

        res.status(500).json({
            success: false,
            message: "Failed to create wallet."
        });

    }

});


// ============================================================
// DEVELOPMENT TEST CREDIT
// ============================================================

router.post("/:userId/test-credit", devOnly, authenticate, ownUserOnly, async (req, res) => {

    try {

        const { userId } = req.params;
        const { amount } = req.body;

        if (!Number.isInteger(amount) || amount <= 0) {

            return res.status(400).json({
                success: false,
                message:
                    "Amount must be a positive integer."
            });

        }

        const wallet =
            await WalletService.credit(
                userId,
                amount,
                "DEPOSIT",
                null,
                "Development test credit"
            );

        res.json({
            success: true,
            wallet
        });

    } catch (error) {

        console.error(error);

        res.status(400).json({
            success: false,
            message: error.message
        });

    }

});


// ============================================================
// DEVELOPMENT TEST DEBIT
// ============================================================

router.post("/:userId/test-debit", devOnly, authenticate, ownUserOnly, async (req, res) => {

    try {

        const { userId } = req.params;
        const { amount } = req.body;

        if (!Number.isInteger(amount) || amount <= 0) {

            return res.status(400).json({
                success: false,
                message:
                    "Amount must be a positive integer."
            });

        }

        const wallet =
            await WalletService.debit(
                userId,
                amount,
                "PURCHASE",
                null,
                "Development test debit"
            );

        res.json({
            success: true,
            wallet
        });

    } catch (error) {

        console.error(error);

        res.status(400).json({
            success: false,
            message: error.message
        });

    }

});


// ============================================================
// DEVELOPMENT LOCK FUNDS
// ============================================================

router.post("/:userId/test-lock", devOnly, authenticate, ownUserOnly, async (req, res) => {

    try {

        const { userId } = req.params;
        const { amount, matchId } = req.body;

        if (!Number.isInteger(amount) || amount <= 0) {

            return res.status(400).json({
                success: false,
                message:
                    "Amount must be a positive integer."
            });

        }

        if (!matchId) {

            return res.status(400).json({
                success: false,
                message: "matchId is required."
            });

        }

        const result =
            await WalletService.lockFunds(
                userId,
                amount,
                matchId
            );

        res.json({
            success: true,
            wallet: result
        });

    } catch (error) {

        console.error(error);

        res.status(400).json({
            success: false,
            message: error.message
        });

    }

});


// ============================================================
// TRANSACTION HISTORY
// ============================================================

router.get("/:userId/transactions", authenticate, ownUserOnly, async (req, res) => {

    try {

        const { userId } = req.params;

        const transactions =
            await WalletService.getTransactions(
                userId
            );

        res.json({
            success: true,
            transactions
        });

    } catch (error) {

        console.error(error);

        res.status(500).json({
            success: false,
            message:
                "Failed to get transactions."
        });

    }

});


// ============================================================
// DEVELOPMENT TEST — SETTLE 1v1 MATCH
// ============================================================

//
// DEV-ONLY FIXTURE TOOL. It remains able to name a winner, which
// is exactly what makes it useful for seeding settled matches in
// development and exactly what makes it unacceptable in
// production. Three independent things now have to fail before it
// can move a coin:
//
//   1. devOnly       - 404 whenever NODE_ENV=production, which
//                      `npm start` now guarantees.
//   2. participation - the caller must be a player in the match
//                      they are settling. An authenticated
//                      stranger can no longer settle other
//                      people's games.
//   3. status guard  - MatchSettlementService refuses anything
//                      that is not PLAYING, inside its own
//                      transaction under the match row lock.
//
// (2) does NOT make this safe on its own, and is not meant to: a
// participant naming themselves winner mid-match was the 17.9
// exploit, and what actually stops it is (1) plus (3). It is
// defence in depth - the layer that still holds if someone
// forgets to arm the environment.

router.post("/test-settle", devOnly, authenticate, async (req, res) => {

    try {

        const {
            matchId,
            winnerUserId
        } = req.body;

        if (!matchId) {

            return res.status(400).json({
                success: false,
                message: "matchId is required."
            });

        }

        if (!winnerUserId) {

            return res.status(400).json({
                success: false,
                message: "winnerUserId is required."
            });

        }

        const MatchService =
            (
                await import("../services/MatchService.js")
            ).default;

        // Participation is resolved from req.userId - the
        // verified bearer token - never from the body.
        const players =
            await MatchService.getPlayers(matchId);

        const isParticipant =
            players.some(
                (player) => player.user_id === req.userId
            );

        if (!isParticipant) {

            // 403, not 404: the caller is authenticated and the
            // endpoint exists in this environment. Hiding it here
            // would only obscure a developer's own mistake, and
            // the production concealment is devOnly's job.
            return res.status(403).json({
                success: false,
                message:
                    "You may only settle a match you played in."
            });

        }

        const MatchSettlementService =
            (
                await import(
                    "../services/MatchSettlementService.js"
                )
            ).default;

        const result =
            await MatchSettlementService.settleMatch(
                matchId,
                winnerUserId
            );

        res.json(result);

    } catch (error) {

        console.error(error);

        res.status(400).json({
            success: false,
            message: error.message
        });

    }

});



// ============================================================
// DEVELOPMENT TEST — REFUND ESCROW
// ============================================================

//
// DEV-ONLY FIXTURE TOOL, and the narrowest of the two. It can now
// only unwind YOUR OWN escrow on a match that is WAITING or
// CANCELLED.
//
// The authorization is not implemented here. It lives inside
// EscrowService.refund(), under the match and escrow row locks,
// because a check performed in this handler would read rows that
// can change before the write lands. This route's only job is to
// pass the authenticated identity down; it cannot omit it,
// because the service throws without an actorUserId.
//
// The real refund paths - matchmaking:cancel and the stale-match
// reaper - go through MatchmakingService.cancelWaitingMatch() and
// are completely untouched by this.

router.post("/test-refund", devOnly, authenticate, async (req, res) => {

    try {

        const {
            escrowId,
            referenceId
        } = req.body;

        if (!escrowId) {

            return res.status(400).json({
                success: false,
                message: "escrowId is required."
            });

        }

        const EscrowService =
            (
                await import(
                    "../wallet/EscrowService.js"
                )
            ).default;

        const result =
            await EscrowService.refund(
                escrowId,
                referenceId || null,

                // req.userId only. A body-supplied actor would
                // reopen the exact hole this closes.
                { actorUserId: req.userId }
            );

        res.json(result);

    } catch (error) {

        console.error(error);

        res.status(400).json({
            success: false,
            message: error.message
        });

    }

});

export default router;