import "dotenv/config";

import { readFile } from "fs/promises";

import {
    checkCreateDatabasePermission,
    scratchDatabaseName,
    assertNotProduction,
    createScratchDatabase,
    migrateScratchDatabase,
    dropScratchDatabase,
    redirectProcessToScratch,
    scratchPool,
    originalDatabaseName,
    cleanupScratchDatabase
} from "./support/scratchDatabase.js";

// ============================================================
// TOURNAMENT PLAYABILITY
// ============================================================
//
// A bracket match must actually be enterable, and only by the
// two players the bracket says may enter it.
//
// ---- THE DEFECT THIS EXISTS FOR ----
// MatchService carried the same player-limit map in three
// places, and all three said TOURNAMENT: 8. A bracket node seats
// TWO players, so readyAndCheckMatch computed
// `players.length === 8` and got false every time. Both players
// readied, allPlayersReady never became true, paidGame:started
// was never emitted, and the match sat in WAITING forever.
//
// Nothing caught it. No money moves in a bracket match, so every
// escrow, conservation and settlement assertion stayed green
// while the tournament was completely unplayable. Section A is
// the regression that would have caught it, and it is written
// against the ACTUAL seat count TournamentService.start() writes
// rather than against a number copied from the fix.
//
// Run: node server/tests/TournamentPlayabilityTest.js

let passed = 0;
let failed = 0;
let skipped = 0;

function check(name, condition, detail = "") {

    if (condition) {
        passed += 1;
        console.log(`  PASS  ${name}`);
    } else {
        failed += 1;
        console.log(`  FAIL  ${name}${detail ? "  -> " + detail : ""}`);
    }

}

function skip(name, why) {
    skipped += 1;
    console.log(`  SKIP  ${name}  ${why}`);
}

function section(title) {
    console.log(`\n  -- ${title} --`);
}

const read = (relative) => readFile(
    new URL(relative, import.meta.url), "utf8");

const executable = (source) => source
    .split("\n")
    .filter((line) => {
        const t = line.trim();
        return !t.startsWith("//") && !t.startsWith("*") &&
            !t.startsWith("/*");
    })
    .join("\n");

console.log("\nTOURNAMENT PLAYABILITY\n");

// ============================================================
// SCRATCH DATABASE - BEFORE ANY SERVICE IS IMPORTED
// ============================================================
//
// ---- WHY THIS IS AT THE TOP OF THE FILE ----
// This file used to open with
//
//     import MatchService from "../services/MatchService.js";
//
// a STATIC import, and static imports are evaluated before a
// single line of the module body runs. That pulled in
// config/database.js, whose Pool is constructed at module scope
// from process.env.DB_NAME - so the connection pool was already
// built, and already pointed at the CONFIGURED database, long
// before section D called redirectProcessToScratch().
//
// The later `await import(...)` calls then returned that same
// cached module. TournamentService.create(), register() and
// start() therefore ran against the configured database rather
// than the scratch one; the scratch query that followed found no
// matches, and the failure surfaced as `semi` being undefined -
// three steps away from the actual cause.
//
// The redirect must precede EVERY service import. That is why
// the two green tournament PostgreSQL suites import nothing but
// dotenv and this harness at module scope, and it is why
// MatchService is now obtained below rather than above.
//
// Assertion 0 exists so this can never be silent again: if the
// services are not on the scratch database, the file says so
// immediately instead of failing later on a missing row.
const productionName = originalDatabaseName();

const permission = await checkCreateDatabasePermission();

let scratch = null;

// CP534X.33: the stand-in's module, on the no-opt-in path only.
let injection = null;

