// ============================================================
// SETTLEMENT STATUS GUARD - POSTGRESQL INTEGRATION TEST
// ============================================================
//
// Exercises the REAL MatchSettlementService.settleMatch() and the
// REAL EscrowService.refund() against a REAL PostgreSQL database.
// The guards under test are row-lock guards inside transactions,
// so mocking them would test nothing.
//
// ---- FIXTURE SAFETY ----
// Every row is created by this run, tracked, and deleted in a
// finally block strictly by the ids it created. It never reads,
// writes or repairs pre-existing rows. Pre-existing LOCKED
// escrows and pre-existing WAITING matches are snapshotted before
// the first fixture exists and compared afterwards to prove they
// were untouched.
//
// Unlike the reaper, settleMatch() and refund() act on exactly
// the match id they are handed - they perform no discovery sweep
// - so no scoping mechanism is required here. Passing only
// fixture ids IS the isolation.
//
// Run: node server/tests/SettlementStatusGuardTest.js

import "dotenv/config";

// ---- CP401: the scratch-database helper ----
//
// The services that reach server/config/database.js are NOT
// imported here. That module builds the shared pool at module
// load from the DB_NAME environment variable, so importing them
// before the redirect would bind that pool to whatever .env
// names - the production database. They are imported after the
// redirect, at the pool construction below.
import {
    checkCreateDatabasePermission,
    createScratchDatabase,
    dropScratchDatabase,
    migrateScratchDatabase,
    redirectProcessToScratch,
    scratchDatabaseName,
    scratchPool,
    scratchConnectionProof,
    cleanupScratchDatabase
} from "./support/scratchDatabase.js";
import {
    bootstrapCleanup,
    endPool,
    runTeardownSteps
} from "./support/suiteTeardown.js";
import crypto from "node:crypto";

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

const STAKE = 2000000;
const START_AVAILABLE = 10000000;

const created = { users: [], matches: [] };

// ============================================================
// CP401: SCRATCH DATABASE FIRST, THEN THE APPLICATION
// ============================================================
//
// This suite used to build its pool from the DB_NAME environment
// variable directly. .env names the production database, and this
// suite WRITES. CP399's Tripwire A made that harmless by giving
// every suite a DB_NAME that is not a real database, but it also
// left this suite unable to reach a usable database at all.
//
// It now follows the pattern CP399 proved on
// MoneyIngressProviderDispatchTest: create a scratch database,
// redirect, and only THEN import the services that reach the
// shared pool. The pool is built for the scratch database BY
// NAME, so the environment variable is not read here any more.
//
// Every assertion, fixture and cleanup step below is unchanged.
// The reachability gate that follows is kept too - it now proves
// the SCRATCH database is reachable.

let scratch = null;

{
    const permission = await checkCreateDatabasePermission();

    if (!permission.ok) {
        console.log("\nSETTLEMENT STATUS GUARD\n");
        console.log(`  SKIPPED - ${permission.reason}`);
        console.log(
            "  These tests require a live database. They have NOT "
            + "been executed.\n"
        );
        process.exit(2);
    }

    scratch = scratchDatabaseName();

    await createScratchDatabase(scratch);

    // ---- CP402: DO NOT ORPHAN THE SCRATCH DATABASE ----
    //
    // The main run below is already wrapped in try/finally, so a
    // failing assertion always drops the scratch database. The
    // BOOTSTRAP was not: a migration or redirect failure between
    // CREATE and that try would have left an
    // 8ball_integration_<pid>_<ts> database behind on every
    // attempt.
    //
    // PaymentEventIngestionTest guards exactly this window, and
    // this now matches it.
    try {

        await migrateScratchDatabase(scratch);

        // Only now may DB_NAME name a usable database.
        redirectProcessToScratch(scratch);

    } catch (error) {

        await cleanupScratchDatabase(scratch);
        throw error;

    }

    console.log(`  scratch database : ${scratch}`);
    console.log("  production       : REFUSED");
}

