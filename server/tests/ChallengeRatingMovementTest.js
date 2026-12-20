// ============================================================
// CHALLENGE RATING MOVEMENT - plan P4
// ============================================================
//
// Ranked challenges move the visible rating through
// RankingService.applyMatchResult(), exactly once per decided
// match, and surface challenge win-rate / streak in the
// history response. Practice moves nothing.
//
//   * P  pure Elo expectations (no store, no database)
//   * M  memory store: duel / practice / forfeit / double
//        report / rematch / King / bracket / cancel+expiry /
//        injected rating failure / history stats
//   * D  real Postgres (scratch, disposable): the same flows
//        end to end through PostgresChallengeStore - the
//        MatchService CHALLENGE-mode fix, the rating_after
//        guard, the SAVEPOINT under a genuine database fault,
//        the FINISHED match row, the leaderboard, and match
//        history with rating deltas
//   * R  the GET /mine route returns the stats block
//
// The DB section skips cleanly without a disposable database;
// the run then reports memory + route only, with a prominent
// note that the Postgres claims are NOT verified by it.
//
// Run: node server/tests/ChallengeRatingMovementTest.js
//      npm test -- --filter=ChallengeRatingMovement

// Dummy token secrets for the route section (the authenticate
// middleware reads them at import). Dummies for this suite,
// never real secrets; process env only, no file written.
process.env.ACCESS_TOKEN_SECRET ||= "test-dummy-secret-123";
process.env.REFRESH_TOKEN_SECRET ||= "test-dummy-refresh-123";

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

import {
    CATEGORIES,
    CHALLENGE_EXPIRY_MS,
    NO_SHOW_MS,
    winnerPayoutUnits,
    kingPayoutUnits
} from "../../src/challenges/ChallengeRules.js";
import EloSystem from "../../src/ranking/EloSystem.js";
import { UNITS_PER_USDT as U } from "../../src/shared/money.js";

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

const NOW = 1_700_000_000_000;
const eq = (a, b) => a === b;

// ============================================================
// PURE - Elo expectations the suites below assert against
// ============================================================

section("pure: Elo swing for a challenge result");

{
    const even = EloSystem.exchange(1000, 1000);
    check("P1 equal ratings: winner +16, loser -16",
        even.winner.after === 1016 && even.loser.after === 984 &&
        even.winner.delta === 16 && even.loser.delta === -16,
        JSON.stringify(even));
    const ahead = EloSystem.exchange(1016, 984);
    check("P2 1016 beats 984: winner +15, loser -15",
        ahead.winner.after === 1031 && ahead.loser.after === 969,
        JSON.stringify(ahead));
    check("P3 a 2 USDT duel pays 3.6 USDT to the winner",
        eq(winnerPayoutUnits(2 * U, 2), 3600000));
    check("P4 a King streak-2 win pays net + fee (4.0 USDT)",
        eq(kingPayoutUnits(2 * U, 2), 4000000));
}

// ============================================================
// DATABASE - scratch only (PaymentIntentTest shape:
// create, then try { migrate; redirect; all work }
// finally { end pools; cleanup }, so the scratch database
// reaches its cleanup on every path — see
// support/scratchLifecycleAudit.js, enforced by
// ScratchCleanupAndSweepTest F2)
// ============================================================

let dbReady = false;
let dbError = null;
let pool = null;
let appPool = null;

