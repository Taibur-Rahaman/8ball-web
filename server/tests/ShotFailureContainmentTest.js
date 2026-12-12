// ============================================================
// SHOT FAILURE CONTAINMENT TEST - CP36
// ============================================================
//
// The authoritative simulation can throw. Until CP36 nothing
// caught it.
//
// ---- WHAT WAS WRONG (CP35 finding A1) ----
//
// PoolMatchState.resolveShot() cleared shotInProgress on the line
// AFTER executeShot() returned. A throw skipped that line, and the
// match stayed locked forever: every later shot refused with
// SHOT_IN_PROGRESS, by a shot that was no longer in progress. The
// exception then reached the top of a setImmediate callback with
// no handler anywhere - not in the callback, not on the process -
// which is a hard crash taking every other live paid match down
// with it.
//
// ---- WHAT THIS SUITE PROVES ----
//
// Sections A-D and F are BEHAVIOURAL: they run a real
// PoolMatchState against a real Rapier simulation and make it
// throw. Section E is structural, and says so.
//
// ---- WHY THE FAULT IS INJECTED AND NOT PROVOKED ----
//
// Making the real physics throw would mean breaking the real
// physics, which tests the wrong thing and leaves the production
// path worse than it found it. The stub replaces exactly one
// method on one match instance for the duration of one shot, so
// what is under test is the containment, not the fault.
//
// Run: node server/tests/ShotFailureContainmentTest.js

import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import path from "node:path";

import PoolMatchState, {
    SHOT_REJECT
} from "../game/PoolMatchState.js";

const REPO_ROOT = path.resolve(
    path.dirname(fileURLToPath(import.meta.url)),
    "..", ".."
);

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

const A = "cp36-user-a";
const B = "cp36-user-b";

const SHOT = () => ({
    direction: { x: 0, z: -1 },
    power: 0.5,
    clientShotId: `s-${Math.random().toString(36).slice(2)}`
});

async function makeMatch(id) {
    return hush(() => PoolMatchState.create(id, [A, B]));
}

/**
 * Replaces the authoritative simulation's executeShot with one
 * that throws, and returns a function restoring the real one.
 *
 * Scoped to a single instance and reversible on purpose: the very
 * next section needs the same match to work normally, which is
 * the whole point of section C.
 */
function injectThrow(match, message = "injected simulation fault") {

    const original = match.simulation.executeShot;

    match.simulation.executeShot = () => {
        throw new Error(message);
    };

    return () => {
        match.simulation.executeShot = original;
    };

}

