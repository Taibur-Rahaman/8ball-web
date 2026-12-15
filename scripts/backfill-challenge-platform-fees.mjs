// ============================================================
// CHALLENGE PLATFORM-FEE BACKFILL — OPERATOR CLI (Wave 8,
// 2026-12-15)
//
//   node scripts/backfill-challenge-platform-fees.mjs
//       DRY RUN (default): analyse and report, write nothing.
//
//   node scripts/backfill-challenge-platform-fees.mjs --apply
//       Insert the provable rows, in one transaction.
//
// ---- WHY ----
// Before migration 069, platform_fees admitted MATCH and
// TOURNAMENT rows only, so the fee retained at every
// challenge settlement (DUEL / KING / BRACKET / no-show - all
// through PostgresChallengeStore.settleToWinner) left the
// player ledger unrecorded: wallets + platform_fees +
// escrows stopped equalling deposits by exactly those fees.
// 069 + the settleToWinner insert record every settlement
// from then on. This script reconstructs the rows for
// settlements that already happened - where, and only
// where, the surviving records PROVE them.
//
// ---- WHAT PROVES A SETTLEMENT ----
// settleToWinner consumes every LOCKED escrow of the
// challenge in one transaction, marks them SETTLED, pays the
// winner a CHALLENGE_WIN ledger row (reference_id = the
// challenge, amount = net payout) and, for a King streak of
// 2+, a CHALLENGE_STREAK row (amount = the fee handed back).
// So for one settlement:
//
//     gross    = sum of the escrows it settled
//     retained = gross - CHALLENGE_WIN - CHALLENGE_STREAK
//     source_id = the winner's escrow id   (the 069 keying)
//     fee_bps  = round(retained * 10000 / gross)  (effective)
//
// exactly as the live insert computes them. created_at is
// the CHALLENGE_WIN row's timestamp: it was written in the
// settlement transaction, so the backfilled row lands in
// admin time series where the money actually moved, not
// where the operator happened to run this.
//
// Grouping settled escrows into settlements is the only
// hard part, and it is done only when the grouping is
// forced:
//
//   DUEL / BRACKET settle exactly once, at completion. One
//   CHALLENGE_WIN row, no LOCKED escrows left, status
//   COMPLETED, winner_id agreeing - then every SETTLED
//   escrow is that settlement's pot (BRACKET survivors;
//   voided branches were REFUNDED and never enter the pot).
//
//   KING settles once per defence, two escrows per defence
//   (champion + challenger), and the winner re-locks a fresh
//   fee inside the SAME transaction as the payout - so the
//   champion's next escrow carries the CHALLENGE_WIN row's
//   timestamp exactly (now() is the transaction start), the
//   challenger's lock falls strictly between the two payout
//   rows, and the winner of one defence is seated in the
//   next. Settled escrows in lock order therefore pair up
//   (1,2), (3,4), ... and every one of those facts is
//   checked. A still-open King challenge may hold the
//   champion's re-locked escrow (and a joined challenger's)
//   LOCKED; that pair is the NEXT defence, not a settled
//   one, and is checked the same way.
//
// Anything that does not fit - a settled escrow with no
// payout row, a payout with no settled escrow, an escrow
// amount that is not the challenge entry fee, a streak row
// that maps to no payout (or leaves a non-zero retained
// fee: the bonus IS the whole fee handed back), a negative
// retained fee, an existing CHALLENGE fee row that disagrees
// with the reconstruction or keys a non-winner escrow, an
// orphan fee row whose escrow is gone - refuses the WHOLE
// challenge: nothing is inserted for it, and it is counted
// and named in the report for manual review. A challenge is
// never half-backfilled on a guess.
//
// Settlements already recorded (a King challenge spanning
// the 069 deploy, or a second run of this script) are
// recognised by source_id and verified against the
// reconstruction; matching rows are counted as
// alreadyRecorded and left alone. That, plus ON CONFLICT
// (source_kind, source_id) DO NOTHING on the insert, is the
// idempotency: re-running inserts nothing twice.
//
// ---- SAFETY ----
// Dry-run is the default and runs in a READ ONLY
// transaction. --apply is the only write path, one
// REPEATABLE READ transaction for the whole run, and it
// refuses outright if migration 069 has not landed (the
// source_kind CHECK does not yet admit CHALLENGE) - the
// backfill must never be the thing that discovers that.
// This script talks only to the database in .env; it does
// not deploy, push, or touch the live site. Running it
// against production is an operator decision, taken after
// reading a dry-run report.
//
// Exit: 0 = analysis/apply completed (ambiguous challenges
// refused and reported is a completed run, not a failure),
// 1 = precondition or database failure, 2 = bad usage.
// ============================================================

