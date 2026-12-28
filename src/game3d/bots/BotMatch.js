// ============================================================
// A BOT MATCH (2026-12-13) — plan §6 / §7 / §8b
// ============================================================
//
// One free game against a server-matched bot, played LOCALLY on
// this device (the PracticeMatch pattern): the person is seat 1
// and breaks, the bot is seat 2. The table is the ordinary local
// game GameplayScene has always had offline — the same physics
// and the same GameRules — with the bot's turns driven through
// the existing adaptiveBot (which wraps PracticeAI; PracticeAI.js
// is untouched, nothing here re-implements a shot).
//
// Differences from a local PracticeMatch:
//   * the opponent is a NAMED bot from the server (username,
//     persona; the level enum rides along only so the client can
//     play the match) — the seat shows the bot's human name
//     masked like any opponent (decision 12) and the line above
//     the table shows only "Practice mode" (co-founder decision
//     9, 13 Dec 2026: AI totally hidden);
//   * the bot adapts mid-match (adaptiveBot observes the
//     player's shots) and thinks with human-like persona delays;
//   * when the rack ends, the result is REPORTED to the server
//     (onGameOver -> botMatch:result) so the server can close the
//     match row and the audit log. Reporting is fire-and-forget:
//     a failed report leaves the row PLAYING (residue, no money),
//     it never re-opens the table;
//   * the opponent says a pre-set line now and then (Step 182):
//     a greeting at the start, a word for a good pot or an
//     unlucky foul, and one at the end - picked by pickBotChat
//     from its fixed list, at most one per cooldown, and handed
//     to onBotChat for the table's existing speech bubble. The
//     lines are the whole vocabulary: nothing typed, nothing
//     sent anywhere, and no line says what the opponent is;
//   * while the game is live it HEARTBEATS once a minute
//     (onActivity -> botMatch:activity, Step 175) so the
//     server's stale PLAYING cleanup ages idleness, not match
//     age, and never cancels a game still being played. A
//     player who leaves stops heartbeating and the row ages
//     out money-free on the server's stale window.
//
// ---- WHAT IT NEVER TOUCHES ----
// The wallet, the escrow, the settlement. Nothing here moves
// money: the match is entry_fee 0 by construction (the server
// refuses any other fill), so the game over here is a record,
// not a payout. A forged report can only lie about a free
// practice game the reporter played.
//
// ---- HOW THE BOT TAKES ITS TURN ----
// Same as PracticeMatch: it waits until the balls have stopped
// and the turn is its own, "thinks" (the persona's delay, never
// instant), puts the cue ball down if it has ball in hand, swings
// the aim line round to its shot so the person can see it line
// up, and then strikes through the same calls a person's release
// makes: beginPowering, setPower, takeShot.

import { describeTable } from "../practice/PracticeAI.js";
import {
    PracticeClock,
    TICK_MS,
    PLACE_PAUSE_MS,
    AIM_SWEEP_MS,
    AIM_HOLD_MS,
    aimHoldMs,
    aimHoldRemainingMs,
    PRACTICE_SHOT_MS
} from "../practice/PracticeMatch.js";
import { createAdaptiveBot } from "./adaptiveBot.js";
import { pickBotChat } from "./botPersonas.js";
import { maskUsername } from "../../../shared/identity/maskUsername.js";
import { PRACTICE_LEVEL } from "../practice/practiceLevels.js";

export const PLAYER_SEAT = 1;
export const BOT_SEAT = 2;

/**
 * Activity heartbeat cadence while the game is live (Step 175,
 * 2026-12-18). Mirrors BOT_MATCH_ACTIVITY_INTERVAL_MS in
 * server/bots/botMatchmaking.js - restated rather than imported
 * because that module is server-side; a Wave 11 test pins the
 * two equal. One minute is far inside the server's 30-minute
 * stale window, so a live game's activity is never close to
 * ageing out, and the server throttles the write to the same
 * cadence.
 */
export const BOT_MATCH_ACTIVITY_INTERVAL_MS = 60_000;

const AIM_STEP_MS = 16;

function defaultSchedule(fn, ms) {
    return setTimeout(fn, ms);
}

function defaultCancel(handle) {
    clearTimeout(handle);
}

