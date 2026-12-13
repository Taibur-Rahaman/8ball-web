// ============================================================
// CONTACT TRACKER
// ============================================================
//
// Records which object ball the cue ball struck FIRST, and
// whether any ball reached a cushion afterwards. Both are
// required to judge a legal shot.
//
// Reads Rapier's narrow phase rather than deriving contacts from
// positions. A distance check would disagree with the solver at
// exactly the moments that matter - a graze at speed, or two balls
// resting in contact - and the rules must agree with the
// simulation that actually ran.
//
// ---- ONLY A REAL TOUCH COUNTS (2026-12-07) ----
//
// This used to take every pair world.contactPairsWith lists, and
// that list is not of touching pairs: it is every pair the broad
// phase thinks MIGHT touch, built from square bounding boxes with a
// margin. Measured, a cue ball rolling past a ball 0.012 away was
// recorded as hitting it; diagonally, where square boxes reach
// furthest, about half a ball's width away; and a ball resting
// against the cue ball was "hit" by a shot played straight away
// from it. So a player could be called for a foul on a ball the
// cue ball never touched - the worst kind of bug in a match for
// money. The cushion check had the same fault: a ball resting by a
// cushion, or rolling past one, counted as reaching it.
//
// Now a pair counts only when the solver actually pushed the two
// apart in that step: a normal impulse in their contact manifold
// (TOUCH_IMPULSE). That is the simulation's own word that they
// met. Measured on this engine: every real contact - the thinnest
// graze at the slowest pace up to a full-power break - carries an
// impulse of 0.027 or more; every near miss, and every ball merely
// resting against another or against a cushion, carries none. When
// two balls are first pushed in the same step, the one pushed
// harder is taken as the one hit first.
//
// ---- A CUSHION COUNTS ONLY AFTER THE HIT (2026-12-07) ----
//
// The rule, word for word from the WPA rules:
//
//   3.3 No Rail after Contact. If no ball is pocketed on a shot,
//   the cue-ball must contact an object-ball, and after that
//   contact at least one ball (cue-ball or any object-ball) must be
//   driven to a rail, or the shot is a foul.
//
//   2.7 Driven to a Rail. A ball is said to be driven to a rail if
//   it is not touching that rail and then touches that rail. A ball
//   touching a rail at the start of a shot (said to be "frozen" to
//   the rail) is not considered driven to that rail unless it leaves
//   the rail and returns.
//
// railContact used to take any cushion at any moment of the shot.
// So the cushion the cue ball comes off on a kick counted, and a
// kick that only just reached its ball was legal; and a ball frozen
// to a cushion, nudged into it, counted as driven there - the
// classic soft safety that is a foul everywhere else. Now a ball
// meeting a cushion counts only when:
//
//   - the first ball has been hit - in an earlier substep, or in
//     THIS one. A cushion met in the same substep as the hit used
//     not to count, on the reading that it was not "after" it;
//     but an object ball a hair off a rail, struck firmly into it
//     within the contact substep, reached that rail because of
//     the hit and for no other reason, and calling that a foul
//     was a false one. Causally it is after contact, so it
//     counts - for the cue ball too, unless the cue ball was
//     already on that cushion before the hit (frozen to it, or
//     off it on a kick and not yet away), which the second
//     condition already holds. A cushion met before any hit -
//     the kick on the way in - still never counts.
//   - the ball was not touching that cushion when the shot began
//     (FROZEN_GAP), nor met it before the hit - or it has been off
//     it since (LEAVE_GAP) and come back.
//
// railBalls (the four-to-a-rail break test) follows the same
// definition; object balls only move after the hit anyway. A rail
// is the whole cushion, the pocket jaws at its ends included (see
// _groupRails), so a frozen ball run along its rail into that
// rail's own jaw has not been driven to a rail either.
//
// PhysicsWorld3D is not modified: this only queries it.

/**
 * The least normal impulse, in the solver's units, that counts as
 * a touch. Far below the smallest real contact measured (0.027)
 * and above solver noise (none was seen: non-touching pairs read
 * exactly zero).
 */
export const TOUCH_IMPULSE = 1e-5;

/**
 * Touching a cushion, for the frozen rule: no further than this
 * from it - about 2.6 mm at this table's scale, a pixel or less on
 * a phone. Balls seldom stop exactly on a cushion here; measured,
 * the ones that look frozen rest 0.2 to 2 mm off it. A ball that
 * looks frozen to the players is treated as frozen.
 */
export const FROZEN_GAP = 0.01;

/**
 * Off a cushion it was touching: further than this from it (about
 * 5 mm). Twice FROZEN_GAP, so a ball shivering against a cushion is
 * not taken for one that left and came back.
 */
