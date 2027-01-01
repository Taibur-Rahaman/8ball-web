import {
    GAME_STATE,
    GROUP,
    EIGHT_BALL,
    ballsInGroup
} from "../game/GameState.js";
import { maskUsername } from "../../../shared/identity/maskUsername.js";

// ============================================================
// HUD MODEL
// ============================================================
//
// Everything the HUD needs, derived from GameRules. Pure data:
// no DOM, no Three.js, no rules of its own.
//
// Split out from GameplayHUD deliberately. The rendering half
// cannot be tested without a browser, but the derivation half is
// where the mistakes actually live - a wrong ball count or a
// prematurely unlocked 8 ball is a logic bug, not a CSS one. This
// half runs in Node and is covered by tests.
//
// The HUD must never decide anything. If a value is not derivable
// from GameRules, it does not belong here.

/** Human labels, kept out of the rules layer. */
export const GROUP_LABEL = Object.freeze({
    [GROUP.NONE]: "OPEN TABLE",
    [GROUP.SOLIDS]: "SOLIDS",
    [GROUP.STRIPES]: "STRIPES"
});

export const FOUL_LABEL = Object.freeze({
    SCRATCH: "Scratch",
    NO_CONTACT: "No ball contact",
    WRONG_BALL: "Wrong ball contacted",
    EIGHT_BALL_EARLY: "8-ball hit too early",
    EIGHT_BALL_WRONG_POCKET: "8-ball in the wrong pocket",
    WRONG_POCKET: "Not the pocket you called",
    CUE_BALL_OFF_TABLE: "Cue ball off the table",
    OBJECT_BALL_OFF_TABLE: "Ball knocked off the table",
    OTHER: "No rail after contact"
});

/**
 * Seat labels that are not usernames at all: the offline
 * placeholders, the disclosed practice computer and the bot
 * match's no-name fallback. Masking one ("COM###") would hide
 * a label, not an identity, so they pass through whole.
 */
const GENERIC_SEAT_LABELS = new Set([
    "Player 1",
    "Player 2",
    "COMPUTER",
    "OPPONENT"
]);

/**
 * A seat's name as this browser may show it during play
 * (co-founder decision 12): the local player's own name whole,
 * the opponent's masked to first-three-plus-"###". With no
 * known local seat (offline hot-seat, a spectator watching a
 * friend) there is no "opponent" from this screen's point of
 * view, so names pass through - the same silence localSeat
 * already keeps for the turn label.
 *
 * @param {string|null|undefined} name - the seat's raw name
 * @param {number} seat - which seat it belongs to (1 or 2)
 * @param {number|null} localSeat - this browser's seat, if known
 * @returns {string|null}
 */
export function displaySeatName(name, seat, localSeat, houseBot = false) {

    if (typeof name !== "string" || name === "") {
        return name ?? null;
    }

    // A disclosed House Computer seat is shown under its one clear
    // label - never masked into something that looks like a human tag.
    if (houseBot === true) {
        return name;
    }

    if (!Number.isInteger(localSeat) || seat === localSeat ||
        GENERIC_SEAT_LABELS.has(name)) {
        return name;
    }

    return maskUsername(name) || name;

}

/**
 * Balls still on the table for a player's group.
 *
 * Returns null while the table is open - the player has no group,
 * so a number would be a fiction. The HUD shows OPEN TABLE.
 *
 * @param {GameRules} rules
 * @param {Player} player
 */
export function remainingBallNumbersFor(rules, player) {

    if (!player || player.group === GROUP.NONE) {
        return [];
    }

    return ballsInGroup(player.group).filter(
        (n) => !rules.pottedBalls.includes(n)
    );

}

export function remainingFor(rules, player) {

    if (!player || player.group === GROUP.NONE) {
        return null;
    }

    return remainingBallNumbersFor(rules, player).length;

}

