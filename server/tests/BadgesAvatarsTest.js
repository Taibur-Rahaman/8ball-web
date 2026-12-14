// ============================================================
// BADGES + AVATARS - REAL POSTGRESQL
// (2026-12-15, client changes 14 Dec §3/§4, Wave 2)
// ============================================================
//
// One badge system, three earn paths (box / seasonal /
// level) and avatar ownership (default-free twelve,
// seasonal, box, good-shot), migration 061.
//
// ---- THE CLAIMS UNDER TEST ----
//   1. Pure: catalogue resolution (seasonal stamps), level
//      milestones, box odds sum + roller kinds, avatar
//      catalogue/drawing parity, good-shot threshold shape.
//   2. Grants are idempotent (UNIQUE), unknown ids refused,
//      default avatars need and get no ownership row.
//   3. Box: badge/avatar prizes grant once; duplicates
//      convert to Coins; weekly-mission claim opens the
//      shared roller; 7-day streak claim box grants a badge
//      inside the claim transaction.
//   4. Level milestones: SAVEPOINT-guarded in a transaction
//      (fault rolls back only badges), backfill idempotent.
//   5. Seasonal: tier-band badge + tier-gated avatars,
//      re-runs grant nothing twice, rollover job integration.
//   6. Good shot: below threshold nothing, at/above grants
//      once ever.
//   7. Ownership + featured shelf + profile payload, and
//      PATCH /api/profile/me over HTTP (unowned avatar 403
//      with reason, featured validation).
//
// Disposable scratch database via the existing harness;
// dropped in `finally`. With no PostgreSQL reachable this
// exits 2 having run NO database assertions - SKIPPED, not
// PASS (pure assertions still run and are reported).
//
// Run: node server/tests/BadgesAvatarsTest.js

import "dotenv/config";