import path from "node:path";
import { fileURLToPath } from "node:url";

const WIN = "CHALLENGE_WIN";
const STREAK = "CHALLENGE_STREAK";

// Report detail caps: counts are always exact; the named
// lists are for the operator's eyes and stop before they
// become a dump.
const MAX_PLANNED_DETAIL = 500;
const MAX_AMBIGUOUS_DETAIL = 100;

const ts = (value) => {
    const ms = value instanceof Date
        ? value.getTime()
        : Date.parse(value);
    return Number.isFinite(ms) ? ms : null;
};

const big = (value) => {
    try {
        return BigInt(value);
    } catch {
        return null;
    }
};

// round(retained * 10000 / gross), half up, in BigInt - the
// live insert's Math.round on non-negative amounts.
const effectiveBps = (retained, gross) =>
    Number((retained * 20000n + gross) / (2n * gross));

/**
 * Classify one challenge. Returns either
 *   { ok: true, settlements: [{sourceId, gross, retained,
 *      feeBps, settledAt, alreadyRecorded}] }
 * or { ok: false, reason } - one reason, the first proof
 * that failed; the challenge is refused whole either way.
 */
function classifyChallenge(challenge, escrows, ledger, feeRows) {

    const refuse = (reason) => ({ ok: false, reason });

    const entryFee = big(challenge.entry_fee);
    if (entryFee === null || entryFee <= 0n) {
        return refuse("ZERO_OR_BAD_ENTRY_FEE");
    }

    const settled = escrows.filter((e) => e.status === "SETTLED");
    const locked = escrows.filter((e) => e.status === "LOCKED");
    const refunded = escrows.filter((e) => e.status === "REFUNDED");
    if (settled.length + locked.length + refunded.length
            !== escrows.length) {
        return refuse("UNKNOWN_ESCROW_STATUS");
    }

    // Every escrow of a challenge is one entry fee, locked by
    // lockFee; a settled one was released in full, a locked
    // or refunded one released nothing. Anything else was
    // touched by something other than ChallengeService.
    for (const e of escrows) {
        if (big(e.amount) !== entryFee) {
            return refuse("ESCROW_AMOUNT_NOT_ENTRY_FEE");
        }
        const released = big(e.released_amount ?? 0);
        const expected = e.status === "SETTLED" ? entryFee : 0n;
        if (released !== expected) {
            return refuse("ESCROW_RELEASED_MISMATCH");
        }
        if (ts(e.created_at) === null) {
            return refuse("ESCROW_BAD_TIMESTAMP");
        }
    }

    const wins = ledger.filter((r) => r.type === WIN);
    const streaks = ledger.filter((r) => r.type === STREAK);
    if (wins.length === 0 || settled.length === 0) {
        return refuse("SETTLED_WITHOUT_PAYOUT_OR_VICE_VERSA");
    }
    for (const row of [...wins, ...streaks]) {
        if (big(row.amount) === null || big(row.amount) < 0n
                || ts(row.created_at) === null) {
            return refuse("LEDGER_BAD_ROW");
        }
    }

    // Existing CHALLENGE fee rows for this challenge's
    // escrows, by source escrow. One keying a non-settled
    // escrow cannot be a settlement record.
    const feeBySource = new Map();
    for (const fee of feeRows) {
        const escrow = escrows.find((e) => e.id === fee.source_id);
        if (!escrow || escrow.status !== "SETTLED") {
            return refuse("FEE_ROW_KEYS_NON_SETTLED_ESCROW");
        }
        feeBySource.set(fee.source_id, fee);
    }

    // Group settled escrows into settlements, per category.
    // Each group: { escrows, win, streakAmount }.
    const groups = [];

    if (challenge.category === "DUEL"
            || challenge.category === "BRACKET") {

        if (wins.length !== 1) {
            return refuse("MULTIPLE_PAYOUTS_SINGLE_SETTLE_CATEGORY");
        }
        if (streaks.length !== 0) {
            return refuse("STREAK_ROW_OUTSIDE_KING");
        }
        if (locked.length !== 0) {
            return refuse("LOCKED_ESCROWS_AFTER_SETTLEMENT");
        }
        if (challenge.status !== "COMPLETED"
                || challenge.winner_id !== wins[0].user_id) {
            return refuse("CHALLENGE_NOT_COMPLETED_BY_PAYOUT_WINNER");
        }
        if (challenge.category === "DUEL" && settled.length !== 2) {
            return refuse("DUEL_SETTLED_COUNT_NOT_TWO");
        }
        if (challenge.category === "BRACKET"
                && (settled.length < 1
                    || settled.length > challenge.size)) {
            return refuse("BRACKET_SETTLED_COUNT_OUT_OF_RANGE");
        }
        const winAt = ts(wins[0].created_at);
        if (settled.some((e) => ts(e.created_at) >= winAt)) {
            return refuse("ESCROW_LOCKED_NOT_BEFORE_PAYOUT");
        }
        groups.push({ escrows: settled, win: wins[0],
            streakAmount: 0n });

    } else if (challenge.category === "KING") {

        if (settled.length !== 2 * wins.length) {
            return refuse("KING_SETTLED_COUNT_NOT_TWO_PER_PAYOUT");
        }
        // Lock order. Ties cannot be ordered, and an
        // unordered pair is a guess - refuse.
        const ordered = [...settled].sort((a, b) =>
            ts(a.created_at) - ts(b.created_at));
        for (let i = 1; i < ordered.length; i += 1) {
            // The champion's re-lock shares the previous
            // payout's timestamp, and the challenger locks
            // after it, so equal neighbours are only legal
            // across a pair boundary - never inside a pair,
            // and the boundary checks below pin them exactly.
            if (i % 2 === 1
                    && ts(ordered[i].created_at)
                        <= ts(ordered[i - 1].created_at)) {
                return refuse("KING_PAIR_LOCKS_NOT_ORDERED");
            }
        }

        // Streak rows map to a payout by winner + the shared
        // settlement-transaction timestamp, at most one each.
        const streakByWin = new Map();
        for (const streak of streaks) {
            const matches = wins.filter((w) =>
                w.user_id === streak.user_id
                && ts(w.created_at) === ts(streak.created_at));
            if (matches.length !== 1
                    || streakByWin.has(matches[0].id)) {
                return refuse("STREAK_ROW_MAPS_TO_NO_SINGLE_PAYOUT");
            }
            streakByWin.set(matches[0].id, big(streak.amount));
        }

        for (let i = 0; i < wins.length; i += 1) {
            const pair = [ordered[2 * i], ordered[2 * i + 1]];
            const win = wins[i];
            const winAt = ts(win.created_at);
            const winnerEscrows = pair.filter(
                (e) => e.user_id === win.user_id);
            if (winnerEscrows.length !== 1
                    || pair[0].user_id === pair[1].user_id) {
                return refuse("KING_PAIR_NOT_WINNER_AND_CHALLENGER");
            }
            if (pair.some((e) => ts(e.created_at) >= winAt)) {
                return refuse("ESCROW_LOCKED_NOT_BEFORE_PAYOUT");
            }
            if (i > 0) {
                const prevWin = wins[i - 1];
                const prevWinAt = ts(prevWin.created_at);
                if (winAt <= prevWinAt) {
                    return refuse("KING_PAYOUTS_NOT_ORDERED");
                }
                // The defending champion is seated again,
                // on the escrow re-locked in the previous
                // settlement transaction; the challenger
                // locked strictly after it.
                const relock = pair.find(
                    (e) => e.user_id === prevWin.user_id);
                const challenger = pair.find(
                    (e) => e.user_id !== prevWin.user_id);
                if (!relock || !challenger
                        || ts(relock.created_at) !== prevWinAt
                        || ts(challenger.created_at) <= prevWinAt) {
                    return refuse("KING_DEFENCE_CHAIN_BROKEN");
                }
            }
            groups.push({ escrows: pair, win,
                streakAmount: streakByWin.get(win.id) ?? 0n });
        }

        // What is still LOCKED is the next defence's pot, or
        // nothing once the reign has ended.
        const lastWin = wins[wins.length - 1];
        if (locked.length === 0) {
            if (!["COMPLETED", "EXPIRED", "CANCELLED"]
                    .includes(challenge.status)) {
                return refuse("KING_OPEN_WITHOUT_CHAMPION_LOCK");
            }
            if (challenge.status === "COMPLETED"
                    && challenge.winner_id !== lastWin.user_id) {
                return refuse("CHALLENGE_NOT_COMPLETED_BY_PAYOUT_WINNER");
            }
        } else {
            if (locked.length > 2
                    || ["COMPLETED", "EXPIRED", "CANCELLED"]
                        .includes(challenge.status)) {
                return refuse("KING_LOCKED_ESCROWS_UNEXPLAINED");
            }
            const relock = locked.find(
                (e) => e.user_id === lastWin.user_id);
            if (!relock
                    || ts(relock.created_at)
                        !== ts(lastWin.created_at)) {
                return refuse("KING_DEFENCE_CHAIN_BROKEN");
            }
            const challenger = locked.find(
                (e) => e.user_id !== lastWin.user_id);
            if (locked.length === 2 && (!challenger
                    || ts(challenger.created_at)
                        <= ts(lastWin.created_at))) {
                return refuse("KING_DEFENCE_CHAIN_BROKEN");
            }
        }

    } else {
        return refuse("CATEGORY_NEVER_SETTLES_PAID");
    }

    // Per-settlement arithmetic and the existing-row check.
    const settlements = [];
    const claimedSources = new Set();
    for (const group of groups) {
        const gross = group.escrows.reduce(
            (sum, e) => sum + big(e.amount), 0n);
        const payout = big(group.win.amount);
        const retained = gross - payout - group.streakAmount;
        if (gross <= 0n || retained < 0n) {
            return refuse("RETAINED_FEE_NEGATIVE");
        }
        // The streak bonus is the whole fee handed back.
        if (group.streakAmount > 0n && retained !== 0n) {
            return refuse("STREAK_BONUS_NOT_WHOLE_FEE");
        }
        const winnerEscrows = group.escrows.filter(
            (e) => e.user_id === group.win.user_id);
        if (winnerEscrows.length !== 1) {
            return refuse("WINNER_ESCROW_NOT_UNIQUE");
        }
        const sourceId = winnerEscrows[0].id;
        claimedSources.add(sourceId);
        const feeBps = effectiveBps(retained, gross);
        const existing = feeBySource.get(sourceId);
        if (existing && (big(existing.gross_units) !== gross
                || big(existing.fee_units) !== retained
                || Number(existing.fee_bps) !== feeBps)) {
            return refuse("EXISTING_FEE_ROW_DISAGREES");
        }
        settlements.push({
            sourceId,
            gross,
            retained,
            feeBps,
            settledAt: group.win.created_at,
            alreadyRecorded: Boolean(existing)
        });
    }
    // A fee row keying a settled escrow that is no
    // settlement's winner escrow is not a record this
    // reconstruction can stand behind.
    for (const sourceId of feeBySource.keys()) {
        if (!claimedSources.has(sourceId)) {
            return refuse("FEE_ROW_KEYS_NON_WINNER_ESCROW");
        }
    }

    return { ok: true, settlements };
}

