import pool from "../config/database.js";
import { isAllowedEntryFee } from "../config/stakes.js";

import EscrowService, {
    LEDGER_TOURNAMENT_PRIZE
} from "../wallet/EscrowService.js";
import { lockWalletsInOrder } from "../wallet/walletLocks.js";
import {
    platformFeeUnits
} from "../../shared/constants/PlatformFee.js";
// Co-founder decision #6: the fee is admin-changeable; the
// configured value is read inside the finalisation
// transaction (default 1000 bps = the decided 10%).
import { readPlatformFeeBps } from "./PlatformConfigService.js";
import MatchService from "./MatchService.js";
import BonusWalletService from "./BonusWalletService.js";
// Affiliate tracking (plan §7, Wave 6): wager + rake_generated
// per escrow owner inside the finalisation transaction,
// SAVEPOINT-guarded - tracking never blocks the payout.
import AffiliateService from "./AffiliateService.js";
import RankingService from "./RankingService.js";

import {
    distribute,
    isConserved
} from "../../src/tournament/TournamentPrizes.js";

import {
    createBracket,
    advance,
    playableMatches,
    isComplete,
    isEliminated,
    standings
} from "../../src/tournament/TournamentBracket.js";

// ============================================================
// TOURNAMENT SERVICE - server authoritative
// ============================================================
//
// Tournament registration and the pooled escrow that funds it.
//
// ---- ONE WALLET, ONE LEDGER ----
// There is no tournament balance, no tournament wallet and no
// tournament transaction log. An entry fee moves available ->
// locked on the SAME wallets row a 1v1 entry fee moves, and is
// recorded in the SAME wallet_transactions table with the same
// positive-amount / balance_before / balance_after convention.
// The only new thing is that the escrow row points at a
// tournament instead of a match.
//
// The wallet arithmetic below is written inline, deliberately
// mirroring MatchService.joinPaidMatch rather than calling
// WalletService.lockFunds(). That is the existing convention for
// this path - lockFunds owns its own transaction and is reachable
// only from a dev REST route, so using it here would both break
// atomicity and credit the wrong writer in the ledger.
//
// ---- ONE TRANSACTION ----
// register() does all nine steps in a single transaction. There
// is no path that debits without registering, or registers
// without debiting: both happen before COMMIT or neither
// survives ROLLBACK.
//
// ---- THE DATABASE IS THE AUTHORITY ----
// The JavaScript checks below are the friendly errors. The real
// guarantees are constraints:
//
//   tournament_players_unique_entry   double registration
//   tournaments_not_oversubscribed    over-filling
//   available_balance_check           overdraft
//   escrows_single_owner              match/tournament confusion
//   escrows_unique_tournament_user    double escrow
//
// A concurrent request that slips past a check still fails at
// the constraint, and the whole transaction unwinds.
//
// This file replaced an 8-line stub that was a copy of
// AuthService with the wrong class name.

/** Ledger type for a tournament entry fee. Mirrors MATCH_ENTRY. */
export const LEDGER_TOURNAMENT_ENTRY = "TOURNAMENT_ENTRY";

/** Statuses in which a tournament accepts new registrations. */
export const OPEN_STATUSES = Object.freeze([
    "UPCOMING",
    "REGISTRATION"
]);

/** Bracket sizes a tournament may be created at. */
export const ALLOWED_SIZES = Object.freeze([4, 8, 16]);

/**
 * States from which a tournament may be paid out.
 *
 * FINISHED and CANCELLED are deliberately absent - they are
 * terminal, and reaching finalize() in either is handled
 * separately so a retry gets the right answer rather than a
 * refusal.
 */
export const FINALIZABLE_STATUSES = Object.freeze([
    "IN_PROGRESS",
    "STARTING",
    "FULL"
]);

/**
 * States from which a bracket may be built and play may begin.
 *
 * ---- NAMING ----
 * The brief describes the lifecycle as REGISTRATION ->
 * REGISTRATION_CLOSED -> BRACKET_READY -> IN_PROGRESS ->
 * FINISHED. The schema written in 004 already had FULL and
 * STARTING for the two middle states, so those names are kept
 * rather than migrating a live CHECK constraint for a rename:
 *
 *   FULL     == REGISTRATION_CLOSED  (capacity reached)
 *   STARTING == BRACKET_READY        (seeded, not yet playing)
 *
 * FULL is set automatically by the last registration.
 */
export const STARTABLE_STATUSES = Object.freeze([
    "FULL",
    "STARTING"
]);

/**
 * States an unfilled tournament may be expired from.
 *
 * FULL is absent on purpose: a full tournament has its field and
 * should start, not be refunded. IN_PROGRESS and the terminal
 * states are absent for the obvious reason.
 */
export const EXPIRABLE_STATUSES = Object.freeze([
    "UPCOMING",
    "REGISTRATION"
]);

/**
 * How long past its registration deadline a tournament waits
 * before its entry fees are returned.
 *
 * Five minutes, matching the spirit of the existing waiting-match
 * reaper: long enough that a late finisher is not punished for a
 * slow page load, short enough that money is not held overnight.
 */
export const EXPIRY_GRACE_MS = 5 * 60_000;

/**
 * How long a tournament may sit decided-but-unpaid before the
 * recovery sweep assumes the live finalisation failed.
 *
 * Deliberately NOT EXPIRY_GRACE_MS, despite the value currently
 * matching. That constant means "how long past the registration
 * deadline before an unfilled tournament is refunded" - a
 * different clock measuring a different thing against a different
 * column. Sharing the identifier would tie two unrelated
 * decisions together, so that tuning one silently moved the
 * other.
 *
 * Five minutes is generous on purpose. The live path finalises
 * within milliseconds of the bracket commit, so anything still
 * unpaid after this long has genuinely lost its caller. A shorter
 * window would mostly produce sweeps that lose the race and log
 * alreadyFinalized - harmless, but noise that hides real
 * recoveries.
 */
export const FINALISATION_RECOVERY_GRACE_MS = 5 * 60_000;

export const REGISTRATION = Object.freeze({
    OK: "OK",
    NOT_FOUND: "TOURNAMENT_NOT_FOUND",
    CLOSED: "REGISTRATION_CLOSED",
    FULL: "TOURNAMENT_FULL",
    ALREADY_REGISTERED: "ALREADY_REGISTERED",
    INSUFFICIENT_FUNDS: "INSUFFICIENT_FUNDS",
    NO_WALLET: "NO_WALLET",
    // Partner ("influencer") accounts never enter paid
    // tournaments against real players (plan §8).
    PARTNER_ACCOUNT: "PARTNER_ACCOUNT"
});

/**
 * Quick join (the lobby's 4X / 8X / 16X modes).
 *
 * A player picks a bracket size and a venue fee; the server puts
 * them in the oldest open knockout of exactly that size and fee,
 * or opens a new one. When the last seat fills, the existing
 * register route starts it (startFullTournament).
 *
 * A quick-join knockout that never fills expires: its
 * registration_closes_at is now + QUICK_JOIN_WINDOW_MS[size], and
 * reapExpiredTournaments cancels it and refunds every entry after
 * EXPIRY_GRACE_MS. Nobody's money waits forever.
 */
export const QUICK_JOIN = Object.freeze({
    INVALID_SIZE: "INVALID_BRACKET_SIZE",
    INVALID_ENTRY_FEE: "INVALID_ENTRY_FEE"
});

export const QUICK_JOIN_WINDOW_MS = Object.freeze({
    4: 15 * 60_000,
    8: 20 * 60_000,
    16: 30 * 60_000
});

/** pg_advisory_lock class id for quick-join find-or-create. */
export const QUICK_JOIN_LOCK_CLASS = 0x5143; // "QC"

/** Statuses in which a player already holds a seat. */
const QUICK_JOIN_SEATED = Object.freeze([
    "UPCOMING", "REGISTRATION", "FULL", "STARTING", "IN_PROGRESS"
]);

/**
 * Leaving a knockout before it starts (the waiting room's LEAVE).
 *
 * Only while the event is still taking entries and has no bracket:
 * the seat is removed, the escrowed entry goes back to the player
 * through the one tournament refund path, and everyone who joined
 * later moves up a seed so seeds stay 1..n. Once the last seat has
 * filled (FULL) the event belongs to its field and nobody can leave.
 */
export const LEAVE = Object.freeze({
    OK: "OK",
    NOT_FOUND: "TOURNAMENT_NOT_FOUND",
    NOT_REGISTERED: "NOT_REGISTERED",
    STARTED: "TOURNAMENT_STARTED",
    CANCELLED: "TOURNAMENT_CANCELLED"
});

export const LEAVE_LEDGER_DESCRIPTION =
    "Left the knockout before it started; entry returned.";

/** Quick join never places a player in an event closing sooner. */
export const QUICK_JOIN_MIN_TIME_LEFT = "2 minutes";

export function quickJoinName(size, entryFeeUnits) {
    // Integer arithmetic only: whole USDT, then any cents.
    const units = Math.trunc(Number(entryFeeUnits));
    const whole = Math.trunc(units / 1_000_000);
    const cents = Math.trunc((units % 1_000_000) / 10_000);
    const fee = cents === 0
        ? String(whole)
        : `${whole}.${String(cents).padStart(2, "0")}`;
    return `${size}-Player Knockout · ${fee} USDT`;
}

export default class TournamentService {

