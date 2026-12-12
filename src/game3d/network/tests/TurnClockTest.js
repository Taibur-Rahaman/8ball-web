// ============================================================
// TURN CLOCK TEST - CP53
// ============================================================
//
// The countdown the player watches while their stake is at risk.
//
// ---- WHAT THIS SUITE IS REALLY DEFENDING ----
//
// Two things, and they are different sizes.
//
// The small one: the arithmetic. Seconds left, rounding, clamping.
//
// The large one, section C: that the countdown does not consult
// the player's own wall clock. The tempting implementation,
// `turnDeadline - Date.now()`, passes every test written by
// someone whose machine has the right time - which is every
// developer, on every laptop, always. It then fails in the field
// for the subset of players whose clock is wrong, and it fails by
// showing them an expired timer on every turn of every match they
// ever play. C4 and C5 set the local clock a full day out and
// require the countdown to be unmoved; they are the whole reason
// TurnClock takes an injectable `now` instead of calling Date.now
// inline.
//
// Section F is the second-largest: a stale deadline outliving the
// turn it belonged to. Game over, rematch, match boundary,
// reconnect into a finished game. Every one of those is a path
// where a countdown could keep ticking over a dead match, and
// F's job is to make each of them prove it does not.
//
// ---- WHY THIS SUITE IMPORTS NOTHING BUT TurnClock ----
//
// The obvious thing would be to import TURN_TIMEOUT_MS and the
// server's TURN_PHASE from MatchAbandonmentService and compare
// directly. That module imports server/config/database.js, which
// constructs a pg Pool at module load - a database handle has no
// business being created by a browser-code unit test.
//
// So the dependency is inverted instead. TurnClock.js imports
// NOTHING, which makes it safe for the server-side suite to
// import; TurnTimeoutTest section 15 does exactly that and pins
// the two TURN_PHASE tables against each other there, where the
// service is already loaded. The window lengths below are
// likewise pinned server-side, in TurnTimeoutTest section 15.
//
// Run: node src/game3d/network/tests/TurnClockTest.js

import {
    TurnClock,
    TURN_PHASE
} from "../TurnClock.js";

// Local copies, deliberately. See the note above: these are
// pinned against the real constants in TurnTimeoutTest, so a
// change to either one fails there rather than quietly making
// this suite test the wrong numbers.
const TURN_TIMEOUT_MS = 30_000;
const FIRST_TURN_TIMEOUT_MS = 90_000;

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

function section(title) {
    console.log(`\n--- ${title} ---`);
}

/**
 * A clock the test drives by hand.
 *
 * Every TurnClock in this suite gets one of these instead of
 * Date.now, so elapsed time is stated rather than waited for and
 * the suite stays instant and deterministic.
 */
function fakeClock(startAt = 1_000_000) {

    let t = startAt;

    return {
        now: () => t,
        advance: (ms) => { t += ms; },
        set: (ms) => { t = ms; }
    };
}

/**
 * A pool:turnChanged payload as server.js actually builds it.
 *
 * Mirrors the real emission: serverNow is the moment the server
 * spoke, deadline is that plus the window.
 */
function turnChangedPayload(serverNow, windowMs, phase) {

    return {
        matchId: "m-1",
        currentPlayerId: 1,
        currentPlayerSeat: 0,
        serverNow,
        turnDeadline: serverNow + windowMs,
        turnPhase: phase
    };

}

