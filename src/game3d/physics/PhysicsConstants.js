import { TABLE } from "../table/PoolTable.js";

// ============================================================
// PHYSICS CONSTANTS
// ============================================================
//
// Single place for tunable simulation values, so the physics
// module and the ball class cannot drift apart.
//
// ---- On scale ----
// The table is 9.6 world units long and a regulation 9ft table
// has a 2.54m playing surface, so:
//
//   1 world unit = 2.54 / 9.6 = 0.2646 m
//
// Every real-world measurement below is converted through
// METRES_PER_UNIT rather than hardcoded, so the whole
// simulation rescales correctly if TABLE dimensions change.

export const METRES_PER_UNIT =
    2.54 / TABLE.PLAY_LENGTH;

function metresToUnits(metres) {
    return metres / METRES_PER_UNIT;
}

// ------------------------------------------------------------
// Ball
// ------------------------------------------------------------
// Regulation American pool ball: 57.15mm diameter, 170g.

export const BALL_DIAMETER_M = 0.05715;

// ---- THE GAME'S BALLS ARE ABOUT 33% LARGER THAN REGULATION ----
//
// On a phone the cloth is about 270 CSS px across, and a ball in
// true proportion to it is about 12 px: small enough to be hard to
// read. The owner chose +15% (2026-12-06) from a side-by-side of
// regulation, +15% and +25%, then asked for them 10% bigger again
// (2026-12-07), and 5% bigger again later that day:
// 1.15 x 1.10 x 1.05 = 1.32825. Mobile pool games draw balls
// larger than regulation for the same reason.
//
// The pockets are deliberately NOT scaled with them. The corner
// mouths stay the design board's size, which is now about 1.76 ball
// widths across the cushion noses - tighter than a regulation table
// (about 2.0), and below the 1.8 that BallSizeTest used to hold as
// its guard. That was a decision, not an accident: the owner was
// told corner pots get harder and chose the size anyway, with
// wider pockets on offer if it plays too tight. With regulation
// balls it was about 2.3; at +15%, 2.03; at x1.265, 1.85.
//
// This is a physics value, not a drawing one. The collider, the
// rack spacing, the ghost ball, ball-in-hand overlap and the
// server's simulation (which runs this same module through
// GameplayScene) all read BALL_RADIUS, so client and server agree
// by construction. server/game/PoolMatchState.js keeps a literal
// copy for its placement bounds; BallSizeTest pins the two
// together.
export const BALL_SIZE_SCALE = 1.32825;

export const BALL_RADIUS =
    metresToUnits(BALL_DIAMETER_M * BALL_SIZE_SCALE / 2);

export const BALL_MASS = 0.17;

// Cloth drag.
//
// ---- WAS 0.55, NOW 0 - and that is the point ----
// This existed for exactly one reason, recorded in its original
// comment: "Rapier has no rolling-resistance model, so linear
// damping stands in for it... Tuned for a plausible roll-out, not
// measured." CLOTH_ROLLING_DECEL below is that rolling-resistance
// model, measured rather than guessed, so the stand-in is now
// double-counting the same physical effect.
//
// Keeping both was tried and does not work. Coast distance for
// the MINIMUM shot the game can play (power 0.02, 3.515 u/s),
// against the 4.800u from the cue ball's start to the nearest
// racked ball:
//
//   damping 0.55 alone      6.39u   reaches the rack
//   damping 0.55 + decel    3.22u   CANNOT reach the rack
//   decel alone             8.17u   reaches the rack
//
// The bottom row is also the physically correct one: 8.17u is
// 2.16m, which is what v^2/2a gives for 0.93 m/s on real cloth.
// With both laws active every shot below power ~0.18 died before
// touching a ball, a soft break never reached the rack, and a
// full-power break potted nothing.
//
// Velocity-proportional drag is air resistance, and at billiard
// speeds and ball mass that is negligible. Zero is not a
// simplification here - it is the absence of a force that was
// only ever a placeholder.
export const BALL_LINEAR_DAMPING = 0;

