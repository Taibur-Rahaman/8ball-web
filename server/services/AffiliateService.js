import crypto from "crypto";

import pool from "../config/database.js";
import {
    NOTIFICATION_KINDS,
    affiliateFirstMatchDedupeKey,
    createNotificationGuarded
} from "./NotificationService.js";
import InviteRewardService, {
    publicInviteOffer
} from "./InviteRewardService.js";

// ============================================================
// AFFILIATE TRACKING (client changes 14 Dec §7, 2026-12-15)
// ============================================================
//
// Attribution (who invited whom, once, immutably at account
// creation) and append-only activity events (signup /
// first_match / deposit / wager / rake_generated). Since
// Step460O (Sir 2026-12-29) an attributed signup also
// auto-friends inviter + invitee (friendships source
// 'INVITE', visible in both friend lists), and the admin-
// configured demo reward (InviteRewardService: bonus /
// Coins / skin / avatar / frame in a season window, never
// cash, never withdrawable) is granted by the signup paths
// after wallet creation. Nothing here credits a cash
// balance or total_winnings.
//
// ---- FAILURE ISOLATION IS THE CONTRACT ----
// Every hook that runs inside someone else's transaction
// (signup, settlement, deposit credit, tournament
// finalisation, challenge entry/settle) goes through a
// SAVEPOINT wrapper below: a tracking fault rolls back only
// the tracking rows, never the account, the payout or the
// deposit. Callers outside a transaction (Google/Facebook
// account creation, which is autocommit) use the plain
// try/catch path - same guarantee, no savepoint to take.
//
// ---- PRIVACY ----
// Raw IPs and device ids are never stored: only SHA-256
// hashes land in referrals, for same-IP/device cluster flags.
// Own-stats show referred players STARRED (Rah***man), never
// balances, never emails. Admin views are behind
// PLATFORM_ADMIN in the router, not here.

export const AFFILIATE_EVENT_KINDS = Object.freeze([
    "signup", "first_match", "deposit", "wager", "rake_generated"
]);

export const REFERRAL_SOURCES = Object.freeze([
    "link", "manual", "google_oauth", "facebook"
]);

// No I/L/O/U/0/1: codes get read aloud, typed from a screenshot
// and copied off a share card, so look-alikes are excluded.
const CODE_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
export const CODE_LENGTH = 8;
const CODE_PATTERN = /^[A-Z0-9]{6,12}$/;

/**
 * A presented code as the database stores it, or null.
 * Case-insensitive, spaces/hyphens ignored (people type codes
 * in groups). Anything else is not a code.
 */
export function normalizeReferralCode(raw) {

    if (typeof raw !== "string") {
        return null;
    }

    const clean = raw.toUpperCase().replace(/[\s-]/g, "");

    return CODE_PATTERN.test(clean) ? clean : null;

}

export function generateReferralCode(
    randomInt = (max) => crypto.randomInt(max)
) {

    let code = "";

    for (let i = 0; i < CODE_LENGTH; i += 1) {
        code += CODE_ALPHABET[randomInt(CODE_ALPHABET.length)];
    }

    return code;

}

/** SHA-256 hex of a signal (IP, device id), or null. */
export function hashSignal(value) {

    if (typeof value !== "string" || value.trim() === "") {
        return null;
    }

    return crypto.createHash("sha256")
        .update(value.trim()).digest("hex");

}

/**
 * Leaderboard-style starred name (plan §1 format (a)):
 * "RahimRocks42" -> "Rah***s42"; short names (<= 6 graphemes)
 * keep only first/last one. Server-side, so the full name of
 * a referred player never crosses the wire to their referrer.
 * (The leaderboard item owns the shared/identity sibling;
 * this copy keeps affiliate scope disjoint - coordinator may
 * dedupe at merge.)
 */
export function starUsername(name) {

    if (typeof name !== "string" || name.trim() === "") {
        return "";
    }

    const clean = name.trim();
    let parts;

    try {
        parts = Array.from(
            new Intl.Segmenter(undefined,
                { granularity: "grapheme" }).segment(clean),
            (part) => part.segment);
    } catch {
        parts = Array.from(clean);
    }

    if (parts.length <= 2) {
        return `${parts[0]}***`;
    }

    if (parts.length <= 6) {
        return `${parts[0]}***${parts[parts.length - 1]}`;
    }

    return parts.slice(0, 3).join("") + "***" +
        parts.slice(-3).join("");

}

