// ============================================================
// DISCLOSED HOUSE CHAT DIRECTOR
// ============================================================
//
// Server-only scheduler for the World Chat House Computer
// accounts. The accounts are ordinary users with @8ball.bot
// email addresses (the same marker used by the paid House
// Computer fallback), but their chat messages are always
// publicly labelled by ChatService. This module never accepts
// text or an account id from a client.
//
// The director deliberately uses a small curated line library
// rather than an open-ended model: output is predictable,
// testable, free of links/addresses/offers, and every line still
// passes ChatService.validateBody() before it is stored.

import { HOUSE_BOT_EMAIL_DOMAIN } from "./houseBots.js";

export const HOUSE_CHAT_START_MIN_MS = 8_000;
export const HOUSE_CHAT_START_MAX_MS = 18_000;
export const HOUSE_CHAT_BATCH_MIN_MS = 14_000;
export const HOUSE_CHAT_BATCH_MAX_MS = 32_000;
export const HOUSE_CHAT_BURST_GAP_MIN_MS = 2_500;
export const HOUSE_CHAT_BURST_GAP_MAX_MS = 7_000;
export const HOUSE_CHAT_ACCOUNT_COOLDOWN_MS = 60_000;
export const HOUSE_CHAT_MAX_MESSAGES_PER_MINUTE = 6;
export const HOUSE_CHAT_ACCOUNT_CACHE_MS = 5 * 60_000;
export const HOUSE_CHAT_CLUSTER_CHANCE = 0.24;

const STANDALONE_LINES = Object.freeze([
    "hi everyone, good luck today",
    "hello table",
    "hey all, gl at the tables",
    "hi, is anyone up for a game?",
    "hello chat",
    "good luck everyone",
    "hey everyone",
    "hi all, just got here",
    "anyone want a quick 1v1?",
    "looking for a match",
    "who is around for knockout?",
    "waiting for a game here",
    "this table feels quiet tonight",
    "more players should jump in",
    "who is next?",
    "the queue feels active tonight",
    "nice shot!",
    "great pot",
    "clean hit",
    "that was smooth",
    "perfect position",
    "nice cue ball control",
    "that angle was crazy",
    "well played",
    "great safety",
    "smart shot",
    "that was clutch",
    "beautiful run",
    "so close!",
    "unlucky roll",
    "the table did not help there",
    "that bounce was rough",
    "tough break",
    "it happens",
    "onto the next shot",
    "gg",
    "good game",
    "well played, gg",
    "that was fun",
    "close match",
    "rematch later?",
    "what cue are you using?",
    "anyone else practicing spin?",
    "the aim feels good today",
    "this game is harder than it looks",
    "one more game",
    "focus and follow through",
    "stay calm, the table gives chances",
    "that was a good rack",
    "who likes knockout mode?",
    "1v1 is the fastest way to improve",
    "practice table is underrated",
    "the shot clock keeps things tense",
    "nice comeback",
    "keep it up",
    "see you at the table"
]);

// Short multi-account exchanges. Each inner array is one ordered
// conversation; chooseHouseChatBatch assigns distinct accounts to
// the lines so the exchange does not read as one account talking
// to itself.
const CHAT_CLUSTERS = Object.freeze([
    Object.freeze([
        "anyone up for a quick match?",
        "I can play in a minute.",
        "same here, let's make a table."
    ]),
    Object.freeze([
        "nice shot!",
        "thanks, I lined that one up.",
        "it looked effortless."
    ]),
    Object.freeze([
        "gg",
        "gg, that last rack was close.",
        "rematch soon."
    ]),
    Object.freeze([
        "who is playing knockout?",
        "I just joined one.",
        "let's fill the seats."
    ]),
    Object.freeze([
        "that cue ball position was perfect.",
        "spin did the work.",
        "teach me that shot sometime."
    ]),
    Object.freeze([
        "so close!",
        "the roll went against me.",
        "next rack is mine."
    ]),
    Object.freeze([
        "hello everyone",
        "hey, good timing",
        "what is happening in here?"
    ]),
    Object.freeze([
        "anyone else waiting for a 1v1?",
        "yes, the queue is quiet right now.",
        "give it a few seconds."
    ])
]);

export const HOUSE_CHAT_CLUSTERS = CHAT_CLUSTERS;
export const HOUSE_CHAT_LINES = Object.freeze([
    ...STANDALONE_LINES,
    ...CHAT_CLUSTERS.flat()
]);

export function randomInt(min, max, random = Math.random) {
    const low = Math.ceil(Number(min));
    const high = Math.floor(Number(max));
    if (!Number.isFinite(low) || !Number.isFinite(high) || high < low) {
        return 0;
    }
    return low + Math.floor(random() * (high - low + 1));
}

function pick(random, list) {
    return list[Math.floor(random() * list.length)];
}

