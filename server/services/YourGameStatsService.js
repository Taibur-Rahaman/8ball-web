// ============================================================
// YOUR GAME STATS - last-30-days shot aggregates + today
// (Step 213 backend group 2, 2026-12-20)
// ============================================================
//
// Feeds the design's "Your game" screen (artboard 102) and the
// "today" summary behind losing-streak care (research idea 6).
// Additive fields on GET /api/profile/your-game; the stored
// record RankingService already returned is untouched.
//
// ---- WHAT THE RECORDS ACTUALLY HOLD ----
// Every accepted shot is recorded by ShotRecorder and written
// once, at match teardown, to match_shot_records.shots (JSONB,
// migration 046): [{ n, userId, dir, power, spin, called,
// first, potted: [..], foul, scratch, reason, kept, over,
// table: { ..., isBreak } | null, at }]. That supports, per
// player and window:
//
//   potRate       potting shots / own shots. A potting shot
//                 is !foul && potted.length > 0 - the same
//                 definition FairPlayService.summarise uses
//                 for its stats, so the two never disagree.
//   breakSuccess  successful breaks / own breaks. A break
//                 shot is table.isBreak (ShotStatsFeed's
//                 definition); records written before the
//                 pre-shot table existed carry table: null,
//                 and for those only shot n=1 - definitionally
//                 the break - counts. Success is potting a
//                 ball without a foul.
//   longestRun    the longest run of consecutive potting
//                 shots in one visit: the run resets on the
//                 player's own non-potting shot and on any
//                 opponent shot (a visit has ended).
//
// ---- WHAT THE RECORDS DO NOT HOLD: SHOT TIME ----
// avgShotTimeMs is ALWAYS null. No turn-start or aim-start
// timestamp is recorded anywhere: ShotClock's deadline lives
// in memory only, and a shot entry's `at` is when the server
// RESOLVED the shot. The gap between two shots' `at` values
// includes the previous shot's replay (players watch the
// balls roll for up to MAX_REPLAY_ALLOWANCE_MS = 15s before
// the next clock even starts), ball-in-hand placement and
// any reconnect grace - presenting that gap as "average shot
// time" would be a sample dressed as a measurement. The fix
// is recording turn start with the shot (a future wave); until
// then the honest answer is null, and the delta is null too.
//
// ---- NULL HONESTY / MINIMUM SAMPLES ----
// A rate from a handful of shots is noise presented as fact,
// so each stat needs a minimum sample in the window or it is
// null (the screen shows a dash): MIN_SHOTS own recorded
// shots for potRate/longestRun, MIN_BREAKS own breaks for
// breakSuccess. Deltas are current minus prior 30 days and
// are null unless BOTH windows clear the sample. Matches
// with no shot record (forfeits before a shot, teardown
// failures - saveShotRecord is best-effort) count in
// matchesInWindow but never in a shot denominator;
// recordedMatchesInWindow / shotsInWindow / breaksInWindow
// say exactly what the stats rest on.
//
// worthPractising names the weakest of break / pot / run,
// only when ALL THREE are measured - naming a weakest area
// while another is unknown could point at the wrong thing.
// Rates compare directly; a run is scaled by 7, the size of
// a player's own group (clearing it in one visit is a full
// run), capped at 1. Ties break toward break, then pot.
//
// ---- TODAY ----
// The UTC calendar day, the same window ResponsiblePlayService
// uses for limits ("resets at 00:00 UTC" is a sentence the
// screen can say truthfully). todayMatches/Wins/Losses count
// FINISHED matches by finished_at. todayMinutes sums
// finished_at - started_at over those matches (started_at is
// stamped when the match goes PLAYING): 0 when no match
// finished today, and null when any of today's matches lacks
// a usable pair of timestamps or claims a duration over
// MAX_PLAUSIBLE_MATCH_MS (a stranded match settled by a later
// sweep must not inflate "minutes played") - a partial sum
// would understate, so it is not offered. todayNetUnits is
// the player's own ledger for the day, read exactly as
// ResponsiblePlayService.sessionSummary reads it: payouts +
// refunds - entries, amounts through ABS() because entry
// rows are written with either sign. An entry locked today
// for a match still playing counts today and its payout
// counts when it lands; that is the ledger's truth, the same
// one the session check-in shows. Tournament entry/prize/
// refund types are included so the net is the whole day, not
// only 1v1. No new economy: this reads wallet_transactions,
// it never writes, and Coins (coin_transactions) are not
// money and never appear here.

