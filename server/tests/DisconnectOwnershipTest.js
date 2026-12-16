// ============================================================
// DISCONNECT OWNERSHIP - DUPLICATE SOCKETS
// ============================================================
//
// Exercises the REAL handleSocketDisconnect() against REAL
// PoolMatchState instances. No replica of the logic, no Postgres,
// no Rapier, no sockets.
//
// PoolMatchState is constructed directly rather than through
// PoolMatchState.create(), which would initialise Rapier's WASM.
// The constructor sets matchId, userIds, the disconnected Set and
// the seat mapping - everything the connectivity path touches -
// and leaves `simulation` null. Nothing asserted here reads the
// simulation, so this is the real class with real seatOf(),
// isPlayer(), markDisconnected() and markConnected(), not a stub.
//
// SCOPE: connectivity bookkeeping only. If any assertion below
// ever needs a timer, a database or a settlement call, this file
// is testing the wrong thing.
//
// Run: node server/tests/DisconnectOwnershipTest.js

import { readFile } from "node:fs/promises";

import PoolMatchState from "../game/PoolMatchState.js";
import { handleSocketDisconnect }
    from "../net/handleDisconnect.js";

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

/**
 * The balanced `{ ... }` block that begins at the first brace at
 * or after `from`, or "" if there is none.
 *
 * ---- WHY (CP44) ----
 *
 * The source assertions below used to scope themselves with fixed
 * character offsets - `start + 2500`, `+ 2000`, `+ 6000`. A byte
 * count is not a construct, and it drifts against one:
 *
 *   - H6 is a NEGATIVE assertion ("no inline markDisconnected")
 *     over `start + 2500`, while the disconnect handler is 3053
 *     bytes. The last 553 bytes were outside the assertion, so
 *     markDisconnected reintroduced in the handler's tail left H6
 *     GREEN. (H8's whole-file count still caught it - see H6's own
 *     note - but H6 was not doing the job it claims.)
 *
 *   - H5 and J4 are positives with 1286 and 532 bytes of slack.
 *     Adding inert padding ahead of either token turned the suite
 *     red on production that had not changed.
 *
 *   - J6's window already carries a comment recording that it was
 *     widened 3000 -> 6000 when the handler grew. That treadmill
 *     is the failure mode: each widening weakens the assertion
 *     while still looking like coverage.
 *
 * A balanced block has no number to tune. It is exactly the
 * construct being described, and it grows with it.
 *
 * ---- THIS FILE READS **RAW** SOURCE ----
 *
 * Unlike the stripped-source suites, the reads here keep comments,
 * so the scanner tracks line and block comments as well as string
 * and template literals. Today no comment in these handlers holds
 * an unbalanced brace - but depending on that would be exactly the
 * kind of incidental truth CP42-CP44 exist to remove.
 *
 * Returns "" for a negative `from` deliberately: callers pass an
 * indexOf() result straight in, and -1 means the anchor is gone,
 * which must collapse the scope rather than widen it to the file.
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
        } else if (c === "/" && n === "*") {
            blockComment = true;
            i += 1;
        } else if (c === "\"" || c === "'" || c === "`") {
            quote = c;
        } else if (c === "{") {

            if (open < 0) {
                open = i;
            }

            depth += 1;

        } else if (c === "}") {

            depth -= 1;

            if (depth === 0 && open > -1) {
                return src.slice(open, i + 1);
            }

        }

    }

    return "";

}

const ALICE = "11111111-1111-4111-8111-111111111111";
const BOB = "22222222-2222-4222-8222-222222222222";
const CAROL = "33333333-3333-4333-8333-333333333333";

const MATCH_1 = "aaaaaaaa-0000-4000-8000-000000000001";
const MATCH_2 = "aaaaaaaa-0000-4000-8000-000000000002";

/**
 * A world: the onlinePlayers map, a poolGames Map of REAL
 * PoolMatchState objects, and a recording emitter.
 */
