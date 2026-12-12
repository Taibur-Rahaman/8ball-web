// ============================================================
// WAITING AND RECONNECT FEEDBACK - THE DECISION, NOT THE DISPLAY
// ============================================================
//
// FEEDBACK.WAITING_RESULT and FEEDBACK.OPPONENT_DISCONNECTED have
// existed in the catalogue since the Feedback layer landed and no
// production code has ever read either one. The reason is not that
// the states are hard to render - it is that deciding WHEN they
// are true is the whole problem, and that decision was tangled up
// in a 4100-line scene.
//
// This module is that decision and nothing else: a pure reducer
// over a snapshot of state the scene already holds. No DOM, no
// socket, no timer, no clock. It cannot show a message and it
// cannot clear one; it only answers "what, if anything, is true
// right now".
//
// ---- WHY PURE, AND WHY SEPARATE ----
//
// GameplayScene.js is covered by five Playwright specs -
// matchmaking, two-player-match, gameplay-shot, gameplay-sync and
// gameplay-timeout. Those specs are the only end-to-end check that
// a change to the scene has not broken play. Putting this logic
// inside the scene would mean the logic could only be verified by
// a suite that is not currently runnable. Out here it is verified
// by assertion, and the scene's eventual call site is a one-line
// read with nothing to get wrong.
//
// ---- WHAT THE SCENE ALREADY KNOWS (traced, not assumed) ----
//
// net.pendingShot        PoolNetworkAdapter holds the shot it sent
//                        and has not yet resolved.
// net.lastShotId         the id of that shot (set in the
//                        SHOT_ACCEPTED transform).
// _pendingServerResult   GameplayScene:828. NOT "waiting" - the
//                        opposite. The authoritative result has
//                        ARRIVED and is being HELD until local
//                        physics settles (see the note at :2011).
//                        So a held result means the wait is over.
// gameOver               from the rules/HUD model.
//
// ---- WHAT THIS DELIBERATELY DOES NOT DO ----
//
// It does not infer a shot succeeded from local physics, does not
// synthesise a server result, does not time out into reassurance
// (FEEDBACK's own header forbids that for WAITING_RESULT), does
// not change turn ownership, and does not decide anything about
// settlement, refunds or a winner. A disconnect notification is
// treated as information to display and nothing more.

import { FEEDBACK } from "./Feedback.js";


/** No message. Exported so a caller can compare rather than guess. */
export const NO_FEEDBACK = null;


/**
 * The feedback state for a snapshot of the match.
 *
 * Precedence, in order:
 *
 *   1. match over      - nothing pending matters any more, and a
 *                        spinner surviving the end of a match is
 *                        the exact stale-message bug this guards.
 *   2. opponent gone   - outranks the wait because it EXPLAINS the
 *                        wait. Showing "waiting for the server"
 *                        while the other player is offline tells
 *                        the player the wrong thing.
 *   3. waiting         - a shot was sent and no authoritative
 *                        answer is held yet.
 *   4. nothing.
 *
 * @param {object} [snapshot]
 * @param {object|null} [snapshot.pendingShot] net.pendingShot
 * @param {number|string|null} [snapshot.pendingShotId] net.lastShotId
 * @param {object|null} [snapshot.pendingServerResult] held result
 * @param {boolean} [snapshot.gameOver]
 * @param {boolean} [snapshot.matchEnded] voided/abandoned/settled
 * @param {number|string|null} [snapshot.rejectedShotId]
 * @param {boolean} [snapshot.opponentDisconnected]
 * @returns {{key: string, tone: string, text: string,
 *            persist: boolean}|null}
 */
