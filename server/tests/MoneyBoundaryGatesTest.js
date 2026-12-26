// ============================================================
// MONEY-BOUNDARY GATES (launch P0, Lane 8 F1/F2, 2026-12-25)
// ============================================================
//
// F1: a paid challenge escrowed USDT with no compliance gate.
// F2: priced cue/board purchases debited the USDT wallet at
// the API while the UI said BUY - SOON. Both now call the
// same requireRealMoneyEligibility boundary as matchmaking,
// tournaments, deposit intents and withdrawals, and answer
// 503 COMPLIANCE_NOT_AVAILABLE while no compliance policy is
// configured (the production posture, and this suite's
// default - NODE_ENV is never development here).
//
// What must stay open, pinned below: 0-fee practice/friendly
// challenges (create, join, rematch), promo-balance
// purchases, Coins spends, free/earned/unknown shop items
// keeping their own verdicts, and non-escrowing challenge
// shapes keeping theirs (NOT_INVITED, NOT_COMPLETED).
//
// The shop routers get a sentinel db that records and throws
// on any touch: a gated purchase must refuse BEFORE the db,
// an ungated one must reach it. That is the whole assertion -
// no fake wallet is imitated here.
//
// Run: node server/tests/MoneyBoundaryGatesTest.js

process.env.ACCESS_TOKEN_SECRET ||= "test-dummy-secret-123";
process.env.REFRESH_TOKEN_SECRET ||= "test-dummy-refresh-123";
if (process.env.NODE_ENV === "development") {
    process.env.NODE_ENV = "test";
}

import "./support/severApplicationDatabase.js";

import { readFileSync } from "node:fs";
import express from "express";
import jwt from "jsonwebtoken";

import ChallengeService, {
    MemoryChallengeStore
} from "../services/ChallengeService.js";
import { UNITS_PER_USDT as U } from "../../src/shared/money.js";
import { MONEY_ACTION } from "../compliance/ComplianceModel.js";
import {
    __setPolicyForTests,
    __resetPolicyForTests,
    sandboxPolicy,
    policyOverrideInstalled
} from "../compliance/EligibilityService.js";

const { createChallengeRouter } =
    await import("../routes/challenge.routes.js");
const { createCuesRouter } =
    await import("../routes/cues.routes.js");
const { createRewardsRouter } =
    await import("../routes/rewards.routes.js");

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

const read = (rel) =>
    readFileSync(new URL(rel, import.meta.url), "utf8");

console.log("\nMONEY-BOUNDARY GATES (F1/F2)\n");

// ---- fixtures ----

const ALICE = "11111111-1111-4111-8111-111111111111";
const BOB = "22222222-2222-4222-8222-222222222222";
const CAROL = "33333333-3333-4333-8333-333333333333";

const store = new MemoryChallengeStore();
const service = new ChallengeService(store);
let net = 0;
function seed(id) {
    net += 1;
    store.seedPlayer(id, {
        available: 20 * U, rating: 1000,
        lastIp: `10.9.9.${net}`, lastUserAgent: `ua-${id.slice(0, 4)}`
    });
    return { ipAddress: `10.9.9.${net}`,
        userAgent: `ua-${id.slice(0, 4)}` };
}
const aNet = seed(ALICE);
const bNet = seed(BOB);
seed(CAROL);
store.seedFriendship(ALICE, BOB);
const bal = (id) => store.wallets.get(id).available;
const locked = (id) => store.wallets.get(id).locked;

// Sentinel db for the shop routers: any touch is recorded
// and refused, so "reached the service" is observable
// without imitating a wallet.
let dbTouches = 0;
const sentinelDb = {
    async connect() {
        dbTouches += 1;
        throw new Error("sentinel db: no wallet here");
    },
    async query() {
        dbTouches += 1;
        throw new Error("sentinel db: no wallet here");
    }
};

const app = express();
app.use(express.json());
app.use("/api/challenges", createChallengeRouter({ service }));
app.use("/api/cues", createCuesRouter({ db: sentinelDb }));
app.use("/api/rewards", createRewardsRouter({ db: sentinelDb }));
const server = app.listen(0);
await new Promise((r) => server.once("listening", r));
const base = `http://127.0.0.1:${server.address().port}`;
const tokenFor = (id) => jwt.sign({ sub: id, username: id },
    process.env.ACCESS_TOKEN_SECRET,
    { expiresIn: "5m", issuer: "8ball-platform" });