function makeWorld(matches = [[MATCH_1, [ALICE, BOB]]]) {

    const poolGames = new Map();

    for (const [matchId, userIds] of matches) {
        poolGames.set(
            matchId,
            new PoolMatchState(matchId, userIds)
        );
    }

    const events = [];

    const persistCalls = [];

    return {
        onlinePlayers: {},
        poolGames,
        events,
        persistCalls,

        /**
         * Stand-in for playerPresence.recordPlayerLeft. Records
         * every call so the tests can prove a stale socket
         * produces NONE - the database suite proves the real
         * statement's behaviour separately.
         */
        persistLeft: async (matchId, userId) => {
            persistCalls.push({ matchId, userId });
        },
        emit(room, event, payload) {
            events.push({ room, event, payload });
        },
        /** Mirrors io.on("connection"): last writer wins. */
        connect(userId, socketId) {
            this.onlinePlayers[userId] = socketId;
        },
        /**
         * Awaited everywhere below. handleSocketDisconnect became
         * async in 17.11b-1 to persist left_at; all of its
         * in-memory work still completes synchronously before its
         * first await, which is why the ownership assertions did
         * not need to change.
         */
        disconnect(userId, socketId) {
            return handleSocketDisconnect({
                onlinePlayers: this.onlinePlayers,
                poolGames: this.poolGames,
                emit: (r, e, p) => this.emit(r, e, p),
                userId,
                socketId,
                persistLeft: this.persistLeft
            });
        },
        isAway(userId, matchId = MATCH_1) {
            return this.poolGames.get(matchId)
                .disconnected.has(userId);
        },
        disconnectEventsFor(userId) {
            return this.events.filter(
                (e) =>
                    e.event === "pool:playerDisconnected" &&
                    e.payload.playerId === userId
            );
        }
    };

}

console.log("\nDISCONNECT OWNERSHIP\n");

// ============================================================
section("A. single socket - the normal case still works");
// ============================================================

{
    const w = makeWorld();

    w.connect(ALICE, "sockA");
    w.connect(BOB, "sockB");

    check(
        "A0 nobody starts away",
        !w.isAway(ALICE) && !w.isAway(BOB)
    );

    const out = await w.disconnect(ALICE, "sockA");

    check(
        "A1 recognised as the current socket",
        out.isCurrentSocket === true
    );

    check(
        "A2 mapping removed",
        out.mappingRemoved === true &&
        w.onlinePlayers[ALICE] === undefined
    );

    check(
        "A3 player marked disconnected in PoolMatchState",
        w.isAway(ALICE) === true
    );

    check(
        "A4 exactly one pool:playerDisconnected emitted",
        w.disconnectEventsFor(ALICE).length === 1,
        JSON.stringify(w.events)
    );

    check(
        "A5 emitted to the match room with the right payload",
        w.events[0].room === `match:${MATCH_1}` &&
        w.events[0].payload.matchId === MATCH_1 &&
        w.events[0].payload.playerId === ALICE,
        JSON.stringify(w.events[0])
    );

    check(
        "A6 the opponent is untouched",
        !w.isAway(BOB) &&
        w.onlinePlayers[BOB] === "sockB" &&
        w.disconnectEventsFor(BOB).length === 0
    );
}

// ============================================================
section("B. duplicate sockets - closing the OLD one");
// ============================================================
//
// The bug. A connects, B connects (same user, second tab), then
// A closes. Alice is still online on B and must not be marked
// away.

{
    const w = makeWorld();

    w.connect(ALICE, "sockA");
    w.connect(BOB, "bobSock");

    // Second tab for Alice. Last writer wins, exactly as
    // io.on("connection") does it.
    w.connect(ALICE, "sockA2");

    check(
        "B0 the map points at the newer socket",
        w.onlinePlayers[ALICE] === "sockA2"
    );

    const out = await w.disconnect(ALICE, "sockA");

    check(
        "B1 the stale socket is NOT the current socket",
        out.isCurrentSocket === false
    );

    check(
        "B2 mapping still points at the live socket",
        w.onlinePlayers[ALICE] === "sockA2" &&
        out.mappingRemoved === false,
        JSON.stringify(w.onlinePlayers)
    );

    check(
        "B3 player remains CONNECTED in PoolMatchState",
        w.isAway(ALICE) === false,
        "this is the assertion that failed before the fix"
    );

    check(
        "B4 no pool:playerDisconnected emitted at all",
        w.events.length === 0,
        JSON.stringify(w.events)
    );

    check(
        "B5 the summary records no side effects",
        out.markedDisconnected.length === 0 &&
        out.emitted === 0,
        JSON.stringify(out)
    );

    check(
        "B6 the opponent is unaffected",
        !w.isAway(BOB) && w.onlinePlayers[BOB] === "bobSock"
    );
}

