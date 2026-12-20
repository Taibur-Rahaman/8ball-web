// ============================================================
// SUPPORT SERVICE - report a problem (Step 213, 2026-12-20)
// ============================================================
//
// The general "Report a problem" backend the design's Trust
// section needs: a signed-in player files one report (match /
// payment / account / bug / other) with their own words, and can
// read back their own reports and where each one stands
// (RECEIVED / REVIEWING / CLOSED, migration 079).
//
// This is NOT the fair-play match report: that one accuses an
// opponent and derives who was reported from the seats. This
// one accuses nobody - it is the player asking for help, so
// the message is stored verbatim (trimmed) and shown back to
// its author in my-reports, and to nobody else through here.
//
// ---- WHAT THIS NEVER DOES ----
// Filing moves no money, reverses no payment, voids no match
// and changes no statistic. A "payment" report is a message to
// staff, not a refund path; deposits and payouts stay exactly
// as configured elsewhere. There is no staff write here either:
// status moves only outside this service, so a player can never
// mark their own report reviewed or closed.
//
// ---- SHAPES ----
// The create answer is { id, category, status, createdAt } -
// the message is not echoed back (the player just wrote it) and
// no user id crosses the wire. my-reports adds the message and
// the optional match reference, own rows only, newest first.

/** The five categories the Report a problem screen offers. */
export const PROBLEM_CATEGORIES = Object.freeze([
    "match", "payment", "account", "bug", "other"
]);

/** Message bounds, mirrored by migration 079's check. */
export const PROBLEM_MESSAGE_MIN = 1;
export const PROBLEM_MESSAGE_MAX = 1000;

/** One account cannot flood the queue: 5 reports an hour. */
export const PROBLEM_REPORT_LIMIT = 5;
export const PROBLEM_REPORT_WINDOW = "1 hour";

/** Own-reports page cap: the newest 20, no paging invented. */
export const MY_REPORTS_LIMIT = 20;

const UUID_PATTERN =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function fail(error, message) {
    return { ok: false, error, ...(message ? { message } : {}) };
}

function iso(value) {
    return value instanceof Date
        ? value.toISOString()
        : value;
}

/**
 * Pure validation of one report body, exported so the rules
 * are pinned without a database. Returns the cleaned values
 * (message trimmed, matchId null when absent) or the refusal.
 *
 * @param {unknown} body - { category, message, matchId? }
 */
export function validateProblemReport(body) {

    const input = body && typeof body === "object" ? body : {};

    if (!PROBLEM_CATEGORIES.includes(input.category)) {
        return fail(
            "INVALID_CATEGORY",
            "Choose what the problem is about: match, payment, " +
            "account, bug or other.");
    }

    if (typeof input.message !== "string") {
        return fail(
            "INVALID_MESSAGE",
            "Tell us what happened, in your own words.");
    }

    const message = input.message.trim();

    if (message.length < PROBLEM_MESSAGE_MIN ||
        message.length > PROBLEM_MESSAGE_MAX) {
        return fail(
            "INVALID_MESSAGE",
            `Your message must be ${PROBLEM_MESSAGE_MIN}-` +
            `${PROBLEM_MESSAGE_MAX} characters.`);
    }

    let matchId = null;

    if (input.matchId !== undefined && input.matchId !== null &&
        input.matchId !== "") {

        if (typeof input.matchId !== "string" ||
            !UUID_PATTERN.test(input.matchId)) {
            return fail(
                "INVALID_MATCH_ID",
                "That match reference is not recognised.");
        }

        matchId = input.matchId;

    }

    return {
        ok: true,
        category: input.category,
        message,
        matchId
    };

}

export default class SupportService {

    /**
     * Files one report for the token's subject.
     *
     * The rate limit is a database count over the last hour,
     * so it survives restarts and holds across processes. It
     * is a count-then-insert, not a lock: two reports filed in
     * the same instant at the boundary can both land. That is
     * acceptable for a help queue - the limit stops flooding,
     * it is not a money guard - and is stated here rather than
     * papered over.
     *
     * @param {object} db - pool (or client) with query()
     * @param {string} userId - verified token subject
     * @param {unknown} body - { category, message, matchId? }
     * @returns {Promise<{ok: true, report: object} |
     *   {ok: false, error: string, message?: string}>}
     */
    static async reportProblem(db, userId, body) {

        const valid = validateProblemReport(body);

        if (!valid.ok) {
            return valid;
        }

        const recent = await db.query(
            `
            SELECT COUNT(*)::bigint AS recent
            FROM problem_reports
            WHERE user_id = $1
            AND created_at > NOW() - $2::interval
            `,
            [userId, PROBLEM_REPORT_WINDOW]
        );

        if (Number(recent.rows[0]?.recent || 0) >=
            PROBLEM_REPORT_LIMIT) {
            return fail(
                "RATE_LIMITED",
                `You can send ${PROBLEM_REPORT_LIMIT} reports ` +
                "an hour. Please wait a little, then try again " +
                "- your earlier reports are already with us.");
        }

        const inserted = await db.query(
            `
            INSERT INTO problem_reports
                (user_id, category, message, match_id)
            VALUES ($1, $2, $3, $4)
            RETURNING id, category, status, created_at
            `,
            [userId, valid.category, valid.message, valid.matchId]
        );

        const row = inserted.rows[0];

        return {
            ok: true,
            report: {
                id: row.id,
                category: row.category,
                status: row.status,
                createdAt: iso(row.created_at)
            }
        };

    }

    /**
     * The caller's own reports, newest first, capped. Scoped
     * to the token subject in the WHERE clause - there is no
     * parameter that widens it to anyone else.
     */
    static async myReports(db, userId) {

        const result = await db.query(
            `
            SELECT id, category, status, message, match_id,
                   created_at
            FROM problem_reports
            WHERE user_id = $1
            ORDER BY created_at DESC, id DESC
            LIMIT $2
            `,
            [userId, MY_REPORTS_LIMIT]
        );

        return result.rows.map((row) => ({
            id: row.id,
            category: row.category,
            status: row.status,
            message: row.message,
            matchId: row.match_id || null,
            createdAt: iso(row.created_at)
        }));

    }

}
