// ============================================================
// CHALLENGE PLAY LOOP TEST (P0-1, 2026-12-15)
// ============================================================
//
// The filled-challenge loop the functional audit found
// BROKEN: compose -> join -> escrow -> ENTER (viewerMatchId)
// -> engine result (recordMatchResult, the MatchSettlement
// delegation target) -> payout, for duel / bracket / king;
// IN_PROGRESS expiry resolution (single-absent forfeit,
// both-absent void+refund, both-entered-never-readied void);
// idempotent double recordResult; winner must be seated.
//
// Memory store only, exact integer balances.
// Run: node server/tests/ChallengePlayLoopTest.js

import "./support/severApplicationDatabase.js";

import ChallengeService, {
    MemoryChallengeStore
} from "../services/ChallengeService.js";
import { CATEGORIES } from "../../src/challenges/ChallengeRules.js";
import { UNITS_PER_USDT as U } from "../../src/shared/money.js";

let passed = 0;
let failed = 0;
function check(name, cond, detail = "") {
    if (cond) { passed += 1; console.log(`  PASS  ${name}`); }
    else {
        failed += 1;
        console.log(`  FAIL  ${name}${detail ? "  " + detail : ""}`);
    }
}
function section(t) { console.log(`\n  -- ${t} --`); }

const NOW = 1_700_000_000_000;
let seedCounter = 0;
function setup(ids) {
    const store = new MemoryChallengeStore();
    const service = new ChallengeService(store);
    for (const id of ids) {
        seedCounter += 1;
        store.seedPlayer(id, { available: 10 * U, rating: 1000,
            lastIp: `10.7.7.${seedCounter}`,
            lastUserAgent: `ua-${id}` });
    }
    return { store, service };
}
async function duel(service, a = "p1", b = "p2", category = "DUEL") {
    const created = await service.create({
        creatorId: a, category, entryFeeUnits: 2 * U, now: NOW });
    const joined = await service.join({
        challengeId: created.challenge.id, userId: b, now: NOW });
    return { id: created.challenge.id, joined };
}

// ---- duel end-to-end ----
section("duel: compose -> join -> escrow -> ENTER -> engine -> payout");
{
    const { store, service } = setup(["p1", "p2", "p3"]);
    const { id, joined } = await duel(service);
    check("D1 join auto-starts IN_PROGRESS with a match",
        joined.ok && joined.challenge.status === "IN_PROGRESS" &&
        Boolean(joined.challenge.currentMatchId));
    check("D2 both fees escrowed (8 avail / 2 locked each)",
        store.wallets.get("p1").available === 8 * U &&
        store.wallets.get("p1").locked === 2 * U &&
        store.wallets.get("p2").locked === 2 * U);
    const mine = await service.getMine("p1");
    const row = mine.challenges.find((c) => c.id === id);
    check("D3 MY CHALLENGES exposes canEnter + viewerMatchId",
        row.canEnter === true &&
        row.viewerMatchId === joined.challenge.currentMatchId,
        JSON.stringify(row));
    const outsider = await service.enterTable({
        challengeId: id, userId: "p3", now: NOW });
    check("D4 non-participant cannot ENTER",
        !outsider.ok && outsider.reason === "NOT_PARTICIPANT");
    const authOut = await service.canPlayMatch(
        joined.challenge.currentMatchId, "p3");
    const authIn = await service.canPlayMatch(
        joined.challenge.currentMatchId, "p1");
    check("D5 canPlayMatch seats only the two players",
        !authOut.allowed && authIn.allowed === true);
    const e1 = await service.enterTable({
        challengeId: id, userId: "p1", now: NOW });
    check("D6 ENTER returns the match id to ready",
        e1.ok && e1.matchId === joined.challenge.currentMatchId);
    const e2 = await service.enterTable({
        challengeId: id, userId: "p2", now: NOW });
    check("D7 both entered -> PLAYING",
        e2.ok && e2.challenge.status === "PLAYING");
    // Engine match-end: winner p1 (server simulation's word).
    const matchId = joined.challenge.currentMatchId;
    store.matches.get(matchId).status = "PLAYING";
    const badWinner = await service.recordMatchResult({
        matchId, winnerId: "p3", now: NOW });
    check("D8 engine winner must be seated at that match",
        !badWinner.ok && badWinner.reason === "NOT_PARTICIPANT");
    const settled = await service.recordMatchResult({
        matchId, winnerId: "p1", now: NOW });
    check("D9 engine result settles the challenge",
        settled.ok && settled.challenge.status === "COMPLETED" &&
        settled.challenge.winnerId === "p1",
        JSON.stringify(settled));
    check("D10 payout pot-10%: winner 11.6, loser 8, nothing locked",
        store.wallets.get("p1").available === 11600000 &&
        store.wallets.get("p2").available === 8 * U &&
        store.wallets.get("p1").locked === 0 &&
        store.wallets.get("p2").locked === 0);
    const again = await service.recordMatchResult({
        matchId, winnerId: "p1", now: NOW });
    check("D11 double recordResult is idempotent, no double pay",
        again.ok && again.idempotent === true &&
        store.wallets.get("p1").available === 11600000);
    const conflict = await service.recordMatchResult({
        matchId, winnerId: "p2", now: NOW });
    check("D12 replay naming the other winner conflicts, pays nothing",
        !conflict.ok && conflict.reason === "RESULT_CONFLICT" &&
        store.wallets.get("p2").available === 8 * U);
}

