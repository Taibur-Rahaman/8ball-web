// ============================================================
// FAIR PLAY SERVICE - reports, the shot record, review flags
// ============================================================
//
// The only reader and writer of match_reports, match_shot_records
// and fair_play_flags (migration 046).
//
// ---- IT MOVES NOTHING ----
// No function here touches a wallet, an escrow, the ledger, a
// rating or a match's outcome. A report and a flag are both a
// request for a PERSON to look; neither pauses a player, holds a
// withdrawal or changes a result. If this whole file failed, every
// match would still be played, judged and paid exactly as before.
//
// ---- WHO IS REPORTED IS NOT THE REPORTER'S CHOICE ----
// report() takes a match id and a reason. The reported player is
// read from that match's own seats: "the other one". A client
// cannot name a third party, and cannot report a match it was not
// seated in.
//
// ---- THE FLAGS ARE DELIBERATELY PLAIN ----
// An aim-line cheat still has to pot balls, and the server sees
// every shot. Two rules, both for review only:
//
//   PERFECT_GAME    in one match, PERFECT_GAME_MIN_SHOTS or more
//                   shots, every one of them potting a ball, no
//                   foul. Strong players do this sometimes. A
//                   player who does it every night is worth a look.
//
//   HIGH_POT_RATE   over the player's last RECENT_MATCHES recorded
//                   matches, at least RECENT_MIN_SHOTS shots with
//                   HIGH_POT_RATE or more of them potting.
//
// They will flag good players. That is accepted: the cost of a
// flag is a person reading a shot record, never a player losing
// anything.

export const REPORT_REASONS = Object.freeze(
    ["CHEATING", "STALLING", "NAME", "OTHER"]);

export const NOTE_MAX = 500;

export const PERFECT_GAME_MIN_SHOTS = 8;
export const RECENT_MATCHES = 10;
export const RECENT_MIN_SHOTS = 40;
export const HIGH_POT_RATE = 0.85;

export const UUID_PATTERN =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/**
 * A match must have been played to be reported. These are the
 * matches_status_check values a seated pair can be in; a match
 * cancelled while still waiting has one seat and is refused below.
 */
const REPORTABLE_STATUSES = new Set(
    ["PLAYING", "FINISHED", "DRAW", "CANCELLED"]);

const fail = (error) => ({ ok: false, error });

/**
 * Per-player totals for one match's shots. Pure.
 *
 *   shots    shots taken
 *   potting  shots that potted at least one ball without a foul
 *   fouls    shots judged a foul
 *   balls    balls potted on fair shots
 */
export function summarise(shots) {

    const stats = {};

    if (!Array.isArray(shots)) {
        return stats;
    }

    for (const shot of shots) {

        if (!shot || typeof shot.userId !== "string") {
            continue;
        }

        const s = stats[shot.userId] ||
            (stats[shot.userId] = { shots: 0, potting: 0, fouls: 0, balls: 0 });

        s.shots += 1;

        if (shot.foul) {
            s.fouls += 1;
        } else if (Array.isArray(shot.potted) && shot.potted.length > 0) {
            s.potting += 1;
            s.balls += shot.potted.length;
        }

    }

    return stats;

}

/** True when one match's totals are a perfect game. Pure. */
export function isPerfectGame(s) {
    return Boolean(s) && s.shots >= PERFECT_GAME_MIN_SHOTS &&
        s.fouls === 0 && s.potting === s.shots;
}

/** True when a run of matches' totals are a high pot rate. Pure. */
export function isHighPotRate(total) {
    return Boolean(total) && total.shots >= RECENT_MIN_SHOTS &&
        total.potting / total.shots >= HIGH_POT_RATE;
}

/** Most reports one player may send in REPORT_WINDOW_MS. */
export const REPORT_LIMIT = 10;
export const REPORT_WINDOW_MS = 60 * 60_000;

/**
 * A small in-memory window per player. It only has to stop one
 * account flooding the review list; the unique index already makes
 * a repeat on the same match a no-op. Pure apart from its own Map.
 *
 * @returns {(userId: string) => boolean} true when a report may be sent
 */
export function createReportLimiter({ now = () => Date.now(),
    limit = REPORT_LIMIT, windowMs = REPORT_WINDOW_MS } = {}) {

    const sent = new Map();

    return (userId) => {

        const t = now();
        const recent = (sent.get(userId) || [])
            .filter((at) => t - at < windowMs);

        if (recent.length >= limit) {
            sent.set(userId, recent);
            return false;
        }

        recent.push(t);
        sent.set(userId, recent);

        return true;

    };

}

