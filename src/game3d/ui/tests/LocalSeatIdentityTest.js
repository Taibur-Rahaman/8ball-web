import GameRules from "../../game/GameRules.js";
import { buildHudModel, resolveLocalSeat } from "../HudModel.js";

// ============================================================
// LOCAL SEAT IDENTITY (CP269)
// ============================================================
//
// ---- THE DEFECT THIS EXISTS FOR ----
//
// The gameplay HUD highlighted the active seat correctly and then
// labelled it with the literal text "YOUR TURN" - on whichever
// seat was active. So on the opponent's turn the game put "YOUR
// TURN" over the OPPONENT's panel, on both players' screens. The
// glow was right and the words were wrong, which is worse than
// having no words: a player reads the sentence, not the border.
//
// The fix adds no new authority. The server's paidGame:started
// payload already carries `players: [{userId, seatNumber}]`, and
// NetworkManager already stored it as `matchPlayers`; nothing had
// ever read it. resolveLocalSeat() turns that map plus the
// authenticated user id into a seat, and the HUD says "YOUR TURN"
// only on that seat.
//
// ---- WHAT IS DELIBERATELY NOT DONE ----
//
// The payload contains NO username and NO avatar - only a userId
// and a seat number. So player NAMES are still "Player 1" and
// "Player 2", and this checkpoint does not invent them. Faking a
// name from a truncated uuid, or labelling seats "You"/"Opponent"
// in place of a name, would both be the HUD asserting something
// the server never said. Section D pins that boundary so a later
// change has to move it deliberately.

let passed = 0;
let failed = 0;

function check(name, condition, detail = "") {
    if (condition) {
        passed += 1;
        console.log(`  PASS  ${name}`);
    } else {
        failed += 1;
        console.error(`  FAIL  ${name}${detail ? `  -> ${detail}` : ""}`);
    }
}

console.log("\nLOCAL SEAT IDENTITY\n");

const SEAT_MAP = [
    { userId: "user-aaa", seatNumber: 1, socketId: null },
    { userId: "user-bbb", seatNumber: 2, socketId: null }
];


// ============================================================
console.log("  -- A. resolveLocalSeat, the happy path --");
// ============================================================

check("A1 seat 1 resolves for the first player",
    resolveLocalSeat(SEAT_MAP, "user-aaa") === 1);

check("A2 seat 2 resolves for the second player",
    resolveLocalSeat(SEAT_MAP, "user-bbb") === 2);

check("A3 a spectator id belongs to no seat",
    resolveLocalSeat(SEAT_MAP, "user-ccc") === null);

check("A4 seat order in the payload is not assumed - a reversed "
    + "map still maps each id to ITS OWN seat",
    resolveLocalSeat([SEAT_MAP[1], SEAT_MAP[0]], "user-aaa") === 1 &&
    resolveLocalSeat([SEAT_MAP[1], SEAT_MAP[0]], "user-bbb") === 2);


// ============================================================
console.log("\n  -- B. resolveLocalSeat refuses to guess --");
// ============================================================
//
// Every one of these is a state a reconnecting or offline client
// really reaches. None may produce a seat, because a wrong seat
// mislabels the whole match for the person reading it.

for (const [label, players] of [
    ["no seat map at all", null],
    ["undefined seat map", undefined],
    ["an object instead of an array", { userId: "user-aaa" }],
    ["an empty map", []],
    ["a map of nulls", [null, undefined]],
    ["a map of strings", ["user-aaa"]]
]) {
    check(`B-${label} yields null`,
        resolveLocalSeat(players, "user-aaa") === null,
        String(resolveLocalSeat(players, "user-aaa")));
}

check("B7 a missing user id yields null",
    resolveLocalSeat(SEAT_MAP, null) === null &&
    resolveLocalSeat(SEAT_MAP, undefined) === null &&
    resolveLocalSeat(SEAT_MAP, "") === null);

check("B8 ids are compared EXACTLY: case and whitespace are not "
    + "normalised, because two ids that differ are two users",
    resolveLocalSeat(SEAT_MAP, "USER-AAA") === null &&
    resolveLocalSeat(SEAT_MAP, " user-aaa") === null);

check("B9 a non-integer seat number yields null rather than a "
    + "value that would compare false against the rules' seat",
    resolveLocalSeat(
        [{ userId: "user-aaa", seatNumber: "1" }], "user-aaa"
    ) === null &&
    resolveLocalSeat(
        [{ userId: "user-aaa", seatNumber: 1.5 }], "user-aaa"
    ) === null &&
    resolveLocalSeat(
        [{ userId: "user-aaa", seatNumber: null }], "user-aaa"
    ) === null);


