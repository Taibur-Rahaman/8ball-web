// ============================================================
// BOT MATCHMAKING (2026-12-13) — plan §6 / §7 / §8 / §8b / §10
// ============================================================
//
// The wiring WS3 left open: a bot fills a 1v1 queue that has
// waited with no real opponent, the bot actually gets a seat,
// and the match is closed money-free when the local game ends.
//
// ---- PAID STAKES: PRACTICE ONLY (the limit, stated plainly) ----
//
// A paid bot match cannot be built on this code without a house
// bankroll. MatchSettlementService.settleMatch() requires exactly
// two LOCKED escrows and two wallets; a bot has no wallet and
// stakes nothing, so there is no second escrow. Any payout above
// the player's own stake would create money from nothing
// (wallets + platform_fees + escrows = deposits). So this module
// fills ONLY entry_fee = 0 (Practice) matches and REFUSES any
// paid fill ("PAID_BOT_FILL_NOT_SUPPORTED"). Paid bot matches
// need Sir's decision on a house-funded bot stake first — see
// hidden_files/bot-matchmaking-summary.md.
//
// ---- WHEN A FILL HAPPENS (never instant) ----
//
// join1v1's practice branch creates the WAITING match and seats
// the human; it never fills on the first call. A sweeper
// (server.js, next to the stale-match reaper) fills WAITING
// practice matches that have aged past BOT_FILL_WAIT_MS
// (co-founder decision 11, 13 Dec 2026: no peak hours — fills
// at any hour; only auto-match OFF refuses, checked in the
// fill itself). The 30s wait is deliberate: a real opponent who
// queues in that window pairs instead — except practice never
// pairs humans (see below), so the wait is really the "not
// instantly a bot" guarantee.
//
// ---- WHY PRACTICE NEVER PAIRS HUMANS ----
//
// Two humans at 0 USDT would play a networked match whose game
// over has no money-free close: settleMatch() throws without
// exactly two escrows, so both players would strand at the
// result screen. Until settlement grows a 0-fee branch, the
// practice queue fills with a bot only. Recorded as an honest
// limit, not hidden.
//
// ---- HOW A BOT MATCH IS PLAYED ----
//
// The match row goes WAITING -> PLAYING at fill time and the bot
// seat is inserted READY (bots never no-show, so there is no
// ready handshake to wait on). The game itself is played
// LOCALLY on the human's client (src/game3d/bots/BotMatch.js,
// the PracticeMatch pattern): the server never simulates a bot
// turn and no poolGames entry exists, so the shot clock, the
// disconnect grace and the abandonment sweep — all poolGames /
// left_at driven — never touch a bot match. At game over the
// client reports the winner (socket botMatch:result) and
// finishBotMatch() closes the row FINISHED with WINNER/LOSER
// seats. No wallet, no escrow, no platform fee is ever touched:
// finishBotMatch refuses any match that has an escrow row.
//
// ---- THE HIDDEN POINT NEVER LEAVES THE SERVER ----
//
// The assignment (level + band) is computed here from the
// player's practice-band skill row; the client payload is built
// by publicBotOpponent(), an allowlist — the level enum is the
// only AI value the client ever sees. The audit log records the
// band and level, never the point.
//
// ---- IN-MEMORY STATE, SAME HONESTY AS WS3 ----
//
// The registry (matchId -> fill) and the audit log live in this
// process only. A restart loses them; a bot match filled before
// one keeps its PLAYING row and its bot seat, and finishBotMatch
// then refuses it (NOT_A_BOT_MATCH). That residue - and the same
// row left by a player who simply leaves mid-game - is closed
// money-free by sweepStaleBotMatches() below (Wave 11,
// 2026-12-15; bounded batch + activity heartbeat, Step 175,
// 2026-12-18), which identifies a bot match from the database
// alone and so works after a restart too. While a game is live
// the client heartbeats (botMatch:activity ->
// touchBotMatchActivity), so last_activity_at measures idleness
// rather than match age and a long game is never swept from
// under its player. The audit log is capped at 10,000 entries
// by its own module.

import { createHash } from "node:crypto";

import { assignBotForPlayer } from "./botAssignment.js";
import { botAuditLog as sharedBotAuditLog } from "./botAuditLog.js";
import { isAutoMatchEnabled } from "../services/SkillPointService.js";
import { generateBotIdentity, BOT_PERSONAS } from "../../src/game3d/bots/botPersonas.js";
import { createWinRatioController } from "../../src/game3d/bots/winRatioController.js";
// Co-founder decision #8: the AI win-target bands are
// backend-configurable. They are read here, server-side only,
// at fill time; the client payload below never carries them
// (decision #9).
import { readAiWinTargetBands } from "../services/PlatformConfigService.js";
// Partner accounts (section 8, disabled-first): the
// win-target override applies ONLY vs an AI/bot fill, and
// this practice fill is the one bot fill that exists. Null
// while the program is disabled / nobody is marked, so the
// assignment below is today's exactly. Importing the
// service is pool-free (it takes db as an argument), so
// this module stays importable by pure tests.
import {
    effectiveWinTarget,
    recordInfluencerMatch
} from "../services/InfluencerService.js";

/** A queued practice match waits at least this long before a bot may fill it. */
export const BOT_FILL_WAIT_MS = 30_000;

/** How often server.js sweeps for fillable practice matches. */
export const BOT_FILL_SWEEP_MS = 15_000;

/**
 * How long a PLAYING bot match may go with no activity before
 * the stale cleanup closes it. This MIRRORS
 * STRANDED_MATCH_TIMEOUT_MS in MatchAbandonmentService (30
 * minutes - the existing threshold for "no gameplay progress at
 * all, refunding/closing is safer than waiting"); it is not a
 * new product threshold. It is restated here rather than
 * imported because that service pulls in the shared pool and
 * the settlement path, and this module must stay importable by
 * pure tests. server.js passes the abandonment constant itself
 * as staleAfterMs, so production has one definition; this
 * default only serves direct callers and tests.
 */
export const BOT_MATCH_STALE_AFTER_MS = 30 * 60 * 1000;

