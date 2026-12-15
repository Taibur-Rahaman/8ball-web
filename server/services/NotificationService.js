// ============================================================
// NOTIFICATION SERVICE - in-app only (plan P5, 2026-12-13)
// ============================================================
//
// In-app notifications for exactly nine events:
//
//   CHALLENGE_JOINED   a player joined a challenge you threw
//   CHALLENGE_STARTING slots filled / the challenge started
//   CHALLENGE_INVITED  a friend challenged you privately
//                      (Wave 6; migration 067 widens the kind
//                      CHECK 054 wrote)
//   YOUR_TURN          it became your turn in a match
//   FRIEND_REQUEST     a player asked to be your friend
//   FRIEND_ACCEPTED    a player accepted your friend request
//   CLUB_CHALLENGE     another club challenged your club
//   SEASON_REWARD      a finished season's reward was paid
//   AFFILIATE_FIRST_MATCH
//                      a player who joined with your invite
//                      played their first match (tracking
//                      only - no benefit is promised or paid)
//
// Wave 13 (migration 072) added the last five kinds plus the
// deep-link target columns. Every producer is an event that
// already existed in the code; no new money, benefit, cap or
// threshold is invented here. A club INVITE does not exist in
// the code (joining a club is self-serve), so there is no
// club-invite kind - only the club challenge that exists.
//
// ---- IN-APP ONLY ----
// No push provider is built here: no FCM, no APNs, no service
// worker, no device token anywhere. Those are separate
// follow-up items, and this service must not grow into them
// silently - a push provider would need its own consent,
// token storage and delivery audit, none of which exists.
//
// ---- ONE SERVICE, TWO STORES ----
// The ChallengeService pattern: the service holds the rules
// and the wording; a store holds the rows. MemoryNotification
// Store is the test double (and the demo path). Postgres
// NotificationStore is the real one (migration 054).
//
// ---- WHAT A ROW CARRIES ----
// Ids and short server-written text only: kind, title, body,
// the challenge / match it is about, read_at, created_at.
// It never carries a hidden skill point, a wallet balance, a
// fee, a payout or any secret - the public shape below is the
// same columns, and the route returns it as-is. A display name
// is resolved from the users table (the store's
// getDisplayName), never from a client-supplied string, and a
// missing name falls back to "A player" rather than leaking a
// user id.
//
// ---- EXACTLY ONCE PER EVENT ----
// create() takes a dedupeKey naming the event:
//   challenge:<id>:joined:<joinerId>
//   challenge:<id>:starting
//   match:<id>:turn:<turnNo>
// The store refuses a second insert for the same key (the
// partial unique index on Postgres, a Set in memory) and
// create() reports { created: false } instead of failing - a
// retried join or a re-armed turn must not double-notify.
// A missing key still inserts; no event today lacks one.
//
// ---- BEST-EFFORT BY DESIGN ----
// A notification failure must NEVER roll back a join, a start
// or a turn. The callers (ChallengeService's hooks, server.js's
// turn hook) call notify* after the main transaction commits
// and swallow failures with a loud log line - the same promise
// the rating hook makes for a prize. The database row is the
// source of truth and every client refetches on entry, so a
// missed live announcement costs a badge, not correctness.

import { randomUUID } from "node:crypto";
import pool from "../config/database.js";

export const NOTIFICATION_KINDS = Object.freeze({
    CHALLENGE_JOINED: "CHALLENGE_JOINED",
    CHALLENGE_STARTING: "CHALLENGE_STARTING",
    CHALLENGE_INVITED: "CHALLENGE_INVITED",
    YOUR_TURN: "YOUR_TURN",
    FRIEND_REQUEST: "FRIEND_REQUEST",
    FRIEND_ACCEPTED: "FRIEND_ACCEPTED",
    CLUB_CHALLENGE: "CLUB_CHALLENGE",
    SEASON_REWARD: "SEASON_REWARD",
    AFFILIATE_FIRST_MATCH: "AFFILIATE_FIRST_MATCH"
});

/**
 * The screens a notification may deep-link to. These are the
 * lobby navigation ids main3d already routes (plus "lobby"
 * itself for YOUR_TURN, where the held-match card lives).
 * A target outside this list is never stored or returned, so
 * a notification can never send the client somewhere new.
 */
export const DEEP_LINK_VIEWS = Object.freeze([
    "challenges", "friends", "clubs", "seasons", "affiliate",
    "lobby"
]);

