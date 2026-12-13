import {
    GAME_STATE,
    GROUP,
    FOUL_REASON,
    BALL_IN_HAND_ZONE,
    EIGHT_BALL,
    Player,
    groupOf,
    opposingGroup,
    ballsInGroup
} from "./GameState.js";

import {
    createShotResult,
    summariseShotResult
} from "./ShotResult.js";

// ============================================================
// GAME RULES - standard 8-ball
// ============================================================
//
// Observes shots and reaches a verdict. It never applies forces,
// moves a ball, or touches a mesh - physics stays authoritative
// and this layer only reads the outcome.
//
// The whole engine is deterministic and free of rendering and
// DOM references, so a server given the same shot inputs and the
// same physics reaches an identical verdict. That is the
// prerequisite for the authoritative multiplayer already
// sketched in server/, and the reason the rules are not folded
// into GameplayScene.
//
// Ruleset choices where the "standard" rules vary, stated
// explicitly because they are the ones that surprise people:
//
//   - Break: potting on the break does NOT assign a group. The
//     table stays open, which is the WPA/BCA behaviour.
//   - Open table: the 8 is never a legal first contact.
//   - Potting an opponent ball on an otherwise legal shot is NOT
//     a foul, but it does not continue the turn either. The ball
//     stays down.
//   - Rail requirement after contact is enforced only when
//     nothing was potted, which is the common bar/BCA reading.

/** Whether every shot after the break must name its pocket. */
export const CALL_EVERY_SHOT = true;

export default class GameRules {

    constructor(options = {}) {

        const {
            playerCount = 2,
            callShots = CALL_EVERY_SHOT
        } = options;

        /**
         * Call-shot (2026-12-08, the owner's rule): after the break
         * every shot names a pocket. The shooter's own ball in that
         * pocket keeps the table; their own ball in any other pocket
         * is a foul. See _judgeCalledPocket.
         */
        this.callShots = callShots === true;

        this.players = [];

        for (let i = 1; i <= playerCount; i++) {
            this.players.push(new Player(i));
        }

        this.events = {
            onShotStarted: null,
            onFirstContact: null,
            onBallPocketed: null,
            onScratch: null,
            onFoul: null,
            onTurnChanged: null,
            onGroupAssigned: null,
            onEightBallAvailable: null,
            onGameWon: null,
            onGameLost: null,

            // A ball left the playing area. Reported, not judged -
            // the foul it causes is decided by evaluate().
            onOffTable: null,

            // The 8 went down on the break. Deliberately NOT a
            // variant of onGameWon/onGameLost: nobody won, and a
            // listener that treated it as terminal would be
            // exactly the bug this rule exists to remove.
            onRerack: null,

            onStateChanged: null
        };

        this.reset();

    }

    // --------------------------------------------------------
    // Lifecycle
    // --------------------------------------------------------

    reset() {

        for (const player of this.players) {
            player.reset();
        }

        this.state = GAME_STATE.BREAK;

        this.currentPlayerId = 1;

        this.openTable = true;

        /** Every object ball potted so far, by number. */
        this.pottedBalls = [];

        this.ballInHand = false;
        this.ballInHandZone = BALL_IN_HAND_ZONE.ANYWHERE;

        this.winner = null;
        this.gameOver = false;

        this.shotCount = 0;
        this.lastResult = null;

        /** Result being assembled for the shot in flight. */
        this.currentShot = null;

        this._eightAnnounced = new Set();
        this._replaceZone = null;

    }

    /**
     * Returns the TABLE to a fresh break, without starting a new
     * game. For the 8 potted on the break, and nothing else.
     *
     * ---- WHY NOT reset() ----
     *
     * reset() starts a new GAME, and three of the things it does
     * are wrong here:
     *
     *   lastResult = null      would break the shot that is still
     *                          being resolved. ServerPoolSimulation
     *                          watches lastResult BY IDENTITY to
     *                          decide the shot has settled, so
     *                          nulling it mid-shot makes the
     *                          simulation loop wait for a verdict
     *                          that no longer exists and time out
     *                          after MAX_SIMULATION_STEPS.
     *
     *   currentPlayerId = 1    would hand the break to seat 1
     *                          whoever actually broke. The player
     *                          who broke breaks again, so the one
     *                          field that must not move is the
     *                          one reset() always moves.
     *
     *   shotCount = 0          the shot happened. It was not a
     *                          fair rack, but it was a shot, and
     *                          erasing it would make the counter
     *                          disagree with the shot sequence the
     *                          server keeps.
     *
     * So this is deliberately NOT reset() with exceptions bolted
     * on. It is the smaller operation, written out, and the list
     * of what it preserves is as much the specification as the
     * list of what it clears.
     *
     * It touches no physics: the bodies are rebuilt by
     * GameplayScene, which owns the rack. This layer only decides.
     */
    rerack() {

        // ---- cleared: the table is new ----
        for (const player of this.players) {
            player.reset();
        }

        this.pottedBalls = [];
        this.openTable = true;
        this.ballInHand = false;
        this.ballInHandZone = BALL_IN_HAND_ZONE.ANYWHERE;

        // Or the next player to clear their group would be told
        // the 8 was already announced for them.
        this._eightAnnounced.clear();
        this._replaceZone = null;

        this.currentShot = null;

        // The re-break must be flagged isBreak, which beginShot()
        // reads from exactly this. Without it the next shot would
        // be an ordinary one and potting on it would assign
        // groups - the rule that says a break assigns nothing
        // would be silently skipped for the replayed rack.
        this._setState(GAME_STATE.BREAK);

        // ---- PRESERVED, ON PURPOSE ----
        //   currentPlayerId  same player breaks again
        //   shotCount        the shot counted
        //   lastResult       the verdict being returned right now
        //   winner (null)    nobody won
        //   gameOver (false) the match continues

    }

