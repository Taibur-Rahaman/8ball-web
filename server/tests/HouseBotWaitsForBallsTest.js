// ============================================================
// THE HOUSE COMPUTER WAITS UNTIL THE BALLS HAVE STOPPED (2027-01-01)
// ============================================================
//
// A player's screen shows one shot at a time, for as long as the
// server simulated it. The house computer counted its thinking pause
// from the server's verdict, so after a long roll it shot while the
// last shot was still on the other screen, and its own shot was never
// seen there - not even one that won the match.
//
// Run: node server/tests/HouseBotWaitsForBallsTest.js

import { createHouseBotPlay } from "../bots/houseBotPlay.js";
import { MatchShotClock, replayAllowanceMs, SHOT_CLOCK_MS }
    from "../net/ShotClock.js";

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

/** When does the computer reach for the cue after a shot that was
 *  simulated for `steps` frames? Seconds after the verdict. */
function reachesForTheCue({ steps, ballInHand = false }) {

    let at = 1_000_000;
    let asked = null;

    const clock = new MatchShotClock({
        userIds: ["bot", "human"], now: () => at,
        setTimer: () => 1, clearTimer: () => {}
    });

    clock.start();

    const game = {
        rules: { gameOver: false, ballInHand },
        shotSequence: 4, shotInProgress: false, currentUserId: "bot",
        validateShot() {}, resolveShot() {},
        validatePlacement: () => ({ valid: false }),
        // the first thing it does when it acts is look at the table
        get simulation() { if (asked === null) asked = at; return null; }
    };

    const runner = createHouseBotPlay({
        now: () => at, random: () => 0,
        thinkMinMs: 1800, thinkMaxMs: 4200,
        placeMinMs: 900, placeMaxMs: 2000,
        listMatches: () => [["m", game]],
        isHouseBot: (id) => id === "bot",
        getClock: () => clock,
        shotClockRefusal: () => null
    });

    clock.armTurn(replayAllowanceMs(steps));

    const from = at;
    const error = console.error;
    console.error = () => {};

    while (asked === null && at - from < SHOT_CLOCK_MS * 2) {
        runner.tick();
        at += 100;
    }

    console.error = error;

    return asked === null ? null : (asked - from) / 1000;

}

const long = reachesForTheCue({ steps: 495 });      // 8.25 s on screen
check("1 after a shot of 8.25 seconds it waits for the balls, then thinks",
    long >= 8.25 + 1.8 && long < 8.25 + 1.8 + 1.2, String(long));

const short = reachesForTheCue({ steps: 120 });     // 2 s on screen
check("2 after a short one it is as quick as it was",
    short >= 2 + 1.8 && short < 2 + 1.8 + 1.2, String(short));

const none = reachesForTheCue({ steps: 0 });
check("3 with nothing to watch - a timeout, the break - it only thinks",
    none >= 1.8 && none < 2.2, String(none));

const place = reachesForTheCue({ steps: 495, ballInHand: true });
check("4 ball in hand: the cue ball is not picked up from a moving table",
    place >= 8.25 + 0.9, String(place));

check("5 and all of it well inside its own thirty seconds",
    long + 2.4 + 0.7 < 8.75 + SHOT_CLOCK_MS / 1000);

console.log(`\n${passed} passed, ${failed} failed\n`);
process.exit(failed ? 1 : 0);
