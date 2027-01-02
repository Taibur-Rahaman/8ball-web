import pool from "../config/database.js";

// The only writer of rating, XP and win/loss records. Called
// inside this file's settlement transaction so the statistics
// commit or roll back with the payout.
import RankingService from "./RankingService.js";

// Rewards + economy (2026-12-12, plan §12/§13): Coins for
// playing and temporary skins for win streaks. These run AFTER
// the settlement transaction COMMITs (see _grantMatchRewards):
// a reward must never be able to roll back a payout, and a
// payout must never depend on a reward.
import CoinsService from "./CoinsService.js";
import TemporarySkinService from "./TemporarySkinService.js";

// Best-shot prize for the loser (2026-12-12, plan §12):
// the shot-stats feed hands the loser's rated shots over
// after COMMIT - see _grantMatchRewards.
import BestShotService from "./BestShotService.js";
import { BEST_SHOT } from "../config/rewards.js";

// The one multi-wallet lock order (P1F-116). Takes this file's own
// transaction client; never a pool.
import { lockWalletsInOrder } from "../wallet/walletLocks.js";
import {
    platformFeeUnits
} from "../../shared/constants/PlatformFee.js";
// Co-founder decision #6: the fee is admin-changeable; the
// configured value is read inside the settlement transaction
// (default 1000 bps = the decided 10% when never changed).
import { readPlatformFeeBps } from "./PlatformConfigService.js";

// Affiliate tracking (plan §7): first_match / wager /
// rake_generated events inside the settlement transaction,
// behind a SAVEPOINT - tracking never blocks a payout.
import AffiliateService from "./AffiliateService.js";

// Badges + avatars (plan §3/§4): level-milestone badges
// inside the settlement transaction behind a SAVEPOINT (a
// badge fault never rolls back a payout), and the good-shot
// avatar claim after COMMIT beside the other rewards.
import BadgeService from "./BadgeService.js";

// P0-1: a challenge_id match settles through ChallengeService
// (its escrows, bracket/king advance), delegated below before
// this file's transaction opens. No cycle: ChallengeService
// does not import this file.
import ChallengeService from "./ChallengeService.js";
import BonusWalletService from "./BonusWalletService.js";

/**
 * The only match status a settlement may run against.
 *
 * Named rather than inlined so the guard below and the tests that
 * cover it cannot drift apart.
 */
export const SETTLEABLE_STATUS = "PLAYING";

export default class MatchSettlementService {

    // =========================================================
    // SETTLE A 1v1 MATCH
    // =========================================================
    //
    // ---- LOCK ORDER: match -> escrows -> wallets ----
    //
    // The match row lock is new in phase 17.10 and its position
    // is not arbitrary. Before this, settlement took
    //
    //     escrows -> wallets -> matches
    //
    // (the matches row was still locked, implicitly, by the
    // UPDATE at the very end) while cancelWaitingMatch takes
    //
    //     matches -> match_players -> escrows -> wallets
    //
    // That is a lock-order INVERSION: a cancel holding the match
    // row and waiting on escrows, against a settle holding
    // escrows and waiting on the match row, is a textbook
    // deadlock. PostgreSQL would detect it and abort one side,
    // surfacing as a failed settlement with both escrows stranded
    // LOCKED.
    //
    // Moving the match lock to the FRONT here makes both money
    // transactions acquire in the same sequence, which removes
    // the inversion. The escrows -> wallets ordering that the
    // existing tests rely on is untouched - matches is prepended,
    // not reordered - and escrows are still taken
    // ORDER BY user_id, as are the wallets.
    //
    // @param {string} matchId
    // @param {string} winnerUserId - MUST come from the server's
    //   own simulation (PoolMatchState). Never from a client.

    // @param {object} [options]
    // @param {{userId: string, graceMs: number}}
    //   [options.requireAbandonedBy] - forfeit guard, added in
    //   17.11c. See the block that consumes it below.
    // @param {{userId: string, timeoutMs: number}}
    //   [options.requireIdleSince] - connected-idle turn timeout
    //   guard. Mutually exclusive with requireAbandonedBy in
    //   practice: one forfeits a player who LEFT, the other a
    //   player who STAYED and stopped playing. See the block that
    //   consumes it below.
    // @param {object} [options.shotFeed] - the ShotStatsFeed
    //   summary for this match (settlePaidMatch's peek of the
    //   ShotRecorder: per-player skill stats + rated shots).
    //   Optional: without it the hidden point moves on win/loss
    //   alone, exactly as before, and no best-shot prize is
    //   attempted.

