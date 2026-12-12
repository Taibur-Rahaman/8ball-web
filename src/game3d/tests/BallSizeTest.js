// ============================================================
// BALL SIZE - the game's balls, and what they still have to fit
// ============================================================
//
// 2026-12-06: the balls were made 15% larger than regulation so
// they read on a phone (BALL_SIZE_SCALE in PhysicsConstants). The
// owner picked +15% from a side-by-side of regulation, +15% and
// +25%. 2026-12-07: 10% bigger again, then 5% bigger again, so
// 1.15 x 1.10 x 1.05 = 1.32825. The pockets were left as they are
// every time. These checks pin the decision and what a bigger
// ball could quietly break:
//
//   A  the radius is regulation x 1.32825, and the server's
//      literal copy in PoolMatchState is the same number
//   B  a corner pocket is about 1.76 balls wide between the
//      cushion noses (tighter than regulation's 2.0), and a side
//      pocket wider than that
//   C  the rack still fits between the foot spot and the foot
//      cushion, and no two racked balls overlap
//   D  every drawn pocket hole is wider than a ball
//
// Run: node src/game3d/tests/BallSizeTest.js

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
    BALL_RADIUS, BALL_DIAMETER_M, BALL_SIZE_SCALE, METRES_PER_UNIT
} from "../physics/PhysicsConstants.js";
import {
    TABLE, TABLE_VISUAL, visualPocketCircles
} from "../table/PoolTable.js";
import { computeRackPositions, FOOT_SPOT_Z } from "../balls/PoolRack.js";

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

const ROOT = path.resolve(
    path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const BALL = BALL_RADIUS * 2;

console.log("\nBALL SIZE\n");

// ---- A. the number, on both sides ----

check("A1 the game ball is regulation x 1.32825",
    BALL_SIZE_SCALE === 1.32825 &&
    Math.abs(BALL_RADIUS -
        BALL_DIAMETER_M * 1.32825 / 2 / METRES_PER_UNIT) < 1e-12,
    String(BALL_RADIUS));

check("A2 which is 0.286902 units across (regulation 0.216, " +
    "0.2484 at +15%, 0.27324 at x1.265)",
    Math.abs(BALL - 0.286902) < 1e-9, BALL.toFixed(6));

const serverSource = fs.readFileSync(
    path.join(ROOT, "server", "game", "PoolMatchState.js"), "utf8");
const literal = serverSource.match(/^const BALL_RADIUS = ([0-9.]+);$/m);

check("A3 the server's copy (PoolMatchState's placement bounds) " +
    "is the same number",
    literal !== null &&
        Math.abs(Number(literal[1]) - BALL_RADIUS) < 1e-9,
    literal ? literal[1] : "no BALL_RADIUS literal found");

// ---- B. the pockets, which did not grow ----
//
// B2's band moved from 1.9-2.2 to 1.8-1.9 on 2026-12-07 with the
// second size step (a corner 1.85 balls wide instead of 2.03),
// and to 1.7-1.8 with the third (1.76). The 1.8 guard did its
// job: the third step crossed it as a decision. The owner was
// told corner pots get harder, chose the size, and has wider
// pockets on offer if it plays too tight. 1.7 is the new guard:
// below it a corner is barely a ball and two-thirds, and another
// size step should come with bigger pockets, not instead of them.

const mouth = TABLE_VISUAL.POCKET_MOUTH;
const cornerOpening = mouth * Math.SQRT2;
const sideOpening = 2 * mouth * TABLE_VISUAL.SIDE_POCKET_EXTRA;

check("B1 the pockets were left alone: sensor 0.1375, cushions " +
    "stopping 0.3575 from a corner",
    TABLE.POCKET_RADIUS === 0.1375 && Math.abs(mouth - 0.3575) < 1e-12,
    `${TABLE.POCKET_RADIUS} / ${mouth}`);

check("B2 a corner pocket is about 1.76 balls wide between the " +
    "cushion noses (1.7 to 1.8)",
    cornerOpening / BALL >= 1.7 && cornerOpening / BALL <= 1.8,
    (cornerOpening / BALL).toFixed(3));

check("B3 a side pocket is wider than a corner",
    sideOpening > cornerOpening,
    `${sideOpening.toFixed(3)} vs ${cornerOpening.toFixed(3)}`);

// ---- C. the rack ----

const rack = computeRackPositions();
const back = Math.min(...rack.map((p) => p.z));
const clothBehind = back - BALL_RADIUS + TABLE.PLAY_LENGTH / 2;

check("C1 the rack's back row stays clear of the foot cushion by " +
    "more than a ball",
    clothBehind > BALL,
    `${clothBehind.toFixed(3)} u of cloth behind it`);

let closest = Infinity;

for (let i = 0; i < rack.length; i += 1) {
    for (let j = i + 1; j < rack.length; j += 1) {
        closest = Math.min(closest, Math.hypot(
            rack[i].x - rack[j].x, rack[i].z - rack[j].z));
    }
}

check("C2 no two racked balls overlap",
    rack.length === 15 && closest >= BALL - 1e-9,
    `closest centres ${closest.toFixed(4)} u, ball ${BALL.toFixed(4)} u`);

check("C3 and the apex is still on the foot spot",
    rack.some((p) => p.number === 1 && p.x === 0 && p.z === FOOT_SPOT_Z));

// ---- D. the drawn holes ----

const holes = visualPocketCircles();

check("D1 every drawn pocket hole is wider than a ball",
    holes.length === 6 &&
        holes.every((p) => Math.min(p.rx, p.rz) * 2 > BALL),
    holes.map((p) => (Math.min(p.rx, p.rz) * 2).toFixed(3)).join(" "));

console.log(`\n  ${passed} passed, ${failed} failed\n`);

process.exitCode = failed === 0 ? 0 : 1;
