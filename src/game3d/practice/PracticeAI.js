import { TABLE, TABLE_VISUAL, pocketPositions } from "../table/PoolTable.js";
import { BALL_RADIUS, CUSHION_RESTITUTION } from "../physics/PhysicsConstants.js";
import { SHOT } from "../gameplay/ShotController3D.js";
import { HEAD_STRING_Z, ZONE } from "../game/BallInHandController.js";
import { PRACTICE_LEVEL, isModelLevel } from "./practiceLevels.js";
import { stylePlannedShot } from "./sentimentShots.js";

export {
    SHOT_STYLE, SPIN_KIND, seededRng, sentimentFromContext,
    styleProbabilities, chooseShotStyle, applyShotStyle
} from "./sentimentShots.js";

// ============================================================
// THE COMPUTER OPPONENT (2026-12-07) - PRACTICE ONLY
// ============================================================
//
// Plans one shot for the computer in a practice game: where to put
// the cue ball when it has ball in hand, then a direction, a power,
// a tip offset and, on the 8, a pocket. It reads a plain description
// of the table and returns numbers. It moves nothing itself:
// PracticeMatch hands the plan to the same controls a person uses,
// and the same physics and rules decide what happens.
//
// ---- WHERE IT CAN NEVER BE ----
//
// Nothing here is imported by the server, by matchmaking or by any
// money path. A practice game has no wallet, no entry and no
// opponent but this, and the table says COMPUTER the whole time. A
// computer posing as a person in a match for money is not something
// this file can be wired into: it has no network at all.
//
// ---- HOW IT AIMS ----
//
// The ghost-ball method. For each ball it may hit and each pocket,
// the object ball must travel from where it lies through the
// pocket's mouth, so the cue ball has to arrive at the "ghost"
// position one ball-width behind it on that line. A shot is kept
// when both paths are clear and the cut is not too thin. Each is
// then scored by how likely it is to go in for this level's hand:
// the angle the cue ball may be off by and still pot the ball,
// against how much this level's aim wanders.
//
// The numbers below were measured on this engine, not borrowed
// from a real table: how far a rolling ball runs, how wide each
// pocket really accepts a ball from each angle, and how much the
// object ball is thrown off line by the contact. See the
// calibration notes in src/game3d/tests/PracticeAITest.js.
//
// ---- HOW IT MISSES ----
//
// On purpose, and by level. Every planned shot is played with a
// random error in its angle and power, drawn from a bell curve
// whose width is the level's. Hard is accurate but not perfect;
// Easy picks worse shots and plays them less well. No level knows
// anything a person at the table could not see.

const R = BALL_RADIUS;
const HALF_W = TABLE.PLAY_WIDTH / 2;
const HALF_L = TABLE.PLAY_LENGTH / 2;

/** How far the mouth's centre sits inside a corner point. */
const CORNER_HALF = TABLE_VISUAL.POCKET_MOUTH / Math.SQRT2;

/** Rolling deceleration of a ball on this cloth, units/s². Measured.
 *
 * Halved 0.565 -> 0.283 on 2026-12-14 with the cloth
 * recalibration (CLOTH_ROLLING_DECEL 0.2 -> 0.1 m/s^2): this
 * figure was measured against the old cloth, and the analytic
 * model has to track the simulation it plans for or every
 * planned shot arrives hot. Scaled by the same factor rather
 * than re-measured; PracticeAITest re-checks planned shots
 * against the real engine.
 */
export const ROLL_DECEL = 0.283;

/** A struck ball rolls at 5/7 of its launch speed once the skid ends. */
const ROLL_SHARE = 5 / 7;

/** Share of the cue ball's speed along the line of centres that the object ball keeps. */
const TRANSFER = 0.95;

/** Cuts thinner than this are never played. */
const MAX_CUT = (78 * Math.PI) / 180;

// ---- A CLEAR PATH, WITH ROOM TO SPARE ----
//
// When this was written the rules took the first ball hit from the
// physics engine's list of contact pairs, built from square
// bounding boxes rather than touching, so a ball passed by a hair
// could be recorded as hit. ContactTracker now counts only a real
// touch (2026-12-07), but the computer still keeps the cue ball's
// box clear of every ball but the one it means to hit, with a
// little to spare: its stroke wanders, and a path that only just
// misses a ball is one it would often not make.
const BOX_MARGIN = 0.03;

/** The same for the object ball, which only has to not collide. */
const OBJECT_TOUCH = 2 * R + 0.005;

const DEG = Math.PI / 180;

// ---- WHAT EACH LEVEL MEANS ----
//
// aimSigmaDeg   how far, one standard deviation, the stroke's angle
//               wanders from the plan
// powerSigma    the same for power, as a share of it
// throw         allows for the object ball being thrown off line
// scratch       looks where the cue ball goes, and avoids a scratch
// position      prefers the shot that leaves a next shot
// rankSigmaDeg  the hand it imagines when choosing between shots
// pick          "best" takes the top score; "loose" draws by score
// thinkMs       how long it looks at the table before it shoots
export const LEVEL_TUNING = Object.freeze({
    [PRACTICE_LEVEL.EASY]: Object.freeze({
        aimSigmaDeg: 1.1,
        powerSigma: 0.22,
        throw: false,
        scratch: false,
        position: false,
        rankSigmaDeg: 0.6,
        pick: "loose",
        thinkMs: Object.freeze([1400, 2200]),
        breakPower: 0.85
    }),
    [PRACTICE_LEVEL.MEDIUM]: Object.freeze({
        aimSigmaDeg: 0.5,
        powerSigma: 0.1,
        throw: true,
        scratch: true,
        position: false,
        rankSigmaDeg: 0.5,
        pick: "best",
        thinkMs: Object.freeze([1100, 1700]),
        breakPower: 0.9
    }),
    [PRACTICE_LEVEL.HARD]: Object.freeze({
        aimSigmaDeg: 0.2,
        powerSigma: 0.05,
        throw: true,
        scratch: true,
        position: true,
        rankSigmaDeg: 0.2,
        pick: "best",
        thinkMs: Object.freeze([800, 1300]),
        breakPower: 0.95
    }),
    // PRO (2026-12-12, Phase 0): no intentional error at all. The
    // hand is exact (execute() below returns the plan unchanged);
    // the 0.2° in rankSigmaDeg is only the uncertainty the Monte
    // Carlo chance node assumes when it replays a shot, not an
    // error the hand adds. Chosen by planShotPro(), not by the
    // scoreCandidates() path, so pick/thinkMs here are for
    // placement and the break only.
    [PRACTICE_LEVEL.PRO]: Object.freeze({
        aimSigmaDeg: 0,
        powerSigma: 0,
        throw: true,
        scratch: true,
        position: true,
        rankSigmaDeg: 0.2,
        pick: "best",
        thinkMs: Object.freeze([1000, 1900]),
        breakPower: 0.95
    }),
    // The three visible computer levels (Step446C, Sir
    // 27 Dec 2026): Easy / Medium / Hard, calibrated to AI
    // win targets 30% / 50% / 70% against an average player
    // (practiceLevels PRACTICE_WIN_TARGET). Shot selection
    // AND the hand separate them, like real players:
    //   Easy   plain scoring, loose pick (often the second
    //          or third ball a person would fancy), no
    //          throw/scratch/position foresight, wide aim
    //          wander, occasional loose stroke, slow look.
    //   Medium plain scoring, best obvious ball, throw and
    //          scratch foresight, no position play, mid
    //          wander.
    //   Hard   depth-2 Monte Carlo/Expectimax planning
    //          (planShotPro, position play, bank/trick
    //          bonus) with a small but real hand error -
    //          strong, never exact. Exact is Pro (hidden).
    // Calibrated with scripts/practice-model-sim.mjs (the
    // analytic full-game sim vs its average-player proxy);
    // measured rates + limits in the Step446C summary.
    // Practice only, free, disclosed computer opponent.
    [PRACTICE_LEVEL.MODEL_EASY]: Object.freeze({
        planning: "plain",
        aimSigmaDeg: 1.45, powerSigma: 0.2, throw: false,
        scratch: false, position: false, rankSigmaDeg: 1.3,
        pick: "loose", thinkMs: Object.freeze([1600, 2600]),
        breakPower: 0.8, breakSigmaDeg: 1.2,
        breakPowerSigma: 0.06,
        looseStrokeChance: 0.12, looseStrokeScale: 2.2
    }),
    [PRACTICE_LEVEL.MODEL_MEDIUM]: Object.freeze({
        planning: "plain",
        aimSigmaDeg: 0.96, powerSigma: 0.11, throw: true,
        scratch: true, position: false, rankSigmaDeg: 0.85,
        pick: "best", thinkMs: Object.freeze([1200, 2000]),
        breakPower: 0.88, breakSigmaDeg: 0.7,
        breakPowerSigma: 0.04
    }),
    [PRACTICE_LEVEL.MODEL_HARD]: Object.freeze({
        planning: "pro",
        aimSigmaDeg: 0.52, powerSigma: 0.05, throw: true,
        scratch: true, position: true, rankSigmaDeg: 0.45,
        pick: "best", thinkMs: Object.freeze([900, 1500]),
        breakPower: 0.95, breakSigmaDeg: 0.35,
        breakPowerSigma: 0.02,
        proSamples: 48, proShortlist: 10
    })
});

export function tuningFor(level, adaptiveSkill = null) {
    if (typeof level === "string" && level.startsWith("ADAPTIVE_")) {
        // Step468: skill 0=Easy hand, 0.5=Medium, 1=Hard,
        // >1 extrapolates toward (never to) exact. Planning
        // turns pro at 0.75. Whole-match value, set between
        // matches by adaptivePractice re-evaluation.
        // Step469: skill -0.5 = One USDT opening warm-up only
        // (very loose, until first human win there).
        // Step488: ceiling/headroom to 1.45. Stops at and
        // below 1.30 are unchanged (the audit mapping -
        // skill 1.15 human ~23%, 1.30 ~9.5% - was measured
        // on them); the 1.45 stop extrapolates the same
        // decay (aim/power/rank/break sigmas roughly halved
        // again) but every sigma stays > 0: the hand is
        // never exact at any adaptive skill.
        const skill = Number.isFinite(adaptiveSkill)
            ? Math.max(-0.5, Math.min(1.45, adaptiveSkill)) : 0.78;
        const stops = [
            [-0.5, { aimSigmaDeg: 2.8, powerSigma: 0.32,
                rankSigmaDeg: 2.2, breakSigmaDeg: 2.0,
                breakPowerSigma: 0.1, breakPower: 0.7,
                proSamples: 16, proShortlist: 4 }],
            [0, LEVEL_TUNING[PRACTICE_LEVEL.MODEL_EASY]],
            [0.5, LEVEL_TUNING[PRACTICE_LEVEL.MODEL_MEDIUM]],
            [1, LEVEL_TUNING[PRACTICE_LEVEL.MODEL_HARD]],
            [1.3, { aimSigmaDeg: 0.14, powerSigma: 0.015,
                rankSigmaDeg: 0.16, breakSigmaDeg: 0.1,
                breakPowerSigma: 0.008, breakPower: 0.97,
                proSamples: 72, proShortlist: 12 }],
            // Step488 ceiling: extrapolated decay, never exact.
            [1.45, { aimSigmaDeg: 0.07, powerSigma: 0.007,
                rankSigmaDeg: 0.09, breakSigmaDeg: 0.05,
                breakPowerSigma: 0.004, breakPower: 0.98,
                proSamples: 88, proShortlist: 14 }]
        ];
        let a = stops[0], b = stops[stops.length - 1];
        for (let i = 0; i < stops.length - 1; i += 1) {
            if (skill >= stops[i][0] && skill <= stops[i + 1][0]) {
                a = stops[i]; b = stops[i + 1]; break;
            }
        }
        const t = (skill - a[0]) / Math.max(1e-9, b[0] - a[0]);
        const mix = (k, d) => {
            const va = Number.isFinite(a[1][k]) ? a[1][k] : d;
            const vb = Number.isFinite(b[1][k]) ? b[1][k] : va;
            return va + (vb - va) * t;
        };
        const hard = LEVEL_TUNING[PRACTICE_LEVEL.MODEL_HARD];
        return Object.freeze({
            planning: skill >= 0.75 ? "pro" : "plain",
            aimSigmaDeg: mix("aimSigmaDeg", 0.9),
            powerSigma: mix("powerSigma", 0.1),
            throw: skill >= 0.25, scratch: skill >= 0.25,
            position: skill >= 0.75,
            rankSigmaDeg: mix("rankSigmaDeg", 0.8),
            pick: skill < 0.25 ? "loose" : "best",
            thinkMs: hard.thinkMs,
            breakPower: mix("breakPower", 0.9),
            breakSigmaDeg: mix("breakSigmaDeg", 0.6),
            breakPowerSigma: mix("breakPowerSigma", 0.03),
            proSamples: Math.round(mix("proSamples", 48)),
            proShortlist: Math.round(mix("proShortlist", 10))
        });
    }
    return LEVEL_TUNING[level] || LEVEL_TUNING[PRACTICE_LEVEL.MEDIUM];
}

// ============================================================
// POCKETS, AS THIS ENGINE ACCEPTS THEM
// ============================================================
//
// Measured by rolling a ball at each kind of pocket from every
// approach angle with every sideways offset and recording which
// went in. For each angle, `w` is half the width of the window
// that pots and `c` is where its centre lies off the line through
// the middle of the mouth. Angles are from the pocket's own axis,
// in the frame of the top-right pockets; the others are mirror
// images, and are mapped into that frame to look them up.

const CORNER_WINDOW = Object.freeze([
    // [|angle| deg, c (for a positive angle), w]
    [0, 0, 0.14],
    [15, -0.06, 0.21],
    [30, -0.06, 0.2],
    [40, -0.015, 0.145],
    [45, 0.045, 0.075],
    [48, 0.045, 0]
]);

const SIDE_WINDOW = Object.freeze([
    [0, 0, 0.21],
    [15, 0.005, 0.205],
    [30, 0.03, 0.175],
    [40, 0.03, 0.14],
    [50, 0.05, 0.1],
    [60, 0.05, 0.065],
    [64, 0.05, 0]
]);

function lerpWindow(table, angleDeg) {

    const a = Math.abs(angleDeg);
    const last = table[table.length - 1];

    if (a >= last[0]) {
        return null;
    }

    for (let i = 1; i < table.length; i += 1) {

        const [a1, c1, w1] = table[i];

        if (a <= a1) {
            const [a0, c0, w0] = table[i - 1];
            const k = (a - a0) / (a1 - a0);
            const c = c0 + (c1 - c0) * k;
            const w = w0 + (w1 - w0) * k;
            return w > 0 ? { c: angleDeg < 0 ? -c : c, w } : null;
        }

    }

    return null;

}

/** The six pockets, in pocketPositions() order: index = the pocket a call names. */
export const POCKETS = Object.freeze(pocketPositions().map((p, index) => {

    const corner = Math.abs(p.z) > 1e-6;
    const sx = Math.sign(p.x) || 1;
    const sz = corner ? Math.sign(p.z) : 1;

    // The pocket's axis, pointing out of the table through it.
    const nx = corner ? sx / Math.SQRT2 : sx;
    const nz = corner ? sz / Math.SQRT2 : 0;

    return Object.freeze({
        index,
        corner,
        x: p.x,
        z: p.z,
        sx,
        sz,
        nx,
        nz,
        // The middle of the mouth, between the cushion tips.
        mx: corner ? p.x - nx * CORNER_HALF : p.x,
        mz: corner ? p.z - nz * CORNER_HALF : 0
    });

}));