/**
 * Most stale bot matches one sweep tick closes (Step 175,
 * 2026-12-18). The Wave 11 sweep was unbounded: after a restart
 * or a long outage every stale row was closed sequentially in
 * one tick, holding the bot-fill timer's overlap guard and
 * stalling fills behind residue cleanup. Fifty closes per
 * BOT_FILL_SWEEP_MS (15 s) tick drains a backlog at 200/minute,
 * oldest first, while one tick stays a bounded amount of work
 * (one small transaction per row). Residue has no money in it,
 * so draining over a few ticks costs nothing.
 */
export const BOT_STALE_CLEANUP_BATCH_LIMIT = 50;

/**
 * Activity heartbeat cadence for a live bot match (Step 175,
 * 2026-12-18). last_activity_at is set at fill time and a local
 * game resolves no server shot, so without a heartbeat it never
 * advances: the stale window then measures match AGE, not
 * idleness - exactly what migration 006 warns started_at cannot
 * distinguish - and a game still being played past 30 minutes
 * (30 s shot clock, many turns, bot think delays) would be
 * cancelled under its player and its result report refused.
 * The client heartbeats at this cadence while the game is live
 * (src/game3d/bots/BotMatch.js mirrors the constant; a Wave 11
 * test pins the two equal) and touchBotMatchActivity() advances
 * last_activity_at at most once per interval, so one live match
 * costs at most one small UPDATE a minute and its activity is
 * never more than ~a minute old - far inside the 30-minute
 * stale window. A player who leaves stops heartbeating, and
 * the row ages out on the same window as before.
 */
export const BOT_MATCH_ACTIVITY_INTERVAL_MS = 60_000;

/** Registry cap: oldest finished entries are dropped first. */
export const BOT_REGISTRY_MAX_ENTRIES = 1000;

const UUID_RE =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** First 4 bytes of a SHA-1, as a positive integer seed. */
export function seedFromString(value) {
    const hex = createHash("sha1").update(String(value)).digest("hex");
    return parseInt(hex.slice(0, 8), 16);
}

/**
 * The bot seat's user id: a deterministic UUID derived from the
 * bot id + match id, so the same fill always maps to the same
 * seat and the audit log can name it. It is NOT a users row —
 * match_players.user_id deliberately has no foreign key to users
 * (migration 002), so a synthetic seat id is legal there; every
 * read that joins users (MatchService.getPlayers) simply drops
 * the bot seat, which is why the fill returns the bot's public
 * identity alongside the match instead of relying on that join.
 */
export function botSeatUserId(botId, matchId) {
    const hash = createHash("sha1")
        .update(`8ball-bot-seat:${botId}:${matchId}`)
        .digest("hex");
    const variant = ((parseInt(hash.slice(16, 18), 16) & 0x3f) | 0x80)
        .toString(16).padStart(2, "0");
    return `${hash.slice(0, 8)}-${hash.slice(8, 12)}-5${hash.slice(13, 16)}-` +
        `${variant}${hash.slice(18, 20)}-${hash.slice(20, 32)}`;
}

/**
 * The client-facing bot opponent: an allowlist, built by hand.
 * The level enum crosses the wire only so the client can play
 * the match locally; it is never displayed (co-founder
 * decision 9). Never the hidden point, never the point band,
 * never the assignment source.
 */
/**
 * Step459C: Human Model (PRO) is disclosed-Practice-only.
 * A free bot fill presents a named opponent, so the level
 * that crosses the wire - and the level the audit records
 * as played - is capped at HARD, however strong the
 * hidden-point assignment or win-ratio nudge was.
 */
export function botFillLevel(level) {
    // Step460C: canonicalise before capping - a forged or
    // legacy "pro" / " PRO " / "MODEL_PRO" crossed the wire
    // and landed in the audit verbatim (downstream it played
    // weak, never Human Model, but the record lied). Known
    // levels normalise; unknown values pass through for the
    // caller to refuse, never silently upgraded.
    if (typeof level !== "string") return level;
    const norm = level.trim().toUpperCase()
        .replace(/^MODEL_/, "");
    if (norm === "PRO") return "HARD";
    if (norm === "EASY" || norm === "MEDIUM" ||
            norm === "HARD") {
        return norm;
    }
    return level;
}

export function publicBotOpponent(assignment, identity, { aiLevel } = {}) {
    return {
        botId: identity.botId,
        username: identity.username,
        avatar: { style: identity.avatar.style, seed: identity.avatar.seed },
        bio: identity.profile.bio,
        tier: identity.profile.tier,
        rank: identity.profile.rank,
        trophies: identity.trophies,
        wins: identity.wins,
        losses: identity.losses,
        matches: identity.matches,
        persona: identity.persona,
        aiLevel: botFillLevel(aiLevel || assignment.level)
    };
}

/** The server's single bot-match registry (matchId -> fill). */
export function createBotMatchRegistry({ maxEntries = BOT_REGISTRY_MAX_ENTRIES } = {}) {
    const byMatch = new Map();
    return {
        get(matchId) { return byMatch.get(matchId) || null; },
        has(matchId) { return byMatch.has(matchId); },
        set(matchId, entry) {
            byMatch.set(matchId, entry);
            while (byMatch.size > maxEntries) {
                // Oldest first; finished entries go before live ones.
                const finished = [...byMatch.entries()]
                    .find(([, e]) => e.status === "FINISHED");
                byMatch.delete(finished ? finished[0] : byMatch.keys().next().value);
            }
            return entry;
        },
        count() { return byMatch.size; }
    };
}

export const botMatchRegistry = createBotMatchRegistry();

// ---- internal reads (before BEGIN: a failed read inside a
// transaction would poison it) ----

async function readHumanSeat(pool, matchId) {
    const result = await pool.query(
        `
        SELECT user_id, seat_number, status
        FROM match_players
        WHERE match_id = $1
        ORDER BY seat_number ASC
        `,
        [matchId]
    );
    return result.rows;
}

