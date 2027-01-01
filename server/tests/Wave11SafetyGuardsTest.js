// ============================================================
// WAVE 11 SAFETY GUARDS (2026-12-15) — POSTGRESQL INTEGRATION
// ============================================================
//
// Three stated-but-unenforced safety rules, now enforced:
//
//   1. The stale-WAITING matchmaking sweep must never cancel
//      an undecided challenge match (WAITING by design until
//      ChallengeService decides it), however old it is. The
//      candidate query excludes challenge_id rows and
//      cancelWaitingMatch refuses them under its row lock
//      (CHALLENGE_MATCH), mirroring the tournament guard.
//   2. MatchSettlementService.settleMatch must refuse a match
//      whose challenge_id is set - challenge settlement owns
//      it. Normal paid 1v1 and tournament settlement are
//      proved unaffected in the same run.
//   3. A stale PLAYING bot match (player left mid-game, or a
//      restart lost the registry) is closed money-free by
//      sweepStaleBotMatches: CANCELLED, no winner, no wallet /
//      escrow / ledger row touched. Fresh, escrowed, paid,
//      human-vs-human, challenge and no-activity rows are
//      proved untouched; the sweep is idempotent.
//
// Step 175 (2026-12-18) extends rule 3: the sweep is bounded
// per tick (oldest first, backlog drains over ticks), a live
// game heartbeats its activity (touchBotMatchActivity) so
// staleness measures idleness rather than match age and a long
// game is never cancelled under its player, the restart case
// (no registry entry) and concurrent sweep/finish races close
// exactly once, and rating / hidden point / seat statuses do
// not move for a swept match.
//
// Scratch database only (BotMatchmakingTest shape). The pure
// section (threshold constant, ABANDONED audit outcome, wiring
// pins) needs no database and always runs.
//
// Run: node server/tests/Wave11SafetyGuardsTest.js

import "dotenv/config";

import {
    assertNotProduction,
    checkCreateDatabasePermission,
    createScratchDatabase,
    migrateScratchDatabase,
    redirectProcessToScratch,
    scratchDatabaseName,
    scratchPool,
    cleanupScratchDatabase
} from "./support/scratchDatabase.js";

import crypto from "node:crypto";
import fs from "node:fs";

// ---- pure imports (no database, no config/database.js) ----
import {
    BOT_MATCH_STALE_AFTER_MS,
    BOT_STALE_CLEANUP_BATCH_LIMIT,
    BOT_MATCH_ACTIVITY_INTERVAL_MS,
    botSeatUserId,
    createBotMatchRegistry
} from "../bots/botMatchmaking.js";
import { createBotAuditLog } from "../bots/botAuditLog.js";

let passed = 0;
let failed = 0;

function check(name, cond, detail = "") {
    if (cond) {
        passed += 1;
        console.log(`  PASS  ${name}`);
    } else {
        failed += 1;
        console.log(`  FAIL  ${name}${detail ? "  " + detail : ""}`);
    }
}

function section(t) {
    console.log(`\n  -- ${t} --`);
}

// ============================================================
// PURE — always runs
// ============================================================

section("pure: stale bot threshold mirrors the stranded window");

check("BOT_MATCH_STALE_AFTER_MS is the existing 30-minute window",
    BOT_MATCH_STALE_AFTER_MS === 30 * 60 * 1000);

section("pure: bounded batch + activity heartbeat (Step 175)");

check("one tick closes at most 50 stale bot matches",
    BOT_STALE_CLEANUP_BATCH_LIMIT === 50);
check("the activity heartbeat is once a minute, far inside " +
    "the stale window",
    BOT_MATCH_ACTIVITY_INTERVAL_MS === 60_000 &&
    BOT_MATCH_ACTIVITY_INTERVAL_MS * 10 <
        BOT_MATCH_STALE_AFTER_MS);
{
    const clientSrc = fs.readFileSync(
        new URL("../../src/game3d/bots/BotMatch.js",
            import.meta.url), "utf8");
    const mirrored = clientSrc.match(
        /BOT_MATCH_ACTIVITY_INTERVAL_MS\s*=\s*([\d_]+)/);
    check("the client heartbeat interval mirrors the server's",
        mirrored !== null &&
        Number(mirrored[1].replaceAll("_", "")) ===
            BOT_MATCH_ACTIVITY_INTERVAL_MS,
        mirrored ? mirrored[1] : "not found");
}

section("pure: ABANDONED audit outcome");

{
    const log = createBotAuditLog();
    const created = log.recordCreation({
        matchId: crypto.randomUUID(),
        botId: "bot-x", botPersona: "P", hiddenPointBand: "BRONZE",
        aiLevel: "EASY", stake: 0, stakeBand: "practice",
        assignmentSource: "hidden-point",
        playerId: crypto.randomUUID()
    });
    check("audit creation recorded", created.ok === true);
    const abandoned = log.recordResult(created.seq, "ABANDONED");
    check("ABANDONED is a terminal audit outcome",
        abandoned.ok === true);
    const entry = log.recent(1)[0];
    check("ABANDONED carries no winner (playerWon null)",
        entry.result === "ABANDONED" && entry.playerWon === null &&
        entry.status === "ABANDONED");
    check("ABANDONED is excluded from the rolling win rate",
        log.rollingPlayerWinRate({}) === null);
    check("ABANDONED is not decisive in the summary",
        log.summary().decisive === 0 &&
        log.summary().playerWinRate === null);
    check("a second result after ABANDONED is refused",
        log.recordResult(created.seq, "PLAYER_WIN").ok === false);
    check("an unknown result is still refused",
        log.recordResult(999999, "MAYBE").ok === false);
}

