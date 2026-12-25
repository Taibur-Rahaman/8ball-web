import {
    isAllowedEntryFee
} from "../config/stakes.js";

import pool from "../config/database.js";
import MatchService from "./MatchService.js";
import BonusWalletService from "./BonusWalletService.js";
import { isAutoMatchEnabled } from "./SkillPointService.js";
import { readLevelTierConfig } from "./PlatformConfigService.js";
import {
    isLevelTierConfigActive,
    tierForLevel
} from "../../shared/tiers/playerTier.js";
import { routeForQueue }
    from "./InfluencerService.js";

// ============================================================
// MATCHMAKING SERVICE
// ============================================================

// How long a WAITING match stays eligible for matchmaking.
// Beyond this it is treated as abandoned and skipped, so stale
// rows from earlier testing stop poisoning the front of the
// FIFO queue.
//
// NOTE: skipped is not the same as cancelled. Escrow on a stale
// match stays LOCKED - releasing it needs a separate, deliberate
// cleanup path.
const MATCH_STALE_AFTER = "10 minutes";

const PLAYERS_PER_1V1 = 2;

// Used only to validate the test-only scoped reaper argument, so
// a malformed id fails loudly in JS instead of reaching Postgres
// as a cast error mid-sweep.
const UUID_RE =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// One definition of the refund ledger type. MATCH_ENTRY is the
// only other type in use; both are free text as far as the
// schema is concerned, so a typo here would be silent.
export const LEDGER_MATCH_REFUND = "MATCH_REFUND";

export default class MatchmakingService {

    // =========================================================
    // FIND OR CREATE 1V1 MATCH
    // =========================================================
    //
    // Transaction flow - all on ONE client, one transaction:
    //
    //   BEGIN
    //     SELECT candidate ... FOR UPDATE SKIP LOCKED
    //     SELECT wallet FOR UPDATE     <- serialises this USER
    //     duplicate-queue guard        <- now under that lock
    //     count players on candidate
    //     joinPaidMatch(..., client)   <- locks wallet, escrow,
    //                                     seats player, updates pot
    //   COMMIT
    //
    // Lock order: matches -> wallets, matching every other money
    // path. The wallet lock is deliberately AFTER the candidate
    // search - see the comment at the serialisation point.
    //
    // The candidate row stays locked from selection until the
    // player is actually seated. Previously the transaction was
    // committed immediately after SELECT, releasing the lock
    // before the join, and joinPaidMatch then opened its own
    // independent connection - so two players could select the
    // same match and one would fail rather than be rerouted.

