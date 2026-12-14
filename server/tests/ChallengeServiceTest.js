// ============================================================
// CHALLENGE SERVICE TEST
// ============================================================
//
// The challenge rules and the service over the in-memory
// store: tier lock, escrow + refund on expiry/cancel, slot
// fill auto-start, no-show forfeit, bracket seeding, King of
// the Table streak, anti-collusion, rematch.
//
// No database, no network, no randomness: every balance is
// asserted in integer units, so a fee taken twice or a refund
// missed shows up as a wrong number, not a vague failure.
//
// Run: node server/tests/ChallengeServiceTest.js
//      npm test -- --filter=ChallengeService

// CP534X.31: this suite statically imports ChallengeService, which
// builds the application pool at import, so the pool must be
// severed first. The suite runs against the in-memory store only.
import "./support/severApplicationDatabase.js";

import ChallengeService, {
    MemoryChallengeStore,
    LEDGER_CHALLENGE_WIN,
    LEDGER_CHALLENGE_REFUND
} from "../services/ChallengeService.js";
import {
    CATEGORIES,
    tierForEntryFeeUnits,
    tierForRating,
    tierLockAllows,
    isAllowedChallengeFee,
    winnerPayoutUnits,
    kingStreakBonusUnits,
    seedBracket
} from "../../src/challenges/ChallengeRules.js";
import { UNITS_PER_USDT as U } from "../../src/shared/money.js";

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

const eq = (a, b) => a === b;

/** Fresh service + store, players seeded with balances. */
function setup() {
    const store = new MemoryChallengeStore();
    const service = new ChallengeService(store);
    return { store, service };
}

const NOW = 1_700_000_000_000;

let seedCounter = 0;

function seed(store, id, { available = 10 * U, rating = 1000,
    ip = null, ua = `ua-${id}` } = {}) {
    seedCounter += 1;
    store.seedPlayer(id, { available, rating,
        lastIp: ip || `10.9.9.${seedCounter}`, lastUserAgent: ua });
}

// ============================================================
// RULES (pure)
// ============================================================

section("rules: tiers");

check("R1 fee 1 USDT is Bronze",
    tierForEntryFeeUnits(1 * U) === "BRONZE");
check("R2 fee 5 USDT is Bronze",
    tierForEntryFeeUnits(5 * U) === "BRONZE");
check("R3 fee 6 USDT is Silver",
    tierForEntryFeeUnits(6 * U) === "SILVER");
check("R4 fee 20 USDT is Silver",
    tierForEntryFeeUnits(20 * U) === "SILVER");
check("R5 fee 21 USDT is Gold",
    tierForEntryFeeUnits(21 * U) === "GOLD");
check("R6 fee 101 USDT is Diamond",
    tierForEntryFeeUnits(101 * U) === "DIAMOND");
check("R7 fee 0 is Practice",
    tierForEntryFeeUnits(0) === "PRACTICE");
check("R8 fractional fee is no tier",
    tierForEntryFeeUnits(1500000) === null);
check("R9 rating 1000 is Bronze",
    tierForRating(1000) === "BRONZE");
check("R10 rating 1200 is Silver",
    tierForRating(1200) === "SILVER");
check("R11 rating 1900 is Diamond",
    tierForRating(1900) === "DIAMOND");

section("rules: tier lock");

check("R12 Bronze player may join Bronze",
    tierLockAllows(1000, 2 * U));
check("R13 Bronze player may join one band up (Silver)",
    tierLockAllows(1000, 10 * U));
check("R14 Bronze player may NOT join two bands up (Gold)",
    !tierLockAllows(1000, 25 * U));
check("R15 Gold player may join Diamond (one up)",
    tierLockAllows(1600, 150 * U));
check("R16 Diamond player may join Bronze (down is open)",
    tierLockAllows(2000, 2 * U));
check("R17 Practice is exempt from the lock",
    tierLockAllows(1000, 0));

section("rules: fees and pots");

check("R18 Duel at 0 USDT is refused",
    !isAllowedChallengeFee(CATEGORIES.DUEL, 0));
check("R19 Practice at 0 USDT is allowed",
    isAllowedChallengeFee(CATEGORIES.PRACTICE, 0));
check("R20 Practice with a fee is refused",
    !isAllowedChallengeFee(CATEGORIES.PRACTICE, 2 * U));
check("R21 2v2 at 2 USDT pays 3.6 USDT (pot minus 10%)",
    eq(winnerPayoutUnits(2 * U, 2), 3600000),
    `got ${winnerPayoutUnits(2 * U, 2)}`);
check("R22 4-player cup at 2 USDT pays 7.2 USDT",
    eq(winnerPayoutUnits(2 * U, 4), 7200000));
check("R23 King streak 1 pays no bonus",
    eq(kingStreakBonusUnits(2 * U, 1), 0));
check("R24 King streak 2 returns the 10% fee (0.4 USDT)",
    eq(kingStreakBonusUnits(2 * U, 2), 400000));

section("rules: bracket seeding");

{
    const b = seedBracket(["p1", "p2", "p3", "p4"], 4);
    check("R25 round 1 pairs seed 1 vs seed 4",
        b.matches[0].playerA === "p1" && b.matches[0].playerB === "p4",
        JSON.stringify(b.matches[0]));
    check("R26 round 1 pairs seed 2 vs seed 3",
        b.matches[1].playerA === "p2" && b.matches[1].playerB === "p3");
}

