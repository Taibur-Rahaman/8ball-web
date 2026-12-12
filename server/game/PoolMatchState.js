import ServerPoolSimulation from "./ServerPoolSimulation.js";

import {
    GAME_STATE
} from "../../src/game3d/game/GameState.js";

// ============================================================
// POOL MATCH STATE - server authoritative
// ============================================================
//
// One live 8-ball game, owned by the server. Holds whose turn it
// is, whether a shot is in flight, and the rules verdict.
//
// It imports the SAME GameRules the client uses. That is only
// possible because the rules layer was built with no Three.js and
// no DOM dependency - so there is exactly one implementation of
// 8-ball in the codebase, and the server cannot silently disagree
// with the client about a foul.
//
// In-memory by design for this first pass: no schema change, no
// wallet or escrow involvement. The authoritative match row in
// Postgres still owns money and match status; this owns only the
// gameplay turn state.
//
// ---- AUTHORITY BOUNDARY (read this before extending) ----
// What this class decides:      turn order, shot admission,
//                               shot locking, rules verdict
// What it does NOT yet decide:  where the balls end up
//
// Ball positions are still simulated on the client. Until the
// server runs the physics itself, a modified client could report
// a false outcome. See PHASE B in the report - the protocol below
// is shaped so that adding server simulation does not change the
// client contract.

export const SHOT_REJECT = Object.freeze({
    NOT_YOUR_TURN: "NOT_YOUR_TURN",
    SHOT_IN_PROGRESS: "SHOT_IN_PROGRESS",
    MATCH_NOT_PLAYING: "MATCH_NOT_PLAYING",
    NOT_A_PLAYER: "NOT_A_PLAYER",
    INVALID_POWER: "INVALID_POWER",
    INVALID_DIRECTION: "INVALID_DIRECTION",

    // Cue-tip offset outside the unit disc, or not a finite
    // number. Refused rather than clamped: a clamp would accept a
    // hostile payload silently, and the same argument already
    // decided INVALID_DIRECTION for an overlong aim vector.
    INVALID_ENGLISH: "INVALID_ENGLISH",

    // ---- CP216 ----
    //
    // The shot named an authoritative shot sequence that is no
    // longer current: it was composed for a board the server has
    // already moved past.
    //
    // Distinct from DUPLICATE_SHOT, which is the SAME shot arriving
    // twice, and from NOT_YOUR_TURN, which is the wrong player. This
    // is the right player replaying the right-looking shot at the
    // wrong moment, and it is the only one of the three a client can
    // reach without either repeating itself or lying about who it
    // is.
    STALE_TURN: "STALE_TURN",

    // The nominated 8-ball pocket is not one of the six. Refused
    // rather than clamped, for the same reason an out-of-disc
    // english offset and an overlong aim vector are refused: a
    // silent repair would accept a hostile payload without a
    // trace, and the game it decides is played for money.
    INVALID_CALL: "INVALID_CALL",

    // The shot carried no usable identity.
    //
    // ---- WHY IDENTITY IS NOT OPTIONAL ----
    // DUPLICATE_SHOT below is the only thing standing between a
    // replayed message and a second impulse, and it can only refuse
    // an id it has seen. Both the check and the insertion used to be
    // conditional on the id being truthy, which meant a client
    // decided whether the protection applied to it: omit the field
    // and nothing was compared, nothing was recorded, and the
    // client's own replay guard - claimShot() - was bypassed too,
    // because it short-circuits on a falsy id.
    //
    // Refused rather than defaulted, for the same reason an
    // out-of-disc english offset and an out-of-range called pocket
    // are refused: inventing an id server-side would make the
    // duplicate check cosmetic while looking like it worked.
    //
    // ---- PRESENCE AND SHAPE, NOT FORMAT ----
    // A string, non-empty, within a sane bound. Deliberately NOT a
    // UUID test: makeShotId() falls back to `shot-<ts>-<rand>` when
    // crypto.randomUUID is unavailable, and that is a legitimate id
    // from a legitimate client.
    INVALID_SHOT_ID: "INVALID_SHOT_ID",

    DUPLICATE_SHOT: "DUPLICATE_SHOT",
    NOT_BALL_IN_HAND: "NOT_BALL_IN_HAND",
    ILLEGAL_PLACEMENT: "ILLEGAL_PLACEMENT",

    // The authoritative simulation THREW.
    //
    // ---- INTERNAL FAULT, NOT A BAD REQUEST ----
    // Every other reason in this object is a verdict ON THE
    // CLIENT'S REQUEST: the shot was out of turn, the power was
    // out of range, the call was not a pocket. This one says
    // nothing about the request at all. The shot may have been
    // perfectly legal; the server could not simulate it. Kept
    // distinct so that is legible in a log and to a player, and so
    // nobody reads a server fault as a player mistake.
    //
    // ---- WHY IT LIVES HERE AND THE OTHER TWO DO NOT ----
    // ServerPoolSimulation reports its own two failures -
    // SHOT_REJECTED and SIMULATION_TIMEOUT - as plain strings on
    // the outcome it returns. This one has no outcome to ride on,
    // because the call that would have produced one threw. It is
    // named by the socket handler, which is what every reason in
    // this object has in common.
    //
    // It carries no detail. The stack goes to the server log; a
    // client is told only that the shot could not be simulated.
    SIMULATION_FAILED: "SIMULATION_FAILED",

    // ---- rematch refusals (17.11h-8) ----
    //
    // The match is still being played. This is the one that
    // closes the CRITICAL hole: a losing player could re-rack the
    // table at will.
    MATCH_IN_PROGRESS: "MATCH_IN_PROGRESS",

    // The match is over, but this is a PAID match and a rematch
    // would need fresh escrows. Refused rather than silently
    // re-racking a table whose money has already moved.
    REMATCH_NOT_AVAILABLE: "REMATCH_NOT_AVAILABLE",

    // ---- shot clock (server/net/ShotClock.js) ----
    //
    // The break clock has not started: the opponent's table is
    // not up yet. Play begins when both players are at the table,
    // so nobody can break into an empty room.
    WAITING_FOR_OPPONENT: "WAITING_FOR_OPPONENT",

    // This turn's time is up and the server is already ending the
    // match on it (a third timeout in a row). A shot sent in that
    // window is too late to count.
    TIME_EXPIRED: "TIME_EXPIRED"
});

