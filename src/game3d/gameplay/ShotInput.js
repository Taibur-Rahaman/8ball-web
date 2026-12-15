// ============================================================
// SHOT INPUT (WS6, 2026-12-12)
// ============================================================
//
// The P0 shot fix, as pure decisions: no DOM, no Rapier, no
// scene, so the whole input path can be tested headlessly.
//
// ---- THE DEFECT ----
// Browser tests 11-12 Dec 2026: the player shot did not fire
// reliably - no shoot button / power bar visible, a cue-stick
// drag produced no shot, turns timed out on the 30-second clock.
// Every input source that existed was a DRAG with a hidden
// precondition:
//   * desktop: press-drag on the canvas charges; the power meter
//     is hidden (AimPowerUI starts setVisible(false)) until the
//     drag is already under way, so a player who never drags
//     never sees how to shoot;
//   * touch: the canvas drag only AIMS, power lives on a 26px
//     meter that only becomes interactive after the first touch,
//     and a release below MIN_SHOT_POWER cancels silently;
//   * the break: a press ON the cue ball grabs it for placement
//     instead of charging, so the first drag does nothing.
// A player who did none of those gestures exactly right got no
// shot at all, and nothing on screen said why.
//
// ---- THE FIX ----
// One more input source that has no hidden precondition: a
// SHOOT button (ui/ShootButton.js) that is always visible while
// aiming, plus a power bar that is always visible while aiming
// (GameplayScene._syncShotControls). The button fires through
// the SAME _fireShot() the drag release uses, so the network
// branch, the 8-ball call gate, ball-in-hand and the
// duplicate-shot lock are identical by construction, not by
// agreement.
//
// This module owns the two decisions every source shares:
//   * which power a SHOOT press means when nothing is charged
//     (a predictable medium stroke, not a guess and not zero);
//   * whether a shot may fire at all, from the same facts the
//     scene already checks, so the button can disable itself
//     instead of silently swallowing a tap.

/**
 * Below this a release is a cancel, not a shot. Mirrors
 * InputController3D.MIN_SHOT_POWER / ShotController3D.SHOT
 * .MIN_POWER (both 0.02) rather than restating a third number
 * the tests can pin: this module imports the input one, and
 * the shot one is asserted equal in Ws6PhysicsUiTest.
 */
import { MIN_SHOT_POWER } from "./InputController3D.js";

export { MIN_SHOT_POWER };

/**
 * Power a SHOOT press means when nothing is charged yet.
 *
 * 0.55 is a medium-firm stroke: powerToSpeed(0.55) is ~18.3 u/s
 * on the p^1.5 curve, enough to break the rack open from the
 * head spot and pot an ordinary ball with position to spare.
 * It was 0.5, and - the actual live-sweep defect (15 Dec 2026) -
 * it was INVISIBLE: the power bar showed 0 and SHOOT looked
 * uncharged, so the default read as a dribble and players
 * dragged a timid charge instead. The scene now displays this
 * effective power on the bar before any drag, and remembers
 * the last power the player actually fired with as the next
 * default (resolveShootPower's fallback), so the button means
 * the stroke the player last chose, not a hidden constant.
 */
export const DEFAULT_SHOOT_POWER = 0.55;

/**
 * Which power a SHOOT press fires with.
 *
 * A charge already in progress is respected: dragging to 0.8
 * and then tapping SHOOT fires at 0.8, not at the default. Only
 * a press with no usable charge falls back to the default, so
 * the button never fires a dribble and never silently cancels.
 *
 * Non-finite input is treated as no charge: a NaN power must
 * never reach the shot controller.
 *
 * @param {number} chargedPower - power currently held, 0..1
 * @param {number} [fallbackPower] - the remembered last-fired
 *   power; a missing or unusable memory falls back to
 *   DEFAULT_SHOOT_POWER rather than firing a dribble
 * @returns {number} power to fire with, always >= MIN_SHOT_POWER
 */
export function resolveShootPower(chargedPower, fallbackPower) {

    const charged = Number(chargedPower);

    if (Number.isFinite(charged) && charged >= MIN_SHOT_POWER) {
        return Math.max(0, Math.min(1, charged));
    }

    const fallback = Number(fallbackPower);

    if (Number.isFinite(fallback) && fallback >= MIN_SHOT_POWER) {
        return Math.max(0, Math.min(1, fallback));
    }

    return DEFAULT_SHOOT_POWER;

}

/**
 * The power the controls should SHOW before a drag: the charge
 * if there is one, otherwise exactly what a SHOOT tap would
 * fire. One function, so the bar can never display 0 while the
 * button secretly means something else.
 */
export function effectiveShootPower(chargedPower, fallbackPower) {
    return resolveShootPower(chargedPower, fallbackPower);
}

/**
 * Whether a shot may fire, from the facts the scene already
 * owns. Every term is a plain boolean the caller reads; this
 * function only combines them, so no caller can forget one.
 *
 * @param {object} state
 * @param {boolean} state.hasFired - a stroke already fired
 * @param {boolean} state.cueResting - cue ball is at rest
 * @param {boolean} state.ballInHand - ball is being placed
 * @param {boolean} state.turnCanAim - turn machine is AIMING/POWERING
 * @param {boolean} state.humanMayAct - it is this human's turn
 * @param {boolean} [state.pocketReady] - no pocket call owed, or
 *   one already named (2026-12-14: SHOOT used to look ready
 *   while the called-pocket gate refused every shot)
 * @param {boolean} [state.networkReady] - network gate open:
 *   connected, my turn, no shot already in flight (2026-12-14:
 *   the button read local facts only, so it looked live on the
 *   opponent's turn and while reconnecting)
 * @param {boolean} [state.strictPocketReady] - venue
 *   strictness (§5): at a strict venue a pocket must be
 *   selected before SHOOT enables. Defaults true and is
 *   true for every venue while the strictness config is
 *   disabled, so this term changes nothing until Sir / the
 *   client activate it. Computed by pocketPreconditionGate
 *   (shared/venue/venueRules.js), which keeps the break /
 *   open-table exemption.
 * @returns {boolean}
 */
export function canShootInput({
    hasFired,
    cueResting,
    ballInHand,
    turnCanAim,
    humanMayAct,
    pocketReady = true,
    networkReady = true,
    strictPocketReady = true
}) {

    return (
        !hasFired &&
        cueResting === true &&
        ballInHand !== true &&
        turnCanAim === true &&
        humanMayAct === true &&
        pocketReady === true &&
        networkReady === true &&
        strictPocketReady === true
    );

}