/**
 * Split a platform fee into per-player rake shares,
 * proportional to stake, summing to the fee EXACTLY
 * (Wave 6, 2026-12-15). Largest-remainder: floor every
 * exact share, then hand the leftover units one each to
 * the largest fractional remainders (ties keep caller
 * order, which callers pass as escrow-id order, so the
 * split is deterministic). BigInt throughout: fee x stake
 * in smallest units can pass 2^53 on a large pool, and a
 * float here would make shares sum to fee +/- a unit -
 * the one thing rake attribution must never do.
 *
 * @param {Array<{stakeUnits:number}>} players
 * @param {number} feeUnits retained fee, smallest units
 * @returns {number[]} share per player, same order;
 *   all zero when there is no fee or no stake.
 */
export function splitRakeShares(players = [], feeUnits = 0) {

    const stakes = (players || []).map((player) =>
        BigInt(Math.max(0,
            Math.trunc(Number(player && player.stakeUnits) || 0))));
    const fee = BigInt(Math.max(0,
        Math.trunc(Number(feeUnits) || 0)));
    const totalStake = stakes.reduce((sum, v) => sum + v, 0n);

    if (fee === 0n || totalStake === 0n) {
        return stakes.map(() => 0);
    }

    const shares = stakes.map((stake) =>
        (fee * stake) / totalStake);
    const remainders = stakes.map((stake, i) => ({
        i,
        // Common denominator (totalStake), so comparing
        // numerators compares the fractional parts exactly.
        rem: (fee * stake) % totalStake
    }));
    let leftover = fee -
        shares.reduce((sum, v) => sum + v, 0n);

    remainders.sort((a, b) =>
        a.rem === b.rem ? a.i - b.i
            : (a.rem > b.rem ? -1 : 1));

    for (const { i } of remainders) {
        if (leftover <= 0n) break;
        // A zero-stake seat generated no rake; never hand
        // it a leftover unit. (Its remainder is 0, so this
        // only bites when every remainder is 0 - leftover
        // is then 0 too - but the guard keeps the rule
        // explicit rather than emergent.)
        if (stakes[i] === 0n) continue;
        shares[i] += 1n;
        leftover -= 1n;
    }

    return shares.map((v) => Number(v));

}

const num = (v) => (v === null || v === undefined ? 0 : Number(v));

export default class AffiliateService {

    /**
     * The user's code, generated on first use. Existing
     * players need no backfill: the dashboard asks, the code
     * appears, and it is stable from then on.
     */
    static async ensureAffiliateCode(db, userId) {

        const existing = await db.query(
            "SELECT code FROM affiliate_codes WHERE user_id = $1",
            [userId]);

        if (existing.rows.length) {
            return existing.rows[0].code;
        }

        for (let attempt = 0; attempt < 8; attempt += 1) {

            const inserted = await db.query(
                `INSERT INTO affiliate_codes (user_id, code)
                 VALUES ($1, $2)
                 ON CONFLICT DO NOTHING
                 RETURNING code`,
                [userId, generateReferralCode()]);

            if (inserted.rows.length) {
                return inserted.rows[0].code;
            }

            // Lost a race with ourselves, or the generated
            // code collided with someone else's. Re-read: if
            // we now have a code, that is the answer.
            const raced = await db.query(
                "SELECT code FROM affiliate_codes WHERE user_id = $1",
                [userId]);

            if (raced.rows.length) {
                return raced.rows[0].code;
            }

        }

        throw new Error("Could not generate an affiliate code.");

    }

