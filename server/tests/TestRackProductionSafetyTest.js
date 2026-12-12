// ============================================================
// TEST-RACK PRODUCTION SAFETY  (CP313.4A)
// ============================================================
//
// The seam added in CP313.4A exists so CP313.4B can reach a real
// networked authoritative game-over. A test hook that can be
// reached from a live process is not a test hook, so this suite
// exists to prove it cannot be.
//
// ---- WHAT IS PROVEN HERE ----
//
//   A. TEST_RACK_AVAILABLE is false under NODE_ENV=production
//      and true otherwise, measured by importing the module
//      twice under two environments rather than by reading the
//      source and believing it.
//
//   B. The guard is snapshotted at load, so flipping
//      process.env afterwards cannot turn the seam on in a
//      process that booted as production.
//
//   C. The handler is not registered in production - proven
//      structurally, because the registration itself sits
//      inside `if (TEST_RACK_AVAILABLE)`.
//
//   D. The seam declares nothing, in production or out of it:
//      no winner, no gameOver, no winnerId, no pool:gameOver,
//      no pool:shotResult, no settlement call, and no write to
//      GameRules. Proven by reading the seam's own source span
//      and asserting on it.
//
//   E. The frozen physics files were not touched to make any of
//      this possible.
//
// ---- WHY SOURCE ASSERTIONS ARE USED FOR C AND D ----
//
// server.js binds a port at module scope, so it cannot be
// imported and exercised the way a service module can - the
// same limitation documented at __testInternals(). The
// behavioural half (A and B) is therefore proven by real
// imports, and the structural half by asserting on the exact
// source span of the handler. Both are stated for what they
// are; neither is dressed up as the other.
//
// Run: node server/tests/TestRackProductionSafetyTest.js

import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "..", "..");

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

console.log("\nTEST-RACK PRODUCTION SAFETY\n");

// ============================================================
// The seam's own source span.
// ============================================================
//
// Bounded by its banner and by the next handler, so the
// assertions below cannot accidentally be satisfied by
// unrelated code elsewhere in a 5000-line file.

const serverSource = await fs.readFile(
    path.join(ROOT, "server", "server.js"), "utf8");

const seamStart = serverSource.indexOf(
    "CP313.4A: THE TEST-RACK SEAM");

const seamEnd = serverSource.indexOf(
    'socket.on("pool:cueBallPlaced"');

const seam = serverSource.slice(seamStart, seamEnd);

const stagerStart = serverSource.indexOf(
    "function stageTerminalRack(");

const stagerEnd = serverSource.indexOf(
    "\n}", stagerStart) + 2;

const stager = serverSource.slice(stagerStart, stagerEnd);

// Comments describe the rules; only executable lines may be
// asserted against for "does not write".
const strip = (text) => text
    .split("\n")
    .filter((line) => !line.trim().startsWith("//"))
    .join("\n");

const seamCode = strip(seam);
const stagerCode = strip(stager);

// ============================================================
section("A. the guard answers to NODE_ENV, measured");
// ============================================================

