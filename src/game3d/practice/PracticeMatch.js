import {
    describeTable,
    execute,
    humanTiming,
    planPlacement,
    planShot,
    tuningFor
} from "./PracticeAI.js";
import {
    computerName, practiceLevel, practiceTag, PRACTICE_LEVELS
} from "./practiceLevels.js";
import {
    adaptiveStore, isAdaptiveLevel, skillForNextMatch
} from "./adaptivePractice.js";

// ============================================================
// A PRACTICE GAME AGAINST THE COMPUTER (2026-12-07)
// ============================================================
//
// Runs one free game on this device: the person is seat 1 and
// breaks, the computer is seat 2. The table is the ordinary local
// game GameplayScene has always had offline - the same physics and
// the same GameRules - with three things added for the length of
// the game and taken away again by stop():
//
//   names      seat 1 is the player, seat 2 "COMPUTER", and the
//              line above the table says "PRACTICE · HARD"
//   a gate     the table ignores the person's aim, power, spin and
//              pocket call while it is the computer's turn
//   the HUD    a PRACTICE tag instead of a prize, PLAY AGAIN and
//              LOBBY on the result, and an exit that says nothing
//              about forfeits or pots
//
// ---- WHAT IT NEVER TOUCHES ----
//
// The wallet, the server and the socket. Nothing here is sent
// anywhere, so a practice game is in no match history, moves no
// rating and no USDT, and cannot be confused with a paid match:
// the computer is named on the table the whole time. If a real
// match starts while a practice game is open (a tournament the
// player joined earlier, say), main3d stops this first and the
// table goes back to exactly what a match expects.
//
// ---- HOW THE COMPUTER TAKES ITS TURN ----
//
// It waits until the balls have stopped and the turn is its own,
// "thinks" for a moment, puts the cue ball down if it has ball in
// hand, swings the aim line round to its shot so the person can see
// it line up, and then strikes through the same calls a person's
// release makes: beginPowering, setPower, takeShot. The cue's
// stroke, the impact and everything after are the game's own.

export const PLAYER_SEAT = 1;
export const COMPUTER_SEAT = 2;

/** How often the computer looks at the table, ms. */
export const TICK_MS = 120;

/**
 * The player's shot clock in practice (2026-12-08): the same 30
 * seconds as an online match. Running out passes the table to the
 * computer with ball in hand. There is no "three in a row loses"
 * here - nobody forfeits a free game for stepping away.
 */
export const PRACTICE_SHOT_MS = 30_000;

/** The pause after it places the cue ball, so the placement is seen. */
export const PLACE_PAUSE_MS = 650;

/** How long the aim line takes to swing round to the shot. */
export const AIM_SWEEP_MS = 520;

/** The pause on the final aim before the stroke. */
export const AIM_HOLD_MS = 320;

/** How long the called-pocket popup/preview stays up (GameplayScene
 * previewCalledPocket default). Step420C (Sir issue 8): the bot /
 * MODEL must not shoot before that popup ends - it used to fire
 * after sweep+hold = 840ms while the popup ran 2200ms. */
export const CALL_PREVIEW_MS = 2200;

/** Aim-step cadence shared by BotMatch/PracticeMatch sweeps. */
export const AIM_STEP_MS = 16;

/**
 * Safety margin past the popup end (Step427 deep-QA). Firing
 * AT 2200 exactly races the popup's own hide timer and any
 * setTimeout granularity: two aim steps of margin put the
 * nominal fire at 2232ms, still imperceptible, never early.
 */
export const BOT_FIRE_MARGIN_MS = 2 * AIM_STEP_MS;

/**
 * Actual elapsed sweep time: steps = round(sweep/16) and the
 * FIRST step runs immediately, so elapsed is (steps-1)*16, not
 * sweepMs (Step427A: 520ms sweep really takes 512ms (33 steps), which is
 * why 512+1680 fired 8ms before the 2200ms popup ended).
 */