/**
 * One player's own side of the table (Sir, 29 Dec 00:34:
 * pocketed balls on EACH player's own card, যার যার সাইডে,
 * never a centre-only tray; remaining clear per player too).
 *
 * Assigned group: pocketed = that group's balls already down,
 * in pot order; remaining = that group's balls still up, in
 * number order. A foul pot of the opponent's ball therefore
 * lands on the opponent's side, where it counts.
 *
 * Open table: nobody owns a group yet, so a pocketed ball is
 * shown on the side of the seat that pocketed it
 * (`shooterByBall`, noted by the HUD when the ball dropped).
 * A ball whose shooter was never seen (reconnect baseline)
 * is attributed to neither side rather than guessed; once
 * groups are assigned it moves to its group owner's side.
 *
 * Pure display derivation: decides no rules.
 *
 * @param {{seat: number, group: string,
 *   trayBalls?: number[],
 *   shooterByBall?: Map<number, number>|Object|null}} input
 * @returns {{assigned: boolean, pocketed: number[],
 *   remaining: number[], eightPocketed: boolean,
 *   totalPocketed: number}}
 */
export function sideBallsFor(input = {}) {

    const { seat, group, trayBalls = [], shooterByBall = null } =
        input || {};
    const tray = [];
    for (const n of Array.isArray(trayBalls) ? trayBalls : []) {
        if (Number.isInteger(n) && n >= 1 && n <= 15 &&
            !tray.includes(n)) {
            tray.push(n);
        }
    }
    const down = new Set(tray);
    const full = ballsInGroup(group);
    const assigned = full.length > 0;

    if (assigned) {
        return {
            assigned: true,
            pocketed: tray.filter((n) => full.includes(n)),
            remaining: full.filter((n) => !down.has(n)),
            eightPocketed: down.has(EIGHT_BALL),
            totalPocketed: tray.length
        };
    }

    const shooterOf = (n) => shooterByBall instanceof Map
        ? shooterByBall.get(n)
        : shooterByBall && typeof shooterByBall === "object"
            ? shooterByBall[n]
            : undefined;

    return {
        assigned: false,
        pocketed: tray.filter(
            (n) => n !== EIGHT_BALL && shooterOf(n) === seat),
        remaining: [],
        eightPocketed: down.has(EIGHT_BALL),
        totalPocketed: tray.length
    };

}

/**
 * Builds the complete HUD view model.
 *
 * @param {GameRules} rules
 * @param {object} [extra]
 * @param {boolean} [extra.placementValid]
 */
