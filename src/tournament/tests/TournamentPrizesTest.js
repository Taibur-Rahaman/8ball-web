// ============================================================
// TOURNAMENT PRIZE DISTRIBUTION
// ============================================================
//
// The one property that matters above all others: the payouts
// must sum to the pool EXACTLY, for every pool, every bracket
// size and every tie shape. A unit that rounds away is a unit
// stranded in escrow that nobody can ever release.
//
// Run: node src/tournament/tests/TournamentPrizesTest.js

import {
    PRIZE_SHARES_BPS,
    payablePlacings,
    sharesFor,
    splitPool,
    distribute,
    isConserved
} from "../TournamentPrizes.js";

import {
    createBracket, advance, playableMatches, isComplete, standings
} from "../TournamentBracket.js";

import { UNITS_PER_USDT } from "../../shared/money.js";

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

function threw(fn) {
    try {
        fn();
        return false;
    } catch {
        return true;
    }
}

const usdt = (n) => n * UNITS_PER_USDT;

const players = (n) =>
    Array.from({ length: n }, (_, i) => `p${i + 1}`);

/** Plays a bracket out, slot A always winning. */
function finished(size) {

    let b = createBracket(players(size));

    while (!isComplete(b)) {
        const next = playableMatches(b)[0];
        b = advance(b, next.id, next.playerA);
    }

    return b;

}

console.log("\nTOURNAMENT PRIZE DISTRIBUTION\n");

// ============================================================
section("A. shares - winner takes all");

{
    check("A1 the champion takes the whole net pool",
        PRIZE_SHARES_BPS.join(",") === "10000");

    check("A2 the shares total 100%",
        PRIZE_SHARES_BPS.reduce((a, b) => a + b, 0) === 10000);

    check("A3 a 4-player bracket pays one placing",
        payablePlacings(4) === 1);

    check("A4 so do 8 and 16",
        payablePlacings(8) === 1 && payablePlacings(16) === 1);

    check("A5 asking for more placings still yields one share",
        sharesFor(2).join(",") === "10000" &&
        sharesFor(3).join(",") === "10000" &&
        sharesFor(9).length === 1);

    check("A6 one placing takes everything",
        sharesFor(1).join(",") === "10000");
}

section("B. splitPool conserves every unit");
// ============================================================

{
    // The commercial cases.
    check("B1 an 8 x 2 USDT net pool goes to one winner",
        splitPool(usdt(14.4), 1).join(",") === String(usdt(14.4)),
        splitPool(usdt(14.4), 1).join(","));

    check("B2 8 x 10 USDT (72 net) - one payout of 72",
        splitPool(usdt(72), 1).join(",") === String(usdt(72)));

    check("B3 4 x 2 USDT (7.2 net) is conserved",
        splitPool(usdt(7.2), 1).reduce((a, b) => a + b, 0) ===
        usdt(7.2));

    // Awkward numbers - the ones that break naive percentage
    // maths.
    const awkward = [
        1, 2, 3, 7, 9, 11, 13, 17, 99, 101, 999, 1001,
        7777777, 123456789, 3, 33, 333, 3333,
        usdt(2) + 1, usdt(50) - 1, 2_000_003
    ];

    for (const pool of awkward) {

        for (const placings of [1, 2, 3]) {

            const parts = splitPool(pool, placings);

            const total = parts.reduce((a, b) => a + b, 0);

            check(`B4 pool ${pool} / ${placings}: sums exactly`,
                total === pool, `${total} vs ${pool}`);

            check(`B5 pool ${pool} / ${placings}: all integers`,
                parts.every((p) => Number.isInteger(p)));

            check(`B6 pool ${pool} / ${placings}: none negative`,
                parts.every((p) => p >= 0));

        }

    }

    check("B7 first place always takes the whole pool",
        [1, 7, 99, usdt(16), 123456789].every(
            (pool) => {
                const p = splitPool(pool, 3);
                return p.length === 1 && p[0] === pool;
            }));

    check("B8 a zero pool pays zero, not NaN",
        splitPool(0, 3).join(",") === "0,0,0");

    check("B9 the smallest possible pool is conserved",
        splitPool(1, 3).reduce((a, b) => a + b, 0) === 1);

    check("B10 and goes to first place",
        splitPool(1, 3)[0] === 1);

    check("B11 a negative pool is refused",
        threw(() => splitPool(-1, 3)));

    check("B12 a float pool is refused",
        threw(() => splitPool(1.5, 3)));

    check("B13 a non-number pool is refused",
        threw(() => splitPool("100", 3)) &&
        threw(() => splitPool(null, 3)) &&
        threw(() => splitPool(NaN, 3)));

    // Determinism.
    check("B14 the same pool always splits the same way",
        splitPool(7777777, 3).join(",") ===
        splitPool(7777777, 3).join(","));
}

// ============================================================
section("C. distribution across real brackets");
// ============================================================

