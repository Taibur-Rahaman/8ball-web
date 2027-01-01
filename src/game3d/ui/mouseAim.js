// ============================================================
// THE MOUSE'S AIM (2027-01-01)
// ============================================================
//
// On a computer the cue points at the mouse. The power bar, the spin
// ball and the fine-aim buttons stand beside the table, and the cue
// followed the hand there too: a player aimed at the rack, went to
// the bar and pulled, and the shot went towards the bar.
//
// Two rules, for a mouse only. A finger has no hover, so on a phone
// nothing changes (see InputController3D).
//
//   1. One click on the table holds the aim. The cue stays still,
//      wherever the mouse goes, until the next click on the table.
//   2. Without a click, a mouse that reaches a control gives the aim
//      back: the cue returns to where it pointed when the mouse last
//      stopped on the table, and stays there while the control is
//      used.
//
// Pure: no page, no clock, no scene. Each move is passed in, and the
// answer says whether the cue follows, or where it goes back to.
// Kept out of gameplay/ for the same reason as cueHold.js: it stays
// outside the physics digest's scope (scripts/physics-digest.mjs).

/** A mouse that hasn't moved for this long has stopped, in ms. */
export const STOP_MS = 90;

// A hand on a touchpad crosses the screen in two or three swipes and
// lifts in between. Such a stop isn't an aim. It's known by the swipe
// before it (long, quick, and straight for the control) and by how
// short it was. A player who looks along the cue takes longer.
const LIFT_MS = 350;
const SWIPE_PX = 80;
const SWIPE_SPEED = 0.5;       // px per ms
const SWIPE_STRAIGHT = 0.85;   // of its length is gained on the control

/** How many stops are remembered. */
const KEEP = 8;

const between = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

/** Was this stop only a pause on the way from `from` to the control? */
function onTheWay(from, stop, control) {

    const step = between(from, stop);

    return stop.waited < LIFT_MS &&
        step >= SWIPE_PX &&
        step / Math.max(1, stop.took) >= SWIPE_SPEED &&
        between(from, control) - between(stop, control) >=
            step * SWIPE_STRAIGHT;

}

export default class MouseAim {

    constructor() {

        this.reset();

    }

    /**
     * A new turn, a shot on its way, a ball in hand, a finger on the
     * table: nothing is held and nothing is remembered.
     */
    reset() {

        /** The aim is held by a click. */
        this.held = false;

        this._onControl = false;
        this._stops = [];
        this._last = null;
        this._since = 0;

    }

    /**
     * The mouse moved over the table.
     *
     * @param {{x: number, y: number, at: number, from?: number}} mouse
     *   in screen pixels; when it got there, in ms, and when it set off
     * @param {number} angle - where the cue points before this move
     * @param {boolean} [onBall] - whether it points at a ball there
     * @returns {boolean} whether the cue follows the mouse
     */
    move(mouse, angle, onBall = true) {

        if (this.held) {
            return false;
        }

        const last = this._last;
        const from = Number.isFinite(mouse.from) ? mouse.from : mouse.at;

        if (this._onControl || !last) {

            // The first move of a turn, or back from a control: what
            // the cue points at now is an aim the player has seen.
            this._onControl = false;
            this._stops = [{
                x: mouse.x, y: mouse.y, angle, onBall,
                waited: Infinity, took: Infinity
            }];
            this._since = from;

        } else if (from - last.at >= STOP_MS) {

            this._stops.push({
                x: last.x, y: last.y, angle, onBall,
                waited: from - last.at,
                took: last.at - this._since
            });

            if (this._stops.length > KEEP) {
                this._stops.shift();
            }

            this._since = from;

        }

        this._last = { x: mouse.x, y: mouse.y, at: mouse.at };

        return true;

    }

    /**
     * The mouse is on a control.
     *
     * @param {{x: number, y: number}} mouse
     * @returns {number|null} the angle the cue goes back to, once per
     *   visit, or null when it stays as it is
     */
    leave(mouse) {

        if (this.held || this._onControl || this._stops.length === 0) {
            return null;
        }

        const stops = this._stops;
        let i = stops.length - 1;

        while (i > 1 && onTheWay(stops[i - 1], stops[i], mouse)) {
            i -= 1;
        }

        // The first stop is only where the mouse came from. The cue
        // goes back that far when it pointed at a ball there and no
        // longer does: the break, with the hand gone straight to the
        // bar. Otherwise the one stop since then is the player's aim.
        if (i === 1 && stops[0].onBall && !stops[1].onBall &&
            onTheWay(stops[0], stops[1], mouse)) {
            i = 0;
        }

        const { angle } = stops[i];

        this._stops = [];
        this._last = null;
        this._onControl = true;

        return angle;

    }

    /**
     * A click on the table: holds the aim, or lets go of it.
     *
     * @returns {boolean} whether the aim is held now
     */
    click() {

        const held = !this.held;

        this.reset();
        this.held = held;

        return held;

    }

}
