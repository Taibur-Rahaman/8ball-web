// ============================================================
// AFFILIATE TRACKING - REAL POSTGRESQL
// (2026-12-15, client changes 14 Dec §7, Wave 1)
// ============================================================
//
// Tracking-first, no benefits, no money: migration 060
// (affiliate_codes / referrals / affiliate_events /
// affiliate_cluster_flags + users_total_winnings_idx),
// attribution at account creation, event hooks, own-stats
// and admin reads.
//
// ---- THE CLAIMS UNDER TEST ----
//   1. Pure: code normalisation/generation, starred names,
//      client ref capture parsing.
//   2. Codes are generated per user, stable, unique, not UIDs.
//   3. Signup with a code attributes once (AuthService path);
//      unknown code still creates the account; self-referral
//      refused + flagged; second attribution is a no-op
//      (immutable).
//   4. Same-IP / same-device cluster flags; raw IP/device
//      never stored (hashes only).
//   5. Events: signup once, first_match once, wager/rake/
//      deposit once per reference; append-only trigger
//      refuses UPDATE/DELETE; no wallet/ledger/coin rows.
//   6. Failure isolation: a tracking fault inside a
//      transaction rolls back only tracking (SAVEPOINT).
//   7. Stats: starred referred names, totals by kind, no
//      balance anywhere; admin top-referrers + flags behind
//      PLATFORM_ADMIN at the router.
//
// Disposable scratch database via the existing harness;
// dropped in `finally`. With no PostgreSQL reachable this
// exits 2 having run NO database assertions - SKIPPED, not
// PASS (pure assertions still run and are reported).
//
// Run: node server/tests/AffiliateTrackingTest.js

import "dotenv/config";
import crypto from "crypto";

import {
    checkCreateDatabasePermission,
    createScratchDatabase,
    migrateScratchDatabase,
    redirectProcessToScratch,
    scratchPool,
    scratchDatabaseName,
    assertNotProduction,
    originalDatabaseName,
    cleanupScratchDatabase
} from "./support/scratchDatabase.js";

let passed = 0;
let failed = 0;

function check(name, condition, detail = "") {

    if (condition) {
        passed += 1;
        console.log(`  PASS  ${name}`);
    } else {
        failed += 1;
        console.log(
            `  FAIL  ${name}${detail ? "  -> " + detail : ""}`);
    }

}

function section(title) {
    console.log(`\n  -- ${title} --`);
}

console.log("\nAFFILIATE TRACKING\n");

// ============================================================
// DATABASE
// ============================================================

const productionName = originalDatabaseName();
void productionName;
const permission = await checkCreateDatabasePermission();

if (!permission.ok) {

    // NO REDIRECT, SO NO REAL POOL (2026-12-15, Wave 1 merge;
    // ScratchIdentityGateTest G2): runPure imports
    // AffiliateService, which reaches config/database.js.
    // Without the disposable opt-in there is no scratch
    // redirect, so sever DB_* and answer that import with
    // the rejecting stand-in first - the pure helpers never
    // query, and no application pool is built from .env.
    await import("./support/severApplicationDatabase.js");
    await import("./support/injectRejectingDatabase.js");

    await runPure();
    console.log(`  SKIPPED - ${permission.reason}\n`);
    console.log(
        "  NO database assertion in this file ran. This is " +
        "SKIPPED, not PASS.\n");
    console.log(`  ${passed} passed, ${failed} failed (pure)\n`);

    process.exit(failed === 0 ? 2 : 1);

}

const scratch = scratchDatabaseName();
assertNotProduction(scratch);
console.log(`  scratch database : ${scratch}`);
console.log("  production       : REFUSED\n");

await createScratchDatabase(scratch);

let db = null;
let appPool = null;
let server = null;

