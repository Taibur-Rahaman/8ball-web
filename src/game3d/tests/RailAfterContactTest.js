// ============================================================
// NO RAIL AFTER CONTACT - THE WPA RULE, IN FULL (2026-12-07)
// ============================================================
//
// WPA 3.3: if nothing is pocketed, after the cue ball's first
// contact some ball must be DRIVEN TO A RAIL, or it is a foul.
// WPA 2.7: driven to a rail means not touching it and then touching
// it; a ball frozen to a rail at the start of the shot is not driven
// to it unless it leaves and comes back.
//
// The game used to count any cushion at any moment of the shot. Two
// shots were legal that are fouls everywhere else, and in a match
// for money that cost the shooter's opponent a ball in hand:
//
//   A  the cushion before the hit: a kick that comes off a cushion
//      and only just reaches its ball is a foul now; played firmer,
//      legal; the cue ball's own cushion after the hit counts; and a
//      pot still needs no cushion at all
//   B  a frozen ball: nudged into its own cushion is a foul now, and
//      so is one a millimetre off it, which looks frozen on any
//      screen; the same ball clearly off the cushion is driven to it,
//      legal; hit hard straight into its cushion, it stays frozen and
//      the shot is legal through the cue ball's own cushion, and the
//      tracker keeps holding it (see B4, 13 Dec 2026)
//   C  the break: four to a rail is unchanged
//   D  on random shots - plain ones, frozen balls and kicks mixed -
//      against the old reading: the new one never sees a cushion the
//      old one did not, and the two agree on every shot with no
//      cushion before the hit and no ball on a cushion at the start
//   E  a rail is the whole cushion: each pocket jaw belongs to the
//      rail it is built on, so a ball frozen to a rail and pushed
//      into that rail's own jaw has not been driven to a rail, while
//      the jaw across the pocket is another rail and counts
//   F  a cushion met in the SAME substep as the hit counts: it is
//      causally after contact, and discounting it was a false foul.
//      Unless the ball was already on that cushion before the hit -
//      frozen to it, or the cue ball still on its kick cushion
//
// The production GameplayScene headless (the class the server
// resolves every paid shot with), nothing mocked. "The old reading"
// is an observer alongside the tracker that counts any cushion push
// at any time, as the tracker did before this change.
//
// Run: node src/game3d/tests/RailAfterContactTest.js

import ServerPoolSimulation from "../../../server/game/ServerPoolSimulation.js";
import { BALL_RADIUS } from "../physics/PhysicsConstants.js";
import { SHOT } from "../gameplay/ShotController3D.js";
import { TOUCH_IMPULSE, FROZEN_GAP, LEAVE_GAP } from "../game/ContactTracker.js";
import { FOUL_LABEL } from "../ui/HudModel.js";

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

const R = BALL_RADIUS;
const LIM_X = 2.4 - R;
const LIM_Z = 4.8 - R;

const sim = await ServerPoolSimulation.create();
const g = sim.gameplay;
const world = () => g.physicsWorld.world;

function quiet(fn) {
    const log = console.log;
    console.log = () => {};
    try {
        return fn();
    } finally {
        console.log = log;
    }
}

function put(ball, x, z) {
    ball.stop();
    ball.body.setTranslation({ x, y: R, z }, true);
    ball.stop();
}

/** Launch speed (u/s) -> the power control.
 * Inverse of the p^1.5 curve (2026-12-14; was sqrt for p^2). */
function power(speed) {
    return Math.pow(
        Math.max(0, speed - SHOT.MIN_SPEED) /
            (SHOT.MAX_SPEED - SHOT.MIN_SPEED),
        2 / 3
    ) || SHOT.MIN_POWER;
}

/** Named balls where given, the rest parked in a corner, the cue ball at `cue`. */
function setup(objects, cue) {
    quiet(() => sim.reset());
    let i = 0;
    for (const ball of g.rack.objectBalls) {
        const at = objects.find((o) => o.n === ball.number);
        if (at) {
            put(ball, at.x, at.z);
        } else {
            put(ball, -2.15 + (i % 2) * 0.33, -4.5 + Math.floor(i / 2) * 0.33);
            i += 1;
        }
    }
    put(g.rack.cueBall, cue.x, cue.z);
    g.rules.state = "OPEN_TABLE";
    g.contacts.rebuildIndex();
}

