// ============================================================
// CLIENT FEE DISPLAY - the lobby shows the configured fee
// (2026-12-14, migration 056 follow-up)
// ============================================================
//
// Settlement honours the admin-configured platform fee
// immediately (PlatformConfigService); the client used to
// display the hardcoded 10% constant regardless. This suite
// pins the fix:
//
//   * A  StakeConfig display fee: 1000 default, adopts a
//        configured value, every figure follows, invalid
//        values refused, reset restores the default
//   * B  LobbyClient.getPlatformFee: validates the shape,
//        caches a success (one fetch), never caches a
//        failure, malformed answers refused
//   * C  GET /api/lobby/fee (fake db): public, default 1000
//        unset/pre-056, configured value when set, malformed
//        stored value defaults, payload is fee bps ONLY -
//        no win-target/band fields (decision #9), db failure
//        is a clean 503 the client falls back from
//   * D  source: admin config stays gated, /fee sits before
//        authenticate, main3d fetches once and repaints,
//        FairPlayView still cannot fetch
//   * E  real Postgres (scratch, disposable): public fee is
//        1000 unset, then 500 after an admin config write
//
// Sections C and E sit behind the scratch redirect (the lobby
// router reaches config/database.js - see the note above
// section D), so without a disposable database the suite
// exits 2 after A, B and D; the C and Postgres claims are
// then NOT verified.
//
// Run: node server/tests/ClientFeeDisplayTest.js

process.env.ACCESS_TOKEN_SECRET ||= "test-dummy-secret-123";
process.env.REFRESH_TOKEN_SECRET ||= "test-dummy-refresh-123";

import "./support/severApplicationDatabase.js";

import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";
import express from "express";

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
    PLATFORM_FEE_BPS,
    STAKE_TIERS,
    getDisplayFeeBps,
    setDisplayFeeBps,
    resetDisplayFeeBps,
    platformFeeUnits,
    winnerPrizeUnits,
    modePrizeUnits,
    platformFeePercentText,
    modeWinnerMultiple,
    describeStakes
} from "../../src/match/StakeConfig.js";
import LobbyClient, {
    toPlatformFee,
    resetPlatformFeeCache
} from "../../src/network/LobbyClient.js";
import { fairPlaySections }
    from "../../src/game3d/ui/FairPlayView.js";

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

function section(title) {
    console.log(`\n  -- ${title} --`);
}

const U = 1_000_000;
const tier2 = STAKE_TIERS[1]; // 2 USDT venue

// ============================================================
section("A. StakeConfig display fee");
// ============================================================

resetDisplayFeeBps();
check("A1 display fee defaults to 1000 bps",
    getDisplayFeeBps() === 1000 &&
    PLATFORM_FEE_BPS === 1000);
check("A2 default figures are the old 10% figures",
    platformFeePercentText() === "10%" &&
    winnerPrizeUnits(tier2) === 3_600_000 &&
    modeWinnerMultiple(2) === "1.8×" &&
    modePrizeUnits(2 * U, 4) === 7_200_000);

check("A3 a configured 500 bps is adopted",
    setDisplayFeeBps(500) === true &&
    getDisplayFeeBps() === 500);
check("A4 every display figure follows the configured fee",
    platformFeePercentText() === "5%" &&
    platformFeeUnits(tier2) === 200_000 &&
    winnerPrizeUnits(tier2) === 3_800_000 &&
    modePrizeUnits(2 * U, 4) === 7_600_000 &&
    modeWinnerMultiple(2) === "1.9×" &&
    describeStakes(0)[1].prizeUnits === 3_800_000);
check("A5 the fair-play page quotes the configured fee",
    fairPlaySections().find((s) => s.id === "fee").title
        .includes("5%"));

check("A6 invalid fees are refused, display unchanged",
    setDisplayFeeBps(-1) === false &&
    setDisplayFeeBps(5001) === false &&
    setDisplayFeeBps(10.5) === false &&
    setDisplayFeeBps("500") === false &&
    setDisplayFeeBps(null) === false &&
    getDisplayFeeBps() === 500);
check("A7 bounds 0 and 5000 are accepted",
    setDisplayFeeBps(0) === true &&
    platformFeePercentText() === "0%" &&
    winnerPrizeUnits(tier2) === 4_000_000 &&
    setDisplayFeeBps(5000) === true &&
    platformFeePercentText() === "50%");
check("A8 fractional percents and multiples stay exact",
    platformFeePercentText(250) === "2.5%" &&
    modeWinnerMultiple(2, 250) === "1.95×" &&
    winnerPrizeUnits(tier2, 250) === 3_900_000);
