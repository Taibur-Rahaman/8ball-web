// ============================================================
// BOT MATCHMAKING — SERVER WIRING TEST
// ============================================================
//
// Exercises the real bot lobby/matchmaking wiring against a
// REAL PostgreSQL database (scratch, disposable):
//
//   * MatchmakingService.join1v1(0) — the practice queue:
//     CREATED once, ALREADY_QUEUED twice, refused when the
//     auto-match toggle is OFF, and no wallet / escrow /
//     platform-fee / ledger row anywhere in the flow.
//   * fillWaitingMatchWithBot — the wait cap (TOO_SOON), the
//     paid refusal (PAID_BOT_FILL_NOT_SUPPORTED), the toggle
//     refusal (AUTO_MATCH_OFF), the evening-hour fill (decision
//     11: no peak deferral), and the fill: match PLAYING,
//     bot seat READY, pot still 0, audit CREATED, registry entry.
//   * finishBotMatch — human win / bot win, wrong reporter,
//     non-player winner, idempotent re-finish, and the escrow
//     guard (HAS_ESCROW).
//   * sweepBotFills (scoped test entry point) and
//     replayBotFillForResume (the reconnect replay).
//   * Conservation: the whole practice flow creates no money
//     rows at all (wallets + escrows + platform_fees = 0).
//
// The pure section (seat ids, the public opponent allowlist,
// the fill decision, the no-disclosure guard) needs no database
// and always runs.
//
// Run: node server/tests/BotMatchmakingTest.js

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

// ---- pure imports (no database, no config/database.js) ----
import {
    BOT_FILL_WAIT_MS,
    BOT_FILL_SWEEP_MS,
    seedFromString,
    botSeatUserId,
    publicBotOpponent,
    createBotMatchRegistry
} from "../bots/botMatchmaking.js";
import { createBotAuditLog } from "../bots/botAuditLog.js";
import { shouldFillWithBot } from "../bots/botScheduler.js";
import fs from "node:fs";
import {
    generateBotIdentity,
    BOT_PERSONAS
} from "../../src/game3d/bots/botPersonas.js";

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

const UUID_RE =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Fake "now" values, all 13 Dec 2026 UTC. The fill compares the
// match's created_at against the `now` it is passed, so fixtures
// backdate created_at relative to the SAME fake now — a real
// created_at against a fake now would always read TOO_SOON.
const OFF_PEAK_NOW = Date.UTC(2026, 11, 13, 3, 0, 0);
const PEAK_NOW = Date.UTC(2026, 11, 13, 18, 0, 0);

// ============================================================
// PURE — always runs
// ============================================================

section("pure: bot seat ids");

check("botSeatUserId is a UUID", UUID_RE.test(
    botSeatUserId("bot-sniper-bronze-42", crypto.randomUUID())));
check("botSeatUserId is deterministic for one match",
    botSeatUserId("bot-sniper-bronze-42", "11111111-2222-3333-4444-555555555555") ===
    botSeatUserId("bot-sniper-bronze-42", "11111111-2222-3333-4444-555555555555"));
check("botSeatUserId differs across matches",
    botSeatUserId("bot-sniper-bronze-42", "11111111-2222-3333-4444-555555555555") !==
    botSeatUserId("bot-sniper-bronze-42", "99999999-8888-7777-6666-555555555555"));
check("botSeatUserId differs across bots",
    botSeatUserId("bot-sniper-bronze-42", "11111111-2222-3333-4444-555555555555") !==
    botSeatUserId("bot-shark-bronze-42", "11111111-2222-3333-4444-555555555555"));
check("seedFromString is deterministic",
    seedFromString("11111111-2222-3333-4444-555555555555") ===
    seedFromString("11111111-2222-3333-4444-555555555555"));
check("fill wait is 30s and the sweep is 15s",
    BOT_FILL_WAIT_MS === 30_000 && BOT_FILL_SWEEP_MS === 15_000);

section("pure: the public opponent never leaks the hidden point");

const persona = BOT_PERSONAS[0];
const identity = generateBotIdentity(persona, "BRONZE", 7);
const pub = publicBotOpponent({ level: "HARD" }, identity, { aiLevel: "MEDIUM" });
const pubJson = JSON.stringify(pub);