{
    check("A1 the seam's source span was located",
        seamStart > -1 && seamEnd > seamStart,
        `start=${seamStart} end=${seamEnd}`);

    check("A2 the staging helper's span was located",
        stagerStart > -1 && stagerEnd > stagerStart);

    // ---- the real import, twice ----
    //
    // POOL_SERVER_NO_AUTOSTART stops the module binding a port,
    // exactly as documented above the auto-start block. The
    // cache-busting query makes the second import a genuine
    // fresh evaluation rather than a cached module.
    const loadUnder = async (nodeEnv, tag) => {

        const previousEnv = process.env.NODE_ENV;
        const previousAuto = process.env.POOL_SERVER_NO_AUTOSTART;
        const previousPort = process.env.PORT;

        // CP532A: `undefined` means genuinely unset.
        if (nodeEnv === undefined) {
            delete process.env.NODE_ENV;
        } else {
            process.env.NODE_ENV = nodeEnv;
        }
        process.env.POOL_SERVER_NO_AUTOSTART = "1";

        // ---- PORT 0, DELIBERATELY ----
        //
        // The auto-start opt-out is REFUSED in production by
        // design (server.js:5160), so the production load below
        // really does bring a listener up. Port 0 makes the OS
        // pick an ephemeral one, so this suite cannot collide
        // with a dev server on 3000 or with a parallel suite.
        // Measured: without this the first load printed
        // "Server running on port 3000".
        process.env.PORT = "0";

        try {

            const url = new URL(
                "../server.js", import.meta.url);

            url.searchParams.set("cp3134", tag);

            const mod = await import(url.href);

            return mod.TEST_RACK_AVAILABLE;

        } finally {

            if (previousEnv === undefined) {
                delete process.env.NODE_ENV;
            } else {
                process.env.NODE_ENV = previousEnv;
            }

            if (previousAuto === undefined) {
                delete process.env.POOL_SERVER_NO_AUTOSTART;
            } else {
                process.env.POOL_SERVER_NO_AUTOSTART = previousAuto;
            }

            if (previousPort === undefined) {
                delete process.env.PORT;
            } else {
                process.env.PORT = previousPort;
            }

        }

    };

    let productionValue;
    let developmentValue;
    let realDevelopmentValue;
    let unsetValue;
    let unexpectedValue;
    let loadError = null;

    try {
        productionValue = await loadUnder("production", "prod");
        developmentValue = await loadUnder("test", "test");
        // CP532A: the hook is test-only. A development server, an
        // unset environment and an unexpected value must all be
        // closed - measured by real imports, not by reading text.
        realDevelopmentValue = await loadUnder("development", "dev");
        unsetValue = await loadUnder(undefined, "unset");
        unexpectedValue = await loadUnder("staging", "staging");
    } catch (error) {
        loadError = error;
    }

    check("A3 the module could be imported under both envs",
        loadError === null,
        loadError ? loadError.message : "");

    if (loadError === null) {

        check("A4 production => TEST_RACK_AVAILABLE is false",
            productionValue === false,
            `got ${String(productionValue)}`);

        check("A5 non-production => it is true",
            developmentValue === true,
            `got ${String(developmentValue)}`);

        check("A6 the two environments genuinely differ",
            productionValue !== developmentValue);

        check("A7 development => it is false (test-only hook)",
            realDevelopmentValue === false,
            `got ${String(realDevelopmentValue)}`);

        check("A8 unset NODE_ENV => it is false (fails closed)",
            unsetValue === false,
            `got ${String(unsetValue)}`);

        check("A9 an unexpected NODE_ENV => it is false",
            unexpectedValue === false,
            `got ${String(unexpectedValue)}`);

    }
}

// ============================================================
section("B. the guard is a load-time snapshot");
// ============================================================