async function readPracticeSkillRow(pool, userId) {
    try {
        const result = await pool.query(
            `
            SELECT hidden_point, stake_band
            FROM player_skill_points
            WHERE user_id = $1 AND stake_band = 'practice'
            `,
            [userId]
        );
        return result.rows.length > 0 ? result.rows[0] : null;
    } catch {
        // Migration 050 not applied yet (or any other read error):
        // no row, so the assignment falls back to rating/tier.
        // Never throws the fill for a missing table.
        return null;
    }
}

async function readPlayerRating(pool, userId) {
    try {
        const result = await pool.query(
            `SELECT rating FROM users WHERE id = $1`,
            [userId]
        );
        if (result.rows.length === 0) return null;
        const rating = Number(result.rows[0].rating);
        return Number.isFinite(rating) ? rating : null;
    } catch {
        return null;
    }
}

// ---- the fill ----

/**
 * Fill one WAITING practice match with a bot.
 *
 * @param {object} pool - pg Pool (server.js passes pgPool; tests
 *   pass a scratch pool). Only .query()/.connect() are used.
 * @param {object} opts
 * @param {string} opts.matchId
 * @param {number} [opts.now] - ms epoch (default Date.now()).
 *   livePlayers / tierLivePlayers are still accepted for call
 *   compatibility and deliberately ignored (decision 11: fill
 *   behaviour never depends on hour or lobby size).
 * @param {object} [opts.auditLog] - default the shared log.
 * @param {object} [opts.registry] - default the shared registry.
 * @returns {Promise<object>} { ok, match?, bot?, humanUserId?,
 *   reason? } — refusals never write.
 */
export async function fillWaitingMatchWithBot(pool, {
    matchId,
    now = Date.now(),
    livePlayers = 0,
    tierLivePlayers = 0,
    auditLog = sharedBotAuditLog,
    registry = botMatchRegistry
} = {}) {
    if (typeof matchId !== "string" || !UUID_RE.test(matchId)) {
        return { ok: false, reason: "NOT_A_MATCH_ID" };
    }

    if (registry.has(matchId)) {
        return { ok: false, reason: "ALREADY_FILLED" };
    }

    const matchResult = await pool.query(
        `
        SELECT id, mode, status, entry_fee, tournament_id, created_at
        FROM matches
        WHERE id = $1
        `,
        [matchId]
    );

    if (matchResult.rows.length === 0) {
        return { ok: false, reason: "NOT_FOUND" };
    }

    const match = matchResult.rows[0];

    if (match.mode !== "1V1") return { ok: false, reason: "NOT_1V1" };
    if (match.status !== "WAITING") return { ok: false, reason: "NOT_WAITING" };
    if (match.tournament_id !== null && match.tournament_id !== undefined) {
        return { ok: false, reason: "TOURNAMENT_MATCH" };
    }
    if (Number(match.entry_fee) !== 0) {
        // Paid bot matches need a house bankroll first (see the
        // header). Refused explicitly, never silently queued.
        return { ok: false, reason: "PAID_BOT_FILL_NOT_SUPPORTED" };
    }
    if (new Date(match.created_at).getTime() > now - BOT_FILL_WAIT_MS) {
        return { ok: false, reason: "TOO_SOON" };
    }

    const seats = await readHumanSeat(pool, matchId);
    if (seats.length !== 1 || seats[0].seat_number !== 1 || seats[0].status !== "JOINED") {
        return { ok: false, reason: "NOT_ONE_WAITING_HUMAN" };
    }
    const humanUserId = seats[0].user_id;

    // Auto-match OFF means random matching only: the player wants
    // challenges / friends / chosen matches. Same gate as
    // join1v1, same default-ON-when-unreadable rule.
    if (!(await isAutoMatchEnabled(pool, humanUserId))) {
        return { ok: false, reason: "AUTO_MATCH_OFF" };
    }

    const skillRow = await readPracticeSkillRow(pool, humanUserId);
    const rating = await readPlayerRating(pool, humanUserId);

    // Configured win-target bands (decision #8), read at fill
    // time. A config read failure never blocks a fill: the
    // defaults in hiddenPoint.js stand.
    let winTargetBands = null;
    try {
        winTargetBands = await readAiWinTargetBands(pool);
    } catch {
        winTargetBands = null;
    }

    // Partner override (section 8): when every gate is green
    // the override band replaces every stake band for this
    // fill. A read failure keeps the normal bands - a fill
    // is never blocked by the partner program, and the
    // override can never apply vs a real player because
    // this path only ever seats a bot.
    let partnerOverride = null;
    try {
        const boost = await effectiveWinTarget(
            pool, humanUserId, { opponentKind: "BOT" });
        if (boost && boost.override) {
            partnerOverride = boost.override;
            winTargetBands = Object.fromEntries(
                ["PRACTICE", "BRONZE", "SILVER", "GOLD",
                 "DIAMOND"].map((id) =>
                    [id, { ...partnerOverride }]));
        }
    } catch {
        partnerOverride = null;
    }

    const assignment = assignBotForPlayer({
        skillRow, rating, tier: null, stakeUsdt: 0, winTargetBands
    });
    const band = assignment.band;

    // §8b: nudge the NEXT match from the player's recent bot
    // results (last 15, this player only). Under 5 recorded
    // matches the controller holds; the nudge is one step,
    // clamped to the point band's floor/ceiling, and never
    // pre-decides this match — the bot still has to pot balls.
    let aiLevel = assignment.level;
    let nudge = 0;
    try {
        const controller = createWinRatioController({
            stakeUsdt: 0, winTargetBands
        });
        const recent = auditLog.recent(50)
            .filter((e) => e.playerId === humanUserId &&
                e.result !== null && e.result !== "ABANDONED")
            .slice(-15);
        for (const e of recent) controller.recordResult(e.playerWon === true);
        const nudged = controller.applyNudge(assignment.level, {
            floor: band.floorLevel, ceiling: band.ceilingLevel
        });
        aiLevel = nudged.level;
        nudge = nudged.nudge;
    } catch {
        // A controller/audit failure never blocks a fill: the
        // un-nudged assignment stands.
        aiLevel = assignment.level;
        nudge = 0;
    }

    aiLevel = botFillLevel(aiLevel);

    const seed = seedFromString(matchId);
    const persona = BOT_PERSONAS[seed % BOT_PERSONAS.length];
    const identity = generateBotIdentity(persona, band.id, seed);
    const botUserId = botSeatUserId(identity.botId, matchId);
    const bot = publicBotOpponent(assignment, identity, { aiLevel });

    const client = await pool.connect();
    try {
        await client.query("BEGIN");

        // Re-check under the row lock: a concurrent fill, a
        // cancel, or a human join could have landed between the
        // reads above and this lock. The lock serialises fills;
        // the second one sees two seats and refuses.
        const locked = await client.query(
            `
            SELECT status, entry_fee
            FROM matches
            WHERE id = $1
            FOR UPDATE
            `,
            [matchId]
        );
        if (locked.rows.length === 0 || locked.rows[0].status !== "WAITING") {
            await client.query("ROLLBACK");
            return { ok: false, reason: "NOT_WAITING" };
        }
        if (Number(locked.rows[0].entry_fee) !== 0) {
            await client.query("ROLLBACK");
            return { ok: false, reason: "PAID_BOT_FILL_NOT_SUPPORTED" };
        }

        const count = await client.query(
            `
            SELECT COUNT(*)::INTEGER AS count
            FROM match_players
            WHERE match_id = $1
            `,
            [matchId]
        );
        if (count.rows[0].count !== 1) {
            await client.query("ROLLBACK");
            return { ok: false, reason: "NOT_ONE_WAITING_HUMAN" };
        }

        // The bot seat is READY on arrival: bots never no-show,
        // so there is no ready handshake to wait on. The match
        // goes PLAYING now (started_at set) so the WAITING reaper
        // never cancels a game already in progress on the client.
        await client.query(
            `
            INSERT INTO match_players (
                match_id, user_id, seat_number, status
            )
            VALUES ($1, $2, 2, 'READY')
            `,
            [matchId, botUserId]
        );

        const updated = await client.query(
            `
            UPDATE matches
            SET status = 'PLAYING', started_at = NOW(),
                last_activity_at = NOW()
            WHERE id = $1 AND status = 'WAITING'
            RETURNING *
            `,
            [matchId]
        );
        if (updated.rows.length === 0) {
            await client.query("ROLLBACK");
            return { ok: false, reason: "NOT_WAITING" };
        }

        await client.query("COMMIT");

        // ---- AFTER COMMIT: registry + audit, best-effort ----
        // An audit failure must never roll back a match that
        // already started: the entry is recorded after COMMIT and
        // a failure is logged as a gap, not thrown.
        const entry = {
            matchId,
            humanUserId,
            botUserId,
            botId: identity.botId,
            botPersona: persona,
            hiddenPointBand: band.id,
            aiLevel,
            stake: 0,
            stakeBand: "practice",
            assignmentSource: assignment.source,
            // Server-only record of the target band this fill
            // used (decision #8 audit); never sent to a client.
            targetPlayerWin: assignment.targetPlayerWin,
            // Section 8 audit: the override this fill used, or
            // null (the shipped state). Server-only, like
            // targetPlayerWin above.
            partnerOverride,
            levelNudge: nudge,
            auditSeq: null,
            status: "CREATED",
            result: null,
            winnerUserId: null,
            filledAt: new Date(now).toISOString()
        };
        registry.set(matchId, entry);
        try {
            const recorded = auditLog.recordCreation({
                matchId,
                botId: identity.botId,
                botPersona: persona,
                hiddenPointBand: band.id,
                aiLevel,
                stake: 0,
                stakeBand: "practice",
                assignmentSource: assignment.source,
                playerId: humanUserId
            });
            if (recorded.ok) entry.auditSeq = recorded.seq;
            else console.error(`[bot-match] audit creation missed match=${matchId}: ${recorded.error}`);
        } catch (error) {
            console.error(`[bot-match] audit creation missed match=${matchId}: ${error && error.message}`);
        }

        console.log(
            `[bot-match] filled match=${matchId} bot=${identity.botId} ` +
            `level=${aiLevel} persona=${persona} band=${band.id} nudge=${nudge}`
        );

        return { ok: true, match: updated.rows[0], bot, humanUserId, botUserId };
    } catch (error) {
        try { await client.query("ROLLBACK"); } catch { /* ignore */ }
        console.error(`[bot-match] fill FAILED match=${matchId}: ${error.message}`);
        throw error;
    } finally {
        client.release();
    }
}

