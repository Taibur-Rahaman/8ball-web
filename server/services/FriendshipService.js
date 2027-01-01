import RankingService from "./RankingService.js";
import { classifyUidQuery }
    from "../../shared/identity/publicUid.js";
import CoinsService from "./CoinsService.js";
import {
    NOTIFICATION_KINDS,
    friendRequestDedupeKey,
    friendAcceptedDedupeKey
} from "./NotificationService.js";
import { announceNotification }
    from "../net/notificationNotifier.js";

// ============================================================
// FRIENDSHIP SERVICE (2026-12-07)
// ============================================================
//
// Friend requests, friends lists and who of your friends is
// online. Backed by the friendships table (migration 042).
//
// ---- WHAT IT NEVER DOES ----
// It reads and writes friendships only. No wallet, escrow, match
// or stake is touched, and nothing here starts a game: a friend
// is a name on a list, not a way into the money path.
//
// ---- WHO CAN SEE WHAT ----
//   - Every call acts for `userId`, which the route takes from the
//     verified token. There is no parameter for "as someone else".
//   - Online status is shown for ACCEPTED friends only. Sending
//     someone a request does not let you watch when they are on.
//   - Player cards carry the same public fields the leaderboard
//     already shows (name, avatar, rating, tier, level). Never an
//     email, a balance or anything from the wallet.
//
// ---- RACES ----
// The pair is unique in either direction (idx_friendships_pair),
// so two requests crossing in flight cannot make two rows. A
// request that finds the other player's pending request accepts
// it instead - asking someone who already asked you is a yes.
//
// ---- FACEBOOK (2026-12-07, migration 043) ----
// syncFacebookFriends() makes two players friends straight away
// when they are friends on Facebook and both have signed in here
// with it. A pair either player took apart on purpose (unfriend,
// decline, cancel) is recorded in friendship_dismissals and never
// re-added by the sync; asking by name clears that record.
//
// Returns {ok, ...} or {ok: false, error: CODE}; never throws for
// a player's mistake, only for a database failure.

/** Most friends one player can have. */
export const MAX_FRIENDS = 200;

/** Most unanswered requests one player can have out at once. */
export const MAX_PENDING_OUT = 50;

/** Most Facebook friends one sync looks at. */
export const MAX_FACEBOOK_SYNC = 1000;

/** Facebook's app-scoped ids are digits only. */
export const FACEBOOK_ID_PATTERN = /^[0-9]{1,32}$/;

/** Most rows a search returns. */
export const SEARCH_LIMIT = 10;

/** Same shape the profile route accepts for a username. */
export const USERNAME_PATTERN = /^[A-Za-z0-9_]{3,30}$/;

/** What a search box may send: a username prefix. */
export const SEARCH_PATTERN = /^[A-Za-z0-9_]{2,30}$/;

export const UUID_PATTERN =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

// The columns RankingService.toPublicProfile reads, from the other
// player's row (aliased `u` in every query below).
const CARD_COLUMNS = `
    u.id, u.public_uid, u.username, u.avatar, u.level, u.exp, u.rating,
    u.wins, u.losses, u.matches_played, u.current_streak,
    u.best_streak, u.total_winnings, u.highest_stake, u.created_at
`;

// First featured badge (plan §3, Wave 4): slot 1 only, read
// the same way RankingService reads it for the leaderboard,
// so the lobby player list can chip it beside the name.
// Cosmetic only; user_badges is migration 061, deployed with
// this code (the leaderboard join already assumes it).
const FEATURED_BADGE_JOIN = `
    LEFT JOIN LATERAL (
        SELECT badge_id AS featured_badge
        FROM user_badges
        WHERE user_id = u.id
          AND featured_position = 1
        LIMIT 1
    ) fb ON TRUE
`;

/** The few fields a friends list shows. */
function card(row) {

    const p = RankingService.toPublicProfile(row);

    return {
        id: p.id,
        publicUid: p.publicUid,
        username: p.username,
        avatar: p.avatar,
        rating: p.rating,
        rank: p.rank,
        level: p.level,
        // Wave 4: beside the name in the lobby player list.
        featuredBadge: p.featuredBadge ?? null
    };

}

const fail = (error) => ({ ok: false, error });

/**
 * One friend-event notification, best-effort (Wave 13).
 * Created AFTER the friendship transition committed (every
 * query here is autocommit), announced live, and deduped by
 * friendship row: a retried ask/accept cannot double-notify,
 * and a failure here never fails the friend operation - the
 * row is the source of truth and the badge refetches.
 */