// CP534X.15: both pools are declared before either is built, so a
// failure at any step below can end whichever already exist.
let appPool = null;
let pool = null;

// CP534V: from here to the main try a throw or an exit would
// orphan the scratch database, so every step cleans it up first.
// CP534X.15: and ends every pool built so far BEFORE the drop, each
// failure reported by name; the original error is what escapes.
const bootstrapFailed = async (error) => {
    await bootstrapCleanup({
        pools: [["the test pool", () => pool],
            ["the application pool", () => appPool]],
        drop: () => cleanupScratchDatabase(scratch)
    });
    throw error;
};

// CP534X.14: the APPLICATION pool - config/database.js's default
// export. MatchSettlementService.settleMatch and EscrowService.refund
// take no db at all; both call pool.connect() on it directly. Taken
// first, right after the redirect, so it is built from the
// redirected DB_* and is in hand for the finally; left open, the
// drop's backend termination would kill its idle clients (57P01), as
// CP534X.3 saw in TurnTimeoutTest.
appPool = (await import("../config/database.js")
    .catch(bootstrapFailed)).default;

pool = await (async () => scratchPool(scratch))()
    .catch(bootstrapFailed);

// ---- IMPORTED AFTER THE REDIRECT ----
const { default: MatchSettlementService, SETTLEABLE_STATUS } =
    await import("../services/MatchSettlementService.js").catch(bootstrapFailed);

const { default: EscrowService } =
    await import("../wallet/EscrowService.js").catch(bootstrapFailed);


try {
    await pool.query("SELECT 1");
} catch (error) {
    console.log("\nSETTLEMENT STATUS GUARD\n");
    console.log(
        "  SKIPPED - PostgreSQL unreachable " +
        `(${error.code || error.message})`
    );
    console.log(
        "  These tests require a live database. They have NOT " +
        "been executed.\n"
    );
    // CP534X.15: both pools ended before the drop, nothing swallowed -
    // and a SKIP only when every cleanup step succeeded.
    const released = await bootstrapCleanup({
        pools: [["the test pool", () => pool],
            ["the application pool", () => appPool]],
        drop: () => cleanupScratchDatabase(scratch)
    });
    process.exit(released.ok ? 2 : 1);
}

// ------------------------------------------------------------

/**
 * users.username is varchar(30). Same short-tag scheme as
 * WaitingMatchReaperTest, for the same reason: a timestamp-based
 * tag overflowed and aborted setup before a single assertion ran.
 *   "s1710_" (6) + label (<=6) + "_" (1) + 12 = <= 25 chars
 */
async function makeUser(label) {

    const id = crypto.randomUUID();

    const shortLabel = String(label).slice(0, 6);
    const unique = id.replace(/-/g, "").slice(0, 12);

    const tag = `s1710_${shortLabel}_${unique}`;
    const email = `${unique}@t.invalid`;

    if (tag.length > 30 || email.length > 30) {
        throw new Error(
            `fixture tag too long: "${tag}" (${tag.length}) / ` +
            `"${email}" (${email.length})`
        );
    }

    await pool.query(
        `
        INSERT INTO users (id, username, email, password_hash)
        VALUES ($1, $2, $3, $4)
        `,
        [id, tag, email, "x"]
    );

    await pool.query(
        `
        INSERT INTO wallets
            (user_id, available_balance, locked_balance)
        VALUES ($1, $2, 0)
        `,
        [id, START_AVAILABLE]
    );

    created.users.push(id);

    return id;

}

/**
 * A two-player paid match in an arbitrary status, with both
 * stakes genuinely moved available -> locked and both escrows
 * LOCKED. The money is real so the guards have something to
 * refuse to move.
 */