    /**
     * Attribute a brand-new account to a referrer. Set once,
     * immutable: a second attempt for the same referred user
     * is a no-op, whoever asks. Self-referral is refused (and
     * flagged). Unknown/absent codes attribute nothing and
     * never fail the signup.
     *
     * THROWS on database faults - callers use the guarded
     * wrapper below so a fault cannot take the signup with it.
     *
     * @returns {{attributed: boolean, reason?: string,
     *   referrerUserId?: string, flags?: string[]}}
     */
    static async attributeReferral(db, {
        referredUserId,
        code,
        source = "manual",
        ipAddress = null,
        deviceId = null
    } = {}) {

        const normalized = normalizeReferralCode(code);

        if (!normalized || !referredUserId) {
            return { attributed: false, reason: "NO_CODE" };
        }

        const owner = await db.query(
            "SELECT user_id FROM affiliate_codes WHERE code = $1",
            [normalized]);

        if (!owner.rows.length) {
            return { attributed: false, reason: "UNKNOWN_CODE" };
        }

        const referrerUserId = owner.rows[0].user_id;

        if (referrerUserId === referredUserId) {

            await db.query(
                `INSERT INTO affiliate_cluster_flags
                     (referred_user_id, referrer_user_id, flag)
                 VALUES ($1, $2, 'self_referral_attempt')
                 ON CONFLICT DO NOTHING`,
                [referredUserId, referrerUserId]);

            return { attributed: false, reason: "SELF_REFERRAL" };

        }

        const ipHash = hashSignal(ipAddress);
        const deviceHash = hashSignal(deviceId);
        const safeSource = REFERRAL_SOURCES.includes(source)
            ? source : "manual";

        const inserted = await db.query(
            `INSERT INTO referrals (
                 referred_user_id, referrer_user_id, code,
                 source, signup_ip_hash, signup_device_hash
             ) VALUES ($1, $2, $3, $4, $5, $6)
             ON CONFLICT (referred_user_id) DO NOTHING
             RETURNING referred_user_id`,
            [referredUserId, referrerUserId, normalized,
                safeSource, ipHash, deviceHash]);

        if (!inserted.rows.length) {
            return { attributed: false, reason: "ALREADY_ATTRIBUTED" };
        }

        await AffiliateService._insertEvent(db, {
            referrerUserId,
            referredUserId,
            kind: "signup",
            amountUnits: null,
            referenceId: null
        });

        const flags = await AffiliateService._clusterFlags(db, {
            referredUserId,
            referrerUserId,
            ipAddress,
            ipHash,
            deviceHash
        });

        // Step460O: invite-code signup auto-friends the
        // pair (Sir) - ACCEPTED at once, source 'INVITE',
        // so each sees the other in their friend list.
        const friendAdded = await AffiliateService
            ._autoFriend(db, referrerUserId, referredUserId);

        return {
            attributed: true, referrerUserId, flags, friendAdded
        };

    }

    /**
     * Make inviter + invitee accepted friends. A pending
     * request either way is accepted; a dismissed pair is
     * left alone (a deliberate unfriend outranks the
     * invite); the inviter's friends cap (FriendshipService
     * MAX_FRIENDS = 200, restated to avoid an import cycle
     * through notifications) is honoured - attribution
     * stands either way, only the friendship is skipped.
     */
    static async _autoFriend(db, referrerUserId, referredUserId) {

        const dismissed = await db.query(
            `SELECT 1 FROM friendship_dismissals
              WHERE (user_id = $1 AND other_id = $2)
                 OR (user_id = $2 AND other_id = $1)
              LIMIT 1`,
            [referrerUserId, referredUserId]);

        if (dismissed.rows.length) {
            return false;
        }

        const accepted = await db.query(
            `UPDATE friendships
                SET status = 'ACCEPTED', accepted_at = now(),
                    source = 'INVITE'
              WHERE status = 'PENDING'
                AND ((requester_id = $1 AND addressee_id = $2)
                  OR (requester_id = $2 AND addressee_id = $1))
              RETURNING id`,
            [referrerUserId, referredUserId]);

        if (accepted.rows.length) {
            return true;
        }

        const existing = await db.query(
            `SELECT 1 FROM friendships
              WHERE (requester_id = $1 AND addressee_id = $2)
                 OR (requester_id = $2 AND addressee_id = $1)
              LIMIT 1`,
            [referrerUserId, referredUserId]);

        if (existing.rows.length) {
            return true; // already friends
        }

        const count = await db.query(
            `SELECT COUNT(*)::int AS n FROM friendships
              WHERE status = 'ACCEPTED'
                AND (requester_id = $1 OR addressee_id = $1)`,
            [referrerUserId]);

        if (Number(count.rows[0].n) >= 200) {
            return false;
        }

        const inserted = await db.query(
            `INSERT INTO friendships
                 (requester_id, addressee_id, status,
                  accepted_at, source)
             VALUES ($1, $2, 'ACCEPTED', now(), 'INVITE')
             ON CONFLICT DO NOTHING
             RETURNING id`,
            [referrerUserId, referredUserId]);

        return inserted.rows.length > 0;

    }