// ============================================================
section("C. then closing the CURRENT socket");
// ============================================================
//
// Continues B: after the stale tab closed harmlessly, closing the
// real one must still mark the player away - exactly once.

{
    const w = makeWorld();

    w.connect(ALICE, "sockA");
    w.connect(ALICE, "sockA2");

    await w.disconnect(ALICE, "sockA");

    check(
        "C0 still connected after the stale close",
        !w.isAway(ALICE)
    );

    const out = await w.disconnect(ALICE, "sockA2");

    check(
        "C1 recognised as the current socket",
        out.isCurrentSocket === true &&
        out.mappingRemoved === true
    );

    check(
        "C2 mapping removed",
        w.onlinePlayers[ALICE] === undefined
    );

    check(
        "C3 player now marked disconnected",
        w.isAway(ALICE) === true
    );

    check(
        "C4 EXACTLY ONE event across both disconnects",
        w.disconnectEventsFor(ALICE).length === 1,
        `got ${w.disconnectEventsFor(ALICE).length}`
    );
}

// ============================================================
section("D. two users in one match stay independent");
// ============================================================

{
    const w = makeWorld();

    w.connect(ALICE, "a1");
    w.connect(BOB, "b1");

    await w.disconnect(BOB, "b1");

    check(
        "D1 only Bob is away",
        w.isAway(BOB) === true && w.isAway(ALICE) === false
    );

    check(
        "D2 only Alice's mapping survives",
        w.onlinePlayers[ALICE] === "a1" &&
        w.onlinePlayers[BOB] === undefined
    );

    check(
        "D3 exactly one event, naming Bob",
        w.events.length === 1 &&
        w.events[0].payload.playerId === BOB
    );

    // And Bob's duplicate-socket case must not resurrect Alice.
    w.connect(BOB, "b2");
    await w.disconnect(BOB, "bStale");

    check(
        "D4 a stale socket for Bob changes nothing",
        w.onlinePlayers[BOB] === "b2" &&
        w.events.length === 1
    );

    check(
        "D5 Bob's earlier away flag is not cleared by the fix",
        w.isAway(BOB) === true,
        "markConnected is reconnect's job (pool:syncState), " +
        "not the disconnect handler's"
    );
}

// ============================================================
section("E. unknown and stale sockets are no-ops");
// ============================================================

{
    const w = makeWorld();

    w.connect(ALICE, "a1");
    w.connect(BOB, "b1");

    // A socket id that was never registered for anyone.
    const ghost = await w.disconnect(ALICE, "never-seen");

    check(
        "E1 an unknown socket id is a no-op",
        ghost.isCurrentSocket === false &&
        ghost.mappingRemoved === false &&
        ghost.emitted === 0 &&
        w.isAway(ALICE) === false &&
        w.onlinePlayers[ALICE] === "a1"
    );

    // A user who is not in the map at all (already fully gone).
    const gone = await w.disconnect(CAROL, "c1");

    check(
        "E2 a user with no mapping is a no-op",
        gone.isCurrentSocket === false &&
        gone.emitted === 0 &&
        w.events.length === 0
    );

    // Replaying the same disconnect twice must not double-emit.
    await w.disconnect(BOB, "b1");
    const replay = await w.disconnect(BOB, "b1");

    check(
        "E3 a replayed disconnect emits only once",
        w.disconnectEventsFor(BOB).length === 1 &&
        replay.isCurrentSocket === false,
        `events=${w.disconnectEventsFor(BOB).length}`
    );

    // Defensive: missing identity must not throw.
    const noUser = await w.disconnect(undefined, "x");
    const noSock = await w.disconnect(ALICE, undefined);

    check(
        "E4 missing userId or socketId is a safe no-op",
        noUser.emitted === 0 && noSock.emitted === 0 &&
        noUser.mappingRemoved === false &&
        noSock.mappingRemoved === false
    );
}