    _emit(name, payload) {

        const handler = this.events[name];

        if (typeof handler === "function") {
            handler(payload);
        }

    }

    _setState(next) {

        if (next === this.state) {
            return;
        }

        const previous = this.state;

        this.state = next;

        this._emit("onStateChanged", { previous, next });

    }

    // --------------------------------------------------------
    // Accessors
    // --------------------------------------------------------

    getCurrentPlayer() {

        return this.players.find(
            (p) => p.id === this.currentPlayerId
        );

    }

    getOpponent(playerId = this.currentPlayerId) {

        return this.players.find((p) => p.id !== playerId);

    }

    /**
     * True when this player has cleared their group and may
     * legally shoot at the 8.
     */
    isEightBallAvailable(player = this.getCurrentPlayer()) {

        if (!player.hasGroup()) {
            return false;
        }

        return ballsInGroup(player.group).every(
            (n) => this.pottedBalls.includes(n)
        );

    }

    /**
     * Ball numbers this player may legally strike first.
     */
    getValidTargets(player = this.getCurrentPlayer()) {

        const remaining = (numbers) =>
            numbers.filter(
                (n) => !this.pottedBalls.includes(n)
            );

        if (this.isEightBallAvailable(player)) {
            return [EIGHT_BALL];
        }

        if (this.openTable || !player.hasGroup()) {

            // Anything except the 8 while the table is open.
            return remaining([
                ...ballsInGroup(GROUP.SOLIDS),
                ...ballsInGroup(GROUP.STRIPES)
            ]);

        }

        return remaining(ballsInGroup(player.group));

    }

    // --------------------------------------------------------
    // Shot lifecycle
    // --------------------------------------------------------

    /**
     * Opens a new shot record. Call when the impulse lands.
     */
    /**
     * @param {object} [options]
     * @param {number|null} [options.calledPocket] - the pocket the
     *   shooter nominated for the 8, 0-5. Optional: a caller that
     *   does not supply one produces an UNCALLED shot, which is
     *   the correct reading of "the player named no pocket".
     *   Carried on every shot and consulted only when the 8 is
     *   potted with the group cleared.
     */
    beginShot(options = {}) {

        if (this.gameOver) {
            return null;
        }

        const player = this.getCurrentPlayer();

        // The shot is struck: the cue ball stays where it is.
        this._replaceZone = null;

        this.currentShot = createShotResult({
            player: player.id,
            playerGroup: player.group,
            openTable: this.openTable,
            isBreak: this.state === GAME_STATE.BREAK,

            // Passed through untouched - see the note on the
            // field. Validation belongs to the server, not here.
            calledPocket: options.calledPocket ?? null
        });

        this._setState(GAME_STATE.SHOT_IN_PROGRESS);

        this._emit("onShotStarted", {
            player: player.id,
            isBreak: this.currentShot.isBreak
        });

        return this.currentShot;

    }

    /** Records the first object ball struck. */
    recordFirstContact(ballNumber) {

        if (!this.currentShot) {
            return;
        }

        // Must never be overwritten within a shot.
        if (this.currentShot.firstContactBall !== null) {
            return;
        }

        this.currentShot.firstContactBall = ballNumber;

        this._emit("onFirstContact", { ball: ballNumber });

    }

    recordRailContact(ballNumber = null) {

        if (!this.currentShot) {
            return;
        }
        this.currentShot.railContact = true;
        if (
            Number.isInteger(ballNumber) &&
            !this.currentShot.railBalls.includes(ballNumber)
        ) {
            this.currentShot.railBalls.push(ballNumber);
        }

    }

