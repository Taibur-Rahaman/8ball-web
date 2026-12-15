// ============================================================
// CLUBS PERSISTENCE (P0-2, 2026-12-15)
// ============================================================
//
// The functional audit found Clubs PARTIAL: ClubService held
// clubs, membership and wins in in-memory Maps, so every
// restart/deploy wiped them. Migration 071 gives clubs /
// club_members / club_challenges tables and ClubService
// reads/writes Postgres when wired with a pool (server.js).
//
//   A. create / join / leave / get / mine / leaderboard and
//      the club-challenge throw / list / accept / result
//      loop against real Postgres, same shapes and error
//      codes as the in-memory service.
//   B. restart simulation: a brand-new ClubService on the
//      same database sees the same clubs, members, wins and
//      open challenges; club chat membership gate works.
//   C. migration 071 idempotency: re-running the file is a
//      no-op and loses no rows.
//   D. pre-071 behaviour: with the tables dropped, calls
//      throw (routes answer 503) instead of silently keeping
//      clubs in memory; re-applying 071 restores service.
//   S. source: server.js wires db: pgPool; 071 is IF NOT
//      EXISTS throughout with no INSERTs.
//
// The DB section skips cleanly without a disposable
// database; the run then reports the skip, not a pass.
//
// Run: node server/tests/ClubPersistenceTest.js
//      npm test -- --filter=ClubPersistence

process.env.ACCESS_TOKEN_SECRET ||= "test-dummy-secret-123";
process.env.REFRESH_TOKEN_SECRET ||= "test-dummy-refresh-123";

import "dotenv/config";

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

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

const REPO_ROOT = path.resolve(
    path.dirname(fileURLToPath(import.meta.url)), "../..");
const read = (rel) =>
    fs.readFileSync(path.join(REPO_ROOT, rel), "utf8");

let passed = 0;
let failed = 0;

function check(name, cond, detail = "") {
    if (cond) {
        passed += 1;
        console.log(`  PASS  ${name}`);
    } else {
        failed += 1;
        console.log(
            `  FAIL  ${name}${detail ? "  " + detail : ""}`);
    }
}

function section(t) {
    console.log(`\n  -- ${t} --`);
}

console.log("\nCLUBS PERSISTENCE (P0-2)\n");

let dbError = null;
let pool = null;
let appPool = null;
// Wave 12 merge fix (ScratchIdentityGateTest G4): flag proves
// redirect before finally imports config/database.js.
let redirected = false;

{
    const permission = await checkCreateDatabasePermission();

    if (!permission.ok) {
        console.log(`\n  DB section SKIPPED - ${permission.reason}\n`);
        console.log(
            "  NOTE: the DB section did not run - no disposable " +
            "database was available. The Postgres claims (clubs " +
            "survive a restart) are NOT verified by this run.\n");
        process.exit(2);
    }
}

const scratch = scratchDatabaseName();
assertNotProduction(scratch);
console.log(`  scratch database : ${scratch}`);
console.log("  production       : REFUSED");

await createScratchDatabase(scratch);