section("pure: wiring pins");

{
    const serverSrc = fs.readFileSync(
        new URL("../server.js", import.meta.url), "utf8");
    check("server.js wires sweepStaleBotMatches at the stranded threshold",
        /sweepStaleBotMatches\(pgPool, \{\s*staleAfterMs: STRANDED_MATCH_TIMEOUT_MS/.test(serverSrc));
    // Re-baselined 2026-12-31: the disclosed House Computer paid
    // fallback added two named sweeps (houseFallbackTimer for the
    // 10s offer + knockout fill, houseBotPlayTimer for the
    // server-authoritative bot turn). Five in total, not a new
    // practice-bot path.
    check("no new timer: exactly five setInterval calls (3 practice + 2 house computer)",
        (serverSrc.match(/setInterval\(/g) || []).length === 5,
        String((serverSrc.match(/setInterval\(/g) || []).length));
    check("server.js wires the activity heartbeat handler",
        /socket\.on\("botMatch:activity"/.test(serverSrc) &&
        /touchBotMatchActivity\(pgPool, \{/.test(serverSrc));
    const matchmakingSrc = fs.readFileSync(
        new URL("../services/MatchmakingService.js", import.meta.url),
        "utf8");
    check("stale-WAITING candidate query excludes challenge matches",
        /AND tournament_id IS NULL\s*\n\s*AND challenge_id IS NULL/.test(matchmakingSrc));
    check("cancelWaitingMatch refuses challenge matches by name",
        matchmakingSrc.includes('reason: "CHALLENGE_MATCH"'));
    const settlementSrc = fs.readFileSync(
        new URL("../services/MatchSettlementService.js", import.meta.url),
        "utf8");
    check("settlement refuses challenge matches by name",
        settlementSrc.includes("challenge settlement owns it"));
}

// ============================================================
// DATABASE — scratch only, skips cleanly without one
// ============================================================

console.log("\n  -- database: challenge guards + stale bot cleanup --");

let pool = null;
let appPool = null;

{
    const permission = await checkCreateDatabasePermission();

    if (!permission.ok) {
        console.log("\nWAVE 11 SAFETY GUARDS (DATABASE)\n");
        console.log(`  SKIPPED - ${permission.reason}`);
        console.log(
            "  These tests require a live database. They have NOT " +
            "been executed.\n"
        );
        console.log(
            `\nWAVE 11 SAFETY GUARDS: ${passed} passed, ` +
            `${failed} failed (pure only)\n`);
        process.exit(failed === 0 ? 0 : 1);
    }
}

const scratch = scratchDatabaseName();
assertNotProduction(scratch);

await createScratchDatabase(scratch);

try {

    await migrateScratchDatabase(scratch);
    redirectProcessToScratch(scratch);

    console.log(`  scratch database : ${scratch}`);
    console.log("  production       : REFUSED");

const bootstrapFailed = async (error) => {
    await cleanupScratchDatabase(scratch);
    throw error;
};

// ---- IMPORTED AFTER THE REDIRECT ----
const { default: MatchmakingService } =
    await import("../services/MatchmakingService.js")
        .catch(bootstrapFailed);
const { default: MatchSettlementService } =
    await import("../services/MatchSettlementService.js")
        .catch(bootstrapFailed);
const {
    sweepStaleBotMatches,
    touchBotMatchActivity,
    finishBotMatch,
    __sweepStaleBotOnlyTheseMatchIdsForTests
} = await import("../bots/botMatchmaking.js").catch(bootstrapFailed);

pool = await (async () => scratchPool(scratch))()
    .catch(bootstrapFailed);

let dbFailed = false;

try {
    await pool.query("SELECT 1");
} catch (error) {
    console.log("\nWAVE 11 SAFETY GUARDS (DATABASE)\n");
    console.log(
        `  SKIPPED - PostgreSQL unreachable (${error.code || error.message})`
    );
    console.log(
        "  These tests require a live database. They have NOT " +
        "been executed.\n"
    );
    dbFailed = true;
}

if (!dbFailed) {

    // ---- fixtures ----

    let userSeq = 0;
    async function makeUser() {
        userSeq += 1;
        const { rows } = await pool.query(
            `
            INSERT INTO users (username, email, password_hash)
            VALUES ($1, $2, 'x')
            RETURNING id
            `,
            [`wave11_${userSeq}`,
             `wave11_${userSeq}@example.invalid`]
        );
        return rows[0].id;
    }

    async function makeWallet(userId, available, locked) {
        await pool.query(
            `
            INSERT INTO wallets
                (user_id, available_balance, locked_balance)
            VALUES ($1, $2, $3)
            `,
            [userId, available, locked]
        );
    }

    async function matchRow(matchId) {
        const { rows } = await pool.query(
            "SELECT * FROM matches WHERE id = $1", [matchId]);
        return rows[0];
    }

    async function makeMatch({
        mode = "1V1", status = "WAITING", entryFee = 0,
        tournamentId = null, challengeId = null,
        createdMinutesAgo = 0, activityMinutesAgo = null,
        seats = []
    } = {}) {
        const { rows } = await pool.query(
            `
            INSERT INTO matches
                (mode, status, entry_fee, pot_amount,
                 tournament_id, challenge_id, created_at,
                 started_at, last_activity_at)
            VALUES ($1, $2, $3, 0, $4, $5,
                    NOW() - ($6::bigint * INTERVAL '1 minute'),
                    CASE WHEN $2::varchar = 'PLAYING'
                        THEN NOW() - ($6::bigint *
                                      INTERVAL '1 minute')
                        ELSE NULL END,
                    CASE WHEN $7::bigint IS NULL THEN NULL
                        ELSE NOW() - ($7::bigint *
                                      INTERVAL '1 minute')
                    END)
            RETURNING id
            `,
            [mode, status, entryFee, tournamentId, challengeId,
             createdMinutesAgo, activityMinutesAgo]
        );
        const matchId = rows[0].id;
        for (let i = 0; i < seats.length; i += 1) {
            await pool.query(
                `
                INSERT INTO match_players
                    (match_id, user_id, seat_number, status)
                VALUES ($1, $2, $3, $4)
                `,
                [matchId, seats[i], i + 1,
                 status === "PLAYING" ? "READY" : "JOINED"]
            );
        }
        return matchId;
    }

    async function moneyCounts() {
        const one = async (table) => (await pool.query(
            `SELECT COUNT(*)::INTEGER AS n FROM ${table}`)).rows[0].n;
        return {
            wallets: await one("wallets"),
            escrows: await one("escrows"),
            fees: await one("platform_fees"),
            ledger: await one("wallet_transactions")
        };
    }

    const alice = await makeUser();
    const bob = await makeUser();
    const carol = await makeUser();
    const dave = await makeUser();

    // ---- 1. stale-WAITING sweep vs challenge match ----

    section("db: stale-WAITING sweep never cancels a challenge match");

    const { rows: challengeRows } = await pool.query(
        `
        INSERT INTO challenges
            (creator_id, category, tier, entry_fee, size,
             status, expires_at)
        VALUES ($1, 'PRACTICE', 'PRACTICE', 0, 2,
                'IN_PROGRESS', NOW() + INTERVAL '1 hour')
        RETURNING id
        `,
        [alice]
    );
    const challengeId = challengeRows[0].id;

    // Undecided challenge table, an hour old: WAITING by design.
    const challengeMatch = await makeMatch({
        mode: "CHALLENGE", status: "WAITING", entryFee: 0,
        challengeId, createdMinutesAgo: 60,
        seats: [alice, bob]
    });

    // A genuinely stale paid WAITING match beside it: the sweep
    // must still reap this one and refund the locked stake.
    const STAKE = 2_000_000;
    await makeWallet(carol, 8_000_000, STAKE);
    const stalePaid = await makeMatch({
        mode: "1V1", status: "WAITING", entryFee: STAKE,
        createdMinutesAgo: 60, seats: [carol]
    });
    await pool.query(
        `INSERT INTO escrows (match_id, user_id, amount, status)
         VALUES ($1, $2, $3, 'LOCKED')`,
        [stalePaid, carol, STAKE]);

    const reapSummary =
        await MatchmakingService.__reapOnlyTheseMatchIdsForTests(
            [challengeMatch, stalePaid]);
    check("reaper examines only the non-challenge candidate",
        reapSummary.examined === 1,
        JSON.stringify(reapSummary));
    check("reaper still cancels + refunds the stale paid match",
        reapSummary.cancelled === 1 &&
        reapSummary.refundedAmount === STAKE);
    check("challenge match survives the sweep, still WAITING",
        (await matchRow(challengeMatch)).status === "WAITING");
    check("stale paid match is CANCELLED",
        (await matchRow(stalePaid)).status === "CANCELLED");
    const carolWallet = (await pool.query(
        `SELECT available_balance, locked_balance
         FROM wallets WHERE user_id = $1`, [carol])).rows[0];
    check("stale paid stake returned to available",
        Number(carolWallet.available_balance) === 10_000_000 &&
        Number(carolWallet.locked_balance) === 0);

    // Direct cancels refuse too, player and system alike.
    const directCancel = await MatchmakingService.cancelWaitingMatch(
        challengeMatch, alice);
    check("player cancel of a challenge match is refused",
        directCancel.ok === false &&
        directCancel.reason === "CHALLENGE_MATCH");
    const systemCancel = await MatchmakingService.cancelWaitingMatch(
        challengeMatch, null, { system: true });
    check("system cancel of a challenge match is refused",
        systemCancel.ok === false &&
        systemCancel.reason === "CHALLENGE_MATCH");
    check("challenge match still WAITING after direct cancels",
        (await matchRow(challengeMatch)).status === "WAITING");

    // Disconnect release: alice's own WAITING 1v1 goes, the
    // challenge table she sits at does not.
    const aliceWaiting = await makeMatch({
        mode: "1V1", status: "WAITING", entryFee: 0,
        seats: [alice]
    });
    const released =
        await MatchmakingService.cancelWaitingMatchesOf(alice);
    check("disconnect release cancels only the 1v1 search",
        released.length === 1 &&
        released[0].matchId === aliceWaiting);
    check("challenge match survives the disconnect release",
        (await matchRow(challengeMatch)).status === "WAITING");

    // ---- 2. settlement challenge_id guard ----

    section("db: settlement refuses challenge_id, others unaffected");

    await pool.query(
        `UPDATE matches SET status = 'PLAYING',
            started_at = NOW(), last_activity_at = NOW()
         WHERE id = $1`, [challengeMatch]);
    let settleError = null;
    try {
        await MatchSettlementService.settleMatch(challengeMatch, alice);
    } catch (error) {
        settleError = error;
    }
    // Wave 12 (P0-1): settleMatch now DELEGATES challenge
    // matches to ChallengeService.recordMatchResult before
    // BEGIN. This fixture's challenge has no participants, so
    // delegation refuses NOT_PARTICIPANT and nothing settles
    // here - the Wave 11 "challenge settlement owns it"
    // refusal is superseded by delegation (real challenge
    // settlement is pinned by ChallengePlayLoopTest).
    check("settleMatch delegates a PLAYING challenge match " +
        "(refused by challenge settlement, not settled here)",
        settleError !== null &&
        /Refusing to settle challenge match/.test(settleError.message),
        settleError ? settleError.message : "no error");
    check("the refusal is not phrased as a benign repeat",
        settleError !== null && !/already/i.test(settleError.message));
    const afterRefusal = await matchRow(challengeMatch);
    check("refused challenge match is untouched (PLAYING, no winner)",
        afterRefusal.status === "PLAYING" &&
        afterRefusal.winner_id === null);

    await pool.query(
        `UPDATE matches SET status = 'FINISHED',
            winner_id = $2, finished_at = NOW()
         WHERE id = $1`, [challengeMatch, alice]);
    let repeatError = null;
    try {
        await MatchSettlementService.settleMatch(challengeMatch, alice);
    } catch (error) {
        repeatError = error;
    }
    // Wave 12 (P0-1): FINISHED challenge matches also delegate
    // (recordMatchResult is idempotent on replay for real
    // challenges); this participant-less fixture refuses the
    // same way instead of reading as already-settled.
    // Delegation is idempotent on a FINISHED match: it
    // returns the already-recorded outcome (no error, no
    // second payout) rather than throwing.
    const finishedRow = await matchRow(challengeMatch);
    check("FINISHED challenge match delegates idempotently " +
        "(no double settle, winner unchanged)",
        (repeatError === null ||
            /Refusing to settle challenge match/
                .test(repeatError.message)) &&
        finishedRow.status === "FINISHED" &&
        finishedRow.winner_id === alice,
        repeatError ? repeatError.message : "idempotent ok");

    // Normal paid 1v1 settlement still pays the pot minus fee.
    await makeWallet(alice, 8_000_000, STAKE);
    await makeWallet(bob, 8_000_000, STAKE);
    const paidMatch = await makeMatch({
        mode: "1V1", status: "PLAYING", entryFee: STAKE,
        activityMinutesAgo: 0, seats: [alice, bob]
    });
    for (const userId of [alice, bob]) {
        await pool.query(
            `INSERT INTO escrows (match_id, user_id, amount, status)
             VALUES ($1, $2, $3, 'LOCKED')`,
            [paidMatch, userId, STAKE]);
    }
    const settled = await MatchSettlementService.settleMatch(
        paidMatch, alice);
    check("paid 1v1 settlement succeeds",
        settled.success === true && settled.totalPot === STAKE * 2);
    check("paid 1v1 match is FINISHED with the winner recorded",
        (await matchRow(paidMatch)).status === "FINISHED" &&
        (await matchRow(paidMatch)).winner_id === alice);
    const aliceWallet = (await pool.query(
        `SELECT available_balance, locked_balance
         FROM wallets WHERE user_id = $1`, [alice])).rows[0];
    check("winner paid pot minus the 10% platform fee",
        Number(aliceWallet.available_balance) ===
            8_000_000 + Math.floor(STAKE * 2 * 0.9) &&
        Number(aliceWallet.locked_balance) === 0);

    // Tournament bracket settlement still advances, no money.
    const { rows: tournamentRows } = await pool.query(
        `
        INSERT INTO tournaments (name, status, entry_fee, max_players)
        VALUES ('wave11', 'IN_PROGRESS', 0, 4)
        RETURNING id
        `);
    const bracketMatch = await makeMatch({
        mode: "1V1", status: "PLAYING", entryFee: 0,
        tournamentId: tournamentRows[0].id,
        activityMinutesAgo: 0, seats: [carol, dave]
    });
    const advanced = await MatchSettlementService.settleMatch(
        bracketMatch, carol);
    check("tournament settlement succeeds (TOURNAMENT_ADVANCE)",
        advanced.success === true &&
        advanced.status === "TOURNAMENT_ADVANCE" &&
        advanced.totalPot === 0);
    check("bracket match is FINISHED with the winner recorded",
        (await matchRow(bracketMatch)).status === "FINISHED" &&
        (await matchRow(bracketMatch)).winner_id === carol);

    // ---- 3. stale PLAYING bot-match cleanup ----

    section("db: stale PLAYING bot match cleanup");

    const botSeat = (matchId) =>
        botSeatUserId("bot-wave11", matchId);

    // The stale bot match, with registry + audit entries as a
    // real fill leaves them.
    const staleBot = await makeMatch({
        mode: "1V1", status: "PLAYING", entryFee: 0,
        createdMinutesAgo: 45, activityMinutesAgo: 45,
        seats: [dave]
    });
    await pool.query(
        `INSERT INTO match_players
            (match_id, user_id, seat_number, status)
         VALUES ($1, $2, 2, 'READY')`,
        [staleBot, botSeat(staleBot)]);
    const registry = createBotMatchRegistry();
    const auditLog = createBotAuditLog();
    const auditCreated = auditLog.recordCreation({
        matchId: staleBot, botId: "bot-wave11", botPersona: "P",
        hiddenPointBand: "BRONZE", aiLevel: "EASY", stake: 0,
        stakeBand: "practice", assignmentSource: "hidden-point",
        playerId: dave
    });
    registry.set(staleBot, {
        matchId: staleBot, humanUserId: dave,
        botUserId: botSeat(staleBot), status: "CREATED",
        result: null, winnerUserId: null,
        auditSeq: auditCreated.seq
    });

    // Neighbours that must NOT be touched.
    const freshBot = await makeMatch({
        mode: "1V1", status: "PLAYING", entryFee: 0,
        activityMinutesAgo: 0, seats: [dave]
    });
    await pool.query(
        `INSERT INTO match_players
            (match_id, user_id, seat_number, status)
         VALUES ($1, $2, 2, 'READY')`,
        [freshBot, botSeat(freshBot)]);

    const escrowedBot = await makeMatch({
        mode: "1V1", status: "PLAYING", entryFee: 0,
        createdMinutesAgo: 45, activityMinutesAgo: 45,
        seats: [dave]
    });
    await pool.query(
        `INSERT INTO match_players
            (match_id, user_id, seat_number, status)
         VALUES ($1, $2, 2, 'READY')`,
        [escrowedBot, botSeat(escrowedBot)]);
    await pool.query(
        `INSERT INTO escrows (match_id, user_id, amount, status)
         VALUES ($1, $2, $3, 'LOCKED')`,
        [escrowedBot, dave, STAKE]);

    const humanHuman = await makeMatch({
        mode: "1V1", status: "PLAYING", entryFee: 0,
        createdMinutesAgo: 45, activityMinutesAgo: 45,
        seats: [alice, bob]
    });

    const paidBotLike = await makeMatch({
        mode: "1V1", status: "PLAYING", entryFee: STAKE,
        createdMinutesAgo: 45, activityMinutesAgo: 45,
        seats: [dave]
    });
    await pool.query(
        `INSERT INTO match_players
            (match_id, user_id, seat_number, status)
         VALUES ($1, $2, 2, 'READY')`,
        [paidBotLike, botSeat(paidBotLike)]);

    const { rows: challenge2Rows } = await pool.query(
        `
        INSERT INTO challenges
            (creator_id, category, tier, entry_fee, size,
             status, expires_at)
        VALUES ($1, 'PRACTICE', 'PRACTICE', 0, 2,
                'IN_PROGRESS', NOW() + INTERVAL '1 hour')
        RETURNING id
        `,
        [alice]
    );
    const challengePlaying = await makeMatch({
        mode: "CHALLENGE", status: "PLAYING", entryFee: 0,
        challengeId: challenge2Rows[0].id,
        createdMinutesAgo: 45, activityMinutesAgo: 45,
        seats: [alice]
    });
    await pool.query(
        `INSERT INTO match_players
            (match_id, user_id, seat_number, status)
         VALUES ($1, $2, 2, 'READY')`,
        [challengePlaying, botSeat(challengePlaying)]);

    const nullActivityBot = await makeMatch({
        mode: "1V1", status: "PLAYING", entryFee: 0,
        createdMinutesAgo: 45, activityMinutesAgo: null,
        seats: [dave]
    });
    await pool.query(
        `INSERT INTO match_players
            (match_id, user_id, seat_number, status)
         VALUES ($1, $2, 2, 'READY')`,
        [nullActivityBot, botSeat(nullActivityBot)]);

    // Rating + hidden point of the stale match's human: a swept
    // (undecided) match must move neither - only a decided
    // result moves them, and nobody won this one.
    await pool.query(
        "UPDATE users SET rating = 1234 WHERE id = $1", [dave]);
    await pool.query(
        `INSERT INTO player_skill_points
            (user_id, stake_band, hidden_point, matches_played)
         VALUES ($1, 'practice', 1234, 7)
         ON CONFLICT (user_id, stake_band) DO UPDATE
         SET hidden_point = 1234, matches_played = 7`,
        [dave]);
    const seatsBefore = (await pool.query(
        `SELECT seat_number, status FROM match_players
         WHERE match_id = $1 ORDER BY seat_number`, [staleBot])).rows;

    const moneyBefore = await moneyCounts();

    const allIds = [staleBot, freshBot, escrowedBot, humanHuman,
        paidBotLike, challengePlaying, nullActivityBot];
    const cleanup =
        await __sweepStaleBotOnlyTheseMatchIdsForTests(allIds, {
            pool, staleAfterMs: BOT_MATCH_STALE_AFTER_MS,
            auditLog, registry
        });
    check("cleanup examines only the stale bot match",
        cleanup.examined === 1, JSON.stringify(cleanup));
    check("cleanup closes exactly the stale bot match",
        cleanup.cleaned.length === 1 &&
        cleanup.cleaned[0] === staleBot &&
        cleanup.failed === 0);
    const cleanedRow = await matchRow(staleBot);
    check("stale bot match is CANCELLED, finished, no winner",
        cleanedRow.status === "CANCELLED" &&
        cleanedRow.finished_at !== null &&
        cleanedRow.winner_id === null);
    for (const [name, id] of [
        ["fresh bot match", freshBot],
        ["escrowed bot-like match", escrowedBot],
        ["human-vs-human match", humanHuman],
        ["paid bot-like match", paidBotLike],
        ["challenge match", challengePlaying],
        ["no-activity bot match", nullActivityBot]
    ]) {
        check(`${name} is untouched (still PLAYING)`,
            (await matchRow(id)).status === "PLAYING");
    }
    const moneyAfter = await moneyCounts();
    check("cleanup touched no wallet/escrow/fee/ledger row",
        JSON.stringify(moneyAfter) === JSON.stringify(moneyBefore),
        `${JSON.stringify(moneyBefore)} -> ${JSON.stringify(moneyAfter)}`);
    check("registry entry is ABANDONED",
        registry.get(staleBot).status === "ABANDONED" &&
        registry.get(staleBot).result === "ABANDONED");
    const auditEntry = auditLog.recent(1)[0];
    check("audit entry is ABANDONED with no winner",
        auditEntry.result === "ABANDONED" &&
        auditEntry.playerWon === null);
    const daveRating = (await pool.query(
        "SELECT rating FROM users WHERE id = $1", [dave])).rows[0];
    const daveSkill = (await pool.query(
        `SELECT hidden_point, matches_played
         FROM player_skill_points
         WHERE user_id = $1 AND stake_band = 'practice'`,
        [dave])).rows[0];
    check("a swept match moves neither rating nor hidden point",
        daveRating.rating === 1234 &&
        daveSkill.hidden_point === 1234 &&
        daveSkill.matches_played === 7);
    const seatsAfter = (await pool.query(
        `SELECT seat_number, status FROM match_players
         WHERE match_id = $1 ORDER BY seat_number`, [staleBot])).rows;
    check("seat statuses are untouched (no winner, no loser)",
        JSON.stringify(seatsAfter) ===
            JSON.stringify(seatsBefore),
        JSON.stringify(seatsAfter));

    // Idempotent: a repeat sweep finds nothing to do.
    const repeat =
        await __sweepStaleBotOnlyTheseMatchIdsForTests(allIds, {
            pool, staleAfterMs: BOT_MATCH_STALE_AFTER_MS,
            auditLog, registry
        });
    check("repeat cleanup is a no-op (idempotent)",
        repeat.examined === 0 && repeat.cleaned.length === 0 &&
        repeat.failed === 0);
    check("stale bot match stays CANCELLED after the repeat",
        (await matchRow(staleBot)).status === "CANCELLED");

    // ---- 4. Step 175: restart, concurrency, batch, heartbeat ----

    section("db: stale bot cleanup after a restart (no registry)");

    async function makeBotMatch(human, activityMinutesAgo) {
        const id = await makeMatch({
            mode: "1V1", status: "PLAYING", entryFee: 0,
            createdMinutesAgo: activityMinutesAgo,
            activityMinutesAgo, seats: [human]
        });
        await pool.query(
            `INSERT INTO match_players
                (match_id, user_id, seat_number, status)
             VALUES ($1, $2, 2, 'READY')`,
            [id, botSeat(id)]);
        return id;
    }

    // No registry entry, no audit entry: exactly what a restart
    // leaves. Identification is from the database alone.
    const restartBot = await makeBotMatch(carol, 45);
    const restartRegistry = createBotMatchRegistry();
    const restartAudit = createBotAuditLog();
    const restartMoney = await moneyCounts();
    const restartSweep =
        await __sweepStaleBotOnlyTheseMatchIdsForTests(
            [restartBot], {
                pool, staleAfterMs: BOT_MATCH_STALE_AFTER_MS,
                auditLog: restartAudit, registry: restartRegistry
            });
    check("a stale bot match with no registry entry is cleaned",
        restartSweep.cleaned.length === 1 &&
        (await matchRow(restartBot)).status === "CANCELLED" &&
        (await matchRow(restartBot)).winner_id === null);
    check("the restart cleanup touched no money row",
        JSON.stringify(await moneyCounts()) ===
            JSON.stringify(restartMoney));

    section("db: concurrent sweeps close exactly once");

    const raceBot = await makeBotMatch(carol, 45);
    const [sweepA, sweepB] = await Promise.all([
        __sweepStaleBotOnlyTheseMatchIdsForTests([raceBot], {
            pool, staleAfterMs: BOT_MATCH_STALE_AFTER_MS,
            auditLog: createBotAuditLog(),
            registry: createBotMatchRegistry()
        }),
        __sweepStaleBotOnlyTheseMatchIdsForTests([raceBot], {
            pool, staleAfterMs: BOT_MATCH_STALE_AFTER_MS,
            auditLog: createBotAuditLog(),
            registry: createBotMatchRegistry()
        })
    ]);
    check("two concurrent sweeps clean the match exactly once",
        sweepA.cleaned.length + sweepB.cleaned.length === 1 &&
        sweepA.failed + sweepB.failed === 0 &&
        (await matchRow(raceBot)).status === "CANCELLED",
        `${JSON.stringify(sweepA)} ${JSON.stringify(sweepB)}`);

    section("db: finish vs sweep race ends in one outcome");

    const finishRaceBot = await makeBotMatch(dave, 45);
    const raceRegistry = createBotMatchRegistry();
    const raceAudit = createBotAuditLog();
    const raceCreated = raceAudit.recordCreation({
        matchId: finishRaceBot, botId: "bot-wave11",
        botPersona: "P", hiddenPointBand: "BRONZE",
        aiLevel: "EASY", stake: 0, stakeBand: "practice",
        assignmentSource: "hidden-point", playerId: dave
    });
    raceRegistry.set(finishRaceBot, {
        matchId: finishRaceBot, humanUserId: dave,
        botUserId: botSeat(finishRaceBot), status: "CREATED",
        result: null, winnerUserId: null,
        auditSeq: raceCreated.seq
    });
    const raceMoney = await moneyCounts();
    const [finishResult, sweepResult] = await Promise.all([
        finishBotMatch(pool, {
            matchId: finishRaceBot, winnerUserId: dave,
            reporterUserId: dave,
            auditLog: raceAudit, registry: raceRegistry
        }),
        __sweepStaleBotOnlyTheseMatchIdsForTests(
            [finishRaceBot], {
                pool, staleAfterMs: BOT_MATCH_STALE_AFTER_MS,
                auditLog: raceAudit, registry: raceRegistry
            })
    ]);
    const raceRow = await matchRow(finishRaceBot);
    const finishedWon = raceRow.status === "FINISHED" &&
        raceRow.winner_id === null && finishResult.ok === true &&
        sweepResult.cleaned.length === 0;
    const sweptWon = raceRow.status === "CANCELLED" &&
        raceRow.winner_id === null &&
        sweepResult.cleaned.length === 1 &&
        finishResult.ok === false;
    check("exactly one of finish / sweep wins the race",
        finishedWon !== sweptWon,
        `${raceRow.status} finish=${JSON.stringify(finishResult)} ` +
        `sweep=${JSON.stringify(sweepResult)}`);
    check("the race touched no money row",
        JSON.stringify(await moneyCounts()) ===
            JSON.stringify(raceMoney));
    check("the audit holds exactly one terminal outcome",
        ["PLAYER_WIN", "ABANDONED"].includes(
            raceAudit.recent(1)[0].result));

    section("db: bounded batch per tick, oldest first");

    const batchOldest = await makeBotMatch(carol, 90);
    const batchMiddle = await makeBotMatch(carol, 60);
    const batchNewest = await makeBotMatch(carol, 45);
    const batchIds = [batchNewest, batchOldest, batchMiddle];
    const batchFirst =
        await __sweepStaleBotOnlyTheseMatchIdsForTests(batchIds, {
            pool, staleAfterMs: BOT_MATCH_STALE_AFTER_MS,
            limit: 2,
            auditLog: createBotAuditLog(),
            registry: createBotMatchRegistry()
        });
    check("one tick examines and cleans at most the limit",
        batchFirst.examined === 2 &&
        batchFirst.cleaned.length === 2 &&
        batchFirst.limit === 2,
        JSON.stringify(batchFirst));
    check("the oldest rows go first, the newest waits",
        (await matchRow(batchOldest)).status === "CANCELLED" &&
        (await matchRow(batchMiddle)).status === "CANCELLED" &&
        (await matchRow(batchNewest)).status === "PLAYING");
    const batchSecond =
        await __sweepStaleBotOnlyTheseMatchIdsForTests(batchIds, {
            pool, staleAfterMs: BOT_MATCH_STALE_AFTER_MS,
            limit: 2,
            auditLog: createBotAuditLog(),
            registry: createBotMatchRegistry()
        });
    check("the next tick drains the rest of the backlog",
        batchSecond.cleaned.length === 1 &&
        (await matchRow(batchNewest)).status === "CANCELLED");
    let badLimitError = null;
    try {
        await __sweepStaleBotOnlyTheseMatchIdsForTests(batchIds, {
            pool, staleAfterMs: BOT_MATCH_STALE_AFTER_MS, limit: 0
        });
    } catch (error) {
        badLimitError = error;
    }
    check("a non-positive limit is refused, never unbounded",
        badLimitError !== null &&
        /positive integer limit/.test(badLimitError.message));

    section("db: activity heartbeat keeps a live game alive");

    // A game filled 45 minutes ago and still being played: its
    // activity is stale by the clock, but the heartbeat proves
    // it live and the sweep must leave it alone.
    const liveBot = await makeBotMatch(dave, 45);
    const liveMoney = await moneyCounts();
    const touched = await touchBotMatchActivity(pool, {
        matchId: liveBot, reporterUserId: dave
    });
    check("the human seat's heartbeat advances activity",
        touched.ok === true && touched.touched === true);
    const liveRow = await matchRow(liveBot);
    check("activity is fresh after the heartbeat",
        Date.now() - new Date(liveRow.last_activity_at).getTime() <
            BOT_MATCH_ACTIVITY_INTERVAL_MS);
    const throttled = await touchBotMatchActivity(pool, {
        matchId: liveBot, reporterUserId: dave
    });
    check("a second heartbeat inside the interval is throttled",
        throttled.ok === true && throttled.touched === false &&
        (await matchRow(liveBot)).last_activity_at.getTime() ===
            liveRow.last_activity_at.getTime());
    const liveSweep =
        await __sweepStaleBotOnlyTheseMatchIdsForTests([liveBot], {
            pool, staleAfterMs: BOT_MATCH_STALE_AFTER_MS,
            auditLog: createBotAuditLog(),
            registry: createBotMatchRegistry()
        });
    check("a heartbeating game is never swept, however old",
        liveSweep.examined === 0 &&
        (await matchRow(liveBot)).status === "PLAYING");

    // Refusals leave activity byte-identical: someone else's
    // seat, a human-vs-human match, an escrowed match.
    const strangerTouch = await touchBotMatchActivity(pool, {
        matchId: liveBot, reporterUserId: alice
    });
    check("a non-seat heartbeat touches nothing",
        strangerTouch.touched === false &&
        (await matchRow(liveBot)).last_activity_at.getTime() ===
            liveRow.last_activity_at.getTime());
    const humanActivityBefore =
        (await matchRow(humanHuman)).last_activity_at;
    const humanTouch = await touchBotMatchActivity(pool, {
        matchId: humanHuman, reporterUserId: alice
    });
    check("a human-vs-human match cannot be heartbeated",
        humanTouch.touched === false &&
        (await matchRow(humanHuman)).last_activity_at.getTime() ===
            humanActivityBefore.getTime());
    const escrowedTouch = await touchBotMatchActivity(pool, {
        matchId: escrowedBot, reporterUserId: dave
    });
    check("an escrowed match cannot be heartbeated",
        escrowedTouch.touched === false &&
        (await matchRow(escrowedBot)).status === "PLAYING");
    check("heartbeats touched no money row",
        JSON.stringify(await moneyCounts()) ===
            JSON.stringify(liveMoney));

    // The player leaves: heartbeats stop, activity ages out,
    // and the same row is cleaned on the stale window.
    await pool.query(
        `UPDATE matches
         SET last_activity_at = NOW() - INTERVAL '45 minutes'
         WHERE id = $1`, [liveBot]);
    const leftSweep =
        await __sweepStaleBotOnlyTheseMatchIdsForTests([liveBot], {
            pool, staleAfterMs: BOT_MATCH_STALE_AFTER_MS,
            auditLog: createBotAuditLog(),
            registry: createBotMatchRegistry()
        });
    check("once heartbeats stop, the row ages out and is cleaned",
        leftSweep.cleaned.length === 1 &&
        (await matchRow(liveBot)).status === "CANCELLED" &&
        (await matchRow(liveBot)).winner_id === null);

    // The unscoped production entry point runs and finds no
    // further eligible row in this scratch database.
    const production = await sweepStaleBotMatches(pool, {
        staleAfterMs: BOT_MATCH_STALE_AFTER_MS, auditLog, registry
    });
    check("production sweep cleans nothing further",
        production.cleaned.length === 0 && production.failed === 0,
        JSON.stringify(production));
    check("production sweep reports its bounded limit",
        production.limit === BOT_STALE_CLEANUP_BATCH_LIMIT);

    await pool.end().catch(() => {});
}

} finally {

    try { if (pool) await pool.end(); } catch { /* already closed */ }
    appPool = (await import("../config/database.js")).default;
    try { if (appPool) await appPool.end(); } catch { /* already closed */ }
    await cleanupScratchDatabase(scratch);

}

console.log(
    `\nWAVE 11 SAFETY GUARDS: ${passed} passed, ${failed} failed\n`);
process.exitCode = failed === 0 ? 0 : 1;
