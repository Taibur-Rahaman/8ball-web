// ============================================================
// FRIEND DIRECT MESSAGES (2026-12-17, migration 078)
// ============================================================
//
// Private 1:1 messages between ACCEPTED friends - the backend
// the chat drawer's Friends tab was missing. A conversation is
// a pair of players, not a row: friend_dm_messages read in
// either direction, the same pair modelling as friendships
// (042). There is no group DM and no stranger DM, by design:
//
//   FRIENDS ONLY  every send and every thread read checks
//                 friendships.status = 'ACCEPTED' at that
//                 moment. Unfriending closes the thread on
//                 the next request (history included - a
//                 conversation you are no longer part of as
//                 friends is not readable), and a pending
//                 request is not a friendship.
//   BLOCK         chat_blocks (055) is honoured in EITHER
//                 direction on send: if either player blocked
//                 the other, no DM crosses. The refusal is
//                 CANNOT_MESSAGE, which does not say who
//                 blocked whom. Reading your own existing
//                 thread stays allowed; sending does not.
//   MUTE          chat_mutes (051) - the admin/rate-limit mute
//                 Global Chat enforces - also mutes DMs: a
//                 muted player is muted, not just muted in
//                 public. Refused MUTED with retryAfterMs,
//                 the chat shape.
//   REPORT        the recipient can report a DM (one report
//                 per reporter per message, chat_reports
//                 shape). No auto-hide: only the recipient
//                 can ever report a DM, so Global Chat's
//                 3-reporter threshold is unreachable, and
//                 hiding would destroy staff-review evidence.
//                 Block is the recipient's live remedy.
//   CONTENT       ChatService.validateBody, unchanged: max
//                 200 chars, no links, no wallet addresses,
//                 no payment offers, profanity floor. One
//                 content rule for player speech.
//   RATE          30 messages/minute/sender in process memory
//                 (a restart forgets the window; the mute is
//                 what persists, as in Global Chat).
//
// ---- WHAT LEAVES THE SERVER ----
// Usernames only, never a user id - the chat/block pattern:
// the other player is addressed by username (unique
// case-insensitively) and every public shape names people by
// username plus a `mine` flag for the viewer. The one
// internal exception is sendMessage's recipientId, which the
// route hands to the socket notifier and strips from the
// response - it never reaches a client.
//
// ---- THE STORE ----
// Memory + Postgres, the NotificationService pattern. The
// service never touches SQL; PostgresDirectMessageStore is
// the only SQL in the feature, every query parameterised.

import { randomUUID } from "node:crypto";
import { validateChatBody, CHAT_REPORT_REASON_MAX }
    from "./ChatService.js";

export const DM_THREAD_LIMIT = 100;
export const DM_CONVERSATION_LIMIT = 100;
export const DM_RATE_PER_MINUTE = 30;

const iso = (v) => v instanceof Date ? v.toISOString() : v;

function publicMessage(row, viewerId) {
    return {
        id: row.id,
        from: row.sender_username || null,
        mine: row.sender_id === viewerId,
        body: row.body,
        createdAt: iso(row.created_at),
        readAt: row.read_at ? iso(row.read_at) : null
    };
}

export class DirectMessageService {

    constructor({ store } = {}) {
        if (!store) {
            throw new Error("DirectMessageService needs a store.");
        }
        this.store = store;
        this._rate = new Map(); // userId -> number[] (ms)
    }

    /** Resolve the other player and the friendship gate.
     *  Returns { other } or { error }. */
    async _friend(userId, username) {
        const other = await this.store
            .getAccountByUsername(username);
        if (!other) return { error: "PLAYER_NOT_FOUND" };
        if (other.id === userId) return { error: "CANNOT_MESSAGE_SELF" };
        if (!(await this.store.areFriends(userId, other.id))) {
            return { error: "NOT_FRIENDS" };
        }
        return { other };
    }

    /** My conversations with accepted friends, newest first,
     *  plus the total unread count for the badge. */
    async listConversations(userId) {
        const rows = await this.store.listConversations(
            userId, DM_CONVERSATION_LIMIT);
        const conversations = rows.map((row) => ({
            username: row.username,
            lastMessage: {
                from: row.last_sender_username || null,
                mine: row.last_sender_id === userId,
                body: row.last_body,
                createdAt: iso(row.last_at)
            },
            unreadCount: Number(row.unread_count || 0),
            lastAt: iso(row.last_at)
        }));
        return {
            ok: true,
            conversations,
            unreadCount: conversations
                .reduce((n, c) => n + c.unreadCount, 0)
        };
    }