    // ---- ONLY WITH SOMEONE WHO IS STILL THERE (2026-12-07) ----
    //
    // options.onlineUserIds, when given, limits the candidates to
    // WAITING matches whose seated player is in that list. A player
    // who queued and then closed the app stays WAITING until the
    // reaper, and the next player at that table used to be seated
    // opposite them: OPPONENT FOUND, stake locked, a table that never
    // opened. Seen on staging. Without the option nothing changes,
    // which keeps every existing caller and test as it was.
    static async join1v1(userId, entryFee, options = {}) {

        if (!userId) {
            throw new Error("userId is required.");
        }

        const onlineUserIds = Array.isArray(options.onlineUserIds)
            ? options.onlineUserIds.filter(
                (id) => typeof id === "string" && UUID_RE.test(id))
            : null;

        // THE authoritative stake gate. Deliberately here, at
        // the service boundary, and not only in the socket
        // handler: every caller - socket, REST, future admin
        // tooling - passes through this function, and this check
        // runs BEFORE pool.connect(), so a rejected stake never
        // opens a transaction, never locks a wallet, never
        // creates an escrow and never creates a match.
        //
        // 0 is the PRACTICE queue (2026-12-13, bot matchmaking):
        // free, no wallet, no escrow, filled with a bot after a
        // wait — see joinPracticeQueue(). It is not an allowed
        // paid stake and isAllowedEntryFee() still refuses it;
        // the 0 here is the one explicit exception.
        if (entryFee !== 0 && !isAllowedEntryFee(entryFee)) {
            throw new Error(
                `Entry fee ${entryFee} is not a permitted stake.`
            );
        }

        // ---- Auto-match toggle (hidden skill point, plan §8) ----
        // OFF means random matching only: the player wants
        // challenges / friends / chosen matches instead. This
        // is the random queue, so OFF refuses it here, before
        // any transaction, wallet lock or escrow. The socket
        // handler turns the throw into a matchmaking:error.
        // Defaults to ON when the preference is unreadable
        // (migration 050 not applied yet), so this gate can
        // never lock every player out of matchmaking.
        if (!(await isAutoMatchEnabled(pool, userId))) {
            // Stable code for the socket catch's allowlist:
            // the player is told auto-matching is off, not
            // SERVER_ERROR. The message stays server-side.
            throw Object.assign(new Error(
                "Auto-matching is off for this player. " +
                "Turn it on in profile settings, or play via " +
                "a challenge or a friend instead."
            ), { code: "AUTO_MATCH_OFF" });
        }

        // ---- PRACTICE QUEUE (2026-12-13, bot matchmaking) ----
        // entryFee 0 never reaches the paid path below: no
        // wallet lock, no escrow, no candidate search. The
        // practice queue fills with a bot only (see
        // server/bots/botMatchmaking.js) — it never pairs two
        // humans, because a 0-fee networked match has no
        // money-free game-over close (settleMatch requires
        // exactly two escrows). The auto-match toggle above
        // still applies: OFF refuses practice too.
        if (entryFee === 0) {
            return MatchmakingService.joinPracticeQueue(userId);
        }

        // ---- Partner accounts (section 8, disabled-first) ----
        // A marked partner's PAID queue is BOT_FILL_ONLY: never
        // seated opposite a real player, either way round
        // (InfluencerService.routeForQueue / pairingAllowed).
        // Paid bot fills do not exist - they are firm-OFF
        // without a house bankroll (botMatchmaking header) -
        // so there is no honest seat to offer yet: refuse
        // BEFORE any transaction, wallet lock or escrow, in
        // words the socket handler can show. Nobody is marked
        // while the program is disabled, so this is inert
        // until Sir's cap/disclosure answers land; the
        // candidate query below additionally excludes
        // partner-seated WAITING matches, so a real seeker
        // can never be seated opposite a partner who queued
        // before being marked.
        const partnerRoute = await routeForQueue(
            pool, userId, { entryFeeUnits: entryFee });
        if (partnerRoute.route === "BOT_FILL_ONLY") {
            throw Object.assign(new Error(
                "Partner accounts cannot enter paid matches " +
                "against real players."
            ), { code: "BOT_FILL_ONLY" });
        }

        console.log(
            `[matchmaking] request user=${userId} ` +
            `mode=1V1 entryFee=${entryFee}`
        );

        const client = await pool.connect();

        try {

            await client.query("BEGIN");

            // -------------------------------------------------
            // A + B. Find an eligible WAITING match
            // -------------------------------------------------
            // Filters:
            //   mode/entry fee  - must match the request
            //   status WAITING  - not started or finished
            //   capacity < 2    - status alone does NOT imply
            //                     room: a 1V1 with two JOINED
            //                     players stays WAITING until
            //                     both mark ready, so without
            //                     this a third player could be
            //                     routed into a full match
            //   not already in  - cannot join your own match
            //   created recently- skip abandoned matches
            //
            // ORDER BY created_at ASC is deliberate: FIFO, the
            // longest-waiting player gets matched first.

            // ---- Level tiers (#3/#5, inert while disabled) ----
            // Ships enabled:false with null cutoffs (Sir's
            // numbers), so this read resolves to the disabled
            // default and the candidate query below is exactly
            // today's FIFO exact-stake search. Only an active
            // config (admin PUT with all cutoffs) adds the
            // seated-player predicate: every seated player
            // within +/-matchLevelWindow levels of the seeker
            // and no Bronze vs blocked-tier pair. Practice
            // (entryFee 0) returned above and is exempt. No
            // eligible candidate -> the seeker waits, as today;
            // the window never widens on its own.
            const levelTierConfig =
                await readLevelTierConfig(client);
            const levelTierActive =
                isLevelTierConfigActive(levelTierConfig);
            const candidateParams = [entryFee, userId];
            let onlineClause = "";
            if (onlineUserIds) {
                candidateParams.push(onlineUserIds);
                onlineClause = `AND EXISTS (
                    SELECT 1
                    FROM match_players mp3
                    WHERE mp3.match_id = m.id
                    AND mp3.user_id = ANY($${candidateParams.length}::uuid[])
                )`;
            }
            let levelTierClause = "";
            if (levelTierActive) {
                const seeker = await client.query(
                    "SELECT level FROM users WHERE id = $1",
                    [userId]);
                if (seeker.rows.length === 0) {
                    throw new Error("User not found.");
                }
                const seekerLevel = Number(seeker.rows[0].level);
                const seekerTier =
                    tierForLevel(seekerLevel, levelTierConfig);
                const { cutoffs, bronzeBlockedVs,
                    matchLevelWindow } = levelTierConfig;
                candidateParams.push(
                    seekerLevel, matchLevelWindow, seekerTier,
                    bronzeBlockedVs, cutoffs.SILVER, cutoffs.GOLD,
                    cutoffs.DIAMOND, cutoffs.TITANIUM);
                const b = candidateParams.length - 8;
                // Seated tier derived in SQL from the same
                // cutoffs tierForLevel uses; NOT EXISTS over
                // all seats, so a bracket-shaped WAITING match
                // can never slip an ineligible seat through.
                levelTierClause = `AND EXISTS (
                    SELECT 1 FROM match_players mp4
                    WHERE mp4.match_id = m.id
                ) AND NOT EXISTS (
                    SELECT 1
                    FROM match_players mp5
                    JOIN users u ON u.id = mp5.user_id
                    WHERE mp5.match_id = m.id
                    AND (
                        ABS(u.level - $${b + 1}) > $${b + 2}
                        OR (
                            $${b + 3} = 'BRONZE'
                            AND (CASE
                                WHEN u.level >= $${b + 8}
                                    THEN 'TITANIUM'
                                WHEN u.level >= $${b + 7}
                                    THEN 'DIAMOND'
                                WHEN u.level >= $${b + 6}
                                    THEN 'GOLD'
                                WHEN u.level >= $${b + 5}
                                    THEN 'SILVER'
                                ELSE 'BRONZE' END)
                                = ANY($${b + 4}::text[])
                        )
                        OR (
                            u.level < $${b + 5}
                            AND $${b + 3} = ANY($${b + 4}::text[])
                        )
                    )
                )`;
            }

            const matchResult = await client.query(
                `
                SELECT m.*
                FROM matches m
                WHERE m.mode = '1V1'
                AND m.status = 'WAITING'
                AND m.entry_fee = $1
                AND m.created_at > NOW() - INTERVAL '${MATCH_STALE_AFTER}'
                AND (
                    SELECT COUNT(*)
                    FROM match_players mp2
                    WHERE mp2.match_id = m.id
                ) < ${PLAYERS_PER_1V1}
                AND NOT EXISTS (
                    SELECT 1
                    FROM match_players mp
                    WHERE mp.match_id = m.id
                    AND mp.user_id = $2
                )
                ${onlineClause}
                ${levelTierClause}
                AND NOT EXISTS (
                    SELECT 1
                    FROM match_players mp6
                    JOIN users u6 ON u6.id = mp6.user_id
                    WHERE mp6.match_id = m.id
                    AND u6.account_type = 'influencer'
                )
                ORDER BY m.created_at ASC
                LIMIT 1
                FOR UPDATE SKIP LOCKED
                `,
                candidateParams
            );

            // -------------------------------------------------
            // C. SERIALISATION POINT - the user's wallet row
            // -------------------------------------------------
            //
            // The 17.11h P0. Two concurrent joins from ONE user
            // each ran the duplicate-queue check below against
            // their own snapshot, neither saw the other's
            // uncommitted match, and both proceeded - locking the
            // stake twice for a single game. A double-tapped Play
            // button is the likeliest trigger there is.
            //
            // Concurrency here is a property of the USER, not of
            // the match, so the user's wallet row is the natural
            // serialisation point. The second transaction blocks
            // on this line until the first COMMITs, and then -
            // READ COMMITTED takes a fresh snapshot per statement
            // - the duplicate check below SEES the committed
            // match and bails.
            //
            // ---- WHY IT IS HERE AND NOT AT BEGIN ----
            // Every money path in this project acquires
            // matches -> ... -> wallets:
            //
            //   join1v1            matches -> wallets
            //   cancelWaitingMatch matches -> match_players
            //                              -> escrows -> wallets
            //   settleMatch        matches -> escrows -> wallets
            //   voidAbandonedMatch matches -> match_players
            //                              -> escrows -> wallets
            //   EscrowService.refund  matches -> escrow -> wallet
            //
            // Locking the wallet at BEGIN would make this path
            // wallets -> matches and invert against all four.
            // Placing it AFTER the candidate search preserves the
            // global order while still serialising the user, so
            // the fix costs nothing in deadlock safety.
            //
            // The row is only LOCKED here; the balance check and
            // the debit stay where they were, inside
            // joinPaidMatch. This adds no accounting.
            await client.query(
                `
                SELECT user_id
                FROM wallets
                WHERE user_id = $1
                FOR UPDATE
                `,
                [userId]
            );

            // -------------------------------------------------
            // D. Duplicate-queue guard - under the wallet lock
            // -------------------------------------------------
            // If this user is already sitting in ANY valid
            // WAITING match, return it rather than opening a
            // second one. Without this, calling joinMatchmaking
            // twice locks the entry fee twice and leaves an
            // orphan match behind - which is exactly how the
            // current stale rows were produced.
            //
            // Deliberately NOT filtered by entry_fee. It used to
            // be, which meant a user queued at one allowed stake
            // could request a different allowed stake and slip
            // past the guard entirely - a second WAITING match, a
            // second wallet lock and a second escrow for one
            // player. Concurrency is a property of the USER, not
            // of the amount they asked for.
            //
            // Candidate MATCHING below still requires an exact
            // entry_fee match; the two concepts are separate.

            const existingQueue = await client.query(
                `
                SELECT m.*
                FROM matches m
                JOIN match_players mp
                  ON mp.match_id = m.id
                WHERE mp.user_id = $1
                AND m.mode = '1V1'
                AND m.status = 'WAITING'
                AND m.created_at > NOW() - INTERVAL '${MATCH_STALE_AFTER}'
                ORDER BY m.created_at ASC
                LIMIT 1
                `,
                [userId]
            );

            if (existingQueue.rows.length > 0) {

                const match = existingQueue.rows[0];

                // ROLLBACK, not COMMIT: nothing was written, and
                // rolling back releases the candidate row this
                // transaction may have locked above so another
                // player can be routed into it immediately.
                await client.query("ROLLBACK");

                console.log(
                    `[matchmaking] already queued ` +
                    `user=${userId} match=${match.id} ` +
                    `- no new match, no additional escrow`
                );

                return {
                    success: true,
                    action: "ALREADY_QUEUED",
                    match
                };

            }


            // -------------------------------------------------
            // Existing match found - join it
            // -------------------------------------------------

            if (matchResult.rows.length > 0) {

                const match = matchResult.rows[0];

                // Re-counted inside the transaction, while the
                // candidate row is still locked.
                const countResult = await client.query(
                    `
                    SELECT COUNT(*)::INTEGER AS count
                    FROM match_players
                    WHERE match_id = $1
                    `,
                    [match.id]
                );

                const playerCount =
                    countResult.rows[0].count;

                const seatNumber = playerCount + 1;

                console.log(
                    `[matchmaking] candidate match=${match.id} ` +
                    `players=${playerCount} ` +
                    `seat=${seatNumber}`
                );

                const joined =
                    await MatchService.joinPaidMatch(
                        match.id,
                        userId,
                        seatNumber,
                        client
                    );

                const updated = await client.query(
                    `SELECT * FROM matches WHERE id = $1`,
                    [match.id]
                );

                await client.query("COMMIT");

                console.log(
                    `[matchmaking] JOINED user=${userId} ` +
                    `match=${match.id} seat=${seatNumber}`
                );

                return {
                    success: true,
                    action: "JOINED",
                    match: updated.rows[0],
                    ...joined
                };

            }

            // -------------------------------------------------
            // No eligible match - create one
            // -------------------------------------------------

            console.log(
                `[matchmaking] no eligible waiting match ` +
                `for entryFee=${entryFee} - creating`
            );

            const match =
                await MatchService.createMatch(
                    "1V1",
                    entryFee,
                    client
                );

            const joined =
                await MatchService.joinPaidMatch(
                    match.id,
                    userId,
                    1,
                    client
                );

            const updated = await client.query(
                `SELECT * FROM matches WHERE id = $1`,
                [match.id]
            );

            await client.query("COMMIT");

            console.log(
                `[matchmaking] CREATED user=${userId} ` +
                `match=${match.id} seat=1`
            );

            return {
                success: true,
                action: "CREATED",
                match: updated.rows[0],
                ...joined
            };

        } catch (error) {

            try {
                await client.query("ROLLBACK");
            } catch {
                // Ignore rollback error
            }

            console.error(
                `[matchmaking] FAILED user=${userId} ` +
                `entryFee=${entryFee}: ${error.message}`
            );

            throw error;

        } finally {

            client.release();

        }

    }