const MIN_POWER = 0.02;
const MAX_POWER = 1.0;

// ---- CUE-TIP OFFSET (english) ----
//
// englishX/englishY are NORMALISED tip offsets: a point in the
// unit disc, where the radius is the miscue limit. They are not
// an angular velocity and must never become one - the client
// submits WHERE THE TIP LANDS, and the strike model turns that
// into spin. See src/game3d/physics/CueStrike.js.
//
// The bound is on the MAGNITUDE, not on each component. Checking
// the components separately would admit (1, 1), which is 41%
// outside the disc and would ask for more spin than a cue tip can
// physically deliver.
//
// The epsilon exists because a client computing a boundary offset
// from an angle - cos/sin of the same theta - can land a few ulps
// above 1. It is a float tolerance, not spare room: 1e-6 of a
// normalised offset is far below anything a player could aim.
const MAX_ENGLISH = 1;
const ENGLISH_EPSILON = 1e-6;

// ---- THE SIX POCKETS ----
//
// calledPocket is an index into PoolTable.pocketPositions(),
// which returns exactly six entries in a fixed order shared by
// the renderer, the physics sensors and both processes. The
// bound is stated here as a literal rather than imported,
// because PoolTable pulls in Three.js and this module runs on
// the server - the same reason HALF_WIDTH and HALF_LENGTH are
// literals a few lines below.
//
// PocketIdentityTest asserts the two agree: six sensors, indices
// exactly 0-5, each addressing the same pocket as
// pocketPositions(). If that ever stops being true, that test
// fails rather than this bound silently drifting.
const MIN_POCKET = 0;
const MAX_POCKET = 5;

// ---- THE SHOT ID BOUND ----
//
// An id is opaque to the server: it is compared for equality and
// never parsed, so the only things worth checking are that it is a
// string and that it cannot be used to grow seenShotIds without
// limit. 100 is generous against what the client actually sends -
// a UUID is 36 characters and the non-crypto fallback
// `shot-<timestamp>-<random>` is 26 - while still refusing an id
// megabytes long.
const MAX_SHOT_ID_LENGTH = 100;

// ---- CP216: THE SHOT LEDGER BOUND ----
//
// How many accepted shot identities one match remembers.
//
// The previous Set was unbounded for the life of the match. Each
// entry is at most MAX_SHOT_ID_LENGTH characters and only an
// admitted shot creates one - a hostile client cannot add entries
// faster than the server can simulate - so it was never a fast
// leak. It was still a structure with no ceiling in a process that
// holds every live match, and "slow" is not "bounded".
//
// 256 is chosen against what replay protection actually needs. A
// replay is only dangerous while a client could still plausibly
// re-send it: a retry, a reconnect retransmit, a doubled socket
// frame. All of those are within a handful of shots. A full 8-ball
// frame is well under 100 shots, so 256 covers an entire match with
// room to spare and only begins evicting in a game longer than any
// real one.
//
// Eviction is oldest-first, and what it costs is precise: an id
// evicted after 256 later shots would be admitted again. That is
// not a replay window a client can reach - it would have to hold a
// message across more than a whole match and then land it on a turn
// it also owns, having passed every other check - and the
// alternative is an unbounded map.
const MAX_SEEN_SHOT_IDS = 256;

/**
 * A read-only Set view.
 *
 * ---- WHY MUTATION THROWS RATHER THAN NO-OPS ----
 *
 * `seenShotIds` became a view over the ledger below. A caller
 * writing to a throwaway Set would be writing to nothing, and the
 * write would VANISH: shot replay protection would look maintained
 * and be gone. That failure is silent, which is the worst property
 * a money-adjacent guard can have.
 *
 * So the three mutators throw instead. A mistake here fails on the
 * line that made it.
 */
function readOnlySet(iterable) {

    const set = new Set(iterable);

    const refuse = (name) => () => {
        throw new Error(
            `seenShotIds is a read-only view; ${name}() would be `
            + "lost. Write through the shot ledger instead.");
    };

    set.add = refuse("add");
    set.delete = refuse("delete");
    set.clear = refuse("clear");

    return set;

}

// Mirrors the client's playing area. Kept as literals rather than
// importing PoolTable, because that module pulls in Three.js.
//
// BALL_RADIUS is the GAME ball: 0.108 x 1.32825 since 2026-12-07
// (x 1.15 on 12-06, x 1.265 earlier on 12-07) - see
// BALL_SIZE_SCALE in src/game3d/physics/PhysicsConstants.js.
// BallSizeTest fails if this copy and that constant ever disagree.
const HALF_WIDTH = 2.4;
const HALF_LENGTH = 4.8;
const BALL_RADIUS = 0.143451;
const POCKET_RADIUS = 0.1375;

export default class PoolMatchState {