    /** One thread, oldest first (newest at the bottom).
     *  Reading does not mark read - markRead is its own call,
     *  so a prefetch can never clear a badge. */
    async listThread({ userId, username }) {
        const gate = await this._friend(userId, username);
        if (gate.error) return { ok: false, error: gate.error };
        const rows = await this.store.listThread(
            userId, gate.other.id, DM_THREAD_LIMIT);
        return {
            ok: true,
            username: gate.other.username,
            messages: rows.map((row) => publicMessage(row, userId))
        };
    }

    async sendMessage({ userId, username, text, nowMs = Date.now() }) {
        const refusal = validateChatBody(text);
        if (refusal) return { ok: false, error: refusal };
        const gate = await this._friend(userId, username);
        if (gate.error) return { ok: false, error: gate.error };
        const other = gate.other;

        if (await this.store.isBlockedEither(userId, other.id)) {
            return { ok: false, error: "CANNOT_MESSAGE" };
        }

        const mute = await this.store.getMute(userId);
        if (mute && new Date(mute.muted_until).getTime() > nowMs) {
            return {
                ok: false,
                error: "MUTED",
                retryAfterMs:
                    new Date(mute.muted_until).getTime() - nowMs
            };
        }

        // Rate decision and push are one synchronous stretch
        // (no await between), so concurrent sends serialise on
        // the event loop - the ChatService lesson.
        const times = (this._rate.get(userId) || [])
            .filter((t) => t > nowMs - 60_000);
        if (times.length >= DM_RATE_PER_MINUTE) {
            this._rate.set(userId, times);
            return {
                ok: false,
                error: "RATE_LIMITED",
                retryAfterMs: times[0] + 60_000 - nowMs
            };
        }
        times.push(nowMs);
        this._rate.set(userId, times);

        const me = await this.store.getAccount(userId);
        if (!me) return { ok: false, error: "PLAYER_NOT_FOUND" };
        const row = await this.store.insertMessage({
            senderId: userId,
            recipientId: other.id,
            body: text.trim()
        });
        row.sender_username = me.username;
        return {
            ok: true,
            message: publicMessage(row, userId),
            // INTERNAL: the route's socket announce target and
            // the conversation name for the recipient's client.
            // recipientId is stripped before any response.
            recipientId: other.id,
            senderUsername: me.username
        };
    }

    /** Mark everything `username` sent me as read. */
    async markRead({ userId, username }) {
        const gate = await this._friend(userId, username);
        if (gate.error) return { ok: false, error: gate.error };
        const marked = await this.store
            .markRead(userId, gate.other.id);
        return { ok: true, marked };
    }

    /**
     * Report one DM. Only the recipient may report: the
     * sender gets CANNOT_REPORT_OWN, and a non-participant
     * gets MESSAGE_NOT_FOUND - the response never confirms
     * another pair's message exists. A repeat is
     * ALREADY_REPORTED, not counted twice.
     */
    async reportMessage({ reporterId, messageId, reason }) {
        if (typeof reason !== "undefined" && reason !== null &&
            (typeof reason !== "string" ||
                reason.length > CHAT_REPORT_REASON_MAX)) {
            return { ok: false, error: "INVALID_REASON" };
        }
        const row = await this.store.getMessage(messageId);
        if (!row || (row.sender_id !== reporterId &&
                row.recipient_id !== reporterId)) {
            return { ok: false, error: "MESSAGE_NOT_FOUND" };
        }
        if (row.sender_id === reporterId) {
            return { ok: false, error: "CANNOT_REPORT_OWN" };
        }
        const result = await this.store.insertReport({
            messageId,
            reporterId,
            reason: reason || null
        });
        if (!result.created) {
            return { ok: false, error: "ALREADY_REPORTED" };
        }
        return { ok: true, reportCount: result.reportCount };
    }

}

export default DirectMessageService;

// ============================================================
// MEMORY STORE - the test double (NotificationService pattern)
// ============================================================

export class MemoryDirectMessageStore {

    constructor() {
        this.users = new Map();      // id -> {id, username}
        this.friends = new Set();    // "a|b" sorted pair
        this.blocks = new Set();     // "blocker|blocked"
        this.mutes = new Map();      // userId -> {muted_until}
        this.messages = [];
        this.reports = [];
        this._lastStampMs = 0;
    }

    _stamp() {
        let ms = Date.now();
        if (ms <= this._lastStampMs) ms = this._lastStampMs + 1;
        this._lastStampMs = ms;
        return new Date(ms).toISOString();
    }

    _pair(a, b) {
        return [a, b].sort().join("|");
    }

