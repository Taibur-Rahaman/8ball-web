// ============================================================
// AUDIT FIX BATCH 2 (2026-12-15)
// ============================================================
//
// Three audit findings, each pinned here:
//
//  1. Drills coin-farming: complete() enforced no endsAt
//     expiry, no sanity caps, no cooldown and no daily cap,
//     so self-reported counts farmed 50 Coins per pass and
//     poisoned the skill feed at the same rate.
//  2. The practice-online 0-fee queue was blocked by the
//     real-money compliance gate, which ran before the fee
//     check in the matchmaking:join socket handler.
//  3. Matchmaking join refusals (auto-match off, insufficient
//     balance, partner bot-fill-only) were flattened to
//     SERVER_ERROR by the socket catch.
//
// Drill and client-mapper behaviour is exercised directly.
// The socket handler itself needs a live server + database
// (MatchmakingErrorPayloadTest drives the real insufficient-
// balance payload end to end), so the handler wiring - the
// 0-fee exemption and the refusal-code allowlist - is pinned
// here as source, the Workstream5Test pattern.
//
// Run: node server/tests/AuditFixBatch2Test.js

import { readFileSync } from "node:fs";
import DrillService, {
    DRILL_DURATION_MS,
    DRILL_COMPLETE_GRACE_MS,
    DRILL_COOLDOWN_MS,
    DRILL_DAILY_COIN_CAP,
    DRILL_MAX_ATTEMPTS,
    DRILL_PASS_REWARD_COINS
} from "../services/DrillService.js";
import { searchFailureKey }
    from "../../src/game3d/ui/AppShell.js";
import { FEEDBACK } from "../../src/game3d/ui/Feedback.js";

let passed = 0;
let failed = 0;

function check(name, cond, detail = "") {
    if (cond) {
        passed += 1;
        console.log(`  PASS  ${name}`);
    } else {
        failed += 1;
        console.log(
            `  FAIL  ${name}${detail ? "  -> " + detail : ""}`);
    }
}

function section(t) {
    console.log(`\n  -- ${t} --`);
}

const read = (p) => readFileSync(new URL(p, import.meta.url), "utf8");

/** In-memory Coins grant handle with the ledger's shape. */
function fakeCoins() {
    return {
        grants: [],
        balances: new Map(),
        async grant(userId, amount) {
            this.grants.push({ userId, amount });
            const balance = (this.balances.get(userId) || 0) + amount;
            this.balances.set(userId, balance);
            return { ok: true, balance };
        }
    };
}

const PASSING = { attempts: 10, pots: 8, keptTurn: 6 };

console.log("\nAUDIT FIX BATCH 2\n");

// ============================================================
section("A. drills: endsAt expiry is enforced");
// ============================================================

{
    let now = Date.UTC(2026, 11, 15, 12, 0, 0);
    const coins = fakeCoins();
    const feedSeen = [];
    const drills = new DrillService({
        coins,
        now: () => now,
        onFeedRecord: (r) => feedSeen.push(r)
    });

    const started = drills.start("u1", "long-pot");
    now += DRILL_DURATION_MS + DRILL_COMPLETE_GRACE_MS + 1;
    const expired = await drills.complete(
        started.drill.drillId, "u1", PASSING);
    check("A1 completing after endsAt + grace is DRILL_EXPIRED",
        expired.ok === false && expired.error === "DRILL_EXPIRED",
        JSON.stringify(expired));
    check("A2 an expired drill pays nothing and feeds nothing",
        coins.grants.length === 0 && drills.feedRecords().length === 0 &&
        feedSeen.length === 0);

    // The expired drill was consumed: a retry finds nothing,
    // and the player is not locked out of starting again.
    check("A3 the expired drill is consumed",
        (await drills.complete(started.drill.drillId, "u1", PASSING))
            .error === "DRILL_NOT_FOUND");
    const again = drills.start("u1", "long-pot");
    check("A4 the player can start a fresh drill after expiry",
        again.ok === true, JSON.stringify(again));

    // Inside the grace window the completion still counts
    // (network/clock slack at the timer's end).
    now = again.drill.endsAt + DRILL_COMPLETE_GRACE_MS - 1;
    const inGrace = await drills.complete(
        again.drill.drillId, "u1", PASSING);
    check("A5 completing inside the grace window still scores/pays",
        inGrace.ok && inGrace.passed &&
        inGrace.rewardCoins === DRILL_PASS_REWARD_COINS,
        JSON.stringify(inGrace));

    // An abandoned expired drill does not hold the slot.
    now += DRILL_COOLDOWN_MS + 1;
    const abandoned = drills.start("u1", "break");
    now = abandoned.drill.endsAt + DRILL_COMPLETE_GRACE_MS + 1;
    const freed = drills.start("u1", "safety");
    check("A6 starting after an abandoned drill expired frees the slot",
        freed.ok === true, JSON.stringify(freed));
}