export function aimSweepElapsedMs(sweepMs) {
    const steps = Math.max(1,
        Math.round(sweepMs / AIM_STEP_MS));
    return (steps - 1) * AIM_STEP_MS;
}

/**
 * Hold needed so the shot never starts before CALL_PREVIEW_MS
 * from aim/preview start - for EVERY shot type (Step427A):
 * called-pocket preview, open table, break and no-call alike.
 * previewShown is accepted for call compatibility; the floor
 * no longer depends on it.
 */
export function aimHoldMs(sweepMs, holdMs, _previewShown) {
    return Math.max(holdMs,
        CALL_PREVIEW_MS + BOT_FIRE_MARGIN_MS -
            aimSweepElapsedMs(sweepMs));
}

/**
 * Timestamp form: hold remaining at sweep end so fire time is
 * >= CALL_PREVIEW_MS after `startedAt`, whatever timer jitter
 * did to the sweep. Never below the caller's own hold.
 */
export function aimHoldRemainingMs(startedAt, nowMs, holdMs) {
    const elapsed = Math.max(0, nowMs - startedAt);
    return Math.max(holdMs,
        CALL_PREVIEW_MS + BOT_FIRE_MARGIN_MS - elapsed);
}

/**
 * Human Model presentation timing (Step456A): how the
 * strongest computer's plan.human is consumed. It looks at
 * the table first (pauseMs, cue drifting part-way round),
 * then sweeps the rest with a micro-correction wobble that
 * settles to exactly the planned angle, then holds. The
 * called-pocket preview floor (CALL_PREVIEW_MS from aim
 * start) still binds: holdMs is stretched so the shot
 * never fires before it. Timing only - direction/power
 * are never touched. Routine balls stay brisk; hard /
 * safety decisions take visibly longer, like a person.
 */
export function humanAimTiming(human) {
    const thinkMs = Number.isFinite(human?.thinkMs)
        ? human.thinkMs : 1200;
    const sweepMs = Math.max(420, Math.min(1250,
        Number.isFinite(human?.sweepMs) ? human.sweepMs : 700));
    const ownHold = Math.max(240, Math.min(980,
        Number.isFinite(human?.holdMs) ? human.holdMs : 420));
    // _check already waited a short first look for PRO.
    const pauseMs = Math.max(0, Math.min(1600, thinkMs - 650));
    const holdMs = Math.max(ownHold,
        CALL_PREVIEW_MS + BOT_FIRE_MARGIN_MS -
            pauseMs - aimSweepElapsedMs(sweepMs));
    return { pauseMs, sweepMs, holdMs,
        totalMs: pauseMs + aimSweepElapsedMs(sweepMs) + holdMs };
}

/**
 * Step469 human-like cue movement, pro-tricks style, for
 * the adaptive models (disclosed computer): approach drift,
 * two-stage settle wobble and feathering practice strokes,
 * scaled by skill - warm-up loose and wobbly, Higher tight
 * and deliberate. Presentation only: final angle/power are
 * the planned shot's, untouched. Returns humanTiming shape
 * or null for plain levels.
 */
export function proCuePresentation(level, skill, shot, random = Math.random) {
    if (!isAdaptiveLevel(level)) return null;
    const sk = Number.isFinite(skill) ? skill : 0.68;
    const norm = Math.max(0, Math.min(1, (sk + 0.5) / 1.8));
    const power = Number.isFinite(shot?.power) ? shot.power : 0.5;
    const timing = humanTiming({
        difficulty: Math.max(0.15, Math.min(1,
            0.25 + 0.55 * norm + 0.2 * power)),
        kind: shot?.kind === "BREAK" ? "BREAK" : "POT",
        random
    });
    return {
        ...timing,
        // Warm-up settles wide; pro skill settles tight.
        wobbleDeg: sk < 0 ? 1.7
            : Math.max(0.35, 1.15 - 0.65 * norm),
        featherAmp: 0.10 + 0.24 * power,
        featherCycles: power > 0.75 ? 2 : 3
    };
}

