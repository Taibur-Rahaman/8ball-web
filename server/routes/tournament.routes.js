import express from "express";

import pool from "../config/database.js";
import { authenticate } from "../middleware/authenticate.js";
import TournamentService from "../services/TournamentService.js";
import { readPlatformFeeBps }
    from "../services/PlatformConfigService.js";
import {
    tournamentStarted,
    registrationChanged
} from "../net/tournamentNotifier.js";

import {
    requireRealMoneyEligibility
} from "../compliance/EligibilityService.js";

import { MONEY_ACTION } from "../compliance/ComplianceModel.js";

// ============================================================
// TOURNAMENT ROUTES
// ============================================================
//
// Player-facing, read-mostly. Every route is authenticated and
// req.userId comes from the verified token, never from a body or
// a path parameter.
//
// ---- WHAT IS DELIBERATELY NOT HERE ----
//
//   POST /:id/start
//   POST /:id/finalize
//   POST /:id/cancel
//   POST /  (create)
//
// These are lifecycle and money operations. There is no admin
// role in this codebase, and inventing one - a hardcoded user
// id, an env var, a magic header - would be a fake authorization
// system guarding real payouts. Until a genuine admin model
// exists they stay as server-internal service calls, reachable
// from the socket layer and from scripts, and unreachable from a
// browser.
//
// The mutating routes are registration and quick join, which can
// only ever charge the caller their own entry fee at the price the
// tournament row names, and leave, which can only ever give the
// caller their own entry back before the event starts.

const router = express.Router();

const UUID_PATTERN =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/** Statuses a player may browse. */
const LISTABLE = [
    "UPCOMING", "REGISTRATION", "FULL", "STARTING", "IN_PROGRESS"
];

/**
 * Seeds a full tournament's bracket, announces it, and refuses
 * to let any of that break the registration that triggered it.
 *
 * ---- FAILURE IS NOT THE REGISTRANT'S PROBLEM ----
 * The caller's money is already committed: their fee is banked
 * and their escrow is locked, and none of that depends on the
 * bracket existing. So every failure here is swallowed and
 * logged rather than turned into an error response. A player who
 * paid and got a 500 would reasonably believe they had not
 * entered, and would try again.
 *
 * A tournament that fails to start is not stranded either: it
 * sits at FULL with every entry fee still escrowed, the next
 * registration attempt or an operator call to start() seeds it,
 * and if it never starts the expiry reaper refunds everybody.
 *
 * @param {string} tournamentId
 * @returns {Promise<{startedNow: boolean, tournament: object}|null>}
 */
async function startFullTournament(tournamentId) {

    try {

        const outcome = await TournamentService.start(tournamentId);

        if (!outcome.success) {

            console.error(
                `[tournament] automatic start refused for ` +
                `${tournamentId}: ${outcome.reason}`
            );

            return null;

        }

        // A second caller finding the bracket already seeded.
        // Correct, and nothing to announce - whoever created it
        // announced it.
        if (outcome.alreadyStarted) {
            return {
                startedNow: false,
                tournament:
                    await TournamentService.getTournament(
                        tournamentId)
            };
        }

        console.log(
            `[tournament] ${tournamentId} filled and started ` +
            `automatically with ${outcome.matches.length} ` +
            "first-round match(es)."
        );

        tournamentStarted({
            tournamentId,
            matches: outcome.matches
        });

        return {
            startedNow: true,
            tournament:
                await TournamentService.getTournament(tournamentId)
        };

    } catch (error) {

        console.error(
            `[tournament] automatic start failed for ` +
            `${tournamentId}: ${error.message}`
        );

        return null;

    }

}

// ------------------------------------------------------------
// GET /api/tournaments
// ------------------------------------------------------------

router.get("/", authenticate, async (req, res) => {

    try {

        const result = await pool.query(
            `
            SELECT *
            FROM tournaments
            WHERE status = ANY($1)
            ORDER BY entry_fee ASC, created_at ASC
            LIMIT 50
            `,
            [LISTABLE]
        );

        const feeBps = await readPlatformFeeBps(pool)
            .catch(() => null);
        return res.json({
            success: true,
            tournaments: result.rows.map(
                (row) => TournamentService.toPublic(row, feeBps))
        });

    } catch (error) {

        console.error("[tournament] list failed:", error.message);

        return res.status(500).json({
            success: false, error: "TOURNAMENTS_UNAVAILABLE"
        });

    }

});