import {
    checkCreateDatabasePermission,
    createScratchDatabase,
    migrateScratchDatabase,
    redirectProcessToScratch,
    scratchPool,
    scratchDatabaseName,
    assertNotProduction,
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

console.log("\nBADGES + AVATARS\n");

async function runPure() {

    const {
        BADGES, resolveBadge, seasonalBadgeId, levelBadgesForLevel
    } = await import("../../shared/badges/badgeCatalogue.js");
    const {
        AVATAR_CATALOGUE_IDS, DEFAULT_AVATAR_IDS, avatarEntry
    } = await import("../../shared/avatars/avatarCatalogue.js");
    const {
        MYSTERY_BOX_ODDS, mysteryBoxOdds, rollMysteryBox,
        seasonalAvatarsFor, GOOD_SHOT_AVATAR, LEVEL_MILESTONES
    } = await import("../config/badges.js");
    const { AVATARS, AVATAR_IDS } =
        await import("../../src/game3d/ui/avatars.js");
    const { paintBadge } =
        await import("../../src/game3d/ui/badges.js");
    const { mysteryBoxOddsText } =
        await import("../../src/game3d/ui/RewardsView.js");

    section("P. pure catalogue / odds / roller");

    check("P1 seasonal badge id carries the season and resolves",
        seasonalBadgeId("GOLD", "2026-12") === "season-gold-2026-12" &&
        resolveBadge("season-gold-2026-12").name ===
            "Season Gold 2026-12" &&
        resolveBadge("season-gold-2026-12").seasonId === "2026-12" &&
        resolveBadge("season-gold") === null &&
        resolveBadge("nope") === null &&
        resolveBadge("constructor") === null);

    check("P2 milestones every 10 to 100, badges at/below level",
        JSON.stringify(LEVEL_MILESTONES) ===
            JSON.stringify([10, 20, 30, 40, 50, 60, 70, 80, 90, 100]) &&
        JSON.stringify(levelBadgesForLevel(25)) ===
            JSON.stringify(["level-10", "level-20"]) &&
        levelBadgesForLevel(9).length === 0 &&
        levelBadgesForLevel(100).length === 10);

    check("P3 rarity words are the skin rarity words",
        Object.values(BADGES).every((b) =>
            ["common", "rare", "epic", "legendary"]
                .includes(b.rarity)));

    check("P4 box odds sum to 100 and publish badge/avatar",
        MYSTERY_BOX_ODDS.reduce((n, r) => n + r.percent, 0) === 100 &&
        mysteryBoxOdds().length === 4 &&
        /badge 10%/.test(mysteryBoxOddsText(mysteryBoxOdds())) &&
        /avatar 5%/.test(mysteryBoxOddsText(mysteryBoxOdds())));

    check("P5 roller kinds by slice: coins/skin/badge/avatar",
        rollMysteryBox(0.1, 0).kind === "COINS" &&
        rollMysteryBox(0.5, 0).kind === "SKIN" &&
        rollMysteryBox(0.75, 0).kind === "SKIN" &&
        rollMysteryBox(0.9, 0).kind === "BADGE" &&
        rollMysteryBox(0.9, 0).badgeId === "box-rack" &&
        rollMysteryBox(0.9, 0.99).badgeId === "box-eight" &&
        rollMysteryBox(0.99, 0).kind === "AVATAR");

    check("P6 the original twelve are default-free; earnables exist",
        DEFAULT_AVATAR_IDS.length === 12 &&
        avatarEntry("eight").tier === "default" &&
        avatarEntry("season-laurel").tier === "seasonal" &&
        avatarEntry("box-phoenix").tier === "box" &&
        avatarEntry("shot-sniper").tier === "shot" &&
        avatarEntry("constructor") === null);

    check("P7 every catalogue avatar has a drawing, tiers agree",
        AVATAR_IDS.length === AVATAR_CATALOGUE_IDS.length &&
        AVATAR_CATALOGUE_IDS.every((id) =>
            AVATARS[id] && AVATARS[id].svg.startsWith("<svg") &&
            AVATARS[id].tier === avatarEntry(id).tier));

    check("P8 seasonal avatars are tier-gated per config",
        JSON.stringify(seasonalAvatarsFor("2026-12", "BRONZE")) ===
            "[]" &&
        JSON.stringify(seasonalAvatarsFor("2026-12", "SILVER")) ===
            JSON.stringify(["season-comet"]) &&
        seasonalAvatarsFor("2026-12", "DIAMOND").length === 2 &&
        seasonalAvatarsFor("2027-03", "DIAMOND").length === 0);

    check("P9 good-shot threshold is the measured 70",
        GOOD_SHOT_AVATAR.minScore === 70 &&
        GOOD_SHOT_AVATAR.avatarId === "shot-sniper");

    check("P10 paintBadge draws known, refuses unknown",
        (() => {
            const node = {
                textContent: "x", innerHTML: "", dataset: {},
                classList: { add() {}, remove() {} },
                setAttribute() {}, ownerDocument: null
            };
            const drawn = paintBadge(node, "season-gold-2026-12");
            const svg = node.innerHTML;
            const refused = paintBadge(node, "<script>");
            return drawn === true && svg.startsWith("<svg") &&
                refused === false && node.innerHTML === "";
        })());

}

// ============================================================
// DATABASE
// ============================================================

const permission = await checkCreateDatabasePermission();

if (!permission.ok) {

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

    await runPure();

    const BadgeService =
        (await import("../services/BadgeService.js")).default;
    const DailyRewardsService =
        (await import("../services/DailyRewardsService.js")).default;
    const MissionService =
        (await import("../services/MissionService.js")).default;
    const { CoinsLedger } =
        await import("../services/CoinsService.js");
    const { runSeasonRollover } =
        await import("../jobs/SeasonRolloverJob.js");
    const express = (await import("express")).default;

    appPool = (await import("../config/database.js")).default;
    db = scratchPool(scratch);

    const one = async (sql, params) =>
        (await db.query(sql, params)).rows[0];
    const num = async (sql, params) =>
        Number((await one(sql, params)).n);

    let seq = 0;

    async function makeUser({ level = 1, rating = 1000 } = {}) {
        seq += 1;
        const tag = `bdg_${seq}_${Date.now()}`.slice(0, 30);
        const created = await db.query(
            `INSERT INTO users (username, email, password_hash,
                                level, rating)
             VALUES ($1, $2, 'not-a-real-hash', $3, $4)
             RETURNING id`,
            [tag, `${tag}@test.invalid`, level, rating]);
        await db.query(
            `INSERT INTO wallets (user_id, available_balance)
             VALUES ($1, 0)`, [created.rows[0].id]);
        return created.rows[0].id;
    }

    section("A. migration 061 shape");

    check("A1 migration 061 is recorded",
        await num(
            `SELECT COUNT(*)::int AS n FROM schema_migrations
             WHERE name = '061_badges_avatars.sql'`) === 1);

    check("A2 user_badges + user_avatars exist",
        await num(
            `SELECT COUNT(*)::int AS n FROM information_schema.tables
             WHERE table_name IN ('user_badges', 'user_avatars')`) === 2);

    const ann = await makeUser();

    check("A3 source vocabulary is CHECK-pinned",
        await (async () => {
            try {
                await db.query(
                    `INSERT INTO user_badges (user_id, badge_id, source)
                     VALUES ($1, 'box-rack', 'CHEAT')`, [ann]);
                return false;
            } catch (error) {
                return error.code === "23514";
            }
        })());

    section("B. grants are idempotent, defaults need no row");

    const first = await BadgeService.grantBadge(
        db, ann, "box-rack", "MYSTERY_BOX");
    const again = await BadgeService.grantBadge(
        db, ann, "box-rack", "WEEKLY_BOX");

    check("B1 badge grants once, re-grant is a no-op",
        first.ok && first.granted === true &&
        again.ok && again.granted === false &&
        await num(
            `SELECT COUNT(*)::int AS n FROM user_badges
             WHERE user_id = $1 AND badge_id = 'box-rack'`,
            [ann]) === 1);

    check("B2 unknown badge/avatar and bad source refused",
        (await BadgeService.grantBadge(db, ann, "nope", "LEVEL"))
            .error === "UNKNOWN_BADGE" &&
        (await BadgeService.grantAvatar(db, ann, "nope", "SEASON"))
            .error === "UNKNOWN_AVATAR" &&
        (await BadgeService.grantBadge(db, ann, "box-cue", "CHEAT"))
            .error === "INVALID_SOURCE");

    const defaultGrant = await BadgeService.grantAvatar(
        db, ann, "eight", "MYSTERY_BOX");

    check("B3 default avatar writes no ownership row",
        defaultGrant.ok && defaultGrant.granted === false &&
        defaultGrant.reason === "DEFAULT_FREE" &&
        await num(
            `SELECT COUNT(*)::int AS n FROM user_avatars
             WHERE user_id = $1`, [ann]) === 0);

    section("C. box prizes: duplicates become Coins");

    const bob = await makeUser();

    const badgePrize = await BadgeService.applyBoxPrize(
        db, bob, { kind: "BADGE", badgeId: "box-crown" },
        { source: "WEEKLY_BOX", referenceId: "test-box-1" });
    const dupPrize = await BadgeService.applyBoxPrize(
        db, bob, { kind: "BADGE", badgeId: "box-crown" },
        { source: "MYSTERY_BOX", referenceId: "test-box-2" });

    check("C1 badge prize grants; duplicate converts to 500 Coins",
        badgePrize.ok && badgePrize.duplicate === false &&
        dupPrize.ok && dupPrize.duplicate === true &&
        dupPrize.coins === 500 && dupPrize.coinsBalance === 500);

    const avatarPrize = await BadgeService.applyBoxPrize(
        db, bob, { kind: "AVATAR", avatarId: "box-phoenix" },
        { source: "MYSTERY_BOX" });
    const avatarDup = await BadgeService.applyBoxPrize(
        db, bob, { kind: "AVATAR", avatarId: "box-phoenix" },
        { source: "MYSTERY_BOX" });

    check("C2 avatar prize grants; duplicate converts to 750 Coins",
        avatarPrize.ok && avatarPrize.duplicate === false &&
        avatarDup.ok && avatarDup.duplicate === true &&
        avatarDup.coins === 750 &&
        avatarDup.coinsBalance === 1250);

    check("C3 no wallet row was touched by box Coins",
        await num(
            `SELECT COUNT(*)::int AS n FROM wallet_transactions
             WHERE user_id = $1`, [bob]) === 0);

    // Weekly mission claim opens the shared roller.
    const cara = await makeUser();
    const missions = new MissionService({
        coins: new CoinsLedger(db)
    });
    missions.recordMatchEnd({
        matchId: "m-weekly-1", winnerId: cara,
        playerUserIds: [cara, bob], kind: "bracket"
    });
    const weeklyClaim = await missions.claim(cara, "play-a-bracket");

    check("C4 weekly claim pays mission Coins and opens a box",
        weeklyClaim.ok && weeklyClaim.rewardCoins === 300 &&
        weeklyClaim.box &&
        ["COINS", "SKIN", "BADGE", "AVATAR"]
            .includes(weeklyClaim.box.kind),
        JSON.stringify(weeklyClaim));

    // 7-day streak claim: badge slice, inside the claim tx.
    const dan = await makeUser();
    const now = Date.now();
    const yesterday = new Date(now - 86400000)
        .toISOString().slice(0, 10);
    await db.query(
        `INSERT INTO daily_streaks (user_id, streak, best, last_day)
         VALUES ($1, 6, 6, $2::date)`, [dan, yesterday]);
    const rolls = [0.86];
    const daily = await DailyRewardsService.claim(db, dan, {
        now, random: () => rolls.shift() ?? 0
    });

    check("C5 streak box badge grants inside the daily claim",
        daily.ok && daily.streak === 7 &&
        daily.reward.mysteryBox.kind === "BADGE" &&
        daily.reward.mysteryBox.badgeId === "box-rack" &&
        await num(
            `SELECT COUNT(*)::int AS n FROM user_badges
             WHERE user_id = $1 AND badge_id = 'box-rack'
               AND source = 'MYSTERY_BOX'`, [dan]) === 1,
        JSON.stringify(daily));

    section("D. level milestones: guarded, backfilled");

    const eve = await makeUser({ level: 25 });
    const client = await db.connect();

    try {

        await client.query("BEGIN");
        const guarded = await BadgeService
            .grantLevelMilestonesGuarded(client, [
                { userId: eve, level: 25 }
            ]);
        await client.query("COMMIT");

        check("D1 milestones at/below level grant in the tx",
            guarded.ok && guarded.granted.length === 2 &&
            await num(
                `SELECT COUNT(*)::int AS n FROM user_badges
                 WHERE user_id = $1 AND source = 'LEVEL'`,
                [eve]) === 2);

    } finally {
        client.release();
    }

    // Fault isolation: a badge write that throws rolls back
    // only to the savepoint; the outer transaction commits.
    const fay = await makeUser({ level: 10 });
    const client2 = await db.connect();

    try {

        await client2.query("BEGIN");
        await client2.query(
            `UPDATE users SET rating = 1001 WHERE id = $1`, [fay]);

        const faulty = {
            query: (sql, params) => {
                if (String(sql).includes("INSERT INTO user_badges")) {
                    throw new Error("injected badge fault");
                }
                return client2.query(sql, params);
            }
        };

        const guarded = await BadgeService
            .grantLevelMilestonesGuarded(faulty, [
                { userId: fay, level: 10 }
            ]);

        await client2.query("COMMIT");

        check("D2 badge fault never rolls back the outer tx",
            guarded.ok === false &&
            Number((await one(
                `SELECT rating FROM users WHERE id = $1`,
                [fay])).rating) === 1001 &&
            await num(
                `SELECT COUNT(*)::int AS n FROM user_badges
                 WHERE user_id = $1`, [fay]) === 0);

    } finally {
        client2.release();
    }

    const gil = await makeUser({ level: 35 });
    const backfill1 = await BadgeService.backfillLevelBadges(db);
    const backfill2 = await BadgeService.backfillLevelBadges(db);

    check("D3 backfill grants passed milestones, idempotent",
        backfill1.ok && backfill1.granted >= 3 &&
        backfill2.ok && backfill2.granted === 0 &&
        await num(
            `SELECT COUNT(*)::int AS n FROM user_badges
             WHERE user_id = $1 AND source = 'BACKFILL'`,
            [gil]) === 3);

    section("E. seasonal grants + rollover job");

    const hal = await makeUser();
    const seasonal = await BadgeService.grantSeasonalGuarded(db, {
        userId: hal, seasonId: "2026-12", tier: "GOLD"
    });
    const seasonalAgain = await BadgeService.grantSeasonalGuarded(db, {
        userId: hal, seasonId: "2026-12", tier: "GOLD"
    });

    check("E1 Gold finisher: stamped badge + both avatars, once",
        seasonal.ok &&
        seasonal.badgeId === "season-gold-2026-12" &&
        seasonal.avatarIds.length === 2 &&
        seasonalAgain.ok && seasonalAgain.badgeId === null &&
        seasonalAgain.avatarIds.length === 0 &&
        await num(
            `SELECT COUNT(*)::int AS n FROM user_avatars
             WHERE user_id = $1 AND season_id = '2026-12'`,
            [hal]) === 2);

    const ivy = await makeUser();
    const bronze = await BadgeService.grantSeasonalGuarded(db, {
        userId: ivy, seasonId: "2026-12", tier: "BRONZE"
    });

    check("E2 Bronze finisher: badge only, avatars tier-gated",
        bronze.ok && bronze.badgeId === "season-bronze-2026-12" &&
        bronze.avatarIds.length === 0);

    const jay = await makeUser({ rating: 1500 });
    const rollover = await runSeasonRollover(db, {
        seasonId: "2026-12",
        now: Date.UTC(2027, 0, 2)
    });
    const rollover2 = await runSeasonRollover(db, {
        seasonId: "2026-12",
        now: Date.UTC(2027, 0, 3)
    });

    check("E3 rollover grants badge/avatars; re-run grants none",
        rollover.ok && rollover.badgesGranted >= 1 &&
        rollover2.ok && rollover2.badgesGranted === 0 &&
        await num(
            `SELECT COUNT(*)::int AS n FROM user_badges
             WHERE user_id = $1
               AND badge_id = 'season-gold-2026-12'`,
            [jay]) === 1 &&
        await num(
            `SELECT COUNT(*)::int AS n FROM user_avatars
             WHERE user_id = $1 AND avatar_id = 'season-laurel'`,
            [jay]) === 1,
        JSON.stringify({
            paid: rollover.paid, badges: rollover.badgesGranted,
            avatars: rollover.avatarsGranted,
            badges2: rollover2.badgesGranted,
            run1: rollover.results.map((r) =>
                [r.tier, r.status, r.badgeGranted]),
            run2: rollover2.results.map((r) =>
                [r.tier, r.status, r.badgeGranted])
        }));

    section("F. good-shot avatar claim");

    const kim = await makeUser();
    const weak = await BadgeService.claimGoodShotAvatar(db, kim, [
        { distance: 0.5, cutAngleDeg: 10, pottedCount: 1 }
    ]);
    const great = await BadgeService.claimGoodShotAvatar(db, kim, [
        { distance: 2, cutAngleDeg: 90, pottedCount: 1 }
    ]);
    const greatAgain = await BadgeService.claimGoodShotAvatar(db, kim, [
        { distance: 2, cutAngleDeg: 90, pottedCount: 2 }
    ]);

    check("F1 below threshold nothing; great shot once ever",
        weak.granted === false && weak.bestScore < 70 &&
        great.granted === true && great.bestScore === 75 &&
        greatAgain.granted === false &&
        await num(
            `SELECT COUNT(*)::int AS n FROM user_avatars
             WHERE user_id = $1 AND avatar_id = 'shot-sniper'
               AND source = 'GOOD_SHOT'`, [kim]) === 1);

    section("G. ownership, featured shelf, payload");

    check("G1 ownership: default passes, unowned refused w/ reason",
        (await BadgeService.checkAvatarOwnership(db, ann, "crown")).ok &&
        (await BadgeService.checkAvatarOwnership(
            db, ann, "season-laurel")).error ===
            "AVATAR_NOT_OWNED" &&
        (await BadgeService.checkAvatarOwnership(
            db, ann, "season-laurel")).howToEarn
            .includes("Gold") &&
        (await BadgeService.checkAvatarOwnership(db, hal,
            "season-laurel")).ok &&
        (await BadgeService.checkAvatarOwnership(db, ann, "nope"))
            .error === "UNKNOWN_AVATAR");

    await BadgeService.grantBadge(db, ann, "level-10", "LEVEL");
    await BadgeService.grantBadge(db, ann, "level-20", "LEVEL");

    const featured = await BadgeService.setFeaturedBadges(
        db, ann, ["level-20", "box-rack"]);
    const featuredUnowned = await BadgeService.setFeaturedBadges(
        db, ann, ["box-eight"]);
    const featuredTooMany = await BadgeService.setFeaturedBadges(
        db, ann, ["level-10", "level-20", "box-rack", "box-cue"]);

    check("G2 featured shelf: owned only, max 3, order kept",
        featured.ok &&
        JSON.stringify(featured.featuredBadges) ===
            JSON.stringify(["level-20", "box-rack"]) &&
        featuredUnowned.error === "BADGE_NOT_OWNED" &&
        featuredTooMany.error === "INVALID_FEATURED" &&
        JSON.stringify(
            await BadgeService.featuredBadgesFor(db, ann)) ===
            JSON.stringify(["level-20", "box-rack"]));

    const cosmetics = await BadgeService.profileCosmetics(db, hal);

    check("G3 payload: badges resolved, picker states + stamps",
        cosmetics.badges.some((b) =>
            b.id === "season-gold-2026-12" &&
            b.name === "Season Gold 2026-12" &&
            b.seasonId === "2026-12") &&
        cosmetics.avatars.find((a) => a.id === "eight").owned &&
        cosmetics.avatars.find((a) => a.id === "season-laurel")
            .owned &&
        cosmetics.avatars.find((a) => a.id === "season-laurel")
            .seasonId === "2026-12" &&
        cosmetics.avatars.find((a) => a.id === "box-onyx")
            .owned === false &&
        cosmetics.avatars.find((a) => a.id === "box-onyx")
            .howToEarn.length > 0);

    section("H. PATCH /api/profile/me over HTTP");

    const profileRoutes =
        (await import("../routes/profile.routes.js")).default;
    const AuthService =
        (await import("../services/AuthService.js")).default;

    const app = express();
    app.use(express.json());
    app.use("/api/profile", profileRoutes);
    server = app.listen(0);
    const base =
        `http://127.0.0.1:${server.address().port}/api/profile`;

    const username = (await one(
        `SELECT username FROM users WHERE id = $1`, [ann])).username;
    const token = AuthService._signAccessToken(
        { id: ann, username });
    const auth = { Authorization: `Bearer ${token}` };

    const patch = (body) => fetch(`${base}/me`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json", ...auth },
        body: JSON.stringify(body)
    });

    const unowned = await patch({ avatar: "season-laurel" });
    const unownedBody = await unowned.json();

    check("H1 unowned avatar is 403 with the how-to-earn reason",
        unowned.status === 403 &&
        unownedBody.error === "AVATAR_NOT_OWNED" &&
        /Gold/.test(unownedBody.message || ""),
        `${unowned.status} ${JSON.stringify(unownedBody)}`);

    const unknown = await patch({ avatar: "not-a-real-one" });

    check("H2 unknown avatar id is 400",
        unknown.status === 400);

    const owned = await patch({ avatar: "crown" });
    const ownedBody = await owned.json();

    check("H3 default avatar saves; profile carries featuredBadge",
        owned.status === 200 &&
        ownedBody.profile.avatar === "crown" &&
        ownedBody.profile.featuredBadge === "level-20");

    const shelf = await patch({
        featuredBadges: ["box-rack", "level-10"]
    });
    const shelfBody = await shelf.json();
    const shelfUnowned = await patch({
        featuredBadges: ["box-eight"]
    });

    check("H4 featured shelf PATCH validates ownership",
        shelf.status === 200 &&
        JSON.stringify(shelfBody.featuredBadges) ===
            JSON.stringify(["box-rack", "level-10"]) &&
        shelfUnowned.status === 403);

    const me = await fetch(`${base}/me`, { headers: auth });
    const meBody = await me.json();

    check("H5 GET /me carries cosmetics beside the profile",
        me.status === 200 && meBody.cosmetics &&
        meBody.cosmetics.badges.length >= 3 &&
        JSON.stringify(meBody.cosmetics.featuredBadges) ===
            JSON.stringify(["box-rack", "level-10"]) &&
        meBody.cosmetics.avatars.length === 17);

    const board = await fetch(`${base}/leaderboard`, {
        headers: auth
    });
    const boardBody = await board.json();
    const annRow = (boardBody.entries || [])
        .find((e) => e.id === ann);

    check("H6 leaderboard row carries the featured badge",
        board.status === 200 && annRow &&
        annRow.featuredBadge === "box-rack",
        JSON.stringify(annRow));

} finally {

    if (server) {
        await new Promise((r) => server.close(r));
    }
    if (db) {
        await db.end().catch(() => {});
    }
    if (appPool) {
        await appPool.end().catch(() => {});
    }
    await cleanupScratchDatabase(scratch);

}

console.log(`\n  ${passed} passed, ${failed} failed\n`);

process.exit(failed === 0 ? 0 : 1);
