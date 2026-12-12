// ============================================================
// REMATCH AUTHORITY
// ============================================================
//
// The 17.11h-7B CRITICAL finding, closed and proven.
//
// ---- THE EXPLOIT THIS FILE EXISTS TO FORBID ----
//
//   1. Player A is losing a paid match
//   2. A emits pool:rematch
//   3. the board re-racks - gameOver false, winner null,
//      pottedBalls empty, turn back to seat 1
//   4. A repeats this on every shot, forever
//   5. B cannot win, gives up, closes the tab
//   6. the disconnect grace expires
//   7. abandonment settlement pays THE POT TO A
//
// Every step after 3 was working exactly as designed. The money
// path was never wrong - it was being handed a match that had
// been made unlosable. So the assertions below are about step 3
// and nothing else: after this phase, A's request must have NO
// effect on the live match.
//
// ---- WHY MOST OF THIS RUNS WITH NO DATABASE ----
// The security decision is PoolMatchState.canRematch(), a pure
// function of match state. It is driven here against a REAL
// PoolMatchState with a REAL Rapier simulation - the same object
// the server holds - so these are not mock assertions. Only the
// end-to-end exploit replay in section R10 needs PostgreSQL and
// real sockets, and it self-gates.
//
// ---- WHAT IS DELIBERATELY NOT CHANGED ----
// PoolMatchState.rematch() still performs the reset mechanics
// unconditionally. It is a privileged mechanic, not the guard,
// and two existing suites (ReconnectTest, TwoClientSyncTest)
// unit-test those mechanics directly. Moving authorisation into
// it would have forced edits to green tests that assert reset
// behaviour rather than the vulnerability. The guard sits in
// front of the only remote caller instead, and R8b asserts that
// the handler cannot bypass it.
//
// Run: node server/tests/RematchAuthorityTest.js

import "dotenv/config";

import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import path from "node:path";

import PoolMatchState, {
    SHOT_REJECT
} from "../game/PoolMatchState.js";

let passed = 0;
let failed = 0;
let skipped = 0;

const real = { log: console.log, warn: console.warn,
    error: console.error };

function check(name, cond, detail = "") {
    if (cond) {
        passed += 1;
        real.log(`  PASS  ${name}`);
    } else {
        failed += 1;
        real.log(`  FAIL  ${name}${detail ? "  " + detail : ""}`);
    }
}

function skip(name, reason) {
    skipped += 1;
    real.log(`  SKIP  ${name}  ${reason}`);
}

function section(t) {
    real.log(`\n  -- ${t} --`);
}

/** Rapier and GameplayScene are chatty on construction. */
async function hush(fn) {
    console.warn = () => {};
    console.log = () => {};
    try {
        return await fn();
    } finally {
        console.warn = real.warn;
        console.log = real.log;
    }
}

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SERVER_JS = path.resolve(HERE, "..", "server.js");

/**
 * The balanced `{ ... }` block that starts at or after `from`.
 *
 * ---- WHY THIS REPLACED A CHARACTER COUNT (CP53) ----
 *
 * Section H used to grab the handler with
 *
 *   /socket\.on\("pool:rematch"[\s\S]{0,1800}?\n {4}\}\);/
 *
 * and 1800 was a number somebody measured once. The handler was
 * ~1600 characters, so it fit - with about 200 bytes to spare.
 * When CP53 documented why the rematch payload clears the turn
 * deadline, the handler passed 1800, the regex stopped matching,
 * and `handler` became "". Every assertion in the section then
 * ran against an empty string: H1 through H7 went red together,
 * reporting seven separate failures for one cause, and reporting
 * it as if rematch authorisation had broken. It had not - the
 * behavioural exploit replay in R10 passed throughout.
 *
 * That is the treadmill CP42-CP44 removed elsewhere: widening
 * the number would buy silence until the next comment. Worse
 * than the noise is the opposite failure, which is silent - a
 * window that ends EARLY still matches, and the negative
 * assertions ("no payload identity", "no new event") then pass
 * by simply not reaching the code that would violate them.
 *
 * A balanced block has no number to tune. It is exactly the
 * construct being described and it grows with it.
 *
 * String- and comment-aware, because this file reads RAW source:
 * a brace inside "{" or inside prose must not move the depth
 * count. Returns "" for a negative `from`, so a lost anchor
 * collapses the scope instead of widening it to the whole file.
 */