function defaultSchedule(fn, ms) {
    return setTimeout(fn, ms);
}

function defaultCancel(handle) {
    clearTimeout(handle);
}

/**
 * A countdown with the same face as the online TurnClock (what the
 * scene and the HUD read), kept here so practice still reaches
 * nothing in the network code.
 */
export class PracticeClock {

    constructor({ now = () => Date.now() } = {}) {
        this.now = now;
        this.windowMs = null;
        this.startedAt = null;
        this.phase = null;
    }

    start(ms) {
        this.windowMs = ms;
        this.startedAt = this.now();
        this.phase = "NORMAL_TURN";
    }

    clear() {
        const was = this.windowMs !== null;
        this.windowMs = null;
        this.startedAt = null;
        this.phase = null;
        return was;
    }

    isRunning() {
        return this.windowMs !== null;
    }

    remainingMs() {
        if (this.windowMs === null) {
            return null;
        }
        const left = this.windowMs - (this.now() - this.startedAt);
        return left > 0 ? left : 0;
    }

    displayWindowMs() {
        return this.windowMs;
    }

    remainingSeconds() {
        const ms = this.remainingMs();
        return ms === null ? null : Math.ceil(ms / 1000);
    }

}

export default class PracticeMatch {

    /**
     * @param {object} options
     * @param {object} options.gameplay - the GameplayScene
     * @param {Function} [options.onLeave] - the player left; show the lobby
     * @param {Function} [options.schedule] - setTimeout
     * @param {Function} [options.cancel] - clearTimeout
     * @param {Function} [options.random] - Math.random
     */
    constructor({
        gameplay,
        onLeave = null,
        schedule = defaultSchedule,
        cancel = defaultCancel,
        random = Math.random,
        now = () => Date.now()
    } = {}) {

        this.gameplay = gameplay;
        this.onLeave = onLeave;
        this.schedule = schedule;
        this.cancel = cancel;
        this.random = random;

        this.active = false;
        this.level = null;
        this.adaptiveSkill = null;
        this._adaptiveRecorded = false;

        this._timers = new Set();
        this._turnToken = 0;
        this._busy = false;
        this._savedNames = null;

        /** The last plan, for tests and the console. */
        this.lastPlan = null;

        // Sentiment streak (2026-12-20, MODEL tiers): signed
        // consecutive pots (+) / misses (-) by the computer,
        // inferred from its balls-remaining between its turns.
        this._streak = 0;
        this._pendingOwnRemaining = null;

        /** The player's shot clock; the HUD reads it through the scene. */
        this.now = now;
        this.turnClock = new PracticeClock({ now });

    }

    // --------------------------------------------------------
    // Start and stop
    // --------------------------------------------------------