// ============================================================
section("F. multiple matches, and non-participants");
// ============================================================

{
    const w = makeWorld([
        [MATCH_1, [ALICE, BOB]],
        [MATCH_2, [ALICE, CAROL]]
    ]);

    w.connect(ALICE, "a1");

    const out = await w.disconnect(ALICE, "a1");

    check(
        "F1 marked away in EVERY match she is in",
        w.isAway(ALICE, MATCH_1) === true &&
        w.isAway(ALICE, MATCH_2) === true &&
        out.markedDisconnected.length === 2,
        JSON.stringify(out.markedDisconnected)
    );

    check(
        "F2 one event per match, each to its own room",
        w.events.length === 2 &&
        new Set(w.events.map((e) => e.room)).size === 2,
        JSON.stringify(w.events.map((e) => e.room))
    );

    check(
        "F3 non-participants are never marked",
        w.isAway(BOB, MATCH_1) === false &&
        w.isAway(CAROL, MATCH_2) === false
    );

    // A stale socket must be a no-op across ALL matches, not
    // just the first one found.
    const w2 = makeWorld([
        [MATCH_1, [ALICE, BOB]],
        [MATCH_2, [ALICE, CAROL]]
    ]);

    w2.connect(ALICE, "a1");
    w2.connect(ALICE, "a2");
    await w2.disconnect(ALICE, "a1");

    check(
        "F4 a stale socket touches no match",
        w2.isAway(ALICE, MATCH_1) === false &&
        w2.isAway(ALICE, MATCH_2) === false &&
        w2.events.length === 0
    );
}

// ============================================================
section("G. reconnect behaviour is unchanged");
// ============================================================
//
// pool:syncState still owns markConnected. The disconnect handler
// must not have absorbed any part of that.

{
    const w = makeWorld();

    w.connect(ALICE, "a1");
    await w.disconnect(ALICE, "a1");

    check(
        "G1 away after disconnect",
        w.isAway(ALICE) === true
    );

    // What pool:syncState does on reconnect, unchanged.
    w.connect(ALICE, "a2");
    w.poolGames.get(MATCH_1).markConnected(ALICE);

    check(
        "G2 markConnected still clears the flag",
        w.isAway(ALICE) === false
    );

    check(
        "G3 seat identity survives the round trip",
        w.poolGames.get(MATCH_1).seatOf(ALICE) === 1 &&
        w.poolGames.get(MATCH_1).seatOf(BOB) === 2
    );

    check(
        "G4 no new match was created",
        w.poolGames.size === 1
    );
}

// ============================================================
section("H. the handler does not move money or set timers");
// ============================================================
//
// Source-level, and deliberately strict. This phase's whole
// purpose is to fix connectivity WITHOUT starting abandonment,
// so the absence of those things is the deliverable.

