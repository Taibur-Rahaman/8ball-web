// ============================================================
// CONCURRENT SAME-USER MATCHMAKING - POSTGRESQL
// ============================================================
//
// The 17.11h P0: two simultaneous matchmaking:join requests from
// ONE user each created a match and locked the stake twice. A
// double-tapped Play button is the likeliest trigger in
// existence, which is why this had to be closed before Play could
// be wired.
//
// ---- REAL CONCURRENCY ----
// Two genuine PostgreSQL transactions on two separate pooled
// connections, launched with Promise.all. Sequential calls would
// prove nothing: the race only exists when neither transaction
// can see the other's uncommitted match.
//
// ---- DATABASE SAFETY ----
// Runs inside a disposable scratch database created by the
// 17.11f-3 harness, not the configured one. join1v1 is the real
// production entry point and cannot be scoped to fixture ids the
// way a sweep can, so isolation comes from the database itself
// being disposable. The harness refuses any name that is, or
// resembles, production, and the redirect happens BEFORE any
// application module is imported.
//
// Run: node server/tests/ConcurrentJoinTest.js

import "dotenv/config";
import pg from "pg";
import { readFile } from "node:fs/promises";

import {
    assertNotProduction,
    scratchDatabaseName,
    checkCreateDatabasePermission,
    createScratchDatabase,
    migrateScratchDatabase,
    dropScratchDatabase,
    scratchDatabaseExists,
    redirectProcessToScratch,
    originalDatabaseName,
    disposableConnection,
    cleanupScratchDatabase
} from "./support/scratchDatabase.js";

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

const STAKE = 2_000_000;
const START_BALANCE = 10_000_000;

console.log("\nCONCURRENT SAME-USER MATCHMAKING\n");

// ============================================================
// E. LOCK ORDER - source assertions, no database needed
// ============================================================
//
// These run FIRST and offline. If someone later moves the wallet
// lock to the top of the transaction, this fails here rather
// than as an intermittent deadlock in production.

{
    section("E. lock order is matches -> wallets, not the reverse");

    const src = await readFile(
        new URL("../services/MatchmakingService.js",
            import.meta.url), "utf8");

    const body = src.slice(
        src.indexOf("static async join1v1"),
        src.indexOf("static async cancelWaitingMatch"));

    const iBegin = body.indexOf('client.query("BEGIN")');
    const iCandidate = body.indexOf("FOR UPDATE SKIP LOCKED");
    const iWallet = body.indexOf("FROM wallets");
    const iGuard = body.indexOf("Duplicate-queue guard");

    check("E1 join1v1 was located",
        body.length > 0 && iBegin > -1);

    check("E2 the candidate match lock comes FIRST",
        iCandidate > iBegin && iCandidate < iWallet,
        `begin@${iBegin} candidate@${iCandidate} ` +
        `wallet@${iWallet}`);

    check("E3 the wallet lock comes AFTER it",
        iWallet > iCandidate,
        "wallets-before-matches would invert against " +
        "settleMatch, cancelWaitingMatch, voidAbandonedMatch " +
        "and EscrowService.refund");

    check("E4 the duplicate guard is UNDER the wallet lock",
        iGuard > iWallet,
        `wallet@${iWallet} guard@${iGuard} - a guard above the ` +
        "lock is the original race");

    check("E5 the wallet lock is a FOR UPDATE",
        /FROM wallets[\s\S]{0,120}?FOR UPDATE/.test(body));

    check("E6 the duplicate path rolls back, it does not commit",
        /ALREADY_QUEUED/.test(body) &&
        body.slice(iGuard).indexOf('client.query("ROLLBACK")') <
        body.slice(iGuard).indexOf('client.query("COMMIT")'),
        "nothing was written, so the candidate row should be " +
        "released for another player");

    // Every other MATCH money path must still start at matches.
    //
    // The locator is anchored on the declaration rather than the
    // bare name: EscrowService gained refundTournamentEscrow(),
    // whose name contains "refund", so indexOf("refund") began
    // slicing from the wrong method. A tournament escrow has no
    // match to lock - it locks escrows then wallets, which obeys
    // the same global order - so pointing this check at it was
    // measuring the wrong function, not catching a real
    // inversion.
    for (const [file, fn] of [
        ["../services/MatchSettlementService.js", "settleMatch"],
        ["../services/MatchVoidService.js", "voidAbandonedMatch"],
        ["../wallet/EscrowService.js", "refund"]
    ]) {
        const other = await readFile(
            new URL(file, import.meta.url), "utf8");

        const anchor = `static async ${fn}(`;

        const at = other.indexOf(anchor) > -1
            ? other.indexOf(anchor)
            : other.indexOf(fn);

        const slice = other.slice(at);
        const m = slice.indexOf("FROM matches");
        const w = slice.indexOf("FROM wallets");
        check(`E7 ${fn} still locks matches before wallets`,
            m > -1 && w > -1 && m < w,
            `matches@${m} wallets@${w}`);
    }

    // The tournament money paths never touch matches at all, so
    // they cannot invert the matches -> wallets order. What they
    // must obey is escrows -> wallets, the tail of the same
    // global ordering.
    {
        const escrowSrc = await readFile(
            new URL("../wallet/EscrowService.js", import.meta.url),
            "utf8");

        for (const fn of [
            "releaseAmount", "refundTournamentEscrow"
        ]) {

            const at = escrowSrc.indexOf(`static async ${fn}(`);
            const next = escrowSrc.indexOf(
                "static async ", at + 20);

            const body = escrowSrc.slice(
                at, next < 0 ? undefined : next);

            const e = body.indexOf("FROM escrows");
            const w = body.indexOf("FROM wallets");

            check(`E8 ${fn} locks escrows before wallets`,
                e > -1 && w > -1 && e < w,
                `escrows@${e} wallets@${w}`);

            check(`E8b ${fn} never locks matches`,
                body.indexOf("FROM matches") === -1);

        }
    }
}

