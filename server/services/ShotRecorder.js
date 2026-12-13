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
 * A pre-shot table, kept only when it is the shape the PRO
 * solver reads (server/services/tableSnapshot.js). Bounded:
 * one cue position, at most 16 balls, at most 15 targets.
 * Anything else becomes null - a malformed table must not
 * ride into match_shot_records, and a missing one only
 * means that shot has no coach line.
 */
function tableEntry(table) {

    if (!table || typeof table !== "object" ||
        !table.cue || !Number.isFinite(table.cue.x) ||
        !Number.isFinite(table.cue.z) ||
        !Array.isArray(table.balls)) {
        return null;
    }

    const balls = table.balls
        .filter((b) => b && Number.isInteger(b.number) &&
            b.number >= 1 && b.number <= 15 &&
            Number.isFinite(b.x) && Number.isFinite(b.z))
        .slice(0, 16)
        .map((b) => ({ number: b.number, x: num(b.x), z: num(b.z) }));

    const targets = Array.isArray(table.targets)
        ? table.targets
            .filter((n) => Number.isInteger(n) && n >= 1 && n <= 15)
            .slice(0, 15)
        : [];

    return {
        cue: { x: num(table.cue.x), z: num(table.cue.z) },
        balls,
        targets,
        group: table.group === "SOLIDS" || table.group === "STRIPES"
            ? table.group
            : "NONE",
        isBreak: Boolean(table.isBreak),
        eightOn: Boolean(table.eightOn),
        ballInHand: Boolean(table.ballInHand),
        zone: typeof table.zone === "string" ? table.zone : "ANYWHERE"
    };

}

/**
 * One stored shot, from the values the server already holds. Small
 * numbers only: no names, no money, no balances.
 */
export function shotEntry(n, { userId, direction, power, english,
    calledPocket, result, table, at }) {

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
        // The cue ball fell in (result.scratch is
        // resolveShot's cueBallScratch). Carried because the
        // shot-stats feed rates a scratch at zero however hard
        // the shot looked - and older records, written before
        // this field, simply read as no scratch.
        scratch: Boolean(result && result.scratch),
        reason: result && typeof result.foulReason === "string"
            ? result.foulReason.slice(0, 40)
            : null,
        // true when the shooter kept the table
        kept: Boolean(result && result.nextPlayerId === userId),
        over: Boolean(result && result.gameOver),
        // The pre-shot table, when the server captured one.
        // Replay keeps it; the shot coach plans on it.
        table: tableEntry(table),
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
     * The match's shots WITHOUT taking them out of memory.
     * The shot-stats feed (ShotStatsFeed) reads through this
     * at settlement time: settlement peeks, the teardown
     * still takes. A peek must never disturb a later take -
     * if settlement fails, the shots are still here for the
     * retry, and keepShotRecord still writes them once.
     * Returns a copy of the list (the entries themselves are
     * read-only to the caller), or null when the match holds
     * nothing. Never throws.
     */
    peek(matchId) {

        try {

            const entry = this.matches.get(matchId);

            if (!entry) {
                return null;
            }

            return entry.shots.slice();

        } catch {
            return null;
        }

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
