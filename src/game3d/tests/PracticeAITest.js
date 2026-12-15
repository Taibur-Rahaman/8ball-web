// ============================================================
// THE COMPUTER OPPONENT (2026-12-07)
// ============================================================
//
// PracticeAI plans the computer's shots in a free practice game.
// These checks hold it to what it promises:
//
//   A  pockets: the lines it sends balls along are the ones this
//      engine's pockets really accept, mirror-true on all six
//   B  candidates: a shot is offered only with clear paths, with
//      room for the stroke to wander, and never from a spot the cue
//      ball cannot reach
//   C  plans: the break is legal, the 8 is always called, a ball it
//      aims at is always one the rules allow, it always has a shot
//      even when snookered, and a ball frozen to a cushion is the
//      last it chooses to just hit (pushing it into that cushion does
//      not count as driving it there)
//   D  the hand: a level's errors are as wide as the level says
//   E  ball in hand: the zone, the game's own check, no overlaps
//   F  on the real physics: its plans go in, the levels are in
//      order, and a whole game ends with a winner
//   G  isolation: no network, no wallet, nothing the server loads
//   H  PRO (2026-12-12, Phase 0): shortlist, Monte Carlo rates,
//      Expectimax prefers the safe shot, the hand is exact, and
//      on the real physics it pots at least as often as Hard
//
// ---- CALIBRATION NOTES ----
//
// PracticeAI's numbers were measured on this engine with the same
// ServerPoolSimulation used in F: a rolling ball decelerates at
// about 0.565 units/s² (halved to 0.283 in the 2026-12-14 cloth
// recalibration - see ROLL_DECEL); the windows each pocket accepts
// a ball through were mapped by rolling balls at every approach
// angle and sideways offset; the object ball is thrown about
// 2° times the sine of the cut once rolling, 4° while skidding,
// capped at 2.6° (re-measured 2026-12-15 after BALL_FRICTION
// 0.18 -> 0.06; the old 5°/7° fit belonged to the old friction -
// see throwCompensationDeg and BallBallFrictionTest); a slow ball
// comes off a cushion much wider than it went in, a firm one near
// the mirror angle. F checks that the plans built on those
// numbers pot what they should.
//
// Run: node src/game3d/tests/PracticeAITest.js

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import ServerPoolSimulation from "../../../server/game/ServerPoolSimulation.js";
import { BALL_RADIUS } from "../physics/PhysicsConstants.js";
import { pocketPositions } from "../table/PoolTable.js";
import { SHOT } from "../gameplay/ShotController3D.js";
import { HEAD_STRING_Z, ZONE } from "../game/BallInHandController.js";
import {
    POCKETS,
    pocketLine,
    potCandidates,
    contactShot,
    planShot,
    execute,
    planPlacement,
    describeTable,
    LEVEL_TUNING,
    shortlistCandidates,
    monteCarloScore,
    expectimaxValue,
    planShotPro
} from "../practice/PracticeAI.js";

const R = BALL_RADIUS;
const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "../../..");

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

