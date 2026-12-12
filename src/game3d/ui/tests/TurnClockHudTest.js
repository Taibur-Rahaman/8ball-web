// ============================================================
// TURN CLOCK HUD TEST - CP53
// ============================================================
//
// The last few inches of the countdown: TurnClock -> HUD model.
//
// TurnClockTest proves the arithmetic. This proves the value
// actually reaches the thing that draws it, and - more
// importantly - that it does NOT reach it when there is no
// deadline to draw.
//
// ---- THE CASE THAT MATTERS MOST IS THE EMPTY ONE ----
//
// Most tables this code runs on have no forfeit clock at all:
// offline play at /pool3d.html, friendly games, and every
// finished match. If buildHudModel ever defaulted these fields
// to anything but null, every one of those would sprout a
// countdown threatening a forfeit that cannot happen. A1 and A2
// are that guard, and they are the reason the defaults are
// written explicitly rather than left undefined.
//
// Run: node src/game3d/ui/tests/TurnClockHudTest.js

import GameRules from "../../game/GameRules.js";
import { buildHudModel } from "../HudModel.js";
import { TurnClock, TURN_PHASE } from "../../network/TurnClock.js";

let passed = 0;
let failed = 0;

function check(name, condition, detail = "") {
    if (condition) {
        passed += 1;
        console.log(`  PASS  ${name}`);
    } else {
        failed += 1;
        console.error(
            `  FAIL  ${name}${detail ? "  " + detail : ""}`
        );
    }
}

function section(title) {
    console.log(`\n--- ${title} ---`);
}

console.log("\nTURN CLOCK HUD\n");

const rules = new GameRules();

// ============================================================
section("A. no deadline means no countdown");
// ============================================================

{
    const model = buildHudModel(rules);

    check(
        "A1 seconds default to null, not zero",
        model.turnSecondsLeft === null,
        `got ${model.turnSecondsLeft} - zero would render "0"`
    );

    check(
        "A2 phase defaults to null, not an ordinary turn",
        model.turnPhase === null,
        `got ${model.turnPhase}`
    );
}

{
    // A clock that exists but is not running - the state after
    // a game ends - must look identical to no clock at all.
    const clock = new TurnClock();

    const model = buildHudModel(rules, {
        turnSecondsLeft: clock.remainingSeconds(),
        turnPhase: clock.phase
    });

    check(
        "A3 an idle clock produces the same empty model",
        model.turnSecondsLeft === null && model.turnPhase === null
    );
}

// ============================================================
section("B. a running clock reaches the model intact");
// ============================================================

{
    let t = 1_000_000;

    const clock = new TurnClock({ now: () => t });

    clock.apply({
        serverNow: 5_000_000,
        turnDeadline: 5_030_000,
        turnPhase: TURN_PHASE.NORMAL
    });

    let model = buildHudModel(rules, {
        turnSecondsLeft: clock.remainingSeconds(),
        turnPhase: clock.phase
    });

    check(
        "B1 a fresh 30s turn reaches the model as 30",
        model.turnSecondsLeft === 30,
        `got ${model.turnSecondsLeft}`
    );

    check(
        "B2 with the ordinary phase",
        model.turnPhase === TURN_PHASE.NORMAL
    );

    t += 21_000;

    model = buildHudModel(rules, {
        turnSecondsLeft: clock.remainingSeconds(),
        turnPhase: clock.phase
    });

    check(
        "B3 the model follows the clock down",
        model.turnSecondsLeft === 9,
        `got ${model.turnSecondsLeft}`
    );

    check(
        "B4 the model does not round or reinterpret the value",
        model.turnSecondsLeft === clock.remainingSeconds(),
        "the HUD must draw exactly what TurnClock resolved"
    );
}

{
    // The first turn carries its own phase all the way through,
    // so the HUD can say "TO START" rather than blaming a player
    // for a download.
    const clock = new TurnClock({ now: () => 1_000_000 });

    clock.apply({
        serverNow: 5_000_000,
        turnDeadline: 5_090_000,
        turnPhase: TURN_PHASE.FIRST
    });

    const model = buildHudModel(rules, {
        turnSecondsLeft: clock.remainingSeconds(),
        turnPhase: clock.phase
    });

    check(
        "B5 a first turn reaches the model as 90 seconds",
        model.turnSecondsLeft === 90,
        `got ${model.turnSecondsLeft}`
    );

    check(
        "B6 and keeps the first-turn phase",
        model.turnPhase === TURN_PHASE.FIRST,
        `got ${model.turnPhase}`
    );
}

// ============================================================
section("C. clearing propagates to the model");
// ============================================================

{
    let t = 1_000_000;

    const clock = new TurnClock({ now: () => t });

    clock.apply({
        serverNow: 5_000_000,
        turnDeadline: 5_030_000,
        turnPhase: TURN_PHASE.NORMAL
    });

    t += 5_000;

    check(
        "C1 the clock is running before the game ends",
        buildHudModel(rules, {
            turnSecondsLeft: clock.remainingSeconds(),
            turnPhase: clock.phase
        }).turnSecondsLeft === 25
    );

    // Game over.
    clock.clear();

    const model = buildHudModel(rules, {
        turnSecondsLeft: clock.remainingSeconds(),
        turnPhase: clock.phase
    });

    check(
        "C2 after clearing, the model shows no countdown",
        model.turnSecondsLeft === null,
        `got ${model.turnSecondsLeft} - a stale 25 would be worse`
    );

    check(
        "C3 and no phase",
        model.turnPhase === null
    );
}

{
    // An expired-but-uncleared clock still reports zero rather
    // than vanishing. The server decides when a turn is over, and
    // it may be a few seconds late doing so - the sweep runs on
    // an interval. Showing 0 is honest; showing nothing would
    // imply the danger had passed.
    let t = 1_000_000;

    const clock = new TurnClock({ now: () => t });

    clock.apply({
        serverNow: 5_000_000,
        turnDeadline: 5_030_000,
        turnPhase: TURN_PHASE.NORMAL
    });

    t += 45_000;

    const model = buildHudModel(rules, {
        turnSecondsLeft: clock.remainingSeconds(),
        turnPhase: clock.phase
    });

    check(
        "C4 an overrun turn shows 0, not null and not negative",
        model.turnSecondsLeft === 0,
        `got ${model.turnSecondsLeft}`
    );

    check(
        "C5 and still reports a phase, because a turn is running",
        model.turnPhase === TURN_PHASE.NORMAL
    );
}

// ============================================================
section("D. the clock does not disturb the rest of the model");
// ============================================================

{
    const withClock = buildHudModel(rules, {
        turnSecondsLeft: 12,
        turnPhase: TURN_PHASE.NORMAL
    });

    const without = buildHudModel(rules);

    const ignore = new Set(["turnSecondsLeft", "turnPhase"]);

    const differing = Object.keys(without).filter((key) => {

        if (ignore.has(key)) {
            return false;
        }

        return JSON.stringify(withClock[key]) !==
            JSON.stringify(without[key]);

    });

    check(
        "D1 no other model field changes when a clock is present",
        differing.length === 0,
        `differed: ${differing.join(", ")}`
    );

    check(
        "D2 placementValid still defaults independently",
        buildHudModel(rules, { turnSecondsLeft: 5 })
            .placementValid === true
    );
}

console.log(`\n  ${passed} passed, ${failed} failed\n`);

process.exit(failed === 0 ? 0 : 1);
