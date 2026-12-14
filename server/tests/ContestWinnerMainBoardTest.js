// ============================================================
// CONTEST WINNER -> MAIN BOARD - REAL POSTGRESQL (2026-12-14)
// ============================================================
//
// pickWinner() used to only flip board_contest_entries.status
// to WINNER: its own doc promised a CONTEST purchase row it
// never wrote, and BoardDesignService.list() served only the
// static catalog, so the winning design never reached the
// main board. Now one transaction marks the winner AND grants
// the design (source CONTEST, price 0); list() serves decided
// winners to every player, latest winner featured/mainBoard.
//
// ---- THE CLAIMS UNDER TEST ----
//   1. Winner -> main board: featured in list() for the winner
//      AND for other players, free, permanent, mainBoard flag.
//   2. Idempotent: re-deciding (even naming the other method)
//      keeps one grant row, the first method, the same design.
//   3. A non-winner entry is never featured or listed.
//   4. Money conservation: zero wallet_transactions rows and
//      unchanged wallet balances across every decision.
//   5. A second winner supersedes the featured spot; the first
//      stays listed as a permanent free contest design.
//   6. A legacy winner (decided before this wiring, no grant
//      row) is healed by replaying pickWinner().
//
// PM DEFAULTS (2026-12-14): featured until the next winner is
// decided; superseded winners stay available permanently.
//
// Disposable scratch database via the existing harness;
// dropped in `finally`. With no PostgreSQL reachable this
// exits 2 having run NO database assertions - SKIPPED, not PASS.
//
// Run: node server/tests/ContestWinnerMainBoardTest.js

import "dotenv/config";

import {
    assertNotProduction,
    scratchDatabaseName,
    checkCreateDatabasePermission,
    createScratchDatabase,
    migrateScratchDatabase,
    dropScratchDatabase,
    redirectProcessToScratch,
    scratchPool,
    originalDatabaseName,
    cleanupScratchDatabase
} from "./support/scratchDatabase.js";

let passed = 0;
let failed = 0;

function check(name, condition, detail = "") {

    if (condition) {
        passed += 1;
        console.log(`  PASS  ${name}`);
    } else {
        failed += 1;
        console.log(
            `  FAIL  ${name}${detail ? "  -> " + detail : ""}`);
    }

}

function section(title) {
    console.log(`\n  -- ${title} --`);
}

console.log("\nCONTEST WINNER -> MAIN BOARD\n");

// ============================================================
// PURE - no database needed
// ============================================================

const { default: BoardDesignService, contestDesignId } =
    await import("../services/BoardDesignService.js");

section("P. design id derivation");

check("P1 contestDesignId is deterministic and fits the DB check",
    contestDesignId("123e4567-e89b-42d3-a456-426614174000") ===
        "contest-123e4567e89b42d3" &&
    /^[a-z0-9-]{1,24}$/.test(
        contestDesignId("123e4567-e89b-42d3-a456-426614174000")));

check("P2 contestDesignId refuses empty/non-string ids",
    contestDesignId("") === null && contestDesignId(null) === null &&
    contestDesignId("---") === null);

// ============================================================
// DATABASE
// ============================================================

const productionName = originalDatabaseName();
const permission = await checkCreateDatabasePermission();

if (!permission.ok) {

    console.log(`  SKIPPED - ${permission.reason}\n`);
    console.log(
        "  NO database assertion in this file ran. This is " +
        "SKIPPED, not PASS.\n");

    process.exit(2);

}

const scratch = scratchDatabaseName();
assertNotProduction(scratch);
console.log(`  scratch database : ${scratch}`);
console.log("  production       : REFUSED\n");

await createScratchDatabase(scratch);

let db = null;
let appPool = null;