/**
 * The line an object ball at (ox, oz) should take into `pocket`,
 * and how much room it has. Null if this engine would not take a
 * ball from there.
 *
 * @returns {{ax, az, dx, dz, dist, w, angle}|null}
 */
export function pocketLine(pocket, ox, oz) {

    let ax = pocket.mx;
    let az = pocket.mz;
    let window = null;
    let dx = 0;
    let dz = 0;
    let angle = 0;

    // The window's centre depends on the approach angle, and the
    // angle on where the line ends: two passes settle it.
    for (let pass = 0; pass < 3; pass += 1) {

        const vx = ax - ox;
        const vz = az - oz;
        const len = Math.hypot(vx, vz);

        if (len < 1e-6) {
            return null;
        }

        dx = vx / len;
        dz = vz / len;

        // Into the top-right frame.
        const cdx = dx * pocket.sx;
        const cdz = dz * pocket.sz;
        const cnx = pocket.corner ? Math.SQRT1_2 : 1;
        const cnz = pocket.corner ? Math.SQRT1_2 : 0;

        // Signed: positive turns the pocket's axis toward +z there.
        angle = Math.atan2(cnx * cdz - cnz * cdx, cnx * cdx + cnz * cdz) / DEG;

        window = lerpWindow(pocket.corner ? CORNER_WINDOW : SIDE_WINDOW, angle);

        if (!window) {
            return null;
        }

        // Offset along the line's own perpendicular, back out of the frame.
        const px = -cdz * window.c;
        const pz = cdx * window.c;

        ax = pocket.mx + px * pocket.sx;
        az = pocket.mz + pz * pocket.sz;

    }

    const dist = Math.hypot(ax - ox, az - oz);

    return { ax, az, dx, dz, dist, w: window.w, angle };

}

// ============================================================
// GEOMETRY
// ============================================================

function segmentDistance(ax, az, bx, bz, px, pz) {

    const dx = bx - ax;
    const dz = bz - az;
    const len2 = dx * dx + dz * dz;

    let t = len2 > 0 ? ((px - ax) * dx + (pz - az) * dz) / len2 : 0;
    t = Math.max(0, Math.min(1, t));

    return Math.hypot(px - (ax + t * dx), pz - (az + t * dz));

}

/** True when no ball but those in `ignore` comes within `clearance` of the segment. */
function pathClear(ax, az, bx, bz, balls, ignore, clearance) {

    for (const ball of balls) {

        if (ignore.has(ball.number)) {
            continue;
        }

        if (segmentDistance(ax, az, bx, bz, ball.x, ball.z) < clearance) {
            return false;
        }

    }

    return true;

}

/** P(a normal draw is below k standard deviations). */
function below(k) {
    return 0.5 * (1 + erf(k / Math.SQRT2));
}

/**
 * The chance that a ball sent from a to b, whose line wanders
 * sideways by `spread` per unit of run, passes every ball not in
 * `ignore` by more than `touch`. 0 when one is in the way already.
 */
function clearChance(ax, az, bx, bz, balls, ignore, touch, spread) {

    const dx = bx - ax;
    const dz = bz - az;
    const len2 = dx * dx + dz * dz;
    const len = Math.sqrt(len2);
    let chance = 1;

    for (const ball of balls) {

        if (ignore.has(ball.number)) {
            continue;
        }

        let t = len2 > 0 ? ((ball.x - ax) * dx + (ball.z - az) * dz) / len2 : 0;
        t = Math.max(0, Math.min(1, t));

        const gap = Math.hypot(ball.x - (ax + t * dx), ball.z - (az + t * dz)) - touch;

        if (gap <= 0) {
            return 0;
        }

        const sideways = Math.max(1e-4, spread * t * len);

        if (gap < 4 * sideways) {
            chance *= below(gap / sideways);
        }

    }

    return chance;

}

/**
 * The least distance, along either axis, between a point moving a
 * -> b and the point p: min over t of max(|dx(t)|, |dz(t)|). The
 * function is convex in t, so its least value is at an end or where
 * the two terms cross.
 */
function boxDistance(ax, az, bx, bz, px, pz) {

    const ux = bx - ax;
    const uz = bz - az;
    const qx = ax - px;
    const qz = az - pz;

    const at = (t) => Math.max(Math.abs(qx + ux * t), Math.abs(qz + uz * t));
    const ts = [0, 1];

    if (ux !== 0) ts.push(-qx / ux);
    if (uz !== 0) ts.push(-qz / uz);
    if (ux - uz !== 0) ts.push(-(qx - qz) / (ux - uz));
    if (ux + uz !== 0) ts.push(-(qx + qz) / (ux + uz));

    let best = Infinity;
    let bestT = 0;

    for (const raw of ts) {
        const t = Math.max(0, Math.min(1, raw));
        const d = at(t);
        if (d < best) {
            best = d;
            bestT = t;
        }
    }

    return { d: best, t: bestT };

}

/**
 * The chance that the cue ball, sent from a to b, reaches b with no
 * ball but those in `ignore` recorded as hit on the way - by the
 * rules' box measure - for a line that wanders by `spread` per unit
 * of run. 0 when one is in the way already.
 */
function cueClearChance(ax, az, bx, bz, balls, ignore, spread,
    margin = BOX_MARGIN) {

    const len = Math.hypot(bx - ax, bz - az);
    let chance = 1;

    for (const ball of balls) {

        if (ignore.has(ball.number)) {
            continue;
        }

        const { d, t } = boxDistance(ax, az, bx, bz, ball.x, ball.z);
        const gap = d - 2 * R - margin;

        if (gap <= 0) {
            return 0;
        }

        const sideways = Math.max(1e-4, spread * t * len);

        if (gap < 4 * sideways) {
            chance *= below(gap / sideways);
        }

    }

    return chance;

}

/**
 * Whether a ball's centre can be at (x, z): inside the cushions.
 * A ball sitting in a pocket's mouth can put the spot the cue ball
 * would have to reach behind the cushion line, where the cue ball
 * meets the jaw instead of the ball (2026-12-07: two computers once
 * played that same shot, a no-contact foul, two hundred times).
 */
function onTable(x, z) {
    return Math.abs(x) <= HALF_W - R + 0.02 && Math.abs(z) <= HALF_L - R + 0.02;
}

/** How far a ball at (x, z) runs along (dx, dz) before it meets a cushion. */
function runToCushion(x, z, dx, dz) {

    const limX = HALF_W - R;
    const limZ = HALF_L - R;
    const tX = dx > 0 ? (limX - x) / dx : dx < 0 ? (-limX - x) / dx : Infinity;
    const tZ = dz > 0 ? (limZ - z) / dz : dz < 0 ? (-limZ - z) / dz : Infinity;

    return Math.max(0, Math.min(tX, tZ));

}

function rotate(x, z, radians) {
    const c = Math.cos(radians);
    const s = Math.sin(radians);
    return { x: x * c - z * s, z: x * s + z * c };
}

function erf(x) {
    // Abramowitz and Stegun 7.1.26; plenty for a score.
    const sign = x < 0 ? -1 : 1;
    const a = Math.abs(x);
    const t = 1 / (1 + 0.3275911 * a);
    const y = 1 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t -
        0.284496736) * t + 0.254829592) * t * Math.exp(-a * a);
    return sign * y;
}

function gaussian(random) {
    // Box-Muller.
    let u = 0;
    while (u === 0) {
        u = random();
    }
    const v = random();
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}

/** Launch speed -> the power control's 0..1.
 *
 * Inverse of ShotController3D.powerToSpeed: p^1.5 since the
 * 2026-12-14 recalibration (was p^2), so the inverse exponent
 * is 2/3. Change both together.
 */
export function powerForSpeed(speed) {

    if (!(speed > SHOT.MIN_SPEED)) {
        return SHOT.MIN_POWER;
    }

    const p = Math.pow(
        (speed - SHOT.MIN_SPEED) / (SHOT.MAX_SPEED - SHOT.MIN_SPEED),
        2 / 3
    );

    return Math.min(1, Math.max(SHOT.MIN_POWER, p));

}

export function speedForPower(power) {
    const p = Math.min(1, Math.max(0, power));
    return SHOT.MIN_SPEED +
        (SHOT.MAX_SPEED - SHOT.MIN_SPEED) * Math.pow(p, 1.5);
}

/** Rolling speed left after `distance`, from a launch at `speed`. */
function speedAfter(speed, distance) {
    const roll = speed * ROLL_SHARE;
    const left = roll * roll - 2 * ROLL_DECEL * distance;
    return left > 0 ? Math.sqrt(left) : 0;
}

/** How far a ball rolls from a launch at `speed`. */
function rollDistance(speed) {
    const roll = speed * ROLL_SHARE;
    return (roll * roll) / (2 * ROLL_DECEL);
}

// ============================================================
// THE TABLE, READ FROM THE GAME
// ============================================================

/**
 * A plain picture of the table for the planner, read from a
 * GameplayScene. Reads only; changes nothing.
 */
export function describeTable(gameplay) {

    const { rack, pockets, rules } = gameplay;
    const cue = rack.cueBall.getPosition();

    const balls = [];

    for (const ball of rack.objectBalls) {

        if (pockets.isPocketed(ball) || pockets.isAnimating(ball)) {
            continue;
        }

        const p = ball.getPosition();
        balls.push({ number: ball.number, x: p.x, z: p.z });

    }

    const onTable = new Set(balls.map((b) => b.number));
    const player = rules.getCurrentPlayer();

    // Sentiment context (2026-12-20): balls remaining per side
    // for the MODEL tiers' shot-style variation. Open table =
    // level score; the streak is tracked by PracticeMatch and
    // merged in there, it is not visible from one snapshot.
    const group = player && player.group ? player.group : "NONE";
    const solidsLeft = balls.filter((b) => b.number < 8).length;
    const stripesLeft = balls.filter((b) => b.number > 8).length;
    const ballsRemaining = group === "SOLIDS" ? solidsLeft
        : group === "STRIPES" ? stripesLeft : 7;
    const oppBallsRemaining = group === "SOLIDS" ? stripesLeft
        : group === "STRIPES" ? solidsLeft : 7;

    return {
        cue: { x: cue.x, z: cue.z },
        balls,
        targets: rules.getValidTargets(player).filter((n) => onTable.has(n)),
        group,
        isBreak: rules.state === "BREAK",
        eightOn: rules.isEightBallAvailable(player),
        ballInHand: Boolean(rules.ballInHand),
        zone: rules.ballInHandZone || ZONE.ANYWHERE,
        ballsRemaining,
        oppBallsRemaining,
        scoreDiff: oppBallsRemaining - ballsRemaining
    };

}

// ============================================================
// ONE SHOT, EVALUATED
// ============================================================

/**
 * Throw compensation in degrees for a cut of `cut` radians with
 * the cue ball travelling `d1` units to contact. Fit measured
 * 2026-12-15 at BALL_FRICTION 0.06 (see the THROW note in
 * potCandidates for the table); exported so BallBallFrictionTest
 * can pin the fit against the engine it plans for. If
 * BALL_FRICTION changes, re-measure and re-fit - do not scale
 * this by eye.
 */
export function throwCompensationDeg(cut, d1) {
    return Math.min(2.6, (d1 < 0.9 ? 4 : 2) * Math.sin(cut));
}

/**
 * Every pot the cue ball at (cx, cz) could try, with its plan and
 * its chance for a hand of `sigmaDeg`. Each target is a ball the
 * rules allow to be hit first.
 */
export function potCandidates(table, cx, cz, options = {}) {

    const {
        sigmaDeg = 0.4,
        throwComp = true,
        targets = table.targets,
        balls = table.balls,
        // Step455G strongest only: exact hand, real-touch
        // contact tracking, so paths may pass closer than
        // the wandering-hand margin other levels need.
        tight = false
    } = options;
    const objectTouch = tight ? 2 * R + 0.002 : OBJECT_TOUCH;
    const cueMargin = tight ? 0.004 : BOX_MARGIN;

    const sigma = Math.max(0.02, sigmaDeg) * DEG;
    const out = [];

    for (const number of targets) {

        const object = balls.find((b) => b.number === number);

        if (!object) {
            continue;
        }

        const ignoreObject = new Set([number]);

        for (const pocket of POCKETS) {

            const line = pocketLine(pocket, object.x, object.z);

            if (!line) {
                continue;
            }

            // The object ball's way to the mouth: nothing in it now.
            if (!pathClear(object.x, object.z, line.ax, line.az, balls,
                ignoreObject, objectTouch)) {
                continue;
            }

            // Where the cue ball has to be at contact.
            let gx = object.x - line.dx * 2 * R;
            let gz = object.z - line.dz * 2 * R;

            let ux = gx - cx;
            let uz = gz - cz;
            let d1 = Math.hypot(ux, uz);

            if (d1 < 1e-6) {
                continue;
            }

            ux /= d1;
            uz /= d1;

            const cosCut = ux * line.dx + uz * line.dz;

            if (cosCut <= Math.cos(MAX_CUT)) {
                continue;
            }

            const cut = Math.acos(Math.min(1, cosCut));

            // ---- THROW ----
            //
            // The contact drags the object ball toward the side the
            // cue ball is moving across. Aim that much the other way.
            //
            // Re-fit 2026-12-15 (Wave 4) after BALL_FRICTION went
            // 0.18 -> 0.06: the old fit (min(6, 7/5 * sin cut)) was
            // measured against the old friction and would now aim
            // every cut shot several degrees past the pocket.
            // Measured throw at mu 0.06, centre-ball strike:
            //
            //   cut                 15°    30°    45°    60°
            //   rolling, 6 u/s      0.51°  1.02°  1.52°  1.99°
            //   rolling, 12 u/s     0.53°  0.82°  0.90°  0.90°
            //   skidding, 6 u/s     1.14°  1.82°  2.20°  2.42°
            //   skidding, 12 u/s    0.70°  2.38°  2.66°  2.87°
            //
            // (rolling = cue ball travelled 2.5u before contact,
            // skidding = 0.5u). The fit below - 2*sin rolling,
            // 4*sin skidding, capped at 2.6° - tracks the slow/
            // medium speeds this planner actually plays at (its
            // planned launch speeds are mostly 5-10 u/s); at
            // 24 u/s real throw falls below the fit, which only
            // makes a hard-hit cut aim a fraction of a degree
            // wide, inside the pocket window.
            if (throwComp && cut > 0.5 * DEG) {

                const throwDeg = throwCompensationDeg(cut, d1);
                const side = Math.sign(line.dx * uz - line.dz * ux) || 1;
                const turned = rotate(line.dx, line.dz, -side * throwDeg * DEG);

                gx = object.x - turned.x * 2 * R;
                gz = object.z - turned.z * 2 * R;
                ux = gx - cx;
                uz = gz - cz;
                d1 = Math.hypot(ux, uz);

                if (d1 < 1e-6) {
                    continue;
                }

                ux /= d1;
                uz /= d1;

            }

            if (!onTable(gx, gz)) {
                continue;
            }

            // ---- THE POWER ----
            //
            // Enough to roll the object ball through the mouth with
            // some to spare, then back to a launch speed.
            const run = line.dist + 0.5 + 0.25 * line.dist;
            const objectSpeed = Math.sqrt(2 * ROLL_DECEL * run) / ROLL_SHARE;
            const contactSpeed = objectSpeed / (Math.max(0.2, Math.cos(cut)) * TRANSFER);
            const launch = Math.max(SHOT.MIN_SPEED,
                Math.sqrt(contactSpeed * contactSpeed + 2 * ROLL_DECEL * d1) / ROLL_SHARE);
            const power = powerForSpeed(launch);

            // ---- THE CHANCE ----
            //
            // The object ball may be off by `w` at the mouth, so by
            // that angle over its run. A cue ball off by δ moves the
            // contact by d1·δ, which turns the object ball by
            // d1·δ / (2R·cos cut). So δ may be 2R·cos(cut)·ε / d1.
            const eps = Math.atan(line.w / Math.max(line.dist, 0.05));
            const reach = Math.max(d1, 3 * R);
            const allowed = (eps * 2 * R * Math.cos(cut)) / reach;
            let chance = erf(allowed / (sigma * Math.SQRT2));

            // And both balls have to get there. The cue ball wanders
            // by the hand's error, and must not be recorded as
            // meeting another ball first; the object ball wanders by
            // that error magnified by the cut, and a little for the
            // throw.
            chance *= cueClearChance(cx, cz, gx, gz, balls,
                ignoreObject, sigma, cueMargin);

            if (chance <= 0) {
                continue;
            }

            const objectSpread = (sigma * reach) / (2 * R * Math.max(0.2, Math.cos(cut))) +
                (throwComp ? 0.4 : 1.5) * DEG;

            chance *= clearChance(object.x, object.z, line.ax, line.az, balls,
                ignoreObject, objectTouch, objectSpread);

            if (chance <= 0) {
                continue;
            }

            if (power > 0.8) {
                chance *= 0.75;
            }

            out.push({
                number,
                pocket: pocket.index,
                direction: { x: ux, z: uz },
                power,
                speed: launch,
                cut,
                d1,
                d2: line.dist,
                objectDir: { x: line.dx, z: line.dz },
                chance
            });

        }

    }

    return out;

}