    /**
     * @param {string} matchId
     * @param {string[]} userIds - exactly two, seat order
     */
    constructor(matchId, userIds) {

        this.matchId = matchId;

        // Seat 1 and seat 2, mapped to real user ids.
        this.userIds = [...userIds];

        // Authoritative simulation. Created asynchronously via
        // PoolMatchState.create() because Rapier's WASM must
        // initialise first.
        this.simulation = null;

        this.shotInProgress = false;
        this.currentShotId = null;

        // ---- CP216: THE SHOT LEDGER ----
        //
        // Shot ids already processed, so a retry cannot apply a
        // second impulse. Was a bare Set; it is now a bounded Map
        // that also records WHICH authoritative shot each id was,
        // because "have I seen this" and "which turn was it" are
        // the two questions replay protection has to answer and
        // the second one had no home.
        //
        // Insertion-ordered by construction, so the oldest entry
        // is always the first key - that is what makes eviction a
        // single delete rather than a scan.
        //
        //   shotId -> { turnSequence, serverShotId }
        this.shotLedger = new Map();

        // ---- CP216: THE LAST AUTHORITATIVE RESULT ----
        //
        // Exactly one, replaced each time. Kept so a duplicate can
        // be answered with the result the shot ALREADY produced
        // rather than a bare refusal - the reconnect-retransmit
        // case, where the client is asking because it genuinely
        // does not know what happened.
        //
        // One, not a history: a client can only be mid-flight on
        // its most recent shot, so an older result would answer a
        // question nobody is asking and turn a bounded field into
        // another cache.
        this.lastResult = null;
        this.lastResultShotId = null;

        this.disconnected = new Set();

        // ---- SHOT CLOCK: TIMEOUTS IN A ROW, PER PLAYER ----
        //
        // How many of this player's turns in a row ended with the
        // clock running out. Cleared the moment they take a shot
        // (beginShot). The server's shot clock reads it to decide
        // when a run of timeouts stops being a foul and becomes a
        // lost match - see applyTurnTimeout.
        this.timeoutStreaks = new Map();

        this.createdAt = Date.now();

    }

    /**
     * The shot clock ran out on `userId`'s turn.
     *
     * Counts the timeout against them and, unless that makes
     * `timeoutsToLose` in a row, passes the turn to the opponent
     * as a foul (ball in hand; on an unbroken rack the opponent
     * breaks instead - see GameRules.passTurnOnTimeout).
     *
     * When it DOES reach `timeoutsToLose`, the board is left
     * exactly as it is and `forfeit` comes back true: ending the
     * match moves money, and that is the settlement service's
     * decision, not this object's. If the settlement is refused,
     * the caller passes the turn with passTurnAfterTimeout().
     *
     * Refuses - changing nothing, counting nothing - when the turn
     * is not `userId`'s any more, a shot is in flight, or the game
     * is decided. The clock that fired may simply have lost a race
     * with a shot.
     *
     * @param {string} userId
     * @param {number} timeoutsToLose
     * @returns {{applied: boolean, reason?: string, streak?: number,
     *            forfeit?: boolean, winnerUserId?: string|null,
     *            passed?: object|null}}
     */
    applyTurnTimeout(userId, timeoutsToLose) {

        if (this.rules.gameOver) {
            return { applied: false, reason: SHOT_REJECT.MATCH_NOT_PLAYING };
        }

        if (this.shotInProgress) {
            return { applied: false, reason: SHOT_REJECT.SHOT_IN_PROGRESS };
        }

        if (!userId || userId !== this.currentUserId) {
            return { applied: false, reason: SHOT_REJECT.NOT_YOUR_TURN };
        }

        const streak = (this.timeoutStreaks.get(userId) || 0) + 1;

        this.timeoutStreaks.set(userId, streak);

        if (Number.isInteger(timeoutsToLose) && streak >= timeoutsToLose) {
            const winnerUserId =
                this.userIds.find((id) => id !== userId) || null;
            return {
                applied: true,
                streak,
                forfeit: true,
                winnerUserId,
                passed: null
            };
        }

        return {
            applied: true,
            streak,
            forfeit: false,
            winnerUserId: null,
            passed: this.passTurnAfterTimeout()
        };

    }

    /**
     * Passes the turn to the opponent as a timeout foul. Used by
     * applyTurnTimeout, and directly when a timeout forfeit was
     * refused and play has to go on.
     *
     * @returns {object|null} GameRules.passTurnOnTimeout's answer.
     */
    passTurnAfterTimeout() {
        return this.rules.passTurnOnTimeout();
    }

    /**
     * The shot ids this match has admitted.
     *
     * A read-only VIEW over the ledger, kept because five suites
     * and the rematch path already read `seenShotIds` as a Set and
     * that contract is worth preserving. One structure underneath,
     * so the view and the ledger cannot drift apart.
     */
    get seenShotIds() {
        return readOnlySet(this.shotLedger.keys());
    }

    /**
     * Records an admitted shot, evicting the oldest if full.
     *
     * The only writer. Bounded here rather than at the call site so
     * there is no way to add an entry and forget the ceiling.
     */
    _recordShotId(shotId, turnSequence, serverShotId) {

        this.shotLedger.set(shotId, { turnSequence, serverShotId });

        // `while`, not `if`: a bound lowered at runtime would leave
        // a single `if` permanently one entry over.
        while (this.shotLedger.size > MAX_SEEN_SHOT_IDS) {
            const oldest = this.shotLedger.keys().next().value;
            this.shotLedger.delete(oldest);
        }

    }

    /**
     * Async factory - the simulation owns Rapier, which must be
     * initialised before any body exists.
     */
    static async create(matchId, userIds) {

        const state = new PoolMatchState(matchId, userIds);

        state.simulation = await ServerPoolSimulation.create();

        return state;

    }

    /** The rules instance living inside the simulation. */
    get rules() {
        return this.simulation.rules;
    }

    // --------------------------------------------------------
    // Identity
    // --------------------------------------------------------

    /** Seat number (1 or 2) for a user id, or null. */
    seatOf(userId) {

        const index = this.userIds.indexOf(userId);

        return index === -1 ? null : index + 1;

    }

    userIdForSeat(seat) {
        return this.userIds[seat - 1] || null;
    }

    get currentUserId() {
        return this.userIdForSeat(this.rules.currentPlayerId);
    }

    isPlayer(userId) {
        return this.seatOf(userId) !== null;
    }

    // --------------------------------------------------------
    // Shot admission
    // --------------------------------------------------------

