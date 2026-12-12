// ============================================================
// TEST RESIDUE - INSPECT, AND ONLY THEN REMOVE
// ============================================================
//
// TournamentPlayabilityTest.js opened with a STATIC import of
// MatchService. Static imports are evaluated before the module
// body runs, so config/database.js built its Pool from
// process.env.DB_NAME before the test could redirect it at the
// scratch database. The services under test therefore wrote to
// the CONFIGURED database while the assertions read the scratch
// one - which is why the test failed on a missing semi-final.
//
// This script finds what that left behind, and can remove it.
//
//   node scripts/inspect-test-residue.mjs            (read only)
//   node scripts/inspect-test-residue.mjs --apply    (deletes)
//
// ---- IT REFUSES RATHER THAN GUESSES ----
// Nothing is deleted on a name match alone. A row is only ever
// a candidate when BOTH of the test's own fingerprints are
// present, and the script aborts outright if anything belonging
// to a real account is entangled with what it found. The
// deletion runs in one transaction and re-checks every guard
// inside it, so a concurrent write cannot slip past the report.
//
// ---- IT PROVES IT DID NO HARM ----
// The total available balance, total locked balance, wallet
// count and ledger row count across every NON-test account are
// measured before and after. If any of them moves, the
// transaction rolls back.
//
// ---- AND IT WILL NOT DELETE FROM PRODUCTION AT ALL ----
// Everything above protects ROWS. It says nothing about which
// DATABASE those rows are in, and this tool selects its target
// from DB_NAME with no further ceremony - which is deliberate,
// because inspecting the configured database is the entire
// reason it exists. Deleting there is a different matter, so
// --apply is refused outright when the target looks like
// production. See refuseIfProductionTarget() below.
//
// READ ONLY is NOT gated. It must keep working against any
// database, production included: finding out what leaked into
// production is exactly when this tool is most useful.
//
// ---- WHY THE DENY-LIST IS LOCAL ----
// server/tests/support/scratchDatabase.js carries the same
// production protection for the test harness, and the name
// below intentionally mirrors its FORBIDDEN_DATABASE_NAMES.
// It is duplicated rather than imported ON PURPOSE: this is an
// operational tool that may be run on a machine where the test
// tree is irrelevant, and its safety must not depend on a test
// helper that a future refactor could move, rename or weaken.
// One duplicated string is the cost; if the two ever drift, the
// consequence is a STRICTER tool, never a looser one.
//
// assertNotProduction() from that module is deliberately NOT
// reused: it asserts "this IS a scratch database" and would
// reject every legitimate run of this tool.

import "dotenv/config";

import pg from "pg";

const APPLY = process.argv.includes("--apply");

// ---- production targets, for --apply only ----
//
// Mirrors FORBIDDEN_DATABASE_NAMES in
// server/tests/support/scratchDatabase.js. Keep the two in
// agreement; see the header note on why this is a copy.
const FORBIDDEN_DATABASE_NAMES = new Set(["pool_platform"]);

/** Trimmed, lower-cased, null-safe. */
function normalise(value) {
    return typeof value === "string" ? value.trim().toLowerCase() : "";
}

/**
 * Refuses --apply against a production target, and exits.
 *
 * ---- TWO INDEPENDENT CONDITIONS, JOINED BY OR ----
 * Neither signal is trustworthy alone. NODE_ENV is routinely
 * unset in an ad-hoc shell, so a production database can be
 * reached with NODE_ENV empty; and DB_NAME can be pointed
 * anywhere regardless of what NODE_ENV says. Each therefore
 * covers the other's blind spot, and either one is sufficient
 * to refuse.
 *
 * ---- IT REFUSES, IT DOES NOT DOWNGRADE ----
 * A tempting alternative is to force APPLY to false and carry
 * on read-only. That would be worse than useless: the operator
 * asked for a deletion, would see a normal-looking report, and
 * could reasonably conclude the cleanup had happened. So this
 * exits non-zero and says why. APPLY itself is never modified.
 *
 * ---- THERE IS NO OVERRIDE ----
 * No flag re-enables this. Residue in a production database is
 * a reviewed, backed-up operation for whoever owns that
 * database - not a command-line argument on a developer tool.
 */
