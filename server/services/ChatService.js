// ============================================================
// GLOBAL CHAT SERVICE (2026-12-12, Phase 1)
// ============================================================
//
// One channel only in v1 ("global"). Text only, max 200
// characters, no links, no wallet addresses, no USDT offers.
// The limits are enforced HERE, on the server, never by the
// client: a client that ignores them gets its message dropped
// and, if it keeps trying, muted.
//
// ---- THE STORE ----
// The service never touches SQL itself. It talks to a store
// with six methods (getAccount, insertMessage, listRecent,
// pruneOlderThan, countSince, getMute, setMute) - seven
// counting postSystemMessage's insert. PostgresChatStore below
// is the production one; tests use an in-memory store with the
// same shape, so the rate-limit and mute logic is tested
// without a database.
//
// ---- RATE LIMITS (all server-side) ----
//   1 message / 3 sec per player, max 5 / minute.
//   Slow mode (admin toggle): 1 message / 10 sec.
//   New accounts (under 3 days old OR under 5 matches played):
//   max 10 messages / hour, and no challenge-posting until they
//   have played a match (challenge posts are refused with
//   NEW_ACCOUNT until then; kind 'challenge' is not posted by
//   any client yet - the check is there for the phase that adds
//   it).
//   Same text 3 times in a row: blocked as a duplicate.
//   A rate-limit violation mutes: 1 minute the first time,
//   doubling each time, capped at 30 minutes. The mute is
//   persisted in chat_mutes, so a restart does not clear it;
//   the per-minute timestamps live in process memory only, and
//   a restart is allowed to forget those.
//
// ---- SERVER-GENERATED CHALLENGE CARDS (Worker D, 2026-12-12) ----
// postChallengeMessage() is how a posted challenge reaches
// Global Chat: the challenge route calls it after a successful
// create / fill / rematch, and the card is announced to the
// room like any other accepted message. It is server speech
// about a server-verified challenge, not player speech, so it
// deliberately bypasses the rate limit, the mute and the
// new-account gate above: a muted or brand-new player who
// throws a challenge must still see the card, and a missing
// card must never be the silent cost of a mute. The body is
// built by formatChallengeChatLine() from a fixed template
// plus the creator's display name, and still runs through
// validateBody(): a display name that trips a content rule
// falls back to "A player" instead of posting the raw name.
// The row carries userId null, so no account id ever leaks;
// the public shape is the same {id, username, body, kind,
// createdAt} every other message shows.
//
// ---- WHAT A MESSAGE SHOWS ----
// The public shape is {id, username, body, kind, createdAt}.
// No user id ever leaves the server in a chat payload: other
// players see a name, not an account.
//
// ---- HISTORY ----
// Join returns the last 50 messages, newest at the bottom.
// Only the last 24 hours are kept; older rows are deleted
// whenever the service lists or posts.

import { UNITS_PER_USDT } from "../../src/shared/money.js";

export const CHAT_CHANNEL_GLOBAL = "global";
export const CHAT_MAX_BODY = 200;
export const CHAT_HISTORY_LIMIT = 50;
export const CHAT_RETENTION_HOURS = 24;
export const CHAT_RATE_MIN_MS = 3_000;
export const CHAT_RATE_PER_MINUTE = 5;
export const CHAT_SLOW_MODE_MIN_MS = 10_000;
export const CHAT_NEW_ACCOUNT_DAYS = 3;
export const CHAT_NEW_ACCOUNT_MIN_MATCHES = 5;
export const CHAT_NEW_ACCOUNT_MAX_PER_HOUR = 10;
export const CHAT_MUTE_FIRST_MS = 60_000;
export const CHAT_MUTE_MAX_MS = 30 * 60_000;
export const CHAT_DUPLICATE_LIMIT = 3;

// Starter profanity list, free and local - no paid moderation
// API. It is a floor, not a promise: a determined player can
// spell around any list, which is why mute / report / block
// exist alongside it. Add words here; never remove the check.
export const PROFANITY_WORDS = Object.freeze([
    "fuck", "shit", "bitch", "bastard", "dick", "pussy",
    "cunt", "whore", "slut", "asshole", "motherfucker",
    "fucker", "damn"
]);

// No trailing word boundary on purpose: "fucking" must
// match the stem "fuck", not slip past it. The cost is a
// rare false positive on a word that merely starts with a
// listed stem; the list is short and has no such collision
// today ("asshole", not "ass").
const PROFANITY_PATTERN = new RegExp(
    `\\b(${PROFANITY_WORDS.join("|")})`, "i");

// Links: the biggest spam and phishing vector in an open
// chat, and the reason v1 is text-only.
const LINK_PATTERN = /https?:\/\/|www\./i;