/**
 * The line above the table. Co-founder decision 9 (13 Dec 2026):
 * AI is totally hidden — only "Practice mode" may show on the
 * pot, never a level. The level argument is accepted for call
 * compatibility and deliberately not displayed.
 */
export function botMatchTag(_level) {
    return "Practice mode";
}

/**
 * Step459C: the Human Model level (internal PRO) plays
 * ONLY in disclosed Practice vs the computer - never
 * under a bot's human-style name, never paid. A bot fill
 * is free (entry_fee 0, server-enforced) but presents a
 * named opponent, so its level is capped at HARD here
 * whatever the server assigned (old registry rows and
 * reconnect replays included); the adaptive step-up is
 * capped the same way in start().
 */
export function botMatchLevel(level) {
    // Step460C: same canonicalisation as the server cap -
    // "pro" / " PRO " / "MODEL_PRO" must cap to HARD too,
    // and "MODEL_HARD" must play Hard, not fall through to
    // the adaptive bot's weakest rung. Unknown values pass
    // through (start() refuses a falsy level).
    if (typeof level !== "string") return level;
    const norm = level.trim().toUpperCase()
        .replace(/^MODEL_/, "");
    if (norm === PRACTICE_LEVEL.PRO) {
        return PRACTICE_LEVEL.HARD;
    }
    if (norm === PRACTICE_LEVEL.EASY ||
            norm === PRACTICE_LEVEL.MEDIUM ||
            norm === PRACTICE_LEVEL.HARD) {
        return norm;
    }
    return level;
}

export default class BotMatch {

    /**
     * @param {object} options
     * @param {object} options.gameplay - the GameplayScene
     * @param {string} options.matchId - the server match id
     * @param {object} options.bot - the server's public bot
     *   opponent: { username, aiLevel, persona, ... }
     * @param {string} options.humanUserId - seat 1's user id
     * @param {string} options.botUserId - seat 2's user id
     * @param {string} [options.playerName] - seat 1's display name
     * @param {Function} [options.onGameOver] - ({ matchId,
     *   winnerUserId, winnerSeat, won }) — report to the server
     * @param {Function} [options.onActivity] - ({ matchId }) —
     *   once-a-minute live heartbeat to the server (Step 175)
     * @param {Function} [options.onBotChat] - ({ event, text,
     *   name }) — a pre-set line for the speech bubble (Step 182)
     * @param {Function} [options.onLeave] - the player left; show the lobby
     * @param {Function} [options.schedule] - setTimeout
     * @param {Function} [options.cancel] - clearTimeout
     * @param {Function} [options.random] - Math.random
     */
    constructor({
        gameplay,
        matchId,
        bot,
        humanUserId,
        botUserId,
        playerName = null,
        onGameOver = null,
        onActivity = null,
        onBotChat = null,
        onLeave = null,
        schedule = defaultSchedule,
        cancel = defaultCancel,
        random = Math.random,
        now = () => Date.now()
    } = {}) {

        this.gameplay = gameplay;
        this.matchId = matchId || null;
        this.botInfo = bot || null;
        this.humanUserId = humanUserId || null;
        this.botUserId = botUserId || null;
        this.playerName = playerName;
        this.onGameOver = onGameOver;
        this.onActivity = onActivity;
        this.onBotChat = onBotChat;
        this.onLeave = onLeave;
        this.schedule = schedule;
        this.cancel = cancel;
        this.random = random;

        this.active = false;
        this.level = bot && bot.aiLevel ? bot.aiLevel : null;
        this.persona = bot && bot.persona ? bot.persona : null;

        this._timers = new Set();
        this._turnToken = 0;
        this._busy = false;
        this._savedNames = null;
        this._reported = false;
        this._lastActivityAt = null;
        this._lastChatAtMs = null;
        this._seenShotResult = null;

        /** The bot driving seat 2 (adaptiveBot wraps PracticeAI). */
        this.bot = null;

        /** The last plan, for tests and the console. */
        this.lastPlan = null;

        /** Player-shot observation: ball count at the last arm. */
        this._armedBalls = null;
        this._shotInFlight = false;

        this.now = now;
        this.turnClock = new PracticeClock({ now });

    }

    // --------------------------------------------------------
    // Start and stop
    // --------------------------------------------------------