    /**
     * Registers a player, atomically.
     *
     * @param {string} tournamentId
     * @param {string} userId - from the verified token, never a
     *   body field.
     * @param {object} [deps]
     * @param {object} [deps.db] - pool override, for tests.
     * @returns {Promise<object>} {success, reason?, ...}
     */
    static async register(tournamentId, userId, { db = pool } = {}) {

        if (!tournamentId || !userId) {
            return {
                success: false,
                reason: REGISTRATION.NOT_FOUND
            };
        }

        const client = await db.connect();

        try {

            await client.query("BEGIN");

            // ---- 1. lock the tournament ----
            //
            // FOR UPDATE, so two players racing for the last slot
            // serialise here rather than both reading
            // registered_players = 7.
            const tournamentResult = await client.query(
                `
                SELECT *
                FROM tournaments
                WHERE id = $1
                FOR UPDATE
                `,
                [tournamentId]
            );

            if (tournamentResult.rows.length === 0) {

                await client.query("ROLLBACK");

                return {
                    success: false,
                    reason: REGISTRATION.NOT_FOUND
                };

            }

            const tournament = tournamentResult.rows[0];

            // ---- 2. registration must be open ----
            if (!OPEN_STATUSES.includes(tournament.status)) {

                await client.query("ROLLBACK");

                return {
                    success: false,
                    reason: REGISTRATION.CLOSED,
                    status: tournament.status
                };

            }

            if (tournament.registration_closes_at &&
                new Date(tournament.registration_closes_at) <=
                    new Date()) {

                await client.query("ROLLBACK");

                return {
                    success: false,
                    reason: REGISTRATION.CLOSED
                };

            }

            const registered = Number(tournament.registered_players);
            const maxPlayers = Number(tournament.max_players);

            if (registered >= maxPlayers) {

                await client.query("ROLLBACK");

                return {
                    success: false,
                    reason: REGISTRATION.FULL
                };

            }

            // ---- 3. not already registered ----
            //
            // Checked for the friendly error; the unique
            // constraint is what actually guarantees it.
            const existing = await client.query(
                `
                SELECT id
                FROM tournament_players
                WHERE tournament_id = $1
                AND user_id = $2
                `,
                [tournamentId, userId]
            );

            if (existing.rows.length > 0) {

                await client.query("ROLLBACK");

                return {
                    success: false,
                    reason: REGISTRATION.ALREADY_REGISTERED
                };

            }

            // ---- 4. funds ----
            //
            // The fee comes from the TOURNAMENT ROW, never from
            // the caller. There is no parameter through which a
            // client could name an amount.
            const entryFee = Number(tournament.entry_fee);

            // Partner accounts never enter paid tournaments
            // against real players (plan §8). Checked
            // inside the tournament lock, before any wallet
            // movement; quickJoin delegates here, so this
            // one guard covers both entry paths. A free
            // tournament (fee 0) stays open.
            if (entryFee > 0) {
                const account = await client.query(
                    `
                    SELECT account_type FROM users
                    WHERE id = $1
                    `,
                    [userId]
                );
                if (account.rows[0]?.account_type ===
                    "influencer") {
                    await client.query("ROLLBACK");
                    return {
                        success: false,
                        reason: REGISTRATION.PARTNER_ACCOUNT
                    };
                }
            }

            const walletResult = await client.query(
                `
                SELECT available_balance, locked_balance,
                    bonus_balance, bonus_locked_balance
                FROM wallets
                WHERE user_id = $1
                FOR UPDATE
                `,
                [userId]
            );

            if (walletResult.rows.length === 0) {

                await client.query("ROLLBACK");

                return {
                    success: false,
                    reason: REGISTRATION.NO_WALLET
                };

            }

            const wallet = walletResult.rows[0];

            const available = Number(wallet.available_balance);
            const locked = Number(wallet.locked_balance);
            const { bonus, bonusLocked } =
                BonusWalletService.walletBonus(wallet);
            // Step414: bonus-first split at lock.
            const split = BonusWalletService.splitForStake(
                { cash: available, bonus }, entryFee);

            if (!split.ok) {

                await client.query("ROLLBACK");

                return {
                    success: false,
                    reason: REGISTRATION.INSUFFICIENT_FUNDS,
                    required: entryFee,
                    available,
                    bonus
                };

            }

            // ---- 5. move available -> locked (per part) ----
            const newAvailable = available - split.cashPart;
            const newLocked = locked + split.cashPart;
            const newBonus = bonus - split.bonusPart;

            await client.query(
                `
                UPDATE wallets
                SET available_balance = $1,
                    locked_balance = $2,
                    bonus_balance = $3,
                    bonus_locked_balance = $4,
                    updated_at = NOW()
                WHERE user_id = $5
                `,
                [newAvailable, newLocked, newBonus,
                    bonusLocked + split.bonusPart, userId]
            );

            // ---- 6. ledger ----
            await client.query(
                `
                INSERT INTO wallet_transactions (
                    user_id,
                    type,
                    amount,
                    balance_before,
                    balance_after,
                    reference_id,
                    description
                )
                VALUES ($1, $2, $3, $4, $5, $6, $7)
                `,
                [
                    userId,
                    LEDGER_TOURNAMENT_ENTRY,
                    split.cashPart,
                    available,
                    newAvailable,
                    tournamentId,
                    "Tournament entry fee locked."
                ]
            );

            if (split.bonusPart > 0) {
                await BonusWalletService.insertBonusLedger(client, {
                    userId, type: LEDGER_TOURNAMENT_ENTRY,
                    amount: split.bonusPart, before: bonus,
                    after: newBonus, referenceId: tournamentId,
                    description: "Tournament bonus stake locked."
                });
            }

            // ---- 7. the pooled escrow ----
            //
            // match_id is left NULL: no match exists yet, and
            // escrows_single_owner enforces that a tournament
            // escrow never carries one.
            let escrow = null;

            if (entryFee > 0) {

                const escrowResult = await client.query(
                    `
                    INSERT INTO escrows (
                        match_id,
                        tournament_id,
                        user_id,
                        amount,
                        cash_amount,
                        bonus_amount,
                        status
                    )
                    VALUES (NULL, $1, $2, $3, $4, $5, 'LOCKED')
                    RETURNING *
                    `,
                    [tournamentId, userId, entryFee,
                        split.cashPart, split.bonusPart]
                );

                escrow = escrowResult.rows[0];

            }

            // ---- 8. the player row ----
            //
            // Seed is registration order, assigned here. A client
            // has no way to influence it.
            const seed = registered + 1;

            const playerResult = await client.query(
                `
                INSERT INTO tournament_players (
                    tournament_id,
                    user_id,
                    seed,
                    status
                )
                VALUES ($1, $2, $3, 'REGISTERED')
                RETURNING *
                `,
                [tournamentId, userId, seed]
            );

            // ---- 9. counters ----
            //
            // Incremented, never assigned, so two concurrent
            // registrations cannot both write "7". The prize pool
            // is the sum of what was actually collected.
            const nowFull = seed >= maxPlayers;

            const updated = await client.query(
                `
                UPDATE tournaments
                SET registered_players = registered_players + 1,
                    prize_pool = prize_pool + $2,
                    status = CASE WHEN $3 THEN 'FULL' ELSE status END,
                    updated_at = NOW()
                WHERE id = $1
                RETURNING *
                `,
                [tournamentId, entryFee, nowFull]
            );

            await client.query("COMMIT");

            return {
                success: true,
                reason: REGISTRATION.OK,
                tournament: TournamentService.toPublic(
                    updated.rows[0]),
                registration: {
                    seed,
                    status: playerResult.rows[0].status,
                    registeredAt: playerResult.rows[0].registered_at
                },
                escrowId: escrow ? escrow.id : null,
                balance: {
                    availableBalance: newAvailable,
                    lockedBalance: newLocked,
                    bonusBalance: newBonus,
                    cashPart: split.cashPart,
                    bonusPart: split.bonusPart
                }
            };

        } catch (error) {

            await client.query("ROLLBACK");

            // 23505 - a concurrent request won the race and the
            // unique constraint refused this one. Reported as the
            // friendly duplicate error, not a 500: the outcome is
            // correct and nothing was written.
            if (error.code === "23505") {

                return {
                    success: false,
                    reason: REGISTRATION.ALREADY_REGISTERED
                };

            }

            // 23514 - a CHECK refused it. The most likely one is
            // tournaments_not_oversubscribed, i.e. the last slot
            // went to somebody else.
            if (error.code === "23514") {

                return {
                    success: false,
                    reason: REGISTRATION.FULL
                };

            }

            throw error;

        } finally {

            client.release();

        }

    }

    // ---------------------------------------------------------
    // START: CLOSE REGISTRATION, SEED, BUILD ROUND 1
    // ---------------------------------------------------------

    /**
     * Turns a full tournament into a running one.
     *
     * ---- ONE BRACKET, FOREVER ----
     * The bracket is generated ONCE and persisted to
     * tournaments.bracket. Every later read - the detail screen,
     * advancement, finalisation - loads that column. It is never
     * recomputed, because a recomputation that disagreed with a
     * played match would be unresolvable.
     *
     * ---- RETRY-SAFE ----
     * The status transition to IN_PROGRESS is the guard, taken
     * under FOR UPDATE. A second call finds IN_PROGRESS and
     * returns the existing bracket without creating a single
     * extra match. matches_unique_tournament_node backs that up
     * at the database level: even if two callers somehow raced
     * past the status check, the second INSERT would violate the
     * index and roll its whole transaction back.
     *
     * @param {string} tournamentId
     * @returns {Promise<object>}
     */
    static async start(tournamentId, { db = pool } = {}) {

        if (!tournamentId) {
            return { success: false, reason: REGISTRATION.NOT_FOUND };
        }

        const client = await db.connect();

        try {

            await client.query("BEGIN");

            const tournamentResult = await client.query(
                `SELECT * FROM tournaments WHERE id = $1 FOR UPDATE`,
                [tournamentId]
            );

            if (tournamentResult.rows.length === 0) {

                await client.query("ROLLBACK");

                return {
                    success: false,
                    reason: REGISTRATION.NOT_FOUND
                };

            }

            const tournament = tournamentResult.rows[0];

            // Already running or finished: return what exists.
            if (tournament.bracket) {

                await client.query("COMMIT");

                return {
                    success: true,
                    alreadyStarted: true,
                    tournamentId,
                    bracket: tournament.bracket
                };

            }

            if (!STARTABLE_STATUSES.includes(tournament.status)) {

                await client.query("ROLLBACK");

                return {
                    success: false,
                    reason: "NOT_STARTABLE",
                    status: tournament.status
                };

            }

            // ---- players, in seed order ----
            //
            // Seeds were assigned at registration, in
            // registration order, by the server. Ordering by
            // seed here is what makes the bracket deterministic.
            const playerResult = await client.query(
                `
                SELECT user_id, seed
                FROM tournament_players
                WHERE tournament_id = $1
                AND status <> 'WITHDRAWN'
                ORDER BY seed ASC
                `,
                [tournamentId]
            );

            const players = playerResult.rows.map((r) => r.user_id);

            const maxPlayers = Number(tournament.max_players);

            // The bracket engine needs an exact power-of-two
            // field. A short tournament must be cancelled and
            // refunded, not padded with phantom players.
            if (players.length !== maxPlayers) {

                await client.query("ROLLBACK");

                return {
                    success: false,
                    reason: "INCOMPLETE_FIELD",
                    registered: players.length,
                    required: maxPlayers
                };

            }

            const bracket = createBracket(players, {
                size: maxPlayers
            });

            // ---- round 1 matches ----
            //
            // Built with the EXISTING MatchService, at mode
            // TOURNAMENT and entry_fee 0. No escrow is created:
            // joinPaidMatch refuses a zero-fee match by design,
            // so the player rows are inserted directly - the same
            // two-row write addPlayer() performs, minus its own
            // transaction, which this one must own.
            const created = [];

            for (const node of bracket.matches
                .filter((m) => m.round === 1)) {

                const match = await MatchService.createMatch(
                    "TOURNAMENT", 0, client);

                await client.query(
                    `
                    UPDATE matches
                    SET tournament_id = $2,
                        tournament_match_id = $3,
                        status = 'WAITING'
                    WHERE id = $1
                    `,
                    [match.id, tournamentId, node.id]
                );

                await client.query(
                    `
                    INSERT INTO match_players
                        (match_id, user_id, seat_number, status)
                    VALUES ($1, $2, 1, 'JOINED'), ($1, $3, 2, 'JOINED')
                    `,
                    [match.id, node.playerA, node.playerB]
                );

                created.push({
                    matchId: match.id,
                    node: node.id,
                    playerA: node.playerA,
                    playerB: node.playerB
                });

            }

            const marked = await client.query(
                `
                UPDATE tournaments
                SET status = 'IN_PROGRESS',
                    bracket = $2,
                    started_at = NOW(),
                    updated_at = NOW()
                WHERE id = $1
                AND bracket IS NULL
                AND status <> 'FINISHED'
                AND status <> 'CANCELLED'
                RETURNING *
                `,
                [tournamentId, JSON.stringify(bracket)]
            );

            if (marked.rowCount === 0) {

                await client.query("ROLLBACK");

                return { success: false, reason: "CONCURRENT_START" };

            }

            await client.query(
                `
                UPDATE tournament_players
                SET status = 'PLAYING'
                WHERE tournament_id = $1
                `,
                [tournamentId]
            );

            await client.query("COMMIT");

            return {
                success: true,
                alreadyStarted: false,
                tournamentId,
                bracket,
                matches: created
            };

        } catch (error) {

            await client.query("ROLLBACK").catch(() => {});

            throw error;

        } finally {

            client.release();

        }

    }