try {

    await migrateScratchDatabase(scratch);
    redirectProcessToScratch(scratch);
    redirected = true;

    const { default: ClubService } =
        await import("../services/ClubService.js");

    pool = await scratchPool(scratch);

    let seq = 0;
    const makeUser = async () => {
        seq += 1;
        const { rows } = await pool.query(
            `INSERT INTO users (username, email, password_hash,
                                matches_played, created_at)
             VALUES ($1, $2, 'x', 99, now() - interval '30 days')
             RETURNING id`,
            [`clubpersist${seq}`,
                `clubpersist${seq}@example.invalid`]);
        return rows[0].id;
    };

    const getAccount = async (userId) => {
        const { rows } = await pool.query(
            `SELECT username, created_at, matches_played
               FROM users WHERE id = $1`,
            [userId]);
        return rows[0] || null;
    };

    const owner = await makeUser();
    const member = await makeUser();
    const rival = await makeUser();
    const stranger = await makeUser();

    const clubs = new ClubService({ getAccount, db: pool });

    // ========================================================
    section("A. create/join/leave/list/leaderboard/challenge");

    const made = await clubs.createClub(
        { ownerId: owner, name: "  Breakers  " });
    check("A1 a club is created, name trimmed, owner member",
        made.ok && made.club.name === "Breakers" &&
        made.club.ownerId === owner &&
        made.club.memberCount === 1 &&
        made.club.members[0].userId === owner &&
        made.club.members[0].role === "owner" &&
        made.club.wins === 0 && made.club.matches === 0 &&
        made.club.createdAt instanceof Date);
    const clubId = made.club.id;

    check("A2 one club per player",
        (await clubs.createClub({ ownerId: owner, name: "Second" }))
            .error === "ALREADY_IN_CLUB");
    check("A3 a bad name is refused",
        (await clubs.createClub({ ownerId: stranger, name: "x" }))
            .error === "INVALID_NAME");
    check("A4 a non-uuid owner is refused, not a pg error",
        (await clubs.createClub({ ownerId: "u1", name: "Valid" }))
            .error === "INVALID_PLAYER");

    const joined = await clubs.joinClub(clubId, member);
    check("A5 a second player joins",
        joined.ok && joined.club.memberCount === 2 &&
        joined.club.members[1].userId === member &&
        joined.club.members[1].role === "member");
    check("A6 joining twice is ALREADY_IN_CLUB",
        (await clubs.joinClub(clubId, member)).error ===
            "ALREADY_IN_CLUB");
    check("A7 joining a missing club is CLUB_NOT_FOUND",
        (await clubs.joinClub(stranger, stranger)).error ===
            "CLUB_NOT_FOUND");
    check("A8 a non-uuid club id is CLUB_NOT_FOUND",
        (await clubs.getClub("not-a-uuid")).error ===
            "CLUB_NOT_FOUND");

    const mine = await clubs.clubOf(member);
    check("A9 mine reads the member's club",
        mine && mine.id === clubId && mine.memberCount === 2);
    check("A10 a player in no club gets null",
        (await clubs.clubOf(stranger)) === null);

    check("A11 the owner cannot abandon their club",
        (await clubs.leaveClub(clubId, owner)).error ===
            "OWNER_CANNOT_LEAVE");
    check("A12 a non-member cannot leave",
        (await clubs.leaveClub(clubId, stranger)).error ===
            "NOT_A_MEMBER");
    const left = await clubs.leaveClub(clubId, member);
    check("A13 a member leaves",
        left.ok && left.club.memberCount === 1 &&
        (await clubs.clubOf(member)) === null);
    await clubs.joinClub(clubId, member);

    const other = await clubs.createClub(
        { ownerId: rival, name: "Sharks" });
    const otherId = other.club.id;

    const thrown = await clubs.throwChallenge({
        fromClubId: clubId, toClubId: otherId,
        byUserId: owner, format: "duel"
    });
    check("A14 a club challenge is thrown open",
        thrown.ok && thrown.challenge.status === "open" &&
        thrown.challenge.byUserId === owner &&
        thrown.challenge.winnerClubId === null);
    check("A15 a second open challenge for the pair is refused",
        (await clubs.throwChallenge({
            fromClubId: otherId, toClubId: clubId,
            byUserId: rival, format: "bracket"
        })).error === "CHALLENGE_ALREADY_OPEN");

    const listed = await clubs.listOpenChallenges(rival);
    check("A16 the open list shows it to the challenged club, " +
        "picked shape, no user id",
        listed.ok && listed.challenges.length === 1 &&
        listed.challenges[0].fromClubName === "Breakers" &&
        listed.challenges[0].toClubName === "Sharks" &&
        !("byUserId" in listed.challenges[0]));
    check("A17 a player in no club lists nothing",
        (await clubs.listOpenChallenges(stranger))
            .challenges.length === 0);

    check("A18 only the challenged club accepts",
        (await clubs.acceptChallenge(thrown.challenge.id, owner))
            .error === "NOT_A_MEMBER");
    const accepted = await clubs.acceptChallenge(
        thrown.challenge.id, rival);
    check("A19 the challenged club accepts",
        accepted.ok && accepted.challenge.status === "accepted");

    const result = await clubs.recordChallengeResult(
        thrown.challenge.id, clubId);
    check("A20 the result records played + winner",
        result.ok && result.challenge.status === "played" &&
        result.challenge.winnerClubId === clubId);
    const after = await clubs.getClub(clubId);
    const afterOther = await clubs.getClub(otherId);
    check("A21 wins/matches moved on both clubs",
        after.club.wins === 1 && after.club.matches === 1 &&
        afterOther.club.wins === 0 &&
        afterOther.club.matches === 1);
    check("A22 recording twice is refused",
        (await clubs.recordChallengeResult(
            thrown.challenge.id, clubId)).error ===
            "CHALLENGE_NOT_ACCEPTED");

    const board = await clubs.leaderboard();
    check("A23 leaderboard: winner first, exact shape",
        board.length === 2 && board[0].clubId === clubId &&
        board[0].name === "Breakers" && board[0].wins === 1 &&
        board[0].matches === 1 && board[0].members === 2 &&
        board[1].clubId === otherId &&
        Object.keys(board[0]).sort().join(",") ===
            "clubId,matches,members,name,wins");

    // A second, still-open challenge to carry over the restart.
    const open = await clubs.throwChallenge({
        fromClubId: otherId, toClubId: clubId,
        byUserId: rival, format: "bracket"
    });
    check("A24 a new open challenge after the played one",
        open.ok && open.challenge.status === "open");

    // ========================================================
    section("B. restart simulation (new service, same DB)");

    const restarted = new ClubService({ getAccount, db: pool });

    const mineAfter = await restarted.clubOf(member);
    check("B1 membership survives the restart",
        mineAfter && mineAfter.id === clubId &&
        mineAfter.memberCount === 2 &&
        mineAfter.wins === 1 && mineAfter.matches === 1);
    const boardAfter = await restarted.leaderboard();
    check("B2 leaderboard survives the restart",
        boardAfter.length === 2 &&
        boardAfter[0].clubId === clubId &&
        boardAfter[0].wins === 1);
    const openAfter = await restarted.listOpenChallenges(owner);
    check("B3 the open challenge survives the restart",
        openAfter.challenges.length === 1 &&
        openAfter.challenges[0].id === open.challenge.id &&
        openAfter.challenges[0].format === "bracket");
    check("B4 one-club-per-player still enforced after restart",
        (await restarted.createClub(
            { ownerId: member, name: "Breakaway" })).error ===
            "ALREADY_IN_CLUB");

    const posted = await restarted.postChat(
        clubId, member, "still here after restart");
    check("B5 club chat gate reads membership from Postgres",
        posted.ok && !("authorUserId" in posted));
    check("B6 a stranger still cannot read club chat",
        (await restarted.listChat(clubId, stranger)).error ===
            "NOT_A_MEMBER");
    const history = await restarted.listChat(clubId, owner);
    check("B7 chat history serves the member (per-process)",
        history.ok && history.messages.some(
            (m) => m.body === "still here after restart"));

    // ========================================================
    section("C. migration 071 idempotency");

    const migration = read(
        "database/migrations/071_clubs_persistence.sql");
    await pool.query(migration);
    await pool.query(migration);
    const stillThere = await restarted.getClub(clubId);
    check("C1 re-running 071 twice is a no-op, rows intact",
        stillThere.ok && stillThere.club.memberCount === 2 &&
        stillThere.club.wins === 1);

    // ========================================================
    section("D. pre-071 behaviour fails closed");

    await pool.query(
        `DROP TABLE club_challenges, club_members, clubs CASCADE`);

    let createThrew = null;
    try {
        await restarted.createClub(
            { ownerId: stranger, name: "Ghost Club" });
    } catch (error) {
        createThrew = error;
    }
    check("D1 pre-071 create throws (route 503), no fake success",
        Boolean(createThrew) && createThrew.code === "42P01");

    let boardThrew = null;
    try {
        await restarted.leaderboard();
    } catch (error) {
        boardThrew = error;
    }
    check("D2 pre-071 leaderboard throws, not an empty lie",
        Boolean(boardThrew) && boardThrew.code === "42P01");

    await pool.query(migration);
    check("D3 applying 071 restores service (empty, honest)",
        (await restarted.leaderboard()).length === 0 &&
        (await restarted.createClub(
            { ownerId: stranger, name: "Phoenix" })).ok);

    // ========================================================
    section("S. source pins");

    const server = read("server/server.js");
    check("S1 server.js wires the pool into ClubService",
        /const clubService = new ClubService\(\{[\s\S]*?db: pgPool,/
            .test(server));
    check("S2 071 creates are IF NOT EXISTS, no INSERTs",
        (migration.match(/CREATE TABLE IF NOT EXISTS/g) || [])
            .length === 3 &&
        !/^\s*INSERT\s/im.test(migration));
    check("S3 one-club-per-player is a database constraint",
        migration.includes(
            "CONSTRAINT club_members_one_club_per_player") &&
        migration.includes("UNIQUE (user_id)"));

} catch (error) {
    dbError = error;
} finally {
    try { if (pool) await pool.end(); } catch { /* closed */ }
    if (redirected) {
        appPool = (await import("../config/database.js")).default;
    }
    try { if (appPool) await appPool.end(); } catch { /* closed */ }
    await cleanupScratchDatabase(scratch);
}

if (dbError) {
    failed += 1;
    console.log(`\n  FATAL  ${dbError.message}`);
    console.log(dbError.stack);
}

console.log(`\nCLUBS PERSISTENCE: ${passed} passed, ${failed} failed\n`);
process.exit(failed ? 1 : 0);