    /**
     * Records a pot. Called as balls drop, but nothing is
     * decided here - the verdict waits for evaluate().
     */
    /**
     * @param {number} ballNumber
     * @param {boolean} [isCueBall]
     * @param {number} [pocketIndex] - 0-5 into
     *   PoolTable.pocketPositions(), from the sensor that fired.
     *   Optional: callers that do not know it (older tests, the
     *   offline harness) keep working unchanged, and the ball is
     *   simply recorded without a pocket.
     */
    recordPocketed(ballNumber, isCueBall = false, pocketIndex) {

        if (!this.currentShot) {
            return;
        }

        if (isCueBall || ballNumber === 0) {

            this.currentShot.cueBallScratch = true;

            this._emit("onScratch", {
                player: this.currentShot.player
            });

            return;

        }

        if (
            this.currentShot.pocketedBalls.includes(ballNumber)
        ) {
            return;
        }

        this.currentShot.pocketedBalls.push(ballNumber);

        // Recorded beside the ball number, not instead of it.
        // Guarded so a caller with no pocket information leaves
        // the map untouched rather than writing `undefined`, which
        // would make "no pocket known" and "pocket 0" look the
        // same to anything reading it later.
        if (Number.isInteger(pocketIndex)) {
            this.currentShot.pocketedIn[ballNumber] = pocketIndex;
        }

        this._emit("onBallPocketed", {
            ball: ballNumber,
            player: this.currentShot.player,
            pocketIndex: Number.isInteger(pocketIndex)
                ? pocketIndex
                : null
        });

    }

    /**
     * Records that a ball left the playing area.
     *
     * Mirrors recordPocketed: the observer reports, and nothing is
     * decided until evaluate(). The cue ball goes to its own flag
     * and object balls to the list, exactly as a scratch and a pot
     * are kept apart.
     *
     * Idempotent per ball. OffTableController already latches, so
     * a repeat should not reach here at all - but a rule that only
     * holds because of a caller's bookkeeping is a rule waiting to
     * break, and a duplicated ball number would misreport how many
     * balls have to be put back.
     *
     * @param {number} ballNumber
     * @param {boolean} [isCueBall]
     */
    recordOffTable(ballNumber, isCueBall = false) {

        if (!this.currentShot) {
            return;
        }

        if (isCueBall || ballNumber === 0) {

            this.currentShot.cueBallOffTable = true;

            this._emit("onOffTable", {
                ball: 0,
                isCueBall: true,
                player: this.currentShot.player
            });

            return;

        }

        if (
            this.currentShot.offTableBalls.includes(ballNumber)
        ) {
            return;
        }

        this.currentShot.offTableBalls.push(ballNumber);

        this._emit("onOffTable", {
            ball: ballNumber,
            isCueBall: false,
            player: this.currentShot.player
        });

    }

    // --------------------------------------------------------
    // Evaluation
    // --------------------------------------------------------

    /**
     * Reaches the verdict. Call once every ball has stopped and
     * every pocket animation has finished.
     *
     * @returns {object} the completed shot result
     */
    evaluate() {

        if (!this.currentShot) {
            return null;
        }

        const result = this.currentShot;
        const player = this.getCurrentPlayer();

        this._setState(GAME_STATE.SHOT_RESULT);

        // Record pots against the running table state first -
        // group assignment and the 8-ball check both depend on
        // what is now down.
        // Snapshot BEFORE merging: the 8-ball rule needs to know
        // whether the group was already clear when the shot began.
        result.pottedBefore = [...this.pottedBalls];
        for (const number of result.pocketedBalls) {

            if (!this.pottedBalls.includes(number)) {
                this.pottedBalls.push(number);
            }

        }

        const eightPotted =
            result.pocketedBalls.includes(EIGHT_BALL);

        // ---- 1. the 8 ball decides everything ----
        if (eightPotted) {

            this._resolveEightBall(result, player);

            this.shotCount += 1;
            this.lastResult = result;
            this.currentShot = null;

            // ---- THE RE-RACK RUNS LAST, AND THAT IS LOAD-BEARING ----
            //
            // ServerPoolSimulation.executeShot decides a shot has
            // settled by comparing rules.lastResult by IDENTITY
            // against the value it held before stepping. So the
            // new result must already BE lastResult before any
            // table state is touched: a re-rack that ran earlier
            // and cleared it would leave the loop waiting for a
            // verdict that had just been thrown away, and the
            // shot would burn all MAX_SIMULATION_STEPS and come
            // back as SIMULATION_TIMEOUT.
            //
            // This is also why rerack() is its own method and not
            // reset() - see the note on it.
            if (result.rerack) {
                this.rerack();
            }

            return result;

        }

        // ---- 2. fouls ----
        this._detectFouls(result, player);

        // ---- 2b. the called pocket ----
        this._judgeCalledPocket(result, player);

        // ---- 3. group assignment ----
        // Never on the break: the table stays open.
        if (
            !result.foul &&
            this.openTable &&
            !result.isBreak &&
            result.pocketedBalls.length > 0
        ) {

            this._assignGroups(result, player);

        }

        // ---- 4. does the turn continue? ----
        const ownPotted = result.pocketedBalls.filter(
            (n) => {

                const group = result.assignedGroup || player.group;

                if (group === GROUP.NONE) {
                    // Open table: any numbered ball counts.
                    return n !== EIGHT_BALL;
                }

                return groupOf(n) === group;

            }
        );

        result.legal = !result.foul;

        result.continuesTurn =
            !result.foul && ownPotted.length > 0;

        // ownPotted decides whether the turn continues, and that is
        // ALL it is for. It used to also be copied onto
        // player.ballsPotted, a per-player list that nothing read -
        // see the note on Player. Which balls are down is
        // this.pottedBalls, filtered by group where a per-player
        // view is wanted.

        // ---- 5. announce the 8 becoming available ----
        if (
            this.isEightBallAvailable(player) &&
            !this._eightAnnounced.has(player.id)
        ) {

            this._eightAnnounced.add(player.id);

            this._emit("onEightBallAvailable", {
                player: player.id
            });

        }

        // ---- 6. turn transition ----
        this._applyTurnTransition(result);

        this.shotCount += 1;
        this.lastResult = result;
        this.currentShot = null;

        return result;

    }