async function notifyFriend(notifications, input) {

    if (!notifications ||
        typeof notifications.create !== "function") {
        return;
    }

    try {

        const result = await notifications.create(input);

        if (result && result.ok && result.created &&
            result.notification) {
            announceNotification(input.userId,
                result.notification);
        }

    } catch (error) {

        console.error(
            "[friends] notification failed - friendship " +
            "stands: " + (error && error.message));

    }

}

export default class FriendshipService {

    /**
     * Friends, requests waiting for you, and requests you sent.
     *
     * Friends come online-first, then by name. That order is a
     * convenience for a short list, not a ranking.
     *
     * @param {object} db
     * @param {string} userId
     * @param {{ isOnline?: (id: string) => boolean }} [options]
     */
    static async list(db, userId, {
        isOnline = () => false,
        // (2026-12-08) true while a friend is seated at a live
        // match, so the list can offer WATCH. Asked only for
        // accepted friends, exactly like isOnline.
        isPlaying = () => false
    } = {}) {

        if (!UUID_PATTERN.test(String(userId || ""))) {
            return fail("UNAUTHENTICATED");
        }

        const result = await db.query(
            `
            SELECT f.status, f.requester_id, f.created_at AS since,
                   f.accepted_at, f.source, ${CARD_COLUMNS}, fb.featured_badge
            FROM friendships f
            JOIN users u ON u.id = CASE
                WHEN f.requester_id = $1 THEN f.addressee_id
                ELSE f.requester_id
            END
            ${FEATURED_BADGE_JOIN}
            WHERE f.requester_id = $1 OR f.addressee_id = $1
            ORDER BY u.username ASC
            LIMIT $2
            `,
            [userId, MAX_FRIENDS + 2 * MAX_PENDING_OUT + 50]
        );

        const friends = [];
        const incoming = [];
        const outgoing = [];

        for (const row of result.rows) {

            if (row.status === "ACCEPTED") {

                friends.push({
                    ...card(row),
                    online: Boolean(isOnline(row.id)),
                    playing: Boolean(isPlaying(row.id)),
                    fromFacebook: row.source === "FACEBOOK",
                    // Step460O: auto-friend from an invite
                    // code signup, labelled in the list.
                    fromInvite: row.source === "INVITE"
                });

            } else if (row.requester_id === userId) {

                outgoing.push(card(row));

            } else {

                incoming.push(card(row));

            }

        }

        // Online first; the query already sorted by name, and a
        // stable sort keeps that order within each group.
        friends.sort((a, b) => Number(b.online) - Number(a.online));

        // Whether this player has connected Facebook (never the id).
        const me = await db.query(
            "SELECT facebook_id IS NOT NULL AS linked FROM users WHERE id = $1",
            [userId]
        );

        return {
            ok: true,
            friends,
            incoming,
            outgoing,
            online: friends.filter((f) => f.online).length,
            facebookLinked: Boolean(me.rows[0] && me.rows[0].linked)
        };

    }

    /**
     * Are these two players accepted friends? The one question
     * watching a match asks (2026-12-08). A pending request is not a
     * friendship, and a player is not their own friend.
     *
     * @param {object} db
     * @param {string} a
     * @param {string} b
     * @returns {Promise<boolean>}
     */
    static async areFriends(db, a, b) {

        if (!UUID_PATTERN.test(String(a || "")) ||
            !UUID_PATTERN.test(String(b || "")) || a === b) {
            return false;
        }

        const result = await db.query(
            `
            SELECT 1
            FROM friendships
            WHERE status = 'ACCEPTED'
              AND LEAST(requester_id, addressee_id) = LEAST($1::uuid, $2::uuid)
              AND GREATEST(requester_id, addressee_id) = GREATEST($1::uuid, $2::uuid)
            LIMIT 1
            `,
            [a, b]
        );

        return result.rows.length > 0;

    }

