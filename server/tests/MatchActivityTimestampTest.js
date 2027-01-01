// ============================================================
// MATCH ACTIVITY TIMESTAMP
// ============================================================
//
// Phase 6S-C. matches.last_activity_at exists so a later
// reconciliation can tell a genuinely IDLE match from a busy
// one, after an ungraceful termination has destroyed the
// in-memory board and left both stakes in LOCKED escrow.
//
// ---- WHY IDLENESS AND NOT AGE ----
// started_at measures how OLD a match is. A legitimate long game
// and a match stranded hours ago look identical by that measure,
// and voiding on age alone would refund two players who were
// still playing. last_activity_at measures idleness directly.
//
// ---- WHAT THIS FILE PROVES, AND HOW ----
// Two different kinds of claim need two different tools:
//
//   Sections A-B run the REAL statements against a scratch
//   database. "The PLAYING transition sets it" and "a late write
//   cannot touch a FINISHED match" are facts about SQL, and are
//   executed rather than read.
//
//   Section C is structural, over server.js. "pool:syncState does
//   not advance it" is a claim about CALL SITES - there is no
//   query that can demonstrate the absence of a caller, so the
//   source is the only place the answer lives.
//
// Nothing here tests reconciliation. Nothing reads the column in
// production yet; 6S-C instruments only.
//
// Run: node server/tests/MatchActivityTimestampTest.js

import "dotenv/config";

import { readFile } from "node:fs/promises";

import {
    assertNotProduction,
    scratchDatabaseName,
    checkCreateDatabasePermission,
    createScratchDatabase,
    migrateScratchDatabase,
    dropScratchDatabase,
    redirectProcessToScratch,
    scratchPool,
    cleanupScratchDatabase
} from "./support/scratchDatabase.js";

let passed = 0;
let failed = 0;

function check(name, cond, detail = "") {
    if (cond) {
        passed += 1;
        console.log(`  PASS  ${name}`);
    } else {
        failed += 1;
        console.log(`  FAIL  ${name}${detail ? "  -> " + detail : ""}`);
    }
}

function section(t) {
    console.log(`\n  -- ${t} --`);
}

const read = (relative) => readFile(
    new URL(relative, import.meta.url), "utf8");

/**
 * Source with comments stripped and line endings normalised.
 *
 * The \r\n normalisation is load-bearing on this repository -
 * several files are CRLF, and a pattern anchored on "\n" silently
 * fails to match a line ending "\r\n".
 */
