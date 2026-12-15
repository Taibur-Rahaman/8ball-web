// ============================================================
// BREAK DETERMINISM (Wave 5, 2026-12-15)
// ============================================================
//
// The PRO break is the one shot in the game with no execution
// error at all: dead-centre at the apex, power 0.95, exact
// hand. Wave 4 found the identical shot potting in a fresh
// simulation but not after other breaks in the same process,
// and flagged it as chaotic state sensitivity. Wave 5 traced
// it (wave5-persona-balance-summary.md):
//
//   * Visible pre-break state is identical either way — ball
//     positions, velocities, rotations, sleep, body count.
//   * What changes is Rapier's internal arena slot assignment:
//     pocketed balls have their bodies destroyed, and on
//     resetGame the survivors are removed and recreated in rack
//     order, so which slot each ball lands in depends on which
//     balls were pocketed in the previous game. Solver pair
//     ordering follows slot order, and a full-power break
//     diverges from the first rack contact (frame 7 measured).
//   * Resets alone never change the outcome (200 measured);
//     repeating the identical break is a fixed point; only a
//     different pocketed set permutes the slots.
//   * Distributionally it is neutral: exact PRO break after
//     random histories potted in 34/40 (avg 1.25 balls) vs
//     33/40 (avg 1.30) for a jittered fresh break. Any real
//     hand variation (0.01 degrees measured) swamps it, and
//     the authoritative server builds a fresh simulation per
//     match, so its break is the fresh-simulation one.
//
// What this suite pins is the determinism that IS promised:
// a fresh simulation breaks identically every time, and
// resetGame alone (no intervening pocketed set) reproduces
// the identical break — same pots, same final positions.
// It deliberately does not pin the after-history outcome:
// that is solver-order weather, not a contract.
//
// Run: node src/game3d/tests/BreakDeterminismTest.js

import ServerPoolSimulation from "../../../server/game/ServerPoolSimulation.js";

let passed = 0, failed = 0;
function check(label, ok, detail = "") {
    if (ok) { passed += 1; console.log("  PASS ", label); }
    else { failed += 1; console.log("  FAIL ", label, detail ? `- ${detail}` : ""); }
}

const quiet = (fn) => {
    const log = console.log;
    console.log = () => {};
    try { return fn(); } finally { console.log = log; }
};

/** The exact PRO break, and where every ball ended up. */
function exactBreak(sim) {
    const res = sim.executeShot({ x: 0, z: -1 }, 0.95, 0, 0, null);
    const balls = (res.state?.balls || [])
        .map((b) => [b.id, +b.x.toFixed(6), +b.z.toFixed(6)])
        .sort((a, b) => a[0] - b[0]);
    return {
        accepted: res.accepted,
        pocketed: res.result?.pocketedBalls,
        foul: res.result?.foul,
        steps: res.stats?.steps,
        balls,
        cue: res.state?.cueBall
            ? [+res.state.cueBall.x.toFixed(6), +res.state.cueBall.z.toFixed(6)]
            : null
    };
}

console.log("\nBREAK DETERMINISM\n");

const freshA = await ServerPoolSimulation.create();
quiet(() => freshA.reset());
const a = exactBreak(freshA);

const freshB = await ServerPoolSimulation.create();
quiet(() => freshB.reset());
const b = exactBreak(freshB);

check("A1 two fresh simulations break identically (pots, foul, steps)",
    a.accepted && b.accepted &&
    JSON.stringify(a.pocketed) === JSON.stringify(b.pocketed) &&
    a.foul === b.foul && a.steps === b.steps,
    `A ${JSON.stringify(a.pocketed)}/${a.steps} B ${JSON.stringify(b.pocketed)}/${b.steps}`);

check("A2 and every ball ends in the identical place",
    JSON.stringify(a.balls) === JSON.stringify(b.balls) &&
    JSON.stringify(a.cue) === JSON.stringify(b.cue));

check("A3 the fresh exact PRO break pots and does not foul",
    a.pocketed.length >= 1 && a.foul === false,
    `pocketed ${JSON.stringify(a.pocketed)} foul ${a.foul}`);

freshB.dispose();

// Reset alone — no different pocketed set in between — must
// reproduce the identical break, however many resets.
let repeats = true;
for (let i = 0; i < 5; i += 1) {
    quiet(() => freshA.reset());
    const again = exactBreak(freshA);
    if (JSON.stringify(again.pocketed) !== JSON.stringify(a.pocketed) ||
        JSON.stringify(again.balls) !== JSON.stringify(a.balls) ||
        again.steps !== a.steps) {
        repeats = false;
    }
}
check("B1 resetGame alone reproduces the identical break (5 repeats)",
    repeats);

freshA.dispose();

console.log(`\n  ${passed} passed, ${failed} failed\n`);
process.exit(failed === 0 ? 0 : 1);