// ---- the sweeper ----

/**
 * One sweep: find fillable WAITING practice matches and fill
 * them. `onlyMatchIds` is null for the production sweep and an
 * explicit id list for the test-only entry point below; the
 * predicate is otherwise identical, so the test exercises the
 * real path.
 */
async function sweep(pool, onlyMatchIds, {
    now = Date.now(),
    livePlayers = 0,
    tierLivePlayers = null,
    auditLog = sharedBotAuditLog,
    registry = botMatchRegistry
} = {}) {
    const scoped = Array.isArray(onlyMatchIds);
    const agedBefore = new Date(now - BOT_FILL_WAIT_MS).toISOString();

    const summary = {
        examined: 0, filled: [], skipped: 0, failed: 0, scoped
    };

    let candidates;
    try {
        candidates = await pool.query(
            `
            SELECT id
            FROM matches
            WHERE mode = '1V1'
            AND status = 'WAITING'
            AND entry_fee = 0
            AND tournament_id IS NULL
            AND created_at <= $1::timestamptz
            ${scoped ? "AND id = ANY($2::uuid[])" : ""}
            ORDER BY created_at ASC
            `,
            scoped ? [agedBefore, onlyMatchIds] : [agedBefore]
        );
    } catch (error) {
        console.error(`[bot-match] sweep discovery failed: ${error.message}`);
        summary.failed += 1;
        return summary;
    }

    for (const row of candidates.rows) {
        summary.examined += 1;
        try {
            const filled = await fillWaitingMatchWithBot(pool, {
                matchId: row.id, now, auditLog, registry
            });
            if (filled.ok) {
                summary.filled.push({
                    matchId: row.id,
                    humanUserId: filled.humanUserId,
                    botUserId: filled.botUserId,
                    bot: filled.bot
                });
            } else {
                summary.skipped += 1;
            }
        } catch (error) {
            summary.failed += 1;
            console.error(`[bot-match] sweep fill FAILED match=${row.id}: ${error.message}`);
        }
    }

    return summary;
}