// ============================================================
// SERVICE: 1v1 DUEL
// ============================================================

section("service: 1v1 duel happy path");

{
    const { store, service } = setup();
    seed(store, "alice");
    seed(store, "bob");

    const created = await service.create({
        creatorId: "alice", category: CATEGORIES.DUEL,
        entryFeeUnits: 2 * U, now: NOW
    });
    check("D1 create succeeds", created.ok, created.reason || "");
    check("D2 creator is seat 1 of 2",
        created.challenge.slotsFilled === 1 && created.challenge.size === 2);
    check("D3 creator fee is locked (8 USDT available)",
        store.wallets.get("alice").available === 8 * U &&
        store.wallets.get("alice").locked === 2 * U);

    const joined = await service.join({
        challengeId: created.challenge.id, userId: "bob",
        ipAddress: "10.0.0.2", userAgent: "ua-bob", now: NOW
    });
    check("D4 join succeeds", joined.ok, joined.reason || "");
    check("D5 slots filling auto-starts the table",
        joined.started === true &&
        joined.challenge.status === "IN_PROGRESS" &&
        Boolean(joined.challenge.currentMatchId));

    await service.enterTable({
        challengeId: created.challenge.id, userId: "alice", now: NOW });
    const entered = await service.enterTable({
        challengeId: created.challenge.id, userId: "bob", now: NOW });
    check("D6 both entered: match is PLAYING",
        entered.challenge.status === "PLAYING");

    const result = await service.recordResult({
        challengeId: created.challenge.id, winnerId: "alice",
        reporterId: "bob", now: NOW });
    check("D7 result settles the challenge",
        result.ok && result.challenge.status === "COMPLETED",
        result.reason || "");
    check("D8 winner holds 11.6 USDT (10 - 2 + 3.6)",
        store.wallets.get("alice").available === 11600000 &&
        store.wallets.get("alice").locked === 0,
        `got ${store.wallets.get("alice").available}`);
    check("D9 loser holds 8 USDT, nothing locked",
        store.wallets.get("bob").available === 8 * U &&
        store.wallets.get("bob").locked === 0);
    check("D10 no locked escrow remains",
        store.escrows.every((e) => e.status !== "LOCKED"));
}

section("service: tier lock, funds, double join");

{
    const { store, service } = setup();
    seed(store, "alice"); // rating 1000, Bronze
    seed(store, "bob");

    const gold = await service.create({
        creatorId: "alice", category: CATEGORIES.DUEL,
        entryFeeUnits: 25 * U, now: NOW
    });
    check("T1 Bronze creator cannot throw Gold (two bands up)",
        !gold.ok && gold.reason === "TIER_LOCK", gold.reason || "");

    const silver = await service.create({
        creatorId: "alice", category: CATEGORIES.DUEL,
        entryFeeUnits: 6 * U, now: NOW
    });
    check("T2 Bronze creator CAN throw Silver (one band up)",
        silver.ok, silver.reason || "");

    const broke = await service.create({
        creatorId: "bob", category: CATEGORIES.DUEL,
        entryFeeUnits: 20 * U, now: NOW
    });
    check("T3 a 20 USDT challenge needs 20 USDT: bob has 10",
        !broke.ok && broke.reason === "INSUFFICIENT_FUNDS",
        broke.reason || "");

    const duel = await service.create({
        creatorId: "bob", category: CATEGORIES.DUEL,
        entryFeeUnits: 2 * U, now: NOW
    });
    const twice = await service.join({
        challengeId: duel.challenge.id, userId: "bob",
        ipAddress: "10.0.0.2", userAgent: "ua-bob", now: NOW
    });
    check("T4 creator cannot join their own challenge twice",
        !twice.ok && twice.reason === "ALREADY_JOINED",
        twice.reason || "");

    const started = await service.join({
        challengeId: duel.challenge.id, userId: "alice",
        ipAddress: "10.0.0.1", userAgent: "ua-alice", now: NOW
    });
    check("T5 second join fills and starts", started.started === true);
    const late = await service.join({
        challengeId: duel.challenge.id, userId: "bob",
        ipAddress: "10.0.0.2", userAgent: "ua-bob", now: NOW
    });
    check("T6 a started challenge refuses joins",
        !late.ok && late.reason === "NOT_OPEN", late.reason || "");
}

section("service: escrow refund on expiry and cancel");