    /**
     * Starts a fresh practice game at `level`. Refused while a real
     * match is bound to the table.
     *
     * @param {string} level - EASY, MEDIUM or HARD
     * @param {object} [options]
     * @param {string} [options.playerName] - shown on seat 1
     * @returns {boolean}
     */
    start(level, { playerName = null } = {}) {

        const g = this.gameplay;

        if (!g || g.isNetworkMatch || !practiceLevel(level)) {
            return false;
        }

        if (this.active) {
            this.stop();
        }

        this.active = true;
        this.level = level;
        // Step468/469: adaptive skill for THIS match, from
        // the total-ratio state (One USDT opening warm-up
        // until first human win); re-evaluated after it.
        this.adaptiveSkill = isAdaptiveLevel(level)
            ? skillForNextMatch(adaptiveStore().load(level), level)
            : null;
        this._adaptiveRecorded = false;
        this._busy = false;
        this._streak = 0;
        this._pendingOwnRemaining = null;

        const [p1, p2] = g.rules.players;

        this._savedNames = [p1 ? p1.name : null, p2 ? p2.name : null];

        if (p1) {
            const name = typeof playerName === "string" ? playerName.trim() : "";
            p1.name = name ? name.slice(0, 30) : "YOU";
        }

        if (p2) {
            p2.name = computerName(level);
        }

        g.localSeat = PLAYER_SEAT;
        g.inputGate = () => this.humanMayAct();

        this.turnClock.clear();
        g.localTurnClock = this.turnClock;
        g.onExitRequested = () => this.leave();

        const hud = g.hud;

        if (hud) {
            if (typeof hud.setMatchInfo === "function") {
                hud.setMatchInfo({ tag: practiceTag(level),
                    prizeLabel: "PRACTICE", prizeText: "COMPUTER" });
            }
            if (typeof hud.setTournamentAvailable === "function") {
                hud.setTournamentAvailable(false);
            }
            if (typeof hud.setPracticeMode === "function") {
                // Step355C FinalFreeResult TRY THE NEXT
                // LEVEL: inside the Practice ladder (Step455G
                // Hard now leads to Human Model).
                const tierIndex = PRACTICE_LEVELS.findIndex(
                    (entry) => entry.id === level);
                const nextTier = tierIndex >= 0
                    ? PRACTICE_LEVELS[tierIndex + 1] || null
                    : null;
                hud.setPracticeMode({
                    computerSeat: COMPUTER_SEAT,
                    label: practiceTag(level),
                    onLeave: () => this.leave(),
                    nextLevelLabel: nextTier
                        ? nextTier.label.replace(/^MODEL /, "")
                        : null,
                    onTryNext: nextTier
                        ? () => this.start(nextTier.id,
                            { playerName })
                        : null
                });
            }
        }

        g.resetGame();

        this._loop();

        return true;

    }

    /**
     * Ends the practice game and hands the table back as an
     * ordinary one: names, seat, gate, exit and HUD as they were,
     * and a fresh rack unless a real match has already taken over.
     *
     * @returns {boolean} whether a game was running
     */
    stop() {

        if (!this.active) {
            return false;
        }

        this.active = false;
        this._turnToken += 1;
        this._busy = false;

        for (const handle of this._timers) {
            this.cancel(handle);
        }

        this._timers.clear();

        const g = this.gameplay;

        if (this._savedNames) {
            g.rules.players.forEach((player, index) => {
                player.name = this._savedNames[index] || `Player ${player.id}`;
            });
            this._savedNames = null;
        }

        if (g.inputGate) {
            g.inputGate = null;
        }

        this.turnClock.clear();

        if (g.localTurnClock === this.turnClock) {
            g.localTurnClock = null;
        }

        g.onExitRequested = null;

        if (!g.isNetworkMatch) {
            g.localSeat = null;
        }

        const hud = g.hud;

        if (hud) {
            if (typeof hud.setPracticeMode === "function") {
                hud.setPracticeMode(null);
            }
            if (typeof hud.closeExitSheet === "function") {
                hud.closeExitSheet();
            }
            if (!g.isNetworkMatch && typeof hud.setMatchInfo === "function") {
                hud.setMatchInfo(null);
            }
        }

        if (!g.isNetworkMatch) {
            g.resetGame();
        }

        // Leaving practice takes the shot controls with it
        // (2026-12-15): resetGame re-arms the table, and the
        // render loop is about to stop, so nothing else would
        // hide SHOOT/power/spin before the lobby paints.
        if (typeof g.hideShotControls === "function") {
            g.hideShotControls();
        }

        return true;

    }

    /**
     * Puts the player's own username on their seat (2026-12-07):
     * main3d reads it from their profile, which can answer a moment
     * after the game has started. Until then, and if it never does,
     * the seat says YOU. Display only, like every name on the table.
     *
     * @param {string} name
     * @returns {boolean} whether the seat was renamed
     */
    setPlayerName(name) {

        const trimmed = typeof name === "string" ? name.trim() : "";
        const seat = this.active ? this.gameplay.rules.players[PLAYER_SEAT - 1] : null;

        if (!seat || trimmed === "") {
            return false;
        }

        seat.name = trimmed.slice(0, 30);

        return true;

    }