    _detectFouls(result, player) {

        // ---- PRECEDENCE ----
        //
        //   SCRATCH > CUE_BALL_OFF_TABLE > NO_CONTACT
        //     > EIGHT_BALL_EARLY > WRONG_BALL
        //     > OBJECT_BALL_OFF_TABLE > OTHER
        //
        // The two cue-ball faults lead because losing the cue ball
        // is the most consequential thing that can happen on a
        // shot, and they are adjacent because they are the same
        // fault twice. Where an object ball ended up ranks below
        // every fault in how the shot was PLAYED, so a wrong-ball
        // hit that also knocks a ball off the table still reports
        // the wrong-ball hit.

        // Scratch outranks everything else.
        if (result.cueBallScratch) {

            result.foul = true;
            result.foulReason = FOUL_REASON.SCRATCH;

        } else if (result.cueBallOffTable) {

            // Same consequence as a scratch, different event.
            result.foul = true;
            result.foulReason = FOUL_REASON.CUE_BALL_OFF_TABLE;

        } else if (result.firstContactBall === null) {

            result.foul = true;
            result.foulReason = FOUL_REASON.NO_CONTACT;

        } else if (
            result.firstContactBall === EIGHT_BALL &&
            !this.isEightBallAvailable(player)
        ) {

            // Hitting the 8 first before clearing your group.
            result.foul = true;
            result.foulReason = FOUL_REASON.EIGHT_BALL_EARLY;

        } else if (
            !result.openTable &&
            player.hasGroup() &&
            !this.isEightBallAvailable(player) &&
            groupOf(result.firstContactBall) !== player.group
        ) {

            result.foul = true;
            result.foulReason = FOUL_REASON.WRONG_BALL;

        } else if (result.offTableBalls.length > 0) {

            // ONE foul however many balls left the table. A foul
            // is a property of the shot, not of each ball, and
            // there is only one ball-in-hand to hand over.
            result.foul = true;
            result.foulReason =
                FOUL_REASON.OBJECT_BALL_OFF_TABLE;

        } else if (
            result.isBreak &&
            result.pocketedBalls.filter((n) => n !== EIGHT_BALL)
                .length === 0 &&
            result.railBalls.length < 4
        ) {
            // WPA legal break: pocket a ball or drive at least four
            // object balls to a cushion. Neither happened.
            result.foul = true;
            result.foulReason = FOUL_REASON.ILLEGAL_BREAK;
        } else if (
            result.pocketedBalls.length === 0 &&
            !result.railContact
        ) {

            // Contact made but nothing potted and nothing
            // reached a cushion.
            result.foul = true;
            result.foulReason = FOUL_REASON.OTHER;

        }

        if (result.foul) {

            this._emit("onFoul", {
                player: result.player,
                reason: result.foulReason
            });

        }

    }