    /**
     * Starts the bot match. Refused while a real match holds
     * the table, or without a bot assignment to play.
     *
     * @param {string} [level] - overrides the bot payload's level
     * @returns {boolean}
     */
    start(level = null) {

        const g = this.gameplay;

        if (!g || g.isNetworkMatch || !this.matchId || !this.botInfo) {
            return false;
        }

        const aiLevel = botMatchLevel(level || this.level);

        if (!aiLevel) {
            return false;
        }

        if (this.active) {
            this.stop();
        }

        this.active = true;
        this.level = aiLevel;
        this._busy = false;
        this._reported = false;
        // Null: the first loop tick heartbeats immediately (a
        // reconnect-replay start can be long after the fill set
        // the server's activity), then once per interval.
        this._lastActivityAt = null;
        this._lastChatAtMs = null;
        this._armedBalls = null;
        this._shotInFlight = false;

        this.bot = createAdaptiveBot({
            persona: this.persona,
            level: aiLevel,
            maxLevel: PRACTICE_LEVEL.HARD,
            playerId: this.humanUserId,
            random: this.random
        });

        const [p1, p2] = g.rules.players;

        this._savedNames = [p1 ? p1.name : null, p2 ? p2.name : null];

        if (p1) {
            const name = typeof this.playerName === "string"
                ? this.playerName.trim() : "";
            p1.name = name ? name.slice(0, 30) : "YOU";
        }

        if (p2) {
            // The bot's generated name — never "BOT", never
            // "COMPUTER" — masked exactly like a human opponent
            // (decision 12: first three characters plus "###"),
            // so the seat cannot tell a bot from a person. The
            // line above the table shows only "Practice mode"
            // (decision 9). Masked at assignment, so every
            // surface reading the seat (HUD, pocket-call
            // preview, winner banner) inherits the masked form.
            p2.name = maskUsername(this.botInfo.username) ||
                "OPPONENT";
        }

        g.localSeat = PLAYER_SEAT;
        g.inputGate = () => this.humanMayAct();

        this.turnClock.clear();
        g.localTurnClock = this.turnClock;
        g.onExitRequested = () => this.leave();

        const hud = g.hud;

        if (hud) {
            if (typeof hud.setMatchInfo === "function") {
                hud.setMatchInfo({ tag: botMatchTag(aiLevel) });
            }
            if (typeof hud.setTournamentAvailable === "function") {
                hud.setTournamentAvailable(false);
            }
            if (typeof hud.setPracticeMode === "function") {
                hud.setPracticeMode({
                    computerSeat: BOT_SEAT,
                    // Decision #9: AI totally hidden — HUD must
                    // never say COMPUTER in a bot match.
                    discloseComputer: false,
                    onLeave: () => this.leave()
                });
            }
        }

        g.resetGame();

        // Whatever verdict the table still holds belongs to an
        // earlier game: only shots from THIS rack may draw a
        // line. Then the greeting, once, as the rack opens.
        this._seenShotResult = g.rules.lastResult || null;
        this._say("GREETING");

        this._loop();

        return true;

    }

    /**
     * Ends the bot match and hands the table back as an ordinary
     * one: names, seat, gate, exit and HUD as they were, and a
     * fresh rack unless a real match has already taken over.
     * Reporting already happened at game over (or never, if the
     * player left mid-game — the server row stays PLAYING then,
     * residue with no money in it).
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

        this.bot = null;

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
     * Only on their own turn, and never while the bot is part way
     * through its own.
     */
    humanMayAct() {

        if (!this.active) {
            return true;
        }

        return this.gameplay.rules.currentPlayerId === PLAYER_SEAT &&
            !this._busy;

    }