{
    const src = await readFile(
        new URL("../net/handleDisconnect.js", import.meta.url),
        "utf8"
    );

    // Comments legitimately DESCRIBE the things asserted absent
    // below ("no forfeit", "left_at marker"), so both //-comments
    // and JSDoc lines are stripped before matching. Only
    // executable code is scanned.
    const code = src
        .split("\n")
        .filter((line) => {
            const t = line.trim();
            return !t.startsWith("//") &&
                !t.startsWith("*") &&
                !t.startsWith("/*");
        })
        .join("\n");

    check(
        "H1 no timers",
        !/setTimeout|setInterval|setImmediate/.test(code)
    );

    check(
        "H2 no database access",
        !/pool\.query|client\.query|BEGIN|UPDATE |INSERT /.test(code)
    );

    check(
        "H3 no settlement or forfeit",
        !/settle|forfeit|escrow|wallet/i.test(code)
    );

    // left_at is now legitimately part of this file's contract
    // (17.11b-1), but it must still not touch match STATUS.
    check(
        "H4 no match status change",
        !/FINISHED|CANCELLED|'PLAYING'/.test(code)
    );

    const serverSrc = await readFile(
        new URL("../server.js", import.meta.url), "utf8"
    );

    // The disconnect handler's OWN block, not `start + 2500`
    // (CP44). See blockAt's header for what the fixed window let
    // through.
    const start = serverSrc.indexOf("socket.on(\"disconnect\"");
    const block = blockAt(serverSrc, start);

    check("H4a the disconnect handler was located",
        block.length > 0);

    check(
        "H5 server.js delegates to the tested function",
        start > -1 &&
        /handleSocketDisconnect\(\{/.test(block),
        block.slice(0, 200)
    );

    // ---- NEGATIVE, SO THE SCOPE IS THE ASSERTION (CP44) ----
    //
    // A negative check is only as strong as the region it reads.
    // At `start + 2500` this covered 2500 of the handler's 3053
    // bytes, so an inline markDisconnected in the last 553 stayed
    // green. H8 below counts the whole file and did still catch
    // that, so no regression could actually escape the suite - but
    // H6 was not enforcing what its name claims, and H8's cover is
    // incidental to it. The handler's own block makes H6 true by
    // construction.
    check(
        "H6 server.js no longer marks disconnected inline",
        start > -1 &&
        !/markDisconnected/.test(block),
        block.slice(0, 400)
    );

    check(
        "H7 identity still comes from the verified handshake",
        /userId:\s*socket\.data\.userId/.test(block) &&
        /socketId:\s*socket\.id/.test(block)
    );

    // Wave 18 (2026-12-16) dated pin update: the restart
    // restore resets presence from live sockets on the
    // REBUILT board (the snapshot's disconnected set is stale
    // by design), which is the one legitimate
    // markDisconnected caller in server.js. It is not a
    // disconnect path - H6 above still pins the disconnect
    // handler itself - and it must stay inside the restore
    // helper, exactly once.
    check(
        "H8 the only markDisconnected caller is the Wave 18 " +
        "restore presence reset",
        (serverSrc.match(/markDisconnected/g) || []).length === 1 &&
        blockAt(serverSrc, serverSrc.indexOf(
            "async function doRestorePlayingMatch("))
            .includes("game.markDisconnected(userId)"),
        String((serverSrc.match(/markDisconnected/g) || []).length)
    );
}

// ============================================================
section("I. left_at persistence follows the SAME ownership rule");
// ============================================================
//
// 17.11b-1 added a durable marker. The security question is
// whether the database write inherits the ownership decision or
// bypasses it - so these assertions are about WHO the write is
// attempted for, and when it is not attempted at all.
//
// The real SQL (including its AND m.status = 'PLAYING' guard) is
// covered by PlayerPresenceTest against a real database. Here the
// writer is a spy, because what is under test is the caller.

{
    const w = makeWorld();

    w.connect(ALICE, "a1");
    w.connect(BOB, "b1");

    await w.disconnect(ALICE, "a1");

    check(
        "I1 current socket persists exactly once",
        w.persistCalls.length === 1,
        JSON.stringify(w.persistCalls)
    );

    check(
        "I2 persisted for the right match and the right user",
        w.persistCalls[0].matchId === MATCH_1 &&
        w.persistCalls[0].userId === ALICE,
        JSON.stringify(w.persistCalls[0])
    );

    check(
        "I3 the summary agrees",
        w.persistCalls.length === 1 &&
        w.poolGames.size === 1
    );
}

{
    // THE security case: a stale duplicate socket must not reach
    // the database at all.
    const w = makeWorld();

    w.connect(ALICE, "a1");
    w.connect(ALICE, "a2");

    const out = await w.disconnect(ALICE, "a1");

    check(
        "I4 stale socket triggers NO left_at write",
        w.persistCalls.length === 0,
        JSON.stringify(w.persistCalls)
    );

    check(
        "I5 and reports nothing persisted",
        out.persisted.length === 0 &&
        out.persistFailed.length === 0
    );
}

{
    const w = makeWorld();

    // Never registered / already gone / no identity at all.
    await w.disconnect(ALICE, "ghost");
    await w.disconnect(CAROL, "c1");
    await w.disconnect(undefined, "x");
    await w.disconnect(ALICE, undefined);

    check(
        "I6 unknown, stale and identity-less sockets never write",
        w.persistCalls.length === 0,
        JSON.stringify(w.persistCalls)
    );
}

{
    // A replayed disconnect must not write twice.
    const w = makeWorld();

    w.connect(BOB, "b1");

    await w.disconnect(BOB, "b1");
    await w.disconnect(BOB, "b1");

    check(
        "I7 a replayed disconnect writes only once",
        w.persistCalls.length === 1,
        JSON.stringify(w.persistCalls)
    );
}

{
    // One write per match the player is actually in, and none for
    // a match they are not.
    const w = makeWorld([
        [MATCH_1, [ALICE, BOB]],
        [MATCH_2, [ALICE, CAROL]]
    ]);

    w.connect(ALICE, "a1");

    await w.disconnect(ALICE, "a1");

    check(
        "I8 one write per participating match",
        w.persistCalls.length === 2 &&
        new Set(w.persistCalls.map((c) => c.matchId)).size === 2,
        JSON.stringify(w.persistCalls)
    );

    check(
        "I9 every write names the disconnecting user only",
        w.persistCalls.every((c) => c.userId === ALICE)
    );
}

{
    // A database failure must degrade to 17.11a behaviour, not
    // take the socket handler down with it.
    const w = makeWorld();

    w.connect(ALICE, "a1");

    const out = await handleSocketDisconnect({
        onlinePlayers: w.onlinePlayers,
        poolGames: w.poolGames,
        emit: (r, e, p) => w.emit(r, e, p),
        userId: ALICE,
        socketId: "a1",
        persistLeft: async () => {
            throw new Error("connection terminated");
        }
    });

    check(
        "I10 a failed write does not throw out of the handler",
        out.persistFailed.length === 1 &&
        out.persisted.length === 0,
        JSON.stringify(out)
    );

    check(
        "I11 in-memory state is still correct after a DB failure",
        w.isAway(ALICE) === true &&
        w.onlinePlayers[ALICE] === undefined &&
        w.disconnectEventsFor(ALICE).length === 1
    );
}

{
    // Omitting the writer entirely must still behave exactly as
    // 17.11a did - persistence is an addition, not a
    // precondition.
    const w = makeWorld();

    w.connect(ALICE, "a1");

    const out = await handleSocketDisconnect({
        onlinePlayers: w.onlinePlayers,
        poolGames: w.poolGames,
        emit: (r, e, p) => w.emit(r, e, p),
        userId: ALICE,
        socketId: "a1"
    });

    check(
        "I12 no persistLeft supplied - in-memory path unchanged",
        out.isCurrentSocket === true &&
        out.emitted === 1 &&
        out.persisted.length === 0 &&
        w.isAway(ALICE) === true
    );
}

// ============================================================
section("J. the wiring, and what is still absent");
// ============================================================

{
    const src = await readFile(
        new URL("../net/handleDisconnect.js", import.meta.url),
        "utf8"
    );

    // Comments legitimately DESCRIBE the things asserted absent
    // below ("no forfeit", "left_at marker"), so both //-comments
    // and JSDoc lines are stripped before matching. Only
    // executable code is scanned.
    const code = src
        .split("\n")
        .filter((line) => {
            const t = line.trim();
            return !t.startsWith("//") &&
                !t.startsWith("*") &&
                !t.startsWith("/*");
        })
        .join("\n");

    check(
        "J1 STILL no timers",
        !/setTimeout|setInterval|setImmediate/.test(code)
    );

    check(
        "J2 STILL no forfeit or settlement",
        !/settle|forfeit|escrow|wallet/i.test(code)
    );

    check(
        "J3 the handler does not import a database",
        !/config\/database|playerPresence|pool\.query/.test(code),
        "persistence must stay injected, so this file runs " +
        "without Postgres"
    );

    const serverSrc = await readFile(
        new URL("../server.js", import.meta.url), "utf8"
    );

    // The handler's own block, not `dcStart + 2000` (CP44): that
    // window held only 532 spare bytes ahead of the token below,
    // so inert padding in the handler turned J4 red.
    const dcStart = serverSrc.indexOf("socket.on(\"disconnect\"");
    const dcBlock = blockAt(serverSrc, dcStart);

    check(
        "J4 server.js injects the real recordPlayerLeft",
        /persistLeft:\s*recordPlayerLeft/.test(dcBlock),
        dcBlock.slice(0, 300)
    );

    check(
        "J5 identity still from the verified handshake",
        /userId:\s*socket\.data\.userId/.test(dcBlock) &&
        /socketId:\s*socket\.id/.test(dcBlock)
    );

    const syncStart = serverSrc.indexOf(
        "socket.on(\"pool:syncState\""
    );

    // ---- WAS A WIDENED WINDOW (CP44) ----
    //
    // 17.11d widened this 3000 -> 6000 because the handler gained
    // a terminal-outcome branch that pushed clearPlayerLeft past
    // the old limit. That is the treadmill: the assertion survived
    // by being loosened, and would need loosening again on the
    // next branch. Scoped to the handler's own block, there is no
    // number left to tune.
    const syncBlock = blockAt(serverSrc, syncStart);

    check(
        "J6 reconnect clears left_at for the AUTHENTICATED user",
        /clearPlayerLeft\(\s*game\.matchId,\s*socket\.data\.userId/
            .test(syncBlock),
        syncBlock.slice(-400)
    );

    // The request payload is the local `data` parameter. Its
    // properties are `data.matchId` / `data.userId`; the verified
    // identity is `socket.data.userId`, which also contains the
    // substring "data." - so a naive negative match would flag
    // the correct code. Only a `data.` NOT preceded by `socket.`
    // is a payload read.
    const clearArgs = (
        syncBlock.match(/clearPlayerLeft\(([^)]*)\)/) || []
    )[1] || "";

    check(
        "J7 reconnect never takes a user or match from the body",
        clearArgs.length > 0 &&
        !/(^|[^.\w])data\s*\./.test(
            clearArgs.replace(/socket\.data/g, "socket_IDENTITY")
        ),
        clearArgs
    );

    // ---- J8 WAS A LITERAL, AND CP53 CHANGED IT ON PURPOSE ----
    //
    // It used to require the exact text
    //   socket.emit("pool:syncState", game.toSyncState())
    // as a scope tripwire: the reconnect work of 17.11d must not
    // alter the protocol while fixing connectivity.
    //
    // CP53 gives the sync payload an authoritative turn deadline,
    // because a player reconnecting into a live paid match has to
    // be told how long is left before their stake is forfeited.
    // That is a deliberate protocol change, made for a reason
    // outside this suite's remit, and it is recorded as such
    // here rather than being quietly absorbed.
    //
    // What must NOT change is the shape of the guarantee, so the
    // literal is replaced by the three things it was really
    // protecting - each asserted separately so a future failure
    // says which one broke.
    const syncEmit = syncBlock.slice(
        syncBlock.indexOf("socket.emit(\"pool:syncState\"")
    );

    check(
        "J8a the sync payload is still BUILT from toSyncState()",
        /socket\.emit\(\s*"pool:syncState",\s*\{?[\s\S]{0,120}?\.\.\.game\.toSyncState\(\)/
            .test(syncEmit) ||
        /socket\.emit\("pool:syncState", game\.toSyncState\(\)\)/
            .test(syncEmit),
        "the board must remain the authoritative projection, " +
        "not a hand-assembled subset"
    );

    // The emitted object literal, if there is one.
    const syncObject = syncEmit.slice(0, syncEmit.indexOf("});"));

    check(
        "J8b the authoritative turn clock IS attached to the sync",
        /\.\.\.turnDeadlinePayload\(/.test(syncObject) ||
        /turnDeadline\s*:/.test(syncObject),
        "CP53's whole point: a player reconnecting into a live " +
        "paid match must be told how long is left before their " +
        "stake is forfeited"
    );

    check(
        "J8c and it is derived SYNCHRONOUSLY, not fetched",
        !/\bawait\b/.test(syncObject),
        "see J9b - the deadline comes from the in-memory mirror"
    );

    check(
        "J8d the ONLY additions are the CP53 turn clock fields",
        (() => {

            // Named keys in the emitted object. The board arrives
            // as ...game.toSyncState() and the clock as
            // ...turnDeadlinePayload(), so anything spelled out
            // here is something a later change bolted on.
            const keys = (
                syncObject.match(/^\s*([A-Za-z_$][\w$]*)\s*:/gm)
                || []
            ).map((s) => s.trim().replace(/:$/, ""));

            const allowed = new Set([
                "serverNow", "turnDeadline", "turnPhase"
            ]);

            return keys.every((k) => allowed.has(k));

        })(),
        "CP53 adds a deadline; it must not become the drawer " +
        "everything else gets tossed into"
    );

    check(
        "J8e no NEW event is introduced on the reconnect path",
        !/socket\.emit\("pool:(?!syncState|shotRejected)/
            .test(syncBlock),
        "the deadline travels WITH the board - a second event " +
        "would be a new protocol"
    );

    check(
        "J9 left_at is cleared AFTER the payload is emitted",
        syncBlock.indexOf("toSyncState()") <
        syncBlock.indexOf("clearPlayerLeft("),
        "a reconnecting player must not wait on a DB round trip"
    );

    // ---- J9b IS THE ASSERTION J9 ONLY LOOKED LIKE ----
    //
    // J9 compares two token POSITIONS. Its stated reason is
    // LATENCY - "must not wait on a DB round trip" - and those
    // are not the same claim. CP53 proved it the hard way: an
    // `await` on a database read was added directly in front of
    // the emit, and J9 went on passing, because the tokens were
    // still in the right order.
    //
    // This reads the hot path itself. From the moment the
    // request is authorised to the moment the board leaves, a
    // reconnecting player must not be made to wait for anything.
    //
    // The `if (!game)` early return above legitimately awaits
    // reportTerminalOutcome, so the scan starts AFTER it, at the
    // first statement on the live path.
    // Comments are stripped first. This file reads RAW source, and
    // the code here is heavily annotated - including prose about
    // what must not be awaited. Scanning that prose would fail the
    // assertion for describing the very rule it enforces.
    const hotPath = syncBlock
        .slice(
            syncBlock.indexOf("playerGrace.cancel("),
            syncBlock.indexOf("socket.emit(\"pool:syncState\"")
        )
        .split("\n")
        .filter((l) => !l.trim().startsWith("//"))
        .join("\n");

    check(
        "J9b nothing is awaited between authorisation and the board",
        hotPath.length > 0 && !/\bawait\b/.test(hotPath),
        "found an await on the reconnect hot path: " +
        hotPath.split("\n")
            .filter((l) => /\bawait\b/.test(l))
            .map((l) => l.trim())
            .join(" | ")
    );

    // This tripwire has been narrowed twice, each time because
    // the thing it forbade became the next phase's deliverable:
    //   17.11b-1 forbade ALL grace machinery
    //   17.11b-2 added the in-memory timer  -> GRACE_ dropped
    //   17.11c   added the durable sweep    -> reaper/reconcile
    //                                          dropped
    //
    // Rather than delete it, it is INVERTED: the durable
    // machinery must now be present AND still be a separate
    // scheduler from the WAITING reaper, which is the property
    // that actually matters.
    check(
        "J10 durable abandonment is present and SEPARATE",
        /startAbandonmentSweep/.test(serverSrc) &&
        /MatchmakingService\.reapStaleWaitingMatches\(\)/
            .test(serverSrc) &&
        /REAPER_INTERVAL_MS = 60_000/.test(serverSrc),
        "the WAITING reaper must never share a switch with the " +
        "PLAYING forfeit path"
    );
}

console.log(`\n${passed} passed, ${failed} failed\n`);

process.exit(failed === 0 ? 0 : 1);