export const WINDOW_DAYS = 30;
export const MIN_SHOTS = 20;
export const MIN_BREAKS = 3;
export const MAX_PLAUSIBLE_MATCH_MS = 3 * 60 * 60 * 1000;

/** Balls in a player's own group; a full run clears them. */
export const FULL_RUN_BALLS = 7;

// Mirrors ResponsiblePlayService LEDGER_*_TYPES (pinned equal
// by TrustBackend2Test). Kept local so importing this service
// never pulls the application pool in through that module.
export const TODAY_ENTRY_TYPES = Object.freeze(
    ["MATCH_ENTRY", "TOURNAMENT_ENTRY", "CHALLENGE_ENTRY"]);
export const TODAY_REFUND_TYPES = Object.freeze(
    ["MATCH_REFUND", "TOURNAMENT_REFUND", "CHALLENGE_REFUND"]);
export const TODAY_PAYOUT_TYPES = Object.freeze(
    ["MATCH_WIN", "TOURNAMENT_PRIZE", "CHALLENGE_WIN"]);

const DAY_MS = 24 * 60 * 60 * 1000;
const round4 = (v) => Math.round(v * 10000) / 10000;

const isPotting = (shot) =>
    shot.foul !== true &&
    Array.isArray(shot.potted) && shot.potted.length > 0;

const isBreakShot = (shot) =>
    (shot.table && shot.table.isBreak === true) ||
    (shot.n === 1 && !shot.table);

/**
 * One window's raw counts from recorded matches. Pure.
 *
 * @param {Array<{shots: object[]|null}>} matches - finished
 *   matches in the window; shots null when no shot record
 *   was written for the match.
 * @param {string} userId
 */
export function summariseWindow(matches, userId) {

    const out = {
        matches: 0,
        recordedMatches: 0,
        shots: 0,
        pottingShots: 0,
        breaks: 0,
        successfulBreaks: 0,
        longestRun: 0
    };

    for (const match of matches || []) {

        out.matches += 1;

        if (!match || !Array.isArray(match.shots)) {
            continue;
        }

        out.recordedMatches += 1;

        const ordered = match.shots
            .filter((s) => s && typeof s === "object")
            .slice()
            .sort((a, b) => (a.n || 0) - (b.n || 0));

        let run = 0;

        for (const shot of ordered) {

            if (shot.userId !== userId) {
                run = 0;
                continue;
            }

            out.shots += 1;

            if (isBreakShot(shot)) {
                out.breaks += 1;
                if (isPotting(shot)) {
                    out.successfulBreaks += 1;
                }
            }

            if (isPotting(shot)) {
                out.pottingShots += 1;
                run += 1;
                if (run > out.longestRun) {
                    out.longestRun = run;
                }
            } else {
                run = 0;
            }

        }

    }

    return out;

}

/** A window's published stats, null below the minimum sample. */
export function windowStats(summary) {

    const enoughShots = summary.shots >= MIN_SHOTS;

    return {
        potRate: enoughShots
            ? round4(summary.pottingShots / summary.shots)
            : null,
        breakSuccess: summary.breaks >= MIN_BREAKS
            ? round4(
                summary.successfulBreaks / summary.breaks)
            : null,
        // Never measured - see the header. Not a sample
        // problem; the record does not hold shot time.
        avgShotTimeMs: null,
        longestRun: enoughShots ? summary.longestRun : null
    };

}

const delta = (current, prior, round) =>
    current === null || prior === null
        ? null
        : round(current - prior);

/**
 * The weakest measured area, or null unless break, pot and
 * run are all measured. Pure.
 *
 * @returns {{area: "break"|"pot"|"run", value: number}|null}
 *   value is the stat itself (a 0..1 rate, or the run count).
 */