/**
 * The deep-link target for one kind. Pure. The view is fixed
 * per kind - a producer names only the subject id (a friend,
 * a club challenge, a season) - so the destination cannot be
 * spoofed by a caller. Returns null for an unknown kind.
 *
 * @returns {{view: string, id: string|null}|null}
 */
export function deepLinkFor(kind, {
    challengeId = null, matchId = null, targetId = null
} = {}) {
    switch (kind) {
        case NOTIFICATION_KINDS.CHALLENGE_JOINED:
        case NOTIFICATION_KINDS.CHALLENGE_STARTING:
        case NOTIFICATION_KINDS.CHALLENGE_INVITED:
            return { view: "challenges",
                id: targetId || challengeId || null };
        case NOTIFICATION_KINDS.YOUR_TURN:
            return { view: "lobby", id: targetId || matchId || null };
        case NOTIFICATION_KINDS.FRIEND_REQUEST:
        case NOTIFICATION_KINDS.FRIEND_ACCEPTED:
            return { view: "friends", id: targetId || null };
        case NOTIFICATION_KINDS.CLUB_CHALLENGE:
            return { view: "clubs", id: targetId || null };
        case NOTIFICATION_KINDS.SEASON_REWARD:
            return { view: "seasons", id: targetId || null };
        case NOTIFICATION_KINDS.AFFILIATE_FIRST_MATCH:
            return { view: "affiliate", id: targetId || null };
        default:
            return null;
    }
}

export const NOTIFICATION_LIST_LIMIT = 50;

/** Dedupe key for a join: one per (challenge, joiner). */
export function joinDedupeKey(challengeId, joinerId) {
    return `challenge:${challengeId}:joined:${joinerId}`;
}

/** Dedupe key for a private invite: one per (challenge, invitee). */
export function inviteDedupeKey(challengeId, inviteeId) {
    return `challenge:${challengeId}:invited:${inviteeId}`;
}

/** Dedupe key for a start: one per challenge. */
export function startDedupeKey(challengeId) {
    return `challenge:${challengeId}:starting`;
}

/** Dedupe key for a turn: one per (match, turn number). */
export function turnDedupeKey(matchId, turnNo) {
    return `match:${matchId}:turn:${turnNo}`;
}

/**
 * Dedupe key for a friend request: one per friendship row, so
 * a declined-then-re-asked pair (a new row) notifies again
 * while a retried ask on the same row does not.
 */
export function friendRequestDedupeKey(friendshipId) {
    return `friendship:${friendshipId}:requested`;
}

/** Dedupe key for a friend accept: one per friendship row. */
export function friendAcceptedDedupeKey(friendshipId) {
    return `friendship:${friendshipId}:accepted`;
}

/** Dedupe key for a club challenge: one per club challenge. */
export function clubChallengeDedupeKey(clubChallengeId) {
    return `club-challenge:${clubChallengeId}:thrown`;
}

/** Dedupe key for a season reward: one per season. */
export function seasonRewardDedupeKey(seasonId) {
    return `season:${seasonId}:reward`;
}

/**
 * Dedupe key for an affiliate first match: one per referred
 * player, ever - the same once-ever shape the affiliate
 * first_match event itself has.
 */
export function affiliateFirstMatchDedupeKey(referredUserId) {
    return `affiliate:${referredUserId}:first-match`;
}

/**
 * The wording for one kind. Pure, so it is tested without a
 * database: the title names the event, the body names the
 * other party or the table, never a figure. actorName is a
 * display name the store resolved, or null - never a user id.
 *
 * @param {string} kind - one of NOTIFICATION_KINDS
 * @param {object} [details] - { actorName }
 */
