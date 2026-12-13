// ============================================================
// PLATFORM CONFIG - co-founder decisions #6 + #8 (2026-12-13)
// ============================================================
//
// #6  Platform fee 10% at first, changeable from the admin
//     panel. #8  AI win-target cap 90%, changeable from the
//     backend without a deploy.
//
//   * P  pure: validation bounds, defaults are exactly the
//        old hardcoded behaviour, a changed band/fee changes
//        the pure maths, the controller nudges differently
//   * S  source: config routes sit behind PLATFORM_ADMIN,
//        configured bands are read server-side only, the
//        client bot payload carries no target (decision #9)
//   * D  real Postgres (scratch, disposable): migration 056
//        defaults with no rows, pre-056 fallback, admin GET/PUT
//        (401 / 403 / 200), invalid values refused with no
//        audit row, audit rows for real changes, settlement
//        at the default fee and at a changed fee with money
//        conservation, challenge payout at a changed fee,
//        bot fill nudged by a changed band
//
// The DB section skips cleanly (exit 2) without a disposable
// database; the Postgres claims are then NOT verified.
//
// Run: node server/tests/PlatformConfigTest.js

process.env.ACCESS_TOKEN_SECRET ||= "test-dummy-secret-123";
process.env.REFRESH_TOKEN_SECRET ||= "test-dummy-refresh-123";

import "dotenv/config";

import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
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

import {
    DEFAULT_AI_WIN_TARGET_BANDS,
    targetPlayerWinForStake,
    aiLevelForHiddenPoint
} from "../../src/game3d/bots/hiddenPoint.js";
import { createWinRatioController }
    from "../../src/game3d/bots/winRatioController.js";
import {
    CATEGORIES,
    winnerPayoutUnits,
    kingStreakBonusUnits
} from "../../src/challenges/ChallengeRules.js";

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

const U = 1_000_000;

// ============================================================
// DATABASE - scratch only (PaymentIntentTest shape: create,
// then try { migrate; redirect; all work } finally { end
// pools; cleanup })
// ============================================================

let pool = null;
let appPool = null;
let httpServer = null;