/** Production sweep: every fillable WAITING practice match. */
export async function sweepBotFills(pool, options = {}) {
    return sweep(pool, null, options);
}

// ---- TEST-ONLY SCOPED ENTRY POINT ----
//
// Same shape and guards as MatchmakingService's
// __reapOnlyTheseMatchIdsForTests: throws in production, throws
// unless given a non-empty array of well-formed uuids, and the
// id list can only ever REMOVE rows from the production
// candidate set — never add one the predicate would reject.
export async function __sweepOnlyTheseMatchIdsForTests(matchIds, options = {}) {
    if (process.env.NODE_ENV === "production") {
        throw new Error(
            "__sweepOnlyTheseMatchIdsForTests is a test-only " +
            "entry point and must never run in production."
        );
    }
    if (!Array.isArray(matchIds) || matchIds.length === 0) {
        throw new Error(
            "__sweepOnlyTheseMatchIdsForTests requires an " +
            "explicit non-empty array of match ids. It does NOT " +
            "fall back to an unscoped sweep."
        );
    }
    for (const id of matchIds) {
        if (typeof id !== "string" || !UUID_RE.test(id)) {
            throw new Error(
                `__sweepOnlyTheseMatchIdsForTests: not a uuid: ${String(id)}`
            );
        }
    }
    if (!options.pool) {
        throw new Error(
            "__sweepOnlyTheseMatchIdsForTests requires options.pool."
        );
    }
    return sweep(options.pool, matchIds, options);
}

// ---- the finish (settlement result) ----

// ---- resume replay ----

/**
 * Rebuild a BOT_FILLED payload for a reconnecting human.
 *
 * The fill landed while the socket was away: the match is
 * PLAYING, but there is no paid-game session and no poolGames
 * entry, so the resume handler would otherwise answer nothing
 * and the searching screen would wait on a match that already
 * began. The bot's identity is deterministic (persona + band +
 * seed all derive from the match id), so the replay rebuilds
 * the exact public payload the fill sent — same username,
 * same level — from the registry entry alone.
 *
 * Returns null unless the match is a registered, unfinished
 * bot match whose human is `userId`. Never throws: a replay
 * failure is a missed update, not a match failure.
 */
export async function replayBotFillForResume(pool, matchId, userId, {
    registry = botMatchRegistry
} = {}) {
    try {
        const entry = registry.get(matchId);
        if (!entry || entry.status !== "CREATED") return null;
        if (entry.humanUserId !== userId) return null;

        const seed = seedFromString(matchId);
        const identity = generateBotIdentity(
            entry.botPersona, entry.hiddenPointBand, seed);
        const bot = publicBotOpponent(
            { level: entry.aiLevel }, identity, { aiLevel: entry.aiLevel });

        const human = await pool.query(
            `
            SELECT u.username, u.rating
            FROM match_players mp
            JOIN users u ON u.id = mp.user_id
            WHERE mp.match_id = $1 AND mp.user_id = $2
            `,
            [matchId, userId]
        );

        const players = human.rows.map((p) => ({
            userId,
            username: p.username,
            rating: Number.isInteger(p.rating) ? p.rating : null
        }));
        players.push({
            userId: entry.botUserId,
            username: bot.username,
            rating: null
        });

        return { bot, botUserId: entry.botUserId, players };
    } catch (error) {
        console.error(
            `[bot-match] fill replay missed match=${matchId}: ` +
            (error && error.message));
        return null;
    }
}

/**
 * Close a bot match money-free when the local game ends.
 *
 * The client reports the winner (socket botMatch:result). This
 * verifies, under the match row lock, that the match is a
 * registered bot match, still PLAYING, 0-fee, reported by the
 * human seat, and the winner is one of the two seats — then
 * marks it FINISHED with WINNER/LOSER seats. No wallet, escrow
 * or platform-fee row is read or written; a match WITH an
 * escrow is refused outright, so a paid match can never close
 * through here.
 *
 * Idempotent: a second report for the same match returns
 * { ok: true, alreadyFinished: true } instead of failing.
 * The audit result is recorded AFTER COMMIT, best-effort: an
 * audit failure is logged, never thrown into a finished match.
 */