export function worthPractising(stats) {

    if (!stats || stats.breakSuccess === null ||
        stats.potRate === null || stats.longestRun === null) {
        return null;
    }

    const candidates = [
        { area: "break", value: stats.breakSuccess,
            score: stats.breakSuccess },
        { area: "pot", value: stats.potRate,
            score: stats.potRate },
        { area: "run", value: stats.longestRun,
            score: Math.min(
                stats.longestRun / FULL_RUN_BALLS, 1) }
    ];

    let weakest = candidates[0];

    for (const candidate of candidates.slice(1)) {
        if (candidate.score < weakest.score) {
            weakest = candidate;
        }
    }

    return { area: weakest.area, value: weakest.value };

}

/**
 * Current-vs-prior window fields for the payload. Pure.
 *
 * @param {Array<{finishedAt: Date|string, shots: object[]|null}>} rows
 *   finished matches from the last 2 * WINDOW_DAYS (older rows
 *   are ignored, so the caller may over-fetch safely).
 */
export function windowFields(rows, userId, now = new Date()) {

    const nowMs = now.getTime();
    const currentStart = nowMs - WINDOW_DAYS * DAY_MS;
    const priorStart = nowMs - 2 * WINDOW_DAYS * DAY_MS;

    const current = [];
    const prior = [];

    for (const row of rows || []) {

        const finishedMs = row && row.finishedAt
            ? new Date(row.finishedAt).getTime()
            : NaN;

        if (!Number.isFinite(finishedMs) || finishedMs > nowMs) {
            continue;
        }

        if (finishedMs >= currentStart) {
            current.push(row);
        } else if (finishedMs >= priorStart) {
            prior.push(row);
        }

    }

    const currentSummary = summariseWindow(current, userId);
    const stats = windowStats(currentSummary);
    const priorStats = windowStats(
        summariseWindow(prior, userId));

    return {
        windowDays: WINDOW_DAYS,
        matchesInWindow: currentSummary.matches,
        recordedMatchesInWindow: currentSummary.recordedMatches,
        shotsInWindow: currentSummary.shots,
        // Step 214 design sublines ("148 of 243 shots
        // potted", "A ball down on 6 of 13 breaks"): the
        // numerators beside the denominators above.
        pottingShotsInWindow: currentSummary.pottingShots,
        breaksInWindow: currentSummary.breaks,
        successfulBreaksInWindow:
            currentSummary.successfulBreaks,
        potRate: stats.potRate,
        breakSuccess: stats.breakSuccess,
        avgShotTimeMs: stats.avgShotTimeMs,
        longestRun: stats.longestRun,
        potRateDelta: delta(
            stats.potRate, priorStats.potRate, round4),
        breakSuccessDelta: delta(
            stats.breakSuccess, priorStats.breakSuccess, round4),
        avgShotTimeMsDelta: null,
        longestRunDelta: delta(
            stats.longestRun, priorStats.longestRun,
            (v) => Math.round(v)),
        worthPractising: worthPractising(stats)
    };

}

/** UTC calendar-day bounds containing `now`. Pure. */
export function utcDayWindow(now = new Date()) {

    const start = Date.UTC(
        now.getUTCFullYear(), now.getUTCMonth(),
        now.getUTCDate());

    return {
        startsAt: new Date(start),
        endsAt: new Date(start + DAY_MS)
    };

}

/**
 * Today's minutes from finished-match rows, or null when the
 * timestamps cannot carry the claim. Pure.
 *
 * @param {Array<{startedAt: any, finishedAt: any}>} rows
 */
export function todayMinutes(rows) {

    if (!rows || rows.length === 0) {
        return 0;
    }

    let totalMs = 0;

    for (const row of rows) {

        const startedMs = row && row.startedAt
            ? new Date(row.startedAt).getTime()
            : NaN;
        const finishedMs = row && row.finishedAt
            ? new Date(row.finishedAt).getTime()
            : NaN;
        const duration = finishedMs - startedMs;

        if (!Number.isFinite(duration) || duration < 0 ||
            duration > MAX_PLAUSIBLE_MATCH_MS) {
            return null;
        }

        totalMs += duration;

    }

    return Math.round(totalMs / 60000);

}