resetDisplayFeeBps();
check("A9 reset restores the 1000 default (fetch fallback)",
    getDisplayFeeBps() === 1000 &&
    platformFeePercentText() === "10%");

// ============================================================
section("B. LobbyClient.getPlatformFee");
// ============================================================

check("B1 shape validation: only integer 0-5000 bps",
    toPlatformFee({ success: true, feeBps: 500 }).feeBps === 500 &&
    toPlatformFee({ success: true, feeBps: 0 }).feeBps === 0 &&
    toPlatformFee({ success: true, feeBps: 5001 }) === null &&
    toPlatformFee({ success: true, feeBps: "500" }) === null &&
    toPlatformFee({ success: true, feeBps: 5.5 }) === null &&
    toPlatformFee({ success: false, feeBps: 500 }) === null &&
    toPlatformFee(null) === null);

{
    const realFetch = globalThis.fetch;
    let calls = 0;
    try {
        resetPlatformFeeCache();
        globalThis.fetch = async () => {
            calls += 1;
            return {
                ok: true, status: 200,
                json: async () => ({ success: true, feeBps: 500 })
            };
        };
        const first = await LobbyClient.getPlatformFee();
        const second = await LobbyClient.getPlatformFee();
        check("B2 a success is cached: one fetch for two calls",
            first.ok && first.feeBps === 500 &&
            second.ok && second.feeBps === 500 && calls === 1,
            `calls=${calls}`);

        resetPlatformFeeCache();
        calls = 0;
        globalThis.fetch = async () => {
            calls += 1;
            throw new Error("network down");
        };
        const failed1 = await LobbyClient.getPlatformFee();
        const failed2 = await LobbyClient.getPlatformFee();
        check("B3 a failure is not cached and never throws",
            !failed1.ok && !failed2.ok && calls === 2,
            `calls=${calls}`);

        resetPlatformFeeCache();
        globalThis.fetch = async () => ({
            ok: true, status: 200,
            json: async () => ({
                success: true, feeBps: 99999,
                aiWinTargetBands: { DIAMOND: { min: 0.1 } }
            })
        });
        const malformed = await LobbyClient.getPlatformFee();
        check("B4 a malformed fee is refused whole",
            !malformed.ok);
    } finally {
        globalThis.fetch = realFetch;
        resetPlatformFeeCache();
    }
}

// ============================================================
// Section C runs AFTER the scratch redirect, inside the try
// below (2026-12-14, full-suite run 11, ScratchIdentityGateTest
// G2): lobby.routes.js statically imports config/database.js,
// so importing it before the scratch redirect
// builds the application pool from the inherited DB_* before
// the redirect can re-point it. Sections A, B and D import
// nothing that reaches the pool, so they still run (and exit 2
// with the DB sections unverified) when no disposable database
// is available; C and E both need the redirect first.
// ============================================================

// ============================================================
section("D. source pins");
// ============================================================

