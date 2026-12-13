// ============================================================
// BOT AUDIT LOG + SCHEDULER (WS3, 2026-12-12) — plan §7 / §10
// ============================================================
//
// Server-side only: the audit log is never shown to players and
// no route serves it; the scheduler decides when a bot may fill
// a lobby (off-peak / low-liquidity first, peak prefers real
// players).
//
//   A  audit log records a full bot match entry
//   B  bad entries are refused, never half-recorded
//   C  rolling player win rate, overall and filtered
//   D  summary totals for the internal dashboard
//   E  scheduler: off-peak fills, peak prefers real players
//   F  assignment: hidden point -> band -> level (botAssignment)
//   G  creation/result lifecycle (2026-12-13, bot matchmaking):
//      recordCreation at the fill, recordResult at the finish,
//      and a CREATED entry is a match still being played — never
//      a loss in the rolling rate or the summary
//
// Run: node server/tests/BotAuditTest.js

import { createBotAuditLog, BOT_AUDIT_MAX_ENTRIES } from "../bots/botAuditLog.js";
import { shouldFillWithBot, isPeakHour } from "../bots/botScheduler.js";
import { assignBotForPlayer, BOT_MATCH_DISCLOSURE } from "../bots/botAssignment.js";
import { stakeBandFor } from "../services/SkillPointService.js";

let passed = 0, failed = 0;
function check(label, ok, detail = "") {
    if (ok) { passed += 1; console.log("  PASS ", label); }
    else { failed += 1; console.log("  FAIL ", label, detail ? `- ${detail}` : ""); }
}

function entry(overrides = {}) {
    return {
        matchId: "m-1", botId: "bot-aggressive-gold-7", botPersona: "AGGRESSIVE",
        hiddenPointBand: "GOLD", aiLevel: "HARD", stake: 10, stakeBand: "SILVER",
        result: "BOT_WIN", assignmentSource: "hidden-point", playerId: "p-1",
        ...overrides
    };
}

console.log("\nBOT AUDIT LOG + SCHEDULER\n");

// ============================================================
console.log("  -- A. audit log records --");
// ============================================================

{
    const log = createBotAuditLog({ now: () => "2026-12-12T10:00:00.000Z" });
    const r1 = log.record(entry({ matchId: "m-1", result: "BOT_WIN" }));
    const r2 = log.record(entry({ matchId: "m-2", result: "PLAYER_WIN", botPersona: "SAFE" }));
    check("A1 two valid entries record successfully, sequenced",
        r1.ok === true && r1.seq === 1 && r2.ok === true && r2.seq === 2 && log.count() === 2);

    const recent = log.recent(2);
    check("A2 recent() returns newest first with persona, band, level, stake and result",
        recent[0].matchId === "m-2" && recent[0].botPersona === "SAFE" &&
        recent[0].hiddenPointBand === "GOLD" && recent[0].aiLevel === "HARD" &&
        recent[0].stake === 10 && recent[0].result === "PLAYER_WIN" &&
        recent[1].matchId === "m-1");

    check("A3 a recorded entry carries its timestamp and assignment source",
        recent[0].at === "2026-12-12T10:00:00.000Z" && recent[0].assignmentSource === "hidden-point");
}

// ============================================================
console.log("  -- B. bad entries refused --");
// ============================================================

{
    const log = createBotAuditLog();
    const missing = log.record(entry({ botPersona: undefined }));
    check("B1 an entry missing the persona is refused and not counted",
        missing.ok === false && /botPersona/.test(missing.error) && log.count() === 0);

    const badResult = log.record(entry({ result: "RIGGED_WIN" }));
    check("B2 an entry with an unknown result is refused",
        badResult.ok === false && /result/.test(badResult.error) && log.count() === 0);

    const badStake = log.record(entry({ stake: -5 }));
    check("B3 a negative stake is refused",
        badStake.ok === false && log.count() === 0);
}

// ============================================================
console.log("  -- C. rolling player win rate --");
// ============================================================