// ============================================================
console.log("\n  -- C. the model carries the seat and the "
    + "derived flag --");
// ============================================================

{
    const rules = new GameRules();
    rules.currentPlayerId = 1;

    const asSeat1 = buildHudModel(rules, { localSeat: 1 });
    const asSeat2 = buildHudModel(rules, { localSeat: 2 });
    const unknown = buildHudModel(rules);

    check("C1 the seat is passed through unchanged",
        asSeat1.localSeat === 1 && asSeat2.localSeat === 2);

    check("C2 localIsCurrent is true for the seat that is on turn",
        asSeat1.localIsCurrent === true);

    check("C3 and false for the seat that is not",
        asSeat2.localIsCurrent === false);

    check("C4 an unknown seat is null, NOT a default of 1",
        unknown.localSeat === null);

    check("C5 an unknown seat is never 'current' - the HUD would "
        + "rather say nothing than tell one of the two players "
        + "the wrong thing",
        unknown.localIsCurrent === false);

    rules.currentPlayerId = 2;

    const flipped1 = buildHudModel(rules, { localSeat: 1 });
    const flipped2 = buildHudModel(rules, { localSeat: 2 });

    check("C6 AND IT IS A DISCRIMINATION, not a constant: after "
        + "the turn passes, the same two seats swap answers",
        flipped1.localIsCurrent === false &&
        flipped2.localIsCurrent === true);

    check("C7 the active-panel highlight still keys on the "
        + "authoritative turn and is unchanged by any of this",
        flipped1.currentPlayer === 2 && asSeat1.currentPlayer === 1);
}


// ============================================================
console.log("\n  -- D. the HUD text, and the boundary --");
// ============================================================

{
    const { readFile } = await import("node:fs/promises");
    const { fileURLToPath } = await import("node:url");
    const path = await import("node:path");

    const here = path.dirname(fileURLToPath(import.meta.url));
    const hud = await readFile(
        path.join(here, "..", "GameplayHUD.js"), "utf8");

    check("D1 the HUD labels the local seat 'YOUR TURN' and the "
        + "other seat 'THEIR TURN', chosen from model.localSeat",
        /model\.localSeat === id/.test(hud) &&
        /"THEIR TURN"/.test(hud));

    check("D2 an unknown seat keeps the original wording, which "
        + "is correct for a hot-seat game",
        /Number\.isInteger\(model\.localSeat\)/.test(hud));

    check("D3 the label is memoized like every other HUD write, "
        + "so this costs no per-frame DOM work",
        /_set\(`turnLabel\$\{id\}`/.test(hud));

    // ---- THE BOUNDARY, CROSSED ON PURPOSE (2026-12-06) ----
    //
    // This assertion used to say the seat map carried NO name,
    // and that a later change adding one should come back here.
    // That change came: the server's paidGame:started seat map
    // now carries each player's username (MatchService.getPlayers
    // joins users for it) and the HUD names the seats with it -
    // see applySeatNames in HudModel.js and SeatNamesTest. What
    // has not changed is identity: seats, turns and money still
    // key on userId and seatNumber, and the name is display-only.
    const serverEmit = await readFile(
        path.join(here, "..", "..", "..", "..",
            "server", "server.js"), "utf8");

    const seatMapBlock = serverEmit
        .split("players: players.map((player) => ({")[1]
        ?.split("}))")[0] ?? "";

    check("D4 the server's seat map keys on userId and seatNumber, "
        + "and carries the player's username only as a display "
        + "extra - the real name from the users table, nothing "
        + "invented",
        /userId: player\.user_id/.test(seatMapBlock) &&
        /seatNumber: player\.seat_number/.test(seatMapBlock) &&
        /username: typeof player\.username === "string"/
            .test(seatMapBlock) &&
        !/displayName/.test(seatMapBlock),
        seatMapBlock.replace(/\s+/g, " ").slice(0, 120));

    check("D5 and the HUD does not fabricate one from the user "
        + "id either - no slicing of an id into a label",
        !/localPlayerId\.slice|userId\.slice/.test(hud));
}


console.log(`\n  ${passed} passed, ${failed} failed\n`);

process.exit(failed === 0 ? 0 : 1);