    // ---------------------------------------------------------
    // ADVANCEMENT
    // ---------------------------------------------------------

    /**
     * Records a settled tournament match and advances the
     * bracket.
     *
     * ---- THE WINNER IS NOT A PARAMETER YOU CAN TRUST ----
     * winnerUserId is read from the SETTLED MATCH ROW inside
     * this transaction, not from the caller. The caller names a
     * match; the database says who won it. A socket message, a
     * disconnect event or a forged payload therefore cannot
     * advance anybody.
     *
     * ---- EXACTLY ONCE ----
     * The bracket node's `resolved` flag, stored in the
     * persisted bracket and read under the tournament's FOR
     * UPDATE lock, is the guard. TournamentBracket.advance()
     * refuses a resolved node, so a duplicate game-over is a
     * no-op rather than a second advancement.
     *
     * @param {string} matchId - a FINISHED tournament match
     * @returns {Promise<object>}
     */
    static async recordMatchResult(matchId, { db = pool } = {}) {

        if (!matchId) {
            return { success: false, reason: "MATCH_NOT_FOUND" };
        }

        const client = await db.connect();

        try {

            await client.query("BEGIN");

            // The authoritative result, from the match row.
            const matchResult = await client.query(
                `
                SELECT id, status, winner_id, tournament_id,
                       tournament_match_id
                FROM matches
                WHERE id = $1
                FOR UPDATE
                `,
                [matchId]
            );

            if (matchResult.rows.length === 0) {

                await client.query("ROLLBACK");

                return { success: false, reason: "MATCH_NOT_FOUND" };

            }

            const match = matchResult.rows[0];

            if (!match.tournament_id) {

                await client.query("ROLLBACK");

                return { success: false, reason: "NOT_A_TOURNAMENT_MATCH" };

            }

            // Only a settled match advances a bracket. An
            // in-progress or cancelled one cannot.
            if (match.status !== "FINISHED" || !match.winner_id) {

                await client.query("ROLLBACK");

                return {
                    success: false,
                    reason: "MATCH_NOT_SETTLED",
                    status: match.status
                };

            }

            const tournamentResult = await client.query(
                `SELECT * FROM tournaments WHERE id = $1 FOR UPDATE`,
                [match.tournament_id]
            );

            if (tournamentResult.rows.length === 0) {

                await client.query("ROLLBACK");

                return { success: false, reason: REGISTRATION.NOT_FOUND };

            }

            const tournament = tournamentResult.rows[0];

            if (!tournament.bracket) {

                await client.query("ROLLBACK");

                return { success: false, reason: "NO_BRACKET" };

            }

            const bracket = typeof tournament.bracket === "string"
                ? JSON.parse(tournament.bracket)
                : tournament.bracket;

            const node = bracket.matches.find(
                (m) => m.id === match.tournament_match_id);

            if (!node) {

                await client.query("ROLLBACK");

                return { success: false, reason: "NODE_NOT_FOUND" };

            }

            // ---- ALREADY ADVANCED ----
            //
            // A duplicate game-over. Not an error: the outcome
            // already happened and nothing more should occur.
            if (node.resolved) {

                await client.query("COMMIT");

                return {
                    success: true,
                    alreadyAdvanced: true,
                    tournamentId: tournament.id,
                    nodeId: node.id
                };

            }

            // ---- A TOURNAMENT THAT IS NOT RUNNING DOES NOT ADVANCE ----
            //
            // P1F-81. Checked under the tournament's FOR UPDATE lock,
            // before any write. A CANCELLED tournament must not have
            // its bracket rewritten, a WITHDRAWN player re-marked
            // ELIMINATED, or a next-round match created for it.
            //
            // Placed AFTER the alreadyAdvanced return on purpose: a
            // duplicate result for a node that was already resolved
            // is still the benign no-op it always was, including
            // for a FINISHED tournament.
            if (tournament.status !== "IN_PROGRESS") {

                await client.query("ROLLBACK");

                return {
                    success: false,
                    reason: "TOURNAMENT_NOT_RUNNING",
                    status: tournament.status
                };

            }

            // The pure engine refuses a winner who did not play
            // this node, a node that is not ready, and a node
            // already resolved.
            let advanced;

            try {

                advanced = advance(bracket, node.id, match.winner_id);

            } catch (error) {

                await client.query("ROLLBACK");

                return {
                    success: false,
                    reason: "INVALID_ADVANCEMENT",
                    detail: error.message
                };

            }

            // ---- eliminate the loser ----
            const loserId = node.playerA === match.winner_id
                ? node.playerB
                : node.playerA;

            await client.query(
                `
                UPDATE tournament_players
                SET status = 'ELIMINATED'
                WHERE tournament_id = $1 AND user_id = $2
                `,
                [tournament.id, loserId]
            );

            // ---- create any newly-playable match ----
            //
            // Only nodes whose BOTH feeders have resolved become
            // playable, so a semi-final waits for its partner.
            const nextMatches = [];

            for (const ready of playableMatches(advanced)) {

                const exists = await client.query(
                    `
                    SELECT id FROM matches
                    WHERE tournament_id = $1
                    AND tournament_match_id = $2
                    `,
                    [tournament.id, ready.id]
                );

                if (exists.rows.length > 0) {
                    continue;
                }

                const created = await MatchService.createMatch(
                    "TOURNAMENT", 0, client);

                await client.query(
                    `
                    UPDATE matches
                    SET tournament_id = $2,
                        tournament_match_id = $3,
                        status = 'WAITING'
                    WHERE id = $1
                    `,
                    [created.id, tournament.id, ready.id]
                );

                await client.query(
                    `
                    INSERT INTO match_players
                        (match_id, user_id, seat_number, status)
                    VALUES ($1, $2, 1, 'JOINED'), ($1, $3, 2, 'JOINED')
                    `,
                    [created.id, ready.playerA, ready.playerB]
                );

                nextMatches.push({
                    matchId: created.id,
                    node: ready.id,
                    playerA: ready.playerA,
                    playerB: ready.playerB
                });

            }

            // ---- persist the advanced bracket ----
            await client.query(
                `
                UPDATE tournaments
                SET bracket = $2, updated_at = NOW()
                WHERE id = $1
                `,
                [tournament.id, JSON.stringify(advanced)]
            );

            await client.query("COMMIT");

            const complete = isComplete(advanced);

            return {
                success: true,
                alreadyAdvanced: false,
                tournamentId: tournament.id,
                nodeId: node.id,
                winnerId: match.winner_id,
                eliminatedId: loserId,
                nextMatches,
                tournamentComplete: complete,
                championId: complete ? advanced.championId : null,

                // The caller finalises separately, so the payout
                // runs in its own transaction with its own status
                // guard rather than being nested inside this one.
                standings: complete ? standings(advanced) : null
            };

        } catch (error) {

            await client.query("ROLLBACK").catch(() => {});

            throw error;

        } finally {

            client.release();

        }

    }

    /**
     * Server-side authorization for "may this user play this
     * tournament match".
     *
     * Every condition is checked against the database and the
     * persisted bracket. Nothing here reads a client value
     * beyond the two ids being asked about.
     *
     * @returns {Promise<{allowed: boolean, reason?: string}>}
     */
    static async canPlayMatch(matchId, userId, { db = pool } = {}) {

        if (!matchId || !userId) {
            return { allowed: false, reason: "INVALID_REQUEST" };
        }

        const result = await db.query(
            `
            SELECT m.id, m.status, m.tournament_id,
                   m.tournament_match_id,
                   t.status AS tournament_status,
                   t.bracket
            FROM matches m
            JOIN tournaments t ON t.id = m.tournament_id
            WHERE m.id = $1
            `,
            [matchId]
        );

        if (result.rows.length === 0) {
            return { allowed: false, reason: "NOT_A_TOURNAMENT_MATCH" };
        }

        const row = result.rows[0];

        if (row.tournament_status !== "IN_PROGRESS") {
            return { allowed: false, reason: "TOURNAMENT_NOT_RUNNING" };
        }

        if (row.status === "FINISHED") {
            return { allowed: false, reason: "MATCH_FINISHED" };
        }

        const bracket = typeof row.bracket === "string"
            ? JSON.parse(row.bracket)
            : row.bracket;

        if (!bracket) {
            return { allowed: false, reason: "NO_BRACKET" };
        }

        const node = bracket.matches.find(
            (m) => m.id === row.tournament_match_id);

        if (!node) {
            return { allowed: false, reason: "NODE_NOT_FOUND" };
        }

        if (node.resolved) {
            return { allowed: false, reason: "NODE_ALREADY_RESOLVED" };
        }

        // Assigned to THIS node - not a past round, not a future
        // one, not somebody else's match.
        if (node.playerA !== userId && node.playerB !== userId) {
            return { allowed: false, reason: "NOT_YOUR_MATCH" };
        }

        if (isEliminated(bracket, userId)) {
            return { allowed: false, reason: "ELIMINATED" };
        }

        return { allowed: true, nodeId: node.id, round: node.round };

    }

    // ---------------------------------------------------------
    // FINALISATION
    // ---------------------------------------------------------