// ============================================================
// TRICK / BANK SHOTS (2026-12-18, MODEL tiers)
// ============================================================
// Object ball off one cushion into a pocket (mirror method),
// with side spin. Only MODEL MEDIUM/HARD consider these, and
// only via a small value bonus in planShotPro, so a bank is
// taken when its win chance is comparable to the direct pot —
// never as a sacrifice. Practice only, like everything here.
export function bankCandidates(table, cx, cz, options = {}) {
    const { sigmaDeg = 0.1, targets = table.targets,
        balls = table.balls } = options;
    const sigma = Math.max(0.02, sigmaDeg) * DEG;
    const out = [];
    const cushions = [
        { name: "left", axis: "x", at: -(HALF_W - R) },
        { name: "right", axis: "x", at: HALF_W - R },
        { name: "bottom", axis: "z", at: -(HALF_L - R) },
        { name: "top", axis: "z", at: HALF_L - R }
    ];
    for (const number of targets) {
        const object = balls.find((b) => b.number === number);
        if (!object) continue;
        const ignore = new Set([number]);
        for (const pocket of POCKETS) {
            for (const cushion of cushions) {
                // Mirror the pocket mouth across the cushion line.
                const mx = cushion.axis === "x"
                    ? 2 * cushion.at - pocket.mx : pocket.mx;
                const mz = cushion.axis === "z"
                    ? 2 * cushion.at - pocket.mz : pocket.mz;
                let dx = mx - object.x, dz = mz - object.z;
                const dist = Math.hypot(dx, dz);
                if (dist < 0.4) continue;
                dx /= dist; dz /= dist;
                // Bounce point: where the line crosses the cushion.
                const t = cushion.axis === "x"
                    ? (cushion.at - object.x) / (dx || 1e-9)
                    : (cushion.at - object.z) / (dz || 1e-9);
                if (t <= 0.1 || t >= dist) continue;
                const bx = object.x + dx * t, bz = object.z + dz * t;
                if (Math.abs(bx) > HALF_W || Math.abs(bz) > HALF_L) continue;
                // Keep the bounce away from pockets (jaw risk).
                if (POCKETS.some((pk) => Math.hypot(pk.mx - bx, pk.mz - bz) < 0.45)) continue;
                if (!pathClear(object.x, object.z, bx, bz, balls, ignore, OBJECT_TOUCH)) continue;
                if (!pathClear(bx, bz, pocket.mx, pocket.mz, balls, ignore, OBJECT_TOUCH)) continue;
                const gx = object.x - dx * 2 * R, gz = object.z - dz * 2 * R;
                let ux = gx - cx, uz = gz - cz;
                const d1 = Math.hypot(ux, uz);
                if (d1 < 1e-6 || !onTable(gx, gz)) continue;
                ux /= d1; uz /= d1;
                const cosCut = ux * dx + uz * dz;
                // Feasible banks only (live fix): shallow cut and
                // shallow cushion incidence (rebound widens >40deg).
                if (cosCut <= Math.cos(40 * DEG)) continue;
                const normalDot = cushion.axis === "x" ? Math.abs(dx) : Math.abs(dz);
                if (normalDot < Math.cos(38 * DEG)) continue;
                const cut = Math.acos(Math.min(1, cosCut));
                const run = dist + 0.7;
                const objectSpeed = Math.sqrt(2 * ROLL_DECEL * run) / ROLL_SHARE / 0.8;
                const contactSpeed = objectSpeed /
                    (Math.max(0.2, Math.cos(cut)) * TRANSFER);
                const launch = Math.max(SHOT.MIN_SPEED,
                    Math.sqrt(contactSpeed * contactSpeed +
                        2 * ROLL_DECEL * d1) / ROLL_SHARE);
                const eps = Math.atan(0.12 / Math.max(dist, 0.05));
                const allowed = (eps * 2 * R * Math.cos(cut)) /
                    Math.max(d1, 3 * R);
                // Cushion rebound variance: banks are discounted.
                let chance = erf(allowed / (sigma * Math.SQRT2)) * 0.55;
                chance *= cueClearChance(cx, cz, gx, gz, balls, ignore, sigma);
                if (chance <= 0.30) continue;
                out.push({
                    number, pocket: pocket.index,
                    direction: { x: ux, z: uz },
                    power: powerForSpeed(launch), speed: launch,
                    cut, d1, d2: dist,
                    objectDir: { x: dx, z: dz }, chance,
                    trick: "BANK", cushion: cushion.name,
                    bounce: { x: bx, z: bz },
                    englishX: 0
                });
            }
        }
    }
    return out;
}

// ============================================================
// WHERE THE CUE BALL GOES NEXT
// ============================================================
//
// A rough guess, enough to see a scratch coming and to prefer a
// shot that leaves another. After contact a rolling cue ball keeps
// the speed across the line of centres and, from its topspin, gains
// 2/7 of the speed along it; a draw takes some of that back. One
// cushion bounce is followed.

const SCRATCH_RADIUS = 0.17;

export function cueAfter(candidate, englishY = 0) {

    const v1 = speedAfter(candidate.speed, candidate.d1);
    // Kick pots arrive at the ghost off a cushion, not along
    // the launch direction (Step456A).
    const u = candidate.arrivalDir || candidate.direction;
    const { objectDir: d, cut } = candidate;

    // Across the line of centres.
    let tx = u.x - d.x * Math.cos(cut);
    let tz = u.z - d.z * Math.cos(cut);
    const tl = Math.hypot(tx, tz);

    if (tl > 1e-6) {
        tx /= tl;
        tz /= tl;
    } else {
        tx = 0;
        tz = 0;
    }

    const across = v1 * Math.sin(cut);
    const spinLeft = Math.max(0, 1 - candidate.d1 / 3);
    const along = (2 / 7) * v1 * Math.cos(cut) * (1 + 1.3 * englishY * spinLeft);

    let vx = tx * across + d.x * along;
    let vz = tz * across + d.z * along;
    const speed = Math.hypot(vx, vz);

    const start = {
        x: candidate.ghost ? candidate.ghost.x : 0,
        z: candidate.ghost ? candidate.ghost.z : 0
    };

    if (speed < 1e-6) {
        return { points: [start, start], end: start };
    }

    vx /= speed;
    vz /= speed;

    let left = (speed * speed) / (2 * ROLL_DECEL);
    const points = [start];
    let x = start.x;
    let z = start.z;

    for (let bounce = 0; bounce < 2 && left > 1e-3; bounce += 1) {

        const limX = HALF_W - R;
        const limZ = HALF_L - R;

        const tX = vx > 0 ? (limX - x) / vx : vx < 0 ? (-limX - x) / vx : Infinity;
        const tZ = vz > 0 ? (limZ - z) / vz : vz < 0 ? (-limZ - z) / vz : Infinity;
        const hit = Math.min(tX, tZ);

        if (hit >= left) {
            x += vx * left;
            z += vz * left;
            points.push({ x, z });
            left = 0;
            break;
        }

        x += vx * hit;
        z += vz * hit;
        points.push({ x, z });

        if (tX < tZ) {
            vx = -vx;
        } else {
            vz = -vz;
        }

        // A cushion keeps about 80% of the speed: 64% of the run.
        left = (left - hit) * 0.64;

    }

    return { points, end: { x, z } };

}

/** 1 if the path runs over a pocket, 0.4 if it brushes one, else 0. */
function scratchRisk(points) {

    let risk = 0;

    for (let i = 1; i < points.length; i += 1) {

        const a = points[i - 1];
        const b = points[i];

        for (const pocket of POCKETS) {

            const near = Math.min(
                segmentDistance(a.x, a.z, b.x, b.z, pocket.mx, pocket.mz),
                segmentDistance(a.x, a.z, b.x, b.z, pocket.x, pocket.z));

            if (near < SCRATCH_RADIUS) {
                return 1;
            }

            if (near < SCRATCH_RADIUS * 2) {
                risk = Math.max(risk, 0.4);
            }

        }

    }

    return risk;

}

/** The balls this player may aim at after potting `number`. */
function nextTargets(table, number) {

    const SOLIDS = [1, 2, 3, 4, 5, 6, 7];
    const STRIPES = [9, 10, 11, 12, 13, 14, 15];
    const onTable = new Set(table.balls.map((b) => b.number));
    onTable.delete(number);

    if (number === 8) {
        return [];
    }

    const group = table.group === "SOLIDS" || table.group === "STRIPES"
        ? table.group
        : (number < 8 ? "SOLIDS" : "STRIPES");

    const mine = (group === "SOLIDS" ? SOLIDS : STRIPES)
        .filter((n) => onTable.has(n));

    return mine.length > 0 ? mine : (onTable.has(8) ? [8] : []);

}

// ============================================================
// CHOOSING
// ============================================================

/** The candidates, scored for `level`. Each gains `score` and `englishY`. */
function scoreCandidates(table, cx, cz, tuning) {

    const candidates = potCandidates(table, cx, cz, {
        sigmaDeg: tuning.rankSigmaDeg,
        throwComp: tuning.throw
    });

    for (const c of candidates) {

        c.ghost = {
            x: cx + c.direction.x * c.d1,
            z: cz + c.direction.z * c.d1
        };
        c.englishY = 0;
        c.score = c.chance;

        if (!tuning.scratch) {
            continue;
        }

        let after = cueAfter(c, 0);
        let risk = scratchRisk(after.points);

        // A follow into the pocket: try a draw instead.
        if (risk > 0) {
            const drawn = cueAfter(c, -0.6);
            const drawnRisk = scratchRisk(drawn.points);
            if (drawnRisk < risk) {
                c.englishY = -0.6;
                after = drawn;
                risk = drawnRisk;
            }
        }

        c.scratch = risk;
        c.end = after.end;
        c.score = c.chance * (1 - 0.85 * risk);

        if (tuning.position && risk < 1) {

            const rest = {
                ...table,
                balls: table.balls.filter((b) => b.number !== c.number)
            };
            const next = nextTargets(table, c.number);
            let best = 0;

            if (next.length > 0) {
                for (const n of potCandidates(rest, after.end.x, after.end.z, {
                    sigmaDeg: tuning.rankSigmaDeg,
                    throwComp: tuning.throw,
                    targets: next
                })) {
                    best = Math.max(best, n.chance);
                }
            } else {
                best = 1;
            }

            c.next = best;
            c.score = c.chance * (0.6 + 0.4 * best) * (1 - 0.85 * risk);

        }

    }

    return candidates;

}

function pickCandidate(candidates, tuning, random) {

    if (candidates.length === 0) {
        return null;
    }

    const sorted = [...candidates].sort((a, b) => b.score - a.score);

    if (tuning.pick !== "loose") {
        return sorted[0];
    }

    // Easy: draws among the shots, likelier the better they look,
    // and now and then simply takes the one nearest its first idea.
    const pool = sorted.slice(0, 6);
    const weights = pool.map((c) => Math.max(0.02, c.score) ** 1.5);
    const total = weights.reduce((sum, w) => sum + w, 0);
    let roll = random() * total;

    for (let i = 0; i < pool.length; i += 1) {
        roll -= weights[i];
        if (roll <= 0) {
            return pool[i];
        }
    }

    return pool[pool.length - 1];

}

// ============================================================
// PRO (2026-12-12, Phase 0) - MONTE CARLO + DEPTH-2 EXPECTIMAX
// ============================================================
//
// The other levels score a shot once, from its geometry, and look
// one shot ahead at most. PRO replays each shortlisted shot many
// times through the same analytic model the geometry above is
// built on (ghost-ball contact, pocket window, cueAfter for where
// the cue ball ends up), with a small execution error drawn each
// time, and averages what happens. That is the chance node: the
// shot may go in, may miss, may scratch. Then it asks what the
// opponent does best from where the cue ball ends up - the
// depth-2 reply, a max over the opponent's shots, a min for us -
// and picks the shot with the best expected value.
//
// Why not the full physics engine here: ServerPoolSimulation is
// Rapier, it cannot run inside this file without breaking the
// practice isolation (section G of PracticeAITest.js: this file
// reaches only the table, the physics constants and the rules).
// The Monte Carlo below is therefore through the analytic model,
// not a Rapier step; the real-physics check for PRO lives in the
// tests (section H), which play its exact plans on the simulation
// and count the pots. No neural network yet - that is Phase 1/2.

/** Candidates kept for the Expectimax search (task: 5-8). */
export const PRO_SHORTLIST = 6;

/** Noisy replays per candidate (task: 20-50 where feasible). */
export const PRO_MONTE_CARLO_SAMPLES = 24;

/** Execution uncertainty assumed by the chance node, degrees. */
export const PRO_CHANCE_SIGMA_DEG = 0.2;

/** The balls the opponent may aim at after our shot. */
export function opponentTargets(table) {

    const onTable = new Set(table.balls.map((b) => b.number));
    const SOLIDS = [1, 2, 3, 4, 5, 6, 7];
    const STRIPES = [9, 10, 11, 12, 13, 14, 15];

    const ours = table.group === "SOLIDS" ? SOLIDS
        : table.group === "STRIPES" ? STRIPES
        : (table.targets || []).filter((n) => n !== 8);
    const oursAreSolids = ours.length > 0
        ? ours.every((n) => n < 8)
        : (table.targets || []).every((n) => n < 8);

    const theirs = (oursAreSolids ? STRIPES : SOLIDS)
        .filter((n) => onTable.has(n));

    return theirs.length > 0 ? theirs : (onTable.has(8) ? [8] : []);

}

