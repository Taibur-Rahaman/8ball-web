// ============================================================
// NOTIFICATION SERVICE - in-app only (plan P5, 2026-12-13)
// ============================================================
//
// In-app notifications for exactly four events:
//
//   CHALLENGE_JOINED   a player joined a challenge you threw
//   CHALLENGE_STARTING slots filled / the challenge started
//   CHALLENGE_INVITED  a friend challenged you privately
//                      (Wave 6; migration 067 widens the kind
//                      CHECK 054 wrote)
//   YOUR_TURN          it became your turn in a match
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
    YOUR_TURN: "YOUR_TURN"
});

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
 * The wording for one kind. Pure, so it is tested without a
 * database: the title names the event, the body names the
 * other party or the table, never a figure. actorName is a
 * display name the store resolved, or null - never a user id.
 *
 * @param {string} kind - one of NOTIFICATION_KINDS
 * @param {object} [details] - { actorName }
 */
export function textFor(kind, { actorName = null } = {}) {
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
        default:
            throw new Error(`Unknown notification kind: ${kind}`);
    }
}

function publicNotification(row) {
    if (!row) return null;
    return {
        id: row.id,
        kind: row.kind,
        title: row.title,
        body: row.body,
        challengeId: row.challenge_id || row.challengeId || null,
        matchId: row.match_id || row.matchId || null,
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
        matchId = null, dedupeKey = null }) {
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
        matchId = null, dedupeKey = null }) {
        const { rows } = await this.db.query(
            `INSERT INTO notifications (
                user_id, kind, title, body,
                challenge_id, match_id, dedupe_key
             ) VALUES ($1, $2, $3, $4, $5, $6, $7)
             ON CONFLICT (user_id, dedupe_key)
                WHERE dedupe_key IS NOT NULL
             DO NOTHING
             RETURNING *`,
            [userId, kind, title, body,
                challengeId, matchId, dedupeKey]);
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
        actorId = null, dedupeKey = null } = {}) {
        if (!userId || !Object.values(NOTIFICATION_KINDS).includes(kind)) {
            return { ok: false, reason: "BAD_NOTIFICATION" };
        }
        let actorName = null;
        if (actorId && typeof this.store.getDisplayName === "function") {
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
        const { title, body } = textFor(kind, { actorName });
        const row = await this.store.insert({
            userId, kind, title, body,
            challengeId, matchId, dedupeKey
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