// ------------------------------------------------------------
// GET /api/tournaments/mine
// ------------------------------------------------------------
//
// The tournaments the CALLER is registered in, with their own
// status in each. Declared before /:id because "mine" is not a
// UUID and would otherwise be answered by that route with a 400.
//
// Scoped to req.userId from the verified token. There is no
// parameter through which another player's entries could be
// requested, so this cannot become a way to see who is in what.

router.get("/mine", authenticate, async (req, res) => {

    try {

        const result = await pool.query(
            `
            SELECT t.*, tp.seed, tp.status AS player_status
            FROM tournament_players tp
            JOIN tournaments t ON t.id = tp.tournament_id
            WHERE tp.user_id = $1
            ORDER BY t.created_at DESC
            LIMIT 50
            `,
            [req.userId]
        );

        const feeBps = await readPlatformFeeBps(pool)
            .catch(() => null);
        return res.json({
            success: true,
            tournaments: result.rows.map((row) => ({

                // The same whitelist every other route uses, so a
                // column added by a future migration is not
                // exposed here by accident.
                ...TournamentService.toPublic(row, feeBps),

                you: {
                    registered: true,
                    seed: row.seed,
                    status: row.player_status
                }

            }))
        });

    } catch (error) {

        console.error("[tournament] mine failed:", error.message);

        return res.status(500).json({
            success: false, error: "TOURNAMENTS_UNAVAILABLE"
        });

    }

});

// ------------------------------------------------------------
// GET /api/tournaments/:id
// ------------------------------------------------------------
//
// The tournament, its registered players and - once it exists -
// the bracket. The bracket is server-generated and immutable, so
// exposing it is safe: a client that edits its copy changes a
// picture, not a placement.

router.get("/:id", authenticate, async (req, res) => {

    const { id } = req.params;

    if (!UUID_PATTERN.test(id || "")) {

        return res.status(400).json({
            success: false, error: "INVALID_TOURNAMENT_ID"
        });

    }

    try {

        const tournament =
            await TournamentService.getTournament(id);

        if (!tournament) {

            return res.status(404).json({
                success: false, error: "TOURNAMENT_NOT_FOUND"
            });

        }

        const players = await TournamentService.getPlayers(id);

        const bracketRow = await pool.query(
            `SELECT bracket FROM tournaments WHERE id = $1`,
            [id]
        );

        // The caller's own position. Derived server-side from
        // the persisted bracket - never inferred by the client
        // from how the bracket looks.
        const mine = players.find((p) => p.userId === req.userId);

        return res.json({
            success: true,
            tournament,
            players,
            bracket: bracketRow.rows[0]
                ? bracketRow.rows[0].bracket
                : null,
            you: mine
                ? {
                    registered: true,
                    seed: mine.seed,
                    status: mine.status
                }
                : { registered: false }
        });

    } catch (error) {

        console.error("[tournament] detail failed:", error.message);

        return res.status(500).json({
            success: false, error: "TOURNAMENT_UNAVAILABLE"
        });

    }

});

// ------------------------------------------------------------
// GET /api/tournaments/:id/my-match
// ------------------------------------------------------------
//
// "Is there a match I should be playing right now?" Answered by
// the SERVER from the persisted bracket, because a client that
// worked this out from the bracket picture could ask to play a
// match it is not in.

