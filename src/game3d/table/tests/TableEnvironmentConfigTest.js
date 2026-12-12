// ============================================================
// TABLE ENVIRONMENT CONFIGURATION
// ============================================================
//
// The stake-tier venues: that all sixteen exist, that they pair
// exactly with the stake tiers, that the premium progression is
// real rather than a palette swap, and - the one that matters
// most in a money game - that no venue can be made so dramatic
// that the balls stop being readable.
//
// 2026-12-07: five rooms (pool hall to high roller) became sixteen
// city venues. Every ladder check below runs across all sixteen,
// so each step up from London to Manhattan has to be a real step.
//
// Section F is the security boundary: the environment is derived
// FROM the server's entry fee and touches nothing else.
//
// Run: node src/game3d/table/tests/TableEnvironmentConfigTest.js

import {
    TABLE_ENVIRONMENTS,
    LEGIBILITY,
    DEFAULT_ENVIRONMENT_ID,
    environmentIds,
    findEnvironment,
    environmentForEntryFee
} from "../TableEnvironmentConfig.js";

import { STAKE_TIERS, findStake } from "../../../match/StakeConfig.js";

import { UNITS_PER_USDT } from "../../../shared/money.js";

import {
    isAllowedEntryFee
} from "../../../../server/config/stakes.js";

let passed = 0;
let failed = 0;

function check(name, cond, detail = "") {
    if (cond) {
        passed += 1;
        console.log(`  PASS  ${name}`);
    } else {
        failed += 1;
        console.log(`  FAIL  ${name}${detail ? "  " + detail : ""}`);
    }
}

function section(t) {
    console.log(`\n  -- ${t} --`);
}

const usdt = (n) => n * UNITS_PER_USDT;

const all = () => Object.values(TABLE_ENVIRONMENTS);

/** Perceptual luminance of a 0xRRGGBB colour, 0..1. */
function luminance(hex) {

    const r = ((hex >> 16) & 0xff) / 255;
    const g = ((hex >> 8) & 0xff) / 255;
    const b = (hex & 0xff) / 255;

    return 0.2126 * r + 0.7152 * g + 0.0722 * b;

}

console.log("\nTABLE ENVIRONMENT CONFIGURATION\n");

// ============================================================
section("A. all sixteen environments exist");
// ============================================================

{
    const expected = [
        "london", "sydney", "lisbon", "tokyo", "las-vegas",
        "jakarta", "toronto", "cairo", "dubai", "shanghai",
        "paris", "rio", "istanbul", "venice", "monaco", "manhattan"
    ];

    check("A1 exactly sixteen environments", all().length === 16);

    for (const id of expected) {
        check(`A2 ${id} exists`,
            Boolean(TABLE_ENVIRONMENTS[id]));
    }

    check("A3 every key matches its own id",
        Object.entries(TABLE_ENVIRONMENTS)
            .every(([key, env]) => key === env.id));

    check("A4 no duplicate ids",
        new Set(all().map((e) => e.id)).size === 16);

    check("A5 no duplicate premium ranks",
        new Set(all().map((e) => e.premium)).size === 16);

    check("A6 premium ranks are 1..16",
        all().map((e) => e.premium).sort((a, b) => a - b).join(",") ===
        Array.from({ length: 16 }, (_, i) => i + 1).join(","));

    check("A7 the default environment exists, and is the first venue",
        Boolean(TABLE_ENVIRONMENTS[DEFAULT_ENVIRONMENT_ID]) &&
        DEFAULT_ENVIRONMENT_ID === "london");

    check("A8 ids are listed in premium order",
        environmentIds().join(",") === expected.join(","));

    check("A9 the config is frozen",
        Object.isFrozen(TABLE_ENVIRONMENTS) &&
        all().every((e) => Object.isFrozen(e)));

    check("A10 every venue's table is named for its venue",
        all().every((e) => findStake(e.id) &&
            findStake(e.id).name === e.name));
}

// ============================================================
section("B. every stake maps to exactly one environment");
// ============================================================