/** The shortlist: the best-scoring candidates, plain-scored. */
export function shortlistCandidates(table, cx, cz, limit = PRO_SHORTLIST,
    { trick = false, sigmaDeg = 0.1 } = {}) {

    const tuning = tuningFor(PRACTICE_LEVEL.PRO);
    const scored = scoreCandidates(table, cx, cz, { ...tuning, position: false });
    if (trick && !(scored[0] && scored[0].score >= 0.35)) {
        for (const c of bankCandidates(table, cx, cz, { sigmaDeg })) {
            c.ghost = { x: cx + c.direction.x * c.d1,
                z: cz + c.direction.z * c.d1 };
            c.englishY = 0.3; // spin-heavy position play
            c.score = c.chance;
            scored.push(c);
        }
    }
    scored.sort((a, b) => b.score - a.score);
    return scored.slice(0, Math.max(1, limit));

}

/**
 * One noisy replay of `candidate` through the analytic model.
 * Returns whether the object ball went in, whether the cue ball
 * scratched, where the cue ball ended, and the best next shot
 * from there if it went in.
 */
export function simulateOneShot(table, candidate, random = Math.random,
    sigmaDeg = PRO_CHANCE_SIGMA_DEG) {

    const object = table.balls.find((b) => b.number === candidate.number);
    const cue = table.cue;

    if (!object) {
        return { potted: false, scratched: false, end: { ...cue }, nextBest: 0 };
    }

    const turned = rotate(candidate.direction.x, candidate.direction.z,
        gaussian(random) * sigmaDeg * DEG);
    const len = Math.hypot(turned.x, turned.z) || 1;
    const dir = { x: turned.x / len, z: turned.z / len };
    const ghost = {
        x: cue.x + dir.x * candidate.d1,
        z: cue.z + dir.z * candidate.d1
    };

    // The line of centres at contact, after the wander.
    let ox = object.x - ghost.x;
    let oz = object.z - ghost.z;
    const oLen = Math.hypot(ox, oz) || 1;
    ox /= oLen;
    oz /= oLen;

    let potted = false;
    if (candidate.trick === "BANK") {
        const d = candidate.objectDir;
        const angle = Math.abs(Math.atan2(ox * d.z - oz * d.x,
            ox * d.x + oz * d.z));
        const eps = Math.atan(0.12 / Math.max(candidate.d2, 0.05));
        potted = angle <= eps;
    } else {
        const line = pocketLine(POCKETS[candidate.pocket], object.x, object.z);
        if (line) {
            const angle = Math.abs(Math.atan2(ox * line.dz - oz * line.dx,
                ox * line.dx + oz * line.dz));
            const eps = Math.atan(line.w / Math.max(line.dist, 0.05));
            potted = angle <= eps;
        }
    }

    const after = cueAfter(
        { ...candidate, direction: dir, ghost },
        candidate.englishY || 0);
    const scratched = scratchRisk(after.points) >= 1;

    let nextBest = 0;

    if (potted) {
        const rest = {
            ...table,
            balls: table.balls.filter((b) => b.number !== candidate.number)
        };
        const next = nextTargets(table, candidate.number);
        if (next.length > 0) {
            for (const n of potCandidates(rest, after.end.x, after.end.z, {
                sigmaDeg: PRO_CHANCE_SIGMA_DEG,
                throwComp: true,
                targets: next
            })) {
                nextBest = Math.max(nextBest, n.chance);
            }
        } else {
            nextBest = 1;
        }
    }

    return { potted, scratched, end: after.end, nextBest };

}

/**
 * Monte Carlo over `samples` replays of one candidate.
 * All rates are 0..1; avgNextBest averages only the trials that
 * potted, and is 0 when none did.
 */
export function monteCarloScore(table, candidate, {
    samples = PRO_MONTE_CARLO_SAMPLES,
    random = Math.random,
    sigmaDeg = PRO_CHANCE_SIGMA_DEG
} = {}) {

    const n = Math.max(1, Math.floor(samples));
    let potted = 0;
    let scratched = 0;
    let nextSum = 0;
    let endX = 0;
    let endZ = 0;

    for (let i = 0; i < n; i += 1) {
        const trial = simulateOneShot(table, candidate, random, sigmaDeg);
        if (trial.potted) {
            potted += 1;
            nextSum += trial.nextBest;
        }
        if (trial.scratched) {
            scratched += 1;
        }
        endX += trial.end.x;
        endZ += trial.end.z;
    }

    return {
        samples: n,
        potRate: potted / n,
        scratchRate: scratched / n,
        avgNextBest: potted > 0 ? nextSum / potted : 0,
        meanEnd: { x: endX / n, z: endZ / n }
    };

}

/** The opponent's best shot from where our cue ball ends up. */
export function opponentBestChance(table, candidate) {

    const after = cueAfter(candidate, candidate.englishY || 0);
    const targets = opponentTargets(table);

    if (targets.length === 0) {
        return 0;
    }

    let best = 0;

    for (const c of potCandidates(table, after.end.x, after.end.z, {
        sigmaDeg: PRO_CHANCE_SIGMA_DEG,
        throwComp: true,
        targets
    })) {
        best = Math.max(best, c.chance);
    }

    return best;

}

/**
 * Depth-2 Expectimax value of one candidate, from its Monte Carlo
 * result and the opponent's best reply. Making the ball and
 * leaving a next shot is good; a miss hands the opponent a shot;
 * a scratch hands them ball in hand, so it is punished hardest.
 * A shot that breaks a cluster out (another ball touching the
 * target) earns a small bonus, and on the 8 a risky pot is
 * punished - losing on the 8 ends the game.
 */
export function expectimaxValue(table, candidate, mc, opponentBest) {

    const object = table.balls.find((b) => b.number === candidate.number);
    let value = mc.potRate * (0.55 + 0.45 * mc.avgNextBest)
        - (1 - mc.potRate) * 0.45 * opponentBest
        - mc.scratchRate * 0.85;

    if (object) {
        const clustered = table.balls.some((b) => b.number !== candidate.number &&
            Math.hypot(b.x - object.x, b.z - object.z) < 3 * R + 0.05);
        if (clustered) {
            value += 0.03 * mc.potRate;
        }
    }

    if (candidate.number === 8 && mc.potRate < 0.85) {
        value -= (0.85 - mc.potRate) * 1.5;
    }

    return value;

}

/**
 * PRO's choice: shortlist, Monte Carlo each, depth-2 reply, pick
 * the best expected value. Returns null when nothing pots.
 */
export function planShotPro(table, {
    random = Math.random,
    samples = PRO_MONTE_CARLO_SAMPLES,
    shortlist = PRO_SHORTLIST,
    potFirst = false,
    trickBonus = 0
} = {}) {

    const { cue } = table;
    const candidates = shortlistCandidates(table, cue.x, cue.z, shortlist,
        { trick: trickBonus > 0 });

    if (candidates.length === 0) {
        return null;
    }

    let best = null;

    for (const candidate of candidates) {
        const mc = monteCarloScore(table, candidate, { samples, random });
        const opponentBest = opponentBestChance(table, candidate);
        const value = (potFirst
            ? mc.potRate * 2 + mc.avgNextBest - mc.scratchRate
            : expectimaxValue(table, candidate, mc, opponentBest)) +
            (candidate.trick ? trickBonus * mc.potRate : 0);
        if (!best || value > best.value) {
            best = { candidate, value, mc, opponentBest };
        }
    }

    return best;

}


// ============================================================
// STRONGEST (Step455G/456A, Sir 28 Dec 2026) - "Human Model"
// ============================================================
//
// The strongest computer, for DISCLOSED PRACTICE ONLY. It is
// reached only when planShot/planPlacement are called with
// strongest:true, which only PracticeMatch (the free
// "Practice vs the computer" game, opponent named COMPUTER)
// passes, and only at level PRO. Every other caller -
// including any bot/matchmaking path that might ask for PRO -
// gets the previous planShotPro behaviour unchanged, and
// Easy/Medium/Hard tuning is untouched (30/50/70 targets).
// It never plays for money and is never labelled human.
//
// Aim: close the game in the visit the table comes to it.
// Every shot is chosen as part of a run-out: candidate pots
// (direct + bank) are expanded over power and follow/draw
// variants, each variant's cue-ball end is scored for the
// next ball, and the best few are rolled out greedily
// through the rest of the group to the 8 (chain probability
// = product of the pot chances along that line, problem /
// clustered balls make the chain fail). When no pot is good
// enough - or the 8 is risky - it plays a searched safety
// instead: contact point, pace and spin chosen to leave the
// opponent the worst shot (distance, rail, snooker), with a
// legal rail after contact and no scratch. The break is a
// searched recipe (slight cut on the apex, full power).
//
// The hand is exact (execute() adds nothing at PRO), but the
// presentation is human: plan.human carries a variable
// think/sweep/hold and a small aim wobble that settles to
// exactly the planned angle before the stroke (PracticeMatch
// consumes it; the final angle/power never move).

/** Model uncertainty assumed when ranking strongest shots. */
export const STRONGEST_SIGMA_DEG = 0.08;

function oppRemainingCount(table) {
    if (Number.isFinite(table.oppBallsRemaining)) {
        return table.oppBallsRemaining;
    }
    return opponentTargets(table).filter((n) => n !== 8).length;
}

function ownTargetsFor(table, balls) {
    const onTable = new Set(balls.map((b) => b.number));
    if (table.group === "SOLIDS" || table.group === "STRIPES") {
        const group = table.group === "SOLIDS"
            ? [1, 2, 3, 4, 5, 6, 7] : [9, 10, 11, 12, 13, 14, 15];
        const mine = group.filter((n) => onTable.has(n));
        return mine.length ? mine : (onTable.has(8) ? [8] : []);
    }
    // Open table: either group, never the 8 first.
    return balls.filter((b) => b.number !== 8).map((b) => b.number);
}

function nextTargetsFrom(table, ballsAfter, potted) {
    const onTable = new Set(ballsAfter.map((b) => b.number));
    if (potted === 8) return [];
    const groupName = table.group === "SOLIDS" ||
            table.group === "STRIPES" ? table.group
        : (potted < 8 ? "SOLIDS" : "STRIPES");
    const group = groupName === "SOLIDS"
        ? [1, 2, 3, 4, 5, 6, 7] : [9, 10, 11, 12, 13, 14, 15];
    const mine = group.filter((n) => onTable.has(n));
    return mine.length ? mine : (onTable.has(8) ? [8] : []);
}

/** Where a ball rolling at post-contact `speed` ends up. */
function rollPath(x, z, dx, dz, speed) {
    let vx = dx;
    let vz = dz;
    let left = (speed * speed) / (2 * ROLL_DECEL);
    const points = [{ x, z }];
    let px = x;
    let pz = z;
    let rails = 0;
    for (let bounce = 0; bounce < 3 && left > 1e-3; bounce += 1) {
        const limX = HALF_W - R;
        const limZ = HALF_L - R;
        const tX = vx > 0 ? (limX - px) / vx
            : vx < 0 ? (-limX - px) / vx : Infinity;
        const tZ = vz > 0 ? (limZ - pz) / vz
            : vz < 0 ? (-limZ - pz) / vz : Infinity;
        const hit = Math.min(tX, tZ);
        if (hit >= left) {
            px += vx * left;
            pz += vz * left;
            points.push({ x: px, z: pz });
            left = 0;
            break;
        }
        px += vx * hit;
        pz += vz * hit;
        points.push({ x: px, z: pz });
        rails += 1;
        if (tX < tZ) vx = -vx; else vz = -vz;
        left = (left - hit) * 0.64;
    }
    return { points, end: { x: px, z: pz }, rails };
}

function railGap(x, z) {
    return Math.min(HALF_W - R - Math.abs(x),
        HALF_L - R - Math.abs(z));
}

/**
 * Step457A collision-aware cue finish: the modelled cue path
 * used to run straight through other balls, so the planned
 * finish (and the whole chain built on it) was fiction
 * whenever position play crossed the pack - exactly where
 * run-outs died. Walk the path, stop the cue ball at the
 * first ball it would meet (deflecting a little across the
 * line of centres), and push that ball on along the cue
 * direction by a share of the remaining run. A clustered
 * own ball pushed into the open is a modelled break-out:
 * the chain then sees the freed ball, not the old cluster.
 */
function modelCueCollision(points, ballsAfter, next) {
    let travelled = 0;
    const total = points.reduce((sum, pt, i) =>
        i ? sum + Math.hypot(pt.x - points[i - 1].x,
            pt.z - points[i - 1].z) : sum, 0);
    for (let i = 1; i < points.length; i += 1) {
        const a = points[i - 1];
        const c = points[i];
        const segLen = Math.hypot(c.x - a.x, c.z - a.z);
        if (segLen < 1e-9) continue;
        const ux = (c.x - a.x) / segLen;
        const uz = (c.z - a.z) / segLen;
        let hit = null;
        for (const b of ballsAfter) {
            const relX = b.x - a.x;
            const relZ = b.z - a.z;
            const along = relX * ux + relZ * uz;
            if (along < 0 || along > segLen) continue;
            const perp = Math.abs(relX * uz - relZ * ux);
            if (perp >= 2 * R) continue;
            const contact = along -
                Math.sqrt(Math.max(0, (2 * R) ** 2 - perp ** 2));
            if (contact < 0) continue;
            if (!hit || contact < hit.contact) {
                hit = { ball: b, contact };
            }
        }
        if (!hit) { travelled += segLen; continue; }
        const remaining = Math.max(0,
            total - travelled - hit.contact);
        const cueEnd = {
            x: a.x + ux * hit.contact - uz * 0.4 * R,
            z: a.z + uz * hit.contact + ux * 0.4 * R
        };
        // The struck ball takes most of the remaining run;
        // neighbours in a cluster get nudged apart too.
        const push = Math.min(1.6, remaining * 0.75);
        const clustered = ballsAfter.some((o) =>
            o.number !== hit.ball.number &&
            Math.hypot(o.x - hit.ball.x,
                o.z - hit.ball.z) < 3 * R + 0.05);
        const modelled = ballsAfter.map((b) => {
            if (b.number === hit.ball.number) {
                return { ...b,
                    x: Math.max(-(HALF_W - R), Math.min(HALF_W - R,
                        b.x + ux * push)),
                    z: Math.max(-(HALF_L - R), Math.min(HALF_L - R,
                        b.z + uz * push)) };
            }
            const d = Math.hypot(b.x - hit.ball.x,
                b.z - hit.ball.z);
            if (clustered && d < 3.5 * R && d > 1e-6) {
                const nudge = Math.min(0.35, push * 0.3);
                return { ...b,
                    x: Math.max(-(HALF_W - R), Math.min(HALF_W - R,
                        b.x + ((b.x - hit.ball.x) / d) * nudge)),
                    z: Math.max(-(HALF_L - R), Math.min(HALF_L - R,
                        b.z + ((b.z - hit.ball.z) / d) * nudge)) };
            }
            return b;
        });
        const ownCluster = clustered &&
            next.includes(hit.ball.number);
        return { end: cueEnd, ballsAfter: modelled,
            hitBall: hit.ball.number, clustered,
            breakout: ownCluster
                ? 0.03 + 0.03 * Math.min(1, push / 0.8)
                : 0,
            collision: ownCluster ? 0.04 : 0.1 };
    }
    return { end: points[points.length - 1],
        ballsAfter, hitBall: null, clustered: false,
        breakout: 0, collision: 0 };
}

/**
 * Power/spin variants of one pot candidate, each scored for
 * where the cue ball finishes and the next shot from there.
 */