check("public opponent carries the aiLevel override",
    pub.aiLevel === "MEDIUM");
check("public opponent carries no hidden-point key",
    !("hiddenPoint" in pub) && !("hidden_point" in pub) &&
    !("pointUsed" in pub) && !("hidden" in pub));
check("public opponent JSON names no hidden point",
    !/hiddenPoint|hidden_point|pointUsed/i.test(pubJson));
check("public opponent keys are exactly the allowlist",
    JSON.stringify(Object.keys(pub).sort()) === JSON.stringify(
        ["aiLevel", "avatar", "bio", "botId", "losses", "matches",
         "persona", "rank", "tier", "trophies", "username", "wins"]
            .sort()));
const visibleStrings = [pub.username, pub.bio, pub.tier, pub.rank]
    .filter((s) => typeof s === "string");
check("no player-visible string is labelled BOT",
    visibleStrings.every((s) => !/bot/i.test(s)));

section("pure: the fill decision (botScheduler)");

check("night hour fills",
    shouldFillWithBot({ hourUtc: 3, livePlayers: 0, tierLivePlayers: 0 }).fillWithBot === true);
check("evening hour with real players in-tier STILL fills (decision 11: no peak hours)",
    shouldFillWithBot({ hourUtc: 18, livePlayers: 5, tierLivePlayers: 3 }).fillWithBot === true);
check("evening hour with a thin tier fills",
    shouldFillWithBot({ hourUtc: 18, livePlayers: 5, tierLivePlayers: 1 }).fillWithBot === true);
check("one live player anywhere is enough to fill",
    shouldFillWithBot({ hourUtc: 18, livePlayers: 1, tierLivePlayers: 0 }).fillWithBot === true);
check("auto-match OFF never fills",
    shouldFillWithBot({ hourUtc: 3, livePlayers: 0, autoMatchOn: false }).fillWithBot === false);

section("pure: NO disclosure (decision 9)");

check("shared disclosure constant file is gone",
    !fs.existsSync(new URL("../../shared/constants/BotDisclosure.js", import.meta.url)));
check("server sends no disclosure field",
    !/BOT_MATCH_DISCLOSURE|disclosure:/.test(
        fs.readFileSync(new URL("../server.js", import.meta.url), "utf8")));
check("botAssignment exports no disclosure",
    !/BOT_MATCH_DISCLOSURE/.test(
        fs.readFileSync(new URL("../bots/botAssignment.js", import.meta.url), "utf8")));

section("pure: registry + audit log (fresh instances)");

{
    const registry = createBotMatchRegistry();
    const matchId = crypto.randomUUID();
    check("registry starts empty", registry.count() === 0);
    registry.set(matchId, { status: "CREATED" });
    check("registry get/has after set",
        registry.has(matchId) && registry.get(matchId).status === "CREATED");
    check("registry misses unknown ids", registry.get(crypto.randomUUID()) === null);
}

{
    const auditLog = createBotAuditLog();
    const created = auditLog.recordCreation({
        matchId: crypto.randomUUID(),
        botId: "bot-sniper-bronze-7",
        botPersona: persona,
        hiddenPointBand: "BRONZE",
        aiLevel: "MEDIUM",
        stake: 0,
        stakeBand: "practice",
        assignmentSource: "test",
        playerId: crypto.randomUUID()
    });
    check("audit creation records a CREATED entry",
        created.ok === true && typeof created.seq === "number");
    const entry = auditLog.recent(50)[0];
    check("a CREATED entry has no result yet",
        entry && entry.result === null && entry.status === "CREATED");
    check("a CREATED entry is excluded from the rolling rate",
        auditLog.rollingPlayerWinRate({}) === null);
    const settled = auditLog.recordResult(created.seq, "PLAYER_WIN");
    check("audit result settles the entry",
        settled.ok === true &&
        auditLog.recent(50)[0].result === "PLAYER_WIN" &&
        auditLog.recent(50)[0].status === "SETTLED");
    check("a double result is refused",
        auditLog.recordResult(created.seq, "BOT_WIN").ok === false);
    check("an unknown seq is refused",
        auditLog.recordResult(999999, "PLAYER_WIN").ok === false);
}