{
    for (const tier of STAKE_TIERS) {

        const env = TABLE_ENVIRONMENTS[tier.environment];

        check(`B1 ${tier.id} -> ${tier.environment} exists`,
            Boolean(env), tier.environment);

    }

    check("B2 no stake references an unknown environment",
        STAKE_TIERS.every(
            (t) => Boolean(TABLE_ENVIRONMENTS[t.environment])),
        STAKE_TIERS
            .filter((t) => !TABLE_ENVIRONMENTS[t.environment])
            .map((t) => t.id).join(","));

    check("B3 no environment is orphaned",
        all().every((e) =>
            STAKE_TIERS.some((t) => t.environment === e.id)),
        all().filter((e) =>
            !STAKE_TIERS.some((t) => t.environment === e.id))
            .map((e) => e.id).join(","));

    check("B4 the mapping is one-to-one",
        new Set(STAKE_TIERS.map((t) => t.environment)).size ===
        all().length);

    check("B5 stake price order matches venue premium order",
        [...STAKE_TIERS]
            .sort((a, b) => a.entryFeeUnits - b.entryFeeUnits)
            .map((t) => TABLE_ENVIRONMENTS[t.environment].premium)
            .join(",") ===
            Array.from({ length: 16 }, (_, i) => i + 1).join(","));
}

// ============================================================
section("C. every environment is completely specified");
// ============================================================

{
    const REQUIRED = {
        cloth: ["key", "tint", "roughness"],
        wood: ["rail", "cabinet", "frame", "insert",
            "roughness", "metalness"],
        trim: ["silver", "silverDark", "brass",
            "metalness", "roughness"],
        pocket: ["leather", "rim"],
        cushion: ["tint"],
        lighting: ["hemisphereSky", "hemisphereGround",
            "hemisphereIntensity", "lampColor", "lampIntensity",
            "auxColor", "auxIntensity", "rimColor",
            "rimIntensity", "grazeColor", "grazeIntensity",
            "exposure"],
        fog: ["color", "near", "far"],
        accents: ["gold", "sight"]
    };

    for (const env of all()) {

        check(`C1 ${env.id} has a name`,
            typeof env.name === "string" && env.name.length > 0);

        check(`C1b ${env.id} has a background colour`,
            Number.isInteger(env.background));

        for (const [group, keys] of Object.entries(REQUIRED)) {

            const missing = keys.filter(
                (k) => env[group] === undefined ||
                    env[group][k] === undefined);

            check(`C2 ${env.id}.${group} is complete`,
                missing.length === 0, missing.join(","));

        }

    }

    check("C3 every colour is a valid 24-bit value",
        all().every((e) =>
            [e.background, e.cloth.tint, e.wood.rail,
                e.trim.brass, e.pocket.leather, e.fog.color]
                .every((c) => Number.isInteger(c) &&
                    c >= 0 && c <= 0xffffff)));

    check("C4 fog near is always closer than far",
        all().every((e) => e.fog.near < e.fog.far));
}

// ============================================================
section("D. the premium progression is real");
// ============================================================