function strongestVariants(table, balls, cx, cz, candidate,
    { light = false } = {}) {
    const ghost = candidate.ghost ? { ...candidate.ghost } : {
        x: cx + candidate.direction.x * candidate.d1,
        z: cz + candidate.direction.z * candidate.d1
    };
    const ballsAfter = balls.filter((b) => b.number !== candidate.number);
    const next = nextTargetsFrom(table, ballsAfter, candidate.number);
    // Measured on the real physics (Step455G diag): soft
    // power + extreme draw fouls (miscue / no contact), so
    // draw variants keep extra pace and spin stays in the
    // range the engine strikes cleanly. Step457A adds a
    // softer pace rung (position play often wants the cue
    // ball to die near the next ball, and every old variant
    // only added pace): the soft rung is skipped when the
    // object ball would not reach the pocket with margin,
    // and its pot chance is discounted honestly. Side spin
    // (englishX) is deliberately not a variant: measured
    // cushion response in this engine is asymmetric
    // (CushionEnglish: +1 moves rebound 4.4deg, -1 ~0), so
    // planning position on it would be fiction.
    const scales = light ? [0.96, 1, 1.18, 1.36]
        : [0.95, 1, 1.12, 1.26, 1.42];
    const spins = candidate.trick ? [0] // bank/combo: centre ball
        : candidate.cut > 50 * DEG
        ? [-0.25, 0, 0.3]
        : (light ? [-0.3, 0, 0.35]
            : [-0.35, -0.15, 0, 0.2, 0.4]);
    // Softest scale whose object ball still arrives: planned
    // run is d2 + 0.5 + 0.25*d2; require d2 + 0.2 of it.
    const d2 = candidate.d2 || 1;
    const minScale = Math.sqrt((d2 + 0.2) / (1.25 * d2 + 0.5));
    const out = [];
    for (const scale of scales) {
        if (scale < minScale) continue;
        const speed = candidate.speed * scale;
        const potChance = Math.min(0.999, candidate.chance *
            (scale > 1.3 ? 0.93 : scale > 1.18 ? 0.96
                : scale > 1.08 ? 0.98 : scale < 1 ? 0.94 : 1));
        for (const englishY of spins) {
            if (englishY < -0.2 && scale < 1.1) continue;
            const variant = { ...candidate, speed,
                power: powerForSpeed(speed), englishY, englishX: 0,
                ghost, potChance };
            const after = cueAfter(variant, englishY);
            const risk = scratchRisk(after.points);
            if (risk >= 1) continue;
            // Step457A: finish where the cue ball would
            // really stop (first ball met), with that ball
            // pushed on - break-outs are modelled, not
            // just bonused.
            const modelled = modelCueCollision(
                after.points, ballsAfter, next);
            variant.end = modelled.end;
            variant.ballsAfter = modelled.ballsAfter;
            variant.hitBall = modelled.hitBall;
            variant.breakout = modelled.breakout;
            variant.collision = modelled.collision;
            variant.scratch = risk;
            variant.nextBest = 0; // filled in stage two below
            const gap = railGap(variant.end.x, variant.end.z);
            variant.railPenalty = gap < 0.16 ? 0.08 : 0;
            const nearestNext = next.length
                ? Math.min(...variant.ballsAfter
                    .filter((b) => next.includes(b.number))
                    .map((b) => Math.hypot(b.x - variant.end.x,
                        b.z - variant.end.z)))
                : 1.2;
            variant.preScore = potChance - 0.3 * risk -
                variant.railPenalty + variant.breakout -
                variant.collision -
                0.06 * Math.abs(nearestNext - 1.2);
            out.push(variant);
        }
    }
    // Stage two: exact next-ball chance only for the most
    // promising finishes (planning stays phone-fast). The
    // next ball is judged on the modelled table (pushed
    // balls moved), so a break-out line scores the freed
    // ball it creates.
    out.sort((a, b) => b.preScore - a.preScore);
    const kept = out.slice(0, light ? 6 : 8);
    for (const variant of kept) {
        if (next.length === 0) {
            variant.nextBest = 1;
        } else {
            const rest = { ...table, balls: variant.ballsAfter };
            for (const n of potCandidates(rest,
                variant.end.x, variant.end.z, {
                    sigmaDeg: STRONGEST_SIGMA_DEG,
                    throwComp: true, targets: next,
                    balls: variant.ballsAfter, tight: true
                })) {
                variant.nextBest = Math.max(
                    variant.nextBest, n.chance);
            }
        }
        variant.score1 = variant.potChance *
            (0.42 + 0.58 * variant.nextBest) -
            0.3 * variant.scratch - variant.railPenalty +
            variant.breakout - (variant.collision || 0);
    }
    kept.sort((a, b) => b.score1 - a.score1);
    return kept;
}

/**
 * Greedy run-out rollout from a cue position: repeatedly take
 * the best pot+position variant, multiply the pot chances.
 * Returns the probability of clearing `targets` then the 8
 * in this visit along that line (0 when the line dies).
 */
function chainProbability(table, balls, cuePos, targets,
        depth = 0, budget = { n: 85 }) {
    if (targets.length === 0) return 1;
    if (depth > 9) return 0;
    const rest = { ...table, balls };
    let candidates = potCandidates(rest, cuePos.x, cuePos.z, {
        sigmaDeg: STRONGEST_SIGMA_DEG, throwComp: true,
        targets, balls, tight: true
    });
    // Step457A problem-ball trick shots: a target with no
    // makeable direct pot gets bank/combo/kick candidates
    // even when another ball is easy - clearing the problem
    // ball while insurance balls remain is how a visit
    // becomes a run-out, and the old gate (tricks only when
    // nothing direct was good) hid those lines from the
    // chain entirely.
    const problem = targets.filter((n) =>
        !candidates.some((c) => c.number === n &&
            c.chance >= 0.35));
    if (problem.length) {
        candidates = candidates.concat(bankCandidates(rest,
            cuePos.x, cuePos.z, {
                sigmaDeg: 0.05, targets: problem, balls
            }).filter((c) => c.chance >= 0.55));
        candidates = candidates.concat(comboCandidates(rest,
            cuePos.x, cuePos.z, { targets: problem, balls }));
        candidates = candidates.concat(kickPotCandidates(rest,
            cuePos.x, cuePos.z,
            { targets: problem, balls })
            .filter((c) => c.chance >= 0.23));
    } else if (!candidates.some((c) => c.chance > 0.6)) {
        candidates = candidates.concat(bankCandidates(rest,
            cuePos.x, cuePos.z, {
                sigmaDeg: 0.05, targets, balls
            }).filter((c) => c.chance >= 0.55));
        candidates = candidates.concat(comboCandidates(rest,
            cuePos.x, cuePos.z, { targets, balls }));
    }
    if (candidates.length === 0) return 0;
    candidates.sort((a, b) => b.chance - a.chance);
    // Diverse shortlist: at most two pockets per ball.
    const perBall = new Map();
    const short = [];
    for (const c of candidates) {
        const seen = perBall.get(c.number) || 0;
        if (seen >= 2) continue;
        perBall.set(c.number, seen + 1);
        short.push(c);
        if (short.length >= 6) break;
    }
    // Step456A branching rollout: the old greedy line took
    // only the best one-shot score, so a slightly worse pot
    // that opened the whole table (or cleared the clustered
    // problem ball first) was invisible. Now the top few
    // distinct variants are each rolled out and the best
    // full chain wins, under a node budget so planning
    // stays phone-fast.
    const variants = [];
    for (const c of short) {
        variants.push(...strongestVariants(table, balls,
            cuePos.x, cuePos.z, c, { light: true }).slice(0, 2));
    }
    if (variants.length === 0) return 0;
    variants.sort((a, b) => b.score1 - a.score1);
    const seenLine = new Set();
    const lines = [];
    for (const v of variants) {
        const key = `${v.number}:${v.pocket}`;
        if (seenLine.has(key)) continue;
        seenLine.add(key);
        lines.push(v);
        if (lines.length >= (depth === 0 ? 3 : 2)) break;
    }
    let bestChain = 0;
    for (const variant of lines) {
        if (budget.n-- <= 0) break;
        // Modelled table: balls the cue ball would push
        // (break-out) are already moved (Step457A).
        const ballsAfter = variant.ballsAfter || balls.filter(
            (b) => b.number !== variant.number);
        const next = nextTargetsFrom(table, ballsAfter,
            variant.number);
        const chain = next.length === 0 ? variant.potChance
            : variant.potChance * chainProbability(
                table, ballsAfter, variant.end, next,
                depth + 1, budget);
        if (chain > bestChain) bestChain = chain;
    }
    return bestChain;
}

/** The opponent's best pot chance from a cue position. */
function opponentBestFrom(table, balls, cuePos) {
    const onTable = new Set(balls.map((b) => b.number));
    let targets;
    if (table.group === "SOLIDS" || table.group === "STRIPES") {
        targets = opponentTargets({ ...table, balls })
            .filter((n) => onTable.has(n));
    } else {
        targets = balls.filter((b) => b.number !== 8)
            .map((b) => b.number);
    }
    if (targets.length === 0) return 0;
    let best = 0;
    for (const c of potCandidates({ ...table, balls },
        cuePos.x, cuePos.z, {
            sigmaDeg: 0.45, throwComp: true, targets, balls
        })) {
        best = Math.max(best, c.chance);
    }
    return best;
}


/**
 * Combination candidates: legal ball A into own ball B into
 * a pocket, for when B (or every ball) is blocked direct.
 * Candidate number is B (the ball potted); A stays.
 */
export function comboCandidates(table, cx, cz, { targets, balls }) {
    const out = [];
    const own = balls.filter((b) => targets.includes(b.number) &&
        (b.number !== 8 || table.eightOn));
    // Step457A: the via ball is any own-group ball, not only
    // a passed target - callers pass problem balls as
    // targets, and restricting the via ball to that list
    // made every problem-ball combo impossible.
    const via = balls.filter((b) =>
        ownTargetsFor(table, balls).includes(b.number) &&
        b.number !== 8);
    for (const bBall of own) {
        for (const pocket of POCKETS) {
            const line = pocketLine(pocket, bBall.x, bBall.z);
            if (!line) continue;
            const ghostB = {
                x: bBall.x - line.dx * 2 * R,
                z: bBall.z - line.dz * 2 * R
            };
            for (const aBall of via) {
                if (aBall.number === bBall.number) continue;
                let dx = ghostB.x - aBall.x;
                let dz = ghostB.z - aBall.z;
                const dAB = Math.hypot(dx, dz);
                if (dAB < 0.05 || dAB > 2.2) continue;
                dx /= dAB;
                dz /= dAB;
                if (dx * line.dx + dz * line.dz <
                        Math.cos(55 * DEG)) continue;
                const ghostA = {
                    x: aBall.x - dx * 2 * R,
                    z: aBall.z - dz * 2 * R
                };
                if (!onTable(ghostA.x, ghostA.z)) continue;
                let ux = ghostA.x - cx;
                let uz = ghostA.z - cz;
                const d1 = Math.hypot(ux, uz);
                if (d1 < 1e-6) continue;
                ux /= d1;
                uz /= d1;
                const cosCut = ux * dx + uz * dz;
                if (cosCut <= Math.cos(60 * DEG)) continue;
                const ignoreA = new Set([aBall.number]);
                const ignoreB = new Set([bBall.number]);
                if (cueClearChance(cx, cz, ghostA.x, ghostA.z,
                        balls, ignoreA, 0.02 * DEG) <= 0) continue;
                if (!pathClear(aBall.x, aBall.z, ghostB.x, ghostB.z,
                        balls, new Set([aBall.number, bBall.number]),
                        OBJECT_TOUCH)) continue;
                if (!pathClear(bBall.x, bBall.z, line.ax, line.az,
                        balls, ignoreB, OBJECT_TOUCH)) continue;
                const cut = Math.acos(Math.min(1, cosCut));
                const run = dAB + line.dist + 0.8;
                const objectSpeed = Math.sqrt(
                    2 * ROLL_DECEL * run) / ROLL_SHARE / 0.75;
                const contactSpeed = objectSpeed /
                    (Math.max(0.25, cosCut) * TRANSFER);
                const launch = Math.max(SHOT.MIN_SPEED,
                    Math.sqrt(contactSpeed * contactSpeed +
                        2 * ROLL_DECEL * d1) / ROLL_SHARE);
                // Two contacts magnify error: honest discount.
                const eps = Math.atan(line.w /
                    Math.max(line.dist + dAB, 0.05));
                const allowed = (eps * 2 * R * cosCut) /
                    Math.max(d1, 3 * R);
                const chance = erf(allowed /
                    (STRONGEST_SIGMA_DEG * DEG * Math.SQRT2)) * 0.38;
                if (chance < 0.25) continue;
                out.push({
                    number: bBall.number,
                    pocket: pocket.index,
                    direction: { x: ux, z: uz },
                    power: powerForSpeed(launch),
                    speed: launch,
                    cut, d1, d2: dAB + line.dist,
                    objectDir: { x: dx, z: dz },
                    chance,
                    trick: "COMBO",
                    comboVia: aBall.number
                });
            }
        }
    }
    return out;
}


/**
 * Kick-pot candidates (Step456A): cue ball off one cushion
 * into a legal ball that is blocked direct, potting it.
 * Mirror method on the ghost position; both legs and the
 * object path checked clear, cut kept makeable, chance
 * discounted for cushion rebound variance. Only considered
 * when no direct pot is good (same gate as banks/combos),
 * so a kick never replaces a makeable direct ball.
 */