export function buildHudModel(rules, extra = {}) {

    const {
        placementValid = true,

        // ---- THE ONLY VALUES HERE NOT DERIVED FROM GameRules ----
        //
        // Everything else in this model is computed from the
        // authoritative rules object. These two cannot be: GameRules
        // has no clock and no knowledge that money is at stake. They
        // come from the server, through PoolNetworkAdapter's
        // TurnClock, and are passed in already resolved.
        //
        // Null is the honest default. An offline or friendly game
        // has no forfeit clock at all, and a HUD that invented one
        // would be threatening a player with a consequence that
        // does not exist.
        turnSecondsLeft = null,
        turnPhase = null,
        // How long this turn's window was, for the ring that runs
        // down around the seconds. Display only, like the two above.
        turnWindowSeconds = null,

        // ---- WHICH SEAT IS THIS BROWSER? (CP269) ----
        //
        // The third value that cannot come from GameRules. Rules
        // knows there are two seats and whose turn it is; it does
        // not know which of them is the person holding the phone.
        //
        // That fact is authoritative and already on the client:
        // PoolNetworkAdapter holds localPlayerId (the
        // authenticated user id) and the server's
        // paidGame:started payload maps every userId to a
        // seatNumber. GameplayScene resolves the two into a seat
        // and passes it in already resolved, exactly as the clock
        // is passed in.
        //
        // Null is the honest default and means "unknown", which
        // is the true state of an offline or hot-seat game where
        // both seats are the same human. It is NOT a third seat,
        // and nothing below invents one.
        localSeat = null,

        // ---- CP530E: THE NETWORK WAIT ----
        //
        // The fourth value GameRules cannot know, for the same
        // reason as the clock: rules has no concept of a round
        // trip. A shot has been sent and the authoritative answer
        // has not come back, and only the network layer knows
        // that.
        //
        // Already decided elsewhere. waitingFeedback.js owns the
        // question of WHETHER a wait is true - including the stale
        // -answer and match-end cases - and this is handed the
        // answer, exactly as the clock is handed resolved seconds
        // rather than a deadline to subtract. Null means no wait,
        // which is the truth offline, where there is no server to
        // wait for.
        waiting = null,

        // ---- SHOT CLOCK: THE LAST TIMEOUT ----
        //
        // Set by GameplayScene when the server announces that a
        // turn ran out of time, cleared by the next shot. Display
        // only - the board has already moved on; this is what the
        // banner says about why. Null offline and between shots.
        timeoutNotice = null,

        // ---- WHY THE SHOT DID NOT FIRE (2026-12-14) ----
        //
        // Set by GameplayScene when a shot attempt is refused
        // (opponent's turn, reconnecting, clock out, server
        // rejection). Display only; the scene owns expiry and
        // hands over null once it has passed. Null when the
        // last attempt was not refused.
        shotNotice = null,

        // Step458B tray: balls physically pocketed right now
        // (PocketController set, pot order). Rules pottedBalls
        // only lands at shot evaluation, so a tray fed from
        // rules alone sat empty while balls were already in.
        trayBalls = null,

        // The local player may pick the cue ball up for the break
        // (2026-12-08). Decided by the scene; only a hint is shown.
        breakPlacement = false,

        // A click holds the aim, so the cue no longer follows the
        // mouse (2027-01-01, ui/mouseAim.js). The strip says so.
        aimHeld = false,

        // ---- HOW THIS PLAYER POINTS (2026-12-07) ----
        //
        // True once the player has touched the table. Only the
        // ball-in-hand hint reads it, to say which gesture places
        // the cue ball: a finger lets go, a mouse clicks.
        touch = false
    } = extra;

    const p1 = rules.players[0];
    const p2 = rules.players[1] || null;

    const current = rules.getCurrentPlayer();

    const last = rules.lastResult;

    // A foul is only "current" until the next shot starts, so it
    // is read from the last completed shot.
    const foul = Boolean(last && last.foul);

    return {
        gameState: rules.state,

        currentPlayer: rules.currentPlayerId,
        // Names are display-masked here, at the model, so every
        // HUD surface (seat cards, mobile panel, winner banner)
        // inherits decision 12 from one place: own name whole,
        // opponent first-three-plus-"###". The raw names stay on
        // the rules seats, where nothing renders them directly.
        currentPlayerName: current
            ? displaySeatName(current.name, current.id, localSeat,
                current.houseBot === true)
            : null,
        currentPlayerHouseBot: Boolean(current && current.houseBot === true),

        isBreak: rules.state === GAME_STATE.BREAK,
        openTable: rules.openTable,

        player1Name: displaySeatName(p1.name, 1, localSeat,
            p1.houseBot === true),
        player2Name: p2
            ? displaySeatName(p2.name, 2, localSeat,
                p2.houseBot === true)
            : null,
        // Disclosed House Computer display flags: the HUD keeps the
        // label clear (no human-name masking) for these seats only.
        player1HouseBot: p1.houseBot === true,
        player2HouseBot: Boolean(p2 && p2.houseBot === true),

        player1Group: p1.group,
        player2Group: p2 ? p2.group : GROUP.NONE,

        player1GroupLabel: GROUP_LABEL[p1.group],
        player2GroupLabel: p2
            ? GROUP_LABEL[p2.group]
            : GROUP_LABEL[GROUP.NONE],

        player1Remaining: remainingFor(rules, p1),
        player2Remaining: p2 ? remainingFor(rules, p2) : null,

        // Full group state for the compact mobile side panel.
        // The HUD still derives this entirely from authoritative
        // GameRules state; it never decides which balls belong to
        // a player.
        player1BallNumbers: p1 ? ballsInGroup(p1.group) : [],
        player2BallNumbers: p2 ? ballsInGroup(p2.group) : [],
        pottedBalls: [...rules.pottedBalls],
        trayBalls: Array.isArray(trayBalls)
            ? trayBalls.filter((n) =>
                Number.isInteger(n) && n >= 1 && n <= 15)
            : [...rules.pottedBalls],
        // Step460A per-side trays (Sir 29 Dec): each seat's
        // pocketed balls (pot order) and remaining numbers,
        // group-based. Open-table shooter attribution is the
        // HUD's note (sideBallsFor), never invented here.
        ...(() => {
            const tray = Array.isArray(trayBalls)
                ? trayBalls : [...rules.pottedBalls];
            const s1 = sideBallsFor(
                { seat: 1, group: p1.group, trayBalls: tray });
            const s2 = sideBallsFor({
                seat: 2,
                group: p2 ? p2.group : GROUP.NONE,
                trayBalls: tray
            });
            return {
                player1Pocketed: s1.pocketed,
                player2Pocketed: s2.pocketed,
                player1RemainingNumbers: s1.remaining,
                player2RemainingNumbers: s2.remaining
            };
        })(),

        // Per player, so the HUD can never imply the 8 is
        // playable for the wrong side.
        player1EightAvailable: rules.isEightBallAvailable(p1),
        player2EightAvailable: p2
            ? rules.isEightBallAvailable(p2)
            : false,

        eightBallAvailable: current
            ? rules.isEightBallAvailable(current)
            : false,

        ballInHand: rules.ballInHand,
        // Step488: whose placement is it, from this seat? The
        // hint must not tell the opponent to drag a ball that
        // is not theirs to place. Unknown seat (hot-seat /
        // spectator) keeps the instruction, as localSeat
        // already does for the turn label.
        placementMine: Boolean(rules.ballInHand) &&
            (!Number.isInteger(localSeat) ||
                rules.currentPlayerId === localSeat),
        breakPlacement: breakPlacement === true && !rules.ballInHand,
        placementValid,
        aimHeld: aimHeld === true && !rules.ballInHand,
        touch: Boolean(touch),

        // Passed straight through, deliberately unmodified. The
        // HUD must not round, clamp or reinterpret a deadline the
        // server owns - TurnClock has already done all of that.
        turnSecondsLeft,
        turnPhase,
        turnWindowSeconds,

        // Passed through unchanged, and one derived convenience.
        // localIsCurrent is deliberately FALSE when the seat is
        // unknown rather than falling back to "probably me": a
        // HUD that guesses tells one of the two players the wrong
        // thing, and being silent is the honest alternative.
        localSeat,
        localIsCurrent:
            Number.isInteger(localSeat) &&
            rules.currentPlayerId === localSeat,

        // ---- CP530E ----
        //
        // Flattened to the two values the strip actually draws, so
        // the HUD never reaches into a nested object that might be
        // null. The catalogue entry arrives whole from
        // waitingFeedback.js and is not reshaped here: the text is
        // FEEDBACK.WAITING_RESULT.text verbatim, so the one place
        // that wording can be changed is still the catalogue.
        //
        // gameOver is checked for the same reason _turnClockModel()
        // checks it: the rules object is the thing the HUD is
        // drawing, and if IT says the game is over then no wait can
        // be correct, whatever the network last said. The reducer
        // already clears on match end; this is the cheap local
        // guard behind it.
        waitingText: waiting && !rules.gameOver ? waiting.text : null,
        waitingTone: waiting && !rules.gameOver ? waiting.tone : null,
        // Turn-transition progress (2026-12-15): a 0..1 share
        // when one is honestly known, null for an indeterminate
        // wait (balls rolling, opponent thinking) - the HUD
        // animates a bar either way, so a long transition never
        // looks frozen. Undefined when there is no wait at all.
        waitingProgress: waiting && !rules.gameOver
            ? (Number.isFinite(waiting.progress)
                ? Math.max(0, Math.min(1, waiting.progress))
                : null)
            : undefined,

        foul,
        foulReason: foul ? last.foulReason : null,
        // Own properties only. Object.freeze does not detach
        // Object.prototype, so FOUL_LABEL.toString is truthy and
        // the "Foul" fallback could not fire for it - a foul
        // reason of "constructor" put a native function on the
        // banner instead of a label.
        foulLabel: foul
            ? (Object.prototype.hasOwnProperty.call(
                FOUL_LABEL, last.foulReason)
                ? FOUL_LABEL[last.foulReason]
                : "Foul")
            : null,

        lastShotPotted: last ? [...last.pocketedBalls] : [],
        lastShotLegal: last ? last.legal : null,
        lastShotContinues: last ? last.continuesTurn : null,

        // The 8 went down on the break, so the rack was played
        // again. Derived like every other value here - straight
        // from the authoritative shot record, decided nowhere near
        // the HUD.
        rerack: Boolean(last && last.rerack),

        gameOver: rules.gameOver,
        winner: rules.winner,
        winnerName: rules.winner
            ? displaySeatName(
                (rules.players.find(
                    (p) => p.id === rules.winner
                ) || {}).name,
                rules.winner,
                localSeat,
                (rules.players.find(
                    (p) => p.id === rules.winner
                ) || {}).houseBot === true)
            : null,

        eightBallPotted:
            rules.pottedBalls.includes(EIGHT_BALL),

        shotCount: rules.shotCount,
        timeoutNotice: timeoutNotice && !rules.gameOver
            ? timeoutNotice
            : null,
        shotNotice: shotNotice && !rules.gameOver
            ? shotNotice
            : null
    };

}