    /**
     * Same-IP / same-device cluster detection. A flag is a
     * question for admin review, never a refusal: attribution
     * stands, enforcement policy belongs to whenever benefits
     * launch.
     */
    static async _clusterFlags(db, {
        referredUserId, referrerUserId,
        ipAddress, ipHash, deviceHash
    }) {

        const flags = [];

        if (ipHash) {

            // Another referred account from this IP, OR the
            // referrer themselves signing in from it
            // (refresh_tokens keeps the raw address; it is
            // compared, never copied into affiliate tables).
            const sameIp = await db.query(
                `SELECT 1 WHERE EXISTS (
                     SELECT 1 FROM referrals
                      WHERE signup_ip_hash = $1
                        AND referred_user_id <> $2
                 ) OR EXISTS (
                     SELECT 1 FROM refresh_tokens
                      WHERE user_id = $3
                        AND ip_address = $4
                 ) LIMIT 1`,
                [ipHash, referredUserId, referrerUserId,
                    ipAddress || ""]);

            if (sameIp.rows.length) {
                flags.push("same_ip");
            }

        }

        if (deviceHash) {

            const sameDevice = await db.query(
                `SELECT 1 FROM referrals
                  WHERE signup_device_hash = $1
                    AND referred_user_id <> $2
                  LIMIT 1`,
                [deviceHash, referredUserId]);

            if (sameDevice.rows.length) {
                flags.push("same_device");
            }

        }

        for (const flag of flags) {
            await db.query(
                `INSERT INTO affiliate_cluster_flags
                     (referred_user_id, referrer_user_id, flag)
                 VALUES ($1, $2, $3)
                 ON CONFLICT DO NOTHING`,
                [referredUserId, referrerUserId, flag]);
        }

        return flags;

    }

    static async _insertEvent(db, {
        referrerUserId, referredUserId, kind,
        amountUnits = null, referenceId = null
    }) {

        const inserted = await db.query(
            `INSERT INTO affiliate_events (
                 referrer_user_id, referred_user_id, kind,
                 amount_units, reference_id
             ) VALUES ($1, $2, $3, $4, $5)
             ON CONFLICT DO NOTHING
             RETURNING id`,
            [referrerUserId, referredUserId, kind,
                amountUnits, referenceId]);

        return inserted.rows.length > 0;

    }

    /**
     * Record one activity event for a referred player. A
     * player with no referrer records nothing. Idempotent per
     * the migration's unique indexes (signup/first_match once
     * ever; the rest once per reference).
     *
     * THROWS on database faults - guarded wrapper below.
     */
    static async recordAffiliateEvent(db, {
        referredUserId, kind,
        amountUnits = null, referenceId = null
    } = {}) {

        if (!AFFILIATE_EVENT_KINDS.includes(kind) ||
            !referredUserId) {
            return false;
        }

        const referral = await db.query(
            `SELECT referrer_user_id FROM referrals
              WHERE referred_user_id = $1`,
            [referredUserId]);

        if (!referral.rows.length) {
            return false;
        }

        const amount = amountUnits === null ||
            amountUnits === undefined
            ? null
            : Math.max(0, Math.trunc(Number(amountUnits) || 0));

        const inserted = await AffiliateService._insertEvent(db, {
            referrerUserId: referral.rows[0].referrer_user_id,
            referredUserId,
            kind,
            amountUnits: amount,
            referenceId
        });

        // AFFILIATE_FIRST_MATCH notification (Wave 13): the
        // referrer hears their invitee played a first match.
        // Only on the once-ever insert, deduped per referred
        // player, savepoint-guarded so a notification fault
        // never rolls back the tracking row or the settlement
        // around it, and never announced live - this runs
        // inside the settlement transaction, and the lobby
        // badge refetches the unread count on entry. The name
        // is starred here, per this service's privacy rule:
        // the referrer never receives the full username.
        // Tracking only - no benefit exists, none is promised.
        if (inserted && kind === "first_match") {

            // The name lookup and the insert share one
            // savepoint: a fault in either rolls back only
            // the notification, never the tracking row above
            // or the settlement around it.
            let savepoint = false;

            try {
                await db.query("SAVEPOINT notification_lookup");
                savepoint = true;
            } catch {
                savepoint = false;
            }

            try {

                let actorName = null;

                const named = await db.query(
                    `SELECT username FROM users WHERE id = $1`,
                    [referredUserId]);

                if (named.rows.length) {
                    actorName = starUsername(
                        named.rows[0].username) || null;
                }

                await createNotificationGuarded(db, {
                    userId: referral.rows[0].referrer_user_id,
                    kind: NOTIFICATION_KINDS
                        .AFFILIATE_FIRST_MATCH,
                    actorName,
                    targetId: referredUserId,
                    dedupeKey: affiliateFirstMatchDedupeKey(
                        referredUserId)
                });

                if (savepoint) {
                    await db.query(
                        "RELEASE SAVEPOINT notification_lookup")
                        .catch(() => {});
                }

            } catch (error) {

                if (savepoint) {
                    await db.query(
                        "ROLLBACK TO SAVEPOINT " +
                        "notification_lookup").catch(() => {});
                    await db.query(
                        "RELEASE SAVEPOINT notification_lookup")
                        .catch(() => {});
                }

                console.error(
                    "[affiliate] first-match notification " +
                    "failed - tracking stands: " +
                    (error && error.message));

            }

        }

        return inserted;

    }