{
    // CP532A: an explicit test-only allow-list, still evaluated
    // ONCE at load - and the helper it calls is pinned to exactly
    // "test", so the const cannot quietly widen.
    check("B1 it is a const, not a function call per request",
        /export const TEST_RACK_AVAILABLE\s*=\s*\n?\s*testHooksEnabled\(process\.env\.NODE_ENV\);/
            .test(serverSource) &&
        /export function testHooksEnabled\([^)]*\)\s*\{\s*return value === TEST;\s*\}/
            .test(await fs.readFile(new URL(
                "../config/environment.js", import.meta.url), "utf8")));

    // A live read would let a production process be talked into
    // enabling the seam by mutating process.env at runtime.
    check("B2 no opt-in variable can switch it back on",
        !/TEST_RACK_AVAILABLE\s*=[^;]*(\|\||ALLOW|ENABLE|FORCE)/
            .test(serverSource));

    check("B3 the handler is registered behind that constant",
        /if \(TEST_RACK_AVAILABLE\) \{\s*\n\s*socket\.on\("pool:testStageRack"/
            .test(serverSource));

    check("B4 and refuses again at call time",
        /!testHooksEnabled\(process\.env\.NODE_ENV\)[\s\S]{0,140}TEST_RACK_UNAVAILABLE/
            .test(seam));

    check("B5 so neither guard is load-bearing alone",
        /if \(TEST_RACK_AVAILABLE\)/.test(serverSource) &&
        /TEST_RACK_UNAVAILABLE/.test(seam));

    check("B6 there is exactly one registration of the event",
        (serverSource.match(/socket\.on\("pool:testStageRack"/g)
            || []).length === 1);

    check("B7 and no no-op production handler beside it",
        !/pool:testStageRack[\s\S]{0,200}=>\s*\{\s*\}/
            .test(serverSource));
}

// ============================================================
section("C. authentication is unchanged");
// ============================================================

{
    check("C1 identity comes from the verified socket",
        /socket\.data \? socket\.data\.userId : null/.test(seam));

    check("C2 a missing identity is refused",
        /if \(!userId\) \{[\s\S]{0,120}UNAUTHENTICATED/.test(seam));

    // Lookbehind, because `socket.data.userId` - which is the
    // CORRECT source - contains `data.userId` as a substring.
    // The first draft of this assertion failed on the very code
    // it was written to require.
    check("C3 no userId is accepted from the payload",
        !/(?<!socket\.)\bdata\.userId/.test(seamCode));

    check("C4 the caller must be a player in the match",
        /game\.isPlayer\(userId\)[\s\S]{0,120}NOT_A_PLAYER/
            .test(seam));

    check("C5 the match must already exist",
        /getPoolGame\(matchId\)[\s\S]{0,160}NO_MATCH/.test(seam));
}

// ============================================================
section("D. the seam declares nothing");
// ============================================================

{
    // The whole point. If any of these ever fires, the seam has
    // started producing the answer the test is supposed to be
    // proving, and CP313.4B becomes worthless.
    const forbidden = [
        ["emits nothing at all", /\.emit\(/],
        ["never emits pool:gameOver", /pool:gameOver/],
        ["never emits pool:shotResult", /pool:shotResult/],
        ["never settles", /settlePaidMatch/],
        ["never sets gameOver", /\.gameOver\s*=[^=]/],
        ["never sets a winner", /\.winner\s*=[^=]/],
        ["never sets winnerId", /winnerId\s*=[^=]/],
        ["never writes pottedBalls", /pottedBalls\s*=[^=]/],
        ["never writes openTable", /openTable\s*=[^=]/],
        ["never calls resolveShot", /resolveShot\(/],
        ["never calls beginShot", /beginShot\(/],
        ["never calls executeShot", /executeShot\(/],
        ["never touches ball-in-hand", /ballInHand\./],
        ["never calls rules methods", /rules\.[a-zA-Z]+\(/],
        ["never advances the turn", /_applyTurnTransition|nextPlayer/]
    ];

    for (const [label, pattern] of forbidden) {
        check(`D1 the handler ${label}`,
            pattern.test(seamCode) === false,
            (seamCode.match(pattern) || [""])[0]);
    }

    for (const [label, pattern] of forbidden) {
        check(`D2 the stager ${label}`,
            pattern.test(stagerCode) === false,
            (stagerCode.match(pattern) || [""])[0]);
    }

    // What it IS allowed to do, asserted positively so the seam
    // cannot quietly become a no-op either.
    check("D3 the stager moves balls",
        /\.setPosition\(/.test(stagerCode) &&
        /\.stop\(\)/.test(stagerCode));

    check("D4 and reads pocket geometry rather than inventing it",
        /colliders\.pockets/.test(stagerCode));

    check("D5 the winner prediction uses the real seat mapping",
        /game\.userIdForSeat\(shooterSeat === 1 \? 2 : 1\)/
            .test(seam));

    check("D6 no username is fabricated",
        !/username/.test(seamCode) &&
        !/username/.test(stagerCode));

    check("D7 the break must already be consumed",
        /GAME_STATE\.BREAK[\s\S]{0,120}BREAK_NOT_CONSUMED/
            .test(seam));

    check("D8 a finished match is refused",
        /game\.rules\.gameOver[\s\S]{0,120}ALREADY_OVER/.test(seam));

    check("D9 an in-flight shot is refused",
        /game\.shotInProgress[\s\S]{0,120}SHOT_IN_PROGRESS/
            .test(seam));
}

// ============================================================
section("E. the frozen physics scope was not touched");
// ============================================================

{
    // CP313.4 measured that server/game/* is inside
    // PHYSICS-TEXT-DIGEST scope, which hashes raw file text. The
    // seam must therefore add nothing to those files - not even
    // a comment.
    const simSource = await fs.readFile(
        path.join(ROOT, "server", "game",
            "ServerPoolSimulation.js"), "utf8");

    const stateSource = await fs.readFile(
        path.join(ROOT, "server", "game",
            "PoolMatchState.js"), "utf8");

    check("E1 ServerPoolSimulation has no test-rack code",
        !/testStageRack|stageTerminalRack|TEST_RACK/
            .test(simSource));

    check("E2 PoolMatchState has no test-rack code",
        !/testStageRack|stageTerminalRack|TEST_RACK/
            .test(stateSource));

    check("E3 the seam uses only already-public accessors",
        /gameplay\.rack\.balls/.test(stagerCode) &&
        /gameplay\.rack\.cueBall/.test(stagerCode) &&
        /gameplay\.pockets\.isPocketed/.test(stagerCode) &&
        /gameplay\.physicsWorld\.colliders/.test(stagerCode));

    check("E4 GAME_STATE is imported, not redefined",
        /GAME_STATE\s*\n?\s*\} from "\.\/game\/PoolMatchState\.js"/
            .test(serverSource));

    check("E5 the digest script itself was not edited",
        !/CP313/.test(await fs.readFile(
            path.join(ROOT, "scripts", "physics-digest.mjs"),
            "utf8")));
}

console.log(`\n  ${passed} passed, ${failed} failed\n`);

// ---- WHY process.exit AND NOT process.exitCode ----
//
// Section A imports server.js for real, twice. The auto-start
// opt-out is refused in production by design, so the production
// load brings up a listener and arms the abandonment,
// matchmaking, reconciliation and payout timers. Those hold the
// event loop open forever, and with exitCode alone this suite
// printed its results and then hung until it was killed -
// measured: exit=124 under `timeout 90`.
//
// The assertions are all complete by this line, so exiting here
// loses nothing. Same pattern as MobileControlSafetyTest.
process.exit(failed === 0 ? 0 : 1);
