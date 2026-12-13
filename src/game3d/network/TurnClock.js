/**
 * The client's view of the server's turn deadline.
 *
 * =====================================================================
 * WHY THIS EXISTS AS A SEPARATE, PURE MODULE
 * =====================================================================
 *
 * A countdown that says "12" while the server is about to forfeit
 * the match is worse than no countdown, because the player trusts
 * it and stops hurrying. So the arithmetic that turns a server
 * payload into a number of seconds is not scattered through a
 * render method where it cannot be tested. It lives here, pure,
 * with no DOM and no timers, and the HUD only draws what it
 * returns.
 *
 * =====================================================================
 * THE ONE RULE: NEVER COMPARE THE SERVER'S CLOCK TO OURS
 * =====================================================================
 *
 * The obvious implementation is `turnDeadline - Date.now()`. It is
 * wrong, and it is wrong in a way that is invisible in development
 * and vicious in production: it silently assumes the player's
 * machine agrees with the server about what time it is. Phones with
 * a manually set clock, machines mid-NTP-correction, and anything
 * in a wrong timezone with a broken RTC will all disagree - by
 * minutes, sometimes by days. A player whose clock is five minutes
 * fast would watch a turn timer that is already expired, on every
 * single turn, forever.
 *
 * So the server sends a PAIR - serverNow and turnDeadline - and
 * this module reads only the DIFFERENCE between them:
 *
 *     remaining = (turnDeadline - serverNow) - (localNow - localAtReceipt)
 *                 \_______________________/   \_________________________/
 *                  how long the turn had        how long we have been
 *                  left when the server          holding the message,
 *                  spoke - SERVER clock          measured on OUR clock
 *                                                as a DURATION only
 *
 * Both halves are durations. Neither is an absolute time compared
 * across machines. The local clock is used only to measure elapsed
 * time since the message arrived - which it can do correctly even
 * if it is set to the wrong century - and network latency simply
 * makes the countdown marginally conservative, which is the safe
 * direction to be wrong in.
 *
 * =====================================================================
 * THREE STATES, NOT TWO
 * =====================================================================
 *
 * FIRST_TURN  - the opening turn, longer window, because the clock
 *               starts when READY lands and READY does not wait for
 *               the 3D engine to finish downloading.
 * NORMAL_TURN - an ordinary turn.
 * null        - there is NO running turn: game over, rematch, a
 *               match that is not PLAYING, or a deadline the server
 *               could not determine.
 *
 * The third is why phase is a nullable string rather than an
 * isFirstTurn boolean. `false` reads as "ordinary turn" and is
 * exactly how an expired countdown survives a game ending.
 */

/**
 * Seconds left at which the shot clock warns: big pulse + a
 * sound, once per turn. WS6 (2026-12-12). The server still
 * decides when the turn ends; this is display only, and the
 * HUD reads this constant rather than restating 10.
 */
export const SHOT_CLOCK_WARNING_SECONDS = 10;

/**
 * Mirrors the server's TURN_PHASE.
 *
 * Duplicated rather than imported because src/ is browser code
 * and server/ is not - the bundle must not reach across that
 * boundary. TurnClockTest pins these strings against the server's
 * own export so the duplication cannot drift silently.
 */
export const TURN_PHASE = Object.freeze({
    FIRST: "FIRST_TURN",
    NORMAL: "NORMAL_TURN"
});

/**
 * Absent is not the same as null, and the difference matters.
 *
 * null      - "there is no deadline". Clear the clock.
 * absent    - "this message says nothing about the deadline".
 *             Leave whatever is running alone.
 *
 * The distinction is load-bearing. A post-accept shot rejection
 * sends the authoritative board WITHOUT deadline fields, because
 * a rejected shot does not change whose turn it is - the clock
 * that is running is still correct and must keep running. If
 * absent were treated as null, every rejected shot would wipe the
 * opponent's countdown; if null were treated as absent, the
 * countdown would survive the game it belonged to.
 *
 * @param {object|null|undefined} payload
 * @returns {boolean}
 */
function mentionsDeadline(payload) {

    return Boolean(payload)
        && Object.prototype.hasOwnProperty.call(payload, "turnDeadline");

}

export class TurnClock {