    /**
     * Settlement hook: for each seated player, first_match
     * (once ever), wager (their stake) and rake_generated
     * (their proportional share of the platform fee, computed
     * by the caller so shares sum to the fee). Zero-amount
     * wager/rake rows are not written - a free match is a
     * first_match, not a wager.
     */
    static async recordMatchAffiliateEvents(db, {
        matchId, players = []
    } = {}) {

        let recorded = 0;

        for (const player of players) {

            if (!player || !player.userId) {
                continue;
            }

            if (await AffiliateService.recordAffiliateEvent(db, {
                referredUserId: player.userId,
                kind: "first_match",
                referenceId: matchId || null
            })) {
                recorded += 1;
            }

            if (num(player.stakeUnits) > 0 &&
                await AffiliateService.recordAffiliateEvent(db, {
                    referredUserId: player.userId,
                    kind: "wager",
                    amountUnits: player.stakeUnits,
                    referenceId: matchId || null
                })) {
                recorded += 1;
            }

            if (num(player.rakeShareUnits) > 0 &&
                await AffiliateService.recordAffiliateEvent(db, {
                    referredUserId: player.userId,
                    kind: "rake_generated",
                    amountUnits: player.rakeShareUnits,
                    referenceId: matchId || null
                })) {
                recorded += 1;
            }

        }

        return recorded;

    }

    /**
     * Pooled-pot hook (Wave 6, 2026-12-15): tournament
     * finalisation and challenge settlement, where N escrows
     * fund one pot and the platform keeps `feeUnits` of it.
     * Per seated player: wager (their stake, only when
     * `includeWager` - challenge entry already recorded it
     * at lock time, so challenge settlement passes false)
     * and rake_generated (their stake-proportional share of
     * the RETAINED fee via splitRakeShares, so the shares of
     * every referred seat sum to the fee exactly; seats with
     * no referrer record nothing, by design).
     *
     * Reference: `player.referenceId` wins over the pool
     * `referenceId`. Tournament finalise passes the
     * tournament id for everyone (one finalise, one escrow
     * per player); challenge settlement passes each player's
     * escrow id, because a King challenge settles many pots
     * under one challenge id and the per-reference unique
     * index would otherwise collapse every defence after
     * the first. Either way a retried hook records nothing
     * twice. Zero wager/rake rows are not written.
     */
    static async recordPoolAffiliateEvents(db, {
        referenceId = null, players = [], feeUnits = 0,
        includeWager = true
    } = {}) {

        const seats = (players || [])
            .filter((player) => player && player.userId);
        const shares = splitRakeShares(seats, feeUnits);
        let recorded = 0;

        for (let i = 0; i < seats.length; i += 1) {

            const player = seats[i];
            const ref = player.referenceId || referenceId || null;

            if (includeWager && num(player.stakeUnits) > 0 &&
                await AffiliateService.recordAffiliateEvent(db, {
                    referredUserId: player.userId,
                    kind: "wager",
                    amountUnits: player.stakeUnits,
                    referenceId: ref
                })) {
                recorded += 1;
            }

            if (shares[i] > 0 &&
                await AffiliateService.recordAffiliateEvent(db, {
                    referredUserId: player.userId,
                    kind: "rake_generated",
                    amountUnits: shares[i],
                    referenceId: ref
                })) {
                recorded += 1;
            }

        }

        return recorded;

    }

    // --------------------------------------------------------
    // Guarded wrappers - the failure-isolation contract.
    // `inTransaction` callers get a SAVEPOINT; autocommit
    // callers get plain try/catch. Neither ever throws.
    // --------------------------------------------------------