function usableAccounts(accounts) {
    return Array.isArray(accounts)
        ? accounts.filter((account) => account && account.id)
        : [];
}

/**
 * Choose the next one-line message or short multi-account cluster.
 * Pure: no timers, database, or network. Offsets are milliseconds
 * from the start of the batch; the director turns them into
 * absolute readyAt timestamps.
 */
export function chooseHouseChatBatch(accounts, options = {}) {
    const random = typeof options.random === "function"
        ? options.random
        : Math.random;
    const excluded = new Set(
        Array.isArray(options.excludeIds)
            ? options.excludeIds.map((id) => String(id))
            : []
    );
    const burstMin = Number.isFinite(options.burstGapMinMs)
        ? options.burstGapMinMs
        : HOUSE_CHAT_BURST_GAP_MIN_MS;
    const burstMax = Number.isFinite(options.burstGapMaxMs)
        ? options.burstGapMaxMs
        : HOUSE_CHAT_BURST_GAP_MAX_MS;

    const all = usableAccounts(accounts);
    if (all.length === 0) return null;

    let available = all.filter((account) => !excluded.has(String(account.id)));
    if (available.length === 0) available = all.slice();

    const useCluster = available.length >= 3 &&
        random() < HOUSE_CHAT_CLUSTER_CHANCE;

    if (!useCluster) {
        const account = pick(random, available);
        return {
            kind: "line",
            messages: [{
                accountId: account.id,
                username: account.username || null,
                text: pick(random, STANDALONE_LINES),
                offsetMs: 0
            }]
        };
    }

    const lines = pick(random, CHAT_CLUSTERS);
    const pool = available.slice();
    const chosen = [];
    for (let i = 0; i < lines.length && pool.length > 0; i += 1) {
        const index = Math.floor(random() * pool.length);
        chosen.push(pool.splice(index, 1)[0]);
    }

    let offsetMs = 0;
    const messages = lines.map((text, index) => {
        if (index > 0) {
            offsetMs += randomInt(burstMin, burstMax, random);
        }
        const account = chosen[index] || chosen[chosen.length - 1];
        return {
            accountId: account.id,
            username: account.username || null,
            text,
            offsetMs
        };
    });

    return { kind: "cluster", messages };
}

/** Read the House Chat account pool. No bankroll/wallet join: chat
 * never moves money. */
export async function listHouseChatAccounts(pool) {
    const result = await pool.query(
        `SELECT id, username
           FROM users
          WHERE lower(email) LIKE $1
          ORDER BY username ASC, id ASC`,
        [`%${HOUSE_BOT_EMAIL_DOMAIN}`]
    );
    return result.rows.map((row) => ({
        id: row.id,
        username: row.username
    }));
}

export class HouseChatDirector {
    constructor(options = {}) {
        if (typeof options.postMessage !== "function") {
            throw new Error("HouseChatDirector needs postMessage().");
        }
        this.postMessage = options.postMessage;
        this.listAccounts = typeof options.listAccounts === "function"
            ? options.listAccounts
            : null;
        this.random = typeof options.random === "function"
            ? options.random
            : Math.random;
        this.now = typeof options.now === "function"
            ? options.now
            : () => Date.now();
        this.logger = options.logger || console;

        this.accounts = Array.isArray(options.accounts)
            ? options.accounts.map((a) => ({ ...a }))
            : null;
        this.accountsLoadedAt = this.accounts ? this.now() : 0;

        this.timing = {
            startMinMs: optNumber(options.startMinMs, HOUSE_CHAT_START_MIN_MS),
            startMaxMs: optNumber(options.startMaxMs, HOUSE_CHAT_START_MAX_MS),
            batchMinMs: optNumber(options.batchMinMs, HOUSE_CHAT_BATCH_MIN_MS),
            batchMaxMs: optNumber(options.batchMaxMs, HOUSE_CHAT_BATCH_MAX_MS),
            burstGapMinMs: optNumber(options.burstGapMinMs, HOUSE_CHAT_BURST_GAP_MIN_MS),
            burstGapMaxMs: optNumber(options.burstGapMaxMs, HOUSE_CHAT_BURST_GAP_MAX_MS),
            accountCooldownMs: optNumber(options.accountCooldownMs, HOUSE_CHAT_ACCOUNT_COOLDOWN_MS),
            maxMessagesPerMinute: optNumber(options.maxMessagesPerMinute, HOUSE_CHAT_MAX_MESSAGES_PER_MINUTE),
            accountCacheMs: optNumber(options.accountCacheMs, HOUSE_CHAT_ACCOUNT_CACHE_MS)
        };

        this.queue = [];
        this.sentAt = [];
        this.lastSentAt = new Map();
        this.timer = null;
        this.stopped = false;
        this.busy = false;
        this.initialBatch = true;
        this.rateBlockedUntil = 0;
    }