    // --------------------------------------------------------
    // The bot's turn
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
        this._tickActivity();
        this._observePlayerShot();
        this._observeChat();
        this._checkGameOver();

    }

    /**
     * The live heartbeat (Step 175): once per interval while
     * the game is live, tell the server this match is still
     * being played so its stale cleanup ages idleness, not
     * match age. Stops at game over (the result report closes
     * the row) and when the driver stops (the player left -
     * the row then ages out on the server). Fire-and-forget:
     * a failed heartbeat costs nothing but a minute of
     * activity age, far inside the stale window.
     */
    _tickActivity() {

        if (!this.active || this._reported ||
            this.gameplay.rules.gameOver ||
            typeof this.onActivity !== "function") {
            return;
        }

        const now = this.now();

        if (this._lastActivityAt !== null &&
            now - this._lastActivityAt <
                BOT_MATCH_ACTIVITY_INTERVAL_MS) {
            return;
        }

        this._lastActivityAt = now;

        try {
            this.onActivity({ matchId: this.matchId });
        } catch {
            // Heartbeating must never break the table.
        }

    }

    /**
     * The player's shot clock. Same rule as a practice game: the
     * same 30 seconds as an online match; running out passes the
     * table to the bot with ball in hand. There is no "three in a
     * row loses" here — nobody forfeits a free game for stepping
     * away.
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

    /**
     * Watch the player's shots so the bot can adapt: arm on the
     * balls at rest before the player's stroke, and when the
     * balls settle again, a smaller rack means the player potted
     * — the one signal the adaptation window reads. A scratch
     * changes nothing (the cue ball is not in the count), and a
     * re-rack re-arms. Observed only; a miss here costs the bot
     * a step of adaptation, never the match.
     */
    _observePlayerShot() {

        const g = this.gameplay;

        if (!this.active || !this.bot || g.isNetworkMatch || g.rules.gameOver) {
            return;
        }

        let balls = null;
        try {
            const table = describeTable(g);
            balls = table && Array.isArray(table.balls) ? table.balls.length : null;
        } catch {
            balls = null;
        }
        if (balls === null) return;

        const state = typeof g.turn.getState === "function"
            ? g.turn.getState() : null;

        if (g.rules.currentPlayerId === PLAYER_SEAT && state === "AIMING" && !this._busy) {
            if (!this._shotInFlight) {
                // At rest on the player's turn: arm.
                this._armedBalls = balls;
            } else {
                // The player's stroke resolved and the balls are
                // at rest again, still their turn: read the result.
                this.bot.observePlayerShot({ potted: balls < this._armedBalls });
                this._shotInFlight = false;
                this._armedBalls = balls;
            }
            return;
        }

        if (g.rules.currentPlayerId === PLAYER_SEAT && state !== "AIMING") {
            // The player's stroke is under way (or the cue ball is
            // being placed): mark the flight, keep the armed count.
            if (this._armedBalls !== null) this._shotInFlight = true;
            return;
        }

        // Not the player's turn: if a player shot was in flight, it
        // resolved into the opponent's turn — read it NOW, before
        // the bot's own shots change the rack. Without this branch
        // the bot's pots would be misread as the player's.
        if (this._shotInFlight && this._armedBalls !== null) {
            this.bot.observePlayerShot({ potted: balls < this._armedBalls });
            this._shotInFlight = false;
            this._armedBalls = null;
        }

    }

    /**
     * Say one pre-set line, if the cooldown allows it. The words
     * come only from pickBotChat's fixed list; the name handed
     * over is the opponent's own, for the bubble to mask exactly
     * as it masks a networked opponent's. Display only: a line
     * that cannot be shown costs nothing.
     */
    _say(event) {

        if (!this.active || typeof this.onBotChat !== "function") {
            return false;
        }

        const nowMs = this.now();
        const text = pickBotChat({
            event,
            random: this.random,
            lastChatAtMs: this._lastChatAtMs,
            nowMs
        });

        if (!text) {
            return false;
        }

        this._lastChatAtMs = nowMs;

        try {
            this.onBotChat({
                event,
                text,
                name: this.botInfo ? this.botInfo.username : null
            });
        } catch {
            // A line that cannot be shown is a line not said.
        }

        return true;

    }

    /**
     * Watch the rules' verdict on the person's shots: a pot
     * earns a word, a scratch or any other foul earns sympathy.
     * The verdict object is watched by identity, so each shot is
     * read once, and only the person's - the opponent does not
     * applaud itself. The game-ending shot is left to the
     * game-over line below.
     */
    _observeChat() {

        const g = this.gameplay;

        if (!this.active || g.isNetworkMatch) {
            return;
        }

        const result = g.rules.lastResult || null;

        if (!result || result === this._seenShotResult) {
            return;
        }

        this._seenShotResult = result;

        if (result.player !== PLAYER_SEAT || result.gameOver) {
            return;
        }

        if (result.cueBallScratch || result.foul) {
            this._say("UNLUCKY");
        } else if (Array.isArray(result.pocketedBalls) &&
            result.pocketedBalls.length > 0) {
            this._say("NICE_SHOT");
        }

    }

    /** The rack ended: report the winner once, then leave the table alone. */
    _checkGameOver() {

        const g = this.gameplay;

        if (!this.active || !g.rules.gameOver || this._reported) {
            return;
        }

        this._reported = true;

        this._say("GOOD_GAME");

        // GameRules.winner is a player id, and local seats ARE the
        // ids (seat 1 = player 1, seat 2 = player 2): no separate
        // seat field exists on Player.
        const winnerId = g.rules.winner;
        const seat = winnerId === BOT_SEAT ? BOT_SEAT : PLAYER_SEAT;

        const winnerUserId = seat === BOT_SEAT ? this.botUserId : this.humanUserId;

        if (typeof this.onGameOver === "function") {
            try {
                this.onGameOver({
                    matchId: this.matchId,
                    winnerUserId,
                    winnerSeat: seat,
                    won: winnerUserId === this.humanUserId
                });
            } catch {
                // Reporting must never break the table: the result
                // is already on screen, the server row is residue.
            }
        }

    }

    /** True while the bot may carry on with turn `token`. */
    _still(token) {

        const g = this.gameplay;

        return this.active &&
            token === this._turnToken &&
            !g.isNetworkMatch &&
            !g.rules.gameOver &&
            g.rules.currentPlayerId === BOT_SEAT;

    }

    _check() {

        const g = this.gameplay;

        if (this._busy || g.isNetworkMatch || g.rules.gameOver) {
            return;
        }

        if (g.rules.currentPlayerId !== BOT_SEAT) {
            return;
        }

        // Balls still running, or a stroke under way.
        if (typeof g.turn.getState !== "function" || g.turn.getState() !== "AIMING") {
            return;
        }

        this._busy = true;
        this._turnToken += 1;

        const token = this._turnToken;

        // The persona's own delay — varied per shot, never
        // instant, occasional longer pause — not the level's
        // flat think range.
        this._after(this.bot.thinkDelayMs(), () => this._place(token));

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
            const spot = this.bot.planPlacement(table, {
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
        // One call: plan + persona shaping + human-like miss, at
        // the bot's current (possibly adapted) level.
        const shot = this.bot.plan(table);

        this.lastPlan = { shot };

        // Step427A: 2200ms floor from preview/aim start, all
        // shot types, timestamp-checked at sweep end.
        const aimStartedAt = this.now();
        // Show the pocket the bot is calling while it aims.
        // (Only once groups are set: an open table has no calls.)
        let previewShown = false;
        if (typeof g.previewCalledPocket === "function" && !g.rules.openTable) {
            const seat = g.rules.players[BOT_SEAT - 1];
            previewShown = g.previewCalledPocket(
                shot.calledPocket ?? null,
                seat && seat.name ? String(seat.name).toUpperCase() : null) === true;
        }

        // Swing the aim line from where it points to the shot, the
        // short way round, so the person sees the bot line up.
        const from = g.aim.getAngle();
        const to = Math.atan2(shot.direction.x, shot.direction.z);
        let turn = to - from;

        while (turn > Math.PI) turn -= 2 * Math.PI;
        while (turn < -Math.PI) turn += 2 * Math.PI;

        const steps = Math.max(1, Math.round(AIM_SWEEP_MS / AIM_STEP_MS));
        let step = 0;

        const sweep = () => {

            if (!this._still(token)) {
                this._release(token);
                return;
            }

            step += 1;

            const k = step / steps;
            const eased = 1 - Math.pow(1 - k, 3);

            g.aim.setAngle(from + turn * eased);

            if (step < steps) {
                this._after(AIM_STEP_MS, sweep);
            } else {
                this._after(
                    aimHoldRemainingMs(aimStartedAt, this.now(),
                        aimHoldMs(AIM_SWEEP_MS, AIM_HOLD_MS,
                            previewShown)),
                    () => this._shoot(token, shot));
            }

        };

        sweep();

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
            // Not taken (a ball still creeping): put the cue down
            // and look again on the next tick.
            g.turn.cancelPowering();
        }

        this._release(token);

    }

}

/**
 * The shape main3d asks for: the table first, then the options.
 * (Step 182: main3d has imported this name since the bot table
 * was wired, but the module never exported it, so a fill could
 * not start a game at all.)
 */
export function createBotMatch(gameplay, options = {}) {
    return new BotMatch({ gameplay, ...options });
}