// ---- bracket advance through engine results ----
section("bracket: ENTER per node, engine results advance to champion");
{
    const { store, service } = setup(["p1", "p2", "p3", "p4"]);
    const created = await service.create({
        creatorId: "p1", category: CATEGORIES.BRACKET,
        entryFeeUnits: 2 * U, size: 4, now: NOW });
    const id = created.challenge.id;
    for (const uid of ["p2", "p3", "p4"]) {
        await service.join({ challengeId: id, userId: uid, now: NOW });
    }
    // Nodes: r1m0 p1 v p4, r1m1 p2 v p3 (seed order).
    const mine1 = await service.getMine("p1");
    const mine2 = await service.getMine("p2");
    const row1 = mine1.challenges.find((c) => c.id === id);
    const row2 = mine2.challenges.find((c) => c.id === id);
    check("B1 each player is offered THEIR node's match",
        row1.canEnter && row2.canEnter &&
        row1.viewerMatchId !== row2.viewerMatchId);
    for (const uid of ["p1", "p4", "p2", "p3"]) {
        await service.enterTable({ challengeId: id, userId: uid, now: NOW });
    }
    const semi1 = await service.recordMatchResult({
        matchId: row1.viewerMatchId, winnerId: "p1", now: NOW });
    check("B2 semi result advances p1, cup not complete",
        semi1.ok && semi1.challenge.status === "PLAYING");
    const semi2 = await service.recordMatchResult({
        matchId: row2.viewerMatchId, winnerId: "p2", now: NOW });
    check("B3 second semi creates the final table",
        semi2.ok && Boolean(semi2.challenge.currentMatchId) &&
        semi2.challenge.currentMatchId !== row1.viewerMatchId &&
        semi2.challenge.currentMatchId !== row2.viewerMatchId);
    const mineF = await service.getMine("p1");
    const rowF = mineF.challenges.find((c) => c.id === id);
    check("B4 finalist canEnter the final; eliminated cannot",
        rowF.canEnter === true &&
        rowF.viewerMatchId === semi2.challenge.currentMatchId);
    const elim = await service.enterTable({
        challengeId: id, userId: "p4", now: NOW });
    check("B5 eliminated player has no table to enter",
        !elim.ok && elim.reason === "NOT_READY");
    await service.enterTable({ challengeId: id, userId: "p1", now: NOW });
    await service.enterTable({ challengeId: id, userId: "p2", now: NOW });
    const fin = await service.recordMatchResult({
        matchId: semi2.challenge.currentMatchId,
        winnerId: "p1", now: NOW });
    check("B6 final completes the cup, champion p1 paid 15.2",
        fin.ok && fin.challenge.status === "COMPLETED" &&
        fin.champion === "p1" &&
        store.wallets.get("p1").available === 15200000,
        `got ${store.wallets.get("p1").available}`);
    const again = await service.recordMatchResult({
        matchId: semi2.challenge.currentMatchId,
        winnerId: "p1", now: NOW });
    check("B7 final replay idempotent",
        again.ok && again.idempotent === true &&
        store.wallets.get("p1").available === 15200000);
}

// ---- king streak through engine results ----
section("king: streak + fee-back bonus at streak >= 2");
{
    const { store, service } = setup(["p1", "p2", "p3"]);
    const { id, joined } = await duel(service, "p1", "p2", "KING");
    await service.enterTable({ challengeId: id, userId: "p1", now: NOW });
    await service.enterTable({ challengeId: id, userId: "p2", now: NOW });
    const first = await service.recordMatchResult({
        matchId: joined.challenge.currentMatchId,
        winnerId: "p1", now: NOW });
    check("K1 champion wins streak 1, challenge re-opens",
        first.ok && first.streak === 1 &&
        first.challenge.status === "OPEN" &&
        first.challenge.championId === "p1");
    const joined2 = await service.join({
        challengeId: id, userId: "p3", now: NOW });
    check("K2 challenger fills the defence, new match",
        joined2.ok && joined2.challenge.status === "IN_PROGRESS" &&
        joined2.challenge.currentMatchId !==
            joined.challenge.currentMatchId);
    await service.enterTable({ challengeId: id, userId: "p1", now: NOW });
    await service.enterTable({ challengeId: id, userId: "p3", now: NOW });
    const second = await service.recordMatchResult({
        matchId: joined2.challenge.currentMatchId,
        winnerId: "p1", now: NOW });
    check("K3 streak 2 with full-pot fee-back bonus",
        second.ok && second.streak === 2,
        JSON.stringify(second));
    // 10 -2 +3.6 (streak1) -2 re-lock -2 defence fee is the
    // re-locked one; streak2 pays full 4 pot, then re-locks 2:
    // 8 +3.6 = 11.6 avail after first + re-lock... exact:
    // start 10, lock 2 -> 8; win 3.6 -> 11.6; re-lock 2 -> 9.6;
    // defence win full pot 4 -> 13.6; re-lock 2 -> 11.6 avail,
    // 2 locked for the next defence.
    check("K4 champion balance exact (11.6 avail / 2 locked)",
        store.wallets.get("p1").available === 11600000 &&
        store.wallets.get("p1").locked === 2 * U,
        `avail ${store.wallets.get("p1").available} ` +
        `locked ${store.wallets.get("p1").locked}`);
}

