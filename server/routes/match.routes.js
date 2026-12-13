import {
    isAllowedEntryFee,
    allowedEntryFeeList
} from "../config/stakes.js";

import express from "express";
import authenticate from "../middleware/authenticate.js";
import { devMoneyEndpointsEnabled } from "../config/environment.js";

// ============================================================
// MATCH ROUTES - ACCESS CONTROL
// ============================================================
//
// Every route in this file is a development/test endpoint, and
// until now every one of them was unauthenticated. grep for
// "api/match" across src/ and server/ finds only the mount point
// in server.js - no client code has ever called any of them - so
// gating them breaks nothing.
//
// What was reachable anonymously: creating matches at a chosen
// entry fee, adding arbitrary players, marking any player ready,
// joining a paid match as any user (which LOCKS THAT USER'S
// FUNDS and creates an escrow), and driving matchmaking on
// someone else's behalf. That is the same class of hole that was
// just closed in wallet.routes.js.
//
// Production matchmaking is the authenticated Socket.IO flow and
// is untouched by this file.
//
// Two rules:
//   1. Unless NODE_ENV is exactly "development" or "test" -> 404
//      (CP532A; unset and unexpected values included). Not 403:
//      an endpoint that should not exist must not advertise
//      itself.
//   2. Identity is req.userId from the verified bearer token. A
//      userId in the body is only accepted if it MATCHES.

// ---- ERROR RESPONSES ----
//
// Every catch here used to return `message: error.message`
// straight to the client. These handlers call MatchService and
// WalletService, so that message could be a raw PostgreSQL error
// carrying table names, constraint names and sometimes values -
// and the constraint names in this schema describe the money
// model (escrows_single_owner, available_balance_check,
// matches_unique_tournament_node).
//
// The convention now matches profile.routes.js and
// tournament.routes.js: log the detail server-side, return a
// stable machine-readable code. The 400 status is unchanged, so
// no client behaviour depends on the difference.
const DEV_MONEY_ENDPOINTS = devMoneyEndpointsEnabled(process.env.NODE_ENV);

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
 * Refuses a body userId that is not the authenticated caller.
 *
 * Rejects rather than silently overwriting with req.userId: a
 * caller who sent someone else's id has done something wrong and
 * should be told, not quietly redirected.
 */
function ownBodyUser(req, res, next) {

    const claimed = req.body ? req.body.userId : undefined;

    if (claimed !== undefined && claimed !== req.userId) {

        return res.status(403).json({
            success: false,
            message:
                "You may only act as the authenticated user."
        });

    }

    return next();

}

import MatchService from "../services/MatchService.js";
import MatchmakingService from "../services/MatchmakingService.js";

const router = express.Router();


// ============================================================
// CREATE TEST MATCH
// ============================================================

router.post("/test-create", devOnly, authenticate, ownBodyUser, async (req, res) => {

    try {

        const {
            mode = "1V1",
            entryFee = allowedEntryFeeList()[0]
        } = req.body;

        if (!isAllowedEntryFee(entryFee)) {

            return res.status(400).json({
                success: false,
                message: "entryFee is not a permitted stake.",
                allowed: allowedEntryFeeList()
            });

        }

        const match =
            await MatchService.createMatch(
                mode,
                entryFee
            );

        res.json({
            success: true,
            match
        });

    } catch (error) {

        // Logged in full, returned as a code. See the header.
        console.error(`[match] ${req.method} ${req.path}:`, error);

        res.status(400).json({
            success: false,
            error: { code: "MATCH_REQUEST_FAILED" }
        });

    }

});


// ============================================================
// ADD PLAYER
// ============================================================

router.post("/:matchId/test-add-player", devOnly, authenticate, ownBodyUser, async (req, res) => {

    try {

        const {
            userId,
            seatNumber
        } = req.body;

        if (!userId) {

            return res.status(400).json({
                success: false,
                message: "userId is required."
            });

        }

        if (!Number.isInteger(seatNumber)) {

            return res.status(400).json({
                success: false,
                message:
                    "seatNumber must be an integer."
            });

        }

        const player =
            await MatchService.addPlayer(
                req.params.matchId,
                userId,
                seatNumber
            );

        res.json({
            success: true,
            player
        });

    } catch (error) {

        // Logged in full, returned as a code. See the header.
        console.error(`[match] ${req.method} ${req.path}:`, error);

        res.status(400).json({
            success: false,
            error: { code: "MATCH_REQUEST_FAILED" }
        });

    }

});