export const LEAVE_GAP = 0.02;

/** The largest normal impulse between two colliders in the last step. */
function pushBetween(world, a, b) {

    let largest = 0;

    world.contactPair(a, b, (manifold) => {

        const n = manifold.numContacts();

        for (let i = 0; i < n; i += 1) {
            const impulse = manifold.contactImpulse(i);
            if (impulse > largest) {
                largest = impulse;
            }
        }

    });

    return largest;

}

export default class ContactTracker {

    /**
     * @param {PhysicsWorld3D} physicsWorld
     * @param {PoolRack} rack
     */
    constructor(physicsWorld, rack) {

        this.physicsWorld = physicsWorld;
        this.rack = rack;

        // collider handle -> ball, rebuilt on reset because
        // pocketed balls have their colliders removed.
        this.ballsByCollider = new Map();

        // Cushion collider handles, for rail detection.
        this.cushionHandles = new Set();

        // The six rails, each a straight cushion and the two pocket
        // jaws at its ends, as lists of colliders; and each cushion
        // collider's rail. See _groupRails.
        this.rails = [];
        this.railOf = new Map();

        this.rebuildIndex();

        this.reset();

    }

    rebuildIndex() {

        this.ballsByCollider.clear();

        for (const ball of this.rack.balls) {

            // Pocketed balls have had their collider nulled.
            if (!ball.collider) {
                continue;
            }

            this.ballsByCollider.set(
                ball.collider.handle,
                ball
            );

        }

        this.cushionHandles.clear();

        for (const cushion of this.physicsWorld.colliders.cushions) {
            this.cushionHandles.add(cushion.handle);
        }

        this._groupRails();

    }

    /**
     * ---- A RAIL IS THE WHOLE CUSHION, JAWS INCLUDED (2026-12-07) ----
     *
     * The physics builds each rail as a straight cushion plus a
     * separate collider for the angled facing at each pocket - the
     * jaw. On a real table that facing is the same rubber, the end
     * of the same rail. So the frozen rule (WPA 2.7) holds the whole
     * rail: a ball frozen to a rail and rolled along it into that
     * rail's own jaw has not been driven to a rail. Measured, every
     * jaw overlaps exactly one straight cushion (it is built on its
     * end) and is at least 0.5 from every other, so each jaw joins
     * the cushion it overlaps.
     */
    _groupRails() {

        const colliders = this.physicsWorld.colliders;
        const segments = Array.isArray(colliders.cushionSegments)
            ? colliders.cushionSegments
            : [];

        this.rails = segments.map((segment) => [segment]);
        this.railOf.clear();

        segments.forEach((segment, index) => {
            this.railOf.set(segment.handle, index);
        });

        for (const cushion of colliders.cushions) {

            if (this.railOf.has(cushion.handle)) {
                continue;
            }

            let rail = -1;
            let nearest = Infinity;

            segments.forEach((segment, index) => {
                const contact = cushion.contactCollider(segment, 0.25);
                if (contact && contact.distance < nearest) {
                    nearest = contact.distance;
                    rail = index;
                }
            });

            // Built on a cushion's end, it overlaps it; anything
            // else is a rail of its own.
            if (rail < 0) {
                rail = this.rails.length;
                this.rails.push([]);
            }

            this.rails[rail].push(cushion);
            this.railOf.set(cushion.handle, rail);

        }

    }

    /** Clears per-shot observations. Call at the start of a shot. */
    reset() {

        this.firstContactBall = null;
        // A ball was driven to a cushion after the first hit.
        this.railContact = false;
        // Object balls (by number) driven to a cushion. Needed for
        // the WPA legal-break test (four to a rail).
        this.railBalls = new Set();

        // Every ball-ball pair seen, useful for debugging.
        this.contactCount = 0;

        // ball -> Set(rail): each rail a ball is touching and has
        // not been off since - frozen to it when the shot began, or
        // met before the hit. A push from any part of one of these
        // rails does not count. Taken on the shot's first update,
        // from where the balls are then (the first substep has run;
        // a ball struck away from its rail has left it, which is
        // the same thing).
        this.touching = null;

        // True from the update after the first hit. Rail credit
        // no longer waits for it - a cushion met in the hit's own
        // substep counts (see the header) - but the field stays:
        // it is the tracker's record of which side of the hit
        // substep the shot is on, and tests set it directly.
        this.afterHit = false;

    }

    /** The rail a cushion collider belongs to. */
    _railFor(cushion) {
        return this.railOf.has(cushion.handle)
            ? this.railOf.get(cushion.handle)
            : `handle:${cushion.handle}`;
    }

