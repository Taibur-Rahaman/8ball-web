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
// with the methods PostgresChatStore implements below:
// getAccount, getAccountByUsername, getMessage, insertMessage,
// listRecent, pruneOlderThan, countSince, getMute, setMute,
// insertReport, hideMessage, listReportedMessages, isBlocked,
// blockUser, unblockUser,
// listBlocks, getBlockedAuthorIds. Tests use an in-memory store
// with the same shape, so the rate-limit, mute, report and
// block logic is tested without a database.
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
// ---- REPORT / BLOCK / ADMIN MUTE (2026-12-13, plan P5) ----
// The last moderation piece (professional-features plan §5 P5).
//   REPORT: one per reporter per message; a message is
//   auto-hidden after CHAT_REPORT_AUTO_HIDE distinct reporters
//   (N = 3, PM default 2026-12-13 - the plan fixes no N; 3 is
//   the smallest count that is not one angry player and not a
//   committee). Reporting your own message is refused, and
//   system / challenge cards cannot be reported at all: a
//   system line is server speech, and a challenge card is a
//   server-verified announcement about a public board - there
//   is no player speech in either to report.
//   WINNING: kind 'winning' (065) is the winner's card -
//   server speech like system/challenge, not reportable, not
//   block-filtered, and 1 per match by a unique partial index
//   on match_id (see postWinningCardMessage).
//   BLOCK: a player blocks another by username (usernames are
//   unique case-insensitively, users_username_lower_key, so no
//   id ever has to cross the wire). A blocked author's
//   messages are hidden from the blocker ONLY, filtered
//   server-side per viewer: listRecent takes the viewer, and
//   the socket announce filters per socket (chatNotifier).
//   The public shape never carries a user id, so the client
//   cannot filter - and must not be able to: a client-side
//   filter would need the author id, which is exactly the leak
//   the shape exists to prevent. The block list returns
//   usernames only.
//   ADMIN MUTE: reuses chat_mutes (051). postMessage already
//   checks getMute, so an admin mute is enforced on BOTH the
//   REST and the socket post path with no second code path.
//   The count climbs by one per admin mute, like a violation.
//   Challenge cards are NOT hidden by a block: they are server
//   speech about a public board (the blocked player can see
//   the challenge on the board anyway), and their row carries
//   user_id null, so there is no author to filter on. Only
//   kind 'message' rows are ever blocked or hidden.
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
// The public shape is {id, username, publicUid, body, kind,
// createdAt, featuredBadge}. No internal user id ever leaves
// the server in a chat payload: other players see a name and
// the public 8-digit capital-hex UID (Step455D, same UID the
// profile/friends/clubs/ranks already show, for add-by-UID),
// never the account UUID. The
// featuredBadge (plan §3, Wave 4) is the author's slot-1 badge
// id or null - cosmetic, chipped beside the name; system and
// challenge cards carry null (they are server speech).
//
// ---- HISTORY ----
// Join returns the last 50 messages, newest at the bottom.
// Only the last 24 hours are kept; older rows are deleted
// whenever the service lists or posts.

import { UNITS_PER_USDT, formatUsdt } from "../../src/shared/money.js";
import { maskUsername } from "../../shared/identity/maskUsername.js";
import { displayUid } from "../../shared/identity/publicUid.js";
import { houseBotDisplayName } from "../bots/houseBots.js";

export const CHAT_CHANNEL_GLOBAL = "global";
export const CHAT_MAX_BODY = 200;
export const CHAT_HISTORY_LIMIT = 50;
// Step 173 (2026-12-18): when a viewer's block filter eats
// into the newest page, listRecent over-fetches older rows
// (doubling each round) up to this multiple of the page
// limit, so the viewer still gets a full page of VISIBLE
// messages. The cap bounds the scan: a viewer who blocked
// the authors of more than (cap - limit) of the newest rows
// can still see a short page - never an unbounded read.
export const CHAT_HISTORY_OVERFETCH_MULTIPLIER = 10;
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
export const CHAT_REPORT_AUTO_HIDE = 3;
export const CHAT_REPORT_REASON_MAX = 200;
export const CHAT_ADMIN_MUTE_MIN_MINUTES = 1;
export const CHAT_ADMIN_MUTE_MAX_MINUTES = 24 * 60;
// Step 201 (2026-12-20): platform-admin read-only review
// queue for reported messages (Global + club). One bounded
// page, clamped the way the neighbouring list reads clamp
// (ClubService.listOpenChallenges, admin page()): a caller
// may ask for fewer, never for more; a missing/garbled
// limit reads as the default, never as unbounded.
export const CHAT_REPORT_REVIEW_DEFAULT_LIMIT = 50;
export const CHAT_REPORT_REVIEW_MAX_LIMIT = 100;
// Step 207 (2026-12-20): pagination + scope filter over the
// merged queue. Offset is bounded so one admin page can
// never demand an unbounded merged fetch; scope is a closed
// vocabulary. Garbled values read as the defaults (offset 0,
// scope "all"), the same convention the limit already uses
// - never a 400 for a read-only staff list, never unbounded.
export const CHAT_REPORT_REVIEW_MAX_OFFSET = 10_000;
export const CHAT_REPORT_REVIEW_SCOPES =
    Object.freeze(["all", "global", "club"]);
// Largest per-source fetch the merged paging probe may ask
// for: the deepest page (max offset + max limit) plus the
// one extra row that proves hasMore.
export const CHAT_REPORT_REVIEW_MAX_FETCH =
    CHAT_REPORT_REVIEW_MAX_OFFSET +
    CHAT_REPORT_REVIEW_MAX_LIMIT + 1;