    start() {
        if (this.stopped || this.timer) return;
        this._schedule(randomInt(
            this.timing.startMinMs,
            this.timing.startMaxMs,
            this.random
        ));
    }

    stop() {
        this.stopped = true;
        if (this.timer) {
            clearTimeout(this.timer);
            this.timer = null;
        }
        this.queue = [];
        this.busy = false;
    }

    async refreshAccounts(force = false) {
        if (!this.listAccounts) {
            return this.accounts || [];
        }
        const now = this.now();
        if (!force && this.accounts &&
                now - this.accountsLoadedAt < this.timing.accountCacheMs) {
            return this.accounts;
        }
        const rows = await this.listAccounts();
        this.accounts = usableAccounts(rows);
        this.accountsLoadedAt = now;
        return this.accounts;
    }

    /** One scheduler step. Exported for deterministic tests. */
    async tick(nowArg) {
        if (this.stopped || this.busy) return;
        const now = Number.isFinite(nowArg) ? nowArg : this.now();
        this.busy = true;
        try {
            const accounts = await this.refreshAccounts();
            if (!accounts || accounts.length === 0) {
                this._schedule(this.timing.batchMaxMs);
                return;
            }

            this._pruneSent(now);
            if (this.sentAt.length >= this.timing.maxMessagesPerMinute) {
                this.rateBlockedUntil = now + 5_000;
                this._schedule(5_000);
                return;
            }

            if (this.queue.length === 0) {
                this._enqueueBatch(now, { initial: this.initialBatch });
                this.initialBatch = false;
            }

            const item = this.queue[0];
            if (!item) {
                this._schedule(this.timing.batchMaxMs);
                return;
            }
            if (item.readyAt > now) {
                this._schedule(item.readyAt - now);
                return;
            }

            this.queue.shift();
            await this._send(item, now);

            if (this.queue.length === 0) {
                this._enqueueBatch(now, { initial: false });
            }
            const next = this.queue[0];
            const delay = next
                ? Math.max(0, next.readyAt - this.now())
                : this.timing.batchMaxMs;
            this._schedule(delay);
        } catch (error) {
            this.logger.error?.(
                "[house-chat] director tick failed: " +
                (error && error.message));
            this._schedule(this.timing.batchMaxMs);
        } finally {
            this.busy = false;
        }
    }

    _enqueueBatch(now, { initial = false } = {}) {
        const excluded = [];
        for (const [accountId, sentAt] of this.lastSentAt.entries()) {
            if (now - sentAt < this.timing.accountCooldownMs) {
                excluded.push(accountId);
            }
        }
        const batch = chooseHouseChatBatch(this.accounts, {
            random: this.random,
            excludeIds: excluded,
            burstGapMinMs: this.timing.burstGapMinMs,
            burstGapMaxMs: this.timing.burstGapMaxMs
        });
        if (!batch) return;

        const baseReadyAt = now + (initial
            ? 0
            : randomInt(
                this.timing.batchMinMs,
                this.timing.batchMaxMs,
                this.random));
        for (const message of batch.messages) {
            this.queue.push({
                ...message,
                readyAt: baseReadyAt + message.offsetMs
            });
        }
        this.queue.sort((a, b) => a.readyAt - b.readyAt);
    }

    async _send(item, now) {
        this.sentAt.push(now);
        this.lastSentAt.set(String(item.accountId), now);
        try {
            const result = await this.postMessage({
                userId: item.accountId,
                username: item.username,
                text: item.text
            });
            if (!result || result.ok !== true) {
                this.logger.warn?.(
                    "[house-chat] message refused: " +
                    (result && result.error || "UNKNOWN"));
            }
            return result;
        } catch (error) {
            this.logger.error?.(
                "[house-chat] post failed: " +
                (error && error.message));
            return { ok: false, error: "DIRECTOR_EXCEPTION" };
        }
    }

    _pruneSent(now) {
        const minuteAgo = now - 60_000;
        this.sentAt = this.sentAt.filter((at) => at > minuteAgo);
    }

    _schedule(delayMs) {
        if (this.stopped) return;
        if (this.timer) {
            clearTimeout(this.timer);
            this.timer = null;
        }
        const delay = Math.max(0, Number(delayMs) || 0);
        this.timer = setTimeout(() => {
            this.timer = null;
            void this.tick();
        }, delay);
        if (typeof this.timer.unref === "function") {
            this.timer.unref();
        }
    }
}

function optNumber(value, fallback) {
    const n = Number(value);
    return Number.isFinite(n) && n >= 0 ? n : fallback;
}

export function createHouseChatDirector(options = {}) {
    return new HouseChatDirector(options);
}

export default HouseChatDirector;
