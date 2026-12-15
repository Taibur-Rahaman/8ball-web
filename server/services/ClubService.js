// ============================================================
// CLUBS / CLANS - skeleton (WS5, 2026-12-12)
// ============================================================
//
// Plan §9: create/join a club, club chat, club vs club
// challenge, club leaderboard - the Clash of Clans parallel
// to Sir's challenge idea.
//
// ---- CLUB CHAT ----
// Reuses the Global Chat rules, not a second copy of them:
// each club gets its own ChatService (server/services/
// ChatService.js) over a small in-memory store with the same
// six-method shape as PostgresChatStore. Same limits apply -
// text only, max 200 chars, no links, no wallet addresses,
// 1 message / 3 sec, max 5 / minute, last 50 shown, 24h
// retention - because a club chat that allowed what Global
// forbids would be the spam channel instead.
//
// The seam: when the Global Chat phase adds per-channel
// stores, club chat should move onto ONE ChatService with
// channel `club:<id>` instead of one instance per club. The
// per-club instance is the skeleton's stand-in, not the
// final shape.
//
// ---- BLOCKS (Wave 11, 2026-12-15) ----
// A block is one list for the whole game (chat_blocks,
// migration 055), not one per channel: a player blocked in
// Global Chat is blocked in club chat too. The per-club
// ChatService already knows how to filter - listRecent
// takes a viewerId and asks its store for that viewer's
// blocked author ids - so the only missing pieces were the
// viewer (listChat never passed one) and the lookup (the
// in-memory store had no getBlockedAuthorIds). Both are
// wired now: ClubService takes the lookup as an injected
// function (server.js binds it to the same PostgresChatStore
// Global Chat uses, so there is one block list and one SQL
// statement for it), and listChat passes the member as the
// viewer. System lines carry user_id null, so they are
// never hidden by a block - the same server-speech rule as
// Global Chat's system / challenge / winning cards. Club
// chat has no live socket announce: history is fetched on
// open and after posting, so the filtered history read IS
// every delivery path; a message posted after the block is
// hidden on the blocker's next refresh, and unblocking
// restores the author's messages on the next refresh.
//
// ---- STORE ----
// In memory for the skeleton (v1). A future migration needs:
// clubs, club_members, club_challenges tables; chat moves to
// chat_messages with channel `club:<id>`. A restart forgets
// clubs until then; nothing here touches money, so the blast
// radius is social only.

import { randomUUID } from "node:crypto";
import ChatService, {
    CHAT_RETENTION_HOURS
} from "./ChatService.js";

/** Most members one club may hold. */
export const CLUB_MAX_MEMBERS = 50;

/** Most clubs one player may belong to. One, for v1. */
export const CLUBS_PER_PLAYER = 1;

/** Challenge formats a club can throw. */
export const CLUB_CHALLENGE_FORMATS = Object.freeze([
    "duel", "bracket"
]);

/**
 * Most open club challenges one list read returns (Wave 11).
 * Same bounded shape as the other list reads here (club chat
 * last 50, replay pages clamped 1-50): a caller may ask for
 * fewer, never for more.
 */
export const CLUB_CHALLENGE_LIST_MAX = 50;

/**
 * The store ChatService needs, in memory, for one club.
 * `getAccount` is injected: it must answer the same users
 * row PostgresChatStore reads (username, created_at,
 * matches_played) - no email, no balance.
 * `getBlockedAuthorIds` is injected too: it answers the
 * viewer's blocked author ids from chat_blocks (the same
 * lookup PostgresChatStore runs for Global Chat), so one
 * block list covers both chats. Without it (a bare
 * ClubService in a unit test) nobody is blocked - the
 * production wiring in server.js always supplies it, and
 * the Wave 11 suite pins that wiring as text.
 */
class InMemoryClubChatStore {

    constructor({ clubId, getAccount, getBlockedAuthorIds }) {
        this.clubId = clubId;
        this._getAccount = getAccount;
        this._getBlockedAuthorIds = getBlockedAuthorIds;
        this.messages = [];
        this.mutes = new Map();
        this.nextId = 1;
    }

    async getAccount(userId) {
        return this._getAccount(userId);
    }

    async getBlockedAuthorIds(viewerId) {
        if (typeof this._getBlockedAuthorIds !== "function") {
            return [];
        }
        // Deliberately not caught: if the block lookup fails,
        // the history read fails with it (the route answers
        // 503) rather than serving a blocked author's
        // messages - the same fail-closed shape as Global
        // Chat's listRecent.
        return this._getBlockedAuthorIds(viewerId);
    }