    // =========================================================
    // PRACTICE QUEUE — free, bot-filled (2026-12-13)
    // =========================================================
    //
    // The 0-fee branch of join1v1. Creates a WAITING 1V1 match
    // at entry_fee 0 and seats the human with MatchService.
    // addPlayer — the free path: no wallet lock, no escrow, no
    // pot (0 + 0). The bot-fill sweeper
    // (server/bots/botMatchmaking.js) fills it after
    // BOT_FILL_WAIT_MS, and only then; the first call never
    // returns a bot.
    //
    // ---- serialisation ----
    // The paid path serialises a user on their wallet row. A
    // practice player may have no wallet row at all, so this
    // path serialises on the users row instead (FOR UPDATE):
    // a double-tapped Play blocks on the second transaction
    // until the first COMMITs, and then the duplicate-queue
    // guard below SEES the committed match and returns it
    // instead of creating a second one. Same shape as the paid
    // path, different row.
    //
    // ---- no human pairing, by design ----
    // There is deliberately no candidate search here. Two humans
    // at 0 USDT would play a networked match whose game over
    // cannot close (settleMatch requires exactly two escrows),
    // so both would strand at the result screen. Until
    // settlement grows a 0-fee branch, practice fills with a
    // bot only.
    static async joinPracticeQueue(userId) {

        if (!userId) {
            throw new Error("userId is required.");
        }

        console.log(
            `[matchmaking] practice request user=${userId}`
        );

        const client = await pool.connect();

        try {

            await client.query("BEGIN");

            // Serialisation point for this user (see header).
            const userResult = await client.query(
                `
                SELECT id
                FROM users
                WHERE id = $1
                FOR UPDATE
                `,
                [userId]
            );

            if (userResult.rows.length === 0) {
                await client.query("ROLLBACK");
                throw new Error("User not found.");
            }

            // Duplicate-queue guard: the same query join1v1
            // uses, fee-agnostic by design — one queue per user,
            // paid or practice.
            const existingQueue = await client.query(
                `
                SELECT m.*
                FROM matches m
                JOIN match_players mp
                  ON mp.match_id = m.id
                WHERE mp.user_id = $1
                AND m.mode = '1V1'
                AND m.status = 'WAITING'
                AND m.created_at > NOW() - INTERVAL '${MATCH_STALE_AFTER}'
                ORDER BY m.created_at ASC
                LIMIT 1
                `,
                [userId]
            );

            if (existingQueue.rows.length > 0) {
                const match = existingQueue.rows[0];
                await client.query("ROLLBACK");
                console.log(
                    `[matchmaking] practice already queued ` +
                    `user=${userId} match=${match.id}`
                );
                return {
                    success: true,
                    action: "ALREADY_QUEUED",
                    match,
                    practice: true
                };
            }

            const match = await MatchService.createMatch(
                "1V1", 0, client
            );

            await MatchService.addPlayer(
                match.id, userId, 1, client
            );

            const updated = await client.query(
                `SELECT * FROM matches WHERE id = $1`,
                [match.id]
            );

            await client.query("COMMIT");

            console.log(
                `[matchmaking] practice CREATED user=${userId} ` +
                `match=${match.id}`
            );

            return {
                success: true,
                action: "CREATED",
                match: updated.rows[0],
                practice: true
            };

        } catch (error) {

            try {
                await client.query("ROLLBACK");
            } catch {
                // Ignore rollback error
            }

            console.error(
                `[matchmaking] practice FAILED user=${userId}: ` +
                error.message
            );

            throw error;

        } finally {

            client.release();

        }

    }