// ============================================================
section("B. drills: sanity caps on self-reported counts");
// ============================================================

{
    let now = Date.UTC(2026, 11, 15, 12, 0, 0);
    const coins = fakeCoins();
    const drills = new DrillService({ coins, now: () => now });
    let seq = 0;
    const freshUser = () => `cap-${++seq}`;

    async function attempt(kind, results) {
        const user = freshUser();
        const started = drills.start(user, kind);
        return drills.complete(started.drill.drillId, user, results);
    }

    const clamped = await attempt("long-pot",
        { attempts: 10, pots: 99, keptTurn: 10 });
    check("B1 pots > attempts is clamped to attempts, never above",
        clamped.ok && clamped.score === 100 &&
        drills.feedRecords().at(-1).pots === 10,
        JSON.stringify(clamped));

    const breakClamped = await attempt("break",
        { attempts: 5, pots: 12 });
    check("B2 break pots (balls) clamp to attempts in score and feed",
        breakClamped.ok && breakClamped.score === 100 &&
        drills.feedRecords().at(-1).pots === 5,
        JSON.stringify(breakClamped));

    const absurd = await attempt("long-pot",
        { attempts: 100_000, pots: 100_000, keptTurn: 0 });
    check("B3 absurd attempts are refused whole (INVALID_RESULTS)",
        absurd.ok === false && absurd.error === "INVALID_RESULTS",
        JSON.stringify(absurd));

    const overCap = await attempt("long-pot",
        { attempts: DRILL_MAX_ATTEMPTS + 1, pots: 0, keptTurn: 0 });
    check("B4 attempts above the cap are refused",
        overCap.ok === false && overCap.error === "INVALID_RESULTS");

    for (const [label, results] of [
        ["negative", { attempts: -1, pots: 0 }],
        ["fractional", { attempts: 10.5, pots: 5 }],
        ["string", { attempts: "10", pots: 5 }],
        ["keptTurn > pots", { attempts: 10, pots: 5, keptTurn: 9 }],
        ["successful > attempts",
            { attempts: 4, successful: 9 }]
    ]) {
        const kind = label === "successful > attempts"
            ? "safety" : "long-pot";
        const refused = await attempt(kind, results);
        check(`B5 ${label} counts are refused`,
            refused.ok === false &&
            refused.error === "INVALID_RESULTS",
            JSON.stringify(refused));
    }

    check("B6 refused reports paid nothing and fed nothing",
        coins.grants.length === 2 &&
        drills.feedRecords().length === 2,
        `grants=${coins.grants.length} ` +
        `feed=${drills.feedRecords().length}`);

    const tiny = await attempt("long-pot",
        { attempts: 1, pots: 1, keptTurn: 1 });
    check("B7 1/1 scores but cannot pass or pay (minimum attempts)",
        tiny.ok && tiny.score === 100 && tiny.passed === false &&
        tiny.rewardCoins === 0, JSON.stringify(tiny));
}

// ============================================================
section("C. drills: per-user cooldown + daily Coins cap");
// ============================================================