    /**
     * @param {object} [options]
     * @param {() => number} [options.now] - injectable local clock.
     *        Tests drive this; production leaves it as Date.now.
     *        It is only ever read as a DURATION source, never
     *        compared against a server timestamp.
     */
    constructor(options = {}) {

        this.now = options.now || (() => Date.now());

        /**
         * Milliseconds the turn had left AT THE MOMENT THE SERVER
         * SPOKE, on the server's own clock. Null when no turn is
         * running.
         */
        this.windowMs = null;

        /** Local timestamp when that message arrived. */
        this.receivedAtLocal = null;

        /** FIRST_TURN, NORMAL_TURN, or null. */
        this.phase = null;

        /**
         * The shot clock's own length, when the server sends it
         * (turnWindowMs). The deadline can be further away than
         * that - the next player's thirty seconds start when the
         * last shot's balls stop rolling - and until then the
         * countdown holds at the full window instead of showing a
         * number above it. Null: no cap, the old behaviour.
         */
        this.capMs = null;

    }

    /**
     * Absorb a payload that may or may not carry deadline fields.
     *
     * Safe to call with anything - a shotResult, a rejection, a
     * malformed message. Payloads that do not mention a deadline
     * leave the clock untouched.
     *
     * @param {object} payload
     * @returns {boolean} whether the clock changed
     */
    apply(payload) {

        if (!mentionsDeadline(payload)) {
            return false;
        }

        const deadline = payload.turnDeadline;
        const serverNow = payload.serverNow;

        // An explicit null - or anything unusable - stops the
        // clock. Unusable is treated as "no deadline" rather than
        // ignored, because a payload that TRIED to state a
        // deadline and failed must not leave the previous turn's
        // countdown on screen.
        if (
            deadline == null
            || !Number.isFinite(deadline)
            || !Number.isFinite(serverNow)
        ) {
            return this.clear();
        }

        this.windowMs = deadline - serverNow;
        this.receivedAtLocal = this.now();

        // Trust the server's stated phase. Absent phase alongside
        // a real deadline is tolerated as an ordinary turn rather
        // than rejected - the deadline is the part that matters,
        // and the phase only chooses wording.
        this.phase = payload.turnPhase == null
            ? TURN_PHASE.NORMAL
            : payload.turnPhase;

        this.capMs =
            Number.isFinite(payload.turnWindowMs) &&
            payload.turnWindowMs > 0
                ? payload.turnWindowMs
                : null;

        return true;

    }

    /**
     * Stop the clock. Idempotent.
     *
     * Called on game over, on rematch, and whenever the server
     * says there is no deadline. Everything is reset together:
     * leaving windowMs set with a null phase would let a later
     * partial update resurrect a stale countdown.
     *
     * @returns {boolean} whether anything was running
     */
    clear() {

        const wasRunning = this.windowMs !== null;

        this.windowMs = null;
        this.receivedAtLocal = null;
        this.phase = null;
        this.capMs = null;

        return wasRunning;

    }

    /** @returns {boolean} */
    isRunning() {
        return this.windowMs !== null;
    }

    /**
     * Milliseconds left, or null if no turn is running.
     *
     * Never negative: an overrun clamps to 0. The server decides
     * what an expired turn means, and it may legitimately be
     * several seconds late deciding - the sweep runs on an
     * interval. A countdown showing "-7" would be telling the
     * player about our scheduler, not about their match.
     *
     * @returns {number|null}
     */
    remainingMs() {

        if (this.windowMs === null) {
            return null;
        }

        // The ONLY use of the local clock: a difference against a
        // reading we took ourselves, on the same clock, moments
        // ago. Never against a server timestamp.
        const heldFor = this.now() - this.receivedAtLocal;

        const left = this.windowMs - heldFor;

        // Held at the shot clock's length while the deadline is
        // still further off (the last shot's balls are rolling).
        const shown = this.capMs !== null && left > this.capMs
            ? this.capMs
            : left;

        return shown > 0 ? shown : 0;

    }

    /**
     * The window to draw the countdown ring against: the shot
     * clock's length when the server sent it, otherwise the whole
     * window this turn was given. Null when no turn is running.
     *
     * @returns {number|null} milliseconds
     */
    displayWindowMs() {

        if (this.windowMs === null) {
            return null;
        }

        return this.capMs !== null ? this.capMs : this.windowMs;

    }

    /**
     * Whole seconds left, rounded UP, or null.
     *
     * Ceil rather than round or floor so the display reaches zero
     * only when the time really is gone: with floor, a turn with
     * 900ms left would read "0" for almost a second while the
     * player could still shoot.
     *
     * @returns {number|null}
     */
    remainingSeconds() {

        const ms = this.remainingMs();

        return ms === null ? null : Math.ceil(ms / 1000);

    }

}