    /**
     * Pays out a completed tournament, exactly once.
     *
     * ---- THE IDEMPOTENCY GUARD ----
     * The tournament row's status IS the guard, held under FOR
     * UPDATE for the whole transaction. A second call - a
     * network retry, a duplicate socket event, a process that
     * crashed after COMMIT - finds status FINISHED and returns
     * the recorded result without crediting anybody. There is no
     * in-memory flag anywhere in this path; a restarted process
     * behaves identically to a running one.
     *
     * This is the same shape MatchSettlementService uses for a
     * match, deliberately: one status, locked, checked and
     * advanced inside the transaction that does the work.
     *
     * ---- ONE TRANSACTION ----
     * Prize calculation, every wallet credit, every escrow
     * release and the status transition all commit together or
     * none of them do. A payout that fails halfway leaves the
     * tournament IN_PROGRESS with every escrow still LOCKED -
     * recoverable by calling again.
     *
     * ---- STANDINGS ARE NOT A PARAMETER ----
     * This previously accepted a `standings` argument. Even
     * though only server code called it, an argument that
     * decides who gets paid is a trust boundary, and the only
     * way to be sure no caller can ever get it wrong - or be
     * tricked into passing something a client influenced - is
     * for the argument not to exist.
     *
     * Standings are now derived INSIDE this transaction from
     * tournaments.bracket, the same persisted, immutable bracket
     * the matches were played against, under the same FOR UPDATE
     * lock. There is no input to this function that can change
     * who is paid or how much.
     *
     * @param {string} tournamentId
     * @returns {Promise<object>}
     */
    static async finalize(tournamentId, {
        db = pool
    } = {}) {

        if (!tournamentId) {
            return { success: false, reason: REGISTRATION.NOT_FOUND };
        }

        const client = await db.connect();

        try {

            await client.query("BEGIN");

            const tournamentResult = await client.query(
                `
                SELECT *
                FROM tournaments
                WHERE id = $1
                FOR UPDATE
                `,
                [tournamentId]
            );

            if (tournamentResult.rows.length === 0) {

                await client.query("ROLLBACK");

                return {
                    success: false,
                    reason: REGISTRATION.NOT_FOUND
                };

            }

            const tournament = tournamentResult.rows[0];

            // ---- ALREADY DONE ----
            //
            // Not an error. The caller retried, and the correct
            // response is the outcome that already happened.
            if (tournament.status === "FINISHED") {

                const existing = await client.query(
                    `
                    SELECT user_id, amount
                    FROM wallet_transactions
                    WHERE reference_id = $1
                    AND type = 'TOURNAMENT_PRIZE'
                    `,
                    [tournamentId]
                );

                await client.query("COMMIT");

                return {
                    success: true,
                    alreadyFinalized: true,
                    tournamentId,
                    payouts: existing.rows.map((r) => ({
                        playerId: r.user_id,
                        amount: Number(r.amount)
                    }))
                };

            }

            if (tournament.status === "CANCELLED") {

                await client.query("ROLLBACK");

                return {
                    success: false,
                    reason: "TOURNAMENT_CANCELLED"
                };

            }

            if (!FINALIZABLE_STATUSES.includes(tournament.status)) {

                await client.query("ROLLBACK");

                return {
                    success: false,
                    reason: "NOT_FINALIZABLE",
                    status: tournament.status
                };

            }

            // ---- STANDINGS, FROM THE PERSISTED BRACKET ----
            //
            // Read here, under the tournament's own lock, from
            // the bracket the matches were actually played
            // against. Not passed in, not recomputed from a
            // request, not trusted from anywhere.
            if (!tournament.bracket) {

                await client.query("ROLLBACK");

                return { success: false, reason: "NO_BRACKET" };

            }

            const bracket = typeof tournament.bracket === "string"
                ? JSON.parse(tournament.bracket)
                : tournament.bracket;

            // The final must actually be resolved. Paying out a
            // tournament still in progress would strand the
            // unplayed rounds' players with nothing.
            if (!isComplete(bracket)) {

                await client.query("ROLLBACK");

                return {
                    success: false,
                    reason: "FINAL_NOT_RESOLVED"
                };

            }

            const standingsTable = standings(bracket);

            // ---- lock the pool ----
            //
            // Every escrow, in id order, so two concurrent
            // finalisations of different tournaments cannot
            // deadlock against each other.
            const escrowResult = await client.query(
                `
                SELECT *
                FROM escrows
                WHERE tournament_id = $1
                AND status = 'LOCKED'
                ORDER BY id
                FOR UPDATE
                `,
                [tournamentId]
            );

            const escrows = escrowResult.rows;

            const poolUnits = escrows.reduce(
                (sum, e) => sum +
                    (Number(e.amount) - Number(e.released_amount)),
                0
            );

            // ---- who gets what ----
            //
            // Pure, integer, and asserted conserved BEFORE a
            // single wallet is touched.
            // ---- THE PLATFORM FEE (10% by default, decision #6) ----
            // Prizes are shared from the NET pool; the fee is swept
            // out of the escrows after the prizes, below. The fee
            // is the one configured at finalisation time, read
            // inside this transaction.
            const feeBps = await readPlatformFeeBps(client);
            const platformFee = platformFeeUnits(poolUnits, feeBps);
            const netPoolUnits = poolUnits - platformFee;

            const distribution = distribute({
                poolUnits: netPoolUnits,
                bracketSize: Number(tournament.max_players),
                standings: standingsTable
            });

            if (!isConserved(distribution)) {

                await client.query("ROLLBACK");

                throw new Error(
                    `Prize distribution for tournament ` +
                    `${tournamentId} does not conserve the pool: ` +
                    `${distribution.distributedUnits} of ` +
                    `${netPoolUnits} (net of fee).`
                );

            }

            // ---- EVERY WALLET, ONE ORDER, BEFORE ANY MONEY (P1F-116) ----
            //
            // The pay loop below locks a recipient's wallet and then
            // each payer's, segment by segment - an order that
            // deadlocked against paid 1v1 settlement (P1F-111 B2).
            // So the complete set - every recipient of a non-zero
            // prize and every owner of a locked escrow - is locked
            // here first, ascending by user_id. The loop's own
            // per-wallet locks then re-lock rows this transaction
            // already holds, which never waits.
            const prizeRecipients = distribution.payouts
                .filter((payout) => payout.amount > 0)
                .map((payout) => payout.playerId);

            const walletSet = await lockWalletsInOrder(client, [
                ...prizeRecipients,
                ...escrows.map((escrow) => escrow.user_id)
            ]);

            // Every wallet must exist before the first payout. The
            // messages are the ones the pay loop has always raised,
            // recipient first - the order it locked them in.
            if (walletSet.missing.length > 0) {

                const absent = walletSet.missing[0];

                throw new Error(
                    prizeRecipients.some(
                        (id) => String(id).toLowerCase() === absent)
                        ? `No wallet for recipient ${absent}.`
                        : `No wallet for escrow owner ${absent}.`
                );

            }

            // ---- pay ----
            //
            // Drawn from the pooled escrows in order. A payout
            // larger than one escrow spans several, and
            // releaseAmount refuses anything beyond what remains
            // - the database CHECK refuses it again.
            //
            // ---- ONE PLACING, ONE LEDGER ROW ----
            // The spanning is an escrow-accounting detail and
            // must not leak into the player's history. First
            // place in a 4-player 2 USDT tournament is paid out
            // of four escrows; the player won ONE prize and must
            // have ONE TOURNAMENT_PRIZE row for it. So the
            // segments are released with the per-segment ledger
            // row suppressed, and a single row covering the whole
            // payout is written here, in the SAME transaction -
            // if the row cannot be written the payout rolls back
            // with it, so money never moves unrecorded.
            //
            // balance_before/after are taken from the first and
            // last segment, so they bracket the real movement
            // rather than describing a balance that only existed
            // between two escrow reads.
            const paid = [];

            let cursor = 0;
            let takenFromCurrent = 0;

            for (const payout of distribution.payouts) {

                let outstanding = payout.amount;

                let balanceBefore = null;
                let balanceAfter = null;
                let cashCreditTotal = 0;
                let bonusCreditTotal = 0;
                let bonusBefore = null;
                let bonusAfter = null;

                while (outstanding > 0) {

                    if (cursor >= escrows.length) {

                        await client.query("ROLLBACK");

                        throw new Error(
                            "Tournament pool exhausted before " +
                            "every prize was paid."
                        );

                    }

                    const escrow = escrows[cursor];

                    const availableHere =
                        Number(escrow.amount) -
                        Number(escrow.released_amount) -
                        takenFromCurrent;

                    if (availableHere <= 0) {
                        cursor += 1;
                        takenFromCurrent = 0;
                        continue;
                    }

                    const take = Math.min(outstanding, availableHere);

                    const segment =
                        await EscrowService.releaseAmount(client, {
                            escrowId: escrow.id,
                            tournamentId,
                            recipientUserId: payout.playerId,
                            amount: take,
                            description:
                                `Tournament prize, place ` +
                                `${payout.placement}.`,

                            // This loop writes the one row below.
                            deferLedgerToCaller: true
                        });

                    if (balanceBefore === null) {
                        balanceBefore = segment.availableBefore;
                        bonusBefore = segment.bonusBefore;
                    }

                    balanceAfter = segment.availableAfter;
                    bonusAfter = segment.bonusAfter;
                    cashCreditTotal += segment.cashCredit;
                    bonusCreditTotal += segment.bonusCredit;

                    outstanding -= take;
                    takenFromCurrent += take;

                    if (takenFromCurrent >=
                        Number(escrow.amount) -
                        Number(escrow.released_amount)) {
                        cursor += 1;
                        takenFromCurrent = 0;
                    }

                }

                // ---- the single ledger row for this placing ----
                //
                // A FREE tournament has a zero pool, so every
                // placing is owed zero and the loop above moves
                // nothing. Writing a zero-amount row would put
                // a payout in a player's history that never
                // happened, so a zero prize is simply not
                // recorded - there is nothing to record.
                //
                // A NON-ZERO prize that released no segment is a
                // different thing entirely: it means the escrow
                // walk is wrong. Recording it would claim money
                // moved when it did not, so the whole
                // finalisation unwinds instead.
                if (payout.amount > 0) {

                    if (balanceBefore === null ||
                        balanceAfter === null) {

                        await client.query("ROLLBACK");

                        throw new Error(
                            `Prize for place ${payout.placement} ` +
                            `in tournament ${tournamentId} ` +
                            "released no escrow segment; " +
                            "refusing to record it."
                        );

                    }

                    await client.query(
                        `
                        INSERT INTO wallet_transactions (
                            user_id,
                            type,
                            amount,
                            balance_before,
                            balance_after,
                            reference_id,
                            description
                        )
                        VALUES ($1, $2, $3, $4, $5, $6, $7)
                        `,
                        [
                            payout.playerId,
                            LEDGER_TOURNAMENT_PRIZE,
                            cashCreditTotal,
                            balanceBefore,
                            balanceAfter,
                            tournamentId,
                            `Tournament prize, place ` +
                            `${payout.placement}.`
                        ]
                    );

                    if (bonusCreditTotal > 0) {
                        await BonusWalletService.insertBonusLedger(
                            client, {
                                userId: payout.playerId,
                                type: LEDGER_TOURNAMENT_PRIZE,
                                amount: bonusCreditTotal,
                                before: bonusBefore,
                                after: bonusAfter,
                                referenceId: tournamentId,
                                description:
                                    "Tournament bonus stake " +
                                    "returned to bonus."
                            });
                    }

                    // Lifetime winnings (plan §1, 2026-12-15):
                    // a placement prize is gross money won and
                    // belongs in total_winnings beside match
                    // payouts. Same transaction, so it commits
                    // or rolls back with the prize itself; no
                    // rating/XP/win moves - a placing is not a
                    // match win.
                    await RankingService.recordPrizeWinnings(
                        client, payout.playerId, payout.amount);

                }

                paid.push(payout);

            }

            // ---- record the outcome ----
            //
            // Guarded on status: if anything else advanced this
            // row concurrently, rowCount is 0 and we refuse
            // rather than double-paying.
            // ---- SWEEP THE FEE OUT OF THE ESCROWS ----
            // Whatever the prizes left behind is the platform's
            // share. It must equal platformFee exactly.
            let swept = 0;
            for (const escrow of escrows) {
                const left = await client.query(
                    `SELECT amount, released_amount FROM escrows
                     WHERE id = $1 FOR UPDATE`,
                    [escrow.id]
                );
                const row = left.rows[0];
                const remaining =
                    Number(row.amount) - Number(row.released_amount);
                if (remaining <= 0) {
                    continue;
                }
                await EscrowService.releaseToPlatform(client, {
                    escrowId: escrow.id,
                    tournamentId,
                    amount: remaining
                });
                swept += remaining;
            }
            if (swept !== platformFee) {
                await client.query("ROLLBACK");
                throw new Error(
                    `Tournament ${tournamentId} fee sweep mismatch: ` +
                    `${swept} left in escrow, fee is ${platformFee}.`
                );
            }
            if (platformFee > 0) {
                await client.query(
                    `
                    INSERT INTO platform_fees (
                        source_kind, source_id,
                        gross_units, fee_units, fee_bps
                    )
                    VALUES ('TOURNAMENT', $1, $2, $3, $4)
                    ON CONFLICT (source_kind, source_id) DO NOTHING
                    `,
                    [tournamentId, poolUnits, platformFee,
                        feeBps]
                );
            }

            // Affiliate tracking (plan §7, Wave 6), same
            // transaction, SAVEPOINT-guarded: a tracking fault
            // rolls back only the events, never the prizes or
            // the fee sweep above. Wager is each escrow owner's
            // stake still in the pool (amount - released, read
            // before the pay loop drained it - the escrows
            // snapshot above is that pre-payout state); rake is
            // their stake-proportional share of platformFee, so
            // referred seats' shares sum to the fee exactly.
            // Recorded at finalise, not registration: a
            // cancelled/refunded entry never wagered, exactly
            // like 1v1 settlement-time wager. Reference is the
            // tournament id (one finalise, one escrow per
            // player), so a retried hook cannot double-record;
            // the FINISHED early-return above means a retry
            // after COMMIT records nothing either. A free
            // tournament (pool 0) writes no rows.
            await AffiliateService
                .recordPoolAffiliateEventsGuarded(client, {
                    inTransaction: true,
                    referenceId: tournamentId,
                    feeUnits: platformFee,
                    includeWager: true,
                    players: escrows.map((escrow) => ({
                        userId: escrow.user_id,
                        stakeUnits: Number(escrow.amount) -
                            Number(escrow.released_amount)
                    }))
                });

            const champion = standingsTable.find(
                (s) => s.placement === 1);

            const marked = await client.query(
                `
                UPDATE tournaments
                SET status = 'FINISHED',
                    completed_at = NOW(),
                    updated_at = NOW()
                WHERE id = $1
                AND status <> 'FINISHED'
                AND status <> 'CANCELLED'
                RETURNING *
                `,
                [tournamentId]
            );

            if (marked.rowCount === 0) {

                await client.query("ROLLBACK");

                return {
                    success: false,
                    reason: "CONCURRENT_FINALIZATION"
                };

            }

            if (champion) {

                await client.query(
                    `
                    UPDATE tournament_players
                    SET status = 'CHAMPION'
                    WHERE tournament_id = $1 AND user_id = $2
                    `,
                    [tournamentId, champion.playerId]
                );

            }

            await client.query("COMMIT");

            return {
                success: true,
                alreadyFinalized: false,
                tournamentId,
                championId: champion ? champion.playerId : null,
                poolUnits,
                platformFee,
                netPoolUnits,
                payouts: paid,
                tournament: TournamentService.toPublic(
                    marked.rows[0])
            };

        } catch (error) {

            await client.query("ROLLBACK").catch(() => {});

            throw error;

        } finally {

            client.release();

        }

    }