{
    let now = Date.UTC(2026, 11, 15, 12, 0, 0);
    const coins = fakeCoins();
    const drills = new DrillService({ coins, now: () => now });

    const first = drills.start("u1", "long-pot");
    await drills.complete(first.drill.drillId, "u1", PASSING);

    const tooSoon = drills.start("u1", "long-pot");
    check("C1 an immediate restart is DRILL_COOLDOWN with a wait",
        tooSoon.ok === false && tooSoon.error === "DRILL_COOLDOWN" &&
        tooSoon.retryAfterMs > 0 &&
        tooSoon.retryAfterMs <= DRILL_COOLDOWN_MS,
        JSON.stringify(tooSoon));
    check("C2 the cooldown is per-user, not global",
        drills.start("u2", "long-pot").ok === true);

    now += DRILL_COOLDOWN_MS;
    check("C3 after the cooldown the player can start again",
        drills.start("u1", "long-pot").ok === true);

    // Daily cap: DRILL_DAILY_COIN_CAP / reward passes pay,
    // the next pass the same UTC day pays 0 and says so.
    const capCoins = fakeCoins();
    let capNow = Date.UTC(2026, 11, 15, 12, 0, 0);
    const capDrills = new DrillService({
        coins: capCoins, now: () => capNow
    });
    const payingPasses =
        DRILL_DAILY_COIN_CAP / DRILL_PASS_REWARD_COINS;
    let last = null;
    for (let i = 0; i < payingPasses + 1; i += 1) {
        const s = capDrills.start("farmer", "long-pot");
        last = await capDrills.complete(
            s.drill.drillId, "farmer", PASSING);
        capNow += DRILL_COOLDOWN_MS + 1;
    }
    check("C4 drill Coins stop at the daily cap",
        capCoins.balances.get("farmer") === DRILL_DAILY_COIN_CAP,
        String(capCoins.balances.get("farmer")));
    check("C5 the capped pass still scores/passes, pays 0, says so",
        last.ok && last.passed && last.rewardCoins === 0 &&
        last.dailyCapReached === true, JSON.stringify(last));

    capNow = Date.UTC(2026, 11, 16, 0, 1, 0);
    const nextDay = capDrills.start("farmer", "long-pot");
    const nextDone = await capDrills.complete(
        nextDay.drill.drillId, "farmer", PASSING);
    check("C6 the cap resets on the next UTC day",
        nextDone.rewardCoins === DRILL_PASS_REWARD_COINS &&
        nextDone.dailyCapReached === false,
        JSON.stringify(nextDone));
}

// ============================================================
section("D. 0-fee practice exempt from the compliance gate");
// ============================================================

{
    const server = read("../server.js");
    const joinAt = server.indexOf('"matchmaking:join"');
    const joinBody = server.slice(joinAt, joinAt + 12_000);

    check("D1 the join handler was found", joinAt > 0);
    check("D2 eligibility runs only for a non-zero entry fee",
        /if \(entryFee !== 0\) \{[\s\S]{0,600}requireRealMoneyEligibility/
            .test(joinBody));
    check("D3 the compliance refusal still exists for paid joins",
        joinBody.includes("COMPLIANCE_NOT_AVAILABLE"));
    check("D4 the fee allowlist still refuses non-zero bad fees, " +
        "with 0 as its one exception",
        /entryFee !== 0 && !isAllowedEntryFee\(entryFee\)/
            .test(joinBody));
    check("D5 the exemption is strict: a string \"0\" is not exempt " +
        "(the guard is !== 0, not a truthiness check)",
        !/if \(entryFee\) \{[\s\S]{0,600}requireRealMoneyEligibility/
            .test(joinBody));
}

// ============================================================
section("E. join refusals keep stable codes end to end");
// ============================================================

{
    const server = read("../server.js");
    const matchmaking = read("../services/MatchmakingService.js");
    const matchService = read("../services/MatchService.js");

    check("E1 auto-match-off throws code AUTO_MATCH_OFF",
        /code:\s*"AUTO_MATCH_OFF"/.test(matchmaking));
    check("E2 partner bot-fill-only throws code BOT_FILL_ONLY",
        /code:\s*"BOT_FILL_ONLY"/.test(matchmaking));
    check("E3 insufficient balance throws code INSUFFICIENT_BALANCE",
        /code:\s*"INSUFFICIENT_BALANCE"/.test(matchService));
    check("E4 the socket catch passes only the three codes through",
        /joinRefusalCodes = \[\s*"AUTO_MATCH_OFF",\s*"INSUFFICIENT_BALANCE",\s*"BOT_FILL_ONLY"\s*\]/
            .test(server));
    check("E5 anything else still becomes SERVER_ERROR, and the " +
        "emit carries code+reason from one constant, no message",
        /joinRefusalCodes\.includes\(error\.code\)[\s\S]{0,200}"SERVER_ERROR"/
            .test(server) &&
        /code: refusalCode,\s*reason: refusalCode/.test(server));

    for (const code of [
        "AUTO_MATCH_OFF", "INSUFFICIENT_BALANCE", "BOT_FILL_ONLY"
    ]) {
        check(`E6 client surfaces ${code} as itself`,
            searchFailureKey({ code, reason: code }) === code &&
            Boolean(FEEDBACK[code]) &&
            FEEDBACK[code].text !== FEEDBACK.SERVER_ERROR.text);
    }
    check("E7 an unknown code still degrades to SERVER_ERROR",
        searchFailureKey({ code: "23505", reason: "23505" }) ===
            "SERVER_ERROR");
}

console.log(`\n${passed} passed, ${failed} failed\n`);
process.exit(failed === 0 ? 0 : 1);