router.get("/:id/my-match", authenticate, async (req, res) => {

    const { id } = req.params;

    if (!UUID_PATTERN.test(id || "")) {

        return res.status(400).json({
            success: false, error: "INVALID_TOURNAMENT_ID"
        });

    }

    try {

        const result = await pool.query(
            `
            SELECT m.id, m.tournament_match_id, m.status
            FROM matches m
            JOIN match_players mp ON mp.match_id = m.id
            WHERE m.tournament_id = $1
            AND mp.user_id = $2
            AND m.status <> 'FINISHED'
            ORDER BY m.created_at DESC
            LIMIT 1
            `,
            [id, req.userId]
        );

        if (result.rows.length === 0) {
            return res.json({ success: true, match: null });
        }

        const row = result.rows[0];

        // Re-checked against the bracket, so a stale or
        // mis-created row cannot become a playable match.
        const permission = await TournamentService.canPlayMatch(
            row.id, req.userId);

        return res.json({
            success: true,
            match: permission.allowed
                ? {
                    matchId: row.id,
                    tournamentMatchId: row.tournament_match_id,
                    round: permission.round
                }
                : null,
            reason: permission.allowed ? undefined : permission.reason
        });

    } catch (error) {

        console.error("[tournament] my-match failed:", error.message);

        return res.status(500).json({
            success: false, error: "TOURNAMENT_UNAVAILABLE"
        });

    }

});

// ------------------------------------------------------------
// POST /api/tournaments/:id/register
// ------------------------------------------------------------
//
// The body is IGNORED. The only inputs are the tournament id in
// the path and the authenticated user - the entry fee comes from
// the tournament row, so there is no field through which a
// client could name a price.

router.post("/:id/register", authenticate, async (req, res) => {

    const { id } = req.params;

    if (!UUID_PATTERN.test(id || "")) {

        return res.status(400).json({
            success: false, error: "INVALID_TOURNAMENT_ID"
        });

    }

    try {

        // ---- CP222: THE SAME BOUNDARY, NOT A SECOND ONE ----
        //
        // Tournament entry reserves an entry fee, so it is a
        // real-money action and calls the one authoritative
        // evaluator. req.userId is the authenticated session; no
        // tournament state, verified flag, jurisdiction or age
        // claim from the client is consulted.
        const eligibility = await requireRealMoneyEligibility(
            req.userId, MONEY_ACTION.TOURNAMENT_ENTRY);

        if (!eligibility.allowed) {

            return res.status(503).json({
                success: false,
                error: "COMPLIANCE_NOT_AVAILABLE",
                reasons: eligibility.reasons
            });

        }

        const outcome = await TournamentService.register(
            id, req.userId);

        if (!outcome.success) {

            const status =
                outcome.reason === "TOURNAMENT_NOT_FOUND" ? 404
                    : outcome.reason === "INSUFFICIENT_FUNDS" ? 402
                        : 409;

            return res.status(status).json({
                success: false,
                error: outcome.reason,
                required: outcome.required,
                available: outcome.available
            });

        }

        // The field grew. Anyone already watching this tournament
        // sees the count move without polling. Counts only.
        registrationChanged({
            tournamentId: id,
            registeredPlayers: outcome.tournament.registeredPlayers,
            maxPlayers: outcome.tournament.maxPlayers,
            status: outcome.tournament.status
        });

        // ---- AUTOMATIC START ----
        //
        // register() has COMMITTED by the time it returns, so the
        // entry fee is banked and the escrow is locked before a
        // single bracket row is considered. Starting inside that
        // transaction would have meant seeding a bracket for a
        // registration that could still roll back.
        //
        // Exactly-once is not enforced here and deliberately so.
        // start() takes the tournament row FOR UPDATE, refuses
        // when `bracket` is already set, and marks IN_PROGRESS
        // with `AND bracket IS NULL`; matches_unique_tournament_node
        // refuses a duplicate node at the database level even if
        // two callers somehow raced past that. Adding a flag or a
        // lock here would be a second, weaker guard in front of
        // the real one - and the only guard that would be
        // consulted, since it sits earlier.
        //
        // Only the registration that filled the last seat sees
        // FULL, because registered_players is incremented under
        // the same row lock. A second caller that somehow also
        // saw it gets alreadyStarted back and creates nothing.
        let started = null;

        if (outcome.tournament &&
            outcome.tournament.status === "FULL") {

            started = await startFullTournament(id);

        }

        return res.json({
            success: true,

            // The tournament AFTER any automatic start, so the
            // client is not told REGISTRATION_CLOSED for a
            // tournament that is already playing.
            tournament: started && started.tournament
                ? started.tournament
                : outcome.tournament,

            registration: outcome.registration,
            balance: outcome.balance,
            autoStarted: Boolean(started && started.startedNow)
        });

    } catch (error) {

        console.error(
            "[tournament] register failed:", error.message);

        return res.status(500).json({
            success: false, error: "REGISTRATION_FAILED"
        });

    }

});