{
    const { store, service } = setup();
    seed(store, "alice");

    const created = await service.create({
        creatorId: "alice", category: CATEGORIES.DUEL,
        entryFeeUnits: 2 * U, now: NOW
    });
    const sweepEarly = await service.expireSweep({ now: NOW + 60_000 });
    check("E1 no expiry before 10 minutes",
        sweepEarly.expired.length === 0);
    const sweep = await service.expireSweep({ now: NOW + 10 * 60_000 + 1 });
    check("E2 expiry sweep collects the unfilled challenge",
        sweep.expired.length === 1 &&
        sweep.expired[0] === created.challenge.id);
    const after = await service.getChallenge(created.challenge.id);
    check("E3 challenge is EXPIRED", after.challenge.status === "EXPIRED");
    check("E4 creator is fully refunded (10 USDT, nothing locked)",
        store.wallets.get("alice").available === 10 * U &&
        store.wallets.get("alice").locked === 0);

    const second = await service.create({
        creatorId: "alice", category: CATEGORIES.DUEL,
        entryFeeUnits: 2 * U, now: NOW
    });
    const cancelled = await service.cancel({
        challengeId: second.challenge.id, userId: "alice" });
    check("E5 creator cancel succeeds",
        cancelled.ok && cancelled.challenge.status === "CANCELLED");
    check("E6 cancel refunds the fee",
        store.wallets.get("alice").available === 10 * U &&
        store.wallets.get("alice").locked === 0);

    const third = await service.create({
        creatorId: "alice", category: CATEGORIES.DUEL,
        entryFeeUnits: 2 * U, now: NOW
    });
    seed(store, "bob");
    const notCreator = await service.cancel({
        challengeId: third.challenge.id, userId: "bob" });
    check("E7 only the creator can cancel",
        !notCreator.ok && notCreator.reason === "NOT_CREATOR");
}

section("service: max 3 open challenges");

{
    const { store, service } = setup();
    seed(store, "alice");
    for (let i = 0; i < 3; i += 1) {
        const c = await service.create({
            creatorId: "alice", category: CATEGORIES.PRACTICE,
            entryFeeUnits: 0, now: NOW
        });
        check(`M${i + 1} practice challenge ${i + 1} of 3 throws`, c.ok);
    }
    const fourth = await service.create({
        creatorId: "alice", category: CATEGORIES.PRACTICE,
        entryFeeUnits: 0, now: NOW
    });
    check("M4 the 4th open challenge is refused",
        !fourth.ok && fourth.reason === "TOO_MANY_OPEN",
        fourth.reason || "");
}

section("service: no-show forfeit");

{
    const { store, service } = setup();
    seed(store, "alice");
    seed(store, "bob");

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

    const early = await service.resolveNoShow({
        challengeId: created.challenge.id, now: NOW + 30_000 });
    check("N1 no-show cannot resolve before 120 seconds",
        !early.ok && early.reason === "NO_SHOW_NOT_DUE",
        early.reason || "");

    const atOldWindow = await service.resolveNoShow({
        challengeId: created.challenge.id, now: NOW + 61_000 });
    check("N1b still not due at 61 seconds (old 60s window is gone)",
        !atOldWindow.ok && atOldWindow.reason === "NO_SHOW_NOT_DUE",
        atOldWindow.reason || "");

    const resolved = await service.resolveNoShow({
        challengeId: created.challenge.id, now: NOW + 121_000 });
    check("N2 no-show resolves after 120 seconds",
        resolved.ok && resolved.winner === "alice",
        resolved.reason || "");
    check("N3 the no-show player is named as forfeiter",
        resolved.forfeiters && resolved.forfeiters.includes("bob"));
    check("N4 winner takes the pot (11.6 USDT)",
        store.wallets.get("alice").available === 11600000,
        `got ${store.wallets.get("alice").available}`);
    check("N5 forfeiter keeps 8 USDT, nothing locked",
        store.wallets.get("bob").available === 8 * U &&
        store.wallets.get("bob").locked === 0);
}

{
    const { store, service } = setup();
    seed(store, "alice");
    seed(store, "bob");
    const created = await service.create({
        creatorId: "alice", category: CATEGORIES.DUEL,
        entryFeeUnits: 2 * U, now: NOW
    });
    await service.join({
        challengeId: created.challenge.id, userId: "bob",
        ipAddress: "10.0.0.2", userAgent: "ua-bob", now: NOW
    });
    const resolved = await service.resolveNoShow({
        challengeId: created.challenge.id, now: NOW + 121_000 });
    check("N6 nobody entering voids the match, not a win",
        resolved.ok && resolved.voided === true &&
        resolved.winner === null);
    check("N7 a void refunds everybody",
        store.wallets.get("alice").available === 10 * U &&
        store.wallets.get("bob").available === 10 * U &&
        store.wallets.get("alice").locked === 0 &&
        store.wallets.get("bob").locked === 0);
}

section("service: bracket cup seeding and settlement");

