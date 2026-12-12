// ============================================================
// TOURNAMENT BRACKET ENGINE
// ============================================================
//
// The pure bracket: generation, seeding, advancement and
// standings, for 4, 8 and 16 players.
//
// The properties asserted here are the ones a tournament's
// integrity rests on - every registered player gets exactly one
// slot, the same input always produces the same bracket, a match
// cannot be resolved twice, and nobody who did not play a match
// can win it.
//
// Run: node src/tournament/tests/TournamentBracketTest.js

import {
    SUPPORTED_SIZES,
    SLOT,
    seedOrder,
    roundName,
    createBracket,
    advance,
    playableMatches,
    currentMatchFor,
    isEliminated,
    isComplete,
    standings
} from "../TournamentBracket.js";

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

/** p1..pN, in seed order. */
const players = (n) =>
    Array.from({ length: n }, (_, i) => `p${i + 1}`);

/**
 * Plays a whole bracket through, always advancing slot A.
 * Returns the finished bracket.
 */
function playOut(bracket, pick = (m) => m.playerA) {

    let b = bracket;

    while (!isComplete(b)) {

        const next = playableMatches(b)[0];

        if (!next) {
            break;
        }

        b = advance(b, next.id, pick(next));

    }

    return b;

}

console.log("\nTOURNAMENT BRACKET ENGINE\n");

// ============================================================
section("A. seeding is standard and deterministic");
// ============================================================

{
    check("A1 four-player seed order",
        seedOrder(4).join(",") === "1,4,2,3", seedOrder(4).join(","));

    check("A2 eight-player seed order",
        seedOrder(8).join(",") === "1,8,4,5,2,7,3,6",
        seedOrder(8).join(","));

    check("A3 sixteen-player seed order starts 1,16",
        seedOrder(16)[0] === 1 && seedOrder(16)[1] === 16);

    for (const size of SUPPORTED_SIZES) {

        const order = seedOrder(size);

        check(`A4 size ${size}: every seed appears once`,
            new Set(order).size === size && order.length === size);

        check(`A5 size ${size}: seeds are 1..${size}`,
            order.every((s) => s >= 1 && s <= size));

        // The defining property of a correct bracket.
        check(`A6 size ${size}: seeds 1 and 2 are in opposite halves`,
            order.indexOf(1) < size / 2 &&
            order.indexOf(2) >= size / 2);

        check(`A7 size ${size}: order is deterministic`,
            seedOrder(size).join(",") === order.join(","));

    }

    check("A8 an unsupported size is refused",
        threw(() => seedOrder(6)) &&
        threw(() => seedOrder(2)) &&
        threw(() => seedOrder(32)));
}

// ============================================================
section("B. generation for 4, 8 and 16");
// ============================================================

{
    for (const size of SUPPORTED_SIZES) {

        const b = createBracket(players(size));

        const expectedRounds = Math.log2(size);

        check(`B1 size ${size}: ${expectedRounds} rounds`,
            b.rounds === expectedRounds);

        check(`B2 size ${size}: ${size - 1} matches`,
            b.matches.length === size - 1,
            String(b.matches.length));

        const firstRound = b.matches.filter((m) => m.round === 1);

        check(`B3 size ${size}: ${size / 2} first-round matches`,
            firstRound.length === size / 2);

        // Every player, exactly once, no gaps.
        const seated = firstRound
            .flatMap((m) => [m.playerA, m.playerB]);

        check(`B4 size ${size}: every player has a slot`,
            seated.length === size &&
            new Set(seated).size === size);

        check(`B5 size ${size}: no player is missing`,
            players(size).every((p) => seated.includes(p)));

        check(`B6 size ${size}: no duplicate player`,
            seated.filter((p) => p === "p1").length === 1);

        // Later rounds start empty.
        check(`B7 size ${size}: later rounds are empty`,
            b.matches.filter((m) => m.round > 1)
                .every((m) => m.playerA === null &&
                    m.playerB === null));

        // Exactly one final, and it leads nowhere.
        const finals = b.matches.filter(
            (m) => m.nextMatchId === null);

        check(`B8 size ${size}: exactly one final`,
            finals.length === 1 &&
            finals[0].round === expectedRounds);

        // Every non-final match feeds a real match.
        check(`B9 size ${size}: next-match links all resolve`,
            b.matches
                .filter((m) => m.nextMatchId)
                .every((m) => b.matches.some(
                    (t) => t.id === m.nextMatchId)));

        check(`B10 size ${size}: each next match is one round later`,
            b.matches
                .filter((m) => m.nextMatchId)
                .every((m) => {
                    const t = b.matches.find(
                        (x) => x.id === m.nextMatchId);
                    return t.round === m.round + 1;
                }));

        // Two matches feed each later match - one into each slot.
        check(`B11 size ${size}: every slot is fed exactly once`,
            b.matches
                .filter((m) => m.round > 1)
                .every((target) => {
                    const feeders = b.matches.filter(
                        (m) => m.nextMatchId === target.id);
                    return feeders.length === 2 &&
                        feeders.filter(
                            (f) => f.nextSlot === SLOT.A).length === 1 &&
                        feeders.filter(
                            (f) => f.nextSlot === SLOT.B).length === 1;
                }));

        check(`B12 size ${size}: match ids are unique`,
            new Set(b.matches.map((m) => m.id)).size ===
            b.matches.length);

        check(`B13 size ${size}: nothing starts resolved`,
            b.matches.every((m) => !m.resolved && m.winner === null));

        check(`B14 size ${size}: no champion yet`,
            b.championId === null && isComplete(b) === false);

    }

    // Same input, same bracket - byte for byte.
    const a = createBracket(players(8));
    const c = createBracket(players(8));

    check("B15 generation is deterministic",
        JSON.stringify(a) === JSON.stringify(c));

    check("B16 the bracket is frozen",
        Object.isFrozen(a) && Object.isFrozen(a.matches));
}