function run() {

    // ========================================================
    section("A. a fresh clock is not running");
    // ========================================================

    {
        const clock = new TurnClock();

        check(
            "A1 a new clock reports not running",
            clock.isRunning() === false
        );

        check(
            "A2 remainingMs is null, not zero",
            clock.remainingMs() === null,
            "zero would render as an expired turn"
        );

        check(
            "A3 remainingSeconds is null, not zero",
            clock.remainingSeconds() === null
        );

        check(
            "A4 phase is null, not an ordinary turn",
            clock.phase === null
        );
    }

    // ========================================================
    section("B. an ordinary turn counts down");
    // ========================================================

    {
        const t = fakeClock();
        const clock = new TurnClock({ now: t.now });

        clock.apply(turnChangedPayload(
            5_000_000, TURN_TIMEOUT_MS, TURN_PHASE.NORMAL
        ));

        check(
            "B1 the clock is running",
            clock.isRunning() === true
        );

        check(
            "B2 the full window is left at the instant of receipt",
            clock.remainingMs() === TURN_TIMEOUT_MS,
            `got ${clock.remainingMs()}`
        );

        check(
            "B3 phase is the ordinary turn",
            clock.phase === TURN_PHASE.NORMAL
        );

        t.advance(10_000);

        check(
            "B4 ten seconds later, ten seconds fewer",
            clock.remainingMs() === TURN_TIMEOUT_MS - 10_000,
            `got ${clock.remainingMs()}`
        );

        t.advance(19_000);

        check(
            "B5 one second left reads as one second",
            clock.remainingSeconds() === 1,
            `got ${clock.remainingSeconds()}`
        );
    }

    // ========================================================
    section("C. the local wall clock is NEVER the reference");
    // ========================================================
    //
    // The point of the whole design. A player whose machine has
    // the wrong time must see the same countdown as everyone
    // else.

    {
        // The server's clock reads 5,000,000. The client's fake
        // clock reads 1,000,000 - four thousand seconds adrift,
        // and in the direction that would make a naive
        // implementation think the turn expired long ago.
        const t = fakeClock(1_000_000);
        const clock = new TurnClock({ now: t.now });

        clock.apply(turnChangedPayload(
            5_000_000, TURN_TIMEOUT_MS, TURN_PHASE.NORMAL
        ));

        check(
            "C1 a client clock 4000s BEHIND still sees a full window",
            clock.remainingMs() === TURN_TIMEOUT_MS,
            `got ${clock.remainingMs()} - deadline minus local now?`
        );

        t.advance(5_000);

        check(
            "C2 and still counts down correctly from there",
            clock.remainingMs() === TURN_TIMEOUT_MS - 5_000,
            `got ${clock.remainingMs()}`
        );
    }

    {
        // And the other direction.
        const t = fakeClock(9_000_000);
        const clock = new TurnClock({ now: t.now });

        clock.apply(turnChangedPayload(
            5_000_000, TURN_TIMEOUT_MS, TURN_PHASE.NORMAL
        ));

        check(
            "C3 a client clock 4000s AHEAD still sees a full window",
            clock.remainingMs() === TURN_TIMEOUT_MS,
            `got ${clock.remainingMs()}`
        );
    }

    {
        // A whole day out - the realistic bad case, a device with
        // the wrong date.
        const DAY = 86_400_000;

        const t = fakeClock(1_000_000 + DAY);
        const clock = new TurnClock({ now: t.now });

        clock.apply(turnChangedPayload(
            1_000_000, TURN_TIMEOUT_MS, TURN_PHASE.NORMAL
        ));

        check(
            "C4 a client clock a DAY ahead is unaffected",
            clock.remainingMs() === TURN_TIMEOUT_MS,
            `got ${clock.remainingMs()}`
        );

        t.advance(12_000);

        check(
            "C5 and its countdown advances by real elapsed time",
            clock.remainingMs() === TURN_TIMEOUT_MS - 12_000,
            `got ${clock.remainingMs()}`
        );
    }

    // ========================================================
    section("D. the first turn gets the longer window");
    // ========================================================

    {
        const t = fakeClock();
        const clock = new TurnClock({ now: t.now });

        clock.apply(turnChangedPayload(
            5_000_000, FIRST_TURN_TIMEOUT_MS, TURN_PHASE.FIRST
        ));

        check(
            "D1 the first-turn window is longer than the ordinary one",
            FIRST_TURN_TIMEOUT_MS > TURN_TIMEOUT_MS,
            "a first turn must be more forgiving, not less"
        );

        check(
            "D2 the clock reflects the longer window",
            clock.remainingMs() === FIRST_TURN_TIMEOUT_MS,
            `got ${clock.remainingMs()}`
        );

        check(
            "D3 phase is reported as the first turn",
            clock.phase === TURN_PHASE.FIRST
        );

    }

    {
        // The phase is TAKEN FROM THE SERVER, not measured. Send
        // a first-turn phase with a short window and the clock
        // must believe the phase it was told - because the day
        // someone tunes the two constants together, inference
        // breaks and this does not.
        const clock = new TurnClock({ now: fakeClock().now });

        clock.apply(turnChangedPayload(
            5_000_000, 1_234, TURN_PHASE.FIRST
        ));

        check(
            "D5 phase comes from the payload, not from the duration",
            clock.phase === TURN_PHASE.FIRST,
            `got ${clock.phase}`
        );
    }

    // ========================================================
    section("E. overrun clamps to zero, never negative");
    // ========================================================

    {
        const t = fakeClock();
        const clock = new TurnClock({ now: t.now });

        clock.apply(turnChangedPayload(
            5_000_000, TURN_TIMEOUT_MS, TURN_PHASE.NORMAL
        ));

        t.advance(TURN_TIMEOUT_MS + 7_000);

        check(
            "E1 seven seconds past the deadline reads zero, not -7000",
            clock.remainingMs() === 0,
            `got ${clock.remainingMs()}`
        );

        check(
            "E2 and zero seconds, not a negative count",
            clock.remainingSeconds() === 0,
            `got ${clock.remainingSeconds()}`
        );

        check(
            "E3 an expired clock is still RUNNING, not cleared",
            clock.isRunning() === true,
            "only the server may end a turn; expiry is not clearing"
        );
    }

    {
        // Rounding: the display must not reach zero while the
        // player can still legally shoot.
        const t = fakeClock();
        const clock = new TurnClock({ now: t.now });

        clock.apply(turnChangedPayload(
            5_000_000, TURN_TIMEOUT_MS, TURN_PHASE.NORMAL
        ));

        t.advance(TURN_TIMEOUT_MS - 900);

        check(
            "E4 900ms left displays as 1s, not 0s",
            clock.remainingSeconds() === 1,
            `got ${clock.remainingSeconds()} - floor instead of ceil?`
        );

        t.advance(899);

        check(
            "E5 1ms left still displays as 1s",
            clock.remainingSeconds() === 1,
            `got ${clock.remainingSeconds()}`
        );

        t.advance(1);

        check(
            "E6 exactly expired displays as 0s",
            clock.remainingSeconds() === 0,
            `got ${clock.remainingSeconds()}`
        );
    }

    // ========================================================
    section("F. a stale deadline never outlives its turn");
    // ========================================================

    {
        const t = fakeClock();
        const clock = new TurnClock({ now: t.now });

        clock.apply(turnChangedPayload(
            5_000_000, TURN_TIMEOUT_MS, TURN_PHASE.NORMAL
        ));

        t.advance(20_000);

        // Game over: the server sends an explicit null.
        clock.apply({
            matchId: "m-1",
            serverNow: 5_020_000,
            turnDeadline: null,
            turnPhase: null
        });

        check(
            "F1 an explicit null deadline stops the clock",
            clock.isRunning() === false
        );

        check(
            "F2 and remaining reads null, not the leftover 10s",
            clock.remainingMs() === null,
            `got ${clock.remainingMs()}`
        );

        check(
            "F3 and the phase is cleared with it",
            clock.phase === null
        );
    }

    {
        // ABSENT is not NULL. A post-accept shot rejection carries
        // the authoritative board with no deadline fields, because
        // a rejected shot does not change whose turn it is. The
        // clock that is running is still correct.
        const t = fakeClock();
        const clock = new TurnClock({ now: t.now });

        clock.apply(turnChangedPayload(
            5_000_000, TURN_TIMEOUT_MS, TURN_PHASE.NORMAL
        ));

        t.advance(8_000);

        const before = clock.remainingMs();

        const changed = clock.apply({
            matchId: "m-1",
            currentPlayerId: 1,
            gameState: "PLAYING",
            shotInProgress: false
        });

        check(
            "F4 a payload with no deadline field changes nothing",
            changed === false
        );

        check(
            "F5 and the running countdown is untouched",
            clock.remainingMs() === before,
            `was ${before}, now ${clock.remainingMs()}`
        );
    }

    {
        // Rematch: a fresh rack must not inherit the old clock.
        const t = fakeClock();
        const clock = new TurnClock({ now: t.now });

        clock.apply(turnChangedPayload(
            5_000_000, TURN_TIMEOUT_MS, TURN_PHASE.NORMAL
        ));

        t.advance(29_000);

        clock.apply({
            matchId: "m-1",
            gameState: "PLAYING",
            serverNow: 5_029_000,
            turnDeadline: null,
            turnPhase: null
        });

        check(
            "F6 a rematch snapshot clears rather than carries over",
            clock.isRunning() === false
                && clock.remainingMs() === null
        );
    }

    {
        // clear() is idempotent and safe on a clock that never ran.
        const clock = new TurnClock();

        check(
            "F7 clearing an idle clock reports nothing was running",
            clock.clear() === false
        );

        clock.apply(turnChangedPayload(
            5_000_000, TURN_TIMEOUT_MS, TURN_PHASE.NORMAL
        ));

        check(
            "F8 clearing a running clock reports that it was",
            clock.clear() === true
        );

        check(
            "F9 clearing twice is harmless",
            clock.clear() === false && clock.remainingMs() === null
        );
    }

    {
        // A malformed deadline must CLEAR, not be ignored. A
        // payload that tried to state a deadline and failed must
        // not leave the previous turn's countdown on screen.
        const bad = [
            { turnDeadline: NaN, serverNow: 5_000_000 },
            { turnDeadline: 5_030_000, serverNow: NaN },
            { turnDeadline: "soon", serverNow: 5_000_000 },
            { turnDeadline: Infinity, serverNow: 5_000_000 }
        ];

        let allCleared = true;

        for (const payload of bad) {

            const clock = new TurnClock({ now: fakeClock().now });

            clock.apply(turnChangedPayload(
                5_000_000, TURN_TIMEOUT_MS, TURN_PHASE.NORMAL
            ));

            clock.apply(payload);

            if (clock.isRunning() !== false) {
                allCleared = false;
            }

        }

        check(
            "F10 a malformed deadline clears rather than lingers",
            allCleared
        );
    }

    {
        // A later turn replaces an earlier one outright - it does
        // not stack, extend or average.
        const t = fakeClock();
        const clock = new TurnClock({ now: t.now });

        clock.apply(turnChangedPayload(
            5_000_000, FIRST_TURN_TIMEOUT_MS, TURN_PHASE.FIRST
        ));

        t.advance(40_000);

        clock.apply(turnChangedPayload(
            5_040_000, TURN_TIMEOUT_MS, TURN_PHASE.NORMAL
        ));

        check(
            "F11 a new turn replaces the old window entirely",
            clock.remainingMs() === TURN_TIMEOUT_MS,
            `got ${clock.remainingMs()}`
        );

        check(
            "F12 and the phase moves off the first turn",
            clock.phase === TURN_PHASE.NORMAL
        );
    }

    // ========================================================
    section("G. the phase table itself");
    // ========================================================
    //
    // Deliberately NOT "G matches the server's constant". This
    // suite cannot import the server module (see the header), so
    // any comparison written here would be a client value against
    // another client value - an assertion that always passes and
    // proves nothing. The real cross-boundary pin lives in
    // TurnTimeoutTest section 15, which CAN import both.
    //
    // What is left is still worth pinning: the two phases must be
    // distinct and the table must be immutable.

    {
        check(
            "G1 the two phases are distinct values",
            TURN_PHASE.FIRST !== TURN_PHASE.NORMAL
        );

        check(
            "G2 both phases are non-empty strings",
            typeof TURN_PHASE.FIRST === "string"
                && typeof TURN_PHASE.NORMAL === "string"
                && TURN_PHASE.FIRST.length > 0
                && TURN_PHASE.NORMAL.length > 0
        );

        check(
            "G3 the table is frozen against accidental mutation",
            Object.isFrozen(TURN_PHASE)
        );

        check(
            "G4 neither phase is null - null means NO turn",
            TURN_PHASE.FIRST !== null && TURN_PHASE.NORMAL !== null
        );
    }

    // turnDeadlineFor, the SQL CASE it mirrors, and the pin
    // between these phase strings and the server's own are all
    // exercised in TurnTimeoutTest section 15 - the server-side
    // suite, which can import MatchAbandonmentService without
    // dragging a pg Pool into browser-code tests.

    console.log(
        `\n${passed} passed, ${failed} failed\n`
    );

    process.exit(failed === 0 ? 0 : 1);

}

run();