if (permission.ok) {

    scratch = scratchDatabaseName();

    assertNotProduction(scratch);

    // CP534V: only the NAME is fixed and redirected here. The
    // database itself is created inside section D's try, whose
    // finally drops it - so nothing runs between its creation and
    // its cleanup outside that try. The redirect needs no database
    // to exist, and nothing queries one before section D.

    // The line the whole comment above is about.
    redirectProcessToScratch(scratch);

    console.log(`  scratch database : ${scratch}`);
    console.log("  production       : REFUSED\n");

} else {

    // CP534X.33: NO REDIRECT, SO NO REAL POOL. Without the opt-in the
    // redirect above never runs, and the MatchService import below
    // used to evaluate config/database.js anyway - building the
    // application pool from the inherited DB_* (.env's server and
    // role). Nothing queried it, but "never queried" is not a
    // boundary. On this path the sever replaces every DB_*, and the
    // CP534X.26C hook answers every import of config/database.js with
    // the in-process stand-in, so no pg.Pool is built at all. C2g
    // FAILS if the real module was evaluated anyway.
    await import("./support/severApplicationDatabase.js");
    injection = await import("./support/injectRejectingDatabase.js");

}

// Imported AFTER the redirect - or, without one, after the stand-in
// above. Sections A to C read only source text and the
// PLAYERS_PER_MODE constant.
const MatchService =
    (await import("../services/MatchService.js")).default;

const matchSrc = executable(
    await read("../services/MatchService.js"));

const serverSrc = executable(await read("../server.js"));

const tournamentSrc = executable(
    await read("../services/TournamentService.js"));

// ============================================================
section("A. a bracket match seats the players it has");
// ============================================================