    async insertMessage({ userId, username, body, kind }) {
        const row = {
            id: `club-${this.clubId}-${this.nextId}`,
            user_id: userId,
            username,
            body,
            kind,
            created_at: new Date()
        };
        this.nextId += 1;
        this.messages.push(row);
        return row;
    }

    async listRecent(limit) {
        const cutoff =
            Date.now() - CHAT_RETENTION_HOURS * 60 * 60 * 1000;
        return this.messages
            .filter((m) => m.created_at.getTime() > cutoff)
            .slice(-limit);
    }

    async pruneOlderThan(cutoff) {
        const at = cutoff instanceof Date
            ? cutoff.getTime()
            : new Date(cutoff).getTime();
        this.messages = this.messages.filter(
            (m) => m.created_at.getTime() >= at);
    }

    async countSince(userId, since) {
        const at = since instanceof Date
            ? since.getTime()
            : new Date(since).getTime();
        return this.messages.filter(
            (m) => m.user_id === userId &&
                m.created_at.getTime() > at).length;
    }

    async getMute(userId) {
        return this.mutes.get(userId) || null;
    }

    async setMute(userId, until, count) {
        this.mutes.set(userId, { muted_until: until, mute_count: count });
    }

}

function publicClub(club) {

    return {
        id: club.id,
        name: club.name,
        ownerId: club.ownerId,
        memberCount: club.members.size,
        members: [...club.members.entries()].map(([userId, m]) => ({
            userId,
            role: m.role,
            joinedAt: m.joinedAt
        })),
        wins: club.wins,
        matches: club.matches,
        createdAt: club.createdAt
    };

}

export default class ClubService {

    /**
     * @param {object} options
     * @param {Function} options.getAccount - (userId) => Promise
     *   of { username, created_at, matches_played } or null.
     * @param {Function} [options.getBlockedAuthorIds] -
     *   (viewerId) => Promise of the author ids that viewer
     *   blocked (chat_blocks, via PostgresChatStore). Club
     *   chat history is filtered by it, per viewer, exactly
     *   like Global Chat. Optional only so a bare unit-test
     *   ClubService still constructs; server.js supplies it.
     */
    constructor({ getAccount, getBlockedAuthorIds } = {}) {

        if (typeof getAccount !== "function") {
            throw new Error("ClubService needs a getAccount function.");
        }

        if (getBlockedAuthorIds !== undefined &&
            typeof getBlockedAuthorIds !== "function") {
            throw new Error(
                "ClubService getBlockedAuthorIds must be a function.");
        }

        this.getAccount = getAccount;
        this.getBlockedAuthorIds = getBlockedAuthorIds;

        /** clubId -> club. */
        this.clubs = new Map();
        /** userId -> clubId (one club per player, v1). */
        this.membership = new Map();
        /** challengeId -> challenge. */
        this.challenges = new Map();

    }

    _chatFor(club) {

        if (!club.chat) {
            club.chat = new ChatService({
                store: new InMemoryClubChatStore({
                    clubId: club.id,
                    getAccount: this.getAccount,
                    getBlockedAuthorIds: this.getBlockedAuthorIds
                })
            });
        }

        return club.chat;

    }

    /** Creates a club. Name 3-30 chars. Owner becomes a member. */
    createClub({ ownerId, name } = {}) {

        if (typeof ownerId !== "string" || ownerId === "") {
            return { ok: false, error: "INVALID_PLAYER" };
        }

        if (typeof name !== "string" ||
            name.trim().length < 3 || name.trim().length > 30) {
            return { ok: false, error: "INVALID_NAME" };
        }

        if (this.membership.has(ownerId)) {
            return { ok: false, error: "ALREADY_IN_CLUB" };
        }

        const club = {
            id: randomUUID(),
            name: name.trim(),
            ownerId,
            members: new Map([
                [ownerId, { role: "owner", joinedAt: new Date() }]
            ]),
            wins: 0,
            matches: 0,
            createdAt: new Date(),
            chat: null
        };

        this.clubs.set(club.id, club);
        this.membership.set(ownerId, club.id);

        return { ok: true, club: publicClub(club) };

    }

    getClub(clubId) {

        const club = this.clubs.get(clubId);

        return club ? { ok: true, club: publicClub(club) }
            : { ok: false, error: "CLUB_NOT_FOUND" };

    }