{
    const { store, service } = setup();
    const ids = ["p1", "p2", "p3", "p4"];
    for (const [i, id] of ids.entries()) {
        seed(store, id, { ip: `10.0.1.${i + 1}`, ua: `ua-${id}` });
    }
    const created = await service.create({
        creatorId: "p1", category: CATEGORIES.BRACKET,
        entryFeeUnits: 2 * U, size: 4, now: NOW
    });
    check("B1 bracket create succeeds", created.ok, created.reason || "");
    let last = created;
    for (const id of ["p2", "p3", "p4"]) {
        last = await service.join({
            challengeId: created.challenge.id, userId: id,
            ipAddress: `10.0.1.${ids.indexOf(id) + 1}`,
            userAgent: `ua-${id}`, now: NOW
        });
        check(`B2 ${id} joins`, last.ok, last.reason || "");
    }
    check("B3 filling the bracket auto-starts it",
        last.started === true &&
        last.challenge.status === "IN_PROGRESS");
    const bracket = last.challenge.bracket;
    check("B4 bracket is seeded 1v4, 2v3 in join order",
        bracket.matches[0].playerA === "p1" &&
        bracket.matches[0].playerB === "p4" &&
        bracket.matches[1].playerA === "p2" &&
        bracket.matches[1].playerB === "p3",
        JSON.stringify(bracket.matches.map((m) =>
            [m.playerA, m.playerB])));

    // Semi 1: p1 beats p4. Semi 2: p2 beats p3.
    const s1 = await service.recordResult({
        challengeId: created.challenge.id, winnerId: "p1",
        reporterId: "p1", bracketMatchId: "r1m0", now: NOW });
    check("B5 semi 1 advances p1", s1.ok, s1.reason || "");
    const s2 = await service.recordResult({
        challengeId: created.challenge.id, winnerId: "p2",
        reporterId: "p2", bracketMatchId: "r1m1", now: NOW });
    check("B6 semi 2 advances p2, final is now playable",
        s2.ok && s2.challenge.bracket.matches
            .find((m) => m.id === "r2m0").playerA === "p1" &&
        s2.challenge.bracket.matches
            .find((m) => m.id === "r2m0").playerB === "p2");
    const fin = await service.recordResult({
        challengeId: created.challenge.id, winnerId: "p1",
        reporterId: "p1", bracketMatchId: "r2m0", now: NOW });
    check("B7 final settles the cup",
        fin.ok && fin.challenge.status === "COMPLETED" &&
        fin.champion === "p1", fin.reason || "");
    check("B8 champion holds 15.2 USDT (10 - 2 + 7.2)",
        store.wallets.get("p1").available === 15200000,
        `got ${store.wallets.get("p1").available}`);
    check("B9 every other player holds 8 USDT",
        ["p2", "p3", "p4"].every((id) =>
            store.wallets.get(id).available === 8 * U));
    check("B10 a resolved bracket match cannot be replayed",
        !(await service.recordResult({
            challengeId: created.challenge.id, winnerId: "p1",
            reporterId: "p1", bracketMatchId: "r1m0", now: NOW })).ok);
}

section("service: bracket both-absent is a double forfeit + bye");

// PM default 17c (13 Dec 2026): when BOTH players in a
// bracket match no-show, both forfeit and nobody advances.
// The voided match refunds both entries, the next-round
// opponent gets a bye, and no winner is paid for that match.

{
    const { store, service } = setup();
    const ids = ["p1", "p2", "p3", "p4"];
    for (const [i, id] of ids.entries()) {
        seed(store, id, { ip: `10.0.1.${i + 1}`, ua: `ua-${id}` });
    }
    const created = await service.create({
        creatorId: "p1", category: CATEGORIES.BRACKET,
        entryFeeUnits: 2 * U, size: 4, now: NOW
    });
    for (const id of ["p2", "p3", "p4"]) {
        await service.join({
            challengeId: created.challenge.id, userId: id,
            ipAddress: `10.0.1.${ids.indexOf(id) + 1}`,
            userAgent: `ua-${id}`, now: NOW
        });
    }
    // Only p2 and p3 enter their table; p1 and p4 no-show.
    await service.enterTable({
        challengeId: created.challenge.id, userId: "p2", now: NOW });
    await service.enterTable({
        challengeId: created.challenge.id, userId: "p3", now: NOW });

    const resolved = await service.resolveNoShow({
        challengeId: created.challenge.id, now: NOW + 121_000 });
    check("V1 both-absent no-show resolves", resolved.ok,
        resolved.reason || "");
    check("V2 both no-show players are named as forfeiters",
        resolved.forfeiters.includes("p1") &&
        resolved.forfeiters.includes("p4") &&
        resolved.forfeiters.length === 2,
        JSON.stringify(resolved.forfeiters));
    check("V3 the voided node is named",
        (resolved.voidedNodes || []).includes("r1m0"),
        JSON.stringify(resolved.voidedNodes));
    const node0 = resolved.challenge.bracket.matches
        .find((m) => m.id === "r1m0");
    check("V4 the voided node has NO winner and is voided",
        node0.resolved === true && node0.winner === null &&
        node0.voided === true,
        JSON.stringify(node0));
    check("V5 both forfeiters are refunded in full (10 USDT, nothing locked)",
        store.wallets.get("p1").available === 10 * U &&
        store.wallets.get("p1").locked === 0 &&
        store.wallets.get("p4").available === 10 * U &&
        store.wallets.get("p4").locked === 0,
        `p1 ${store.wallets.get("p1").available} ` +
        `p4 ${store.wallets.get("p4").available}`);
    check("V6 the cup is still PLAYING - the final waits for the other semi",
        resolved.challenge.status === "PLAYING");
    const fin0 = resolved.challenge.bracket.matches
        .find((m) => m.id === "r2m0");
    check("V7 the final is not resolved yet and has no players",
        fin0.resolved === false && !fin0.playerA && !fin0.playerB,
        JSON.stringify(fin0));
    check("V8 no table exists for the final yet",
        (await store.getMatchForNode(null, created.challenge.id,
            "r2m0")) === null);
    check("V9 a void moves NO rating for either forfeiter",
        store.wallets.get("p1").rating === 1000 &&
        store.wallets.get("p4").rating === 1000);

    // The other semi plays out; the winner takes a bye to champion.
    const s2 = await service.recordResult({
        challengeId: created.challenge.id, winnerId: "p2",
        reporterId: "p2", bracketMatchId: "r1m1", now: NOW });
    check("V10 the other semi settles", s2.ok, s2.reason || "");
    const fin = s2.challenge.bracket.matches
        .find((m) => m.id === "r2m0");
    check("V11 the final is resolved by a bye, winner p2, no table played",
        fin.resolved === true && fin.winner === "p2" &&
        fin.bye === true,
        JSON.stringify(fin));
    check("V12 the cup completes with p2 as champion",
        s2.challenge.status === "COMPLETED" &&
        s2.champion === "p2");
    check("V13 still no table row for the byed final",
        (await store.getMatchForNode(null, created.challenge.id,
            "r2m0")) === null);
    check("V14 champion holds 11.6 USDT (10 - 2 + 3.6, payout from the surviving 2-player pot)",
        store.wallets.get("p2").available === 11600000,
        `got ${store.wallets.get("p2").available}`);
    check("V15 loser holds 8 USDT, forfeiters hold their refunded 10 USDT",
        store.wallets.get("p3").available === 8 * U &&
        store.wallets.get("p1").available === 10 * U &&
        store.wallets.get("p4").available === 10 * U);
    const wins = store.ledger.filter((e) => e.type === LEDGER_CHALLENGE_WIN);
    const refunds = store.ledger.filter((e) => e.type === LEDGER_CHALLENGE_REFUND);
    check("V16 exactly one winner payout (the champion, 3.6 USDT) - none for the voided match",
        wins.length === 1 && wins[0].userId === "p2" &&
        wins[0].amount === 3600000,
        JSON.stringify(wins));
    check("V17 exactly two refunds (p1 and p4, 2 USDT each)",
        refunds.length === 2 &&
        refunds.every((e) => e.amount === 2 * U),
        JSON.stringify(refunds));
    check("V18 money is conserved: wallets sum to 39.6 USDT, fee kept 0.4 USDT",
        ["p1", "p2", "p3", "p4"].reduce((s, id) =>
            s + store.wallets.get(id).available, 0) === 39600000);
    check("V20 the champion prize reached lifetime winnings "
        + "(plan §1: Total won must not undercount a bye cup)",
        store.wallets.get("p2").totalWinnings === 3600000,
        `got ${store.wallets.get("p2").totalWinnings}`);
    check("V19 the played semi moved rating; the void moved none",
        store.wallets.get("p2").rating > 1000 &&
        store.wallets.get("p3").rating < 1000 &&
        store.wallets.get("p1").rating === 1000 &&
        store.wallets.get("p4").rating === 1000);
}

