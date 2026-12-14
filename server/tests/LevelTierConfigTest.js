// ============================================================
// LEVEL TIERS + TITANIUM - disabled scaffold (decisions
// #3/#5, design level-tiers-titanium-design.md §7)
// ============================================================
//
// Cutoffs are Sir's to provide. Every cutoff number in this
// file is a test FIXTURE, never a shipped default: the
// shipped default is enabled:false with null cutoffs, and
// the first job of this suite is proving disabled behaviour
// is identical to today (everyone eligible, no tier label,
// challenge joins and the 1v1 queue unfiltered).
//
//   * P pure: validation, derivation boundaries, window /
//     Bronze-block predicate, disabled = today
//   * M memory store: challenge join guard (all seats,
//     Practice exempt, no escrow on refusal)
//   * D real Postgres, only when LEVEL_TIER_TEST_DATABASE
//     names a dedicated scratch database (DB_HOST/DB_PORT/
//     DB_USER/DB_PASSWORD preset by the runner): migration
//     059 constraints, audited admin config write, join1v1
//     candidate filter. Skipped (not failed) otherwise; the
//     Postgres claims are then NOT verified.
//
// Run: node server/tests/LevelTierConfigTest.js

// Sever first (ApplicationPoolSeveranceTest R1): this suite
// can reach config/database.js through ChallengeService /
// MatchmakingService, so the application pool is severed
// before any relative import binds it.
import "./support/severApplicationDatabase.js";

process.env.ACCESS_TOKEN_SECRET ||= "test-dummy-secret-123";
process.env.REFRESH_TOKEN_SECRET ||= "test-dummy-refresh-123";

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
    PLAYER_TIER_ORDER,
    DEFAULT_LEVEL_TIER_CONFIG,
    validateLevelTierConfig,
    isLevelTierConfigActive,
    tierForLevel,
    playerTierLabel,
    levelWindowAllows,
    tierPairBlocked,
    matchEligible,
    matchEligibility
} from "../../shared/tiers/playerTier.js";
import { MIN_LEVEL, MAX_LEVEL }
    from "../../src/ranking/XpSystem.js";

const REPO_ROOT = path.resolve(
    path.dirname(fileURLToPath(import.meta.url)), "../..");
const read = (rel) => fs.readFileSync(path.join(REPO_ROOT, rel), "utf8");

let passed = 0;
let failed = 0;
function check(name, cond, detail = "") {
    if (cond) { passed += 1; console.log(`  PASS  ${name}`); }
    else {
        failed += 1;
        console.log(`  FAIL  ${name}${detail ? "  " + detail : ""}`);
    }
}
const section = (t) => console.log(`\n  -- ${t} --`);
const U = 1_000_000;

// FIXTURE cutoffs only - NOT Sir's numbers, never shipped.
const FIXTURE = {
    enabled: true,
    matchLevelWindow: 5,
    cutoffs: { SILVER: 10, GOLD: 20, DIAMOND: 30, TITANIUM: 40 },
    bronzeBlockedVs: ["DIAMOND", "TITANIUM"],
    titaniumFeeFloor: null
};
// FIXTURE with tiers close together, so a Bronze/Diamond
// pair can sit INSIDE the +/-5 window (hard-block proof).
const CLOSE_FIXTURE = {
    ...FIXTURE,
    cutoffs: { SILVER: 6, GOLD: 8, DIAMOND: 10, TITANIUM: 12 }
};

// ============================================================
section("P1 shipped default: disabled, null cutoffs, window 5");
check("default disabled", DEFAULT_LEVEL_TIER_CONFIG.enabled === false);
check("default cutoffs all null",
    Object.values(DEFAULT_LEVEL_TIER_CONFIG.cutoffs)
        .every((v) => v === null));
check("default window is decision #3's 5",
    DEFAULT_LEVEL_TIER_CONFIG.matchLevelWindow === 5);