export function kickPotCandidates(table, cx, cz, { targets, balls }) {
    // (Callers pass only balls with no makeable direct pot,
    // which keeps this search phone-fast.)
    const out = [];
    const cushions = [
        { name: "left", axis: "x", at: -(HALF_W - R) },
        { name: "right", axis: "x", at: HALF_W - R },
        { name: "bottom", axis: "z", at: -(HALF_L - R) },
        { name: "top", axis: "z", at: HALF_L - R }
    ];
    for (const number of targets) {
        const object = balls.find((b) => b.number === number);
        if (!object) continue;
        const ignore = new Set([number]);
        for (const pocket of POCKETS) {
            const line = pocketLine(pocket, object.x, object.z);
            if (!line) continue;
            if (!pathClear(object.x, object.z, line.ax, line.az,
                    balls, ignore, 2 * R + 0.002)) continue;
            const ghost = {
                x: object.x - line.dx * 2 * R,
                z: object.z - line.dz * 2 * R
            };
            if (!onTable(ghost.x, ghost.z)) continue;
            for (const cushion of cushions) {
                // Rebound solve (Step456A calibration): this
                // engine's cushions do not mirror a slow ball
                // (tan(out) ~ k*tan(in), k from reboundFactor,
                // firm pace needed - see KICK_SPEED below).
                // First mirror version potted 0/4 with 3 fouls
                // on real physics; bounce point is solved
                // with k like strongestKickSafety, and the
                // launch is firm enough to reach the cushion
                // at KICK_SPEED.
                const a = cushion.axis === "x"
                    ? Math.abs(cushion.at - cx)
                    : Math.abs(cushion.at - cz);
                const b = cushion.axis === "x"
                    ? Math.abs(cushion.at - ghost.x)
                    : Math.abs(cushion.at - ghost.z);
                if (a < 0.05 || b < 0.05) continue;
                const cAlong = cushion.axis === "x" ? cz : cx;
                const tAlong = cushion.axis === "x"
                    ? ghost.z : ghost.x;
                let k = 1.05;
                let h = 0;
                for (let pass = 0; pass < 2; pass += 1) {
                    h = (tAlong + ((k * b) / a) * cAlong) /
                        (1 + (k * b) / a);
                    k = reboundFactor(
                        Math.atan2(Math.abs(h - cAlong), a));
                }
                const bx = cushion.axis === "x" ? cushion.at : h;
                const bz = cushion.axis === "z" ? cushion.at : h;
                if (Math.abs(bx) > HALF_W - R + 0.01 ||
                        Math.abs(bz) > HALF_L - R + 0.01) continue;
                if (POCKETS.some((pk) =>
                        Math.hypot(pk.mx - bx, pk.mz - bz) < 0.4)) {
                    continue;
                }
                let ux = bx - cx;
                let uz = bz - cz;
                const leg1 = Math.hypot(ux, uz);
                if (leg1 < 0.15) continue;
                ux /= leg1; uz /= leg1;
                let ax = ghost.x - bx;
                let az = ghost.z - bz;
                const leg2 = Math.hypot(ax, az);
                if (leg2 < 0.1) continue;
                ax /= leg2; az /= leg2;
                const total = leg1 + leg2;
                const cosCut = ax * line.dx + az * line.dz;
                if (cosCut <= Math.cos(50 * DEG)) continue;
                const normalDot = cushion.axis === "x"
                    ? Math.abs(ux) : Math.abs(uz);
                if (normalDot < Math.cos(45 * DEG)) continue;
                if (!pathClear(cx, cz, bx, bz, balls,
                        new Set(), 2 * R)) continue;
                if (!pathClear(bx, bz, ghost.x, ghost.z, balls,
                        ignore, 2 * R)) continue;
                const cut = Math.acos(Math.min(1, cosCut));
                const run = line.dist + 0.5 + 0.25 * line.dist;
                const objectSpeed =
                    Math.sqrt(2 * ROLL_DECEL * run) / ROLL_SHARE;
                const contactSpeed = objectSpeed /
                    (Math.max(0.25, cosCut) * TRANSFER);
                const potLaunch = Math.sqrt(
                    (contactSpeed / 0.8) ** 2 +
                    2 * ROLL_DECEL * total) / ROLL_SHARE;
                const firmLaunch = Math.sqrt(
                    KICK_SPEED * KICK_SPEED +
                    2 * ROLL_DECEL * leg1) / ROLL_SHARE;
                const launch = Math.max(SHOT.MIN_SPEED,
                    potLaunch, firmLaunch);
                // A kick that needs a blast is not a pot
                // attempt, it is a foul/scratch lottery.
                if (powerForSpeed(launch) > 0.72) continue;
                const eps = Math.atan(line.w /
                    Math.max(line.dist, 0.05));
                const allowed = (eps * 2 * R * cosCut) /
                    Math.max(total, 3 * R);
                // Honest discount: cushion rebound variance
                // measured on real physics (Step456A kick
                // calibration in the summary).
                // Calibrated Step456A: 5/22 potted, 3/22
                // fouls on real physics at mean analytic
                // 0.32, so the discount lands near measured.
                const chance = Math.min(0.34,
                    erf(allowed / (STRONGEST_SIGMA_DEG * DEG *
                        Math.SQRT2)) * 0.26);
                if (chance < 0.2) continue;
                out.push({
                    number, pocket: pocket.index,
                    direction: { x: ux, z: uz },
                    arrivalDir: { x: ax, z: az },
                    ghost, power: powerForSpeed(launch),
                    speed: launch, cut, d1: total,
                    d2: line.dist,
                    objectDir: { x: line.dx, z: line.dz },
                    chance, trick: "KICK",
                    cushion: cushion.name,
                    bounce: { x: bx, z: bz }, englishX: 0
                });
            }
        }
    }
    return out;
}

/**
 * The strongest pot: run-out value over power/spin variants,
 * direct and bank. Null when nothing pots.
 */
export function strongestPot(table, { light = false } = {}) {
    const { cue } = table;
    const balls = table.balls;
    const targets = ownTargetsFor(table, balls);
    let candidates = potCandidates(table, cue.x, cue.z, {
        sigmaDeg: STRONGEST_SIGMA_DEG, throwComp: true, targets,
        tight: true
    });
    // Banks are a real option here (unlike the old PRO, which
    // never considered them), but only when no direct pot is
    // good: measured bank success is far below the analytic
    // chance, so a bank never beats a makeable direct ball.
    // Step457A: bank/combo/kick for problem balls (no
    // makeable direct pot) even when another ball is easy,
    // so the problem ball can be cleared while insurance
    // remains; tricks for makeable balls still only enter
    // when no direct pot is good (a bank/kick never beats
    // a makeable direct ball on the same target).
    const problem = targets.filter((n) =>
        !candidates.some((c) => c.number === n &&
            c.chance >= 0.35));
    if (problem.length) {
        candidates = candidates.concat(bankCandidates(table,
            cue.x, cue.z, { sigmaDeg: 0.05, targets: problem })
            .filter((c) => c.chance >= 0.55));
        candidates = candidates.concat(comboCandidates(table,
            cue.x, cue.z, { targets: problem, balls }));
        candidates = candidates.concat(kickPotCandidates(table,
            cue.x, cue.z, { targets: problem, balls })
            .filter((c) => c.chance >= 0.23));
    } else if (!candidates.some((c) => c.chance > 0.6)) {
        candidates = candidates.concat(bankCandidates(table,
            cue.x, cue.z, { sigmaDeg: 0.05, targets })
            .filter((c) => c.chance >= 0.55));
        candidates = candidates.concat(comboCandidates(table,
            cue.x, cue.z, { targets, balls }));
    }
    if (candidates.length === 0) return null;
    candidates.sort((a, b) => b.chance - a.chance);
    const perBall = new Map();
    const short = [];
    for (const c of candidates) {
        const seen = perBall.get(c.number) || 0;
        if (seen >= 3) continue;
        perBall.set(c.number, seen + 1);
        short.push(c);
        if (short.length >= (light ? 8 : 11)) break;
    }
    const variants = [];
    for (const c of short) {
        variants.push(...strongestVariants(
            table, balls, cue.x, cue.z, c, { light }).slice(0, 2));
    }
    if (variants.length === 0) return null;
    variants.sort((a, b) => b.score1 - a.score1);
    let best = null;
    for (const variant of variants.slice(0, light ? 4 : 7)) {
        const ballsAfter = variant.ballsAfter || balls.filter(
            (b) => b.number !== variant.number);
        const next = nextTargetsFrom(table, ballsAfter,
            variant.number);
        const chain = next.length === 0 ? 1
            : chainProbability(table, ballsAfter,
                variant.end, next);
        const runOutProb = variant.potChance * chain;
        const opponentBest = opponentBestFrom(
            table, ballsAfter, variant.end);
        // Run-out first, but never throw the pot away for
        // position: pot chance carries the base value, the
        // chain and next ball lift it, a miss that leaves the
        // opponent out is punished.
        // Step457A per-ball chain quality: the raw chain is
        // a product over every remaining ball, so early in a
        // visit it is always tiny next to nextBest and the
        // run-out line barely influenced the choice. The
        // geometric mean (chain per remaining ball) puts
        // the whole-visit line on the same scale as the
        // next-ball chance it competes with.
        const chainPerBall = next.length === 0 ? 1
            : Math.pow(Math.max(chain, 1e-9),
                1 / Math.max(1, next.length));
        let value = variant.number === 8
            ? variant.potChance * 1.25 - 0.4 * variant.scratch
            : variant.potChance *
                (0.38 + 0.62 * Math.max(0.85 * chainPerBall,
                    0.55 * variant.nextBest)) +
                0.06 * variant.nextBest +
                (variant.breakout || 0) -
                (1 - variant.potChance) * 0.3 * opponentBest -
                0.3 * variant.scratch;
        // Clear a problem ball early while insurance balls
        // remain (Step456A cluster-first ordering): a
        // clustered / rail-frozen / few-options target is
        // worth a real premium now, because leaving it to
        // last is where run-outs died (Step455G measured
        // first-visit run-out 0-10%). The premium scales
        // with how many other balls can still rescue the
        // visit, and never outweighs the chain itself.
        const options = candidates.filter(
            (c) => c.number === variant.number).length;
        if (variant.number !== 8 && targets.length > 2) {
            const ball = balls.find(
                (b) => b.number === variant.number);
            let problem = options <= 2 ? 0.35 : 0;
            if (ball) {
                const clustered = balls.some((o) =>
                    o.number !== ball.number &&
                    Math.hypot(o.x - ball.x, o.z - ball.z) <
                        3 * R + 0.05);
                if (clustered) problem += 0.45;
                if (railGap(ball.x, ball.z) < 0.16) {
                    problem += 0.3;
                }
            }
            const insurance = Math.min(1,
                (targets.length - 1) / 4);
            value += 0.08 * variant.potChance *
                Math.min(1, problem) * insurance;
        }
        if (!best || value > best.value) {
            best = { variant, value, chain, chainPerBall, runOutProb,
                opponentBest };
        }
    }
    return best;
}

/**
 * The strongest safety: searched contact point / pace / spin
 * leaving the opponent the worst shot, legal rail after
 * contact, no scratch, no early 8. Null when no legal
 * safety exists (caller falls back to a kick/contact).
 */
export function strongestSafety(table) {
    const { cue } = table;
    const balls = table.balls;
    const targets = ownTargetsFor(table, balls);
    const legal = balls.filter((b) => targets.includes(b.number));
    let best = null;
    for (const ball of legal) {
        const dx = ball.x - cue.x;
        const dz = ball.z - cue.z;
        const dist = Math.hypot(dx, dz);
        if (dist < 1e-6) continue;
        const ux = dx / dist;
        const uz = dz / dist;
        const px = -uz;
        const pz = ux;
        for (const offFactor of [-1.7, -1.1, -0.55, 0, 0.55, 1.1, 1.7]) {
            const ghost = {
                x: ball.x - ux * 2 * R + px * offFactor * R,
                z: ball.z - uz * 2 * R + pz * offFactor * R
            };
            if (!onTable(ghost.x, ghost.z)) continue;
            let ax = ghost.x - cue.x;
            let az = ghost.z - cue.z;
            const d1 = Math.hypot(ax, az);
            if (d1 < 1e-6) continue;
            ax /= d1;
            az /= d1;
            // Line of centres at contact.
            let nx = ball.x - ghost.x;
            let nz = ball.z - ghost.z;
            const nl = Math.hypot(nx, nz) || 1;
            nx /= nl;
            nz /= nl;
            const cosCut = ax * nx + az * nz;
            if (cosCut <= 0.15) continue;
            const cut = Math.acos(Math.min(1, cosCut));
            const ignore = new Set([ball.number]);
            if (cueClearChance(cue.x, cue.z, ghost.x, ghost.z,
                balls, ignore, 0.02 * DEG) <= 0) {
                continue;
            }
            const baseSpeed = speedToCushion(ball, nx, nz, d1);
            for (const pace of [1.15, 1.45, 1.85]) {
                const speed = baseSpeed * pace;
                for (const englishY of [-0.3, 0, 0.3]) {
                    const cand = {
                        number: ball.number,
                        direction: { x: ax, z: az },
                        objectDir: { x: nx, z: nz },
                        cut, d1, d2: 0, speed, ghost
                    };
                    const after = cueAfter(cand, englishY);
                    const risk = scratchRisk(after.points);
                    if (risk >= 1) continue;
                    const v1 = speedAfter(speed, d1);
                    const objectV = v1 * cosCut * TRANSFER;
                    const objectPath = rollPath(
                        ball.x, ball.z, nx, nz, objectV);
                    // Rail with margin, not by a hair: the
                    // analytic model must not plan a foul.
                    const objectRail = objectPath.rails > 0 ||
                        Math.hypot(objectPath.end.x - ball.x,
                            objectPath.end.z - ball.z) >=
                            runToCushion(ball.x, ball.z, nx, nz) + 0.2;
                    const cueRail = after.points.length > 2 ||
                        railGap(after.end.x, after.end.z) < 0.05;
                    if (!objectRail && !cueRail) continue;
                    // Never send the 8 toward a pocket early,
                    // and do not leave the object ball hanging
                    // over one for the opponent either.
                    let pocketDanger = 0;
                    for (const pocket of POCKETS) {
                        const near = Math.min(
                            segmentDistance(ball.x, ball.z,
                                objectPath.end.x, objectPath.end.z,
                                pocket.mx, pocket.mz),
                            Math.hypot(objectPath.end.x - pocket.mx,
                                objectPath.end.z - pocket.mz));
                        if (near < 0.22) pocketDanger = 1;
                    }
                    if (ball.number === 8 && !table.eightOn &&
                            pocketDanger) {
                        continue;
                    }
                    const ballsAfter = balls.map((b) =>
                        b.number === ball.number
                            ? { ...b, x: objectPath.end.x,
                                z: objectPath.end.z }
                            : b);
                    const opponentBest = opponentBestFrom(
                        table, ballsAfter, after.end);
                    // Snooker: opponent balls whose direct line
                    // from the cue ball is blocked.
                    const oppBalls = ballsAfter.filter((b) =>
                        b.number !== 8 &&
                        !targets.includes(b.number));
                    let hidden = 0;
                    for (const ob of oppBalls) {
                        if (!pathClear(after.end.x, after.end.z,
                            ob.x, ob.z, ballsAfter,
                            new Set([ob.number]), 2 * R)) {
                            hidden += 1;
                        }
                    }
                    const hideShare = oppBalls.length
                        ? hidden / oppBalls.length : 0;
                    const nearestOpp = oppBalls.length
                        ? Math.min(...oppBalls.map((b) =>
                            Math.hypot(b.x - after.end.x,
                                b.z - after.end.z)))
                        : 4;
                    const cueRailBonus = railGap(
                        after.end.x, after.end.z) < 0.22 ? 0.06 : 0;
                    const objectRailBonus = railGap(
                        objectPath.end.x, objectPath.end.z) < 0.22
                        ? 0.04 : 0;
                    // Move a problem ball into the open: a
                    // safety that leaves it clustered/frozen
                    // just repeats next visit.
                    const nearestBall = Math.min(...ballsAfter
                        .filter((b) => b.number !== ball.number)
                        .map((b) => Math.hypot(
                            b.x - objectPath.end.x,
                            b.z - objectPath.end.z)), 1);
                    const openness = 0.08 *
                        Math.min(1, nearestBall / 0.8);
                    // Step457A cluster-break safety: when no
                    // pot is on, a safety that also frees a
                    // clustered own ball (contacted ball was
                    // clustered and ends in the open, or its
                    // path runs through the cluster) turns
                    // next visit into a run-out chance
                    // instead of the same dead table.
                    const wasClustered = balls.some((o) =>
                        o.number !== ball.number &&
                        Math.hypot(o.x - ball.x,
                            o.z - ball.z) < 3 * R + 0.05);
                    const throughCluster = ballsAfter.some((o) =>
                        o.number !== ball.number &&
                        targets.includes(o.number) &&
                        segmentDistance(ball.x, ball.z,
                            objectPath.end.x, objectPath.end.z,
                            o.x, o.z) < 2 * R + 0.06);
                    const clusterBreak = (wasClustered &&
                            nearestBall > 0.45 ? 0.07 : 0) +
                        (throughCluster ? 0.05 : 0);
                    const score = (1 - opponentBest) * 0.62 +
                        hideShare * 0.16 +
                        Math.min(1, nearestOpp / 4) * 0.1 +
                        cueRailBonus + objectRailBonus + openness +
                        clusterBreak -
                        0.35 * risk - 0.25 * pocketDanger;
                    if (!best || score > best.score) {
                        best = {
                            kind: "SAFETY",
                            number: ball.number,
                            direction: { x: ax, z: az },
                            power: Math.max(0.14,
                                powerForSpeed(speed)),
                            englishX: 0,
                            englishY,
                            calledPocket: nearestPocketTo(
                                ball.x, ball.z),
                            score,
                            opponentBest,
                            hideShare
                        };
                    }
                }
            }
        }
    }
    return best;
}