{
    const ordered = [...all()].sort(
        (a, b) => a.premium - b.premium);

    const pairs = ordered.slice(1).map((e, i) => [ordered[i], e]);

    check("D1 each tier's lamp is brighter than the last",
        pairs.every(([lo, hi]) =>
            hi.lighting.lampIntensity > lo.lighting.lampIntensity));

    check("D2 the room gets darker as the stake rises",
        pairs.every(([lo, hi]) =>
            luminance(hi.background) <= luminance(lo.background)));

    check("D3 ambient fill drops - more dramatic, not just brighter",
        pairs.every(([lo, hi]) =>
            hi.lighting.hemisphereIntensity <
            lo.lighting.hemisphereIntensity));

    check("D4 the timber darkens",
        pairs.every(([lo, hi]) =>
            luminance(hi.wood.rail) < luminance(lo.wood.rail)));

    check("D5 the trim becomes more metallic",
        pairs.every(([lo, hi]) =>
            hi.trim.metalness > lo.trim.metalness));

    check("D6 and more polished",
        pairs.every(([lo, hi]) =>
            hi.trim.roughness < lo.trim.roughness));

    check("D7 the cloth is finer at higher stakes",
        pairs.every(([lo, hi]) =>
            hi.cloth.roughness < lo.cloth.roughness));

    check("D8 the grazing accent light strengthens",
        pairs.every(([lo, hi]) =>
            hi.lighting.grazeIntensity >
            lo.lighting.grazeIntensity));

    // The point of the whole exercise: the cheapest and the
    // dearest rooms must not be confusable.
    const starter = TABLE_ENVIRONMENTS.london;
    const high = TABLE_ENVIRONMENTS.manhattan;

    // ---- CP317: THE PROXY WAS WRONG, NOT THE INTENT ----
    //
    // This required luminance(high.wood.rail) < starter * 0.5 -
    // "premium means darker timber". CP316's visual review
    // disproved it, and the CP316 screenshots show why: at
    // high-roller the rail was #1a0d08 (lum 15) against a
    // #020305 background (lum 3). Twelve luminance apart, so the
    // table's frame vanished into the room, the rail layers
    // collapsed into one black mass, and the pocket openings
    // stopped reading as holes because nothing around them was
    // lighter than they were.
    //
    // Darkness is not craftsmanship. The brief's own wording is
    // "dark environment + premium illuminated table", so the
    // BACKGROUND carries the darkness and the TIMBER carries the
    // richness.
    //
    // The intent - starter and dearest must not be confusable -
    // is unchanged and is now measured on four independent axes
    // instead of one. This is strictly harder to satisfy than
    // the single luminance test it replaces.
    const railLum = luminance(high.wood.rail);
    const starterRailLum = luminance(starter.wood.rail);

    check("D9 the top venue is unmistakably the most premium",
        high.premium === 16 &&
        high.lighting.lampIntensity >=
            starter.lighting.lampIntensity * 1.5 &&
        high.trim.metalness >= 0.95 &&
        // brighter metal, not darker wood
        luminance(high.trim.brass) >
            luminance(starter.trim.brass) * 1.2 &&
        // the ROOM is what goes dark
        luminance(high.background) <
            luminance(starter.background) * 0.5);

    // The timber is still deeper than the starter room's - but
    // bounded below, so it can never again sink to where it
    // cannot be told apart from the background.
    check("D9b the rail is deeper than starter, yet still timber",
        railLum < starterRailLum * 0.85 &&
        railLum > starterRailLum * 0.45,
        `rail=${railLum} starter=${starterRailLum}`);

    // The specific failure CP316 saw. A rail that is not clearly
    // lighter than the room behind it has no silhouette, and
    // every layered detail on it is wasted.
    // luminance() is 0..1 (see its definition above), so these
    // thresholds are fractions, not 0-255. The first draft used
    // 35 and 10 and reported every venue as 0.
    check("D9c every venue's rail separates from its background",
        all().every((e) =>
            luminance(e.wood.rail) -
            luminance(e.background) >= 0.13),
        all().map((e) =>
            `${e.id}:${(luminance(e.wood.rail) -
                luminance(e.background)).toFixed(3)}`).join(" "));

    // The rail inlay is the main craftsmanship cue at mobile
    // scale (CP316 finding 4). It has to out-contrast the rail
    // it sits in, at every tier.
    check("D9d the inlay reads against the rail at every venue",
        all().every((e) =>
            luminance(e.wood.insert) -
            luminance(e.wood.rail) >= 0.04),
        all().map((e) =>
            `${e.id}:${(luminance(e.wood.insert) -
                luminance(e.wood.rail)).toFixed(3)}`).join(" "));

    // Was "gold appears only from PRO upward", the third of five
    // rooms and the first premium-styled one. With sixteen venues
    // the rule is the same rule: gold arrives with the premium
    // decoration styles and never leaves again on the way up.
    const goldStyles = ["premium", "luxury", "elite"];

    check("D10 gold arrives with the premium styles and stays",
        ordered.every((e) =>
            e.accents.gold === goldStyles.includes(e.decor.style)) &&
        ordered.every((e, i) =>
            i === 0 || !ordered[i - 1].accents.gold || e.accents.gold) &&
        starter.accents.gold === false && high.accents.gold === true,
        ordered.map((e) => `${e.id}:${e.accents.gold}`).join(" "));

    check("D11 the cloth colour genuinely differs at every venue",
        new Set(all().map((e) => e.cloth.tint)).size === 16);

    // A city table is its own table, not a ladder of one table in
    // sixteen brightnesses: no two venues share their cloth AND
    // their timber AND their metal AND their room.
    check("D12 no two venues are the same table",
        new Set(all().map((e) => [e.cloth.tint, e.wood.rail,
            e.trim.brass, e.background].join("/"))).size === 16);
}