    // Test seeding, mirroring the rows Postgres would hold.
    addUser(id, username) {
        this.users.set(id, { id, username });
        return this.users.get(id);
    }

    addFriendship(a, b) {
        this.friends.add(this._pair(a, b));
    }

    removeFriendship(a, b) {
        this.friends.delete(this._pair(a, b));
    }

    block(blockerId, blockedId) {
        this.blocks.add(`${blockerId}|${blockedId}`);
    }

    setMute(userId, mutedUntil) {
        this.mutes.set(userId, { muted_until: mutedUntil });
    }

    async getAccount(userId) {
        return this.users.get(userId) || null;
    }

    async getAccountByUsername(username) {
        if (typeof username !== "string" || username.trim() === "") {
            return null;
        }
        const wanted = username.trim().toLowerCase();
        for (const user of this.users.values()) {
            if (user.username.toLowerCase() === wanted) return user;
        }
        return null;
    }

    async areFriends(a, b) {
        return a !== b && this.friends.has(this._pair(a, b));
    }

    async isBlockedEither(a, b) {
        return this.blocks.has(`${a}|${b}`) ||
            this.blocks.has(`${b}|${a}`);
    }

    async getMute(userId) {
        return this.mutes.get(userId) || null;
    }

    async insertMessage({ senderId, recipientId, body }) {
        const row = {
            id: randomUUID(),
            sender_id: senderId,
            recipient_id: recipientId,
            sender_username:
                this.users.get(senderId)?.username || null,
            body,
            read_at: null,
            created_at: this._stamp()
        };
        this.messages.push(row);
        return { ...row };
    }

    async listConversations(userId, limit) {
        const byOther = new Map();
        for (const m of this.messages) {
            if (m.sender_id !== userId && m.recipient_id !== userId) {
                continue;
            }
            const otherId = m.sender_id === userId
                ? m.recipient_id : m.sender_id;
            if (!(await this.areFriends(userId, otherId))) continue;
            const current = byOther.get(otherId);
            if (!current ||
                    m.created_at >= current.last_at) {
                byOther.set(otherId, {
                    username: this.users.get(otherId)?.username,
                    last_body: m.body,
                    last_at: m.created_at,
                    last_sender_id: m.sender_id,
                    last_sender_username: m.sender_username,
                    unread_count: current?.unread_count || 0
                });
            }
            if (m.recipient_id === userId && !m.read_at) {
                byOther.get(otherId).unread_count += 1;
            }
        }
        return [...byOther.values()]
            .sort((a, b) => String(b.last_at)
                .localeCompare(String(a.last_at)))
            .slice(0, limit);
    }

    async listThread(a, b, limit) {
        return this.messages
            .filter((m) =>
                (m.sender_id === a && m.recipient_id === b) ||
                (m.sender_id === b && m.recipient_id === a))
            .slice(-limit)
            .map((m) => ({ ...m }));
    }

    async markRead(readerId, otherId) {
        let marked = 0;
        for (const m of this.messages) {
            if (m.recipient_id === readerId &&
                    m.sender_id === otherId && !m.read_at) {
                m.read_at = this._stamp();
                marked += 1;
            }
        }
        return marked;
    }

    async getMessage(messageId) {
        const row = this.messages.find((m) => m.id === messageId);
        return row ? { ...row } : null;
    }

    async insertReport({ messageId, reporterId, reason }) {
        const exists = this.reports.some((r) =>
            r.message_id === messageId && r.reporter_id === reporterId);
        if (!exists) {
            this.reports.push({
                message_id: messageId,
                reporter_id: reporterId,
                reason,
                created_at: this._stamp()
            });
        }
        return {
            created: !exists,
            reportCount: this.reports
                .filter((r) => r.message_id === messageId).length
        };
    }

}

// ============================================================
// POSTGRES STORE (migration 078)
// ============================================================

export class PostgresDirectMessageStore {

    constructor(db) {
        this.db = db;
    }

    async getAccount(userId) {
        const { rows } = await this.db.query(
            `SELECT id, username FROM users WHERE id = $1`,
            [userId]);
        return rows[0] || null;
    }

    async getAccountByUsername(username) {
        if (typeof username !== "string" || username.trim() === "") {
            return null;
        }
        const { rows } = await this.db.query(
            `SELECT id, username FROM users
              WHERE LOWER(username) = LOWER($1)`,
            [username.trim()]);
        return rows[0] || null;
    }