export function waitingFeedbackFor(snapshot = {}) {

    const {
        pendingShot = null,
        pendingShotId = null,
        pendingServerResult = null,
        gameOver = false,
        matchEnded = false,
        rejectedShotId = null,
        opponentDisconnected = false
    } = snapshot || {};

    // 1. The match is over. Nothing pending is worth saying.
    if (gameOver || matchEnded) {
        return NO_FEEDBACK;
    }

    // 2. The opponent is gone. This outranks the wait.
    if (opponentDisconnected) {
        return { key: "OPPONENT_DISCONNECTED",
            ...FEEDBACK.OPPONENT_DISCONNECTED };
    }

    // 3a. Definitively rejected. A rejection IS an authoritative
    //     answer, so the wait is over even though no result came.
    //     Compared by id so a rejection for an EARLIER shot cannot
    //     clear the wait for the one in flight now.
    if (pendingShot &&
        rejectedShotId !== null &&
        sameShot(rejectedShotId, pendingShotId)) {
        return NO_FEEDBACK;
    }

    // 3b. A held result means the answer arrived. Not waiting.
    if (pendingServerResult) {
        return NO_FEEDBACK;
    }

    // 3c. Genuinely waiting: something was sent, nothing is held.
    if (pendingShot) {
        return { key: "WAITING_RESULT", ...FEEDBACK.WAITING_RESULT };
    }

    return NO_FEEDBACK;

}


/**
 * Shot-id comparison that does not treat null as a match.
 *
 * Both ids are compared as strings because the adapter copies
 * whatever the server sent and the server has used both a number
 * and a uuid across migrations. A loose == here would make
 * `0` and `""` the same shot.
 */
export function sameShot(a, b) {

    if (a === null || a === undefined ||
        b === null || b === undefined) {
        return false;
    }

    return String(a) === String(b);

}


/**
 * Tracks the one piece of state the snapshot cannot carry: which
 * shot the last authoritative answer was ABOUT.
 *
 * ---- WHY THIS EXISTS ----
 *
 * Two shots in a row, and a late answer to the first one arrives
 * after the second has been sent. Applying it would clear the wait
 * for a shot that is still genuinely in flight, and the player
 * would see the spinner vanish while the server had not answered.
 * Dropping it silently is equally wrong - the first shot's answer
 * is real.
 *
 * So the resolver remembers the newest shot it has seen and
 * ignores answers older than it. It holds an id, not a timer.
 */
export class WaitingFeedbackTracker {

    constructor() {
        this._currentShotId = null;
        this._resolvedShotId = null;
        this._opponentDisconnected = false;
    }

    /** A shot has been sent. Supersedes any older one. */
    shotSent(shotId) {
        this._currentShotId = shotId ?? null;
        this._resolvedShotId = null;
        return this;
    }

    /**
     * An authoritative answer arrived - a result or a rejection.
     *
     * @returns {boolean} true when it answered the CURRENT shot.
     *   A false return means the answer was stale and the wait
     *   stands.
     */
    answered(shotId) {

        if (!sameShot(shotId, this._currentShotId)) {
            return false;
        }

        this._resolvedShotId = shotId;

        return true;

    }

    /** Disconnect notice. Display-only; grants no authority. */
    opponentDisconnected(isGone = true) {
        this._opponentDisconnected = Boolean(isGone);
        return this;
    }

    /** The match ended. Everything pending is discarded. */
    matchEnded() {
        this._currentShotId = null;
        this._resolvedShotId = null;
        this._opponentDisconnected = false;
        return this;
    }

    /** True while the current shot has no authoritative answer. */
    get isWaiting() {

        if (this._currentShotId === null) {
            return false;
        }

        return !sameShot(this._resolvedShotId, this._currentShotId);

    }

    /**
     * The message to show, or null.
     *
     * `extra` carries the facts the tracker does not own - the held
     * result and the game-over flag both live on the scene.
     */
    feedback(extra = {}) {

        return waitingFeedbackFor({
            pendingShot: this.isWaiting ? { id: this._currentShotId } : null,
            pendingShotId: this._currentShotId,
            opponentDisconnected: this._opponentDisconnected,
            pendingServerResult: extra.pendingServerResult ?? null,
            gameOver: Boolean(extra.gameOver),
            matchEnded: Boolean(extra.matchEnded)
        });

    }

}


export default waitingFeedbackFor;
