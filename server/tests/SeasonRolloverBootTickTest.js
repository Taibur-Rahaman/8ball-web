// ============================================================
// SEASON ROLLOVER BOOT TICK (audit fix, 2026-12-15)
// ============================================================
//
// The scheduler's first tick used to land one full interval
// (24h) after boot, so a server restarted on the 1st of a
// month left the finished season unpaid for up to a day.
// Starting now ticks once immediately through the same
// overlap/shutdown guards; the job is idempotent, so the
// boot tick is a no-op when the season was already paid.
//
// Run: node server/tests/SeasonRolloverBootTickTest.js

// 2026-12-15 (Wave 13 merge): NotificationService now
// imports the application pool (producer default store),
// so this suite severs it first; injected fakes/memory only.
import "./support/severApplicationDatabase.js";

import {
    startSeasonRolloverScheduler,
    stopSeasonRolloverScheduler,
    describeSeasonRolloverScheduler,
    __resetSeasonRolloverScheduler,
    SEASON_ROLLOVER_SCHEDULE_INTERVAL_MS
} from "../jobs/SeasonRolloverScheduler.js";
import { previousSeasonId }
    from "../jobs/SeasonRolloverJob.js";

let passed = 0;
let failed = 0;
function check(name, cond, detail = "") {
    if (cond) { passed += 1; console.log(`  PASS  ${name}`); }
    else {
        failed += 1;
        console.log(`  FAIL  ${name}${detail ? "  " + detail : ""}`);
    }
}

// Let queued microtasks (the boot tick) and the stub job's
// own awaits settle.
const settle = async () => {
    for (let i = 0; i < 5; i += 1) {
        await new Promise((resolve) => setImmediate(resolve));
    }
};

console.log("\nSEASON ROLLOVER BOOT TICK\n");

// A. Starting ticks immediately, without waiting the
//    interval, and still arms the daily timer.
__resetSeasonRolloverScheduler();
{
    const seen = [];
    let timerMs = null;
    const started = startSeasonRolloverScheduler({
        configured: true,
        db: null,
        runJob: async (handle, opts) => {
            seen.push(opts.seasonId);
            return {
                ok: true, seasonId: opts.seasonId,
                paid: 1, alreadyPaid: 0
            };
        },
        timerFactory: (fn, ms) => {
            timerMs = ms;
            return { unref() {} };
        }
    });
    check("A1 start reports started, timer armed daily",
        started.started === true &&
        timerMs === SEASON_ROLLOVER_SCHEDULE_INTERVAL_MS);
    check("A2 no tick has run synchronously inside start",
        seen.length === 0);
    await settle();
    check("A3 boot tick ran one rollover for last season",
        seen.length === 1 &&
        seen[0] === previousSeasonId() &&
        describeSeasonRolloverScheduler().ticks === 1 &&
        describeSeasonRolloverScheduler().completed === 1,
        JSON.stringify(seen));

    // A second start is still refused and does not queue a
    // second boot tick.
    const again = startSeasonRolloverScheduler({
        configured: true,
        runJob: async () => {
            seen.push("extra");
            return { ok: true };
        },
        timerFactory: () => ({ unref() {} })
    });
    await settle();
    check("A4 second start refused, no extra boot tick",
        again.started === false && seen.length === 1);
    stopSeasonRolloverScheduler();
}

// B. Stopping synchronously after start wins over the
//    queued boot tick: no job runs after shutdown begins.
__resetSeasonRolloverScheduler();
{
    let jobs = 0;
    startSeasonRolloverScheduler({
        configured: true,
        db: null,
        runJob: async () => {
            jobs += 1;
            return { ok: true, seasonId: "x" };
        },
        timerFactory: () => ({ unref() {} })
    });
    const stopped = stopSeasonRolloverScheduler();
    await settle();
    check("B1 stop before the boot tick runs no job",
        stopped.state === "STOPPED" && jobs === 0 &&
        describeSeasonRolloverScheduler()
            .refusedShutdown === 1);
}

// C. Unconfigured start still starts nothing - no timer,
//    no boot tick.
__resetSeasonRolloverScheduler();
{
    let jobs = 0;
    const started = startSeasonRolloverScheduler({
        runJob: async () => {
            jobs += 1;
            return { ok: true };
        }
    });
    await settle();
    check("C1 unconfigured: no boot tick",
        started.started === false && jobs === 0 &&
        describeSeasonRolloverScheduler().ticks === 0);
}

__resetSeasonRolloverScheduler();
console.log(
    `\nSeasonRolloverBootTick: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