try {

    await migrateScratchDatabase(scratch);
    redirectProcessToScratch(scratch);

    appPool = (await import("../config/database.js")).default;
    db = scratchPool(scratch);

    const one = async (sql, params) =>
        (await db.query(sql, params)).rows[0];
    const num = async (sql, params) =>
        Number((await one(sql, params)).n);

    let seq = 0;

    async function makeUser(balance = 7_000_000) {
        seq += 1;
        const tag = `cwmb_${seq}_${Date.now()}`;
        const created = await db.query(
            `INSERT INTO users (username, email, password_hash)
             VALUES ($1, $2, 'not-a-real-hash') RETURNING id`,
            [tag, `${tag}@test.invalid`]);
        const id = created.rows[0].id;
        await db.query(
            `INSERT INTO wallets (user_id, available_balance)
             VALUES ($1, $2)`, [id, balance]);
        return id;
    }

    const grantRows = (userId, designId) => num(
        `SELECT COUNT(*)::int AS n FROM board_design_purchases
         WHERE user_id = $1 AND design_id = $2
           AND source = 'CONTEST' AND price_units = 0`,
        [userId, designId]);

    const walletTxCount = () => num(
        `SELECT COUNT(*)::int AS n FROM wallet_transactions`);

    const balanceOf = async (userId) =>
        String((await one(
            `SELECT available_balance FROM wallets
             WHERE user_id = $1`, [userId])).available_balance);

    const ann = await makeUser();
    const bob = await makeUser();
    const cat = await makeUser();

    section("A. winner becomes the featured main board");

    const entry = await BoardDesignService.submitContestEntry(db, ann, {
        name: "Dragon Wood",
        description: "A red-and-gold dragon inlay."
    });
    const loser = await BoardDesignService.submitContestEntry(db, bob, {
        name: "Plain Pine",
        description: "Not picked."
    });
    await BoardDesignService.voteContestEntry(db, bob, entry.entry.id);
    await BoardDesignService.voteContestEntry(db, cat, entry.entry.id);

    const before = await BoardDesignService.list(db, cat);
    check("A1 before any decision nothing is featured",
        before.ok && before.mainBoardDesignId === null &&
        !before.designs.some((d) => d.featured) &&
        !before.designs.some((d) => d.name === "Dragon Wood"));

    const winner = await BoardDesignService.pickWinner(
        db, entry.entry.id, "VOTES");
    check("A2 pickWinner grants + features the winning design",
        winner.ok && winner.granted === true &&
        winner.featured === true && winner.mainBoard === true &&
        winner.designId === contestDesignId(entry.entry.id),
        JSON.stringify(winner));

    check("A3 exactly one free CONTEST grant row for the winner",
        await grantRows(ann, winner.designId) === 1);

    const catBoards = await BoardDesignService.list(db, cat);
    const featured = catBoards.designs.find((d) => d.featured);
    check("A4 another player sees it featured on the main board",
        featured && featured.id === winner.designId &&
        featured.name === "Dragon Wood" &&
        featured.owned === true && featured.priceUnits === 0 &&
        featured.mainBoard === true && featured.source === "CONTEST" &&
        featured.contestEntryId === entry.entry.id &&
        catBoards.mainBoardDesignId === winner.designId,
        JSON.stringify(featured));

    const annBoards = await BoardDesignService.list(db, ann);
    check("A5 the winner sees the same featured design",
        annBoards.designs.some((d) =>
            d.id === winner.designId && d.featured && d.owned));

    check("A6 the non-winner entry is not listed or featured",
        !catBoards.designs.some((d) => d.name === "Plain Pine") &&
        catBoards.designs.filter((d) => d.featured).length === 1);

    section("B. idempotency + money conservation");

    const replay = await BoardDesignService.pickWinner(
        db, entry.entry.id, "ADMIN_PICK");
    check("B1 re-deciding keeps the first method and one grant",
        replay.ok && replay.alreadyDecided === true &&
        replay.method === "VOTES" && replay.granted === false &&
        replay.designId === winner.designId &&
        await grantRows(ann, winner.designId) === 1,
        JSON.stringify(replay));

    const entryRow = await one(
        `SELECT status, decided_by FROM board_contest_entries
         WHERE id = $1`, [entry.entry.id]);
    check("B2 the entry still records the original decision",
        entryRow.status === "WINNER" && entryRow.decided_by === "VOTES");

    check("B3 zero wallet ledger rows were ever written",
        await walletTxCount() === 0);

    check("B4 wallet balances are untouched",
        await balanceOf(ann) === "7000000" &&
        await balanceOf(bob) === "7000000" &&
        await balanceOf(cat) === "7000000");

    const unknown = await BoardDesignService.pickWinner(
        db, "123e4567-e89b-42d3-a456-426614174999", "VOTES");
    const badMethod = await BoardDesignService.pickWinner(
        db, loser.entry.id, "COIN_FLIP");
    check("B5 unknown entry / bad method refuse and change nothing",
        !unknown.ok && unknown.error === "UNKNOWN_ENTRY" &&
        !badMethod.ok && badMethod.error === "INVALID_ENTRY" &&
        (await one(
            `SELECT status FROM board_contest_entries WHERE id = $1`,
            [loser.entry.id])).status === "SUBMITTED");

    section("C. a second winner supersedes the featured spot");

    const second = await BoardDesignService.submitContestEntry(db, bob, {
        name: "Ocean Pearl",
        description: "Blue pearl inlay."
    });
    const winner2 = await BoardDesignService.pickWinner(
        db, second.entry.id, "ADMIN_PICK");
    const afterSecond = await BoardDesignService.list(db, cat);
    const first = afterSecond.designs.find(
        (d) => d.id === winner.designId);
    const latest = afterSecond.designs.find(
        (d) => d.id === winner2.designId);

    check("C1 the newest winner is the featured main board",
        winner2.ok && latest && latest.featured === true &&
        latest.mainBoard === true &&
        afterSecond.mainBoardDesignId === winner2.designId &&
        afterSecond.designs.filter((d) => d.featured).length === 1,
        JSON.stringify(afterSecond.designs));

    check("C2 the superseded winner stays permanent and free",
        first && first.featured === false && first.owned === true &&
        first.priceUnits === 0 && first.source === "CONTEST");

    const replayOld = await BoardDesignService.pickWinner(
        db, entry.entry.id, "VOTES");
    const afterReplayOld = await BoardDesignService.list(db, cat);
    check("C3 replaying a superseded winner does not steal it back",
        replayOld.ok && replayOld.featured === false &&
        afterReplayOld.mainBoardDesignId === winner2.designId &&
        await grantRows(ann, winner.designId) === 1);

    section("D. legacy winner heal");

    // Decided before this wiring: WINNER with no grant row.
    const legacy = await one(
        `INSERT INTO board_contest_entries
             (user_id, design_name, description, status, decided_by)
         VALUES ($1, 'Legacy Oak', 'Decided pre-wiring.',
                 'WINNER', 'ADMIN_PICK')
         RETURNING id`, [cat]);

    const healed = await BoardDesignService.pickWinner(
        db, legacy.id, "VOTES");
    const afterHeal = await BoardDesignService.list(db, ann);
    check("D1 replaying a legacy winner writes its missing grant",
        healed.ok && healed.alreadyDecided === true &&
        healed.method === "ADMIN_PICK" && healed.granted === true &&
        await grantRows(cat, healed.designId) === 1,
        JSON.stringify(healed));

    check("D2 the healed winner is listed on the main board",
        afterHeal.designs.some((d) =>
            d.id === healed.designId && d.name === "Legacy Oak" &&
            d.owned === true && d.source === "CONTEST"));

    check("D3 still zero wallet ledger rows, balances untouched",
        await walletTxCount() === 0 &&
        await balanceOf(ann) === "7000000" &&
        await balanceOf(bob) === "7000000" &&
        await balanceOf(cat) === "7000000");

} finally {

    if (db) {
        await db.end().catch(() => {});
    }

    if (appPool) {
        await appPool.end().catch(() => {});
    }

    await cleanupScratchDatabase(scratch);

}

console.log(`\n  ${passed} passed, ${failed} failed\n`);

process.exitCode = failed === 0 ? 0 : 1;