    /**
     * Validates a shot request. Returns {accepted, reason}.
     *
     * Never trusts a client-supplied user id - the caller passes
     * the id from the verified socket handshake.
     */
    validateShot(userId, shot) {

        if (this.rules.gameOver) {
            return {
                accepted: false,
                reason: SHOT_REJECT.MATCH_NOT_PLAYING
            };
        }

        if (!this.isPlayer(userId)) {
            return {
                accepted: false,
                reason: SHOT_REJECT.NOT_A_PLAYER
            };
        }

        if (userId !== this.currentUserId) {
            return {
                accepted: false,
                reason: SHOT_REJECT.NOT_YOUR_TURN
            };
        }

        if (this.shotInProgress) {
            return {
                accepted: false,
                reason: SHOT_REJECT.SHOT_IN_PROGRESS
            };
        }

        // ---- IDENTITY BEFORE UNIQUENESS ----
        //
        // Placed here, after the turn and the in-flight lock and
        // before the duplicate check, because those two answer
        // "may this player shoot at all" and this one answers "is
        // this a shot we can recognise" - which the duplicate check
        // immediately below depends on having an answer to.
        //
        // NOT_YOUR_TURN deliberately stays ahead of it: a shot from
        // the wrong player is refused for being from the wrong
        // player, whatever its id looked like.
        const shotId = shot ? shot.clientShotId : undefined;

        if (
            typeof shotId !== "string" ||
            shotId.length === 0 ||
            shotId.length > MAX_SHOT_ID_LENGTH
        ) {
            return {
                accepted: false,
                reason: SHOT_REJECT.INVALID_SHOT_ID
            };
        }

        // No truthiness guard any more: the check above has already
        // established a usable string, so every admitted shot is
        // compared, and beginShot() records every one of them.
        //
        // CP216: read the ledger directly rather than through the
        // `seenShotIds` view, which allocates a Set per call and is
        // there for the existing test contract, not for the hot
        // path.
        if (this.shotLedger.has(shotId)) {

            const prior = this.shotLedger.get(shotId);

            return {
                accepted: false,
                reason: SHOT_REJECT.DUPLICATE_SHOT,

                // ---- CP216: WHAT IT WAS THE FIRST TIME ----
                //
                // Carried so the socket handler can answer a
                // retransmit with the result that shot already
                // produced instead of a bare refusal. It is
                // information ABOUT a refusal, not an acceptance:
                // `accepted` is still false and nothing downstream
                // treats this as a shot.
                duplicateOf: {
                    turnSequence: prior.turnSequence,
                    serverShotId: prior.serverShotId
                }
            };

        }

        // ---- CP216: STALE TURN ----
        //
        // The client may state which authoritative shot sequence it
        // believed was current when it composed this shot. If it
        // states one and the server has since moved on, the shot
        // was aimed at a board that no longer exists and is
        // refused.
        //
        // ---- THIS IS NEVER AUTHORITY ----
        //
        // The assertion can only REFUSE a shot, never admit one.
        // Every check above and below still runs; a client that
        // sends a matching number has bought itself nothing. That
        // is the whole reason it is safe to read a client value
        // here at all - the server is not asking the client what
        // turn it is, it is offering the client a way to say what
        // it ASSUMED and refusing the shot when the assumption was
        // wrong.
        //
        // ---- ABSENT MEANS NO ASSERTION ----
        //
        // Optional on purpose. An older client that sends nothing
        // gets exactly the behaviour it had before, and a client
        // cannot weaken anything by omitting it, because omitting
        // it grants nothing.
        const asserted = shot ? shot.clientShotSequence : undefined;

        if (asserted !== undefined && asserted !== null) {

            const current = this.shotSequence || 0;

            if (
                typeof asserted !== "number" ||
                !Number.isInteger(asserted) ||
                asserted !== current
            ) {
                return {
                    accepted: false,
                    reason: SHOT_REJECT.STALE_TURN
                };
            }

        }

        // Ball-in-hand must be resolved before a shot is legal.
        if (this.rules.ballInHand) {
            return {
                accepted: false,
                reason: SHOT_REJECT.NOT_BALL_IN_HAND
            };
        }

        const power = shot ? shot.power : undefined;

        if (
            typeof power !== "number" ||
            !Number.isFinite(power) ||
            power < MIN_POWER ||
            power > MAX_POWER
        ) {
            return {
                accepted: false,
                reason: SHOT_REJECT.INVALID_POWER
            };
        }

        const dir = shot ? shot.direction : null;

        if (
            !dir ||
            typeof dir.x !== "number" ||
            typeof dir.z !== "number" ||
            !Number.isFinite(dir.x) ||
            !Number.isFinite(dir.z)
        ) {
            return {
                accepted: false,
                reason: SHOT_REJECT.INVALID_DIRECTION
            };
        }

        const length = Math.hypot(dir.x, dir.z);

        // Must be a usable direction, and near unit length - a
        // client sending a long vector would otherwise smuggle
        // extra speed past the power clamp.
        if (
            length < 1e-6 ||
            Math.abs(length - 1) > 0.01
        ) {
            return {
                accepted: false,
                reason: SHOT_REJECT.INVALID_DIRECTION
            };
        }

        // ---- CUE-TIP OFFSET ----
        //
        // ABSENT means centre-ball, and is accepted. That is the
        // established contract, not a new leniency: the adapter
        // defaults both fields to 0 for `undefined`
        // (PoolNetworkAdapter.sendShot), and a client built before
        // english existed sends a payload without them at all.
        // Rejecting absent fields would refuse those shots.
        //
        // PRESENT means it must be a real number. null, a string,
        // an object and an array are all refused - `typeof` is
        // what every other validated field here uses, and null in
        // particular is refused for power, for direction.x/z and
        // for placement x/z, so accepting it only for english
        // would be a hole in an otherwise uniform contract.
        const englishX =
            shot.englishX === undefined ? 0 : shot.englishX;

        const englishY =
            shot.englishY === undefined ? 0 : shot.englishY;

        if (
            typeof englishX !== "number" ||
            typeof englishY !== "number" ||
            !Number.isFinite(englishX) ||
            !Number.isFinite(englishY)
        ) {
            return {
                accepted: false,
                reason: SHOT_REJECT.INVALID_ENGLISH
            };
        }

        // Outside the disc is REFUSED, never clamped.
        //
        // CueStrike.normaliseTipOffset would scale an over-long
        // offset back to the boundary, so an unvalidated (50, 0)
        // could not actually produce more spin than a legal shot.
        // That is a floor, not a control: it would accept a
        // hostile payload in silence, and the server would have no
        // way to tell a cheating client from a rounding error.
        // The same reasoning already rejects an overlong aim
        // vector rather than normalising it.
        if (
            Math.hypot(englishX, englishY) >
            MAX_ENGLISH + ENGLISH_EPSILON
        ) {
            return {
                accepted: false,
                reason: SHOT_REJECT.INVALID_ENGLISH
            };
        }

        // ---- THE CALLED POCKET ----
        //
        // ABSENT AND null BOTH MEAN "NO POCKET NAMED", and both
        // are accepted. That is a deliberate departure from the
        // english contract, where null is refused: english always
        // has a value (centre-ball is (0, 0)), so a null there is
        // a malformed number. A call genuinely has a third state -
        // the player named no pocket - and GameRules already
        // represents it as null. Rejecting null would mean the
        // canonical "no call" value could not survive a round
        // trip through its own validator.
        //
        // Every OTHER non-integer is refused. Nothing is coerced,
        // clamped, rounded or stringified: "3" stays a string all
        // the way to the rejection, and 3.5 never becomes 3 or 4.
        // A repaired call would make this check cosmetic and could
        // hand a player the game on a malformed payload.
        const rawCall = shot.calledPocket;

        const calledPocket =
            rawCall === undefined || rawCall === null
                ? null
                : rawCall;

        if (calledPocket !== null) {

            // Number.isInteger is false for NaN, Infinity, floats,
            // strings, booleans, objects and arrays alike, so the
            // whole malformed family is refused by one predicate
            // rather than by a list that could miss a case.
            if (
                !Number.isInteger(calledPocket) ||
                calledPocket < MIN_POCKET ||
                calledPocket > MAX_POCKET
            ) {
                return {
                    accepted: false,
                    reason: SHOT_REJECT.INVALID_CALL
                };
            }

        }

        // ---- THE CANONICAL ENGLISH GOES BACK WITH THE VERDICT ----
        //
        // `english` is the value the two locals above settled on,
        // with absent already resolved to centre-ball. Returning it
        // is what lets beginShot() and resolveShot() use the SAME
        // numbers this method accepted, instead of each re-deriving
        // them from the raw payload and having to repeat the
        // absent-means-zero rule. One decision, made once, here.
        //
        // Deliberately NOT re-normalised: it is inside the disc
        // because that was checked, not because it was squashed.
        //
        // `calledPocket` rides back the same way and for the same
        // reason: absent and null are already resolved to null, so
        // no caller has to repeat that rule. It is validated here
        // and NOT yet forwarded anywhere - see the note in
        // server.js on the Phase 3 boundary.
        return {
            accepted: true,
            reason: null,
            english: { x: englishX, y: englishY },
            calledPocket
        };

    }