// ============================================================
section("E. no venue can make the table unreadable");
// ============================================================

{
    for (const env of all()) {

        const l = env.lighting;

        check(`E1 ${env.id} keeps enough ambient fill`,
            l.hemisphereIntensity >=
                LEGIBILITY.minHemisphereIntensity,
            String(l.hemisphereIntensity));

        check(`E2 ${env.id} lamp is within the usable band`,
            l.lampIntensity >= LEGIBILITY.minLampIntensity &&
            l.lampIntensity <= LEGIBILITY.maxLampIntensity,
            String(l.lampIntensity));

        check(`E3 ${env.id} keeps the secondary lamps on`,
            l.auxIntensity >= LEGIBILITY.minAuxIntensity,
            String(l.auxIntensity));

        const lum = luminance(env.cloth.tint);

        check(`E4 ${env.id} cloth is neither black nor washed out`,
            lum >= LEGIBILITY.minClothLuminance &&
            lum <= LEGIBILITY.maxClothLuminance,
            lum.toFixed(3));

        // Balls are near-white; the cloth must stay clearly
        // darker or they vanish into it.
        check(`E5 ${env.id} cloth stays darker than the balls`,
            lum < 0.6, lum.toFixed(3));

        check(`E6 ${env.id} exposure stays sane`,
            l.exposure >= 0.8 && l.exposure <= 1.2,
            String(l.exposure));

    }
}

// ============================================================
section("F. selection is deterministic and money-safe");
// ============================================================

{
    // Same input, same venue, every time.
    for (const tier of STAKE_TIERS) {

        const a = environmentForEntryFee(tier.entryFeeUnits);
        const b = environmentForEntryFee(tier.entryFeeUnits);

        check(`F1 ${tier.id} resolves deterministically`,
            a === b && a.id === tier.environment,
            a.id);

    }

    check("F2 Tokyo's 8 USDT resolves to the Tokyo table",
        environmentForEntryFee(usdt(8)).id === "tokyo");

    check("F3 Manhattan's 32,768 USDT resolves to the Manhattan table",
        environmentForEntryFee(usdt(32768)).id === "manhattan");

    // An unknown amount must still yield a playable table. A
    // cosmetic lookup may never block a paid match.
    // usdt(5) and usdt(50) were stakes until 2026-12-07; a match
    // record still carrying one gets the default table.
    for (const bad of [null, undefined, NaN, "8000000",
        1.5, -1, 0, usdt(3), usdt(5), usdt(50), 999]) {

        const env = environmentForEntryFee(bad);

        check(`F4 ${String(bad)} falls back to the default venue`,
            env && env.id === DEFAULT_ENVIRONMENT_ID,
            env && env.id);

    }

    check("F5 an unknown id also falls back, never null",
        findEnvironment("casino").id === DEFAULT_ENVIRONMENT_ID &&
        findEnvironment(null).id === DEFAULT_ENVIRONMENT_ID &&
        findEnvironment(undefined).id === DEFAULT_ENVIRONMENT_ID);

    check("F6 prototype keys cannot be reached",
        findEnvironment("constructor").id ===
            DEFAULT_ENVIRONMENT_ID &&
        findEnvironment("__proto__").id ===
            DEFAULT_ENVIRONMENT_ID);

    // The security boundary. Choosing a venue must not be able
    // to change what a match costs.
    check("F7 no environment carries a money value",
        all().every((e) =>
            e.entryFee === undefined &&
            e.entryFeeUnits === undefined &&
            e.prize === undefined &&
            e.stake === undefined));

    check("F8 the venue does not gate the stake allowlist",
        STAKE_TIERS.every(
            (t) => isAllowedEntryFee(t.entryFeeUnits)));

    // Picking a venue for a fee the server would refuse still
    // yields the default - it cannot mint a new stake.
    check("F9 an unallowed fee yields the default venue",
        !isAllowedEntryFee(usdt(3)) &&
        environmentForEntryFee(usdt(3)).id ===
            DEFAULT_ENVIRONMENT_ID);
}