check("default bronzeBlockedVs Diamond+Titanium",
    JSON.stringify(DEFAULT_LEVEL_TIER_CONFIG.bronzeBlockedVs) ===
        JSON.stringify(["DIAMOND", "TITANIUM"]));
check("titanium fee floor stub is null",
    DEFAULT_LEVEL_TIER_CONFIG.titaniumFeeFloor === null);
check("tier order ends Titanium above Diamond",
    PLAYER_TIER_ORDER.join(",") ===
        "BRONZE,SILVER,GOLD,DIAMOND,TITANIUM");
check("default config is not active",
    !isLevelTierConfigActive(DEFAULT_LEVEL_TIER_CONFIG));
check("missing/malformed config is not active",
    !isLevelTierConfigActive(null) &&
    !isLevelTierConfigActive(undefined) &&
    !isLevelTierConfigActive({ enabled: true }) &&
    !isLevelTierConfigActive("nope"));

section("P2 disabled = today, exactly");
for (const [a, b] of [[1, 100], [1, 40], [5, 10], [50, 56]]) {
    check(`disabled: level ${a} vs ${b} eligible`,
        matchEligible({ level: a }, { level: b },
            DEFAULT_LEVEL_TIER_CONFIG));
}
check("disabled: no tier label at any level",
    tierForLevel(1, DEFAULT_LEVEL_TIER_CONFIG) === null &&
    tierForLevel(MAX_LEVEL, DEFAULT_LEVEL_TIER_CONFIG) === null &&
    playerTierLabel(50, DEFAULT_LEVEL_TIER_CONFIG) === null);
check("disabled: window allows everything, nothing blocked",
    levelWindowAllows(1, 100, DEFAULT_LEVEL_TIER_CONFIG) &&
    !tierPairBlocked("BRONZE", "TITANIUM",
        DEFAULT_LEVEL_TIER_CONFIG));

section("P3 validation");
check("valid fixture accepted",
    validateLevelTierConfig(FIXTURE).ok);
check("{enabled:false} is a valid reset",
    validateLevelTierConfig({ enabled: false }).ok &&
    validateLevelTierConfig({ enabled: false })
        .value.cutoffs.TITANIUM === null);
check("partial cutoffs may be stored while disabled",
    validateLevelTierConfig({ enabled: false,
        cutoffs: { SILVER: 10 } }).ok);
check("enable with a missing cutoff refused",
    !validateLevelTierConfig({ ...FIXTURE,
        cutoffs: { ...FIXTURE.cutoffs, TITANIUM: null } }).ok);
check("non-integer cutoff refused",
    !validateLevelTierConfig({ ...FIXTURE,
        cutoffs: { ...FIXTURE.cutoffs, GOLD: 20.5 } }).ok);
check("non-increasing cutoffs refused",
    !validateLevelTierConfig({ ...FIXTURE,
        cutoffs: { SILVER: 20, GOLD: 20, DIAMOND: 30,
            TITANIUM: 40 } }).ok);
check("cutoff at MIN_LEVEL refused (Bronze is the floor)",
    !validateLevelTierConfig({ ...FIXTURE,
        cutoffs: { ...FIXTURE.cutoffs, SILVER: MIN_LEVEL } }).ok);
check("cutoff above MAX_LEVEL refused",
    !validateLevelTierConfig({ ...FIXTURE,
        cutoffs: { ...FIXTURE.cutoffs, TITANIUM: MAX_LEVEL + 1 } }).ok);
check("negative window refused",
    !validateLevelTierConfig({ ...FIXTURE,
        matchLevelWindow: -1 }).ok);
check("bronzeBlockedVs outside tiers refused",
    !validateLevelTierConfig({ ...FIXTURE,
        bronzeBlockedVs: ["BRONZE"] }).ok &&
    !validateLevelTierConfig({ ...FIXTURE,
        bronzeBlockedVs: ["DIAMOND", "DIAMOND"] }).ok);