{
    const lobbyRoutes = read("server/routes/lobby.routes.js");
    const adminRoutes = read("server/routes/admin.routes.js");
    const main = read("src/game3d/main3d.js");
    const fair = read("src/game3d/ui/FairPlayView.js");
    const lobbyView = read("src/game3d/ui/LobbyView.js");

    check("D1 /fee is registered before authenticate, " +
        "/activity stays behind it",
        lobbyRoutes.indexOf('router.get("/fee"') <
            lobbyRoutes.indexOf("router.use(authenticate)") &&
        lobbyRoutes.indexOf("router.use(authenticate)") <
            lobbyRoutes.indexOf('router.get("/activity"'));
    check("D2 the fee route reads only the fee, never bands",
        /readPlatformFeeBps\(db\)/.test(lobbyRoutes) &&
        !/aiWinTargetBands|readAiWinTargetBands/.test(lobbyRoutes));
    check("D3 admin config is still admin-gated",
        /PLATFORM_ADMIN/.test(adminRoutes) &&
        /router\.get\("\/config"/.test(adminRoutes));
    check("D4 main3d fetches once at startup and repaints",
        /LobbyClient\.getPlatformFee\(\)/.test(main) &&
        /setDisplayFeeBps\(result\.feeBps\)/.test(main) &&
        /lobbyView\.refreshFeeDisplays\(\)/.test(main));
    check("D5 the lobby repaints fee text via textContent",
        /refreshFeeDisplays\(\)/.test(lobbyView) &&
        /prizeLabelEl\.textContent/.test(lobbyView));
    check("D6 FairPlayView still cannot fetch or reach money",
        !/fetch\(|WalletClient|socket|localStorage/.test(fair));
}

let pool = null;

{
    const permission = await checkCreateDatabasePermission();
    if (!permission.ok) {
        console.log(
            `\n  DB section SKIPPED - ${permission.reason}\n`);
        console.log(
            "  NOTE: sections C and E did not run - no disposable " +
            "database was available, and the lobby router may only " +
            "be imported after the scratch redirect (G2). The " +
            "fake-db route claims and the Postgres claim (public " +
            "fee after an admin write) are NOT verified by it.\n");
        console.log(`${passed} passed, ${failed} failed`);
        process.exit(failed ? 1 : 2);
    }
}

const scratch = scratchDatabaseName();
assertNotProduction(scratch);
console.log(`  scratch database : ${scratch}`);

await createScratchDatabase(scratch);

try {

    await migrateScratchDatabase(scratch);
    redirectProcessToScratch(scratch);

// ============================================================
section("C. GET /api/lobby/fee (fake db)");
// ============================================================

const { createLobbyRouter } =
    await import("../routes/lobby.routes.js");

function fakeFeeDb({ table = true, rows = [], fail = false } = {}) {
    return {
        async query(sql) {
            if (fail) throw new Error("db down");
            if (/to_regclass/.test(sql)) {
                return { rows: [{
                    t: table ? "platform_settings" : null }] };
            }
            if (/FROM platform_settings/.test(sql)) {
                return { rows };
            }
            throw new Error("unexpected query: " + sql);
        }
    };
}

async function feeCall(db) {
    const app = express();
    app.use("/api/lobby", createLobbyRouter({ db }));
    const server = await new Promise((resolve) => {
        const s = app.listen(0, "127.0.0.1", () => resolve(s));
    });
    try {
        const r = await fetch(
            `http://127.0.0.1:${server.address().port}` +
            "/api/lobby/fee");
        const text = await r.text();
        let body = {};
        try { body = JSON.parse(text); } catch { body = {}; }
        return { status: r.status, body, text };
    } finally {
        await new Promise((resolve) => server.close(resolve));
    }
}

{
    const unset = await feeCall(fakeFeeDb());
    check("C1 public (no token), unset fee defaults to 1000",
        unset.status === 200 && unset.body.success === true &&
        unset.body.feeBps === 1000, unset.text);

    const pre056 = await feeCall(fakeFeeDb({ table: false }));
    check("C2 pre-056 (no table) defaults to 1000",
        pre056.status === 200 && pre056.body.feeBps === 1000);

    const configured = await feeCall(fakeFeeDb({
        rows: [{ key: "platform_fee_bps", value: 500 }]
    }));
    check("C3 a configured fee is returned as set",
        configured.status === 200 &&
        configured.body.feeBps === 500, configured.text);

    const malformed = await feeCall(fakeFeeDb({
        rows: [{ key: "platform_fee_bps", value: 9999 }]
    }));
    check("C4 a malformed stored fee defaults to 1000",
        malformed.status === 200 &&
        malformed.body.feeBps === 1000);

    check("C5 payload is fee bps ONLY: no bands, no targets",
        JSON.stringify(Object.keys(configured.body).sort()) ===
            JSON.stringify(["feeBps", "success"]) &&
        !/band|target|win|ai/i.test(configured.text),
        configured.text);

    const down = await feeCall(fakeFeeDb({ fail: true }));
    check("C6 a db failure is a clean 503 (client falls back)",
        down.status === 503 && down.body.success === false);
}

// ============================================================
section("E. real Postgres: admin set -> public fee");
// ============================================================

    const { updatePlatformConfig } =
        await import("../services/PlatformConfigService.js");
    pool = await scratchPool(scratch);

    const before = await feeCall(pool);
    check("E1 public fee is 1000 before any admin write",
        before.status === 200 && before.body.feeBps === 1000,
        before.text);

    const adminId = crypto.randomUUID();
    await pool.query(
        `INSERT INTO users (id, username, email, password_hash)
         VALUES ($1, $2, $3, 'x')`,
        [adminId, `feeadmin_${adminId.slice(0, 8)}`,
         `feeadmin_${adminId.slice(0, 8)}@t.invalid`]);

    const set = await updatePlatformConfig(
        pool, { platformFeeBps: 500 }, adminId);
    check("E2 admin write of 500 bps succeeds",
        set.ok === true, JSON.stringify(set));

    const after = await feeCall(pool);
    check("E3 public fee is 500 after the admin write",
        after.status === 200 && after.body.feeBps === 500,
        after.text);
    check("E4 still fee bps only, no band/target fields",
        JSON.stringify(Object.keys(after.body).sort()) ===
            JSON.stringify(["feeBps", "success"]) &&
        !/band|target/i.test(after.text), after.text);

} finally {
    if (pool) await pool.end().catch(() => {});
    await cleanupScratchDatabase(scratch).catch(() => {});
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