{
    const log = createBotAuditLog();
    check("C1 an empty log has no win rate",
        log.rollingPlayerWinRate() === null);

    // 10 matches: 3 player wins (2 GOLD, 1 SILVER), 7 bot wins.
    const results = [
        ["PLAYER_WIN", "GOLD", "AGGRESSIVE"], ["BOT_WIN", "GOLD", "AGGRESSIVE"],
        ["BOT_WIN", "GOLD", "SAFE"], ["PLAYER_WIN", "GOLD", "SAFE"],
        ["BOT_WIN", "GOLD", "STEADY"], ["BOT_WIN", "SILVER", "AGGRESSIVE"],
        ["PLAYER_WIN", "SILVER", "TRICKSTER"], ["BOT_WIN", "SILVER", "TRICKSTER"],
        ["BOT_WIN", "GOLD", "AGGRESSIVE"], ["BOT_WIN", "GOLD", "AGGRESSIVE"]
    ];
    results.forEach(([result, band, persona], i) => {
        log.record(entry({ matchId: `m-${i}`, result, hiddenPointBand: band, botPersona: persona }));
    });
    check("C2 overall rolling rate is 3/10 (inside the 30-40% target band)",
        log.rollingPlayerWinRate() === 0.3);

    check("C3 filtered by band: GOLD is 2/7, SILVER is 1/3",
        Math.abs(log.rollingPlayerWinRate({ band: "GOLD" }) - 2 / 7) < 1e-9 &&
        Math.abs(log.rollingPlayerWinRate({ band: "SILVER" }) - 1 / 3) < 1e-9);

    check("C4 filtered by persona: AGGRESSIVE is 1/5, SAFE is 1/2",
        Math.abs(log.rollingPlayerWinRate({ persona: "AGGRESSIVE" }) - 0.2) < 1e-9 &&
        log.rollingPlayerWinRate({ persona: "SAFE" }) === 0.5);

    check("C5 the window is honoured: last 4 matches hold 1 player win",
        log.rollingPlayerWinRate({ window: 4 }) === 0.25);

    log.record(entry({ matchId: "m-draw", result: "DRAW" }));
    check("C6 a draw is recorded but excluded from the win rate",
        log.count() === 11 && log.rollingPlayerWinRate() === 0.3);
}

// ============================================================
console.log("  -- D. summary --");
// ============================================================

{
    const log = createBotAuditLog();
    check("D1 an empty log summarises to zero with a null rate",
        log.summary().total === 0 && log.summary().playerWinRate === null);

    log.record(entry({ matchId: "m-1", result: "PLAYER_WIN" }));
    log.record(entry({ matchId: "m-2", result: "BOT_WIN" }));
    log.record(entry({ matchId: "m-3", result: "BOT_WIN", botPersona: "SAFE" }));
    const s = log.summary();
    check("D2 summary counts totals, rate and per-persona / per-band splits",
        s.total === 3 && s.decisive === 3 &&
        Math.abs(s.playerWinRate - 1 / 3) < 1e-9 &&
        s.byPersona.AGGRESSIVE === 2 && s.byPersona.SAFE === 1 &&
        s.byBand.GOLD === 3);
}

// ============================================================
console.log("  -- E. scheduler --");
// ============================================================

{
    check("E1 peak hours are 16-22 UTC, off-peak the rest",
        isPeakHour(18) === true && isPeakHour(22) === true &&
        isPeakHour(10) === false && isPeakHour(23) === false);

    check("E2 an empty lobby gets a bot at any hour (nobody waits)",
        shouldFillWithBot({ hourUtc: 18, livePlayers: 0, tierLivePlayers: 0 }).fillWithBot === true &&
        shouldFillWithBot({ hourUtc: 3, livePlayers: 1, tierLivePlayers: 0 }).fillWithBot === true);

    check("E3 peak hours with real players in the tier prefer real players",
        shouldFillWithBot({ hourUtc: 19, livePlayers: 20, tierLivePlayers: 5 }).fillWithBot === false);

    check("E4 peak hours but a thin tier still fills with a bot",
        shouldFillWithBot({ hourUtc: 19, livePlayers: 20, tierLivePlayers: 1 }).fillWithBot === true);

    check("E5 off-peak hours fill with bots first, even with players online",
        shouldFillWithBot({ hourUtc: 4, livePlayers: 20, tierLivePlayers: 5 }).fillWithBot === true);

    check("E6 no real players in the tier fills with a bot, even off-peak logic aside",
        shouldFillWithBot({ hourUtc: 19, livePlayers: 20, tierLivePlayers: 0 }).fillWithBot === true);

    check("E7 auto-match OFF means no bot fill, whatever the hour",
        shouldFillWithBot({ hourUtc: 3, livePlayers: 0, tierLivePlayers: 0, autoMatchOn: false }).fillWithBot === false);

    check("E8 every decision names its reason",
        Object.values([
            shouldFillWithBot({ hourUtc: 19, livePlayers: 20, tierLivePlayers: 5 }),
            shouldFillWithBot({ hourUtc: 4, livePlayers: 20, tierLivePlayers: 5 })
        ]).every((d) => typeof d.reason === "string" && d.reason.length > 10));
}

// ============================================================
console.log("  -- F. bot assignment from the hidden point --");
// ============================================================