async function makeMatch(status, userIds) {

    const matchId = crypto.randomUUID();

    await pool.query(
        `
        INSERT INTO matches
            (id, mode, entry_fee, pot_amount, status, created_at)
        VALUES ($1, '1V1', $2, $3, $4, NOW())
        `,
        [matchId, STAKE, STAKE * userIds.length, status]
    );

    created.matches.push(matchId);

    let seat = 1;

    for (const userId of userIds) {

        await pool.query(
            `
            INSERT INTO match_players
                (match_id, user_id, seat_number, status)
            VALUES ($1, $2, $3, 'JOINED')
            `,
            [matchId, userId, seat]
        );

        seat += 1;

        await pool.query(
            `
            UPDATE wallets
            SET available_balance = available_balance - $1,
                locked_balance = locked_balance + $1
            WHERE user_id = $2
            `,
            [STAKE, userId]
        );

        await pool.query(
            `
            INSERT INTO escrows (match_id, user_id, amount, status)
            VALUES ($1, $2, $3, 'LOCKED')
            `,
            [matchId, userId, STAKE]
        );

    }

    return matchId;

}

async function wallet(userId) {
    const r = await pool.query(
        `SELECT available_balance, locked_balance
         FROM wallets WHERE user_id = $1`, [userId]);
    return {
        available: Number(r.rows[0].available_balance),
        locked: Number(r.rows[0].locked_balance)
    };
}

async function matchRow(id) {
    const r = await pool.query(
        `SELECT status, winner_id, finished_at
         FROM matches WHERE id = $1`, [id]);
    return r.rows[0] || null;
}

async function escrows(id) {
    const r = await pool.query(
        `SELECT id, user_id, status FROM escrows
         WHERE match_id = $1 ORDER BY user_id`, [id]);
    return r.rows;
}

async function ledger(matchId) {
    const r = await pool.query(
        `SELECT user_id, type, amount
         FROM wallet_transactions
         WHERE reference_id = $1
         ORDER BY type, user_id`, [matchId]);
    return r.rows;
}

async function expectThrow(fn) {
    try {
        await fn();
        return null;
    } catch (error) {
        return error.message || String(error);
    }
}

/** Pre-existing LOCKED escrows, excluding this run's fixtures. */
async function foreignLocked() {
    const r = await pool.query(
        `
        SELECT COUNT(*)::int AS n,
               COALESCE(SUM(amount), 0)::bigint AS total
        FROM escrows
        WHERE status = 'LOCKED'
        AND match_id <> ALL($1::uuid[])
        `,
        [created.matches.length
            ? created.matches
            : [crypto.randomUUID()]]
    );
    return { n: r.rows[0].n, total: String(r.rows[0].total) };
}

/** Every match not created here, by status. */
async function foreignMatchCensus() {
    const r = await pool.query(
        `
        SELECT status, COUNT(*)::int AS n
        FROM matches
        WHERE id <> ALL($1::uuid[])
        GROUP BY status
        ORDER BY status
        `,
        [created.matches.length
            ? created.matches
            : [crypto.randomUUID()]]
    );
    return JSON.stringify(r.rows);
}

async function cleanup() {
    for (const m of created.matches) {
        await pool.query(
            "DELETE FROM wallet_transactions WHERE reference_id = $1",
            [m]).catch(() => {});
        await pool.query(
            "DELETE FROM escrows WHERE match_id = $1", [m])
            .catch(() => {});
        await pool.query(
            "DELETE FROM match_players WHERE match_id = $1", [m])
            .catch(() => {});
        await pool.query("DELETE FROM matches WHERE id = $1", [m])
            .catch(() => {});
    }
    for (const u of created.users) {
        await pool.query(
            "DELETE FROM wallet_transactions WHERE user_id = $1", [u])
            .catch(() => {});
        await pool.query("DELETE FROM wallets WHERE user_id = $1", [u])
            .catch(() => {});
        await pool.query("DELETE FROM users WHERE id = $1", [u])
            .catch(() => {});
    }
}

console.log("\nSETTLEMENT STATUS GUARD (PostgreSQL)\n");

const lockedBefore = await foreignLocked().catch(bootstrapFailed);
const censusBefore = await foreignMatchCensus().catch(bootstrapFailed);