// Wallet-like strings and payment offers. A chat is not a
// place to settle a match: an address in a message is either
// a scam or a deal happening outside the escrow, and both are
// refused. Kept deliberately narrow and documented so a false
// positive is diagnosable from the pattern that fired.
const EVM_ADDRESS_PATTERN = /0x[0-9a-fA-F]{20,}/;
const TRON_ADDRESS_PATTERN = /\bT[1-9A-HJ-NP-Za-km-z]{33}\b/;
const BTC_ADDRESS_PATTERN = /\b[13][a-km-zA-HJ-NP-Z1-9]{25,34}\b/;
const USDT_OFFER_PATTERN = /\busdt\b/i;
const OFFER_WORD_PATTERN =
    /\b(buy|sell|send|deal|offer|pay|trade|cheap|discount|giveaway|double)\b/i;

function isNewAccount(account, nowMs) {
    const ageMs = nowMs - new Date(account.created_at).getTime();
    return ageMs < CHAT_NEW_ACCOUNT_DAYS * 24 * 60 * 60 * 1000 ||
        Number(account.matches_played || 0) < CHAT_NEW_ACCOUNT_MIN_MATCHES;
}

/** The public shape: a name, not an account. */
function publicMessage(row) {
    return {
        id: row.id,
        username: row.username || null,
        body: row.body,
        kind: row.kind || "message",
        createdAt: row.created_at instanceof Date
            ? row.created_at.toISOString()
            : row.created_at
    };
}

const CHALLENGE_CATEGORY_LABELS = Object.freeze({
    DUEL: "1v1 Duel",
    KING: "King of the Table",
    PRACTICE: "Practice challenge"
});

/**
 * One line of Global Chat for a posted challenge. Pure, so
 * the route and the tests format exactly the line the server
 * posts. The template carries no link, no wallet string and
 * no offer word, so it passes validateBody() on its own; only
 * a hostile display name can trip a content rule (handled by
 * postChallengeMessage's fallback). The name is capped at 32
 * characters, which keeps every line well under the 200
 * character limit. `challenge` is the server's public shape
 * (category, entryFeeUnits, size).
 *
 * @param {object} challenge
 * @param {string} username - creator's display name
 * @param {string} [event] - 'created' (default) or 'filled'
 */
export function formatChallengeChatLine(challenge, username, event = "created") {
    const name = String(username || "A player").slice(0, 32);
    const category = challenge?.category || "DUEL";
    const label = category === "BRACKET"
        ? `${challenge?.size || 4}-player Bracket Cup`
        : (CHALLENGE_CATEGORY_LABELS[category] || "1v1 Duel");
    if (event === "filled") {
        // "Practice challenge" already carries the word, so
        // the filled line names the kind without it - else the
        // line reads "... Practice challenge challenge filled".
        const filledLabel = category === "PRACTICE"
            ? "Practice"
            : label;
        return `${name}'s ${filledLabel} challenge filled — table is ready.`;
    }
    if (category === "PRACTICE") {
        return `${name} threw a free Practice challenge — join it from the CHALLENGES board.`;
    }
    const feeUsdt = Math.floor(
        Number(challenge?.entryFeeUnits || 0) / UNITS_PER_USDT);
    return `${name} threw a ${feeUsdt} USDT ${label} challenge — join it from the CHALLENGES board.`;
}

export class ChatService {

    /**
     * @param {object} options
     * @param {object} options.store - the six-method store
     *   (see PostgresChatStore). Rate state is per-instance.
     */
    constructor({ store }) {
        if (!store) {
            throw new Error("ChatService needs a store.");
        }
        this.store = store;
        this.slowMode = false;

        // userId -> { times: number[], lastBody, lastBodyCount }
        this._rate = new Map();
    }

    isSlowMode() {
        return this.slowMode;
    }

    setSlowMode(enabled) {
        this.slowMode = Boolean(enabled);
        return this.slowMode;
    }

    /**
     * The content rules, in the order they are checked. Returns
     * null when the text is allowed, otherwise the refusal code.
     * Pure: no store, no clock, so the route and the socket
     * handler share exactly this decision.
     */
    validateBody(text) {
        if (typeof text !== "string") {
            return "INVALID_MESSAGE";
        }
        const body = text.trim();
        if (body.length === 0) {
            return "EMPTY_MESSAGE";
        }
        if (body.length > CHAT_MAX_BODY) {
            return "MESSAGE_TOO_LONG";
        }
        if (LINK_PATTERN.test(body)) {
            return "LINKS_NOT_ALLOWED";
        }
        if (EVM_ADDRESS_PATTERN.test(body) ||
            TRON_ADDRESS_PATTERN.test(body) ||
            BTC_ADDRESS_PATTERN.test(body)) {
            return "WALLET_ADDRESS_NOT_ALLOWED";
        }
        if (USDT_OFFER_PATTERN.test(body) &&
            OFFER_WORD_PATTERN.test(body)) {
            return "PAYMENT_OFFER_NOT_ALLOWED";
        }
        if (PROFANITY_PATTERN.test(body)) {
            return "PROFANITY";
        }
        return null;
    }

