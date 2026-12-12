// ============================================================
// STAKE CONFIGURATION
// ============================================================
//
// Covers the venues and their stakes: the amounts themselves, the
// prize arithmetic, affordability, and - most importantly - the
// pairing between what the lobby OFFERS and what the server
// ALLOWS.
//
// 2026-12-07: five tiers (2 to 50 USDT) became sixteen city
// venues, 1 USDT doubling to 32,768. Section A pins the list.
//
// ---- the pairing is the point ----
// src/match/StakeConfig.js decides what a player is shown.
// server/config/stakes.js decides what a player may be charged.
// A tier in the first but not the second is a room that cannot
// be played; a fee in the second but not the first is a stake
// nobody can reach. Section D asserts the two lists are equal in
// BOTH directions, so neither file can drift alone.
//
// Run: node src/match/tests/StakeConfigTest.js

import {
    STAKE_TIERS,
    PLATFORM_FEE_BPS,
    PLAYERS_PER_MATCH,
    DEFAULT_STAKE_ID,
    findStake,
    findStakeByEntryFee,
    defaultStake,
    potUnits,
    platformFeeUnits,
    winnerPrizeUnits,
    canAfford,
    shortfallUnits,
    describeStakes
} from "../StakeConfig.js";

import {
    allowedEntryFeeList,
    isAllowedEntryFee
} from "../../../server/config/stakes.js";

import { UNITS_PER_USDT, formatUsdt } from "../../shared/money.js";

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

console.log("\nSTAKE CONFIGURATION\n");

// ============================================================
section("A. the sixteen venues");
// ============================================================

{
    check("A1 sixteen venues are defined", STAKE_TIERS.length === 16);

    const expected = [
        ["london", "DOWNTOWN LONDON", 1],
        ["sydney", "SYDNEY HARBOUR LOUNGE", 2],
        ["lisbon", "LISBON SUMMER CLUB", 4],
        ["tokyo", "TOKYO LANTERN HALL", 8],
        ["las-vegas", "LAS VEGAS NEON ROOM", 16],
        ["jakarta", "JAKARTA RING OF FIRE", 32],
        ["toronto", "TORONTO LAKESHORE SUITE", 64],
        ["cairo", "CAIRO NILE LOUNGE", 128],
        ["dubai", "DUBAI SKY LOUNGE", 256],
        ["shanghai", "SHANGHAI BUND CLUB", 512],
        ["paris", "PARIS ROOFTOP CLUB", 1024],
        ["rio", "RIO CARNIVAL CLUB", 2048],
        ["istanbul", "ISTANBUL BOSPHORUS HALL", 4096],
        ["venice", "VENICE MASQUERADE HALL", 8192],
        ["monaco", "MONACO RIVIERA CLUB", 16384],
        ["manhattan", "MANHATTAN PENTHOUSE", 32768]
    ];

    check("A1b in this order, cheapest first",
        STAKE_TIERS.map((t) => t.id).join(",") ===
        expected.map((e) => e[0]).join(","),
        STAKE_TIERS.map((t) => t.id).join(","));

    for (const [id, name, fee] of expected) {

        const tier = findStake(id);

        check(`A2 ${id} exists`, Boolean(tier));

        check(`A2 ${id} is called ${name} and has a subtitle`,
            tier && tier.name === name &&
            typeof tier.subtitle === "string" &&
            tier.subtitle.length > 0,
            tier ? `${tier.name}/${tier.subtitle}` : "");

        check(`A2 ${id} entry fee is ${fee} USDT`,
            tier && tier.entryFeeUnits === usdt(fee),
            tier ? String(tier.entryFeeUnits) : "");

        check(`A2 ${id} plays on its own table`,
            tier && tier.environment === id,
            tier ? tier.environment : "");

    }

    check("A3 each entry doubles the one before, from 1 USDT",
        STAKE_TIERS[0].entryFeeUnits === usdt(1) &&
        STAKE_TIERS.every((t, i) =>
            i === 0 ||
            t.entryFeeUnits === STAKE_TIERS[i - 1].entryFeeUnits * 2));

    check("A3b and the last is 32,768 USDT",
        STAKE_TIERS[STAKE_TIERS.length - 1].entryFeeUnits ===
        usdt(32768));

    check("A4 every fee is a positive safe integer, and so is a " +
        "16-player pot of the largest",
        STAKE_TIERS.every(
            (t) => Number.isSafeInteger(t.entryFeeUnits) &&
                t.entryFeeUnits > 0) &&
        Number.isSafeInteger(usdt(32768) * 16));

    check("A5 ids are unique",
        new Set(STAKE_TIERS.map((t) => t.id)).size === 16);

    check("A6 environment ids are unique",
        new Set(STAKE_TIERS.map((t) => t.environment)).size === 16);

    check("A6b names are unique",
        new Set(STAKE_TIERS.map((t) => t.name)).size === 16);

    check("A7 the default venue is the first, at 1 USDT",
        DEFAULT_STAKE_ID === "london" &&
        defaultStake().entryFeeUnits === usdt(1));

    check("A8 the tier list is frozen",
        Object.isFrozen(STAKE_TIERS) &&
        STAKE_TIERS.every((t) => Object.isFrozen(t)));

    check("A9 tier ranks run 1 to 16 in order",
        STAKE_TIERS.every((t, i) => t.tier === i + 1));
}