check("titaniumFeeFloor number refused (stub stays null)",
    !validateLevelTierConfig({ ...FIXTURE,
        titaniumFeeFloor: 200 }).ok);
check("bronzeBlockedVs normalised to tier order",
    JSON.stringify(validateLevelTierConfig({ ...FIXTURE,
        bronzeBlockedVs: ["TITANIUM", "DIAMOND"] })
        .value.bronzeBlockedVs) ===
        JSON.stringify(["DIAMOND", "TITANIUM"]));

section("P4 derivation boundaries (fixture cutoffs)");
for (const [level, tier] of [
    [MIN_LEVEL, "BRONZE"], [9, "BRONZE"], [10, "SILVER"],
    [19, "SILVER"], [20, "GOLD"], [29, "GOLD"],
    [30, "DIAMOND"], [39, "DIAMOND"], [40, "TITANIUM"],
    [MAX_LEVEL, "TITANIUM"]
]) {
    check(`level ${level} -> ${tier}`,
        tierForLevel(level, FIXTURE) === tier);
}
check("profile label stub shows TITANIUM when active",
    playerTierLabel(40, FIXTURE) === "TITANIUM");
check("invalid level -> null, never Bronze",
    tierForLevel(0, FIXTURE) === null &&
    tierForLevel("40", FIXTURE) === null &&
    tierForLevel(undefined, FIXTURE) === null);

section("P5 window + Bronze hard block (fixture cutoffs)");
check("+5 in, both directions",
    matchEligible({ level: 20 }, { level: 25 }, FIXTURE) &&
    matchEligible({ level: 25 }, { level: 20 }, FIXTURE));
check("+6 out, both directions",
    !matchEligible({ level: 20 }, { level: 26 }, FIXTURE) &&
    matchEligibility({ level: 26 }, { level: 20 }, FIXTURE)
        .reason === "LEVEL_WINDOW");
check("Bronze vs Gold inside window allowed (close fixture)",
    matchEligible({ level: 5 }, { level: 9 }, CLOSE_FIXTURE));
check("Bronze vs Diamond inside window BLOCKED",
    matchEligibility({ level: 5 }, { level: 10 }, CLOSE_FIXTURE)
        .reason === "TIER_BLOCKED");
check("Diamond vs Bronze inside window BLOCKED (reverse)",
    matchEligibility({ level: 10 }, { level: 5 }, CLOSE_FIXTURE)
        .reason === "TIER_BLOCKED");
check("Bronze vs Titanium inside window BLOCKED",
    matchEligibility({ level: 7 }, { level: 12 },
        { ...CLOSE_FIXTURE,
          cutoffs: { SILVER: 8, GOLD: 9, DIAMOND: 11,
              TITANIUM: 12 } }).reason === "TIER_BLOCKED");
check("unreadable level fails closed while enabled",
    !matchEligible({ level: undefined }, { level: 20 }, FIXTURE));
check("verdict carries both tiers",
    (() => {
        const v = matchEligibility(
            { level: 5 }, { level: 10 }, CLOSE_FIXTURE);
        return v.playerTier === "BRONZE" &&
            v.opponentTier === "DIAMOND";
    })());

section("P6 source guards");
const migration = read(
    "database/migrations/059_level_tier_config.sql");
check("059 admits level_tier_config, seeds no row/number",
    migration.includes("'level_tier_config'") &&
    !/INSERT\s+INTO\s+platform_settings/i.test(migration));
check("059 does not widen challenge fee bands",
    !migration.includes("challenges_tier_check") ||
    /untouched/.test(migration));
const matchmaking = read("server/services/MatchmakingService.js");
check("join1v1 filters only when config active",
    matchmaking.includes("isLevelTierConfigActive") &&
    matchmaking.includes("levelTierClause"));
const admin = read("server/routes/admin.routes.js");
check("admin PUT passes levelTierConfig through",
    admin.includes('Object.hasOwn(body, "levelTierConfig")'));