{
    // Both round-1 matches voided: the whole cup is void.
    const { store, service } = setup();
    const ids = ["p1", "p2", "p3", "p4"];
    for (const [i, id] of ids.entries()) {
        seed(store, id, { ip: `10.0.1.${i + 1}`, ua: `ua-${id}` });
    }
    const created = await service.create({
        creatorId: "p1", category: CATEGORIES.BRACKET,
        entryFeeUnits: 2 * U, size: 4, now: NOW
    });
    for (const id of ["p2", "p3", "p4"]) {
        await service.join({
            challengeId: created.challenge.id, userId: id,
            ipAddress: `10.0.1.${ids.indexOf(id) + 1}`,
            userAgent: `ua-${id}`, now: NOW
        });
    }
    // Nobody enters any table.
    const resolved = await service.resolveNoShow({
        challengeId: created.challenge.id, now: NOW + 121_000 });
    check("W1 all-absent no-show resolves as a void",
        resolved.ok && resolved.voided === true,
        resolved.reason || "");
    check("W2 the cup is CANCELLED with no winner",
        resolved.challenge.status === "CANCELLED" &&
        resolved.challenge.winnerId === null);
    check("W3 everybody is refunded in full (10 USDT, nothing locked)",
        ids.every((id) => store.wallets.get(id).available === 10 * U &&
            store.wallets.get(id).locked === 0));
    check("W4 no winner payout at all",
        store.ledger.filter((e) => e.type === LEDGER_CHALLENGE_WIN)
            .length === 0);
    const fin = resolved.challenge.bracket.matches
        .find((m) => m.id === "r2m0");
    check("W5 the final itself is voided - resolved, no winner",
        fin.resolved === true && fin.winner === null &&
        fin.voided === true,
        JSON.stringify(fin));
    check("W6 both round-1 nodes are voided",
        resolved.challenge.bracket.matches
            .filter((m) => m.round === 1)
            .every((m) => m.resolved && m.winner === null && m.voided));
    check("W7 a void moves NO rating for anyone",
        ids.every((id) => store.wallets.get(id).rating === 1000));
}