// ============================================================
section("B. prize arithmetic (winner takes the full pot)");
// ============================================================

{
    // The live settlement pays the winner the FULL pot - there
    // is no rake and no house wallet. The display follows the
    // backend, not the other way round.
    check("B1 the platform fee is 10% (1000 bps), decided 2026-12-06", PLATFORM_FEE_BPS === 1000);
    check("B2 a match is two players", PLAYERS_PER_MATCH === 2);

    // entry -> pot -> what the winner is ACTUALLY paid (the pot
    // less the 10% fee), at both ends and in the middle.
    const table = [
        ["london", 1, 2, 1.8],
        ["sydney", 2, 4, 3.6],
        ["tokyo", 8, 16, 14.4],
        ["dubai", 256, 512, 460.8],
        ["paris", 1024, 2048, 1843.2],
        ["manhattan", 32768, 65536, 58982.4]
    ];

    for (const [id, entry, pot, prize] of table) {

        const tier = findStake(id);

        check(`B3 ${id}: ${entry} entry -> ${pot} pot`,
            potUnits(tier) === usdt(pot),
            String(potUnits(tier)));

        check(`B4 ${id}: winner takes ${prize}`,
            winnerPrizeUnits(tier) === usdt(prize),
            String(winnerPrizeUnits(tier)));

    }

    check("B5 fee + prize always equals the pot exactly",
        STAKE_TIERS.every((t) =>
            platformFeeUnits(t) + winnerPrizeUnits(t)
                === potUnits(t)));

    // ---- THE ANTI-DRIFT ASSERTION ----
    //
    // The displayed prize must equal what settlement actually
    // credits: the whole pot. If a rake is ever added server-side
    // this fails, which is the point - the two must move together
    // or not at all.
    check("B5b the displayed prize is the pot minus the 10% fee",
        STAKE_TIERS.every(
            (t) => winnerPrizeUnits(t) === potUnits(t) - platformFeeUnits(t)));

    check("B5c a 10% fee is withheld from every tier",
        STAKE_TIERS.every((t) => platformFeeUnits(t) === potUnits(t) / 10));

    check("B5d a 1 USDT venue advertises 1.8 USDT",
        winnerPrizeUnits(findStake("london")) === usdt(1.8));

    check("B5e a 32,768 USDT venue advertises 58,982.4 USDT",
        winnerPrizeUnits(findStake("manhattan")) === usdt(58982.4));

    check("B6 every prize is a whole number of units",
        STAKE_TIERS.every(
            (t) => Number.isInteger(winnerPrizeUnits(t))));

    check("B7 the winner always beats their own entry fee",
        STAKE_TIERS.every(
            (t) => winnerPrizeUnits(t) > t.entryFeeUnits));

    check("B8 a missing tier yields 0, never NaN",
        potUnits(null) === 0 && winnerPrizeUnits(null) === 0);
}

// ============================================================
section("C. affordability and locking");
// ============================================================