// ============================================================
section("C. generation refuses bad input");
// ============================================================

{
    check("C1 an unsupported size is refused",
        threw(() => createBracket(players(6))) &&
        threw(() => createBracket(players(3))));

    check("C2 too few players for the declared size",
        threw(() => createBracket(players(6), { size: 8 })));

    check("C3 too many players",
        threw(() => createBracket(players(9), { size: 8 })));

    check("C4 a duplicate player is refused",
        threw(() => createBracket(
            ["a", "b", "c", "a"])));

    check("C5 an empty id is refused",
        threw(() => createBracket(["a", "b", "c", ""])));

    check("C6 a non-string id is refused",
        threw(() => createBracket(["a", "b", "c", 4])));

    check("C7 a non-array is refused",
        threw(() => createBracket(null)) &&
        threw(() => createBracket("abcd")));
}

// ============================================================
section("D. advancement");
// ============================================================

{
    const b = createBracket(players(8));

    const first = b.matches[0];

    check("D1 round 1 match 1 is p1 vs p8",
        first.playerA === "p1" && first.playerB === "p8");

    const after = advance(b, first.id, "p1");

    check("D2 the winner is recorded",
        after.matches[0].winner === "p1" &&
        after.matches[0].resolved === true);

    // Immutability: the original is untouched.
    check("D3 the original bracket is unchanged",
        b.matches[0].winner === null &&
        b.matches[0].resolved === false);

    check("D4 a new object is returned", after !== b);

    const target = after.matches.find(
        (m) => m.id === first.nextMatchId);

    check("D5 the winner lands in the next match",
        target.playerA === "p1");

    check("D6 the other slot is still empty",
        target.playerB === null);

    // Only the two affected nodes changed.
    const changed = after.matches.filter((m, i) =>
        JSON.stringify(m) !== JSON.stringify(b.matches[i]));

    check("D7 exactly two nodes changed",
        changed.length === 2, String(changed.length));

    check("D8 they are the played match and its target",
        changed.some((m) => m.id === first.id) &&
        changed.some((m) => m.id === first.nextMatchId));

    check("D9 the loser is eliminated",
        isEliminated(after, "p8") === true);

    check("D10 the winner is not",
        isEliminated(after, "p1") === false);

    check("D11 an untouched player is not eliminated",
        isEliminated(after, "p5") === false);
}

// ============================================================
section("E. advancement refuses everything invalid");
// ============================================================

{
    const b = createBracket(players(8));
    const first = b.matches[0];

    check("E1 an unknown match id is refused",
        threw(() => advance(b, "r9m9", "p1")));

    check("E2 a player who did not play cannot win",
        threw(() => advance(b, first.id, "p5")));

    check("E3 an unknown player cannot win",
        threw(() => advance(b, first.id, "ghost")));

    check("E4 a null winner is refused",
        threw(() => advance(b, first.id, null)));

    // The in-memory half of exactly-once.
    const once = advance(b, first.id, "p1");

    check("E5 a resolved match cannot be resolved again",
        threw(() => advance(once, first.id, "p1")));

    check("E6 not even with the other player",
        threw(() => advance(once, first.id, "p8")));

    // A later match has no players until its feeders resolve.
    const later = b.matches.find((m) => m.round === 2);

    check("E7 an unready match cannot be played",
        threw(() => advance(b, later.id, "p1")));

    check("E8 and refusing it changed nothing",
        b.matches.every((m) => !m.resolved));
}

// ============================================================
section("F. a full tournament plays through");
// ============================================================

{
    for (const size of SUPPORTED_SIZES) {

        const b = createBracket(players(size));

        const done = playOut(b);

        check(`F1 size ${size}: completes`, isComplete(done));

        check(`F2 size ${size}: every match resolved`,
            done.matches.every((m) => m.resolved));

        check(`F3 size ${size}: exactly one champion`,
            typeof done.championId === "string");

        check(`F4 size ${size}: the champion won the final`,
            done.matches.find((m) => m.nextMatchId === null)
                .winner === done.championId);

        check(`F5 size ${size}: the champion is never eliminated`,
            isEliminated(done, done.championId) === false);

        check(`F6 size ${size}: everyone else is eliminated`,
            done.players
                .filter((p) => p !== done.championId)
                .every((p) => isEliminated(done, p)));

        check(`F7 size ${size}: nothing playable remains`,
            playableMatches(done).length === 0);

        // The champion played one match per round.
        const champMatches = done.matches.filter(
            (m) => m.playerA === done.championId ||
                m.playerB === done.championId);

        check(`F8 size ${size}: champion played every round`,
            champMatches.length === done.rounds);

        // Seed 1 wins if slot A always wins.
        check(`F9 size ${size}: top seed wins when A always wins`,
            done.championId === "p1");

    }
}