    /** The club a player belongs to, or null. */
    clubOf(userId) {

        const clubId = this.membership.get(userId);

        if (!clubId) {
            return null;
        }

        const club = this.clubs.get(clubId);

        return club ? publicClub(club) : null;

    }

    joinClub(clubId, userId) {

        if (typeof userId !== "string" || userId === "") {
            return { ok: false, error: "INVALID_PLAYER" };
        }

        const club = this.clubs.get(clubId);

        if (!club) {
            return { ok: false, error: "CLUB_NOT_FOUND" };
        }

        if (this.membership.has(userId)) {
            return { ok: false, error: "ALREADY_IN_CLUB" };
        }

        if (club.members.size >= CLUB_MAX_MEMBERS) {
            return { ok: false, error: "CLUB_FULL" };
        }

        club.members.set(userId, { role: "member", joinedAt: new Date() });
        this.membership.set(userId, club.id);

        return { ok: true, club: publicClub(club) };

    }

    leaveClub(clubId, userId) {

        const club = this.clubs.get(clubId);

        if (!club) {
            return { ok: false, error: "CLUB_NOT_FOUND" };
        }

        if (!club.members.has(userId)) {
            return { ok: false, error: "NOT_A_MEMBER" };
        }

        if (club.ownerId === userId) {
            return { ok: false, error: "OWNER_CANNOT_LEAVE" };
        }

        club.members.delete(userId);
        this.membership.delete(userId);

        return { ok: true, club: publicClub(club) };

    }

    /**
     * Club chat history. Members only, and filtered per
     * viewer: messages from authors this member blocked
     * (chat_blocks, the Global Chat block list) are hidden
     * from this member only. System lines are never hidden.
     */
    async listChat(clubId, userId) {

        const club = this.clubs.get(clubId);

        if (!club) {
            return { ok: false, error: "CLUB_NOT_FOUND" };
        }

        if (!club.members.has(userId)) {
            return { ok: false, error: "NOT_A_MEMBER" };
        }

        const recent = await this._chatFor(club)
            .listRecent({ viewerId: userId });

        return { ok: true, ...recent };

    }

    /** One club-chat message. Members only; ChatService rules. */
    async postChat(clubId, userId, text, nowMs = Date.now()) {

        const club = this.clubs.get(clubId);

        if (!club) {
            return { ok: false, error: "CLUB_NOT_FOUND" };
        }

        if (!club.members.has(userId)) {
            return { ok: false, error: "NOT_A_MEMBER" };
        }

        const result = await this._chatFor(club).postMessage({
            userId, text, kind: "message", nowMs
        });

        // postMessage's authorUserId is internal (the Global
        // Chat announce layer needs it to skip blocked
        // viewers); the club route spreads this result into
        // the response, so it must not ride along - no user
        // id crosses the wire in a chat payload.
        if (result && result.ok) {
            const { authorUserId, ...rest } = result;
            return rest;
        }

        return result;

    }

    /**
     * Throws a club vs club challenge. Any member may throw it
     * in v1; the other club accepts, and the result is recorded
     * by recordChallengeResult. No entry fee in v1 - a paid
     * club challenge needs the escrow rules from plan §3 first.
     */
    throwChallenge({ fromClubId, toClubId, byUserId, format } = {}) {

        const from = this.clubs.get(fromClubId);
        const to = this.clubs.get(toClubId);

        if (!from || !to) {
            return { ok: false, error: "CLUB_NOT_FOUND" };
        }

        if (fromClubId === toClubId) {
            return { ok: false, error: "SAME_CLUB" };
        }

        if (!from.members.has(byUserId)) {
            return { ok: false, error: "NOT_A_MEMBER" };
        }

        if (!CLUB_CHALLENGE_FORMATS.includes(format)) {
            return { ok: false, error: "INVALID_FORMAT" };
        }

        const open = [...this.challenges.values()].some((c) =>
            c.status === "open" &&
            ((c.fromClubId === fromClubId && c.toClubId === toClubId) ||
             (c.fromClubId === toClubId && c.toClubId === fromClubId)));

        if (open) {
            return { ok: false, error: "CHALLENGE_ALREADY_OPEN" };
        }

        const challenge = {
            id: randomUUID(),
            fromClubId,
            toClubId,
            format,
            byUserId,
            status: "open",
            winnerClubId: null,
            createdAt: new Date()
        };

        this.challenges.set(challenge.id, challenge);

        return { ok: true, challenge: { ...challenge } };

    }