    /**
     * Gift 50 Coins to an accepted friend (Wave 24-B:
     * friends as a play mode). A transfer, once per pair
     * per UTC day; Coins only, never USDT.
     *
     * ATOMIC (2026-12-17): the gift row, the spend and the
     * earn run in ONE transaction on one pooled client, so
     * any refusal or database throw after the spend rolls
     * all three back together - the sender keeps the Coins
     * and the day is not burned. Before this the route ran
     * on the bare pool (autocommit per statement): a throw
     * in earn() after spendAmount() had committed lost the
     * 50 Coins and kept the gift row. A `db` without
     * connect() is a caller-owned transaction client (or a
     * test stub) and is used as-is, exactly as ClubService
     * ._withTx treats it; the production route passes the
     * pool, so it always gets the transaction.
     *
     * LOCK ORDER: the gift row first (its primary key is
     * the once-a-day guard; a concurrent same-pair gift
     * waits on it, then sees the conflict), then both
     * coin_balances rows in user_id order - so two friends
     * gifting each other at once take the same locks in
     * the same order and cannot deadlock. A missing
     * balance row locks nothing: that player cannot spend
     * anyway, and earn()'s upsert serialises on the
     * primary key for a first-ever credit.
     */
    static async giftCoins(db, senderId, recipientId) {
        if (!UUID_PATTERN.test(String(senderId || "")) ||
            !UUID_PATTERN.test(String(recipientId || ""))) {
            return fail("INVALID_PLAYER");
        }
        if (senderId === recipientId) {
            return fail("CANNOT_ADD_SELF");
        }
        const coins = 50;
        const client = typeof db.connect === "function"
            ? await db.connect()
            : null;
        const tx = client || db;
        const rollback = async () => {
            if (client) {
                await client.query("ROLLBACK").catch(() => {});
            }
        };
        try {
            if (client) {
                await client.query("BEGIN");
            }
            if (!(await FriendshipService.areFriends(
                tx, senderId, recipientId))) {
                await rollback();
                return fail("NOT_FRIENDS");
            }
            const inserted = await tx.query(
                `INSERT INTO friend_gifts
                    (sender_id, recipient_id, gift_day, coins)
                 VALUES ($1, $2, (now() AT TIME ZONE 'UTC')::date, $3)
                 ON CONFLICT DO NOTHING RETURNING gift_day`,
                [senderId, recipientId, coins]);
            if (!inserted.rows.length) {
                await rollback();
                return fail("GIFT_ALREADY_SENT_TODAY");
            }
            await tx.query(
                `SELECT user_id FROM coin_balances
                  WHERE user_id IN ($1, $2)
                  ORDER BY user_id
                  FOR UPDATE`,
                [senderId, recipientId]);
            const spent = await CoinsService.spendAmount(
                tx, senderId, coins, "CLUB_GIFT", recipientId);
            if (!spent.ok) {
                await rollback();
                return fail(spent.error);
            }
            const earned = await CoinsService.earn(
                tx, recipientId, coins, "CLUB_GIFT", senderId);
            if (!earned.ok) {
                await rollback();
                return fail(earned.error);
            }
            if (client) {
                await client.query("COMMIT");
            }
            return { ok: true, coins, balance: spent.coins };
        } catch (error) {
            await rollback();
            throw error;
        } finally {
            if (client) {
                client.release();
            }
        }
    }

    /**
     * Players whose username starts with `query` - or, since
     * Step452H, the one player whose UID it is: the 8-digit
     * capital hex UID (any case typed), or the OLD UID (full
     * UUID / 32 hex, no hyphens) for anyone holding an old
     * copy. An 8-hex string is also a legal username, so both
     * sides match and the exact UID hit ranks first. With how
     * each relates to the caller; never includes the caller.
     */
    static async search(db, userId, query) {

        if (!UUID_PATTERN.test(String(userId || ""))) {
            return fail("UNAUTHENTICATED");
        }

        const q = typeof query === "string" ? query.trim() : "";
        const uidQuery = classifyUidQuery(q);

        if (!uidQuery && !SEARCH_PATTERN.test(q)) {
            return fail("INVALID_QUERY");
        }

        // The pattern admits no % or \, but _ is a LIKE wildcard
        // and a legal username character, so it is escaped. A
        // UID-only query (old UUID form) sends no username
        // prefix at all - null never ILIKE-matches.
        const prefix = SEARCH_PATTERN.test(q)
            ? q.replace(/_/g, "\\_") + "%" : null;
        const publicUid = uidQuery && uidQuery.kind === "public"
            ? uidQuery.uid : null;
        const legacyUuid = uidQuery && uidQuery.kind === "legacy"
            ? uidQuery.uuid : null;

        const result = await db.query(
            `
            SELECT ${CARD_COLUMNS}, fb.featured_badge, f.status, f.requester_id
            FROM users u
            ${FEATURED_BADGE_JOIN}
            LEFT JOIN friendships f
                ON LEAST(f.requester_id, f.addressee_id) =
                       LEAST(u.id, $1::uuid)
               AND GREATEST(f.requester_id, f.addressee_id) =
                       GREATEST(u.id, $1::uuid)
            WHERE (u.username ILIKE $2
                OR ($4::text IS NOT NULL
                    AND u.public_uid = $4)
                OR ($5::uuid IS NOT NULL AND u.id = $5::uuid))
            AND u.id <> $1
            ORDER BY
                CASE WHEN ($4::text IS NOT NULL
                        AND u.public_uid = $4)
                    OR ($5::uuid IS NOT NULL
                        AND u.id = $5::uuid)
                    THEN 0 ELSE 1 END,
                lower(u.username) ASC, u.id ASC
            LIMIT $3
            `,
            [userId, prefix, SEARCH_LIMIT, publicUid, legacyUuid]
        );

        return {
            ok: true,
            players: result.rows.map((row) => ({
                ...card(row),
                relation: !row.status
                    ? "NONE"
                    : row.status === "ACCEPTED"
                        ? "FRIEND"
                        : row.requester_id === userId
                            ? "REQUESTED"
                            : "INCOMING"
            }))
        };

    }