    /** The colliders of a rail (one, for a cushion of its own). */
    _railColliders(rail, fallback) {
        return typeof rail === "number" ? this.rails[rail] : [fallback];
    }

    /** Notes that `ball` is touching the rail `cushion` is part of. */
    _hold(ball, cushion) {

        let held = this.touching.get(ball);

        if (!held) {
            held = new Map();
            this.touching.set(ball, held);
        }

        const rail = this._railFor(cushion);

        held.set(rail, this._railColliders(rail, cushion));

    }

    /**
     * The rails each ball is touching as the shot begins. Every
     * cushion is asked, not only the broad phase's candidates: once
     * a shot, and it does not depend on how wide the broad phase's
     * margin happens to be.
     */
    _noteFrozen() {

        this.touching = new Map();

        for (const ball of this.rack.balls) {

            if (!ball.collider) {
                continue;
            }

            for (const cushion of this.physicsWorld.colliders.cushions) {
                if (ball.collider.contactCollider(cushion, FROZEN_GAP) !== null) {
                    this._hold(ball, cushion);
                }
            }

        }

    }

    /** Lets go of every rail a ball has moved off - all of it. */
    _noteLeaving() {

        for (const [ball, held] of this.touching) {

            for (const [rail, parts] of held) {
                if (!ball.collider || parts.every((part) =>
                    ball.collider.contactCollider(part, LEAVE_GAP) === null)) {
                    held.delete(rail);
                }
            }

            if (held.size === 0) {
                this.touching.delete(ball);
            }

        }

    }

    /**
     * Call once per physics frame while a shot is running.
     */
    update() {

        const world = this.physicsWorld.world;

        if (!world) {
            return;
        }

        const cueBall = this.rack.cueBall;

        if (this.touching === null) {
            this._noteFrozen();
        } else {
            this._noteLeaving();
        }

        // ---- first object ball struck by the cue ball ----
        //
        // Recorded once and never overwritten. Only a ball the
        // solver actually pushed counts (see the header); when two
        // are pushed in the same step, the one pushed harder.
        if (this.firstContactBall === null && cueBall.collider) {

            let first = null;
            let hardest = TOUCH_IMPULSE;

            world.contactPairsWith(
                cueBall.collider,
                (other) => {

                    const ball =
                        this.ballsByCollider.get(other.handle);

                    if (!ball || ball.isCueBall) {
                        return;
                    }

                    const push = pushBetween(world, cueBall.collider, other);

                    if (push > hardest) {
                        hardest = push;
                        first = ball;
                    }

                }
            );

            if (first) {
                this.firstContactBall = first.number;
                this.contactCount += 1;
            }

        }

        // ---- was anything driven to a cushion after the hit? ----
        // Every ball is sampled every frame (no early return): the
        // legal-break test needs to know HOW MANY object balls
        // reached a cushion, not only whether one did.
        for (const ball of this.rack.balls) {
            if (!ball.collider) {
                continue;
            }
            if (!ball.isCueBall && this.railBalls.has(ball.number)) {
                continue;
            }
            world.contactPairsWith(
                ball.collider,
                (other) => {

                    // A cushion that really pushed the ball, not one
                    // it is resting by or rolling past.
                    if (!this.cushionHandles.has(other.handle) ||
                        pushBetween(world, ball.collider, other) <= TOUCH_IMPULSE) {
                        return;
                    }

                    // Before the hit: not after it, ever. The ball
                    // is on this cushion now, so it must leave and
                    // come back to count. firstContactBall is
                    // settled above, before this loop, so "no hit
                    // yet" is exactly firstContactBall === null -
                    // a hit in THIS substep is already known here,
                    // and a cushion met in that substep counts
                    // (see the header): an object ball can only
                    // have been driven there by the hit, and the
                    // cue ball counts too unless it was already
                    // held on this rail from before the hit.
                    if (this.firstContactBall === null) {
                        this._hold(ball, other);
                        return;
                    }

                    // Frozen to this rail, or on it since before the
                    // hit, and not off it since - wherever along it,
                    // jaws included. This is also what keeps a
                    // same-substep push from counting for a ball
                    // that was already on the cushion: frozen balls
                    // nudged in, and a cue ball still on its kick
                    // cushion when it reaches its ball.
                    const held = this.touching.get(ball);

                    if (held && held.has(this._railFor(other))) {
                        return;
                    }

                    this.railContact = true;

                    if (!ball.isCueBall) {
                        this.railBalls.add(ball.number);
                    }

                }
            );
        }

        if (this.firstContactBall !== null) {
            this.afterHit = true;
        }

    }

}