    // ---------------------------------------------------------
    // CANCELLATION
    // ---------------------------------------------------------

    /**
     * Cancels a tournament and refunds every registered player,
     * exactly once.
     *
     * Same guard as finalize(): the status is locked FOR UPDATE
     * and checked inside the transaction. A second cancellation
     * finds CANCELLED and credits nobody. Every refund happens
     * in this one transaction, so one player's failure rolls the
     * whole thing back and nobody is left half-refunded.
     *
     * A tournament that has already paid out cannot be
     * cancelled - the money is gone and there is nothing to
     * return.
     *
     * @param {string} tournamentId
     * @param {string} [reason]
     */
    static async cancel(tournamentId, {
        reason = "Tournament cancelled.",
        db = pool
    } = {}) {

        if (!tournamentId) {
            return { success: false, reason: REGISTRATION.NOT_FOUND };
        }

        const client = await db.connect();

        try {

            await client.query("BEGIN");

            const tournamentResult = await client.query(
                `
                SELECT *
                FROM tournaments
                WHERE id = $1
                FOR UPDATE
                `,
                [tournamentId]
            );

            if (tournamentResult.rows.length === 0) {

                await client.query("ROLLBACK");

                return {
                    success: false,
                    reason: REGISTRATION.NOT_FOUND
                };

            }

            const tournament = tournamentResult.rows[0];

            if (tournament.status === "CANCELLED") {

                await client.query("COMMIT");

                return {
                    success: true,
                    alreadyCancelled: true,
                    tournamentId,
                    refundedPlayers: 0,
                    refundedUnits: 0
                };

            }

            if (tournament.status === "FINISHED") {

                await client.query("ROLLBACK");

                return {
                    success: false,
                    reason: "ALREADY_FINISHED"
                };

            }

            // ---- A STARTED TOURNAMENT IS NOT CANCELLED HERE (P1F-81) ----
            //
            // This method refunds escrows and nothing else: it never
            // touches bracket matches. On a tournament that has
            // started it would refund every entrant while its
            // matches kept running - and settlement and advancement
            // could then still act on a CANCELLED tournament
            // (P1F-78 G1-G3). A started tournament is cancelled only
            // by cancelForDoubleAbandonment() /
            // cancelForStrandedMatch(), which terminate its
            // live matches in the same transaction.
            //
            // A bracket exists exactly when start() committed, so it
            // is checked alongside the status.
            if (
                tournament.status === "IN_PROGRESS" ||
                tournament.bracket !== null
            ) {

                await client.query("ROLLBACK");

                return {
                    success: false,
                    reason: "TOURNAMENT_IN_PROGRESS",
                    status: tournament.status
                };

            }

            const {
                refundedUnits,
                refundedPlayers
            } = await TournamentService._refundLockedTournamentEscrows(
                client, tournamentId, reason);

            const marked = await client.query(
                `
                UPDATE tournaments
                SET status = 'CANCELLED',
                    completed_at = NOW(),
                    updated_at = NOW()
                WHERE id = $1
                AND status <> 'CANCELLED'
                AND status <> 'FINISHED'
                RETURNING *
                `,
                [tournamentId]
            );

            if (marked.rowCount === 0) {

                await client.query("ROLLBACK");

                return {
                    success: false,
                    reason: "CONCURRENT_CANCELLATION"
                };

            }

            await client.query(
                `
                UPDATE tournament_players
                SET status = 'WITHDRAWN'
                WHERE tournament_id = $1
                `,
                [tournamentId]
            );

            await client.query("COMMIT");

            return {
                success: true,
                alreadyCancelled: false,
                tournamentId,
                refundedPlayers,
                refundedUnits,
                tournament: TournamentService.toPublic(
                    marked.rows[0])
            };

        } catch (error) {

            await client.query("ROLLBACK").catch(() => {});

            throw error;

        } finally {

            client.release();

        }

    }

    /**
     * Refunds every LOCKED escrow of a tournament, inside the
     * caller's open transaction.
     *
     * The loop cancel() has always run, lifted out unchanged so
     * cancelForDoubleAbandonment() reuses it rather than carrying a
     * second copy. Every escrow goes through
     * EscrowService.refundTournamentEscrow - the one tournament
     * refund implementation - which re-locks the escrow, locks the
     * owner's wallet, moves amount - released_amount from locked to
     * available, compare-and-sets the escrow LOCKED -> REFUNDED and
     * writes the single TOURNAMENT_REFUND ledger row. An escrow
     * that is no longer LOCKED refunds 0.
     *
     * Escrows are locked in id order, as before.
     *
     * @param {object} client - an OPEN pg client, in transaction
     * @param {string} tournamentId
     * @param {string} description - the ledger description
     * @returns {Promise<{refundedUnits: number, refundedPlayers: number}>}
     */
    static async _refundLockedTournamentEscrows(
        client, tournamentId, description, { userId = null } = {}
    ) {

        // Every locked escrow, in a deterministic order.
        const escrowResult = await client.query(
            `
            SELECT id, user_id
            FROM escrows
            WHERE tournament_id = $1
            AND status = 'LOCKED'
            AND ($2::uuid IS NULL OR user_id = $2::uuid)
            ORDER BY id
            FOR UPDATE
            `,
            [tournamentId, userId]
        );

        // ---- EVERY OWNER'S WALLET, ONE ORDER, FIRST (P1F-116) ----
        //
        // Refunding escrow by escrow locked each owner's wallet in
        // ESCROW-ID order, which deadlocked against paid 1v1
        // settlement's user_id order (P1F-111 B1, B3). Every owner is
        // locked here first, ascending by user_id, and must exist
        // before anyone is refunded; the per-escrow refund below then
        // re-locks rows this transaction already holds. Both
        // cancel() and cancelForDoubleAbandonment() come through
        // here, so neither needs its own wallet locking.
        const walletSet = await lockWalletsInOrder(
            client,
            escrowResult.rows.map((escrow) => escrow.user_id)
        );

        if (walletSet.missing.length > 0) {
            throw new Error(
                `No wallet for escrow owner ${walletSet.missing[0]}.`
            );
        }

        let refundedUnits = 0;
        let refundedPlayers = 0;

        for (const escrow of escrowResult.rows) {

            const outcome =
                await EscrowService.refundTournamentEscrow(
                    client,
                    {
                        escrowId: escrow.id,
                        tournamentId,
                        description
                    }
                );

            if (outcome.refunded > 0) {
                refundedUnits += outcome.refunded;
                refundedPlayers += 1;
            }

        }

        return { refundedUnits, refundedPlayers };

    }

    // ---------------------------------------------------------
    // DOUBLE ABANDONMENT (P1F-81) + STRANDED BRACKET MATCH
    // (Wave 19, 2026-12-16)
    // ---------------------------------------------------------

