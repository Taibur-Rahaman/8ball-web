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
 * The six-method store ChatService needs, in memory, for one
 * club. `getAccount` is injected: it must answer the same
 * users row PostgresChatStore reads (username, created_at,
 * matches_played) - no email, no balance.
 */
class InMemoryClubChatStore {

    constructor({ clubId, getAccount }) {
        this.clubId = clubId;
        this.getAccount = getAccount;
        this.messages = [];
        this.mutes = new Map();
        this.nextId = 1;
    }

    async getAccount(userId) {
        return this.getAccount(userId);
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
     */
    constructor({ getAccount } = {}) {

        if (typeof getAccount !== "function") {
            throw new Error("ClubService needs a getAccount function.");
        }

        this.getAccount = getAccount;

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
                    getAccount: this.getAccount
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

    /** Club chat history. Members only. */
    async listChat(clubId, userId) {

        const club = this.clubs.get(clubId);

        if (!club) {
            return { ok: false, error: "CLUB_NOT_FOUND" };
        }

        if (!club.members.has(userId)) {
            return { ok: false, error: "NOT_A_MEMBER" };
        }

        const recent = await this._chatFor(club).listRecent();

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

        return this._chatFor(club).postMessage({
            userId, text, kind: "message", nowMs
        });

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