function seeded(seed) {
    let a = seed >>> 0;
    return () => {
        a = (a + 0x6D2B79F5) >>> 0;
        let t = Math.imul(a ^ (a >>> 15), 1 | a);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

const angleBetween = (a, b) =>
    Math.abs(Math.atan2(a.x * b.z - a.z * b.x, a.x * b.x + a.z * b.z)) * 180 / Math.PI;

/** A table description with balls where they are put. */
function table({ cue, balls, targets = null, eightOn = false, isBreak = false,
    group = "NONE", zone = ZONE.ANYWHERE, ballInHand = false }) {
    return {
        cue,
        balls,
        targets: targets || balls.map((b) => b.number).filter((n) => n !== 8),
        group,
        isBreak,
        eightOn,
        ballInHand,
        zone
    };
}

console.log("\nTHE COMPUTER OPPONENT\n");

// ============================================================
console.log("  -- A. pockets --");
// ============================================================

{
    const positions = pocketPositions();

    check("A1 six pockets, indexed as pocketPositions() - the index a call names",
        POCKETS.length === 6 &&
        POCKETS.every((p, i) => p.index === i &&
            p.x === positions[i].x && p.z === positions[i].z));

    check("A2 corner mouths lie inside the corner point; side mouths on the rail",
        POCKETS.every((p) => p.corner
            ? Math.abs(p.mx) < Math.abs(p.x) && Math.abs(p.mz) < Math.abs(p.z)
            : p.mx === p.x && p.mz === 0));

    // Straight down the diagonal into the top-right corner.
    const corner = POCKETS[5];
    const line = pocketLine(corner, corner.mx - 1.2, corner.mz - 1.2);

    check("A3 a ball on the corner's diagonal is sent straight in, with the measured window",
        line !== null && Math.abs(line.angle) < 1 &&
        Math.abs(line.w - 0.14) < 0.005 &&
        angleBetween({ x: line.dx, z: line.dz }, { x: 1, z: 1 }) < 1,
        line && JSON.stringify(line));

    // Hugging the long rail into the side pocket: far too steep.
    const side = POCKETS[3];
    check("A4 a ball running along a rail into a side pocket gets no line",
        pocketLine(side, 2.25, -1.6) === null);

    // Mirror images of one position give mirror lines.
    const a = pocketLine(POCKETS[5], 1.1, 2.3);
    const b = pocketLine(POCKETS[4], -1.1, 2.3);
    const c = pocketLine(POCKETS[1], 1.1, -2.3);

    check("A5 the six pockets are mirror-true",
        a && b && c &&
        Math.abs(a.w - b.w) < 1e-9 && Math.abs(a.w - c.w) < 1e-9 &&
        Math.abs(a.dx + b.dx) < 1e-9 && Math.abs(a.dz - b.dz) < 1e-9 &&
        Math.abs(a.dx - c.dx) < 1e-9 && Math.abs(a.dz + c.dz) < 1e-9);
}

// ============================================================
console.log("\n  -- B. candidates --");
// ============================================================

{
    // Ball 3 straight in line with the top-right corner, cue behind.
    const corner = POCKETS[5];
    const dir = { x: Math.SQRT1_2, z: Math.SQRT1_2 };
    const object = { number: 3, x: corner.mx - dir.x * 1.0, z: corner.mz - dir.z * 1.0 };
    const cue = { x: object.x - dir.x * 1.2, z: object.z - dir.z * 1.2 };

    const open = potCandidates(table({ cue, balls: [object] }), cue.x, cue.z,
        { sigmaDeg: LEVEL_TUNING.HARD.rankSigmaDeg });
    const straight = open.find((c) => c.pocket === 5);

    check("B1 a straight-in shot is offered, aimed down the line, with a high chance",
        straight && angleBetween(straight.direction, dir) < 0.5 && straight.chance > 0.9,
        straight && `${angleBetween(straight.direction, dir).toFixed(2)}° ${straight.chance.toFixed(2)}`);

    // A ball sitting on the cue ball's path.
    const blocker = { number: 11, x: cue.x + dir.x * 0.6, z: cue.z + dir.z * 0.6 };
    const blocked = potCandidates(table({ cue, balls: [object, blocker], targets: [3] }),
        cue.x, cue.z);

    check("B2 a ball in the cue ball's way removes the shot",
        !blocked.some((c) => c.number === 3 && c.pocket === 5));

    // The rules' measure: square boxes. A ball diagonally off the
    // path, 2R + 0.02 away in a straight line but inside 2R + 0.03
    // along both axes, would be recorded as hit first.
    const along = { x: cue.x + dir.x * 0.6, z: cue.z + dir.z * 0.6 };
    const off = 2 * R + 0.02;
    const diagonal = {
        number: 12,
        // Perpendicular to a 45° path is along (-1, 1)/√2.
        x: along.x - Math.SQRT1_2 * off,
        z: along.z + Math.SQRT1_2 * off
    };
    const boxed = potCandidates(table({ cue, balls: [object, diagonal], targets: [3] }),
        cue.x, cue.z);

    check("B3 a ball the path only just misses removes the shot (room for the stroke to wander)",
        Math.hypot(diagonal.x - along.x, diagonal.z - along.z) > 2 * R &&
        !boxed.some((c) => c.number === 3 && c.pocket === 5));

    // A ball between the object ball and the pocket.
    const inMouth = { number: 13, x: object.x + dir.x * 0.5, z: object.z + dir.z * 0.5 };
    const shut = potCandidates(table({ cue, balls: [object, inMouth], targets: [3] }),
        cue.x, cue.z);

    check("B4 a ball between the object ball and the pocket removes that pocket",
        !shut.some((c) => c.number === 3 && c.pocket === 5));

    // Same line, cue ball much further back: a harder shot.
    const farCue = { x: object.x - dir.x * 3.2, z: object.z - dir.z * 3.2 };
    const far = potCandidates(table({ cue: farCue, balls: [object] }), farCue.x, farCue.z,
        { sigmaDeg: 0.5 }).find((c) => c.pocket === 5);
    const near = potCandidates(table({ cue, balls: [object] }), cue.x, cue.z,
        { sigmaDeg: 0.5 }).find((c) => c.pocket === 5);

    check("B5 a longer shot is scored as less likely than the same shot from close",
        far && near && far.chance < near.chance,
        far && near && `${far.chance.toFixed(2)} < ${near.chance.toFixed(2)}`);

    // A ball sitting in the right side pocket's mouth, the table two
    // computers once played the same no-contact foul on two hundred
    // times: the spot behind it was past the cushion, so the cue
    // ball met the jaw.
    const lim = { x: 2.4 - R, z: 4.8 - R };
    const inJaws = { number: 3, x: 2.385, z: 0.153 };
    const jawCue = { x: 2.167, z: 1.821 };
    const fromJaws = potCandidates(table({ cue: jawCue, balls: [inJaws], targets: [3] }),
        jawCue.x, jawCue.z, { sigmaDeg: 0.2 });
    const reachable = fromJaws.every((c) => {
        const gx = jawCue.x + c.direction.x * c.d1;
        const gz = jawCue.z + c.direction.z * c.d1;
        return Math.abs(gx) <= lim.x + 0.02 && Math.abs(gz) <= lim.z + 0.02;
    });
    const jawContact = contactShot(table({ cue: jawCue, balls: [inJaws], targets: [3] }),
        jawCue.x, jawCue.z);

    check("B6 a ball in a pocket's mouth: no shot asks the cue ball to be behind the cushion",
        reachable && jawContact && jawContact.kind !== "CONTACT",
        `${fromJaws.length} candidates, fallback ${jawContact && jawContact.kind}`);
}

// ============================================================
console.log("\n  -- C. plans --");
// ============================================================

{
    const sim = await ServerPoolSimulation.create();
    const g = sim.gameplay;
    const quiet = (fn) => {
        const log = console.log;
        console.log = () => {};
        try { return fn(); } finally { console.log = log; }
    };

    quiet(() => sim.reset());

    const opening = describeTable(g);
    const brk = planShot(opening, { level: "EASY", random: seeded(1) });
    const apex = opening.balls.reduce((best, b) =>
        Math.hypot(b.x - opening.cue.x, b.z - opening.cue.z) <
        Math.hypot(best.x - opening.cue.x, best.z - opening.cue.z) ? b : best);
    const toApex = {
        x: apex.x - opening.cue.x,
        z: apex.z - opening.cue.z
    };

    check("C1 the break goes at the head ball, hard enough to be a legal break (0.7+)",
        opening.isBreak && brk.kind === "BREAK" &&
        angleBetween(brk.direction, toApex) < 0.5 &&
        Object.values(LEVEL_TUNING).every((t) => t.breakPower >= 0.7));

    // On the 8: only the 8 may be hit.
    const corner = POCKETS[0];
    const eight = { number: 8, x: corner.mx + 0.7, z: corner.mz + 0.7 };
    const onEight = table({
        cue: { x: eight.x + 0.9, z: eight.z + 0.9 },
        balls: [eight],
        targets: [8],
        eightOn: true
    });
    const callPlan = planShot(onEight, { level: "HARD", random: seeded(2) });

    check("C2 on the 8 the pocket it is played into is called",
        callPlan.kind === "POT" && callPlan.number === 8 &&
        callPlan.calledPocket === callPlan.pocket &&
        Number.isInteger(callPlan.calledPocket));

    const notEight = planShot(table({
        cue: { x: eight.x + 0.9, z: eight.z + 0.9 },
        balls: [{ ...eight, number: 4 }]
    }), { level: "HARD", random: seeded(3) });

    // Call-shot (2026-12-08): every shot names its pocket now.
    check("C3 off the 8 the computer still calls a pocket, the one it is playing for",
        Number.isInteger(notEight.calledPocket) && notEight.calledPocket >= 0 && notEight.calledPocket <= 5 &&
        (notEight.kind !== "POT" || notEight.calledPocket === notEight.pocket));

    // Snookered: the only legal ball is behind a wall of others.
    const wall = [];
    for (let i = 0; i < 7; i += 1) {
        wall.push({ number: 9 + i, x: -1.2 + i * (2 * R + 0.06), z: 0.6 });
    }
    const hidden = { number: 2, x: 0, z: -0.4 };
    const snookered = table({
        cue: { x: 0, z: 2.2 },
        balls: [hidden, ...wall],
        targets: [2],
        group: "SOLIDS"
    });
    const escape = planShot(snookered, { level: "HARD", random: seeded(4) });

    check("C4 snookered, it still plays a shot at a ball it may hit",
        ["CONTACT", "KICK", "BLIND"].includes(escape.kind) && escape.number === 2 &&
        Number.isFinite(escape.power) && escape.power >= SHOT.MIN_POWER,
        `${escape.kind} ${escape.number}`);

    const snookeredOnEight = planShot({ ...snookered, balls: [{ ...hidden, number: 8 }, ...wall],
        targets: [8], eightOn: true }, { level: "HARD", random: seeded(5) });

    check("C4b and snookered on the 8 it still names a pocket",
        Number.isInteger(snookeredOnEight.calledPocket));

    // Whatever it plans, the first ball it means to hit is legal.
    const random = seeded(6);
    let legal = true;
    for (let i = 0; i < 30; i += 1) {
        const balls = [];
        for (let n = 1; n <= 15; n += 1) {
            balls.push({ number: n, x: (random() * 2 - 1) * 2.0, z: (random() * 2 - 1) * 4.3 });
        }
        const t = table({
            cue: { x: 0, z: 4.0 },
            balls,
            targets: [9, 10, 11, 12, 13, 14, 15],
            group: "STRIPES"
        });
        const plan = planShot(t, { level: "MEDIUM", random });
        if (plan.number !== undefined && !t.targets.includes(plan.number)) {
            legal = false;
        }
    }
    check("C5 every ball it aims at is one the rules let it hit first", legal);

    // Nothing to pot: just hit a ball it may hit, and get something
    // to a cushion after. Ball 1 is nearer but frozen to the right
    // cushion, straight beyond it; ball 2 is free.
    const limX = 2.4 - R;
    const frozen1 = { number: 1, x: limX, z: 1.0 };
    const free2 = { number: 2, x: -1.2, z: -1.4 };
    const choose = contactShot(table({ cue: { x: 0, z: 1.0 }, balls: [frozen1, free2],
        targets: [1, 2] }), 0, 1.0);

    check("C6 it would sooner hit a free ball than push a frozen one into its cushion",
        choose && choose.kind === "CONTACT" && choose.number === 2,
        choose && `${choose.kind} ${choose.number}`);

    const onlyFrozen = contactShot(table({ cue: { x: 0, z: 1.0 }, balls: [frozen1],
        targets: [1] }), 0, 1.0);
    const offCushion = contactShot(table({ cue: { x: 0, z: 1.0 },
        balls: [{ ...frozen1, x: limX - 0.6 }], targets: [1] }), 0, 1.0);

    check("C6b made to hit the frozen one, it hits it hard enough to come back off and across",
        onlyFrozen && offCushion && onlyFrozen.number === 1 &&
        onlyFrozen.power > offCushion.power + 0.05,
        onlyFrozen && offCushion && `${onlyFrozen.power.toFixed(2)} vs ${offCushion.power.toFixed(2)}`);
}

// ============================================================
console.log("\n  -- D. the hand --");
// ============================================================

{
    const plan = {
        kind: "POT",
        direction: { x: 0, z: -1 },
        power: 0.4,
        englishX: 0,
        englishY: 0,
        calledPocket: null
    };

    const spread = (level) => {
        const random = seeded(77);
        let sum = 0;
        for (let i = 0; i < 400; i += 1) {
            const shot = execute(plan, { level, random });
            sum += angleBetween(shot.direction, plan.direction) ** 2;
        }
        return Math.sqrt(sum / 400);
    };

    const easy = spread("EASY");
    const medium = spread("MEDIUM");
    const hard = spread("HARD");

    check("D1 the same seed plays the same stroke",
        JSON.stringify(execute(plan, { level: "MEDIUM", random: seeded(9) })) ===
        JSON.stringify(execute(plan, { level: "MEDIUM", random: seeded(9) })));

    check("D2 Easy's aim wanders most and Hard's least, Hard's still not zero",
        easy > medium && medium > hard && hard > 0.1 && hard < 0.35,
        `${easy.toFixed(2)}° > ${medium.toFixed(2)}° > ${hard.toFixed(2)}°`);

    const random = seeded(10);
    let inRange = true;
    for (let i = 0; i < 300; i += 1) {
        const p = execute({ ...plan, power: i % 2 ? 0.99 : 0.03 }, { level: "EASY", random }).power;
        if (!(p >= SHOT.MIN_POWER && p <= 1)) inRange = false;
    }
    check("D3 power always stays between the control's minimum and full", inRange);
}

// ============================================================
console.log("\n  -- E. ball in hand --");
// ============================================================

{
    const balls = [
        { number: 1, x: -0.8, z: -1.5 },
        { number: 2, x: 1.1, z: 0.9 },
        { number: 9, x: 0.2, z: 3.1 },
        { number: 10, x: -1.6, z: 3.5 }
    ];

    const kitchen = planPlacement(table({
        cue: { x: 0, z: 0 },
        balls,
        targets: [1, 2],
        zone: ZONE.BEHIND_HEAD_STRING,
        ballInHand: true
    }), { level: "HARD", random: seeded(11) });

    check("E1 behind the head string means behind it",
        kitchen && kitchen.z >= HEAD_STRING_Z, kitchen && JSON.stringify(kitchen));

    const leftOnly = planPlacement(table({
        cue: { x: 0, z: 0 },
        balls,
        targets: [1, 2],
        ballInHand: true
    }), { level: "MEDIUM", random: seeded(12), canPlace: (p) => p.x < 0 });

    check("E2 the game's own placement check has the last word",
        leftOnly && leftOnly.x < 0);

    const spot = planPlacement(table({
        cue: { x: 0, z: 0 },
        balls,
        targets: [1, 2],
        ballInHand: true
    }), { level: "HARD", random: seeded(13) });

    check("E3 the cue ball is never put on top of a ball",
        spot && balls.every((b) => Math.hypot(b.x - spot.x, b.z - spot.z) >= 2 * R));

    check("E4 and from where it is put there is a pot",
        spot && potCandidates(table({ cue: spot, balls, targets: [1, 2] }),
            spot.x, spot.z).length > 0);
}

// ============================================================
console.log("\n  -- F. on the real physics --");
// ============================================================

{
    const sim = await ServerPoolSimulation.create();
    const g = sim.gameplay;
    const quiet = (fn) => {
        const log = console.log;
        console.log = () => {};
        try { return fn(); } finally { console.log = log; }
    };
    const put = (ball, x, z) => {
        ball.stop();
        ball.body.setTranslation({ x, y: R, z }, true);
        ball.stop();
    };

    // ---- F1: one plain straight-in pot ----
    quiet(() => sim.reset());
    {
        const corner = POCKETS[5];
        let i = 0;
        for (const ball of g.rack.objectBalls) {
            if (ball.number === 3) continue;
            put(ball, -2.1 + (i % 2) * 0.35, -4.3 + Math.floor(i / 2) * 0.34);
            i += 1;
        }
        const three = g.rack.objectBalls.find((b) => b.number === 3);
        put(three, corner.mx - 1.0 / Math.SQRT2, corner.mz - 1.0 / Math.SQRT2);
        put(g.rack.cueBall, corner.mx - 2.0 / Math.SQRT2, corner.mz - 2.0 / Math.SQRT2);
        g.rules.state = "OPEN_TABLE";
        g.contacts.rebuildIndex();

        const plan = planShot(describeTable(g), { level: "HARD", random: seeded(14) });
        const result = sim.executeShot(plan.direction, plan.power, plan.englishX,
            plan.englishY, plan.calledPocket);

        check("F1 a planned straight-in shot goes in",
            plan.kind === "POT" && plan.number === 3 && result.accepted &&
            result.result.pocketedBalls.includes(3),
            JSON.stringify(result.result && result.result.pocketedBalls));
    }

    // ---- F2, F3: random layouts ----
    const layoutRandom = seeded(2026);
    const spots = [[-2.4, -4.8], [2.4, -4.8], [-2.4, 0], [2.4, 0], [-2.4, 4.8], [2.4, 4.8]];

    function randomSpot(taken) {
        for (let k = 0; k < 500; k += 1) {
            const x = (layoutRandom() * 2 - 1) * (2.4 - R - 0.05);
            const z = (layoutRandom() * 2 - 1) * (4.8 - R - 0.05);
            if (taken.every((t) => Math.hypot(t.x - x, t.z - z) > 2 * R + 0.05) &&
                spots.every(([px, pz]) => Math.hypot(px - x, pz - z) > 0.45)) {
                return { x, z };
            }
        }
        return null;
    }

    const LAYOUTS = 24;
    const layouts = [];
    for (let n = 0; n < LAYOUTS; n += 1) {
        const taken = [];
        const where = new Map();
        for (const ball of g.rack.balls) {
            const s = randomSpot(taken);
            taken.push(s);
            where.set(ball.number, s);
        }
        layouts.push(where);
    }

    const tally = { PERFECT: [0, 0], EASY: [0, 0], MEDIUM: [0, 0], HARD: [0, 0] };
    const handRandom = seeded(99);

    for (const where of layouts) {
        for (const level of Object.keys(tally)) {
            quiet(() => sim.reset());
            for (const ball of g.rack.balls) {
                const s = where.get(ball.number);
                put(ball, s.x, s.z);
            }
            g.rules.state = "OPEN_TABLE";
            g.contacts.rebuildIndex();

            const plan = planShot(describeTable(g), {
                level: level === "PERFECT" ? "HARD" : level,
                random: handRandom
            });
            if (plan.kind !== "POT") continue;
            const shot = level === "PERFECT" ? plan : execute(plan, { level, random: handRandom });
            const result = sim.executeShot(shot.direction, shot.power, shot.englishX,
                shot.englishY, shot.calledPocket);
            tally[level][1] += 1;
            if (result.accepted && result.result.pocketedBalls.includes(plan.number)) {
                tally[level][0] += 1;
            }
        }
    }

    const rate = (level) => tally[level][0] / Math.max(1, tally[level][1]);

    check(`F2 played exactly as planned, its pots go in (${(rate("PERFECT") * 100).toFixed(0)}% of ${tally.PERFECT[1]})`,
        tally.PERFECT[1] >= LAYOUTS * 0.8 && rate("PERFECT") >= 0.88);

    check(`F3 with each level's hand: Hard ${(rate("HARD") * 100).toFixed(0)}% > ` +
        `Medium ${(rate("MEDIUM") * 100).toFixed(0)}% > Easy ${(rate("EASY") * 100).toFixed(0)}%`,
        rate("HARD") > rate("MEDIUM") && rate("MEDIUM") > rate("EASY") &&
        rate("HARD") >= 0.7 && rate("EASY") <= 0.6);

    // ---- F4: a whole game, the game's own rules ----
    quiet(() => sim.reset());
    const gameRandom = seeded(7);
    let shots = 0;
    let refused = 0;

    while (!g.rules.gameOver && shots < 220) {
        const seat = g.rules.currentPlayerId;
        const level = seat === 1 ? "HARD" : "EASY";
        let t = describeTable(g);
        if (t.ballInHand) {
            const zone = t.zone;
            const spot = planPlacement(t, {
                level,
                random: gameRandom,
                canPlace: (p) => g.ballInHand.canPlaceCueBall(p, zone).valid
            });
            if (!spot || !g.placeCueBall(spot).placed) {
                refused += 1;
                break;
            }
            t = describeTable(g);
        }
        const plan = planShot(t, { level, random: gameRandom });
        const shot = execute(plan, { level, random: gameRandom });
        const result = sim.executeShot(shot.direction, shot.power, shot.englishX,
            shot.englishY, shot.calledPocket);
        shots += 1;
        if (!result.accepted) {
            break;
        }
    }

    check(`F4 Hard against Easy plays a whole game to a winner (${shots} shots)`,
        g.rules.gameOver && [1, 2].includes(g.rules.winner) && refused === 0,
        `gameOver ${g.rules.gameOver} refused ${refused}`);

    sim.dispose();
}

// ============================================================
console.log("\n  -- G. isolation --");
// ============================================================

{
    const dir = path.join(ROOT, "src", "game3d", "practice");
    const files = fs.readdirSync(dir).filter((f) => f.endsWith(".js"));
    const imports = (file) => [...fs.readFileSync(path.join(dir, file), "utf8")
        .matchAll(/^import[^;]*?from\s+"([^"]+)"/gms)].map((m) => m[1]);

    const allowed = /^(\.\/|\.\.\/(table|physics|gameplay|game)\/)/;
    const bad = [];
    for (const file of files) {
        for (const spec of imports(file)) {
            if (!allowed.test(spec)) bad.push(`${file}: ${spec}`);
        }
        const text = fs.readFileSync(path.join(dir, file), "utf8")
            .replace(/\/\/.*$/gm, "").replace(/\/\*[\s\S]*?\*\//g, "");
        for (const word of ["fetch(", "socket", "localStorage", "Wallet", "XMLHttpRequest"]) {
            if (text.includes(word)) bad.push(`${file}: ${word}`);
        }
    }

    check("G1 the practice code reaches only the table, the physics and the rules - " +
        "no network, no wallet, no storage", bad.length === 0, bad.join("; "));

    const serverHits = [];
    (function walk(d) {
        for (const entry of fs.readdirSync(d, { withFileTypes: true })) {
            const full = path.join(d, entry.name);
            if (entry.isDirectory()) {
                if (entry.name !== "node_modules") walk(full);
            } else if (entry.name.endsWith(".js") &&
                /practice\/Practice|practiceLevels/.test(fs.readFileSync(full, "utf8"))) {
                serverHits.push(path.relative(ROOT, full));
            }
        }
    })(path.join(ROOT, "server"));

    // WS5 (2026-12-12): the post-match shot coach is the ONE
    // deliberate exception to "nothing the server runs loads
    // it". The coach runs AFTER a match, on recorded shots,
    // and only asks the PRO solver for the line a player
    // should have used - it never plays, never moves a turn,
    // never touches money. Anything else loading the solver
    // is still a failure, and the coach itself must stay
    // analysis-only (no wallet, no settlement, no database).
    const coachFile = "server/services/ShotCoachService.js";
    const extraHits = serverHits.filter((h) => h !== coachFile);
    const coachText = serverHits.includes(coachFile)
        ? fs.readFileSync(path.join(ROOT, coachFile), "utf8")
            .replace(/\/\/.*$/gm, "").replace(/\/\*[\s\S]*?\*\//g, "")
        : "";

    check("G2 nothing the server runs loads it - except the post-match shot coach (WS5)",
        extraHits.length === 0 && serverHits.length <= 1,
        serverHits.join(", "));
    check("G2b the coach is loaded only by the coach route, never by the match path",
        !/ShotCoachService/.test(fs.readFileSync(path.join(ROOT, "server", "server.js"), "utf8")) &&
        /ShotCoachService/.test(fs.readFileSync(path.join(ROOT, "server", "routes", "replays.routes.js"), "utf8")));
    check("G2c the coach itself touches no wallet, no settlement, no database",
        serverHits.includes(coachFile) &&
        !/WalletService|wallet\.|pgPool|\.query\(|settle|escrow/i.test(coachText),
        "coach loads something it must not");

    check("G3 the level list imports nothing, so the lobby can draw its buttons " +
        "without three.js", imports("practiceLevels.js").length === 0);
}

console.log(`\n  ${passed} passed, ${failed} failed\n`);

// ============================================================
console.log("  -- H. PRO: Monte Carlo + Expectimax (Phase 0) --");
// ============================================================

{
    // Straight-in table, as in B1.
    const corner = POCKETS[5];
    const dir = { x: Math.SQRT1_2, z: Math.SQRT1_2 };
    const object = { number: 3, x: corner.mx - dir.x * 1.0, z: corner.mz - dir.z * 1.0 };
    const cue = { x: object.x - dir.x * 1.2, z: object.z - dir.z * 1.2 };
    const straightTable = table({ cue, balls: [object] });
    const short = shortlistCandidates(straightTable, cue.x, cue.z);

    check("H1 the shortlist holds the best few shots, best first, at most 8",
        short.length >= 1 && short.length <= 8 &&
        short.every((c, i) => i === 0 || short[i - 1].score >= c.score) &&
        short.some((c) => c.number === 3 && c.pocket === 5),
        `${short.length} candidates`);

    const mc = monteCarloScore(straightTable, short[0], { samples: 24, random: seeded(21) });

    check("H2 Monte Carlo rates are sane probabilities, and a straight-in pots almost always",
        mc.samples === 24 && mc.potRate >= 0 && mc.potRate <= 1 &&
        mc.scratchRate >= 0 && mc.scratchRate <= 1 &&
        mc.avgNextBest >= 0 && mc.avgNextBest <= 1 && mc.potRate > 0.8,
        `pot ${mc.potRate.toFixed(2)} scratch ${mc.scratchRate.toFixed(2)} next ${mc.avgNextBest.toFixed(2)}`);

    // Controlled scoring check: same pot rate and position, only
    // the scratch risk differs - Expectimax must prefer the safe one.
    const cand = short[0];
    const safe = expectimaxValue(straightTable, cand,
        { potRate: 0.9, scratchRate: 0, avgNextBest: 0.8 }, 0.3);
    const risky = expectimaxValue(straightTable, cand,
        { potRate: 0.9, scratchRate: 0.9, avgNextBest: 0.8 }, 0.3);

    check("H3 Expectimax prefers the safe shot over the scratch-risky one at the same pot rate",
        safe > risky, `safe ${safe.toFixed(2)} vs risky ${risky.toFixed(2)}`);

    const eightCand = { ...cand, number: 8 };
    const eightRisky = expectimaxValue(straightTable, eightCand,
        { potRate: 0.5, scratchRate: 0, avgNextBest: 0 }, 0.3);
    const eightSafe = expectimaxValue(straightTable, eightCand,
        { potRate: 0.95, scratchRate: 0, avgNextBest: 0 }, 0.3);

    check("H3b on the 8 a risky pot is punished, a near-certain one is not",
        eightSafe > eightRisky, `safe ${eightSafe.toFixed(2)} vs risky ${eightRisky.toFixed(2)}`);

    const proPlan = planShot(straightTable, { level: "PRO", random: seeded(22) });

    check("H4 PRO plans the straight-in pot and reports its Monte Carlo numbers",
        proPlan.kind === "POT" && proPlan.number === 3 && proPlan.pocket === 5 &&
        proPlan.pro && proPlan.pro.potRate > 0.8 && proPlan.pro.samples >= 20,
        JSON.stringify(proPlan.pro));

    const executed1 = execute(proPlan, { level: "PRO", random: seeded(23) });
    const executed2 = execute(proPlan, { level: "PRO", random: seeded(99) });

    check("H5 PRO's hand is exact: no intentional error, whatever the seed",
        JSON.stringify(executed1.direction) === JSON.stringify(executed2.direction) &&
        executed1.power === executed2.power &&
        JSON.stringify(executed1.direction) === JSON.stringify(proPlan.direction),
        `power ${executed1.power} vs ${executed2.power}`);

    // PRO vs Hard on the real physics, same layouts, deterministic
    // hand for PRO (exact) against Hard's error.
    const sim = await ServerPoolSimulation.create();
    const g = sim.gameplay;
    const quiet = (fn) => {
        const log = console.log;
        console.log = () => {};
        try { return fn(); } finally { console.log = log; }
    };
    const put = (ball, x, z) => {
        ball.stop();
        ball.body.setTranslation({ x, y: R, z }, true);
        ball.stop();
    };

    const layoutRandom = seeded(4242);
    const spots = [[-2.4, -4.8], [2.4, -4.8], [-2.4, 0], [2.4, 0], [-2.4, 4.8], [2.4, 4.8]];
    function randomSpot(taken) {
        for (let k = 0; k < 500; k += 1) {
            const x = (layoutRandom() * 2 - 1) * (2.4 - R - 0.05);
            const z = (layoutRandom() * 2 - 1) * (4.8 - R - 0.05);
            if (taken.every((t) => Math.hypot(t.x - x, t.z - z) > 2 * R + 0.05) &&
                spots.every(([px, pz]) => Math.hypot(px - x, pz - z) > 0.45)) {
                return { x, z };
            }
        }
        return null;
    }
    const layouts = [];
    for (let n = 0; n < 8; n += 1) {
        const taken = [];
        const where = new Map();
        for (const ball of g.rack.balls) {
            const s = randomSpot(taken);
            taken.push(s);
            where.set(ball.number, s);
        }
        layouts.push(where);
    }

    const tally = { PRO: [0, 0], HARD: [0, 0] };
    for (const where of layouts) {
        for (const level of Object.keys(tally)) {
            quiet(() => sim.reset());
            for (const ball of g.rack.balls) {
                const s = where.get(ball.number);
                put(ball, s.x, s.z);
            }
            g.rules.state = "OPEN_TABLE";
            g.contacts.rebuildIndex();
            const plan = planShot(describeTable(g), { level, random: seeded(31) });
            if (plan.kind !== "POT") continue;
            const shot = execute(plan, { level, random: seeded(32) });
            const result = sim.executeShot(shot.direction, shot.power, shot.englishX,
                shot.englishY, shot.calledPocket);
            tally[level][1] += 1;
            if (result.accepted && result.result.pocketedBalls.includes(plan.number)) {
                tally[level][0] += 1;
            }
        }
    }
    sim.dispose();

    const rate = (level) => tally[level][0] / Math.max(1, tally[level][1]);
    check(`H6 on the real physics PRO pots at least as often as Hard ` +
        `(PRO ${(rate("PRO") * 100).toFixed(0)}% of ${tally.PRO[1]}, ` +
        `Hard ${(rate("HARD") * 100).toFixed(0)}% of ${tally.HARD[1]})`,
        tally.PRO[1] >= 6 && rate("PRO") >= rate("HARD"));
}

console.log(`\n  ${passed} passed, ${failed} failed\n`);

process.exit(failed === 0 ? 0 : 1);