function blockAt(src, from) {

    if (typeof src !== "string" || from < 0) {
        return "";
    }

    let depth = 0;
    let open = -1;
    let quote = null;
    let lineComment = false;
    let blockComment = false;

    for (let i = from; i < src.length; i += 1) {

        const c = src[i];
        const n = src[i + 1];

        if (lineComment) {
            if (c === "\n") {
                lineComment = false;
            }
            continue;
        }

        if (blockComment) {
            if (c === "*" && n === "/") {
                blockComment = false;
                i += 1;
            }
            continue;
        }

        if (quote) {
            if (c === "\\") {
                i += 1;
            } else if (c === quote) {
                quote = null;
            }
            continue;
        }

        if (c === "/" && n === "/") {
            lineComment = true;
            i += 1;
            continue;
        }

        if (c === "/" && n === "*") {
            blockComment = true;
            i += 1;
            continue;
        }

        if (c === "\"" || c === "'" || c === "`") {
            quote = c;
            continue;
        }

        if (c === "{") {
            if (depth === 0) {
                open = i;
            }
            depth += 1;
            continue;
        }

        if (c === "}") {
            depth -= 1;
            if (depth === 0 && open > -1) {
                return src.slice(open, i + 1);
            }
        }

    }

    return "";

}

const A = "user-aaaa";
const B = "user-bbbb";
const STRANGER = "user-cccc";

real.log("\nREMATCH AUTHORITY\n");

/** A real match with a real simulation, seat order [A, B]. */
async function makeMatch(id = "m-rematch") {
    return hush(() => PoolMatchState.create(id, [A, B]));
}

/** A compact fingerprint of everything a rematch would destroy. */
function fingerprint(match) {
    const snap = match.simulation.snapshot();
    return JSON.stringify({
        gameOver: match.rules.gameOver,
        winner: match.rules.winner,
        currentPlayerSeat: match.rules.currentPlayerId,
        openTable: match.rules.openTable,
        potted: [...match.rules.pottedBalls].sort(),
        ballCount: snap.balls.length,
        cueBall: snap.cueBall
            ? [
                Number(snap.cueBall.x.toFixed(6)),
                Number(snap.cueBall.z.toFixed(6))
            ]
            : null,
        balls: snap.balls.map((b) => [
            b.id,
            Number(b.x.toFixed(6)),
            Number(b.z.toFixed(6))
        ]),
        seenShotIds: [...match.seenShotIds].sort(),
        shotInProgress: match.shotInProgress
    });
}

// ============================================================
section("R1. a LOSING player cannot reset a live match");
// ============================================================

{
    const match = await makeMatch();

    // Give the match some history so a reset would be obvious:
    // one real shot, simulated by the server itself.
    const shot = { direction: { x: 0, z: -1 }, power: 0.9,
        clientShotId: "s1" };

    const admitted = match.validateShot(A, shot);

    check("R1a a normal shot is still admitted",
        admitted.accepted === true, admitted.reason);

    match.beginShot(shot);

    await hush(() => match.resolveShot(shot.direction, shot.power));

    const before = fingerprint(match);

    check("R1b the match is live and NOT over",
        match.rules.gameOver === false);

    // ---- THE ATTACK ----
    const verdict = match.canRematch(A);

    check("R1 a participant is REFUSED a rematch mid-match",
        verdict.allowed === false &&
        verdict.reason === SHOT_REJECT.MATCH_IN_PROGRESS,
        JSON.stringify(verdict));

    check("R1c the board was not touched by the refusal",
        fingerprint(match) === before);

    check("R1d gameOver is still false - nothing was reset",
        match.rules.gameOver === false);

    check("R1e the turn did not jump back to seat 1",
        JSON.parse(before).currentPlayerSeat ===
            match.rules.currentPlayerId);

    check("R8 seenShotIds survived the refused rematch",
        match.seenShotIds.has("s1"),
        [...match.seenShotIds].join(","));

    check("R8a so the replayed shot is still refused",
        match.validateShot(match.currentUserId, {
            direction: { x: 0, z: -1 }, power: 0.9,
            clientShotId: "s1"
        }).reason === SHOT_REJECT.DUPLICATE_SHOT);

    match.simulation.dispose();
}