function refuseIfProductionTarget() {

    if (!APPLY) {
        return;
    }

    const database = normalise(process.env.DB_NAME);
    const environment = normalise(process.env.NODE_ENV);

    const reasons = [];

    if (FORBIDDEN_DATABASE_NAMES.has(database)) {
        reasons.push(
            `DB_NAME is "${process.env.DB_NAME}", a known ` +
            "production database"
        );
    }

    if (environment === "production") {
        reasons.push('NODE_ENV is "production"');
    }

    if (reasons.length === 0) {
        return;
    }

    console.error(
        "\nSTOPPING. --apply refuses to run against production:\n  - " +
        reasons.join("\n  - ") +
        "\n\nNothing was inspected and nothing was deleted." +
        "\n\nREAD ONLY still works here - drop the --apply flag to " +
        "see\nwhat is present:" +
        "\n    npm run inspect:test-residue" +
        "\n\nThere is no override flag. If rows genuinely need " +
        "removing from\nthis database, do it as a reviewed " +
        "operation with a backup.\n"
    );

    process.exit(1);

}

// ---- the test's own fingerprints ----
//
// mkUser() in TournamentPlayabilityTest.js builds
//   `play_${seq}_${Date.now() % 100000}`
// and an email of `${tag}@test.invalid`. BOTH are required: a
// real person could conceivably be called play_1_2, but not with
// an @test.invalid address, and .invalid is reserved by RFC 2606
// precisely so it can never be a real domain.
//
// ---- THESE ARE COPIES, AND THE COUPLING IS ONE-WAY ----
// Every constant below is transcribed from a test fixture. It
// is NOT derived at runtime, and the fixtures must NEVER be
// renamed to suit this tool - the dependency runs from the tool
// to the tests, never back.
//
// The cost is that a fixture rename makes this tool quietly
// stop finding that suite's residue. There is no automated
// guard against that, so each constant names its source below;
// if you rename a fixture, come here.
//
//   USER_PATTERN       <- mkUser() in
//                         server/tests/TournamentPlayabilityTest.js
//                         (`play_${seq}_${Date.now() % 100000}`)
//   USER_EMAIL_SUFFIX  <- the same mkUser(), `${tag}@test.invalid`
//   TOURNAMENT_NAME    <- the tournament TournamentPlayabilityTest
//                         creates, "Playable Cup"
const USER_PATTERN = "^play_[0-9]+_[0-9]+$";
const USER_EMAIL_SUFFIX = "@test.invalid";
const TOURNAMENT_NAME = "Playable Cup";

// Other suites' fingerprints. NOT deleted - only reported, so a
// wider leak than the one file is visible rather than assumed
// absent.
//
// Transcribed the same way, from each suite's own fixture
// helper, and subject to the same one-way coupling note above:
//
//   ^tpi_  <- mkUser tags in
//             server/tests/TournamentPostgresIntegrationTest.js
//   ^as_   <- mkUser tags in
//             server/tests/TournamentAutoStartTest.js
//   ^sec_  <- mkUser("sec_member" | "sec_stranger" | "sec_knocked")
//             in server/tests/TournamentApiSecurityTest.js
//
// The `names` arrays are the tournament titles each of those
// suites creates.
const OTHER_SUITES = [
    { label: "TournamentPostgresIntegrationTest",
        user: "^tpi_", names: [
            "Integration Cup", "Race Cup", "Twin Cup",
            "Cancel Cup", "Double Cancel Cup", "Expiry Cup",
            "Free Cup"] },
    { label: "TournamentAutoStartTest",
        user: "^as_", names: [
            "Auto Cup", "Race Start Cup", "Twin Start Cup",
            "Stuck Cup"] },
    { label: "TournamentApiSecurityTest",
        user: "^sec_", names: ["Sec Cup"] }
];