    /**
     * Locks the match for one shot. Call only after validateShot
     * has accepted.
     *
     * `shot.englishX/englishY` must be the values validateShot
     * returned, not the raw payload - see the english note there.
     */
    beginShot(shot) {

        this.shotInProgress = true;

        // Taking a shot ends a run of timeouts. Read BEFORE the
        // shot moves the turn: this is still the shooter's turn.
        if (this.currentUserId) {
            this.timeoutStreaks.delete(this.currentUserId);
        }

        // ---- EVERY ADMITTED SHOT IS RECORDED ----
        //
        // validateShot has already refused anything that is not a
        // usable string, so there is no falsy case left to guard
        // against and no shot that can slip past the duplicate
        // check by arriving without a name. `|| null` and the `if`
        // that used to wrap the insertion are both gone: what they
        // protected against is now impossible upstream.
        //
        // MUST follow validateShot. This method is the privileged
        // half of the pair and does no checking of its own.
        this.currentShotId = shot.clientShotId;

        // ---- CP216: THE TURN IS CONSUMED HERE ----
        //
        // The sequence advances BEFORE the ledger entry is written,
        // so the number recorded against this id is the shot's own
        // sequence and not the previous one. Admission is what
        // spends the turn - not resolution - which is why a shot
        // that later fails to simulate still leaves its id consumed
        // (ShotIdentityTest C7-C9) and still leaves the sequence
        // advanced.
        this.shotSequence = (this.shotSequence || 0) + 1;

        this._recordShotId(
            this.currentShotId,
            this.shotSequence,
            this.shotSequence);

        return {
            shotId: this.currentShotId,
            serverShotId: this.shotSequence,
            player: this.rules.currentPlayerId,
            direction: {
                x: shot.direction.x,
                z: shot.direction.z
            },
            power: shot.power,

            // ---- WAS: hard-coded 0, 0 ----
            //
            // The broadcast is what BOTH clients replay the stroke
            // from, so zeroes here meant the shooter's own english
            // was discarded on its way back to them and the two
            // browsers drew a shot the server had not simulated.
            //
            // Absent still means centre-ball; validateShot has
            // already resolved that, so `?? 0` is a guard for a
            // caller that skipped validation, not a second copy of
            // the rule.
            englishX: shot.englishX ?? 0,
            englishY: shot.englishY ?? 0,

            // ---- ALWAYS PRESENT, EVEN AS null ----
            //
            // Written on EVERY shot, not only when a pocket was
            // named. A field that appeared conditionally would
            // leave the previous shot's call standing on the
            // clients that read the broadcast - the same leak
            // class as sticky english, and here it would decide a
            // game rather than a trajectory.
            //
            // `?? null` is a guard for a caller that skipped
            // validation, not a second copy of the absent-means-
            // null rule; validateShot has already applied it.
            calledPocket: shot.calledPocket ?? null
        };

    }