    /**
     * Cancels a RUNNING tournament because both players of one of
     * its bracket matches abandoned it, and refunds every entrant.
     *
     * The product decision (P1F-76 Option 3): there is no winner to
     * derive and no honest way to invent one, so the whole
     * tournament ends. No prize is paid and no fee is taken.
     * Results, XP and ratings of matches that already FINISHED are
     * left exactly as they are; ELIMINATED and CHAMPION player
     * statuses are kept; everyone still REGISTERED or PLAYING
     * becomes WITHDRAWN.
     *
     * ---- ONE CLIENT, ONE TRANSACTION ----
     * Every read and write below runs on a single client taken from
     * `db`, between one BEGIN and one COMMIT. Any error rolls the
     * whole transaction back - match statuses, refunds, ledger rows
     * and tournament status together - and the client is released
     * exactly once, in the finally.
     *
     * ---- LOCK ORDER ----
     *   1. the tournament's LIVE matches (WAITING, READY, PLAYING),
     *      ORDER BY id. FINISHED matches are not locked, so a
     *      recordMatchResult holding a finished match while it
     *      waits for the tournament row cannot form a cycle.
     *   2. the trigger match's match_players rows, ORDER BY user_id.
     *   3. the tournament row.
     *   4. the live matches again - a bracket advancement that
     *      committed before step 3 may have created one; nothing
     *      can create one after it, because creating a match needs
     *      the tournament row this transaction now holds.
     *   5. live matches -> CANCELLED.
     *   6. the cup's LOCKED escrows ORDER BY id, then each owner's
     *      wallet, through the existing refund machinery.
     *   7. tournament -> CANCELLED; REGISTERED/PLAYING players ->
     *      WITHDRAWN.
     * matches -> tournament is the order recordMatchResult already
     * uses. Settlement, readiness, voiding and the reconnect write
     * never take the tournament row at all.
     *
     * ---- BOTH GRACE PERIODS, UNDER THE LOCK ----
     * Staleness is evaluated by PostgreSQL against NOW(), inside
     * this transaction, under the match_players row locks. A
     * reconnect that cleared left_at before step 2 is visible and
     * refuses the cancellation; a reconnect after it blocks on
     * those rows until this commits.
     *
     * cancelForStrandedMatch() below runs this SAME transaction
     * (via _cancelForTriggerMatch) with the stranded precondition
     * substituted at step 2 - exactly two seats, BOTH left_at
     * IS NULL, last_activity_at non-NULL and stale by staleMs -
     * and a stranded/server-restart ledger description. Only the
     * precondition, the description and cancellationReason vary;
     * the locks, the refunds and every status write are shared,
     * so the two triggers can never drift apart on money.
     *
     * @param {string} matchId - the bracket match both players left
     * @param {object} options
     * @param {number} options.graceMs - REQUIRED, positive. How long
     *   EACH player's left_at must be in the past.
     * @param {object} [options.db] - pool, for tests.
     * @returns {Promise<object>}
     *   success:
     *     { success: true, alreadyCancelled: false, tournamentId,
     *       cancellationReason: "BOTH_PLAYERS_ABANDONED",
     *       cancelledMatchIds, refundedPlayers, refundedUnits,
     *       entrantIds }
     *   repeated:
     *     { success: true, alreadyCancelled: true, tournamentId,
     *       cancelledMatchIds: [], refundedPlayers: 0,
     *       refundedUnits: 0, entrantIds: [] }
     *   refused:
     *     { success: false, reason } with reason one of
     *     MATCH_NOT_FOUND, NOT_A_TOURNAMENT_MATCH,
     *     MATCH_NOT_PLAYING, WRONG_PLAYER_COUNT,
     *     NOT_BOTH_ABANDONED, TOURNAMENT_NOT_FOUND,
     *     TOURNAMENT_NOT_RUNNING
     */
    static async cancelForDoubleAbandonment(matchId, {
        graceMs,
        db = pool
    } = {}) {

        // No default. A zero window would cancel a tournament the
        // instant two sockets dropped, which is exactly what the
        // full-grace decision rules out.
        if (!Number.isFinite(graceMs) || graceMs <= 0) {
            throw new Error(
                "cancelForDoubleAbandonment requires a positive " +
                "numeric graceMs."
            );
        }

        return TournamentService._cancelForTriggerMatch(matchId, {
            trigger: "BOTH_ABANDONED",
            windowMs: graceMs,
            db
        });

    }

    /**
     * Cancels a RUNNING tournament because one of its bracket
     * matches is crash-stranded, and refunds every entrant.
     * (Wave 19, 2026-12-16)
     *
     * The state: the trigger match is PLAYING, NEITHER seat has
     * left_at (a crash writes none), last_activity_at is non-NULL
     * and stale by staleMs, and nobody reconnected. The stranded
     * sweep discovers it, but the two-escrow void can never
     * succeed for a bracket match - it holds no match escrow, the
     * entry fees live in the tournament pool - so before this
     * method it refused forever and every entrant's pool escrow
     * stayed LOCKED with the tournament IN_PROGRESS.
     *
     * The fix is a composition of two decided policies, not a new
     * one: stranded means refund, never forfeit (CP63), and a
     * bracket match that cannot resolve cancels the whole
     * tournament and refunds every entrant (P1F-81). No winner is
     * derived - in particular a gameOver board snapshot is NOT
     * settled from; that stays fail-closed policy.
     *
     * Every precondition is re-proved under the same locks as
     * cancelForDoubleAbandonment (see _cancelForTriggerMatch).
     * Fresh or NULL activity, or ANY left_at set, refuses
     * NOT_STRANDED and moves nothing: a seat with left_at belongs
     * to the abandonment arms, which is what keeps this arm
     * disjoint from them.
     *
     * @param {string} matchId - the stranded bracket match
     * @param {object} options
     * @param {number} options.staleMs - REQUIRED, positive. How
     *   old last_activity_at must be.
     * @param {object} [options.db] - pool, for tests.
     * @returns {Promise<object>} the cancelForDoubleAbandonment
     *   shapes, with cancellationReason "STRANDED_MATCH" on a
     *   fresh (and on a repeated) cancellation; refusals add
     *   NOT_STRANDED to the reason list.
     */
    static async cancelForStrandedMatch(matchId, {
        staleMs,
        db = pool
    } = {}) {

        // No default, mirroring graceMs above: a zero window
        // would cancel a tournament over a match that merely had
        // not resolved a shot yet.
        if (!Number.isFinite(staleMs) || staleMs <= 0) {
            throw new Error(
                "cancelForStrandedMatch requires a positive " +
                "numeric staleMs."
            );
        }

        return TournamentService._cancelForTriggerMatch(matchId, {
            trigger: "STRANDED",
            windowMs: staleMs,
            db
        });

    }

    /**
     * The ONE trigger-match cancellation transaction, shared by
     * cancelForDoubleAbandonment and cancelForStrandedMatch.
     * `trigger` selects only the step-2 precondition, the ledger
     * description and cancellationReason; everything that moves
     * money or writes a status is identical for both.
     */
    static async _cancelForTriggerMatch(matchId, {
        trigger,
        windowMs,
        db = pool
    }) {

        const stranded = trigger === "STRANDED";
        const cancellationReason = stranded
            ? "STRANDED_MATCH"
            : "BOTH_PLAYERS_ABANDONED";

        if (!matchId) {
            return { success: false, reason: "MATCH_NOT_FOUND" };
        }

        const client = await db.connect();

        try {

            await client.query("BEGIN");

            // ---- 0. which tournament (a hint, re-proved below) ----
            const hint = await client.query(
                `
                SELECT id, tournament_id
                FROM matches
                WHERE id = $1
                `,
                [matchId]
            );

            if (hint.rows.length === 0) {
                await client.query("ROLLBACK");
                return { success: false, reason: "MATCH_NOT_FOUND" };
            }

            const triggerId = hint.rows[0].id;
            const tournamentId = hint.rows[0].tournament_id;

            if (!tournamentId) {
                await client.query("ROLLBACK");
                return {
                    success: false,
                    reason: "NOT_A_TOURNAMENT_MATCH"
                };
            }

            const LIVE_MATCHES = `
                SELECT id, status
                FROM matches
                WHERE tournament_id = $1
                AND status IN ('WAITING', 'READY', 'PLAYING')
                ORDER BY id
                FOR UPDATE
            `;

            // ---- 1. live matches, by id ----
            const liveFirst = await client.query(
                LIVE_MATCHES, [tournamentId]);

            const trigger = liveFirst.rows.find(
                (r) => String(r.id) === String(triggerId));

            if (!trigger || trigger.status !== "PLAYING") {

                // A repeat (the trigger was cancelled by an earlier
                // call) answers with the stable already-cancelled
                // shape; anything else - settled, waiting - is a
                // refusal. Read-only either way.
                const current = await client.query(
                    `
                    SELECT t.status AS tournament_status,
                           m.status AS match_status
                    FROM matches m
                    JOIN tournaments t ON t.id = m.tournament_id
                    WHERE m.id = $1
                    `,
                    [triggerId]
                );

                await client.query("ROLLBACK");

                const row = current.rows[0] || {};

                if (row.tournament_status === "CANCELLED") {
                    return TournamentService._alreadyCancelled(
                        tournamentId,
                        stranded ? cancellationReason : null);
                }

                return {
                    success: false,
                    reason: "MATCH_NOT_PLAYING",
                    status: row.match_status || null
                };

            }

            // ---- 2. both players, by user id, re-checked ----
            const playerResult = await client.query(
                `
                SELECT
                    user_id,
                    left_at,
                    (
                        left_at IS NOT NULL
                        AND left_at <
                            NOW() - ($2::bigint *
                                     INTERVAL '1 millisecond')
                    ) AS stale
                FROM match_players
                WHERE match_id = $1
                ORDER BY user_id ASC
                FOR UPDATE
                `,
                [triggerId, windowMs]
            );

            if (playerResult.rows.length !== 2) {
                await client.query("ROLLBACK");
                return {
                    success: false,
                    reason: "WRONG_PLAYER_COUNT",
                    playerCount: playerResult.rows.length
                };
            }

            if (stranded) {

                // The stranded precondition, re-proved under the
                // locks step 1 (the match row) and step 2 (the
                // seats) already hold, against PostgreSQL NOW().
                // ANY left_at set means a seat is recorded as
                // departed and the abandonment arms own this
                // match; fresh or NULL activity means it is not
                // stranded. Either way: refuse, move nothing.
                const activity = await client.query(
                    `
                    SELECT (
                        last_activity_at IS NOT NULL
                        AND last_activity_at <
                            NOW() - ($2::bigint *
                                     INTERVAL '1 millisecond')
                    ) AS activity_stale
                    FROM matches
                    WHERE id = $1
                    `,
                    [triggerId, windowMs]
                );

                const departed = playerResult.rows.filter(
                    (p) => p.left_at !== null &&
                        p.left_at !== undefined).length;
                const activityStale =
                    activity.rows.length > 0 &&
                    activity.rows[0].activity_stale === true;

                if (departed !== 0 || !activityStale) {
                    await client.query("ROLLBACK");
                    return {
                        success: false,
                        reason: "NOT_STRANDED",
                        departed,
                        activityStale
                    };
                }

            } else if (
                !playerResult.rows.every((p) => p.stale === true)
            ) {
                await client.query("ROLLBACK");
                return {
                    success: false,
                    reason: "NOT_BOTH_ABANDONED",
                    stale: playerResult.rows.filter(
                        (p) => p.stale === true).length
                };
            }

            // ---- 3. the tournament ----
            const tournamentResult = await client.query(
                `
                SELECT *
                FROM tournaments
                WHERE id = $1
                FOR UPDATE
                `,
                [tournamentId]
            );

            if (tournamentResult.rows.length === 0) {
                await client.query("ROLLBACK");
                return {
                    success: false,
                    reason: "TOURNAMENT_NOT_FOUND"
                };
            }

            const tournament = tournamentResult.rows[0];

            if (tournament.status === "CANCELLED") {
                await client.query("ROLLBACK");
                return TournamentService._alreadyCancelled(
                    tournamentId,
                    stranded ? cancellationReason : null);
            }

            if (tournament.status !== "IN_PROGRESS") {
                await client.query("ROLLBACK");
                return {
                    success: false,
                    reason: "TOURNAMENT_NOT_RUNNING",
                    status: tournament.status
                };
            }

            // ---- 4. live matches again, under the tournament lock ----
            const live = await client.query(
                LIVE_MATCHES, [tournamentId]);

            const cancelledMatchIds = live.rows.map((r) => r.id);

            if (!cancelledMatchIds.some(
                (id) => String(id) === String(triggerId))) {
                // Impossible while step 1's lock is held; refuse
                // loudly rather than cancel around it.
                throw new Error(
                    `Trigger match ${triggerId} left the live set ` +
                    "while locked."
                );
            }

            // ---- 5. every live match ends, with no winner ----
            const ended = await client.query(
                `
                UPDATE matches
                SET status = 'CANCELLED',
                    winner_id = NULL,
                    finished_at = NOW()
                WHERE id = ANY($1::uuid[])
                AND status IN ('WAITING', 'READY', 'PLAYING')
                `,
                [cancelledMatchIds]
            );

            if (ended.rowCount !== cancelledMatchIds.length) {
                throw new Error(
                    `Cancelled ${ended.rowCount} of ` +
                    `${cancelledMatchIds.length} locked live matches ` +
                    `for tournament ${tournamentId}.`
                );
            }

            // ---- 6. refunds, through the existing machinery ----
            const {
                refundedUnits,
                refundedPlayers
            } = await TournamentService._refundLockedTournamentEscrows(
                client,
                tournamentId,
                stranded
                    ? "Tournament cancelled: a bracket match was " +
                      "stranded after a server restart and nobody " +
                      "reconnected; entry fee refunded."
                    : "Tournament cancelled: both players " +
                      "abandoned a bracket match; entry fee " +
                      "refunded."
            );

            // ---- 7. terminal tournament, withdrawn players ----
            const marked = await client.query(
                `
                UPDATE tournaments
                SET status = 'CANCELLED',
                    completed_at = NOW(),
                    updated_at = NOW()
                WHERE id = $1
                AND status = 'IN_PROGRESS'
                `,
                [tournamentId]
            );

            if (marked.rowCount !== 1) {
                throw new Error(
                    `Tournament ${tournamentId} changed status while ` +
                    "locked."
                );
            }

            // ELIMINATED and CHAMPION are history and stay.
            await client.query(
                `
                UPDATE tournament_players
                SET status = 'WITHDRAWN'
                WHERE tournament_id = $1
                AND status IN ('REGISTERED', 'PLAYING')
                `,
                [tournamentId]
            );

            // Everyone to notify - every status, read in the same
            // transaction so the list matches what was refunded.
            const entrants = await client.query(
                `
                SELECT user_id
                FROM tournament_players
                WHERE tournament_id = $1
                ORDER BY user_id
                `,
                [tournamentId]
            );

            await client.query("COMMIT");

            return {
                success: true,
                alreadyCancelled: false,
                tournamentId,
                cancellationReason,
                cancelledMatchIds,
                refundedPlayers,
                refundedUnits,
                entrantIds: entrants.rows.map((r) => r.user_id)
            };

        } catch (error) {

            await client.query("ROLLBACK").catch(() => {});

            throw error;

        } finally {

            client.release();

        }

    }