// ============================================================
section("G. playable matches and the current match");
// ============================================================

{
    const b = createBracket(players(8));

    check("G1 all four first-round matches are playable",
        playableMatches(b).length === 4);

    check("G2 later rounds are not playable yet",
        playableMatches(b).every((m) => m.round === 1));

    check("G3 a player's current match is found",
        currentMatchFor(b, "p1").id === "r1m0");

    check("G4 both players see the same match",
        currentMatchFor(b, "p8").id ===
        currentMatchFor(b, "p1").id);

    const after = advance(b, "r1m0", "p1");

    check("G5 a resolved match is no longer playable",
        playableMatches(after).length === 3 &&
        !playableMatches(after).some((m) => m.id === "r1m0"));

    check("G6 the winner has no match until the other half plays",
        currentMatchFor(after, "p1") === null);

    check("G7 the loser has no match at all",
        currentMatchFor(after, "p8") === null);

    const both = advance(after, "r1m1", "p4");

    check("G8 the round-2 match becomes playable",
        currentMatchFor(both, "p1") !== null &&
        currentMatchFor(both, "p1").round === 2);

    check("G9 and it pairs the two winners",
        currentMatchFor(both, "p1").id ===
        currentMatchFor(both, "p4").id);

    check("G10 an unknown player has no match",
        currentMatchFor(both, "ghost") === null);
}

// ============================================================
section("H. standings");
// ============================================================

{
    // p1 wins throughout.
    const done = playOut(createBracket(players(8)));

    const table = standings(done);

    check("H1 every player is placed", table.length === 8);

    check("H2 the champion is first",
        table[0].playerId === done.championId &&
        table[0].placement === 1);

    check("H3 the champion has no elimination round",
        table[0].eliminatedInRound === null);

    check("H4 the runner-up is second",
        table[1].placement === 2 &&
        table[1].eliminatedInRound === 3);

    // No third-place play-off, so 3rd and 4th are genuinely tied
    // and are reported that way rather than ordered arbitrarily.
    check("H5 the two semi-final losers tie for third",
        table[2].placement === 3 && table[3].placement === 3 &&
        table[2].eliminatedInRound === 2 &&
        table[3].eliminatedInRound === 2);

    check("H6 the four first-round losers tie for fifth",
        table.slice(4).every(
            (e) => e.placement === 5 &&
                e.eliminatedInRound === 1));

    check("H7 placements never decrease down the table",
        table.every((e, i) =>
            i === 0 || e.placement >= table[i - 1].placement));

    // A bracket in progress still reports something sane.
    const partial = advance(createBracket(players(4)), "r1m0", "p1");

    check("H8 a partial bracket still ranks",
        standings(partial).length === 4);

    check("H9 nobody is champion mid-tournament",
        standings(partial)
            .filter((e) => e.eliminatedInRound === null)
            .length === 3);
}

// ============================================================
section("I. round naming");
// ============================================================

{
    check("I1 an 8-player bracket names its rounds",
        roundName(1, 3) === "QUARTER-FINAL" &&
        roundName(2, 3) === "SEMI-FINAL" &&
        roundName(3, 3) === "FINAL");

    check("I2 a 4-player bracket has no quarter-final",
        roundName(1, 2) === "SEMI-FINAL" &&
        roundName(2, 2) === "FINAL");

    check("I3 a 16-player bracket falls back to a number",
        roundName(1, 4) === "ROUND 1" &&
        roundName(2, 4) === "QUARTER-FINAL" &&
        roundName(4, 4) === "FINAL");
}

// ============================================================
section("J. the engine holds no money and no authority");
// ============================================================

{
    const source = await (await import("node:fs/promises"))
        .readFile(
            new URL("../TournamentBracket.js", import.meta.url),
            "utf8");

    const code = source.split("\n")
        .filter((l) => !l.trim().startsWith("//") &&
            !l.trim().startsWith("*"))
        .join("\n");

    check("J1 no money vocabulary anywhere",
        !/entryFee|prize|payout|escrow|wallet|balance|usdt/i
            .test(code));

    check("J2 no database access",
        !/query\(|pool|client\.|SELECT|INSERT|UPDATE/i.test(code));

    check("J3 no randomness - brackets are reproducible",
        !/Math\.random|Date\.now|new Date/.test(code));

    check("J4 no network access",
        !/fetch\(|socket|http/i.test(code));

    const b = createBracket(players(8));

    check("J5 no bracket field carries an amount",
        !JSON.stringify(b).match(/fee|prize|amount|balance/i));
}

console.log(`\n  ${passed} passed, ${failed} failed\n`);

process.exitCode = failed === 0 ? 0 : 1;