    /** The player chose to leave: stop, then the lobby. */
    leave() {

        const was = this.stop();

        if (typeof this.onLeave === "function") {
            this.onLeave();
        }

        return was;

    }

    /**
     * May the person at the screen aim, charge, place or call now?
     * Only on their own turn, and never while the computer is part
     * way through its own.
     */
    humanMayAct() {

        if (!this.active) {
            return true;
        }

        return this.gameplay.rules.currentPlayerId === PLAYER_SEAT &&
            !this._busy;

    }

    // --------------------------------------------------------
    // The computer's turn
    // --------------------------------------------------------

    _after(ms, fn) {

        const handle = this.schedule(() => {
            this._timers.delete(handle);
            fn();
        }, ms);

        this._timers.add(handle);

        return handle;

    }

    _loop() {

        if (!this.active) {
            return;
        }

        this._after(TICK_MS, () => this._loop());
        this._check();
        this._tickClock();

    }

    /**
     * The player's shot clock. It runs only while the table is
     * waiting on the player (their turn, balls at rest), restarts
     * for every turn, and is cleared the moment they shoot. When it
     * reaches zero the scene passes the turn - the rule is
     * GameRules' passTurnOnTimeout(), the same one a server timeout
     * applies.
     */
    _tickClock() {

        const g = this.gameplay;
        const clock = this.turnClock;

        const state = typeof g.turn.getState === "function"
            ? g.turn.getState() : null;

        const waitingOnPlayer = !g.isNetworkMatch &&
            !g.rules.gameOver &&
            !this._busy &&
            g.rules.currentPlayerId === PLAYER_SEAT &&
            (state === "AIMING" || state === "POWERING");

        if (!waitingOnPlayer) {
            clock.clear();
            return;
        }

        if (!clock.isRunning()) {
            clock.start(PRACTICE_SHOT_MS);
            return;
        }

        if (clock.remainingMs() <= 0) {

            clock.clear();

            if (typeof g.passTurnOnLocalTimeout === "function") {
                g.passTurnOnLocalTimeout();
            }

        }

    }

    /** True while the computer may carry on with turn `token`. */
    _still(token) {

        const g = this.gameplay;

        return this.active &&
            token === this._turnToken &&
            !g.isNetworkMatch &&
            !g.rules.gameOver &&
            g.rules.currentPlayerId === COMPUTER_SEAT;

    }

    _check() {

        const g = this.gameplay;

        // Step468: finished adaptive match -> re-evaluate the
        // total You:Computer ratio once, adjust next match.
        if (g.rules.gameOver && isAdaptiveLevel(this.level) &&
            !this._adaptiveRecorded && !g.isNetworkMatch) {
            this._adaptiveRecorded = true;
            this.lastAdaptive = adaptiveStore().record(
                this.level, g.rules.winner === PLAYER_SEAT);
        }

        if (this._busy || g.isNetworkMatch || g.rules.gameOver) {
            return;
        }

        if (g.rules.currentPlayerId !== COMPUTER_SEAT) {
            return;
        }

        // Balls still running, or a stroke under way.
        if (typeof g.turn.getState !== "function" || g.turn.getState() !== "AIMING") {
            return;
        }

        this._busy = true;
        this._turnToken += 1;

        const token = this._turnToken;
        const [low, high] = tuningFor(this.level, this.adaptiveSkill).thinkMs;
        // Human Model (Step456A): a short first look here;
        // the difficulty-scaled think/approach runs in _aim
        // from plan.human, so routine balls are brisk and
        // hard ones visibly take longer - total turn time
        // stays in the same human band as before.
        const firstLook = this.level === "PRO"
            ? 300 + this.random() * 350
            : low + (high - low) * this.random();

        this._after(firstLook, () => this._place(token));

    }

    _release(token) {

        if (token === this._turnToken) {
            this._busy = false;
        }

    }