// ---- IN_PROGRESS expiry sweep ----
section("expiry sweep: IN_PROGRESS never locks escrow forever");
{
    // Single-absent: present player wins by forfeit.
    const { store, service } = setup(["p1", "p2"]);
    const { id } = await duel(service);
    await service.enterTable({ challengeId: id, userId: "p1", now: NOW });
    const early = await service.expireSweep({ now: NOW + 60_000 });
    check("E1 sweep before deadline leaves it alone",
        early.resolved.length === 0 &&
        store.wallets.get("p1").locked === 2 * U);
    const swept = await service.expireSweep({ now: NOW + 121_000 });
    check("E2 sweep past deadline resolves single-absent forfeit",
        swept.resolved.includes(id));
    check("E3 present player paid pot-10%, nothing locked",
        store.wallets.get("p1").available === 11600000 &&
        store.wallets.get("p1").locked === 0 &&
        store.wallets.get("p2").locked === 0);
}
{
    // Both-absent: void + full refund.
    const { store, service } = setup(["p1", "p2"]);
    const { id } = await duel(service);
    const swept = await service.expireSweep({ now: NOW + 121_000 });
    check("E4 both-absent sweep resolves",
        swept.resolved.includes(id));
    check("E5 both refunded in full, nothing locked",
        store.wallets.get("p1").available === 10 * U &&
        store.wallets.get("p2").available === 10 * U &&
        store.wallets.get("p1").locked === 0 &&
        store.wallets.get("p2").locked === 0);
    const mine = await service.getMine("p1");
    check("E6 challenge is CANCELLED, not stuck IN_PROGRESS",
        mine.challenges.find((c) => c.id === id).status ===
            "CANCELLED");
}
{
    // Both entered but never readied (match WAITING): void
    // after the second window, refund both.
    const { store, service } = setup(["p1", "p2"]);
    const { id } = await duel(service);
    await service.enterTable({ challengeId: id, userId: "p1", now: NOW });
    await service.enterTable({ challengeId: id, userId: "p2", now: NOW });
    const swept = await service.expireSweep({ now: NOW + 241_000 });
    check("E7 both-entered-never-readied sweep resolves",
        swept.resolved.includes(id));
    check("E8 both refunded, escrow released",
        store.wallets.get("p1").available === 10 * U &&
        store.wallets.get("p2").available === 10 * U &&
        store.wallets.get("p1").locked === 0);
}
{
    // Bracket later-round no-show: final pairing, one absent.
    const { store, service } = setup(["p1", "p2", "p3", "p4"]);
    const created = await service.create({
        creatorId: "p1", category: CATEGORIES.BRACKET,
        entryFeeUnits: 2 * U, size: 4, now: NOW });
    const id = created.challenge.id;
    for (const uid of ["p2", "p3", "p4"]) {
        await service.join({ challengeId: id, userId: uid, now: NOW });
    }
    for (const uid of ["p1", "p4", "p2", "p3"]) {
        await service.enterTable({ challengeId: id, userId: uid, now: NOW });
    }
    await service.recordResult({ challengeId: id, winnerId: "p1",
        reporterId: "p1", bracketMatchId: "r1m0", now: NOW });
    const semi2 = await service.recordResult({
        challengeId: id, winnerId: "p2", reporterId: "p2",
        bracketMatchId: "r1m1", now: NOW });
    check("E9 final table created with fresh window",
        semi2.ok && Boolean(semi2.challenge.currentMatchId));
    // Only p1 enters the final; p2 no-shows the FINAL (a
    // later round the old round-1-only sweep could not see).
    await service.enterTable({
        challengeId: id, userId: "p1", now: NOW + 1_000 });
    const swept = await service.expireSweep({ now: NOW + 122_000 });
    check("E10 final-round no-show sweep resolves the cup",
        swept.resolved.includes(id));
    const mine = await service.getMine("p1");
    const row = mine.challenges.find((c) => c.id === id);
    check("E11 present finalist is champion, paid full cup 15.2",
        row.status === "COMPLETED" && row.winnerId === "p1" &&
        store.wallets.get("p1").available === 15200000,
        `status ${row.status} avail ${store.wallets.get("p1").available}`);
}

console.log(`\n  ${passed} passed, ${failed} failed\n`);
process.exitCode = failed === 0 ? 0 : 1;