export async function finishBotMatch(pool, {
    matchId,
    winnerUserId,
    reporterUserId,
    auditLog = sharedBotAuditLog,
    registry = botMatchRegistry
} = {}) {
    if (typeof matchId !== "string" || !UUID_RE.test(matchId)) {
        return { ok: false, reason: "NOT_A_MATCH_ID" };
    }

    const entry = registry.get(matchId);
    if (!entry) {
        return { ok: false, reason: "NOT_A_BOT_MATCH" };
    }
    if (entry.status === "FINISHED") {
        return {
            ok: true, alreadyFinished: true, matchId,
            winnerUserId: entry.winnerUserId, result: entry.result
        };
    }

    if (reporterUserId !== entry.humanUserId) {
        return { ok: false, reason: "NOT_THE_HUMAN_SEAT" };
    }
    if (winnerUserId !== entry.humanUserId && winnerUserId !== entry.botUserId) {
        return { ok: false, reason: "NOT_A_PLAYER" };
    }
    const result = winnerUserId === entry.humanUserId ? "PLAYER_WIN" : "BOT_WIN";

    const client = await pool.connect();
    try {
        await client.query("BEGIN");

        const locked = await client.query(
            `
            SELECT id, status, entry_fee
            FROM matches
            WHERE id = $1
            FOR UPDATE
            `,
            [matchId]
        );
        if (locked.rows.length === 0) {
            await client.query("ROLLBACK");
            return { ok: false, reason: "NOT_FOUND" };
        }
        const match = locked.rows[0];
        if (match.status === "FINISHED") {
            await client.query("ROLLBACK");
            entry.status = "FINISHED";
            return {
                ok: true, alreadyFinished: true, matchId,
                winnerUserId: entry.winnerUserId, result: entry.result
            };
        }
        if (match.status !== "PLAYING") {
            await client.query("ROLLBACK");
            return { ok: false, reason: "NOT_PLAYING" };
        }
        if (Number(match.entry_fee) !== 0) {
            await client.query("ROLLBACK");
            return { ok: false, reason: "PAID_MATCH" };
        }

        // Defensive: a bot match has no escrows by construction.
        // If one ever appears, refuse rather than close a match
        // that holds money through a money-free path.
        const escrows = await client.query(
            `SELECT COUNT(*)::INTEGER AS count FROM escrows WHERE match_id = $1`,
            [matchId]
        );
        if (escrows.rows[0].count !== 0) {
            await client.query("ROLLBACK");
            return { ok: false, reason: "HAS_ESCROW" };
        }

        await client.query(
            `
            UPDATE match_players
            SET status = CASE WHEN user_id = $2 THEN 'WINNER' ELSE 'LOSER' END
            WHERE match_id = $1
            `,
            [matchId, winnerUserId]
        );
        await client.query(
            `
            UPDATE matches
            SET status = 'FINISHED', finished_at = NOW()
            WHERE id = $1 AND status = 'PLAYING'
            `,
            [matchId]
        );

        await client.query("COMMIT");

        entry.status = "FINISHED";
        entry.result = result;
        entry.winnerUserId = winnerUserId;
        try {
            if (entry.auditSeq !== null && entry.auditSeq !== undefined) {
                const recorded = auditLog.recordResult(entry.auditSeq, result);
                if (!recorded.ok) {
                    console.error(`[bot-match] audit result missed match=${matchId}: ${recorded.error}`);
                }
            } else {
                console.error(`[bot-match] audit result missed match=${matchId}: no creation seq recorded`);
            }
        } catch (error) {
            console.error(`[bot-match] audit result missed match=${matchId}: ${error && error.message}`);
        }

        // Partner audit (section 8): every partner match is
        // logged append-only. Best-effort after COMMIT, like
        // the bot audit above; recordInfluencerMatch itself
        // refuses non-partners, so ordinary practice matches
        // write nothing. Promo stake/payout stay 0 here -
        // practice is free, and paid partner matches cannot
        // exist while paid bot fills are off and paid entry
        // vs real players is refused.
        try {
            await recordInfluencerMatch(pool, {
                userId: entry.humanUserId,
                matchId,
                opponentKind: "BOT",
                winTargetOverride: entry.partnerOverride || null,
                aiLevel: entry.aiLevel ?? null,
                result: result === "PLAYER_WIN" ? "WIN" : "LOSS",
                promoStakeUnits: 0,
                promoPayoutUnits: 0
            });
        } catch (error) {
            console.error(`[bot-match] partner match log missed match=${matchId}: ${error && error.message}`);
        }

        console.log(`[bot-match] finished match=${matchId} result=${result}`);

        return { ok: true, matchId, winnerUserId, result };
    } catch (error) {
        try { await client.query("ROLLBACK"); } catch { /* ignore */ }
        console.error(`[bot-match] finish FAILED match=${matchId}: ${error.message}`);
        throw error;
    } finally {
        client.release();
    }
}

// ---- stale PLAYING bot-match cleanup (Wave 11, 2026-12-15) ----
//
// The gap: a player who leaves mid bot game (or a restart that
// loses the in-memory registry) leaves a PLAYING row forever.
// No money is in it - practice is 0-fee and escrow-free - but
// the row is residue every PLAYING sweep then trips over: the
// stranded-match arm selects it after the stale window and its
// void refuses (no escrows), retrying every sweep, and the
// abandonment arm can do the same when left_at is set.
//
// Identification is from the DATABASE alone, so it works after
// a restart: a 1V1, 0-fee, non-tournament, non-challenge
// PLAYING match with NO escrow rows, exactly two seats, and
// exactly one seat that is a real users row - the other seat
// is the synthetic bot id, which deliberately has no users row
// (see botSeatUserId). A human-vs-human match has two users
// seats and is never a candidate; an escrowed or paid match is
// never a candidate; a challenge/tournament match is never a
// candidate.
//
// Staleness mirrors the stranded-match arm: last_activity_at
// must be non-NULL and older than staleAfterMs. It is set at
// fill time and advanced by the live game's activity heartbeat
// (touchBotMatchActivity below, Step 175), so it measures
// idleness, not match age; a row from a client too old to
// heartbeat ages from its fill, as before. A legacy row with
// no recorded activity cannot be aged safely and is left
// alone, exactly as findStrandedMatches leaves it.
//
// One tick closes at most BOT_STALE_CLEANUP_BATCH_LIMIT rows,
// oldest first (Step 175): the backlog drains over following
// ticks instead of stalling the fill sweep behind residue.
//
// The close is money-free and winner-free: status CANCELLED,
// finished_at set, winner_id untouched (NULL - nobody won),
// seat statuses untouched, no wallet/escrow/ledger row read
// for writing or written. Registry + audit recording happen
// AFTER COMMIT, best-effort, exactly as finishBotMatch does:
// an audit failure is logged, never thrown into a closed
// match. Idempotent: a repeat sweep finds no PLAYING row, and
// a repeat direct call reports alreadyCleaned.