    /**
     * Ask `username` to be friends. If they already asked you,
     * this accepts their request instead.
     *
     * @returns {{ok: true, status: "REQUESTED"|"FRIENDS", friend}}
     */
    static async request(db, userId, username,
        { notifications = null } = {}) {

        if (!UUID_PATTERN.test(String(userId || ""))) {
            return fail("UNAUTHENTICATED");
        }

        const name = typeof username === "string" ? username.trim() : "";
        // Step452H: the ask target may be a username, the
        // 8-digit hex UID, or the old full-UUID UID. A name
        // that is both a username and a UID resolves to the
        // UID owner first - that is what the search row the
        // player tapped was showing.
        const uidQuery = classifyUidQuery(name);

        if (!uidQuery && !USERNAME_PATTERN.test(name)) {
            return fail("INVALID_USERNAME");
        }

        const target = await db.query(
            `SELECT ${CARD_COLUMNS} FROM users u
             WHERE ($2::text IS NOT NULL AND u.public_uid = $2)
                OR ($3::uuid IS NOT NULL AND u.id = $3::uuid)
                OR lower(u.username) = lower($1)
             ORDER BY CASE WHEN ($2::text IS NOT NULL
                        AND u.public_uid = $2)
                    OR ($3::uuid IS NOT NULL AND u.id = $3::uuid)
                    THEN 0 ELSE 1 END
             LIMIT 1`,
            [name,
             uidQuery && uidQuery.kind === "public"
                 ? uidQuery.uid : null,
             uidQuery && uidQuery.kind === "legacy"
                 ? uidQuery.uuid : null]
        );

        if (!target.rows.length) {
            return fail("PLAYER_NOT_FOUND");
        }

        const other = target.rows[0];

        if (other.id === userId) {
            return fail("CANNOT_ADD_SELF");
        }

        const blocked = await db.query(`SELECT 1 FROM chat_blocks WHERE (blocker_id=$1 AND blocked_id=$2) OR (blocker_id=$2 AND blocked_id=$1) LIMIT 1`,[userId,other.id]).catch(()=>({rows:[]}));
        if(blocked.rows.length) return fail("BLOCKED");
        const friend = card(other);

        // Asking by name is the player changing their mind about a
        // pair they once took apart: the sync may add it again.
        await db.query(
            `DELETE FROM friendship_dismissals
             WHERE user_id = $1 AND other_id = $2`,
            [userId, other.id]
        );

        // They asked first: this is a yes.
        const crossedId = await FriendshipService._acceptFrom(
            db, userId, other.id);

        if (crossedId) {

            await notifyFriend(notifications, {
                userId: other.id,
                kind: NOTIFICATION_KINDS.FRIEND_ACCEPTED,
                actorId: userId,
                targetId: userId,
                dedupeKey: friendAcceptedDedupeKey(crossedId)
            });

            return { ok: true, status: "FRIENDS", friend };

        }

        const existing = await FriendshipService._pair(db, userId, other.id);

        if (existing) {
            return FriendshipService._settled(
                db, userId, other.id, existing, friend,
                { notifications });
        }

        const counts = await db.query(
            `
            SELECT
                COUNT(*) FILTER (WHERE status = 'ACCEPTED') AS friends,
                COUNT(*) FILTER (
                    WHERE status = 'PENDING' AND requester_id = $1
                ) AS pending_out
            FROM friendships
            WHERE requester_id = $1 OR addressee_id = $1
            `,
            [userId]
        );

        if (Number(counts.rows[0].friends) >= MAX_FRIENDS) {
            return fail("FRIEND_LIMIT");
        }

        if (Number(counts.rows[0].pending_out) >= MAX_PENDING_OUT) {
            return fail("TOO_MANY_PENDING");
        }

        const inserted = await db.query(
            `INSERT INTO friendships (requester_id, addressee_id)
             VALUES ($1, $2)
             ON CONFLICT DO NOTHING
             RETURNING id`,
            [userId, other.id]
        );

        if (inserted.rows.length) {

            await notifyFriend(notifications, {
                userId: other.id,
                kind: NOTIFICATION_KINDS.FRIEND_REQUEST,
                actorId: userId,
                targetId: userId,
                dedupeKey: friendRequestDedupeKey(
                    inserted.rows[0].id)
            });

            return { ok: true, status: "REQUESTED", friend };

        }

        // Lost a race with a row made since the read above.
        const raced = await FriendshipService._pair(db, userId, other.id);

        return raced
            ? FriendshipService._settled(
                db, userId, other.id, raced, friend,
                { notifications })
            : fail("TRY_AGAIN");

    }