    /**
     * ---- CALL-SHOT ----
     *
     * Once the groups are decided the shooter names one pocket per
     * shot (not on the break, and not while the table is open). This
     * asks one question of a shot that is otherwise clean: of the
     * shooter's OWN balls that went down, did one go where they
     * said?
     *
     *   none of their own balls went down   nothing to judge; the
     *                                       turn passes as it always
     *                                       did (no foul)
     *   one of them is in the called pocket good; any other ball
     *                                       that fell with it is
     *                                       not held against them
     *   they went down, none where called   FOUL, WRONG_POCKET: ball
     *   (or no pocket was named)            in hand to the opponent;
     *                                       the balls stay down
     *
     * The 8 never
     * reaches here (it has its own rule and its own call), and
     * neither does the break. An opponent's ball going down alone is
     * not judged here either: it was never a foul and is not one now.
     *
     * The pocket is its index, compared as an index - the same
     * identity the 8-ball rule uses (see _resolveEightBall).
     */
    _judgeCalledPocket(result, player) {

        if (!this.callShots || result.foul || result.isBreak) {
            return;
        }

        // Calling starts once the groups are decided (the owner,
        // 2026-12-08): on an open table a shot is judged as it
        // always was, and whatever goes down first sets the groups.
        if (this.openTable || !player.hasGroup()) {
            return;
        }

        const mine = result.pocketedBalls.filter((n) =>
            n !== EIGHT_BALL && groupOf(n) === player.group);

        if (mine.length === 0) {
            return;
        }

        const called = result.calledPocket;

        const made = Number.isInteger(called)
            ? mine.find((n) => result.pocketedIn[n] === called)
            : undefined;

        if (made !== undefined) {
            result.calledBall = made;
            return;
        }

        result.foul = true;
        result.foulReason = FOUL_REASON.WRONG_POCKET;

        this._emit("onFoul", {
            player: result.player,
            reason: result.foulReason
        });

    }

    _assignGroups(result, player) {

        // The group of the first legally potted numbered ball -
        // under call-shot, the ball that went where it was called.
        const candidate = Number.isInteger(result.calledBall)
            ? result.calledBall
            : result.pocketedBalls.find(
                (n) => n !== EIGHT_BALL
            );

        if (candidate === undefined) {
            return;
        }

        const group = groupOf(candidate);

        if (group === GROUP.NONE) {
            return;
        }

        player.group = group;

        const opponent = this.getOpponent(player.id);

        if (opponent) {
            opponent.group = opposingGroup(group);
        }

        this.openTable = false;
        result.assignedGroup = group;

        this._setState(GAME_STATE.GROUP_ASSIGNED);

        this._emit("onGroupAssigned", {
            player: player.id,
            group,
            opponentGroup: opponent ? opponent.group : GROUP.NONE
        });

    }