{
    for (const [size, pool] of [
        [4, usdt(8)], [8, usdt(16)], [16, usdt(32)],
        [8, usdt(400)], [16, 123456789], [4, 7]
    ]) {

        const table = standings(finished(size));

        const result = distribute({
            poolUnits: pool,
            bracketSize: size,
            standings: table
        });

        check(`C1 size ${size} pool ${pool}: conserved`,
            isConserved(result),
            `${result.distributedUnits} vs ${pool}`);

        check(`C2 size ${size} pool ${pool}: all integers`,
            result.payouts.every(
                (p) => Number.isInteger(p.amount)));

        check(`C3 size ${size} pool ${pool}: none negative`,
            result.payouts.every((p) => p.amount > 0));

        check(`C4 size ${size} pool ${pool}: champion paid most`,
            result.payouts[0].placement === 1 &&
            result.payouts.every(
                (p) => p.amount <= result.payouts[0].amount));

        // Nobody is paid twice.
        const ids = result.payouts.map((p) => p.playerId);

        check(`C5 size ${size} pool ${pool}: no double payout`,
            new Set(ids).size === ids.length);

        // Only real players are paid.
        check(`C6 size ${size} pool ${pool}: payees played`,
            ids.every((id) => players(size).includes(id)));

    }
}

// ============================================================
section("D. only the champion is paid");

{
    const table = standings(finished(8));

    const result = distribute({
        poolUnits: usdt(14.4),
        bracketSize: 8,
        standings: table
    });

    check("D1 an 8-player bracket pays exactly one player",
        result.payouts.length === 1,
        String(result.payouts.length));

    check("D2 the champion takes the whole net pool",
        result.payouts[0].placement === 1 &&
        result.payouts[0].amount === usdt(14.4));

    check("D3 the runner-up and semi-finalists are not paid",
        !result.payouts.some((p) => p.placement > 1));

    check("D5 and the pool is still exactly conserved",
        isConserved(result));

    const odd = distribute({
        poolUnits: 101,
        bracketSize: 8,
        standings: [
            { playerId: "a", placement: 1 },
            { playerId: "b", placement: 2 },
            { playerId: "c", placement: 3 },
            { playerId: "d", placement: 3 }
        ]
    });

    check("D6 an odd pool is still conserved, all to the champion",
        isConserved(odd) &&
        odd.payouts.length === 1 && odd.payouts[0].playerId === "a" &&
        odd.payouts[0].amount === 101,
        JSON.stringify(odd.payouts));

    check("D7 the result does not depend on row order",
        JSON.stringify(odd.payouts) ===
        JSON.stringify(distribute({
            poolUnits: 101,
            bracketSize: 8,
            standings: [
                { playerId: "d", placement: 3 },
                { playerId: "c", placement: 3 },
                { playerId: "b", placement: 2 },
                { playerId: "a", placement: 1 }
            ]
        }).payouts),
        "row order must not change the result");

    const four = distribute({
        poolUnits: usdt(7.2),
        bracketSize: 4,
        standings: standings(finished(4))
    });

    check("D8 a 4-player bracket pays one placing",
        four.payouts.length === 1,
        String(four.payouts.length));

    check("D9 and still distributes the whole pool",
        isConserved(four));

}

// ============================================================
section("E. no fee is invented, no money is destroyed");
// ============================================================

{
    // The live 1v1 path credits the winner the FULL pot, so a
    // tournament-only rake would either need a house wallet that
    // does not exist or would strand funds in escrow forever.
    const result = distribute({
        poolUnits: usdt(16),
        bracketSize: 8,
        standings: standings(finished(8))
    });

    check("E1 the entire pool is distributed",
        result.distributedUnits === usdt(16));

    check("E2 nothing is withheld",
        result.poolUnits - result.distributedUnits === 0);

    const source = await (await import("node:fs/promises"))
        .readFile(
            new URL("../TournamentPrizes.js", import.meta.url),
            "utf8");

    const code = source.split("\n")
        .filter((l) => !l.trim().startsWith("//") &&
            !l.trim().startsWith("*"))
        .join("\n");

    check("E3 no floating-point money arithmetic",
        !/parseFloat|toFixed|\* 0\.\d|\/ 100(?!_)/.test(code));

    // The real property, fuzzed rather than pattern-matched:
    // no pool and no tie shape may ever produce a fractional
    // payout or lose a unit.
    check("E4 no pool produces a fractional or lost unit",
        (() => {
            for (let pool = 1; pool <= 3000; pool += 7) {
                for (const size of [4, 8, 16]) {
                    const r = distribute({
                        poolUnits: pool,
                        bracketSize: size,
                        standings: standings(finished(size))
                    });
                    if (!isConserved(r)) {
                        return false;
                    }
                    if (!r.payouts.every(
                        (x) => Number.isInteger(x.amount))) {
                        return false;
                    }
                }
            }
            return true;
        })());

    check("E5 no database or wallet access",
        !/client\.query|pool\.connect|UPDATE wallets|INSERT INTO|FOR UPDATE/i
            .test(code));

    check("E6 no clock or randomness",
        !/Date\.now|Math\.random|new Date/.test(code));

    check("E7 conservation is exposed as a checkable invariant",
        isConserved({ poolUnits: 5, distributedUnits: 5 }) === true &&
        isConserved({ poolUnits: 5, distributedUnits: 4 }) === false);

    check("E8 a negative pool is refused by distribute",
        threw(() => distribute({
            poolUnits: -1, bracketSize: 8, standings: []
        })));

    check("E9 a float pool is refused by distribute",
        threw(() => distribute({
            poolUnits: 1.5, bracketSize: 8, standings: []
        })));

    check("E10 empty standings distribute nothing",
        distribute({
            poolUnits: usdt(16), bracketSize: 8, standings: []
        }).distributedUnits === 0);
}

console.log(`\n  ${passed} passed, ${failed} failed\n`);

process.exitCode = failed === 0 ? 0 : 1;