/** Clamp a caller-supplied review-queue limit. Pure. */
export function normalizeReportReviewLimit(limit) {
    return Math.min(CHAT_REPORT_REVIEW_MAX_LIMIT,
        Math.max(1, Number.parseInt(limit, 10) ||
            CHAT_REPORT_REVIEW_DEFAULT_LIMIT));
}

/** Clamp a caller-supplied review-queue offset. Pure. */
export function normalizeReportReviewOffset(offset) {
    const parsed = Number.parseInt(offset, 10);
    if (!Number.isFinite(parsed) || parsed < 0) {
        return 0;
    }
    return Math.min(CHAT_REPORT_REVIEW_MAX_OFFSET, parsed);
}

/** Normalise a review-queue scope; garbled reads "all". */
export function normalizeReportReviewScope(scope) {
    const value = typeof scope === "string"
        ? scope.trim().toLowerCase() : "";
    return CHAT_REPORT_REVIEW_SCOPES.includes(value)
        ? value : "all";
}

// Step 209 (2026-12-20): per-club filter for the review
// queue. Club ids are UUIDs everywhere they are minted
// (clubs.id UUID, migration 071; randomUUID in the
// in-memory ClubService), so a valid filter is exactly
// that shape - bounded length, no free-form scan key.
// Precedence (route): a valid clubId implies scope=club
// for that club only, whatever scope says; Global rows
// are excluded. Garbled clubId (present but not a UUID:
// wrong shape, oversized, repeated/array/object query
// value) is NOT ignored the way a garbled scope is -
// ignoring it would silently widen a staff filter to the
// whole queue. It reads as an empty club queue instead:
// never a 400/500 for this read-only list, never a
// broader result than the admin asked for, and no fetch
// runs at all. Absent/empty clubId is no filter, exactly
// the Step 207 behaviour.
export const CHAT_REPORT_REVIEW_CLUB_ID_MAX = 36;
const REPORT_REVIEW_CLUB_ID_SHAPE =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Normalise a review-queue clubId filter. Pure.
 * Returns { clubId, invalid }: clubId is the lower-cased
 * UUID (ids are minted lower-case; an admin pasting an
 * upper-case copy still matches) or null for no filter;
 * invalid is true only when a non-empty value was given
 * that is not a UUID.
 */
export function normalizeReportReviewClubId(clubId) {
    if (clubId === undefined || clubId === null) {
        return { clubId: null, invalid: false };
    }
    if (typeof clubId !== "string") {
        return { clubId: null, invalid: true };
    }
    const value = clubId.trim();
    if (value === "") {
        return { clubId: null, invalid: false };
    }
    if (value.length > CHAT_REPORT_REVIEW_CLUB_ID_MAX ||
            !REPORT_REVIEW_CLUB_ID_SHAPE.test(value)) {
        return { clubId: null, invalid: true };
    }
    return { clubId: value.toLowerCase(), invalid: false };
}

/**
 * Bound an internal per-source fetch for the merged paging
 * probe (Step 207). Only the route passes fetchLimit, sized
 * offset+limit+1 so the merged slice and hasMore are exact;
 * it is still hard-bounded, never caller-unbounded. Pure.
 */
export function normalizeReportReviewFetchLimit(fetchLimit) {
    return Math.min(CHAT_REPORT_REVIEW_MAX_FETCH,
        Math.max(1, Number.parseInt(fetchLimit, 10) ||
            CHAT_REPORT_REVIEW_DEFAULT_LIMIT));
}

/**
 * The hand-built allowlist shape one reported message
 * crosses the wire in (Step 201). Scope, club id (club
 * rows only), message id, author username, body, kind,
 * timestamps, distinct-reporter count, non-null reasons,
 * hidden flag. Deliberately absent: author user id,
 * reporter ids/usernames, email, balance, hidden skill
 * point - the store queries never select them and this
 * shape never copies them, even if a row carried them.
 */
export function reportedMessageShape(row, { scope, clubId } = {}) {
    const iso = (v) => v instanceof Date ? v.toISOString()
        : (v || null);
    const shape = {
        scope,
        id: row.id,
        username: row.username || null,
        body: row.body,
        kind: row.kind || "message",
        createdAt: iso(row.created_at),
        reportCount: Number(
            row.report_count ?? row.reportCount ?? 0),
        reasons: Array.isArray(row.reasons)
            ? row.reasons.filter(
                (r) => typeof r === "string" && r !== "")
            : [],
        hidden: Boolean(row.hidden_at),
        hiddenAt: iso(row.hidden_at)
    };
    if (scope === "club") {
        shape.clubId = clubId;
    }
    return shape;
}

/**
 * Review-queue ordering (Step 201): most distinct
 * reporters first (the likeliest auto-hidden / worst
 * first), then most recent message, then id descending
 * so equal rows order deterministically across the
 * Global/club merge. Pure comparator over shaped rows.
 */
export function compareReportedMessages(a, b) {
    if (b.reportCount !== a.reportCount) {
        return b.reportCount - a.reportCount;
    }
    const at = new Date(a.createdAt || 0).getTime();
    const bt = new Date(b.createdAt || 0).getTime();
    if (bt !== at) return bt - at;
    return String(b.id).localeCompare(String(a.id));
}
// Wave24-A CoC-style World gate (Sir, 17 Dec): below this
// level World chat is read-only. Reading/history is never
// gated; only posting kind 'message' is. Challenge/winning
// cards are server speech and stay ungated (see header).
export const CHAT_WORLD_MIN_LEVEL = 3;

/** Pure gate decision. A known level below the minimum is
 *  refused; a missing level (legacy in-memory test stores
 *  that predate the column read) is not invented here - the
 *  Postgres store always selects users.level, so production
 *  accounts always carry a number (default 1). */
export function worldChatCanPost(account) {
    if (!account || account.level === undefined) return true;
    const level = Number(account.level);
    return Number.isFinite(level) && level >= CHAT_WORLD_MIN_LEVEL;
}