// ---- WAS 0.8, AND IT WAS FIGHTING THE CLOTH ----
//
// Rapier's angular damping is a velocity-proportional torque with
// no physical origin here: there is no air resistance worth
// modelling at billiard speeds, and the real torque on a ball
// comes from the cloth, which is now modelled explicitly in
// ClothContact.
//
// While RollingModel simply ASSIGNED omega = (n x v)/R this did
// no harm - the assignment overwrote whatever damping had done.
// Once friction has to BUILD the spin, damping removes part of
// what it just built, and the error is measurable against the
// closed form. A pure 8 u/s slide must reach rolling at 5/7 of
// its speed, 5.714286:
//
//   damping 0.8   ->  5.4922   (3.9% low)
//   damping 0     ->  5.7143   (exact, to 4 decimal places)
//
// The same run at 4 u/s: 2.8043 against 2.8571 with damping,
// 2.8572 without.
//
// So this is not a tuning choice. Any nonzero value here is a
// second, unphysical friction acting on rotation only, and it
// silently biases every spin-dependent result.
//
// Spin about the VERTICAL axis is the one thing this leaves
// undamped: it produces no slip at the contact (omega x r has no
// Y component to oppose it), so cloth friction cannot touch it.
// Real cloth does drill-damp it. That model is deliberately NOT
// invented here - see the note in RollingModel.
export const BALL_ANGULAR_DAMPING = 0;

// Ball-on-ball collisions are close to elastic.
export const BALL_RESTITUTION = 0.94;

// Ball-on-ball sliding friction: 0.06 (lowered from 0.18 on
// 2026-12-15, Wave 4 measured pass; the P1 batch deliberately
// left this for its own measurement).
//
// Published values: pooltool's default ball-ball coefficient is
// 0.05; Alciatore's throw analysis uses mu = 0.06 as the average
// ball-ball coefficient (Marlow's measurements are speed-
// dependent, ~0.11 at very low sliding speed falling toward
// 0.01 at high speed, so no single constant is exact); the
// commonly quoted range is 0.03-0.08. 0.18 was 3x the published
// average - chalky/dirty-ball territory, not clean phenolic.
//
// Measured on this engine (object-ball throw off the line of
// centres, centre-ball strike; full table in
// BallBallFrictionTest and the Wave 4 summary):
//
//   cut        15°    30°    45°    60°
//   mu 0.18, rolling 12 u/s   2.07°  3.37°  3.99°  4.26°
//   mu 0.18, skidding 12 u/s  1.65°  5.24°  6.14°  6.37°
//   mu 0.06, rolling 12 u/s   0.53°  0.82°  0.90°  0.90°
//   mu 0.06, skidding 12 u/s  0.70°  2.38°  2.66°  2.87°
//
// At 0.06 the skidding throw sits just under the theoretical
// sliding-throughout cap arctan(mu) = 3.43°, and rolling throw
// is the ~1° a real table gives - cut shots now go where the
// ghost-ball line says, with a small, learnable throw, instead
// of being dragged several degrees off it. PracticeAI's throw
// compensation was re-measured and re-fit in the same pass
// (see potCandidates); without that, every bot cut shot would
// have been aimed for throw that no longer happens.
//
// COUPLING: this value also feeds ball-cushion friction through
// Rapier's default Average combine rule. CUSHION_FRICTION below
// was raised in the same change to keep the effective cushion
// friction exactly where it was - read that note before
// touching either number alone.
export const BALL_FRICTION = 0.06;

// Balls are small and get fast; without continuous collision
// detection a hard shot can tunnel straight through a cushion
// between two steps.
export const BALL_CCD = true;

// ------------------------------------------------------------
// Cushions
// ------------------------------------------------------------
// Rubber cushions absorb noticeably more energy than a ball.
//
// 0.84 (raised from 0.72 on 2026-12-14, P1 recalibration).
// The physics investigation called 0.72 "plausible but on the
// dead side": real cushion restitution sits around 0.75-0.85,
// and combined with the old cloth decel the rails played
// noticeably deader than a real table - position play off a
// rail died instead of running. 0.84 is near the lively end
// of the real range without reaching pinball: rebound speed
// rises ~17% over 0.72. The Min combine rule in
// PhysicsWorld3D means this value IS the effective
// restitution (min(ball 0.94, cushion)), not an average.
export const CUSHION_RESTITUTION = 0.84;