    /**
     * The stable repeated-cancellation answer. Moves nothing.
     * cancellationReason is carried only when the caller names
     * one (the stranded trigger); the double-abandonment repeat
     * shape is exactly what it was before Wave 19.
     */
    static _alreadyCancelled(tournamentId, cancellationReason = null) {
        return {
            success: true,
            alreadyCancelled: true,
            tournamentId,
            ...(cancellationReason
                ? { cancellationReason }
                : {}),
            cancelledMatchIds: [],
            refundedPlayers: 0,
            refundedUnits: 0,
            entrantIds: []
        };
    }

    // ---------------------------------------------------------
    // EXPIRATION
    // ---------------------------------------------------------

    /**
     * Cancels and refunds tournaments that never filled.
     *
     * ---- THE RISK THIS CLOSES ----
     * A tournament that collects three entry fees and never
     * reaches four leaves those escrows LOCKED forever. There is
     * no player action that releases them and no other sweep
     * that would find them. This is the recovery path, and until
     * it existed no paid tournament could safely be offered.
     *
     * ---- WHY IT CANNOT RACE ----
     * It does no work of its own. It finds candidate ids with a
     * cheap unlocked query, then calls cancel() for each, and
     * cancel() re-reads and re-checks the row under FOR UPDATE
     * inside its own transaction. So a tournament that filled,
     * started or was cancelled between the scan and the call is
     * refused there:
     *
     *   started first     -> status IN_PROGRESS, not cancellable
     *   registered first  -> the row is locked until that
     *                        transaction commits, then re-read
     *   cancelled first   -> alreadyCancelled, refunds nobody
     *
     * The scan is therefore a hint, never an authority.
     *
     * @param {object} [options]
     * @param {number} [options.graceMs] - how long after the
     *   registration deadline to wait before refunding.
     * @returns {Promise<object>} what was swept
     */
    static async reapExpiredTournaments({
        graceMs = EXPIRY_GRACE_MS,
        db = pool
    } = {}) {

        const candidates = await db.query(
            `
            SELECT id
            FROM tournaments
            WHERE status = ANY($1)
            AND registration_closes_at IS NOT NULL
            AND registration_closes_at < NOW() -
                ($2::bigint * INTERVAL '1 millisecond')
            AND bracket IS NULL
            ORDER BY registration_closes_at ASC
            LIMIT 20
            `,
            [EXPIRABLE_STATUSES, graceMs]
        );

        const swept = [];

        for (const row of candidates.rows) {

            try {

                const outcome = await TournamentService.cancel(
                    row.id,
                    {
                        reason:
                            "Tournament expired without filling; " +
                            "entry fee refunded.",
                        db
                    }
                );

                if (outcome.success && !outcome.alreadyCancelled) {

                    swept.push({
                        tournamentId: row.id,
                        refundedPlayers: outcome.refundedPlayers,
                        refundedUnits: outcome.refundedUnits
                    });

                }

            } catch (error) {

                // One bad tournament must not stop the sweep.
                console.error(
                    `[tournament] expiry failed for ${row.id}: ` +
                    error.message
                );

            }

        }

        return { scanned: candidates.rows.length, swept };

    }

    /**
     * Pays out a tournament that was decided but never finalised.
     *
     * ---- THE WINDOW THIS RECOVERS ----
     * finalize() has ONE production caller: the .then() chain in
     * server.js's advanceTournament(), which is deliberately
     * fire-and-forget. If the process dies in the moment between
     * the bracket commit and the payout - or finalize() throws a
     * deadlock, or a connection blips - the tournament is left
     * decided and unpaid:
     *
     *     status      IN_PROGRESS
     *     bracket     complete, championId set
     *     prizes      none
     *     escrow      the ENTIRE pool, still locked
     *
     * Every entrant's stake sits in wallets.locked_balance, which
     * they can neither spend nor withdraw, and no other sweep can
     * see it: reapExpiredTournaments() filters `bracket IS NULL`,
     * so a tournament that STARTED is invisible to it forever.
     *
     * TournamentFinalisationRecoveryE2ETest demonstrated exactly
     * that - scanned=0, swept=[], 8,000,000 stranded - before
     * this method existed.
     *
     * ---- IT OWNS NO MONEY LOGIC ----
     * It finds candidates and calls the existing finalize(). There
     * is no second payout path, no prize arithmetic and no escrow
     * handling here. finalize() remains the only thing that pays.
     *
     * ---- WHY IT CANNOT RACE, OR DOUBLE-PAY ----
     * Same architecture as the sweep above: a cheap unlocked scan,
     * then a call that re-checks everything under FOR UPDATE.
     * finalize() takes the tournament row exclusively and refuses
     * on its own terms:
     *
     *   already FINISHED -> alreadyFinalized, pays nobody
     *   CANCELLED        -> refused
     *   not finalizable  -> refused
     *   !isComplete()    -> refused
     *
     * So a live finalisation racing this sweep converges on
     * exactly one payout: whichever transaction takes the lock
     * first wins, and the other reads FINISHED and stops. The scan
     * is a hint, never an authority - which is also why a
     * candidate that finished between the scan and the call is
     * simply a no-op rather than an error.
     *
     * ---- THE COMPLETION PREDICATE IS THE SERVER'S ----
     * isComplete(bracket) is `bracket.championId !== null`, and
     * `bracket` is JSONB, so the same test is expressed directly
     * in SQL. A tournament with any unresolved node has a null
     * championId and is never selected. finalize() then re-checks
     * isComplete() under the lock anyway - belt and braces,
     * because paying out a half-played bracket is the one mistake
     * this must never make.
     *
     * @param {object} [options]
     * @param {number} [options.graceMs] - how long a tournament
     *   must have sat decided-but-unpaid before recovery treats
     *   the live path as having failed.
     * @returns {Promise<object>} what was swept
     */
    static async reapUnfinalisedTournaments({
        graceMs = FINALISATION_RECOVERY_GRACE_MS,
        db = pool
    } = {}) {

        // updated_at is the right clock here, not created_at or
        // started_at: recordMatchResult stamps it in the same
        // statement that persists the completed bracket, so it
        // marks the exact moment this window opened.
        //
        // It is also why no separate boot grace is needed. After a
        // restart, a tournament finalised seconds ago is still
        // fresh and simply is not selected - the staleness window
        // IS the boot protection, exactly as the expiry sweep
        // above relies on registration_closes_at.
        const candidates = await db.query(
            `
            SELECT id
            FROM tournaments
            WHERE status = 'IN_PROGRESS'
            AND bracket IS NOT NULL
            AND bracket->>'championId' IS NOT NULL
            AND updated_at < NOW() -
                ($1::bigint * INTERVAL '1 millisecond')
            ORDER BY updated_at ASC
            LIMIT 20
            `,
            [graceMs]
        );

        const swept = [];

        for (const row of candidates.rows) {

            try {

                const outcome = await TournamentService.finalize(
                    row.id, { db });

                if (outcome.success && !outcome.alreadyFinalized) {

                    swept.push({
                        tournamentId: row.id,
                        championId: outcome.championId,
                        payouts: outcome.payouts || []
                    });

                }

            } catch (error) {

                // One bad tournament must not stop the sweep.
                console.error(
                    "[tournament] finalisation recovery failed " +
                    `for ${row.id}: ${error.message}`
                );

            }

        }

        return { scanned: candidates.rows.length, swept };

    }

    /**
     * Creates a tournament. Server-side only - there is no route
     * to this, and the entry fee must be one the stake allowlist
     * already permits, so a tournament cannot introduce a price
     * point 1v1 does not have.
     */
    static async create({
        name,
        entryFeeUnits,
        maxPlayers,
        registrationClosesAt = null
    } = {}, { db = pool } = {}) {

        if (typeof name !== "string" || !name.trim()) {
            throw new Error("A tournament needs a name.");
        }

        if (!ALLOWED_SIZES.includes(maxPlayers)) {
            throw new Error(
                `Bracket size must be one of ` +
                `${ALLOWED_SIZES.join(", ")}.`
            );
        }

        // Free tournaments are permitted; any PAID tournament must
        // use a stake the server already allows.
        if (entryFeeUnits !== 0 &&
            !isAllowedEntryFee(entryFeeUnits)) {

            throw new Error(
                `Entry fee ${entryFeeUnits} is not an allowed stake.`
            );

        }

        const result = await db.query(
            `
            INSERT INTO tournaments (
                name, status, entry_fee, max_players,
                registration_closes_at
            )
            VALUES ($1, 'REGISTRATION', $2, $3, $4)
            RETURNING *
            `,
            [name.trim(), entryFeeUnits, maxPlayers,
                registrationClosesAt]
        );

        return TournamentService.toPublic(result.rows[0]);

    }