// ============================================================
// QUICK JOIN - the lobby's 4X / 8X / 16X modes
// ============================================================
//
// Body: { size: 4 | 8 | 16, entryFee: <allowed stake in units> }.
// The player is req.userId; nothing about WHO is read from the
// body. TournamentService.quickJoin picks (or opens) the event and
// registers through the same register() the route above uses, so
// escrow, balance and FULL handling are identical. A full event
// starts here exactly as it does above.
router.post("/quick-join", authenticate, async (req, res) => {

    const body = req.body || {};
    const size = Number(body.size);
    const entryFee = Number(body.entryFee);

    try {

        const eligibility = await requireRealMoneyEligibility(
            req.userId, MONEY_ACTION.TOURNAMENT_ENTRY);

        if (!eligibility.allowed) {
            return res.status(503).json({
                success: false,
                error: "COMPLIANCE_NOT_AVAILABLE",
                reasons: eligibility.reasons
            });
        }

        const outcome = await TournamentService.quickJoin(
            req.userId, { size, entryFeeUnits: entryFee });

        if (!outcome.success) {
            const status =
                outcome.reason === "INSUFFICIENT_FUNDS" ? 402
                    : outcome.reason === "INVALID_BRACKET_SIZE" ||
                      outcome.reason === "INVALID_ENTRY_FEE" ? 400
                        : 409;
            return res.status(status).json({
                success: false,
                error: outcome.reason,
                required: outcome.required,
                available: outcome.available
            });
        }

        const tournament = outcome.tournament;

        if (!outcome.alreadyJoined) {
            registrationChanged({
                tournamentId: tournament.id,
                registeredPlayers: tournament.registeredPlayers,
                maxPlayers: tournament.maxPlayers,
                status: tournament.status
            });
        }

        let started = null;

        if (tournament && tournament.status === "FULL") {
            started = await startFullTournament(tournament.id);
        }

        return res.json({
            success: true,
            tournament: started && started.tournament
                ? started.tournament
                : tournament,
            registration: outcome.registration || null,
            balance: outcome.balance || null,
            created: outcome.created === true,
            alreadyJoined: outcome.alreadyJoined === true,
            autoStarted: Boolean(started && started.startedNow)
        });

    } catch (error) {
        console.error(
            "[tournament] quick-join failed:", error.message);
        return res.status(500).json({
            success: false, error: "QUICK_JOIN_FAILED"
        });
    }

});

// ============================================================
// LEAVE - the waiting room's "leave and get my entry back"
// ============================================================
//
// No body. The player is req.userId and the event is the path id;
// TournamentService.leave refuses unless the event is still taking
// entries, has no bracket and the caller holds a REGISTERED seat.
// No compliance gate on purpose: this returns the caller's own
// money and must never be blocked.
router.post("/:id/leave", authenticate, async (req, res) => {

    const { id } = req.params;

    if (!UUID_PATTERN.test(id || "")) {
        return res.status(400).json({
            success: false, error: "INVALID_TOURNAMENT_ID"
        });
    }

    try {

        const outcome = await TournamentService.leave(id, req.userId);

        if (!outcome.success) {
            const status =
                outcome.reason === "TOURNAMENT_NOT_FOUND" ? 404 : 409;
            return res.status(status).json({
                success: false,
                error: outcome.reason,
                status: outcome.status
            });
        }

        // The field shrank: everyone watching sees the count move.
        registrationChanged({
            tournamentId: id,
            registeredPlayers: outcome.tournament.registeredPlayers,
            maxPlayers: outcome.tournament.maxPlayers,
            status: outcome.tournament.status
        });

        return res.json({
            success: true,
            refundedUnits: outcome.refundedUnits,
            tournament: outcome.tournament
        });

    } catch (error) {
        console.error("[tournament] leave failed:", error.message);
        return res.status(500).json({
            success: false, error: "LEAVE_FAILED"
        });
    }

});

export default router;