// 0.34 (raised from 0.22 on 2026-12-15, same change as
// BALL_FRICTION 0.18 -> 0.06). This is NOT a cushion retune.
// Friction keeps Rapier's default Average combine rule (only
// restitution was moved to Min - see PhysicsWorld3D), so the
// effective ball-cushion friction is the average of the two
// colliders:
//
//   before: (0.18 + 0.22) / 2 = 0.20
//   after:  (0.06 + 0.34) / 2 = 0.20
//
// The physics investigation called the old effective ~0.20
// plausible, and the Wave 4 pass was scoped to ball-ball throw,
// so the cushion keeps its measured behaviour exactly:
// tangential-speed retention on rebound reproduced to 3 decimal
// places at 4/8/16 u/s and 30/45/60° (BallBallFrictionTest
// pins it). Leaving this at 0.22 would have silently dropped
// effective cushion friction to 0.14 and made every rail
// rebound run wider - a second, unasked-for physics change
// riding on the first. If cushion friction is ever retuned on
// purpose, retune the EFFECTIVE value and re-derive this
// constant from BALL_FRICTION.
export const CUSHION_FRICTION = 0.34;

// ------------------------------------------------------------
// Cloth
// ------------------------------------------------------------

export const CLOTH_RESTITUTION = 0.1;

// Sliding friction between ball and cloth.
//
// This was dead configuration until CP29: it is set on the floor
// collider, and that collider is a sensor, so nothing ever used
// it. RollingModel now consumes it as the Coulomb coefficient for
// the planar contact, which is what the name always claimed it
// was. The value is unchanged.
export const CLOTH_FRICTION = 0.2;

// The load pressing a ball onto the cloth, expressed as an
// acceleration.
//
// Coulomb friction is mu * N, and N would normally come from
// gravity via the contact the solver resolves. Here gravity is
// zero and the cloth is a sensor (see GRAVITY below and
// PhysicsWorld3D._createFloor), so there is no normal force to
// read - the simulation deliberately has no vertical dimension to
// generate one.
//
// The weight is therefore supplied rather than measured: one
// standard gravity, converted through METRES_PER_UNIT like every
// other real measurement here. This is the only quantity in the
// cloth model that the engine cannot provide, and it is stated
// explicitly rather than folded into the friction coefficient, so
// that mu keeps meaning mu.
export const CLOTH_NORMAL_GRAVITY = 9.81 / METRES_PER_UNIT;