export function textFor(kind, {
    actorName = null, clubName = null, seasonId = null,
    tier = null
} = {}) {
    const who = actorName || "A player";
    switch (kind) {
        case NOTIFICATION_KINDS.CHALLENGE_JOINED:
            return {
                title: "Challenge joined",
                body: `${who} joined your challenge.`
            };
        case NOTIFICATION_KINDS.CHALLENGE_INVITED:
            return {
                title: "Private challenge",
                body: `${who} challenged you to a private duel.`
            };
        case NOTIFICATION_KINDS.CHALLENGE_STARTING:
            return {
                title: "Challenge starting",
                body: "Your challenge filled — the table is ready."
            };
        case NOTIFICATION_KINDS.YOUR_TURN:
            return {
                title: "Your turn",
                body: "It's your turn at the table."
            };
        case NOTIFICATION_KINDS.FRIEND_REQUEST:
            return {
                title: "Friend request",
                body: `${who} wants to be your friend.`
            };
        case NOTIFICATION_KINDS.FRIEND_ACCEPTED:
            return {
                title: "Friend request accepted",
                body: `${who} accepted your friend request.`
            };
        case NOTIFICATION_KINDS.CLUB_CHALLENGE:
            return {
                title: "Club challenge",
                body: `${clubName || "Another club"} ` +
                    "challenged your club."
            };
        case NOTIFICATION_KINDS.SEASON_REWARD: {
            // No figure: a notification never carries an
            // amount. The reward itself was paid by the
            // rollover job; this only says it landed.
            const season = seasonId ? ` ${seasonId}` : "";
            const band = tier
                ? ` You finished in ${String(tier).toLowerCase()}.`
                : "";
            return {
                title: "Season reward",
                body: `Your${season} season reward is in.` + band
            };
        }
        case NOTIFICATION_KINDS.AFFILIATE_FIRST_MATCH:
            // Tracking only: no benefit exists, so none is
            // promised. actorName arrives pre-starred from
            // AffiliateService (its privacy rule).
            return {
                title: "Invite milestone",
                body: `${who} played their first match after ` +
                    "joining with your invite."
            };
        default:
            throw new Error(`Unknown notification kind: ${kind}`);
    }
}

function publicNotification(row) {
    if (!row) return null;
    const challengeId = row.challenge_id || row.challengeId || null;
    const matchId = row.match_id || row.matchId || null;
    // The stored target (migration 072) wins; a row written
    // before 072 has none, so its link is derived from the
    // kind and subject ids it already carries. A stored view
    // outside the allowlist is dropped, never returned.
    const storedView = row.target_view || row.targetView || null;
    const storedId = row.target_id || row.targetId || null;
    const deepLink = storedView &&
            DEEP_LINK_VIEWS.includes(storedView)
        ? { view: storedView, id: storedId }
        : deepLinkFor(row.kind, { challengeId, matchId });
    return {
        id: row.id,
        kind: row.kind,
        title: row.title,
        body: row.body,
        challengeId,
        matchId,
        deepLink,
        readAt: row.read_at || row.readAt || null,
        createdAt: row.created_at || row.createdAt || null
    };
}

// ============================================================
// MEMORY STORE - the test double (and the demo path)
// ============================================================

export class MemoryNotificationStore {

    constructor() {
        this.rows = new Map(); // userId -> [row, ...]
        this.byId = new Map(); // id -> row
        this.dedupe = new Set(); // `${userId}:${dedupeKey}`
        this.names = new Map(); // userId -> display name
        this._lastStampMs = 0;
    }

    _stamp() {
        let ms = Date.now();
        if (ms <= this._lastStampMs) ms = this._lastStampMs + 1;
        this._lastStampMs = ms;
        return new Date(ms).toISOString();
    }

    seedName(userId, name) {
        this.names.set(userId, name);
    }

    async getDisplayName(userId) {
        return this.names.get(userId) || null;
    }

    async insert({ userId, kind, title, body, challengeId = null,
        matchId = null, dedupeKey = null, targetView = null,
        targetId = null }) {
        const key = dedupeKey ? `${userId}:${dedupeKey}` : null;
        if (key && this.dedupe.has(key)) {
            return null;
        }
        const stamp = this._stamp();
        // UUID-shaped like the Postgres default, so the route's
        // :id guard accepts a memory id exactly like a real one.
        const row = {
            id: randomUUID(),
            user_id: userId,
            kind,
            title,
            body,
            challenge_id: challengeId,
            match_id: matchId,
            target_view: targetView,
            target_id: targetId,
            dedupe_key: dedupeKey,
            read_at: null,
            created_at: stamp
        };
        if (key) this.dedupe.add(key);
        if (!this.rows.has(userId)) this.rows.set(userId, []);
        this.rows.get(userId).push(row);
        this.byId.set(row.id, row);
        return row;
    }

    async listForUser(userId, limit) {
        const rows = [...(this.rows.get(userId) || [])]
            .sort((a, b) => new Date(b.created_at) - new Date(a.created_at)
                || String(b.id).localeCompare(String(a.id)));
        return rows.slice(0, limit);
    }

