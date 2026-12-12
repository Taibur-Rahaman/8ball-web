// ============================================================
// SHOT IDENTITY TEST - CP41
// ============================================================
//
// A shot has to say which shot it is.
//
// ---- WHAT WAS WRONG (CP39 finding F2) ----
//
// DUPLICATE_SHOT is the only thing between a replayed pool:shot
// and a second impulse, and it can only refuse an id it has seen.
// Both halves of that mechanism were conditional on the id being
// truthy:
//
//     validateShot:  shot && shot.clientShotId && seenShotIds.has(..)
//     beginShot:     currentShotId = shot.clientShotId || null
//                    if (currentShotId) seenShotIds.add(..)
//
// So a client sending no id - or "", 0, null, false - was never
// compared and never recorded. The protection applied only to
// clients that opted into it. It also disabled the CLIENT's guard:
// beginShot echoed shotId: null, and claimShot() returns true for
// a falsy id, so a duplicated pool:shotAccepted would strike the
// ball twice.
//
// ---- THIS IS A PROTOCOL TIGHTENING ----
//
// The wire contract previously permitted an absent clientShotId
// and now does not. That is deliberate. It is safe because
// PoolNetworkAdapter.sendShot() generates one unconditionally -
// it is not even a parameter, so no caller can suppress it.
//
// ---- PRESENCE AND SHAPE, NOT FORMAT ----
//
// Section B12 is the guard against over-tightening: makeShotId()
// falls back to `shot-<timestamp>-<random>` when crypto.randomUUID
// is unavailable, so a UUID regex would refuse a legitimate id
// from a legitimate client.
//
// Run: node server/tests/ShotIdentityTest.js

import PoolMatchState, {
    SHOT_REJECT
} from "../game/PoolMatchState.js";

let passed = 0;
let failed = 0;

const real = {
    log: console.log, warn: console.warn, error: console.error
};

function check(name, cond, detail = "") {
    if (cond) {
        passed += 1;
        real.log(`  PASS  ${name}`);
    } else {
        failed += 1;
        real.log(`  FAIL  ${name}${detail ? "  " + detail : ""}`);
    }
}

function section(t) {
    real.log(`\n  -- ${t} --`);
}

async function hush(fn) {
    console.log = () => {};
    console.warn = () => {};
    console.error = () => {};
    try {
        return await fn();
    } finally {
        console.log = real.log;
        console.warn = real.warn;
        console.error = real.error;
    }
}

const A = "cp41-user-a";
const B = "cp41-user-b";

/** A well-formed shot, with a fresh id unless one is given. */
const SHOT = (over = {}) => ({
    direction: { x: 0, z: -1 },
    power: 0.5,
    clientShotId: `s-${Math.random().toString(36).slice(2)}`,
    ...over
});

async function makeMatch(id) {
    return hush(() => PoolMatchState.create(id, [A, B]));
}