try {

    await migrateScratchDatabase(scratch);
    redirectProcessToScratch(scratch);

    const { hashSignal } = await runPure();

    const AffiliateService =
        (await import("../services/AffiliateService.js")).default;
    const AuthService =
        (await import("../services/AuthService.js")).default;
    const { createAffiliateRouter } =
        await import("../routes/affiliate.routes.js");
    const express = (await import("express")).default;

    appPool = (await import("../config/database.js")).default;
    db = scratchPool(scratch);

    const one = async (sql, params) =>
        (await db.query(sql, params)).rows[0];
    const num = async (sql, params) =>
        Number((await one(sql, params)).n);

    let seq = 0;

    async function makeUser(username = null) {
        seq += 1;
        const tag = username ||
            `aff_${seq}_${Date.now()}`.slice(0, 30);
        const created = await db.query(
            `INSERT INTO users (username, email, password_hash)
             VALUES ($1, $2, 'not-a-real-hash') RETURNING id`,
            [tag, `${tag}@test.invalid`]);
        await db.query(
            `INSERT INTO wallets (user_id, available_balance)
             VALUES ($1, 0)`, [created.rows[0].id]);
        return created.rows[0].id;
    }

    section("A. migration 060 shape");

    check("A1 migration 060 is recorded",
        await num(
            `SELECT COUNT(*)::int AS n FROM schema_migrations
             WHERE name = '060_affiliate_tracking.sql'`) === 1);

    check("A2 four affiliate tables exist",
        await num(
            `SELECT COUNT(*)::int AS n FROM pg_tables
             WHERE tablename IN ('affiliate_codes', 'referrals',
                 'affiliate_events', 'affiliate_cluster_flags')`)
            === 4);

    check("A3 users_total_winnings_idx exists for §1 sort",
        await num(
            `SELECT COUNT(*)::int AS n FROM pg_indexes
             WHERE indexname = 'users_total_winnings_idx'`) === 1);

    section("B. codes");

    const referrer = await makeUser("RahimRocks42");
    const code1 = await AffiliateService.ensureAffiliateCode(
        db, referrer);
    const code2 = await AffiliateService.ensureAffiliateCode(
        db, referrer);
    const other = await makeUser();
    const otherCode = await AffiliateService.ensureAffiliateCode(
        db, other);

    check("B1 code generated, stable, unique, not the UID",
        code1 === code2 && code1 !== otherCode &&
        /^[A-Z0-9]{8}$/.test(code1) && code1 !== referrer);

    section("C. attribution at signup");

    const joined = await AuthService.register({
        username: `joined_${Date.now()}`.slice(0, 30),
        email: `joined_${Date.now()}@test.invalid`,
        password: "correct horse battery",
        ageConfirmed: true,
        termsAccepted: true,
        referralCode: code1.toLowerCase(),
        referralSource: "link",
        ipAddress: "203.0.113.7",
        deviceId: "device-aaa"
    });

    const referredId = joined.user.id;
    const referral = await one(
        `SELECT * FROM referrals WHERE referred_user_id = $1`,
        [referredId]);

    check("C1 signup with code attributes to the referrer",
        referral && referral.referrer_user_id === referrer &&
        referral.code === code1 && referral.source === "link");

    check("C2 signup event recorded once, no amount",
        await num(
            `SELECT COUNT(*)::int AS n FROM affiliate_events
             WHERE referred_user_id = $1 AND kind = 'signup'
               AND amount_units IS NULL`, [referredId]) === 1);

    check("C3 raw IP/device never stored, hashes only",
        referral.signup_ip_hash === hashSignal("203.0.113.7") &&
        referral.signup_device_hash === hashSignal("device-aaa") &&
        !JSON.stringify(referral).includes("203.0.113.7") &&
        !JSON.stringify(referral).includes("device-aaa"));

    const unknown = await AuthService.register({
        username: `unk_${Date.now()}`.slice(0, 30),
        email: `unk_${Date.now()}@test.invalid`,
        password: "correct horse battery",
        ageConfirmed: true,
        termsAccepted: true,
        referralCode: "ZZZZ9999",
        ipAddress: "198.51.100.9"
    });

    check("C4 unknown code: account still created, no referral",
        Boolean(unknown.user.id) &&
        await num(
            `SELECT COUNT(*)::int AS n FROM referrals
             WHERE referred_user_id = $1`, [unknown.user.id]) === 0);

    const selfAttempt = await AffiliateService.attributeReferral(
        db, {
            referredUserId: referrer,
            code: code1,
            source: "manual"
        });

    check("C5 self-referral refused and flagged",
        selfAttempt.attributed === false &&
        selfAttempt.reason === "SELF_REFERRAL" &&
        await num(
            `SELECT COUNT(*)::int AS n
             FROM affiliate_cluster_flags
             WHERE referred_user_id = $1
               AND flag = 'self_referral_attempt'`,
            [referrer]) === 1 &&
        await num(
            `SELECT COUNT(*)::int AS n FROM referrals
             WHERE referred_user_id = $1`, [referrer]) === 0);

    const second = await AffiliateService.attributeReferral(db, {
        referredUserId: referredId,
        code: otherCode,
        source: "manual"
    });

    check("C6 attribution is immutable (second attempt no-op)",
        second.attributed === false &&
        second.reason === "ALREADY_ATTRIBUTED" &&
        (await one(
            `SELECT referrer_user_id FROM referrals
             WHERE referred_user_id = $1`, [referredId]))
            .referrer_user_id === referrer);

    section("D. cluster flags");

    const clusterJoin = await AuthService.register({
        username: `clu_${Date.now()}`.slice(0, 30),
        email: `clu_${Date.now()}@test.invalid`,
        password: "correct horse battery",
        ageConfirmed: true,
        termsAccepted: true,
        referralCode: code1,
        referralSource: "manual",
        ipAddress: "203.0.113.7",
        deviceId: "device-aaa"
    });

    const flags = (await db.query(
        `SELECT flag FROM affiliate_cluster_flags
         WHERE referred_user_id = $1 ORDER BY flag`,
        [clusterJoin.user.id])).rows.map((r) => r.flag);

    check("D1 same IP + same device flagged, attribution stands",
        flags.join(",") === "same_device,same_ip" &&
        await num(
            `SELECT COUNT(*)::int AS n FROM referrals
             WHERE referred_user_id = $1`,
            [clusterJoin.user.id]) === 1,
        flags.join(","));

    section("E. events");

    const matchId = crypto.randomUUID();
    const recorded = await AffiliateService
        .recordMatchAffiliateEvents(db, {
            matchId,
            players: [{
                userId: referredId,
                stakeUnits: 10_000_000,
                rakeShareUnits: 1_000_000
            }]
        });
    const replayed = await AffiliateService
        .recordMatchAffiliateEvents(db, {
            matchId,
            players: [{
                userId: referredId,
                stakeUnits: 10_000_000,
                rakeShareUnits: 1_000_000
            }]
        });

    check("E1 first_match + wager + rake recorded once each",
        recorded === 3 && replayed === 0 &&
        await num(
            `SELECT COUNT(*)::int AS n FROM affiliate_events
             WHERE referred_user_id = $1
               AND kind IN ('first_match','wager','rake_generated')`,
            [referredId]) === 3);

    const match2 = crypto.randomUUID();
    await AffiliateService.recordMatchAffiliateEvents(db, {
        matchId: match2,
        players: [{
            userId: referredId,
            stakeUnits: 5_000_000,
            rakeShareUnits: 500_000
        }]
    });

    check("E2 second match: wager/rake again, first_match not",
        await num(
            `SELECT COUNT(*)::int AS n FROM affiliate_events
             WHERE referred_user_id = $1 AND kind = 'first_match'`,
            [referredId]) === 1 &&
        await num(
            `SELECT COUNT(*)::int AS n FROM affiliate_events
             WHERE referred_user_id = $1 AND kind = 'wager'`,
            [referredId]) === 2);

    const depositRef = crypto.randomUUID();
    const dep1 = await AffiliateService.recordAffiliateEvent(db, {
        referredUserId: referredId,
        kind: "deposit",
        amountUnits: 25_000_000,
        referenceId: depositRef
    });
    const dep2 = await AffiliateService.recordAffiliateEvent(db, {
        referredUserId: referredId,
        kind: "deposit",
        amountUnits: 25_000_000,
        referenceId: depositRef
    });

    check("E3 deposit event once per payment reference",
        dep1 === true && dep2 === false);

    check("E4 unreferred player records nothing",
        await AffiliateService.recordAffiliateEvent(db, {
            referredUserId: other,
            kind: "wager",
            amountUnits: 1_000_000,
            referenceId: crypto.randomUUID()
        }) === false);

    let updateRefused = false;
    try {
        await db.query(
            `UPDATE affiliate_events SET amount_units = 0
             WHERE referred_user_id = $1`, [referredId]);
    } catch {
        updateRefused = true;
    }

    let deleteRefused = false;
    try {
        await db.query(
            `DELETE FROM affiliate_events
             WHERE referred_user_id = $1`, [referredId]);
    } catch {
        deleteRefused = true;
    }

    check("E5 append-only: UPDATE and DELETE refused",
        updateRefused && deleteRefused);

    check("E6 tracking wrote no wallet/ledger/coin rows",
        await num(
            `SELECT COUNT(*)::int AS n FROM wallet_transactions
             WHERE user_id = $1`, [referredId]) === 0 &&
        await num(
            `SELECT COUNT(*)::int AS n FROM coin_transactions`) === 0 &&
        Number((await one(
            `SELECT available_balance FROM wallets
             WHERE user_id = $1`, [referredId]))
            .available_balance) === 0);

    section("F. failure isolation (SAVEPOINT)");

    const client = await db.connect();

    try {

        await client.query("BEGIN");
        const marker = await client.query(
            `INSERT INTO users (username, email, password_hash)
             VALUES ($1, $2, 'x') RETURNING id`,
            [`iso_${Date.now()}`.slice(0, 30),
                `iso_${Date.now()}@test.invalid`]);

        // A tracking fault: reference_id that is not a UUID
        // makes the event insert throw inside the savepoint.
        const guarded = await AffiliateService
            .recordAffiliateEventGuarded(client, {
                inTransaction: true,
                referredUserId: referredId,
                kind: "wager",
                amountUnits: 1,
                referenceId: "not-a-uuid"
            });

        await client.query("COMMIT");

        check("F1 tracking fault swallowed, outer tx commits",
            guarded === false &&
            await num(
                `SELECT COUNT(*)::int AS n FROM users
                 WHERE id = $1`, [marker.rows[0].id]) === 1);

    } finally {
        client.release();
    }

    section("G. stats + admin reads");

    const stats = await AffiliateService.getAffiliateStats(
        db, referrer);

    check("G1 own stats: code, joined, active, totals by kind",
        stats.code === code1 &&
        stats.invitePath === `/?ref=${code1}` &&
        stats.signups === 2 &&
        stats.activeReferred === 1 &&
        stats.totalsByKind.signup.count === 2 &&
        stats.totalsByKind.wager.count === 2 &&
        stats.totalsByKind.wager.amountUnits === 15_000_000 &&
        stats.totalsByKind.rake_generated.amountUnits === 1_500_000 &&
        stats.totalsByKind.deposit.amountUnits === 25_000_000,
        JSON.stringify(stats.totalsByKind));

    check("G2 referred names starred, no balance anywhere",
        stats.referred.length === 2 &&
        stats.referred.every((r) => r.name.includes("***")) &&
        !JSON.stringify(stats).toLowerCase().includes("balance") &&
        !JSON.stringify(stats).includes("@test.invalid"));

    const top = await AffiliateService.adminTopReferrers(db, {});
    const topRow = top.find((r) => r.userId === referrer);

    check("G3 admin top-referrers aggregates",
        topRow && topRow.signups === 2 &&
        topRow.activated === 1 &&
        topRow.rakeUnits === 1_500_000 &&
        topRow.flagCount >= 2,
        JSON.stringify(topRow));

    const adminFlags = await AffiliateService.adminClusterFlags(
        db, {});

    check("G4 admin cluster flags listed with names",
        adminFlags.length >= 3 &&
        adminFlags.some((f) => f.flag === "same_ip") &&
        adminFlags.every((f) => f.referredName && f.referrerName));

    section("H. router + PLATFORM_ADMIN gate");

    const app = express();
    app.use(express.json());
    app.use("/api/affiliate", createAffiliateRouter({ db }));
    server = app.listen(0);
    const base = `http://127.0.0.1:${server.address().port}`;

    const tokenFor = (id, username) =>
        AuthService._signAccessToken({ id, username });

    const meRes = await fetch(`${base}/api/affiliate/me`, {
        headers: {
            Authorization: `Bearer ${tokenFor(referrer, "RahimRocks42")}`
        }
    });
    const meBody = await meRes.json();

    check("H1 GET /me returns own code + starred stats",
        meRes.status === 200 && meBody.success === true &&
        meBody.code === code1 &&
        meBody.referred.every((r) => r.name.includes("***")));

    const anonRes = await fetch(`${base}/api/affiliate/me`);

    check("H2 GET /me without a token is 401",
        anonRes.status === 401);

    const deniedRes = await fetch(
        `${base}/api/affiliate/admin/top-referrers`, {
            headers: {
                Authorization:
                    `Bearer ${tokenFor(referrer, "RahimRocks42")}`
            }
        });

    check("H3 admin view refused without PLATFORM_ADMIN",
        deniedRes.status === 403);

    await db.query(
        `INSERT INTO user_authorities (user_id, authority)
         VALUES ($1, 'PLATFORM_ADMIN')`, [other]);

    const adminRes = await fetch(
        `${base}/api/affiliate/admin/top-referrers`, {
            headers: {
                Authorization: `Bearer ${tokenFor(other, "admin")}`
            }
        });
    const adminBody = await adminRes.json();

    check("H4 PLATFORM_ADMIN reads top-referrers",
        adminRes.status === 200 &&
        adminBody.referrers.some((r) => r.userId === referrer));

    const flagsRes = await fetch(
        `${base}/api/affiliate/admin/cluster-flags`, {
            headers: {
                Authorization: `Bearer ${tokenFor(other, "admin")}`
            }
        });

    check("H5 PLATFORM_ADMIN reads cluster flags",
        flagsRes.status === 200 &&
        (await flagsRes.json()).flags.length >= 3);

} finally {

    if (server) {
        await new Promise((resolve) => server.close(resolve));
    }

    if (db) {
        await db.end().catch(() => {});
    }

    if (appPool) {
        await appPool.end().catch(() => {});
    }

    await cleanupScratchDatabase(scratch);

}

