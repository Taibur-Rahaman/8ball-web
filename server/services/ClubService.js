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
// Global Chat's system / challenge / winning cards. Since
// Step 195 an accepted message is also announced live
// (clubChat:message), filtered per viewer by the same
// block list at emit time; the filtered history read
// remains the delivery path for anyone who missed it, and
// unblocking restores the author's messages on the next
// refresh.
//
// ---- REPORT (Step 187, 2026-12-19) ----
// Club chat Report, Global Chat parity: the per-club
// ChatService already carries the whole report rule
// (reportMessage - one per reporter per message, own and
// system/card lines refused, auto-hide at 3 distinct
// reporters); the in-memory store only lacked the three
// methods that rule reads (getMessage / insertReport /
// hideMessage), and no route reached it. Both are wired
// now: POST /api/clubs/:id/chat/:messageId/report, members
// only - the membership gate runs BEFORE the message is
// looked up, so a non-member cannot probe whether a club
// message id exists, and the per-club store means an id
// from another club is simply not found. A hidden message
// is excluded from history for everyone (listRecent, the
// PostgresChatStore hidden_at rule). Step 191 added the
// live half Global Chat already had: the report that hides
// announces clubChat:messageHidden to the club's socket
// room (clubChatNotifier), whose join is gated by the same
// membership gate below (canUseClubChat) and whose emit
// re-verifies membership, so a non-member - or a member who
// has since left - hears nothing. Step 195 gave new
// messages the same live path (clubChat:message, block-
// filtered per viewer at emit time); the history fetch
// stays the delivery path for anyone who missed an
// announce. HONEST LIMIT: the
// store is still ephemeral - reports and hides live in
// process memory and are lost on restart, like the club
// history itself. Durable club chat (channel `club:<id>`
// in chat_messages) is the seam that fixes all three.
// Step 201 gave staff a read-only review queue over these
// reports (GET /api/chat/admin/reports, merged with the
// persisted Global queue) - still ephemeral, like the
// reports themselves; no migration, no unhide action.
//
// ---- STORE (P0-2, 2026-12-15) ----
// Clubs, membership, wins/matches and club challenges are
// in Postgres (migration 071: clubs, club_members,
// club_challenges) whenever the service is constructed with
// a `db` pool - which server.js does. The functional audit
// found the old in-memory Maps wiped every club on every
// restart/deploy; that is the bug this fixes. Club CHAT
// history is still the per-club in-memory store above (the
// chat_messages channel `club:<id>` seam is future work),
// but chat membership checks read club_members, so members
// can chat again after a restart.
//
// Without `db` (bare unit-test constructions, the Wave 11
// back-compat pattern) the service keeps the old in-memory
// behaviour and its synchronous returns. With `db`, the
// same methods return Promises of exactly the same result
// shapes - the routes await either way, so no response
// changes. Nothing here touches money.
//
// Pre-071 (pool wired, migration not yet run): queries meet
// 42P01 and throw, so the routes answer 503 UNAVAILABLE.
// That is the fail-closed shape other write paths use
// (PreferencesService.updatePreferences throws pre-063;
// share-token minting 503s pre-068) - silently falling back
// to memory would fake success and lose the club at the
// next restart, which is the defect being fixed. Reads
// throw too: an empty leaderboard / "no club" answer would
// be a lie, not a safe default (unlike BadgeService's empty
// shelf). Deploy order is therefore: migrate, then deploy,
// or accept 503s on /api/clubs until 071 runs.

import { randomUUID } from "node:crypto";
import ChatService, {
    CHAT_RETENTION_HOURS,
    compareReportedMessages,
    normalizeReportReviewLimit,
    normalizeReportReviewFetchLimit,
    reportedMessageShape
} from "./ChatService.js";
import CoinsService from "./CoinsService.js";
import { displayUid }
    from "../../shared/identity/publicUid.js";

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

// ---- Wave 24-B club hub: roles, weekly league, gifts ----

/** Stored roles. 'owner' is displayed as Leader. */
export const CLUB_ROLES = Object.freeze(
    ["owner", "co_leader", "officer", "member"]);

export const CLUB_ROLE_LABELS = Object.freeze({
    owner: "Leader",
    co_leader: "Co-Leader",
    officer: "Officer",
    member: "Member"
});

const ROLE_RANK = Object.freeze(
    { owner: 3, co_leader: 2, officer: 1, member: 0 });

/** Coins a gift request asks for (paired CLUB_GIFT spend). */
export const CLUB_GIFT_COINS = 50;
/** Hours between gift requests by one player. */
export const CLUB_GIFT_COOLDOWN_HOURS = 4;
/** Member weekly points: 10 per finished-match win this
 *  week (Mon UTC, clubWeekStart). Computed from the matches
 *  table at read time - never stored, never invented; the
 *  Clubs UI states the rule beside the numbers. */
export const CLUB_MEMBER_WEEKLY_POINTS_PER_WIN = 10;

/** Weekly league points: winner / loser of a club challenge. */
export const CLUB_LEAGUE_POINTS = Object.freeze(
    { win: 100, played: 25 });
/** Coins prize per member, by finishing place (top 3). */
export const CLUB_LEAGUE_PRIZES = Object.freeze([500, 300, 150]);

/**
 * May `actorRole` set a member currently `targetRole` to
 * `newRole`? Leader sets anyone (except making a second
 * Leader); Co-Leader sets Officer/Member only, and only on
 * members below Co-Leader. The Leader can never be demoted
 * here - leadership transfer is a separate, unbuilt flow.
 * Pure.
 */
export function canSetRole(actorRole, targetRole, newRole) {
    if (!CLUB_ROLES.includes(newRole) || newRole === "owner") {
        return false;
    }
    if (targetRole === "owner") return false;
    if (actorRole === "owner") return true;
    if (actorRole === "co_leader") {
        return ROLE_RANK[targetRole] < ROLE_RANK.co_leader &&
            ROLE_RANK[newRole] < ROLE_RANK.co_leader;
    }
    return false;
}

/** May `actorRole` kick a member of `targetRole`? Pure. */
export function canKick(actorRole, targetRole) {
    if (targetRole === "owner") return false;
    return ROLE_RANK[actorRole] > ROLE_RANK[targetRole] &&
        ROLE_RANK[actorRole] >= ROLE_RANK.officer;
}

/** Monday (UTC) of the week containing `date`, YYYY-MM-DD. */
export function clubWeekStart(date = new Date()) {
    const d = new Date(Date.UTC(
        date.getUTCFullYear(), date.getUTCMonth(),
        date.getUTCDate()));
    const dow = (d.getUTCDay() + 6) % 7; // Mon = 0
    d.setUTCDate(d.getUTCDate() - dow);
    return d.toISOString().slice(0, 10);
}

export function clubWeekEnd(weekStart) {
    const d = new Date(`${weekStart}T00:00:00Z`);
    d.setUTCDate(d.getUTCDate() + 7);
    return d.toISOString().slice(0, 10);
}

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
 * Reports (Step 187) live here too: messageId -> Map of
 * reporterId -> reason, and hidden_at on the row - the
 * in-memory shape of chat_reports + chat_messages.hidden_at,
 * with the same ephemerality as the history itself.
 */