/**
 * Analyse (and with apply, insert) against a pool-like
 * handle with connect(). Never throws for ambiguous data -
 * that is reported; throws only on precondition/database
 * failure, after rolling back.
 */
export async function backfillChallengePlatformFees(db, {
    apply = false
} = {}) {

    const client = await db.connect();
    try {
        await client.query(apply
            ? "BEGIN ISOLATION LEVEL REPEATABLE READ"
            : "BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");

        // Preconditions: the tables and 069 itself.
        const ready = await client.query(`
            SELECT
                to_regclass('public.platform_fees') AS fees,
                to_regclass('public.escrows') AS escrows,
                to_regclass('public.challenges') AS challenges,
                to_regclass('public.wallet_transactions')
                    AS ledger,
                (SELECT pg_get_constraintdef(oid)
                   FROM pg_constraint
                  WHERE conrelid
                        = to_regclass('public.platform_fees')
                    AND conname = 'platform_fees_kind_check')
                    AS kind_check,
                (SELECT count(*) FROM information_schema.columns
                  WHERE table_name = 'escrows'
                    AND column_name = 'challenge_id')
                    AS escrow_challenge_col
        `);
        const r = ready.rows[0];
        if (!r.fees || !r.escrows || !r.challenges || !r.ledger
                || Number(r.escrow_challenge_col) !== 1) {
            throw new Error(
                "challenge/platform-fee tables are missing; "
                + "migrations are not current");
        }
        if (!r.kind_check || !r.kind_check.includes("CHALLENGE")) {
            throw new Error(
                "migration 069 has not landed: platform_fees "
                + "does not admit CHALLENGE rows yet");
        }

        // Candidate challenges: anything with a settled
        // challenge escrow, a challenge payout/streak ledger
        // row, or an existing CHALLENGE fee row on one of its
        // escrows. Orphans on either side are ambiguous by
        // construction and counted, never inserted.
        const orphanFees = await client.query(`
            SELECT count(*)::int AS n
              FROM platform_fees pf
              LEFT JOIN escrows e ON e.id = pf.source_id
             WHERE pf.source_kind = 'CHALLENGE' AND e.id IS NULL
        `);
        const orphanLedger = await client.query(`
            SELECT count(*)::int AS n
              FROM wallet_transactions wt
              LEFT JOIN challenges c ON c.id = wt.reference_id
             WHERE wt.type IN ('${WIN}', '${STREAK}')
               AND c.id IS NULL
        `);

        const candidates = await client.query(`
            SELECT c.id, c.category, c.entry_fee, c.size,
                   c.status, c.winner_id
              FROM challenges c
             WHERE EXISTS (SELECT 1 FROM escrows e
                            WHERE e.challenge_id = c.id
                              AND e.status = 'SETTLED')
                OR EXISTS (SELECT 1 FROM wallet_transactions wt
                            WHERE wt.reference_id = c.id
                              AND wt.type IN ('${WIN}', '${STREAK}'))
                OR EXISTS (SELECT 1 FROM platform_fees pf
                            JOIN escrows e
                              ON e.id = pf.source_id
                            WHERE pf.source_kind = 'CHALLENGE'
                              AND e.challenge_id = c.id)
             ORDER BY c.created_at, c.id
        `);

        const report = {
            dryRun: !apply,
            challengesScanned: candidates.rows.length,
            settlementsProvable: 0,
            alreadyRecorded: 0,
            toInsert: 0,
            inserted: 0,
            conflictSkipped: 0,
            ambiguousChallenges: 0,
            orphanFeeRows: orphanFees.rows[0].n,
            orphanLedgerRows: orphanLedger.rows[0].n,
            totalGrossUnitsToInsert: "0",
            totalFeeUnitsToInsert: "0",
            ambiguousReasons: {},
            planned: [],
            plannedTruncated: false,
            ambiguous: [],
            ambiguousTruncated: false
        };
        let grossToInsert = 0n;
        let feeToInsert = 0n;
        const noteAmbiguous = (challengeId, reason) => {
            report.ambiguousChallenges += 1;
            report.ambiguousReasons[reason] =
                (report.ambiguousReasons[reason] || 0) + 1;
            if (report.ambiguous.length < MAX_AMBIGUOUS_DETAIL) {
                report.ambiguous.push({ challengeId, reason });
            } else {
                report.ambiguousTruncated = true;
            }
        };

        for (const challenge of candidates.rows) {
            const escrows = (await client.query(
                `SELECT id, user_id, amount, released_amount,
                        status, created_at
                   FROM escrows WHERE challenge_id = $1
                  ORDER BY created_at, id`,
                [challenge.id])).rows;
            const ledger = (await client.query(
                `SELECT id, user_id, type, amount, created_at
                   FROM wallet_transactions
                  WHERE reference_id = $1
                    AND type IN ('${WIN}', '${STREAK}')
                  ORDER BY created_at, id`,
                [challenge.id])).rows;
            const feeRows = (await client.query(
                `SELECT pf.source_id, pf.gross_units,
                        pf.fee_units, pf.fee_bps
                   FROM platform_fees pf
                   JOIN escrows e ON e.id = pf.source_id
                  WHERE pf.source_kind = 'CHALLENGE'
                    AND e.challenge_id = $1`,
                [challenge.id])).rows;

            const verdict = classifyChallenge(
                challenge, escrows, ledger, feeRows);
            if (!verdict.ok) {
                noteAmbiguous(challenge.id, verdict.reason);
                continue;
            }

            for (const s of verdict.settlements) {
                report.settlementsProvable += 1;
                if (s.alreadyRecorded) {
                    report.alreadyRecorded += 1;
                    continue;
                }
                report.toInsert += 1;
                grossToInsert += s.gross;
                feeToInsert += s.retained;
                if (report.planned.length < MAX_PLANNED_DETAIL) {
                    report.planned.push({
                        challengeId: challenge.id,
                        category: challenge.category,
                        sourceId: s.sourceId,
                        grossUnits: s.gross.toString(),
                        feeUnits: s.retained.toString(),
                        feeBps: s.feeBps,
                        settledAt: new Date(s.settledAt)
                            .toISOString()
                    });
                } else {
                    report.plannedTruncated = true;
                }

                if (apply) {
                    const inserted = await client.query(
                        `INSERT INTO platform_fees (
                             source_kind, source_id, gross_units,
                             fee_units, fee_bps, created_at)
                         VALUES ('CHALLENGE', $1, $2, $3, $4, $5)
                         ON CONFLICT (source_kind, source_id)
                         DO NOTHING
                         RETURNING id`,
                        [s.sourceId, s.gross.toString(),
                            s.retained.toString(), s.feeBps,
                            s.settledAt]);
                    if (inserted.rows.length === 1) {
                        report.inserted += 1;
                    } else {
                        // A concurrent settlement/backfill
                        // recorded it first; the unique index
                        // is the arbiter, as in settleToWinner.
                        report.conflictSkipped += 1;
                    }
                }
            }
        }

        report.totalGrossUnitsToInsert = grossToInsert.toString();
        report.totalFeeUnitsToInsert = feeToInsert.toString();

        await client.query(apply ? "COMMIT" : "ROLLBACK");
        return report;
    } catch (error) {
        try {
            await client.query("ROLLBACK");
        } catch {
            // The original error is the report.
        }
        throw error;
    } finally {
        client.release();
    }
}

const isCli = Boolean(process.argv[1])
    && path.resolve(process.argv[1])
        === path.resolve(fileURLToPath(import.meta.url));

if (isCli) {
    const args = process.argv.slice(2);
    const apply = args.includes("--apply");
    const unknown = args.filter((a) => a !== "--apply");
    if (unknown.length > 0) {
        console.error(
            `Unknown argument(s): ${unknown.join(" ")}\n`
            + "Usage: node scripts/"
            + "backfill-challenge-platform-fees.mjs [--apply]\n"
            + "Without --apply this is a dry run and writes "
            + "nothing.");
        process.exit(2);
    }

    // Imported here, not at module scope, so importing the
    // analysis above never builds the application pool.
    const { default: pool } = await import(
        "../server/config/database.js");
    try {
        const report = await backfillChallengePlatformFees(
            pool, { apply });
        console.log(JSON.stringify(report, null, 2));
        if (!apply) {
            console.error(
                "\nDRY RUN - nothing was written. "
                + "Re-run with --apply to insert the "
                + `${report.toInsert} provable row(s).`);
        }
        await pool.end();
        process.exit(0);
    } catch (error) {
        console.error(`Backfill refused/failed: ${error.message}`);
        await pool.end();
        process.exit(1);
    }
}