// ============================================================
// DATABASE — scratch only, skips cleanly without one
// (PaymentIntentTest shape: create, then try { migrate;
// redirect; all work } finally { end pools; cleanup }, so
// the scratch database reaches its cleanup on every path —
// see support/scratchLifecycleAudit.js, enforced by
// ScratchCleanupAndSweepTest F2)
// ============================================================

console.log("\n  -- database: practice queue, fill, finish --");

let pool = null;
let appPool = null;

{
    const permission = await checkCreateDatabasePermission();

    if (!permission.ok) {
        console.log("\nBOT MATCHMAKING (DATABASE)\n");
        console.log(`  SKIPPED - ${permission.reason}`);
        console.log(
            "  These tests require a live database. They have NOT " +
            "been executed.\n"
        );
        console.log(`\nBOT MATCHMAKING: ${passed} passed, ${failed} failed (pure only)\n`);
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
    await import("../services/MatchmakingService.js").catch(bootstrapFailed);
const { default: MatchService } =
    await import("../services/MatchService.js").catch(bootstrapFailed);
const {
    fillWaitingMatchWithBot,
    finishBotMatch,
    sweepBotFills,
    replayBotFillForResume,
    __sweepOnlyTheseMatchIdsForTests
} = await import("../bots/botMatchmaking.js").catch(bootstrapFailed);

pool = await (async () => scratchPool(scratch))()
    .catch(bootstrapFailed);

let dbFailed = false;

try {
    await pool.query("SELECT 1");
} catch (error) {
    console.log("\nBOT MATCHMAKING (DATABASE)\n");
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
            [`botmatch${userSeq}`, `botmatch${userSeq}@example.invalid`]
        );
        return rows[0].id;
    }

    async function setAutoMatch(userId, on) {
        await pool.query(
            "UPDATE users SET auto_match_enabled = $2 WHERE id = $1",
            [userId, on]
        );
    }

    async function moneyRowCount() {
        const wallets = await pool.query("SELECT COUNT(*)::INTEGER AS n FROM wallets");
        const escrows = await pool.query("SELECT COUNT(*)::INTEGER AS n FROM escrows");
        const fees = await pool.query("SELECT COUNT(*)::INTEGER AS n FROM platform_fees");
        const ledger = await pool.query("SELECT COUNT(*)::INTEGER AS n FROM wallet_transactions");
        return {
            wallets: wallets.rows[0].n,
            escrows: escrows.rows[0].n,
            fees: fees.rows[0].n,
            ledger: ledger.rows[0].n
        };
    }

    function moneyIsEmpty(counts) {
        return counts.wallets === 0 && counts.escrows === 0 &&
            counts.fees === 0 && counts.ledger === 0;
    }

    // A practice match for `userId`, aged `ageMs` before `nowMs`
    // (the fill's wait cap is 30s, so 31s is fillable, 0s is not).
    async function makePracticeMatch(userId, { nowMs, ageMs = 31_000 } = {}) {
        const joined = await MatchmakingService.join1v1(userId, 0);
        const matchId = joined.match.id;
        if (nowMs !== undefined) {
            await pool.query(
                "UPDATE matches SET created_at = $2 WHERE id = $1",
                [matchId, new Date(nowMs - ageMs).toISOString()]
            );
        }
        return matchId;
    }

    async function matchRow(matchId) {
        const { rows } = await pool.query(
            "SELECT * FROM matches WHERE id = $1", [matchId]);
        return rows[0];
    }

    async function seatsOf(matchId) {
        const { rows } = await pool.query(
            `
            SELECT user_id, seat_number, status
            FROM match_players
            WHERE match_id = $1
            ORDER BY seat_number
            `,
            [matchId]);
        return rows;
    }

    const moneyBefore = await moneyRowCount();
    check("scratch money tables start empty", moneyIsEmpty(moneyBefore));

    // ---- 1. the practice queue ----

    section("db: join1v1(0) — the practice queue");

    const alice = await makeUser();
    const joined = await MatchmakingService.join1v1(alice, 0);
    check("practice join returns CREATED + practice: true",
        joined.action === "CREATED" && joined.practice === true &&
        typeof joined.match.id === "string");
    const aliceMatch = joined.match.id;
    const row = await matchRow(aliceMatch);
    check("practice match is WAITING at 0 fee with a 0 pot",
        row.status === "WAITING" && Number(row.entry_fee) === 0 &&
        Number(row.pot_amount) === 0);
    const aliceSeats = await seatsOf(aliceMatch);
    check("practice match seats the human alone, seat 1 JOINED",
        aliceSeats.length === 1 &&
        aliceSeats[0].user_id === alice &&
        aliceSeats[0].seat_number === 1 &&
        aliceSeats[0].status === "JOINED");

    const again = await MatchmakingService.join1v1(alice, 0);
    check("a second practice join is ALREADY_QUEUED, same match",
        again.action === "ALREADY_QUEUED" && again.practice === true &&
        again.match.id === aliceMatch);
    check("no second match was created",
        (await pool.query(
            "SELECT COUNT(*)::INTEGER AS n FROM matches WHERE id = $1",
            [aliceMatch])).rows[0].n === 1);

    check("practice queue created no money rows",
        moneyIsEmpty(await moneyRowCount()));

    // ---- 2. auto-match OFF ----

    section("db: auto-match OFF refuses the practice queue");

    const bob = await makeUser();
    await setAutoMatch(bob, false);
    let offError = null;
    try {
        await MatchmakingService.join1v1(bob, 0);
    } catch (error) {
        offError = error;
    }
    check("auto-match OFF throws before any match is created",
        offError !== null && /Auto-matching is off/.test(offError.message));
    check("no match was created for the refused player",
        (await pool.query(
            `
            SELECT COUNT(*)::INTEGER AS n
            FROM match_players WHERE user_id = $1
            `, [bob])).rows[0].n === 0);

    // ---- 3. fill refusals ----

    section("db: fill refusals");

    // Too soon: Alice's match was created moments ago.
    {
        const auditLog = createBotAuditLog();
        const registry = createBotMatchRegistry();
        const filled = await fillWaitingMatchWithBot(pool, {
            matchId: aliceMatch, now: OFF_PEAK_NOW,
            auditLog, registry
        });
        check("a fresh practice match is TOO_SOON",
            filled.ok === false && filled.reason === "TOO_SOON");
    }

    // Paid: a WAITING 1 USDT match with one human seat.
    const carol = await makeUser();
    const paidMatch = await MatchService.createMatch("1V1", 1000000);
    await MatchService.addPlayer(paidMatch.id, carol, 1);
    await pool.query(
        "UPDATE matches SET created_at = $2 WHERE id = $1",
        [paidMatch.id, new Date(OFF_PEAK_NOW - 31_000).toISOString()]
    );
    {
        const auditLog = createBotAuditLog();
        const registry = createBotMatchRegistry();
        const filled = await fillWaitingMatchWithBot(pool, {
            matchId: paidMatch.id, now: OFF_PEAK_NOW,
            auditLog, registry
        });
        check("a paid match is refused, never silently queued",
            filled.ok === false &&
            filled.reason === "PAID_BOT_FILL_NOT_SUPPORTED");
        check("the refused paid match is still WAITING",
            (await matchRow(paidMatch.id)).status === "WAITING");
    }

    // Decision 11: aged practice match, busy tier, evening hour
    // — NO peak deferral; the fill happens at any hour.
    const dave = await makeUser();
    const daveMatch = await makePracticeMatch(dave, { nowMs: PEAK_NOW });
    {
        const auditLog = createBotAuditLog();
        const registry = createBotMatchRegistry();
        const filled = await fillWaitingMatchWithBot(pool, {
            matchId: daveMatch, now: PEAK_NOW,
            livePlayers: 5, tierLivePlayers: 3,
            auditLog, registry
        });
        check("evening hour with real players in-tier fills (no peak hours)",
            filled.ok === true);
        check("the filled match is PLAYING",
            (await matchRow(daveMatch)).status === "PLAYING");
    }

    // Auto-match OFF at fill time: the toggle was flipped after
    // the player queued.
    const erin = await makeUser();
    const erinMatch = await makePracticeMatch(erin, { nowMs: OFF_PEAK_NOW });
    await setAutoMatch(erin, false);
    {
        const auditLog = createBotAuditLog();
        const registry = createBotMatchRegistry();
        const filled = await fillWaitingMatchWithBot(pool, {
            matchId: erinMatch, now: OFF_PEAK_NOW,
            auditLog, registry
        });
        check("auto-match OFF at fill time refuses the fill",
            filled.ok === false && filled.reason === "AUTO_MATCH_OFF");
    }
    await setAutoMatch(erin, true);

    // ---- 4. the fill ----

    section("db: the fill");

    const frank = await makeUser();
    const frankMatch = await makePracticeMatch(frank, { nowMs: OFF_PEAK_NOW });
    const frankAudit = createBotAuditLog();
    const frankRegistry = createBotMatchRegistry();
    const filled = await fillWaitingMatchWithBot(pool, {
        matchId: frankMatch, now: OFF_PEAK_NOW,
        auditLog: frankAudit, registry: frankRegistry
    });
    check("fills the aged practice match",
        filled.ok === true && filled.match.id === frankMatch &&
        filled.humanUserId === frank &&
        UUID_RE.test(filled.botUserId));
    check("the filled match is PLAYING with a start time",
        (await matchRow(frankMatch)).status === "PLAYING" &&
        (await matchRow(frankMatch)).started_at !== null);
    const frankSeats = await seatsOf(frankMatch);
    check("the bot seat is seat 2, READY, at the fill's user id",
        frankSeats.length === 2 &&
        frankSeats[1].user_id === filled.botUserId &&
        frankSeats[1].seat_number === 2 &&
        frankSeats[1].status === "READY");
    check("the filled match pot is still 0",
        Number((await matchRow(frankMatch)).pot_amount) === 0);
    check("the bot payload carries a level enum and no hidden point",
        ["EASY", "MEDIUM", "HARD", "PRO"].includes(filled.bot.aiLevel) &&
        !/hiddenPoint|hidden_point|pointUsed/i.test(JSON.stringify(filled.bot)));
    check("the registry holds the fill, CREATED, stake 0",
        (() => {
            const e = frankRegistry.get(frankMatch);
            return e !== null && e.status === "CREATED" &&
                e.stake === 0 && e.humanUserId === frank &&
                e.botUserId === filled.botUserId &&
                typeof e.hiddenPointBand === "string";
        })());
    check("the audit holds a CREATED entry for the fill",
        (() => {
            const entries = frankAudit.recent(50)
                .filter((e) => e.matchId === frankMatch);
            return entries.length === 1 &&
                entries[0].result === null &&
                entries[0].status === "CREATED" &&
                entries[0].aiLevel === filled.bot.aiLevel &&
                entries[0].playerId === frank;
        })());
    check("the fill created no money rows",
        moneyIsEmpty(await moneyRowCount()));

    {
        const second = await fillWaitingMatchWithBot(pool, {
            matchId: frankMatch, now: OFF_PEAK_NOW,
            auditLog: frankAudit, registry: frankRegistry
        });
        check("a second fill of the same match is refused",
            second.ok === false &&
            (second.reason === "ALREADY_FILLED" ||
             second.reason === "NOT_WAITING"));
    }

    // ---- 5. the finish ----

    section("db: finishBotMatch");

    // Wrong reporter first: a stranger cannot close the match.
    {
        const stranger = await makeUser();
        const refused = await finishBotMatch(pool, {
            matchId: frankMatch,
            winnerUserId: frank,
            reporterUserId: stranger,
            auditLog: frankAudit, registry: frankRegistry
        });
        check("a non-human reporter is refused",
            refused.ok === false && refused.reason === "NOT_THE_HUMAN_SEAT");
    }

    // Non-player winner.
    {
        const refused = await finishBotMatch(pool, {
            matchId: frankMatch,
            winnerUserId: crypto.randomUUID(),
            reporterUserId: frank,
            auditLog: frankAudit, registry: frankRegistry
        });
        check("a winner who is not a seat is refused",
            refused.ok === false && refused.reason === "NOT_A_PLAYER");
        check("the refused match is still PLAYING",
            (await matchRow(frankMatch)).status === "PLAYING");
    }

    // Human win.
    const done = await finishBotMatch(pool, {
        matchId: frankMatch,
        winnerUserId: frank,
        reporterUserId: frank,
        auditLog: frankAudit, registry: frankRegistry
    });
    check("the human win closes the match",
        done.ok === true && done.result === "PLAYER_WIN" &&
        done.winnerUserId === frank);
    check("the finished match is FINISHED",
        (await matchRow(frankMatch)).status === "FINISHED");
    const doneSeats = await seatsOf(frankMatch);
    check("the winner is WINNER and the bot is LOSER",
        doneSeats[0].status === "WINNER" &&
        doneSeats[1].status === "LOSER");
    check("the audit now carries the result",
        (() => {
            const entries = frankAudit.recent(50)
                .filter((e) => e.matchId === frankMatch);
            return entries.length === 1 &&
                entries[0].result === "PLAYER_WIN" &&
                entries[0].status === "SETTLED";
        })());
    check("the finish created no money rows",
        moneyIsEmpty(await moneyRowCount()));

    // Idempotent re-finish.
    {
        const repeat = await finishBotMatch(pool, {
            matchId: frankMatch,
            winnerUserId: filled.botUserId,
            reporterUserId: frank,
            auditLog: frankAudit, registry: frankRegistry
        });
        check("a re-finish is idempotent and keeps the first result",
            repeat.ok === true && repeat.alreadyFinished === true &&
            repeat.result === "PLAYER_WIN");
        check("the re-finish did not rewrite the audit",
            frankAudit.recent(50)
                .filter((e) => e.matchId === frankMatch).length === 1);
    }

    // Bot win on a second match.
    const grace = await makeUser();
    const graceMatch = await makePracticeMatch(grace, { nowMs: OFF_PEAK_NOW });
    const graceAudit = createBotAuditLog();
    const graceRegistry = createBotMatchRegistry();
    const graceFilled = await fillWaitingMatchWithBot(pool, {
        matchId: graceMatch, now: OFF_PEAK_NOW,
        auditLog: graceAudit, registry: graceRegistry
    });
    const graceDone = await finishBotMatch(pool, {
        matchId: graceMatch,
        winnerUserId: graceFilled.botUserId,
        reporterUserId: grace,
        auditLog: graceAudit, registry: graceRegistry
    });
    check("a bot win closes the match as BOT_WIN",
        graceDone.ok === true && graceDone.result === "BOT_WIN");
    const graceSeats = await seatsOf(graceMatch);
    check("the bot win seats are LOSER (human) / WINNER (bot)",
        graceSeats[0].status === "LOSER" &&
        graceSeats[1].status === "WINNER");

    // Escrow guard: a match that somehow holds an escrow must
    // never close through the money-free path.
    const heidi = await makeUser();
    const heidiMatch = await makePracticeMatch(heidi, { nowMs: OFF_PEAK_NOW });
    const heidiAudit = createBotAuditLog();
    const heidiRegistry = createBotMatchRegistry();
    const heidiFilled = await fillWaitingMatchWithBot(pool, {
        matchId: heidiMatch, now: OFF_PEAK_NOW,
        auditLog: heidiAudit, registry: heidiRegistry
    });
    await pool.query(
        `
        INSERT INTO escrows (match_id, user_id, amount, status)
        VALUES ($1, $2, 1000000, 'LOCKED')
        `,
        [heidiMatch, heidi]
    );
    const guarded = await finishBotMatch(pool, {
        matchId: heidiMatch,
        winnerUserId: heidi,
        reporterUserId: heidi,
        auditLog: heidiAudit, registry: heidiRegistry
    });
    check("a match with an escrow refuses the money-free finish",
        guarded.ok === false && guarded.reason === "HAS_ESCROW");
    check("the guarded match is still PLAYING",
        (await matchRow(heidiMatch)).status === "PLAYING");
    await pool.query("DELETE FROM escrows WHERE match_id = $1", [heidiMatch]);
    const heidiDone = await finishBotMatch(pool, {
        matchId: heidiMatch,
        winnerUserId: heidi,
        reporterUserId: heidi,
        auditLog: heidiAudit, registry: heidiRegistry
    });
    check("the same match finishes once the escrow is gone",
        heidiDone.ok === true && heidiDone.result === "PLAYER_WIN");
    void heidiFilled;

    // ---- 6. the sweeper (scoped) + the reconnect replay ----

    section("db: sweeper + reconnect replay");

    const ivan = await makeUser();
    const ivanMatch = await makePracticeMatch(ivan, { nowMs: OFF_PEAK_NOW });
    const judy = await makeUser();
    const judyMatch = await makePracticeMatch(judy, { nowMs: OFF_PEAK_NOW });
    const ken = await makeUser();
    const kenMatch = await makePracticeMatch(ken, { nowMs: OFF_PEAK_NOW });
    const sweepAudit = createBotAuditLog();
    const sweepRegistry = createBotMatchRegistry();
    const summary = await __sweepOnlyTheseMatchIdsForTests(
        [ivanMatch, judyMatch], {
            pool,
            now: OFF_PEAK_NOW,
            auditLog: sweepAudit, registry: sweepRegistry
        }
    );
    check("the scoped sweep fills exactly the listed matches",
        summary.examined === 2 && summary.filled.length === 2 &&
        summary.filled.some((f) => f.matchId === ivanMatch) &&
        summary.filled.some((f) => f.matchId === judyMatch));
    check("the unlisted match was not filled",
        (await matchRow(kenMatch)).status === "WAITING");
    check("the sweep's fills carry bot payloads with no hidden point",
        summary.filled.every((f) =>
            ["EASY", "MEDIUM", "HARD", "PRO"].includes(f.bot.aiLevel) &&
            !/hiddenPoint|hidden_point/i.test(JSON.stringify(f.bot))));

    const replay = await replayBotFillForResume(pool, ivanMatch, ivan, {
        registry: sweepRegistry
    });
    check("the reconnect replay rebuilds the fill for the human",
        replay !== null &&
        replay.bot.username ===
            summary.filled.find((f) => f.matchId === ivanMatch).bot.username &&
        replay.bot.aiLevel ===
            summary.filled.find((f) => f.matchId === ivanMatch).bot.aiLevel &&
        replay.players.some((p) => p.userId === ivan) &&
        replay.players.some((p) => p.userId === replay.botUserId));
    const replayStranger = await replayBotFillForResume(pool, ivanMatch, judy, {
        registry: sweepRegistry
    });
    check("the replay refuses a stranger",
        replayStranger === null);
    const replayUnknown = await replayBotFillForResume(
        pool, crypto.randomUUID(), ivan, { registry: sweepRegistry });
    check("the replay refuses an unknown match",
        replayUnknown === null);

    // The unscoped production sweep entry point exists and runs
    // (it fills Ken's still-waiting match, nothing else).
    const prodSummary = await sweepBotFills(pool, {
        now: OFF_PEAK_NOW,
        auditLog: sweepAudit, registry: sweepRegistry
    });
    check("the production sweep fills the remaining aged match",
        prodSummary.filled.some((f) => f.matchId === kenMatch));

    // ---- 7. conservation ----

    section("db: conservation — the whole practice flow moves no money");

    const moneyAfter = await moneyRowCount();
    check("no wallet row was created",
        moneyAfter.wallets === 0);
    check("no escrow row was created",
        moneyAfter.escrows === 0);
    check("no platform-fee row was created",
        moneyAfter.fees === 0);
    check("no ledger row was created",
        moneyAfter.ledger === 0);
    check("wallets + escrows + platform_fees = deposits (0 = 0)",
        moneyIsEmpty(moneyAfter));

    await pool.end().catch(() => {});
}

} finally {

    // End BOTH pools before dropping the scratch database:
    // the test's scratchPool and the application pool the
    // services use (PaymentIntentTest pattern). Dropping the
    // database first terminates their idle connections and
    // the application pool's error handler logs the noise
    // after every passing run.
    try { if (pool) await pool.end(); } catch { /* already closed */ }
    appPool = (await import("../config/database.js")).default;
    try { if (appPool) await appPool.end(); } catch { /* already closed */ }
    await cleanupScratchDatabase(scratch);

}

console.log(`\nBOT MATCHMAKING: ${passed} passed, ${failed} failed\n`);
process.exitCode = failed === 0 ? 0 : 1;