    /** Accept the request `otherId` sent you. */
    static async accept(db, userId, otherId,
        { notifications = null } = {}) {

        if (!UUID_PATTERN.test(String(userId || ""))) {
            return fail("UNAUTHENTICATED");
        }

        if (!UUID_PATTERN.test(String(otherId || ""))) {
            return fail("INVALID_PLAYER");
        }

        const friends = await db.query(
            `SELECT COUNT(*) AS n FROM friendships
             WHERE status = 'ACCEPTED'
             AND (requester_id = $1 OR addressee_id = $1)`,
            [userId]
        );

        if (Number(friends.rows[0].n) >= MAX_FRIENDS) {
            return fail("FRIEND_LIMIT");
        }

        const acceptedId = await FriendshipService._acceptFrom(
            db, userId, otherId);

        if (!acceptedId) {
            return fail("REQUEST_NOT_FOUND");
        }

        await notifyFriend(notifications, {
            userId: otherId,
            kind: NOTIFICATION_KINDS.FRIEND_ACCEPTED,
            actorId: userId,
            targetId: userId,
            dedupeKey: friendAcceptedDedupeKey(acceptedId)
        });

        return { ok: true, status: "FRIENDS" };

    }

    /**
     * Unfriend, decline a request, or cancel one you sent - all
     * the same act: the pair's row is deleted.
     *
     * @returns {{ok: true, removed: "FRIEND"|"DECLINED"|"CANCELLED"}}
     */
    static async remove(db, userId, otherId) {

        if (!UUID_PATTERN.test(String(userId || ""))) {
            return fail("UNAUTHENTICATED");
        }

        if (!UUID_PATTERN.test(String(otherId || ""))) {
            return fail("INVALID_PLAYER");
        }

        const result = await db.query(
            `DELETE FROM friendships
             WHERE (requester_id = $1 AND addressee_id = $2)
                OR (requester_id = $2 AND addressee_id = $1)
             RETURNING status, requester_id`,
            [userId, otherId]
        );

        if (!result.rows.length) {
            return fail("NOT_FOUND");
        }

        const row = result.rows[0];

        // Taken apart on purpose: Facebook sync must not put it back.
        await db.query(
            `INSERT INTO friendship_dismissals (user_id, other_id)
             VALUES ($1, $2)
             ON CONFLICT DO NOTHING`,
            [userId, otherId]
        );

        return {
            ok: true,
            removed: row.status === "ACCEPTED"
                ? "FRIEND"
                : row.requester_id === userId
                    ? "CANCELLED"
                    : "DECLINED"
        };

    }