    static async _guarded(client, inTransaction, work, fallback) {

        if (!inTransaction) {

            try {
                return await work();
            } catch {
                return fallback;
            }

        }

        await client.query("SAVEPOINT affiliate_tracking");

        try {

            const result = await work();
            await client.query("RELEASE SAVEPOINT affiliate_tracking");
            return result;

        } catch {

            await client.query(
                "ROLLBACK TO SAVEPOINT affiliate_tracking");
            await client.query("RELEASE SAVEPOINT affiliate_tracking");
            return fallback;

        }

    }

    static attributeReferralGuarded(client, options = {}) {

        const { inTransaction = false, ...rest } = options;

        return AffiliateService._guarded(
            client, inTransaction,
            () => AffiliateService.attributeReferral(client, rest),
            { attributed: false, reason: "TRACKING_FAILED" });

    }

    static recordAffiliateEventGuarded(client, options = {}) {

        const { inTransaction = false, ...rest } = options;

        return AffiliateService._guarded(
            client, inTransaction,
            () => AffiliateService.recordAffiliateEvent(client, rest),
            false);

    }

    static recordMatchAffiliateEventsGuarded(client, options = {}) {

        const { inTransaction = false, ...rest } = options;

        return AffiliateService._guarded(
            client, inTransaction,
            () => AffiliateService.recordMatchAffiliateEvents(
                client, rest),
            0);

    }

    static recordPoolAffiliateEventsGuarded(client, options = {}) {

        const { inTransaction = false, ...rest } = options;

        return AffiliateService._guarded(
            client, inTransaction,
            () => AffiliateService.recordPoolAffiliateEvents(
                client, rest),
            0);

    }

    // --------------------------------------------------------
    // Reads
    // --------------------------------------------------------

    /**
     * Own stats only. Referred players are starred, balances
     * are never selected. `invitesJoined` is the joined count:
     * invite-link clicks are not tracked in v1 (the landing
     * page is the SPA root, no server hit to count honestly),
     * so the dashboard says "friends joined", not "invites
     * sent".
     */
    static async getAffiliateStats(db = pool, userId) {

        const code = await AffiliateService.ensureAffiliateCode(
            db, userId);

        // Step460O: reward tables may not exist pre-085;
        // stats must still load (offer reads as disabled).
        const grantsTable = await db.query(
            "SELECT to_regclass(" +
            "'public.invite_reward_grants') AS t");
        const hasGrants = Boolean(
            grantsTable.rows[0] && grantsTable.rows[0].t);

        const [signups, active, totals, referred, invitedBy,
            rewardConfig, myReward] =
            await Promise.all([
                db.query(
                    `SELECT COUNT(*)::int AS n FROM referrals
                      WHERE referrer_user_id = $1`, [userId]),
                db.query(
                    `SELECT COUNT(DISTINCT referred_user_id)::int AS n
                       FROM affiliate_events
                      WHERE referrer_user_id = $1
                        AND kind IN ('first_match', 'wager')`,
                    [userId]),
                db.query(
                    `SELECT kind, COUNT(*)::int AS n,
                            COALESCE(SUM(amount_units), 0)::bigint
                                AS amount
                       FROM affiliate_events
                      WHERE referrer_user_id = $1
                      GROUP BY kind`, [userId]),
                db.query(
                    `SELECT u.username, r.attributed_at,
                            EXISTS (
                                SELECT 1 FROM affiliate_events e
                                 WHERE e.referred_user_id =
                                       r.referred_user_id
                                   AND e.kind = 'first_match'
                            ) AS has_played,
                            ${hasGrants ? `EXISTS (
                                SELECT 1
                                  FROM invite_reward_grants g
                                 WHERE g.referred_user_id =
                                       r.referred_user_id
                            )` : "FALSE"} AS reward_granted
                       FROM referrals r
                       JOIN users u
                         ON u.id = r.referred_user_id
                      WHERE r.referrer_user_id = $1
                      ORDER BY r.attributed_at DESC
                      LIMIT 50`, [userId]),
                // Step460O invitee side: who invited ME.
                // Full name - the pair are auto-friends, so
                // each already sees the other's name in
                // their friend list.
                db.query(
                    `SELECT u.username, r.code,
                            r.attributed_at
                       FROM referrals r
                       JOIN users u
                         ON u.id = r.referrer_user_id
                      WHERE r.referred_user_id = $1`,
                    [userId]),
                InviteRewardService.getConfig(db),
                InviteRewardService.myReward(db, userId)
            ]);

        const byKind = {};

        for (const kind of AFFILIATE_EVENT_KINDS) {
            byKind[kind] = { count: 0, amountUnits: 0 };
        }

        for (const row of totals.rows) {
            byKind[row.kind] = {
                count: num(row.n),
                amountUnits: num(row.amount)
            };
        }

        return {
            code,
            invitePath: `/?ref=${code}`,
            invitesJoined: num(signups.rows[0].n),
            signups: num(signups.rows[0].n),
            activeReferred: num(active.rows[0].n),
            totalsByKind: byKind,
            referred: referred.rows.map((row) => ({
                name: starUsername(row.username),
                joinedAt: row.attributed_at,
                hasPlayed: row.has_played === true,
                rewardGranted: row.reward_granted === true
            })),
            // Step460O: invitee-side attribution, the live
            // admin reward offer (demo, non-withdrawable),
            // and any reward this player received.
            invitedBy: invitedBy.rows.length ? {
                name: invitedBy.rows[0].username,
                code: invitedBy.rows[0].code,
                joinedAt: invitedBy.rows[0].attributed_at
            } : null,
            rewardOffer: publicInviteOffer(rewardConfig),
            myReward
        };

    }