    /**
     * Runs the shot on the SERVER's own physics and returns the
     * authoritative result.
     *
     * Nothing about the outcome comes from the client. First
     * contact, rail contact, pots, scratch, foul, turn and winner
     * are all derived here from Rapier and GameRules.
     *
     * The old client-reported path (pool:shotObserved) is gone -
     * there is no longer any way for a client to assert what
     * happened.
     *
     * englishX/englishY must be the values validateShot returned.
     * They are a normalised CUE-TIP OFFSET, never an angular
     * velocity: the simulation hands them to the same
     * ShotController3D the browser uses, and CueStrike is the only
     * thing that turns a tip offset into spin.
     *
     * Defaulted to centre-ball so an older caller that passes only
     * direction and power still simulates exactly the shot it
     * always did.
     *
     * calledPocket must likewise be the value validateShot
     * returned: 0-5, or null for no call. It is the pocket the
     * shooter NOMINATED. Where the 8 actually went is never taken
     * from a client - it comes from the sensor that fired inside
     * this simulation, and the two are compared by GameRules.
     */
    resolveShot(
        direction,
        power,
        englishX = 0,
        englishY = 0,
        calledPocket = null
    ) {

        // ---- THE LOCK IS RELEASED WHATEVER HAPPENS ----
        //
        // shotInProgress is what stops a second shot being admitted
        // while this one is in flight. It used to be cleared on the
        // line AFTER executeShot() returned, so a throw skipped it
        // and the match stayed locked for the rest of its life:
        // every later shot refused with SHOT_IN_PROGRESS, by a shot
        // that was no longer in progress.
        //
        // ---- finally, NOT catch ----
        //
        // This method has nothing useful to say about the failure
        // and deliberately does not try. Releasing the lock is
        // bookkeeping this object owns; deciding what the players
        // are told is the socket handler's job, and the exception
        // is left to propagate there unchanged - with its stack
        // intact, which is the only thing that makes the next one
        // diagnosable.
        //
        // This is also why there is exactly one rejection per
        // failure. A `catch` here would have to either swallow the
        // error or invent a return value, and either way the
        // handler would then ALSO see something to report. A
        // `finally` cannot: it restores state and gets out of the
        // way. See the pool:shot handler in server.js.
        let outcome;

        try {

            outcome = this.simulation.executeShot(
                direction,
                power,
                englishX,
                englishY,
                calledPocket
            );

        } finally {

            this.shotInProgress = false;

        }

        if (!outcome.accepted) {

            // ---- THE ERROR IS REPORTED, NOT RECORDED ----
            //
            // A shot that could not be simulated must not be
            // reported as a legal outcome, and it is not: the
            // caller sees `error` and emits pool:shotRejected
            // instead of a result.
            //
            // There used to be a `this.invalid = true` here as
            // well. Nothing in the codebase ever read it - not
            // validateShot, not toSyncState, not the socket
            // handler - so a match it "marked unplayable" went on
            // accepting shots exactly as before. A flag that
            // implies a protection nobody enforces is worse than
            // no flag: it makes the gap invisible in review.
            //
            // The real gap is that pool:shotRejected arrives AFTER
            // pool:shotAccepted has already started the visual shot
            // on both clients, which cannot stop a replay already
            // in BALLS_MOVING. Fixing that is a protocol change and
            // is deliberately NOT done here - it is tracked as CP32
            // finding D6. Both routes into this branch are close to
            // unreachable today: SIMULATION_TIMEOUT needs 60
            // simulated seconds with no verdict, which
            // TurnController's 30s watchdog forecloses, and
            // SHOT_REJECTED needs a ball-in-hand or turn state that
            // validateShot has already refused.
            return {
                shotId: this.currentShotId,
                error: outcome.reason,
                stats: outcome.stats || null
            };

        }

        const result = outcome.result;

        this.lastSimulationStats = outcome.stats;

        const authoritative = {
            shotId: this.currentShotId,
            serverShotId: this.shotSequence,
            playerId: this.userIdForSeat(result.player),

            // Authoritative positions and rotations.
            balls: outcome.state.balls,
            cueBall: outcome.state.cueBall,

            firstContactBall: result.firstContactBall,
            pocketedBalls: [...result.pocketedBalls],
            scratch: result.cueBallScratch,
            railContact: result.railContact,

            // ---- BALLS THAT LEFT THE TABLE ----
            //
            // Per shot, alongside pocketedBalls and meaning the
            // same kind of thing about a different fate. Object
            // ball numbers only; the cue ball's own escape is
            // reported by foulReason, exactly as a scratch is by
            // `scratch` above.
            //
            // Carried so a client can SAY what happened. It is not
            // carried so a client can work out the foul - foul and
            // foulReason are already here, decided by this
            // server's own physics, and nothing on the other side
            // re-derives them. The positions the balls were
            // restored to arrive in `balls` like every other
            // position.
            //
            // Rides the existing pool:shotResult. No new event.
            offTableBalls: [...result.offTableBalls],
            foul: result.foul,
            foulReason: result.foulReason,
            legal: result.legal,
            continuesTurn: result.continuesTurn,

            nextPlayerId: this.currentUserId,
            nextPlayerSeat: this.rules.currentPlayerId,
            ballInHand: this.rules.ballInHand,
            ballInHandZone: this.rules.ballInHandZone,

            // ---- AUTHORITATIVE POST-SHOT RULES STATE ----
            //
            // The client used to re-derive all of this by running
            // its own GameRules.evaluate() over the local visual
            // replay, and nothing ever corrected the answer. Two
            // browsers could hold different groups indefinitely.
            //
            // Every value below is read AFTER evaluate() has run,
            // so it is the outcome, not the setup.
            //
            // ---- assignedGroup ----
            // Null unless THIS shot closed the table. Carried so a
            // client can tell "groups were just decided" from
            // "groups were already decided", which the group list
            // below cannot express on its own.
            assignedGroup: result.assignedGroup,

            // ---- openTable ----
            // this.rules.openTable, NOT result.openTable. The one
            // on the shot record is the PRE-SHOT snapshot taken by
            // beginShot(); sending it would tell the client the
            // table is still open on the very shot that closed it.
            openTable: this.rules.openTable,

            // ---- groups ----
            // Same shape toSyncState() already uses, so a client
            // reconciles reconnect and shot results through one
            // code path instead of two. Deliberately not a bare
            // pair of strings: seats and user ids are what the
            // client keys on everywhere else.
            players: this.userIds.map((id, index) => ({
                userId: id,
                seat: index + 1,
                group: this.rules.players[index].group
            })),

            // ---- pottedBalls ----
            // CUMULATIVE, from this.rules.pottedBalls - every
            // object ball down so far. Distinct from
            // pocketedBalls above, which is THIS SHOT only. The
            // two are easy to confuse and mean different things:
            // isEightBallAvailable() is computed from the
            // cumulative list, so substituting the per-shot one
            // would let a player shoot the 8 far too early.
            pottedBalls: [...this.rules.pottedBalls],

            gameOver: result.gameOver,
            winnerId: result.winner
                ? this.userIdForSeat(result.winner)
                : null,

            // ---- THE 8 ON THE BREAK ----
            //
            // Rides the EXISTING pool:shotResult; no new event.
            // Both clients already reconstruct the board from the
            // `balls` and `cueBall` fields above, and those were
            // snapshotted after the simulation re-racked itself,
            // so the fresh rack arrives through the one
            // reconciliation path that already exists. What this
            // flag adds is the REASON, which positions cannot
            // carry: it tells the client this was a re-rack rather
            // than fifteen balls that happened to move, so the
            // state machine returns to BREAK and the HUD can say
            // what happened.
            //
            // Deliberately alongside gameOver rather than folded
            // into it. A re-rack is the outcome where gameOver is
            // false and winnerId is null, and the settlement path
            // in server.js keys on gameOver alone - so a re-rack
            // cannot reach it.
            rerack: result.rerack,

            simulationSteps: outcome.stats.steps,
            simulationMs: outcome.stats.milliseconds
        };

        // ---- CP216: REMEMBERED FOR A RETRANSMIT ----
        //
        // Stored here, in the one place an authoritative result is
        // produced, so it cannot be forgotten by a caller. The
        // shot id is held alongside rather than read back out of
        // the object, so `replayResultFor()` compares identities
        // and never has to trust the payload's own field.
        //
        // Replaced, not accumulated - see the constructor.
        this.lastResult = authoritative;
        this.lastResultShotId = this.currentShotId;

        return authoritative;

    }