    /**
     * Open club-vs-club challenges visible to the requester's
     * club (Wave 11): thrown BY my club or AT my club, still
     * "open" only - accepted / played / expired / cancelled /
     * settled are not listed. A player in no club gets an
     * empty list, never another club's challenges.
     *
     * Private friend challenges are a different store
     * (ChallengeService, Wave 6: invited-only, hidden board)
     * and are never read here; the isPrivate / invitedUserId
     * guard is a second lock in case such a row ever reached
     * this map. The public shape is picked field by field:
     * no byUserId (or any user id), no fee, no wallet figure,
     * no hidden point. Newest first, bounded by
     * CLUB_CHALLENGE_LIST_MAX.
     */
    listOpenChallenges(userId, { limit } = {}) {

        const clubId = this.membership.get(userId);

        if (!clubId || !this.clubs.has(clubId)) {
            return { ok: true, challenges: [], limit: 0 };
        }

        const bounded = Math.min(CLUB_CHALLENGE_LIST_MAX,
            Math.max(1, Number.parseInt(limit, 10) ||
                CLUB_CHALLENGE_LIST_MAX));

        const nameOf = (id) => {
            const club = this.clubs.get(id);
            return club ? club.name : null;
        };

        const challenges = [...this.challenges.values()]
            .filter((c) =>
                c.status === "open" &&
                !c.isPrivate && !c.invitedUserId &&
                !c.invited_user_id &&
                (c.fromClubId === clubId || c.toClubId === clubId))
            .sort((a, b) =>
                new Date(b.createdAt) - new Date(a.createdAt))
            .slice(0, bounded)
            .map((c) => ({
                id: c.id,
                fromClubId: c.fromClubId,
                fromClubName: nameOf(c.fromClubId),
                toClubId: c.toClubId,
                toClubName: nameOf(c.toClubId),
                format: c.format,
                status: c.status,
                winnerClubId: c.winnerClubId ?? null,
                createdAt: c.createdAt
            }));

        return { ok: true, challenges, limit: bounded };

    }

    acceptChallenge(challengeId, userId) {

        const challenge = this.challenges.get(challengeId);

        if (!challenge) {
            return { ok: false, error: "CHALLENGE_NOT_FOUND" };
        }

        if (challenge.status !== "open") {
            return { ok: false, error: "CHALLENGE_NOT_OPEN" };
        }

        const to = this.clubs.get(challenge.toClubId);

        if (!to || !to.members.has(userId)) {
            return { ok: false, error: "NOT_A_MEMBER" };
        }

        challenge.status = "accepted";

        return { ok: true, challenge: { ...challenge } };

    }

    /**
     * Records the result of an accepted challenge: both clubs'
     * matches +1, the winner's wins +1, and a system line in
     * both clubs' chats. The matches themselves are played
     * elsewhere (duel / TournamentBracket); this records the
     * club-level outcome only.
     */
    async recordChallengeResult(challengeId, winnerClubId) {

        const challenge = this.challenges.get(challengeId);

        if (!challenge) {
            return { ok: false, error: "CHALLENGE_NOT_FOUND" };
        }

        if (challenge.status !== "accepted") {
            return { ok: false, error: "CHALLENGE_NOT_ACCEPTED" };
        }

        if (winnerClubId !== challenge.fromClubId &&
            winnerClubId !== challenge.toClubId) {
            return { ok: false, error: "INVALID_WINNER" };
        }

        const from = this.clubs.get(challenge.fromClubId);
        const to = this.clubs.get(challenge.toClubId);

        if (!from || !to) {
            return { ok: false, error: "CLUB_NOT_FOUND" };
        }

        challenge.status = "played";
        challenge.winnerClubId = winnerClubId;

        from.matches += 1;
        to.matches += 1;
        this.clubs.get(winnerClubId).wins += 1;

        const loser = winnerClubId === from.id ? to : from;
        const winner = winnerClubId === from.id ? from : to;
        const line = `Club challenge: ${winner.name} beat ` +
            `${loser.name} (${challenge.format}).`;

        await this._chatFor(from).postSystemMessage(line);
        await this._chatFor(to).postSystemMessage(line);

        return { ok: true, challenge: { ...challenge } };

    }

    /** Clubs by wins, then fewest matches, then name. */
    leaderboard() {

        return [...this.clubs.values()]
            .map((club) => ({
                clubId: club.id,
                name: club.name,
                wins: club.wins,
                matches: club.matches,
                members: club.members.size
            }))
            .sort((a, b) =>
                (b.wins - a.wins) ||
                (a.matches - b.matches) ||
                a.name.localeCompare(b.name));

    }

}