class InMemoryClubChatStore {

    constructor({ clubId, getAccount, getBlockedAuthorIds }) {
        this.clubId = clubId;
        this._getAccount = getAccount;
        this._getBlockedAuthorIds = getBlockedAuthorIds;
        this.messages = [];
        this.mutes = new Map();
        /** messageId -> Map(reporterId -> reason). */
        this.reports = new Map();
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
            created_at: new Date(),
            hidden_at: null
        };
        this.nextId += 1;
        this.messages.push(row);
        return row;
    }

    async listRecent(limit) {
        const cutoff =
            Date.now() - CHAT_RETENTION_HOURS * 60 * 60 * 1000;
        // Hidden rows are excluded for everyone, the
        // PostgresChatStore `hidden_at IS NULL` rule: an
        // auto-hidden message (3 distinct reporters) leaves
        // every member's history, the author's included.
        return this.messages
            .filter((m) => m.created_at.getTime() > cutoff &&
                !m.hidden_at)
            .slice(-limit);
    }

    async pruneOlderThan(cutoff) {
        const at = cutoff instanceof Date
            ? cutoff.getTime()
            : new Date(cutoff).getTime();
        this.messages = this.messages.filter(
            (m) => m.created_at.getTime() >= at);
        // Reports on pruned messages go with them - the
        // count must not outlive the message it counts.
        const kept = new Set(this.messages.map((m) => m.id));
        for (const messageId of [...this.reports.keys()]) {
            if (!kept.has(messageId)) {
                this.reports.delete(messageId);
            }
        }
    }

    /** One row by public id, or null (Step 187). The store
     *  is per club, so an id minted by another club - or by
     *  Global Chat - is simply not here. */
    async getMessage(messageId) {
        return this.messages.find(
            (m) => m.id === messageId) || null;
    }

    /**
     * One report per reporter per message (Step 187): a
     * repeat creates nothing, and the count is distinct
     * reporters by construction - the chat_reports unique
     * index, in memory. Same return shape as
     * PostgresChatStore.insertReport.
     */
    async insertReport({ messageId, reporterId, reason }) {
        let byReporter = this.reports.get(messageId);
        if (!byReporter) {
            byReporter = new Map();
            this.reports.set(messageId, byReporter);
        }
        const created = !byReporter.has(reporterId);
        if (created) {
            byReporter.set(reporterId, reason || null);
        }
        return { created, reportCount: byReporter.size };
    }

    /** Auto-hide (Step 187): stamp hidden_at once, like
     *  PostgresChatStore's `WHERE hidden_at IS NULL`. */
    async hideMessage(messageId) {
        const row = this.messages.find(
            (m) => m.id === messageId);
        if (row && !row.hidden_at) {
            row.hidden_at = new Date();
        }
    }

    /**
     * Reported messages in this club, for the Step 201
     * staff review queue: one raw row per message with at
     * least one report. Only the reason VALUES are read
     * out of the reporter map - reporter ids never leave
     * this store, and the author user id on the message
     * row is not copied either (reportedMessageShape is
     * the allowlist). Ephemeral, like the reports.
     */
    async listReportedMessages() {
        const rows = [];
        for (const [messageId, byReporter] of
                this.reports.entries()) {
            if (!byReporter || byReporter.size === 0) {
                continue;
            }
            const row = this.messages.find(
                (m) => m.id === messageId);
            if (!row) {
                continue;
            }
            rows.push({
                id: row.id,
                username: row.username || null,
                body: row.body,
                kind: row.kind,
                created_at: row.created_at,
                hidden_at: row.hidden_at || null,
                report_count: byReporter.size,
                reasons: [...byReporter.values()]
                    .filter((r) => typeof r === "string" &&
                        r !== "")
            });
        }
        return rows;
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

const UUID_SHAPE =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const isUuid = (value) =>
    typeof value === "string" && UUID_SHAPE.test(value);

/** An avatar id is a short name out of our own list, never anything else. */
const avatarId = (value) =>
    typeof value === "string" && /^[a-z0-9-]{1,32}$/.test(value)
        ? value : null;

/** The public club shape from a clubs row + member rows. */
function publicClubRow(row, memberRows) {

    return {
        id: row.id,
        name: row.name,
        ownerId: row.owner_id,
        memberCount: memberRows.length,
        capacity: CLUB_MAX_MEMBERS,
        weeklyPoints: Number.isFinite(row.weekly_points)
            ? row.weekly_points : 0,
        members: memberRows.map((m) => ({
            userId: m.user_id,
            // Step454C: 8-digit capital UID for the member
            // rows (add-by-UID); stored value wins.
            publicUid: displayUid(m.public_uid, m.user_id),
            username: m.username || null,
            avatar: avatarId(m.avatar),
            role: m.role,
            roleLabel: CLUB_ROLE_LABELS[m.role] || "Member",
            joinedAt: m.joined_at,
            weeklyPoints:
                CLUB_MEMBER_WEEKLY_POINTS_PER_WIN *
                (Number.isInteger(m.week_wins)
                    ? m.week_wins : 0)
        })),
        wins: row.wins,
        matches: row.matches,
        createdAt: row.created_at
    };

}

/** The public challenge shape from a club_challenges row. */
function publicChallengeRow(row) {

    return {
        id: row.id,
        fromClubId: row.from_club_id,
        toClubId: row.to_club_id,
        format: row.format,
        byUserId: row.by_user_id,
        status: row.status,
        winnerClubId: row.winner_club_id,
        createdAt: row.created_at
    };

}

function publicClub(club) {

    return {
        id: club.id,
        name: club.name,
        ownerId: club.ownerId,
        memberCount: club.members.size,
        capacity: CLUB_MAX_MEMBERS,
        // In-memory store records no matches or league
        // points, so the honest weekly figures are 0.
        weeklyPoints: 0,
        members: [...club.members.entries()].map(([userId, m]) => ({
            userId,
            publicUid: displayUid(m.publicUid, userId),
            username: m.username || null,
            avatar: avatarId(m.avatar),
            role: m.role,
            roleLabel: CLUB_ROLE_LABELS[m.role] || "Member",
            joinedAt: m.joinedAt,
            weeklyPoints: 0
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
     * @param {object} [options.db] - pg pool (or client) for
     *   the clubs / club_members / club_challenges tables
     *   (migration 071). server.js supplies pgPool, so clubs
     *   survive restarts. Omitted only by bare unit tests,
     *   which keep the in-memory store and sync returns.
     */
    constructor({ getAccount, getBlockedAuthorIds, db } = {}) {

        if (typeof getAccount !== "function") {
            throw new Error("ClubService needs a getAccount function.");
        }

        if (getBlockedAuthorIds !== undefined &&
            typeof getBlockedAuthorIds !== "function") {
            throw new Error(
                "ClubService getBlockedAuthorIds must be a function.");
        }

        if (db !== undefined &&
            (!db || typeof db.query !== "function")) {
            throw new Error(
                "ClubService db must be a pool with query().");
        }

        this.getAccount = getAccount;
        this.getBlockedAuthorIds = getBlockedAuthorIds;
        this.db = db || null;

        /** clubId -> ChatService (chat history, per-process). */
        this.chats = new Map();

        /** clubId -> club. */
        this.clubs = new Map();
        /** userId -> clubId (one club per player, v1). */
        this.membership = new Map();
        /** challengeId -> challenge. */
        this.challenges = new Map();

    }

    _chatFor(clubId) {

        if (!this.chats.has(clubId)) {
            this.chats.set(clubId, new ChatService({
                store: new InMemoryClubChatStore({
                    clubId,
                    getAccount: this.getAccount,
                    getBlockedAuthorIds: this.getBlockedAuthorIds
                })
            }));
        }

        return this.chats.get(clubId);

    }

    // ========================================================
    // POSTGRES STORE (migration 071)
    // ========================================================
    //
    // Same rules, same error codes, same result shapes as the
    // in-memory path below; the database additionally enforces
    // one-club-per-player (UNIQUE user_id) and one open
    // challenge per pair (partial unique index), so the
    // check-then-write races answer the same error the
    // sequential check would have.

    /** Runs fn on one client in a transaction when pooled. */
    async _withTx(fn) {

        if (typeof this.db.connect !== "function") {
            return fn(this.db);
        }

        const client = await this.db.connect();

        try {
            await client.query("BEGIN");
            const result = await fn(client);
            await client.query("COMMIT");
            return result;
        } catch (error) {
            await client.query("ROLLBACK").catch(() => {});
            throw error;
        } finally {
            client.release();
        }

    }

    /** One club in public shape, or null. */
    async _fetchClub(db, clubId) {

        const { rows } = await db.query(
            `SELECT c.id, c.name, c.owner_id, c.wins,
                    c.matches, c.created_at,
                    COALESCE(p.points, 0)::int
                        AS weekly_points
               FROM clubs c
               LEFT JOIN club_weekly_points p
                 ON p.club_id = c.id AND p.week_start = $2
              WHERE c.id = $1`,
            [clubId, clubWeekStart()]);

        if (!rows.length) {
            return null;
        }

        const members = await db.query(
            `SELECT m.user_id, m.role, m.joined_at, u.username,
                    u.public_uid, u.avatar,
                    (SELECT count(*)::int FROM matches mt
                      WHERE mt.winner_id = m.user_id
                        AND mt.status = 'FINISHED'
                        AND mt.finished_at >= $2::date)
                        AS week_wins
               FROM club_members m
               LEFT JOIN users u ON u.id = m.user_id
              WHERE m.club_id = $1
              ORDER BY (m.role = 'owner') DESC,
                       m.joined_at ASC, m.user_id ASC`,
            [clubId, clubWeekStart()]);

        return publicClubRow(rows[0], members.rows);

    }

    /** The club id a player belongs to, or null. */
    async _membershipOf(db, userId) {

        if (!isUuid(userId)) {
            return null;
        }

        const { rows } = await db.query(
            `SELECT club_id FROM club_members WHERE user_id = $1`,
            [userId]);

        return rows.length ? rows[0].club_id : null;

    }

    async _dbCreateClub({ ownerId, name } = {}) {

        if (!isUuid(ownerId)) {
            return { ok: false, error: "INVALID_PLAYER" };
        }

        if (typeof name !== "string" ||
            name.trim().length < 3 || name.trim().length > 30) {
            return { ok: false, error: "INVALID_NAME" };
        }

        try {

            return await this._withTx(async (db) => {

                if (await this._membershipOf(db, ownerId)) {
                    return { ok: false, error: "ALREADY_IN_CLUB" };
                }

                const { rows } = await db.query(
                    `INSERT INTO clubs (name, owner_id)
                     VALUES ($1, $2)
                     RETURNING id, name, owner_id, wins, matches,
                               created_at`,
                    [name.trim(), ownerId]);

                const club = rows[0];

                await db.query(
                    `INSERT INTO club_members
                         (club_id, user_id, role)
                     VALUES ($1, $2, 'owner')`,
                    [club.id, ownerId]);

                return {
                    ok: true,
                    club: await this._fetchClub(db, club.id)
                };

            });

        } catch (error) {

            // Lost the one-club-per-player race.
            if (error && error.code === "23505") {
                return { ok: false, error: "ALREADY_IN_CLUB" };
            }

            // Owner has no users row (a token cannot name one
            // in production; this is the honest refusal).
            if (error && error.code === "23503") {
                return { ok: false, error: "INVALID_PLAYER" };
            }

            throw error;

        }

    }

    async _dbGetClub(clubId) {

        if (!isUuid(clubId)) {
            return { ok: false, error: "CLUB_NOT_FOUND" };
        }

        const club = await this._fetchClub(this.db, clubId);

        return club ? { ok: true, club }
            : { ok: false, error: "CLUB_NOT_FOUND" };

    }

    async _dbClubOf(userId) {

        const clubId = await this._membershipOf(this.db, userId);

        return clubId ? this._fetchClub(this.db, clubId) : null;

    }

    async _dbJoinClub(clubId, userId) {

        if (!isUuid(userId)) {
            return { ok: false, error: "INVALID_PLAYER" };
        }

        if (!isUuid(clubId)) {
            return { ok: false, error: "CLUB_NOT_FOUND" };
        }

        try {

            return await this._withTx(async (db) => {

                // FOR UPDATE serialises joins, so the member
                // cap check below cannot be raced past 50.
                const { rows } = await db.query(
                    `SELECT id FROM clubs WHERE id = $1 FOR UPDATE`,
                    [clubId]);

                if (!rows.length) {
                    return { ok: false, error: "CLUB_NOT_FOUND" };
                }

                const currentId =
                    await this._membershipOf(db, userId);
                if (currentId === clubId) {
                    return { ok: false, error: "ALREADY_IN_CLUB" };
                }
                if (currentId) {
                    // Joining another club leaves this one
                    // (FinalClubFind) - except its owner, who
                    // cannot leave (same rule as leaveClub).
                    const cur = await db.query(
                        `SELECT owner_id FROM clubs
                          WHERE id = $1`, [currentId]);
                    if (cur.rows.length &&
                            cur.rows[0].owner_id === userId) {
                        return { ok: false,
                            error: "OWNER_CANNOT_LEAVE" };
                    }
                }

                const count = await db.query(
                    `SELECT count(*)::int AS n FROM club_members
                      WHERE club_id = $1`,
                    [clubId]);

                if (count.rows[0].n >= CLUB_MAX_MEMBERS) {
                    return { ok: false, error: "CLUB_FULL" };
                }

                if (currentId) {
                    await db.query(
                        `DELETE FROM club_members
                          WHERE club_id = $1 AND user_id = $2`,
                        [currentId, userId]);
                }
                await db.query(
                    `INSERT INTO club_members
                         (club_id, user_id, role)
                     VALUES ($1, $2, 'member')`,
                    [clubId, userId]);

                return {
                    ok: true,
                    club: await this._fetchClub(db, clubId)
                };

            });

        } catch (error) {

            if (error && error.code === "23505") {
                return { ok: false, error: "ALREADY_IN_CLUB" };
            }

            if (error && error.code === "23503") {
                return { ok: false, error: "INVALID_PLAYER" };
            }

            throw error;

        }

    }

    async _dbLeaveClub(clubId, userId) {

        if (!isUuid(clubId)) {
            return { ok: false, error: "CLUB_NOT_FOUND" };
        }

        return this._withTx(async (db) => {

            const { rows } = await db.query(
                `SELECT owner_id FROM clubs WHERE id = $1`,
                [clubId]);

            if (!rows.length) {
                return { ok: false, error: "CLUB_NOT_FOUND" };
            }

            if (!isUuid(userId) ||
                (await this._membershipOf(db, userId)) !== clubId) {
                return { ok: false, error: "NOT_A_MEMBER" };
            }

            if (rows[0].owner_id === userId) {
                return { ok: false, error: "OWNER_CANNOT_LEAVE" };
            }

            await db.query(
                `DELETE FROM club_members
                  WHERE club_id = $1 AND user_id = $2`,
                [clubId, userId]);

            return {
                ok: true,
                club: await this._fetchClub(db, clubId)
            };

        });

    }

    /** DB membership gate for chat: same errors as in-memory. */
    async _dbChatGate(clubId, userId) {

        if (!isUuid(clubId)) {
            return { ok: false, error: "CLUB_NOT_FOUND" };
        }

        const { rows } = await this.db.query(
            `SELECT id FROM clubs WHERE id = $1`, [clubId]);

        if (!rows.length) {
            return { ok: false, error: "CLUB_NOT_FOUND" };
        }

        if ((await this._membershipOf(this.db, userId)) !== clubId) {
            return { ok: false, error: "NOT_A_MEMBER" };
        }

        return null;

    }

    async _dbThrowChallenge(
        { fromClubId, toClubId, byUserId, format } = {}) {

        if (!isUuid(fromClubId) || !isUuid(toClubId)) {
            return { ok: false, error: "CLUB_NOT_FOUND" };
        }

        const { rows } = await this.db.query(
            `SELECT id FROM clubs WHERE id = ANY($1::uuid[])`,
            [[fromClubId, toClubId]]);

        if (rows.length < (fromClubId === toClubId ? 1 : 2)) {
            return { ok: false, error: "CLUB_NOT_FOUND" };
        }

        if (fromClubId === toClubId) {
            return { ok: false, error: "SAME_CLUB" };
        }

        if ((await this._membershipOf(this.db, byUserId)) !==
            fromClubId) {
            return { ok: false, error: "NOT_A_MEMBER" };
        }

        if (!CLUB_CHALLENGE_FORMATS.includes(format)) {
            return { ok: false, error: "INVALID_FORMAT" };
        }

        try {

            const inserted = await this.db.query(
                `INSERT INTO club_challenges
                     (from_club_id, to_club_id, format, by_user_id)
                 VALUES ($1, $2, $3, $4)
                 RETURNING id, from_club_id, to_club_id, format,
                           by_user_id, status, winner_club_id,
                           created_at`,
                [fromClubId, toClubId, format, byUserId]);

            return {
                ok: true,
                challenge: publicChallengeRow(inserted.rows[0])
            };

        } catch (error) {

            // The partial unique index: one open challenge
            // per pair, either direction.
            if (error && error.code === "23505") {
                return {
                    ok: false, error: "CHALLENGE_ALREADY_OPEN"
                };
            }

            throw error;

        }

    }

    async _dbListOpenChallenges(userId, { limit } = {}) {

        const clubId = await this._membershipOf(this.db, userId);

        if (!clubId) {
            return { ok: true, challenges: [], limit: 0 };
        }

        const bounded = Math.min(CLUB_CHALLENGE_LIST_MAX,
            Math.max(1, Number.parseInt(limit, 10) ||
                CLUB_CHALLENGE_LIST_MAX));

        // Same picked public shape as the in-memory list: no
        // byUserId, no fee, no wallet figure, no hidden point.
        const { rows } = await this.db.query(
            `SELECT c.id, c.from_club_id, f.name AS from_name,
                    c.to_club_id, t.name AS to_name, c.format,
                    c.status, c.winner_club_id, c.created_at
               FROM club_challenges c
               JOIN clubs f ON f.id = c.from_club_id
               JOIN clubs t ON t.id = c.to_club_id
              WHERE c.status = 'open'
                AND (c.from_club_id = $1 OR c.to_club_id = $1)
              ORDER BY c.created_at DESC, c.id DESC
              LIMIT $2`,
            [clubId, bounded]);

        return {
            ok: true,
            challenges: rows.map((c) => ({
                id: c.id,
                fromClubId: c.from_club_id,
                fromClubName: c.from_name,
                toClubId: c.to_club_id,
                toClubName: c.to_name,
                format: c.format,
                status: c.status,
                winnerClubId: c.winner_club_id ?? null,
                createdAt: c.created_at
            })),
            limit: bounded
        };

    }

    async _dbAcceptChallenge(challengeId, userId) {

        if (!isUuid(challengeId)) {
            return { ok: false, error: "CHALLENGE_NOT_FOUND" };
        }

        return this._withTx(async (db) => {

            const { rows } = await db.query(
                `SELECT id, from_club_id, to_club_id, format,
                        by_user_id, status, winner_club_id,
                        created_at
                   FROM club_challenges
                  WHERE id = $1 FOR UPDATE`,
                [challengeId]);

            if (!rows.length) {
                return { ok: false, error: "CHALLENGE_NOT_FOUND" };
            }

            const challenge = rows[0];

            if (challenge.status !== "open") {
                return { ok: false, error: "CHALLENGE_NOT_OPEN" };
            }

            if ((await this._membershipOf(db, userId)) !==
                challenge.to_club_id) {
                return { ok: false, error: "NOT_A_MEMBER" };
            }

            const updated = await db.query(
                `UPDATE club_challenges SET status = 'accepted'
                  WHERE id = $1
                  RETURNING id, from_club_id, to_club_id, format,
                            by_user_id, status, winner_club_id,
                            created_at`,
                [challengeId]);

            return {
                ok: true,
                challenge: publicChallengeRow(updated.rows[0])
            };

        });

    }

    async _dbRecordChallengeResult(challengeId, winnerClubId) {

        if (!isUuid(challengeId)) {
            return { ok: false, error: "CHALLENGE_NOT_FOUND" };
        }

        const outcome = await this._withTx(async (db) => {

            const { rows } = await db.query(
                `SELECT id, from_club_id, to_club_id, format,
                        by_user_id, status, winner_club_id,
                        created_at
                   FROM club_challenges
                  WHERE id = $1 FOR UPDATE`,
                [challengeId]);

            if (!rows.length) {
                return { ok: false, error: "CHALLENGE_NOT_FOUND" };
            }

            const challenge = rows[0];

            if (challenge.status !== "accepted") {
                return {
                    ok: false, error: "CHALLENGE_NOT_ACCEPTED"
                };
            }

            if (winnerClubId !== challenge.from_club_id &&
                winnerClubId !== challenge.to_club_id) {
                return { ok: false, error: "INVALID_WINNER" };
            }

            const names = await db.query(
                `SELECT id, name FROM clubs
                  WHERE id = ANY($1::uuid[])`,
                [[challenge.from_club_id, challenge.to_club_id]]);

            if (names.rows.length < 2) {
                return { ok: false, error: "CLUB_NOT_FOUND" };
            }

            const updated = await db.query(
                `UPDATE club_challenges
                    SET status = 'played', winner_club_id = $2
                  WHERE id = $1
                  RETURNING id, from_club_id, to_club_id, format,
                            by_user_id, status, winner_club_id,
                            created_at`,
                [challengeId, winnerClubId]);

            await db.query(
                `UPDATE clubs
                    SET matches = matches + 1,
                        wins = wins + CASE WHEN id = $3
                            THEN 1 ELSE 0 END
                  WHERE id IN ($1, $2)`,
                [challenge.from_club_id, challenge.to_club_id,
                    winnerClubId]);

            // Weekly league points (076): winner 100, loser
            // 25 for playing. Coins prize only, claimed after
            // the week ends - never USDT.
            const week = clubWeekStart(new Date());
            const loserClubId = winnerClubId ===
                challenge.from_club_id
                ? challenge.to_club_id : challenge.from_club_id;
            for (const [clubId, points, won] of [
                [winnerClubId, CLUB_LEAGUE_POINTS.win, 1],
                [loserClubId, CLUB_LEAGUE_POINTS.played, 0]
            ]) {
                await db.query(
                    `INSERT INTO club_weekly_points
                        (club_id, week_start, points, wins, matches)
                     VALUES ($1, $2, $3, $4, 1)
                     ON CONFLICT (club_id, week_start) DO UPDATE
                     SET points = club_weekly_points.points + $3,
                         wins = club_weekly_points.wins + $4,
                         matches = club_weekly_points.matches + 1`,
                    [clubId, week, points, won]);
            }

            const nameOf = (id) =>
                names.rows.find((r) => r.id === id).name;
            const loserId = winnerClubId ===
                challenge.from_club_id
                ? challenge.to_club_id : challenge.from_club_id;

            return {
                ok: true,
                challenge: publicChallengeRow(updated.rows[0]),
                line: `Club challenge: ${nameOf(winnerClubId)} ` +
                    `beat ${nameOf(loserId)} ` +
                    `(${challenge.format}).`
            };

        });

        if (!outcome.ok) {
            return outcome;
        }

        // System line in both clubs' chats, as in-memory.
        const { line, ...result } = outcome;
        await this._chatFor(result.challenge.fromClubId)
            .postSystemMessage(line);
        await this._chatFor(result.challenge.toClubId)
            .postSystemMessage(line);

        return result;

    }

    async _dbLeaderboard() {

        const { rows } = await this.db.query(
            `SELECT c.id AS "clubId", c.name, c.wins, c.matches,
                    count(m.user_id)::int AS members,
                    ${CLUB_MAX_MEMBERS}::int AS capacity,
                    COALESCE(p.points, 0)::int
                        AS "weeklyPoints"
               FROM clubs c
               LEFT JOIN club_members m ON m.club_id = c.id
               LEFT JOIN club_weekly_points p
                 ON p.club_id = c.id AND p.week_start = $1
              GROUP BY c.id, c.name, c.wins, c.matches,
                       c.created_at, p.points
              ORDER BY c.wins DESC, c.matches ASC, c.name ASC,
                       c.created_at ASC, c.id ASC`,
            [clubWeekStart()]);

        return rows;

    }

    /** Creates a club. Name 3-30 chars. Owner becomes a member. */
    createClub({ ownerId, name } = {}) {

        if (this.db) {
            return this._dbCreateClub({ ownerId, name });
        }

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
            createdAt: new Date()
        };

        this.clubs.set(club.id, club);
        this.membership.set(ownerId, club.id);

        return { ok: true, club: publicClub(club) };

    }

    getClub(clubId) {

        if (this.db) {
            return this._dbGetClub(clubId);
        }

        const club = this.clubs.get(clubId);

        return club ? { ok: true, club: publicClub(club) }
            : { ok: false, error: "CLUB_NOT_FOUND" };

    }

    /** The club a player belongs to, or null. */
    clubOf(userId) {

        if (this.db) {
            return this._dbClubOf(userId);
        }

        const clubId = this.membership.get(userId);

        if (!clubId) {
            return null;
        }

        const club = this.clubs.get(clubId);

        return club ? publicClub(club) : null;

    }

    joinClub(clubId, userId) {

        if (this.db) {
            return this._dbJoinClub(clubId, userId);
        }

        if (typeof userId !== "string" || userId === "") {
            return { ok: false, error: "INVALID_PLAYER" };
        }

        const club = this.clubs.get(clubId);

        if (!club) {
            return { ok: false, error: "CLUB_NOT_FOUND" };
        }

        const currentId = this.membership.get(userId);
        if (currentId === club.id) {
            return { ok: false, error: "ALREADY_IN_CLUB" };
        }
        const current = currentId
            ? this.clubs.get(currentId) : null;
        if (current && current.ownerId === userId) {
            return { ok: false, error: "OWNER_CANNOT_LEAVE" };
        }

        if (club.members.size >= CLUB_MAX_MEMBERS) {
            return { ok: false, error: "CLUB_FULL" };
        }

        if (current) current.members.delete(userId);
        club.members.set(userId, { role: "member", joinedAt: new Date() });
        this.membership.set(userId, club.id);

        return { ok: true, club: publicClub(club) };

    }

    leaveClub(clubId, userId) {

        if (this.db) {
            return this._dbLeaveClub(clubId, userId);
        }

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
     * The club-chat membership gate, shared by history,
     * posting and reporting: null when the player may use
     * this club's chat, else the refusal. Same errors on
     * the Postgres and in-memory paths.
     */
    async _chatGate(clubId, userId) {

        if (this.db) {
            return this._dbChatGate(clubId, userId);
        }

        const club = this.clubs.get(clubId);

        if (!club) {
            return { ok: false, error: "CLUB_NOT_FOUND" };
        }

        if (!club.members.has(userId)) {
            return { ok: false, error: "NOT_A_MEMBER" };
        }

        return null;

    }

    /**
     * Whether this player may use this club's chat - the
     * boolean form of _chatGate, for the socket room join
     * and the live hide announce's emit-time re-check
     * (Step 191). One gate, every path: history, post,
     * report, join and announce all judge membership here,
     * so they can never disagree. The boolean deliberately
     * collapses CLUB_NOT_FOUND and NOT_A_MEMBER - a socket
     * probing club ids learns nothing.
     */
    async canUseClubChat(clubId, userId) {
        if (typeof clubId !== "string" || clubId === "" ||
            !userId) {
            return false;
        }
        return (await this._chatGate(clubId, userId)) === null;
    }

    /**
     * Club chat history. Members only, and filtered per
     * viewer: messages from authors this member blocked
     * (chat_blocks, the Global Chat block list) are hidden
     * from this member only. System lines are never hidden.
     */
    async listChat(clubId, userId) {

        const refused = await this._chatGate(clubId, userId);
        if (refused) {
            return refused;
        }

        const recent = await this._chatFor(clubId)
            .listRecent({ viewerId: userId });

        return { ok: true, ...recent };

    }

    /** One club-chat message. Members only; ChatService rules. */
    async postChat(clubId, userId, text, nowMs = Date.now()) {

        const refused = await this._chatGate(clubId, userId);
        if (refused) {
            return refused;
        }

        const result = await this._chatFor(clubId).postMessage({
            userId, text, kind: "message", nowMs
        });

        // postMessage's authorUserId is internal (the
        // announce layer needs it to skip blocked viewers);
        // the club route spreads this result into the
        // response, so it must not ride along - no user id
        // crosses the wire in a chat payload. The route
        // announces the message live (Step 195) with the
        // token's subject as the internal author id.
        if (result && result.ok) {
            const { authorUserId, ...rest } = result;
            return rest;
        }

        return result;

    }

    /**
     * Report one club-chat message (Step 187). Members
     * only, and the gate runs first: a non-member gets
     * NOT_A_MEMBER whether or not the message id exists,
     * so the route cannot be used to probe a club's chat.
     * The rule itself is ChatService.reportMessage, the
     * Global Chat one - one report per reporter per
     * message (ALREADY_REPORTED), own messages refused
     * (CANNOT_REPORT_OWN), system lines refused
     * (CANNOT_REPORT), auto-hide at 3 distinct reporters -
     * over this club's in-memory store, so an id from
     * another club answers MESSAGE_NOT_FOUND. The wire
     * shape mirrors the Global report route: reportCount
     * and hidden. newlyHidden is returned for the route's
     * live announce only (Step 191, the Global pattern):
     * true exactly on the report that crosses the
     * threshold, and the route strips it before answering,
     * so it never crosses the wire.
     */
    async reportChatMessage(clubId, userId, messageId, reason) {

        const refused = await this._chatGate(clubId, userId);
        if (refused) {
            return refused;
        }

        const result = await this._chatFor(clubId)
            .reportMessage({
                reporterId: userId,
                messageId,
                reason
            });

        if (!result.ok) {
            return result;
        }

        return {
            ok: true,
            reportCount: result.reportCount,
            hidden: result.hidden,
            newlyHidden: Boolean(result.newlyHidden)
        };

    }

    /**
     * Platform-admin read-only review queue, club half
     * (Step 201): reported messages across every club
     * chat this process holds (or, Step 209, the one
     * club named by clubId), shaped and ordered exactly
     * like the Global queue (reportedMessageShape /
     * compareReportedMessages) and bounded by the same
     * clamped limit. PLATFORM_ADMIN only - the route
     * guards it; this method trusts its caller. No club
     * chat yet (or a store without the review read)
     * answers empty - fail-closed, never invented rows.
     * Ephemeral: reports live in the per-club in-memory
     * stores and are lost on restart, like club history.
     */
    async listReportedChatMessages(
            { limit, fetchLimit, clubId: clubIdFilter = null } = {}) {
        const bounded = fetchLimit === undefined
            ? normalizeReportReviewLimit(limit)
            : normalizeReportReviewFetchLimit(fetchLimit);
        // Step 209: per-club filter, applied HERE, before
        // the bounded slice - filtering after the slice
        // would let other clubs' rows consume the fetch
        // probe and break paging/hasMore exactness for
        // the filtered club. Only the named club's store
        // is read at all. The route passes an already
        // normalised UUID (or null for all clubs); the
        // compare is case-insensitive so a direct caller
        // with an upper-case copy still matches, and a
        // value matching no club answers empty.
        const wanted = clubIdFilter === null ||
                clubIdFilter === undefined ||
                clubIdFilter === ""
            ? null
            : String(clubIdFilter).trim().toLowerCase();
        const reports = [];
        for (const [clubId, chat] of this.chats.entries()) {
            if (wanted !== null &&
                    String(clubId).toLowerCase() !== wanted) {
                continue;
            }
            const store = chat && chat.store;
            if (!store ||
                    typeof store.listReportedMessages !==
                        "function") {
                continue;
            }
            const rows = await store.listReportedMessages();
            for (const row of rows) {
                reports.push(reportedMessageShape(
                    row, { scope: "club", clubId }));
            }
        }
        reports.sort(compareReportedMessages);
        return {
            reports: reports.slice(0, bounded),
            limit: bounded
        };
    }

    /**
     * Clubs that currently have reported messages, for the
     * Step 211 admin picker: one allowlisted row per club
     * { clubId, label, reportCount, reportedMessageCount }.
     * reportCount is the total distinct-reporter reports
     * across that club's reported messages;
     * reportedMessageCount is how many messages carry at
     * least one. Label is the club name when known
     * (in-memory club map, else the clubs table), else a
     * short-id label. No reporter/author id, no message
     * body/reason. PLATFORM_ADMIN only - the route guards
     * it; this method trusts its caller. Ephemeral like
     * the reports themselves. Sorted most reports first,
     * then label; bounded to 100 clubs.
     */
    async listReportedChatClubs() {
        const totals = [];
        for (const [clubId, chat] of this.chats.entries()) {
            const store = chat && chat.store;
            if (!store ||
                    typeof store.listReportedMessages !==
                        "function") {
                continue;
            }
            const rows = await store.listReportedMessages();
            if (!rows || rows.length === 0) {
                continue;
            }
            let reportCount = 0;
            for (const row of rows) {
                const n = Number(row && row.report_count);
                reportCount += Number.isFinite(n) && n > 0
                    ? Math.floor(n) : 0;
            }
            if (reportCount === 0) {
                continue;
            }
            totals.push({
                clubId: String(clubId),
                reportCount,
                reportedMessageCount: rows.length
            });
        }
        const names = new Map();
        for (const entry of totals) {
            const club = this.clubs.get(entry.clubId);
            if (club && typeof club.name === "string" &&
                    club.name.trim() !== "") {
                names.set(entry.clubId, club.name.trim());
            }
        }
        const missing = totals
            .map((e) => e.clubId)
            .filter((id) => !names.has(id) && isUuid(id));
        if (this.db && missing.length > 0) {
            const { rows } = await this.db.query(
                `SELECT id, name FROM clubs
                  WHERE id = ANY($1::uuid[])`, [missing]);
            for (const row of rows || []) {
                if (row && typeof row.name === "string" &&
                        row.name.trim() !== "") {
                    names.set(String(row.id),
                        row.name.trim());
                }
            }
        }
        const clubs = totals.map((entry) => ({
            clubId: entry.clubId,
            label: names.get(entry.clubId) ||
                `Club ${entry.clubId.slice(0, 8)}`,
            reportCount: entry.reportCount,
            reportedMessageCount:
                entry.reportedMessageCount
        }));
        clubs.sort((a, b) =>
            b.reportCount - a.reportCount ||
            b.reportedMessageCount -
                a.reportedMessageCount ||
            a.label.localeCompare(b.label) ||
            a.clubId.localeCompare(b.clubId));
        return { clubs: clubs.slice(0, 100) };
    }

    /**
     * Throws a club vs club challenge. Any member may throw it
     * in v1; the other club accepts, and the result is recorded
     * by recordChallengeResult. No entry fee in v1 - a paid
     * club challenge needs the escrow rules from plan §3 first.
     */
    throwChallenge({ fromClubId, toClubId, byUserId, format } = {}) {

        if (this.db) {
            return this._dbThrowChallenge(
                { fromClubId, toClubId, byUserId, format });
        }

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

        if (this.db) {
            return this._dbListOpenChallenges(userId, { limit });
        }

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

        if (this.db) {
            return this._dbAcceptChallenge(challengeId, userId);
        }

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

        if (this.db) {
            return this._dbRecordChallengeResult(
                challengeId, winnerClubId);
        }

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

        await this._chatFor(from.id).postSystemMessage(line);
        await this._chatFor(to.id).postSystemMessage(line);

        return { ok: true, challenge: { ...challenge } };

    }

    // ========================================================
    // CLUB HUB (Wave 24-B): roles, search, league, gifts
    // ========================================================

    /** Promote/demote a member. Leader/Co-Leader only. */
    async setMemberRole(clubId, actorId, targetId, role) {
        if (!CLUB_ROLES.includes(role) || role === "owner") {
            return { ok: false, error: "INVALID_ROLE" };
        }
        if (actorId === targetId) {
            return { ok: false, error: "CANNOT_CHANGE_OWN_ROLE" };
        }
        if (this.db) {
            if (!isUuid(clubId)) {
                return { ok: false, error: "CLUB_NOT_FOUND" };
            }
            return this._withTx(async (db) => {
                const { rows } = await db.query(
                    `SELECT user_id, role FROM club_members
                      WHERE club_id = $1 AND user_id IN ($2, $3)`,
                    [clubId, actorId, targetId]);
                const actor = rows.find((r) => r.user_id === actorId);
                const target = rows.find((r) => r.user_id === targetId);
                if (!actor || !target) {
                    return { ok: false, error: "NOT_A_MEMBER" };
                }
                if (!canSetRole(actor.role, target.role, role)) {
                    return { ok: false, error: "FORBIDDEN_ROLE" };
                }
                await db.query(
                    `UPDATE club_members SET role = $3
                      WHERE club_id = $1 AND user_id = $2`,
                    [clubId, targetId, role]);
                return { ok: true, club: await this._fetchClub(db, clubId) };
            });
        }
        const club = this.clubs.get(clubId);
        if (!club) return { ok: false, error: "CLUB_NOT_FOUND" };
        const actor = club.members.get(actorId);
        const target = club.members.get(targetId);
        if (!actor || !target) {
            return { ok: false, error: "NOT_A_MEMBER" };
        }
        if (!canSetRole(actor.role, target.role, role)) {
            return { ok: false, error: "FORBIDDEN_ROLE" };
        }
        target.role = role;
        return { ok: true, club: publicClub(club) };
    }

    /** Kick a lower-ranked member (Officer and above). */
    async kickMember(clubId, actorId, targetId) {
        if (actorId === targetId) {
            return { ok: false, error: "CANNOT_KICK_SELF" };
        }
        if (this.db) {
            if (!isUuid(clubId)) {
                return { ok: false, error: "CLUB_NOT_FOUND" };
            }
            return this._withTx(async (db) => {
                const { rows } = await db.query(
                    `SELECT user_id, role FROM club_members
                      WHERE club_id = $1 AND user_id IN ($2, $3)`,
                    [clubId, actorId, targetId]);
                const actor = rows.find((r) => r.user_id === actorId);
                const target = rows.find((r) => r.user_id === targetId);
                if (!actor || !target) {
                    return { ok: false, error: "NOT_A_MEMBER" };
                }
                if (!canKick(actor.role, target.role)) {
                    return { ok: false, error: "FORBIDDEN_ROLE" };
                }
                await db.query(
                    `DELETE FROM club_members
                      WHERE club_id = $1 AND user_id = $2`,
                    [clubId, targetId]);
                return { ok: true, club: await this._fetchClub(db, clubId) };
            });
        }
        const club = this.clubs.get(clubId);
        if (!club) return { ok: false, error: "CLUB_NOT_FOUND" };
        const actor = club.members.get(actorId);
        const target = club.members.get(targetId);
        if (!actor || !target) {
            return { ok: false, error: "NOT_A_MEMBER" };
        }
        if (!canKick(actor.role, target.role)) {
            return { ok: false, error: "FORBIDDEN_ROLE" };
        }
        club.members.delete(targetId);
        this.membership.delete(targetId);
        return { ok: true, club: publicClub(club) };
    }

    /** Find Clubs: name search; empty query = recommended. */
    async searchClubs(query = "") {
        const q = typeof query === "string"
            ? query.trim().slice(0, 30) : "";
        if (this.db) {
            const { rows } = await this.db.query(
                `SELECT c.id AS "clubId", c.name, c.wins, c.matches,
                        count(m.user_id)::int AS members,
                        ${CLUB_MAX_MEMBERS}::int AS capacity,
                        COALESCE(p.points, 0)::int
                            AS "weeklyPoints"
                   FROM clubs c
                   LEFT JOIN club_members m ON m.club_id = c.id
                   LEFT JOIN club_weekly_points p
                     ON p.club_id = c.id
                    AND p.week_start = $2
                  WHERE ($1 = '' OR c.name ILIKE '%' || $1 || '%')
                  GROUP BY c.id, c.name, c.wins, c.matches,
                           c.created_at, p.points
                  ORDER BY c.wins DESC, c.matches ASC, c.name ASC
                  LIMIT 50`,
                [q, clubWeekStart()]);
            return { ok: true, clubs: rows };
        }
        const all = await this.leaderboard();
        return { ok: true, clubs: q
            ? all.filter((c) => c.name.toLowerCase()
                .includes(q.toLowerCase()))
            : all };
    }

    /**
     * This week's club league (Coins prize, top 3). DB only:
     * points are recorded on club-challenge results.
     */
    async weeklyLeague(now = new Date()) {
        const weekStart = clubWeekStart(now);
        const base = {
            ok: true,
            weekStart,
            weekEnd: clubWeekEnd(weekStart),
            prizesCoins: [...CLUB_LEAGUE_PRIZES],
            pointsRule: { ...CLUB_LEAGUE_POINTS }
        };
        if (!this.db) {
            return { ...base, entries: [], unavailable: true };
        }
        const { rows } = await this.db.query(
            `SELECT c.id AS "clubId", c.name,
                    p.points, p.wins, p.matches,
                    count(m.user_id)::int AS members
               FROM club_weekly_points p
               JOIN clubs c ON c.id = p.club_id
               LEFT JOIN club_members m ON m.club_id = c.id
              WHERE p.week_start = $1
              GROUP BY c.id, c.name, p.points, p.wins, p.matches
              ORDER BY p.points DESC, p.wins DESC, c.name ASC
              LIMIT 50`,
            [weekStart]);
        return { ...base, entries: rows.map((r, i) => ({
            place: i + 1, ...r })) };
    }

    /**
     * Claim last week's Coins prize (top-3 club members).
     * One claim per player per week, enforced by the PK.
     */
    async claimLeaguePrize(userId, now = new Date()) {
        if (!this.db || !isUuid(userId)) {
            return { ok: false, error: "UNAVAILABLE" };
        }
        const thisWeek = clubWeekStart(now);
        const last = new Date(`${thisWeek}T00:00:00Z`);
        last.setUTCDate(last.getUTCDate() - 7);
        const weekStart = last.toISOString().slice(0, 10);
        return this._withTx(async (db) => {
            const mine = await db.query(
                `SELECT club_id FROM club_members WHERE user_id = $1`,
                [userId]);
            if (!mine.rows.length) {
                return { ok: false, error: "NOT_A_MEMBER" };
            }
            const clubId = mine.rows[0].club_id;
            const { rows } = await db.query(
                `SELECT club_id, points FROM club_weekly_points
                  WHERE week_start = $1 AND points > 0
                  ORDER BY points DESC, wins DESC, club_id ASC
                  LIMIT 3`,
                [weekStart]);
            const place = rows.findIndex(
                (r) => r.club_id === clubId) + 1;
            if (place === 0) {
                return { ok: false, error: "NO_PRIZE",
                    weekStart };
            }
            const coins = CLUB_LEAGUE_PRIZES[place - 1];
            const inserted = await db.query(
                `INSERT INTO club_league_claims
                    (week_start, user_id, club_id, place, coins)
                 VALUES ($1, $2, $3, $4, $5)
                 ON CONFLICT (week_start, user_id) DO NOTHING
                 RETURNING week_start`,
                [weekStart, userId, clubId, place, coins]);
            if (!inserted.rows.length) {
                return { ok: false, error: "ALREADY_CLAIMED",
                    weekStart, place, coins };
            }
            const earned = await CoinsService.earn(
                db, userId, coins, "CLUB_LEAGUE", clubId);
            if (!earned.ok) {
                throw new Error("club league coins failed");
            }
            return { ok: true, weekStart, place, coins,
                balance: earned.coins };
        });
    }

    /** Ask the club for a Coins gift (4h cooldown, one open). */
    async requestGift(clubId, userId, now = new Date()) {
        if (!this.db || !isUuid(clubId) || !isUuid(userId)) {
            return { ok: false, error: "UNAVAILABLE" };
        }
        return this._withTx(async (db) => {
            const member = await db.query(
                `SELECT 1 FROM club_members
                  WHERE club_id = $1 AND user_id = $2`,
                [clubId, userId]);
            if (!member.rows.length) {
                return { ok: false, error: "NOT_A_MEMBER" };
            }
            const recent = await db.query(
                `SELECT created_at FROM club_gift_requests
                  WHERE user_id = $1
                  ORDER BY created_at DESC LIMIT 1`,
                [userId]);
            if (recent.rows.length) {
                const ageMs = now.getTime() -
                    new Date(recent.rows[0].created_at).getTime();
                if (ageMs < CLUB_GIFT_COOLDOWN_HOURS * 3600e3) {
                    return { ok: false, error: "GIFT_COOLDOWN",
                        retryAfterHours: CLUB_GIFT_COOLDOWN_HOURS };
                }
            }
            const { rows } = await db.query(
                `INSERT INTO club_gift_requests
                    (club_id, user_id, coins)
                 VALUES ($1, $2, $3)
                 RETURNING id, club_id, user_id, coins, status,
                           created_at`,
                [clubId, userId, CLUB_GIFT_COINS]);
            return { ok: true, request: rows[0] };
        });
    }

    /** Open gift requests in my club (chat-feed cards). */
    async listGiftRequests(clubId, userId) {
        if (!this.db || !isUuid(clubId)) {
            return { ok: false, error: "UNAVAILABLE" };
        }
        const member = await this.db.query(
            `SELECT 1 FROM club_members
              WHERE club_id = $1 AND user_id = $2`,
            [clubId, userId]);
        if (!member.rows.length) {
            return { ok: false, error: "NOT_A_MEMBER" };
        }
        const { rows } = await this.db.query(
            `SELECT g.id, g.club_id AS "clubId",
                    g.user_id AS "userId", u.username,
                    g.coins, g.status, g.created_at AS "createdAt"
               FROM club_gift_requests g
               LEFT JOIN users u ON u.id = g.user_id
              WHERE g.club_id = $1 AND g.status = 'open'
              ORDER BY g.created_at ASC LIMIT 50`,
            [clubId]);
        return { ok: true, requests: rows };
    }

    /**
     * Donate: transfers CLUB_GIFT_COINS from donor to
     * requester (Coins only). Insufficient Coins leaves the
     * request open.
     */
    async donateGift(requestId, donorId) {
        if (!this.db || !isUuid(requestId) || !isUuid(donorId)) {
            return { ok: false, error: "UNAVAILABLE" };
        }
        return this._withTx(async (db) => {
            const { rows } = await db.query(
                `SELECT id, club_id, user_id, coins, status
                   FROM club_gift_requests
                  WHERE id = $1 FOR UPDATE`,
                [requestId]);
            if (!rows.length || rows[0].status !== "open") {
                return { ok: false, error: "GIFT_NOT_OPEN" };
            }
            const req = rows[0];
            if (req.user_id === donorId) {
                return { ok: false, error: "CANNOT_DONATE_TO_SELF" };
            }
            const member = await db.query(
                `SELECT 1 FROM club_members
                  WHERE club_id = $1 AND user_id = $2`,
                [req.club_id, donorId]);
            if (!member.rows.length) {
                return { ok: false, error: "NOT_A_MEMBER" };
            }
            const spent = await CoinsService.spendAmount(
                db, donorId, req.coins, "CLUB_GIFT", req.id);
            if (!spent.ok) {
                return { ok: false, error: spent.error };
            }
            const earned = await CoinsService.earn(
                db, req.user_id, req.coins, "CLUB_GIFT", req.id);
            if (!earned.ok) {
                throw new Error("club gift earn failed");
            }
            await db.query(
                `UPDATE club_gift_requests
                    SET status = 'fulfilled', fulfilled_by = $2,
                        fulfilled_at = now()
                  WHERE id = $1`,
                [req.id, donorId]);
            return { ok: true, coins: req.coins,
                donorBalance: spent.coins };
        });
    }

    /** Clubs by wins, then fewest matches, then name. */
    leaderboard() {

        if (this.db) {
            return this._dbLeaderboard();
        }

        return [...this.clubs.values()]
            .map((club) => ({
                clubId: club.id,
                name: club.name,
                wins: club.wins,
                matches: club.matches,
                members: club.members.size,
                capacity: CLUB_MAX_MEMBERS,
                weeklyPoints: 0
            }))
            .sort((a, b) =>
                (b.wins - a.wins) ||
                (a.matches - b.matches) ||
                a.name.localeCompare(b.name));

    }

}
