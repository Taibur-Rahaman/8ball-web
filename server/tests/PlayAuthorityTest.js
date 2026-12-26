// ============================================================
// PLAY AUTHORITY
// ============================================================
//
// The consolidated pre-activation gate: can a malicious client
// influence the outcome of a paid 8-ball match?
//
// ---- WHAT MAKES THIS DIFFERENT FROM MOCK TESTING ----
// Sections B-H and K-L drive a REAL PoolMatchState containing a
// REAL Rapier simulation - the same object server.js holds in
// poolGames. Shots are really simulated. Nothing here stubs the
// authority it is testing, so a "pass" means the production
// object refused, not that a fake refused.
//
// Sections I and J need PostgreSQL and real sockets and gate
// themselves. They are reported as SKIPPED, never as passed,
// when the database is unreachable.
//
// ---- THE AUTHORITY MODEL BEING ASSERTED ----
//   identity   comes from socket.data.userId (JWT handshake)
//   turn       comes from GameRules.currentPlayerId
//   outcome    comes from the server's own Rapier simulation
//   winner     comes from GameRules, mapped through seats
//   money      comes from MatchSettlementService, which
//              re-checks participation and PLAYING status
//
// The client supplies exactly six things - matchId, direction,
// power, englishX, englishY, clientShotId - plus x/z for a
// ball-in-hand placement. Every one is validated before it can
// affect anything, and none of them can name a user, a winner, a
// pot or a turn.
//
// englishX/englishY are a normalised CUE-TIP OFFSET, not an
// angular velocity: the client says where the tip lands, and the
// server's own strike model decides what spin that produces. D19
// onward hold that line, and D41 asserts the raw-omega field the
// protocol must never grow.
//
// ---- WHAT THIS FILE DELIBERATELY DOES NOT DO ----
// It does not enable Play, and section A asserts that it stayed
// disabled.
//
// Run: node server/tests/PlayAuthorityTest.js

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
let unverified = 0;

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

function skip(name, reason) {
    skipped += 1;
    real.log(`  SKIP  ${name}  ${reason}`);
}

/**
 * Explicitly NOT verified, as opposed to skipped.
 *
 * Required by the phase brief: anything needing a browser or a
 * rendering environment must say so out loud rather than quietly
 * not appearing in the output.
 */
function unverifiable(name, why) {
    unverified += 1;
    real.log(`  UNVERIFIED  ${name}  ${why}`);
}

function section(t) {
    real.log(`\n  -- ${t} --`);
}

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
const SERVER_DIR = path.resolve(HERE, "..");
const REPO_ROOT = path.resolve(SERVER_DIR, "..");

const SERVER_JS = path.join(SERVER_DIR, "server.js");
const MAIN3D = path.join(
    REPO_ROOT, "src", "game3d", "main3d.js");
const ADAPTER = path.join(
    REPO_ROOT, "src", "game3d", "network",
    "PoolNetworkAdapter.js");

const A = "auth-user-a";
const B = "auth-user-b";
const STRANGER = "auth-user-x";

/** Strips comments so documentation cannot satisfy a check. */
function executable(src) {
    return src
        .split("\n")
        .filter((l) => {
            const t = l.trim();
            return !(t.startsWith("//") || t.startsWith("*") ||
                t.startsWith("/*"));
        })
        .join("\n");
}

/**
 * The balanced `{ ... }` block beginning at the first brace at or
 * after `from`, or "" if there is none.
 *
 * ---- WHY THIS EXISTS (CP42) ----
 *
 * The assertions below used to scope themselves with a fixed
 * character window - `[\s\S]{0,400}` and the like. That couples a
 * security assertion to the LENGTH of the code it guards: H7 had
 * three characters of slack, so adding a word to a log line would
 * have failed the build while the invariant held perfectly. The
 * recorded history of widening those windows (see the 400 -> 2000
 * note in section H, and the 900 -> 1400 note in section F) is the
 * failure mode - each widening quietly weakens the assertion while
 * still looking like coverage.
 *
 * A brace-balanced scope has no such dial. It grows with the code
 * it describes and stays exactly as tight.
 *
 * Returns "" for a negative `from` ON PURPOSE. Callers pass an
 * indexOf() result straight in, and -1 means "the thing I am
 * scoping to is not there" - which must collapse the scope to
 * nothing rather than silently widen it to the whole file. That
 * distinction is the entire point of CP42: an assertion whose
 * anchor has been deleted must FAIL, not pass on a wider scope.
 *
 * String-aware, so a brace inside a literal cannot unbalance the
 * count. Comments are assumed already removed by executable().
 */
function blockAt(src, from) {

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

}

const serverSource = await readFile(SERVER_JS, "utf8");
const serverCode = executable(serverSource);

real.log("\nPLAY AUTHORITY\n");

/** A real match with a real Rapier simulation, seats [A, B]. */
async function makeMatch(id = "auth-match") {
    return hush(() => PoolMatchState.create(id, [A, B]));
}

/** Everything a malicious request might try to change. */
function fingerprint(match) {
    const snap = match.simulation.snapshot();
    return JSON.stringify({
        over: match.rules.gameOver,
        winner: match.rules.winner,
        seat: match.rules.currentPlayerId,
        open: match.rules.openTable,
        potted: [...match.rules.pottedBalls].sort(),
        inHand: match.rules.ballInHand,
        lock: match.shotInProgress,
        shots: [...match.seenShotIds].sort(),
        cue: snap.cueBall
            ? [+snap.cueBall.x.toFixed(6), +snap.cueBall.z.toFixed(6)]
            : null,
        balls: snap.balls.map(
            (b) => [b.id, +b.x.toFixed(6), +b.z.toFixed(6)])
    });
}

const GOOD_SHOT = () => ({
    direction: { x: 0, z: -1 }, power: 0.8,
    clientShotId: `s-${Math.random().toString(36).slice(2)}`
});

// ============================================================
section("A. Play is still disabled");
// ============================================================