    async countUnread(userId) {
        return (this.rows.get(userId) || [])
            .filter((r) => !r.read_at).length;
    }

    async markRead(userId, id) {
        const row = this.byId.get(id);
        if (!row || row.user_id !== userId) return null;
        if (!row.read_at) row.read_at = this._stamp();
        return row;
    }

    async markAllRead(userId) {
        let marked = 0;
        for (const row of this.rows.get(userId) || []) {
            if (!row.read_at) {
                row.read_at = this._stamp();
                marked += 1;
            }
        }
        return marked;
    }
}

// ============================================================
// POSTGRES STORE - the real one (migration 054)
// ============================================================

const notificationRow = (r) => r ? {
    id: r.id,
    user_id: r.user_id,
    kind: r.kind,
    title: r.title,
    body: r.body,
    challenge_id: r.challenge_id,
    match_id: r.match_id,
    target_view: r.target_view ?? null,
    target_id: r.target_id ?? null,
    dedupe_key: r.dedupe_key,
    read_at: r.read_at,
    created_at: r.created_at
} : null;

export class PostgresNotificationStore {

    constructor(db = pool) {
        this.db = db;
    }

    async getDisplayName(userId) {
        const { rows } = await this.db.query(
            `SELECT username FROM users WHERE id = $1`, [userId]);
        return rows.length ? (rows[0].username || null) : null;
    }

    async insert({ userId, kind, title, body, challengeId = null,
        matchId = null, dedupeKey = null, targetView = null,
        targetId = null }) {
        const { rows } = await this.db.query(
            `INSERT INTO notifications (
                user_id, kind, title, body,
                challenge_id, match_id, dedupe_key,
                target_view, target_id
             ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
             ON CONFLICT (user_id, dedupe_key)
                WHERE dedupe_key IS NOT NULL
             DO NOTHING
             RETURNING *`,
            [userId, kind, title, body,
                challengeId, matchId, dedupeKey,
                targetView, targetId]);
        return notificationRow(rows[0] || null);
    }

    async listForUser(userId, limit) {
        const { rows } = await this.db.query(
            `SELECT * FROM notifications
              WHERE user_id = $1
              ORDER BY created_at DESC, id DESC
              LIMIT $2`,
            [userId, limit]);
        return rows.map(notificationRow);
    }

    async countUnread(userId) {
        const { rows } = await this.db.query(
            `SELECT COUNT(*)::int AS n FROM notifications
              WHERE user_id = $1 AND read_at IS NULL`,
            [userId]);
        return rows[0] ? rows[0].n : 0;
    }

    async markRead(userId, id) {
        const { rows } = await this.db.query(
            `UPDATE notifications
                SET read_at = COALESCE(read_at, NOW())
              WHERE id = $1 AND user_id = $2
              RETURNING *`,
            [id, userId]);
        return notificationRow(rows[0] || null);
    }

    async markAllRead(userId) {
        const { rows } = await this.db.query(
            `UPDATE notifications
                SET read_at = COALESCE(read_at, NOW())
              WHERE user_id = $1 AND read_at IS NULL
              RETURNING id`,
            [userId]);
        return rows.length;
    }
}

// ============================================================
// SERVICE
// ============================================================

export default class NotificationService {

    constructor({ store = new PostgresNotificationStore() } = {}) {
        this.store = store;
    }