// ============================================================
section("M challenge join guard (memory store)");
{
    // ChallengeService imports the pool module; point it at
    // an unusable name first so no live database is bound.
    process.env.DB_NAME =
        process.env.LEVEL_TIER_TEST_DATABASE ||
        "level_tier_no_database";
    const { default: ChallengeService, MemoryChallengeStore } =
        await import("../services/ChallengeService.js");
    const { CATEGORIES } =
        await import("../../src/challenges/ChallengeRules.js");

    const setup = (config) => {
        const store = new MemoryChallengeStore();
        if (config) store.levelTierConfig = config;
        return { store, service: new ChallengeService(store) };
    };
    const seed = (store, id, level, rating = 2000) =>
        store.seedPlayer(id, { available: 100 * U, rating,
            level, lastIp: `10.7.0.${id.length}${level}`,
            lastUserAgent: `ua-${id}` });

    // Disabled: far-apart levels join exactly as today.
    {
        const { store, service } = setup(null);
        seed(store, "low", 1); seed(store, "high", 90);
        const created = await service.create({
            creatorId: "low", category: CATEGORIES.DUEL,
            entryFeeUnits: 2 * U });
        const joined = await service.join({
            challengeId: created.challenge.id, userId: "high" });
        check("M1 disabled: level 1 vs 90 challenge joins",
            created.ok && joined.ok, joined.reason || "");
    }
    // Enabled: out of window refused, no escrow moves.
    {
        const { store, service } = setup(FIXTURE);
        seed(store, "a50", 50); seed(store, "b56", 56);
        const created = await service.create({
            creatorId: "a50", category: CATEGORIES.DUEL,
            entryFeeUnits: 2 * U });
        const before = store.wallets.get("b56").available;
        const joined = await service.join({
            challengeId: created.challenge.id, userId: "b56" });
        check("M2 enabled: +6 refused LEVEL_WINDOW",
            !joined.ok && joined.reason === "LEVEL_WINDOW",
            joined.reason || "");
        check("M3 refusal moves no escrow",
            store.wallets.get("b56").available === before &&
            store.wallets.get("b56").locked === 0 &&
            store.escrows.filter((e) => e.userId === "b56")
                .length === 0);
    }
    // Enabled: Bronze vs Diamond inside window blocked.
    {
        const { store, service } = setup(CLOSE_FIXTURE);
        seed(store, "bronze5", 5); seed(store, "diamond10", 10);
        const created = await service.create({
            creatorId: "bronze5", category: CATEGORIES.DUEL,
            entryFeeUnits: 2 * U });
        const joined = await service.join({
            challengeId: created.challenge.id,
            userId: "diamond10" });
        check("M4 Bronze vs Diamond refused TIER_BLOCKED",
            !joined.ok && joined.reason === "TIER_BLOCKED" &&
            joined.playerTier === "DIAMOND" &&
            joined.opponentTier === "BRONZE",
            joined.reason || "");
    }
    // Enabled: eligible join still works; Practice exempt.
    {
        const { store, service } = setup(FIXTURE);
        seed(store, "c50", 50); seed(store, "d55", 55);
        seed(store, "e1", 1);
        const created = await service.create({
            creatorId: "c50", category: CATEGORIES.DUEL,
            entryFeeUnits: 2 * U });
        const joined = await service.join({
            challengeId: created.challenge.id, userId: "d55" });
        check("M5 enabled: +5 join succeeds", joined.ok,
            joined.reason || "");
        const practice = await service.create({
            creatorId: "c50", category: CATEGORIES.PRACTICE,
            entryFeeUnits: 0 });
        const pJoined = practice.ok && await service.join({
            challengeId: practice.challenge.id, userId: "e1" });
        check("M6 Practice exempt from level guard",
            Boolean(practice.ok && pJoined.ok),
            (pJoined && pJoined.reason) || practice.reason || "");
    }
    // Bracket: every seat checked, not just the creator.
    {
        const { store, service } = setup(FIXTURE);
        seed(store, "f20", 20); seed(store, "g25", 25);
        seed(store, "h31", 31);
        const created = await service.create({
            creatorId: "f20", category: CATEGORIES.BRACKET,
            size: 4, entryFeeUnits: 2 * U });
        const second = created.ok && await service.join({
            challengeId: created.challenge.id, userId: "g25" });
        // h31 is +6 from g25 (and +11 from f20): refused.
        const third = created.ok && await service.join({
            challengeId: created.challenge.id, userId: "h31" });
        check("M7 bracket join checks all seats",
            Boolean(created.ok && second.ok && !third.ok &&
                third.reason === "LEVEL_WINDOW"),
            (third && third.reason) || created.reason || "");
    }
}

