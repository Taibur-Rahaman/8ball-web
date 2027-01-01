// ============================================================
// STEP497 AUDIT: season rollover re-run + sandbox payout address
// ============================================================
// A. ALREADY_PAID re-run (daily/boot scheduler tick) must not
//    reset the new season's rating, must not re-pay, and must
//    grant frame/badge from the FINISHING tier (paid amount),
//    not the current rating's tier.
// B. Sandbox payout destination: with the triple gate open
//    (sandbox env + payout flag + sandbox network list) a
//    valid TRON address validates; live mode, flag off, or
//    no env still refuse (money OFF unchanged). A bad-checksum
//    address still refuses in sandbox.
//
// Run: node server/tests/Step497SeasonSandboxAuditTest.js

import "./support/severApplicationDatabase.js";

import { runSeasonRollover }
    from "../jobs/SeasonRolloverJob.js";
import {
    validateDestination,
    payoutDestinationNetworks,
    DESTINATION_ERROR
} from "../payments/WithdrawalDestinationService.js";
import { registerPayoutValidators }
    from "../payments/registerPayoutValidators.js";

let passed = 0, failed = 0;
function check(name, cond, detail = "") {
    if (cond) { passed += 1; console.log(`  PASS  ${name}`); }
    else {
        failed += 1;
        console.log(`  FAIL  ${name}${detail ? "  " + detail : ""}`);
    }
}

console.log("\nSTEP497 SEASON + SANDBOX AUDIT\n");

// ---- A. Season re-run --------------------------------------
{
    const U1 = "11111111-1111-4111-8111-111111111111";
    // Diamond finisher (5000 Coins paid for 2026-12), now
    // mid-January with a GOLD-band new-season rating of 1450.
    const user = { id: U1, rating: 1450 };
    const frames = new Map();
    const badges = [];
    const queries = [];
    const db = {
        async query(sql, params = []) {
            const q = String(sql).replace(/\s+/g, " ");
            queries.push(q);
            if (q.includes("FROM users")) {
                return { rows: [{ id: U1, rating: user.rating }] };
            }
            if (q.includes("FROM coin_transactions")) {
                return { rows: [{ amount: 5000 }] };
            }
            if (q.includes("UPDATE users SET rating")) {
                user.rating = params[1];
                return { rows: [], rowCount: 1 };
            }
            if (q.includes("INSERT INTO user_season_frames")) {
                const key = `${params[0]}|${params[1]}`;
                if (frames.has(key)) return { rows: [] };
                frames.set(key, params[2]);
                return { rows: [{ frame_id: params[2] }] };
            }
            if (q.includes("FROM user_badges")) {
                return { rows: [] };
            }
            if (q.includes("INSERT INTO user_badges")) {
                badges.push(params);
                return { rows: [{ badge_id: params[1] }] };
            }
            if (q.includes("INSERT INTO user_avatars") ||
                q.includes("INSERT INTO user_cosmetics")) {
                return { rows: [{ avatar_id: params[1] }] };
            }
            // Any other guarded cosmetic write: pretend granted.
            if (q.trim().startsWith("INSERT")) {
                return { rows: [{}] };
            }
            throw new Error("unexpected query: " + q.slice(0, 90));
        }
    };

    const now = Date.parse("2027-01-15T00:00:00Z");
    const result = await runSeasonRollover(db, {
        seasonId: "2026-12", now, notifications: null
    });

    check("A1 re-run is ALREADY_PAID, pays nothing",
        result.ok && result.paid === 0 &&
        result.alreadyPaid === 1 && result.totalCoins === 0,
        JSON.stringify(result));
    check("A2 new-season rating NOT reset by re-run",
        user.rating === 1450 &&
        !queries.some((q) => q.includes("UPDATE users SET rating")),
        `rating=${user.rating}`);
    check("A3 frame is finishing tier (diamond), not current (gold)",
        frames.get(`${U1}|2026-12`) === "frame-diamond",
        JSON.stringify([...frames.values()]));
}

// ---- B. Sandbox payout destination -------------------------
registerPayoutValidators({ log: { log() {}, error() {} } });

// Published TRON docs example address (test vector, not a wallet).
const TRON_ADDR = "TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t";
const BAD_ADDR = "TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6u";
const req = { network: "USDT_TRON", address: TRON_ADDR };

const sandboxEnv = {
    NOWPAYMENTS_ENV: "sandbox",
    NOWPAYMENTS_PAYOUT_ENABLED: "true",
    NOWPAYMENTS_SANDBOX_PAYOUT_NETWORKS: "USDT_TRON"
};

check("B1 sandbox triple gate: networks include USDT_TRON",
    payoutDestinationNetworks(sandboxEnv)
        .includes("USDT_TRON"));
check("B2 sandbox: valid TRON address validates",
    validateDestination(req, { env: sandboxEnv }).valid === true,
    JSON.stringify(validateDestination(req, { env: sandboxEnv })));
check("B3 sandbox: bad-checksum address still refused",
    validateDestination(
        { network: "USDT_TRON", address: BAD_ADDR },
        { env: sandboxEnv }).valid === false);
check("B4 live mode: sandbox list ignored, refused (money OFF)",
    validateDestination(req, {
        env: { ...sandboxEnv, NOWPAYMENTS_ENV: "live" }
    }).reason === DESTINATION_ERROR.NETWORK_NOT_SUPPORTED);
check("B5 sandbox but payout flag off: refused",
    validateDestination(req, {
        env: { ...sandboxEnv, NOWPAYMENTS_PAYOUT_ENABLED: "false" }
    }).reason === DESTINATION_ERROR.NETWORK_NOT_SUPPORTED);
check("B6 no env at all: refused, networks empty",
    payoutDestinationNetworks({}).length === 0 &&
    validateDestination(req, { env: {} }).valid === false);
check("B7 sandbox network not named in list: refused",
    validateDestination(req, {
        env: { ...sandboxEnv,
            NOWPAYMENTS_SANDBOX_PAYOUT_NETWORKS: "USDT_ETHEREUM" }
    }).valid === false);

console.log(
    `\nStep497SeasonSandboxAudit: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