    /**
     * Friends on Facebook who also play here become friends here.
     *
     * `facebookIds` are the app-scoped ids Facebook returned for
     * the player's friends - Facebook only ever returns friends who
     * have signed in to this game with Facebook themselves. A
     * pending request either way between two of them is accepted;
     * a pair with no row gets an ACCEPTED one marked FACEBOOK. Pairs
     * in friendship_dismissals are left alone, as is anyone past
     * the friends limit.
     *
     * @returns {{ok: true, added: number, accepted: number}}
     */
    static async syncFacebookFriends(db, userId, facebookIds) {

        if (!UUID_PATTERN.test(String(userId || ""))) {
            return fail("UNAUTHENTICATED");
        }

        const ids = [...new Set((Array.isArray(facebookIds) ? facebookIds : [])
            .map(String)
            .filter((id) => FACEBOOK_ID_PATTERN.test(id)))]
            .slice(0, MAX_FACEBOOK_SYNC);

        if (!ids.length) {
            return { ok: true, added: 0, accepted: 0 };
        }

        const players = await db.query(
            `
            SELECT u.id FROM users u
            WHERE u.facebook_id = ANY($2::text[])
            AND u.id <> $1
            AND NOT EXISTS (
                SELECT 1 FROM friendship_dismissals d
                WHERE (d.user_id = $1 AND d.other_id = u.id)
                   OR (d.user_id = u.id AND d.other_id = $1)
            )
            ORDER BY u.id
            `,
            [userId, ids]
        );

        const others = players.rows.map((r) => r.id);

        if (!others.length) {
            return { ok: true, added: 0, accepted: 0 };
        }

        const accepted = await db.query(
            `UPDATE friendships
             SET status = 'ACCEPTED', accepted_at = now()
             WHERE status = 'PENDING'
             AND ((requester_id = $1 AND addressee_id = ANY($2::uuid[]))
               OR (addressee_id = $1 AND requester_id = ANY($2::uuid[])))
             RETURNING id`,
            [userId, others]
        );

        const count = await db.query(
            `SELECT COUNT(*) AS n FROM friendships
             WHERE status = 'ACCEPTED'
             AND (requester_id = $1 OR addressee_id = $1)`,
            [userId]
        );

        const room = Math.max(0, MAX_FRIENDS - Number(count.rows[0].n));

        let added = 0;

        if (room > 0) {

            const inserted = await db.query(
                `
                INSERT INTO friendships
                    (requester_id, addressee_id, status, accepted_at, source)
                SELECT $1, o.id, 'ACCEPTED', now(), 'FACEBOOK'
                FROM unnest($2::uuid[]) AS o(id)
                WHERE NOT EXISTS (
                    SELECT 1 FROM friendships f
                    WHERE LEAST(f.requester_id, f.addressee_id) = LEAST($1::uuid, o.id)
                    AND GREATEST(f.requester_id, f.addressee_id) = GREATEST($1::uuid, o.id)
                )
                LIMIT $3
                ON CONFLICT DO NOTHING
                RETURNING id
                `,
                [userId, others, room]
            );

            added = inserted.rows.length;

        }

        return { ok: true, added, accepted: accepted.rows.length };

    }

    // --------------------------------------------------------

    /**
     * The friendship row id when a pending request from
     * `otherId` was accepted by this call, else null. The id
     * is the notification dedupe subject (Wave 13); callers
     * that only need the transition test it for truthiness.
     */
    static async _acceptFrom(db, userId, otherId) {

        const result = await db.query(
            `UPDATE friendships
             SET status = 'ACCEPTED', accepted_at = now()
             WHERE requester_id = $2 AND addressee_id = $1
             AND status = 'PENDING'
             RETURNING id`,
            [userId, otherId]
        );

        return result.rows.length ? result.rows[0].id : null;

    }

    static async _pair(db, userId, otherId) {

        const result = await db.query(
            `SELECT status, requester_id FROM friendships
             WHERE (requester_id = $1 AND addressee_id = $2)
                OR (requester_id = $2 AND addressee_id = $1)`,
            [userId, otherId]
        );

        return result.rows[0] || null;

    }

    /** What an existing row means for a new request. */
    static async _settled(db, userId, otherId, row, friend,
        { notifications = null } = {}) {

        if (row.status === "ACCEPTED") {
            return { ok: true, status: "FRIENDS", friend };
        }

        if (row.requester_id === userId) {
            return { ok: true, status: "REQUESTED", friend };
        }

        // Their request arrived after we looked: accept it.
        const settledId = await FriendshipService._acceptFrom(
            db, userId, otherId);

        if (!settledId) {
            return fail("TRY_AGAIN");
        }

        await notifyFriend(notifications, {
            userId: otherId,
            kind: NOTIFICATION_KINDS.FRIEND_ACCEPTED,
            actorId: userId,
            targetId: userId,
            dedupeKey: friendAcceptedDedupeKey(settledId)
        });

        return { ok: true, status: "FRIENDS", friend };

    }

}