/** The cushion push between two colliders in the last step. */
function push(a, b) {
    let largest = 0;
    world().contactPair(a, b, (m) => {
        for (let i = 0; i < m.numContacts(); i += 1) {
            largest = Math.max(largest, m.contactImpulse(i));
        }
    });
    return largest;
}

/** Whether any ball on the table is within `gap` of a cushion. */
function anyOnCushion(gap) {
    for (const ball of g.rack.balls) {
        if (!ball.collider) continue;
        for (const cushion of g.physicsWorld.colliders.cushions) {
            if (ball.collider.contactCollider(cushion, gap) !== null) return true;
        }
    }
    return false;
}

/**
 * Plays one shot to the end, with the old reading beside the
 * tracker: `old.rail` any cushion push at any time, `old.balls`
 * object balls that pushed one, `cueBefore` the cue ball pushed one
 * before the hit, `atHit` a cushion push in the substep of the hit.
 */
function shoot(dir, speed, english = [0, 0]) {
    const t = g.contacts;
    const old = { rail: false, balls: new Set(), cueBefore: false, atHit: false };
    // Taken where the tracker takes its own: on the shot's first
    // update, once the physics has placed every collider.
    let clearAtStart = null;
    // The tracker's rail reading in the very update that first
    // sees the hit - section F's same-substep evidence.
    let railAtHit = null;
    const update = t.update.bind(t);
    t.update = () => {
        if (clearAtStart === null) {
            clearAtStart = !anyOnCushion(LEAVE_GAP);
        }
        const before = t.firstContactBall;
        update();
        if (before === null && t.firstContactBall !== null &&
            railAtHit === null) {
            railAtHit = {
                rail: t.railContact,
                balls: [...t.railBalls]
            };
        }
        for (const ball of g.rack.balls) {
            if (!ball.collider) continue;
            world().contactPairsWith(ball.collider, (other) => {
                if (!t.cushionHandles.has(other.handle) ||
                    push(ball.collider, other) <= TOUCH_IMPULSE) return;
                old.rail = true;
                if (!ball.isCueBall) old.balls.add(ball.number);
                if (ball.isCueBall && t.firstContactBall === null) old.cueBefore = true;
                if (before === null && t.firstContactBall !== null) old.atHit = true;
            });
        }
    };
    g.aim.direction.set(dir.x, 0, dir.z).normalize();
    g.shot.englishX = english[0];
    g.shot.englishY = english[1];
    t.reset();
    g.takeShotInstant(power(speed));
    const start = g.rules.lastResult;
    for (let f = 0; f < 900; f += 1) {
        quiet(() => g.step(1 / 60));
        if (g.rules.lastResult !== start) break;
    }
    t.update = update;
    const result = g.rules.lastResult;
    return {
        first: t.firstContactBall,
        rail: t.railContact,
        railBalls: [...t.railBalls],
        holding: [...(t.touching || new Map()).keys()].map((b) => b.number),
        old,
        railAtHit,
        clearAtStart,
        result,
        foul: result ? result.foul : null,
        reason: result ? result.foulReason : null,
        pots: result ? result.pocketedBalls : []
    };
}

console.log("\nNO RAIL AFTER CONTACT\n");

// ============================================================
section("A. the cushion before the hit");
// ============================================================