    // =========================================================
    // CANCEL A WAITING MATCH
    // =========================================================
    //
    // Returns every LOCKED escrow on a match that has not begun,
    // and marks the match CANCELLED. One transaction: either all
    // players are made whole and the match is closed, or nothing
    // moves at all.
    //
    // ---- why this exists ----
    // joinMatchmaking locks real funds and creates an escrow.
    // Until now there was no way out: a player who queued and
    // walked away had money locked with no path back. A public
    // Play button cannot exist without this.
    //
    // ---- accounting ----
    // Deliberately mirrors the INLINE wallet update in
    // MatchService.createMatch / joinPaidMatch, NOT
    // WalletService.lockFunds() - lockFunds is only reachable
    // from a dev REST route and is not what put these funds in
    // escrow. Reversing the wrong writer would be a plausible
    // way to get the ledger subtly wrong.
    //
    // MATCH_ENTRY records a NEGATIVE amount against
    // available_balance. The refund is its mirror: positive
    // amount, available_balance before and after. locked_balance
    // is not represented in the ledger on either side.
    //
    // ---- lock order ----
    // match -> escrows -> wallets. MatchSettlementService takes
    // escrows -> wallets, so adding the match row at the front
    // keeps the two compatible and cannot deadlock against a
    // concurrent settlement.
    //
    // ---- idempotency ----
    // The match row is locked FOR UPDATE and its status re-read
    // INSIDE that lock. A second caller blocks, then sees
    // CANCELLED and returns without touching a wallet. The
    // locked_balance >= 0 CHECK is a backstop, never the guard.
    //
    // @param {string} matchId
    // @param {string} userId - from the verified socket
    //   handshake. Never from a client payload.
    // @param {object} [options]
    // @param {Function} [options._afterWalletUpdate] - fault
    //   injection for the rollback test ONLY. Called after each
    //   wallet UPDATE and before the escrow UPDATE; throwing
    //   from it must leave the database untouched. Not used by
    //   any production caller.
    static async cancelWaitingMatch(matchId, userId, options = {}) {

        const isSystem = options.system === true;

        if (!matchId || (!userId && !isSystem)) {
            return { ok: false, reason: "NOT_FOUND" };
        }

        const client = await pool.connect();

        try {

            await client.query("BEGIN");

            // ---- 1. match ----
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

                await client.query("ROLLBACK");

                return { ok: false, reason: "NOT_FOUND" };

            }

            const match = matchResult.rows[0];

            // ---- A TOURNAMENT BRACKET MATCH IS NOT OURS (P1F-87) ----
            //
            // A bracket match holds no match escrow - its entry fees
            // live in the tournament pool - and its result drives the
            // bracket. Cancelling it here would refund nothing and
            // leave a CANCELLED match that no bracket path can ever
            // resolve, stranding the whole pool (P1F-85 B1).
            //
            // Checked under the match row lock, before the players,
            // escrows or wallets are touched, so it guards BOTH
            // callers: the stale-match reaper (system) and a player's
            // own matchmaking:cancel. tournament_id is written in the
            // same transaction that creates a bracket match and never
            // changes afterwards.
            if (match.tournament_id !== null &&
                match.tournament_id !== undefined) {

                await client.query("ROLLBACK");

                return { ok: false, reason: "TOURNAMENT_MATCH" };

            }

            // ---- A CHALLENGE MATCH IS NOT OURS EITHER
            // (Wave 11, 2026-12-15) ----
            //
            // Same shape as the tournament guard above. A
            // challenge match (mode CHALLENGE, entry 0) holds no
            // match escrow - its money lives in challenge escrows
            // - and an undecided one sits WAITING until
            // ChallengeService records a result. Cancelling it
            // here would strand the challenge with a CANCELLED
            // table no challenge path can resolve. Checked under
            // the match row lock so it guards every caller: the
            // stale-match reaper, the disconnect release and a
            // player's own matchmaking:cancel.
            if (match.challenge_id !== null &&
                match.challenge_id !== undefined) {

                await client.query("ROLLBACK");

                return { ok: false, reason: "CHALLENGE_MATCH" };

            }

            if (match.status !== "WAITING") {

                await client.query("ROLLBACK");

                // Already cancelled is a SUCCESSFUL no-op, not an
                // error: a retried cancel must not look like a
                // failure to the player.
                if (match.status === "CANCELLED") {

                    return {
                        ok: true,
                        alreadyCancelled: true,
                        matchId,
                        refundedCount: 0,
                        refundedAmount: 0
                    };

                }

                return { ok: false, reason: "NOT_WAITING" };

            }

            // ---- 2. participants ----
            const playerResult = await client.query(
                `
                SELECT user_id
                FROM match_players
                WHERE match_id = $1
                FOR UPDATE
                `,
                [matchId]
            );

            const players = playerResult.rows.map(
                (row) => row.user_id
            );

            // A reaper has no user. Rather than fake a player
            // identity to satisfy this check - which would put a
            // real person's id on an action they did not take -
            // the system actor skips it explicitly.
            //
            // This is NOT an authorisation hole: `system` is only
            // set by server-side callers. The socket handler
            // never forwards it, so a client cannot reach this
            // branch. User authorisation stays exactly where it
            // was, at the participant check below.
            if (!isSystem && !players.includes(userId)) {

                await client.query("ROLLBACK");

                return { ok: false, reason: "NOT_A_PLAYER" };

            }

            // ---- 3. escrows ----
            // Ordered so two concurrent cancellations of the same
            // match always take the wallet locks in the same
            // sequence.
            const escrowResult = await client.query(
                `
                SELECT id, user_id, amount, cash_amount,
                    bonus_amount, status
                FROM escrows
                WHERE match_id = $1
                ORDER BY user_id ASC
                FOR UPDATE
                `,
                [matchId]
            );

            let refundedCount = 0;
            let refundedAmount = 0;

            for (const escrow of escrowResult.rows) {

                // Anything already SETTLED or REFUNDED is left
                // exactly as it is.
                if (escrow.status !== "LOCKED") {
                    continue;
                }

                const amount = Number(escrow.amount);
                // Step414: refund each part to its OWN account.
                const parts = BonusWalletService.escrowParts(escrow);

                // ---- 4. wallet ----
                const walletResult = await client.query(
                    `
                    SELECT available_balance, locked_balance,
                        bonus_balance, bonus_locked_balance
                    FROM wallets
                    WHERE user_id = $1
                    FOR UPDATE
                    `,
                    [escrow.user_id]
                );

                if (walletResult.rows.length === 0) {

                    throw new Error(
                        `No wallet for user ${escrow.user_id}`
                    );

                }

                const wallet = walletResult.rows[0];

                const available = Number(wallet.available_balance);
                const locked = Number(wallet.locked_balance);
                const { bonus, bonusLocked } =
                    BonusWalletService.walletBonus(wallet);

                // An escrow whose funds are not actually locked
                // means the ledger and the wallet disagree. Abort
                // the whole transaction rather than paying out
                // money that was never held.
                if (locked < parts.cashPart ||
                    bonusLocked < parts.bonusPart) {

                    throw new Error(
                        `Locked balance ${locked} is less than ` +
                        `escrow amount ${amount} for user ` +
                        escrow.user_id
                    );

                }

                const newAvailable = available + parts.cashPart;
                const newLocked = locked - parts.cashPart;
                const newBonus = bonus + parts.bonusPart;
                const newBonusLocked = bonusLocked - parts.bonusPart;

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
                    [newAvailable, newLocked, newBonus,
                        newBonusLocked, escrow.user_id]
                );

                // Fault injection point for the rollback test.
                // Production callers never pass this.
                if (typeof options._afterWalletUpdate ===
                    "function") {

                    await options._afterWalletUpdate({
                        escrow, available, newAvailable
                    });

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
                        escrow.user_id,
                        LEDGER_MATCH_REFUND,
                        parts.cashPart,
                        available,
                        newAvailable,
                        matchId,
                        "Matchmaking cancelled; entry fee refunded."
                    ]
                );