    _place(token) {

        if (!this._still(token)) {
            this._release(token);
            return;
        }

        const g = this.gameplay;

        if (g.ballInHand.active) {

            const table = describeTable(g);
            const zone = table.zone;
            const spot = planPlacement(table, {
                level: this.level,
                random: this.random,
                // Step455G: disclosed practice is the one
                // place the strongest search may run.
                strongest: this.level === "PRO",
                canPlace: (p) => g.ballInHand.canPlaceCueBall(p, zone).valid
            });

            const placed = spot ? g.placeCueBall(spot) : { placed: false };

            if (!placed.placed) {
                // Nowhere the game accepts: look again next tick.
                this._release(token);
                return;
            }

            this._after(PLACE_PAUSE_MS, () => this._aim(token));
            return;

        }

        this._aim(token);

    }

    _aim(token) {

        if (!this._still(token)) {
            this._release(token);
            return;
        }

        const g = this.gameplay;
        const table = describeTable(g);

        // Settle the previous computer shot into the streak:
        // its own balls went down = pot, otherwise a miss.
        // (A human foul potting a computer ball would read as
        // a pot here - rare, and it only nudges style odds.)
        if (this._pendingOwnRemaining !== null &&
            Number.isFinite(table.ballsRemaining)) {
            const potted = table.ballsRemaining < this._pendingOwnRemaining;
            this._streak = potted
                ? Math.max(1, this._streak + 1)
                : Math.min(-1, this._streak - 1);
        }
        this._pendingOwnRemaining = Number.isFinite(table.ballsRemaining)
            ? table.ballsRemaining : null;

        const plan = planShot(table, {
            level: this.level,
            random: this.random,
            strongest: this.level === "PRO",
            sentimentContext: { streak: this._streak },
            adaptiveSkill: this.adaptiveSkill
        });
        const shot = execute(plan, { level: this.level,
            random: this.random, adaptiveSkill: this.adaptiveSkill });

        this.lastPlan = { plan, shot };

        // Step427A: the 2200ms floor runs from here (preview /
        // aim start) for every shot type, timestamp-checked at
        // sweep end so timer jitter cannot fire early.
        const aimStartedAt = this.now();
        // Show the pocket the computer is calling while it aims.
        // (Only once groups are set: an open table has no calls.)
        let previewShown = false;
        if (typeof g.previewCalledPocket === "function" && !g.rules.openTable) {
            const seat = g.rules.players[COMPUTER_SEAT - 1];
            previewShown = g.previewCalledPocket(
                shot.calledPocket ?? null,
                seat && seat.name ? String(seat.name).toUpperCase() : null) === true;
        }

        // Swing the aim line from where it points to the shot, the
        // short way round, so the person sees the computer line up.
        const from = g.aim.getAngle();
        const to = Math.atan2(shot.direction.x, shot.direction.z);
        let turn = to - from;

        while (turn > Math.PI) turn -= 2 * Math.PI;
        while (turn < -Math.PI) turn += 2 * Math.PI;

        // Style timing (MODEL tiers): a FAST shot snaps the aim
        // round and holds briefly, a SLOW/SPIN shot lines up
        // deliberately. Non-MODEL plans carry no thinkMs and
        // keep the fixed sweep/hold.
        const thinkMs = Number.isFinite(shot.thinkMs) ? shot.thinkMs : null;
        // Step455G/456A human presentation (Human Model): variable
        // sweep/hold and a small aim wobble that settles to
        // exactly the planned angle. Timing/cue movement
        // only; _shoot still sets the exact final angle.
        const human = shot.human &&
            Number.isFinite(shot.human.sweepMs) ? shot.human
            : proCuePresentation(this.level, this.adaptiveSkill,
                shot, this.random);
        const humanPlan = human ? humanAimTiming(human) : null;
        const sweepMs = humanPlan ? humanPlan.sweepMs
            : thinkMs === null ? AIM_SWEEP_MS
            : Math.min(800, Math.max(220, thinkMs * 0.4));
        const holdMs = humanPlan ? humanPlan.holdMs
            : aimHoldMs(sweepMs,
                thinkMs === null ? AIM_HOLD_MS
                : Math.min(900, Math.max(120, thinkMs * 0.35)),
                previewShown);
        const wobble = human && Number.isFinite(human.wobbleDeg)
            ? human.wobbleDeg * Math.PI / 180 : 0;
        const pauseMs = humanPlan ? humanPlan.pauseMs : 0;

        const steps = Math.max(1, Math.round(sweepMs / AIM_STEP_MS));
        let step = 0;
        // Fraction of the turn already covered by the
        // thinking drift (0 when there is no pause).
        let covered = 0;

        const sweep = () => {

            if (!this._still(token)) {
                this._release(token);
                return;
            }

            step += 1;

            const k = step / steps;
            const eased = 1 - Math.pow(1 - k, 3);
            // Two-stage micro-correction (Step456A): a broad
            // settle plus a finer second correction, both
            // zero at k=1 so the cue ends exactly on the
            // planned line - presentation only.
            const settle = wobble *
                Math.sin(k * Math.PI * 2) * (1 - k) * (1 - k) +
                0.35 * wobble * Math.sin(k * Math.PI * 5) *
                Math.pow(1 - k, 3);

            g.aim.setAngle(from + turn *
                (covered + (1 - covered) * eased) + settle);

            if (step < steps) {
                this._after(AIM_STEP_MS, sweep);
            } else {
                const holdLeft = aimHoldRemainingMs(
                    aimStartedAt, this.now(), holdMs);
                // Feathering practice strokes during the
                // hold, like a pro settling (Step469).
                if (human && g.cue &&
                        typeof g.cue.setFeather === "function") {
                    g.cue.setFeather(holdLeft / 1000,
                        human.featherAmp ?? 0.18,
                        human.featherCycles ?? 3);
                }
                this._after(holdLeft,
                    () => this._shoot(token, shot));
            }

        };

        if (pauseMs > 0) {
            // Thinking/approach: the cue drifts the first
            // part of the way round slowly, like a person
            // walking into the shot, then the sweep proper.
            const approachSteps = Math.max(1,
                Math.round(pauseMs / AIM_STEP_MS));
            let approach = 0;
            const drift = () => {
                if (!this._still(token)) {
                    this._release(token);
                    return;
                }
                approach += 1;
                const k = approach / approachSteps;
                const eased = k * k * (3 - 2 * k);
                g.aim.setAngle(from + turn * 0.3 * eased);
                if (approach < approachSteps) {
                    this._after(AIM_STEP_MS, drift);
                } else {
                    // Sweep continues from the drifted angle,
                    // no jump: it covers only the rest.
                    covered = 0.3;
                    sweep();
                }
            };
            drift();
        } else {
            sweep();
        }

    }

    _shoot(token, shot) {

        if (!this._still(token)) {
            this._release(token);
            return;
        }

        const g = this.gameplay;

        g.aim.setAngle(Math.atan2(shot.direction.x, shot.direction.z));
        g.shot.setEnglish(shot.englishX || 0, shot.englishY || 0);
        g.shot.setCalledPocket(shot.calledPocket ?? null);

        g.turn.beginPowering();
        g.shot.setPower(shot.power);

        if (!g.takeShot()) {
            // Refused (ball creeping / stale hasFired): retry the
            // SAME shot promptly, bounded. Live 18 Dec: one refusal
            // stranded the model turn ~20s until watchdog passed it.
            g.turn.cancelPowering();
            this._refusals = (this._refusals || 0) + 1;
            if (this._refusals <= 5) {
                this._after(600, () => this._shoot(token, shot));
                return;
            }
            // Last resort: re-arm shot controller and fire once.
            if (typeof g.shot.reset === "function") g.shot.reset();
            g.turn.beginPowering();
            g.shot.setPower(shot.power);
            g.takeShot();
        }
        this._refusals = 0;
        this._release(token);

    }

}