{
    // Off the bottom cushion and back on to ball 1.
    const kick = { x: 0.45, z: LIM_Z - 1.0 };

    setup([{ n: 1, x: 0.9, z: 2.4 }], { x: 0, z: 1.0 });
    // Speed 7, was 10 until 2026-12-14: livelier cushions
    // (0.72 -> 0.84) and halved cloth decel meant the 10 u/s
    // kick now drove a ball to a cushion after contact - a
    // legal shot, not the foul this section exists to pin.
    const soft = shoot(kick, 7);

    check("A1 a kick that comes off a cushion and only just reaches its ball, with nothing " +
        "driven to a cushion after: foul - 'No rail after contact'",
        soft.first === 1 && soft.old.cueBefore && soft.rail === false &&
        soft.foul === true && soft.reason === "OTHER" &&
        FOUL_LABEL.OTHER === "No rail after contact",
        `first ${soft.first} rail ${soft.rail} ${soft.reason}`);

    check("A1b which the old reading called legal (it counted the cushion on the way in)",
        soft.old.rail === true && soft.old.balls.size === 0);

    setup([{ n: 1, x: 0.9, z: 2.4 }], { x: 0, z: 1.0 });
    const firm = shoot(kick, 12);

    check("A2 the same kick played firmer drives ball 1 to a cushion: legal",
        firm.first === 1 && firm.railBalls.includes(1) && firm.foul === false,
        `${firm.reason} ${firm.railBalls}`);

    setup([{ n: 3, x: 0.26, z: -0.5 }], { x: 0, z: 1.0 });
    // Speed 3.5, was 4 until 2026-12-15: with ball-ball friction
    // 0.18 -> 0.06 the object ball is thrown less, runs straighter
    // into the parked cluster and drives ball 2 to a cushion - the
    // shot stays legal but no longer isolates "only the cue ball
    // reaches a cushion", which is what A3 exists to pin.
    const thin = shoot({ x: 0, z: -1 }, 3.5);

    check("A3 a thin cut where only the cue ball goes on to a cushion: legal, its cushion counts",
        thin.first === 3 && thin.rail === true && thin.railBalls.length === 0 &&
        thin.foul === false, `${thin.reason} ${thin.railBalls}`);

    setup([{ n: 1, x: 1.95, z: 4.35 }], { x: 1.35, z: 3.75 });
    // call-shot: the corner this ball is played into is pocket 5
    g.shot.setCalledPocket(5);
    const pot = shoot({ x: 1, z: 1 }, 3.6, [0, -0.3]);

    check("A4 a pot needs no cushion: legal with nothing driven to one",
        pot.pots.includes(1) && pot.rail === false && pot.foul === false,
        `${pot.pots} ${pot.reason}`);
}

// ============================================================
section("B. a ball frozen to a cushion");
// ============================================================

{
    setup([{ n: 5, x: LIM_X, z: 0.4 }], { x: 0.6, z: 0.4 });
    const nudge = shoot({ x: 1, z: 0 }, 3.6);

    check("B1 frozen to the right cushion and pushed straight into it, nothing else to a " +
        "cushion: foul, where the old reading called it legal",
        nudge.first === 5 && nudge.old.balls.has(5) && nudge.rail === false &&
        nudge.reason === "OTHER", `rail ${nudge.rail} ${nudge.reason}`);

    setup([{ n: 5, x: LIM_X - 0.004, z: 0.4 }], { x: 0.6, z: 0.4 });
    const looks = shoot({ x: 1, z: 0 }, 3.6);

    check("B1b a ball a millimetre off its cushion looks frozen on any screen, and is " +
        "treated as frozen",
        0.004 < FROZEN_GAP && looks.first === 5 && looks.rail === false &&
        looks.reason === "OTHER", `${looks.reason}`);

    setup([{ n: 5, x: LIM_X, z: 0.4 }], { x: 0.6, z: 1.4 });
    const angled = shoot({ x: LIM_X - 0.6 - 2 * R * 0.6, z: -1.0 }, 3.6);

    check("B2 the same pushed at an angle: foul",
        angled.first === 5 && angled.rail === false && angled.reason === "OTHER",
        `${angled.reason}`);

    setup([{ n: 5, x: LIM_X - 0.02, z: 0.4 }], { x: 0.6, z: 0.4 });
    const near = shoot({ x: 1, z: 0 }, 3.6);

    check("B3 the same ball 0.02 off the cushion is driven to it: legal",
        near.first === 5 && near.railBalls.includes(5) && near.foul === false &&
        FROZEN_GAP < 0.02, `${near.reason}`);

    setup([{ n: 5, x: LIM_X, z: 0.4 }], { x: 0.6, z: 0.4 });
    const hard = shoot({ x: 1, z: 0 }, 25);

    // B4, corrected 13 Dec 2026 (was: "it comes off its cushion and
    // the tracker has let go"). That was never what the hit does.
    // Traced per substep: at the hit (substep 28) ball 5 takes
    // +11.2 u/s straight into its cushion and the cushion kills it
    // in one substep (push 4.30, then 1.90); by the next substep its
    // velocity is 0 and it never moves west of its frozen spot at
    // all (max 0.0000 west over all 1,184 substeps, ends at
    // x = LIM_X, contact distance -0.000015). A ball frozen to a
    // rail, hit dead-on into that rail, stays frozen - as on a real
    // table - while the cue ball rebounds, crosses to the far
    // cushion and back, and that cue-ball cushion is what makes
    // the shot legal (railBalls stays empty).
    //
    // B4 passed before the V3 wake fix only through a late
    // accident: ball 5 fell asleep mid-shot (~substep 600) and the
    // cue ball's return tap (~substep 846) woke it on the
    // wake-on-contact path, which resolved with a westward rebound
    // (vx -1.76) that carried it 0.18 off the cushion and released
    // the tracker at substep 861. That is the sleep-dependent
    // contact resolution the V3 per-substep wake in
    // GameplayScene._afterSubstep removed - proved by A/B: with
    // only the per-substep wake disabled B4 releases at 861 again,
    // with only the strike wake disabled it still holds. The
    // production tracker is correct to keep holding ball 5, so the
    // expectation is inverted here, not the tracker. (Note the
    // `holding` read is ContactTracker.touching, geometric
    // LEAVE_GAP release - CushionEnglish._touching does let go,
    // once the cushion push falls under its threshold.)
    check("B4 frozen and hit hard: it stays on its cushion and the shot is legal through " +
        "the cue ball's cushion, and the tracker still holds it",
        hard.first === 5 && hard.rail === true && hard.railBalls.length === 0 &&
        hard.foul === false && hard.holding.includes(5),
        `${hard.reason} holding ${hard.holding}`);
}