{
    const london = findStake("london");

    check("C1 exact balance affords the room",
        canAfford(london, usdt(1)) === true);

    check("C2 one unit short does not",
        canAfford(london, usdt(1) - 1) === false);

    check("C3 zero affords nothing",
        canAfford(london, 0) === false);

    // A worked example: 48 USDT covers London to Jakarta (1..32)
    // and stops at Toronto (64).
    const balance = usdt(48);

    const described = describeStakes(balance);

    const byId = Object.fromEntries(
        described.map((d) => [d.id, d]));

    check("C4 48 USDT unlocks the six venues up to 32 USDT",
        ["london", "sydney", "lisbon", "tokyo", "las-vegas", "jakarta"]
            .every((id) => byId[id].locked === false));

    check("C5 48 USDT locks Toronto and everything above it",
        described.slice(6).every((d) => d.locked === true) &&
        byId.toronto.locked === true);

    check("C6 Toronto's shortfall is exactly 16 USDT",
        byId.toronto.shortfallUnits === usdt(16),
        String(byId.toronto.shortfallUnits));

    check("C6b and it renders as 16 USDT",
        formatUsdt(byId.toronto.shortfallUnits)
            === formatUsdt(usdt(16)));

    check("C6c the top venue's shortfall is 32,720 USDT",
        byId.manhattan.shortfallUnits === usdt(32720) &&
        formatUsdt(byId.manhattan.shortfallUnits, { group: true }) ===
            "32,720 USDT");

    check("C7 an affordable room reports no shortfall",
        byId.london.shortfallUnits === 0);

    // An UNKNOWN balance must not be treated as zero. Locking
    // every room because a wallet request failed would be worse
    // than letting the server refuse the join.
    for (const unknown of [null, undefined, NaN, "48", 1.5]) {

        check(`C8 balance ${String(unknown)} is "cannot say"`,
            canAfford(london, unknown) === null);

    }

    check("C9 unknown balance leaves every room unlocked",
        describeStakes(null).every((d) => d.locked === false));

    check("C10 unknown balance reports no shortfall",
        describeStakes(null).every(
            (d) => d.shortfallUnits === 0));

    check("C11 a balance of the top entry unlocks everything",
        describeStakes(usdt(32768)).every(
            (d) => d.locked === false));

    check("C12 describeStakes preserves tier order",
        described.map((d) => d.id).join(",") ===
        STAKE_TIERS.map((t) => t.id).join(","));

    check("C13 describeStakes carries the environment id",
        byId.tokyo.environment === "tokyo" &&
        byId.manhattan.environment === "manhattan");

    check("C14 describeStakes carries the prize (net of fee)",
        byId.tokyo.prizeUnits === usdt(14.4));

    check("C15 canAfford(null tier) is false, not null",
        canAfford(null, usdt(10)) === false);
}

// ============================================================
section("D. the client offer matches the server allowlist");
// ============================================================

{
    const clientFees = STAKE_TIERS
        .map((t) => t.entryFeeUnits)
        .sort((a, b) => a - b);

    const serverFees = allowedEntryFeeList();

    check("D1 every offered tier is allowed by the server",
        clientFees.every((f) => isAllowedEntryFee(f)),
        clientFees.filter((f) => !isAllowedEntryFee(f)).join(","));

    check("D2 the server allows nothing the lobby cannot reach",
        serverFees.every(
            (f) => clientFees.includes(f)),
        serverFees.filter(
            (f) => !clientFees.includes(f)).join(","));

    check("D3 the two lists are identical",
        clientFees.join(",") === serverFees.join(","),
        `${clientFees.join(",")} vs ${serverFees.join(",")}`);

    // The frontend must never be able to invent an amount.
    check("D4 an unlisted amount is refused by the server",
        !isAllowedEntryFee(3_000_000) &&
        !isAllowedEntryFee(1) &&
        !isAllowedEntryFee(49_999_999));

    check("D4b the old tiers that are not powers of two are gone",
        !isAllowedEntryFee(usdt(5)) && !isAllowedEntryFee(usdt(10)) &&
        !isAllowedEntryFee(usdt(25)) && !isAllowedEntryFee(usdt(50)));

    check("D4c and nothing above the top venue is allowed",
        !isAllowedEntryFee(usdt(65536)));

    check("D5 a float is refused even at a listed value",
        !isAllowedEntryFee(2_000_000.5));

    check("D6 a numeric string is refused",
        !isAllowedEntryFee("2000000"));
}

// ============================================================
section("E. lookup helpers do not invent stakes");
// ============================================================

{
    check("E1 an unknown id returns null, not a default",
        findStake("free") === null &&
        findStake("") === null);

    check("E2 a non-string id returns null",
        findStake(null) === null &&
        findStake(2_000_000) === null &&
        findStake({ id: "tokyo" }) === null);

    check("E2b the retired tier ids are gone",
        ["starter", "club", "pro", "elite", "high-roller"]
            .every((id) => findStake(id) === null));

    check("E3 reverse lookup finds the tier by fee",
        findStakeByEntryFee(usdt(8)).id === "tokyo" &&
        findStakeByEntryFee(usdt(32768)).id === "manhattan");

    check("E4 reverse lookup of an unlisted fee is null",
        findStakeByEntryFee(usdt(3)) === null &&
        findStakeByEntryFee(2_000_000.5) === null &&
        findStakeByEntryFee("2000000") === null);

    check("E5 every tier round-trips id -> fee -> id",
        STAKE_TIERS.every(
            (t) => findStakeByEntryFee(t.entryFeeUnits).id === t.id));
}

console.log(`\n  ${passed} passed, ${failed} failed\n`);

process.exitCode = failed === 0 ? 0 : 1;