    /**
     * The last 50 messages of the last 24 hours, oldest first
     * (newest at the bottom, as the client renders them).
     * Prunes older rows first, so the retention rule is kept
     * even if nobody posts for a day.
     */
    async listRecent({ limit = CHAT_HISTORY_LIMIT } = {}) {
        await this.store.pruneOlderThan(
            new Date(Date.now() - CHAT_RETENTION_HOURS * 60 * 60 * 1000)
        );
        const rows = await this.store.listRecent(limit);
        return {
            messages: rows.map(publicMessage),
            slowMode: this.slowMode
        };
    }

    /**
     * Post one message as the verified token's player.
     * `nowMs` is injectable so tests can move the clock without
     * waiting out a mute.
     *
     * @param {object} args
     * @param {string} args.userId - from the verified token only
     * @param {string} args.text
     * @param {string} [args.kind] - 'message' (default) or
     *   'challenge'; 'system' is never accepted from a player
     * @param {number} [args.nowMs]
     * @returns {Promise<{ok:true,message}|{ok:false,error,
     *   retryAfterMs?}>}
     */
    async postMessage({ userId, text, kind = "message", nowMs = Date.now() }) {
        const refusal = this.validateBody(text);
        if (refusal) {
            return { ok: false, error: refusal };
        }
        if (kind !== "message" && kind !== "challenge") {
            return { ok: false, error: "INVALID_KIND" };
        }

        const account = await this.store.getAccount(userId);
        if (!account) {
            return { ok: false, error: "PLAYER_NOT_FOUND" };
        }

        // Challenge cards are a later phase, but the gate is
        // already here: a brand-new account cannot use the
        // channel to throw challenges at strangers.
        if (kind === "challenge" && isNewAccount(account, nowMs)) {
            return { ok: false, error: "NEW_ACCOUNT" };
        }

        // A mute outlives a restart (chat_mutes), so it is
        // checked in the store, not in process memory.
        const mute = await this.store.getMute(userId);
        if (mute && new Date(mute.muted_until).getTime() > nowMs) {
            return {
                ok: false,
                error: "MUTED",
                retryAfterMs: new Date(mute.muted_until).getTime() - nowMs
            };
        }

        const state = this._rate.get(userId) || {
            times: [],
            lastBody: null,
            lastBodyCount: 0
        };
        const body = text.trim();
        const minGapMs = this.slowMode
            ? CHAT_SLOW_MODE_MIN_MS
            : CHAT_RATE_MIN_MS;

        // Per-minute window, counted from the timestamps this
        // process has seen. A restart forgets the window; the
        // mute below is what survives it.
        const minuteAgo = nowMs - 60_000;
        state.times = state.times.filter((t) => t > minuteAgo);

        const lastAt = state.times[state.times.length - 1];
        if ((lastAt !== undefined && nowMs - lastAt < minGapMs) ||
            state.times.length >= CHAT_RATE_PER_MINUTE) {
            const result = await this._escalateMute(userId, mute, nowMs);
            this._rate.set(userId, state);
            return {
                ok: false,
                error: "RATE_LIMITED",
                retryAfterMs: result.retryAfterMs
            };
        }

        if (isNewAccount(account, nowMs)) {
            const hourAgo = new Date(nowMs - 60 * 60 * 1000);
            const sentLastHour =
                await this.store.countSince(userId, hourAgo);
            if (sentLastHour >= CHAT_NEW_ACCOUNT_MAX_PER_HOUR) {
                return { ok: false, error: "NEW_ACCOUNT_LIMIT" };
            }
        }

        if (state.lastBody === body) {
            state.lastBodyCount += 1;
        } else {
            state.lastBody = body;
            state.lastBodyCount = 1;
        }
        if (state.lastBodyCount >= CHAT_DUPLICATE_LIMIT) {
            this._rate.set(userId, state);
            return { ok: false, error: "DUPLICATE" };
        }

        state.times.push(nowMs);
        this._rate.set(userId, state);

        const row = await this.store.insertMessage({
            userId,
            username: account.username,
            body,
            kind
        });
        await this.store.pruneOlderThan(
            new Date(nowMs - CHAT_RETENTION_HOURS * 60 * 60 * 1000)
        );

        return { ok: true, message: publicMessage(row) };
    }

    /**
     * A system line (match result, slow-mode notice). Server
     * only: no player can post kind 'system' - postMessage
     * refuses it - so a system line in the history is proof the
     * server put it there.
     */
    async postSystemMessage(body) {
        const row = await this.store.insertMessage({
            userId: null,
            username: null,
            body,
            kind: "system"
        });
        return publicMessage(row);
    }