async function cleanupStaleBotMatch(pool, matchId, {
    staleAfterMs,
    auditLog = sharedBotAuditLog,
    registry = botMatchRegistry
} = {}) {
    const client = await pool.connect();
    try {
        await client.query("BEGIN");

        // Re-verify every predicate under the match row lock:
        // discovery is a hint, this read decides. Staleness is
        // recomputed by PostgreSQL against NOW() here, so a
        // row whose activity heartbeat landed after discovery
        // is refused - a live game is never closed.
        const locked = await client.query(
            `
            SELECT id, mode, status, entry_fee,
                tournament_id, challenge_id,
                (last_activity_at IS NOT NULL
                 AND last_activity_at <
                     NOW() - ($2::bigint *
                              INTERVAL '1 millisecond')
                ) AS stale
            FROM matches
            WHERE id = $1
            FOR UPDATE
            `,
            [matchId, staleAfterMs]
        );
        if (locked.rows.length === 0) {
            await client.query("ROLLBACK");
            return { ok: false, reason: "NOT_FOUND", matchId };
        }
        const match = locked.rows[0];
        if (match.status === "CANCELLED") {
            await client.query("ROLLBACK");
            return { ok: true, alreadyCleaned: true, matchId };
        }
        if (match.status !== "PLAYING") {
            await client.query("ROLLBACK");
            return { ok: false, reason: "NOT_PLAYING", matchId };
        }
        if (match.mode !== "1V1" ||
            Number(match.entry_fee) !== 0 ||
            (match.tournament_id !== null &&
                match.tournament_id !== undefined) ||
            (match.challenge_id !== null &&
                match.challenge_id !== undefined)) {
            await client.query("ROLLBACK");
            return { ok: false, reason: "NOT_A_BOT_MATCH", matchId };
        }
        if (match.stale !== true) {
            await client.query("ROLLBACK");
            return { ok: false, reason: "NOT_STALE", matchId };
        }

        // Defensive, same as finishBotMatch: a bot match has
        // no escrows by construction. If one ever appears,
        // refuse rather than close a match that holds money
        // through a money-free path.
        const escrows = await client.query(
            `SELECT COUNT(*)::INTEGER AS count
             FROM escrows WHERE match_id = $1`,
            [matchId]
        );
        if (escrows.rows[0].count !== 0) {
            await client.query("ROLLBACK");
            return { ok: false, reason: "HAS_ESCROW", matchId };
        }

        // Exactly two seats, exactly one of them a real user:
        // the human. The other is the synthetic bot seat.
        const seats = await client.query(
            `
            SELECT mp.user_id,
                EXISTS (SELECT 1 FROM users u
                        WHERE u.id = mp.user_id) AS is_user
            FROM match_players mp
            WHERE mp.match_id = $1
            ORDER BY mp.seat_number ASC
            `,
            [matchId]
        );
        const humanSeats =
            seats.rows.filter((row) => row.is_user === true);
        if (seats.rows.length !== 2 || humanSeats.length !== 1) {
            await client.query("ROLLBACK");
            return { ok: false, reason: "NOT_A_BOT_MATCH", matchId };
        }

        // Exactly-once: the status guard is the claim. Under
        // the row lock a concurrent finish/sweep has already
        // serialised, so this updates one row or - if the
        // status moved despite the lock - none, and none is
        // reported as already cleaned rather than claimed.
        const closed = await client.query(
            `
            UPDATE matches
            SET status = 'CANCELLED', finished_at = NOW()
            WHERE id = $1 AND status = 'PLAYING'
            `,
            [matchId]
        );
        if (closed.rowCount !== 1) {
            await client.query("ROLLBACK");
            return { ok: true, alreadyCleaned: true, matchId };
        }

        await client.query("COMMIT");

        // ---- AFTER COMMIT: registry + audit, best-effort ----
        const entry = registry.get(matchId);
        if (entry && entry.status !== "FINISHED") {
            entry.status = "ABANDONED";
            entry.result = "ABANDONED";
            try {
                if (entry.auditSeq !== null &&
                    entry.auditSeq !== undefined) {
                    const recorded = auditLog.recordResult(
                        entry.auditSeq, "ABANDONED");
                    if (!recorded.ok) {
                        console.error(
                            `[bot-match] audit abandon missed ` +
                            `match=${matchId}: ${recorded.error}`);
                    }
                }
            } catch (error) {
                console.error(
                    `[bot-match] audit abandon missed ` +
                    `match=${matchId}: ${error && error.message}`);
            }
        }

        console.log(
            `[bot-match] cleaned stale PLAYING match=${matchId} ` +
            `(no activity for ${staleAfterMs}ms, no money moved)`);

        return {
            ok: true,
            matchId,
            humanUserId: humanSeats[0].user_id
        };
    } catch (error) {
        try { await client.query("ROLLBACK"); } catch { /* ignore */ }
        console.error(
            `[bot-match] stale cleanup FAILED match=${matchId}: ` +
            error.message);
        throw error;
    } finally {
        client.release();
    }
}

async function sweepStale(pool, onlyMatchIds, {
    staleAfterMs = BOT_MATCH_STALE_AFTER_MS,
    limit = BOT_STALE_CLEANUP_BATCH_LIMIT,
    auditLog = sharedBotAuditLog,
    registry = botMatchRegistry
} = {}) {
    if (!Number.isFinite(staleAfterMs) || staleAfterMs <= 0) {
        throw new Error(
            "sweepStaleBotMatches requires a positive numeric " +
            "staleAfterMs.");
    }
    if (!Number.isInteger(limit) || limit <= 0) {
        throw new Error(
            "sweepStaleBotMatches requires a positive integer " +
            "limit (bounded batch per tick).");
    }
    const scoped = Array.isArray(onlyMatchIds);
    const summary = {
        examined: 0, cleaned: [], skipped: 0, failed: 0, scoped,
        limit
    };

    let candidates;
    try {
        candidates = await pool.query(
            `
            SELECT m.id
            FROM matches m
            WHERE m.mode = '1V1'
            AND m.status = 'PLAYING'
            AND m.entry_fee = 0
            AND m.tournament_id IS NULL
            AND m.challenge_id IS NULL
            AND m.last_activity_at IS NOT NULL
            AND m.last_activity_at <
                NOW() - ($1::bigint * INTERVAL '1 millisecond')
            AND NOT EXISTS (
                SELECT 1 FROM escrows e WHERE e.match_id = m.id
            )
            AND (
                SELECT COUNT(*) FROM match_players mp
                WHERE mp.match_id = m.id
            ) = 2
            AND (
                SELECT COUNT(*) FROM match_players mp
                JOIN users u ON u.id = mp.user_id
                WHERE mp.match_id = m.id
            ) = 1
            ${scoped ? "AND m.id = ANY($2::uuid[])" : ""}
            ORDER BY m.last_activity_at ASC
            LIMIT $${scoped ? 3 : 2}::bigint
            `,
            scoped
                ? [staleAfterMs, onlyMatchIds, limit]
                : [staleAfterMs, limit]
        );
    } catch (error) {
        console.error(
            `[bot-match] stale sweep discovery failed: ` +
            error.message);
        summary.failed += 1;
        return summary;
    }

    for (const row of candidates.rows) {
        summary.examined += 1;
        try {
            const result = await cleanupStaleBotMatch(
                pool, row.id, { staleAfterMs, auditLog, registry });
            if (result.ok && !result.alreadyCleaned) {
                summary.cleaned.push(row.id);
            } else {
                summary.skipped += 1;
            }
        } catch (error) {
            // One bad row must not stop the sweep.
            summary.failed += 1;
            console.error(
                `[bot-match] stale cleanup FAILED ` +
                `match=${row.id}: ${error.message}`);
        }
    }

    return summary;
}