let ipN = 100;
async function call(id, method, path, body) {
    ipN += 1;
    const res = await fetch(`${base}${path}`, {
        method,
        headers: {
            "Content-Type": "application/json",
            ...(id ? { Authorization: `Bearer ${tokenFor(id)}` } : {}),
            "X-Forwarded-For": `10.8.9.${ipN}`,
            "User-Agent": `ua-gate-${ipN}`
        },
        body: body === undefined ? undefined : JSON.stringify(body)
    });
    return { status: res.status,
        body: await res.json().catch(() => null) };
}
const isCompliance503 = (r) => r.status === 503 &&
    r.body && r.body.success === false &&
    r.body.error === "COMPLIANCE_NOT_AVAILABLE" &&
    Array.isArray(r.body.reasons) && r.body.reasons.length > 0;

try {

    check("A0 no test policy installed: the refusing " +
        "production posture decides",
        policyOverrideInstalled() === false);
    check("A0b both new actions are named on the boundary",
        MONEY_ACTION.CHALLENGE_ENTRY === "CHALLENGE_ENTRY" &&
        MONEY_ACTION.SHOP_PURCHASE === "SHOP_PURCHASE");

    // ---- F1: paid challenge create/join/rematch refuse ----

    section("F1 paid challenges refuse, escrow nothing");

    const paidCreate = await call(ALICE, "POST", "/api/challenges", {
        category: "DUEL", entryFeeUnits: 2 * U });
    check("F1.1 paid create -> 503 COMPLIANCE_NOT_AVAILABLE",
        isCompliance503(paidCreate), JSON.stringify(paidCreate));
    check("F1.2 refused create escrowed nothing, listed nothing",
        bal(ALICE) === 20 * U && locked(ALICE) === 0 &&
        (await service.getBoard(ALICE)).challenges.length === 0);

    // A paid challenge that already exists (seeded through
    // the service, as one created before the gate would):
    // joining it must refuse at the route, before escrow.
    const seededPaid = await service.create({
        creatorId: ALICE, category: "DUEL",
        entryFeeUnits: 2 * U, ...aNet, now: Date.now() });
    check("F1.3 fixture: paid challenge exists, creator escrowed",
        seededPaid.ok && locked(ALICE) === 2 * U);
    const paidId = seededPaid.challenge.id;

    const paidJoin = await call(BOB, "POST",
        `/api/challenges/${paidId}/join`);
    check("F1.4 paid join -> 503 COMPLIANCE_NOT_AVAILABLE",
        isCompliance503(paidJoin), JSON.stringify(paidJoin));
    check("F1.5 refused join escrowed nothing for the joiner",
        bal(BOB) === 20 * U && locked(BOB) === 0);

    // Complete it through the service, then rematch at the
    // route: a fresh paid escrow, so it refuses too.
    await service.join({ challengeId: paidId, userId: BOB,
        ...bNet, now: Date.now() });
    await service.enterTable({ challengeId: paidId, userId: ALICE });
    await service.enterTable({ challengeId: paidId, userId: BOB });
    const settled = await service.recordResult({
        challengeId: paidId, winnerId: BOB, reporterId: ALICE });
    check("F1.6 fixture: paid duel completed and settled",
        settled.ok && settled.challenge.status === "COMPLETED" &&
        locked(ALICE) === 0 && locked(BOB) === 0);
    const bobAfterSettle = bal(BOB);
    const paidRematch = await call(BOB, "POST",
        `/api/challenges/${paidId}/rematch`);
    check("F1.7 paid rematch -> 503 COMPLIANCE_NOT_AVAILABLE",
        isCompliance503(paidRematch), JSON.stringify(paidRematch));
    check("F1.8 refused rematch escrowed nothing",
        bal(BOB) === bobAfterSettle && locked(BOB) === 0);

    // Non-escrowing shapes keep the service verdict, not 503.
    const privatePaid = await service.create({
        creatorId: ALICE, category: "DUEL",
        entryFeeUnits: 2 * U, invitedUserId: BOB,
        ...aNet, now: Date.now() });
    const strangerJoin = await call(CAROL, "POST",
        `/api/challenges/${privatePaid.challenge.id}/join`);
    check("F1.9 non-invitee paid join keeps 403 NOT_INVITED",
        strangerJoin.status === 403 &&
        strangerJoin.body.error === "NOT_INVITED",
        JSON.stringify(strangerJoin));
    const earlyRematch = await call(ALICE, "POST",
        `/api/challenges/${privatePaid.challenge.id}/rematch`);
    check("F1.10 rematch before completion keeps NOT_COMPLETED",
        earlyRematch.status === 409 &&
        earlyRematch.body.error === "NOT_COMPLETED",
        JSON.stringify(earlyRematch));
    await service.cancel({
        challengeId: privatePaid.challenge.id, userId: ALICE });

    // ---- F1: 0-fee practice/friendly stays open ----

    section("F1 0-fee practice stays open");

    const freeCreate = await call(ALICE, "POST", "/api/challenges", {
        category: "PRACTICE", entryFeeUnits: 0, invitedUserId: BOB });
    check("F1.11 0-fee friendly create -> 200",
        freeCreate.status === 200 &&
        freeCreate.body.success === true &&
        freeCreate.body.challenge.entryFeeUnits === 0,
        JSON.stringify(freeCreate));
    const freeId = freeCreate.body.challenge.id;
    const freeJoin = await call(BOB, "POST",
        `/api/challenges/${freeId}/join`);
    check("F1.12 0-fee join -> 200, no escrow either side",
        freeJoin.status === 200 && freeJoin.body.success === true &&
        locked(ALICE) === 0 && locked(BOB) === 0,
        JSON.stringify(freeJoin));
    await service.enterTable({ challengeId: freeId, userId: ALICE });
    await service.enterTable({ challengeId: freeId, userId: BOB });
    await service.recordResult({
        challengeId: freeId, winnerId: ALICE, reporterId: BOB });
    const freeRematch = await call(ALICE, "POST",
        `/api/challenges/${freeId}/rematch`);
    check("F1.13 0-fee rematch -> 200",
        freeRematch.status === 200 &&
        freeRematch.body.success === true &&
        freeRematch.body.challenge.entryFeeUnits === 0,
        JSON.stringify(freeRematch));

    // ---- F2: USDT shop purchases refuse before the wallet ----

    section("F2 USDT shop purchases refuse, promo/coins open");

    dbTouches = 0;
    const cueBuy = await call(ALICE, "POST",
        "/api/cues/midnight/purchase");
    check("F2.1 priced cue purchase -> 503 COMPLIANCE_NOT_AVAILABLE",
        isCompliance503(cueBuy), JSON.stringify(cueBuy));
    check("F2.2 gated cue purchase never touched the wallet db",
        dbTouches === 0, `touches=${dbTouches}`);

    const boardBuy = await call(ALICE, "POST",
        "/api/rewards/boards/walnut/purchase");
    check("F2.3 priced board purchase -> 503 COMPLIANCE_NOT_AVAILABLE",
        isCompliance503(boardBuy), JSON.stringify(boardBuy));
    check("F2.4 gated board purchase never touched the wallet db",
        dbTouches === 0, `touches=${dbTouches}`);

    // Free / earned / unknown keep their own verdicts.
    const freeCue = await call(ALICE, "POST",
        "/api/cues/classic/purchase");
    check("F2.5 free cue keeps 409 ALREADY_OWNED, ungated",
        freeCue.status === 409 &&
        freeCue.body.error === "ALREADY_OWNED" && dbTouches === 0,
        JSON.stringify(freeCue));
    const earnedCue = await call(ALICE, "POST",
        "/api/cues/streak-7/purchase");
    check("F2.6 earned cue keeps 409 NOT_FOR_SALE, ungated",
        earnedCue.status === 409 &&
        earnedCue.body.error === "NOT_FOR_SALE",
        JSON.stringify(earnedCue));
    const unknownCue = await call(ALICE, "POST",
        "/api/cues/nope/purchase");
    check("F2.7 unknown cue keeps 404, ungated",
        unknownCue.status === 404 &&
        unknownCue.body.error === "UNKNOWN_SKIN",
        JSON.stringify(unknownCue));
    const freeBoard = await call(ALICE, "POST",
        "/api/rewards/boards/classic-green/purchase");
    check("F2.8 free board keeps 409 ALREADY_OWNED, ungated",
        freeBoard.status === 409 &&
        freeBoard.body.error === "ALREADY_OWNED" && dbTouches === 0,
        JSON.stringify(freeBoard));
    const unknownBoard = await call(ALICE, "POST",
        "/api/rewards/boards/nope/purchase");
    check("F2.9 unknown board keeps 404, ungated",
        unknownBoard.status === 404 &&
        unknownBoard.body.error === "UNKNOWN_DESIGN",
        JSON.stringify(unknownBoard));

    // Promo paths reach the service (sentinel db), they are
    // not compliance-refused: promo balance is not real money.
    const cuePromo = await call(ALICE, "POST",
        "/api/cues/midnight/purchase-promo");
    check("F2.10 promo cue purchase is NOT compliance-gated " +
        "(reaches the service/db)",
        cuePromo.body.error !== "COMPLIANCE_NOT_AVAILABLE" &&
        dbTouches > 0, JSON.stringify(cuePromo));
    const touchesAfterCuePromo = dbTouches;
    const boardPromo = await call(ALICE, "POST",
        "/api/rewards/boards/walnut/purchase-promo");
    check("F2.11 promo board purchase is NOT compliance-gated",
        boardPromo.body.error !== "COMPLIANCE_NOT_AVAILABLE" &&
        dbTouches > touchesAfterCuePromo,
        JSON.stringify(boardPromo));

    // Coins paths likewise.
    const badCoinUse = await call(ALICE, "POST",
        "/api/rewards/coins/spend", { use: "NOPE" });
    check("F2.12 coins spend keeps its own 400 INVALID_USE",
        badCoinUse.status === 400 &&
        badCoinUse.body.error === "INVALID_USE",
        JSON.stringify(badCoinUse));
    const touchesBeforeCoins = dbTouches;
    const coinSpend = await call(ALICE, "POST",
        "/api/rewards/coins/spend", { use: "PRACTICE_ENTRY" });
    check("F2.13 valid coins spend is NOT compliance-gated " +
        "(reaches the service/db)",
        coinSpend.body.error !== "COMPLIANCE_NOT_AVAILABLE" &&
        dbTouches > touchesBeforeCoins,
        JSON.stringify(coinSpend));

    // Unauthenticated still refuses as unauthenticated first.
    const anon = await call(null, "POST",
        "/api/cues/midnight/purchase");
    check("F2.14 no token -> 401 before any gate",
        anon.status === 401, JSON.stringify(anon));

    // ---- eligible: the same routes open ----

    section("eligible policy opens the same routes");

    __setPolicyForTests(
        sandboxPolicy({ NODE_ENV: "development" }));
    try {
        const openCreate = await call(ALICE, "POST",
            "/api/challenges",
            { category: "DUEL", entryFeeUnits: 2 * U });
        check("E1 eligible paid create -> 200 and escrows",
            openCreate.status === 200 &&
            openCreate.body.success === true &&
            locked(ALICE) === 2 * U,
            JSON.stringify(openCreate));
        await service.cancel({
            challengeId: openCreate.body.challenge.id,
            userId: ALICE });

        dbTouches = 0;
        const openCue = await call(ALICE, "POST",
            "/api/cues/midnight/purchase");
        check("E2 eligible cue purchase passes the gate " +
            "(reaches the wallet db)",
            openCue.body.error !== "COMPLIANCE_NOT_AVAILABLE" &&
            dbTouches > 0, JSON.stringify(openCue));
        const touchesAfterOpenCue = dbTouches;
        const openBoard = await call(ALICE, "POST",
            "/api/rewards/boards/walnut/purchase");
        check("E3 eligible board purchase passes the gate",
            openBoard.body.error !== "COMPLIANCE_NOT_AVAILABLE" &&
            dbTouches > touchesAfterOpenCue,
            JSON.stringify(openBoard));
    } finally {
        __resetPolicyForTests();
    }

    const refusedAgain = await call(ALICE, "POST", "/api/challenges", {
        category: "DUEL", entryFeeUnits: 2 * U });
    check("E4 policy reset: paid create refuses again, no leak",
        isCompliance503(refusedAgain) &&
        policyOverrideInstalled() === false,
        JSON.stringify(refusedAgain));

    // ---- UI / doc consistency ----

    section("UI BUY - SOON and DEPLOYMENT.md agree");

    const cueShop = read("../../src/game3d/ui/CueShop.js");
    check("U1 cue shop BUY - SOON opens preview only, " +
        "sheet confirm disabled while purchases off",
        cueShop.includes("BUY \\u00b7 SOON") &&
        cueShop.includes("data-soon-preview") &&
        /buy\.disabled = this\.busy \|\| previewOnly/.test(cueShop));
    const shopView = read("../../src/game3d/ui/ShopView.js");
    check("U2 board shop still shows BUY - SOON, disabled, " +
        "while deposit rails are closed",
        shopView.includes("BUY \\u00b7 SOON") &&
        /buy\.disabled = this\.busy \|\| !railsOpen/.test(shopView));

    const deployment = read("../../DEPLOYMENT.md");
    check("U3 DEPLOYMENT.md names the compliance 503, not " +
        "the stale WITHDRAWALS_UNAVAILABLE mechanism",
        deployment.includes("COMPLIANCE_NOT_AVAILABLE") &&
        deployment.includes("WITHDRAWAL_SEND_IMPLEMENTED = true") &&
        !/answers \*\*503\n`WITHDRAWALS_UNAVAILABLE`\*\*/
            .test(deployment));

} finally {
    __resetPolicyForTests();
    await new Promise((resolve) => server.close(resolve));
}

console.log(
    `\nMONEY-BOUNDARY GATES: ${passed} passed, ${failed} failed\n`);
process.exit(failed === 0 ? 0 : 1);