export default class FairPlayService {

    // =========================================================
    // REPORT A MATCH
    // =========================================================

    /**
     * @param {{query: Function}} db
     * @param {string} userId - the verified session's user
     * @param {string} matchId
     * @param {{reason: string, note?: string}} body
     */
    static async report(db, userId, matchId, body) {

        if (typeof userId !== "string" || !UUID_PATTERN.test(userId)) {
            return fail("UNAUTHENTICATED");
        }

        if (typeof matchId !== "string" || !UUID_PATTERN.test(matchId)) {
            return fail("INVALID_MATCH");
        }

        const reason = body && typeof body.reason === "string"
            ? body.reason
            : "";

        if (!REPORT_REASONS.includes(reason)) {
            return fail("INVALID_REASON");
        }

        let note = null;

        if (body && body.note !== undefined && body.note !== null) {

            if (typeof body.note !== "string") {
                return fail("INVALID_NOTE");
            }

            // Control characters out; the note is shown to staff as
            // text, and is never markup or a command.
            const clean = body.note.replace(/[\u0000-\u001f\u007f]/g, " ").trim();

            if (clean.length > NOTE_MAX) {
                return fail("NOTE_TOO_LONG");
            }

            note = clean === "" ? null : clean;

        }

        const seats = await db.query(
            `
            SELECT m.status, mp.user_id
            FROM matches m
            JOIN match_players mp ON mp.match_id = m.id
            WHERE m.id = $1
            `,
            [matchId]
        );

        if (seats.rows.length === 0) {
            return fail("MATCH_NOT_FOUND");
        }

        const ids = seats.rows.map((r) => r.user_id);

        // Not seated: the same answer as a match that does not
        // exist, so a match id cannot be probed.
        if (!ids.includes(userId)) {
            return fail("MATCH_NOT_FOUND");
        }

        if (!REPORTABLE_STATUSES.has(String(seats.rows[0].status))) {
            return fail("NOT_PLAYED");
        }

        const others = ids.filter((id) => id !== userId);

        if (others.length !== 1) {
            return fail("NOT_PLAYED");
        }

        const inserted = await db.query(
            `
            INSERT INTO match_reports
                (match_id, reporter_id, reported_id, reason, note)
            VALUES ($1, $2, $3, $4, $5)
            ON CONFLICT (match_id, reporter_id) DO NOTHING
            RETURNING id
            `,
            [matchId, userId, others[0], reason, note]
        );

        // A second tap is the same report, and says so.
        return {
            ok: true,
            reported: true,
            already: inserted.rows.length === 0
        };

    }

    // =========================================================
    // THE SHOT RECORD
    // =========================================================

    /**
     * Writes a finished match's shots, once, and raises any review
     * flags they earn. Never throws: the caller is a match teardown
     * and must not be slowed or broken by this.
     *
     * @returns {Promise<{saved: boolean, flags: number}>}
     */
    static async saveShotRecord(db, matchId, shots) {

        try {

            if (typeof matchId !== "string" || !UUID_PATTERN.test(matchId) ||
                !Array.isArray(shots) || shots.length === 0) {
                return { saved: false, flags: 0 };
            }

            const stats = summarise(shots);

            const written = await db.query(
                `
                INSERT INTO match_shot_records
                    (match_id, shot_count, shots, stats)
                VALUES ($1, $2, $3::jsonb, $4::jsonb)
                ON CONFLICT (match_id) DO NOTHING
                RETURNING match_id
                `,
                [matchId, shots.length,
                    JSON.stringify(shots), JSON.stringify(stats)]
            );

            if (written.rows.length === 0) {
                return { saved: false, flags: 0 };
            }

            let flags = 0;

            for (const [userId, s] of Object.entries(stats)) {

                if (!UUID_PATTERN.test(userId)) {
                    continue;
                }

                if (isPerfectGame(s)) {
                    flags += await FairPlayService._flag(
                        db, userId, matchId, "PERFECT_GAME", s);
                }

                const recent = await FairPlayService.recentTotals(db, userId);

                if (isHighPotRate(recent)) {
                    flags += await FairPlayService._flag(
                        db, userId, matchId, "HIGH_POT_RATE", recent);
                }

            }

            return { saved: true, flags };

        } catch (error) {

            console.error(
                `[fairplay] shot record not saved match=${matchId}: ` +
                (error && error.message));

            return { saved: false, flags: 0 };

        }

    }