    async areFriends(a, b) {
        const { rows } = await this.db.query(
            `SELECT 1 FROM friendships
              WHERE status = 'ACCEPTED'
                AND LEAST(requester_id, addressee_id) =
                    LEAST($1::uuid, $2::uuid)
                AND GREATEST(requester_id, addressee_id) =
                    GREATEST($1::uuid, $2::uuid)
              LIMIT 1`,
            [a, b]);
        return rows.length > 0;
    }

    async isBlockedEither(a, b) {
        const { rows } = await this.db.query(
            `SELECT 1 FROM chat_blocks
              WHERE (blocker_id = $1 AND blocked_id = $2)
                 OR (blocker_id = $2 AND blocked_id = $1)
              LIMIT 1`,
            [a, b]);
        return rows.length > 0;
    }

    async getMute(userId) {
        const { rows } = await this.db.query(
            `SELECT muted_until, mute_count FROM chat_mutes
              WHERE user_id = $1`,
            [userId]);
        return rows[0] || null;
    }

    async insertMessage({ senderId, recipientId, body }) {
        const { rows } = await this.db.query(
            `INSERT INTO friend_dm_messages
                    (sender_id, recipient_id, body)
             VALUES ($1, $2, $3)
             RETURNING id, sender_id, recipient_id, body,
                       read_at, created_at`,
            [senderId, recipientId, body]);
        return rows[0];
    }

    async listConversations(userId, limit) {
        const { rows } = await this.db.query(
            `WITH mine AS (
                 SELECT m.*,
                        CASE WHEN m.sender_id = $1
                             THEN m.recipient_id
                             ELSE m.sender_id END AS other_id
                   FROM friend_dm_messages m
                  WHERE m.sender_id = $1 OR m.recipient_id = $1
             ), latest AS (
                 SELECT DISTINCT ON (other_id) *
                   FROM mine
                  ORDER BY other_id, created_at DESC, id DESC
             )
             SELECT u.username,
                    l.body AS last_body,
                    l.created_at AS last_at,
                    l.sender_id AS last_sender_id,
                    su.username AS last_sender_username,
                    (SELECT COUNT(*)::int FROM mine x
                      WHERE x.other_id = l.other_id
                        AND x.recipient_id = $1
                        AND x.read_at IS NULL) AS unread_count
               FROM latest l
               JOIN users u ON u.id = l.other_id
               JOIN users su ON su.id = l.sender_id
               JOIN friendships f
                 ON f.status = 'ACCEPTED'
                AND LEAST(f.requester_id, f.addressee_id) =
                    LEAST($1::uuid, l.other_id)
                AND GREATEST(f.requester_id, f.addressee_id) =
                    GREATEST($1::uuid, l.other_id)
              ORDER BY l.created_at DESC, l.id DESC
              LIMIT $2`,
            [userId, limit]);
        return rows;
    }

    async listThread(a, b, limit) {
        const { rows } = await this.db.query(
            `SELECT m.id, m.sender_id, m.recipient_id, m.body,
                    m.read_at, m.created_at,
                    u.username AS sender_username
               FROM friend_dm_messages m
               JOIN users u ON u.id = m.sender_id
              WHERE (m.sender_id = $1 AND m.recipient_id = $2)
                 OR (m.sender_id = $2 AND m.recipient_id = $1)
              ORDER BY m.created_at DESC, m.id DESC
              LIMIT $3`,
            [a, b, limit]);
        return rows.reverse();
    }

    async markRead(readerId, otherId) {
        const { rows } = await this.db.query(
            `UPDATE friend_dm_messages
                SET read_at = NOW()
              WHERE recipient_id = $1 AND sender_id = $2
                AND read_at IS NULL
              RETURNING id`,
            [readerId, otherId]);
        return rows.length;
    }

    async getMessage(messageId) {
        const { rows } = await this.db.query(
            `SELECT id, sender_id, recipient_id, body,
                    read_at, created_at
               FROM friend_dm_messages WHERE id = $1`,
            [messageId]);
        return rows[0] || null;
    }

    async insertReport({ messageId, reporterId, reason }) {
        const inserted = await this.db.query(
            `INSERT INTO friend_dm_reports
                    (message_id, reporter_id, reason)
             VALUES ($1, $2, $3)
             ON CONFLICT (message_id, reporter_id) DO NOTHING
             RETURNING id`,
            [messageId, reporterId, reason]);
        const { rows } = await this.db.query(
            `SELECT COUNT(*)::int AS n FROM friend_dm_reports
              WHERE message_id = $1`,
            [messageId]);
        return {
            created: inserted.rows.length > 0,
            reportCount: rows[0]?.n || 0
        };
    }

}