// ---- ORDER IS THE WHOLE POINT (CP352) ----
//
// Line comments are removed BEFORE block comments, not after.
//
// The reverse order - block-strip first - was wrong, and the
// failure was silent. server/server.js:3002 is a LINE comment
// that happens to contain a glob path:
//
//   // server/game/* is inside PHYSICS-TEXT-DIGEST scope, which
//
// Run against the whole file, /\/\*[\s\S]*?\*\//g reads that
// "/*" as a block-comment opener and deletes everything up to
// the next "*/" - which is 837 lines away, at :3839. The
// scanner then searched a source with poolGames.set, the
// pool:syncState registration and the io.on("connection")
// block missing, and reported "handler not found" - a phrase
// that reads like a MISSING FEATURE rather than a blind spot
// in the search. Nine assertions failed against a server.js
// that was entirely correct.
//
// Removing "//" lines first deletes the false opener before
// the block regex ever sees it.
//
// ---- WHAT THIS STILL DOES NOT FIX ----
//
// A "/*" inside a STRING or TEMPLATE LITERAL on a code line
// would fool the regex exactly the same way. This ordering is
// the minimal repair for the defect that was proven, not a
// correct tokenizer. blockAt() below is already quote-aware;
// this pre-pass is not. Recorded so the next reader does not
// mistake a narrow fix for a general one.
const executable = (source) => source
    .replace(/\r\n/g, "\n")
    .split("\n")
    .filter((l) => !l.trim().startsWith("//"))
    .join("\n")
    .replace(/\/\*[\s\S]*?\*\//g, "");

/**
 * The balanced `{ ... }` block that begins at the first brace at
 * or after `from`, or "" if there is none.
 *
 * ---- WHY (CP44) ----
 *
 * Every source scope in this file used to be positional, and each
 * one drifted against the construct it named:
 *
 *   - handlerBody() ended each handler at THE NEXT socket.on(),
 *     whichever that happened to be. So the scope was a fact about
 *     file layout: `paidMatch:ready` is the last registration, so
 *     its "handler" ran to end-of-file - 18,550 bytes for a 4,188
 *     byte handler, with a negative assertion reading all of it.
 *     Worse, the boundary is a plain indexOf, so a `socket.on(`
 *     appearing in a STRING LITERAL inside a handler truncated the
 *     scope mid-body and hid a real recordMatchActivity call
 *     behind it.
 *
 *   - C7 read `rehydratePlayingMatch` + 2500 while the function is
 *     1,797 bytes. That over-reads today, and becomes a hole the
 *     moment the function passes 2500: a violation in the tail
 *     would simply not be looked at.
 *
 *   - D1-D4 read recordMatchActivity + 900 for a 394-byte
 *     function - 228% over-scope, so 506 bytes of unrelated code
 *     sat inside four negative assertions.
 *
 * A balanced block is the construct itself, so none of those can
 * happen: no ordering dependence, no byte budget, and a string
 * literal cannot end it because the scanner knows it is a string.
 *
 * Source reaching here is already comment-free via executable(),
 * but line and block comments are tracked anyway so the helper is
 * correct on raw input too.
 *
 * Returns "" for a negative `from` deliberately: callers pass an
 * indexOf() result straight in, and -1 means the anchor is gone,
 * which must collapse the scope rather than widen it to the whole
 * file. A missing handler then fails its check instead of silently
 * passing one against 26 KB of unrelated source.
 */
const blockAt = (src, from) => {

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

};

const STAKE = 2_000_000;
const START_BALANCE = 50_000_000;

console.log("\nMATCH ACTIVITY TIMESTAMP\n");

// ============================================================
// STRUCTURAL SECTIONS FIRST - they need no database
// ============================================================

const serverSrc = executable(await read("../server.js"));
const matchSrc = executable(await read("../services/MatchService.js"));
const stateSrc = executable(await read("../game/PoolMatchState.js"));
const migration = await read(
    "../../database/migrations/006_match_activity.sql");

// ============================================================
section("C. only a resolved shot advances the timestamp");
// ============================================================

{
    check("C1 the writer exists",
        /function recordMatchActivity\(matchId\)/.test(serverSrc));

    const calls =
        (serverSrc.match(/recordMatchActivity\(/g) || []).length;

    // ---- UPDATED FOR THE SHOT CLOCK (2026-12-06) ----
    //
    // One more call site exists: announceTimeoutFoul, when the
    // server's own shot clock passes a turn on a timeout. That is
    // the server moving the game on, decided by its own timer and
    // never by a client message - C5-C7 below still prove that no
    // client-triggerable handler records activity.
    check("C2 there is exactly ONE definition and TWO calls - a "
        + "resolved shot, and a shot-clock timeout foul",
        calls === 3 &&
        /function announceTimeoutFoul\(matchId, game, timeout\) \{\s*recordMatchActivity\(matchId\);/
            .test(serverSrc),
        `${calls} occurrences (definition + calls)`);

    // The call must sit AFTER the error return in the resolve
    // handler, so a failed simulation cannot record activity.
    //
    // Anchored on the CALL, not on a whole formatted line. The
    // argument list is not what this section is about, and pinning
    // it meant an ordering assertion broke the day resolveShot()
    // grew a parameter - which says nothing about whether a failed
    // simulation can record activity. The ordering below is
    // unchanged and is still what is being asserted.
    const resolveAt = serverSrc.indexOf("game.resolveShot(");

    const errorReturnAt = serverSrc.indexOf(
        "if (result.error)", resolveAt);

    const callAt = serverSrc.indexOf(
        "recordMatchActivity(matchId);", resolveAt);

    check("C3 the call is inside the resolve handler",
        resolveAt > -1 && callAt > resolveAt,
        `resolve@${resolveAt} call@${callAt}`);

    check("C4 and AFTER the error branch returns",
        errorReturnAt > -1 && callAt > errorReturnAt,
        "a failed simulation must not count as activity");

    // The negative claims. Each of these handlers must contain no
    // call - which is a statement about source, not about data.
    // server.js registers handlers in TWO shapes:
    //
    //   socket.on("pool:shot", (data) => {
    //   socket.on(
    //       "paidMatch:ready",
    //
    // Matching only the first silently reported "handler not
    // found" for the second, which reads like a missing feature
    // rather than a blind spot in the search. Both are matched.
    const handlerBody = (event) => {

        const pattern = new RegExp(
            `socket\\.on\\(\\s*\\n?\\s*"${
                event.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}"`);

        const match = pattern.exec(serverSrc);

        if (!match) {
            return null;
        }

        // The handler's OWN balanced block (CP44). This used to
        // run to the next socket.on(, which made the scope depend
        // on registration order, gave the last-registered handler
        // the whole rest of the file, and let a `socket.on(` in a
        // string literal cut a handler short - hiding anything
        // after it from the negative check below.
        return blockAt(serverSrc, match.index);

    };

    for (const event of [
        "pool:syncState",
        "paidMatch:ready",
        "matchmaking:join",
        "matchmaking:cancel",
        "pool:cueBallPlaced",
        "pool:rematch",
        "tournament:subscribe"
    ]) {

        const body = handlerBody(event);

        check(`C5 ${event} does NOT record activity`,
            body !== null &&
            !body.includes("recordMatchActivity"),
            body === null
                ? "handler not found"
                : "a client-triggerable event must never keep a " +
                  "dead match looking alive");

    }

    // ---- THE CONNECTION PROLOGUE, STRUCTURALLY (CP44) ----
    //
    // Was sliced from io.on("connection") to the first
    // socket.on("disconnect") - an unrelated registration chosen
    // only because it happens to be the next one. Renaming or
    // moving that handler moved this scope with it. The prologue
    // is the connection callback's own block, up to the first
    // handler registered inside it.
    const connectionAt = serverSrc.indexOf('io.on("connection"');

    const connectionBlock = blockAt(serverSrc, connectionAt);

    const firstHandlerAt = connectionBlock.indexOf("socket.on(");

    const prologue = firstHandlerAt < 0
        ? connectionBlock
        : connectionBlock.slice(0, firstHandlerAt);

    check("C6a the connection prologue was located",
        connectionBlock.length > 0 && prologue.length > 0);

    check("C6 connecting/rehydrating does NOT record activity",
        !prologue.includes("recordMatchActivity"),
        "a reconnect is not gameplay progress");

    // ---- THE FUNCTION, NOT 2500 BYTES OF IT (CP44) ----
    //
    // rehydratePlayingMatch is 1,797 bytes, so `+ 2500` read 703
    // bytes past its end - and would have stopped reading its tail
    // entirely the moment the function grew past 2500, silently
    // exempting exactly the code most likely to be added.
    const rehydrateBlock = blockAt(
        serverSrc,
        serverSrc.indexOf("async function rehydratePlayingMatch"));

    check("C7a rehydratePlayingMatch was located",
        rehydrateBlock.length > 0);

    check("C7 rehydratePlayingMatch does NOT record activity",
        !rehydrateBlock.includes("recordMatchActivity"));
}

// ============================================================
section("D. the write is safe by construction");
// ============================================================

{
    const start = serverSrc.indexOf(
        "function recordMatchActivity(matchId)");

    // The function's own block (CP44). `+ 900` covered 228% of a
    // 394-byte function, so 506 bytes of unrelated code sat inside
    // the two negative assertions below - and any growth past 900
    // would have gone unread.
    const body = blockAt(serverSrc, start);

    check("D0 recordMatchActivity was located", body.length > 0);

    check("D1 it guards on PLAYING",
        /AND status = 'PLAYING'/.test(body),
        "a late write must not stamp a FINISHED or CANCELLED row");

    check("D2 it updates ONLY last_activity_at",
        /SET last_activity_at = NOW\(\)/.test(body) &&
        !/status =\s*'|winner_id|pot_amount|entry_fee/
            .test(body.replace(/AND status = 'PLAYING'/, "")),
        "it is bookkeeping, not a state transition");

    check("D3 it is scoped to one match by id",
        /WHERE id = \$1/.test(body));

    check("D4 it is NOT awaited",
        !/await pgPool\.query/.test(body),
        "gameplay must not wait on bookkeeping");

    check("D5 a database failure cannot reject the shot",
        /\.catch\(\(error\) => \{/.test(body) &&
        !/throw/.test(body),
        "the shot is already simulated and broadcast by then");

    check("D6 the failure is logged",
        /console\.error\([\s\S]{0,120}\[activity\]/.test(body));

    check("D7 a missing matchId is a no-op",
        /if \(!matchId\)[\s\S]{0,40}return;/.test(body));

    check("D8 it uses the EXISTING shared pool",
        /pgPool\.query\(/.test(body) &&
        !/new Pool|new pg\.Pool/.test(body));
}

// ============================================================
section("E. initialisation and separation of concerns");
// ============================================================

{
    check("E1 PLAYING initialises the timestamp in the SAME UPDATE",
        /status = 'PLAYING',\s*\n\s*started_at = NOW\(\),\s*\n\s*last_activity_at = NOW\(\)/
            .test(matchSrc),
        "no second source of truth for match status");

    check("E2 that UPDATE is the only PLAYING transition",
        (matchSrc.match(/status = 'PLAYING',/g) || []).length === 1);

    check("E3 PoolMatchState remains database-free",
        !/query\(|pgPool|from "\.\.\/config\/database/.test(stateSrc),
        "the simulation must not acquire a database dependency");

    check("E4 the migration adds the column idempotently",
        /ADD COLUMN IF NOT EXISTS last_activity_at TIMESTAMPTZ/
            .test(migration));

    check("E5 it is nullable - no backfill",
        !/NOT NULL|UPDATE matches SET last_activity_at/
            .test(migration),
        "claiming activity that never happened would be a lie");

    check("E6 the partial index is scoped to PLAYING",
        /CREATE INDEX IF NOT EXISTS idx_matches_playing_activity[\s\S]{0,160}WHERE status = 'PLAYING'/
            .test(migration));

    const scratchTest = await read("./ScratchDatabaseTest.js");

    check("E7 the harness knows about migration 006",
        /"006_match_activity\.sql"/.test(scratchTest));
}

// ============================================================
section("F. the in-memory mirror (CP53)");
// ============================================================
//
// ---- WHY A MIRROR EXISTS AT ALL ----
//
// CP53 puts an authoritative turn deadline in the reconnect
// sync payload. The first implementation read it from the
// durable columns, which meant an awaited SELECT sitting in
// front of the board emit - breaking the reconnect path's
// oldest promise, that a returning player waits for nothing.
// DisconnectOwnershipTest J9b now guards that directly.
//
// So server.js keeps a process-local mirror of the same two
// columns for the matches it is holding, and the deadline is
// derived from it synchronously.
//
// ---- WHAT THIS SECTION IS FOR ----
//
// A mirror is a second copy of the truth, which is a standing
// invitation to drift. These assertions pin the three
// properties that stop it becoming a liar:
//
//   it is created exactly where a live match is created,
//   it moves exactly where the column moves,
//   it dies exactly where the live match dies.
//
// F5 is the one that matters most. The mirror is NOT the
// enforcement authority - the sweep reads the durable columns
// and nothing else - and if that ever stopped being true, a
// forfeit could be decided by a number that never left this
// process.

{
    check("F1 the mirror exists and is process-local",
        /const matchTurnStamps = new Map\(\)/.test(serverSrc),
        "a live-match-scoped map, like poolGames beside it");

    // Created where matches are created. poolGames.set had one
    // call site until Wave 18 (2026-12-16) added the restart
    // restore as the second; the stamp must sit with BOTH, not
    // somewhere that merely usually runs. Dated pin update:
    // exactly two board insertions, exactly two stamp
    // insertions, and the restore helper contains one of each.
    const setAt = serverSrc.indexOf("poolGames.set(");
    const stampAt = serverSrc.indexOf("matchTurnStamps.set(");
    const restoreAt = serverSrc.indexOf(
        "async function doRestorePlayingMatch(");
    const restoreBlock = restoreAt > -1
        ? blockAt(serverSrc, restoreAt) : "";

    // RE-BASELINED 2026-12-31: startAuthoritativeGame (disclosed
    // House Computer paid fallback) is the third LIVE start path
    // and creates both the mirror and the stamps together. The
    // fourth poolGames.set is the synthetic house-vs-house knockout
    // entry: it is settled immediately server-side and is never a
    // live table, so it has no shot clock and no stamps.
    const houseStartAt = serverSrc.indexOf(
        "async function startAuthoritativeGame(");
    const houseStartBlock = houseStartAt > -1
        ? blockAt(serverSrc, houseStartAt) : "";
    const houseResolveAt = serverSrc.indexOf(
        "if (bots.length === 2) {");
    const houseResolveBlock = houseResolveAt > -1
        ? blockAt(serverSrc, houseResolveAt) : "";

    check("F2 the mirror is created at ALL THREE live poolGames.set sites " +
        "(ready + Wave 18 restore + house start) and at the synthetic house-vs-house resolution",
        setAt > -1 && stampAt > setAt &&
        (serverSrc.match(/poolGames\.set\(/g) || []).length === 4 &&
        (serverSrc.match(/matchTurnStamps\.set\(/g) || [])
            .length === 3 &&
        restoreBlock.includes("poolGames.set(matchId, game)") &&
        restoreBlock.includes("matchTurnStamps.set(matchId, {") &&
        houseStartBlock.includes("poolGames.set(") &&
        houseStartBlock.includes("matchTurnStamps.set(matchId, {") &&
        houseResolveBlock.includes("poolGames.set(") &&
        !houseResolveBlock.includes("matchTurnStamps.set("),
        `set@${setAt} stamp@${stampAt} restore@${restoreAt}`);

    check("F3 both fields start from ONE clock reading",
        /const startedAt = Date\.now\(\);[\s\S]{0,200}?matchTurnStamps\.set\(\s*matchId,\s*\{\s*startedAt,\s*lastActivityAt: startedAt/
            .test(serverSrc),
        "two Date.now() calls can straddle a tick, and a 1ms " +
        "gap reads as 'a shot resolved' - handing the opening " +
        "turn the 30s window instead of 90s");

    // Moves where the column moves. recordMatchActivity is the
    // single writer (C2), so the stamp belongs inside it.
    const writer = blockAt(
        serverSrc,
        serverSrc.indexOf("function recordMatchActivity(matchId)")
    );

    check("F4 the mirror advances inside the single writer",
        /matchTurnStamps\.get\(matchId\)/.test(writer) &&
        /lastActivityAt = Date\.now\(\)/.test(writer),
        "so no path can move the column without the mirror");

    check("F4b a match this process does not hold gets no stamp",
        /if \(stamps\) \{/.test(writer),
        "a late write must not conjure a mirror into existence");

    // The load-bearing negative.
    check("F5 the mirror is NOT the enforcement authority",
        !/matchTurnStamps/.test(
            await read("../services/MatchAbandonmentService.js")
        ),
        "the sweep decides forfeits from the durable columns " +
        "alone - an in-memory number must never take a stake");

    // Dies where the match dies. Every teardown, not most.
    const deletes =
        (serverSrc.match(/poolGames\.delete\(matchId\)/g) || [])
            .length;

    // The trailing `;` is load-bearing: it counts CALLS and not
    // the `function forgetMatchTurnStamps(matchId) {` definition,
    // which would otherwise inflate the count by one and let a
    // genuinely missed teardown site balance the books.
    const forgets =
        (serverSrc.match(/forgetMatchTurnStamps\(matchId\);/g) || [])
            .length;

    check("F6 every poolGames teardown drops the mirror too",
        deletes > 0 && forgets === deletes,
        `${deletes} poolGames.delete vs ${forgets} ` +
        "forgetMatchTurnStamps - a survivor would be a countdown " +
        "for a match nobody is playing");

    // And the read is gated, so even a leaked stamp is unobservable.
    const reader = blockAt(
        serverSrc,
        serverSrc.indexOf("function turnDeadlinePayload(matchId)")
    );

    check("F7 the deadline read is gated on the LIVE match",
        /poolGames\.get\(matchId\)/.test(reader) &&
        reader.indexOf("poolGames.get(matchId)") <
        reader.indexOf("matchTurnStamps.get(matchId)"),
        "a stale stamp must be unobservable, not merely unlikely");

    check("F8 a decided game reports no deadline",
        /gameOver === true/.test(reader),
        "settlement drops the match moments later; a reconnect " +
        "landing in that window must not see a countdown");

    check("F9 the reader is synchronous and touches no database",
        !/async function turnDeadlinePayload/.test(serverSrc) &&
        !/pgPool\.query/.test(reader) &&
        !/\bawait\b/.test(reader),
        "the whole point of the mirror");

    // Restart safety: nothing is reconstructed AT BOOT.
    // Wave 18 (2026-12-16) dated pin update: the mirror is
    // now also created by the connect-time restart restore
    // (second set, inside doRestorePlayingMatch - see F2),
    // but there is still no boot scan: startServer never
    // calls the restore, so a restart alone arms no clock
    // and stranded PLAYING matches stay the durable sweep's
    // job until a seated player reconnects.
    check("F10 no boot-time rehydration of the mirror",
        (serverSrc.match(/matchTurnStamps\.set\(/g) || [])
            .length === 3 &&
        restoreBlock.includes("matchTurnStamps.set(matchId, {") &&
        houseStartBlock.includes("matchTurnStamps.set(matchId, {") &&
        !serverSrc.slice(
            serverSrc.indexOf("export function startServer("),
            serverSrc.indexOf("export function startServer(") +
                20000)
            .includes("restorePlayingMatchAfterRestart"),
        "after a restart both maps are empty until a seated " +
        "player reconnects and the snapshot restore succeeds");
}

// ============================================================
// DATABASE SECTIONS - real statements, scratch database
// ============================================================

const permission = await checkCreateDatabasePermission();

if (!permission.ok) {

    console.log(`\n  SKIPPED - ${permission.reason}`);
    console.log(
        "  Sections A and B did not run. The SQL semantics of\n" +
        "  last_activity_at are NOT verified by this run.\n");

    for (const name of [
        "A1 a PLAYING match has a non-null last_activity_at",
        "A2 the column accepts NULL",
        "B1 the update advances a PLAYING match",
        "B2 the update cannot touch a FINISHED match",
        "B3 the update cannot touch a CANCELLED match"
    ]) {
        console.log(`  SKIP  ${name}  requires PostgreSQL`);
    }

    console.log(`\n  ${passed} passed, ${failed} failed, 5 skipped\n`);

    process.exit(failed === 0 ? 2 : 1);

}

const scratch = scratchDatabaseName();

assertNotProduction(scratch);

await createScratchDatabase(scratch);

let db = null;
let appPool = null;

try {

    await migrateScratchDatabase(scratch);

    // MUST precede every service import.
    redirectProcessToScratch(scratch);

    const MatchService =
        (await import("../services/MatchService.js")).default;

    appPool = (await import("../config/database.js")).default;

    db = scratchPool(scratch);

    const where = await appPool.query(
        "SELECT current_database() AS db");

    check("0 the services are on the scratch database",
        where.rows[0].db === scratch, where.rows[0].db);

    let seq = 0;

    const makeUser = async () => {

        seq += 1;

        const tag = `act_${seq}_${Date.now() % 100000}`;

        const id = (await db.query(
            `INSERT INTO users (username, email, password_hash)
             VALUES ($1, $2, 'x') RETURNING id`,
            [tag, `${tag}@test.invalid`])).rows[0].id;

        await db.query(
            `INSERT INTO wallets (user_id, available_balance)
             VALUES ($1, $2)`, [id, START_BALANCE]);

        return id;

    };

    const activityOf = async (matchId) => (await db.query(
        `SELECT last_activity_at, status FROM matches
         WHERE id = $1`, [matchId])).rows[0];

    // ========================================================
    section("A. the PLAYING transition initialises it");
    // ========================================================

    const match = await MatchService.createMatch("1V1", STAKE);

    const before = await activityOf(match.id);

    check("A2 the column accepts NULL",
        before.last_activity_at === null,
        "a WAITING match has had no activity");

    const ua = await makeUser();
    const ub = await makeUser();

    await MatchService.joinPaidMatch(match.id, ua, 1);
    await MatchService.joinPaidMatch(match.id, ub, 2);

    await MatchService.readyAndCheckMatch(match.id, ua);

    const midway = await activityOf(match.id);

    check("A0 one ready does not start the match",
        midway.status === "WAITING" &&
        midway.last_activity_at === null,
        `${midway.status}`);

    const started = await MatchService.readyAndCheckMatch(
        match.id, ub);

    check("A0b both ready starts it",
        started.allPlayersReady === true);

    const playing = await activityOf(match.id);

    check("A1 a PLAYING match has a non-null last_activity_at",
        playing.status === "PLAYING" &&
        playing.last_activity_at !== null,
        `${playing.status} / ${playing.last_activity_at}`);

    // ========================================================
    section("B. the activity update, executed");
    // ========================================================

    // The EXACT statement recordMatchActivity issues. Copied
    // deliberately rather than imported: server.js binds a port
    // at module scope and cannot be imported by a test, so this
    // asserts the SQL semantics while section D asserts that
    // server.js issues this same statement.
    const ACTIVITY_SQL = `
        UPDATE matches
        SET last_activity_at = NOW()
        WHERE id = $1
        AND status = 'PLAYING'
    `;

    const firstStamp = (await activityOf(match.id)).last_activity_at;

    await new Promise((r) => setTimeout(r, 25));

    const advanced = await db.query(ACTIVITY_SQL, [match.id]);

    const secondStamp = (await activityOf(match.id)).last_activity_at;

    check("B1 the update advances a PLAYING match",
        advanced.rowCount === 1 &&
        new Date(secondStamp).getTime() >
            new Date(firstStamp).getTime(),
        `${firstStamp} -> ${secondStamp}`);

    check("B1b and changes nothing else",
        (await activityOf(match.id)).status === "PLAYING");

    // ---- terminal-state protection ----
    await db.query(
        `UPDATE matches SET status = 'FINISHED' WHERE id = $1`,
        [match.id]);

    const finishedStamp =
        (await activityOf(match.id)).last_activity_at;

    await new Promise((r) => setTimeout(r, 25));

    const onFinished = await db.query(ACTIVITY_SQL, [match.id]);

    check("B2 the update cannot touch a FINISHED match",
        onFinished.rowCount === 0 &&
        String((await activityOf(match.id)).last_activity_at) ===
            String(finishedStamp),
        `rowCount=${onFinished.rowCount}`);

    await db.query(
        `UPDATE matches SET status = 'CANCELLED' WHERE id = $1`,
        [match.id]);

    const cancelledStamp =
        (await activityOf(match.id)).last_activity_at;

    await new Promise((r) => setTimeout(r, 25));

    const onCancelled = await db.query(ACTIVITY_SQL, [match.id]);

    check("B3 the update cannot touch a CANCELLED match",
        onCancelled.rowCount === 0 &&
        String((await activityOf(match.id)).last_activity_at) ===
            String(cancelledStamp),
        `rowCount=${onCancelled.rowCount}`);

    check("B4 an unknown match id is a harmless no-op",
        (await db.query(ACTIVITY_SQL,
            ["11111111-2222-4333-8444-555555555555"]))
            .rowCount === 0);

    // ---- schema shape ----
    const column = await db.query(
        `SELECT data_type, is_nullable
         FROM information_schema.columns
         WHERE table_name = 'matches'
         AND column_name = 'last_activity_at'`);

    check("B5 the column exists as a nullable timestamptz",
        column.rows.length === 1 &&
        column.rows[0].data_type === "timestamp with time zone" &&
        column.rows[0].is_nullable === "YES",
        JSON.stringify(column.rows[0]));

    const index = await db.query(
        `SELECT indexdef FROM pg_indexes
         WHERE tablename = 'matches'
         AND indexname = 'idx_matches_playing_activity'`);

    check("B6 the partial index exists and is scoped to PLAYING",
        index.rows.length === 1 &&
        /WHERE \(\(status\)::text = 'PLAYING'::text\)/
            .test(index.rows[0].indexdef),
        JSON.stringify(index.rows[0]));

} catch (error) {

    check("the run completed without throwing", false,
        error.message);

    console.error(error);

} finally {

    if (db) {
        await db.end().catch(() => {});
    }

    if (appPool) {
        await appPool.end().catch(() => {});
    }

    await cleanupScratchDatabase(scratch);

}

console.log(`\n  ${passed} passed, ${failed} failed\n`);

process.exitCode = failed === 0 ? 0 : 1;