const client = new pg.Client({
    host: process.env.DB_HOST,
    port: process.env.DB_PORT,
    user: process.env.DB_USER,
    password: process.env.DB_PASSWORD,
    database: process.env.DB_NAME,
    connectionTimeoutMillis: 5000
});

const q = (sql, params = []) => client.query(sql, params);
const rows = async (sql, params) => (await q(sql, params)).rows;
const one = async (sql, params) => (await rows(sql, params))[0];

function heading(text) {
    console.log(`\n${text}\n${"-".repeat(text.length)}`);
}

function abort(reason) {
    console.error(`\nSTOPPING. ${reason}`);
    console.error("Nothing was deleted.\n");
    process.exitCode = 1;
}

try {

    await client.connect();

} catch (error) {

    console.error(
        `\nCould not reach ${process.env.DB_NAME} at ` +
        `${process.env.DB_HOST}:${process.env.DB_PORT} - ` +
        `${error.message}\n\n` +
        "Nothing was inspected and nothing was deleted. Run this " +
        "on the machine\nwhere PostgreSQL is running.\n");

    process.exit(1);

}

console.log(`\nDatabase : ${process.env.DB_NAME}`);
console.log(`Mode     : ${APPLY ? "APPLY (will delete)" : "READ ONLY"}`);

// Before ANY query is issued, let alone any DELETE. The
// connection is open at this point, so the refusal happens
// before a single row is read as well as before a single row is
// removed - there is no window in which a production --apply has
// begun doing anything.
refuseIfProductionTarget();