/**
 * The banner for a shot-clock timeout.
 *
 * Says what happened and what happens next, and nothing the
 * server has not decided: a third timeout in a row is announced
 * as exactly that, not as a result - the result card follows
 * once the server has settled the match.
 *
 * @param {{seq: number, mine: boolean, name: string|null,
 *          streak: number, limit: number|null,
 *          breakPassed: boolean, forfeit: boolean}} notice
 * @returns {{title: string, detail: string, tone: string,
 *            key: string}}
 */
export function timeoutMessage(notice) {

    // Decision 12 in the banner too: the opponent who timed out
    // is named masked, exactly as on their seat card. (When the
    // timeout is mine, the sentences below never use the name.)
    const who = notice.name && !notice.mine &&
        !GENERIC_SEAT_LABELS.has(notice.name)
        ? (maskUsername(notice.name) || "Your opponent")
        : (notice.name || "Your opponent");
    const limit = Number.isInteger(notice.limit) ? notice.limit : null;

    let detail;

    if (notice.forfeit) {
        detail = notice.mine
            ? `${limit || "Too many"} timeouts in a row`
            : `${who} timed out ${limit || "too many"} times in a row`;
    } else if (notice.breakPassed) {
        detail = notice.mine
            ? "Your opponent breaks instead"
            : `${who} ran out of time · your break`;
    } else {
        detail = notice.mine
            ? "Your opponent gets ball in hand"
            : `${who} ran out of time · ball in hand`;
    }

    if (
        !notice.forfeit && notice.mine && limit !== null &&
        notice.streak === limit - 1
    ) {
        detail += " · one more timeout loses the match";
    }

    return {
        title: "TIME'S UP",
        detail,
        tone: notice.mine ? "bad" : "neutral",
        key: `timeout:${notice.seq}`,
        // Longer than a shot's banner: the player who timed out
        // was, by definition, not watching.
        ms: 4000
    };

}