/**
 * Production sweep: stale PLAYING bot matches, at most
 * BOT_STALE_CLEANUP_BATCH_LIMIT per call, oldest first. Wired
 * by server.js onto the existing bot-fill timer
 * (BOT_FILL_SWEEP_MS cadence), passing
 * STRANDED_MATCH_TIMEOUT_MS as staleAfterMs.
 */
export async function sweepStaleBotMatches(pool, options = {}) {
    return sweepStale(pool, null, options);
}

// ---- live bot-match activity heartbeat (Step 175, 2026-12-18) ----
//
// The local game heartbeats while it is live so the stale
// sweep above ages idleness, not match age (see
// BOT_MATCH_ACTIVITY_INTERVAL_MS). Identification is from the
// DATABASE alone, exactly as the cleanup's, so the heartbeat
// keeps working after a restart lost the registry - the one
// case where a live game most needs it, since finishBotMatch
// can no longer close its row either.
//
// One conditional UPDATE decides everything: the match must
// be a PLAYING, 0-fee, non-tournament, non-challenge 1V1 with
// no escrows, exactly two seats and exactly one users seat,
// and the reporter (the verified handshake identity, never a
// payload field) must BE that users seat. A human-vs-human,
// paid, escrowed or someone else's match matches nothing and
// is left byte-identical. The write is throttled in the same
// statement - activity advances at most once per interval, so
// a client heartbeating faster (or a forged flood from the
// human seat itself) costs one no-op UPDATE per call and no
// row churn. A NULL last_activity_at (legacy row) is set: the
// verified human seat is demonstrably playing it now, which
// makes the row ageable later instead of stranded forever.
//
// Returns { ok, touched }: touched false covers both the
// throttle and every refusal - the caller (a fire-and-forget
// socket handler) neither needs nor gets the distinction, and
// nothing about other matches leaks through it.
export async function touchBotMatchActivity(pool, {
    matchId,
    reporterUserId
} = {}) {
    if (typeof matchId !== "string" || !UUID_RE.test(matchId) ||
        typeof reporterUserId !== "string" ||
        !UUID_RE.test(reporterUserId)) {
        return { ok: false, touched: false, reason: "NOT_A_MATCH_ID" };
    }

    const updated = await pool.query(
        `
        UPDATE matches m
        SET last_activity_at = NOW()
        WHERE m.id = $1
        AND m.mode = '1V1'
        AND m.status = 'PLAYING'
        AND m.entry_fee = 0
        AND m.tournament_id IS NULL
        AND m.challenge_id IS NULL
        AND (
            m.last_activity_at IS NULL
            OR m.last_activity_at <
                NOW() - ($3::bigint * INTERVAL '1 millisecond')
        )
        AND NOT EXISTS (
            SELECT 1 FROM escrows e WHERE e.match_id = m.id
        )
        AND (
            SELECT COUNT(*) FROM match_players mp
            WHERE mp.match_id = m.id
        ) = 2
        AND (
            SELECT COUNT(*) FROM match_players mp
            JOIN users u ON u.id = mp.user_id
            WHERE mp.match_id = m.id
        ) = 1
        AND EXISTS (
            SELECT 1 FROM match_players mp
            JOIN users u ON u.id = mp.user_id
            WHERE mp.match_id = m.id AND mp.user_id = $2
        )
        RETURNING m.id
        `,
        [matchId, reporterUserId, BOT_MATCH_ACTIVITY_INTERVAL_MS]
    );

    return { ok: true, touched: updated.rowCount === 1 };
}

// ---- TEST-ONLY SCOPED ENTRY POINT ----
//
// Same shape and guards as __sweepOnlyTheseMatchIdsForTests:
// throws in production, throws unless given a non-empty array
// of well-formed uuids, and the id list can only ever REMOVE
// rows from the production candidate set.
export async function __sweepStaleBotOnlyTheseMatchIdsForTests(
    matchIds,
    options = {}
) {
    if (process.env.NODE_ENV === "production") {
        throw new Error(
            "__sweepStaleBotOnlyTheseMatchIdsForTests is a " +
            "test-only entry point and must never run in " +
            "production.");
    }
    if (!Array.isArray(matchIds) || matchIds.length === 0) {
        throw new Error(
            "__sweepStaleBotOnlyTheseMatchIdsForTests requires " +
            "an explicit non-empty array of match ids. It does " +
            "NOT fall back to an unscoped sweep.");
    }
    for (const id of matchIds) {
        if (typeof id !== "string" || !UUID_RE.test(id)) {
            throw new Error(
                `__sweepStaleBotOnlyTheseMatchIdsForTests: ` +
                `not a uuid: ${String(id)}`);
        }
    }
    if (!options.pool) {
        throw new Error(
            "__sweepStaleBotOnlyTheseMatchIdsForTests requires " +
            "options.pool.");
    }
    return sweepStale(options.pool, matchIds, options);
}