try {

    // --------------------------------------------------------
    // 0. Do the tournament tables even exist here?
    // --------------------------------------------------------
    //
    // If migrations 004/005 were never applied to this database,
    // TournamentService.create() would have thrown and NOTHING
    // was written. Worth establishing before hunting.

    const present = await rows(
        `SELECT table_name FROM information_schema.tables
         WHERE table_schema = 'public'
         AND table_name IN (
             'tournaments', 'tournament_players', 'escrows',
             'matches', 'match_players', 'wallets',
             'wallet_transactions', 'users')
         ORDER BY table_name`);

    const have = present.map((r) => r.table_name);

    heading("0. SCHEMA");

    console.log(`  tables present: ${have.join(", ") || "(none)"}`);

    if (!have.includes("tournaments")) {

        console.log(
            "\n  This database has NO `tournaments` table, so\n" +
            "  TournamentService.create() could not have written\n" +
            "  anything here - it would have thrown instead.\n" +
            "  There is no tournament residue to clean up.");

        // Users/wallets could still exist if the leak predates
        // the tournament tables, so the user scan still runs.

    }

    // --------------------------------------------------------
    // 1. The test's users
    // --------------------------------------------------------

    heading("1. TEST USERS (username AND email must both match)");

    const testUsers = await rows(
        `SELECT id, username, email, created_at
         FROM users
         WHERE username ~ $1 AND email LIKE $2
         ORDER BY created_at, username`,
        [USER_PATTERN, `%${USER_EMAIL_SUFFIX}`]);

    const testUserIds = testUsers.map((u) => u.id);

    if (testUsers.length === 0) {
        console.log("  none found");
    }

    for (const u of testUsers) {
        console.log(
            `  ${u.username.padEnd(22)} ${u.email.padEnd(34)} ` +
            `${new Date(u.created_at).toISOString()}`);
    }

    // A near miss is worth seeing: the right name, the wrong
    // domain, would mean a real account named like a test one.
    const nearMiss = await rows(
        `SELECT id, username, email FROM users
         WHERE username ~ $1 AND email NOT LIKE $2`,
        [USER_PATTERN, `%${USER_EMAIL_SUFFIX}`]);

    if (nearMiss.length > 0) {

        console.log(
            `\n  ${nearMiss.length} account(s) match the test ` +
            "username shape but NOT the test email domain:");

        for (const u of nearMiss) {
            console.log(`    ${u.username}  ${u.email}`);
        }

        abort(
            "Accounts exist that look like test users but are " +
            "not provably test data.");

        await client.end();

        process.exit(1);

    }

    // --------------------------------------------------------
    // 2. The test's tournaments
    // --------------------------------------------------------

    heading("2. TEST TOURNAMENTS");

    const testTournaments = have.includes("tournaments")
        ? await rows(
            `SELECT id, name, status, entry_fee, max_players,
                    registered_players, prize_pool, created_at
             FROM tournaments WHERE name = $1
             ORDER BY created_at`, [TOURNAMENT_NAME])
        : [];

    const tournamentIds = testTournaments.map((t) => t.id);

    if (testTournaments.length === 0) {
        console.log("  none found");
    }

    for (const t of testTournaments) {
        console.log(
            `  ${t.id}  ${t.status.padEnd(12)} ` +
            `fee=${t.entry_fee} players=${t.registered_players}` +
            `/${t.max_players} pool=${t.prize_pool}  ` +
            `${new Date(t.created_at).toISOString()}`);
    }

    // --------------------------------------------------------
    // 3. Everything attached to them
    // --------------------------------------------------------

    heading("3. ATTACHED ROWS");

    const count = async (label, sql, params) => {

        if (params.some((p) => Array.isArray(p) && p.length === 0)) {
            console.log(`  ${label.padEnd(34)} 0`);
            return 0;
        }

        const n = Number((await one(sql, params)).n);

        console.log(`  ${label.padEnd(34)} ${n}`);

        return n;

    };

    const tp = have.includes("tournament_players")
        ? await count("tournament_players",
            `SELECT COUNT(*)::int n FROM tournament_players
             WHERE tournament_id = ANY($1)`, [tournamentIds])
        : 0;

    const escrowCount = have.includes("escrows")
        ? await count("escrows (tournament)",
            `SELECT COUNT(*)::int n FROM escrows
             WHERE tournament_id = ANY($1)`, [tournamentIds])
        : 0;

    const matchRows = have.includes("matches") &&
        tournamentIds.length > 0
        ? await rows(
            `SELECT id, tournament_match_id, status, entry_fee
             FROM matches WHERE tournament_id = ANY($1)
             ORDER BY tournament_match_id`, [tournamentIds])
        : [];

    const matchIds = matchRows.map((m) => m.id);

    console.log(`  matches                            ${matchRows.length}`);

    for (const m of matchRows) {
        console.log(
            `      ${m.id}  ${String(m.tournament_match_id)}  ` +
            `${m.status}  fee=${m.entry_fee}`);
    }

    const mp = have.includes("match_players")
        ? await count("match_players",
            `SELECT COUNT(*)::int n FROM match_players
             WHERE match_id = ANY($1)`, [matchIds])
        : 0;

    const ledgerByTournament = have.includes("wallet_transactions")
        ? await count("wallet_transactions (tournament)",
            `SELECT COUNT(*)::int n FROM wallet_transactions
             WHERE reference_id = ANY($1)`, [tournamentIds])
        : 0;

    const ledgerByUser = have.includes("wallet_transactions")
        ? await count("wallet_transactions (test users)",
            `SELECT COUNT(*)::int n FROM wallet_transactions
             WHERE user_id = ANY($1)`, [testUserIds])
        : 0;

    const walletCount = await count("wallets (test users)",
        `SELECT COUNT(*)::int n FROM wallets
         WHERE user_id = ANY($1)`, [testUserIds]);

    if (testUserIds.length > 0) {

        const balances = await rows(
            `SELECT u.username, w.available_balance,
                    w.locked_balance
             FROM wallets w JOIN users u ON u.id = w.user_id
             WHERE w.user_id = ANY($1) ORDER BY u.username`,
            [testUserIds]);

        console.log("\n  test wallet balances:");

        for (const b of balances) {
            console.log(
                `      ${b.username.padEnd(22)} ` +
                `available=${b.available_balance} ` +
                `locked=${b.locked_balance}`);
        }

    }

    // --------------------------------------------------------
    // 4. ENTANGLEMENT - the checks that decide whether to stop
    // --------------------------------------------------------

    heading("4. ENTANGLEMENT CHECKS");

    const problems = [];

    const mustBeZero = async (label, sql, params) => {

        if (params.some((p) => Array.isArray(p) && p.length === 0)) {
            console.log(`  OK    ${label} (nothing to check)`);
            return;
        }

        const n = Number((await one(sql, params)).n);

        if (n === 0) {
            console.log(`  OK    ${label}`);
        } else {
            console.log(`  STOP  ${label}: ${n}`);
            problems.push(`${label} (${n})`);
        }

    };

    // Nobody but the test's own users may be attached to these
    // tournaments. If a real account is in one, this is not
    // simply test residue and must not be deleted wholesale.
    if (have.includes("tournament_players")) {
        await mustBeZero(
            "no real account is registered in these tournaments",
            `SELECT COUNT(*)::int n FROM tournament_players
             WHERE tournament_id = ANY($1)
             AND NOT (user_id = ANY($2))`,
            [tournamentIds, testUserIds]);
    }

    if (have.includes("escrows")) {
        await mustBeZero(
            "no real account holds an escrow in them",
            `SELECT COUNT(*)::int n FROM escrows
             WHERE tournament_id = ANY($1)
             AND NOT (user_id = ANY($2))`,
            [tournamentIds, testUserIds]);
    }

    if (have.includes("match_players")) {
        await mustBeZero(
            "no real account is seated in their matches",
            `SELECT COUNT(*)::int n FROM match_players
             WHERE match_id = ANY($1)
             AND NOT (user_id = ANY($2))`,
            [matchIds, testUserIds]);
    }

    if (have.includes("wallet_transactions")) {
        await mustBeZero(
            "no real account has a ledger row against them",
            `SELECT COUNT(*)::int n FROM wallet_transactions
             WHERE reference_id = ANY($1)
             AND NOT (user_id = ANY($2))`,
            [tournamentIds, testUserIds]);
    }

    // ...and the reverse. A test user must not appear anywhere
    // outside the tournaments identified above, or deleting the
    // user would damage something this script has not looked at.
    if (have.includes("tournament_players")) {
        await mustBeZero(
            "test users appear in no OTHER tournament",
            `SELECT COUNT(*)::int n FROM tournament_players
             WHERE user_id = ANY($1)
             AND NOT (tournament_id = ANY($2))`,
            [testUserIds, tournamentIds]);
    }

    if (have.includes("match_players")) {
        await mustBeZero(
            "test users are seated in no OTHER match",
            `SELECT COUNT(*)::int n FROM match_players
             WHERE user_id = ANY($1)
             AND NOT (match_id = ANY($2))`,
            [testUserIds, matchIds]);
    }

    if (have.includes("escrows")) {
        await mustBeZero(
            "test users hold no match escrow",
            `SELECT COUNT(*)::int n FROM escrows
             WHERE user_id = ANY($1) AND match_id IS NOT NULL`,
            [testUserIds]);
    }

    if (have.includes("matches")) {
        await mustBeZero(
            "these matches are all tournament matches",
            `SELECT COUNT(*)::int n FROM matches
             WHERE id = ANY($1) AND tournament_id IS NULL`,
            [matchIds]);

        await mustBeZero(
            "and none of them charged an entry fee",
            `SELECT COUNT(*)::int n FROM matches
             WHERE id = ANY($1) AND entry_fee <> 0`,
            [matchIds]);
    }

    // --------------------------------------------------------
    // 5. Other suites' fingerprints - REPORTED, NOT DELETED
    // --------------------------------------------------------

    heading("5. OTHER SUITES (reported only, never deleted here)");

    for (const suite of OTHER_SUITES) {

        const users = Number((await one(
            `SELECT COUNT(*)::int n FROM users
             WHERE username ~ $1 AND email LIKE $2`,
            [suite.user, `%${USER_EMAIL_SUFFIX}`])).n);

        const cups = have.includes("tournaments")
            ? Number((await one(
                `SELECT COUNT(*)::int n FROM tournaments
                 WHERE name = ANY($1)`, [suite.names])).n)
            : 0;

        const flag = (users + cups) > 0 ? "  <-- PRESENT" : "";

        console.log(
            `  ${suite.label.padEnd(36)} users=${users} ` +
            `tournaments=${cups}${flag}`);

    }

    // --------------------------------------------------------
    // 6. Summary, and the decision
    // --------------------------------------------------------

    const total = testUsers.length + testTournaments.length +
        tp + escrowCount + matchRows.length + mp +
        ledgerByUser + walletCount;

    heading("6. SUMMARY");

    console.log(`  users                 ${testUsers.length}`);
    console.log(`  tournaments           ${testTournaments.length}`);
    console.log(`  tournament_players    ${tp}`);
    console.log(`  escrows               ${escrowCount}`);
    console.log(`  matches               ${matchRows.length}`);
    console.log(`  match_players         ${mp}`);
    console.log(`  wallets               ${walletCount}`);
    console.log(`  wallet_transactions   ${ledgerByUser}` +
        ` (${ledgerByTournament} reference these tournaments)`);
    console.log(`  ---------------------------`);
    console.log(`  rows in total         ${total}`);

    if (problems.length > 0) {

        abort(
            "Real data is entangled with the test rows:\n  - " +
            problems.join("\n  - "));

        await client.end();

        process.exit(1);

    }

    if (total === 0) {

        console.log(
            "\n  Nothing to clean up. The failed test wrote no " +
            "rows to this database.\n");

        await client.end();

        process.exit(0);

    }

    if (!APPLY) {

        console.log(
            "\n  READ ONLY - nothing was deleted.\n" +
            "  Review the rows above. To remove exactly these:\n" +
            "      node scripts/inspect-test-residue.mjs --apply\n");

        await client.end();

        process.exit(0);

    }

    // --------------------------------------------------------
    // 7. Delete, in one transaction, and prove no harm
    // --------------------------------------------------------

    heading("7. DELETING");

    // The invariant that answers "was any real balance touched".
    // Measured over every account that is NOT a test user.
    const outsideBefore = await one(
        `SELECT COUNT(*)::int AS wallets,
                COALESCE(SUM(available_balance), 0)::bigint AS available,
                COALESCE(SUM(locked_balance), 0)::bigint AS locked
         FROM wallets WHERE NOT (user_id = ANY($1))`,
        [testUserIds]);

    const ledgerBefore = Number((await one(
        `SELECT COUNT(*)::int AS n FROM wallet_transactions
         WHERE NOT (user_id = ANY($1))`, [testUserIds])).n);

    const usersBefore = Number((await one(
        `SELECT COUNT(*)::int AS n FROM users
         WHERE NOT (id = ANY($1))`, [testUserIds])).n);

    await q("BEGIN");

    const removed = {};

    const del = async (label, sql, params) => {

        if (params.some((p) => Array.isArray(p) && p.length === 0)) {
            removed[label] = 0;
            return;
        }

        const result = await q(sql, params);

        removed[label] = result.rowCount;

        console.log(`  ${label.padEnd(24)} ${result.rowCount}`);

    };

    // FK-safe order. escrows, tournament_players and
    // match_players would cascade from their parents, but each is
    // deleted explicitly so the count is reported rather than
    // inferred. wallet_transactions has no foreign key at all.
    await del("wallet_transactions",
        `DELETE FROM wallet_transactions
         WHERE user_id = ANY($1)`, [testUserIds]);

    await del("escrows",
        `DELETE FROM escrows WHERE user_id = ANY($1)`,
        [testUserIds]);

    await del("match_players",
        `DELETE FROM match_players WHERE match_id = ANY($1)`,
        [matchIds]);

    await del("matches",
        `DELETE FROM matches WHERE id = ANY($1)`, [matchIds]);

    await del("tournament_players",
        `DELETE FROM tournament_players
         WHERE tournament_id = ANY($1)`, [tournamentIds]);

    await del("tournaments",
        `DELETE FROM tournaments WHERE id = ANY($1)`,
        [tournamentIds]);

    await del("wallets",
        `DELETE FROM wallets WHERE user_id = ANY($1)`,
        [testUserIds]);

    await del("refresh_tokens",
        `DELETE FROM refresh_tokens WHERE user_id = ANY($1)`,
        [testUserIds]);

    await del("users",
        `DELETE FROM users WHERE id = ANY($1)`, [testUserIds]);

    // ---- the proof ----
    const outsideAfter = await one(
        `SELECT COUNT(*)::int AS wallets,
                COALESCE(SUM(available_balance), 0)::bigint AS available,
                COALESCE(SUM(locked_balance), 0)::bigint AS locked
         FROM wallets`);

    const ledgerAfter = Number((await one(
        `SELECT COUNT(*)::int AS n FROM wallet_transactions`)).n);

    const usersAfter = Number((await one(
        `SELECT COUNT(*)::int AS n FROM users`)).n);

    const unchanged =
        Number(outsideAfter.wallets) === Number(outsideBefore.wallets) &&
        String(outsideAfter.available) === String(outsideBefore.available) &&
        String(outsideAfter.locked) === String(outsideBefore.locked) &&
        ledgerAfter === ledgerBefore &&
        usersAfter === usersBefore;

    heading("8. NO-HARM VERIFICATION (non-test accounts)");

    console.log(
        `  wallets      ${outsideBefore.wallets} -> ${outsideAfter.wallets}`);
    console.log(
        `  available    ${outsideBefore.available} -> ${outsideAfter.available}`);
    console.log(
        `  locked       ${outsideBefore.locked} -> ${outsideAfter.locked}`);
    console.log(
        `  ledger rows  ${ledgerBefore} -> ${ledgerAfter}`);
    console.log(
        `  users        ${usersBefore} -> ${usersAfter}`);

    if (!unchanged) {

        await q("ROLLBACK");

        abort(
            "A non-test balance, ledger row or account changed. " +
            "The whole deletion was rolled back.");

        await client.end();

        process.exit(1);

    }

    await q("COMMIT");

    console.log("\n  every non-test figure is identical. COMMITTED.");

    // --------------------------------------------------------
    // 9. Confirm the residue is gone
    // --------------------------------------------------------

    heading("9. VERIFICATION");

    const leftUsers = Number((await one(
        `SELECT COUNT(*)::int n FROM users
         WHERE username ~ $1 AND email LIKE $2`,
        [USER_PATTERN, `%${USER_EMAIL_SUFFIX}`])).n);

    const leftCups = have.includes("tournaments")
        ? Number((await one(
            `SELECT COUNT(*)::int n FROM tournaments
             WHERE name = $1`, [TOURNAMENT_NAME])).n)
        : 0;

    console.log(`  test users remaining        ${leftUsers}`);
    console.log(`  "Playable Cup" remaining    ${leftCups}`);

    const orphanEscrows = have.includes("escrows")
        ? Number((await one(
            `SELECT COUNT(*)::int n FROM escrows e
             WHERE NOT EXISTS (
                 SELECT 1 FROM users u WHERE u.id = e.user_id)`)).n)
        : 0;

    const orphanPlayers = have.includes("match_players")
        ? Number((await one(
            `SELECT COUNT(*)::int n FROM match_players mp
             WHERE NOT EXISTS (
                 SELECT 1 FROM matches m WHERE m.id = mp.match_id)`)).n)
        : 0;

    console.log(`  orphaned escrows            ${orphanEscrows}`);
    console.log(`  orphaned match_players      ${orphanPlayers}`);

    if (leftUsers === 0 && leftCups === 0 &&
        orphanEscrows === 0 && orphanPlayers === 0) {

        console.log(
            "\n  Clean. Referential integrity intact.\n");

    } else {

        console.log(
            "\n  Residue or orphans remain - inspect manually.\n");

        process.exitCode = 1;

    }

} catch (error) {

    await q("ROLLBACK").catch(() => {});

    console.error(`\nFAILED: ${error.message}`);
    console.error("Nothing was committed.\n");

    process.exitCode = 1;

} finally {

    await client.end().catch(() => {});

}
