// ============================================================
// CP216 - AUTHORITATIVE SHOT IDENTITY & REPLAY PROTECTION
// ============================================================
//
// One accepted shot must not be able to execute twice, and one
// authoritative turn must not be able to produce two shots.
//
// ---- WHAT CP216 FOUND, AND WHAT IT DID NOT ----
//
// CP214 reported that no socket-level duplicate rejection existed.
// That was wrong: validateShot has refused a repeated
// clientShotId with DUPLICATE_SHOT since CP41, and
// ShotIdentityTest has covered it since. This suite does not
// re-litigate that. It covers the four things that were
// genuinely missing:
//
//   1. STALE_TURN      - nothing let the server tell a shot
//                        composed for turn N, delivered at N+1,
//                        apart from a fresh shot.
//   2. a bounded ledger - seenShotIds grew for the life of a
//                        match with no ceiling.
//   3. idempotent replay - a retransmit got a bare refusal
//                        instead of the result it was asking
//                        about.
//   4. turn binding    - the ledger recorded THAT an id was seen
//                        and not WHICH authoritative shot it was.
//
// ---- THE ASSERTIONS ARE NOT VACUOUS ----
//
// Every "must not happen" is paired with a positive control
// proving the same measurement moves when the thing IS allowed to
// happen: a turn that does advance, a sequence that does rise, a
// ledger that does grow.
//
// ---- NO DATABASE, NO SOCKET, NO MONEY ----
//
// PoolMatchState is the authoritative boundary and is driven
// directly. Money lives in MatchSettlementService, which this
// suite never imports - see section L.
//
// Run: node server/tests/ShotReplayGuardTest.js

import PoolMatchState, {
    SHOT_REJECT
} from "../game/PoolMatchState.js";

import { readFileSync } from "node:fs";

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
        real.log(`  FAIL  ${name}${detail ? "  -> " + detail : ""}`);
    }
}

const section = (t) => real.log(`\n  -- ${t} --\n`);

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

const A = "cp216-user-a";
const B = "cp216-user-b";

let idCounter = 0;

const SHOT = (over = {}) => ({
    direction: { x: 0, z: -1 },
    // 0.7: a legal break under the WPA rule (0.5 is an
    // ILLEGAL_BREAK foul with ball in hand, which would make every
    // "next shot" check wait for a placement). It was 0.6 until the
    // balls grew to x1.32825 (2026-12-07): a bigger ball needs a
    // firmer break to send four to a rail.
    power: 0.7,
    clientShotId: `cp216-${++idCounter}`,
    ...over
});

const makeMatch = (id) =>
    hush(() => PoolMatchState.create(id, [A, B]));

/** Plays one complete shot for whoever is on turn. Returns it. */
async function playShot(match, over = {}) {

    const shooter = match.currentUserId;
    const shot = SHOT(over);

    const verdict = match.validateShot(shooter, shot);

    if (!verdict.accepted) {
        return { shot, verdict, accepted: null, result: null };
    }

    const accepted = match.beginShot(shot);

    const result = await hush(() =>
        match.resolveShot(shot.direction, shot.power));

    return { shot, verdict, accepted, result, shooter };

}

/**
 * Resolves a pending ball-in-hand the way a real client would.
 * Under the WPA rules a second shot along the break line is an
 * EIGHT_BALL_EARLY foul, so the player on turn has to place the
 * cue ball before any shot (stale or current) can be judged.
 */
function placeIfBallInHand(match) {

    if (!match.rules.ballInHand) {
        return;
    }

    for (const [x, z] of [[0, 3.6], [1.2, 3.6], [-1.2, 3.6], [0, 0]]) {
        const position = { x, z };
        if (match.validatePlacement(match.currentUserId, position).valid) {
            match.applyPlacement(position);
            return;
        }
    }

}