    /**
     * The authoritative result a previously accepted shot produced,
     * or null.
     *
     * ---- WHY THIS IS NOT A SECOND SOURCE OF TRUTH ----
     *
     * It returns the object resolveShot already returned, unchanged
     * and by reference to the same decision. It cannot produce a
     * result for a shot that was never simulated, cannot advance a
     * turn, cannot touch the board and cannot settle anything: it
     * is a read of something that already happened.
     *
     * Only the MOST RECENT result is answerable. An older duplicate
     * gets the plain refusal, which is correct - a client asking
     * about a shot from several turns ago is not recovering, it is
     * replaying.
     */
    replayResultFor(shotId) {

        if (
            typeof shotId !== "string" ||
            shotId.length === 0 ||
            this.lastResultShotId !== shotId
        ) {
            return null;
        }

        return this.lastResult;

    }

    // --------------------------------------------------------
    // Ball in hand
    // --------------------------------------------------------

    /**
     * Server-side placement validation. Deliberately independent
     * of the client's BallInHandController - the client's answer
     * is never taken on trust.
     *
     * Ball overlap cannot be checked here yet: the server does
     * not track ball positions until PHASE B. Bounds and pockets
     * are checked, and that gap is called out in the report
     * rather than papered over.
     */
    validatePlacement(userId, position) {

        if (!this.isPlayer(userId)) {
            return {
                valid: false,
                reason: SHOT_REJECT.NOT_A_PLAYER
            };
        }

        // ---- THE BREAK (2026-12-08) ----
        // Before the break is struck the breaker may place the cue
        // ball behind the head string without a foul having been
        // called. GameRules says when (mayPlaceForBreak); the zone
        // is fixed here, never taken from the client.
        // And again after a ball-in-hand placement, as often as the
        // player likes until they shoot (mayPlaceCueBall), in the
        // zone that ball in hand was given for.
        const again = !this.rules.ballInHand && !this.shotInProgress
            ? this.rules.mayPlaceCueBall()
            : null;

        const forBreak = again !== null;

        if (!this.rules.ballInHand && !forBreak) {
            return {
                valid: false,
                reason: SHOT_REJECT.NOT_BALL_IN_HAND
            };
        }

        if (userId !== this.currentUserId) {
            return {
                valid: false,
                reason: SHOT_REJECT.NOT_YOUR_TURN
            };
        }

        const { x, z } = position || {};

        if (
            typeof x !== "number" ||
            typeof z !== "number" ||
            !Number.isFinite(x) ||
            !Number.isFinite(z)
        ) {
            return {
                valid: false,
                reason: SHOT_REJECT.ILLEGAL_PLACEMENT
            };
        }

        if (
            Math.abs(x) > HALF_WIDTH - BALL_RADIUS ||
            Math.abs(z) > HALF_LENGTH - BALL_RADIUS
        ) {
            return {
                valid: false,
                reason: SHOT_REJECT.ILLEGAL_PLACEMENT
            };
        }

        // Delegated to the simulation, which knows where every
        // ball actually is - so overlap is now checked too. This
        // was the gap called out at the end of Phase A.
        const check = this.simulation.canPlaceCueBall(
            x, z,
            forBreak ? again : this.rules.ballInHandZone);

        if (!check.valid) {
            return {
                valid: false,
                reason: SHOT_REJECT.ILLEGAL_PLACEMENT,
                detail: check.reason
            };
        }

        return { valid: true, reason: null };

    }