    /**
     * ---- THE CALLED POCKET ----
     *
     * Entitlement and execution are separate questions, and they
     * are answered in that order:
     *
     *   1. may this player shoot the 8 at all?   scratch, group,
     *      and the first ball struck
     *   2. did the 8 go where they said it would? the call
     *
     * Only a player who clears (1) ever reaches (2), so a call
     * cannot rescue an early 8 and cannot make a scratch legal.
     * Scratch keeps its precedence exactly as before.
     *
     * ---- THE FIRST BALL STRUCK IS PART OF (1) ----
     *
     * evaluate() sends a potted 8 here INSTEAD of _detectFouls,
     * so a foul in how the shot was played has to be answered
     * here or not at all. It used not to be: a player who had
     * cleared their group, struck an opponent's ball first and
     * then dropped the 8 in the called pocket WON, on a shot
     * that is a foul on every table. No contact at all won the
     * same way. Both lose now.
     *
     * Precedence mirrors _detectFouls, with the called pocket
     * last because it is the execution question:
     *
     *   SCRATCH > CUE_BALL_OFF_TABLE > NO_CONTACT
     *     > EIGHT_BALL_EARLY > WRONG_BALL
     *     > EIGHT_BALL_WRONG_POCKET
     *
     * ---- CANONICAL INTEGERS, NEVER COORDINATES ----
     * Both sides of the comparison are indices into
     * pocketPositions(): the call is one, and pocketedIn[8] is
     * the pocket whose SENSOR actually fired. No distance, no
     * nearest-match, no tolerance - two pockets either are the
     * same pocket or they are not.
     *
     * ---- WHY AN UNKNOWN ACTUAL POCKET LOSES ----
     * `Number.isInteger` on both sides means a missing call, a
     * mismatched call, a malformed call and an unknown actual
     * pocket all fail the same way: no win. That is the safe
     * direction. A shot can only be WON by positively
     * demonstrating the 8 went where it was called, which is
     * exactly what the rule says.
     */
    _resolveEightBall(result, player) {

        // ---- THE BREAK IS NOT A VERDICT ----
        //
        // The 8 going down on the break is not a win and not a
        // loss: the rack was never a fair test, so it is played
        // again. This is checked BEFORE anything below because
        // everything below decides who lost.
        //
        // ---- THE BREAK ABSORBS THE WHOLE SHOT ----
        // A scratch on the same shot is absorbed, and so is any
        // other foul. That is not leniency for its own sake - a
        // foul hands over ball-in-hand, and there is no coherent
        // ball-in-hand on a table that is about to be re-racked.
        // The alternatives all invent a rule: give the opponent
        // the break, spot the 8, or place a cue ball on a rack
        // that no longer exists. Re-racking says the shot did not
        // count, and then nothing from it can.
        //
        // cueBallScratch and pocketedBalls are deliberately LEFT
        // ALONE. They record what physically happened, and that
        // stays true; it is the VERDICT that absorbs them. The
        // same reasoning already keeps openTable on the record as
        // a pre-shot snapshot while rules.openTable moves on.
        //
        // Nothing terminal is touched: gameOver, winner, the
        // onGameWon/onGameLost events and _applyTurnTransition are
        // all below this return, so a re-rack cannot settle money,
        // cannot end the match and cannot change whose turn it is.
        // The same player breaks again because nothing moved them.
        if (result.isBreak) {

            result.rerack = true;

            // No foul was committed for rules purposes, so the
            // shot is legal. continuesTurn stays false on purpose:
            // it means "potted a ball of my own group and shoots
            // again", which is not what happened. `rerack` is the
            // field that says the same player shoots next, and it
            // is the one the HUD and the state machine read.
            result.legal = true;

            this._emit("onRerack", {
                player: result.player,
                scratch: result.cueBallScratch
            });

            return;

        }

        // WPA: pocketing the 8 on the SAME stroke as the last ball
        // of your group loses. So "cleared" means cleared BEFORE
        // this shot - balls pocketed now do not count.
        const before = result.pottedBefore || this.pottedBalls;
        const cleared = ballsInGroup(player.group).every(
            (n) => before.includes(n)
        );

        // 1. ENTITLEMENT. Unchanged: potting the 8 with a scratch
        //    loses regardless, and so does potting it before the
        //    group is clear.
        const tooEarly = !player.hasGroup() || !cleared;

        const called = result.calledPocket;
        const actual = result.pocketedIn[EIGHT_BALL];

        // ---- LOSING THE CUE BALL LOSES THE GAME ----
        //
        // A scratch and the cue ball leaving the table are the
        // same fault twice, so they answer this question together.
        // Either one costs the game on the 8, however well the
        // ball itself was played: a called pocket says where the 8
        // went, not where the cue ball went.
        //
        // ---- AND AN OBJECT BALL DOES NOT ----
        //
        // result.offTableBalls is deliberately NOT consulted here.
        // If the group was cleared and the 8 went into the pocket
        // that was named, the game is won - some other ball
        // finishing off the table does not reopen a game that is
        // already decided, and there is no next shot for the foul
        // to matter on. That asymmetry is the whole reason these
        // two are separate fields rather than one list.
        const cueBallLost =
            result.cueBallScratch || result.cueBallOffTable;

        // How the shot was played, which _detectFouls would have
        // judged had the 8 stayed up. Once the group is clear
        // the 8 is the only legal first contact, so anything
        // else struck first - an opponent's ball above all - is
        // the wrong ball. Before the group is clear, tooEarly
        // above already decides it, exactly as it did.
        const noContact = result.firstContactBall === null;

        const wrongBallFirst =
            !noContact && !tooEarly &&
            result.firstContactBall !== EIGHT_BALL;

        // 2. EXECUTION. Only asked of a player who was entitled to
        //    shoot the 8 in the first place, and played the shot
        //    legally.
        const calledCorrectly =
            Number.isInteger(called) &&
            Number.isInteger(actual) &&
            called === actual;

        const wrongPocket =
            !cueBallLost && !noContact && !tooEarly &&
            !wrongBallFirst && !calledCorrectly;

        const lost =
            cueBallLost || noContact || tooEarly ||
            wrongBallFirst || wrongPocket;

        const opponent = this.getOpponent(player.id);

        result.gameOver = true;
        result.legal = !lost;

        if (lost) {

            result.foul = true;

            // Ordered by precedence, so the reported reason is the
            // one that actually decided the game.
            if (result.cueBallScratch) {
                result.foulReason = FOUL_REASON.SCRATCH;
            } else if (result.cueBallOffTable) {
                result.foulReason = FOUL_REASON.CUE_BALL_OFF_TABLE;
            } else if (noContact) {
                result.foulReason = FOUL_REASON.NO_CONTACT;
            } else if (tooEarly) {
                result.foulReason = FOUL_REASON.EIGHT_BALL_EARLY;
            } else if (wrongBallFirst) {
                result.foulReason = FOUL_REASON.WRONG_BALL;
            } else {
                result.foulReason =
                    FOUL_REASON.EIGHT_BALL_WRONG_POCKET;
            }

            result.winner = opponent ? opponent.id : null;

        } else {

            result.winner = player.id;

        }

        this.winner = result.winner;
        this.gameOver = true;

        this._setState(GAME_STATE.GAME_OVER);

        this._emit("onGameWon", { player: result.winner });

        this._emit("onGameLost", {
            player: lost ? player.id : (opponent ? opponent.id : null)
        });

    }