    /** A player's totals over their last RECENT_MATCHES recorded matches. */
    static async recentTotals(db, userId) {

        const result = await db.query(
            `
            SELECT r.stats -> $1::text AS s
            FROM match_shot_records r
            WHERE r.stats ? $1::text
            ORDER BY r.created_at DESC
            LIMIT $2
            `,
            [userId, RECENT_MATCHES]
        );

        const total = { shots: 0, potting: 0, fouls: 0, balls: 0, matches: 0 };

        for (const row of result.rows) {

            const s = row.s;

            if (!s || typeof s !== "object") {
                continue;
            }

            total.shots += Number(s.shots) || 0;
            total.potting += Number(s.potting) || 0;
            total.fouls += Number(s.fouls) || 0;
            total.balls += Number(s.balls) || 0;
            total.matches += 1;

        }

        return total;

    }

    static async _flag(db, userId, matchId, kind, detail) {

        const result = await db.query(
            `
            INSERT INTO fair_play_flags (user_id, match_id, kind, detail)
            VALUES ($1, $2, $3, $4::jsonb)
            ON CONFLICT (user_id, match_id, kind) DO NOTHING
            RETURNING id
            `,
            [userId, matchId, kind, JSON.stringify(detail)]
        );

        return result.rows.length;

    }

    // =========================================================
    // FOR STAFF
    // =========================================================

    /** Open reports and open flags, newest first. */
    static async listForReview(db, { limit = 50 } = {}) {

        const n = Math.min(Math.max(Number.parseInt(limit, 10) || 50, 1), 200);

        const reports = await db.query(
            `
            SELECT r.id, r.match_id, r.reason, r.note, r.status, r.created_at,
                   r.reporter_id, a.username AS reporter,
                   r.reported_id, b.username AS reported,
                   (s.match_id IS NOT NULL) AS has_shots
            FROM match_reports r
            JOIN users a ON a.id = r.reporter_id
            JOIN users b ON b.id = r.reported_id
            LEFT JOIN match_shot_records s ON s.match_id = r.match_id
            ORDER BY (r.status = 'OPEN') DESC, r.created_at DESC
            LIMIT $1
            `,
            [n]
        );

        const flags = await db.query(
            `
            SELECT f.id, f.match_id, f.kind, f.detail, f.status, f.created_at,
                   f.user_id, u.username
            FROM fair_play_flags f
            JOIN users u ON u.id = f.user_id
            ORDER BY (f.status = 'OPEN') DESC, f.created_at DESC
            LIMIT $1
            `,
            [n]
        );

        return { ok: true, reports: reports.rows, flags: flags.rows };

    }

    /** One match's shot record. */
    static async getShotRecord(db, matchId) {

        if (typeof matchId !== "string" || !UUID_PATTERN.test(matchId)) {
            return fail("INVALID_MATCH");
        }

        const result = await db.query(
            `
            SELECT match_id, shot_count, shots, stats, created_at
            FROM match_shot_records
            WHERE match_id = $1
            `,
            [matchId]
        );

        if (result.rows.length === 0) {
            return fail("NOT_FOUND");
        }

        return { ok: true, record: result.rows[0] };

    }

    /** Marks a report or a flag as looked at. Changes nothing else. */
    static async markReviewed(db, kind, id) {

        if (typeof id !== "string" || !UUID_PATTERN.test(id)) {
            return fail("INVALID_ID");
        }

        // Two whole statements rather than one with the table name
        // built in: every statement in this file is a fixed string,
        // so a reader (and WalletLockSiteGuardTest) can see exactly
        // which tables it can ever touch.
        let result = null;

        if (kind === "report") {

            result = await db.query(
                `
                UPDATE match_reports
                SET status = 'REVIEWED', reviewed_at = now()
                WHERE id = $1 AND status = 'OPEN'
                RETURNING id
                `,
                [id]
            );

        } else if (kind === "flag") {

            result = await db.query(
                `
                UPDATE fair_play_flags
                SET status = 'REVIEWED', reviewed_at = now()
                WHERE id = $1 AND status = 'OPEN'
                RETURNING id
                `,
                [id]
            );

        } else {
            return fail("INVALID_KIND");
        }

        return { ok: true, changed: result.rows.length };

    }

}