    applyPlacement(position) {

        this.cueBallPosition = this.simulation.placeCueBall(
            position.x,
            position.z
        );

        return this.cueBallPosition;

    }

    // --------------------------------------------------------
    // Connection state
    // --------------------------------------------------------

    markDisconnected(userId) {
        this.disconnected.add(userId);
    }

    markConnected(userId) {
        this.disconnected.delete(userId);
    }

    // --------------------------------------------------------
    // Sync
    // --------------------------------------------------------

    /**
     * Everything a joining or reconnecting client needs.
     * Deliberately contains no rendering detail.
     */
    toSyncState() {

        const describe = this.rules.describe();

        return {
            matchId: this.matchId,
            matchStatus: this.rules.gameOver
                ? "FINISHED"
                : "PLAYING",

            players: this.userIds.map((id, index) => ({
                userId: id,
                seat: index + 1,
                group: this.rules.players[index].group,
                connected: !this.disconnected.has(id)
            })),

            currentPlayerId: this.currentUserId,
            currentPlayerSeat: this.rules.currentPlayerId,

            gameState: describe.gameState,
            openTable: describe.openTable,
            pottedBalls: describe.pocketedBalls,
            ballInHand: this.rules.ballInHand,
            ballInHandZone: this.rules.ballInHandZone,

            // Authoritative board, enough to reconstruct the
            // table on reconnect.
            ...this.simulation.snapshot(),

            shotSequence: this.shotSequence || 0,

            shotInProgress: this.shotInProgress,
            lastShotId: this.currentShotId,

            gameOver: this.rules.gameOver,
            winnerId: this.rules.winner
                ? this.userIdForSeat(this.rules.winner)
                : null
        };

    }

    /**
     * Whether `userId` may rematch this match right now.
     *
     * ---- WHY THIS EXISTS (17.11h-8) ----
     * The pool:rematch handler used to check only isPlayer() and
     * then call rematch() unconditionally. That let a participant
     * in a LIVE paid match re-rack the table at any moment:
     *
     *   losing player emits pool:rematch -> board resets ->
     *   repeat forever -> opponent gives up and closes the tab ->
     *   grace expires -> forfeit pays the POT TO THE CHEATER.
     *
     * The money path was never wrong; it was being handed a match
     * that had been made unlosable.
     *
     * ---- WHY IT ALWAYS REFUSES TODAY ----
     * Every entry in poolGames is a PAID match: poolGames.set is
     * reached from exactly one place, the paidMatch:ready handler
     * in server.js. There is no free or friendly match in that
     * map. Offline and friendly rematches are entirely
     * client-local - GameplayHUD's REMATCH button calls
     * GameplayScene.resetGame() directly and never touches a
     * socket - so refusing here cannot break them.
     *
     * The conditions are still enumerated separately rather than
     * collapsed into one `return false`. Each gives an honest,
     * distinct reason to the caller, and when a real paid rematch
     * with fresh escrows is built, this is the single place that
     * has to change.
     *
     * @param {string} userId - from the verified handshake ONLY.
     * @returns {{allowed: boolean, reason: string|null}}
     */
    canRematch(userId) {

        if (!this.isPlayer(userId)) {
            return {
                allowed: false,
                reason: SHOT_REJECT.NOT_A_PLAYER
            };
        }

        // A shot is mid-flight. resolveShot() runs inside a
        // setImmediate, so a rematch landing in that window would
        // reset the board and clear shotInProgress underneath it,
        // and the simulation would then resolve against a freshly
        // racked table.
        if (this.shotInProgress) {
            return {
                allowed: false,
                reason: SHOT_REJECT.SHOT_IN_PROGRESS
            };
        }

        // THE critical one. A match still being played may never
        // be reset by one of its participants.
        if (!this.rules.gameOver) {
            return {
                allowed: false,
                reason: SHOT_REJECT.MATCH_IN_PROGRESS
            };
        }

        // Game over - but this is a paid match, and re-racking it
        // would create a playable table with no escrows behind
        // it. Settlement may also still be in flight, or may have
        // failed and deliberately kept the live state for
        // recovery.
        return {
            allowed: false,
            reason: SHOT_REJECT.REMATCH_NOT_AVAILABLE
        };

    }

    /**
     * PRIVILEGED. Re-racks the table, clears seenShotIds and
     * releases the shot lock.
     *
     * MUST be preceded by canRematch(). It is deliberately left
     * as a pure mechanic with no authorisation of its own so the
     * reset behaviour stays directly unit-testable, but the ONLY
     * remote caller - the pool:rematch handler in server.js -
     * consults canRematch() first and currently never reaches
     * this method for any live paid match.
     *
     * Do not add a caller without that check. Clearing
     * seenShotIds re-opens shot replay, so reaching this while a
     * match is still playable would reintroduce the 17.11h-8
     * vulnerability.
     */
    rematch() {

        this.simulation.reset();

        this.shotInProgress = false;
        this.currentShotId = null;

        // CP216: the ledger IS the record; `seenShotIds` is a view
        // over it and clearing the view would clear nothing. The
        // view refuses the call outright rather than losing it.
        this.shotLedger.clear();

        this.lastResult = null;
        this.lastResultShotId = null;

        this.cueBallPosition = null;

        // A fresh rack starts everyone's timeout count from zero.
        this.timeoutStreaks.clear();

        return this.toSyncState();

    }

}

export { GAME_STATE };