{
    // One-sided bracket forfeit is UNCHANGED: the entered
    // player advances, keeps the forfeiter's fee in the pot,
    // and the cup still pays out on the full size.
    const { store, service } = setup();
    const ids = ["p1", "p2", "p3", "p4"];
    for (const [i, id] of ids.entries()) {
        seed(store, id, { ip: `10.0.1.${i + 1}`, ua: `ua-${id}` });
    }
    const created = await service.create({
        creatorId: "p1", category: CATEGORIES.BRACKET,
        entryFeeUnits: 2 * U, size: 4, now: NOW
    });
    for (const id of ["p2", "p3", "p4"]) {
        await service.join({
            challengeId: created.challenge.id, userId: id,
            ipAddress: `10.0.1.${ids.indexOf(id) + 1}`,
            userAgent: `ua-${id}`, now: NOW
        });
    }
    // p1 enters, p4 does not; p2 and p3 enter.
    for (const id of ["p1", "p2", "p3"]) {
        await service.enterTable({
            challengeId: created.challenge.id, userId: id, now: NOW });
    }
    const resolved = await service.resolveNoShow({
        challengeId: created.challenge.id, now: NOW + 121_000 });
    check("X1 one-sided bracket forfeit resolves",
        resolved.ok && resolved.forfeiters.length === 1 &&
        resolved.forfeiters[0] === "p4",
        JSON.stringify(resolved.forfeiters));
    const node0 = resolved.challenge.bracket.matches
        .find((m) => m.id === "r1m0");
    check("X2 the entered player advances - NOT a void",
        node0.resolved === true && node0.winner === "p1" &&
        !node0.voided,
        JSON.stringify(node0));
    check("X3 the forfeiter keeps 8 USDT available - the fee stays locked in the pot until the cup settles, it is NOT refunded",
        store.wallets.get("p4").available === 8 * U &&
        store.wallets.get("p4").locked === 2 * U,
        `available ${store.wallets.get("p4").available} ` +
        `locked ${store.wallets.get("p4").locked}`);
    check("X4 a forfeit win moves rating like a played win",
        store.wallets.get("p1").rating > 1000 &&
        store.wallets.get("p4").rating < 1000);
    // Play it out: p2 beats p3, p1 beats p2 in the final.
    await service.recordResult({
        challengeId: created.challenge.id, winnerId: "p2",
        reporterId: "p2", bracketMatchId: "r1m1", now: NOW });
    const fin = await service.recordResult({
        challengeId: created.challenge.id, winnerId: "p1",
        reporterId: "p1", bracketMatchId: "r2m0", now: NOW });
    check("X5 champion p1 holds 15.2 USDT - full-size payout, no void happened",
        fin.ok && fin.champion === "p1" &&
        store.wallets.get("p1").available === 15200000,
        `got ${store.wallets.get("p1").available}`);
    check("X6 money is conserved: wallets sum to 39.2 USDT, fee kept 0.8 USDT",
        ["p1", "p2", "p3", "p4"].reduce((s, id) =>
            s + store.wallets.get(id).available, 0) === 39200000);
}

{
    // 8-player cup: a voided quarter-final byes its
    // neighbour through the semi, and the cup still pays
    // out on the surviving 6-player pot.
    const { store, service } = setup();
    const ids = ["p1", "p2", "p3", "p4", "p5", "p6", "p7", "p8"];
    for (const [i, id] of ids.entries()) {
        seed(store, id, { ip: `10.0.1.${i + 1}`, ua: `ua-${id}` });
    }
    const created = await service.create({
        creatorId: "p1", category: CATEGORIES.BRACKET,
        entryFeeUnits: 2 * U, size: 8, now: NOW
    });
    let last = created;
    for (const id of ids.slice(1)) {
        last = await service.join({
            challengeId: created.challenge.id, userId: id,
            ipAddress: `10.0.1.${ids.indexOf(id) + 1}`,
            userAgent: `ua-${id}`, now: NOW
        });
    }
    // Seeding for 8 is 1v8, 4v5, 2v7, 3v6: r1m0 is p1 vs p8.
    check("Y0 bracket is seeded 1v8 in r1m0",
        last.challenge.bracket.matches[0].playerA === "p1" &&
        last.challenge.bracket.matches[0].playerB === "p8");
    // Everybody enters except p1 and p8.
    for (const id of ["p2", "p3", "p4", "p5", "p6", "p7"]) {
        await service.enterTable({
            challengeId: created.challenge.id, userId: id, now: NOW });
    }
    const resolved = await service.resolveNoShow({
        challengeId: created.challenge.id, now: NOW + 121_000 });
    check("Y1 only p1 and p8 forfeit; r1m0 is the voided node",
        resolved.ok && resolved.forfeiters.length === 2 &&
        resolved.forfeiters.includes("p1") &&
        resolved.forfeiters.includes("p8") &&
        (resolved.voidedNodes || []).includes("r1m0"),
        JSON.stringify(resolved.forfeiters));
    check("Y2 p1 and p8 are refunded in full",
        store.wallets.get("p1").available === 10 * U &&
        store.wallets.get("p8").available === 10 * U);
    const semi0 = resolved.challenge.bracket.matches
        .find((m) => m.id === "r2m0");
    check("Y3 the semi waits - its other feeder has not played yet",
        semi0.resolved === false && !semi0.playerA && !semi0.playerB);
    // p4 beats p5: p4 byes through the semi into the final.
    const s1 = await service.recordResult({
        challengeId: created.challenge.id, winnerId: "p4",
        reporterId: "p4", bracketMatchId: "r1m1", now: NOW });
    const semi = s1.challenge.bracket.matches
        .find((m) => m.id === "r2m0");
    check("Y4 the semi is resolved by a bye, winner p4",
        s1.ok && semi.resolved === true && semi.winner === "p4" &&
        semi.bye === true,
        JSON.stringify(semi));
    check("Y5 no table row for the byed semi",
        (await store.getMatchForNode(null, created.challenge.id,
            "r2m0")) === null);
    const fin0 = s1.challenge.bracket.matches
        .find((m) => m.id === "r3m0");
    check("Y6 the final has p4 in slot A and waits for slot B",
        fin0.playerA === "p4" && !fin0.playerB && !fin0.resolved);
    // The other half plays out: p2 beats p7, p3 beats p6,
    // then p2 beats p3 in the semi.
    await service.recordResult({
        challengeId: created.challenge.id, winnerId: "p2",
        reporterId: "p2", bracketMatchId: "r1m2", now: NOW });
    await service.recordResult({
        challengeId: created.challenge.id, winnerId: "p3",
        reporterId: "p3", bracketMatchId: "r1m3", now: NOW });
    const sSemi = await service.recordResult({
        challengeId: created.challenge.id, winnerId: "p2",
        reporterId: "p2", bracketMatchId: "r2m1", now: NOW });
    check("Y7 the other semi is played, p2 reaches the final",
        sSemi.ok && sSemi.challenge.bracket.matches
            .find((m) => m.id === "r3m0").playerB === "p2");
    const fin = await service.recordResult({
        challengeId: created.challenge.id, winnerId: "p4",
        reporterId: "p4", bracketMatchId: "r3m0", now: NOW });
    check("Y8 champion p4 holds 18.8 USDT (10 - 2 + 10.8, payout from the surviving 6-player pot)",
        fin.ok && fin.champion === "p4" &&
        store.wallets.get("p4").available === 18800000,
        `got ${store.wallets.get("p4").available}`);
    check("Y9 money is conserved: wallets sum to 78.8 USDT, fee kept 1.2 USDT",
        ids.reduce((s, id) =>
            s + store.wallets.get(id).available, 0) === 78800000);
    check("Y10 the void moved NO rating for p1 and p8",
        store.wallets.get("p1").rating === 1000 &&
        store.wallets.get("p8").rating === 1000);
}