{
    const main3d = await readFile(MAIN3D, "utf8");
    const main3dCode = executable(main3d);

    // ---- INVERTED IN THE ACTIVATION COMMIT ----
    //
    // This asserted that Play was still switched OFF. That was a
    // product state, not a safety property, and it has
    // deliberately changed: main3d.js now calls
    // setPlayEnabled(true).
    //
    // The property worth keeping is the one that was always the
    // point - Play can be switched on from EXACTLY ONE place, the
    // entry point, and nothing else may do it. That is what is
    // asserted now, so the test still fails if activation leaks
    // into a service, a view or a test.
    check("A1 Play is enabled from main3d.js, exactly once",
        main3d.length > 0 &&
        (main3dCode.match(/setPlayEnabled\(\s*true\s*\)/g) || [])
            .length === 1,
        "one switch, in the entry point");

    check("A2 the server never enables Play",
        !/setPlayEnabled/.test(serverCode));

    check("A3 this test file never enables Play",
        !/setPlayEnabled\(\s*true\s*\)/.test(
            await readFile(fileURLToPath(import.meta.url), "utf8")
                .then(executable)));

    check("A4 LobbyView still defaults playEnabled to false",
        /this\.playEnabled\s*=\s*false/.test(
            await readFile(path.join(REPO_ROOT, "src", "game3d",
                "ui", "LobbyView.js"), "utf8")));

    // The only route from a click to a join is the handler that
    // setPlayEnabled(true) attaches. With Play off, no listener
    // is bound at all - so there is no accidental path.
    const lobby = await readFile(path.join(REPO_ROOT, "src",
        "game3d", "ui", "LobbyView.js"), "utf8");

    // Measured, not guessed: the enable branch to the
    // addEventListener call is 790 characters once comments are
    // stripped. A 700-char window failed on the length of the
    // debounce comment, not on the property being absent.
    const lobbyCode = executable(lobby);

    // ---- UPDATED FOR THE MULTI-ROOM LOBBY ----
    //
    // The lobby now offers five stake tiers, so the single
    // _playHandler became one handler per room and the enable
    // branch moved into _applyRoom(). The PROPERTY is unchanged
    // and is what is asserted here: a click listener is bound
    // only inside the armed branch, and disarming drops it.
    //
    // Strengthened rather than relaxed - A5b below pins the total
    // number of click bindings in the file, so a new unguarded
    // listener anywhere in the lobby fails even if it never
    // touches a room button.
    check("A5 the click handler is only attached when ENABLED",
        /if \(armed\)[\s\S]{0,900}addEventListener\(\s*\n?\s*"click"/
            .test(lobbyCode),
        "a disabled Play button must carry no listener");

    // ---- UPDATED WHEN SIDEBAR NAVIGATION LANDED ----
    //
    // This counted click bindings, which broke the moment the
    // lobby gained PROFILE and LEADERBOARD links. A count was
    // always a proxy; the property it stood for is that only ONE
    // path can start a paid match. That is now asserted directly,
    // which is both stronger and stable against further UI.
    // ---- RE-BASELINED 2026-12-13 (bot matchmaking, 12:35 push) ----
    //
    // A second onPlay call site landed with the free practice
    // queue: _onPracticeQueueClicked() hands PRACTICE_TIER
    // (entryFeeUnits 0) to onPlay, which the server routes to
    // the bot-filled practice queue - no wallet lock, no escrow.
    // The count is now TWO, and both sites are guarded:
    // _onRoomClicked refuses a disabled button, checks the
    // balance and disables every Play surface before onPlay,
    // and _onPracticeQueueClicked refuses a disabled button
    // and disables every room and itself in the same tick
    // before onPlay. A third call site anywhere in the lobby
    // still fails A5b, and an onPlay that is not inside one of
    // these two guarded handlers still fails A5c.
    check("A5b onPlay is invoked from exactly two places",
        (lobbyCode.match(/this\.onPlay\(/g) || []).length === 2,
        String((lobbyCode.match(/this\.onPlay\(/g) || []).length));

    check("A5c and both places are the guarded handlers",
        /_onRoomClicked\(room\)\s*\{[\s\S]{0,1400}this\.onPlay\(/
            .test(lobbyCode) &&
        /_onPracticeQueueClicked\(\)\s*\{[\s\S]{0,1400}this\.onPlay\(/
            .test(lobbyCode));

    // 2026-12-17 run43 re-baseline: Wave24-B home surfaces go
    // through _goHome(id) (icons/drawer/HUD), which forwards
    // the bare id to onNavigate; play/special stay on this
    // screen. Navigation still carries no stake and cannot
    // reach onPlay - pinned on _goHome itself.
    check("A5d navigation cannot start a match",
        /_goHome\(item\.id\)/.test(lobbyCode) &&
        /this\.onNavigate\(id, payload\);/.test(lobbyCode) &&
        !/_goHome\(id\) \{[\s\S]{0,600}?onPlay\(/.test(lobbyCode) &&
        !/onNavigate[\s\S]{0,200}onPlay\(/.test(lobbyCode));

    check("A6 disabling removes the handler again",
        /room\.handler\s*=\s*null/.test(lobbyCode));

    // ---- UPDATED WHEN VENUE LOCKS WERE REMOVED (2026-12) ----
    //
    // No venue is locked any more: every room can be pressed, and
    // a press the known balance cannot cover opens Deposit instead
    // of starting a search. So affordability moved from ARMING to
    // the CLICK - the guarded handler checks it before onPlay and
    // returns. The server stays the authority either way: escrow
    // refuses an entry the wallet cannot cover.
    check("A6b an unaffordable press goes to Deposit, never to onPlay",
        /const armed = this\.playEnabled;/.test(lobbyCode) &&
        /_onRoomClicked\(room\)\s*\{[\s\S]{0,300}this\._affordable\(room\.tier\) === false\)\s*\{[\s\S]{0,250}"INSUFFICIENT_BALANCE"[\s\S]{0,200}?return;\s*\}[\s\S]{0,1100}this\.onPlay\(/
            .test(lobbyCode));
}

// ============================================================
section("B. participant authorization");
// ============================================================

{
    const match = await makeMatch();

    check("B1 both seated users are recognised participants",
        match.isPlayer(A) === true && match.isPlayer(B) === true);

    check("B2 a stranger is not",
        match.isPlayer(STRANGER) === false);

    check("B3 seats are stable and distinct",
        match.seatOf(A) === 1 && match.seatOf(B) === 2);

    check("B4 an unknown user has no seat",
        match.seatOf(STRANGER) === null);

    check("B5 undefined / null / empty identities have no seat",
        match.seatOf(undefined) === null &&
        match.seatOf(null) === null &&
        match.seatOf("") === null);

    check("B6 a stranger's shot is refused as NOT_A_PLAYER",
        match.validateShot(STRANGER, GOOD_SHOT()).reason ===
            SHOT_REJECT.NOT_A_PLAYER);

    check("B7 a stranger's placement is refused too",
        match.validatePlacement(STRANGER, { x: 0, z: 0 })
            .reason === SHOT_REJECT.NOT_A_PLAYER);

    match.simulation.dispose();
}

// ============================================================
section("C. turn authorization");
// ============================================================

{
    const match = await makeMatch();

    check("C1 seat 1 opens - the server chose, not a client",
        match.rules.currentPlayerId === 1 &&
        match.currentUserId === A);

    check("C2 the correct player may shoot",
        match.validateShot(A, GOOD_SHOT()).accepted === true);

    check("C3 the WRONG player may not",
        match.validateShot(B, GOOD_SHOT()).reason ===
            SHOT_REJECT.NOT_YOUR_TURN);

    // There is no protocol field through which a turn could be
    // named, which is stronger than validating one.
    check("C4 no gameplay handler reads a turn from a payload",
        !/(?<!socket\.)data\.(currentPlayerId|currentTurn|turn|seat)/
            .test(serverCode),
        "the client must have no way to name whose turn it is");

    check("C5 the turn is read from GameRules, not the request",
        /currentUserId\(\)?\s*\{[\s\S]{0,160}rules\.currentPlayerId/
            .test(await readFile(
                path.join(SERVER_DIR, "game", "PoolMatchState.js"),
                "utf8")));

    const before = fingerprint(match);

    match.validateShot(B, GOOD_SHOT());

    check("C6 a refused out-of-turn shot changed nothing",
        fingerprint(match) === before);

    match.simulation.dispose();
}

// ============================================================
section("D. shot authorization");
// ============================================================

{
    const match = await makeMatch();

    check("D1 a well-formed shot is accepted",
        match.validateShot(A, GOOD_SHOT()).accepted === true);

    const bad = [
        ["D2 power above 1", { power: 1.5 },
            SHOT_REJECT.INVALID_POWER],
        ["D3 negative power", { power: -5 },
            SHOT_REJECT.INVALID_POWER],
        ["D4 zero power", { power: 0 },
            SHOT_REJECT.INVALID_POWER],
        ["D5 power NaN", { power: NaN },
            SHOT_REJECT.INVALID_POWER],
        ["D6 power Infinity", { power: Infinity },
            SHOT_REJECT.INVALID_POWER],
        ["D7 power as a string", { power: "1" },
            SHOT_REJECT.INVALID_POWER],
        ["D8 power enormous", { power: 1e308 },
            SHOT_REJECT.INVALID_POWER],
        ["D9 missing direction", { direction: null },
            SHOT_REJECT.INVALID_DIRECTION],
        ["D10 direction NaN", { direction: { x: NaN, z: 1 } },
            SHOT_REJECT.INVALID_DIRECTION],
        ["D11 direction Infinity",
            { direction: { x: Infinity, z: 0 } },
            SHOT_REJECT.INVALID_DIRECTION],
        ["D12 zero-length direction",
            { direction: { x: 0, z: 0 } },
            SHOT_REJECT.INVALID_DIRECTION],
        ["D13 OVERLONG direction - smuggled speed",
            { direction: { x: 0, z: -1000 } },
            SHOT_REJECT.INVALID_DIRECTION],
        ["D14 subtly overlong direction (1.05)",
            { direction: { x: 0, z: -1.05 } },
            SHOT_REJECT.INVALID_DIRECTION],
        ["D15 direction as strings",
            { direction: { x: "0", z: "-1" } },
            SHOT_REJECT.INVALID_DIRECTION]
    ];

    const before = fingerprint(match);

    for (const [label, override, expected] of bad) {

        const verdict = match.validateShot(A, {
            ...GOOD_SHOT(), ...override
        });

        check(`${label} -> ${expected}`,
            verdict.accepted === false &&
            verdict.reason === expected,
            JSON.stringify(verdict));

    }

    // ---- CUE-TIP OFFSET ----
    //
    // english is a NORMALISED tip offset - a point in the unit
    // disc - not an angular velocity. The disc bound is what stops
    // a client asking for more spin than a cue can deliver, and it
    // is the same class of hole as D13's overlong direction: a
    // number that looks harmless but buys physics the shot has not
    // paid for.
    //
    // Out-of-disc values are REFUSED, not clamped. CueStrike would
    // scale (50, 0) back to the boundary on its own, so this is
    // not the only thing standing between a hostile payload and
    // the simulation - but a silent clamp would accept a cheating
    // client without a trace, which is exactly why an overlong
    // direction is refused rather than normalised.
    const badEnglish = [
        ["D19 englishX NaN", { englishX: NaN }],
        ["D20 englishY NaN", { englishY: NaN }],
        ["D21 englishX Infinity", { englishX: Infinity }],
        ["D22 englishY -Infinity", { englishY: -Infinity }],
        ["D23 englishX as a string", { englishX: "0.5" }],
        ["D24 englishY as a string", { englishY: "0.5" }],
        ["D25 englishX enormous", { englishX: 1e308 }],
        ["D26 englishY enormous negative", { englishY: -1e308 }],
        ["D27 englishX far outside the disc",
            { englishX: 50, englishY: 0 }],

        // 0.8^2 + 0.8^2 = 1.28, |t| = 1.131. Each COMPONENT is
        // legal on its own; only the magnitude betrays it. A
        // per-component check would wave this through.
        ["D28 diagonal outside the disc (0.8, 0.8)",
            { englishX: 0.8, englishY: 0.8 }],

        ["D29 englishX null", { englishX: null }],
        ["D30 english as an object",
            { englishX: { x: 0.5 }, englishY: 0 }],
        ["D31 english as an array", { englishX: [0.5], englishY: 0 }]
    ];

    for (const [label, override] of badEnglish) {

        const verdict = match.validateShot(A, {
            ...GOOD_SHOT(), ...override
        });

        check(`${label} -> INVALID_ENGLISH`,
            verdict.accepted === false &&
            verdict.reason === SHOT_REJECT.INVALID_ENGLISH,
            JSON.stringify(verdict));

    }

    // The boundary itself is legal - it is the miscue limit, the
    // hardest legal draw/follow/side there is, not an error.
    const goodEnglish = [
        ["D32 english (1, 0)", { englishX: 1, englishY: 0 }],
        ["D33 english (0, 1)", { englishX: 0, englishY: 1 }],
        ["D34 english (-1, 0)", { englishX: -1, englishY: 0 }],
        ["D35 english (0, -1)", { englishX: 0, englishY: -1 }],

        // 0.6^2 + 0.8^2 = 1 exactly - on the boundary, diagonally.
        ["D36 english (0.6, 0.8)", { englishX: 0.6, englishY: 0.8 }],

        ["D37 english interior (0.3, -0.4)",
            { englishX: 0.3, englishY: -0.4 }],
        ["D38 english centre (0, 0)",
            { englishX: 0, englishY: 0 }]
    ];

    for (const [label, override] of goodEnglish) {

        const verdict = match.validateShot(A, {
            ...GOOD_SHOT(), ...override
        });

        check(`${label} is accepted`,
            verdict.accepted === true,
            JSON.stringify(verdict));

    }

    // ---- BACKWARDS COMPATIBILITY ----
    //
    // GOOD_SHOT() carries no english at all, and every existing
    // assertion in this file uses it - so absent english must stay
    // legal or the whole suite would be asserting a contract the
    // server had already broken. Stated explicitly rather than
    // left to be inferred from D1.
    check("D39 a shot with NO english fields is still accepted",
        match.validateShot(A, GOOD_SHOT()).accepted === true &&
        GOOD_SHOT().englishX === undefined &&
        GOOD_SHOT().englishY === undefined);

    check("D40 english explicitly undefined is treated as centre",
        match.validateShot(A, {
            ...GOOD_SHOT(),
            englishX: undefined,
            englishY: undefined
        }).accepted === true);

    check("D16 no rejected shot altered the board",
        fingerprint(match) === before);

    check("D17 a shot payload carries NO identity field at all",
        !/(?<!socket\.)data\.(userId|playerId)/.test(serverCode),
        "identity must come only from the handshake");

    check("D18 the shot handler uses socket.data.userId",
        /validateShot\(\s*socket\.data\.userId/.test(serverCode));

    // Source-level, because the hole this closes is a FIELD THAT
    // IS NOT READ. A behavioural test cannot see the difference
    // between "validated and legal" and "never looked at" when the
    // value is legal - which is precisely how english sat on the
    // wire being silently discarded until this phase.
    check("D41 the shot handler reads english from the payload",
        /englishX/.test(serverCode) && /englishY/.test(serverCode),
        "englishX/englishY must be destructured, not dropped");

    check("D42 english is forwarded to validateShot",
        /validateShot\([^)]*englishX[^)]*englishY/s.test(serverCode),
        "validation must see the values the client sent");

    // ---- THE FIELD THAT MUST NEVER EXIST ----
    //
    // A tip offset is bounded by the ball's own geometry; a raw
    // angular velocity is not. If the protocol ever grows an omega
    // field, a client can dial in any spin it likes and the strike
    // model is bypassed entirely. Asserted as an absence so it
    // cannot be added quietly.
    check("D43 the protocol accepts NO raw angular velocity",
        !/\b(omega|angularVelocity|angVel|spinX|spinY|spinZ)\b/i
            .test(serverCode),
        "spin must be derived from the tip offset, never sent");

    // ---- CALLED POCKET (CP31 Phase 3) ----
    //
    // The nomination is an INDEX into the six pockets, never an
    // outcome: the client says which hole it is aiming the 8 at,
    // and the server's own physics decides where the 8 went. The
    // bound is the same class of hole as D13's overlong direction
    // and D27's out-of-disc english - a number that looks
    // harmless but names something the table does not have.
    //
    // Refused, never repaired. A validator that turned 3.5 into 3
    // or "3" into 3 would be decorative, and this decides a game
    // played for money.
    const badCall = [
        ["D44 negative index", -1],
        ["D45 one past the last pocket", 6],
        ["D46 far out of range", 99],
        ["D47 a decimal", 3.5],
        ["D48 NaN", NaN],
        ["D49 Infinity", Infinity],
        ["D50 -Infinity", -Infinity],
        ["D51 a numeric string", "3"],
        ["D52 true", true],
        ["D53 false", false],
        ["D54 an object", { pocket: 3 }],
        ["D55 an array", [3]],
        ["D56 enormous", 1e308]
    ];

    for (const [label, value] of badCall) {

        const verdict = match.validateShot(A, {
            ...GOOD_SHOT(), calledPocket: value
        });

        check(`${label} -> INVALID_CALL`,
            verdict.accepted === false &&
            verdict.reason === SHOT_REJECT.INVALID_CALL,
            JSON.stringify(verdict));

        check(`${label} hands back no usable call`,
            verdict.calledPocket === undefined,
            "a rejected shot must not return a canonical value");

    }

    // All six are legal, and so is naming none.
    for (let p = 0; p <= 5; p += 1) {

        const verdict = match.validateShot(A, {
            ...GOOD_SHOT(), calledPocket: p
        });

        check(`D57 pocket ${p} is accepted`,
            verdict.accepted === true &&
            verdict.calledPocket === p,
            JSON.stringify(verdict));

    }

    // ---- NO CALL IS A REAL ANSWER, NOT A MALFORMED ONE ----
    //
    // Unlike english - where null is refused, because a shot
    // always HAS a tip offset and centre-ball is (0, 0) - a call
    // has a genuine third state: the player named no pocket.
    // GameRules already represents that as null, so null has to
    // survive its own validator or the canonical value could not
    // round-trip.
    check("D58 an omitted call is accepted as no call",
        (() => {
            const v = match.validateShot(A, GOOD_SHOT());
            return v.accepted === true && v.calledPocket === null;
        })());

    check("D59 an explicitly undefined call is accepted as null",
        (() => {
            const v = match.validateShot(A, {
                ...GOOD_SHOT(), calledPocket: undefined
            });
            return v.accepted === true && v.calledPocket === null;
        })());

    check("D60 an explicit null is accepted as no call",
        (() => {
            const v = match.validateShot(A, {
                ...GOOD_SHOT(), calledPocket: null
            });
            return v.accepted === true && v.calledPocket === null;
        })());

    check("D61 nothing is coerced - 0 is a pocket, not falsy-null",
        (() => {
            const v = match.validateShot(A, {
                ...GOOD_SHOT(), calledPocket: 0
            });
            return v.accepted === true &&
                v.calledPocket === 0 &&
                v.calledPocket !== null;
        })(),
        "pocket 0 and 'no call' must stay distinguishable");

    check("D62 no rejected or accepted call altered the board",
        fingerprint(match) === before);

    // ---- SOURCE-LEVEL: READ, VALIDATED, NOT YET FORWARDED ----
    //
    // The same argument as D41/D42: a behavioural test cannot see
    // the difference between "validated" and "never looked at"
    // when the value is legal.
    check("D63 the shot handler reads calledPocket from the " +
        "payload",
        /calledPocket/.test(serverCode),
        "calledPocket must be destructured, not dropped");

    check("D64 calledPocket is forwarded to validateShot",
        /validateShot\([^)]*calledPocket/s.test(serverCode),
        "validation must see the value the client sent");

    // ---- RE-DERIVED FOR CP31 PHASE 4 ----
    //
    // D65/D66 used to assert that calledPocket was NOT forwarded:
    // Phase 3 validated only, and pinning the boundary meant the
    // next phase had to cross it deliberately rather than by
    // accident. Phase 4 crossed it, so those two are obsolete by
    // design rather than broken.
    //
    // What replaces them is the property that outlives the phase
    // and is the whole point of validating: nothing downstream
    // reads the RAW payload again. A behavioural test cannot see
    // the difference when the value happens to be legal, which is
    // why this is asserted at source.
    check("D65 calledPocket IS forwarded to beginShot",
        /beginShot\(\{[^}]*calledPocket/s.test(serverCode),
        "the validated nomination must reach the broadcast");

    check("D66 and to resolveShot",
        /resolveShot\([^)]*calledPocket/s.test(serverCode),
        "the validated nomination must reach the simulation");

    check("D67 downstream reads the VERDICT, never the payload",
        /const\s*\{\s*english\s*,\s*calledPocket\s*\}\s*=\s*check/
            .test(serverCode) &&
        !/data\.calledPocket/.test(serverCode),
        "re-reading data.* would bypass validation");

    match.simulation.dispose();
}

// ============================================================
section("E. duplicate shot protection");
// ============================================================

{
    const match = await makeMatch();

    const shot = {
        direction: { x: 0, z: -1 }, power: 0.9,
        clientShotId: "dup-1"
    };

    check("E1 the first shot is admitted",
        match.validateShot(A, shot).accepted === true);

    match.beginShot(shot);

    await hush(() => match.resolveShot(shot.direction, shot.power));

    const after = fingerprint(match);

    check("E2 the id was remembered",
        match.seenShotIds.has("dup-1"));

    const replay = match.validateShot(match.currentUserId, shot);

    check("E3 a replay of the same shotId is refused",
        replay.accepted === false &&
        replay.reason === SHOT_REJECT.DUPLICATE_SHOT,
        JSON.stringify(replay));

    check("E4 the replay changed no board state",
        fingerprint(match) === after);

    check("E5 replays stay refused however often they are sent",
        [1, 2, 3].every(() =>
            match.validateShot(match.currentUserId, shot)
                .reason === SHOT_REJECT.DUPLICATE_SHOT));

    match.simulation.dispose();
}

// ============================================================
section("F/G. concurrency and the shot-resolution lock");
// ============================================================

{
    const match = await makeMatch();

    const first = {
        direction: { x: 0, z: -1 }, power: 0.9,
        clientShotId: "lock-1"
    };

    check("F1 the lock is open before any shot",
        match.shotInProgress === false);

    check("F2 the first shot is admitted",
        match.validateShot(A, first).accepted === true);

    match.beginShot(first);

    check("F3 beginShot takes the lock",
        match.shotInProgress === true);

    // A second request arriving while the first resolves - the
    // same player, and the other player, and a fresh shot id.
    check("G1 a second shot during resolution is refused",
        match.validateShot(A, {
            direction: { x: 1, z: 0 }, power: 0.5,
            clientShotId: "lock-2"
        }).reason === SHOT_REJECT.SHOT_IN_PROGRESS);

    check("G2 the opponent cannot slip a shot in either",
        match.validateShot(B, {
            direction: { x: 1, z: 0 }, power: 0.5,
            clientShotId: "lock-3"
        }).accepted === false);

    check("G3 nor can a stranger",
        match.validateShot(STRANGER, {
            direction: { x: 1, z: 0 }, power: 0.5,
            clientShotId: "lock-4"
        }).accepted === false);

    check("G4 the refused ids were NOT recorded as seen",
        !match.seenShotIds.has("lock-2") &&
        !match.seenShotIds.has("lock-3"),
        [...match.seenShotIds].join(","));

    const result = await hush(
        () => match.resolveShot(first.direction, first.power));

    check("G5 the ORIGINAL shot still resolved normally",
        result.error === undefined &&
        result.shotId === "lock-1" &&
        result.simulationSteps > 0,
        JSON.stringify(result.error || result.shotId));

    check("G6 the lock is released after resolution",
        match.shotInProgress === false);

    // 15 Dec 2026: under the calibrated ball-ball friction
    // this break fouls, so the next player holds ball-in-hand
    // and a shot is correctly refused until placement. Place
    // legally first (grid search, zone-aware); G7's claim is
    // that the lock no longer refuses the next shot.
    if (match.rules.ballInHand) {
        let placed = false;
        for (let x = -1.8; x <= 1.8 && !placed; x += 0.3) {
            for (let z = -3.6; z <= 3.6 && !placed; z += 0.3) {
                if (match.validatePlacement(
                    match.currentUserId, { x, z }).valid) {
                    match.applyPlacement({ x, z });
                    placed = true;
                }
            }
        }
        if (!placed) throw new Error("no legal placement found");
    }

    check("G7 and a new shot is admitted afterwards",
        match.validateShot(match.currentUserId, {
            direction: { x: 0, z: -1 }, power: 0.4,
            clientShotId: "lock-5"
        }).accepted === true);

    // The production handler is synchronous from validateShot
    // through beginShot with no await between them, so two
    // sockets cannot interleave on a single-threaded event loop.
    // That is the real concurrency guarantee, and there is no way
    // to observe it behaviourally without real concurrency, so it
    // is asserted on the source.
    //
    // ---- SCOPE: THE HANDLER'S OWN BLOCK (CP42) ----
    //
    // Was a 1400-character window ending at setImmediate, which
    // had already been widened once from 900 and was running at
    // 92% of its bound - about two lines from breaking on an
    // edit that changed nothing. The balanced callback block is
    // the same region with no length to run out of.
    const handler = blockAt(serverCode,
        serverCode.indexOf("socket.on(\"pool:shot\""));

    const validateAt = handler.indexOf("validateShot");
    const beginAt = handler.indexOf("beginShot");

    check("F4a the shot handler was located", handler.length > 0);

    // ---- WHY THIS CHECK EXISTS ON ITS OWN (CP42) ----
    //
    // F4 below compares indexOf positions. indexOf returns -1 for
    // a token that is not there, and -1 is less than every real
    // index - so with validateShot DELETED the ordering read
    // "-1 < 988", which is true, and the slice() became empty, so
    // the no-await test passed too. The one assertion guarding
    // "the server validates before it accepts" went green when
    // validation was removed entirely. Presence is now asserted
    // first, and separately, so that hole cannot reopen.
    check("F4b the handler validates before it does anything else",
        validateAt >= 0,
        "validateShot is gone from the pool:shot handler");

    check("F4c and reaches beginShot in the same handler",
        beginAt >= 0);

    check("F4 validate -> begin has NO await between them",
        validateAt >= 0 &&
        beginAt >= 0 &&
        validateAt < beginAt &&
        !/await/.test(handler.slice(validateAt, beginAt)),
        "an await here would let two shots interleave");

    match.simulation.dispose();
}

// ============================================================
section("H. game-over and money authority");
// ============================================================

{
    check("H1 no handler reads a winner from a payload",
        !/(?<!socket\.)data\.winner/i.test(serverCode),
        "a client must not be able to name a winner");

    check("H2 no handler reads a pot or amount from a payload",
        !/(?<!socket\.)data\.(totalPot|pot|amount|winnerStake|loserStake)/
            .test(serverCode));

    check("H3 no handler reads an escrow id from a payload",
        !/(?<!socket\.)data\.escrow/i.test(serverCode));

    check("H4 settlement is called with the SERVER's winner",
        /settlePaidMatch\(\s*matchId\s*,\s*result\.winnerId\s*\)/
            .test(serverCode),
        "result.winnerId is derived by PoolMatchState");

    check("H5 the winner is mapped from a SEAT, not accepted",
        /winnerId:\s*result\.winner[\s\S]{0,80}userIdForSeat/
            .test(await readFile(path.join(SERVER_DIR, "game",
                "PoolMatchState.js"), "utf8")));

    check("H6 pool:shotObserved is gone - no client verdict path",
        !/pool:shotObserved/.test(serverCode),
        "the removed client-reported-outcome event must stay gone");

    // ---- THE TWO SETTLEMENT GUARDS, SCOPED STRUCTURALLY ----
    //
    // Both were fixed character windows: H7 at 397 of 400 used,
    // three characters from failing on an edit that changed no
    // behaviour at all. They are now scoped to settlePaidMatch's
    // own body, and then to each guard's own if-block, so the
    // refusal has to live INSIDE the guard it belongs to. That is
    // narrower than the old windows, not wider - a
    // `return Promise.resolve(null)` somewhere else in the file
    // can no longer satisfy either one.
    const settleFn = blockAt(serverCode,
        serverCode.indexOf("function settlePaidMatch("));

    check("H7a settlePaidMatch was located", settleFn.length > 0);

    check("H7 settlement refuses without an authoritative winner",
        blockAt(settleFn, settleFn.indexOf("!matchId || !winnerId"))
            .includes("return Promise.resolve(null)"),
        "the guard, or its refusal, is missing from settlePaidMatch");

    check("H8 settlement refuses a match this server is not running",
        blockAt(settleFn,
            settleFn.indexOf("!poolGames.has(matchId)"))
            .includes("return Promise.resolve(null)"),
        "the ownership guard, or its refusal, is missing");

    const settlement = await readFile(path.join(SERVER_DIR,
        "services", "MatchSettlementService.js"), "utf8");

    check("H9 the settlement service re-checks participation",
        /not a participant/i.test(settlement));

    check("H10 and enforces a PLAYING-only status guard",
        /SETTLEABLE_STATUS\s*=\s*"PLAYING"/.test(settlement));

    // A shot after game over must be impossible, whoever sends it.
    const match = await makeMatch();

    match.rules.gameOver = true;
    match.rules.winner = 2;

    const over = fingerprint(match);

    check("H11 no shot is admitted once the game is over",
        match.validateShot(A, GOOD_SHOT()).reason ===
            SHOT_REJECT.MATCH_NOT_PLAYING &&
        match.validateShot(B, GOOD_SHOT()).reason ===
            SHOT_REJECT.MATCH_NOT_PLAYING);

    check("H12 the gameOver check runs FIRST, before identity",
        match.validateShot(STRANGER, GOOD_SHOT()).reason ===
            SHOT_REJECT.MATCH_NOT_PLAYING,
        "order matters only for message hygiene, but pin it");

    check("H13 a finished board cannot be altered by a request",
        fingerprint(match) === over);

    check("H14 a rematch cannot resurrect it (17.11h-8)",
        match.canRematch(A).allowed === false &&
        match.canRematch(B).allowed === false);

    match.simulation.dispose();
}

// ============================================================
section("H-inv. the ball-in-hand / game-over invariant");
// ============================================================
//
// validateShot() checks rules.gameOver explicitly.
// validatePlacement() does NOT - it relies on rules.ballInHand
// being false whenever the game is over.
//
// That invariant holds today, for two reasons that are worth
// pinning rather than trusting:
//
//   1. validateShot refuses a shot while ballInHand is true, so
//      the 8 ball can only ever be potted with it false;
//   2. GameRules._resolveEightBall returns EARLY, before the
//      line that would set ballInHand from a foul.
//
// This is defence by coincidence, not by design. It is NOT
// exploitable, so no production code was changed - but if either
// reason ever stops holding, post-game cue-ball placement opens
// up, and these assertions are what will say so.

{
    const match = await makeMatch();

    match.rules.ballInHand = true;

    check("H-inv1 a shot is refused while ball-in-hand is live",
        match.validateShot(A, GOOD_SHOT()).reason ===
            SHOT_REJECT.NOT_BALL_IN_HAND,
        "this is what keeps the 8 ball from being potted " +
        "with ballInHand true");

    const rules = await readFile(path.join(REPO_ROOT, "src",
        "game3d", "game", "GameRules.js"), "utf8");

    // ---- WINDOW WIDENED 400 -> 2000 (CP34A) ----
    //
    // The branch grew when the 8-on-break re-rack was added, and
    // overflowed the old window - so the regex matched nothing and
    // the assertion failed on an empty string rather than on the
    // property it checks. The non-greedy quantifier stops at the
    // first closing brace at this indent, so a larger bound cannot
    // make the match overshoot into unrelated code; it only stops
    // the window truncating a branch that is legitimately longer.
    // The claim below is unchanged.
    const eightBranch =
        /if \(eightPotted\)[\s\S]{0,2000}?\n {8}\}/.exec(rules)?.[0]
        || "";

    check("H-inv2 the 8-ball branch returns before the " +
        "ball-in-hand assignment",
        eightBranch.length > 0 &&
        /return result;/.test(eightBranch) &&
        !/ballInHand/.test(eightBranch),
        "if ballInHand is ever set here, validatePlacement " +
        "needs an explicit gameOver check");

    // ---- THE RE-RACK MUST NOT REOPEN THIS ----
    //
    // The branch now calls rerack(), and that method DOES touch
    // ballInHand - so the reasoning above only holds while it
    // exclusively CLEARS it. Asserted directly rather than assumed:
    // a rerack() that ever set ball-in-hand true would grant
    // post-8-ball placement through the one path H-inv2 cannot
    // see, because the assignment would not be in the branch text.
    const rerackBody =
        /\n {4}rerack\(\) \{[\s\S]{0,2000}?\n {4}\}/
            .exec(rules)?.[0] || "";

    check("H-inv2b rerack() only ever CLEARS ball-in-hand",
        rerackBody.length > 0 &&
        /ballInHand = false/.test(rerackBody) &&
        !/ballInHand = true/.test(rerackBody),
        "found: " +
        (rerackBody.match(/ballInHand[^;]*/g) || []).join(", "));

    check("H-inv3 game over with ball-in-hand FALSE refuses " +
        "placement",
        (() => {
            match.rules.ballInHand = false;
            match.rules.gameOver = true;
            return match.validatePlacement(A, { x: 0, z: 0 })
                .reason === SHOT_REJECT.NOT_BALL_IN_HAND;
        })());

    match.simulation.dispose();
}

// ---- THE SECOND DIMENSION: SHOT-IN-FLIGHT (CP45) ----
//
// H-inv1..3 pin ball-in-hand against GAME OVER. The same question
// applies to a shot already in flight, and was not pinned.
//
// It matters because validatePlacement has no shotInProgress
// check. There IS a real window: beginShot runs synchronously in
// the pool:shot handler, but the simulation runs inside a
// setImmediate, so the event loop is free in between and another
// socket frame from the same player is processed there. If
// ball-in-hand were live in that window, the cue ball could be
// teleported after the shot had been committed and before it was
// simulated.
//
// It is not reachable, and NOT by accident - two independent
// guards hold it:
//
//   1. ServerPoolSimulation.placeCueBall() calls
//      rules.clearBallInHand(), so ball-in-hand is already false
//      by the time any shot can be legal; and
//   2. validateShot refuses outright while ball-in-hand is true,
//      so a shot cannot even start while it is live.
//
// Either guard alone is sufficient, which is why no production
// change was made: disabling only the first leaves the shot
// refused by the second. This section pins the OUTCOME through
// the public API, so that if both defences are ever eroded
// together the failure is reported here rather than discovered in
// a paid match.
//
// Deliberately driven end to end - place, then shoot, then try to
// place again - rather than by assigning shotInProgress and
// ballInHand together by hand. Forcing that pair would assert
// against a state the server cannot produce, which is exactly the
// mistake that made an earlier reading of this look exploitable.

{
    const match = await makeMatch();

    // A foul leaves the shooter in hand. This is the one field
    // set directly, and it is a state the rules produce normally.
    match.rules.ballInHand = true;

    check("H-inv4a a shot is refused while ball-in-hand is live",
        match.validateShot(A, GOOD_SHOT()).reason ===
            SHOT_REJECT.NOT_BALL_IN_HAND,
        "guard 2: no shot may start in hand");

    const placement = match.validatePlacement(A, { x: 0, z: 1.2 });

    check("H-inv4b placing the cue ball is the only way out",
        placement.valid === true,
        JSON.stringify(placement));

    match.applyPlacement({ x: 0, z: 1.2 });

    check("H-inv4c and placing CLEARS ball-in-hand",
        match.rules.ballInHand === false,
        "guard 1: placeCueBall -> rules.clearBallInHand()");

    const verdict = match.validateShot(A, GOOD_SHOT());

    check("H-inv4d only now is a shot accepted",
        verdict.accepted === true,
        JSON.stringify(verdict));

    match.beginShot({
        direction: { x: 0, z: -1 },
        power: 0.8,
        clientShotId: "h-inv4"
    });

    check("H-inv4e the shot is in flight", match.shotInProgress);

    // The invariant itself, stated as such.
    check(
        "H-inv4f ball-in-hand and a shot in flight NEVER coexist",
        !(match.rules.ballInHand && match.shotInProgress),
        `ballInHand=${match.rules.ballInHand} ` +
        `shotInProgress=${match.shotInProgress}`);

    check(
        "H-inv4g so placement during the in-flight window is " +
        "refused, without validatePlacement needing to know about " +
        "shots at all",
        match.validatePlacement(A, { x: -1.5, z: -3.0 }).reason ===
            SHOT_REJECT.NOT_BALL_IN_HAND);

    check("H-inv4h and a second shot is refused by the lock",
        match.validateShot(A, GOOD_SHOT()).reason ===
            SHOT_REJECT.SHOT_IN_PROGRESS,
        "the lock covers shots; ball-in-hand covers placement");

    match.simulation.dispose();
}

// ============================================================
section("K. forged payloads against placement");
// ============================================================

{
    const match = await makeMatch();

    // Force a legitimate ball-in-hand for player A.
    match.rules.ballInHand = true;

    const before = fingerprint(match);

    const forged = [
        ["K1 NaN coordinates", { x: NaN, z: 0 }],
        ["K2 Infinity coordinates", { x: 0, z: Infinity }],
        ["K3 string coordinates", { x: "0", z: "0" }],
        ["K4 null position", null],
        ["K5 far outside the table", { x: 999, z: 999 }],
        ["K6 just outside the rail", { x: 2.4, z: 0 }],
        ["K7 enormous coordinates", { x: 1e308, z: -1e308 }],
        ["K8 missing z", { x: 0 }]
    ];

    for (const [label, position] of forged) {

        const verdict = match.validatePlacement(A, position);

        check(`${label} is refused`,
            verdict.valid === false &&
            verdict.reason === SHOT_REJECT.ILLEGAL_PLACEMENT,
            JSON.stringify(verdict));

    }

    check("K9 the wrong player cannot place",
        match.validatePlacement(B, { x: 0, z: 0 }).reason ===
            SHOT_REJECT.NOT_YOUR_TURN);

    check("K10 a stranger cannot place",
        match.validatePlacement(STRANGER, { x: 0, z: 0 })
            .reason === SHOT_REJECT.NOT_A_PLAYER);

    check("K11 no forged placement moved anything",
        fingerprint(match) === before);

    // A legal placement must still work, or the check above is
    // proving nothing.
    const legal = match.validatePlacement(A, { x: 0, z: 1.2 });

    check("K12 a LEGAL placement is still accepted",
        legal.valid === true, JSON.stringify(legal));

    match.simulation.dispose();
}

// ============================================================
section("L. stranger access, and forged match ids");
// ============================================================

{
    const match = await makeMatch("real-match");

    const before = fingerprint(match);

    check("L1 a stranger cannot shoot",
        match.validateShot(STRANGER, GOOD_SHOT()).accepted ===
            false);

    check("L2 a stranger cannot place",
        match.validatePlacement(STRANGER, { x: 0, z: 0 })
            .valid === false);

    check("L3 a stranger cannot rematch",
        match.canRematch(STRANGER).allowed === false);

    check("L4 a stranger has no seat to be mapped to",
        match.seatOf(STRANGER) === null &&
        match.userIdForSeat(3) === null);

    check("L5 nothing a stranger did changed the match",
        fingerprint(match) === before);

    check("L6 the sync handler gates on isPlayer",
        /isPlayer\(socket\.data\.userId\)/.test(serverCode));

    check("L7 a forged matchId cannot resolve to a real game",
        /getPoolGame\((?:\(data \|\| \{\}\)\.matchId|matchId)\)/
            .test(serverCode) &&
        /if \(!game\)/.test(serverCode),
        "an unknown id must return before any state is touched");

    match.simulation.dispose();
}

// ============================================================
section("M. production safety");
// ============================================================

{
    check("M1 no test-only hook is called in server.js",
        !/__reapOnlyTheseMatchIdsForTests\s*\(/.test(serverCode) &&
        !/[^n]\s__testInternals\s*\(\s*\)/.test(
            serverCode.replace(
                /export function __testInternals/g, "")));

    check("M2 __testInternals still throws under production",
        /export function __testInternals[\s\S]{0,300}NODE_ENV[\s\S]{0,120}throw new Error/
            .test(serverSource));

    check("M3 this phase introduced no new socket event",
        !/pool:(rematchRejected|authority|override|admin)/
            .test(serverCode));

    check("M4 no dev/test route is reachable from gameplay",
        !/test-(credit|debit|lock|settle|refund|create)/
            .test(serverCode));

    const adapter = await readFile(ADAPTER, "utf8");

    check("M5 the client adapter sends NO identity",
        !/userId:/.test(executable(adapter)) ||
        /never sends a userId/.test(adapter),
        "the adapter must not put a user id on the wire");

    // ---- CP216: THE CHARACTER BUDGET IS GONE ----
    //
    // This was `sendShot[\s\S]{0,1600}?socket\.emit\(...{0,600}?\}\);`
    // and had ALREADY been widened once for the same reason the
    // comment here used to record: it was pass-or-fail on
    // formatting rather than on what leaves the client. CP216
    // changed sendShot to build a `payload` object and emit it by
    // name, so the inner window stopped matching an object literal
    // at all, `emit` became the empty string, and the assertion
    // failed without a single new field on the wire.
    //
    // The method is now extracted by BALANCING BRACES, so it
    // cannot go stale again. The CLAIM is unchanged and is in fact
    // stronger, because it now reads the whole method rather than
    // a window into it: no money field and no identity field may
    // leave the client.
    const sendShotBody = (() => {

        const at = adapter.indexOf("sendShot({");

        if (at === -1) {
            return "";
        }

        const open = adapter.indexOf("{", adapter.indexOf(")", at));

        let depth = 0;

        for (let i = open; i < adapter.length; i += 1) {
            if (adapter[i] === "{") depth += 1;
            if (adapter[i] === "}") depth -= 1;
            if (depth === 0) return adapter.slice(open, i + 1);
        }

        return "";

    })();

    check("M6-CONTROL the whole sendShot method was extracted",
        sendShotBody.length > 400 &&
        sendShotBody.includes("socket.emit") &&
        sendShotBody.includes("clientShotId"),
        `body=${sendShotBody.length} chars`);

    check("M6 the adapter's outbound shot carries no money and " +
        "no identity field",
        sendShotBody.length > 0 &&
        !/winner|pot:|amount|escrow|userId|playerId/i
            .test(executable(sendShotBody)),
        "no money or identity field may leave the client");

    check("M6b and what it DOES send is input plus identity of " +
        "the shot itself",
        /matchId/.test(sendShotBody) &&
        /direction/.test(sendShotBody) &&
        /power/.test(sendShotBody) &&
        /clientShotId/.test(sendShotBody),
        "a control: the method really does build a payload");
}

// ============================================================
section("I/J. settlement race and reconnect (real sockets)");
// ============================================================

{
    const harness = await import("./support/scratchDatabase.js");

    const permission = await harness.checkCreateDatabasePermission();

    if (!permission.ok) {

        for (const name of [
            "I1 two terminal attempts settle exactly once",
            "I2 exactly one MATCH_WIN",
            "I3 exactly one MATCH_LOSS",
            "I4 no duplicate payout",
            "I5 no negative locked balance",
            "J1 reconnect preserves the same match",
            "J2 reconnect preserves the seat",
            "J3 no duplicate escrow after reconnect",
            "J4 no duplicate MATCH_ENTRY after reconnect",
            "J5 no duplicate debit after reconnect",
            "J6 the board stays authoritative across reconnect"
        ]) {
            skip(name,
                `PostgreSQL unavailable - ${permission.reason}`);
        }

    } else {

        const pg = (await import("pg")).default;
        const { io: ioClient } = await import("socket.io-client");

        const productionName = harness.originalDatabaseName();
        const scratch = harness.scratchDatabaseName();
        // CP534X.33: true from the line after the redirect - see the finally.
        let redirected = false;

        harness.assertNotProduction(scratch);

        real.log(`  SCRATCH DATABASE: ${scratch}`);

        await harness.createScratchDatabase(scratch);

        let db = null;
        let handle = null;
        const live = [];

        try {

            await harness.migrateScratchDatabase(scratch);
            harness.redirectProcessToScratch(scratch);
            redirected = true;

    // CP222. The eligibility boundary now guards every real-money
    // action and the production policy refuses every account. This
    // suite exercises the ACCEPTANCE paths, so it installs an
    // approved policy for its own process only - see
    // support/compliancePolicy.js.
    await (await import("./support/compliancePolicy.js"))
        .allowRealMoneyForTests();

            process.env.POOL_SERVER_NO_AUTOSTART = "1";

            const serverModule = await import("../server.js");
            const AuthService =
                (await import("../services/AuthService.js"))
                    .default;

            db = new pg.Pool({
                ...harness.disposableConnection(),
                database: scratch,
                connectionTimeoutMillis: 5000
            });

            const where = await db.query(
                "SELECT current_database() AS db");

            check("IJ-pre this pool is on the scratch database",
                where.rows[0].db === scratch, where.rows[0].db);

            if (where.rows[0].db !== scratch) {
                throw new Error("REFUSING TO CONTINUE.");
            }

            handle = await hush(() => serverModule.startServer({
                port: 0, startSweeps: false
            }));

            const internals = serverModule.__testInternals();
            const BASE = `http://127.0.0.1:${handle.port}`;

            const STAKE = 2_000_000;
            const START = 10_000_000;

            async function makeUser(u) {
                const r = await db.query(
                    `INSERT INTO users
                     (username, email, password_hash)
                     VALUES ($1,$2,'x') RETURNING id`,
                    [u, `${u}@t.invalid`]);
                await db.query(
                    `INSERT INTO wallets
                     (user_id, available_balance) VALUES ($1,$2)`,
                    [r.rows[0].id, START]);
                return { id: r.rows[0].id, username: u };
            }

            const EVENTS = [
                "matchmaking:joined", "paidGame:started",
                "pool:syncState", "pool:shotRejected",
                "pool:gameOver", "pool:matchVoided"
            ];

            function connect(user) {
                return new Promise((res, rej) => {
                    const s = ioClient(BASE, {
                        auth: {
                            token: AuthService._signAccessToken({
                                id: user.id,
                                username: user.username
                            })
                        },
                        transports: ["websocket"],
                        reconnection: false, forceNew: true
                    });
                    live.push(s);
                    s.seen = {};
                    for (const e of EVENTS) { s.seen[e] = []; }
                    s.onAny((n, ...a) => {
                        if (s.seen[n]) { s.seen[n].push(a[0]); }
                    });
                    const t = setTimeout(
                        () => rej(new Error("connect timeout")),
                        8000);
                    s.on("connect", () => {
                        clearTimeout(t); res(s);
                    });
                    s.on("connect_error", (e) => {
                        clearTimeout(t); rej(e);
                    });
                });
            }

            async function waitFor(s, ev, n = 1, ms = 8000) {
                const end = Date.now() + ms;
                for (;;) {
                    if (s.seen[ev].length >= n) {
                        return s.seen[ev][n - 1];
                    }
                    if (Date.now() > end) { return null; }
                    await new Promise((r) => setTimeout(r, 30));
                }
            }

            function closeSocket(s) {
                return new Promise((res) => {
                    if (!s.connected) { res(); return; }
                    s.on("disconnect", () => setTimeout(res, 250));
                    s.close();
                    setTimeout(res, 3000);
                });
            }

            const n = async (sql, p) =>
                (await db.query(sql, p)).rows[0].n;

            const ua = await makeUser("pa_alpha");
            const ub = await makeUser("pa_beta");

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

            // ---- J. reconnect during gameplay ----

            const seatBefore = await n(
                `SELECT seat_number::int n FROM match_players
                 WHERE match_id=$1 AND user_id=$2`,
                [matchId, ua.id]);

            const escrowsBefore = await n(
                `SELECT COUNT(*)::int n FROM escrows
                 WHERE match_id=$1`, [matchId]);

            const entriesBefore = await n(
                `SELECT COUNT(*)::int n FROM wallet_transactions
                 WHERE user_id=$1 AND type='MATCH_ENTRY'`,
                [ua.id]);

            const boardBefore = fingerprint(game);

            await closeSocket(sa);

            const back = await connect(ua);

            const recovered = await waitFor(back,
                "paidGame:started");

            check("J1 reconnect preserves the same match",
                recovered?.matchId === matchId,
                String(recovered?.matchId));

            check("J2 reconnect preserves the seat",
                (recovered?.players || []).find(
                    (p) => p.userId === ua.id)?.seatNumber ===
                    seatBefore);

            back.emit("pool:syncState", { matchId });

            const board = await waitFor(back, "pool:syncState");

            check("J6 the board stays authoritative across " +
                "reconnect",
                board !== null &&
                fingerprint(game) === boardBefore,
                "a reconnect must not alter the simulation");

            check("J3 no duplicate escrow after reconnect",
                (await n(`SELECT COUNT(*)::int n FROM escrows
                          WHERE match_id=$1`, [matchId])) ===
                    escrowsBefore);

            check("J4 no duplicate MATCH_ENTRY after reconnect",
                (await n(
                    `SELECT COUNT(*)::int n
                     FROM wallet_transactions
                     WHERE user_id=$1 AND type='MATCH_ENTRY'`,
                    [ua.id])) === entriesBefore);

            check("J5 no duplicate debit after reconnect",
                (await n(
                    `SELECT available_balance::int n FROM wallets
                     WHERE user_id=$1`, [ua.id])) ===
                    START - STAKE);

            check("J7 a reconnected stranger gets no board",
                await (async () => {
                    const x = await makeUser("pa_stranger");
                    const sx = await connect(x);
                    sx.emit("pool:syncState", { matchId });
                    await new Promise((r) => setTimeout(r, 700));
                    const ok =
                        sx.seen["pool:syncState"].length === 0 &&
                        sx.seen["pool:shotRejected"].some(
                            (r) => r.reason === "NOT_A_PLAYER");
                    await closeSocket(sx);
                    return ok;
                })());

            // ---- I. settlement race ----
            //
            // Two terminal attempts for the same match, fired
            // together. The grace timer's own entry point is used
            // for both - the same call its setTimeout makes.

            await closeSocket(sb);

            const [r1, r2] = await Promise.allSettled([
                internals.playerGrace._fire(matchId, ub.id),
                internals.playerGrace._fire(matchId, ub.id)
            ]);

            void r1; void r2;

            const finished = (await db.query(
                "SELECT status, winner_id FROM matches WHERE id=$1",
                [matchId])).rows[0];

            check("I1 two terminal attempts settled exactly once",
                finished.status === "FINISHED" &&
                finished.winner_id === ua.id,
                JSON.stringify(finished));

            check("I2 exactly one MATCH_WIN",
                (await n(`SELECT COUNT(*)::int n
                          FROM wallet_transactions
                          WHERE type='MATCH_WIN'`)) === 1);

            check("I3 exactly one MATCH_LOSS",
                (await n(`SELECT COUNT(*)::int n
                          FROM wallet_transactions
                          WHERE type='MATCH_LOSS'`)) === 1);

            // Re-baselined 2026-12-13 (fee decided 2026-12-06, Javed):
            // the winner receives the pot MINUS the 10% platform fee
            // (MatchSettlementService, platform_fees migration 037),
            // so the winner nets one stake minus the fee: pot 4,000,000
            // - fee 400,000 = payout 3,600,000, balance START - STAKE
            // + 3,600,000 = START + 1,600,000. The old pin (START +
            // STAKE) encoded the pre-decision "whole pot" spec. This
            // check never ran in the Step 2 baseline (section I was
            // exit-2 skipped, 11 not run), so it surfaced only in the
            // run-4 full run.
            check("I4 no duplicate payout - the pot is exact",
                (await n(
                    `SELECT available_balance::int n FROM wallets
                     WHERE user_id=$1`, [ua.id])) ===
                    START + STAKE - 400_000,
                "winner nets one stake minus the 10% platform fee");

            check("I4c the 10% platform fee is recorded, not lost",
                (await n(
                    `SELECT COALESCE(SUM(fee_units), 0)::int n
                     FROM platform_fees
                     WHERE source_kind = 'MATCH' AND source_id = $1`,
                    [matchId])) === 400_000);

            check("I4b the loser paid exactly one stake",
                (await n(
                    `SELECT available_balance::int n FROM wallets
                     WHERE user_id=$1`, [ub.id])) ===
                    START - STAKE);

            check("I5 no negative locked balance anywhere",
                (await n(`SELECT COUNT(*)::int n FROM wallets
                          WHERE locked_balance < 0`)) === 0);

            check("I6 no locked balance left behind",
                (await n(`SELECT COUNT(*)::int n FROM wallets
                          WHERE locked_balance <> 0`)) === 0);

            check("I7 both escrows are terminal",
                (await n(`SELECT COUNT(*)::int n FROM escrows
                          WHERE match_id=$1 AND status='LOCKED'`,
                    [matchId])) === 0);

            check("I8 the settled match left poolGames",
                internals.poolGames.has(matchId) === false);

        } finally {

            for (const s of live) {
                try { s.close(); } catch {}
            }

            if (handle) {
                try {
                    await hush(() => import("../server.js").then(
                        (m) => m.stopServer({ closePool: false })));
                } catch {}
            }

            if (db) { await db.end().catch(() => {}); }

            // CP534X.33: only once redirected. Before the redirect - a failed
            // create or migrate, or a server-identity refusal - importing
            // config/database.js here would BUILD the application pool from the
            // inherited DB_* (.env's server and role) just to end it.
            if (redirected) {
                try {
                    const appPool = (await import(
                        "../config/database.js")).default;
                    await appPool.end().catch(() => {});
                } catch {}
            }

            try {
                await harness.cleanupScratchDatabase(scratch);
                check("IJ-clean the scratch database was dropped",
                    (await harness.scratchDatabaseExists(
                        scratch)) === false);
            } catch (error) {
                check("IJ-clean the scratch database was dropped",
                    false, error.message);
            }

            check("IJ-safe production was never the target",
                scratch !== productionName &&
                scratch !== harness.originalDatabaseName());

        }

    }
}

// ============================================================
section("N. explicitly NOT verified here");
// ============================================================

unverifiable("N1 real browser rendering of the recovered board",
    "needs WebGL and a DOM; PoolNetworkAdapter and " +
    "GameplayScene are unit-tested instead");

unverifiable("N2 touch input on a physical mobile device",
    "InputController3D uses PointerEvent; no device in CI");

unverifiable("N3 server restart mid-PLAYING board recovery",
    "poolGames is in-memory and never rebuilt at boot - a " +
    "KNOWN limitation, not a defect. Money resolves via the " +
    "abandonment sweep; the board does not survive.");

// ============================================================

real.log(
    `\n  ${passed} passed, ${failed} failed` +
    (skipped ? `, ${skipped} skipped` : "") +
    (unverified ? `, ${unverified} unverified` : "") + "\n"
);

if (skipped > 0) {
    real.log(
        "  NOTE: skipped assertions did NOT run and must not " +
        "be reported as passing.\n"
    );
}

process.exit(failed > 0 ? 1 : (skipped > 0 ? 2 : 0));