// ============================================================
section("C. the break");
// ============================================================

{
    quiet(() => sim.reset());
    g.contacts.rebuildIndex();
    const apex = g.rack.objectBalls.reduce((best, b) =>
        (b.getPosition().z > best.getPosition().z ? b : best));
    const cue = g.rack.cueBall.getPosition();
    const ap = apex.getPosition();
    const brk = shoot({ x: ap.x - cue.x, z: ap.z - cue.z }, 38);

    check("C1 a full break: the head ball first, four or more to a cushion, legal - and " +
        "the same balls the old reading counted",
        brk.first === apex.number && brk.railBalls.length >= 4 && brk.foul === false &&
        brk.railBalls.length === brk.old.balls.size,
        `${brk.railBalls.length} vs ${brk.old.balls.size} ${brk.reason}`);
}

// ============================================================
section("D. random shots, against the old reading");
// ============================================================

{
    let seed = 20261207;
    const random = () => {
        seed = (seed * 16807) % 2147483647;
        return seed / 2147483647;
    };

    // A ball against a random cushion, clear of the pockets.
    const onACushion = () => {
        const side = Math.floor(random() * 4);
        if (side < 2) {
            const z = (0.7 + random() * 3.3) * (random() < 0.5 ? -1 : 1);
            return { x: side === 0 ? LIM_X : -LIM_X, z };
        }
        return { x: (random() * 2 - 1) * 1.8, z: side === 2 ? LIM_Z : -LIM_Z };
    };

    // Plain shots, frozen balls and kicks, mixed.
    const runs = [];
    for (let i = 0; i < 100; i += 1) {
        const objects = [];
        for (let n = 1; n <= 5; n += 1) {
            const at = random() < 0.12 ? onACushion()
                : { x: (random() * 2 - 1) * 1.9, z: (random() * 2 - 1) * 4.0 };
            objects.push({ n, ...at });
        }
        const cue = { x: (random() * 2 - 1) * 1.9, z: (random() * 2 - 1) * 4.0 };
        setup(objects, cue);
        const target = random() < 0.4 ? onACushion() : objects[Math.floor(random() * 5)];
        const dir = {
            x: target.x - cue.x + (random() - 0.5) * 0.4,
            z: target.z - cue.z + (random() - 0.5) * 0.4
        };
        runs.push(shoot(dir, 3.6 + random() * 18));
    }

    const extra = runs.filter((r) => r.rail && !r.old.rail);

    check("D1 the new reading never sees a cushion the old one missed",
        extra.length === 0, `${extra.length} of ${runs.length}`);

    const plain = runs.filter((r) => r.first !== null && !r.old.cueBefore &&
        !r.old.atHit && r.clearAtStart);
    const differ = plain.filter((r) => r.rail !== r.old.rail ||
        r.railBalls.length !== r.old.balls.size);

    check("D2 with no cushion before the hit and no ball on one at the start, they agree",
        plain.length >= 15 && differ.length === 0,
        `${differ.length} of ${plain.length} differ`);

    const changed = runs.filter((r) => r.old.rail && !r.rail && r.first !== null);

    check("D3 every shot whose reading moved had a cushion before or at the hit, or a ball " +
        "on a cushion at the start - and there were some",
        changed.length >= 3 &&
        changed.every((r) => r.old.cueBefore || r.old.atHit || !r.clearAtStart),
        `${changed.length} moved`);
}