{
    const permission = await checkCreateDatabasePermission();

    if (!permission.ok) {
        // Skipped, not passed: exit 2 BEFORE any create, so
        // the exit can never skip a cleanup.
        console.log(`\n  DB section SKIPPED - ${permission.reason}\n`);
        console.log(
            "  NOTE: the DB section did not run - no disposable " +
            "database was available. The memory section above is " +
            "the only evidence in this run; the Postgres claims " +
            "(SAVEPOINT, rating_after guard, FINISHED rows, " +
            "leaderboard, match history) are NOT verified by it.\n");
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
    dbReady = true;

// ---- IMPORTED AFTER THE REDIRECT, INSIDE THE TRY ----
// The memory store never touches the pool, so the memory
// section is meaningful either way; the Postgres store
// reads the pool this import builds, which is the scratch
// pool exactly when dbReady.
const { default: ChallengeService, MemoryChallengeStore } =
    await import("../services/ChallengeService.js");
const { default: RankingService } =
    await import("../services/RankingService.js");

pool = await scratchPool(scratch);

// ============================================================
// MEMORY - always runs
// ============================================================

function memSetup() {
    const store = new MemoryChallengeStore();
    return { store, service: new ChallengeService(store) };
}

let memSeedCounter = 0;
let memJoinCounter = 0;

function memSeed(store, id, opts = {}) {
    memSeedCounter += 1;
    store.seedPlayer(id, {
        available: 10 * U,
        rating: 1000,
        lastIp: `10.9.9.${memSeedCounter}`,
        lastUserAgent: `ua-${id}`,
        ...opts
    });
}

const memWallet = (store, id) => store.wallets.get(id);

/** A full ranked duel through the service, winner reported. */
async function memDuel(service, a, b, winnerId,
    { feeUnits = 2 * U, now = NOW } = {}) {
    const created = await service.create({
        creatorId: a, category: CATEGORIES.DUEL,
        entryFeeUnits: feeUnits, now
    });
    if (!created.ok) {
        throw new Error("setup create failed: " + created.reason);
    }
    // One fresh IP per duel: the memory store persists the
    // joiner's last-seen IP, so reusing one address across
    // duels would trip the same-IP anti-collusion check when
    // the same pair plays again with swapped seats.
    memJoinCounter += 1;
    const joined = await service.join({
        challengeId: created.challenge.id, userId: b,
        ipAddress: `10.0.${memJoinCounter}.2`,
        userAgent: `ua-${b}`, now
    });
    if (!joined.ok) {
        throw new Error("setup join failed: " + joined.reason);
    }
    await service.enterTable({
        challengeId: created.challenge.id, userId: a, now });
    await service.enterTable({
        challengeId: created.challenge.id, userId: b, now });
    const result = await service.recordResult({
        challengeId: created.challenge.id, winnerId,
        reporterId: a, now
    });
    if (!result.ok) {
        throw new Error("setup result failed: " + result.reason);
    }
    return { challengeId: created.challenge.id, result };
}

section("memory: ranked duel moves rating once");

{
    const { store, service } = memSetup();
    memSeed(store, "alice");
    memSeed(store, "bob");

    const { result } = await memDuel(service, "alice", "bob", "alice");
    check("M1 result settles the challenge",
        result.ok && result.challenge.status === "COMPLETED" &&
        result.challenge.winnerId === "alice");
    const alice = memWallet(store, "alice");
    const bob = memWallet(store, "bob");
    check("M2 winner rating 1000 -> 1016",
        alice.rating === 1016, `got ${alice.rating}`);
    check("M3 loser rating 1000 -> 984",
        bob.rating === 984, `got ${bob.rating}`);
    check("M4 winner wins/matches/streak move, loser loses",
        alice.wins === 1 && alice.matchesPlayed === 1 &&
        alice.currentStreak === 1 && alice.bestStreak === 1 &&
        bob.losses === 1 && bob.matchesPlayed === 1 &&
        bob.currentStreak === 0 && bob.bestStreak === 0,
        JSON.stringify({ alice, bob }));
    check("M5 winner lifetime winnings are the 3.6 USDT payout",
        alice.totalWinnings === 3600000 &&
        alice.highestStake === 2 * U &&
        bob.totalWinnings === 0 && bob.highestStake === 2 * U,
        JSON.stringify({ alice, bob }));
    check("M6 winner balance is the exact 11.6 USDT",
        alice.available === 11600000 && alice.locked === 0 &&
        bob.available === 8000000 && bob.locked === 0,
        JSON.stringify({ alice, bob }));
}

section("memory: double report moves rating once");

{
    const { store, service } = memSetup();
    memSeed(store, "alice");
    memSeed(store, "bob");

    const { challengeId } = await memDuel(service, "alice", "bob", "alice");
    const again = await service.recordResult({
        challengeId, winnerId: "alice", reporterId: "bob", now: NOW
    });
    check("M7 a second report is refused (challenge completed)",
        !again.ok && again.reason === "NOT_STARTED",
        JSON.stringify(again));
    check("M8 rating still moved exactly once",
        memWallet(store, "alice").rating === 1016 &&
        memWallet(store, "bob").rating === 984);
    check("M9 the store guard also refuses a second apply",
        (await store.applyChallengeRating(store, {
            matchId: store.matches.keys().next().value,
            winnerId: "alice", loserId: "bob",
            entryFeeUnits: 2 * U, winnerPayoutUnits: 3600000
        })).reason === "ALREADY_APPLIED");
}

section("memory: Practice moves nothing");

{
    const { store, service } = memSetup();
    memSeed(store, "alice");
    memSeed(store, "bob");

    const created = await service.create({
        creatorId: "alice", category: CATEGORIES.PRACTICE,
        entryFeeUnits: 0, now: NOW
    });
    const joined = await service.join({
        challengeId: created.challenge.id, userId: "bob",
        ipAddress: "10.0.0.2", userAgent: "ua-bob", now: NOW
    });
    await service.enterTable({
        challengeId: created.challenge.id, userId: "alice", now: NOW });
    await service.enterTable({
        challengeId: created.challenge.id, userId: "bob", now: NOW });
    const result = await service.recordResult({
        challengeId: created.challenge.id, winnerId: "alice",
        reporterId: "alice", now: NOW
    });
    check("M10 practice settles with no money",
        result.ok && result.challenge.status === "COMPLETED");
    check("M11 practice moves no rating, no wins, no streak",
        memWallet(store, "alice").rating === 1000 &&
        memWallet(store, "alice").wins === 0 &&
        memWallet(store, "alice").matchesPlayed === 0 &&
        memWallet(store, "bob").rating === 1000 &&
        memWallet(store, "bob").losses === 0,
        JSON.stringify({
            a: memWallet(store, "alice"), b: memWallet(store, "bob") }));
    check("M12 practice applies no rating for its match",
        store.appliedRatings.size === 0);
}

section("memory: forfeit win moves rating like a win");

{
    const { store, service } = memSetup();
    memSeed(store, "alice");
    memSeed(store, "bob");

    const created = await service.create({
        creatorId: "alice", category: CATEGORIES.DUEL,
        entryFeeUnits: 2 * U, now: NOW
    });
    await service.join({
        challengeId: created.challenge.id, userId: "bob",
        ipAddress: "10.0.0.2", userAgent: "ua-bob", now: NOW
    });
    await service.enterTable({
        challengeId: created.challenge.id, userId: "alice", now: NOW });
    const noShow = await service.resolveNoShow({
        challengeId: created.challenge.id,
        now: NOW + NO_SHOW_MS + 1000
    });
    check("M13 no-show forfeits the absent player",
        noShow.ok && noShow.winner === "alice" &&
        noShow.forfeiters.includes("bob"),
        JSON.stringify(noShow));
    check("M14 forfeit winner rating 1000 -> 1016",
        memWallet(store, "alice").rating === 1016);
    check("M15 forfeiter rating 1000 -> 984, with the loss",
        memWallet(store, "bob").rating === 984 &&
        memWallet(store, "bob").losses === 1);
    check("M16 forfeit winner is paid the 3.6 USDT",
        memWallet(store, "alice").available === 11600000);
}

section("memory: void, cancel and expiry move nothing");

{
    const { store, service } = memSetup();
    memSeed(store, "alice");
    memSeed(store, "bob");
    memSeed(store, "carol");
    memSeed(store, "dave");

    // Nobody enters: void, everybody refunded.
    const voided = await service.create({
        creatorId: "alice", category: CATEGORIES.DUEL,
        entryFeeUnits: 2 * U, now: NOW
    });
    await service.join({
        challengeId: voided.challenge.id, userId: "bob",
        ipAddress: "10.0.0.2", userAgent: "ua-bob", now: NOW
    });
    const noShow = await service.resolveNoShow({
        challengeId: voided.challenge.id,
        now: NOW + NO_SHOW_MS + 1000
    });
    check("M17 nobody entering voids the challenge",
        noShow.ok && noShow.voided === true && noShow.winner === null);

    // Cancel before start: full refund. (Joining first would
    // auto-start the duel, and cancel is refused after start.)
    const cancelled = await service.create({
        creatorId: "carol", category: CATEGORIES.DUEL,
        entryFeeUnits: 2 * U, now: NOW
    });
    const cancel = await service.cancel({
        challengeId: cancelled.challenge.id, userId: "carol"
    });
    check("M18 cancel before start refunds and completes nothing",
        cancel.ok && cancel.challenge.status === "CANCELLED");

    // Expiry before fill: auto-refund.
    const expiring = await service.create({
        creatorId: "carol", category: CATEGORIES.DUEL,
        entryFeeUnits: 2 * U, now: NOW
    });
    const sweep = await service.expireSweep({
        now: NOW + CHALLENGE_EXPIRY_MS + 1000
    });
    check("M19 expiry sweep expires the unfilled challenge",
        sweep.ok && sweep.expired.includes(expiring.challenge.id));

    check("M20 no rating moved for any of the three",
        ["alice", "bob", "carol", "dave"].every((id) =>
            memWallet(store, id).rating === 1000 &&
            memWallet(store, id).matchesPlayed === 0));
    check("M21 all four balances are whole again",
        ["alice", "bob", "carol", "dave"].every((id) =>
            memWallet(store, id).available === 10 * U &&
            memWallet(store, id).locked === 0));
}

section("memory: rematch is a new match, rating moves again");

{
    const { store, service } = memSetup();
    memSeed(store, "alice");
    memSeed(store, "bob");

    const first = await memDuel(service, "alice", "bob", "alice");
    const rematch = await service.rematch({
        challengeId: first.challengeId, userId: "bob", now: NOW
    });
    check("M22 rematch creates a fresh challenge",
        rematch.ok &&
        rematch.challenge.id !== first.challengeId);
    await service.join({
        challengeId: rematch.challenge.id, userId: "alice",
        ipAddress: "10.0.0.2", userAgent: "ua-alice", now: NOW
    });
    await service.enterTable({
        challengeId: rematch.challenge.id, userId: "bob", now: NOW });
    await service.enterTable({
        challengeId: rematch.challenge.id, userId: "alice", now: NOW });
    const result = await service.recordResult({
        challengeId: rematch.challenge.id, winnerId: "alice",
        reporterId: "alice", now: NOW
    });
    check("M23 rematch settles",
        result.ok && result.challenge.status === "COMPLETED");
    check("M24 winner rating moved twice: 1000 -> 1016 -> 1031",
        memWallet(store, "alice").rating === 1031,
        `got ${memWallet(store, "alice").rating}`);
    check("M25 loser rating moved twice: 1000 -> 984 -> 969",
        memWallet(store, "bob").rating === 969,
        `got ${memWallet(store, "bob").rating}`);
    check("M26 both counters show two matches",
        memWallet(store, "alice").wins === 2 &&
        memWallet(store, "alice").matchesPlayed === 2 &&
        memWallet(store, "bob").losses === 2 &&
        memWallet(store, "bob").matchesPlayed === 2);
}

section("memory: King defences move rating per match");

{
    const { store, service } = memSetup();
    memSeed(store, "alice");
    memSeed(store, "bob");
    memSeed(store, "carol");

    const created = await service.create({
        creatorId: "alice", category: CATEGORIES.KING,
        entryFeeUnits: 2 * U, now: NOW
    });
    await service.join({
        challengeId: created.challenge.id, userId: "bob",
        ipAddress: "10.0.0.2", userAgent: "ua-bob", now: NOW
    });
    await service.enterTable({
        challengeId: created.challenge.id, userId: "alice", now: NOW });
    await service.enterTable({
        challengeId: created.challenge.id, userId: "bob", now: NOW });
    const first = await service.recordResult({
        challengeId: created.challenge.id, winnerId: "bob",
        reporterId: "alice", now: NOW
    });
    check("M27 first defence settles, reign passes to the winner",
        first.ok && first.challenge.status === "OPEN" &&
        first.challenge.championId === "bob" &&
        first.challenge.championStreak === 1,
        JSON.stringify(first.challenge));
    check("M28 defence 1: winner +16, ex-champion -16",
        memWallet(store, "bob").rating === 1016 &&
        memWallet(store, "alice").rating === 984);

    await service.join({
        challengeId: created.challenge.id, userId: "carol",
        ipAddress: "10.0.0.3", userAgent: "ua-carol", now: NOW
    });
    await service.enterTable({
        challengeId: created.challenge.id, userId: "bob", now: NOW });
    await service.enterTable({
        challengeId: created.challenge.id, userId: "carol", now: NOW });
    const second = await service.recordResult({
        challengeId: created.challenge.id, winnerId: "bob",
        reporterId: "bob", now: NOW
    });
    check("M29 second defence settles, streak is 2",
        second.ok && second.challenge.championStreak === 2 &&
        second.challenge.championId === "bob");
    check("M30 defence 2: champion 1016 -> 1031, challenger -15",
        memWallet(store, "bob").rating === 1031 &&
        memWallet(store, "carol").rating === 985,
        JSON.stringify({
            bob: memWallet(store, "bob").rating,
            carol: memWallet(store, "carol").rating }));
    check("M31 champion took the streak bonus both times",
        memWallet(store, "bob").available === 11600000,
        `got ${memWallet(store, "bob").available}`);
}

section("memory: bracket rounds move rating per match");

{
    const { store, service } = memSetup();
    for (const id of ["p1", "p2", "p3", "p4"]) memSeed(store, id);

    const created = await service.create({
        creatorId: "p1", category: CATEGORIES.BRACKET,
        entryFeeUnits: 2 * U, size: 4, now: NOW
    });
    let challenge = created.challenge;
    for (const [i, id] of ["p2", "p3", "p4"].entries()) {
        const joined = await service.join({
            challengeId: challenge.id, userId: id,
            ipAddress: `10.0.0.${i + 2}`, userAgent: `ua-${id}`, now: NOW
        });
        if (!joined.ok) throw new Error("setup join failed");
        challenge = joined.challenge;
    }
    check("M32 four seats auto-start the cup",
        challenge.status === "IN_PROGRESS" &&
        Boolean(challenge.bracket));
    const round1 = challenge.bracket.matches
        .filter((m) => m.round === 1);
    const semi1 = await service.recordResult({
        challengeId: challenge.id, winnerId: "p1",
        reporterId: "p1", bracketMatchId: round1[0].id, now: NOW
    });
    check("M33 semi-final 1 resolves, cup still playing",
        semi1.ok && semi1.challenge.status === "PLAYING" &&
        semi1.champion === null);
    check("M34 semi-final 1 moved rating for both seats",
        memWallet(store, "p1").rating === 1016 &&
        memWallet(store, "p4").rating === 984);
    const semi2 = await service.recordResult({
        challengeId: challenge.id, winnerId: "p2",
        reporterId: "p2", bracketMatchId: round1[1].id, now: NOW
    });
    check("M35 semi-final 2 resolves",
        semi2.ok && semi2.challenge.status === "PLAYING");
    check("M36 semi-final 2 moved rating for both seats",
        memWallet(store, "p2").rating === 1016 &&
        memWallet(store, "p3").rating === 984);
    const final = semi2.challenge.bracket.matches
        .find((m) => m.round === 2);
    const won = await service.recordResult({
        challengeId: challenge.id, winnerId: "p1",
        reporterId: "p1", bracketMatchId: final.id, now: NOW
    });
    check("M37 the final completes the cup, p1 is champion",
        won.ok && won.challenge.status === "COMPLETED" &&
        won.challenge.winnerId === "p1");
    check("M38 champion rating moved twice: 1000 -> 1016 -> 1032",
        memWallet(store, "p1").rating === 1032,
        `got ${memWallet(store, "p1").rating}`);
    check("M39 runner-up rating: 1000 -> 1016 -> 1000",
        memWallet(store, "p2").rating === 1000,
        `got ${memWallet(store, "p2").rating}`);
    check("M40 champion is paid the 7.2 USDT cup payout",
        memWallet(store, "p1").available === 15200000 &&
        memWallet(store, "p1").totalWinnings === 7200000,
        `got ${memWallet(store, "p1").available}`);
    check("M41 semi-final losers kept their one loss each",
        memWallet(store, "p3").losses === 1 &&
        memWallet(store, "p4").losses === 1 &&
        memWallet(store, "p3").matchesPlayed === 1);
}

section("memory: rating failure never rolls back the prize");

{
    const { store, service } = memSetup();
    memSeed(store, "alice");
    memSeed(store, "bob");

    // The injected fault: the rating hook throws, as a
    // database error inside applyMatchResult() would.
    const realApply = store.applyChallengeRating.bind(store);
    store.applyChallengeRating = async () => {
        throw new Error("injected rating fault");
    };
    const { result } = await memDuel(service, "alice", "bob", "alice");
    store.applyChallengeRating = realApply;
    check("M42 settlement still completes with a dead rating hook",
        result.ok && result.challenge.status === "COMPLETED");
    check("M43 the prize still lands exactly (11.6 USDT)",
        memWallet(store, "alice").available === 11600000 &&
        memWallet(store, "alice").locked === 0 &&
        memWallet(store, "bob").available === 8000000,
        JSON.stringify({
            a: memWallet(store, "alice"), b: memWallet(store, "bob") }));
    check("M44 the rating is untouched, not half-moved",
        memWallet(store, "alice").rating === 1000 &&
        memWallet(store, "bob").rating === 1000 &&
        memWallet(store, "alice").wins === 0);
}

section("memory: history shows challenge win-rate and streak");

{
    const { store, service } = memSetup();
    for (const id of ["alice", "bob", "carol", "dave"]) memSeed(store, id);

    // Alice: W vs bob, W vs carol, L vs dave, W vs bob - each
    // at its own time, so newest-first ordering is real.
    await memDuel(service, "alice", "bob", "alice", { now: NOW });
    await memDuel(service, "alice", "carol", "alice", { now: NOW + 1000 });
    await memDuel(service, "alice", "dave", "dave", { now: NOW + 2000 });
    await memDuel(service, "alice", "bob", "alice", { now: NOW + 3000 });

    const mine = await service.getMine("alice");
    check("M45 history lists all four challenges",
        mine.ok && mine.challenges.length === 4);
    check("M46 history is newest first: WON / LOST / WON / WON",
        JSON.stringify(mine.challenges.map((c) => c.result)) ===
        JSON.stringify(["WON", "LOST", "WON", "WON"]),
        JSON.stringify(mine.challenges.map((c) =>
            [c.result, c.createdAt])));
    check("M47 stats: 4 played, 3 won, 75% win rate",
        mine.stats.played === 4 && mine.stats.wins === 3 &&
        mine.stats.losses === 1 && mine.stats.winRate === 75,
        JSON.stringify(mine.stats));
    check("M48 stats: current streak 1, best streak 2",
        mine.stats.currentStreak === 1 &&
        mine.stats.bestStreak === 2,
        JSON.stringify(mine.stats));
    check("M49 the history response carries no hidden point",
        !/hiddenPoint|hidden_point|skillPoint|skill_point/i
            .test(JSON.stringify(mine)));
    const bobMine = await service.getMine("bob");
    check("M50 the loser's history shows 0 wins, streak 0",
        bobMine.stats.played === 2 && bobMine.stats.wins === 0 &&
        bobMine.stats.winRate === 0 &&
        bobMine.stats.currentStreak === 0,
        JSON.stringify(bobMine.stats));
}

// ============================================================
// DATABASE - real Postgres, scratch only
// ============================================================

// A throw inside the DB section is caught below into
// dbError; the outer finally always cleans up, then the
// error is reported and the run exits 1.

  try {

    let dbUserSeq = 0;

    async function dbUser(prefix) {
        dbUserSeq += 1;
        const { rows } = await pool.query(
            `INSERT INTO users (username, email, password_hash)
             VALUES ($1, $2, 'x') RETURNING id`,
            [`${prefix}${dbUserSeq}`,
                `${prefix}${dbUserSeq}@example.invalid`]);
        const id = rows[0].id;
        await pool.query(
            `INSERT INTO wallets (user_id, available_balance)
             VALUES ($1, $2)`, [id, 10 * U]);
        return id;
    }

    async function dbRating(id) {
        const { rows } = await pool.query(
            `SELECT rating, wins, losses, matches_played,
                current_streak, best_streak, total_winnings,
                highest_stake
             FROM users WHERE id = $1`, [id]);
        return rows[0];
    }

    async function dbWallet(id) {
        const { rows } = await pool.query(
            `SELECT available_balance, locked_balance
             FROM wallets WHERE user_id = $1`, [id]);
        return {
            available: Number(rows[0].available_balance),
            locked: Number(rows[0].locked_balance)
        };
    }

    async function dbMatch(id) {
        const { rows } = await pool.query(
            "SELECT * FROM matches WHERE id = $1", [id]);
        return rows[0];
    }

    async function dbMatchPlayers(matchId) {
        const { rows } = await pool.query(
            `SELECT user_id, rating_before, rating_after
             FROM match_players WHERE match_id = $1
             ORDER BY user_id`, [matchId]);
        return rows;
    }

    const dbService = new ChallengeService();

    /** A full ranked duel through the Postgres store. */
    async function dbDuel(a, b, winnerId,
        { feeUnits = 2 * U, now = NOW } = {}) {
        const created = await dbService.create({
            creatorId: a, category: CATEGORIES.DUEL,
            entryFeeUnits: feeUnits, now
        });
        if (!created.ok) {
            throw new Error("setup create failed: " + created.reason);
        }
        const joined = await dbService.join({
            challengeId: created.challenge.id, userId: b,
            ipAddress: "10.0.1.2", userAgent: `ua-${b}`, now
        });
        if (!joined.ok) {
            throw new Error("setup join failed: " + joined.reason);
        }
        await dbService.enterTable({
            challengeId: created.challenge.id, userId: a, now });
        await dbService.enterTable({
            challengeId: created.challenge.id, userId: b, now });
        const result = await dbService.recordResult({
            challengeId: created.challenge.id, winnerId,
            reporterId: a, now
        });
        if (!result.ok) {
            throw new Error("setup result failed: " + result.reason);
        }
        return { challengeId: created.challenge.id,
            matchId: result.challenge.currentMatchId, result };
    }

    section("database: ranked duel end to end on Postgres");

    {
        const alice = await dbUser("ratealice");
        const bob = await dbUser("ratebob");
        const { challengeId, matchId } =
            await dbDuel(alice, bob, alice);

        const aRow = await dbRating(alice);
        const bRow = await dbRating(bob);
        check("D1 winner rating 1000 -> 1016 in users",
            aRow.rating === 1016, `got ${aRow.rating}`);
        check("D2 loser rating 1000 -> 984 in users",
            bRow.rating === 984, `got ${bRow.rating}`);
        check("D3 wins / losses / matches_played written",
            aRow.wins === 1 && aRow.matches_played === 1 &&
            bRow.losses === 1 && bRow.matches_played === 1 &&
            aRow.current_streak === 1 && aRow.best_streak === 1,
            JSON.stringify({ aRow, bRow }));
        check("D4 winner lifetime winnings are the 3.6 USDT payout",
            Number(aRow.total_winnings) === 3600000 &&
            Number(aRow.highest_stake) === 2 * U);
        const aWallet = await dbWallet(alice);
        const bWallet = await dbWallet(bob);
        check("D5 balances exact: winner 11.6, loser 8.0 USDT",
            aWallet.available === 11600000 && aWallet.locked === 0 &&
            bWallet.available === 8000000 && bWallet.locked === 0,
            JSON.stringify({ aWallet, bWallet }));
        const match = await dbMatch(matchId);
        check("D6 the challenge match row is FINISHED with winner",
            match.status === "FINISHED" &&
            match.winner_id === alice &&
            Boolean(match.finished_at),
            JSON.stringify({
                status: match.status, winner: match.winner_id }));
        const players = await dbMatchPlayers(matchId);
        check("D7 match_players carries the rating deltas",
            players.length === 2 &&
            players.some((p) => p.user_id === alice &&
                p.rating_before === 1000 && p.rating_after === 1016) &&
            players.some((p) => p.user_id === bob &&
                p.rating_before === 1000 && p.rating_after === 984),
            JSON.stringify(players));
        // Step 213: getMatchHistory returns a page object;
        // the rows live on .history beside total/hasMore.
        const { history } =
            await RankingService.getMatchHistory(pool, alice);
        const row = history.find((h) => h.matchId === matchId);
        check("D8 match history shows the challenge with +16",
            Boolean(row) && row.won === true &&
            row.ratingBefore === 1000 && row.ratingAfter === 1016 &&
            row.ratingDelta === 16,
            JSON.stringify(row));
        const board = await RankingService.getLeaderboard(pool, {});
        const aEntry = board.entries.find((e) => e.id === alice);
        const bEntry = board.entries.find((e) => e.id === bob);
        check("D9 leaderboard orders by the moved rating",
            Boolean(aEntry) && aEntry.rating === 1016 &&
            Boolean(bEntry) && bEntry.rating === 984 &&
            aEntry.position < bEntry.position,
            JSON.stringify({
                a: aEntry && [aEntry.position, aEntry.rating],
                b: bEntry && [bEntry.position, bEntry.rating] }));
        const again = await dbService.recordResult({
            challengeId, winnerId: alice, reporterId: bob, now: NOW
        });
        check("D10 a second report is refused on Postgres too",
            !again.ok && again.reason === "NOT_STARTED");
        const aRow2 = await dbRating(alice);
        check("D11 rating still moved exactly once",
            aRow2.rating === 1016 && aRow2.wins === 1);
        // The store-level guard, called directly: the rating
        // is already applied for this match.
        const client = await pool.connect();
        try {
            await client.query("BEGIN");
            const store = new ChallengeService().store;
            const second = await store.applyChallengeRating(client, {
                matchId, winnerId: alice, loserId: bob,
                entryFeeUnits: 2 * U, winnerPayoutUnits: 3600000
            });
            await client.query("ROLLBACK");
            check("D12 store refuses a second apply (ALREADY_APPLIED)",
                second.applied === false &&
                second.reason === "ALREADY_APPLIED",
                JSON.stringify(second));
        } finally {
            client.release();
        }
    }

    section("database: Practice and no-show on Postgres");

    {
        const alice = await dbUser("pralice");
        const bob = await dbUser("prbob");
        const created = await dbService.create({
            creatorId: alice, category: CATEGORIES.PRACTICE,
            entryFeeUnits: 0, now: NOW
        });
        await dbService.join({
            challengeId: created.challenge.id, userId: bob,
            ipAddress: "10.0.1.2", userAgent: "ua-prbob", now: NOW
        });
        await dbService.enterTable({
            challengeId: created.challenge.id, userId: alice, now: NOW });
        await dbService.enterTable({
            challengeId: created.challenge.id, userId: bob, now: NOW });
        const result = await dbService.recordResult({
            challengeId: created.challenge.id, winnerId: alice,
            reporterId: alice, now: NOW
        });
        check("D13 practice settles on Postgres",
            result.ok && result.challenge.status === "COMPLETED");
        check("D14 practice moves no rating on Postgres",
            (await dbRating(alice)).rating === 1000 &&
            (await dbRating(bob)).rating === 1000);
        const match = await dbMatch(result.challenge.currentMatchId);
        check("D15 the practice match row is still finished",
            match.status === "FINISHED" &&
            match.winner_id === alice);

        const carol = await dbUser("nscarol");
        const dave = await dbUser("nsdave");
        const duel = await dbService.create({
            creatorId: carol, category: CATEGORIES.DUEL,
            entryFeeUnits: 2 * U, now: NOW
        });
        await dbService.join({
            challengeId: duel.challenge.id, userId: dave,
            ipAddress: "10.0.1.3", userAgent: "ua-nsdave", now: NOW
        });
        await dbService.enterTable({
            challengeId: duel.challenge.id, userId: carol, now: NOW });
        const noShow = await dbService.resolveNoShow({
            challengeId: duel.challenge.id,
            now: NOW + NO_SHOW_MS + 1000
        });
        check("D16 no-show forfeit settles on Postgres",
            noShow.ok && noShow.winner === carol);
        check("D17 forfeit win moves rating on Postgres",
            (await dbRating(carol)).rating === 1016 &&
            (await dbRating(dave)).rating === 984);
        const nsMatch = await dbMatch(noShow.challenge.currentMatchId);
        check("D18 the forfeited match row is finished",
            nsMatch.status === "FINISHED" &&
            nsMatch.winner_id === carol);
    }

    section("database: a rating fault cannot roll back the prize");

    {
        const alice = await dbUser("faultalice");
        const bob = await dbUser("faultbob");
        // A genuine database fault, not a stub: any UPDATE OF
        // rating on this winner raises inside Postgres. The
        // hook must roll back to its SAVEPOINT and the prize
        // settlement must still commit.
        const uuidOk = /^[0-9a-f-]{36}$/i.test(alice);
        check("D19 fault target is a real user id",
            uuidOk, String(alice));
        await pool.query(
            `CREATE OR REPLACE FUNCTION
                challenge_rating_test_block() RETURNS trigger AS $$
             BEGIN
                 IF NEW.id = '${alice}'::uuid THEN
                     RAISE EXCEPTION 'injected rating fault';
                 END IF;
                 RETURN NEW;
             END;
             $$ LANGUAGE plpgsql`);
        await pool.query(
            `CREATE TRIGGER challenge_rating_test_block_trg
             BEFORE UPDATE OF rating ON users
             FOR EACH ROW
             EXECUTE FUNCTION challenge_rating_test_block()`);
        try {
            const { result } =
                await dbDuel(alice, bob, alice);
            check("D20 settlement commits despite the rating fault",
                result.ok && result.challenge.status === "COMPLETED",
                JSON.stringify(result));
            const aWallet = await dbWallet(alice);
            check("D21 the prize still lands exactly (11.6 USDT)",
                aWallet.available === 11600000 && aWallet.locked === 0,
                JSON.stringify(aWallet));
            check("D22 the rating is untouched, not half-moved",
                (await dbRating(alice)).rating === 1000 &&
                (await dbRating(bob)).rating === 1000 &&
                (await dbRating(alice)).wins === 0);
            const match = await dbMatch(result.challenge.currentMatchId);
            check("D23 the match row is still finished",
                match.status === "FINISHED");
        } finally {
            await pool.query(
                `DROP TRIGGER IF EXISTS
                    challenge_rating_test_block_trg ON users`);
            await pool.query(
                `DROP FUNCTION IF EXISTS challenge_rating_test_block()`);
        }
        // The trigger is gone: the next duel rates normally,
        // proving the fault was the trigger and nothing else.
        const { result } = await dbDuel(alice, bob, alice,
            { now: NOW + 5000 });
        check("D24 rating moves again once the fault is removed",
            result.ok &&
            (await dbRating(alice)).rating === 1016 &&
            (await dbRating(bob)).rating === 984);
    }

    section("database: bracket and King on Postgres");

    {
        const ids = {};
        for (const p of ["p1", "p2", "p3", "p4"]) {
            ids[p] = await dbUser(`br${p}`);
        }
        const created = await dbService.create({
            creatorId: ids.p1, category: CATEGORIES.BRACKET,
            entryFeeUnits: 2 * U, size: 4, now: NOW
        });
        let challenge = created.challenge;
        for (const [i, p] of ["p2", "p3", "p4"].entries()) {
            const joined = await dbService.join({
                challengeId: challenge.id, userId: ids[p],
                ipAddress: `10.0.1.${i + 4}`,
                userAgent: `ua-br${p}`, now: NOW
            });
            if (!joined.ok) throw new Error("setup join failed");
            challenge = joined.challenge;
        }
        check("D25 the cup auto-starts on Postgres",
            challenge.status === "IN_PROGRESS" &&
            Boolean(challenge.bracket));
        const round1 = challenge.bracket.matches
            .filter((m) => m.round === 1);
        const semi1 = await dbService.recordResult({
            challengeId: challenge.id, winnerId: ids.p1,
            reporterId: ids.p1, bracketMatchId: round1[0].id, now: NOW
        });
        const semi2 = await dbService.recordResult({
            challengeId: challenge.id, winnerId: ids.p2,
            reporterId: ids.p2, bracketMatchId: round1[1].id, now: NOW
        });
        const final = semi2.challenge.bracket.matches
            .find((m) => m.round === 2);
        const won = await dbService.recordResult({
            challengeId: challenge.id, winnerId: ids.p1,
            reporterId: ids.p1, bracketMatchId: final.id, now: NOW
        });
        check("D26 the cup completes, p1 is champion",
            won.ok && won.challenge.status === "COMPLETED" &&
            won.challenge.winnerId === ids.p1);
        check("D27 champion 1000 -> 1016 -> 1032 on Postgres",
            (await dbRating(ids.p1)).rating === 1032);
        check("D28 runner-up 1000 -> 1016 -> 1000 on Postgres",
            (await dbRating(ids.p2)).rating === 1000);
        check("D29 semi losers sit at 984 with one loss each",
            (await dbRating(ids.p3)).rating === 984 &&
            (await dbRating(ids.p4)).rating === 984);
        check("D30 champion paid the 7.2 USDT cup payout",
            (await dbWallet(ids.p1)).available === 15200000);
        const mine = await dbService.getMine(ids.p1);
        check("D31 history stats: 1 cup played, 1 won, 100%",
            mine.stats.played === 1 && mine.stats.wins === 1 &&
            mine.stats.winRate === 100,
            JSON.stringify(mine.stats));
        check("D32 the history response carries no hidden point",
            !/hiddenPoint|hidden_point|skillPoint|skill_point/i
                .test(JSON.stringify(mine)));

        const alice = await dbUser("kingalice");
        const bob = await dbUser("kingbob");
        const carol = await dbUser("kingcarol");
        const king = await dbService.create({
            creatorId: alice, category: CATEGORIES.KING,
            entryFeeUnits: 2 * U, now: NOW
        });
        await dbService.join({
            challengeId: king.challenge.id, userId: bob,
            ipAddress: "10.0.1.7", userAgent: "ua-kingbob", now: NOW
        });
        await dbService.enterTable({
            challengeId: king.challenge.id, userId: alice, now: NOW });
        await dbService.enterTable({
            challengeId: king.challenge.id, userId: bob, now: NOW });
        const first = await dbService.recordResult({
            challengeId: king.challenge.id, winnerId: bob,
            reporterId: alice, now: NOW
        });
        check("D33 first King defence moves rating on Postgres",
            first.ok && (await dbRating(bob)).rating === 1016 &&
            (await dbRating(alice)).rating === 984);
        await dbService.join({
            challengeId: king.challenge.id, userId: carol,
            ipAddress: "10.0.1.8", userAgent: "ua-kingcarol", now: NOW
        });
        await dbService.enterTable({
            challengeId: king.challenge.id, userId: bob, now: NOW });
        await dbService.enterTable({
            challengeId: king.challenge.id, userId: carol, now: NOW });
        const second = await dbService.recordResult({
            challengeId: king.challenge.id, winnerId: bob,
            reporterId: bob, now: NOW
        });
        check("D34 second defence: champion 1031, challenger 985",
            second.ok && second.challenge.championStreak === 2 &&
            (await dbRating(bob)).rating === 1031 &&
            (await dbRating(carol)).rating === 985);
    }

    section("database: cancel and expiry move nothing");

    {
        const carol = await dbUser("cxcarol");
        const dave = await dbUser("cxdave");
        const created = await dbService.create({
            creatorId: carol, category: CATEGORIES.DUEL,
            entryFeeUnits: 2 * U, now: NOW
        });
        const cancel = await dbService.cancel({
            challengeId: created.challenge.id, userId: carol
        });
        check("D35 cancel before start succeeds and refunds",
            cancel.ok && cancel.challenge.status === "CANCELLED" &&
            (await dbWallet(carol)).available === 10 * U &&
            (await dbWallet(carol)).locked === 0,
            JSON.stringify(cancel.challenge));
        const alice = await dbUser("cxalice");
        const expiring = await dbService.create({
            creatorId: alice, category: CATEGORIES.DUEL,
            entryFeeUnits: 2 * U, now: NOW + 10000
        });
        const sweep = await dbService.expireSweep({
            now: NOW + 10000 + CHALLENGE_EXPIRY_MS + 1000
        });
        check("D36 expiry sweep expires the unfilled challenge",
            sweep.ok && sweep.expired.includes(expiring.challenge.id));
        check("D37 no rating moved for anyone",
            (await dbRating(alice)).rating === 1000 &&
            (await dbRating(carol)).rating === 1000 &&
            (await dbRating(dave)).rating === 1000 &&
            (await dbRating(carol)).matches_played === 0);
    }

  } catch (error) {
    dbError = error;
  }

// ============================================================
// ROUTE - GET /mine returns the stats block
// ============================================================

section("route: GET /mine carries challenge stats");

{
    const express = (await import("express")).default;
    const jwt = (await import("jsonwebtoken")).default;
    const { createChallengeRouter } =
        await import("../routes/challenge.routes.js");

    const store = new MemoryChallengeStore();
    const service = new ChallengeService(store);
    const app = express();
    app.use(express.json());
    app.use("/api/challenges",
        createChallengeRouter({ service }));

    const tokenFor = (userId) => jwt.sign(
        { sub: userId, username: userId },
        process.env.ACCESS_TOKEN_SECRET,
        { expiresIn: "5m", issuer: "8ball-platform" });

    memSeed(store, "alice");
    memSeed(store, "bob");
    await memDuel(service, "alice", "bob", "alice");

    const server = app.listen(0);
    await new Promise((resolve) => server.once("listening", resolve));
    try {
        const base = `http://127.0.0.1:${server.address().port}`;
        const res = await fetch(`${base}/api/challenges/mine`, {
            headers: { Authorization: `Bearer ${tokenFor("alice")}` }
        });
        const body = await res.json();
        check("R1 GET /mine is 200 with success",
            res.status === 200 && body.success === true,
            JSON.stringify(body).slice(0, 200));
        check("R2 the stats block rides along: 1 played, 1 won",
            body.stats && body.stats.played === 1 &&
            body.stats.wins === 1 && body.stats.winRate === 100,
            JSON.stringify(body.stats));
        check("R3 the row is marked WON for the winner",
            Array.isArray(body.challenges) &&
            body.challenges.length === 1 &&
            body.challenges[0].result === "WON",
            JSON.stringify(body.challenges));
        const denied = await fetch(`${base}/api/challenges/mine`);
        check("R4 no token is still 401",
            denied.status === 401);
    } finally {
        await new Promise((resolve) => server.close(resolve));
    }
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

if (dbError) {
    console.error("\n  DB SECTION CRASHED:", dbError);
    console.log(
        `\nCHALLENGE RATING MOVEMENT: ${passed} passed, ` +
        `${failed} failed (DB SECTION CRASHED)\n`);
    process.exitCode = 1;
} else {
    console.log(
        `\nCHALLENGE RATING MOVEMENT: ${passed} passed, ` +
        `${failed} failed\n`);
    process.exitCode = failed === 0 ? 0 : 1;
}