    /**
     * A challenge card (Worker D, 2026-12-12). Server only:
     * called by the challenge route after the server has
     * accepted a create / fill / rematch - never by a client,
     * so a card in the history is proof a real challenge
     * exists. The body comes from formatChallengeChatLine();
     * the creator's display name is looked up here, from the
     * verified creator id, so the route never has to trust a
     * name out of a request. The row's userId is null (the
     * public shape never carries an id) and the card is NOT
     * rate-limited, muted or new-account-gated: it is the
     * server announcing its own challenge, not the player
     * speaking (see the header note).
     *
     * @param {object} args
     * @param {string} args.userId - the challenge creator's id
     * @param {object} args.challenge - the server's public
     *   challenge (creatorId, category, entryFeeUnits, size)
     * @param {string} [args.event] - 'created' (default) or
     *   'filled'
     * @returns {Promise<{ok:true,message}|{ok:false,error}>}
     */
    async postChallengeMessage({ userId, challenge, event = "created" }) {
        if (!challenge || typeof challenge !== "object") {
            return { ok: false, error: "INVALID_CHALLENGE" };
        }
        const account = userId
            ? await this.store.getAccount(userId)
            : null;
        let displayName = account?.username || "A player";
        let body = formatChallengeChatLine(challenge, displayName, event);
        // The template is clean, so a refusal here means the
        // display name tripped a content rule: fall back to a
        // plain name instead of posting the raw one.
        if (this.validateBody(body)) {
            displayName = "A player";
            body = formatChallengeChatLine(challenge, displayName, event);
        }
        if (this.validateBody(body)) {
            return { ok: false, error: "INVALID_MESSAGE" };
        }
        const row = await this.store.insertMessage({
            userId: null,
            username: displayName,
            body,
            kind: "challenge"
        });
        return { ok: true, message: publicMessage(row) };
    }

    /** First violation 1 minute, then doubling, capped at 30. */
    async _escalateMute(userId, existingMute, nowMs) {
        const count = Number(existingMute?.mute_count || 0) + 1;
        const durationMs = Math.min(
            CHAT_MUTE_FIRST_MS * (2 ** (count - 1)),
            CHAT_MUTE_MAX_MS
        );
        const until = new Date(nowMs + durationMs);
        await this.store.setMute(userId, until, count);
        return { retryAfterMs: durationMs };
    }

}

export default ChatService;

// ============================================================
// POSTGRES STORE
// ============================================================
//
// The only SQL in the feature. Every query is parameterised;
// no chat text is ever interpolated into a statement. The
// account read is the same users row the profile already
// shows (username, created_at, matches_played) - no email, no
// balance, nothing from the wallet.

export class PostgresChatStore {

    constructor(db) {
        this.db = db;
    }

    async getAccount(userId) {
        const { rows } = await this.db.query(
            `SELECT username, created_at, matches_played
               FROM users WHERE id = $1`,
            [userId]
        );
        return rows[0] || null;
    }

    async insertMessage({ userId, username, body, kind }) {
        const { rows } = await this.db.query(
            `INSERT INTO chat_messages
                    (channel, user_id, username, body, kind)
             VALUES ('global', $1, $2, $3, $4)
             RETURNING id, user_id, username, body, kind, created_at`,
            [userId, username, body, kind]
        );
        return rows[0];
    }

    async listRecent(limit) {
        const { rows } = await this.db.query(
            `SELECT id, user_id, username, body, kind, created_at
               FROM chat_messages
              WHERE channel = 'global'
                AND created_at > NOW() - INTERVAL '24 hours'
              ORDER BY created_at DESC, id DESC
              LIMIT $1`,
            [limit]
        );
        return rows.reverse();
    }

    async pruneOlderThan(cutoff) {
        await this.db.query(
            `DELETE FROM chat_messages WHERE created_at < $1::timestamptz`,
            [cutoff]
        );
    }

    async countSince(userId, since) {
        const { rows } = await this.db.query(
            `SELECT COUNT(*)::int AS n FROM chat_messages
              WHERE user_id = $1 AND created_at > $2::timestamptz`,
            [userId, since]
        );
        return rows[0]?.n || 0;
    }

    async getMute(userId) {
        const { rows } = await this.db.query(
            `SELECT muted_until, mute_count FROM chat_mutes
              WHERE user_id = $1`,
            [userId]
        );
        return rows[0] || null;
    }

    async setMute(userId, until, count) {
        await this.db.query(
            `INSERT INTO chat_mutes (user_id, muted_until, mute_count)
             VALUES ($1, $2::timestamptz, $3)
             ON CONFLICT (user_id) DO UPDATE SET
                muted_until = EXCLUDED.muted_until,
                mute_count = EXCLUDED.mute_count,
                updated_at = NOW()`,
            [userId, until, count]
        );
    }

}