section("service: king of the table");

{
    const { store, service } = setup();
    seed(store, "alice");
    seed(store, "bob");
    seed(store, "carol", { ip: "10.0.0.3", ua: "ua-carol" });

    const created = await service.create({
        creatorId: "alice", category: CATEGORIES.KING,
        entryFeeUnits: 2 * U, now: NOW
    });
    check("K1 king create seats the champion",
        created.ok && created.challenge.championId === "alice");
    const joined = await service.join({
        challengeId: created.challenge.id, userId: "bob",
        ipAddress: "10.0.0.2", userAgent: "ua-bob", now: NOW
    });
    check("K2 challenger fills the table, auto-start",
        joined.started === true);
    await service.enterTable({
        challengeId: created.challenge.id, userId: "alice", now: NOW });
    await service.enterTable({
        challengeId: created.challenge.id, userId: "bob", now: NOW });
    const win1 = await service.recordResult({
        challengeId: created.challenge.id, winnerId: "alice",
        reporterId: "alice", now: NOW });
    check("K3 champion wins, stays, streak 1, challenge re-opens",
        win1.ok && win1.streak === 1 &&
        win1.challenge.status === "OPEN" &&
        win1.challenge.championId === "alice",
        win1.reason || "");
    check("K4 champion re-locked the next defence fee (9.6 USDT)",
        store.wallets.get("alice").available === 9600000 &&
        store.wallets.get("alice").locked === 2 * U,
        `available ${store.wallets.get("alice").available} ` +
        `locked ${store.wallets.get("alice").locked}`);
    check("K5 loser is out with 8 USDT",
        store.wallets.get("bob").available === 8 * U);

    await service.join({
        challengeId: created.challenge.id, userId: "carol",
        ipAddress: "10.0.0.3", userAgent: "ua-carol", now: NOW
    });
    await service.enterTable({
        challengeId: created.challenge.id, userId: "alice", now: NOW });
    await service.enterTable({
        challengeId: created.challenge.id, userId: "carol", now: NOW });
    const win2 = await service.recordResult({
        challengeId: created.challenge.id, winnerId: "alice",
        reporterId: "alice", now: NOW });
    check("K6 second straight win: streak 2, still champion",
        win2.ok && win2.streak === 2 &&
        win2.challenge.championId === "alice");
    check("K7 streak bonus pays the full pot: 13.6 - 2 re-locked = 11.6",
        store.wallets.get("alice").available === 11600000 &&
        store.wallets.get("alice").locked === 2 * U,
        `available ${store.wallets.get("alice").available} ` +
        `locked ${store.wallets.get("alice").locked}`);
}

section("service: anti-collusion");