                if (parts.bonusPart > 0) {
                    await BonusWalletService.insertBonusLedger(
                        client, {
                            userId: escrow.user_id,
                            type: LEDGER_MATCH_REFUND,
                            amount: parts.bonusPart,
                            before: bonus, after: newBonus,
                            referenceId: matchId,
                            description:
                                "Matchmaking cancelled; bonus " +
                                "stake returned to bonus."
                        });
                }

                await client.query(
                    `
                    UPDATE escrows
                    SET status = 'REFUNDED'
                    WHERE id = $1
                    AND status = 'LOCKED'
                    `,
                    [escrow.id]
                );

                refundedCount += 1;
                refundedAmount += amount;

            }

            // ---- 5. close the match ----
            await client.query(
                `
                UPDATE matches
                SET
                    status = 'CANCELLED',
                    finished_at = NOW()
                WHERE id = $1
                AND status = 'WAITING'
                `,
                [matchId]
            );

            await client.query("COMMIT");

            console.log(
                `[matchmaking] cancelled match=${matchId} ` +
                `by=${isSystem ? "system" : userId} ` +
                `refunded=${refundedCount} ` +
                `amount=${refundedAmount}`
            );

            return {
                ok: true,
                matchId,
                refundedCount,
                refundedAmount,
                players
            };

        } catch (error) {

            try {
                await client.query("ROLLBACK");
            } catch {
                // Ignore rollback error
            }

            console.error(
                `[matchmaking] CANCEL FAILED match=${matchId} ` +
                `user=${userId}: ${error.message}`
            );

            throw error;

        } finally {

            client.release();

        }

    }

    // =========================================================
    // A SEARCH WHOSE PLAYER HAS GONE (2026-12-07)
    // =========================================================
    //
    // Called by server.js once a player's app has been gone for a
    // short grace (a reload or a network blip comes back inside it).
    // Cancels every WAITING 1V1 match they are seated in - alone, or
    // opposite someone still waiting for them to arrive - through
    // the same cancelWaitingMatch transaction the Cancel button uses,
    // as the system actor, exactly as the reaper does. It moves no
    // money itself. Bracket matches are left to the tournament.
    //
    // @returns {Promise<object[]>} one cancelWaitingMatch result per
    //   match, with the seated players, so the caller can tell those
    //   still online that the match is gone and their stake is back.
    static async cancelWaitingMatchesOf(userId) {

        if (typeof userId !== "string" || !UUID_RE.test(userId)) {
            return [];
        }

        const found = await pool.query(
            `
            SELECT m.id
            FROM matches m
            JOIN match_players mp
              ON mp.match_id = m.id
            WHERE mp.user_id = $1
            AND m.mode = '1V1'
            AND m.status = 'WAITING'
            AND m.tournament_id IS NULL
            AND m.challenge_id IS NULL
            ORDER BY m.created_at ASC
            `,
            [userId]
        );

        const results = [];

        for (const row of found.rows) {

            try {

                results.push(await this.cancelWaitingMatch(
                    row.id, null, { system: true }));

            } catch (error) {

                console.error(
                    `[matchmaking] release FAILED match=${row.id} ` +
                    `user=${userId}: ${error.message}`
                );

                results.push({ ok: false, matchId: row.id, reason: "FAILED" });

            }

        }

        return results;

    }

    // =========================================================
    // STALE WAITING MATCH REAPER
    // =========================================================
    //
    // Explicit cancellation only helps a player who is still at
    // the keyboard. Someone who queues and closes the tab leaves
    // funds locked forever. This is the automatic path back.
    //
    // ---- no second money implementation ----
    // Every refund goes through cancelWaitingMatch(), the same
    // verified transaction the socket handler uses. This function
    // only DISCOVERS candidates; it moves no money itself and
    // contains no accounting.
    //
    // ---- discovery is advisory, the lock is authoritative ----
    // The candidate query runs outside any transaction, so a row
    // it returns may already have been claimed by another worker,
    // readied into PLAYING, or cancelled manually by the player.
    // That is fine: cancelWaitingMatch re-reads the status INSIDE
    // its own FOR UPDATE and refuses anything that is no longer
    // WAITING. The discovery list is a hint; the row lock decides.
    //
    // Matches are processed one at a time rather than in
    // parallel, so a large backlog cannot open a connection per
    // stale row.
    //
    // @param {object} [options] - forwarded to
    //   cancelWaitingMatch, including the test-only fault hook.
    static async reapStaleWaitingMatches(options = {}) {

        // Production sweep: UNSCOPED, every stale WAITING match.
        // The scope argument is passed as null here and is not
        // read from `options`, so no caller - test or otherwise -
        // can narrow the production sweep by smuggling a field
        // into the options object.
        return MatchmakingService.#sweep(null, options);

    }

    // ---- TEST-ONLY SCOPED ENTRY POINT ----------------------
    //
    // WHY THIS EXISTS
    // The reaper is a global sweep, which is correct in
    // production and hostile in a test: the development database
    // holds real stale WAITING matches with real LOCKED escrows,
    // and an integration test that calls the unscoped reaper
    // would cancel and refund them. The test needs to exercise
    // the REAL sweep against ONLY the rows it created.
    //
    // WHAT IT DOES NOT CHANGE
    // The staleness predicate is identical - same status filter,
    // same MATCH_STALE_AFTER interval, same ordering, same
    // per-match call into the same cancelWaitingMatch
    // transaction. The id list only INTERSECTS the candidate set;
    // it can never add a match that the production predicate
    // would have rejected. A fixture that is fresh, PLAYING,
    // FINISHED or CANCELLED is still skipped even when its id is
    // named explicitly.
    //
    // WHY A CLIENT CANNOT REACH IT
    //   1. It is not referenced by server.js, any socket handler
    //      or any REST route. The only production caller is
    //      reapStaleWaitingMatches(), which passes null.
    //   2. The scope is a positional argument, not an options
    //      field, so it cannot ride in on a request body that
    //      gets spread into options.
    //   3. It throws in production (NODE_ENV === "production").
    //   4. It throws unless given a non-empty array of
    //      well-formed uuids. There is no default and no
    //      fall-through: an absent, empty or malformed list is an
    //      error, never a full sweep.
    //
    // @param {string[]} matchIds - ids created by the caller.
    // @param {object} [options] - forwarded to cancelWaitingMatch.
    static async __reapOnlyTheseMatchIdsForTests(
        matchIds,
        options = {}
    ) {

        if (process.env.NODE_ENV === "production") {
            throw new Error(
                "__reapOnlyTheseMatchIdsForTests is a test-only " +
                "entry point and must never run in production."
            );
        }

        if (!Array.isArray(matchIds) || matchIds.length === 0) {
            throw new Error(
                "__reapOnlyTheseMatchIdsForTests requires an " +
                "explicit non-empty array of match ids. It does " +
                "NOT fall back to an unscoped sweep."
            );
        }

        for (const id of matchIds) {
            if (typeof id !== "string" || !UUID_RE.test(id)) {
                throw new Error(
                    "__reapOnlyTheseMatchIdsForTests: not a uuid: " +
                    String(id)
                );
            }
        }

        return MatchmakingService.#sweep(matchIds, options);

    }

    /**
     * The one sweep implementation. `onlyMatchIds` is null for
     * the production reaper and an explicit id list for the
     * test-only entry point above; everything else - the
     * predicate, the loop, the accounting - is shared, so the
     * test exercises the real code path rather than a parallel
     * one written to be easy to test.
     *
     * @param {string[]|null} onlyMatchIds
     * @param {object} options
     */
    static async #sweep(onlyMatchIds, options) {

        const scoped = Array.isArray(onlyMatchIds);

        const summary = {
            examined: 0,
            cancelled: 0,
            skipped: 0,
            failed: 0,
            refundedAmount: 0,
            scoped,

            // Which matches were refunded and who sat in them, so
            // server.js can tell anyone still waiting (2026-12-07).
            // The waiting screen used to learn nothing: the money
            // came back and the search went on showing.
            refunded: []
        };

        let candidates;

        try {

            // Same staleness policy matchmaking already uses to
            // decide a match is abandoned - one definition, not
            // a second timeout that could drift from it.
            //
            // The scope clause is an additional AND. It can only
            // ever REMOVE rows from the production candidate set.
            //
            // tournament_id IS NULL (P1F-87): a tournament bracket
            // match is never a paid-match expiry candidate. Its
            // no-show handling belongs to the tournament, not here,
            // and cancelWaitingMatch refuses it under its own lock
            // anyway - this only keeps it out of the candidate list.
            //
            // challenge_id IS NULL (Wave 11, 2026-12-15): the same
            // exclusion for challenge matches. An undecided
            // challenge match is WAITING by design until
            // ChallengeService decides it, however old it gets;
            // its expiry/no-show handling belongs to the
            // challenge, not here. cancelWaitingMatch also
            // refuses it under its own lock (CHALLENGE_MATCH).
            candidates = await pool.query(
                `
                SELECT id
                FROM matches
                WHERE status = 'WAITING'
                AND created_at < NOW() - INTERVAL '${MATCH_STALE_AFTER}'
                AND tournament_id IS NULL
                AND challenge_id IS NULL
                ${scoped ? "AND id = ANY($1::uuid[])" : ""}
                ORDER BY created_at ASC
                `,
                scoped ? [onlyMatchIds] : []
            );

        } catch (error) {

            console.error(
                `[matchmaking] reaper discovery failed: ` +
                error.message
            );

            summary.failed += 1;

            return summary;

        }

        for (const row of candidates.rows) {

            summary.examined += 1;

            try {

                const result = await this.cancelWaitingMatch(
                    row.id,
                    null,
                    { ...options, system: true }
                );

                if (result.ok && result.refundedCount > 0) {

                    summary.cancelled += 1;
                    summary.refundedAmount += result.refundedAmount;
                    summary.refunded.push({
                        matchId: row.id,
                        players: result.players || [],
                        refundedCount: result.refundedCount
                    });

                    console.log(
                        `[matchmaking] reaper cancelled stale ` +
                        `match=${row.id} ` +
                        `refunded=${result.refundedCount} ` +
                        `amount=${result.refundedAmount}`
                    );

                } else {

                    // Someone else got there first, or it left
                    // WAITING between discovery and the lock.
                    summary.skipped += 1;

                }

            } catch (error) {

                // One bad match must not stop the sweep - the
                // others still have players waiting on refunds.
                summary.failed += 1;

                console.error(
                    `[matchmaking] reaper FAILED match=${row.id}: ` +
                    error.message
                );

            }

        }

        return summary;

    }

}
