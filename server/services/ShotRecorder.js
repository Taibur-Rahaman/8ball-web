// ============================================================
// SHOT RECORDER - the server's own account of a match
// ============================================================
//
// One list per live match, in memory: every shot the server
// ACCEPTED and what its own simulation said happened. When the
// match leaves memory the list is taken out of here and written to
// match_shot_records (FairPlayService.saveShotRecord), so a report
// about that match can be reviewed against what actually happened
// rather than against two players' memories of it.
//
// ---- WHAT THIS IS NOT ----
// It decides nothing. No rule, turn, clock or payout reads it, and
// a failure anywhere in it must never reach a shot: every method
// swallows its own errors and returns a plain value. It has no
// database and no sockets - server.js hands it values and takes a
// list back - so it runs in a test with nothing else.
//
// ---- BOUNDED ----
// MAX_SHOTS per match. A game of 8-ball is rarely past 60 shots;
// the cap only stops a pathological match from growing a list
// without end. Past it, shots are counted but not stored.

export const MAX_SHOTS = 400;

const num = (v, places = 4) =>
    Number.isFinite(v) ? Number(v.toFixed(places)) : null;

/**
 * One stored shot, from the values the server already holds. Small
 * numbers only: no names, no money, no balances.
 */
export function shotEntry(n, { userId, direction, power, english,
    calledPocket, result, at }) {

    const dir = direction && typeof direction === "object"
        ? [num(direction.x), num(direction.z)]
        : null;

    const potted = Array.isArray(result && result.pocketedBalls)
        ? result.pocketedBalls.filter((b) => Number.isInteger(b)).slice(0, 16)
        : [];

    return {
        n,
        userId: typeof userId === "string" ? userId : null,
        dir,
        power: num(power),
        spin: english && typeof english === "object"
            ? [num(english.x), num(english.y)]
            : null,
        called: Number.isInteger(calledPocket) ? calledPocket : null,
        first: Number.isInteger(result && result.firstContactBall)
            ? result.firstContactBall
            : null,
        potted,
        foul: Boolean(result && result.foul),
        reason: result && typeof result.foulReason === "string"
            ? result.foulReason.slice(0, 40)
            : null,
        // true when the shooter kept the table
        kept: Boolean(result && result.nextPlayerId === userId),
        over: Boolean(result && result.gameOver),
        at: Number.isFinite(at) ? Math.round(at) : null
    };

}

export default class ShotRecorder {

    constructor({ now = () => Date.now(), maxShots = MAX_SHOTS } = {}) {
        this.now = now;
        this.maxShots = maxShots;
        /** @type {Map<string, {shots: object[], dropped: number}>} */
        this.matches = new Map();
    }

    /** Adds one resolved shot. Never throws; returns the stored count. */
    add(matchId, shot) {

        try {

            if (typeof matchId !== "string" || matchId === "" || !shot) {
                return 0;
            }

            let entry = this.matches.get(matchId);

            if (!entry) {
                entry = { shots: [], dropped: 0 };
                this.matches.set(matchId, entry);
            }

            if (entry.shots.length >= this.maxShots) {
                entry.dropped += 1;
                return entry.shots.length;
            }

            entry.shots.push(shotEntry(
                entry.shots.length + 1,
                { ...shot, at: this.now() }
            ));

            return entry.shots.length;

        } catch {
            return 0;
        }

    }

    /** How many shots are held for a match. */
    count(matchId) {
        const entry = this.matches.get(matchId);
        return entry ? entry.shots.length : 0;
    }

    /**
     * Takes a match's list OUT of memory. The second call for the
     * same match returns null, so a teardown that runs twice writes
     * once.
     */
    take(matchId) {

        const entry = this.matches.get(matchId);

        if (!entry) {
            return null;
        }

        this.matches.delete(matchId);

        return entry.shots;

    }

}