/**
 * Short banner for the message strip, or null when there is
 * nothing worth saying.
 */
export function buildShotMessage(model) {

    if (model.gameOver) {
        return null;
    }

    // The newest thing that happened at the table is the
    // player's own refused attempt (2026-12-14): say why the
    // shot did not fire instead of leaving a silent control.
    // Keyed on its sequence so a repeat refusal re-shows.
    if (model.shotNotice) {

        return {
            title: model.shotNotice.title,
            detail: model.shotNotice.detail || null,
            tone: "bad",
            key: `notice:${model.shotNotice.seq}`,
            ms: 2500
        };

    }

    // Nobody shot, the clock ran out. It stays until the next
    // shot clears it.
    if (model.timeoutNotice) {
        return timeoutMessage(model.timeoutNotice);
    }

    if (model.foul) {

        return {
            title: "FOUL",
            detail: model.foulLabel,
            tone: "bad"
        };

    }

    // ---- BEFORE THE POTTED BRANCH, NOT AFTER ----
    //
    // The 8 IS in lastShotPotted on a re-rack - it really was
    // potted - so the branch below would otherwise announce
    // "BALL POCKETED: 8" on the one shot where that reads as a
    // win. Neither a foul nor a pot is the story here.
    //
    // Tone is neutral on purpose: nobody gained and nobody lost.
    if (model.rerack) {

        return {
            title: "RE-RACK",
            detail: "8-ball on the break",
            tone: "neutral"
        };

    }

    if (model.lastShotPotted.length > 0) {

        // FeedbackSpec graded levels, from what the shot
        // record actually says: 1 any pot, 2 a multi-pot,
        // 3 bank/kick/combo/double and 4 break-and-run
        // only when the record names them (it does not yet,
        // so those levels wait for that data - never
        // guessed from the pot alone).
        const kind = typeof model.lastShotKind === "string"
            ? model.lastShotKind.toLowerCase() : "";
        const level = model.breakAndRun === true ? 4
            : ["bank", "kick", "combo", "double"]
                .includes(kind) ? 3
            : model.lastShotPotted.length > 1 ? 2 : 1;
        // Step420C (Sir issue 6): an ordinary pot (level 1) gets
        // NO centre banner - the small burst at the pocket itself
        // (PocketFlash) is the feedback. The callout is kept for
        // big moments only: multi-pot, bank/kick/combo/double,
        // break-and-run.
        if (level === 1) {
            return null;
        }
        const title = level === 4 ? "BREAK AND RUN"
            : kind === "bank" ? "BANK SHOT"
            : kind === "kick" ? "KICK SHOT"
            : kind === "combo" ? "COMBO"
            : kind === "double" ? "DOUBLE"
            : model.lastShotPotted.length > 1
                ? "BALLS POCKETED" : "BALL POCKETED";
        return {
            title,
            detail: model.lastShotContinues
                ? "YOUR TURN CONTINUES"
                : model.lastShotPotted.join(", "),
            tone: "good",
            level,
            ms: level >= 4 ? 1600 : level >= 2 ? 900 : 700
        };

    }

    if (model.lastShotLegal === true) {

        return {
            title: "SHOT MISSED",
            detail: null,
            tone: "neutral",
            level: 0
        };

    }

    return null;

}