console.log(
    `  (pre-existing LOCKED escrows: ${lockedBefore.n}, ` +
    `total ${lockedBefore.total})\n`
);

try {

    // ========================================================
    section("0. both pools are on the scratch database");
    // ========================================================
    //
    // CP534X.14: before any behaviour. The reachability gate above
    // only ever asked the TEST pool; settlement and refund write
    // through the application pool.
    {
        const testProof = await scratchConnectionProof(pool, scratch);

        check("0a this test's pool is on the disposable scratch database",
            testProof.ok, testProof.problems.join("; "));

        const appProof = await scratchConnectionProof(appPool, scratch);

        check("0b the APPLICATION pool is on the same disposable " +
            "scratch database", appProof.ok, appProof.problems.join("; "));

        if (!testProof.ok || !appProof.ok) {
            throw new Error(
                "REFUSING TO CONTINUE: a pool is not on the scratch database.");
        }
    }

    // ========================================================
    section("1-8. PLAYING settles - the real gameplay path");
    // ========================================================

    {
        const a = await makeUser("winner");
        const b = await makeUser("loser");

        const matchId = await makeMatch("PLAYING", [a, b]);

        const beforeA = await wallet(a);
        const beforeB = await wallet(b);

        const result =
            await MatchSettlementService.settleMatch(matchId, a);

        const afterA = await wallet(a);
        const afterB = await wallet(b);

        check("1  settlement succeeded",
            result.success === true &&
            result.totalPot === STAKE * 2,
            JSON.stringify(result));

        // Re-baselined 2026-12-13 (fee decided 2026-12-06, Javed):
        // the platform keeps 10% of the pot; the winner is paid
        // the pot less the fee. Pinned here on the outcome itself
        // so checks 2 and 8a below can trust winnerPayout.
        check("1b the 10% platform fee is taken and recorded",
            result.platformFee === 400000 &&
            result.winnerPayout === result.totalPot - 400000 &&
            result.winnerPayout === 3600000,
            JSON.stringify(result));

        check("2  winner credited the pot less the 10% fee",
            afterA.available === beforeA.available + result.winnerPayout,
            `${beforeA.available} -> ${afterA.available}`);

        check("3  winner locked released",
            afterA.locked === beforeA.locked - STAKE);

        check("4  loser available UNCHANGED",
            afterB.available === beforeB.available,
            `${beforeB.available} -> ${afterB.available}`);

        check("5  loser locked released",
            afterB.locked === beforeB.locked - STAKE);

        check("6  both escrows SETTLED",
            (await escrows(matchId))
                .every((e) => e.status === "SETTLED"));

        const m = await matchRow(matchId);

        check("7  match FINISHED with winner and timestamp",
            m.status === "FINISHED" &&
            m.winner_id === a &&
            m.finished_at !== null,
            JSON.stringify(m));

        const rows = await ledger(matchId);

        // Re-baselined 2026-12-13 (fee decided 2026-12-06).
        check("8a one MATCH_WIN for the winner, pot less the fee",
            rows.filter((r) =>
                r.type === "MATCH_WIN" &&
                r.user_id === a &&
                Number(r.amount) === result.winnerPayout).length === 1,
            JSON.stringify(rows));

        check("8b one MATCH_LOSS for the loser, amount 0",
            rows.filter((r) =>
                r.type === "MATCH_LOSS" &&
                r.user_id === b &&
                Number(r.amount) === 0).length === 1,
            JSON.stringify(rows));

        // ---- duplicate settlement, immediately after ----
        const dup = await expectThrow(() =>
            MatchSettlementService.settleMatch(matchId, a));

        check("9a a second settlement throws",
            dup !== null, String(dup));

        check("9b the message says 'already' so server.js " +
            "treats it as a benign repeat",
            typeof dup === "string" && /already/i.test(dup),
            String(dup));

        const afterDupA = await wallet(a);
        const afterDupB = await wallet(b);

        check("9c no second credit",
            afterDupA.available === afterA.available &&
            afterDupA.locked === afterA.locked);

        check("9d loser untouched by the repeat",
            afterDupB.available === afterB.available &&
            afterDupB.locked === afterB.locked);

        check("9e still exactly two ledger rows",
            (await ledger(matchId)).length === 2);
    }

    // ========================================================
    section("10-13. WAITING is refused");
    // ========================================================
    //
    // The 17.9 exploit. A WAITING match has two LOCKED escrows,
    // which is all the old code checked - so it would have paid
    // out a game nobody had played.

    {
        const a = await makeUser("waitA");
        const b = await makeUser("waitB");

        const matchId = await makeMatch("WAITING", [a, b]);

        const beforeA = await wallet(a);
        const beforeB = await wallet(b);

        const message = await expectThrow(() =>
            MatchSettlementService.settleMatch(matchId, a));

        check("10 WAITING settlement throws",
            message !== null, String(message));

        check("10b the reason names the status",
            typeof message === "string" &&
            /WAITING/.test(message) &&
            new RegExp(SETTLEABLE_STATUS).test(message),
            String(message));

        check("10c it is NOT reported as 'already' settled",
            typeof message === "string" &&
            !/already/i.test(message),
            String(message));

        check("11 no money moved",
            JSON.stringify(await wallet(a)) ===
                JSON.stringify(beforeA) &&
            JSON.stringify(await wallet(b)) ===
                JSON.stringify(beforeB));

        check("12 both escrows still LOCKED",
            (await escrows(matchId))
                .every((e) => e.status === "LOCKED"));

        check("13a match still WAITING, no winner",
            (await matchRow(matchId)).status === "WAITING" &&
            (await matchRow(matchId)).winner_id === null);

        check("13b no ledger rows",
            (await ledger(matchId)).length === 0);
    }

    // ========================================================
    section("14-16. CANCELLED is refused");
    // ========================================================

    {
        const a = await makeUser("cancA");
        const b = await makeUser("cancB");

        const matchId = await makeMatch("CANCELLED", [a, b]);

        const beforeA = await wallet(a);

        const message = await expectThrow(() =>
            MatchSettlementService.settleMatch(matchId, a));

        check("14 CANCELLED settlement throws",
            message !== null &&
            /CANCELLED/.test(String(message)),
            String(message));

        check("15 no money moved",
            JSON.stringify(await wallet(a)) ===
                JSON.stringify(beforeA));

        check("16 escrows untouched, match still CANCELLED",
            (await escrows(matchId))
                .every((e) => e.status === "LOCKED") &&
            (await matchRow(matchId)).status === "CANCELLED");
    }

    // ========================================================
    section("17-19. FINISHED is refused, and controlled");
    // ========================================================
    //
    // Distinct from case 9: here the match row already says
    // FINISHED but the escrows are still LOCKED - a state a
    // partially-recovered match could be in. The status guard has
    // to catch it BEFORE the escrow check, and still phrase it as
    // 'already' so a repeat game-over is logged quietly rather
    // than telling both players their payout failed.

    {
        const a = await makeUser("finA");
        const b = await makeUser("finB");

        const matchId = await makeMatch("FINISHED", [a, b]);

        const beforeA = await wallet(a);

        const message = await expectThrow(() =>
            MatchSettlementService.settleMatch(matchId, a));

        check("17 FINISHED settlement throws",
            message !== null, String(message));

        check("18 phrased as 'already' - duplicate handling " +
            "still works",
            typeof message === "string" &&
            /already/i.test(message),
            String(message));

        check("19 no money moved, escrows still LOCKED",
            JSON.stringify(await wallet(a)) ===
                JSON.stringify(beforeA) &&
            (await escrows(matchId))
                .every((e) => e.status === "LOCKED"));
    }

    // ========================================================
    section("20-22. unknown status is refused");
    // ========================================================
    //
    // 'READY' is dead vocabulary in this schema and nothing
    // writes it, which makes it a good stand-in for any status
    // this code has not been taught about.

    {
        const a = await makeUser("unkA");
        const b = await makeUser("unkB");

        const matchId = await makeMatch("READY", [a, b]);

        const beforeA = await wallet(a);

        const message = await expectThrow(() =>
            MatchSettlementService.settleMatch(matchId, a));

        check("20 unknown status throws",
            message !== null &&
            /READY/.test(String(message)),
            String(message));

        check("21 default is DENY, not allow",
            typeof message === "string" &&
            /Refusing to settle/.test(message),
            String(message));

        check("22 no money moved",
            JSON.stringify(await wallet(a)) ===
                JSON.stringify(beforeA) &&
            (await escrows(matchId))
                .every((e) => e.status === "LOCKED"));
    }

    // ========================================================
    section("23. a missing match is refused");
    // ========================================================

    {
        const message = await expectThrow(() =>
            MatchSettlementService.settleMatch(
                crypto.randomUUID(), crypto.randomUUID()));

        check("23 unknown match id throws 'not found'",
            typeof message === "string" &&
            /not found/i.test(message),
            String(message));
    }

    // ========================================================
    section("24-28. refund authorization - EscrowService");
    // ========================================================

    {
        const owner = await makeUser("owner");
        const other = await makeUser("other");

        const waitingMatch =
            await makeMatch("WAITING", [owner, other]);

        const waitingEscrows = await escrows(waitingMatch);

        const mine = waitingEscrows.find(
            (e) => e.user_id === owner);

        const theirs = waitingEscrows.find(
            (e) => e.user_id === other);

        const beforeOther = await wallet(other);

        // ---- someone else's escrow ----
        const foreign = await expectThrow(() =>
            EscrowService.refund(theirs.id, null,
                { actorUserId: owner }));

        check("24 cannot refund another player's escrow",
            typeof foreign === "string" &&
            /your own escrow/i.test(foreign),
            String(foreign));

        check("24b their money did not move",
            JSON.stringify(await wallet(other)) ===
                JSON.stringify(beforeOther));

        // ---- mid-game stake pull: the 17.9 exploit ----
        const playingMatch =
            await makeMatch("PLAYING", [owner, other]);

        const playingEscrows = await escrows(playingMatch);

        const mineInPlay = playingEscrows.find(
            (e) => e.user_id === owner);

        const beforePlayOwner = await wallet(owner);

        const midGame = await expectThrow(() =>
            EscrowService.refund(mineInPlay.id, null,
                { actorUserId: owner }));

        check("25 cannot pull your stake out of a PLAYING match",
            typeof midGame === "string" &&
            /PLAYING/.test(midGame),
            String(midGame));

        check("25b escrow still LOCKED",
            (await escrows(playingMatch))
                .every((e) => e.status === "LOCKED"));

        check("25c no money moved",
            JSON.stringify(await wallet(owner)) ===
                JSON.stringify(beforePlayOwner));

        // The opponent's stake is therefore still settleable -
        // the exact outcome the old hole destroyed.
        const stillSettles =
            await MatchSettlementService.settleMatch(
                playingMatch, other);

        check("25d the match remains settleable afterwards",
            stillSettles.success === true &&
            stillSettles.totalPot === STAKE * 2);

        // ---- own escrow on a WAITING match: allowed ----
        const afterMidOwner = await wallet(owner);

        const ok = await EscrowService.refund(mine.id, null,
            { actorUserId: owner });

        check("26 own escrow on a WAITING match refunds",
            ok.success === true && ok.amount === STAKE,
            JSON.stringify(ok));

        check("26b funds returned locked -> available",
            (await wallet(owner)).available ===
                afterMidOwner.available + STAKE &&
            (await wallet(owner)).locked ===
                afterMidOwner.locked - STAKE);

        check("26c escrow marked REFUNDED",
            (await escrows(waitingMatch))
                .find((e) => e.id === mine.id)
                .status === "REFUNDED");

        // ---- double refund ----
        const twice = await expectThrow(() =>
            EscrowService.refund(mine.id, null,
                { actorUserId: owner }));

        check("27 a second refund is refused",
            typeof twice === "string" &&
            /already/i.test(twice),
            String(twice));

        const afterTwice = await wallet(owner);

        check("27b no double credit",
            afterTwice.available ===
                afterMidOwner.available + STAKE);

        // ---- missing actor still refused with real DB up ----
        //
        // Re-snapshotted here on purpose: `other` won the PLAYING
        // match in 25d, so their wallet has legitimately moved
        // since beforeOther. Comparing against a stale snapshot
        // would fail for the wrong reason.
        const beforeAnon = await wallet(other);

        const anon = await expectThrow(() =>
            EscrowService.refund(theirs.id));

        check("28 anonymous refund refused even with a live DB",
            typeof anon === "string" &&
            /actorUserId/.test(anon),
            String(anon));

        check("28b and nothing moved",
            JSON.stringify(await wallet(other)) ===
                JSON.stringify(beforeAnon),
            `${JSON.stringify(beforeAnon)} vs ` +
            JSON.stringify(await wallet(other)));

        check("28c their escrow is still LOCKED",
            (await escrows(waitingMatch))
                .find((e) => e.id === theirs.id)
                .status === "LOCKED");
    }

    // ========================================================
    section("29-31. nothing outside this run was touched");
    // ========================================================

    {
        const lockedAfter = await foreignLocked();

        check("29 pre-existing LOCKED escrows unchanged",
            lockedAfter.n === lockedBefore.n &&
            lockedAfter.total === lockedBefore.total,
            `${lockedBefore.n}/${lockedBefore.total} -> ` +
            `${lockedAfter.n}/${lockedAfter.total}`);

        check("30 no foreign match changed status",
            (await foreignMatchCensus()) === censusBefore,
            `${censusBefore} -> ${await foreignMatchCensus()}`);

        const foreignRefunds = await pool.query(
            `
            SELECT COUNT(*)::int AS n
            FROM wallet_transactions
            WHERE type IN ('MATCH_WIN','MATCH_LOSS','MATCH_REFUND')
            AND reference_id <> ALL($1::uuid[])
            AND created_at > NOW() - INTERVAL '10 minutes'
            `,
            [created.matches]
        );

        // If this fails, either this suite touched a row it did
        // not create, or a live server's reaper moved money
        // during the run. Check for a running `npm run server`
        // before assuming the former.
        check("31 no recent ledger row against a foreign match",
            foreignRefunds.rows[0].n === 0,
            `n=${foreignRefunds.rows[0].n}`);
    }

} finally {

    // CP534X.14: every step runs whatever the earlier ones did, a
    // failure is reported rather than swallowed, and BOTH pools are
    // ended through end() before the drop - the drop must find
    // nothing of ours left to terminate.
    let scratchCleanup = { dropped: false };
    let appPoolEndedBeforeDrop = null;

    const teardown = await runTeardownSteps([
        { name: "delete this suite's fixture rows", run: () => cleanup() },
        { name: "end the test pool", run: () => endPool(pool) },
        { name: "end the application pool", run: () => endPool(appPool) },
        {
            name: "drop the scratch database",
            run: async () => {
                appPoolEndedBeforeDrop = appPool.ended === true;
                // CP401: cleanup touches ONLY the scratch database.
                // dropScratchDatabase asserts the name itself, so a
                // bug here cannot drop anything else.
                if (scratch !== null) {
                    scratchCleanup = await cleanupScratchDatabase(scratch);
                }
            }
        }
    ]);

    section("T. teardown");

    check("T1 the scratch database was dropped", scratchCleanup.dropped);

    check("T2 the application pool was closed BEFORE the drop began",
        appPoolEndedBeforeDrop === true, `ended=${appPool.ended}`);

    check("T3 every teardown step completed",
        teardown.every((step) => step.ok),
        teardown.filter((step) => !step.ok)
            .map((step) => step.name).join(", "));

}

console.log(`\n${passed} passed, ${failed} failed\n`);

process.exit(failed === 0 ? 0 : 1);