{
    // The seat count TournamentService.start() actually writes,
    // read from its INSERT rather than assumed. Two VALUES
    // tuples, seat 1 and seat 2.
    const seatInserts = [...tournamentSrc.matchAll(
        /INSERT INTO match_players[\s\S]{0,200}?VALUES ([^`]*)/g)]
        .map((m) => m[1]);

    check("A1 the bracket seat INSERTs were found",
        seatInserts.length === 2,
        `${seatInserts.length} - start() and advancement`);

    const seatsPerNode = seatInserts.map(
        (values) => (values.match(/\(\$1,/g) || []).length);

    check("A2 every bracket node seats exactly two players",
        seatsPerNode.every((n) => n === 2),
        JSON.stringify(seatsPerNode));

    // THE REGRESSION. The limit the ready check uses must equal
    // the number of players actually seated, or the match can
    // never start.
    check("A3 the TOURNAMENT limit equals the seats written",
        MatchService.PLAYERS_PER_MODE.TOURNAMENT ===
        seatsPerNode[0],
        `limit ${MatchService.PLAYERS_PER_MODE.TOURNAMENT} vs ` +
        `${seatsPerNode[0]} seated - a mismatch means ` +
        "allPlayersReady can never become true");

    check("A4 a bracket match is therefore head-to-head",
        MatchService.PLAYERS_PER_MODE.TOURNAMENT === 2);

    check("A5 the existing 1v1 limit is unchanged",
        MatchService.PLAYERS_PER_MODE["1V1"] === 2);

    check("A6 the other modes are unchanged",
        MatchService.PLAYERS_PER_MODE["1V4"] === 4 &&
        MatchService.PLAYERS_PER_MODE["1V8"] === 8 &&
        MatchService.PLAYERS_PER_MODE.FRIENDS === 8);

    check("A7 every declared mode has a limit",
        ["1V1", "1V4", "1V8", "FRIENDS", "TOURNAMENT"].every(
            (m) => Number.isInteger(
                MatchService.PLAYERS_PER_MODE[m])));

    check("A8 the limit table is frozen",
        Object.isFrozen(MatchService.PLAYERS_PER_MODE));
}

{
    // The map used to exist three times and the copies drifted.
    check("A9 the limit is defined exactly once",
        (matchSrc.match(/"1V4": 4/g) || []).length === 1,
        "three copies is how the bug survived");

    check("A10 no local playerLimits map remains",
        !/playerLimits/.test(matchSrc));

    const uses = (matchSrc.match(
        /MatchService\.PLAYERS_PER_MODE/g) || []).length;

    check("A11 all three call sites use the one definition",
        uses === 3, String(uses));

    check("A12 the ready check reads it",
        /requiredPlayers =\s*\n?\s*MatchService\.PLAYERS_PER_MODE/
            .test(matchSrc));

    check("A13 readiness is still all-seats-ready",
        /players\.length === requiredPlayers[\s\S]{0,120}status === "READY"/
            .test(matchSrc),
        "the rule is unchanged; only the number was wrong");
}

// ============================================================
section("B. readying a bracket match is authorised");
// ============================================================

{
    const readyHandler = serverSrc.slice(
        serverSrc.indexOf('socket.on(\n        "paidMatch:ready"'),
        serverSrc.indexOf('socket.on(\n        "paidMatch:ready"') +
        3000
    );

    check("B1 the ready handler was found",
        readyHandler.length > 100);

    check("B2 the bracket is consulted before readying",
        readyHandler.indexOf("canPlayMatch") > -1 &&
        readyHandler.indexOf("canPlayMatch") <
        readyHandler.indexOf("readyAndCheckMatch"),
        "authorisation must precede the state change");

    check("B3 it asks about the AUTHENTICATED user",
        /canPlayMatch\(\s*\n?\s*matchId, userId\)/
            .test(readyHandler));

    check("B4 a refusal stops the handler",
        /!authority\.allowed[\s\S]{0,700}return;/
            .test(readyHandler));

    check("B4a and returns BEFORE anything is readied",
        readyHandler.indexOf("!authority.allowed") <
        readyHandler.indexOf("readyAndCheckMatch"),
        "a refused player must not reach the state change");

    check("B5 a 1v1 match is unaffected",
        /NOT_A_TOURNAMENT_MATCH/.test(readyHandler),
        "only tournament matches are gated by the bracket");

    check("B6 the refusal reason is not invented client-side",
        /error: authority\.reason/.test(readyHandler));

    check("B7 no bracket state is trusted from the payload",
        !/data\.(tournamentId|round|bracket|players)/
            .test(readyHandler));
}

{
    // canPlayMatch is the authority. These are the refusals it
    // must make - asserted against its source, since the live
    // behaviour needs a database and is covered in section D.
    const canPlay = tournamentSrc.slice(
        tournamentSrc.indexOf("static async canPlayMatch"),
        tournamentSrc.indexOf("static async finalize"));

    check("B8 an eliminated player is refused",
        /ELIMINATED/.test(canPlay));

    check("B9 a resolved node is refused",
        /NODE_ALREADY_RESOLVED/.test(canPlay));

    check("B10 somebody else's match is refused",
        /NOT_YOUR_MATCH/.test(canPlay));

    check("B11 a finished match is refused",
        /MATCH_FINISHED/.test(canPlay));

    check("B12 a tournament that is not running is refused",
        /TOURNAMENT_NOT_RUNNING/.test(canPlay));

    check("B13 the decision comes from the persisted bracket",
        /bracket/.test(canPlay) &&
        !/req\.|data\.|payload\./.test(canPlay));
}

// ============================================================
section("C. the client walks into the EXISTING gameplay");
// ============================================================

{
    const main = executable(
        await read("../../src/game3d/main3d.js"));

    check("C1 entering a match readies it the normal way",
        /onEnterMatch:[\s\S]{0,300}network\.readyPaidMatch\(matchId\)/
            .test(main));

    // ---- C2 RE-POINTED 13 DEC 2026, NOT RELAXED ----
    //
    // The count moved 1 -> 2, and the second call site is the
    // SPECTATE path, not a second gameplay entry: beginWatching
    // (2026-12-08) opens the table only after the server answers
    // spectate:joined - the server checks the friendship and the
    // match first, and answers spectate:refused otherwise. The
    // watcher plays nothing: no stake, no turn, the HUD reads
    // WATCHING, and exit forfeits nothing. A tournament match
    // still enters only through startNetworkMatch (C1/C3). So C2
    // now names BOTH call sites by their enclosing function: a
    // third call site, in any function, still fails here.
    check("C2 no second GAMEPLAY entry point was created - the two "
        + "call sites are startNetworkMatch and the spectate path",
        (() => {
            const at = [...main.matchAll(/initializeNetwork\(/g)]
                .map((m) => m.index);
            const owners = at.map((i) => {
                const fns = [...main.slice(0, i)
                    .matchAll(/^function (\w+)\(/gm)];

                return fns.length ? fns[fns.length - 1][1] : null;
            });

            return at.length === 2 &&
                JSON.stringify([...owners].sort()) ===
                    JSON.stringify(
                        ["beginWatching", "startNetworkMatch"]);
        })(),
        "the one in startNetworkMatch, plus the spectate one in "
        + "beginWatching");

    check("C3 the table still opens on paidGame:started",
        // Step 28 (decision #4): handler holds only a rejoinable
        // live match behind the lobby card; all other starts
        // still open the table on paidGame:started.
        /onPaidGameStarted = \(\) => \{[\s\S]{0,400}startNetworkMatch\(\);\s*\};/
            .test(main));

    check("C4 a bracket game-over returns to the tournament",
        /status === "TOURNAMENT_ADVANCE"[\s\S]{0,400}VIEW\.TOURNAMENT_DETAIL/
            .test(main));

    check("C5 and triggers no advancement of its own",
        !/status === "TOURNAMENT_ADVANCE"[\s\S]{0,400}(recordMatchResult|advance\()/
            .test(main),
        "the server already advanced it in the same funnel");

    check("C6 the session drives the match-ready transition",
        /onTournamentMatchReady = \(data\) => \{[\s\S]{0,200}handleMatchReady/
            .test(main));

    // The window is wide because the handler is no longer a
    // one-line arrow - G1 added subscription bookkeeping ahead
    // of the refetch. The INVARIANT is unchanged and is what is
    // actually asserted: after a reconnect the client re-reads
    // from the server rather than trusting what it still holds.
    check("C7 reconnect re-reads from the server",
        /onTournamentResubscribed[\s\S]{0,400}tournamentSession\.restore\(\)/
            .test(main));

    check("C8 the session is told when a table opens",
        /markPlaying\(true\)/.test(main));
}

// ============================================================
section("C2. this file cannot escape the scratch database");
// ============================================================

{
    // The regression for the bug that made section D fail: a
    // STATIC service import at the top of this file built
    // config/database.js's Pool from the configured DB_NAME
    // before redirectProcessToScratch could change it, so the
    // services wrote to the configured database while the
    // assertions read the scratch one.
    //
    // Checked against this file's own source, because the rule
    // is about import ORDER and import order is not observable
    // at runtime once the damage is done.
    const self = await read("./TournamentPlayabilityTest.js");

    const staticImports = [...self.matchAll(
        /^import\s[^;]*?from\s+"([^"]+)";/gm)].map((m) => m[1]);

    check("C2a the static imports were found",
        staticImports.length >= 2,
        JSON.stringify(staticImports));

    check("C2b no service is imported statically",
        staticImports.every(
            (spec) => !/\/services\/|\/config\/database/
                .test(spec)),
        JSON.stringify(staticImports.filter(
            (s) => /\/services\/|\/config\/database/.test(s))));

    check("C2c services are imported only after the redirect",
        self.indexOf("redirectProcessToScratch(scratch)") <
        self.indexOf('await import("../services/'),
        "the Pool is built at module scope from DB_NAME");

    check("C2d the redirect precedes the MatchService import",
        self.indexOf("redirectProcessToScratch(scratch)") <
        self.indexOf('(await import("../services/MatchService.js"))'));

    check("C2e the scratch name is checked before creation",
        self.indexOf("assertNotProduction(scratch)") <
        self.indexOf("await createScratchDatabase(scratch)"));

    check("C2f the two green suites keep the same discipline",
        await (async () => {

            for (const suite of [
                "./TournamentPostgresIntegrationTest.js",
                "./TournamentAutoStartTest.js"
            ]) {

                const src = await read(suite);

                const imports = [...src.matchAll(
                    /^import\s[^;]*?from\s+"([^"]+)";/gm)]
                    .map((m) => m[1]);

                if (imports.some(
                    (s) => /\/services\/|\/config\/database/
                        .test(s))) {
                    return false;
                }

            }

            return true;

        })(),
        "they are green precisely because they do this");

    // CP534X.33: observed at runtime, not inferred from the source.
    // With the opt-in, the pool is the redirected one and the stand-in
    // was never installed; without it, the real config/database.js
    // must never have been evaluated - MatchService got the stand-in.
    check("C2g the application pool matches the path taken: " +
        (permission.ok
            ? "redirected to the scratch database, no stand-in"
            : "no opt-in, so the in-process stand-in - the real " +
              "config/database.js never evaluated"),
        permission.ok
            ? injection === null && process.env.DB_NAME === scratch
            : injection !== null &&
              injection.realDatabaseLoads().length === 0 &&
              injection.redirectedDatabaseImports().length > 0,
        injection === null ? "no stand-in" :
            `realLoads=${injection.realDatabaseLoads().length} ` +
            `importers=${injection.redirectedDatabaseImports().length}`);
}

// ============================================================
section("D. against real PostgreSQL");
// ============================================================

{
    if (!permission.ok) {

        console.log(`\n  SKIPPED - ${permission.reason}`);

        for (const name of [
            "D1 both bracket players can ready up",
            "D2 the match actually starts",
            "D3 an eliminated player cannot ready a later match",
            "D4 a non-participant cannot ready a bracket match",
            "D5 a resolved node cannot be replayed",
            "D6 the winner may ready their next match"
        ]) {
            skip(name, "requires PostgreSQL");
        }

    } else {

        let db = null;
        let appPool = null;

        try {

            // CP534V: created inside the try whose finally drops it.
            await createScratchDatabase(scratch);

            await migrateScratchDatabase(scratch);

            const TournamentService = (await import(
                "../services/TournamentService.js")).default;

            const LiveMatchService = (await import(
                "../services/MatchService.js")).default;

            const MatchSettlementService = (await import(
                "../services/MatchSettlementService.js")).default;

            appPool = (await import(
                "../config/database.js")).default;

            db = scratchPool(scratch);

            // ---- THE GUARD THAT WAS MISSING ----
            //
            // Proves the services are talking to the scratch
            // database before a single row is written. Without
            // it, a redirect that arrived too late looked like a
            // missing semi-final forty lines further down.
            const where = await appPool.query(
                "SELECT current_database() AS db");

            check("D0 the services are on the scratch database",
                where.rows[0].db === scratch,
                where.rows[0].db);

            check("D0a and NOT on the configured database",
                where.rows[0].db !== productionName,
                `${where.rows[0].db} vs ${productionName}`);

            let seq = 0;

            const mkUser = async () => {

                seq += 1;

                const tag = `play_${seq}_${Date.now() % 100000}`;

                const id = (await db.query(
                    `INSERT INTO users
                         (username, email, password_hash)
                     VALUES ($1, $2, 'x') RETURNING id`,
                    [tag, `${tag}@test.invalid`])).rows[0].id;

                await db.query(
                    `INSERT INTO wallets
                         (user_id, available_balance)
                     VALUES ($1, 50000000)`, [id]);

                return id;

            };

            const cup = await TournamentService.create({
                name: "Playable Cup",
                entryFeeUnits: 2_000_000,
                maxPlayers: 4
            });

            check("D0b the tournament row exists in the scratch db",
                Number((await db.query(
                    `SELECT COUNT(*)::int AS n FROM tournaments
                     WHERE id = $1`, [cup.id])).rows[0].n) === 1,
                "created through the real service, read back " +
                "through the scratch pool - if this is 0 the two " +
                "are looking at different databases");

            const players = [];

            // Registered one at a time, and each registration is
            // CHECKED. A silently refused registration used to
            // leave the tournament short, the bracket unseeded,
            // and the failure to surface as `semi` being
            // undefined further down.
            for (let i = 0; i < 4; i += 1) {

                players.push(await mkUser());

                const joined = await TournamentService.register(
                    cup.id, players[i]);

                check(`D0c player ${i + 1} was registered`,
                    joined.success === true, String(joined.reason));

            }

            const full = await TournamentService.getTournament(
                cup.id);

            check("D0d the tournament filled up",
                full.status === "FULL", full.status);

            // The REAL start path. No second bracket
            // implementation anywhere in this file.
            const started = await TournamentService.start(cup.id);

            check("D0e the bracket was seeded by start()",
                started.success === true &&
                started.alreadyStarted === false,
                String(started.reason));

            const matches = (await db.query(
                `SELECT id, tournament_match_id FROM matches
                 WHERE tournament_id = $1
                 ORDER BY tournament_match_id`,
                [cup.id])).rows;

            // Asserted BEFORE it is indexed, so a setup that went
            // wrong reports what went wrong.
            check("D0f start() persisted two semi-finals",
                matches.length === 2,
                `${matches.length} match(es) found for ${cup.id}`);

            const semi = matches[0];

            const seats = (await db.query(
                `SELECT user_id FROM match_players
                 WHERE match_id = $1 ORDER BY seat_number`,
                [semi.id])).rows.map((r) => r.user_id);

            check("D0g the semi-final has its two persisted players",
                seats.length === 2, String(seats.length));

            // ---- THE DEFECT, EXECUTED ----
            const first = await LiveMatchService
                .readyAndCheckMatch(semi.id, seats[0]);

            check("D1 both bracket players can ready up",
                first.allPlayersReady === false,
                "one of two ready");

            const second = await LiveMatchService
                .readyAndCheckMatch(semi.id, seats[1]);

            check("D2 the match actually starts",
                second.allPlayersReady === true,
                "with the limit at 8 this was false forever");

            const status = (await db.query(
                `SELECT status FROM matches WHERE id = $1`,
                [semi.id])).rows[0].status;

            check("D2a and the match row moved to PLAYING",
                status === "PLAYING", status);

            // ---- THE paidGame:started PATH ----
            //
            // server.js binds a port at module scope and cannot
            // be imported, so the emit itself is asserted against
            // its source. What matters is that the CONDITION it
            // branches on is the one just satisfied above:
            // allPlayersReady, which was false forever while the
            // seat limit said 8.
            // RE-BASELINED 2026-12-15 (Wave 4 badge chips): the
            // best-effort partner-label fetch sits in this branch
            // before createPaidGameSession, so the source window
            // widens 900 -> 1600; the claim is unchanged.
            // RE-BASELINED Wave 7 (2026-12-15): the best-effort
            // featured-badge fetch sits beside it, window
            // 1600 -> 2600; the claim is unchanged.
            check("D2b paidGame:started fires on allPlayersReady",
                /if \(result\.allPlayersReady\)[\s\S]{0,2600}createPaidGameSession/
                    .test(serverSrc) &&
                /paidGame:started/.test(serverSrc),
                "the branch this ready-up just entered");

            check("D2c the session is built from the settled row",
                /createPaidGameSession\(\s*\n?\s*result\.match/
                    .test(serverSrc));

            check("D2d both seated players are looked up for it",
                /MatchService\.getPlayers\(/.test(serverSrc));

            // ---- settle it, and check the loser is locked out ----
            await MatchSettlementService.settleMatch(
                semi.id, seats[0]);

            await TournamentService.recordMatchResult(semi.id);

            const loser = seats[1];

            const otherSemi = matches[1];

            const loserOnOther = await TournamentService
                .canPlayMatch(otherSemi.id, loser);

            check("D3 an eliminated player cannot ready a later match",
                loserOnOther.allowed === false,
                String(loserOnOther.reason));

            const stranger = await mkUser();

            const strangerOnSemi = await TournamentService
                .canPlayMatch(otherSemi.id, stranger);

            check("D4 a non-participant cannot ready a bracket match",
                strangerOnSemi.allowed === false,
                String(strangerOnSemi.reason));

            const replay = await TournamentService
                .canPlayMatch(semi.id, seats[0]);

            check("D5 a resolved node cannot be replayed",
                replay.allowed === false, String(replay.reason));

            // Finish the other semi so a final exists.
            const otherSeats = (await db.query(
                `SELECT user_id FROM match_players
                 WHERE match_id = $1 ORDER BY seat_number`,
                [otherSemi.id])).rows.map((r) => r.user_id);

            await LiveMatchService.readyAndCheckMatch(
                otherSemi.id, otherSeats[0]);
            await LiveMatchService.readyAndCheckMatch(
                otherSemi.id, otherSeats[1]);

            await MatchSettlementService.settleMatch(
                otherSemi.id, otherSeats[0]);

            await TournamentService.recordMatchResult(otherSemi.id);

            const final = (await db.query(
                `SELECT id FROM matches
                 WHERE tournament_id = $1
                 AND tournament_match_id = 'r2m0'`,
                [cup.id])).rows[0];

            const finalist = await TournamentService
                .canPlayMatch(final.id, seats[0]);

            check("D6 the winner may ready their next match",
                finalist.allowed === true,
                String(finalist.reason));

            const loserOnFinal = await TournamentService
                .canPlayMatch(final.id, loser);

            check("D6a but the knocked-out player may not",
                loserOnFinal.allowed === false,
                String(loserOnFinal.reason));

            // And the final is playable too - the whole point.
            const finalSeats = (await db.query(
                `SELECT user_id FROM match_players
                 WHERE match_id = $1 ORDER BY seat_number`,
                [final.id])).rows.map((r) => r.user_id);

            await LiveMatchService.readyAndCheckMatch(
                final.id, finalSeats[0]);

            const finalReady = await LiveMatchService
                .readyAndCheckMatch(final.id, finalSeats[1]);

            check("D7 the FINAL is playable end to end",
                finalReady.allPlayersReady === true);

            await MatchSettlementService.settleMatch(
                final.id, finalSeats[0]);

            const advanced = await TournamentService
                .recordMatchResult(final.id);

            check("D8 the bracket completes",
                advanced.tournamentComplete === true);

            const finalized =
                await TournamentService.finalize(cup.id);

            check("D9 and the tournament pays out",
                finalized.success === true &&
                finalized.poolUnits === 8_000_000,
                String(finalized.poolUnits));

            // Re-baselined 2026-12-13 (winner takes all + 10%
            // fee, decided 2026-12-06): the prizes total the
            // 7,200,000 net pool, and the 800,000 fee sits in
            // platform_fees - prizes + fee = the 8,000,000 pool.
            check("D10 conservation still holds after all of it",
                Number((await db.query(
                    `SELECT COALESCE(SUM(amount),0)::bigint AS n
                     FROM wallet_transactions
                     WHERE type='TOURNAMENT_PRIZE'
                     AND reference_id = $1`,
                    [cup.id])).rows[0].n) === 7_200_000 &&
                Number((await db.query(
                    `SELECT COALESCE(SUM(fee_units),0)::bigint AS n
                     FROM platform_fees
                     WHERE source_kind = 'TOURNAMENT'
                     AND source_id = $1`,
                    [cup.id])).rows[0].n) === 800_000);

            check("D11 no bracket match ever charged a fee",
                Number((await db.query(
                    `SELECT COUNT(*)::int AS n FROM matches
                     WHERE tournament_id = $1 AND entry_fee <> 0`,
                    [cup.id])).rows[0].n) === 0);

            check("D12 no bracket match ever held an escrow",
                Number((await db.query(
                    `SELECT COUNT(*)::int AS n FROM escrows
                     WHERE match_id IN (
                         SELECT id FROM matches
                         WHERE tournament_id = $1)`,
                    [cup.id])).rows[0].n) === 0);

        } finally {

            if (db) {
                await db.end().catch(() => {});
            }

            if (appPool) {
                await appPool.end().catch(() => {});
            }

            await cleanupScratchDatabase(scratch);

        }

    }
}

console.log(
    `\n  ${passed} passed, ${failed} failed, ${skipped} skipped\n`);

if (failed > 0) {
    process.exitCode = 1;
} else if (passed === 0 || skipped > 0) {
    // CP534T: a skipped assertion did not run. Exit 2 makes the
    // runner report PARTIAL; exiting 0 here reported it as PASS.
    process.exitCode = 2;
}