// ============================================================
section("R2. the WINNING player cannot either");
// ============================================================

{
    const match = await makeMatch();

    const before = fingerprint(match);

    const verdictA = match.canRematch(A);
    const verdictB = match.canRematch(B);

    check("R2 both participants are refused identically",
        verdictA.allowed === false &&
        verdictB.allowed === false &&
        verdictA.reason === verdictB.reason,
        `${verdictA.reason} / ${verdictB.reason}`);

    check("R2a neither request altered the board",
        fingerprint(match) === before);

    match.simulation.dispose();
}

// ============================================================
section("R3. refused while a shot is being resolved");
// ============================================================
//
// resolveShot() runs inside a setImmediate in the handler, so a
// rematch can land between beginShot and resolveShot. That
// window used to reset the board AND clear shotInProgress
// underneath the running simulation.

{
    const match = await makeMatch();

    const shot = { direction: { x: 0.0, z: -1 }, power: 0.85,
        clientShotId: "inflight" };

    match.validateShot(A, shot);
    match.beginShot(shot);

    check("R3a the shot lock is held",
        match.shotInProgress === true);

    const mid = fingerprint(match);

    const verdict = match.canRematch(A);

    check("R3 a rematch mid-shot is refused as SHOT_IN_PROGRESS",
        verdict.allowed === false &&
        verdict.reason === SHOT_REJECT.SHOT_IN_PROGRESS,
        JSON.stringify(verdict));

    check("R3b the shot lock was NOT cleared by the attempt",
        match.shotInProgress === true);

    check("R3c the board was not re-racked mid-shot",
        fingerprint(match) === mid);

    // The original shot must still resolve normally.
    const result = await hush(
        () => match.resolveShot(shot.direction, shot.power));

    check("R3d the original shot still resolved",
        result.error === undefined && result.shotId === "inflight",
        JSON.stringify(result.error || result.shotId));

    check("R3e and it produced a real simulated outcome",
        Array.isArray(result.pocketedBalls) &&
        typeof result.foul === "boolean" &&
        result.simulationSteps > 0,
        JSON.stringify({
            steps: result.simulationSteps, foul: result.foul
        }));

    check("R8b seenShotIds still holds the in-flight shot id",
        match.seenShotIds.has("inflight"));

    match.simulation.dispose();
}

// ============================================================
section("R4. a finished match is not resurrected");
// ============================================================

{
    const match = await makeMatch();

    // Drive the rules to a terminal state directly - this is
    // about authority, not about how the 8 ball was potted.
    match.rules.gameOver = true;
    match.rules.winner = 2;

    const before = fingerprint(match);

    const verdict = match.canRematch(A);

    check("R4 a rematch after game over is REFUSED for a " +
        "paid match",
        verdict.allowed === false &&
        verdict.reason === SHOT_REJECT.REMATCH_NOT_AVAILABLE,
        JSON.stringify(verdict));

    check("R4a gameOver is still true - not resurrected",
        match.rules.gameOver === true);

    check("R4b the winner still stands",
        match.rules.winner === 2);

    check("R4c no playable state was created",
        fingerprint(match) === before);

    check("R4d and the loser cannot resurrect it either",
        match.canRematch(B).allowed === false);

    match.simulation.dispose();
}

// ============================================================
section("R6/R7. non-participants and forged match ids");
// ============================================================