/**
 * The additive your-game fields: 30-day shot aggregates with
 * prior-window deltas, worth-practising, and today's summary.
 * Read-only; three queries, all on the caller's own rows.
 *
 * Shot JSONB is read for the last 60 days of the player's
 * finished matches and aggregated here rather than in SQL so
 * the definitions above are the one implementation, shared
 * with the pure tests. At staging scale that is a bounded,
 * own-rows read; a player would need thousands of finished
 * matches inside 60 days before it mattered, and the answer
 * then is a rollup table, not a silent LIMIT that would
 * corrupt the stats.
 */
export async function yourGameStats(db, userId, now = new Date()) {

    const since = new Date(
        now.getTime() - 2 * WINDOW_DAYS * DAY_MS);
    const day = utcDayWindow(now);

    const [windowRows, todayRows, ledgerRows, allRows] =
        await Promise.all([
            db.query(
                `
                SELECT m.finished_at, r.shots
                FROM match_players mp
                JOIN matches m ON m.id = mp.match_id
                LEFT JOIN match_shot_records r
                    ON r.match_id = m.id
                WHERE mp.user_id = $1
                AND m.status = 'FINISHED'
                AND m.finished_at >= $2
                AND m.finished_at <= $3
                `,
                [userId, since, now]
            ),
            db.query(
                `
                SELECT m.winner_id, m.started_at, m.finished_at
                FROM match_players mp
                JOIN matches m ON m.id = mp.match_id
                WHERE mp.user_id = $1
                AND m.status = 'FINISHED'
                AND m.finished_at >= $2
                AND m.finished_at < $3
                `,
                [userId, day.startsAt, day.endsAt]
            ),
            db.query(
                `
                SELECT
                    COALESCE(SUM(ABS(amount)) FILTER (
                        WHERE type = ANY($4::text[])), 0)
                        AS entries,
                    COALESCE(SUM(ABS(amount)) FILTER (
                        WHERE type = ANY($5::text[])), 0)
                        AS refunds,
                    COALESCE(SUM(ABS(amount)) FILTER (
                        WHERE type = ANY($6::text[])), 0)
                        AS payouts
                FROM wallet_transactions
                WHERE user_id = $1
                AND created_at >= $2
                AND created_at < $3
                `,
                [userId, day.startsAt, day.endsAt,
                    TODAY_ENTRY_TYPES, TODAY_REFUND_TYPES,
                    TODAY_PAYOUT_TYPES]
            ),
            // All-time best run (FinalStats "Your best ever
            // is N"): own recorded matches only, shots only.
            db.query(
                `
                SELECT r.shots
                FROM match_players mp
                JOIN matches m ON m.id = mp.match_id
                JOIN match_shot_records r
                    ON r.match_id = m.id
                WHERE mp.user_id = $1
                AND m.status = 'FINISHED'
                `,
                [userId]
            )
        ]);

    const fields = windowFields(
        windowRows.rows.map((r) => ({
            finishedAt: r.finished_at,
            shots: r.shots
        })),
        userId,
        now
    );

    const today = todayRows.rows;
    const ledger = ledgerRows.rows[0] || {};

    const best = summariseWindow(
        allRows.rows.map((r) => ({ shots: r.shots })),
        userId);

    return {
        ...fields,
        bestLongestRun: allRows.rows.length
            ? best.longestRun : null,
        todayMatches: today.length,
        todayWins: today.filter(
            (r) => r.winner_id === userId).length,
        todayLosses: today.filter(
            (r) => r.winner_id !== null &&
                r.winner_id !== userId).length,
        todayMinutes: todayMinutes(today.map((r) => ({
            startedAt: r.started_at,
            finishedAt: r.finished_at
        }))),
        todayNetUnits:
            Number(ledger.payouts || 0) +
            Number(ledger.refunds || 0) -
            Number(ledger.entries || 0)
    };

}