// Automated House Chat accounts are real @8ball.bot users (same
// server-side marker as the paid House Computer seats). Their public
// identity is "H<public UID> · HOUSE", not the human-style database
// username. The HOUSE marker is part of the name itself so an
// older/cached client that ignores the flag still cannot render the
// row as an ordinary human player. The database username is never
// renamed.
export function isHouseChatAuthor(row) {
    return row?.house_bot === true || row?.houseBot === true;
}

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

/** The public shape: a name, not an account. match_id (065)
 * is deliberately absent - it is the dedupe key, not
 * something every chat viewer needs. */
function publicMessage(row) {
    const houseBot = isHouseChatAuthor(row);
    const message = {
        id: row.id,
        username: houseBot
            ? houseBotDisplayName({
                houseNumber: row.house_number,
                publicUid: row.public_uid || row.publicUid
            })
            : (row.username || null),
        // Step455D: author public UID. Stored value wins;
        // otherwise derive the seed form from the internal
        // id server-side (the UUID itself never leaves).
        // System/challenge rows (user_id null) carry null.
        // House Chat accounts are automated: no public UID or
        // profile route is exposed for them.
        publicUid: houseBot
            ? null
            : (row.user_id || row.userId
                ? displayUid(row.public_uid, row.publicUid,
                    row.user_id, row.userId)
                : displayUid(row.public_uid, row.publicUid)),
        body: row.body,
        kind: row.kind || "message",
        createdAt: row.created_at instanceof Date
            ? row.created_at.toISOString()
            : row.created_at,
        // Wave 4: slot-1 featured badge id, or null. Rows from
        // a store that does not join it (tests, pre-061) read
        // as null - no chip, never a guess.
        featuredBadge: !houseBot &&
            typeof row.featured_badge === "string"
            ? row.featured_badge
            : !houseBot && typeof row.featuredBadge === "string"
                ? row.featuredBadge
                : null,
        // Step464: author's real avatar + rating (client
        // already painted message.avatar/rating, but the
        // payload never carried them - every chat row fell
        // back to a bare initial). Id shape only, never a URL.
        // Automated House Chat rows carry neither: the AI label
        // is the identity, not a fake player profile.
        avatar: !houseBot &&
            typeof row.avatar === "string" &&
                /^[a-z0-9-]{1,32}$/.test(row.avatar)
            ? row.avatar : null,
        rating: !houseBot && Number.isFinite(row.rating)
            ? row.rating : null
    };
    if (houseBot) {
        message.houseBot = true;
        message.botLabel = "HOUSE";
    }
    return message;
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

/**
 * One line of Global Chat for a winning card (§6, 2026-12-15).
 * Pure. The opponent arrives ALREADY masked by the caller
 * (postWinningCardMessage masks server-side - decision 12, the
 * loser is never named on someone else's card) and the amount
 * is the server's own MATCH_WIN figure or null when the winner
 * hid it. No balance, no wallet data, no link: the template
 * passes validateBody() on its own unless a display name trips
 * a content rule (handled by the caller's fallback). Since
 * migration 065 the row kind is 'winning' and the body carries
 * no prefix - the kind is how the client styles the card.
 * WINNING_CARD_CHAT_PREFIX survives only so the legacy
 * system-kind cards Wave 2 posted (recognised by that prefix,
 * gone within the 24h retention) stay named in one place.
 */
export const WINNING_CARD_CHAT_PREFIX = "WINNER: ";

export function formatWinningCardChatLine({
    winnerName, opponentMasked, amountUnits
} = {}) {
    const name = String(winnerName || "A player").slice(0, 32);
    const opp = opponentMasked || "Opponent";
    const won = Number.isFinite(amountUnits) && amountUnits > 0
        ? ` and won ${formatUsdt(amountUnits, { group: true })}`
        : "";
    return `${name} beat ${opp}${won} — ` +
        "share your own winning card after a match.";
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

        // Winning cards posted this process: a fast-path
        // matchId set in front of the durable limit - the
        // unique partial index on (match_id) WHERE kind =
        // 'winning' (065), which is what survives a restart
        // and binds every instance. The set only spares the
        // common repeat a database round trip; the insert's
        // ON CONFLICT is the authority.
        this._winningCardMatches = new Set();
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
     * even if nobody posts for a day. Hidden messages (reported
     * past the auto-hide threshold) never appear, for anyone.
     * When a viewerId is given, messages from authors that
     * viewer blocked are filtered out too - server-side, per
     * viewer, because the public shape carries no user id and
     * the client cannot filter what it cannot identify.
     * Step 173 (2026-12-18): the store applies its limit
     * BEFORE this filter, so fetching exactly `limit` rows
     * left a viewer who blocked frequent posters with a short
     * page even when older visible messages existed. When the
     * viewer has blocks, over-fetch older rows (doubling,
     * capped at CHAT_HISTORY_OVERFETCH_MULTIPLIER x limit)
     * until the page holds `limit` VISIBLE rows or the store
     * runs out. Rows arrive oldest-first, so filtering and
     * taking the last `limit` preserves order; server-speech
     * rows (user_id null: system / challenge / winning cards)
     * are never block-filtered, as before. This is the one
     * listRecent both Global Chat (Postgres store) and club
     * chat (per-club in-memory store, same ChatService) read
     * through, so both paths get the full page.
     */
    async listRecent({ viewerId, limit = CHAT_HISTORY_LIMIT } = {}) {
        await this.store.pruneOlderThan(
            new Date(Date.now() - CHAT_RETENTION_HOURS * 60 * 60 * 1000)
        );
        const pageLimit = Number.isFinite(limit)
            ? Math.max(0, Math.floor(limit))
            : CHAT_HISTORY_LIMIT;
        let visible;
        if (!viewerId || pageLimit === 0) {
            visible = pageLimit === 0
                ? []
                : await this.store.listRecent(pageLimit);
        } else {
            const blocked = new Set(
                await this.store.getBlockedAuthorIds(viewerId));
            if (blocked.size === 0) {
                visible = await this.store.listRecent(pageLimit);
            } else {
                const fetchCap = pageLimit *
                    CHAT_HISTORY_OVERFETCH_MULTIPLIER;
                let fetchLimit = pageLimit;
                for (;;) {
                    const rows =
                        await this.store.listRecent(fetchLimit);
                    visible = rows.filter((row) =>
                        !row.user_id || !blocked.has(row.user_id));
                    if (visible.length >= pageLimit) {
                        visible = visible.slice(-pageLimit);
                        break;
                    }
                    // Stop when the store returned less than
                    // asked (history exhausted), more than
                    // asked (a store that ignores the limit
                    // already returned everything it holds),
                    // or the bounded cap is reached.
                    if (rows.length !== fetchLimit ||
                        fetchLimit >= fetchCap) {
                        break;
                    }
                    fetchLimit = Math.min(fetchCap, fetchLimit * 2);
                }
            }
        }
        // Retired named system rows (a named server voice
        // that no longer exists) never reach history; plain
        // system lines and legacy WINNER: cards still do.
        visible = visible.filter((row) =>
            !((row.kind || "message") === "system" &&
                row.username &&
                !(typeof row.body === "string" &&
                    row.body.startsWith(
                        WINNING_CARD_CHAT_PREFIX))));
        let canPost = true;
        let level = null;
        if (viewerId && typeof this.store.getAccount === "function") {
            const account = await this.store.getAccount(viewerId)
                .catch(() => null);
            if (account) {
                canPost = worldChatCanPost(account);
                level = Number.isFinite(Number(account.level))
                    ? Number(account.level) : null;
            }
        }
        return {
            messages: visible.map(publicMessage),
            slowMode: this.slowMode,
            canPost,
            minLevel: CHAT_WORLD_MIN_LEVEL,
            level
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
     *   'challenge'; 'system' and 'winning' are never accepted
     *   from a player (server speech only)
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

        // Wave24-A level gate: read-only below Level 3.
        if (kind === "message" && !worldChatCanPost(account)) {
            return { ok: false, error: "LEVEL_GATE",
                minLevel: CHAT_WORLD_MIN_LEVEL };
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

        // ---- 2026-12-13: the new-account hourly check lives
        // HERE, before the rate check, on purpose. It used to
        // sit below the rate check, and its `await countSince`
        // fell between the rate decision and the `times.push`
        // below — so N concurrent posts from one new account
        // all read the same empty `times`, all passed, and all
        // were stored (LoadTest L30: 2 of 12 concurrent posts
        // got through). Now the rate decision, the duplicate
        // check and the push are one synchronous stretch with
        // no await in between, so concurrent calls serialize
        // on the event loop and at most one passes per window.
        // Precedence change, both 429: a new account over its
        // hourly cap now gets NEW_ACCOUNT_LIMIT even when it
        // would also be rate-limited. The extra cost is one
        // SELECT COUNT per post attempt for new accounts only.
        if (isNewAccount(account, nowMs)) {
            const hourAgo = new Date(nowMs - 60 * 60 * 1000);
            const sentLastHour =
                await this.store.countSince(userId, hourAgo);
            if (sentLastHour >= CHAT_NEW_ACCOUNT_MAX_PER_HOUR) {
                return { ok: false, error: "NEW_ACCOUNT_LIMIT" };
            }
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
        // Wave 4: the live broadcast chips the author's
        // featured badge without a second lookup - the account
        // read already joined it (null pre-061 / no shelf).
        if (row && row.featured_badge === undefined) {
            row.featured_badge = account.featured_badge ?? null;
        }
        if (row && row.avatar === undefined) {
            row.avatar = account.avatar ?? null;
            row.rating = account.rating ?? null;
        }
        await this.store.pruneOlderThan(
            new Date(nowMs - CHAT_RETENTION_HOURS * 60 * 60 * 1000)
        );

        // authorUserId is INTERNAL: the announce layer needs
        // it to skip viewers who blocked this author, and it
        // must never be part of the public message shape.
        return {
            ok: true,
            message: publicMessage(row),
            authorUserId: userId
        };
    }

    /**
     * Server-only speech from a disclosed House Chat account.
     *
     * The HTTP/socket player paths NEVER call this: the World Chat
     * director calls it with an account it selected from the
     * @8ball.bot pool. The account marker is re-checked here so a
     * buggy or future caller cannot use this path to post as an
     * ordinary player. Content still passes the same validator,
     * and the stored row keeps the real user id/username for audit;
     * only the PUBLIC shape is labelled and stripped of profile
     * fields.
     */
    async postHouseBotMessage({ userId, text, nowMs = Date.now() } = {}) {
        const refusal = this.validateBody(text);
        if (refusal) {
            return { ok: false, error: refusal };
        }
        if (!userId) {
            return { ok: false, error: "PLAYER_NOT_FOUND" };
        }

        const account = await this.store.getAccount(userId);
        if (!account) {
            return { ok: false, error: "PLAYER_NOT_FOUND" };
        }
        if (!isHouseChatAuthor(account)) {
            return { ok: false, error: "NOT_HOUSE_BOT" };
        }

        if (typeof this.store.getMute === "function") {
            const mute = await this.store.getMute(userId);
            if (mute && new Date(mute.muted_until).getTime() > nowMs) {
                return {
                    ok: false,
                    error: "MUTED",
                    retryAfterMs:
                        new Date(mute.muted_until).getTime() - nowMs
                };
            }
        }

        const body = text.trim();
        const row = await this.store.insertMessage({
            userId,
            username: account.username,
            body,
            kind: "message"
        });
        if (!row) {
            return { ok: false, error: "POST_FAILED" };
        }

        // Force the disclosed public identity even if a store join
        // omitted the marker or returned profile fields. The public
        // UID is used in the "H<UID> · HOUSE" name; the internal UUID
        // is still never placed in the public payload.
        row.house_bot = true;
        row.public_uid = account.public_uid || null;
        row.featured_badge = null;
        row.avatar = null;
        row.rating = null;

        if (typeof this.store.pruneOlderThan === "function") {
            await this.store.pruneOlderThan(
                new Date(nowMs - CHAT_RETENTION_HOURS * 60 * 60 * 1000)
            );
        }

        return {
            ok: true,
            message: publicMessage(row),
            authorUserId: userId
        };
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
        // Wave 6: a private (targeted) challenge never gets a
        // Global Chat card - the card would announce a seat
        // only the invitee may take, and leak that it exists.
        // The route already withholds it; this is the second
        // lock, so no caller can post one by mistake.
        if (challenge.isPrivate || challenge.invitedUserId) {
            return { ok: false, error: "PRIVATE_CHALLENGE" };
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

    /**
     * A winning card in Global Chat (§6, 2026-12-15).
     * Winner-only, 1 per match. The client sends ONLY a match
     * id and its hide-amount choice: the server re-derives the
     * winner, the opponent (masked HERE, never by the client)
     * and the amount (the MATCH_WIN ledger figure, never a
     * balance) from its own rows, so a forged request can at
     * worst re-announce a win that really happened. Like a
     * challenge card it is server speech: not rate-limited by
     * the message rules, not muted, not new-account-gated -
     * its own limit is one per match, durable since 065: the
     * row is kind 'winning' carrying match_id, and the unique
     * partial index refuses a second card for the match
     * across restarts and instances (the in-process set is
     * only a fast path). A match the server has no FINISHED
     * row for (practice, unsettled) is refused.
     *
     * @param {object} args
     * @param {string} args.userId - from the verified token only
     * @param {string} args.matchId
     * @param {boolean} [args.hideAmount]
     * @returns {Promise<{ok:true,message}|{ok:false,error}>}
     */
    async postWinningCardMessage({ userId, matchId, hideAmount }) {
        if (typeof matchId !== "string" || matchId.trim() === "") {
            return { ok: false, error: "INVALID_MATCH" };
        }
        if (this._winningCardMatches.has(matchId)) {
            return { ok: false, error: "ALREADY_POSTED" };
        }
        const match = typeof this.store.getWinningCardMatch === "function"
            ? await this.store.getWinningCardMatch(matchId)
            : null;
        if (!match || match.status !== "FINISHED" || !match.winner_id) {
            return { ok: false, error: "MATCH_NOT_FOUND" };
        }
        if (match.winner_id !== userId) {
            return { ok: false, error: "NOT_WINNER" };
        }
        // Claim the one-per-match slot synchronously after the
        // checks above and before the insert await, so two
        // concurrent posts for one match cannot both land.
        if (this._winningCardMatches.has(matchId)) {
            return { ok: false, error: "ALREADY_POSTED" };
        }
        this._winningCardMatches.add(matchId);

        const account = await this.store.getAccount(userId);
        let winnerName = account?.username || "A player";
        const opponentMasked =
            maskUsername(match.opponent_username || "") || "Opponent";
        const amountUnits = hideAmount === true
            ? null
            : (Number.isFinite(Number(match.amount_units))
                ? Number(match.amount_units) : null);
        let body = formatWinningCardChatLine({
            winnerName, opponentMasked, amountUnits
        });
        if (this.validateBody(body)) {
            winnerName = "A player";
            body = formatWinningCardChatLine({
                winnerName, opponentMasked, amountUnits
            });
        }
        if (this.validateBody(body)) {
            this._winningCardMatches.delete(matchId);
            return { ok: false, error: "INVALID_MESSAGE" };
        }
        try {
            const row = await this.store.insertMessage({
                userId: null,
                username: winnerName,
                body,
                kind: "winning",
                matchId
            });
            // No row back means the unique partial index
            // (065) already holds a card for this match -
            // posted before a restart, or by another instance
            // racing this one. That is the durable form of
            // the same refusal the set gives above; the slot
            // stays claimed either way.
            if (!row) {
                return { ok: false, error: "ALREADY_POSTED" };
            }
            return { ok: true, message: publicMessage(row) };
        } catch (error) {
            this._winningCardMatches.delete(matchId);
            throw error;
        }
    }

    /**
     * Report one chat message (2026-12-13, plan P5).
     *
     * One report per reporter per message: a repeat is refused
     * with ALREADY_REPORTED, not counted twice. Your own
     * message cannot be reported (CANNOT_REPORT_OWN - a player
     * must not be able to hide their own message by reporting
     * it, nor pad a count), and system / challenge / winning
     * cards cannot be reported (CANNOT_REPORT - none is
     * player speech).
     * A report on an already-hidden message is still recorded
     * (the reporter spoke; the count is the count) but changes
     * nothing: hidden stays true, newlyHidden stays false.
     *
     * @returns {Promise<{ok:true,reportCount,hidden,newlyHidden}|
     *   {ok:false,error}>}
     */
    async reportMessage({ reporterId, messageId, reason, nowMs = Date.now() }) {
        if (typeof reason !== "undefined" && reason !== null &&
            (typeof reason !== "string" ||
                reason.length > CHAT_REPORT_REASON_MAX)) {
            return { ok: false, error: "INVALID_REASON" };
        }
        const row = await this.store.getMessage(messageId);
        if (!row) {
            return { ok: false, error: "MESSAGE_NOT_FOUND" };
        }
        if (row.kind !== "message") {
            return { ok: false, error: "CANNOT_REPORT" };
        }
        if (row.user_id === reporterId) {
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
        // The store counts distinct reporters and hides the row
        // at the threshold; newlyHidden is true only on the
        // report that crossed it, so the route announces the
        // hide exactly once.
        const newlyHidden = result.reportCount >=
            CHAT_REPORT_AUTO_HIDE && !row.hidden_at;
        if (newlyHidden) {
            await this.store.hideMessage(messageId);
        }
        return {
            ok: true,
            reportCount: result.reportCount,
            hidden: result.reportCount >= CHAT_REPORT_AUTO_HIDE,
            newlyHidden
        };
    }

    /**
     * Block another player by username (2026-12-13, plan P5).
     * The lookup is case-insensitive (usernames are unique
     * that way); the caller never sends an id and the response
     * never returns one. Blocking yourself is refused; blocking
     * a player already blocked is a no-op success.
     */
    async blockUser({ blockerId, username }) {
        const target = await this.store.getAccountByUsername(username);
        if (!target) {
            return { ok: false, error: "PLAYER_NOT_FOUND" };
        }
        if (target.id === blockerId) {
            return { ok: false, error: "CANNOT_BLOCK_SELF" };
        }
        const created = await this.store.blockUser(blockerId, target.id);
        return {
            ok: true,
            blocked: true,
            alreadyBlocked: !created,
            username: target.username
        };
    }

    /** Unblock by username. Unblocking a player who is not
     *  blocked is a no-op success, like blocking twice. */
    async unblockUser({ blockerId, username }) {
        const target = await this.store.getAccountByUsername(username);
        if (!target) {
            return { ok: false, error: "PLAYER_NOT_FOUND" };
        }
        if (target.id === blockerId) {
            return { ok: false, error: "CANNOT_BLOCK_SELF" };
        }
        await this.store.unblockUser(blockerId, target.id);
        return {
            ok: true,
            blocked: false,
            username: target.username
        };
    }

    /** The blocker's list: usernames only, newest first. No
     *  user id ever leaves the server in a block payload. */
    async listBlocks(blockerId) {
        const rows = await this.store.listBlocks(blockerId);
        return {
            blocks: rows.map((row) => ({
                username: row.username,
                blockedAt: row.created_at instanceof Date
                    ? row.created_at.toISOString()
                    : row.created_at
            }))
        };
    }

    /** Has viewerId blocked authorId? The socket announce
     *  asks this per viewer, per message. */
    async isBlocked(viewerId, authorId) {
        if (!viewerId || !authorId || viewerId === authorId) {
            return false;
        }
        return this.store.isBlocked(viewerId, authorId);
    }

    /** Step413: every viewer who blocked authorId, ONE query.
     *  The chat announce fan-out used to ask isBlocked per
     *  socket sequentially (500 in room = 500 serial queries
     *  per message); this returns the blocker id set instead. */
    async listBlockersOf(authorId) {
        if (!authorId || typeof this.store.listBlockersOf !== "function") {
            return new Set();
        }
        return this.store.listBlockersOf(authorId);
    }

    /**
     * Platform-admin read-only review queue, Global half
     * (Step 201). PLATFORM_ADMIN only - the route guards
     * it; this method trusts its caller, like adminMute.
     * Returns only messages with at least one report, in
     * compareReportedMessages order, bounded by the
     * clamped limit (or, Step 207, by the route's bounded
     * fetchLimit paging probe). Read-only: no
     * unhide/delete/dismiss
     * action exists here. A store without the review read
     * (a bare test double) answers empty rather than
     * inventing rows - fail-closed, never a fake queue.
     */
    async listReportedMessages({ limit, fetchLimit } = {}) {
        const bounded = fetchLimit === undefined
            ? normalizeReportReviewLimit(limit)
            : normalizeReportReviewFetchLimit(fetchLimit);
        if (typeof this.store.listReportedMessages !==
                "function") {
            return { reports: [], limit: bounded };
        }
        const rows =
            await this.store.listReportedMessages(bounded);
        const reports = rows
            .map((row) => reportedMessageShape(
                row, { scope: "global" }))
            .sort(compareReportedMessages)
            .slice(0, bounded);
        return { reports, limit: bounded };
    }

    /**
     * Admin mute (2026-12-13, plan P5). PLATFORM_ADMIN only -
     * the route guards it; this method trusts its caller.
     * Writes the same chat_mutes row a rate-limit violation
     * writes, so postMessage enforces it on the REST and the
     * socket path alike with no second code path. The count
     * climbs by one, like a violation: a repeat offender's next
     * mute is longer too. Minutes are 1..1440 (a day); an admin
     * who needs longer re-mutes.
     */
    async adminMute({ userId, minutes, nowMs = Date.now() }) {
        const account = await this.store.getAccount(userId);
        if (!account) {
            return { ok: false, error: "PLAYER_NOT_FOUND" };
        }
        if (!Number.isInteger(minutes) ||
            minutes < CHAT_ADMIN_MUTE_MIN_MINUTES ||
            minutes > CHAT_ADMIN_MUTE_MAX_MINUTES) {
            return { ok: false, error: "INVALID_MUTE" };
        }
        const existing = await this.store.getMute(userId);
        const count = Number(existing?.mute_count || 0) + 1;
        const until = new Date(nowMs + minutes * 60_000);
        await this.store.setMute(userId, until, count);
        return {
            ok: true,
            mutedUntil: until.toISOString(),
            muteCount: count
        };
    }

    /**
     * Admin unmute. Expires the row in place (muted_until =
     * now) and keeps the count, so the history is not erased.
     * Unmuting a player who is not muted is a no-op success.
     */
    async adminUnmute({ userId, nowMs = Date.now() }) {
        const account = await this.store.getAccount(userId);
        if (!account) {
            return { ok: false, error: "PLAYER_NOT_FOUND" };
        }
        const existing = await this.store.getMute(userId);
        if (!existing) {
            return { ok: true, muted: false, muteCount: 0 };
        }
        await this.store.setMute(
            userId, new Date(nowMs), Number(existing.mute_count || 0));
        return {
            ok: true,
            muted: false,
            muteCount: Number(existing.mute_count || 0)
        };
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

/** The same content rules as postMessage, for player speech
 *  outside Global Chat (friend DMs, migration 078): one rule
 *  set, checked the same way, never a second copy to drift.
 *  validateBody reads no instance state, so this is exact. */
export function validateChatBody(text) {
    return ChatService.prototype.validateBody.call(null, text);
}

// ============================================================
// POSTGRES STORE
// ============================================================
//
// The only SQL in the feature. Every query is parameterised;
// no chat text is ever interpolated into a statement. The
// account read is the same users row the profile already
// shows (username, created_at, matches_played) - no email, no
// balance, nothing from the wallet.

/** user_badges (migration 061) not there yet. */
function isMissingBadgesTable(error) {
    return Boolean(error) &&
        (error.code === "42P01" ||
            /user_badges/.test(String(error.message || "")));
}

export class PostgresChatStore {

    constructor(db) {
        this.db = db;
    }

    async getAccount(userId) {
        try {
            const { rows } = await this.db.query(
                `SELECT u.username, u.public_uid, u.created_at, u.matches_played, u.level,
                        u.avatar, u.rating, fb.featured_badge,
                        (lower(u.email) LIKE '%@8ball.bot') AS house_bot,
                        substring(lower(u.email)
                            FROM 'housebot([0-9]+)@8ball\\.bot')::int
                            AS house_number
                   FROM users u
                   LEFT JOIN LATERAL (
                       SELECT badge_id AS featured_badge
                         FROM user_badges
                        WHERE user_id = u.id
                          AND featured_position = 1
                        LIMIT 1
                   ) fb ON TRUE
                  WHERE u.id = $1`,
                [userId]
            );
            return rows[0] || null;
        } catch (error) {
            // Pre-061 database: chat must not die for a chip.
            if (!isMissingBadgesTable(error)) {
                throw error;
            }
            const { rows } = await this.db.query(
                `SELECT username, public_uid, created_at, matches_played, level,
                        avatar, rating,
                        (lower(email) LIKE '%@8ball.bot') AS house_bot,
                        substring(lower(email)
                            FROM 'housebot([0-9]+)@8ball\\.bot')::int
                            AS house_number
                   FROM users WHERE id = $1`,
                [userId]
            );
            return rows[0]
                ? { ...rows[0], featured_badge: null }
                : null;
        }
    }

    /**
     * One row. For kind 'winning' the matchId rides along and
     * the insert is ON CONFLICT against the 065 unique
     * partial index: a second card for the match inserts
     * nothing and returns null, which the service turns into
     * ALREADY_POSTED. Every other kind has match_id NULL, so
     * the conflict target can never fire for it - and the
     * 065 equivalence CHECK refuses a match_id on any other
     * kind, so no player row can squat a card slot.
     */
    async insertMessage({ userId, username, body, kind, matchId }) {
        const { rows } = await this.db.query(
            `INSERT INTO chat_messages
                    (channel, user_id, username, body, kind, match_id)
             VALUES ('global', $1, $2, $3, $4, $5)
             ON CONFLICT (match_id)
                 WHERE kind = 'winning' AND match_id IS NOT NULL
                 DO NOTHING
             RETURNING id, user_id, username, body, kind,
                       match_id, created_at`,
            [userId, username, body, kind, matchId || null]
        );
        return rows[0] || null;
    }

    async listRecent(limit) {
        // Wave 4 merge: featured-badge chip (slot 1 by author)
        // AND match_id (065; server-internal, stripped by
        // publicMessage) ride the same history read.
        try {
            const { rows } = await this.db.query(
                `SELECT cm.id, cm.user_id, cm.username, cm.body,
                        cm.kind, cm.match_id, cm.created_at,
                        u.public_uid, u.avatar, u.rating, fb.featured_badge,
                        (lower(u.email) LIKE '%@8ball.bot') AS house_bot,
                        substring(lower(u.email)
                            FROM 'housebot([0-9]+)@8ball\\.bot')::int
                            AS house_number
                   FROM chat_messages cm
                   LEFT JOIN users u ON u.id = cm.user_id
                   LEFT JOIN LATERAL (
                       SELECT badge_id AS featured_badge
                         FROM user_badges
                        WHERE user_id = cm.user_id
                          AND featured_position = 1
                        LIMIT 1
                   ) fb ON TRUE
                  WHERE cm.channel = 'global'
                    AND cm.created_at > NOW() - INTERVAL '24 hours'
                    AND cm.hidden_at IS NULL
                  ORDER BY cm.created_at DESC, cm.id DESC
                  LIMIT $1`,
                [limit]
            );
            return rows.reverse();
        } catch (error) {
            // Pre-061 database: history without chips.
            if (!isMissingBadgesTable(error)) {
                throw error;
            }
            const { rows } = await this.db.query(
                `SELECT cm.id, cm.user_id, cm.username, cm.body,
                        cm.kind, cm.match_id, cm.created_at,
                        u.public_uid, u.avatar, u.rating,
                        (lower(u.email) LIKE '%@8ball.bot') AS house_bot
                   FROM chat_messages cm
                   LEFT JOIN users u ON u.id = cm.user_id
                  WHERE cm.channel = 'global'
                    AND cm.created_at > NOW() - INTERVAL '24 hours'
                    AND cm.hidden_at IS NULL
                  ORDER BY cm.created_at DESC, cm.id DESC
                  LIMIT $1`,
                [limit]
            );
            return rows.reverse();
        }
    }

    /**
     * The winning-card facts for one match (§6): status,
     * winner, the other seat's username (masked by the
     * service, never sent raw) and the MATCH_WIN amount the
     * settlement credited. balance_before/after are NOT
     * selected - no wallet data leaves this query.
     */
    async getWinningCardMatch(matchId) {
        const { rows } = await this.db.query(
            `SELECT m.status, m.winner_id,
                    (SELECT u.username
                       FROM match_players mp
                       JOIN users u ON u.id = mp.user_id
                      WHERE mp.match_id = m.id
                        AND mp.user_id <> m.winner_id
                      LIMIT 1) AS opponent_username,
                    (SELECT wt.amount
                       FROM wallet_transactions wt
                      WHERE wt.reference_id = m.id
                        AND wt.user_id = m.winner_id
                        AND wt.type = 'MATCH_WIN'
                      LIMIT 1) AS amount_units
               FROM matches m
              WHERE m.id = $1`,
            [matchId]
        );
        return rows[0] || null;
    }

    async getMessage(messageId) {
        const { rows } = await this.db.query(
            `SELECT id, user_id, username, body, kind, match_id,
                    created_at, hidden_at
               FROM chat_messages WHERE id = $1`,
            [messageId]
        );
        return rows[0] || null;
    }

    async getAccountByUsername(username) {
        if (typeof username !== "string" || username.trim() === "") {
            return null;
        }
        const { rows } = await this.db.query(
            `SELECT id, username FROM users
              WHERE LOWER(username) = LOWER($1)`,
            [username.trim()]
        );
        return rows[0] || null;
    }

    /**
     * One report per reporter per message: the unique index
     * makes a repeat a no-op, and the count is distinct
     * reporters by construction. Returns whether this call
     * created the row and the current distinct count.
     */
    async insertReport({ messageId, reporterId, reason }) {
        const inserted = await this.db.query(
            `INSERT INTO chat_reports (message_id, reporter_id, reason)
             VALUES ($1, $2, $3)
             ON CONFLICT (message_id, reporter_id) DO NOTHING
             RETURNING id`,
            [messageId, reporterId, reason]
        );
        const { rows } = await this.db.query(
            `SELECT COUNT(*)::int AS n FROM chat_reports
              WHERE message_id = $1`,
            [messageId]
        );
        return {
            created: inserted.rows.length > 0,
            reportCount: rows[0]?.n || 0
        };
    }

    async hideMessage(messageId) {
        await this.db.query(
            `UPDATE chat_messages SET hidden_at = NOW()
              WHERE id = $1 AND hidden_at IS NULL`,
            [messageId]
        );
    }

    /**
     * Reported Global messages for staff review (Step 201):
     * chat_reports joined to chat_messages, one row per
     * reported message. The count is distinct reporters
     * (the unique index already makes rows distinct; COUNT
     * DISTINCT states it), reasons are the non-null ones
     * oldest first. Reporter ids and the author user id
     * are never selected - the queue shows what was said
     * and how often it was reported, not who reported it.
     * Ordering matches compareReportedMessages.
     */
    async listReportedMessages(limit) {
        const { rows } = await this.db.query(
            `SELECT cm.id, cm.username, cm.body, cm.kind,
                    cm.created_at, cm.hidden_at,
                    COUNT(DISTINCT cr.reporter_id)::int
                        AS report_count,
                    COALESCE(
                        array_agg(cr.reason
                            ORDER BY cr.created_at ASC,
                                     cr.id ASC)
                        FILTER (WHERE cr.reason IS NOT NULL),
                        '{}') AS reasons
               FROM chat_reports cr
               JOIN chat_messages cm
                 ON cm.id = cr.message_id
              WHERE cm.channel = 'global'
              GROUP BY cm.id, cm.username, cm.body, cm.kind,
                       cm.created_at, cm.hidden_at
              ORDER BY report_count DESC,
                       cm.created_at DESC, cm.id DESC
              LIMIT $1`,
            [limit]
        );
        return rows;
    }

    async isBlocked(blockerId, blockedId) {
        const { rows } = await this.db.query(
            `SELECT 1 FROM chat_blocks
              WHERE blocker_id = $1 AND blocked_id = $2`,
            [blockerId, blockedId]
        );
        return rows.length > 0;
    }

    async listBlockersOf(blockedId) {
        const { rows } = await this.db.query(
            `SELECT blocker_id FROM chat_blocks
              WHERE blocked_id = $1`,
            [blockedId]
        );
        return new Set(rows.map((row) => String(row.blocker_id)));
    }

    async blockUser(blockerId, blockedId) {
        const { rows } = await this.db.query(
            `INSERT INTO chat_blocks (blocker_id, blocked_id)
             VALUES ($1, $2)
             ON CONFLICT (blocker_id, blocked_id) DO NOTHING
             RETURNING blocker_id`,
            [blockerId, blockedId]
        );
        return rows.length > 0;
    }

    async unblockUser(blockerId, blockedId) {
        await this.db.query(
            `DELETE FROM chat_blocks
              WHERE blocker_id = $1 AND blocked_id = $2`,
            [blockerId, blockedId]
        );
    }

    async listBlocks(blockerId) {
        const { rows } = await this.db.query(
            `SELECT u.username, b.created_at
               FROM chat_blocks b
               JOIN users u ON u.id = b.blocked_id
              WHERE b.blocker_id = $1
              ORDER BY b.created_at DESC, u.username ASC`,
            [blockerId]
        );
        return rows;
    }

    async getBlockedAuthorIds(viewerId) {
        const { rows } = await this.db.query(
            `SELECT blocked_id FROM chat_blocks
              WHERE blocker_id = $1`,
            [viewerId]
        );
        return rows.map((row) => row.blocked_id);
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