    _applyTurnTransition(result) {

        if (result.continuesTurn) {

            this._setState(GAME_STATE.PLAYER_TURN);

            return;

        }

        const previous = this.currentPlayerId;

        const opponent = this.getOpponent();

        if (opponent) {
            this.currentPlayerId = opponent.id;
        }

        this._replaceZone = null;

        // A foul hands over ball-in-hand.
        this.ballInHand = result.foul;
        // A foul on the break (scratch, illegal break) gives ball in
        // hand behind the head string; any other foul, anywhere.
        this.ballInHandZone = result.foul && result.isBreak
            ? BALL_IN_HAND_ZONE.BEHIND_HEAD_STRING
            : BALL_IN_HAND_ZONE.ANYWHERE;

        this._setState(
            this.ballInHand
                ? GAME_STATE.BALL_IN_HAND
                : GAME_STATE.NEXT_TURN
        );

        this._emit("onTurnChanged", {
            from: previous,
            to: this.currentPlayerId,
            ballInHand: this.ballInHand,
            ballInHandZone: this.ballInHandZone
        });

    }

    /**
     * Ends the shot in flight WITHOUT reaching a verdict, and moves
     * the state machine to `next`.
     *
     * ---- WHY THIS EXISTS, AND WHY IT IS NOT evaluate() ----
     *
     * On an authoritative client the server has already judged the
     * shot. evaluate() must therefore never run there - it would
     * derive a second, competing verdict from a cosmetic replay,
     * which is the exact bug GameplayScene's onShotComplete guard
     * was added to stop.
     *
     * But beginShot() still opens a shot record on that client when
     * the impulse lands, and evaluate() was the ONLY thing that
     * closed one. So the record stayed open for the rest of the
     * match and the state machine sat in SHOT_IN_PROGRESS forever -
     * every later pot was written into a record nobody would ever
     * read, and the HUD's gameState never advanced again.
     *
     * This closes the shot the other way: it discards the record
     * and takes the state it is TOLD, rather than deducing one.
     *
     * ---- IT DECIDES NOTHING ----
     *
     * No foul is detected, no group is assigned, no turn is
     * switched, no winner is set, pottedBalls is not touched and
     * shotCount is not advanced. Those are all outcomes, and
     * outcomes come from the server. The caller passes a state name
     * it has already derived from the authoritative verdict - see
     * GameplayScene._authoritativeShotState.
     *
     * @param {string|null} [next] - a GAME_STATE, or null to leave
     *   the state machine exactly where it is.
     */
    closeUnjudgedShot(next = null) {

        this.currentShot = null;

        if (next) {
            this._setState(next);
        }

    }

    /** Clears ball-in-hand once the cue ball has been placed. */
    /**
     * The player at the table let the shot clock run out.
     *
     * Treated as a foul that ends the turn: the opponent comes to
     * the table with ball in hand anywhere. Nothing on the table
     * moves, nothing is judged, and no shot is counted - there
     * was no shot.
     *
     * ---- THE BREAK IS THE ONE EXCEPTION ----
     *
     * Ball in hand on an unbroken rack would mean "break from
     * anywhere you like", which is not a rule anywhere. So when
     * the breaker times out the opponent simply takes over the
     * break, from the usual spot, and the state stays BREAK so
     * their shot is judged as one.
     *
     * Only ever called by the server, which owns the clock. A
     * client never decides that time ran out.
     *
     * @returns {{from: number, to: number, ballInHand: boolean,
     *            ballInHandZone: string, breakPassed: boolean}|null}
     *          null when there is no turn to pass (game over, or no
     *          opponent).
     */
    passTurnOnTimeout() {

        if (this.gameOver) {
            return null;
        }

        const opponent = this.getOpponent();

        if (!opponent) {
            return null;
        }

        const previous = this.currentPlayerId;
        const breakPassed = this.state === GAME_STATE.BREAK;

        this._replaceZone = null;

        // No shot is in flight - the clock only runs out on a turn
        // nobody played - but a half-opened record must not be
        // judged later as though it belonged to the new player.
        this.currentShot = null;

        this.currentPlayerId = opponent.id;

        if (breakPassed) {
            this.ballInHand = false;
            this.ballInHandZone = BALL_IN_HAND_ZONE.ANYWHERE;
        } else {
            this.ballInHand = true;
            this.ballInHandZone = BALL_IN_HAND_ZONE.ANYWHERE;
            this._setState(GAME_STATE.BALL_IN_HAND);
        }

        this._emit("onTurnChanged", {
            from: previous,
            to: this.currentPlayerId,
            ballInHand: this.ballInHand,
            ballInHandZone: this.ballInHandZone,
            timeout: true
        });

        return {
            from: previous,
            to: this.currentPlayerId,
            ballInHand: this.ballInHand,
            ballInHandZone: this.ballInHandZone,
            breakPassed
        };

    }