    /**
     * Create one notification for one user. The wording comes
     * from textFor(), never from the caller - a caller that
     * could write its own title could put anything in a badge.
     *
     * @param {object} input
     * @param {string} input.userId - the recipient
     * @param {string} input.kind - one of NOTIFICATION_KINDS
     * @param {string} [input.challengeId]
     * @param {string} [input.matchId]
     * @param {string} [input.actorId] - the other party, for
     *   the display name; resolved by the store, never trusted
     *   from a client
     * @param {string} [input.dedupeKey] - the event key; a
     *   second create with the same key is a no-op
     * @returns {{ ok: boolean, created: boolean,
     *   notification: object|null }}
     */
    async create({ userId, kind, challengeId = null, matchId = null,
        actorId = null, dedupeKey = null, targetId = null,
        actorName: givenActorName = null, clubName = null,
        seasonId = null, tier = null } = {}) {
        if (!userId || !Object.values(NOTIFICATION_KINDS).includes(kind)) {
            return { ok: false, reason: "BAD_NOTIFICATION" };
        }
        // A caller may hand in a pre-masked name (the affiliate
        // starred name); it wins over the store lookup, which
        // would return the full username.
        let actorName = givenActorName || null;
        if (!actorName && actorId &&
            typeof this.store.getDisplayName === "function") {
            try {
                actorName = await this.store.getDisplayName(actorId);
            } catch (error) {
                // A name lookup must never lose the notification:
                // the fallback wording names nobody.
                console.error(
                    "[notifications] display-name lookup failed: " +
                    error.message);
            }
        }
        const { title, body } = textFor(kind, {
            actorName, clubName, seasonId, tier
        });
        const link = deepLinkFor(kind, {
            challengeId, matchId, targetId
        });
        const row = await this.store.insert({
            userId, kind, title, body,
            challengeId, matchId, dedupeKey,
            targetView: link ? link.view : null,
            targetId: link ? link.id : null
        });
        if (!row) {
            // The dedupe key already exists: this event already
            // notified this user. Not an error - a retried join
            // or a re-armed turn landing here is the normal case.
            return { ok: true, created: false, notification: null };
        }
        return { ok: true, created: true,
            notification: publicNotification(row) };
    }

    /**
     * One user's notifications, newest first, plus the unread
     * count for the badge. The shape carries no user id, no
     * hidden point, no wallet figure - it is safe to return
     * as-is, because the route acts for req.userId and the
     * service never reads a user id from anywhere else.
     */
    async list(userId, { limit = NOTIFICATION_LIST_LIMIT } = {}) {
        if (!userId) {
            return { ok: false, reason: "BAD_NOTIFICATION" };
        }
        const rows = await this.store.listForUser(userId, limit);
        const unreadCount = await this.store.countUnread(userId);
        return { ok: true,
            notifications: rows.map(publicNotification),
            unreadCount };
    }

    /** Mark one notification read. Only the owner's row moves. */
    async markRead(userId, id) {
        if (!userId || !id) {
            return { ok: false, reason: "BAD_NOTIFICATION" };
        }
        const row = await this.store.markRead(userId, id);
        if (!row) {
            return { ok: false, reason: "NOT_FOUND" };
        }
        return { ok: true, notification: publicNotification(row) };
    }

    /** Mark all of one user's notifications read. */
    async markAllRead(userId) {
        if (!userId) {
            return { ok: false, reason: "BAD_NOTIFICATION" };
        }
        const marked = await this.store.markAllRead(userId);
        return { ok: true, marked };
    }
}

/**
 * Create one notification on a caller's database client,
 * failure-isolated. For producers that run inside someone
 * else's transaction (affiliate first-match inside settlement,
 * season reward inside the rollover): a SAVEPOINT wraps the
 * insert, so a notification fault - including migration 072
 * not being applied yet - rolls back only the notification,
 * never the money or tracking rows around it. Outside a
 * transaction the savepoint is refused by Postgres with a
 * warning (or by a test double with a throw); either way the
 * insert still runs unguarded, which autocommit makes safe.
 *
 * Never throws and never announces: the caller's transaction
 * has not committed, and a live announcement for a row that
 * might roll back would badge a notification that does not
 * exist. The row is the source of truth; the lobby badge
 * refetches the unread count on entry and on its poll.
 *
 * @param {{query: Function}} client
 * @param {object} input - NotificationService.create input
 * @returns {Promise<object>} the create result, or
 *   { ok: false, created: false, notification: null }
 */
export async function createNotificationGuarded(client, input) {

    if (!client || typeof client.query !== "function") {
        return { ok: false, created: false, notification: null };
    }

    let savepoint = false;

    try {
        await client.query("SAVEPOINT notification_insert");
        savepoint = true;
    } catch {
        savepoint = false;
    }

    try {

        const service = new NotificationService({
            store: new PostgresNotificationStore(client)
        });
        const result = await service.create(input);

        if (savepoint) {
            await client.query(
                "RELEASE SAVEPOINT notification_insert")
                .catch(() => {});
        }

        return result;

    } catch (error) {

        if (savepoint) {
            await client.query(
                "ROLLBACK TO SAVEPOINT notification_insert")
                .catch(() => {});
            await client.query(
                "RELEASE SAVEPOINT notification_insert")
                .catch(() => {});
        }

        console.error(
            "[notifications] guarded create failed - " +
            "producer stands: " + (error && error.message));

        return { ok: false, created: false, notification: null };

    }

}