{
    const match = await makeMatch("m-real");

    const before = fingerprint(match);

    const verdict = match.canRematch(STRANGER);

    check("R6 a non-participant is refused as NOT_A_PLAYER",
        verdict.allowed === false &&
        verdict.reason === SHOT_REJECT.NOT_A_PLAYER,
        JSON.stringify(verdict));

    check("R6a and the check runs BEFORE any state question - " +
        "a stranger learns nothing about the match",
        match.canRematch(STRANGER).reason ===
            SHOT_REJECT.NOT_A_PLAYER &&
        (() => {
            match.rules.gameOver = true;
            const still = match.canRematch(STRANGER).reason;
            match.rules.gameOver = false;
            return still === SHOT_REJECT.NOT_A_PLAYER;
        })(),
        "the reason must not vary with match state");

    check("R6b the stranger changed nothing",
        fingerprint(match) === before);

    check("R7 identity is a parameter, never read from a payload",
        match.canRematch(undefined).allowed === false &&
        match.canRematch(null).allowed === false &&
        match.canRematch("").allowed === false);

    match.simulation.dispose();
}

// ============================================================
section("H. the HANDLER actually consults the guard");
// ============================================================
//
// canRematch() is only worth anything if the socket handler
// calls it. These read server.js and assert the wiring, because
// server.js cannot be imported without starting a server.

