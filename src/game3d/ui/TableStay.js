// ============================================================
// STAY AT THE TABLE (2027-01-01)
// ============================================================
//
// The owner: "after win stay minimum 5 seconds at the table."
//
// The server works a shot out in a moment and sends three things
// in one go: here is the shot, here is how it ended, the match is
// over. The app answered the last one at once, so the result page
// came up while the cue ball was still standing. Nobody - winner,
// loser or watcher - ever saw the shot that won the match.
//
// This holds that last message back. First the shot is played to
// its end on this screen. Then the table stays for STAY_MS more.
// Only then does everything happen that used to happen at once, in
// the same order.
//
// ---- WHAT IT DOES NOT DO ----
//
// It decides nothing and changes nothing. Who won and what was paid
// are the server's, and they are settled while the players are
// still looking at the table. No message is altered or dropped:
// each is handed on as it came, only later.
//
// It keeps nobody, either. Whoever is not at the table, or has
// given up, gets the result at once; so does a table that is left
// while it waits; and however slow the phone is, LONGEST_MS ends
// the wait.

/** How long the table stays after the last ball has stopped. */
export const STAY_MS = 5000;

/**
 * The result is never held longer than this. A shot may take 30
 * seconds on a phone that cannot keep up (MAX_SHOT_TIME), and a
 * page in the background draws nothing at all.
 */
export const LONGEST_MS = 45_000;

/** How often it looks whether the shot is over. */
const LOOK_MS = 50;

const clock = () => (typeof performance !== "undefined" &&
    typeof performance.now === "function"
    ? performance.now() : Date.now());

export default class TableStay {

    /**
     * @param {object} options
     * @param {() => boolean} options.atTable - is the table on
     *   screen? If not there is nothing to wait for.
     * @param {() => boolean} options.playing - is a shot still
     *   being played on it?
     * @param {(payload: object, shot: boolean) => boolean}
     *   [options.stays] - does this player stay for this end?
     *   `shot` says whether a last shot is being played.
     * @param {(payload: object) => void} [options.onRest] - the
     *   balls have stopped; the STAY_MS start now.
     */
    constructor({
        atTable,
        playing,
        stays = () => true,
        onRest = null,
        stayMs = STAY_MS,
        longestMs = LONGEST_MS,
        now = clock,
        every = (fn, ms) => setInterval(fn, ms),
        stop = (id) => clearInterval(id)
    } = {}) {

        this.atTable = atTable;
        this.playing = playing;
        this.stays = stays;
        this.onRest = onRest;
        this.stayMs = stayMs;
        this.longestMs = longestMs;
        this.now = now;
        this.every = every;
        this.stop = stop;

        /** { matchId, payload, waiting, since, restAt } or null. */
        this._held = null;
        this._timer = null;

        /** The match whose end has already been handed on. */
        this._seen = null;

    }

    /** Is an end being held back right now? */
    get active() {
        return this._held !== null;
    }

    /**
     * Runs `go` once the end of this match has been seen: at once
     * when there is nothing to wait for, else later. Everything
     * handed in for one match runs in the order it came.
     *
     * @param {object} payload - the server's pool:gameOver payload
     * @param {() => void} go
     * @returns {boolean} whether it ran at once
     */
    after(payload, go) {

        const matchId = (payload && payload.matchId) || null;

        if (this._held) {

            // The server tells the end twice: who won, and a moment
            // later that it is settled. Both wait, in order.
            if (this._held.matchId === matchId) {
                this._held.payload = payload;
                this._held.waiting.push(go);
                return false;
            }

            this.finish();

        }

        if (!matchId || matchId === this._seen || !this.atTable()) {
            go();
            return true;
        }

        const shot = this.playing() === true;

        if (!this.stays(payload, shot)) {
            go();
            return true;
        }

        this._held = {
            matchId, payload, waiting: [go],
            since: this.now(), restAt: null
        };

        this._timer = this.every(() => this._look(), LOOK_MS);
        this._look();

        return false;

    }

    _look() {

        const held = this._held;

        if (!held) {
            return;
        }

        const at = this.now();

        if (!this.atTable() || at - held.since >= this.longestMs) {
            this.finish();
            return;
        }

        if (held.restAt === null) {

            if (this.playing()) {
                return;
            }

            held.restAt = at;

            if (typeof this.onRest === "function") {
                try {
                    this.onRest(held.payload);
                } catch (error) {
                    // Words on a table. The result must still come.
                    console.error("[table] end not shown:",
                        error && error.message);
                }
            }

        }

        if (at - held.restAt >= this.stayMs) {
            this.finish();
        }

    }

    /**
     * Hands on whatever is held, now. Also for a connection that
     * drops or a next match that starts while the table waits.
     *
     * @returns {boolean} whether anything was held
     */
    finish() {

        const held = this._held;

        if (!held) {
            return false;
        }

        this._held = null;
        this._seen = held.matchId;

        if (this._timer !== null) {
            this.stop(this._timer);
            this._timer = null;
        }

        for (const go of held.waiting) {
            try {
                go();
            } catch (error) {
                // One listener's fault is not the next one's.
                console.error("[table] the end of the match:",
                    error && error.message);
            }
        }

        return true;

    }

}