async function run() {

real.log("\nSHOT REPLAY GUARD (CP216)\n");

// ============================================================
section("A. the first shot is accepted and simulated once");
// ============================================================
{
    const match = await makeMatch("cp216-a");

    const before = match.shotSequence || 0;
    const played = await playShot(match);

    check("A1 the first shot is accepted",
        played.verdict.accepted === true,
        played.verdict.reason);

    check("A2 it produced ONE authoritative result",
        played.result !== null &&
        played.result.error === undefined,
        played.result && played.result.error);

    check("A3 the authoritative sequence advanced by exactly 1",
        (match.shotSequence || 0) === before + 1,
        `${before} -> ${match.shotSequence}`);

    check("A4 the id is on the ledger, bound to that sequence",
        match.shotLedger.get(played.shot.clientShotId)
            .turnSequence === match.shotSequence);

    check("A5 the result identifies match, turn and shot",
        played.result.shotId === played.shot.clientShotId &&
        played.result.serverShotId === match.shotSequence &&
        match.matchId === "cp216-a",
        "identity travels with the outcome");

    match.simulation.dispose();
}

// ============================================================
section("B. an exact duplicate never simulates again");
// ============================================================
{
    const match = await makeMatch("cp216-b");

    const played = await playShot(match);

    const seqAfterFirst = match.shotSequence;
    const turnAfterFirst = match.currentUserId;
    const boardAfterFirst =
        JSON.stringify(match.simulation.snapshot());

    // The SAME id again, from whoever is now on turn - so the
    // refusal cannot be mistaken for NOT_YOUR_TURN.
    const replay = match.validateShot(
        match.currentUserId,
        SHOT({ clientShotId: played.shot.clientShotId }));

    check("B1 the replay is refused as a DUPLICATE",
        replay.accepted === false &&
        replay.reason === SHOT_REJECT.DUPLICATE_SHOT,
        replay.reason);

    check("B2 no second authoritative shot was created",
        match.shotSequence === seqAfterFirst,
        `${seqAfterFirst} -> ${match.shotSequence}`);

    check("B3 the turn did not advance",
        match.currentUserId === turnAfterFirst);

    check("B4 the board was not touched",
        JSON.stringify(match.simulation.snapshot())
            === boardAfterFirst,
        "no physics ran");

    check("B5 the refusal names which shot it already was",
        replay.duplicateOf &&
        replay.duplicateOf.serverShotId === seqAfterFirst);

    check("B6 and the stored result can be replayed to it",
        match.replayResultFor(played.shot.clientShotId)
            === played.result,
        "the same decision, not a new one");

    check("B7 a replay lookup for an unknown id gives nothing",
        match.replayResultFor("never-happened") === null &&
        match.replayResultFor("") === null &&
        match.replayResultFor(null) === null);

    // ---- CONTROL ----
    //
    // Everything above is "nothing moved". This proves the same
    // measurements DO move when a real shot is admitted, so B2-B4
    // are not passing against a match that was already inert.
    const fresh = await playShot(match);

    check("B-CONTROL a FRESH id does advance the sequence",
        fresh.verdict.accepted === true &&
        match.shotSequence === seqAfterFirst + 1,
        "the guard refuses duplicates, not everything");

    match.simulation.dispose();
}

// ============================================================
section("C. a different shot in the same turn cannot double up");
// ============================================================
{
    const match = await makeMatch("cp216-c");

    const shot = SHOT();
    const shooter = match.currentUserId;

    match.validateShot(shooter, shot);
    match.beginShot(shot);

    // In flight: admitted, not yet resolved. A second, DIFFERENT
    // id from the same player in the same turn arrives here.
    const second = match.validateShot(shooter, SHOT());

    check("C1 the second shot is refused while one is in flight",
        second.accepted === false &&
        second.reason === SHOT_REJECT.SHOT_IN_PROGRESS,
        second.reason);

    check("C2 only one shot was ever admitted",
        match.shotSequence === 1,
        `sequence=${match.shotSequence}`);

    check("C3 and only one id is on the ledger",
        match.shotLedger.size === 1,
        [...match.shotLedger.keys()].join(","));

    await hush(() => match.resolveShot(shot.direction, shot.power));

    // ---- THE SAME TURN, AFTER RESOLUTION ----
    //
    // Once the shot resolves the sequence has moved, so a shot
    // composed against the OLD sequence is refused even though its
    // id is new and its player may still be on turn.
    const stale = match.validateShot(
        match.currentUserId,
        SHOT({ clientShotSequence: 0 }));

    check("C4 a new id asserting the CONSUMED turn is refused",
        stale.accepted === false &&
        stale.reason === SHOT_REJECT.STALE_TURN,
        stale.reason);

    match.simulation.dispose();
}

// ============================================================
section("D. stale turn");
// ============================================================
{
    const match = await makeMatch("cp216-d");

    await playShot(match);
    await playShot(match);

    placeIfBallInHand(match);

    const current = match.shotSequence;

    const seqBefore = match.shotSequence;
    const turnBefore = match.currentUserId;
    const boardBefore = JSON.stringify(match.simulation.snapshot());

    const stale = match.validateShot(
        match.currentUserId,
        SHOT({ clientShotSequence: current - 1 }));

    check("D1 a shot aimed at the previous sequence is STALE_TURN",
        stale.accepted === false &&
        stale.reason === SHOT_REJECT.STALE_TURN,
        stale.reason);

    check("D2 nothing was simulated",
        JSON.stringify(match.simulation.snapshot()) === boardBefore);

    check("D3 the sequence did not move",
        match.shotSequence === seqBefore);

    check("D4 the current turn did not move",
        match.currentUserId === turnBefore);

    check("D5 a FUTURE sequence is refused too",
        match.validateShot(match.currentUserId,
            SHOT({ clientShotSequence: current + 5 })).reason
        === SHOT_REJECT.STALE_TURN,
        "a client cannot skip ahead either");

    check("D6 a non-integer assertion is refused",
        [1.5, "2", true, {}, []].every((v) =>
            match.validateShot(match.currentUserId,
                SHOT({ clientShotSequence: v })).reason
            === SHOT_REJECT.STALE_TURN));

    // ---- CONTROL ----
    check("D-CONTROL asserting the CURRENT sequence is accepted",
        match.validateShot(match.currentUserId,
            SHOT({ clientShotSequence: current })).accepted === true,
        "STALE_TURN refuses stale shots, not all shots");

    check("D7 OMITTING the assertion is still accepted",
        match.validateShot(match.currentUserId, SHOT())
            .accepted === true,
        "optional - an older client is not locked out");

    check("D8 an explicit null asserts nothing",
        match.validateShot(match.currentUserId,
            SHOT({ clientShotSequence: null })).accepted === true);

    match.simulation.dispose();
}

// ============================================================
section("E. the assertion is never authority");
// ============================================================
{
    const match = await makeMatch("cp216-e");

    const off = match.currentUserId === A ? B : A;

    check("E1 a matching assertion does NOT buy a turn",
        match.validateShot(off, SHOT({
            clientShotSequence: match.shotSequence || 0
        })).reason === SHOT_REJECT.NOT_YOUR_TURN,
        "the wrong player is still the wrong player");

    const shot = SHOT();
    match.validateShot(match.currentUserId, shot);
    match.beginShot(shot);

    check("E2 nor does it bypass the in-flight lock",
        match.validateShot(match.currentUserId, SHOT({
            clientShotSequence: match.shotSequence
        })).reason === SHOT_REJECT.SHOT_IN_PROGRESS);

    await hush(() => match.resolveShot(shot.direction, shot.power));

    check("E3 nor does it revive a consumed id",
        match.validateShot(match.currentUserId, SHOT({
            clientShotId: shot.clientShotId,
            clientShotSequence: match.shotSequence
        })).reason === SHOT_REJECT.DUPLICATE_SHOT);

    check("E4 nor does it excuse a bad power",
        match.validateShot(match.currentUserId, SHOT({
            power: 99,
            clientShotSequence: match.shotSequence
        })).reason === SHOT_REJECT.INVALID_POWER);

    match.simulation.dispose();
}

// ============================================================
section("F. cross-player");
// ============================================================
{
    const match = await makeMatch("cp216-f");

    const onTurn = match.currentUserId;
    const off = onTurn === A ? B : A;

    const seqBefore = match.shotSequence || 0;

    const attack = match.validateShot(off, SHOT());

    check("F1 the player NOT on turn is refused",
        attack.accepted === false &&
        attack.reason === SHOT_REJECT.NOT_YOUR_TURN);

    check("F2 no sequence was spent",
        (match.shotSequence || 0) === seqBefore);

    check("F3 no id was recorded",
        match.shotLedger.size === 0);

    check("F4 a stranger is refused as NOT_A_PLAYER",
        match.validateShot("cp216-outsider", SHOT()).reason
        === SHOT_REJECT.NOT_A_PLAYER);

    // ---- IDENTITY COMES FROM THE CALLER, NOT THE PAYLOAD ----
    //
    // validateShot takes the user id as its FIRST ARGUMENT and the
    // shot as its second. A payload claiming to be someone else
    // cannot reach the check, because the check never reads the
    // payload for identity.
    check("F5 a userId INSIDE the payload changes nothing",
        match.validateShot(off, SHOT({
            userId: onTurn,
            playerId: onTurn,
            currentPlayerId: onTurn
        })).reason === SHOT_REJECT.NOT_YOUR_TURN,
        "the payload is not asked who is shooting");

    // ---- CONTROL ----
    check("F-CONTROL the player ON turn is accepted",
        match.validateShot(onTurn, SHOT()).accepted === true);

    match.simulation.dispose();
}

// ============================================================
section("G. cross-match isolation");
// ============================================================
{
    const one = await makeMatch("cp216-g1");
    const two = await makeMatch("cp216-g2");

    const shared = "shared-across-matches";

    const shooterOne = one.currentUserId;
    const shot = SHOT({ clientShotId: shared });

    one.validateShot(shooterOne, shot);
    one.beginShot(shot);
    const resultOne = await hush(() =>
        one.resolveShot(shot.direction, shot.power));

    check("G1 match one consumed the id",
        one.shotLedger.has(shared));

    check("G2 match two has never seen it",
        two.shotLedger.has(shared) === false &&
        two.shotLedger.size === 0);

    const seqOneBefore = one.shotSequence;
    const boardOneBefore = JSON.stringify(one.simulation.snapshot());

    check("G3 so it is a VALID new shot in match two",
        two.validateShot(two.currentUserId,
            SHOT({ clientShotId: shared })).accepted === true,
        "identity is per match, as the ledger is");

    check("G4 match one was not mutated by match two",
        one.shotSequence === seqOneBefore &&
        JSON.stringify(one.simulation.snapshot())
            === boardOneBefore);

    check("G5 match two inherits NO result from match one",
        two.replayResultFor(shared) === null &&
        two.lastResult === null,
        "a result belongs to the match that produced it");

    check("G6 while match one still holds its own",
        one.replayResultFor(shared) === resultOne);

    one.simulation.dispose();
    two.simulation.dispose();
}

// ============================================================
section("H. reconnect retransmit");
// ============================================================
{
    const match = await makeMatch("cp216-h");

    const played = await playShot(match);

    const seqAfter = match.shotSequence;
    const turnAfter = match.currentUserId;
    const board = JSON.stringify(match.simulation.snapshot());

    // The ledger lives on PoolMatchState, which lives in the
    // server's poolGames map and is NOT rebuilt on a socket drop.
    // Simulating the drop by touching `disconnected` the way the
    // server does proves the ledger is on the surviving object.
    match.disconnected.add(played.shooter);
    match.disconnected.delete(played.shooter);

    const retransmit = match.validateShot(
        match.currentUserId,
        SHOT({ clientShotId: played.shot.clientShotId }));

    check("H1 the retransmitted shot is still a duplicate",
        retransmit.reason === SHOT_REJECT.DUPLICATE_SHOT,
        "the ledger survived the disconnect");

    check("H2 no second simulation",
        JSON.stringify(match.simulation.snapshot()) === board &&
        match.shotSequence === seqAfter &&
        match.currentUserId === turnAfter);

    check("H3 and the client can be told what actually happened",
        match.replayResultFor(played.shot.clientShotId)
            === played.result,
        "answered, not merely refused");

    check("H4 the snapshot carries the sequence to resync from",
        match.toSyncState().shotSequence === seqAfter,
        "so a reconnecting client stops asserting a stale one");

    match.simulation.dispose();
}

// ============================================================
section("I. concurrency - two identical frames at once");
// ============================================================
{
    const match = await makeMatch("cp216-i");

    const shooter = match.currentUserId;
    const shot = SHOT({ clientShotId: "simultaneous" });

    // ---- WHY THIS IS THE REAL TEST ----
    //
    // The invariant is enforced at the validate/begin boundary,
    // and the server's handler runs those two SYNCHRONOUSLY with
    // no await between them. So the dangerous interleaving is not
    // "two handlers racing inside beginShot" - it is a second
    // frame arriving after the first validated but before it
    // began. Both orderings are exercised.
    const firstVerdict = match.validateShot(shooter, shot);
    const secondVerdict = match.validateShot(shooter, shot);

    check("I1 BOTH frames validate before either begins",
        firstVerdict.accepted === true &&
        secondVerdict.accepted === true,
        "this is the window the guard must close");

    match.beginShot(shot);

    // The second frame's handler now reaches beginShot. In
    // production the handler re-enters nothing - but if the
    // ordering did change, the lock and the ledger are both
    // already set.
    const thirdVerdict = match.validateShot(shooter, shot);

    check("I2 once admitted, the same id cannot be admitted again",
        thirdVerdict.accepted === false &&
        (thirdVerdict.reason === SHOT_REJECT.SHOT_IN_PROGRESS ||
         thirdVerdict.reason === SHOT_REJECT.DUPLICATE_SHOT),
        thirdVerdict.reason);

    check("I3 one admission produced one sequence step",
        match.shotSequence === 1,
        `sequence=${match.shotSequence}`);

    check("I4 and one ledger entry, not two",
        match.shotLedger.size === 1);

    await hush(() => match.resolveShot(shot.direction, shot.power));

    check("I5 after resolution the id is still consumed",
        match.validateShot(match.currentUserId,
            SHOT({ clientShotId: "simultaneous" })).reason
        === SHOT_REJECT.DUPLICATE_SHOT);

    // ---- THE HANDLER HAS NO await BETWEEN THE TWO ----
    //
    // Source-read, because the ordering guarantee is a property of
    // the handler and not of this object. Comments and string
    // literals are stripped: this repository has repeatedly caught
    // scanners that matched a term inside a comment.
    const serverSrc = readFileSync(
        new URL("../server.js", import.meta.url), "utf8")
        .replace(/\/\*[\s\S]*?\*\//g, " ")
        .replace(/(^|[^:])\/\/[^\n]*/g, "$1 ")
        .replace(/`(?:\\.|[^`\\])*`/g, '""')
        .replace(/'(?:\\.|[^'\\])*'/g, '""')
        .replace(/"(?:\\.|[^"\\])*"/g, '""');

    const handlerStart = serverSrc.indexOf("socket.on(");
    const window = serverSrc.slice(
        serverSrc.indexOf("game.validateShot("),
        serverSrc.indexOf("game.beginShot("));

    check("I6 CONTROL: the window between them was actually found",
        handlerStart !== -1 &&
        window.length > 0 && window.length < 4000,
        `window=${window.length} chars`);

    check("I7 nothing awaits between validateShot and beginShot",
        !/\bawait\b/.test(window) &&
        !/\.then\s*\(/.test(window),
        "an await here would open the race I1 describes");

    match.simulation.dispose();
}

// ============================================================
section("J. the ledger is bounded");
// ============================================================
{
    const match = await makeMatch("cp216-j");

    // Driven through the private recorder rather than 300 real
    // shots: this section is about the ceiling, and simulating a
    // full match to prove an eviction policy would take minutes
    // and test the physics instead.
    for (let i = 1; i <= 400; i += 1) {
        match._recordShotId(`bulk-${i}`, i, i);
    }

    check("J1 the ledger stops growing at its bound",
        match.shotLedger.size === 256,
        `size=${match.shotLedger.size}`);

    check("J2 the OLDEST entries were evicted, not the newest",
        match.shotLedger.has("bulk-400") &&
        match.shotLedger.has("bulk-145") &&
        !match.shotLedger.has("bulk-144") &&
        !match.shotLedger.has("bulk-1"),
        "a recent replay is the one worth refusing");

    check("J3 the retained entries keep their turn binding",
        match.shotLedger.get("bulk-400").turnSequence === 400);

    check("J4 the read-only view agrees with the ledger",
        match.seenShotIds.size === match.shotLedger.size &&
        match.seenShotIds.has("bulk-400"));

    // ---- THE VIEW REFUSES TO BE WRITTEN TO ----
    //
    // A write to a throwaway Set would VANISH, and replay
    // protection would look maintained while being gone. It
    // throws instead.
    const mutators = ["add", "delete", "clear"];

    check("J5 writing through the view throws rather than vanishing",
        mutators.every((m) => {
            try {
                match.seenShotIds[m]("x");
                return false;
            } catch {
                return true;
            }
        }),
        "a silent no-op here would be invisible in review");

    check("J6 and the ledger was not changed by trying",
        match.shotLedger.size === 256 &&
        !match.shotLedger.has("x"));

    match.simulation.dispose();
}

// ============================================================
section("K. safe error payloads");
// ============================================================
{
    const match = await makeMatch("cp216-k");

    const off = match.currentUserId === A ? B : A;

    const verdicts = [
        match.validateShot(off, SHOT()),
        match.validateShot("nobody", SHOT()),
        match.validateShot(match.currentUserId,
            SHOT({ clientShotId: null })),
        match.validateShot(match.currentUserId,
            SHOT({ clientShotSequence: 77 })),
        match.validateShot(match.currentUserId, SHOT({ power: 99 }))
    ];

    const REASONS = new Set(Object.values(SHOT_REJECT));

    check("K1 every refusal uses the existing vocabulary",
        verdicts.every((v) => REASONS.has(v.reason)),
        verdicts.map((v) => v.reason).join(","));

    check("K2 STALE_TURN is part of that vocabulary",
        REASONS.has("STALE_TURN") &&
        SHOT_REJECT.STALE_TURN === "STALE_TURN");

    check("K3 no reason leaks a path, a stack or a query",
        verdicts.every((v) =>
            typeof v.reason === "string" &&
            v.reason.length < 40 &&
            !/[/\\]|Error|at |SELECT|INSERT|undefined/i
                .test(v.reason)));

    check("K4 a refusal carries no board, no user and no internals",
        verdicts.every((v) => {
            const keys = Object.keys(v).sort().join(",");
            return keys === "accepted,reason" ||
                keys === "accepted,duplicateOf,reason";
        }),
        verdicts.map((v) => Object.keys(v).join("+")).join(" | "));

    check("K5 SHOT_IN_PROGRESS still outranks the duplicate check",
        (() => {
            const shot = SHOT();
            match.validateShot(match.currentUserId, shot);
            match.beginShot(shot);

            const dup = match.validateShot(
                match.currentUserId,
                SHOT({ clientShotId: shot.clientShotId }));

            return dup.reason === SHOT_REJECT.SHOT_IN_PROGRESS;
        })(),
        "CP216 changed what is refused, not the order");

    check("K5b duplicateOf carries two numbers and nothing else",
        (() => {
            const shot = SHOT();
            match.validateShot(match.currentUserId, shot);
            match.beginShot(shot);
            match.resolveShot; // not called - the lock is released
            match.shotInProgress = false;

            const dup = match.validateShot(
                match.currentUserId,
                SHOT({ clientShotId: shot.clientShotId }));

            if (dup.reason !== SHOT_REJECT.DUPLICATE_SHOT) {
                return false;
            }

            const keys = Object.keys(dup.duplicateOf).sort();

            return keys.join(",") === "serverShotId,turnSequence" &&
                typeof dup.duplicateOf.serverShotId === "number" &&
                typeof dup.duplicateOf.turnSequence === "number";
        })(),
        "no user id, no board, no internals");

    check("K6 no new reason collides with an existing one",
        new Set(Object.values(SHOT_REJECT)).size
        === Object.values(SHOT_REJECT).length);

    match.simulation.dispose();
}

// ============================================================
section("L. no money, no physics");
// ============================================================
{
    const src = readFileSync(
        new URL("../game/PoolMatchState.js", import.meta.url),
        "utf8");

    const exec = src
        .replace(/\/\*[\s\S]*?\*\//g, " ")
        .replace(/(^|[^:])\/\/[^\n]*/g, "$1 ")
        .replace(/`(?:\\.|[^`\\])*`/g, '""')
        .replace(/'(?:\\.|[^'\\])*'/g, '""')
        .replace(/"(?:\\.|[^"\\])*"/g, '""');

    check("L0 CONTROL: the stripper removes comments",
        !exec.includes("THE SHOT LEDGER BOUND") &&
        src.includes("THE SHOT LEDGER BOUND"),
        "every check below depends on this");

    check("L1 the authoritative shot path touches no wallet",
        !/wallet|ledgerHead|settle|escrow|payout|balance/i
            .test(exec),
        "money lives in MatchSettlementService, not here");

    check("L2 no physics constant is declared in this file",
        !/FIXED_TIMESTEP|REST_SPEED|RESTITUTION|FRICTION|MAX_STEPS/
            .test(exec),
        "CP216 changed admission, not simulation");

    // The locked values, read from the two files that declare
    // them. REST_STABLE_TIME lives in TurnController3D, not in
    // PhysicsConstants - looking for it in the wrong file would
    // make this assertion fail for a reason that is not a physics
    // change, which is how a guard gets weakened to make it pass.
    const LOCKED = [
        ["PhysicsConstants", "FIXED_TIMESTEP", /=\s*1\s*\/\s*480\b/],
        // Re-baselined 2026-12-14: cap 16 -> 32 (real-time to
        // ~15fps); per-step physics unchanged.
        ["PhysicsConstants", "MAX_STEPS_PER_FRAME", /=\s*32\b/],
        ["PhysicsConstants", "REST_SPEED", /=\s*0\.02\b/],
        // Re-baselined 2026-12-15: 0.18 -> 0.06 (Wave 4 measured
        // pass; published ball-ball mu ~0.05-0.06, throw re-fit).
        ["PhysicsConstants", "BALL_FRICTION", /=\s*0\.06\b/],
        ["PhysicsConstants", "BALL_RESTITUTION", /=\s*0\.94\b/],
        ["PhysicsConstants", "BALL_LINEAR_DAMPING", /=\s*0\b/],
        ["PhysicsConstants", "BALL_ANGULAR_DAMPING", /=\s*0\b/],
        ["PhysicsConstants", "BALL_CCD", /=\s*true\b/],
        ["TurnController3D", "REST_STABLE_TIME", /=\s*0\.28\b/]
    ];

    const PHYS_SRC = {
        PhysicsConstants: readFileSync(new URL(
            "../../src/game3d/physics/PhysicsConstants.js",
            import.meta.url), "utf8"),
        TurnController3D: readFileSync(new URL(
            "../../src/game3d/gameplay/TurnController3D.js",
            import.meta.url), "utf8")
    };

    const wrong = LOCKED.filter(([file, name, value]) => {
        const line = PHYS_SRC[file]
            .split("\n")
            .find((l) => new RegExp(
                `^export const ${name}\\s*=`).test(l.trim()));

        return !line || !value.test(line);
    });

    check("L3 every locked physics constant still holds its value",
        wrong.length === 0,
        wrong.map(([f, n]) => `${f}.${n}`).join(", "));

    check("L3-CONTROL the reader really finds those declarations",
        LOCKED.every(([file, name]) =>
            PHYS_SRC[file].includes(`export const ${name}`)),
        "a typo'd name would make L3 pass vacuously");

    check("L4 this module imports nothing money-related",
        (() => {
            const imports = [...exec.matchAll(
                /import[\s\S]{0,200}?from\s*""/g)].length;

            // Strings were blanked above, so the specifier is
            // gone - read the RAW source for the specifiers and
            // the stripped source for the count, so a commented
            // -out import cannot be counted either way.
            const specifiers = [...src.matchAll(
                /^\s*import[\s\S]*?from\s*["']([^"']+)["']/gm)]
                .map((m) => m[1]);

            return imports > 0 &&
                specifiers.length > 0 &&
                !specifiers.some((s) =>
                    /wallet|settle|escrow|payout|Transaction/i
                        .test(s));
        })(),
        "the authoritative shot boundary cannot reach money");

    check("L5 STALE_TURN cannot reach beginShot",
        (() => {
            // The only caller of beginShot in the handler is
            // gated on check.accepted, and a STALE_TURN verdict
            // has accepted: false.
            const handler = readFileSync(
                new URL("../server.js", import.meta.url), "utf8")
                .replace(/\/\*[\s\S]*?\*\//g, " ")
                .replace(/(^|[^:])\/\/[^\n]*/g, "$1 ");

            const i = handler.indexOf("game.beginShot(");
            const before = handler.slice(Math.max(0, i - 1200), i);

            return /if\s*\(\s*!check\.accepted\s*\)/.test(before);
        })(),
        "acceptance gates admission");
}

// ============================================================
section("M. the socket handler honours the contract");
// ============================================================
//
// server.js builds an HTTP server and a Socket.IO instance on
// import, so the handler is read as text. Comments and string
// literals are stripped first - this repository has caught the
// same scanner mistake more than a dozen times, where a term
// inside a comment was read as executable wiring.
{
    const raw = readFileSync(
        new URL("../server.js", import.meta.url), "utf8");

    const exec = raw
        .replace(/\/\*[\s\S]*?\*\//g, " ")
        .replace(/(^|[^:])\/\/[^\n]*/g, "$1 ")
        .replace(/`(?:\\.|[^`\\])*`/g, "STR")
        .replace(/'(?:\\.|[^'\\])*'/g, "STR")
        .replace(/"(?:\\.|[^"\\])*"/g, "STR");

    check("M0 CONTROL: the stripper removed comments",
        raw.includes("THE CLIENT'S OWN ASSUMPTION") &&
        !exec.includes("THE CLIENT'S OWN ASSUMPTION"),
        "every check below depends on this");

    // The handler body, delimited by balanced braces rather than a
    // character budget. A budget goes stale the moment the handler
    // grows, and this repository has been bitten by that four
    // times.
    const start = exec.indexOf("socket.on(STR, (data) => {");
    const open = exec.indexOf("{", exec.indexOf("=>", start));

    let depth = 0;
    let end = open;

    for (let i = open; i < exec.length; i += 1) {
        if (exec[i] === "{") depth += 1;
        if (exec[i] === "}") depth -= 1;
        if (depth === 0) { end = i; break; }
    }

    const handler = exec.slice(open, end + 1);

    check("M0b CONTROL: a real handler body was extracted",
        start !== -1 && handler.length > 1500 &&
        handler.includes("validateShot") &&
        handler.includes("beginShot"),
        `body=${handler.length} chars`);

    // `data.userId` is a SUBSTRING of `socket.data.userId`, so a
    // naive scan flags the correct code as the violation it is
    // looking for. The lookbehind is the whole assertion.
    const payloadIdentity =
        /(?<!socket\.)\bdata\.(userId|playerId|currentPlayerId)\b/;

    check("M1 identity comes from the socket, never the payload",
        /socket\.data\.userId/.test(handler) &&
        !payloadIdentity.test(handler),
        "the handshake decides who is shooting");

    check("M1-CONTROL the scanner would catch a payload read",
        payloadIdentity.test("const u = data.userId;") &&
        !payloadIdentity.test("const u = socket.data.userId;"),
        "otherwise M1 passes by being blind");

    // ---- M2 READS THE CALL, NOT THE FILE ----
    //
    // A scan for the bare identifier passes on the destructuring
    // line alone - the mutant that stopped PASSING it to
    // validateShot survived exactly that check. What matters is
    // the ARGUMENT, so the call is extracted by balancing
    // parentheses rather than by a character budget.
    const callStart = handler.indexOf("game.validateShot(");
    const argsFrom = handler.indexOf("(", callStart);

    let parens = 0;
    let callEnd = argsFrom;

    for (let i = argsFrom; i < handler.length; i += 1) {
        if (handler[i] === "(") parens += 1;
        if (handler[i] === ")") parens -= 1;
        if (parens === 0) { callEnd = i; break; }
    }

    const validateCall = handler.slice(argsFrom, callEnd + 1);

    check("M2-CONTROL the validateShot call was extracted whole",
        callStart !== -1 &&
        validateCall.length > 60 &&
        validateCall.includes("direction") &&
        validateCall.includes("clientShotId"),
        `call=${validateCall.length} chars`);

    check("M2 the client's sequence assertion is PASSED to the "
        + "validator",
        /\bclientShotSequence\b/.test(validateCall),
        "destructuring it and dropping it protects nothing");

    check("M3 the duplicate branch replays the stored result",
        /check\.reason\s*===\s*SHOT_REJECT\.DUPLICATE_SHOT/
            .test(handler) &&
        /game\.replayResultFor\(\s*clientShotId\s*\)/
            .test(handler));

    check("M4 the replay goes to the ONE socket, not the room",
        (() => {
            const i = handler.indexOf("replayResultFor");
            const branch = handler.slice(i, i + 500);

            return /socket\.emit\(/.test(branch) &&
                !/io\.to\(/.test(branch);
        })(),
        "the opponent must not see one shot resolve twice");

    check("M5 the replay branch simulates nothing",
        (() => {
            const i = handler.indexOf("replayResultFor");
            const branch = handler.slice(i, i + 500);

            return !/resolveShot|beginShot|setImmediate/
                .test(branch);
        })(),
        "a replay is a read of a decision already made");

    check("M6 admission is still gated on acceptance",
        /if\s*\(\s*!check\.accepted\s*\)/.test(handler) &&
        handler.indexOf("!check.accepted") <
            handler.indexOf("game.beginShot("));

    // ---- M7 READS A DIFFERENT STRIPPING ----
    //
    // `exec` blanks string literals, which is right for the checks
    // above and wrong here: the event name "pool:shotRejected" IS a
    // string literal, so searching `exec` for it finds nothing and
    // the assertion would pass over zero matches. Comments are
    // stripped; strings are kept.
    const withStrings = raw
        .replace(/\/\*[\s\S]*?\*\//g, " ")
        .replace(/(^|[^:])\/\/[^\n]*/g, "$1 ");

    const rejects = [...withStrings.matchAll(
        /"pool:shotRejected"[\s\S]{0,300}?\}/g)].map((m) => m[0]);

    check("M7-CONTROL the rejection sites were actually found",
        rejects.length >= 3,
        `found ${rejects.length}`);

    check("M7 no refusal carries an exception or a stack",
        rejects.length >= 3 &&
        rejects.every((r) =>
            !/error\.message|error\.stack|err\.message|\.stack\b/
                .test(r)),
        "SIMULATION_FAILED says the one thing a client can act on");
}

real.log(`\n  ${passed} passed, ${failed} failed\n`);

process.exit(failed === 0 ? 0 : 1);

}

run();