// ============================================================
section("E. a rail is the whole cushion, pocket jaws included");
// ============================================================

{
    const t = g.contacts;
    const colliders = g.physicsWorld.colliders;
    t.rebuildIndex();

    const segments = colliders.cushionSegments;
    const jaws = colliders.jaws;
    const railOfJaw = (jaw) => t.railOf.get(jaw.collider.handle);
    const segmentOfJaw = (jaw) => segments.findIndex((s) => {
        const c = jaw.collider.contactCollider(s, 0.25);
        return c !== null && c.distance <= 0;
    });

    check("E1 six rails, each a straight cushion and the two jaws built on its ends",
        t.rails.length === 6 && t.rails.every((rail) => rail.length === 3) &&
        jaws.every((jaw) => railOfJaw(jaw) === segmentOfJaw(jaw)),
        t.rails.map((r) => r.length).join(","));

    // The two facings of one pocket belong to the rails either side.
    const atPocket = new Map();
    for (const jaw of jaws) {
        const side = Math.abs(jaw.facing.anchor.z) < 1;
        const key = `${Math.sign(jaw.facing.anchor.x)}|` +
            `${side ? "side" : Math.sign(jaw.facing.anchor.z)}`;
        atPocket.set(key, [...(atPocket.get(key) || []), railOfJaw(jaw)]);
    }

    check("E1b the two jaws of every pocket are on two different rails",
        atPocket.size === 6 && [...atPocket.values()].every((r) => r.length === 2 && r[0] !== r[1]));

    // Ball 5 starts frozen to the right rail's straight cushion. Once
    // the first ball has been hit, it is pushed into a jaw: that rail's
    // own, at the bottom right corner, or the bottom rail's, across the
    // same pocket. The engine's facings angle away from their rail, so
    // a real shot along the rail never reaches its own jaw (measured:
    // rail-huggers pass every pocket clean); the ball is moved there.
    const ownJaw = jaws.find((j) => j.facing.outward.x === 1 && j.facing.anchor.z > 4);
    const otherJaw = jaws.find((j) => j.facing.outward.z === 1 && j.facing.anchor.x > 0);

    const pushInto = (jaw) => {
        setup([{ n: 5, x: LIM_X, z: 4.0 }], { x: -1.5, z: -3.0 });
        const ball = g.rack.objectBalls.find((b) => b.number === 5);
        t.reset();
        g.physicsWorld.step(1 / 60, () => {});
        t.update();
        const frozen = t.touching.has(ball);
        // As if the cue ball has just hit ball 1.
        t.firstContactBall = 1;
        t.afterHit = true;
        const f = jaw.facing;
        const n = jaw.normal;
        const mid = {
            x: f.anchor.x + f.noseDir.x * f.length / 2,
            z: f.anchor.z + f.noseDir.z * f.length / 2
        };
        put(ball, mid.x + n.x * (R + 0.008), mid.z + n.z * (R + 0.008));
        ball.body.setLinvel({ x: -n.x * 1.5, y: 0, z: -n.z * 1.5 }, true);
        for (let i = 0; i < 6; i += 1) {
            g.physicsWorld.step(1 / 60, () => t.update());
        }
        return { frozen, rail: t.railContact };
    };

    const own = pushInto(ownJaw);

    check("E2 frozen to the right rail and pushed into that rail's own corner jaw: not driven " +
        "to a rail", own.frozen && own.rail === false, JSON.stringify(own));

    const across = pushInto(otherJaw);

    check("E2b pushed into the bottom rail's jaw across the same pocket: driven to a rail",
        across.frozen && across.rail === true, JSON.stringify(across));
}

// ============================================================
section("F. a cushion in the hit's own substep counts");
// ============================================================
//
// afterHit only becomes true the update AFTER the hit, and rail
// credit used to wait for it - so a cushion push in the contact
// substep itself was discounted and the ball held on that rail.
// Causally that push is after contact. It counts now, for object
// balls and for the cue ball alike, unless the ball was already
// on that cushion before the hit.