async function run() {

    real.log("\nSHOT IDENTITY (CP41)\n");

    // ========================================================
    section("A. everything that is not a usable id");
    // ========================================================
    {
        const match = await makeMatch("cp41-a");

        // The missing case is built by DELETING the key, not by
        // setting it undefined - those are different shapes on the
        // wire and both must be refused.
        const missing = SHOT();
        delete missing.clientShotId;

        const cases = [
            ["A1 missing key", missing],
            ["A2 undefined", SHOT({ clientShotId: undefined })],
            ["A3 null", SHOT({ clientShotId: null })],
            ["A4 empty string", SHOT({ clientShotId: "" })],
            ["A5 false", SHOT({ clientShotId: false })],
            ["A6 zero", SHOT({ clientShotId: 0 })],
            ["A7 a number", SHOT({ clientShotId: 12345 })],
            ["A8 an object", SHOT({ clientShotId: { id: "x" } })],
            ["A9 an array", SHOT({ clientShotId: ["x"] })],
            ["A10 a boolean true", SHOT({ clientShotId: true })],
            ["A11 overlong string",
                SHOT({ clientShotId: "x".repeat(101) })]
        ];

        for (const [name, shot] of cases) {

            const verdict = match.validateShot(A, shot);

            check(`${name} -> INVALID_SHOT_ID`,
                verdict.accepted === false &&
                verdict.reason === SHOT_REJECT.INVALID_SHOT_ID,
                `reason=${verdict.reason}`);

        }

        check(
            "A12 nothing was recorded - a refused shot must not " +
            "consume an id",
            match.seenShotIds.size === 0,
            `size=${match.seenShotIds.size}`);

        check("A13 and the shot sequence did not advance",
            (match.shotSequence || 0) === 0,
            `sequence=${match.shotSequence}`);

        match.simulation.dispose();
    }

    // ========================================================
    section("B. ids that ARE usable");
    // ========================================================
    {
        const match = await makeMatch("cp41-b");

        const boundary = "x".repeat(100);

        const cases = [
            ["B11 an ordinary string", "shot-one"],
            ["B12 the non-UUID fallback shape",
                `shot-${Date.now()}-tdmwrjr`],
            ["B13 a real UUID",
                "550e8400-e29b-41d4-a716-446655440000"],
            ["B14 a single character", "x"],
            ["B15 exactly at the 100 bound", boundary]
        ];

        for (const [name, id] of cases) {

            const fresh = await makeMatch(`cp41-b-${name}`);

            const verdict = fresh.validateShot(
                A, SHOT({ clientShotId: id }));

            check(`${name} is accepted`,
                verdict.accepted === true,
                `reason=${verdict.reason}`);

            fresh.simulation.dispose();

        }

        check("B16 the bound is inclusive, not exclusive",
            boundary.length === 100);

        match.simulation.dispose();
    }

    // ========================================================
    section("C. uniqueness");
    // ========================================================
    {
        const match = await makeMatch("cp41-c");

        const shot = SHOT({ clientShotId: "the-only-one" });

        check("C1 the first use is accepted",
            match.validateShot(A, shot).accepted === true);

        match.beginShot(shot);

        check("C2 and admitting it records the id",
            match.seenShotIds.has("the-only-one"));

        await hush(() => match.resolveShot(shot.direction, 0.5));

        // The turn may or may not have passed; ask as whoever is on.
        const verdict = match.validateShot(
            match.currentUserId, SHOT({ clientShotId: "the-only-one" }));

        check("C3 replaying the same id is DUPLICATE_SHOT",
            verdict.reason === SHOT_REJECT.DUPLICATE_SHOT,
            `reason=${verdict.reason}`);

        match.simulation.dispose();
    }

    {
        // A validation-rejected id must stay usable: nothing
        // happened, so nothing was consumed.
        const match = await makeMatch("cp41-c2");

        const refused = match.validateShot(A, SHOT({
            clientShotId: "not-consumed", power: 99
        }));

        check("C4 a shot refused on POWER is refused",
            refused.reason === SHOT_REJECT.INVALID_POWER);

        check("C5 and its id was not consumed",
            match.seenShotIds.has("not-consumed") === false);

        check("C6 so the same id is accepted afterwards",
            match.validateShot(A, SHOT({
                clientShotId: "not-consumed"
            })).accepted === true);

        match.simulation.dispose();
    }

    {
        // ---- A POST-ACCEPT FAILURE KEEPS THE ID CONSUMED ----
        //
        // CP36/CP37 semantics: the shot WAS admitted, the sequence
        // was spent, and pool:shotAccepted went to both clients.
        // Re-admitting it would let a client re-run a shot the
        // server has already broadcast. CP37 recovery re-arms the
        // client, which then generates a fresh id.
        const match = await makeMatch("cp41-c3");

        const shot = SHOT({ clientShotId: "failed-shot" });

        match.validateShot(A, shot);
        match.beginShot(shot);

        const restore = match.simulation.executeShot;
        match.simulation.executeShot = () => {
            throw new Error("injected");
        };

        let threw = false;

        try {
            await hush(() => match.resolveShot(shot.direction, 0.5));
        } catch {
            threw = true;
        }

        match.simulation.executeShot = restore;

        check("C7 the simulation failed after acceptance", threw);

        check("C8 the id REMAINS consumed",
            match.seenShotIds.has("failed-shot"));

        check("C9 so replaying it is still a duplicate",
            match.validateShot(
                match.currentUserId,
                SHOT({ clientShotId: "failed-shot" })
            ).reason === SHOT_REJECT.DUPLICATE_SHOT);

        check("C10 while a FRESH id is accepted - CP37 recovery",
            match.validateShot(
                match.currentUserId, SHOT()).accepted === true);

        match.simulation.dispose();
    }

    // ========================================================
    section("D. ordering is unchanged");
    // ========================================================
    {
        const match = await makeMatch("cp41-d");

        const shot = SHOT({ clientShotId: "seat-test" });

        match.validateShot(A, shot);
        match.beginShot(shot);
        await hush(() => match.resolveShot(shot.direction, 0.5));

        const off = match.currentUserId === A ? B : A;

        check(
            "D1 the same id from the OTHER player is refused for " +
            "the turn, not the duplicate - NOT_YOUR_TURN stays first",
            match.validateShot(off, SHOT({
                clientShotId: "seat-test"
            })).reason === SHOT_REJECT.NOT_YOUR_TURN);

        check("D2 and an INVALID id from the wrong seat is too",
            match.validateShot(off, SHOT({
                clientShotId: null
            })).reason === SHOT_REJECT.NOT_YOUR_TURN,
            "identity is checked after turn ownership");

        match.simulation.dispose();
    }

    {
        // The in-flight lock also stays ahead of identity.
        const match = await makeMatch("cp41-d2");

        const shot = SHOT();
        match.validateShot(A, shot);
        match.beginShot(shot);

        check("D3 SHOT_IN_PROGRESS still outranks INVALID_SHOT_ID",
            match.validateShot(A, SHOT({
                clientShotId: null
            })).reason === SHOT_REJECT.SHOT_IN_PROGRESS);

        match.simulation.dispose();
    }

    // ========================================================
    section("E. legitimate consecutive shots");
    // ========================================================
    //
    // continuesTurn means the same player shoots again. A fresh id
    // must work; only a REPEATED id is refused.
    {
        const match = await makeMatch("cp41-e");

        const first = SHOT({ clientShotId: "run-1" });

        match.validateShot(A, first);
        match.beginShot(first);

        // 0.7, not 0.5: since the WPA legal-break rule, a 0.5 break
        // drives fewer than four balls to a rail, which is an
        // ILLEGAL_BREAK foul - ball in hand behind the head string -
        // and the next shot would need a placement first. 0.6 was
        // legal until the balls grew to x1.32825 (2026-12-07); a
        // bigger ball needs a firmer break, and 0.7 is legal now.
        const result = await hush(
            () => match.resolveShot(first.direction, 0.7));

        check("E0 the first shot resolved",
            !result.error, `error=${result.error}`);

        const shooter = match.currentUserId;

        check("E1 a NEXT shot with a fresh id is accepted",
            match.validateShot(shooter, SHOT()).accepted === true);

        check("E2 while repeating the previous id is refused",
            match.validateShot(shooter, SHOT({
                clientShotId: "run-1"
            })).reason === SHOT_REJECT.DUPLICATE_SHOT);

        match.simulation.dispose();
    }

    // ========================================================
    section("F. ids are scoped to their match");
    // ========================================================
    {
        const one = await makeMatch("cp41-f1");
        const two = await makeMatch("cp41-f2");

        const shot = SHOT({ clientShotId: "shared-id" });

        one.validateShot(A, shot);
        one.beginShot(shot);

        check("F1 match one consumed the id",
            one.seenShotIds.has("shared-id"));

        check("F2 match two has never seen it",
            two.seenShotIds.has("shared-id") === false);

        check(
            "F3 so the SAME id is accepted in a new match - the " +
            "Set belongs to the PoolMatchState",
            two.validateShot(A, SHOT({
                clientShotId: "shared-id"
            })).accepted === true);

        one.simulation.dispose();
        two.simulation.dispose();
    }

    // ========================================================
    section("G. nothing else moved");
    // ========================================================
    {
        const match = await makeMatch("cp41-g");

        const before = {
            sequence: match.shotSequence || 0,
            seen: match.seenShotIds.size,
            over: match.rules.gameOver,
            winner: match.rules.winner,
            seat: match.rules.currentPlayerId
        };

        // A pile of refusals of every kind.
        match.validateShot(A, SHOT({ clientShotId: null }));
        match.validateShot(A, SHOT({ clientShotId: 7 }));
        match.validateShot(A, SHOT({ clientShotId: "x".repeat(200) }));
        match.validateShot(B, SHOT());
        match.validateShot("stranger", SHOT());

        check("G1 no shot sequence was spent",
            (match.shotSequence || 0) === before.sequence,
            `${before.sequence} -> ${match.shotSequence}`);

        check("G2 no id was consumed",
            match.seenShotIds.size === before.seen);

        check("G3 the turn did not move",
            match.rules.currentPlayerId === before.seat);

        check("G4 no game over and no winner - settlement is not " +
            "reachable from a refusal",
            match.rules.gameOver === before.over &&
            match.rules.winner === before.winner);

        // And an accepted shot still advances the sequence exactly
        // as it always did.
        const shot = SHOT();
        match.validateShot(A, shot);
        const accepted = match.beginShot(shot);

        check("G5 an accepted shot still advances the sequence by 1",
            accepted.serverShotId === before.sequence + 1,
            `serverShotId=${accepted.serverShotId}`);

        check("G6 and the broadcast still echoes the client's id",
            accepted.shotId === shot.clientShotId);

        match.simulation.dispose();
    }

    // ========================================================
    section("H. the reason is distinct");
    // ========================================================
    {
        check("H1 INVALID_SHOT_ID exists as a named reason",
            SHOT_REJECT.INVALID_SHOT_ID === "INVALID_SHOT_ID");

        const others = [
            SHOT_REJECT.DUPLICATE_SHOT,
            SHOT_REJECT.NOT_YOUR_TURN,
            SHOT_REJECT.SHOT_IN_PROGRESS,
            SHOT_REJECT.NOT_A_PLAYER,
            SHOT_REJECT.MATCH_NOT_PLAYING,
            SHOT_REJECT.INVALID_POWER,
            SHOT_REJECT.INVALID_DIRECTION,
            SHOT_REJECT.INVALID_ENGLISH,
            SHOT_REJECT.INVALID_CALL,
            SHOT_REJECT.NOT_BALL_IN_HAND,
            SHOT_REJECT.SIMULATION_FAILED
        ];

        check("H2 and is distinct from every other reason",
            !others.includes(SHOT_REJECT.INVALID_SHOT_ID));

        check("H3 no existing reason changed value",
            SHOT_REJECT.DUPLICATE_SHOT === "DUPLICATE_SHOT" &&
            SHOT_REJECT.NOT_YOUR_TURN === "NOT_YOUR_TURN" &&
            SHOT_REJECT.SHOT_IN_PROGRESS === "SHOT_IN_PROGRESS" &&
            SHOT_REJECT.SIMULATION_FAILED === "SIMULATION_FAILED");
    }

    real.log(`\n  ${passed} passed, ${failed} failed\n`);

    process.exit(failed === 0 ? 0 : 1);

}

run().catch((e) => {
    console.log = real.log;
    console.warn = real.warn;
    console.error = real.error;
    console.error(e);
    process.exit(1);
});