/**
 * Human presentation timing for the strongest computer:
 * routine run-out balls are taken briskly, hard/clustered/
 * safety decisions get a longer look, and the aim sweep
 * carries a small wobble that settles to exactly the planned
 * angle. Timing only - direction/power are never touched.
 */
export function humanTiming({ difficulty = 0.5, kind = "POT",
    random = Math.random } = {}) {
    const d = Math.max(0, Math.min(1, difficulty));
    const jitter = (span) => (random() - 0.5) * span;
    const thinkMs = Math.round(
        (kind === "BREAK" ? 1700 : 950 + 1500 * d) + jitter(450));
    const sweepMs = Math.round(620 + 480 * d + jitter(160));
    const holdMs = Math.round(340 + 520 * d + jitter(140));
    return {
        thinkMs: Math.max(700, thinkMs),
        sweepMs: Math.max(420, Math.min(1250, sweepMs)),
        holdMs: Math.max(240, Math.min(980, holdMs)),
        // Degrees of aim wobble during the sweep; zero at the
        // end, so the stroke itself is exactly as planned.
        wobbleDeg: 0.5 + 0.9 * d + random() * 0.3
    };
}


/**
 * Snookered safety: cue ball off one cushion into a legal
 * ball, firm enough for a rail after contact. Mirror aim
 * points along each cushion, both legs checked clear.
 */
export function strongestKickSafety(table) {
    const { cue } = table;
    const targets = ownTargetsFor(table, table.balls);
    const legal = table.balls.filter(
        (b) => targets.includes(b.number));
    const limX = HALF_W - R;
    const limZ = HALF_L - R;
    let best = null;
    for (const ball of legal) {
        const ignore = new Set([ball.number]);
        for (const [axis, at] of [["x", limX], ["x", -limX],
                ["z", limZ], ["z", -limZ]]) {
            const a = axis === "x"
                ? Math.abs(at - cue.x) : Math.abs(at - cue.z);
            const b = axis === "x"
                ? Math.abs(at - ball.x) : Math.abs(at - ball.z);
            if (a < 0.05 || b < 0.05) continue;
            const cAlong = axis === "x" ? cue.z : cue.x;
            const tAlong = axis === "x" ? ball.z : ball.x;
            let k = 1.05;
            let h = 0;
            for (let pass = 0; pass < 2; pass += 1) {
                h = (tAlong + ((k * b) / a) * cAlong) /
                    (1 + (k * b) / a);
                k = reboundFactor(
                    Math.atan2(Math.abs(h - cAlong), a));
            }
            const hx = axis === "x" ? at : h;
            const hz = axis === "z" ? at : h;
            if (Math.abs(hx) > limX + 1e-6 ||
                    Math.abs(hz) > limZ + 1e-6) continue;
            if (POCKETS.some((pk) =>
                    Math.hypot(pk.x - hx, pk.z - hz) < 0.35)) {
                continue;
            }
            if (cueClearChance(cue.x, cue.z, hx, hz,
                    table.balls, ignore, 0) <= 0 ||
                !pathClear(hx, hz, ball.x, ball.z,
                    table.balls, ignore, OBJECT_TOUCH)) {
                continue;
            }
            const inRun = Math.hypot(hx - cue.x, hz - cue.z);
            const total = inRun +
                Math.hypot(ball.x - hx, ball.z - hz);
            if (!best || total < best.total) {
                best = {
                    kind: "SAFETY",
                    number: ball.number,
                    direction: { x: (hx - cue.x) / inRun,
                        z: (hz - cue.z) / inRun },
                    power: powerForSpeed(Math.sqrt(
                        KICK_SPEED * KICK_SPEED +
                        2 * ROLL_DECEL * inRun) / ROLL_SHARE),
                    englishX: 0,
                    englishY: 0,
                    calledPocket: nearestPocketTo(ball.x, ball.z),
                    score: 0.35,
                    total
                };
            }
        }
    }
    if (best) delete best.total;
    return best;
}

/**
 * The strongest plan: run-out pot, or a searched safety when
 * the pot is not good enough. Practice-only (see header).
 */
export function planShotStrongest(table, { random = Math.random } = {}) {
    const pot = strongestPot(table);
    const safety = () => {
        const found = strongestSafety(table);
        if (found) {
            return {
                ...found,
                human: humanTiming({ difficulty: 0.85,
                    kind: "SAFETY", random }),
                pro: { safetyScore: found.score,
                    opponentBest: found.opponentBest,
                    hideShare: found.hideShare }
            };
        }
        const kick = strongestKickSafety(table);
        if (kick) {
            return {
                ...kick,
                human: humanTiming({ difficulty: 0.9,
                    kind: "SAFETY", random }),
                pro: { safetyScore: kick.score,
                    opponentBest: null }
            };
        }
        const fallback = contactShot(table, table.cue.x, table.cue.z);
        if (!fallback) return null;
        return {
            ...fallback,
            kind: fallback.kind === "BLIND" ? "BLIND" : "SAFETY",
            englishX: 0,
            englishY: 0,
            calledPocket: callFor(table, fallback),
            human: humanTiming({ difficulty: 0.9,
                kind: "SAFETY", random }),
            pro: { safetyScore: 0, opponentBest: null }
        };
    };
    if (!pot) return safety();
    const chance = pot.variant.potChance;
    const oppLeft = oppRemainingCount(table);
    // Note (Step456A measured): widening this gate to
    // low-chance trick shots was tried and reverted - vs
    // Hard it cut first-visit run-out 15% -> 0% and win
    // 90% -> 85% (20 games, seed 455), so trick shots on
    // a live chain stay taken.
    const safetyWorth = table.eightOn && pot.variant.number === 8
        ? chance < 0.28
        : oppLeft <= 1 ? chance < 0.3
        : chance < 0.18 ||
            (chance < 0.3 && pot.chain < 0.05);
    if (safetyWorth) {
        const played = safety();
        if (played && (played.pro.safetyScore > 0.4 ||
                chance < 0.2)) {
            return played;
        }
    }
    const variant = pot.variant;
    return {
        kind: "POT",
        number: variant.number,
        pocket: variant.pocket,
        chance,
        direction: { ...variant.direction },
        power: variant.power,
        englishX: variant.englishX || 0,
        englishY: variant.englishY || 0,
        trick: variant.trick || null,
        cushion: variant.cushion || null,
        calledPocket: variant.pocket,
        human: humanTiming({
            // Pressure reads human: the 8-ball and a
            // nearly-out opponent get a longer look than a
            // routine run-out ball (Step457A timing only;
            // direction/power never move).
            difficulty: Math.min(1,
                1 - Math.min(1, chance *
                    (0.5 + 0.5 * variant.nextBest)) +
                (variant.number === 8 ? 0.3 : 0) +
                (oppLeft <= 1 ? 0.15 : 0) +
                (variant.trick ? 0.15 : 0)),
            kind: "POT", random
        }),
        pro: {
            value: pot.value,
            potRate: chance,
            runOutProb: pot.runOutProb,
            chainProb: pot.chain,
            nextBest: variant.nextBest,
            opponentBest: pot.opponentBest,
            scratchRate: variant.scratch,
            cueEnd: variant.end
        }
    };
}


// ============================================================
// WHEN NOTHING GOES IN
// ============================================================

/**
 * The rules also want a ball to reach a cushion after the contact,
 * when nothing goes in. The launch speed that sends the ball struck
 * full at `ball` from `run` away on to the cushion behind it.
 */
function speedToCushion(ball, ux, uz, run) {

    const beyond = runToCushion(ball.x, ball.z, ux, uz) + 0.7;
    const objectSpeed = Math.sqrt(2 * ROLL_DECEL * beyond) / ROLL_SHARE;
    const contactSpeed = objectSpeed / (TRANSFER * 0.92);

    return Math.sqrt(contactSpeed * contactSpeed + 2 * ROLL_DECEL * (run + 0.5)) / ROLL_SHARE;

}

/**
 * Within this of a cushion, a ball counts as frozen to it
 * (2026-12-07): a little wider than the rules' own FROZEN_GAP, to be
 * safe. Pushing a frozen ball into its own cushion does not count as
 * driving it there (WPA 2.7), so it has to come back off it and
 * carry on, or knock the cue ball across.
 */
const FROZEN_RUN = 0.02;

/**
 * The cushion a ball struck along (ux, uz) is frozen to and pushed
 * into, as its inward normal, or null.
 */
function frozenInto(ball, ux, uz) {

    const limX = HALF_W - R;
    const limZ = HALF_L - R;

    if (ux > 0 && limX - ball.x < FROZEN_RUN) return { x: -1, z: 0 };
    if (ux < 0 && ball.x + limX < FROZEN_RUN) return { x: 1, z: 0 };
    if (uz > 0 && limZ - ball.z < FROZEN_RUN) return { x: 0, z: -1 };
    if (uz < 0 && ball.z + limZ < FROZEN_RUN) return { x: 0, z: 1 };

    return null;

}

/**
 * The pace for a ball frozen to the cushion it is pushed into: it
 * comes back off that cushion, mirrored, at CUSHION_RESTITUTION of
 * its speed, and that has to carry it - or the cue ball it runs into
 * - on to another cushion.
 */
function speedOffFrozen(ball, ux, uz, normal, run) {

    const dot = ux * normal.x + uz * normal.z;
    const across = runToCushion(ball.x, ball.z,
        ux - 2 * dot * normal.x, uz - 2 * dot * normal.z) + 0.7;
    const back = Math.sqrt(2 * ROLL_DECEL * across) / ROLL_SHARE;
    const contactSpeed = back / CUSHION_RESTITUTION / (TRANSFER * 0.92);

    return Math.sqrt(contactSpeed * contactSpeed + 2 * ROLL_DECEL * (run + 0.5)) / ROLL_SHARE;

}

// ---- OFF A CUSHION ----
//
// The cushions here do not bounce a slow ball like a mirror: its
// topspin carries it along the rail, so it comes off much wider
// than it went in. Struck firmly - about 8 units a second at the
// cushion - it comes off close to the mirror angle, a little wider
// the steeper it went in. Measured: tan(out) ≈ k·tan(in), with k
// about 1.05 up to 40° and 1.25 by 55°. So a kick is played firm.
const KICK_SPEED = 8;

function reboundFactor(inAngle) {
    const over = Math.max(0, inAngle / DEG - 40) / 15;
    return 1.05 + 0.2 * Math.min(1, over);
}

function kickShot(table, cx, cz, legal) {

    const balls = table.balls;
    const limX = HALF_W - R;
    const limZ = HALF_L - R;
    let best = null;

    for (const ball of legal) {

        const ignore = new Set([ball.number]);

        // Each cushion as (the axis it is across, where it is).
        for (const [axis, at] of [["x", limX], ["x", -limX], ["z", limZ], ["z", -limZ]]) {

            // Distances of the cue ball and the target from the cushion line.
            const a = axis === "x" ? Math.abs(at - cx) : Math.abs(at - cz);
            const b = axis === "x" ? Math.abs(at - ball.x) : Math.abs(at - ball.z);

            if (a < 0.05 || b < 0.05) {
                continue;
            }

            const cAlong = axis === "x" ? cz : cx;
            const tAlong = axis === "x" ? ball.z : ball.x;

            // The k depends on the angle in, and the angle on where
            // the cue ball meets the cushion: settle it in two passes.
            let k = 1.05;
            let h = 0;

            for (let pass = 0; pass < 2; pass += 1) {
                h = (tAlong + ((k * b) / a) * cAlong) / (1 + (k * b) / a);
                k = reboundFactor(Math.atan2(Math.abs(h - cAlong), a));
            }

            const hx = axis === "x" ? at : h;
            const hz = axis === "x" ? h : at;

            if (Math.abs(hx) > limX + 1e-6 || Math.abs(hz) > limZ + 1e-6) {
                continue;
            }

            // Not into a pocket on the way.
            if (POCKETS.some((p) => Math.hypot(p.x - hx, p.z - hz) < 0.6)) {
                continue;
            }

            if (cueClearChance(cx, cz, hx, hz, balls, ignore, 0) <= 0 ||
                cueClearChance(hx, hz, ball.x, ball.z, balls, ignore, 0) <= 0) {
                continue;
            }

            const inRun = Math.hypot(hx - cx, hz - cz);
            const total = inRun + Math.hypot(ball.x - hx, ball.z - hz);

            if (!best || total < best.total) {
                best = {
                    kind: "KICK",
                    number: ball.number,
                    direction: { x: (hx - cx) / inRun, z: (hz - cz) / inRun },
                    power: powerForSpeed(
                        Math.sqrt(KICK_SPEED * KICK_SPEED + 2 * ROLL_DECEL * inRun) / ROLL_SHARE),
                    total
                };
            }

        }

    }

    if (best) {
        delete best.total;
    }

    return best;

}

/**
 * A shot that at least hits a ball it may hit first: straight at
 * one with a clear path, else off one cushion, else straight at the
 * nearest. Paced so a ball reaches a cushion after the contact.
 */
export function contactShot(table, cx, cz) {

    const balls = table.balls;
    const legal = balls.filter((b) => table.targets.includes(b.number));

    if (legal.length === 0) {
        return null;
    }

    legal.sort((a, b) =>
        Math.hypot(a.x - cx, a.z - cz) - Math.hypot(b.x - cx, b.z - cz));

    // Straight on, full ball: nearest first, but a ball frozen to the
    // cushion it would be pushed into after every other.
    const straight = legal.map((ball) => {
        const d = Math.hypot(ball.x - cx, ball.z - cz);
        const ux = d > 1e-6 ? (ball.x - cx) / d : 0;
        const uz = d > 1e-6 ? (ball.z - cz) / d : 0;
        return { ball, d, ux, uz, frozen: frozenInto(ball, ux, uz) };
    }).sort((a, b) => Number(Boolean(a.frozen)) - Number(Boolean(b.frozen)));

    for (const { ball, d, ux, uz, frozen } of straight) {

        const ignore = new Set([ball.number]);

        if (d < 1e-6 || !onTable(ball.x - ux * 2 * R, ball.z - uz * 2 * R)) {
            continue;
        }

        const launch = Math.max(SHOT.MIN_SPEED, frozen
            ? speedOffFrozen(ball, ux, uz, frozen, d - 2 * R)
            : speedToCushion(ball, ux, uz, d - 2 * R));

        if (cueClearChance(cx, cz, ball.x - ux * 2 * R, ball.z - uz * 2 * R,
            balls, ignore, 0) > 0) {
            return {
                kind: "CONTACT",
                number: ball.number,
                direction: { x: ux, z: uz },
                power: powerForSpeed(launch)
            };
        }

    }

    const kick = kickShot(table, cx, cz, legal);

    if (kick) {
        return kick;
    }

    const ball = legal[0];
    const d = Math.hypot(ball.x - cx, ball.z - cz) || 1;

    return {
        kind: "BLIND",
        number: ball.number,
        direction: { x: (ball.x - cx) / d, z: (ball.z - cz) / d },
        power: 0.3
    };

}

// ============================================================
// THE PLAN
// ============================================================