// ============================================================
const scratchDb = process.env.LEVEL_TIER_TEST_DATABASE;
if (!scratchDb) {
    console.log("\n  DB section SKIPPED - set " +
        "LEVEL_TIER_TEST_DATABASE (+ DB_HOST/DB_PORT/DB_USER/" +
        "DB_PASSWORD) to a dedicated scratch database. " +
        "Postgres claims NOT verified.\n");
} else {
    section(`D Postgres (${scratchDb})`);
    process.env.DB_NAME = scratchDb;
    const { default: pool } =
        await import("../config/database.js");
    const {
        getPlatformConfig, updatePlatformConfig,
        listPlatformConfigAudit
    } = await import("../services/PlatformConfigService.js");
    const { default: MatchmakingService } =
        await import("../services/MatchmakingService.js");

    const suffix = Math.random().toString(36).slice(2, 8);
    async function makeUser(name, level) {
        const { rows } = await pool.query(
            `INSERT INTO users (username, email, password_hash,
                 level, rating)
             VALUES ($1, $2, 'x', $3, 2000) RETURNING id`,
            [`lt_${name}_${suffix}`,
             `lt_${name}_${suffix}@example.invalid`, level]);
        await pool.query(
            `INSERT INTO wallets (user_id, available_balance)
             VALUES ($1, $2)`, [rows[0].id, 100 * U]);
        return rows[0].id;
    }
    const admin = await makeUser("admin", 50);

    // Start from the shipped default whatever a prior run left.
    await updatePlatformConfig(pool,
        { levelTierConfig: { enabled: false } }, admin);
    const initial = await getPlatformConfig(pool);
    check("D1 config reads disabled with null cutoffs",
        initial.levelTierConfig.enabled === false &&
        initial.levelTierConfig.cutoffs.TITANIUM === null);

    // Disabled queue: far-apart levels pair as today.
    const low = await makeUser("low", 1);
    const high = await makeUser("high", 90);
    const first = await MatchmakingService.join1v1(low, 1 * U);
    const second = await MatchmakingService.join1v1(high, 1 * U);
    check("D2 disabled: level 1 vs 90 pair in 1v1 queue",
        first.action === "CREATED" &&
        second.action === "JOINED" &&
        second.match.id === first.match.id,
        `${first.action}/${second.action}`);
    await MatchmakingService.cancelWaitingMatch(
        first.match.id, low);

    // Invalid enable: refused, nothing written, no audit.
    const auditBefore = (await listPlatformConfigAudit(pool, 200))
        .filter((r) => r.key === "level_tier_config").length;
    const invalid = await updatePlatformConfig(pool, {
        levelTierConfig: { enabled: true,
            cutoffs: { SILVER: 10 } } }, admin);
    const auditAfterInvalid =
        (await listPlatformConfigAudit(pool, 200))
            .filter((r) => r.key === "level_tier_config").length;
    check("D3 enable without all cutoffs refused, no audit",
        !invalid.ok && auditAfterInvalid === auditBefore);

    // Audited enable with fixture cutoffs.
    const enabled = await updatePlatformConfig(pool,
        { levelTierConfig: FIXTURE }, admin);
    check("D4 fixture config enabled + audited",
        enabled.ok && enabled.changed.includes("levelTierConfig") &&
        (await listPlatformConfigAudit(pool, 200))
            .some((r) => r.key === "level_tier_config" &&
                r.newValue.enabled === true));

    // Out-of-window waiter skipped; seeker waits (own match).
    const a50 = await makeUser("a50", 50);
    const b56 = await makeUser("b56", 56);
    const waitA = await MatchmakingService.join1v1(a50, 1 * U);
    const waitB = await MatchmakingService.join1v1(b56, 1 * U);
    check("D5 enabled: +6 waiter skipped, seeker creates own",
        waitA.action === "CREATED" &&
        waitB.action === "CREATED" &&
        waitB.match.id !== waitA.match.id,
        `${waitA.action}/${waitB.action}`);
    const escrows = await pool.query(
        `SELECT count(*)::int AS n FROM escrows
          WHERE user_id = ANY($1::uuid[]) AND status = 'LOCKED'`,
        [[a50, b56]]);
    check("D6 each seeker escrowed exactly once",
        escrows.rows[0].n === 2);
    await MatchmakingService.cancelWaitingMatch(waitA.match.id, a50);
    await MatchmakingService.cancelWaitingMatch(waitB.match.id, b56);

    // Bronze vs Diamond inside window never seated together;
    // eligible Silver takes the FIFO Bronze match.
    await updatePlatformConfig(pool,
        { levelTierConfig: CLOSE_FIXTURE }, admin);
    const bronze = await makeUser("bronze", 5);
    const diamond = await makeUser("diamond", 10);
    const silver = await makeUser("silver", 7);
    const bMatch = await MatchmakingService.join1v1(bronze, 2 * U);
    const dMatch = await MatchmakingService.join1v1(diamond, 2 * U);
    check("D7 Bronze waiter not paired with Diamond seeker",
        bMatch.action === "CREATED" &&
        dMatch.action === "CREATED" &&
        dMatch.match.id !== bMatch.match.id,
        `${bMatch.action}/${dMatch.action}`);
    const sMatch = await MatchmakingService.join1v1(silver, 2 * U);
    check("D8 eligible seeker joins FIFO eligible match",
        sMatch.action === "JOINED" &&
        sMatch.match.id === bMatch.match.id,
        sMatch.action);
    await MatchmakingService.cancelWaitingMatch(bMatch.match.id, bronze);
    await MatchmakingService.cancelWaitingMatch(dMatch.match.id, diamond);

    // Practice exempt while enabled.
    const practice = await MatchmakingService.join1v1(low, 0);
    check("D9 Practice queue exempt while enabled",
        practice.action === "CREATED" && practice.practice === true);
    await MatchmakingService.cancelWaitingMatch(
        practice.match.id, low);

    // 059 constraints bite on direct SQL.
    let badKeyRefused = false;
    try {
        await pool.query(
            `INSERT INTO platform_settings (key, value)
             VALUES ('level_tier_bogus', '{}'::jsonb)`);
    } catch { badKeyRefused = true; }
    let badShapeRefused = false;
    try {
        await pool.query(
            `INSERT INTO platform_settings (key, value)
             VALUES ('level_tier_config', '5'::jsonb)
             ON CONFLICT (key) DO UPDATE SET value = '5'::jsonb`);
    } catch { badShapeRefused = true; }
    check("D10 059 CHECKs refuse bad key / non-object value",
        badKeyRefused && badShapeRefused);

    // Leave the scratch config as shipped: disabled.
    await updatePlatformConfig(pool,
        { levelTierConfig: { enabled: false } }, admin);
    await pool.end();
}

console.log(`\n  ${passed} passed, ${failed} failed\n`);
process.exit(failed === 0 ? 0 : 1);