    static async settleMatch(
        matchId,
        winnerUserId,
        options = {}
    ) {

        // ---- THE SHOT-STATS FEED (2026-12-12,
        // cross-workstream issue 7) ----
        //
        // One feed, read once here, consumed twice below: the
        // per-player skill stats ride into RankingService (the
        // hidden-point sub-scores move on real shot evidence,
        // not win/loss alone) and the loser's rated shots ride
        // into _grantMatchRewards (the best-shot prize, after
        // COMMIT). Both consumers read the same summary, and
        // neither invents its own plumbing. A missing feed is
        // not an error: every consumer below degrades to its
        // old behaviour (win/loss only, no prize attempt).
        const shotFeed = options && options.shotFeed &&
            typeof options.shotFeed === "object"
            ? options.shotFeed
            : null;

        const statsFor = (userId) =>
            (shotFeed && shotFeed.statsByUserId &&
                shotFeed.statsByUserId[userId]) || null;

        const ratedShotsFor = (userId) =>
            (shotFeed && shotFeed.ratedShotsByUserId &&
                shotFeed.ratedShotsByUserId[userId]) || [];

        // ---- CHALLENGE MATCH: DELEGATE (P0-1) ----
        //
        // The engine funnel (game over, disconnect grace,
        // shot-clock, abandonment) lands here for every match
        // kind. A challenge match's money lives in challenge
        // escrows, so ChallengeService.recordMatchResult is
        // its settlement: it re-derives challenge/node/seats
        // from the match row, re-checks the forfeit guards
        // under lock, advances bracket/king, and is idempotent
        // on replay. Probed BEFORE BEGIN so the delegation
        // never waits on this file's own match lock. The
        // outcome shape matches what settlePaidMatch reads.
        const probe = await pool.query(
            "SELECT challenge_id FROM matches WHERE id = $1",
            [matchId]);
        if (probe.rows.length > 0 &&
            probe.rows[0].challenge_id !== null &&
            probe.rows[0].challenge_id !== undefined) {
            const outcome = await new ChallengeService()
                .recordMatchResult({
                    matchId,
                    winnerId: winnerUserId,
                    requireAbandonedBy:
                        (options && options.requireAbandonedBy) || null,
                    requireIdleSince:
                        (options && options.requireIdleSince) || null
                });
            if (!outcome.ok) {
                throw new Error(
                    `Refusing to settle challenge match ${matchId}: ` +
                    `${outcome.reason || "RESULT_REFUSED"}` +
                    (outcome.detail ? ` (${outcome.detail})` : ""));
            }
            // What the result card tells the two players. It said 0
            // for every amount, so the winner of 3.60 USDT read "You
            // get 0.00" (2 Jan 2027). Null when a replay moved
            // nothing: no amount is better than a wrong one.
            const moved = outcome.moved;
            return {
                status: "CHALLENGE_SETTLED",
                challengeId: probe.rows[0].challenge_id,
                totalPot: moved ? moved.potUnits : null,
                winnerStake: moved ? moved.entryUnits : null,
                loserStake: moved ? moved.entryUnits : null,
                winnerPayout: moved ? moved.payoutUnits : null,
                platformFee: moved
                    ? moved.potUnits - moved.payoutUnits : null,
                progression: null,
                challengeOutcome: outcome
            };
        }

        const client = await pool.connect();

        try {

            await client.query("BEGIN");

            // -------------------------------------------------
            // Match status guard - FIRST, and under a row lock
            // -------------------------------------------------
            //
            // Phase 17.9 found that settlement asked only "are
            // both escrows LOCKED?". That is enough to stop a
            // DOUBLE payout, but not enough to stop a FIRST one
            // that should never have happened: a match sitting in
            // WAITING has two LOCKED escrows and would have
            // settled happily. Combined with the dev
            // /api/wallet/test-settle endpoint, that let a player
            // in a live match pay themselves the pot without
            // taking a shot.
            //
            // The check is inside the transaction and under
            // FOR UPDATE deliberately. A status read outside the
            // lock is only a hint: the row can change between the
            // read and the escrow update. Held here, the status
            // that was verified is the status that is still true
            // at COMMIT.
            const matchResult = await client.query(
                `
                SELECT id, status, entry_fee, tournament_id,
                    challenge_id
                FROM matches
                WHERE id = $1
                FOR UPDATE
                `,
                [matchId]
            );

            if (matchResult.rows.length === 0) {

                throw new Error(
                    `Match ${matchId} not found.`
                );

            }

            const matchStatus = matchResult.rows[0].status;

            if (matchStatus !== SETTLEABLE_STATUS) {

                // FINISHED is a REPEAT, not an error condition.
                // settlePaidMatch() in server.js treats any
                // message matching /already/i as a benign second
                // game-over and logs it quietly instead of
                // telling both players their money failed to
                // move. The word "already" is load-bearing - see
                // server.js and GameOverSettlementTest.
                if (matchStatus === "FINISHED") {

                    throw new Error(
                        `Match ${matchId} is already FINISHED; ` +
                        "refusing to settle it twice."
                    );

                }

                // WAITING, CANCELLED, and anything unrecognised
                // all land here. Unknown statuses are refused
                // rather than allowed: a status this code does
                // not understand is not a status it should be
                // moving money on.
                throw new Error(
                    `Refusing to settle match ${matchId}: ` +
                    `status is ${matchStatus}, expected ` +
                    `${SETTLEABLE_STATUS}.`
                );

            }

            // -------------------------------------------------
            // CHALLENGE MATCH - NOT OURS TO SETTLE
            // (Wave 11, 2026-12-15)
            // -------------------------------------------------
            //
            // ChallengeService has always stated this rule - a
            // match whose challenge_id is set carries entry 0
            // and its money lives in challenge escrows, so
            // recordResult() there is its only settlement - but
            // nothing here enforced it. A challenge match that
            // reached PLAYING (the match-engine hook is the
            // planned caller) would have fallen through to the
            // paid path's escrow guard, or worse, paid a pot
            // the challenge settlement also pays.
            //
            // Defence in depth: the probe above delegates every
            // challenge match before BEGIN, so this only fires
            // if challenge_id was set between probe and lock.
            // Refused here, under the same match row lock and
            // after the status guard, so a FINISHED challenge
            // match still reads as the benign "already" repeat
            // above and only a live one lands here. Deliberately
            // NOT phrased with "already": this is a refusal, and
            // the callers that treat /already/i as a no-op must
            // not swallow it. Normal 1v1 and tournament matches
            // have challenge_id NULL and are unaffected.
            if (matchResult.rows[0].challenge_id !== null &&
                matchResult.rows[0].challenge_id !== undefined) {

                throw new Error(
                    `Refusing to settle match ${matchId}: ` +
                    "it belongs to challenge " +
                    `${matchResult.rows[0].challenge_id}; ` +
                    "challenge settlement owns it."
                );

            }

            // -------------------------------------------------
            // PRESENCE LOCK - both seats, before the guards (P1F-82)
            // -------------------------------------------------
            //
            // The reconnect and disconnect writes (clearPlayerLeft,
            // recordPlayerLeft) update ONE match_players row and
            // never take the match row, so the match lock above
            // does not stop them. Without this lock a reconnect
            // could commit between the abandonment guard's read and
            // this transaction's COMMIT, and a player who came back
            // would still be forfeited (P1F-81D).
            //
            // Locking both seats HERE makes those writes wait for
            // this transaction, or - if one committed first - makes
            // the guards below see it. The guards stay separate
            // statements, so each reads a fresh snapshot taken
            // while these rows are already held.
            //
            // Unconditional: every settlement - paid, tournament,
            // game over or forfeit - takes the same order,
            //   matches -> match_players (by user_id) -> ...
            // which is the order MatchVoidService, the WAITING
            // cancellation and the tournament cancellation already
            // use. RankingService later updates these same rows
            // inside this transaction; a transaction never waits
            // on its own locks.
            //
            // P1F-113: the locked rows are KEPT. The tournament
            // branch below authorizes its winner against exactly
            // these seats - read under this lock, so they cannot
            // change before COMMIT.
            const seatLock = await client.query(
                `
                SELECT user_id
                FROM match_players
                WHERE match_id = $1
                ORDER BY user_id
                FOR UPDATE
                `,
                [matchId]
            );

            // -------------------------------------------------
            // FORFEIT GUARDS RUN FOR EVERY MATCH (P1F-81B, G6)
            // -------------------------------------------------
            //
            // Both guards below used to sit AFTER the tournament
            // branch, so a bracket match returned before either
            // ran: a tournament forfeit was settled without
            // re-reading left_at (a player who had reconnected
            // could still be forfeited) and a tournament idle
            // timeout without re-reading last_activity_at.
            //
            // Moved here unchanged - same predicates, same error
            // messages - so they run for BOTH kinds of match,
            // after the status guard and under the same match row
            // lock. They are plain reads; the seat rows they read
            // are already held by the presence lock above (P1F-82),
            // and the ranking update below writes those same rows
            // inside this transaction, which never waits on itself.
            //
            // For a paid match the order is: status guard, the
            // presence lock, these guards, then the escrows.

            // -------------------------------------------------
            // Forfeit guard - still under the SAME match lock
            // -------------------------------------------------
            //
            // NOT accounting. A predicate, and the only reason it
            // has to live in this file is that it cannot live
            // anywhere else and still be correct.
            //
            // The durable abandonment reaper discovers a stale
            // match, verifies it, and then calls settleMatch().
            // It CANNOT hold a match row lock across that call:
            // settleMatch opens its own connection and takes the
            // same row FOR UPDATE, so the reaper would deadlock
            // against itself. Its verification is therefore
            // advisory, and there is a window in which the
            // "abandoned" player reconnects - pool:syncState sets
            // left_at = NULL - between the check and the payout.
            //
            // Re-reading left_at HERE closes that window, because
            // this read happens inside the transaction that is
            // already holding the match row and is the same
            // transaction that will move the money. A player who
            // came back cannot be forfeited.
            //
            // Only the forfeit path passes this. A normal game
            // over omits it entirely and nothing below changes.
            const abandonedBy = options.requireAbandonedBy;

            if (abandonedBy) {

                if (
                    !abandonedBy.userId ||
                    !Number.isFinite(abandonedBy.graceMs)
                ) {
                    throw new Error(
                        "requireAbandonedBy needs a userId and a " +
                        "numeric graceMs."
                    );
                }

                if (abandonedBy.userId === winnerUserId) {
                    throw new Error(
                        "Refusing to forfeit a match to the " +
                        "player who abandoned it."
                    );
                }

                const presence = await client.query(
                    `
                    SELECT
                        left_at,
                        (
                            left_at IS NOT NULL
                            AND left_at <
                                NOW() - ($3::bigint *
                                         INTERVAL '1 millisecond')
                        ) AS still_abandoned
                    FROM match_players
                    WHERE match_id = $1
                    AND user_id = $2
                    `,
                    [matchId, abandonedBy.userId, abandonedBy.graceMs]
                );

                if (presence.rows.length === 0) {
                    throw new Error(
                        `Refusing to forfeit match ${matchId}: ` +
                        "the named player is not a participant."
                    );
                }

                if (presence.rows[0].still_abandoned !== true) {

                    // Deliberately NOT phrased with "already":
                    // this is a refusal, not a benign repeat, and
                    // the callers that treat /already/i as a
                    // no-op must not swallow it.
                    throw new Error(
                        `Refusing to forfeit match ${matchId}: ` +
                        `player ${abandonedBy.userId} is no ` +
                        "longer abandoned (reconnected or within " +
                        "the grace period)."
                    );

                }

                // Winner-side symmetry (defect-A residual): the
                // grace-timer / pool:forfeit callers checked the
                // winner was present BEFORE this transaction; if
                // the winner's own departure committed in between,
                // both players abandoned and CP536 says void +
                // refund both, never pay the absent seat. Re-read
                // the winner's left_at under the same match-row
                // lock and refuse; the durable sweep then voids.
                const winnerPresence = await client.query(
                    `
                    SELECT left_at
                    FROM match_players
                    WHERE match_id = $1
                    AND user_id = $2
                    `,
                    [matchId, winnerUserId]
                );

                if (
                    winnerPresence.rows.length > 0 &&
                    winnerPresence.rows[0].left_at !== null &&
                    winnerPresence.rows[0].left_at !== undefined
                ) {
                    throw new Error(
                        `Refusing to forfeit match ${matchId}: ` +
                        "both players abandoned (winner seat " +
                        "also departed); the sweep must void " +
                        "and refund both."
                    );
                }

            }

            // -------------------------------------------------
            // CONNECTED-IDLE TURN TIMEOUT GUARD
            // -------------------------------------------------
            //
            // The same shape as requireAbandonedBy above, and here
            // for the same reason: the sweep that discovered this
            // candidate cannot hold the match row lock across the
            // call, so everything it checked is advisory and there
            // is a window in which the idle player finally shoots.
            //
            // ---- THIS IS THE STALE-TURN GUARD ----
            //
            // A candidate discovered for turn N must never settle
            // turn N+1. Re-reading last_activity_at HERE is what
            // makes that true, because a resolved shot advances it
            // and this read happens inside the transaction already
            // holding the row that is about to pay out. If the
            // player shot, the timestamp moved, still_idle is
            // false, and nothing happens.
            //
            // Turn OWNERSHIP is deliberately not re-checked here.
            // It lives in memory in PoolMatchState, which this
            // file cannot see and must not learn about - so the
            // division is: MatchAbandonmentService proves WHO was
            // on turn, this proves the turn never ended. Both must
            // hold, and the second is the one that closes the
            // race.
            //
            // ---- AND IT ENFORCES DISJOINTNESS ----
            //
            // still_connected re-checks left_at for BOTH seats. If
            // either player disconnected between discovery and
            // now, this match belongs to the disconnect-grace
            // mechanism and the timeout path must stand down -
            // otherwise the two could both reach settlement for
            // the same match from different premises.
            const idleSince = options.requireIdleSince;

            if (idleSince) {

                if (
                    !idleSince.userId ||
                    !Number.isFinite(idleSince.timeoutMs)
                ) {
                    throw new Error(
                        "requireIdleSince needs a userId and a " +
                        "numeric timeoutMs."
                    );
                }

                if (idleSince.userId === winnerUserId) {
                    throw new Error(
                        "Refusing to forfeit a match to the " +
                        "player who ran out of time."
                    );
                }

                const idleCheck = await client.query(
                    `
                    SELECT
                        (
                            COALESCE(
                                m.last_activity_at, m.started_at
                            ) <
                            NOW() - ($2::bigint *
                                     INTERVAL '1 millisecond')
                        ) AS still_idle,
                        (
                            SELECT COUNT(*)::int
                            FROM match_players mp
                            WHERE mp.match_id = m.id
                            AND mp.left_at IS NOT NULL
                        ) AS departed
                    FROM matches m
                    WHERE m.id = $1
                    `,
                    [matchId, idleSince.timeoutMs]
                );

                if (idleCheck.rows.length === 0) {
                    throw new Error(
                        `Refusing to forfeit match ${matchId}: ` +
                        "match not found."
                    );
                }

                const participant = await client.query(
                    `
                    SELECT 1
                    FROM match_players
                    WHERE match_id = $1
                    AND user_id = $2
                    `,
                    [matchId, idleSince.userId]
                );

                if (participant.rows.length === 0) {
                    throw new Error(
                        `Refusing to forfeit match ${matchId}: ` +
                        "the named player is not a participant."
                    );
                }

                if (idleCheck.rows[0].still_idle !== true) {

                    // Not phrased with "already", for the same
                    // reason as the abandonment refusal above.
                    throw new Error(
                        `Refusing to forfeit match ${matchId}: ` +
                        `player ${idleSince.userId} is no longer ` +
                        "idle (the turn advanced)."
                    );

                }

                if (idleCheck.rows[0].departed > 0) {

                    throw new Error(
                        `Refusing to forfeit match ${matchId} on ` +
                        "timeout: a player has disconnected and " +
                        "the abandonment path owns this match."
                    );

                }

            }

            // -------------------------------------------------
            // TOURNAMENT BRACKET MATCH - no money moves here
            // -------------------------------------------------
            //
            // A bracket match carries no stake of its own: the
            // entry fee was locked into the TOURNAMENT's pooled
            // escrow at registration, long before this match
            // existed. Its result decides who advances, and
            // nothing else. The prize pool stays locked until the
            // tournament finalises.
            //
            // This returns BEFORE the escrow block below, so a
            // zero-fee match can never reach the paid path and
            // trip its "exactly two escrow records" guard. The
            // 1v1 branch underneath is byte-identical to what it
            // was - this is an additional route for a different
            // kind of match, not a relaxation of the old one.
            //
            // Both conditions are required. A zero-fee match with
            // no tournament is a broken paid match and must still
            // fail loudly; a tournament match with a non-zero fee
            // means somebody charged twice and must also fail.
            const matchRow = matchResult.rows[0];

            const isTournamentMatch =
                matchRow.tournament_id !== null &&
                Number(matchRow.entry_fee) === 0;

            if (isTournamentMatch) {

                // ---- WINNER AUTHORIZATION (P1F-113) ----
                //
                // The paid path below refuses a winner who holds no
                // escrow. This branch moves no money, so it checks
                // the SEATS instead: the rows locked by the presence
                // lock above, under the match row lock. All three
                // refusals throw BEFORE the first write here, so the
                // catch below rolls the whole transaction back - no
                // FINISHED status, no winner, no ranking or XP for
                // anybody. P1F-111 O-C showed what happened without
                // this: an outsider was recorded as the winner, a
                // seated player was given the loss, and the bracket
                // could then never advance.
                const seats = seatLock.rows.map((row) => row.user_id);

                if (seats.length !== 2) {
                    throw new Error(
                        "A tournament match must have exactly two seats."
                    );
                }

                if (seats[0] === seats[1]) {
                    throw new Error(
                        "A tournament match must seat two distinct players."
                    );
                }

                if (!seats.includes(winnerUserId)) {
                    throw new Error(
                        "Winner is not a participant in this match."
                    );
                }

                // The loser is the OTHER locked seat - never a
                // caller's value, never an arbitrary row.
                const loserUserId =
                    seats[0] === winnerUserId ? seats[1] : seats[0];

                // The result is still recorded, and the
                // competitive statistics still apply - a
                // tournament win is a win. Only the money is
                // absent, because there is none to move.
                await client.query(
                    `
                    UPDATE matches
                    SET winner_id = $2,
                        status = 'FINISHED',
                        finished_at = NOW()
                    WHERE id = $1
                    AND status <> 'FINISHED'
                    `,
                    [matchId, winnerUserId]
                );

                const progression =
                    await RankingService.applyMatchResult(
                        client,
                        {
                            matchId,
                            winnerUserId,
                            loserUserId,

                            // No stake and no payout: the
                            // XP stake bonus and the lifetime
                            // winnings figure both stay at
                            // zero for a bracket match.
                            entryFeeUnits: 0,
                            winnerPayoutUnits: 0,

                            // The feed, when settlement has
                            // one: sub-scores move on real
                            // shot evidence here too.
                            skillStats: {
                                winner: statsFor(winnerUserId),
                                loser: statsFor(loserUserId)
                            }
                        }
                    );

                // Level-milestone badges (plan §3), same
                // transaction, SAVEPOINT-guarded like the
                // affiliate events below.
                await BadgeService.grantLevelMilestonesGuarded(
                    client, [
                        {
                            userId: winnerUserId,
                            level: progression.winner
                                ? progression.winner.level : 0
                        },
                        {
                            userId: loserUserId,
                            level: progression.loser
                                ? progression.loser.level : 0
                        }
                    ]);

                await AffiliateService
                    .recordMatchAffiliateEventsGuarded(client, {
                        inTransaction: true,
                        matchId,
                        players: [
                            { userId: winnerUserId },
                            { userId: loserUserId }
                        ]
                    });

                await client.query("COMMIT");

                await MatchSettlementService._grantMatchRewards({
                    matchId,
                    winnerUserId,
                    loserUserId,
                    winnerStreak: progression.winner
                        ? progression.winner.currentStreak
                        : 0,
                    // No stake: the best-shot prize needs a
                    // >= 1 USDT loss, so this never awards -
                    // passed for symmetry, the guard inside
                    // refuses it before any query runs.
                    loserStakeUnits: 0,
                    loserShots: ratedShotsFor(loserUserId),
                    winnerShots: ratedShotsFor(winnerUserId)
                });

                await MatchSettlementService
                    ._attachFeaturedBadges(progression, {
                        winnerUserId, loserUserId
                    });

                return {
                    success: true,
                    matchId,
                    winnerUserId,
                    tournamentId: matchRow.tournament_id,
                    totalPot: 0,
                    winnerStake: 0,
                    loserStake: 0,
                    status: "TOURNAMENT_ADVANCE",
                    progression
                };

            }

            // The forfeit and idle-timeout guards now run ABOVE the
            // tournament branch (P1F-81B), still under the match
            // row lock. Nothing between them and this point reads
            // or writes anything for a paid match.

            // -------------------------------------------------
            // Get all escrows for this match
            // -------------------------------------------------

            const escrowResult = await client.query(
                `
                SELECT *
                FROM escrows
                WHERE match_id = $1
                ORDER BY user_id ASC
                FOR UPDATE
                `,
                [matchId]
            );

            if (escrowResult.rows.length !== 2) {

                throw new Error(
                    "A 1v1 match must have exactly two escrow records."
                );

            }

            const escrows = escrowResult.rows;

            // -------------------------------------------------
            // Make sure both escrows are still locked
            // -------------------------------------------------

            for (const escrow of escrows) {

                if (escrow.status !== "LOCKED") {

                    throw new Error(
                        `Escrow ${escrow.id} is already ${escrow.status}.`
                    );

                }

            }

            // -------------------------------------------------
            // Find winner and loser escrow
            // -------------------------------------------------

            const winnerEscrow =
                escrows.find(
                    escrow =>
                        escrow.user_id === winnerUserId
                );

            const loserEscrow =
                escrows.find(
                    escrow =>
                        escrow.user_id !== winnerUserId
                );

            if (!winnerEscrow) {

                throw new Error(
                    "Winner is not a participant in this match."
                );

            }

            if (!loserEscrow) {

                throw new Error(
                    "Could not identify losing player."
                );

            }

            const winnerAmount =
                Number(winnerEscrow.amount);

            const loserAmount =
                Number(loserEscrow.amount);

            const totalPot =
                winnerAmount + loserAmount;

            // ---- THE PLATFORM FEE (10% by default, decision #6) ----
            // Taken once, here, at settlement, at the fee
            // configured at settlement time (read inside this
            // transaction; 1000 bps until an admin changes it).
            // The winner receives the pot minus the fee; the fee
            // is recorded in platform_fees and leaves the player
            // ledger, so wallets + platform_fees + escrows still
            // equals every deposit at any configured fee.
            const feeBps = await readPlatformFeeBps(client);
            const platformFee = platformFeeUnits(totalPot, feeBps);
            const winnerPayout = totalPot - platformFee;

            // -------------------------------------------------
            // Lock both wallets in deterministic order
            // -------------------------------------------------
            // P1F-116: through the shared helper, one statement per
            // wallet, ascending by user_id - the SAME order tournament
            // finalisation and the tournament refund loop now use, so
            // none of them can deadlock against this (P1F-111 B1-B3).
            // Both wallets must exist before any balance is touched;
            // the message is this path's existing one.
            const walletSet = await lockWalletsInOrder(client, [
                winnerUserId,
                loserEscrow.user_id
            ]);

            if (walletSet.missing.length > 0) {
                throw new Error(
                    "Both player wallets must exist."
                );
            }

            // The original statement stays as a RE-READ of the two
            // rows already held above: it waits for nothing, returns
            // the full rows this path reads, and keeps its own
            // existence check below.

            const userIds = [
                winnerUserId,
                loserEscrow.user_id
            ].sort();

            const walletResult = await client.query(
                `
                SELECT *
                FROM wallets
                WHERE user_id = ANY($1::uuid[])
                ORDER BY user_id ASC
                FOR UPDATE
                `,
                [userIds]
            );

            if (walletResult.rows.length !== 2) {

                throw new Error(
                    "Both player wallets must exist."
                );

            }

            const wallets = walletResult.rows;

            const winnerWallet =
                wallets.find(
                    wallet =>
                        wallet.user_id === winnerUserId
                );

            const loserWallet =
                wallets.find(
                    wallet =>
                        wallet.user_id === loserEscrow.user_id
                );

            if (!winnerWallet || !loserWallet) {

                throw new Error(
                    "Could not load both player wallets."
                );

            }

            const winnerLocked =
                Number(
                    winnerWallet.locked_balance
                );

            const loserLocked =
                Number(
                    loserWallet.locked_balance
                );

            // Step414: per-part settlement. Each escrow recorded
            // its cash/bonus split at lock; locked_balance holds
            // only the cash part, bonus_locked_balance the bonus
            // part. Winner: stake parts return to their OWN
            // accounts, profit to CASH. Loser: both parts are
            // consumed (bonus grant remaining burned FIFO).
            const winnerParts =
                BonusWalletService.escrowParts(winnerEscrow);
            const loserParts =
                BonusWalletService.escrowParts(loserEscrow);
            const winnerBonus =
                BonusWalletService.walletBonus(winnerWallet);
            const loserBonus =
                BonusWalletService.walletBonus(loserWallet);
            const winnerCredit = BonusWalletService.settlePayout(
                winnerParts, winnerPayout);

            if (winnerLocked < winnerParts.cashPart ||
                winnerBonus.bonusLocked < winnerParts.bonusPart) {

                throw new Error(
                    "Winner locked balance is insufficient."
                );

            }

            if (loserLocked < loserParts.cashPart ||
                loserBonus.bonusLocked < loserParts.bonusPart) {

                throw new Error(
                    "Loser locked balance is insufficient."
                );

            }

            // -------------------------------------------------
            // Calculate final balances
            // -------------------------------------------------

            const winnerAvailableBefore =
                Number(
                    winnerWallet.available_balance
                );

            const loserAvailableBefore =
                Number(
                    loserWallet.available_balance
                );

            const winnerAvailableAfter =
                winnerAvailableBefore + winnerCredit.cashCredit;

            const winnerLockedAfter =
                winnerLocked - winnerParts.cashPart;

            const loserLockedAfter =
                loserLocked - loserParts.cashPart;

            const winnerBonusAfter =
                winnerBonus.bonus + winnerCredit.bonusCredit;
            const winnerBonusLockedAfter =
                winnerBonus.bonusLocked - winnerParts.bonusPart;
            const loserBonusLockedAfter =
                loserBonus.bonusLocked - loserParts.bonusPart;

            // -------------------------------------------------
            // Update winner wallet
            // -------------------------------------------------

            await client.query(
                `
                UPDATE wallets
                SET
                    available_balance = $1,
                    locked_balance = $2,
                    bonus_balance = $3,
                    bonus_locked_balance = $4,
                    updated_at = NOW()
                WHERE user_id = $5
                `,
                [
                    winnerAvailableAfter,
                    winnerLockedAfter,
                    winnerBonusAfter,
                    winnerBonusLockedAfter,
                    winnerUserId
                ]
            );

            // -------------------------------------------------
            // Update loser wallet
            // -------------------------------------------------

            await client.query(
                `
                UPDATE wallets
                SET
                    locked_balance = $1,
                    bonus_locked_balance = $2,
                    updated_at = NOW()
                WHERE user_id = $3
                `,
                [
                    loserLockedAfter,
                    loserBonusLockedAfter,
                    loserEscrow.user_id
                ]
            );

            // Loser's bonus stake is consumed; winner's shortfall
            // (payout below stake) consumes bonus first too.
            await BonusWalletService.consumeBonusGrants(
                client, loserEscrow.user_id, loserParts.bonusPart);
            await BonusWalletService.consumeBonusGrants(
                client, winnerUserId, winnerCredit.consumedBonus);

            // -------------------------------------------------
            // Mark both escrows settled
            // -------------------------------------------------

            await client.query(
                `
                UPDATE escrows
                SET
                    status = 'SETTLED'
                WHERE match_id = $1
                `,
                [matchId]
            );

            // -------------------------------------------------
            // Winner transaction
            // -------------------------------------------------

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
                VALUES (
                    $1,
                    'MATCH_WIN',
                    $2,
                    $3,
                    $4,
                    $5,
                    $6
                )
                `,
                [
                    winnerUserId,
                    winnerCredit.cashCredit,
                    winnerAvailableBefore,
                    winnerAvailableAfter,
                    matchId,
                    `1v1 match winnings (pot minus ${feeBps / 100}% platform fee).`
                ]
            );

            if (winnerCredit.bonusCredit > 0) {
                await BonusWalletService.insertBonusLedger(client, {
                    userId: winnerUserId, type: "MATCH_WIN",
                    amount: winnerCredit.bonusCredit,
                    before: winnerBonus.bonus,
                    after: winnerBonusAfter,
                    referenceId: matchId,
                    description:
                        "1v1 match bonus stake returned to bonus."
                });
            }

            if (platformFee > 0) {
                await client.query(
                    `
                    INSERT INTO platform_fees (
                        source_kind, source_id,
                        gross_units, fee_units, fee_bps
                    )
                    VALUES ('MATCH', $1, $2, $3, $4)
                    ON CONFLICT (source_kind, source_id) DO NOTHING
                    `,
                    [matchId, totalPot, platformFee, feeBps]
                );
            }


            // -------------------------------------------------
            // Loser transaction
            // -------------------------------------------------
            // Available balance does not change here because
            // the entry fee was already removed when the funds
            // were locked.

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
                VALUES (
                    $1,
                    'MATCH_LOSS',
                    0,
                    $2,
                    $2,
                    $3,
                    $4
                )
                `,
                [
                    loserEscrow.user_id,
                    loserAvailableBefore,
                    matchId,
                    "1v1 match loss; locked stake settled."
                ]
            );

            if (loserParts.bonusPart > 0) {
                await BonusWalletService.insertBonusLedger(client, {
                    userId: loserEscrow.user_id, type: "MATCH_LOSS",
                    amount: 0,
                    before: loserBonus.bonus,
                    after: loserBonus.bonus,
                    referenceId: matchId,
                    description:
                        "1v1 match loss; bonus stake consumed."
                });
            }

            // -------------------------------------------------
            // Persist match completion - SAME transaction
            // -------------------------------------------------
            // Deliberately inside the settlement transaction and
            // not in the caller. If the payout rolls back, the
            // match must not be left claiming to be FINISHED with
            // a winner nobody was paid. One commit, one outcome.
            //
            // The `status <> 'FINISHED'` predicate is now a THIRD
            // line of defence: the status guard at the top of
            // this transaction already proved the row said
            // PLAYING while holding its lock, and the escrow
            // FOR UPDATE plus the LOCKED check make a double
            // payout impossible on their own. Kept anyway - it
            // costs nothing and it documents the invariant.
            await client.query(
                `
                UPDATE matches
                SET
                    winner_id = $2,
                    status = 'FINISHED',
                    finished_at = NOW()
                WHERE id = $1
                AND status <> 'FINISHED'
                `,
                [matchId, winnerUserId]
            );

            // -------------------------------------------------
            // Competitive statistics - SAME transaction
            // -------------------------------------------------
            // Rating, XP, level, win/loss, streaks and lifetime
            // winnings, applied here and nowhere else.
            //
            // Inside this transaction on purpose. Everything
            // above has already proved, under FOR UPDATE, that
            // this match was PLAYING and is being settled for the
            // first time - so this inherits the system's
            // exactly-once guarantee instead of inventing a
            // second one that could disagree with it. A payout
            // that rolls back takes the statistics with it, and a
            // match that never settles - abandoned, voided,
            // refunded - never reaches this line and therefore
            // can never manufacture a win.
            //
            // The service is handed the client, not the pool, so
            // it cannot commit independently. It reads the stakes
            // from the rows this transaction already holds; no
            // value here came from a client.
            const progression = await RankingService.applyMatchResult(
                client,
                {
                    matchId,
                    winnerUserId,
                    loserUserId: loserEscrow.user_id,
                    entryFeeUnits: winnerAmount,
                    winnerPayoutUnits: winnerPayout,

                    // The feed, when settlement has one:
                    // sub-scores move on real shot evidence,
                    // not win/loss alone.
                    skillStats: {
                        winner: statsFor(winnerUserId),
                        loser: statsFor(loserEscrow.user_id)
                    }
                }
            );

            // Level-milestone badges (plan §3), same
            // transaction, SAVEPOINT-guarded: crossing (or
            // having crossed) a milestone level grants its
            // badge here, and a badge fault rolls back only
            // the badges, never the payout above.
            await BadgeService.grantLevelMilestonesGuarded(
                client, [
                    {
                        userId: winnerUserId,
                        level: progression.winner
                            ? progression.winner.level : 0
                    },
                    {
                        userId: loserEscrow.user_id,
                        level: progression.loser
                            ? progression.loser.level : 0
                    }
                ]);

            // Affiliate tracking (plan §7), same transaction,
            // SAVEPOINT-guarded: a tracking fault rolls back
            // only the events, never the payout above. Rake is
            // split by stake share so the two players' shares
            // sum to the platform fee exactly (loser floored,
            // winner takes the remainder).
            const loserRakeShare = totalPot > 0
                ? Math.floor(
                    platformFee * loserAmount / totalPot)
                : 0;

            await AffiliateService
                .recordMatchAffiliateEventsGuarded(client, {
                    inTransaction: true,
                    matchId,
                    players: [
                        {
                            userId: winnerUserId,
                            stakeUnits: winnerAmount,
                            rakeShareUnits:
                                platformFee - loserRakeShare
                        },
                        {
                            userId: loserEscrow.user_id,
                            stakeUnits: loserAmount,
                            rakeShareUnits: loserRakeShare
                        }
                    ]
                });

            await client.query("COMMIT");

            await MatchSettlementService._grantMatchRewards({
                matchId,
                winnerUserId,
                loserUserId: loserEscrow.user_id,
                winnerStreak: progression.winner
                    ? progression.winner.currentStreak
                    : 0,
                loserStakeUnits: loserAmount,
                loserShots: ratedShotsFor(loserEscrow.user_id),
                winnerShots: ratedShotsFor(winnerUserId)
            });

            await MatchSettlementService
                ._attachFeaturedBadges(progression, {
                    winnerUserId,
                    loserUserId: loserEscrow.user_id
                });

            return {
                success: true,
                matchId,
                winnerUserId,
                loserUserId: loserEscrow.user_id,
                winnerStake: winnerAmount,
                loserStake: loserAmount,
                totalPot,
                platformFee,
                winnerPayout,
                winnerCashCredit: winnerCredit.cashCredit,
                winnerBonusCredit: winnerCredit.bonusCredit,
                winnerCashPart: winnerParts.cashPart,
                winnerBonusPart: winnerParts.bonusPart,
                loserCashPart: loserParts.cashPart,
                loserBonusPart: loserParts.bonusPart,
                status: "SETTLED",

                // For the post-match result screen. Purely a
                // report of what was just written - the caller
                // does not act on it and nothing is recomputed
                // from it.
                progression
            };

        } catch (error) {

            await client.query("ROLLBACK");

            throw error;

        } finally {

            client.release();

        }

    }

    /**
     * Attaches each player's slot-1 featured badge id to the
     * progression report (plan §3), AFTER COMMIT.
     *
     * The progression rows themselves do not join user_badges:
     * they are written inside the settlement transaction, and
     * a join there would defeat the SAVEPOINT guard that keeps
     * a missing badge table (pre-061) from aborting a payout.
     * So the badge is read here, post-commit and best-effort,
     * through BadgeService.featuredBadgeForUsers - which
     * already reads a missing table as nobody featuring
     * anything. The winning card consumes the winner's badge
     * (payload.featuredBadge via buildWinningCardFields, and
     * progression.winner.featuredBadge directly); before this
     * no producer ever sent it and the card line silently
     * never appeared.
     *
     * Never throws: a badge read failure leaves the
     * progression exactly as committed and is only logged -
     * it must not reach settleMatch's catch, which would
     * misreport a committed settlement as failed.
     */
    static async _attachFeaturedBadges(progression, {
        winnerUserId, loserUserId, db = pool
    } = {}) {

        if (!progression ||
            (!progression.winner && !progression.loser)) {
            return progression;
        }

        try {

            const featured = await BadgeService
                .featuredBadgeForUsers(
                    db, [winnerUserId, loserUserId]);

            if (progression.winner) {
                progression.winner.featuredBadge =
                    featured.get(winnerUserId) || null;
            }

            if (progression.loser) {
                progression.loser.featuredBadge =
                    featured.get(loserUserId) || null;
            }

        } catch (error) {

            console.error(
                "[badges] progression featured badges " +
                `unavailable: ${error && error.message}`);

        }

        return progression;

    }

    // =========================================================
    // POST-MATCH REWARDS (2026-12-12, plan §12/§13)
    // =========================================================
    //
    // Called AFTER settleMatch COMMITs, never inside the money
    // transaction. Both players earn Coins for playing (the
    // winner more); a win streak of 3+ also earns the winner a
    // temporary skin (3 days at 3-4, 7 days at 5+); and the
    // loser may earn the best-shot prize - BestShotService
    // rates the loser's shots from the settlement feed
    // (loserShots, real shot difficulty at match end) against
    // their prior matches' records. Best-effort on purpose:
    // any failure is logged and swallowed, so a reward can
    // never fail a settlement or roll back a payout. A match
    // that never settles never reaches here, so no reward can
    // be manufactured by an abandoned, voided or refunded
    // match. Without a feed (loserShots empty) no prize is
    // attempted - the Coins and streak skin are unaffected.
    static async _grantMatchRewards({
        matchId, winnerUserId, loserUserId, winnerStreak = 0,
        loserStakeUnits = 0, loserShots = [], winnerShots = [],
        db = pool
    } = {}) {

        try {

            await CoinsService.earnForMatch(db, winnerUserId, {
                won: true, winStreak: winnerStreak, matchId
            });

            await CoinsService.earnForMatch(db, loserUserId, {
                won: false, winStreak: 0, matchId
            });

            const streak = Number(winnerStreak) || 0;

            if (streak >= 3) {

                const skinId = streak >= 5
                    ? "neon"
                    : ["midnight", "crimson", "ocean"][(streak - 1) % 3];

                await TemporarySkinService.grant(
                    db, winnerUserId, skinId,
                    streak >= 5 ? 7 : 3, "WIN_STREAK");

            }

            // ---- BEST-SHOT PRIZE (2026-12-12, plan §12) ----
            //
            // The loser lost at least 1 USDT and played a
            // genuinely great shot in this match, backed by
            // good shots in 2 of their last 3 matches. The
            // stake gate runs FIRST so a bracket match (stake
            // 0) or a feed-less settlement never queries the
            // shot records at all. Its own try/catch, inside
            // the outer best-effort one, so a prize failure
            // logs as a prize failure and can never disturb
            // the Coins above.
            if (Array.isArray(loserShots) && loserShots.length > 0 &&
                Number(loserStakeUnits) >= BEST_SHOT.MIN_LOSS_UNITS) {

                try {

                    const prior = await BestShotService.recentShotsFor(
                        db, loserUserId, {
                            excludeMatchId: matchId,
                            limit: BEST_SHOT.LOOKBACK_MATCHES
                        });

                    const prize = await BestShotService.awardIfEligible(
                        db, {
                            userId: loserUserId,
                            matchId,
                            stakeLostUnits: Number(loserStakeUnits),
                            matchShots: loserShots,
                            priorMatches: prior.ok ? prior.matches : []
                        });

                    if (prize.ok) {
                        console.log(
                            "[rewards] best-shot prize for " +
                            `${loserUserId} match=${matchId} ` +
                            `score=${prize.score} skin=${prize.skinId}`);
                    }

                } catch (error) {

                    console.error(
                        "[rewards] best-shot prize failed for match " +
                        `${matchId}: ` + (error && error.message));

                }

            }

            // ---- GOOD-SHOT AVATAR (plan §4) ----
            // Any settled match, win or lose, any stake: a
            // shot at/above the measured threshold claims the
            // shot avatar once, ever (UNIQUE is the guard).
            // Both seats are checked - the winner's great
            // shot counts exactly like the loser's. Without a
            // feed there are no rated shots and nothing is
            // attempted. Best-effort like everything here.
            for (const [userId, shots] of [
                [winnerUserId, winnerShots],
                [loserUserId, loserShots]
            ]) {

                if (Array.isArray(shots) && shots.length > 0) {

                    const claim = await BadgeService
                        .claimGoodShotAvatar(db, userId, shots);

                    if (claim.granted) {
                        console.log(
                            "[rewards] good-shot avatar for " +
                            `${userId} match=${matchId} ` +
                            `score=${claim.bestScore}`);
                    }

                }

            }

        } catch (error) {

            console.error(
                "[rewards] post-match rewards failed for match " +
                `${matchId}: ` + (error && error.message));

        }

    }

}