    /**
     * @param {object} db
     * @param {string} tournamentId
     */
    /**
     * Seats a player in an open knockout of `size` at
     * `entryFeeUnits`, opening one when none has a free seat.
     *
     * Find-or-create runs under a pg advisory lock keyed on
     * (size, fee), so two players arriving together join the same
     * event instead of opening two half-empty ones. The seat itself
     * - escrow, balance move, FULL flag - is TournamentService
     * .register, unchanged: this method only chooses WHICH event.
     *
     * Idempotent per (player, size, fee): a player already seated
     * in a live event of that size and fee gets that event back.
     *
     * @returns the register() outcome plus { created, alreadyJoined }
     */
    static async quickJoin(userId, {
        size,
        entryFeeUnits
    } = {}, {
        db = pool,
        register = (id, user) => TournamentService.register(id, user, { db }),
        create = (spec, opts) => TournamentService.create(spec, opts),
        getTournament = (id) => TournamentService.getTournament(id, { db }),
        now = () => Date.now()
    } = {}) {

        if (!userId) {
            return { success: false, reason: REGISTRATION.NOT_FOUND };
        }

        if (!ALLOWED_SIZES.includes(size)) {
            return { success: false, reason: QUICK_JOIN.INVALID_SIZE };
        }

        if (!Number.isSafeInteger(entryFeeUnits) ||
            !isAllowedEntryFee(entryFeeUnits)) {
            return {
                success: false,
                reason: QUICK_JOIN.INVALID_ENTRY_FEE
            };
        }

        const client = await db.connect();
        let locked = false;

        try {

            await client.query(
                "SELECT pg_advisory_lock($1, $2)",
                [QUICK_JOIN_LOCK_CLASS, size * 1_000 +
                    Math.floor(entryFeeUnits / 100_000)]
            );
            locked = true;

            // Already seated in a live event of this size and fee?
            const mine = await client.query(
                `
                SELECT t.id
                FROM tournaments t
                JOIN tournament_players tp ON tp.tournament_id = t.id
                WHERE tp.user_id = $1
                AND tp.status IN ('REGISTERED', 'PLAYING')
                AND t.max_players = $2
                AND t.entry_fee = $3
                AND t.status = ANY($4)
                ORDER BY t.created_at DESC
                LIMIT 1
                `,
                [userId, size, entryFeeUnits, QUICK_JOIN_SEATED]
            );

            if (mine.rows.length > 0) {
                return {
                    success: true,
                    alreadyJoined: true,
                    created: false,
                    tournament: await getTournament(mine.rows[0].id)
                };
            }

            // The oldest event with a free seat and time left.
            const open = await client.query(
                `
                SELECT id
                FROM tournaments
                WHERE status = 'REGISTRATION'
                AND max_players = $1
                AND entry_fee = $2
                AND registered_players < max_players
                AND bracket IS NULL
                AND (registration_closes_at IS NULL
                     OR registration_closes_at >
                        NOW() + $4::interval)
                AND NOT EXISTS (
                    SELECT 1 FROM escrows e
                    WHERE e.tournament_id = tournaments.id
                    AND e.user_id = $3
                )
                ORDER BY created_at ASC
                LIMIT 1
                `,
                [size, entryFeeUnits, userId, QUICK_JOIN_MIN_TIME_LEFT]
            );

            let tournamentId = open.rows.length > 0
                ? open.rows[0].id
                : null;
            let created = false;

            if (!tournamentId) {
                const made = await create({
                    name: quickJoinName(size, entryFeeUnits),
                    entryFeeUnits,
                    maxPlayers: size,
                    registrationClosesAt: new Date(
                        now() + QUICK_JOIN_WINDOW_MS[size])
                }, { db: client });
                tournamentId = made.id;
                created = true;
            }

            const outcome = await register(tournamentId, userId);

            if (!outcome.success && created) {
                // Typically INSUFFICIENT_FUNDS: register() is the
                // only place that reads the wallet. Nobody else can
                // have taken a seat - this event was opened under
                // the lock a moment ago - so remove it before it
                // can show up as an empty listing.
                await client.query(
                    `DELETE FROM tournaments
                     WHERE id = $1 AND registered_players = 0`,
                    [tournamentId]
                );
            }

            return { ...outcome, created, alreadyJoined: false };

        } finally {

            if (locked) {
                await client.query(
                    "SELECT pg_advisory_unlock($1, $2)",
                    [QUICK_JOIN_LOCK_CLASS, size * 1_000 +
                        Math.floor(entryFeeUnits / 100_000)]
                ).catch(() => {});
            }

            client.release();

        }

    }

    /**
     * Gives a player their seat and their entry back, before start.
     *
     * One transaction, the tournament row locked FOR UPDATE first -
     * the same lock register() and start() take - so a leave and
     * the last seat filling cannot interleave: whichever commits
     * first decides, and a leave that finds FULL is refused.
     *
     * The refund is the existing one: _refundLockedTournamentEscrows
     * narrowed to this player, i.e. EscrowService.refundTournamentEscrow
     * with its wallet lock, LOCKED -> REFUNDED compare-and-set and
     * TOURNAMENT_REFUND ledger row. The escrow row stays (REFUNDED)
     * as the audit trail, which is also why the same player can
     * never re-enter this event (escrows_unique_tournament_user);
     * quick join steers them to another one.
     *
     * @param {string} tournamentId
     * @param {string} userId - from the verified token, never a body.
     * @returns {Promise<object>} {success, reason?, refundedUnits?, tournament?}
     */
    static async leave(tournamentId, userId, { db = pool } = {}) {

        if (!tournamentId || !userId) {
            return { success: false, reason: LEAVE.NOT_FOUND };
        }

        const client = await db.connect();

        try {

            await client.query("BEGIN");

            const found = await client.query(
                `
                SELECT *
                FROM tournaments
                WHERE id = $1
                FOR UPDATE
                `,
                [tournamentId]
            );

            if (found.rows.length === 0) {
                await client.query("ROLLBACK");
                return { success: false, reason: LEAVE.NOT_FOUND };
            }

            const tournament = found.rows[0];

            if (tournament.status === "CANCELLED") {
                await client.query("ROLLBACK");
                return { success: false, reason: LEAVE.CANCELLED };
            }

            if (!OPEN_STATUSES.includes(tournament.status) ||
                tournament.bracket !== null) {
                await client.query("ROLLBACK");
                return {
                    success: false,
                    reason: LEAVE.STARTED,
                    status: tournament.status
                };
            }

            const seat = await client.query(
                `
                SELECT seed, status
                FROM tournament_players
                WHERE tournament_id = $1
                AND user_id = $2
                FOR UPDATE
                `,
                [tournamentId, userId]
            );

            if (seat.rows.length === 0 ||
                seat.rows[0].status !== "REGISTERED") {
                await client.query("ROLLBACK");
                return { success: false, reason: LEAVE.NOT_REGISTERED };
            }

            const seed = Number(seat.rows[0].seed);

            const { refundedUnits } =
                await TournamentService._refundLockedTournamentEscrows(
                    client, tournamentId, LEAVE_LEDGER_DESCRIPTION,
                    { userId });

            await client.query(
                `
                DELETE FROM tournament_players
                WHERE tournament_id = $1
                AND user_id = $2
                `,
                [tournamentId, userId]
            );

            // Seeds stay 1..n in joining order: everyone after the
            // leaver moves up one. Two statements, so the unique
            // (tournament_id, seed) constraint never sees two rows
            // on one seed part-way through an UPDATE.
            await client.query(
                `
                UPDATE tournament_players
                SET seed = seed + 1000
                WHERE tournament_id = $1
                AND seed > $2
                `,
                [tournamentId, seed]
            );

            await client.query(
                `
                UPDATE tournament_players
                SET seed = seed - 1001
                WHERE tournament_id = $1
                AND seed > 1000
                `,
                [tournamentId]
            );

            // Decremented, never assigned, mirroring register().
            const updated = await client.query(
                `
                UPDATE tournaments
                SET registered_players = registered_players - 1,
                    prize_pool = prize_pool - $2,
                    updated_at = NOW()
                WHERE id = $1
                RETURNING *
                `,
                [tournamentId, refundedUnits]
            );

            await client.query("COMMIT");

            return {
                success: true,
                reason: LEAVE.OK,
                refundedUnits,
                tournament: TournamentService.toPublic(updated.rows[0])
            };

        } catch (error) {

            await client.query("ROLLBACK").catch(() => {});
            throw error;

        } finally {

            client.release();

        }

    }

    static async getTournament(tournamentId, { db = pool } = {}) {

        const result = await db.query(
            `SELECT * FROM tournaments WHERE id = $1`,
            [tournamentId]
        );

        return result.rows.length
            ? TournamentService.toPublic(result.rows[0])
            : null;

    }

    /**
     * Registered players, in seed order.
     *
     * Exposes the username and the seed and nothing else - no
     * email, no wallet figure, no escrow id.
     */
    static async getPlayers(tournamentId, { db = pool } = {}) {

        const result = await db.query(
            `
            SELECT tp.seed, tp.status, tp.registered_at,
                   u.id, u.public_uid,
                   CASE WHEN lower(u.email) LIKE '%@8ball.bot'
                        THEN 'H' || u.public_uid || ' · HOUSE'
                        ELSE u.username END AS username,
                   (lower(u.email) LIKE '%@8ball.bot') AS house_bot
            FROM tournament_players tp
            JOIN users u ON u.id = tp.user_id
            WHERE tp.tournament_id = $1
            ORDER BY tp.seed ASC
            `,
            [tournamentId]
        );

        return result.rows.map((row) => ({
            userId: row.id,
            username: row.username,
            seed: row.seed,
            status: row.status,
            registeredAt: row.registered_at,
            houseBot: row.house_bot === true
        }));

    }

    /**
     * The only shape that leaves this service.
     *
     * A whitelist, like RankingService.toPublicProfile: fields
     * are named rather than deleted, so a column added by a
     * future migration is not exposed by accident.
     */
    /**
     * Step420D issue15: what the winner gets when the
     * bracket is full - entry x seats, net of the platform
     * fee at the configured bps. Server-computed; the
     * client never derives a prize. Null when the fee rate
     * was not read (callers that cannot read config), so
     * the client falls back to the pool figure + label.
     */
    static winnerGetsUnits(row, feeBps) {
        if (!row || feeBps === null || feeBps === undefined ||
                !Number.isFinite(Number(feeBps))) {
            return null;
        }
        const gross = Number(row.entry_fee) *
            Number(row.max_players);
        if (!Number.isSafeInteger(gross) || gross < 0) {
            return null;
        }
        return gross - platformFeeUnits(gross, Number(feeBps));
    }

    static toPublic(row, feeBps = null) {

        if (!row) {
            return null;
        }

        return {
            id: row.id,
            name: row.name,
            status: row.status,
            entryFeeUnits: Number(row.entry_fee),
            maxPlayers: Number(row.max_players),
            registeredPlayers: Number(row.registered_players),
            prizePoolUnits: Number(row.prize_pool),
            winnerGetsUnits:
                TournamentService.winnerGetsUnits(row, feeBps),
            createdAt: row.created_at,
            registrationClosesAt: row.registration_closes_at,
            startedAt: row.started_at,
            completedAt: row.completed_at
        };

    }

}