function nearestPocketTo(x, z) {
    let best = POCKETS[0];
    for (const p of POCKETS) {
        if (Math.hypot(p.x - x, p.z - z) < Math.hypot(best.x - x, best.z - z)) {
            best = p;
        }
    }
    return best.index;
}

/** The pocket to name for a shot that is only trying to make a legal hit. */
function callFor(table, shot) {

    const target = Number.isInteger(shot.number)
        ? table.balls.find((b) => b.number === shot.number)
        : null;

    const ball = target || table.balls.find((b) => b.number !== 8) || null;

    return ball ? nearestPocketTo(ball.x, ball.z) : 0;

}

/**
 * The shot to play, before the hand's error: what PracticeMatch
 * shows as the aim. `execute()` then adds the error.
 *
 * @returns {{kind, direction:{x,z}, power, englishX, englishY,
 *   calledPocket, number?, pocket?, chance?}}
 */
export function planShot(table, {
    level = PRACTICE_LEVEL.MEDIUM,
    random = Math.random,
    // Step455G: strongest run-out search, DISCLOSED PRACTICE
    // ONLY. Only PracticeMatch passes this, only at PRO;
    // every other caller gets the previous behaviour.
    strongest = false,
    // Match context for sentiment-driven style (MODEL tiers
    // only): scoreDiff, streak, balls remaining. Defaults to
    // the table snapshot's own score fields.
    sentimentContext = null,
    adaptiveSkill = null
} = {}) {

    const styleContext = {
        ballsRemaining: table.ballsRemaining,
        oppBallsRemaining: table.oppBallsRemaining,
        scoreDiff: table.scoreDiff,
        eightOn: table.eightOn,
        ...(sentimentContext || {})
    };

    const tuning = tuningFor(level, adaptiveSkill);
    const { cue } = table;
    const strongestOn = strongest && level === PRACTICE_LEVEL.PRO;

    // ---- THE BREAK ----
    //
    // Hard into the head of the rack: the ball nearest the cue ball.
    if (table.isBreak) {

        let apex = null;
        for (const ball of table.balls) {
            if (!apex || Math.hypot(ball.x - cue.x, ball.z - cue.z) <
                Math.hypot(apex.x - cue.x, apex.z - cue.z)) {
                apex = ball;
            }
        }

        let tx = apex ? apex.x - cue.x : 0;
        let tz = apex ? apex.z - cue.z : -1;
        let len = Math.hypot(tx, tz) || 1;
        let breakPower = tuning.breakPower;
        let breakEnglishY = 0;
        if (strongestOn && apex) {
            // Searched break recipes. Step457A re-ran the
            // grid on real physics (offset x power x
            // englishY, 144 breaks, deterministic rack,
            // step457A-qa/break-grid.json): best clean
            // breaks potted 5 (-0.065/0.90/follow, -0.09/
            // 1.00/centre) and 4 with no clusters left
            // (-0.09/0.94/centre), vs 3 for the Step456A
            // recipes. The 5-pot recipes were tried in the
            // Step457A sim and reverted on measurement (win
            // vs Hard fell, break-and-run 0/10: they open
            // the opponent's balls too and leave the cue
            // ball on a rail). Rotating set below is the
            // measured 3-4 pot, low-cluster recipes; small
            // human variation stops an
            // identical-break re-rack loop (8 on the break
            // re-racks). Single deterministic rack, so a
            // searched recipe for this engine, not a
            // guarantee on a differently racked table.
            const recipes = [
                { offset: 0.06, power: 1.0, englishY: 0 },
                { offset: -0.05, power: 0.97, englishY: 0.25 },
                { offset: -0.04, power: 1.0, englishY: 0.25 },
                { offset: -0.055, power: 1.0, englishY: 0 },
                { offset: 0.03, power: 0.97, englishY: 0 },
                { offset: -0.06, power: 0.97, englishY: 0 }
            ];
            const recipe = recipes[Math.min(recipes.length - 1,
                Math.floor(random() * recipes.length))];
            const px = -tz / len;
            const pz = tx / len;
            const offset = recipe.offset +
                (random() - 0.5) * 0.008;
            breakPower = Math.max(0.88, Math.min(1,
                recipe.power + (random() - 0.5) * 0.015));
            breakEnglishY = recipe.englishY;
            tx += px * offset;
            tz += pz * offset;
            len = Math.hypot(tx, tz) || 1;
        }

        return {
            kind: "BREAK",
            direction: { x: tx / len, z: tz / len },
            power: breakPower,
            englishX: 0,
            englishY: breakEnglishY,
            calledPocket: null,
            ...(strongestOn ? { human: humanTiming({
                difficulty: 0.6, kind: "BREAK", random }) } : {})
        };

    }

    if (strongestOn) {
        const plan = planShotStrongest(table, { random });
        if (plan) return plan;
        // Falls through to the contact fallback below.
    // Depth-2 Monte Carlo + Expectimax planning: Pro
    // (exact execution) and Hard. Easy/Medium use the plain
    // candidate scoring below, like a person picking the
    // obvious ball (Step446C calibration).
    } else if (level === PRACTICE_LEVEL.PRO ||
            tuning.planning === "pro") {
        const pro = planShotPro(table, { random,
            samples: tuning.proSamples, shortlist: tuning.proShortlist,
            potFirst: level === PRACTICE_LEVEL.MODEL_HARD,
            // Step469 pro tricks: Hard and strong adaptive
            // models favour bank/trick lines like a pro
            // (disclosed computer, practice only); bonus
            // grows with adaptive skill, never exact hand.
            trickBonus: level === PRACTICE_LEVEL.MODEL_HARD
                ? 0.12
                : (typeof level === "string" &&
                    level.startsWith("ADAPTIVE_") &&
                    Number.isFinite(adaptiveSkill) &&
                    adaptiveSkill >= 0.75)
                    ? 0.10 + 0.10 * Math.min(1,
                        (adaptiveSkill - 0.75) / 0.55)
                    : 0 });
        if (pro && pro.value >= 0.02 && pro.mc.potRate >= 0.05) {
            const choice = pro.candidate;
            // MODEL tiers: sentiment style (spin / fast / slow /
            // normal) varies execution only; PRO is untouched.
            return stylePlannedShot({
                kind: "POT",
                number: choice.number,
                pocket: choice.pocket,
                chance: pro.mc.potRate,
                direction: { ...choice.direction },
                power: choice.power,
                englishX: choice.englishX || 0,
                englishY: choice.englishY || 0,
                trick: choice.trick || null,
                cushion: choice.cushion || null,
                calledPocket: choice.pocket,
                pro: {
                    value: pro.value,
                    potRate: pro.mc.potRate,
                    scratchRate: pro.mc.scratchRate,
                    opponentBest: pro.opponentBest,
                    samples: pro.mc.samples
                }
            }, { level, context: styleContext, random });
        }
        // Falls through to the contact fallback below.
    } else {
        const candidates = scoreCandidates(table, cue.x, cue.z, tuning);
        const choice = pickCandidate(candidates, tuning, random);

        // Hard gives up on a long shot it would probably miss and just
        // makes a legal hit; the others go for it.
        const floor = level === PRACTICE_LEVEL.HARD ? 0.12 : 0.02;

        if (choice && choice.score >= floor) {
            // Sentiment style (spin / fast / slow / normal)
            // varies execution + timing only, as on the
            // planning path; legacy levels are a no-op in
            // stylePlannedShot.
            return stylePlannedShot({
                kind: "POT",
                number: choice.number,
                pocket: choice.pocket,
                chance: choice.chance,
                direction: { ...choice.direction },
                power: choice.power,
                englishX: 0,
                englishY: choice.englishY || 0,
                // Every shot names its pocket (call-shot, 2026-12-08).
                calledPocket: choice.pocket
            }, { level, context: styleContext, random });
        }
    }

    const fallback = contactShot(table, cue.x, cue.z) || {
        kind: "BLIND",
        direction: { x: 0, z: -1 },
        power: 0.3
    };

    const eight = table.balls.find((b) => b.number === 8);

    // Contact fallback: styled too for MODEL tiers (a trailing
    // model still hits its safety harder / with spin), no-op
    // for PRO and the legacy levels.
    return stylePlannedShot({
        ...fallback,
        englishX: 0,
        englishY: 0,
        // A call is required on every shot: on the 8 the pocket
        // nearest it, otherwise the one nearest the ball played at.
        calledPocket: table.eightOn && eight
            ? nearestPocketTo(eight.x, eight.z)
            : callFor(table, fallback)
    }, { level, context: { ...styleContext, difficulty: 0.7 }, random });

}

/**
 * The plan as the hand plays it: the angle and the power drawn
 * from this level's bell curves. Easy now and then plays a much
 * looser stroke.
 */
export function execute(plan, { level = PRACTICE_LEVEL.MEDIUM, random = Math.random, adaptiveSkill = null } = {}) {

    const tuning = tuningFor(level, adaptiveSkill);

    let sigma = tuning.aimSigmaDeg;
    let powerSigma = tuning.powerSigma;

    if (plan.kind === "BREAK") {
        // PRO breaks exactly too: no intentional error in this mode.
        sigma = tuning.breakSigmaDeg ?? (level === PRACTICE_LEVEL.PRO ? 0 : 0.6);
        powerSigma = tuning.breakPowerSigma ??
            (level === PRACTICE_LEVEL.PRO ? 0 : 0.03);
    } else if (level === PRACTICE_LEVEL.EASY && random() < 0.15) {
        sigma *= 3;
    } else if (tuning.looseStrokeChance &&
            random() < tuning.looseStrokeChance) {
        // Easy now and then plays a much looser stroke,
        // like a casual player rushing one.
        sigma *= tuning.looseStrokeScale || 2;
    }

    // Sentiment style scales the tier's OWN error width: a
    // FAST/SPIN stroke wanders more, a SLOW one less. Tier
    // ordering is preserved (Easy stays missable, Hard's
    // small base wander only scales a little either way).
    if (plan.kind !== "BREAK" && isModelLevel(level)) {
        if (Number.isFinite(plan.aimSigmaMultiplier)) {
            sigma *= plan.aimSigmaMultiplier;
        }
        if (Number.isFinite(plan.powerSigmaMultiplier)) {
            powerSigma *= plan.powerSigmaMultiplier;
        }
    }

    const turned = rotate(plan.direction.x, plan.direction.z, gaussian(random) * sigma * DEG);
    const len = Math.hypot(turned.x, turned.z) || 1;

    const power = Math.min(1, Math.max(SHOT.MIN_POWER,
        plan.power * (1 + gaussian(random) * powerSigma)));

    return {
        ...plan,
        direction: { x: turned.x / len, z: turned.z / len },
        power
    };

}

// ============================================================
// BALL IN HAND
// ============================================================

function placementValid(table, x, z, zone, canPlace) {

    if (Math.abs(x) > HALF_W - R - 0.01 || Math.abs(z) > HALF_L - R - 0.01) {
        return false;
    }

    if (zone === ZONE.BEHIND_HEAD_STRING && z < HEAD_STRING_Z) {
        return false;
    }

    for (const pocket of POCKETS) {
        if (Math.hypot(x - pocket.x, z - pocket.z) < TABLE.POCKET_RADIUS + R + 0.05) {
            return false;
        }
    }

    for (const ball of table.balls) {
        if (Math.hypot(x - ball.x, z - ball.z) < 2 * R + 0.03) {
            return false;
        }
    }

    return typeof canPlace === "function" ? canPlace({ x, z }) === true : true;

}

/**
 * Where to put the cue ball. Tries spots behind each ball on its
 * line to each pocket - straight in, and cut a little either way,
 * near and far - then a coarse grid, and keeps the spot whose best
 * shot scores highest. `canPlace` is the game's own check
 * (BallInHandController.canPlaceCueBall), applied on top of this
 * file's.
 */
export function planPlacement(table, {
    level = PRACTICE_LEVEL.MEDIUM,
    random = Math.random,
    canPlace = null,
    // Step455G disclosed-practice strongest (see planShot).
    strongest = false,
    // Optional adaptive skill for ADAPTIVE_* levels (same scale as planShot).
    adaptiveSkill = null
} = {}) {

    const tuning = tuningFor(level, adaptiveSkill);
    const zone = table.zone || ZONE.ANYWHERE;
    const spots = [];

    if (table.isBreak) {
        spots.push({ x: 0, z: HEAD_STRING_Z + 0.05 });
    }

    for (const number of table.targets) {

        const object = table.balls.find((b) => b.number === number);

        if (!object) {
            continue;
        }

        for (const pocket of POCKETS) {

            const line = pocketLine(pocket, object.x, object.z);

            if (!line) {
                continue;
            }

            for (const back of [0.55, 0.9, 1.4]) {
                for (const turn of [-24, -12, 0, 12, 24]) {
                    const dir = rotate(line.dx, line.dz, turn * DEG);
                    spots.push({
                        x: object.x - line.dx * 2 * R - dir.x * back,
                        z: object.z - line.dz * 2 * R - dir.z * back
                    });
                }
            }

        }

    }

    for (let x = -HALF_W + 0.4; x <= HALF_W - 0.4; x += 0.5) {
        for (let z = -HALF_L + 0.4; z <= HALF_L - 0.4; z += 0.5) {
            spots.push({ x, z });
        }
    }

    const valid = spots.filter((s) => placementValid(table, s.x, s.z, zone, canPlace));

    if (valid.length === 0) {
        // Anywhere at all that is allowed, from the head spot out.
        for (let ring = 0; ring < 40; ring += 1) {
            for (let k = 0; k < 16; k += 1) {
                const a = (k / 16) * 2 * Math.PI;
                const x = Math.sin(a) * ring * 0.12;
                const z = HEAD_STRING_Z + Math.cos(a) * ring * 0.12;
                if (placementValid(table, x, z, zone, canPlace)) {
                    return { x, z };
                }
            }
        }
        return null;
    }

    if (table.isBreak) {
        return valid[0];
    }

    const bestFrom = (spot, how) => {
        let best = 0;
        for (const c of scoreCandidates(table, spot.x, spot.z, how)) {
            best = Math.max(best, c.score);
        }
        return best;
    };

    // Every spot on the plain score first, then the most promising
    // again with this level's full judgement: the look ahead to the
    // next shot is the costly part, and most spots never need it.
    let scored = valid
        .map((spot) => ({ spot, best: bestFrom(spot, { ...tuning, position: false }) }))
        .sort((a, b) => b.best - a.best);

    if (tuning.position) {
        scored = scored.slice(0, 24)
            .map(({ spot }) => ({ spot, best: bestFrom(spot, tuning) }))
            .sort((a, b) => b.best - a.best);
    }

    if (strongest && level === PRACTICE_LEVEL.PRO &&
            !table.isBreak) {
        // Ball in hand is a run-out start: judge the best
        // spots by the whole chain they open, not one pot.
        const rescored = scored.slice(0, 16).map(({ spot }, i) => {
            // Full search for the best few spots, light for
            // the rest (ball in hand is once a visit).
            const pot = strongestPot({ ...table, cue: spot },
                { light: i >= 5 });
            return { spot, best: pot
                ? pot.value + 1.5 * pot.runOutProb : 0 };
        }).sort((a, b) => b.best - a.best);
        if (rescored.length && rescored[0].best > 0) {
            return rescored[0].spot;
        }
    }

    if (tuning.pick === "loose") {
        // Easy finds a decent spot, not the best one.
        const pool = scored.slice(0, Math.max(1, Math.ceil(scored.length * 0.3)));
        return pool[Math.floor(random() * pool.length)].spot;
    }

    return scored[0].spot;

}