async function run() {

    real.log("\nSHOT FAILURE CONTAINMENT (CP36)\n");

    // ========================================================
    section("A. a thrown simulation is contained");
    // ========================================================
    {
        const match = await makeMatch("cp36-a");

        const shot = SHOT();

        check("A0 the shot validates before anything is injected",
            match.validateShot(A, shot).accepted === true);

        match.beginShot(shot);

        check("A1 the match is locked while the shot is in flight",
            match.shotInProgress === true);

        const restore = injectThrow(match);

        let thrown = null;

        try {
            await hush(() => match.resolveShot(shot.direction, 0.5));
        } catch (error) {
            thrown = error;
        }

        restore();

        check(
            "A2 the exception PROPAGATES - resolveShot does not " +
            "swallow it or invent a return value",
            thrown instanceof Error &&
            thrown.message === "injected simulation fault",
            String(thrown));

        check(
            "A3 and the shot lock is released anyway - the " +
            "assertion that fails without the `finally`",
            match.shotInProgress === false,
            `shotInProgress=${match.shotInProgress}`);

        match.simulation.dispose();
    }

    // ========================================================
    section("B. a failed shot is not a successful shot");
    // ========================================================
    {
        const match = await makeMatch("cp36-b");

        const shot = SHOT();

        match.validateShot(A, shot);
        match.beginShot(shot);

        const before = {
            seat: match.rules.currentPlayerId,
            shots: match.rules.shotCount,
            potted: JSON.stringify(match.rules.pottedBalls),
            over: match.rules.gameOver,
            winner: match.rules.winner,
            last: match.rules.lastResult
        };

        const restore = injectThrow(match);

        let result;

        try {
            result = await hush(
                () => match.resolveShot(shot.direction, 0.5));
        } catch {
            result = undefined;
        }

        restore();

        check("B1 no result object is produced at all",
            result === undefined);

        check("B2 the turn did not advance",
            match.rules.currentPlayerId === before.seat,
            `seat=${match.rules.currentPlayerId}`);

        check("B3 shotCount was not incremented",
            match.rules.shotCount === before.shots,
            `shotCount=${match.rules.shotCount}`);

        check("B4 no ball was banked",
            JSON.stringify(match.rules.pottedBalls) ===
                before.potted);

        check(
            "B5 the match is NOT over - so the settlement guard " +
            "in server.js cannot be reached",
            match.rules.gameOver === false &&
            before.over === false);

        check("B6 and there is no winner to pay",
            match.rules.winner === null);

        check(
            "B7 no verdict was manufactured - lastResult is " +
            "untouched",
            match.rules.lastResult === before.last);

        match.simulation.dispose();
    }

    // ========================================================
    section("C. the match survives the failure");
    // ========================================================
    //
    // The point of releasing the lock. Before CP36 this section
    // could not pass: shotInProgress stayed true and every
    // subsequent validateShot returned SHOT_IN_PROGRESS forever.
    {
        const match = await makeMatch("cp36-c");

        const failing = SHOT();

        match.validateShot(A, failing);
        match.beginShot(failing);

        const restore = injectThrow(match);

        try {
            await hush(() => match.resolveShot(failing.direction, 0.5));
        } catch {
            // expected
        }

        restore();

        const next = SHOT();

        const verdict = match.validateShot(A, next);

        check(
            "C1 a subsequent shot is ACCEPTED - the match is not " +
            "permanently locked",
            verdict.accepted === true,
            `reason=${verdict.reason}`);

        check("C2 and specifically not refused as in-progress",
            verdict.reason !== SHOT_REJECT.SHOT_IN_PROGRESS);

        match.beginShot(next);

        const resolved = await hush(
            () => match.resolveShot(next.direction, 0.5));

        check("C3 the real simulation then runs to completion",
            !resolved.error,
            `error=${resolved.error}`);

        check("C4 producing a normal authoritative result",
            Array.isArray(resolved.balls) &&
            typeof resolved.foul === "boolean" &&
            resolved.nextPlayerSeat > 0);

        check("C5 and the lock is clear afterwards",
            match.shotInProgress === false);

        match.simulation.dispose();
    }

    // ========================================================
    section("D. the successful path is unchanged");
    // ========================================================
    {
        const match = await makeMatch("cp36-d");

        const shot = SHOT();

        check("D1 validation accepts a good shot",
            match.validateShot(A, shot).accepted === true);

        const accepted = match.beginShot(shot);

        check("D2 beginShot returns the broadcast record",
            accepted.shotId === shot.clientShotId &&
            accepted.serverShotId === 1 &&
            accepted.player === 1);

        const result = await hush(
            () => match.resolveShot(shot.direction, 0.5));

        check("D3 no error", !result.error, `error=${result.error}`);

        check("D4 the lock is released on success too",
            match.shotInProgress === false);

        check("D5 the shot counted",
            match.rules.shotCount === 1,
            `shotCount=${match.rules.shotCount}`);

        check("D6 a full board came back",
            result.balls.length + (result.cueBall ? 1 : 0) === 16,
            `balls=${result.balls.length}`);

        check("D7 with the fields the protocol has always carried",
            "foul" in result &&
            "foulReason" in result &&
            "legal" in result &&
            "continuesTurn" in result &&
            "nextPlayerId" in result &&
            "ballInHand" in result &&
            "gameOver" in result &&
            "winnerId" in result &&
            "rerack" in result &&
            "offTableBalls" in result);

        check("D8 the shot id is still remembered for dedup",
            match.seenShotIds.has(shot.clientShotId));

        match.simulation.dispose();
    }

    // ========================================================
    section("E. exactly one rejection per failure");
    // ========================================================
    //
    // Two halves, and neither is a regex standing in for a
    // behaviour: the first is a structural invariant of the class,
    // the second is control flow that can be read off the source.
    {
        const matchSource = await readFile(
            path.join(REPO_ROOT, "server", "game",
                "PoolMatchState.js"), "utf8");

        // PoolMatchState cannot emit ANYTHING. It holds no socket,
        // no io, no emitter - which is why the `finally` there can
        // never produce a second rejection alongside the handler's
        // catch. This is the strongest form of the claim: not
        // "it doesn't" but "it can't".
        check(
            "E1 PoolMatchState has no way to emit at all - no io, " +
            "no socket, no emit",
            !/\bio\./.test(matchSource) &&
            !/\bsocket\./.test(matchSource) &&
            !/\.emit\(/.test(matchSource),
            "the finally cannot send a second rejection");

        check(
            "E2 and it releases the lock with `finally`, not " +
            "`catch` - so it produces no value to report either",
            /\}\s*finally\s*\{\s*[\r\n\s]*this\.shotInProgress = false;/
                .test(matchSource));
    }

    {
        const strip = (src) => src
            .split("\n")
            .filter((l) => {
                const t = l.trim();
                return !(t.startsWith("//") || t.startsWith("*") ||
                    t.startsWith("/*"));
            })
            .join("\n");

        /**
         * The balanced `{ ... }` block beginning at the first brace
         * at or after `from`, or "" if there is none.
         *
         * Returns "" for a negative `from` deliberately: callers
         * pass an indexOf() result straight in, and -1 means the
         * anchor is missing, which must collapse the scope rather
         * than widen it. String-aware; comments already stripped.
         */
        const blockAt = (src, from) => {

            if (typeof src !== "string" || from < 0) {
                return "";
            }

            const open = src.indexOf("{", from);

            if (open < 0) {
                return "";
            }

            let depth = 0;
            let quote = null;

            for (let i = open; i < src.length; i += 1) {

                const c = src[i];

                if (quote) {

                    if (c === "\\") {
                        i += 1;
                    } else if (c === quote) {
                        quote = null;
                    }

                    continue;

                }

                if (c === "\"" || c === "'" || c === "`") {
                    quote = c;
                } else if (c === "{") {
                    depth += 1;
                } else if (c === "}") {

                    depth -= 1;

                    if (depth === 0) {
                        return src.slice(open, i + 1);
                    }

                }

            }

            return "";

        };

        const serverSource = strip(await readFile(
            path.join(REPO_ROOT, "server", "server.js"), "utf8"));

        // ---- THE HANDLER'S OWN BLOCK, NOT A NEIGHBOUR (CP43) ----
        //
        // Was sliced from `socket.on("pool:shot"` to
        // `socket.on("pool:cueBallPlaced"` - an unrelated
        // registration that merely sat next in the file. Renaming
        // cueBallPlaced made indexOf return -1, so slice(start, -1)
        // ran to the end of the file and this "handler" grew from
        // 4,493 bytes to 26,694, swallowing seven other socket
        // handlers - with E3 through E8 all still GREEN. Reordering
        // the two registrations did the opposite: the slice came
        // back empty and the suite went red on production that had
        // not changed.
        const handler = blockAt(serverSource,
            serverSource.indexOf("socket.on(\"pool:shot\""));

        check("E3 the handler was located",
            handler.length > 0);

        // ---- ANCHORED ON THE SIMULATION TRY, NOT "THE FIRST
        //      catch (error)" (CP43) ----
        //
        // The handler holds TWO `} catch (error) {`. The first
        // belongs to CP37's authoritativeState snapshot helper; the
        // second is CP36's containment catch, which is the one this
        // section is about. `handler.indexOf("} catch (error) {")`
        // selected the FIRST - so every assertion below has been
        // reading a span that merely happened to contain the right
        // code. Renaming the real containment catch left all of
        // E4-E8 green, which is exactly the false confidence CP43
        // exists to remove.
        //
        // The containment catch is identified by what it guards:
        // the `try` whose body calls game.resolveShot(). That is a
        // property of the code's meaning, not of its position, so
        // it survives reordering, renaming and insertion.
        const resolveAt = handler.indexOf("game.resolveShot(");

        const simTryAt = resolveAt < 0
            ? -1
            : handler.lastIndexOf("try {", resolveAt);

        const simTryBody = blockAt(handler, simTryAt);

        // blockAt measures from the OPENING BRACE, not from the
        // `try` keyword, so the block ends at brace + length.
        const simTryEnd = simTryBody.length === 0
            ? -1
            : handler.indexOf("{", simTryAt) + simTryBody.length;

        const catchAt = simTryEnd < 0
            ? -1
            : handler.indexOf("catch", simTryEnd);

        check("E3a the authoritative simulation call was located",
            resolveAt > -1 && simTryBody.includes("game.resolveShot("));

        // Only whitespace may sit between the try block and the
        // catch, which is what makes this catch THAT try's catch
        // rather than some later one.
        check("E3b the containment catch belongs to that try",
            catchAt > -1 &&
            handler.slice(simTryEnd, catchAt).trim() === "");

        // Every leak assertion below is written in terms of the
        // binding name, so the name is part of the contract: if it
        // is renamed, `error.message` checks silently stop looking
        // at anything.
        check("E3c the containment catch binds `error`",
            /^catch\s*\(\s*error\s*\)\s*\{$/.test(
                handler.slice(catchAt,
                    handler.indexOf("{", catchAt) + 1).trim()));

        const errorBranchAt = handler.indexOf("if (result.error)");

        check("E4 the thrown path is caught before the returned " +
            "path is tested",
            catchAt > -1 && errorBranchAt > catchAt);

        // The two failure branches are mutually exclusive: on a
        // throw, `result` is never assigned and the catch returns
        // before the `if (result.error)` test is ever reached.
        //
        // The catch's OWN balanced block (CP43) - previously this
        // ran from the snapshot helper's catch all the way to
        // `if (result.error)`, a span containing both catches.
        const catchBody = blockAt(handler, catchAt);

        check("E5 the catch emits exactly one rejection",
            (catchBody.match(/"pool:shotRejected"/g) || [])
                .length === 1,
            `${(catchBody.match(/"pool:shotRejected"/g) || [])
                .length} emits`);

        check("E6 and then returns, so nothing below it can run",
            /return;\s*\}\s*$/.test(catchBody.trim() + "}") ||
            catchBody.includes("return;"));

        check(
            "E7 the catch produces no result, no turn change, no " +
            "game over and no settlement",
            !catchBody.includes("pool:shotResult") &&
            !catchBody.includes("pool:turnChanged") &&
            !catchBody.includes("pool:gameOver") &&
            !catchBody.includes("settlePaidMatch") &&
            !catchBody.includes("recordMatchActivity"));

        check(
            "E8 the reason is the named constant, not an error " +
            "message - no internals reach a client",
            catchBody.includes("SHOT_REJECT.SIMULATION_FAILED") &&
            !catchBody.includes("error.message") &&
            !catchBody.includes("error.stack"));

        check(
            "E9 the stack is logged server-side for diagnosis",
            /console\.error\([\s\S]*error[\s\S]*\)/.test(catchBody));
    }

    // ========================================================
    section("F. ordinary validation rejection is unchanged");
    // ========================================================
    {
        const match = await makeMatch("cp36-f");

        check("F1 out of turn is still NOT_YOUR_TURN",
            match.validateShot(B, SHOT()).reason ===
                SHOT_REJECT.NOT_YOUR_TURN);

        check("F2 a stranger is still NOT_A_PLAYER",
            match.validateShot("nobody", SHOT()).reason ===
                SHOT_REJECT.NOT_A_PLAYER);

        check("F3 bad power is still INVALID_POWER",
            match.validateShot(A, {
                ...SHOT(), power: 5
            }).reason === SHOT_REJECT.INVALID_POWER);

        check("F4 a bad call is still INVALID_CALL",
            match.validateShot(A, {
                ...SHOT(), calledPocket: 9
            }).reason === SHOT_REJECT.INVALID_CALL);

        check("F5 bad english is still INVALID_ENGLISH",
            match.validateShot(A, {
                ...SHOT(), englishX: 5, englishY: 5
            }).reason === SHOT_REJECT.INVALID_ENGLISH);

        // And the new reason is distinct from every one of them:
        // an internal fault must never be reported as a bad
        // request.
        const inputReasons = [
            SHOT_REJECT.NOT_YOUR_TURN,
            SHOT_REJECT.NOT_A_PLAYER,
            SHOT_REJECT.INVALID_POWER,
            SHOT_REJECT.INVALID_DIRECTION,
            SHOT_REJECT.INVALID_ENGLISH,
            SHOT_REJECT.INVALID_CALL,
            SHOT_REJECT.DUPLICATE_SHOT,
            SHOT_REJECT.NOT_BALL_IN_HAND,
            SHOT_REJECT.MATCH_NOT_PLAYING,
            SHOT_REJECT.SHOT_IN_PROGRESS
        ];

        check(
            "F6 SIMULATION_FAILED is distinct from every " +
            "client-input reason",
            typeof SHOT_REJECT.SIMULATION_FAILED === "string" &&
            !inputReasons.includes(SHOT_REJECT.SIMULATION_FAILED),
            SHOT_REJECT.SIMULATION_FAILED);

        check("F7 and no existing reason changed value",
            SHOT_REJECT.NOT_YOUR_TURN === "NOT_YOUR_TURN" &&
            SHOT_REJECT.SHOT_IN_PROGRESS === "SHOT_IN_PROGRESS" &&
            SHOT_REJECT.INVALID_CALL === "INVALID_CALL" &&
            SHOT_REJECT.INVALID_ENGLISH === "INVALID_ENGLISH" &&
            SHOT_REJECT.DUPLICATE_SHOT === "DUPLICATE_SHOT");

        match.simulation.dispose();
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