// ============================================================
// PURE - no database needed
//
// Defined HERE, after the redirect call above, on purpose
// (2026-12-15, Wave 1 merge): the AffiliateService import
// below reaches config/database.js, and
// ScratchIdentityGateTest G2 requires no such import to sit
// textually before redirectProcessToScratch(scratch). The
// declaration hoists, so both call sites above still work;
// on the no-permission path the sever + rejecting stand-in
// are imported first, so no real pool is ever built there.
// ============================================================

// Imported lazily: AffiliateService pulls in the app pool,
// which binds its connection at import time - that must
// happen AFTER redirectProcessToScratch, never before.
async function runPure() {

const {
    normalizeReferralCode, generateReferralCode, starUsername,
    hashSignal, CODE_LENGTH
} = await import("../services/AffiliateService.js");
const {
    normalizeRefCode, captureRefFromSearch
} = await import("../../src/network/affiliateRef.js");

section("P. pure helpers");

check("P1 codes normalise case/spaces/hyphens",
    normalizeReferralCode(" abcd-2345 ") === "ABCD2345" &&
    normalizeRefCode("abcd2345") === "ABCD2345");

check("P2 non-codes are null",
    normalizeReferralCode("abc") === null &&
    normalizeReferralCode("ABCD2345!") === null &&
    normalizeReferralCode(42) === null &&
    normalizeReferralCode(null) === null);

const generated = Array.from({ length: 200 },
    () => generateReferralCode());

check("P3 generated codes: length, alphabet, no look-alikes",
    generated.every((c) => c.length === CODE_LENGTH &&
        /^[ABCDEFGHJKMNPQRSTUVWXYZ23456789]+$/.test(c)));

check("P4 starred names (Rah***man format)",
    starUsername("RahimRocks42") === "Rah***s42" &&
    starUsername("Rahman") === "R***n" &&
    starUsername("Al") === "A***" &&
    starUsername("") === "" &&
    starUsername(null) === "");

check("P5 signal hashing is sha256 hex, empty is null",
    hashSignal("203.0.113.7") ===
        crypto.createHash("sha256")
            .update("203.0.113.7").digest("hex") &&
    hashSignal("") === null &&
    hashSignal(null) === null);

check("P6 client captures ?ref= from the landing URL",
    captureRefFromSearch("?ref=abcd2345") === "ABCD2345" &&
    captureRefFromSearch("?other=1") === null &&
    captureRefFromSearch("") === null);

// Coordinator wiring pins (2026-12-15, Wave 1 merge): the
// router is mounted in server.js and the INVITE page is
// reachable + load()s on show, with the stored ref cleared
// on a brand-new OAuth account. Source pins, like the other
// wiring suites - the behaviour itself is tested above/below.
section("W. coordinator wiring");

const { readFileSync } = await import("fs");
const serverSrc = readFileSync(
    new URL("../server.js", import.meta.url), "utf8");
const mainSrc = readFileSync(
    new URL("../../src/game3d/main3d.js", import.meta.url),
    "utf8");
const homeShellSrc = readFileSync(
    new URL("../../src/game3d/ui/HomeShell.js", import.meta.url),
    "utf8");
const navDrawerSrc = readFileSync(
    new URL("../../src/game3d/ui/NavDrawer.js", import.meta.url),
    "utf8");

check("W1 server.js mounts the affiliate router",
    /import \{ createAffiliateRouter \} from "\.\/routes\/affiliate\.routes\.js";/.test(serverSrc) &&
    /app\.use\("\/api\/affiliate", createAffiliateRouter\(\)\);/.test(serverSrc));

// 2026-12-17 run43 re-baseline: Wave24-B moved the invite entry
// from the PageNav rail ("INVITE") into the HomeShell drawer
// ("INVITE FRIENDS", group You); NavDrawer renders DRAWER_ITEMS
// and forwards the id to lobbyView.onNavigate, whose "affiliate"
// branch shows + load()s the page. The affiliate view is lazy
// (multiline constructor) and lights no bar entry ("more").
// Reachability is pinned end to end, not just the label.
// RE-BASELINED 2026-12-20 (Step 213/214 Final design): the
// bar map now lights "none" for AFFILIATE (like every other
// overlay page in the new shell) and the drawer entry is an
// Object.freeze item; the INVITE FRIENDS door, the affiliate
// branch and load() are unchanged, so reachability holds.
check("W2 main3d builds, registers and load()s the INVITE page",
    /new AffiliateView\(\{\s*affiliateClient: AffiliateClient\s*\}\)/.test(mainSrc) &&
    /viewState\.register\(VIEW\.AFFILIATE, affiliatePage\);/.test(mainSrc) &&
    /if \(id === "affiliate"\) \{\s*viewState\.show\(VIEW\.AFFILIATE\);\s*affiliateView\.load\(\);/.test(mainSrc) &&
    /\[VIEW\.AFFILIATE\]: "none"/.test(mainSrc) &&
    /Object\.freeze\(\{ id: "affiliate", label: "INVITE FRIENDS", group: "You" \}\)/
        .test(homeShellSrc) &&
    /DRAWER_ITEMS/.test(navDrawerSrc) &&
    /onNavigate: \(id\) => lobbyView\.onNavigate\(id\)/
        .test(mainSrc));

check("W3 stored ref cleared on ?google=new / ?fb=new",
    (mainSrc.match(/if \(word === "new"\) \{[\s\S]{0,300}?clearStoredRef\(\);/g) || [])
        .length === 2);

return { hashSignal };

}


console.log(`\n  ${passed} passed, ${failed} failed\n`);

process.exitCode = failed === 0 ? 0 : 1;