// ============================================================
// GET MATCH
// ============================================================

router.get("/:matchId", devOnly, authenticate, async (req, res) => {

    try {

        const match =
            await MatchService.getMatch(
                req.params.matchId
            );

        if (!match) {

            return res.status(404).json({
                success: false,
                message: "Match not found."
            });

        }

        const players =
            await MatchService.getPlayers(
                req.params.matchId
            );

        res.json({
            success: true,
            match,
            players
        });

    } catch (error) {

        console.error(error);

        res.status(500).json({
            success: false,
            message: "Failed to get match."
        });

    }

});


// ============================================================
// READY
// ============================================================

router.post("/:matchId/test-ready", devOnly, authenticate, ownBodyUser, async (req, res) => {

    try {

        const {
            userId
        } = req.body;

        if (!userId) {

            return res.status(400).json({
                success: false,
                message: "userId is required."
            });

        }

        const player =
            await MatchService.markPlayerReady(
                req.params.matchId,
                userId
            );

        res.json({
            success: true,
            player
        });

    } catch (error) {

        // Logged in full, returned as a code. See the header.
        console.error(`[match] ${req.method} ${req.path}:`, error);

        res.status(400).json({
            success: false,
            error: { code: "MATCH_REQUEST_FAILED" }
        });

    }

});


// ============================================================
// DEVELOPMENT TEST — JOIN PAID MATCH
// ============================================================

router.post("/:matchId/test-paid-join", devOnly, authenticate, ownBodyUser, async (req, res) => {

    try {

        const {
            userId,
            seatNumber
        } = req.body;

        if (!userId) {

            return res.status(400).json({
                success: false,
                message: "userId is required."
            });

        }

        if (!Number.isInteger(seatNumber)) {

            return res.status(400).json({
                success: false,
                message:
                    "seatNumber must be an integer."
            });

        }

        const result =
            await MatchService.joinPaidMatch(
                req.params.matchId,
                userId,
                seatNumber
            );

        res.json(result);

    } catch (error) {

        // Logged in full, returned as a code. See the header.
        console.error(`[match] ${req.method} ${req.path}:`, error);

        res.status(400).json({
            success: false,
            error: { code: "MATCH_REQUEST_FAILED" }
        });

    }

});

// ============================================================
// DEVELOPMENT TEST — READY
// ============================================================

router.post("/:matchId/test-ready-paid", devOnly, authenticate, ownBodyUser, async (req, res) => {

    try {

        const {
            userId
        } = req.body;

        if (!userId) {

            return res.status(400).json({
                success: false,
                message: "userId is required."
            });

        }

        const result =
            await MatchService.readyAndCheckMatch(
                req.params.matchId,
                userId
            );

        res.json(result);

    } catch (error) {

        // Logged in full, returned as a code. See the header.
        console.error(`[match] ${req.method} ${req.path}:`, error);

        res.status(400).json({
            success: false,
            error: { code: "MATCH_REQUEST_FAILED" }
        });

    }

});


// ============================================================
// DEVELOPMENT TEST — 1V1 MATCHMAKING
// ============================================================

router.post("/test-matchmaking-1v1", devOnly, authenticate, ownBodyUser, async (req, res) => {

    try {

        const {
            userId,
            entryFee
        } = req.body;

        if (!userId) {

            return res.status(400).json({
                success: false,
                message: "userId is required."
            });

        }

        // Same shared allowlist as the socket path - no second
        // hard-coded stake list anywhere. 0 is the practice
        // queue (bot-filled, no stake): the same one exception
        // join1v1 and the socket path make.
        if (entryFee !== 0 && !isAllowedEntryFee(entryFee)) {

            return res.status(400).json({
                success: false,
                message: "entryFee is not a permitted stake.",
                allowed: allowedEntryFeeList()
            });

        }

        const result =
            await MatchmakingService.join1v1(
                userId,
                entryFee
            );

        res.json(result);

    } catch (error) {

        // Logged in full, returned as a code. See the header.
        console.error(`[match] ${req.method} ${req.path}:`, error);

        res.status(400).json({
            success: false,
            error: { code: "MATCH_REQUEST_FAILED" }
        });

    }

});

export default router;