    /**
     * ---- PLACING THE CUE BALL FOR THE BREAK (2026-12-08) ----
     *
     * The owner's rule: before the break, the player breaking may
     * move the cue ball anywhere behind the head string. It is
     * optional - they may also just shoot from where it sits.
     *
     * True from the moment a rack is set until the break is struck:
     * the state is BREAK and no shot is in flight. That covers a new
     * game, a re-rack, and a break passed on by a timeout.
     */
    mayPlaceForBreak() {

        return !this.gameOver &&
            this.state === GAME_STATE.BREAK &&
            !this.currentShot;

    }

    /**
     * Takes the cue ball in hand for the break, behind the head
     * string. The state stays BREAK - the shot that follows is still
     * the break - and clearBallInHand() ends it like any placement.
     *
     * @returns {boolean} whether the cue ball is now in hand
     */
    beginBreakPlacement() {

        if (!this.mayPlaceForBreak()) {
            return false;
        }

        this.ballInHand = true;
        this.ballInHandZone = BALL_IN_HAND_ZONE.BEHIND_HEAD_STRING;

        return true;

    }

    /**
     * ---- MOVING THE CUE BALL AGAIN (2026-12-08) ----
     *
     * The owner's rule: with ball in hand there is no limit of one
     * placement. Until the shot is struck the player may pick the
     * cue ball up and put it down as often as they like, in the
     * zone the ball in hand was given for.
     *
     * Where the cue ball may be placed right now WITHOUT a new foul
     * being called, or null:
     *
     *   before the break            behind the head string
     *   after a ball-in-hand        the zone it was given for, until
     *   placement                   the shot is struck
     *
     * The window closes when a shot begins, when the turn changes,
     * and with the rack.
     *
     * @returns {string|null} a BALL_IN_HAND_ZONE, or null
     */
    mayPlaceCueBall() {

        if (this.gameOver || this.currentShot) {
            return null;
        }

        if (this.state === GAME_STATE.BREAK) {
            return BALL_IN_HAND_ZONE.BEHIND_HEAD_STRING;
        }

        return this._replaceZone || null;

    }

    /**
     * Takes the cue ball in hand again, where mayPlaceCueBall()
     * allows. The game state is left as it is - only a foul moves it
     * to BALL_IN_HAND - and clearBallInHand() ends the placement.
     *
     * @returns {boolean} whether the cue ball is now in hand
     */
    beginPlacement() {

        const zone = this.mayPlaceCueBall();

        if (!zone) {
            return false;
        }

        this.ballInHand = true;
        this.ballInHandZone = zone;

        return true;

    }

    clearBallInHand() {

        // A placement just made may be made again until the shot.
        if (this.ballInHand) {
            this._replaceZone = this.ballInHandZone;
        }

        this.ballInHand = false;
        this.ballInHandZone = BALL_IN_HAND_ZONE.ANYWHERE;

        if (this.state === GAME_STATE.BALL_IN_HAND) {
            this._setState(GAME_STATE.PLAYER_TURN);
        }

    }

    // --------------------------------------------------------
    // Debug
    // --------------------------------------------------------

    describe() {

        const player = this.getCurrentPlayer();

        return {
            gameState: this.state,
            currentPlayer: this.currentPlayerId,
            player1Group: this.players[0].group,
            player2Group: this.players[1]
                ? this.players[1].group
                : GROUP.NONE,
            openTable: this.openTable,
            firstContact: this.currentShot
                ? this.currentShot.firstContactBall
                : (this.lastResult
                    ? this.lastResult.firstContactBall
                    : null),
            pocketedBalls: [...this.pottedBalls],
            scratch: this.lastResult
                ? this.lastResult.cueBallScratch
                : false,
            foul: this.lastResult
                ? this.lastResult.foul
                : false,
            foulReason: this.lastResult
                ? this.lastResult.foulReason
                : null,
            ballInHandZone: this.ballInHandZone,
            ballInHand: this.ballInHand,
            eightBallAvailable:
                this.isEightBallAvailable(player),
            validTargets: this.getValidTargets(player),
            winner: this.winner,
            gameOver: this.gameOver,
            shotCount: this.shotCount,
            lastShot: this.lastResult
                ? summariseShotResult(this.lastResult)
                : null
        };

    }

}

export { GAME_STATE, GROUP, FOUL_REASON, BALL_IN_HAND_ZONE };