/**
 * Which seat, if any, belongs to this browser.
 *
 * ---- WHY THIS IS A FUNCTION AND NOT A LOOKUP ----
 *
 * The server's paidGame:started payload carries
 * `players: [{userId, seatNumber, socketId}]`, and the
 * authenticated user id arrives separately. Turning the pair into
 * a seat is three chances to be subtly wrong, so it is done once,
 * here, where it can be tested without a socket:
 *
 *   1. a non-array payload must not throw - a reconnecting client
 *      can reach the HUD before the seat map does;
 *   2. ids are compared as EXACT strings. No trimming, no
 *      case-folding, no loose equality: two different users whose
 *      ids differ only in case are two different users, and
 *      guessing which one is holding the phone is worse than not
 *      knowing;
 *   3. the seat must be an integer. A string "1" from a future
 *      payload change would otherwise compare false against the
 *      rules' numeric seat and silently disable the label.
 *
 * Returns null - never a default seat - when the answer is not
 * certain.
 *
 * @param {Array|null|undefined} matchPlayers
 * @param {string|null|undefined} localPlayerId
 * @returns {number|null}
 */
export function resolveLocalSeat(matchPlayers, localPlayerId) {

    if (!Array.isArray(matchPlayers)) {
        return null;
    }

    if (typeof localPlayerId !== "string" || localPlayerId === "") {
        return null;
    }

    for (const entry of matchPlayers) {

        if (!entry || typeof entry !== "object") {
            continue;
        }

        if (entry.userId !== localPlayerId) {
            continue;
        }

        return Number.isInteger(entry.seatNumber)
            ? entry.seatNumber
            : null;

    }

    return null;

}


/**
 * Names each seat after its player, from the same paidGame:started
 * roster resolveLocalSeat reads, so the cards say who is playing
 * instead of "Player 1" and "Player 2".
 *
 * Display only. Turns, seats and money never read a name.
 *
 * An entry without a real seat or a non-empty username is skipped,
 * so that seat keeps its "Player N" label rather than going blank.
 * Names are written with textContent by the HUD, never as markup.
 *
 * @param {object|null|undefined} rules - GameRules (players[0] is seat 1)
 * @param {Array|null|undefined} matchPlayers
 * @returns {number} how many seats were named
 */
export function applySeatNames(rules, matchPlayers) {

    if (!rules || !Array.isArray(rules.players) ||
        !Array.isArray(matchPlayers)) {
        return 0;
    }

    let named = 0;

    for (const entry of matchPlayers) {

        if (!entry || typeof entry !== "object") {
            continue;
        }

        const seat = entry.seatNumber;
        const name = typeof entry.username === "string"
            ? entry.username.trim()
            : "";

        if (!Number.isInteger(seat) || seat < 1 || name === "") {
            continue;
        }

        const player = rules.players[seat - 1];

        if (!player) {
            continue;
        }

        // The server allows 30 characters; never trust more.
        player.name = name.slice(0, 30);
        // Disclosure flag carried from the server seat list so the
        // HUD keeps a House Computer seat's label unmasked.
        player.houseBot = entry.houseBot === true;
        named += 1;

    }

    return named;

}

export { GAME_STATE, GROUP };