{
    check("F1 band mapping agrees with SkillPointService (same thresholds)",
        stakeBandFor(0) === "practice" && stakeBandFor(5_000_000) === "bronze" &&
        stakeBandFor(20_000_000) === "silver" && stakeBandFor(100_000_000) === "gold" &&
        stakeBandFor(150_000_000) === "diamond");

    const real = assignBotForPlayer({
        skillRow: { hidden_point: 1450, stake_band: "gold" },
        stakeUsdt: 50, entryFeeUnits: 50_000_000
    });
    check("F2 a real hidden-point row in the right band assigns from it (1450 -> HARD base, +1 stake bump at 50 USDT -> PRO)",
        real.level === "PRO" && real.source === "hidden-point" &&
        real.pointUsed === 1450 && real.skillBand === "gold" && real.stakeBump === 1,
        JSON.stringify(real));

    const wrongBand = assignBotForPlayer({
        skillRow: { hidden_point: 2000, stake_band: "practice" },
        rating: 1000, stakeUsdt: 50, entryFeeUnits: 50_000_000
    });
    check("F3 a practice-band point never leaks into a paid band: falls back to rating",
        wrongBand.source === "rating-fallback" && wrongBand.pointUsed === null &&
        wrongBand.level === "HARD", // rating 1000 -> MEDIUM, +1 stake bump at 50 USDT
        JSON.stringify(wrongBand));

    const noRow = assignBotForPlayer({ rating: 1000, stakeUsdt: 0 });
    check("F4 no skill row (new account): rating fallback, practice band",
        noRow.source === "rating-fallback" && noRow.level === "MEDIUM" && noRow.skillBand === "practice");

    const corrupt = assignBotForPlayer({
        skillRow: { hidden_point: 99999, stake_band: "bronze" },
        rating: 1000, stakeUsdt: 2, entryFeeUnits: 2_000_000
    });
    check("F5 a point outside 100-3000 is ignored, not silently clamped",
        corrupt.source === "rating-fallback" && corrupt.pointUsed === null);

    const byFeeOnly = assignBotForPlayer({
        skillRow: { hidden_point: 900, stake_band: "silver" },
        entryFeeUnits: 10_000_000
    });
    check("F6 the band and the USDT stake both derive from the entry fee (10 USDT -> silver)",
        byFeeOnly.skillBand === "silver" && byFeeOnly.level === "EASY" && byFeeOnly.stakeUsdt === 10);

    check("F7 the disclosure names AI opponents, stake scaling and the house edge — never a 50/50",
        /AI player/.test(BOT_MATCH_DISCLOSURE) && /not a fair 50\/50/.test(BOT_MATCH_DISCLOSURE) &&
        /stake/.test(BOT_MATCH_DISCLOSURE));
}

// ============================================================
console.log("\n  -- G. creation/result lifecycle --");
// ============================================================

{
    const log = createBotAuditLog({ now: () => "2026-12-13T10:00:00.000Z" });

    const created = log.recordCreation(entry({
        matchId: "m-10", result: undefined, stake: 0, stakeBand: "practice"
    }));
    check("G1 recordCreation records a CREATED entry with no result yet",
        created.ok === true && typeof created.seq === "number" &&
        log.recent(1)[0].status === "CREATED" &&
        log.recent(1)[0].result === null);

    check("G2 a creation entry carries a result refuses it",
        log.recordCreation(entry({
            matchId: "m-11", result: "PLAYER_WIN"
        })).ok === false);

    check("G3 a CREATED entry is not a loss: the rolling rate stays null and the summary counts no decisive result",
        log.rollingPlayerWinRate({}) === null &&
        log.summary().total === 1 && log.summary().decisive === 0 &&
        log.summary().playerWinRate === null);

    const settled = log.recordResult(created.seq, "PLAYER_WIN");
    check("G4 recordResult settles the creation entry",
        settled.ok === true &&
        log.recent(1)[0].result === "PLAYER_WIN" &&
        log.recent(1)[0].status === "SETTLED");

    check("G5 the settled entry now counts in the rolling rate and the summary",
        log.rollingPlayerWinRate({}) === 1 &&
        log.summary().decisive === 1 && log.summary().playerWinRate === 1 &&
        log.summary().total === 1);

    check("G6 a second result for the same entry is refused, and the first result stands",
        log.recordResult(created.seq, "BOT_WIN").ok === false &&
        log.recent(1)[0].result === "PLAYER_WIN");

    check("G7 a result for an unknown seq is refused",
        log.recordResult(999999, "PLAYER_WIN").ok === false);

    check("G8 a bad result value is refused",
        log.recordResult(created.seq, "MAYBE").ok === false);

    // A second match, still being played, beside the settled one.
    log.recordCreation(entry({
        matchId: "m-12", result: undefined, stake: 0, stakeBand: "practice"
    }));
    check("G9 an open match beside a settled one is still excluded from the rate",
        log.rollingPlayerWinRate({}) === 1 &&
        log.summary().total === 2 && log.summary().decisive === 1 &&
        log.summary().playerWinRate === 1);
}

console.log(`\n  ${passed} passed, ${failed} failed\n`);
console.log(`  (audit cap: ${BOT_AUDIT_MAX_ENTRIES} entries, in-memory only)\n`);

process.exit(failed === 0 ? 0 : 1);