{
    // A real shot: the cue ball grazes ball 5 and meets the right
    // cushion in the same substep (old.atHit - a cushion push in
    // the hit substep). The credit is already there in that
    // update, and it is the cue ball's: no object ball is in
    // railBalls yet.
    setup([{ n: 5, x: LIM_X - 0.15, z: 0.4 }],
        { x: LIM_X - 0.09, z: -0.8 });
    const graze = shoot({ x: 0.15, z: 1 }, 10);

    check("F1 the cue ball meets a cushion in the hit substep: " +
        "driven to a rail, credited in that same update",
        graze.first === 5 && graze.old.atHit &&
        graze.railAtHit !== null && graze.railAtHit.rail === true &&
        graze.railAtHit.balls.length === 0,
        `first ${graze.first} atHit ${graze.old.atHit} ` +
        `railAtHit ${JSON.stringify(graze.railAtHit)}`);

    // The same shape played so the cue ball is on the cushion
    // BEFORE it reaches its ball, and still on it at the hit: a
    // kick cushion, held from before the hit, and the push in
    // the hit substep earns nothing.
    setup([{ n: 5, x: LIM_X - 0.2, z: 0.4 }],
        { x: LIM_X - 0.06, z: -0.8 });
    const kick = shoot({ x: 0.1, z: 1 }, 18);

    check("F2 the cue ball already on its kick cushion at the " +
        "hit: the same-substep push earns no rail",
        kick.first === 5 && kick.old.cueBefore && kick.old.atHit &&
        kick.railAtHit !== null && kick.railAtHit.rail === false,
        `first ${kick.first} cueBefore ${kick.old.cueBefore} ` +
        `atHit ${kick.old.atHit} ` +
        `railAtHit ${JSON.stringify(kick.railAtHit)}`);
}

{
    // An object ball driven into a rail within the contact
    // substep. Measured, a real shot cannot quite produce it
    // here: the solver's cushion pair only exists once the ball
    // is within its prediction distance of the cushion, and
    // that distance is inside FROZEN_GAP - so a ball close
    // enough to push the cushion in the contact substep looks
    // frozen, and a ball clearly off the cushion pushes it the
    // substep after, which always counted. The tracker reading
    // is still pinned, the way section E pins its jaw: the
    // frozen snapshot is taken with ball 5 clearly off the
    // cushion, then the ball is moved to where the contact
    // substep finds it, cue ball touching it, both moving in.
    const t = g.contacts;
    const ball5 = () => g.rack.objectBalls.find((b) => b.number === 5);

    const arrange = (snapshotGap) => {
        setup([{ n: 5, x: LIM_X - snapshotGap, z: 0.4 }],
            { x: -1.5, z: -3.0 });
        t.reset();
        g.physicsWorld.step(1 / 60, () => t.update());
        const heldAtSnapshot = t.touching.has(ball5());
        put(ball5(), LIM_X - 0.004, 0.4);
        put(g.rack.cueBall, LIM_X - 0.004 - 2 * R + 0.01, 0.4);
        g.rack.cueBall.body.setLinvel({ x: 30, y: 0, z: 0 }, true);
        ball5().body.setLinvel({ x: 15, y: 0, z: 0 }, true);
        let updates = 0;
        g.physicsWorld.step(1 / 480, () => {
            updates += 1;
            t.update();
        });
        return {
            heldAtSnapshot,
            updates,
            first: t.firstContactBall,
            rail: t.railContact,
            balls: [...t.railBalls]
        };
    };

    const driven = arrange(0.02);

    check("F3 an object ball pushed into a rail in the contact " +
        "substep, not frozen to it: driven to a rail",
        driven.heldAtSnapshot === false && driven.updates === 1 &&
        driven.first === 5 && driven.rail === true &&
        driven.balls.includes(5),
        JSON.stringify(driven));

    const frozen = arrange(0.004);

    check("F4 the same substep with the ball frozen to that " +
        "rail at the shot's start: not driven to it",
        frozen.heldAtSnapshot === true && frozen.updates === 1 &&
        frozen.first === 5 && frozen.rail === false &&
        frozen.balls.length === 0,
        JSON.stringify(frozen));
}

sim.dispose();

console.log(`\n  ${passed} passed, ${failed} failed\n`);

process.exit(failed === 0 ? 0 : 1);