// Rolling resistance, as a CONSTANT deceleration.
//
// ---- why this exists alongside BALL_LINEAR_DAMPING ----
// Rapier's linear damping is velocity-proportional (dv/dt = -kv),
// so total coast distance is v/k - LINEAR in v. Real cloth
// resists a rolling ball with a roughly constant retarding force,
// giving dv/dt = -a and a coast distance of v^2/2a - QUADRATIC in
// v, which dies far faster at the slow end.
//
// The difference is not cosmetic. A full-ball hit leaves the cue
// ball with (1-e)/2 = 2.97% of its impact speed, straight down
// the line the object ball just took. Measured coast for that
// residual, object ball 0.60u from a corner pocket:
//
//   power  residual   coast (v/0.55)   scratched
//   0.40   0.272 u/s     0.494 u          no
//   0.50   0.376 u/s     0.684 u         YES
//   0.60   0.502 u/s     0.913 u         YES
//   0.90   1.022 u/s     1.858 u         YES
//
// 0.913u is 24cm of dead-straight follow from a ball crawling at
// 0.13 m/s; real cloth stops it in about 4cm. The pocket capture
// radius is 0.2205u, so the cue ball arrives in the pocket the
// object ball just entered.
//
// Raising BALL_LINEAR_DAMPING could never have fixed this:
// killing the crawl needs k ~ 3.0, which would stop a 17 u/s ball
// after 5.6u and make the break look dead. The SHAPE of the law
// was wrong, not its constant - which is why this replaces the
// damping rather than joining it. See BALL_LINEAR_DAMPING above.
//
// NOT a fix for every straight-on scratch, and it should not be.
// A full-ball hit on a ball 0.6u from the pocket at power 0.90
// leaves the cue ball 1.03 u/s at 0.75u out, and v^2/2a carries
// it 0.70u - into the pocket. That is real stun follow-through,
// and it is why players avoid dead-straight pots. What was wrong
// before was the MAGNITUDE at ordinary speeds, not the existence
// of follow.
//
// 0.1 m/s^2 (halved from 0.2 on 2026-12-14, P1
// recalibration). The physics investigation (issue 8) found
// 0.2 at the high end of published figures: rolling-resistance
// mu of 0.005-0.01 - the range commonly quoted for real cloth -
// is 0.05-0.10 m/s^2, and pooltool's measured model sits at
// about half the old value. Balls died noticeably faster than
// on real cloth, which read as a heavy table, especially
// combined with the squared power curve (also recalibrated
// 2026-12-14, see ShotController3D). 0.1 is the TOP of the
// published range - the conservative end of the evidence, not
// the slickest cloth anyone has measured.
//
// The coast arithmetic above was measured at 0.2 and is kept
// as the record of why the LAW is constant-deceleration; at
// 0.1 every coast distance there doubles. The minimum shot
// still reaches the rack: MIN_SPEED was lowered in the same
// recalibration, and the pair was checked together
// (ClothRollingResistanceTest).
export const CLOTH_ROLLING_DECEL = 0.1 / METRES_PER_UNIT;

// ------------------------------------------------------------
// World
// ------------------------------------------------------------
//
// Gravity is zero. The table is horizontal and balls are
// constrained to the cloth plane, so downward gravity would
// only add a constant force fighting the floor collider for no
// simulation benefit. Vertical motion (jumps, masse) is out of
// scope; when it is added, gravity becomes -9.81 / METRES_PER_UNIT
// and the Y translation lock in PoolBall comes off.
export const GRAVITY = Object.freeze({ x: 0, y: 0, z: 0 });

// Fixed physics timestep, independent of render frame rate.
//
// 480Hz, not the more usual 120Hz, because these balls are tiny
// relative to their speed. A 25 u/s break moves a ball 0.208u
// per step at 1/120 - almost a full ball diameter (0.216u) - so
// contacts are only detected once balls are already deeply
// overlapped, and the solver pushes them apart with a visible
// pop. Measured worst-case interpenetration during a 15-ball
// break:
//
//   1/120  ->  74% of a diameter
//   1/240  ->  29%
//   1/480  ->   6%
//
// Solver iterations and CCD substeps were measured too and made
// no difference; timestep is the only lever that matters here.
// CCD still earns its place by preventing tunneling through the
// thin cushion colliders.
//
// Cost is small: 8 substeps/frame at 60fps, ~0.3ms, under 2% of
// the frame budget with 16 balls.
export const FIXED_TIMESTEP = 1 / 480;

// Guard against the spiral of death: if a frame takes very long
// (tab backgrounded, breakpoint hit), do not try to catch up on
// every missed step at once. Must exceed the 8 substeps a normal
// 60fps frame needs, or the accumulator is permanently behind.
//
// 32 (raised from 16 on 2026-12-14): 32/480 = 66.7ms of
// simulation per rendered frame, so play stays real-time down
// to ~15fps. At 16 the ceiling was 33.3ms/frame and every
// device under 30fps played the whole shot - and the turn
// handover timed off it - in slow motion. Per-step physics is
// unchanged; only how many steps one frame may run.
export const MAX_STEPS_PER_FRAME = 32;

// ------------------------------------------------------------
// Sleep threshold
// ------------------------------------------------------------
// Below this speed a ball counts as stopped. Used by the turn
// logic later to decide when a shot has settled.
export const REST_SPEED = 0.02;