{
    const permission = await checkCreateDatabasePermission();
    if (!permission.ok) {
        console.log(`\n  DB section SKIPPED - ${permission.reason}\n`);
        console.log(
            "  NOTE: the DB section did not run - no disposable " +
            "database was available. The Postgres claims " +
            "(migration 056, admin routes, settlement at a " +
            "changed fee, bot fill) are NOT verified by it.\n");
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

    // ---- IMPORTED AFTER THE REDIRECT, INSIDE THE TRY ----
    const {
        validatePlatformFeeBps,
        validateAiWinTargetBands,
        getPlatformConfig,
        readPlatformFeeBps,
        updatePlatformConfig,
        listPlatformConfigAudit,
        DEFAULT_PLATFORM_CONFIG
    } = await import("../services/PlatformConfigService.js");
    const { default: MatchSettlementService } =
        await import("../services/MatchSettlementService.js");
    const { default: ChallengeService, MemoryChallengeStore } =
        await import("../services/ChallengeService.js");
    const { fillWaitingMatchWithBot, createBotMatchRegistry } =
        await import("../bots/botMatchmaking.js");
    const { createBotAuditLog } =
        await import("../bots/botAuditLog.js");
    const { createAdminRouter } =
        await import("../routes/admin.routes.js");
    const { default: AuthService } =
        await import("../services/AuthService.js");
    const { default: MatchmakingService } =
        await import("../services/MatchmakingService.js");
    const express = (await import("express")).default;
    appPool = (await import("../config/database.js")).default;
    pool = await scratchPool(scratch);

    // ========================================================
    section("pure: defaults are the old hardcoded behaviour");
    // ========================================================

    check("P1 default fee is 1000 bps (10%)",
        DEFAULT_PLATFORM_CONFIG.platformFeeBps === 1000);
    check("P2 default bands are the old bands, stake by stake",
        targetPlayerWinForStake(0).min === 0.30 &&
        targetPlayerWinForStake(0).max === 0.40 &&
        targetPlayerWinForStake(5).max === 0.40 &&
        targetPlayerWinForStake(20).min === 0.25 &&
        targetPlayerWinForStake(20).max === 0.35 &&
        targetPlayerWinForStake(100).min === 0.15 &&
        targetPlayerWinForStake(100).max === 0.25 &&
        targetPlayerWinForStake(150).min === 0.10 &&
        targetPlayerWinForStake(150).max === 0.20);
    check("P3 extreme stake AI cap is 90% by default",
        aiLevelForHiddenPoint({ hiddenPoint: 1000, stakeUsdt: 150 })
            .targetAiWin.max === 0.90);
    check("P4 challenge payout default is pot minus 10%",
        winnerPayoutUnits(2 * U, 2) === 3_600_000 &&
        kingStreakBonusUnits(2 * U, 2) === 400_000);

    section("pure: validation bounds");

    check("P5 fee bounds: 0 and 5000 accepted",
        validatePlatformFeeBps(0).ok &&
        validatePlatformFeeBps(5000).ok &&
        validatePlatformFeeBps(1000).ok);
    check("P6 fee bounds: -1, 5001, 10.5, '1000', null refused",
        !validatePlatformFeeBps(-1).ok &&
        !validatePlatformFeeBps(5001).ok &&
        !validatePlatformFeeBps(10.5).ok &&
        !validatePlatformFeeBps("1000").ok &&
        !validatePlatformFeeBps(null).ok);
    check("P7 default bands validate",
        validateAiWinTargetBands(DEFAULT_AI_WIN_TARGET_BANDS).ok);
    check("P8 bands: missing band refused",
        !validateAiWinTargetBands({ PRACTICE: { min: 0.3, max: 0.4 } }).ok);
    check("P9 bands: min >= max refused",
        !validateAiWinTargetBands({
            ...DEFAULT_AI_WIN_TARGET_BANDS,
            GOLD: { min: 0.25, max: 0.25 }
        }).ok);
    check("P10 bands: player floor 0 at extreme stakes refused " +
        "(AI cap must stay below 100%)",
        !validateAiWinTargetBands({
            ...DEFAULT_AI_WIN_TARGET_BANDS,
            DIAMOND: { min: 0, max: 0.2 }
        }).ok &&
        !validateAiWinTargetBands({
            ...DEFAULT_AI_WIN_TARGET_BANDS,
            DIAMOND: { min: 0.005, max: 0.2 }
        }).ok);
    check("P11 bands: inverted bands refused (higher stake, " +
        "higher player target)",
        !validateAiWinTargetBands({
            ...DEFAULT_AI_WIN_TARGET_BANDS,
            DIAMOND: { min: 0.35, max: 0.45 }
        }).ok);
    check("P12 bands: max >= 1 refused",
        !validateAiWinTargetBands({
            ...DEFAULT_AI_WIN_TARGET_BANDS,
            PRACTICE: { min: 0.3, max: 1 }
        }).ok);

    section("pure: a changed value changes the maths");

    const customBands = {
        PRACTICE: { min: 0.50, max: 0.60 },
        BRONZE: { min: 0.50, max: 0.60 },
        SILVER: { min: 0.40, max: 0.50 },
        GOLD: { min: 0.30, max: 0.40 },
        DIAMOND: { min: 0.20, max: 0.30 }
    };
    check("P13 custom bands validate and move the target",
        validateAiWinTargetBands(customBands).ok &&
        targetPlayerWinForStake(0, customBands).min === 0.50 &&
        targetPlayerWinForStake(150, customBands).min === 0.20);
    check("P14 custom DIAMOND floor moves the AI cap to 80%",
        Math.abs(aiLevelForHiddenPoint({
            hiddenPoint: 1000, stakeUsdt: 150,
            winTargetBands: customBands
        }).targetAiWin.max - 0.80) < 1e-9);
    check("P15 malformed band entry falls back to the default",
        targetPlayerWinForStake(0, { PRACTICE: { min: 9, max: 9 } })
            .min === 0.30);
    {
        // 2 wins in 5 = 0.40: inside the default 0.30-0.40
        // band (no nudge), below the custom 0.50 floor (ease).
        const byDefault = createWinRatioController({ stakeUsdt: 0 });
        const byCustom = createWinRatioController({
            stakeUsdt: 0, winTargetBands: customBands
        });
        for (const won of [true, true, false, false, false]) {
            byDefault.recordResult(won);
            byCustom.recordResult(won);
        }
        check("P16 controller nudges by the configured band",
            byDefault.nextMatchNudge() === 0 &&
            byCustom.nextMatchNudge() === -1);
    }
    check("P17 challenge payout at 500 bps is pot minus 5%",
        winnerPayoutUnits(2 * U, 2, 500) === 3_800_000 &&
        kingStreakBonusUnits(2 * U, 2, 500) === 200_000);

    // ========================================================
    section("source: admin-only, server-only");
    // ========================================================

    const adminSrc = read("server/routes/admin.routes.js");
    check("S1 config routes exist behind the admin gate",
        adminSrc.indexOf('router.get("/config"') >
            adminSrc.indexOf("requirePlatformAdmin({") &&
        adminSrc.indexOf('router.put("/config"') >
            adminSrc.indexOf("requirePlatformAdmin({") &&
        adminSrc.indexOf('router.get("/config/audit"') >
            adminSrc.indexOf("requirePlatformAdmin({"));
    const botSrc = read("server/bots/botMatchmaking.js");
    check("S2 bot fill reads the configured bands server-side",
        /readAiWinTargetBands\(pool\)/.test(botSrc));
    const publicOpponent = botSrc.slice(
        botSrc.indexOf("export function publicBotOpponent"),
        botSrc.indexOf("export function createBotMatchRegistry"));
    check("S3 client bot payload carries no target or band",
        !/targetPlayerWin|winTarget|aiWinTargetBands/.test(
            publicOpponent));
    check("S4 no client source reads the configured bands",
        !/readAiWinTargetBands|platform_settings/.test(
            read("src/game3d/bots/BotMatch.js")) &&
        !/readAiWinTargetBands|platform_settings/.test(
            read("src/game3d/bots/adaptiveBot.js")));
    check("S5 settlement reads the fee inside its transaction",
        /readPlatformFeeBps\(client\)/.test(
            read("server/services/MatchSettlementService.js")) &&
        /readPlatformFeeBps\(client\)/.test(
            read("server/services/TournamentService.js")));

    // ========================================================
    section("db: migration 056, defaults with no rows");
    // ========================================================

    const mig = await pool.query(
        `SELECT name FROM schema_migrations
          WHERE name = '056_platform_config.sql'`);
    check("D1 migration 056 is recorded", mig.rows.length === 1);

    const seeded = await getPlatformConfig(pool);
    check("D2 unconfigured config is fee 1000 + default bands",
        seeded.platformFeeBps === 1000 &&
        JSON.stringify(seeded.aiWinTargetBands) ===
            JSON.stringify(DEFAULT_AI_WIN_TARGET_BANDS),
        JSON.stringify(seeded));

    // Pre-056 fallback: hide the table, reads must default,
    // including inside a transaction (no poisoned tx).
    await pool.query(
        "ALTER TABLE platform_settings RENAME TO platform_settings_bak");
    try {
        const fallback = await getPlatformConfig(pool);
        check("D3 missing table resolves to the defaults",
            fallback.platformFeeBps === 1000 &&
            fallback.aiWinTargetBands.DIAMOND.min === 0.10);
        const client = await pool.connect();
        try {
            await client.query("BEGIN");
            const bps = await readPlatformFeeBps(client);
            await client.query("COMMIT");
            check("D4 in-transaction read pre-056 defaults, " +
                "transaction unharmed", bps === 1000);
        } finally {
            client.release();
        }
    } finally {
        await pool.query(
            "ALTER TABLE platform_settings_bak " +
            "RENAME TO platform_settings");
    }

    // DB CHECK is the second lock.
    let checkRefused = false;
    try {
        await pool.query(
            `INSERT INTO platform_settings (key, value)
             VALUES ('platform_fee_bps', '9999'::jsonb)`);
    } catch {
        checkRefused = true;
    }
    check("D5 database CHECK refuses a 9999 bps fee",
        checkRefused &&
        (await getPlatformConfig(pool)).platformFeeBps === 1000);

    // ---- fixtures ----
    let userSeq = 0;
    async function makeUser({ wallet = 0 } = {}) {
        userSeq += 1;
        const id = crypto.randomUUID();
        const tag = `pcfg${userSeq}_${id.replace(/-/g, "").slice(0, 8)}`;
        await pool.query(
            `INSERT INTO users (id, username, email, password_hash)
             VALUES ($1, $2, $3, 'x')`,
            [id, tag, `${tag}@t.invalid`]);
        await pool.query(
            `INSERT INTO wallets
                 (user_id, available_balance, locked_balance)
             VALUES ($1, $2, 0)`,
            [id, wallet]);
        return id;
    }

    const admin = await makeUser();
    const player = await makeUser();
    await pool.query(
        `INSERT INTO user_authorities (user_id, authority)
         VALUES ($1, 'PLATFORM_ADMIN')`, [admin]);

    // ========================================================
    section("db: admin routes gate + validation + audit");
    // ========================================================

    const app = express();
    app.use(express.json());
    app.use("/api/admin", createAdminRouter({ db: pool }));
    httpServer = await new Promise((resolve) => {
        const s = app.listen(0, "127.0.0.1", () => resolve(s));
    });
    const base =
        `http://127.0.0.1:${httpServer.address().port}/api/admin`;
    const adminToken =
        AuthService._signAccessToken({ id: admin, username: "boss" });
    const playerToken =
        AuthService._signAccessToken({ id: player, username: "pat" });
    async function call(p, token, init = {}) {
        const r = await fetch(base + p, {
            ...init,
            headers: {
                "Content-Type": "application/json",
                ...(token
                    ? { Authorization: `Bearer ${token}` } : {}),
                ...(init.headers || {})
            }
        });
        return { status: r.status, body: await r.json().catch(() => ({})) };
    }

    check("D6 GET /config without a token -> 401",
        (await call("/config", null)).status === 401);
    check("D7 GET /config as a player -> 403",
        (await call("/config", playerToken)).status === 403);
    check("D8 PUT /config as a player -> 403, nothing written",
        (await call("/config", playerToken, {
            method: "PUT",
            body: JSON.stringify({ platformFeeBps: 1 })
        })).status === 403 &&
        (await getPlatformConfig(pool)).platformFeeBps === 1000);
    const got = await call("/config", adminToken);
    check("D9 GET /config as admin -> defaults",
        got.status === 200 &&
        got.body.config.platformFeeBps === 1000 &&
        got.body.config.aiWinTargetBands.DIAMOND.min === 0.10,
        JSON.stringify(got.body).slice(0, 200));

    const invalid = await call("/config", adminToken, {
        method: "PUT",
        body: JSON.stringify({ platformFeeBps: 5001 })
    });
    check("D10 invalid fee -> 400, value unchanged",
        invalid.status === 400 &&
        invalid.body.error === "INVALID_PLATFORM_FEE_BPS" &&
        (await getPlatformConfig(pool)).platformFeeBps === 1000);
    const invalidBands = await call("/config", adminToken, {
        method: "PUT",
        body: JSON.stringify({
            aiWinTargetBands: {
                ...DEFAULT_AI_WIN_TARGET_BANDS,
                DIAMOND: { min: 0, max: 0.2 }
            }
        })
    });
    check("D11 invalid bands -> 400, value unchanged",
        invalidBands.status === 400 &&
        invalidBands.body.error === "INVALID_AI_WIN_TARGET_BANDS" &&
        (await getPlatformConfig(pool))
            .aiWinTargetBands.DIAMOND.min === 0.10);
    check("D12 empty change -> 400",
        (await call("/config", adminToken, {
            method: "PUT", body: JSON.stringify({})
        })).status === 400);
    check("D13 refused changes wrote no audit rows",
        (await listPlatformConfigAudit(pool)).length === 0);

    const same = await call("/config", adminToken, {
        method: "PUT",
        body: JSON.stringify({ platformFeeBps: 1000 })
    });
    check("D14 setting the current value is not a change",
        same.status === 200 &&
        same.body.changed.length === 0 &&
        (await listPlatformConfigAudit(pool)).length === 0);

    // ========================================================
    section("db: settlement at the default, then changed fee");
    // ========================================================

    const STAKE = 2 * U;
    async function makePaidMatch(a, b) {
        const matchId = crypto.randomUUID();
        await pool.query(
            `INSERT INTO matches
                 (id, mode, entry_fee, pot_amount, status, created_at)
             VALUES ($1, '1V1', $2, $3, 'PLAYING', NOW())`,
            [matchId, STAKE, STAKE * 2]);
        let seat = 1;
        for (const userId of [a, b]) {
            await pool.query(
                `INSERT INTO match_players
                     (match_id, user_id, seat_number, status)
                 VALUES ($1, $2, $3, 'JOINED')`,
                [matchId, userId, seat]);
            seat += 1;
            await pool.query(
                `UPDATE wallets
                    SET available_balance =
                            available_balance - $1,
                        locked_balance = locked_balance + $1
                  WHERE user_id = $2`,
                [STAKE, userId]);
            await pool.query(
                `INSERT INTO escrows (match_id, user_id, amount, status)
                 VALUES ($1, $2, $3, 'LOCKED')`,
                [matchId, userId, STAKE]);
        }
        return matchId;
    }
    async function walletOf(userId) {
        const r = await pool.query(
            `SELECT available_balance, locked_balance FROM wallets
              WHERE user_id = $1`, [userId]);
        return {
            available: Number(r.rows[0].available_balance),
            locked: Number(r.rows[0].locked_balance)
        };
    }
    async function conservation(deposits) {
        const w = await pool.query(
            `SELECT COALESCE(SUM(available_balance + locked_balance), 0)
                        ::bigint AS total FROM wallets`);
        const f = await pool.query(
            `SELECT COALESCE(SUM(fee_units), 0)::bigint AS total
               FROM platform_fees`);
        const e = await pool.query(
            `SELECT COALESCE(SUM(amount - released_amount), 0)
                        ::bigint AS total
               FROM escrows WHERE status = 'LOCKED'`);
        return Number(w.rows[0].total) + Number(f.rows[0].total) +
            Number(e.rows[0].total) === deposits;
    }

    const alice = await makeUser({ wallet: 10 * U });
    const bob = await makeUser({ wallet: 10 * U });
    const deposits = 20 * U;

    const match1 = await makePaidMatch(alice, bob);
    await MatchSettlementService.settleMatch(match1, alice);
    const fee1 = await pool.query(
        `SELECT fee_units, fee_bps FROM platform_fees
          WHERE source_kind = 'MATCH' AND source_id = $1`, [match1]);
    check("D15 default settlement: winner 11.6, fee 0.4 at 1000 bps",
        (await walletOf(alice)).available === 11_600_000 &&
        Number(fee1.rows[0]?.fee_units) === 400_000 &&
        fee1.rows[0]?.fee_bps === 1000,
        JSON.stringify(fee1.rows[0]));
    check("D16 conservation at the default fee",
        await conservation(deposits));

    const changed = await call("/config", adminToken, {
        method: "PUT",
        body: JSON.stringify({ platformFeeBps: 500 })
    });
    check("D17 admin changes the fee to 500 bps",
        changed.status === 200 &&
        changed.body.config.platformFeeBps === 500 &&
        changed.body.changed.includes("platformFeeBps"));
    const audit1 = await listPlatformConfigAudit(pool);
    check("D18 audit row records who / old / new",
        audit1.length === 1 &&
        audit1[0].key === "platform_fee_bps" &&
        audit1[0].oldValue === 1000 &&
        audit1[0].newValue === 500 &&
        audit1[0].changedBy === admin &&
        Boolean(audit1[0].createdAt),
        JSON.stringify(audit1[0]));

    const match2 = await makePaidMatch(alice, bob);
    await MatchSettlementService.settleMatch(match2, bob);
    const fee2 = await pool.query(
        `SELECT fee_units, fee_bps FROM platform_fees
          WHERE source_kind = 'MATCH' AND source_id = $1`, [match2]);
    check("D19 changed-fee settlement: fee 0.2 at 500 bps, " +
        "winner paid pot minus 5%",
        Number(fee2.rows[0]?.fee_units) === 200_000 &&
        fee2.rows[0]?.fee_bps === 500 &&
        (await walletOf(bob)).available ===
            8 * U - STAKE + 3_800_000,
        `bob=${(await walletOf(bob)).available}`);
    check("D20 conservation at the changed fee",
        await conservation(deposits));

    // Challenge payout follows the configured fee (memory
    // store twin of platform_settings).
    {
        const store = new MemoryChallengeStore();
        store.platformFeeBps = 500;
        const service = new ChallengeService(store);
        store.seedPlayer("alice", {
            available: 10 * U, rating: 1000,
            lastIp: "10.9.0.1", lastUserAgent: "ua-a"
        });
        store.seedPlayer("bob", {
            available: 10 * U, rating: 1000,
            lastIp: "10.9.0.2", lastUserAgent: "ua-b"
        });
        const NOW = 1_700_000_000_000;
        const created = await service.create({
            creatorId: "alice", category: CATEGORIES.DUEL,
            entryFeeUnits: 2 * U, now: NOW
        });
        await service.join({
            challengeId: created.challenge.id, userId: "bob",
            ipAddress: "10.0.0.2", userAgent: "ua-bob", now: NOW
        });
        await service.enterTable({
            challengeId: created.challenge.id,
            userId: "alice", now: NOW
        });
        await service.enterTable({
            challengeId: created.challenge.id,
            userId: "bob", now: NOW
        });
        const result = await service.recordResult({
            challengeId: created.challenge.id, winnerId: "alice",
            reporterId: "bob", now: NOW
        });
        check("D21 challenge winner paid pot minus 5% at 500 bps",
            result.ok &&
            store.wallets.get("alice").available === 11_800_000,
            `alice=${store.wallets.get("alice").available}`);
    }

    // ========================================================
    section("db: changed win-target band moves the bot fill");
    // ========================================================

    const bandsChanged = await updatePlatformConfig(
        pool, { aiWinTargetBands: customBands }, admin);
    check("D22 admin changes the win-target bands",
        bandsChanged.ok &&
        bandsChanged.changed.includes("aiWinTargetBands"));
    const audit2 = await listPlatformConfigAudit(pool);
    check("D23 bands audit row records old and new bands",
        audit2.length === 2 &&
        audit2[0].key === "ai_win_target_bands" &&
        audit2[0].oldValue.DIAMOND.min === 0.10 &&
        audit2[0].newValue.DIAMOND.min === 0.20 &&
        audit2[0].changedBy === admin);

    // Player with a 2/5 recent bot record (rate 0.40): inside
    // the default band (no nudge, MEDIUM stands), below the
    // custom 0.50 floor (ease one step to EASY).
    const carol = await makeUser();
    const joined = await MatchmakingService.join1v1(carol, 0);
    const practiceMatch = joined.match.id;
    const nowMs = Date.now();
    await pool.query(
        "UPDATE matches SET created_at = $2 WHERE id = $1",
        [practiceMatch, new Date(nowMs - 31_000).toISOString()]);
    const auditLog = createBotAuditLog();
    for (const result of
        ["PLAYER_WIN", "PLAYER_WIN", "BOT_WIN", "BOT_WIN", "BOT_WIN"]) {
        const created = auditLog.recordCreation({
            matchId: crypto.randomUUID(),
            botId: "bot-test",
            botPersona: "test",
            hiddenPointBand: "BRONZE",
            aiLevel: "MEDIUM",
            stake: 0,
            playerId: carol
        });
        auditLog.recordResult(created.seq, result);
    }
    const registry = createBotMatchRegistry();
    const filled = await fillWaitingMatchWithBot(pool, {
        matchId: practiceMatch, now: nowMs, auditLog, registry
    });
    check("D24 bot fill succeeds under the changed bands",
        filled.ok === true, filled.reason || "");
    check("D25 configured band eased the AI one step (EASY)",
        filled.bot?.aiLevel === "EASY",
        `aiLevel=${filled.bot?.aiLevel}`);
    check("D26 registry records the target server-side only",
        registry.get(practiceMatch)?.targetPlayerWin?.min === 0.50 &&
        registry.get(practiceMatch)?.targetPlayerWin?.max === 0.60);
    check("D27 client payload carries no target, band or cap",
        !("targetPlayerWin" in filled.bot) &&
        !("winTargetBands" in filled.bot) &&
        !JSON.stringify(filled.bot).includes("0.5"));

    const auditRoute = await call("/config/audit", adminToken);
    check("D28 GET /config/audit lists both changes, newest first",
        auditRoute.status === 200 &&
        auditRoute.body.audit.length === 2 &&
        auditRoute.body.audit[0].key === "ai_win_target_bands" &&
        auditRoute.body.audit[1].key === "platform_fee_bps");
    check("D29 audit is admin-only",
        (await call("/config/audit", playerToken)).status === 403);

} finally {
    if (httpServer) {
        await new Promise((resolve) => httpServer.close(resolve));
    }
    if (pool) await pool.end().catch(() => {});
    if (appPool) await appPool.end().catch(() => {});
    await cleanupScratchDatabase(scratch);
}

console.log(`\n  ${passed} passed, ${failed} failed\n`);
process.exitCode = failed === 0 ? 0 : 1;