{
    const source = await readFile(SERVER_JS, "utf8");

    // Structural, not a character budget. See blockAt above for
    // what the {0,1800} window did when the handler outgrew it.
    const handler = blockAt(
        source, source.indexOf("socket.on(\"pool:rematch\"")
    );

    const code = handler
        .split("\n")
        .filter((l) => {
            const t = l.trim();
            return !(t.startsWith("//") || t.startsWith("*") ||
                t.startsWith("/*"));
        })
        .join("\n");

    check("H1 the pool:rematch handler was found",
        code.length > 0);

    check("H2 it calls canRematch()",
        /canRematch\(/.test(code), code.slice(0, 200));

    // The negative half needs a lookbehind: "socket.data.userId"
    // CONTAINS the substring "data.userId", so a bare
    // !/data\.userId/ can never pass and would have made this
    // assertion permanently red for the wrong reason. What must
    // be absent is a payload read - data.userId NOT preceded by
    // "socket.".
    check("H3 with the HANDSHAKE identity, not a payload field",
        /canRematch\(\s*socket\.data\.userId\s*\)/.test(code) &&
        !/(?<!socket\.)data\.userId/.test(code),
        code.slice(0, 300));

    check("H4 it refuses before reaching rematch()",
        code.indexOf("canRematch") < code.indexOf("game.rematch("),
        "the guard must precede the mechanic");

    check("H5 the refusal path returns rather than mutating",
        /allowed[\s\S]{0,200}return;/.test(code));

    check("H6 it uses the EXISTING rejection event",
        /pool:shotRejected/.test(code) &&
        !/pool:rematchRejected/.test(code),
        "no new protocol event");

    check("H7 an unknown match is still silent - no id probing",
        /if \(!game\) \{\s*\n\s*return;/.test(code));

    // Comments stripped first. The handler's own documentation
    // names game.rematch() in prose while explaining the fix, and
    // counting that as a call site made this fail on its own
    // explanation.
    const executableSource = source
        .split("\n")
        .filter((l) => {
            const t = l.trim();
            return !(t.startsWith("//") || t.startsWith("*") ||
                t.startsWith("/*"));
        })
        .join("\n");

    check("H8 rematch() is reached from exactly ONE place in " +
        "server.js",
        (executableSource.match(/game\.rematch\(/g) || [])
            .length === 1,
        String((executableSource.match(/game\.rematch\(/g) || [])
            .length));
}

// ============================================================
section("R9. the offline / friendly rematch is untouched");
// ============================================================

{
    const repoRoot = path.resolve(HERE, "..", "..");

    const hud = await readFile(path.join(repoRoot, "src",
        "game3d", "ui", "GameplayHUD.js"), "utf8");

    const scene = await readFile(path.join(repoRoot, "src",
        "game3d", "gameplay", "GameplayScene.js"), "utf8");

    const adapter = await readFile(path.join(repoRoot, "src",
        "game3d", "network", "PoolNetworkAdapter.js"), "utf8");

    check("R9 the HUD's REMATCH button is still wired",
        /rematchBtn[\s\S]{0,200}addEventListener\("click"/
            .test(hud));

    check("R9a and it routes to the LOCAL reset, not a socket",
        /onRematch:\s*\(\)\s*=>\s*this\.resetGame\(\)/.test(scene),
        "offline rematch must not depend on the server");

    check("R9b the offline path emits no socket event",
        !/socket[\s\S]{0,60}rematch/i.test(
            /onRematch[\s\S]{0,400}/.exec(scene)?.[0] || ""));

    // sendRematch() exists on the adapter but has no caller in
    // production code - the paid HUD disables the button. If a
    // caller ever appears, the server now refuses it rather than
    // re-racking, which is the point.
    const callers = (adapter.match(/sendRematch\s*\(/g) || [])
        .length;

    check("R9c the adapter's sendRematch is still defined once",
        callers >= 1);
}

// ============================================================
section("R5/R10. end-to-end exploit replay");
// ============================================================
//
// Everything above proves the guard. This proves the guard is
// what a real socket hits, and that the exploit sequence now
// terminates correctly. Needs PostgreSQL and real sockets.

{
    const harnessModule =
        await import("./support/scratchDatabase.js");

    const permission =
        await harnessModule.checkCreateDatabasePermission();

    if (!permission.ok) {

        for (const name of [
            "R10 repeated rematch spam never resets the board",
            "R10a the exploit's own refusals were delivered",
            "R10b the opponent's abandonment still settles",
            "R5 a settled match is gone from poolGames",
            "R5a and a rematch cannot recreate it"
        ]) {
            skip(name, `PostgreSQL unavailable - ` +
                `${permission.reason}`);
        }

    } else {

        const pg = (await import("pg")).default;
        const { io: ioClient } = await import("socket.io-client");

        const productionName = harnessModule.originalDatabaseName();

        const scratch = harnessModule.scratchDatabaseName();
        // CP534X.33: true from the line after the redirect - see the finally.
        let redirected = false;

        harnessModule.assertNotProduction(scratch);

        real.log(`  SCRATCH DATABASE: ${scratch}`);

        await harnessModule.createScratchDatabase(scratch);

        let db = null;
        let serverHandle = null;
        const liveSockets = [];

        try {

            await harnessModule.migrateScratchDatabase(scratch);

            harnessModule.redirectProcessToScratch(scratch);
            redirected = true;

    // CP222. Eligibility now guards matchmaking:join; this suite
    // exercises the acceptance path, so it installs an approved
    // policy for its own process. See support/compliancePolicy.js.
    await (await import("./support/compliancePolicy.js"))
        .allowRealMoneyForTests();

            process.env.POOL_SERVER_NO_AUTOSTART = "1";

            const serverModule = await import("../server.js");
            const AuthService =
                (await import("../services/AuthService.js"))
                    .default;

            db = new pg.Pool({
                ...harnessModule.disposableConnection(),
                database: scratch,
                connectionTimeoutMillis: 5000
            });

            const where = await db.query(
                "SELECT current_database() AS db");

            check("R10-pre this pool is on the scratch database",
                where.rows[0].db === scratch, where.rows[0].db);

            if (where.rows[0].db !== scratch) {
                throw new Error(
                    `REFUSING TO CONTINUE: current_database() ` +
                    `is "${where.rows[0].db}".`);
            }

            serverHandle = await hush(
                () => serverModule.startServer({
                    port: 0, startSweeps: false
                }));

            const internals = serverModule.__testInternals();

            const BASE = `http://127.0.0.1:${serverHandle.port}`;

            const STAKE = 2_000_000;
            const START_BALANCE = 10_000_000;

            async function makeUser(username) {
                const r = await db.query(
                    `INSERT INTO users
                     (username, email, password_hash)
                     VALUES ($1, $2, 'x') RETURNING id`,
                    [username, `${username}@t.invalid`]);
                const id = r.rows[0].id;
                await db.query(
                    `INSERT INTO wallets
                     (user_id, available_balance)
                     VALUES ($1, $2)`, [id, START_BALANCE]);
                return { id, username };
            }

            const TRACKED = [
                "matchmaking:joined", "paidGame:started",
                "pool:syncState", "pool:shotRejected",
                "pool:gameOver", "pool:matchVoided"
            ];

            function connect(user) {
                return new Promise((resolve, reject) => {
                    const s = ioClient(BASE, {
                        auth: {
                            token: AuthService._signAccessToken({
                                id: user.id,
                                username: user.username
                            })
                        },
                        transports: ["websocket"],
                        reconnection: false,
                        forceNew: true
                    });
                    liveSockets.push(s);
                    s.seen = {};
                    for (const e of TRACKED) { s.seen[e] = []; }
                    s.onAny((n, ...a) => {
                        if (s.seen[n]) { s.seen[n].push(a[0]); }
                    });
                    const t = setTimeout(
                        () => reject(new Error("connect timeout")),
                        8000);
                    s.on("connect", () => {
                        clearTimeout(t); resolve(s);
                    });
                    s.on("connect_error", (e) => {
                        clearTimeout(t); reject(e);
                    });
                });
            }

            async function waitFor(s, event, n = 1, ms = 8000) {
                const deadline = Date.now() + ms;
                for (;;) {
                    if (s.seen[event].length >= n) {
                        return s.seen[event][n - 1];
                    }
                    if (Date.now() > deadline) { return null; }
                    await new Promise((r) => setTimeout(r, 30));
                }
            }

            function closeSocket(s) {
                return new Promise((resolve) => {
                    if (!s.connected) { resolve(); return; }
                    s.on("disconnect",
                        () => setTimeout(resolve, 250));
                    s.close();
                    setTimeout(resolve, 3000);
                });
            }

            // ---- drive a real paid match to PLAYING ----

            const ua = await makeUser("rex_attacker");
            const ub = await makeUser("rex_victim");

            const sa = await connect(ua);
            const sb = await connect(ub);

            sa.emit("matchmaking:join", {
                mode: "1V1", entryFee: STAKE });

            const joined = await waitFor(sa, "matchmaking:joined");

            const matchId = joined.match.id;

            sb.emit("matchmaking:join", {
                mode: "1V1", entryFee: STAKE });

            await waitFor(sb, "matchmaking:joined");

            sa.emit("paidMatch:ready", { matchId });
            sb.emit("paidMatch:ready", { matchId });

            await waitFor(sa, "paidGame:started");
            await waitFor(sb, "paidGame:started");

            const game = internals.poolGames.get(matchId);

            check("R10-pre2 the match is live and PLAYING",
                Boolean(game) &&
                (await db.query(
                    "SELECT status FROM matches WHERE id=$1",
                    [matchId])).rows[0].status === "PLAYING");

            const boardBefore = fingerprint(game);

            // ================================================
            // THE EXPLOIT, replayed over a real socket
            // ================================================

            for (let i = 0; i < 10; i += 1) {
                sa.emit("pool:rematch", { matchId });
            }

            await new Promise((r) => setTimeout(r, 1200));

            check("R10 ten rematch requests did NOT reset the " +
                "live board",
                fingerprint(game) === boardBefore,
                "THE 17.11h-7B EXPLOIT IS OPEN");

            check("R10a every request was refused as " +
                "MATCH_IN_PROGRESS",
                sa.seen["pool:shotRejected"].length === 10 &&
                sa.seen["pool:shotRejected"].every(
                    (r) => r.reason === "MATCH_IN_PROGRESS"),
                JSON.stringify(
                    sa.seen["pool:shotRejected"].slice(0, 3)));

            check("R10b the victim was never sent a reset board",
                sb.seen["pool:syncState"].length === 0,
                JSON.stringify(sb.seen["pool:syncState"].length));

            check("R10c the match is still PLAYING",
                (await db.query(
                    "SELECT status FROM matches WHERE id=$1",
                    [matchId])).rows[0].status === "PLAYING");

            check("R10d no money moved during the attack",
                (await db.query(
                    `SELECT COUNT(*)::int n
                     FROM wallet_transactions
                     WHERE type IN ('MATCH_WIN','MATCH_LOSS',
                                    'MATCH_REFUND')`))
                    .rows[0].n === 0);

            check("R6-live a NON-PARTICIPANT is refused too",
                await (async () => {
                    const stranger =
                        await makeUser("rex_stranger");
                    const ss = await connect(stranger);
                    ss.emit("pool:rematch", { matchId });
                    await new Promise((r) => setTimeout(r, 700));
                    const ok =
                        fingerprint(game) === boardBefore &&
                        ss.seen["pool:shotRejected"].every(
                            (r) => r.reason === "NOT_A_PLAYER");
                    await closeSocket(ss);
                    return ok;
                })());

            check("R7-live a FORGED match id resets nothing",
                await (async () => {
                    sa.emit("pool:rematch", {
                        matchId: "11111111-2222-4333-8444-" +
                            "555555555555"
                    });
                    await new Promise((r) => setTimeout(r, 500));
                    return fingerprint(game) === boardBefore;
                })());

            // ================================================
            // the opponent gives up - settlement must still be
            // correct, and the ATTACKER is the one who is paid
            // only because the victim left, not because the
            // board was ever reset
            // ================================================

            await closeSocket(sb);

            await internals.playerGrace._fire(matchId, ub.id);

            const settled = (await db.query(
                "SELECT status, winner_id FROM matches WHERE id=$1",
                [matchId])).rows[0];

            check("R10e abandonment settlement still works " +
                "normally",
                settled.status === "FINISHED" &&
                settled.winner_id === ua.id,
                JSON.stringify(settled));

            check("R10f exactly one WIN and one LOSS row",
                (await db.query(
                    `SELECT COUNT(*)::int n
                     FROM wallet_transactions
                     WHERE type='MATCH_WIN'`)).rows[0].n === 1 &&
                (await db.query(
                    `SELECT COUNT(*)::int n
                     FROM wallet_transactions
                     WHERE type='MATCH_LOSS'`)).rows[0].n === 1);

            // ================================================
            section("R5. a settled match cannot be recreated");
            // ================================================

            check("R5 the settled match left poolGames",
                internals.poolGames.has(matchId) === false);

            const beforeRecreate = (await db.query(
                `SELECT COUNT(*)::int n FROM matches`)).rows[0].n;

            sa.emit("pool:rematch", { matchId });

            await new Promise((r) => setTimeout(r, 800));

            check("R5a a rematch did NOT recreate it",
                internals.poolGames.has(matchId) === false &&
                (await db.query(
                    "SELECT status FROM matches WHERE id=$1",
                    [matchId])).rows[0].status === "FINISHED");

            check("R5b and created no new match row",
                (await db.query(
                    `SELECT COUNT(*)::int n FROM matches`))
                    .rows[0].n === beforeRecreate);

            check("R5c and did not re-settle - still one WIN",
                (await db.query(
                    `SELECT COUNT(*)::int n
                     FROM wallet_transactions
                     WHERE type='MATCH_WIN'`)).rows[0].n === 1);

        } finally {

            for (const s of liveSockets) {
                try { s.close(); } catch {}
            }

            if (serverHandle) {
                try {
                    await hush(() =>
                        import("../server.js").then(
                            (m) => m.stopServer({
                                closePool: false
                            })));
                } catch {}
            }

            if (db) { await db.end().catch(() => {}); }

            // CP534X.33: only once redirected. Before the redirect - a failed
            // create or migrate, or a server-identity refusal - importing
            // config/database.js here would BUILD the application pool from the
            // inherited DB_* (.env's server and role) just to end it.
            if (redirected) {
                try {
                    const appPool =
                        (await import("../config/database.js"))
                            .default;
                    await appPool.end().catch(() => {});
                } catch {}
            }

            try {
                await harnessModule.cleanupScratchDatabase(scratch);
                check("R-clean the scratch database was dropped",
                    (await harnessModule.scratchDatabaseExists(
                        scratch)) === false, scratch);
            } catch (error) {
                check("R-clean the scratch database was dropped",
                    false, error.message);
            }

            check("R-safe production was never the target",
                scratch !== productionName &&
                scratch !== harnessModule.originalDatabaseName());

        }

    }
}

// ============================================================

real.log(
    `\n  ${passed} passed, ${failed} failed` +
    (skipped ? `, ${skipped} skipped` : "") + "\n"
);

if (skipped > 0) {
    real.log(
        "  NOTE: skipped assertions did NOT run and must not " +
        "be reported as passing.\n"
    );
}

process.exit(failed > 0 ? 1 : (skipped > 0 ? 2 : 0));