// ============================================================
section("G. stake selection -> environment -> venue");
// ============================================================

{
    // The whole chain, as the client walks it: the player picks
    // a room, the server reports the fee it created the match
    // at, and the venue is derived from that fee.
    for (const tier of STAKE_TIERS) {

        const chosen = findStake(tier.id);

        // The server echoes the amount it validated.
        const serverReportedFee = chosen.entryFeeUnits;

        const venue = environmentForEntryFee(serverReportedFee);

        check(`G1 ${tier.id}: lobby -> server fee -> ${venue.id}`,
            venue.id === chosen.environment,
            `${chosen.environment} expected, got ${venue.id}`);

    }

    // Both clients derive from the SAME server number, so they
    // cannot disagree - this is the Phase 6 guarantee.
    const playerOne = environmentForEntryFee(usdt(16));
    const playerTwo = environmentForEntryFee(usdt(16));

    check("G2 both players in a match resolve the same venue",
        playerOne === playerTwo && playerOne.id === "las-vegas");

    // A client that lies about its own selection still gets the
    // venue for the fee the server reported.
    const serverSaysSydney = environmentForEntryFee(usdt(2));

    check("G3 the venue follows the server, not the client",
        serverSaysSydney.id === "sydney");
}

// ============================================================
section("F. CP319 rail legibility floor");
// ============================================================
//
// Measured from the CP318 D3D11 renders. The rail and its inlay
// are lit by the hemisphere fill, not by the lamp, so the fill
// floor - not the timber colour - decides whether the rail and
// its decoration read at all.
//
// The CP318 numbers that motivated this, at high-roller:
//
//   rail top      8.6 / 255
//   inlay line    6.8 / 255   (1.8 DARKER than the rail)
//   pocket-rail   1.5 separation
//
// And the proof that albedo is the wrong lever: CP317 raised the
// high-roller rail colour by +33/255 and the render moved by
// +0.5. These assertions exist so nobody - me included - tries
// to fix rail legibility with colour again.
{
    const envs = all();

    check("F1 the fill floor is high enough to light the rail",
        LEGIBILITY.minHemisphereIntensity >= 0.45,
        String(LEGIBILITY.minHemisphereIntensity));

    check("F2 every venue clears that floor",
        envs.every((e) =>
            e.lighting.hemisphereIntensity >=
            LEGIBILITY.minHemisphereIntensity),
        envs.map((e) =>
            `${e.id}:${e.lighting.hemisphereIntensity}`).join(" "));

    // The darkness has to live in the room, not on the table.
    check("F3 the room still darkens across the ladder",
        luminance(envs[envs.length - 1].background) <
        luminance(envs[0].background) * 0.5);

    check("F4 and the fill still decreases - dramatic, not flat",
        envs.every((e, i) =>
            i === 0 ||
            e.lighting.hemisphereIntensity <
            envs[i - 1].lighting.hemisphereIntensity));

    // The top tier must not be starved relative to the baseline.
    // 0.34/0.62 = 0.55 was what produced the inverted inlay.
    check("F5 the top tier keeps most of the baseline fill",
        envs[envs.length - 1].lighting.hemisphereIntensity >=
        envs[0].lighting.hemisphereIntensity * 0.7,
        `${envs[envs.length - 1].lighting.hemisphereIntensity} vs `
        + `${envs[0].lighting.hemisphereIntensity}`);
}

console.log(`\n  ${passed} passed, ${failed} failed\n`);

process.exitCode = failed === 0 ? 0 : 1;