    /** Admin: top referrers by signups, with event totals. */
    static async adminTopReferrers(db = pool, { limit = 50 } = {}) {

        const capped = Math.min(200, Math.max(1,
            Number.parseInt(limit, 10) || 50));

        const { rows } = await db.query(
            `SELECT r.referrer_user_id, u.username, c.code,
                    COUNT(*)::int AS signups,
                    (SELECT COUNT(*)::int FROM affiliate_events e
                      WHERE e.referrer_user_id = r.referrer_user_id
                        AND e.kind = 'first_match') AS activated,
                    (SELECT COALESCE(SUM(amount_units), 0)::bigint
                       FROM affiliate_events e
                      WHERE e.referrer_user_id = r.referrer_user_id
                        AND e.kind = 'deposit') AS deposit_units,
                    (SELECT COALESCE(SUM(amount_units), 0)::bigint
                       FROM affiliate_events e
                      WHERE e.referrer_user_id = r.referrer_user_id
                        AND e.kind = 'wager') AS wager_units,
                    (SELECT COALESCE(SUM(amount_units), 0)::bigint
                       FROM affiliate_events e
                      WHERE e.referrer_user_id = r.referrer_user_id
                        AND e.kind = 'rake_generated')
                        AS rake_units,
                    (SELECT COUNT(*)::int
                       FROM affiliate_cluster_flags f
                      WHERE f.referrer_user_id = r.referrer_user_id)
                        AS flag_count
               FROM referrals r
               JOIN users u ON u.id = r.referrer_user_id
               LEFT JOIN affiliate_codes c
                 ON c.user_id = r.referrer_user_id
              GROUP BY r.referrer_user_id, u.username, c.code
              ORDER BY signups DESC, rake_units DESC
              LIMIT $1`,
            [capped]);

        return rows.map((row) => ({
            userId: row.referrer_user_id,
            username: row.username,
            code: row.code,
            signups: num(row.signups),
            activated: num(row.activated),
            depositUnits: num(row.deposit_units),
            wagerUnits: num(row.wager_units),
            rakeUnits: num(row.rake_units),
            flagCount: num(row.flag_count)
        }));

    }

    /** Admin: cluster flags, newest first, names full (admin). */
    static async adminClusterFlags(db = pool, { limit = 100 } = {}) {

        const capped = Math.min(200, Math.max(1,
            Number.parseInt(limit, 10) || 100));

        const { rows } = await db.query(
            `SELECT f.flag, f.created_at,
                    f.referred_user_id, ru.username AS referred_name,
                    f.referrer_user_id, fu.username AS referrer_name
               FROM affiliate_cluster_flags f
               JOIN users ru ON ru.id = f.referred_user_id
               JOIN users fu ON fu.id = f.referrer_user_id
              ORDER BY f.created_at DESC
              LIMIT $1`,
            [capped]);

        return rows.map((row) => ({
            flag: row.flag,
            createdAt: row.created_at,
            referredUserId: row.referred_user_id,
            referredName: row.referred_name,
            referrerUserId: row.referrer_user_id,
            referrerName: row.referrer_name
        }));

    }

}