{
    const { store, service } = setup();
    seed(store, "alice", { ip: "10.0.0.1", ua: "ua-alice" });
    seed(store, "twin", { ip: "10.0.0.1", ua: "ua-twin" });
    seed(store, "clone", { ip: "10.0.0.9", ua: "ua-alice" });
    seed(store, "clean", { ip: "10.0.0.7", ua: "ua-clean" });

    const created = await service.create({
        creatorId: "alice", category: CATEGORIES.DUEL,
        entryFeeUnits: 2 * U, ipAddress: "10.0.0.1",
        userAgent: "ua-alice", now: NOW
    });
    check("A1 setup: duel thrown", created.ok);

    const sameIp = await service.join({
        challengeId: created.challenge.id, userId: "twin",
        ipAddress: "10.0.0.1", userAgent: "ua-twin", now: NOW
    });
    check("A2 same-IP join is refused on a paid challenge",
        !sameIp.ok && sameIp.reason === "SAME_DEVICE",
        sameIp.reason || "");

    const sameUa = await service.join({
        challengeId: created.challenge.id, userId: "clone",
        ipAddress: "10.0.0.9", userAgent: "ua-alice", now: NOW
    });
    check("A3 same user-agent join is refused",
        !sameUa.ok && sameUa.reason === "SAME_DEVICE",
        sameUa.reason || "");

    const clean = await service.join({
        challengeId: created.challenge.id, userId: "clean",
        ipAddress: "10.0.0.7", userAgent: "ua-clean", now: NOW
    });
    check("A4 a different device joins fine", clean.ok);

    // Practice is free: no money to collude over, no block.
    const free = await service.create({
        creatorId: "alice", category: CATEGORIES.PRACTICE,
        entryFeeUnits: 0, now: NOW
    });
    const freeJoin = await service.join({
        challengeId: free.challenge.id, userId: "twin",
        ipAddress: "10.0.0.1", userAgent: "ua-twin", now: NOW
    });
    check("A5 same-IP join is allowed on a free Practice challenge",
        freeJoin.ok, freeJoin.reason || "");
}

section("service: rematch and board");

{
    const { store, service } = setup();
    seed(store, "alice");
    seed(store, "bob");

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
    await service.enterTable({
        challengeId: created.challenge.id, userId: "bob", now: NOW });
    await service.recordResult({
        challengeId: created.challenge.id, winnerId: "alice",
        reporterId: "bob", now: NOW });

    const board = await service.getBoard();
    check("H1 a completed challenge leaves the board",
        board.ok && board.challenges.length === 0);

    const mine = await service.getMine("alice");
    check("H2 history still lists the finished challenge",
        mine.ok && mine.challenges.length === 1 &&
        mine.challenges[0].status === "COMPLETED");

    const rematch = await service.rematch({
        challengeId: created.challenge.id, userId: "bob", now: NOW });
    check("H3 the loser can throw a rematch on the same terms",
        rematch.ok &&
        rematch.challenge.category === CATEGORIES.DUEL &&
        rematch.challenge.entryFeeUnits === 2 * U &&
        rematch.challenge.creatorId === "bob",
        rematch.reason || "");
    check("H4 the rematch is a NEW challenge, not the old one",
        rematch.challenge.id !== created.challenge.id);
    check("H5 the rematch re-locks the creator fee",
        store.wallets.get("bob").available === 6 * U &&
        store.wallets.get("bob").locked === 2 * U,
        `available ${store.wallets.get("bob").available}`);

    const stranger = await service.rematch({
        challengeId: created.challenge.id, userId: "carol", now: NOW });
    check("H6 a non-participant cannot rematch",
        !stranger.ok && stranger.reason === "NOT_PARTICIPANT",
        stranger.reason || "");
}

{
    // Plan §1 (2026-12-15): a cup completed BY the no-show
    // resolution itself - one semi voided (both absent), the
    // other won by forfeit, champion by bye - pays the
    // champion with no decided final. The payout must still
    // reach lifetime winnings, exactly once.
    section("service: no-show champion prize reaches total winnings");
    const { store, service } = setup();
    const ids = ["p1", "p2", "p3", "p4"];
    for (const [i, id] of ids.entries()) {
        seed(store, id, { ip: `10.0.2.${i + 1}`, ua: `ua-${id}` });
    }
    const created = await service.create({
        creatorId: "p1", category: CATEGORIES.BRACKET,
        entryFeeUnits: 2 * U, size: 4, now: NOW
    });
    for (const id of ["p2", "p3", "p4"]) {
        await service.join({
            challengeId: created.challenge.id, userId: id,
            ipAddress: `10.0.2.${ids.indexOf(id) + 1}`,
            userAgent: `ua-${id}`, now: NOW
        });
    }
    // Only p2 enters: p1/p4 void their semi, p3 forfeits.
    await service.enterTable({
        challengeId: created.challenge.id, userId: "p2", now: NOW });
    const resolved = await service.resolveNoShow({
        challengeId: created.challenge.id, now: NOW + 121_000 });
    check("Z1 the no-show resolution completes the cup",
        resolved.ok &&
        resolved.challenge.status === "COMPLETED",
        JSON.stringify(resolved.challenge.status));
    check("Z2 champion p2 holds 11.6 USDT (surviving 2-player pot)",
        store.wallets.get("p2").available === 11600000,
        `got ${store.wallets.get("p2").available}`);
    check("Z3 and the 3.6 USDT prize is in lifetime winnings, once",
        store.wallets.get("p2").totalWinnings === 3600000,
        `got ${store.wallets.get("p2").totalWinnings}`);
    check("Z4 nobody else's winnings moved",
        ["p1", "p3", "p4"].every((id) =>
            store.wallets.get(id).totalWinnings === 0));
}

console.log(`\n  ${passed} passed, ${failed} failed\n`);

process.exitCode = failed === 0 ? 0 : 1;