// ============================================================
// PRE-FLIGHT
// ============================================================

const productionName = originalDatabaseName();

const permission = await checkCreateDatabasePermission();

if (!permission.ok) {
    console.log(`\n  SKIPPED - ${permission.reason}`);
    console.log(
        "  The offline lock-order assertions above DID run.\n" +
        "  The concurrency assertions did NOT.\n");
    console.log(`\n${passed} passed, ${failed} failed\n`);
    process.exit(failed === 0 ? 2 : 1);
}

const scratch = scratchDatabaseName();
// CP534X.33: true from the line after the redirect - see the finally.
let redirected = false;

assertNotProduction(scratch);

console.log(`\nSCRATCH DATABASE: ${scratch}`);
console.log("PRODUCTION DATABASE: REFUSED");

await createScratchDatabase(scratch);

let db = null;

try {

    await migrateScratchDatabase(scratch);

    redirectProcessToScratch(scratch);
    redirected = true;

    const MatchmakingService =
        (await import("../services/MatchmakingService.js"))
            .default;

    const appPool =
        (await import("../config/database.js")).default;

    db = new pg.Pool({
        ...disposableConnection(),
        database: scratch,
        connectionTimeoutMillis: 5000
    });

    const where = await appPool.query(
        "SELECT current_database() AS db");

    check("0  the service is pointed at the scratch database",
        where.rows[0].db === scratch &&
        where.rows[0].db !== productionName,
        where.rows[0].db);

    // --------------------------------------------------------

    let n = 0;

    async function makeUser(label) {
        n += 1;
        const tag = `cj_${label}_${n}`;
        const r = await db.query(
            `INSERT INTO users (username, email, password_hash)
             VALUES ($1, $2, 'x') RETURNING id`,
            [tag, `${tag}@t.invalid`]);
        const id = r.rows[0].id;
        await db.query(
            `INSERT INTO wallets (user_id, available_balance)
             VALUES ($1, $2)`, [id, START_BALANCE]);
        return id;
    }

    const count = async (sql, params) =>
        Number((await db.query(sql, params)).rows[0].n);

    const matchesFor = (u) => count(
        `SELECT COUNT(*)::int n FROM matches m
         JOIN match_players mp ON mp.match_id = m.id
         WHERE mp.user_id = $1 AND m.status = 'WAITING'`, [u]);

    const playerRows = (u) => count(
        "SELECT COUNT(*)::int n FROM match_players WHERE user_id=$1",
        [u]);

    const escrowsFor = (u) => count(
        "SELECT COUNT(*)::int n FROM escrows WHERE user_id=$1", [u]);

    const entriesFor = (u) => count(
        `SELECT COUNT(*)::int n FROM wallet_transactions
         WHERE user_id=$1 AND type='MATCH_ENTRY'`, [u]);

    const wallet = async (u) => {
        const r = await db.query(
            `SELECT available_balance::int a, locked_balance::int l
             FROM wallets WHERE user_id=$1`, [u]);
        return r.rows[0];
    };

    // ========================================================
    section("D. two concurrent joins, ONE user, real connections");
    // ========================================================

    {
        const u = await makeUser("race");

        const before = await wallet(u);

        // Two REAL transactions on two separate pooled
        // connections, genuinely overlapping.
        const results = await Promise.allSettled([
            MatchmakingService.join1v1(u, STAKE),
            MatchmakingService.join1v1(u, STAKE)
        ]);

        const fulfilled = results.filter(
            (r) => r.status === "fulfilled").map((r) => r.value);

        const created = fulfilled.filter(
            (r) => r.action === "CREATED" || r.action === "JOINED");

        const queued = fulfilled.filter(
            (r) => r.action === "ALREADY_QUEUED");

        check("D1 exactly ONE request created a match",
            created.length === 1,
            JSON.stringify(results.map((r) =>
                r.status === "fulfilled"
                    ? r.value.action
                    : "rejected: " + r.reason.message)));

        check("D2 the other got the existing/duplicate outcome",
            queued.length === 1,
            JSON.stringify(fulfilled.map((r) => r.action)));

        check("D3 both returned the SAME match",
            created[0] && queued[0] &&
            created[0].match.id === queued[0].match.id,
            `${created[0] && created[0].match.id} vs ` +
            `${queued[0] && queued[0].match.id}`);

        check("D4 exactly one WAITING match for the user",
            (await matchesFor(u)) === 1,
            String(await matchesFor(u)));

        check("D5 exactly one match_players row",
            (await playerRows(u)) === 1,
            String(await playerRows(u)));

        check("D6 exactly one escrow",
            (await escrowsFor(u)) === 1,
            String(await escrowsFor(u)));

        check("D7 exactly one MATCH_ENTRY ledger row",
            (await entriesFor(u)) === 1,
            String(await entriesFor(u)));

        const after = await wallet(u);

        check("D8 available_balance fell by exactly ONE stake",
            after.a === before.a - STAKE,
            `${before.a} -> ${after.a} (stake ${STAKE})`);

        check("D9 locked_balance rose by exactly ONE stake",
            after.l === before.l + STAKE,
            `${before.l} -> ${after.l}`);

        check("D10 no negative locked balance anywhere",
            (await count(
                "SELECT COUNT(*)::int n FROM wallets " +
                "WHERE locked_balance < 0")) === 0);

        check("D11 the losing request created NO second match",
            (await count(
                "SELECT COUNT(*)::int n FROM matches")) === 1,
            String(await count(
                "SELECT COUNT(*)::int n FROM matches")));
    }

    // ========================================================
    section("D-b. five at once, for good measure");
    // ========================================================

    {
        const u = await makeUser("storm");
        const before = await wallet(u);

        await Promise.allSettled(
            Array.from({ length: 5 }, () =>
                MatchmakingService.join1v1(u, STAKE)));

        check("D12 five concurrent joins still lock ONE stake",
            (await escrowsFor(u)) === 1 &&
            (await entriesFor(u)) === 1 &&
            (await matchesFor(u)) === 1,
            `escrows=${await escrowsFor(u)} ` +
            `entries=${await entriesFor(u)} ` +
            `matches=${await matchesFor(u)}`);

        check("D13 and debit exactly one stake",
            (await wallet(u)).a === before.a - STAKE);
    }

    // ========================================================
    section("C. normal behaviour is preserved");
    // ========================================================

    {
        // Sequential duplicate - the pre-existing guard.
        //
        // ---- WHY THIS PROBES THE QUEUE FIRST ----
        //
        // This assertion used to demand first.action === "CREATED"
        // and started failing with "JOINED/ALREADY_QUEUED". The
        // server was right and the test was wrong.
        //
        // join1v1() joins ANY open WAITING 1V1 match at the same
        // entry fee, FIFO - not only one the caller created. The
        // D-b section immediately above fires five concurrent
        // joins for "storm"; exactly one wins, which by design
        // leaves that user sitting alone in an open WAITING
        // match. The very next join - this one - correctly pairs
        // with it and reports JOINED.
        //
        // So "CREATED" was never a property of the duplicate
        // guard. It was a property of the queue happening to be
        // empty, and it stopped holding the moment D-b was added
        // above. The two sections are order-coupled.
        //
        // The fix is NOT to accept either action. It is to read
        // the queue and pin the exact one, which is a stronger
        // assertion than the original: it now fails if a join
        // CREATES when it should have PAIRED, a mistake the old
        // wording could not have caught.
        const u = await makeUser("seq");

        const openWaiting = await count(
            `SELECT COUNT(*)::int n
             FROM matches m
             WHERE m.mode = '1V1'
             AND m.status = 'WAITING'
             AND m.entry_fee = $1
             AND (
                 SELECT COUNT(*) FROM match_players mp
                 WHERE mp.match_id = m.id
             ) < 2`,
            [STAKE]);

        // An open match waiting for a partner means the next
        // joiner pairs with it. None means they open one.
        const expectedFirst =
            openWaiting > 0 ? "JOINED" : "CREATED";

        const first = await MatchmakingService.join1v1(u, STAKE);
        const second = await MatchmakingService.join1v1(u, STAKE);

        check("C1a the first sequential join queues the player",
            first.action === expectedFirst,
            `expected ${expectedFirst} with ${openWaiting} open ` +
            `match(es) waiting, got ${first.action}`);

        check("C1 a sequential re-join is ALREADY_QUEUED",
            second.action === "ALREADY_QUEUED",
            `${first.action}/${second.action}`);

        check("C1b and it names the SAME match, not a new one",
            Boolean(first.match?.id) &&
            first.match.id === second.match.id,
            `${first.match?.id} vs ${second.match?.id}`);

        // ---- one join means one of everything ----
        //
        // The duplicate guard is only worth anything if the
        // refused second call moved no money. Each of these is
        // checked separately so a failure says which invariant
        // broke rather than just "C2 failed".

        check("C2 exactly ONE match for this user",
            (await playerRows(u)) === 1,
            String(await playerRows(u)));

        check("C2a exactly ONE match_players row",
            (await count(
                `SELECT COUNT(*)::int n FROM match_players
                 WHERE user_id = $1 AND match_id = $2`,
                [u, first.match.id])) === 1);

        check("C2b exactly ONE escrow",
            (await escrowsFor(u)) === 1,
            String(await escrowsFor(u)));

        check("C2c exactly ONE MATCH_ENTRY",
            (await entriesFor(u)) === 1,
            String(await entriesFor(u)));

        {
            const w = await wallet(u);

            check("C2d exactly ONE stake debited",
                w.a === START_BALANCE - STAKE,
                `${w.a} vs ${START_BALANCE - STAKE}`);

            check("C2e locked_balance is ONE stake, not two",
                w.l === STAKE, `${w.l} vs ${STAKE}`);
        }

        check("C2f the escrow is LOCKED for exactly the stake",
            (await count(
                `SELECT COUNT(*)::int n FROM escrows
                 WHERE user_id = $1 AND status = 'LOCKED'
                 AND amount = $2`, [u, STAKE])) === 1);
    }

    {
        // Invalid entry fee.
        const u = await makeUser("badfee");
        let message = null;
        try {
            await MatchmakingService.join1v1(u, 1);
        } catch (e) { message = e.message; }

        check("C3 an invalid entry fee is still rejected",
            /not a permitted stake/i.test(String(message)),
            String(message));

        check("C4 and nothing was locked",
            (await escrowsFor(u)) === 0 &&
            (await wallet(u)).a === START_BALANCE);
    }

    {
        // Insufficient balance.
        const u = await makeUser("broke");
        await db.query(
            "UPDATE wallets SET available_balance=$2 WHERE user_id=$1",
            [u, 1]);

        let message = null;
        try {
            await MatchmakingService.join1v1(u, STAKE);
        } catch (e) { message = e.message; }

        check("C5 insufficient balance is still rejected",
            /insufficient/i.test(String(message)),
            String(message));

        check("C6 no match, no escrow, no ledger row",
            (await matchesFor(u)) === 0 &&
            (await escrowsFor(u)) === 0 &&
            (await entriesFor(u)) === 0);

        check("C7 balance untouched",
            (await wallet(u)).a === 1 &&
            (await wallet(u)).l === 0);
    }

    {
        // Two DIFFERENT users must still be paired, not blocked.
        const a = await makeUser("pairA");
        const b = await makeUser("pairB");

        const [ra, rb] = await Promise.all([
            MatchmakingService.join1v1(a, STAKE),
            MatchmakingService.join1v1(b, STAKE)
        ]);

        const sameMatch = ra.match.id === rb.match.id;

        check("C8 two different users are not serialised together",
            ra.success === true && rb.success === true,
            `${ra.action}/${rb.action}`);

        check("C9 each locked exactly one stake",
            (await escrowsFor(a)) === 1 &&
            (await escrowsFor(b)) === 1 &&
            (await entriesFor(a)) === 1 &&
            (await entriesFor(b)) === 1);

        check("C10 they were paired, or each waits separately",
            sameMatch ||
            ((await matchesFor(a)) === 1 &&
             (await matchesFor(b)) === 1),
            `sameMatch=${sameMatch}`);
    }

    // ========================================================
    section("F. rollback after the wallet lock");
    // ========================================================

    {
        const u = await makeUser("rollbk");
        const before = await wallet(u);

        // A user with no wallet row cannot be debited, and
        // joinPaidMatch throws AFTER the new wallet lock has been
        // taken - exercising the rollback path from beyond the
        // serialisation point.
        const ghost = (await db.query(
            `INSERT INTO users (username, email, password_hash)
             VALUES ('cj_ghost', 'cj_ghost@t.invalid', 'x')
             RETURNING id`)).rows[0].id;

        let message = null;
        try {
            await MatchmakingService.join1v1(ghost, STAKE);
        } catch (e) { message = e.message; }

        check("F1 a failure after the lock throws cleanly",
            /wallet not found/i.test(String(message)),
            String(message));

        check("F2 no match was left behind",
            (await matchesFor(ghost)) === 0 &&
            (await playerRows(ghost)) === 0);

        check("F3 no escrow, no ledger row",
            (await escrowsFor(ghost)) === 0 &&
            (await entriesFor(ghost)) === 0);

        check("F4 an unrelated wallet is untouched",
            JSON.stringify(await wallet(u)) ===
                JSON.stringify(before));

        // The next join must still work - no lock was leaked.
        const ok = await MatchmakingService.join1v1(u, STAKE);

        check("F5 the NEXT join still succeeds normally",
            ok.success === true &&
            (await escrowsFor(u)) === 1 &&
            (await entriesFor(u)) === 1,
            JSON.stringify(ok.action));

        check("F6 and debited exactly one stake",
            (await wallet(u)).a === before.a - STAKE);
    }

    // ========================================================
    section("G. Play activation stays in the entry point");
    // ========================================================
    //
    // ---- UPDATED FOR THE LIVE INVARIANT: PLAY IS ENABLED ----
    //
    // G1 and G2 asserted Play was switched OFF. That was a
    // product state, not a safety property, and it has
    // deliberately changed - main3d.js now calls
    // setPlayEnabled(true). These assertions were left behind
    // because this section only runs with a database attached,
    // so it never executed when the activation landed.
    //
    // The property worth keeping is the one that was always the
    // real point: real-money Play can be switched on from
    // EXACTLY ONE place, the entry point, and nothing else may
    // do it. That is strictly stronger than "the string is
    // absent" - it still fails if activation leaks into a
    // service, a view, the server, or a test.

    {
        const main3d = await readFile(
            new URL("../../src/game3d/main3d.js", import.meta.url),
            "utf8").catch(() => "");

        const code = main3d.split("\n")
            .filter((l) => !l.trim().startsWith("//")).join("\n");

        check("G1 main3d.js activates Play exactly once",
            main3d.length > 0 &&
            (code.match(/setPlayEnabled\(\s*true\s*\)/g) || [])
                .length === 1,
            "one switch, in the entry point");

        check("G1b and it is the lobby view being activated",
            /lobbyView\.setPlayEnabled\(\s*true\s*\)/.test(code));

        check("G2 the onPlay handler is wired exactly once",
            (code.match(/lobbyView\.onPlay\s*=/g) || [])
                .length === 1);

        const serverSrc = await readFile(
            new URL("../server.js", import.meta.url),
            "utf8").catch(() => "");

        check("G2b the server never enables Play",
            serverSrc.length > 0 &&
            !/setPlayEnabled/.test(serverSrc));

        const lobby = await readFile(
            new URL("../../src/game3d/ui/LobbyView.js",
                import.meta.url), "utf8").catch(() => "");

        // ---- RE-ANCHORED FOR THE MULTI-ROOM LOBBY ----
        //
        // This matched the literal `this.playButton.disabled =
        // true`, which existed while the lobby had a single Play
        // button. The lobby now builds five room buttons in
        // _buildRoom() and assigns this.playButton from the
        // default room's button, so the string is gone while the
        // PROPERTY is unchanged and now applies to five buttons
        // instead of one.
        //
        // Asserted as the property, and strengthened: every room
        // button is constructed disabled AND carries the disabled
        // class, so none is clickable before setPlayEnabled().
        check("G3 every room button is built disabled",
            /button\.disabled = true/.test(lobby) &&
            /p3d-btn p3d-room__play p3d-btn--disabled/.test(lobby));

        check("G3b the default Play button is one of those rooms",
            /this\.playButton = button/.test(lobby));

        check("G3c a button is armed only inside the armed branch",
            /if \(armed\)[\s\S]{0,400}button\.disabled = false/
                .test(lobby));

        check("G4 LobbyView still defaults playEnabled to false",
            /this\.playEnabled\s*=\s*false/.test(lobby));
    }

} finally {

    section("cleanup");

    if (db) {
        await db.end().catch(() => {});
    }

    // CP534X.33: only once redirected. Before the redirect - a failed
    // create or migrate, or a server-identity refusal - importing
    // config/database.js here would BUILD the application pool from the
    // inherited DB_* (.env's server and role) just to end it.
    if (redirected) {
        try {
            const appPool =
                (await import("../config/database.js")).default;
            await appPool.end().catch(() => {});
        } catch { /* never imported */ }
    }

    await new Promise((r) => setTimeout(r, 200));

    try {

        const scratchCleanup = await cleanupScratchDatabase(scratch);

        const gone = scratchCleanup.dropped;

        check("Z1 the scratch database was dropped", gone);

        console.log(
            gone
                ? "CLEANUP: SUCCESS"
                : `CLEANUP: FAILED - DROP DATABASE "${scratch}";`);

    } catch (error) {

        console.error(
            `CLEANUP: FAILED - ${error.message}\n` +
            `  Drop by hand:  DROP DATABASE "${scratch}";`);

    }

    check("Z2 production was never the target",
        scratch !== productionName);

}

console.log(`\n${passed} passed, ${failed} failed\n`);

process.exit(failed === 0 ? 0 : 1);
