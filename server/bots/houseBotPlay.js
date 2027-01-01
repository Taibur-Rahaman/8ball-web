// ============================================================
// HOUSE COMPUTER PLAY - server-authoritative turn runner
// ============================================================
//
// Drives the disclosed "House Computer" seats in paid 1v1 and
// knockout matches. It is the ONLY place the paid bot plays, and it
// plays through the same authority a human does:
//
//   * the table is read from the server's own simulation;
//   * a plan comes from the practice planner (MODEL_MEDIUM only,
//     see HOUSE_BOT_AI_LEVEL in houseBots.js - never PRO);
//   * the shot is admitted by PoolMatchState.validateShot and
//     resolved by PoolMatchState.resolveShot (its own Rapier
//     simulation), exactly like the socket pool:shot handler;
//   * ball in hand is placed through validatePlacement /
//     applyPlacement, never by moving bodies directly;
//   * every emit, clock arm, board snapshot, shot-recorder entry
//     and settlement below mirrors the pool:shot / pool:cueBallPlaced
//     handlers, so clients and watchers see the same protocol.
//
// It never touches money directly. A finished game calls
// settlePaidMatch(ctx), the same authoritative settlement every
// human game reaches, and RankingService excludes house bots from
// rating/XP/stats.

import {
    describeTable,
    planShot,
    execute,
    planPlacement
} from "../../src/game3d/practice/PracticeAI.js";
import { SHOT_REJECT } from "../game/PoolMatchState.js";
import {
    HOUSE_BOT_ADAPTIVE_LEVEL,
    HOUSE_BOT_THINK_MIN_MS,
    HOUSE_BOT_THINK_MAX_MS,
    HOUSE_BOT_PLACE_MIN_MS,
    HOUSE_BOT_PLACE_MAX_MS,
    houseBotStrengthToSkill
} from "./houseBots.js";

/**
 * @param {object} ctx - wired by server.js
 * @returns {{tick: Function, stop: Function, pendingCount: Function}}
 */
export function createHouseBotPlay(ctx) {

    const random = ctx.random || Math.random;
    const now = ctx.now || (() => Date.now());
    const thinkMin = Number.isFinite(ctx.thinkMinMs)
        ? ctx.thinkMinMs : HOUSE_BOT_THINK_MIN_MS;
    const thinkMax = Number.isFinite(ctx.thinkMaxMs)
        ? ctx.thinkMaxMs : HOUSE_BOT_THINK_MAX_MS;
    const placeMin = Number.isFinite(ctx.placeMinMs)
        ? ctx.placeMinMs : HOUSE_BOT_PLACE_MIN_MS;
    const placeMax = Number.isFinite(ctx.placeMaxMs)
        ? ctx.placeMaxMs : HOUSE_BOT_PLACE_MAX_MS;

    // matchId -> { key, kind, dueAt, botId } - one scheduled action
    // per match. Rebuilt whenever the turn/ball-in-hand state moves.
    const pending = new Map();
    let ticking = false;

    function delayFor(kind) {
        const min = kind === "place" ? placeMin : thinkMin;
        const max = kind === "place" ? placeMax : thinkMax;
        const span = Math.max(0, max - min);
        return Math.round(min + random() * span);
    }

    // Shared, disclosed adaptive strength: a percentage target learned
    // from every completed house-bot vs human match (see houseBots.js).
    // It only selects the AI skill for the NEXT match; no shot is rigged.
    function skillForPlay() {
        const strength = typeof ctx.getHouseBotStrength === "function"
            ? ctx.getHouseBotStrength()
            : null;
        return houseBotStrengthToSkill(strength);
    }

    function gameplayOf(game) {
        return game && game.simulation ? game.simulation.gameplay : null;
    }

    function safeDescribe(gameplay) {
        try {
            return describeTable(gameplay);
        } catch (error) {
            console.error(
                "[house-bot] table describe failed: " +
                (error && error.message));
            return null;
        }
    }

    function fallbackPlacement(game, botId) {
        // Coarse grid across the table; validatePlacement applies
        // the real zone, bounds, pockets and ball-overlap checks.
        for (let z = -2.2; z <= 2.2; z += 0.2) {
            for (let x = -1.1; x <= 1.1; x += 0.2) {
                const check = game.validatePlacement(botId, { x, z });
                if (check && check.valid) {
                    return { x, z };
                }
            }
        }
        return null;
    }

    function placeCueBall(matchId, game, botId) {
        const gameplay = gameplayOf(game);
        if (!gameplay) return;

        const table = safeDescribe(gameplay);
        if (!table) return;

        let spot = null;
        try {
            spot = planPlacement(table, {
                level: HOUSE_BOT_ADAPTIVE_LEVEL,
                adaptiveSkill: skillForPlay(),
                random,
                canPlace: (p) => {
                    try {
                        // The game's own authority decides legality,
                        // zone included - never a second guess at it.
                        const verdict = game.validatePlacement(botId, {
                            x: p.x, z: p.z
                        });
                        return Boolean(verdict && verdict.valid === true);
                    } catch {
                        return false;
                    }
                }
            });
        } catch (error) {
            console.error(
                `[house-bot] placement plan failed match=${matchId}: ` +
                (error && error.message));
        }

        if (!spot) {
            spot = fallbackPlacement(game, botId);
        }
        if (!spot) {
            console.warn(
                `[house-bot] no legal placement match=${matchId} ` +
                `bot=${botId}`);
            return;
        }

        const check = game.validatePlacement(botId, {
            x: spot.x, z: spot.z
        });
        if (!check || !check.valid) {
            console.warn(
                `[house-bot] placement refused match=${matchId} ` +
                `bot=${botId} reason=${check && check.reason}`);
            return;
        }

        const placed = game.applyPlacement({ x: spot.x, z: spot.z });

        try {
            void ctx.boardSnapshots.save(game, "cue-ball-placed");
        } catch { /* best-effort */ }

        ctx.emitToMatch(matchId, "pool:cueBallPlaced", {
            matchId,
            ...placed
        });
    }

    function playShot(matchId, game, botId) {
        const gameplay = gameplayOf(game);
        if (!gameplay) return;

        const table = safeDescribe(gameplay);
        if (!table) return;

        let shaped = null;
        try {
            const skill = skillForPlay();
            const plan = planShot(table, {
                level: HOUSE_BOT_ADAPTIVE_LEVEL,
                adaptiveSkill: skill,
                random
            });
            shaped = execute(plan, {
                level: HOUSE_BOT_ADAPTIVE_LEVEL,
                adaptiveSkill: skill,
                random
            });
        } catch (error) {
            console.error(
                `[house-bot] shot plan failed match=${matchId}: ` +
                (error && error.message));
            return;
        }

        const rawDir = shaped && shaped.direction;
        if (!rawDir ||
            !Number.isFinite(rawDir.x) || !Number.isFinite(rawDir.z)) {
            return;
        }

        const length = Math.hypot(rawDir.x, rawDir.z);
        if (!(length > 1e-6)) return;

        const direction = {
            x: rawDir.x / length,
            z: rawDir.z / length
        };

        let power = Number(shaped.power);
        if (!Number.isFinite(power)) power = 0.5;
        power = Math.min(1, Math.max(0.02, power));

        let englishX = Number.isFinite(shaped.englishX)
            ? shaped.englishX : 0;
        let englishY = Number.isFinite(shaped.englishY)
            ? shaped.englishY : 0;
        const englishLen = Math.hypot(englishX, englishY);
        if (englishLen > 0.999) {
            englishX = (englishX / englishLen) * 0.999;
            englishY = (englishY / englishLen) * 0.999;
        }

        const calledPocket = Number.isInteger(shaped.calledPocket)
            ? shaped.calledPocket
            : null;

        const clientShotId =
            `housebot-${matchId}-${game.shotSequence || 0}-` +
            `${Math.floor(random() * 1e9)}`;

        const check = game.validateShot(botId, {
            direction,
            power,
            englishX,
            englishY,
            calledPocket,
            clientShotId
        });

        if (!check || !check.accepted) {
            console.warn(
                `[house-bot] shot refused match=${matchId} ` +
                `bot=${botId} reason=${check && check.reason}`);
            return;
        }

        const { english, calledPocket: canonicalCall } = check;

        let accepted;
        try {
            accepted = game.beginShot({
                direction,
                power,
                englishX: english.x,
                englishY: english.y,
                calledPocket: canonicalCall,
                clientShotId
            });
        } catch (error) {
            console.error(
                `[house-bot] beginShot threw match=${matchId}: ` +
                (error && error.message));
            return;
        }

        ctx.emitToMatch(matchId, "pool:shotAccepted", {
            matchId,
            ...accepted
        });

        // Same containment boundary as the socket handler: the
        // simulation runs after yielding, and a fault must never
        // escape the event loop.
        setImmediate(() => {
            try {
                resolveBotShot({
                    matchId,
                    game,
                    botId,
                    direction,
                    power,
                    english,
                    calledPocket: canonicalCall,
                    clientShotId
                });
            } catch (error) {
                console.error(
                    `[house-bot] resolve crashed match=${matchId}:`,
                    error);
            }
        });
    }

    function resolveBotShot({
        matchId, game, botId, direction, power,
        english, calledPocket, clientShotId
    }) {
        const authoritativeState = () => {
            try {
                return game.toSyncState();
            } catch (error) {
                console.error(
                    `[house-bot] snapshot failed match=${matchId}: ` +
                    (error && error.message));
                return undefined;
            }
        };

        let preShotTable = null;
        try {
            preShotTable = ctx.tableSnapshotForGame(game);
        } catch {
            preShotTable = null;
        }

        let result;
        try {
            result = game.resolveShot(
                direction, power,
                english.x, english.y,
                calledPocket
            );
        } catch (error) {
            console.error(
                `[house-bot] simulation threw match=${matchId} ` +
                `bot=${botId} shot=${clientShotId}:`,
                error);
            ctx.armNextTurn(matchId, 0);
            void ctx.boardSnapshots.save(game, "shot-failed");
            ctx.emitToMatch(matchId, "pool:shotRejected", {
                clientShotId,
                reason: SHOT_REJECT.SIMULATION_FAILED,
                state: authoritativeState(),
                ...ctx.turnDeadlinePayload(matchId)
            });
            return;
        }

        if (result.error) {
            console.error(
                `[house-bot] simulation failed match=${matchId}:`,
                result.error);
            ctx.armNextTurn(matchId, 0);
            void ctx.boardSnapshots.save(game, "shot-failed");
            ctx.emitToMatch(matchId, "pool:shotRejected", {
                clientShotId,
                reason: result.error,
                state: authoritativeState(),
                ...ctx.turnDeadlinePayload(matchId)
            });
            return;
        }

        console.log(
            `[house-bot] shot resolved match=${matchId} ` +
            `bot=${botId} first=${result.firstContactBall} ` +
            `potted=[${result.pocketedBalls}] foul=${result.foul} ` +
            `(${result.simulationSteps} steps, ` +
            `${result.simulationMs}ms)`);

        ctx.recordMatchActivity(matchId);
        void ctx.boardSnapshots.save(game, "shot-resolved");

        try {
            ctx.shotRecorder.add(matchId, {
                userId: botId,
                direction,
                power,
                english,
                calledPocket,
                result,
                table: preShotTable
            });
        } catch (error) {
            console.error(
                `[house-bot] shot recorder skipped match=${matchId}: ` +
                (error && error.message));
        }

        ctx.emitToMatch(matchId, "pool:shotResult", {
            matchId,
            ...result
        });

        const armed = ctx.armNextTurn(
            matchId,
            ctx.replayAllowanceMs(result.simulationSteps)
        );

        ctx.emitToMatch(matchId, "pool:turnChanged", {
            matchId,
            currentPlayerId: result.nextPlayerId,
            currentPlayerSeat: result.nextPlayerSeat,
            ...ctx.turnDeadlinePayload(matchId)
        });

        // The bot has no inbox: the next human gets the YOUR_TURN
        // notification; a bot next turn is scheduled by this runner.
        if (!result.gameOver && armed &&
            !ctx.isHouseBot(result.nextPlayerId)) {
            ctx.notifyTurnChange(
                matchId, result.nextPlayerId, armed.turnNo);
        }

        if (result.ballInHand) {
            ctx.emitToMatch(matchId, "pool:ballInHand", {
                matchId,
                playerId: result.nextPlayerId,
                ballInHandZone: result.ballInHandZone
            });
        }

        if (result.gameOver) {
            ctx.emitToMatch(matchId, "pool:gameOver", {
                matchId,
                winnerId: result.winnerId
            });
            // Adaptive house strength is updated in the settlement
            // funnel (server.js settlePaidMatch), so every terminal
            // path counts once and only after the result commits.
            ctx.settlePaidMatch(matchId, result.winnerId);
        }
    }

    function stepMatch(matchId, game) {
        const rules = game && game.rules;
        if (!rules || rules.gameOver === true) {
            pending.delete(matchId);
            return;
        }
        if (game.shotInProgress) {
            return;
        }
        // Safety: only real authoritative PoolMatchState games.
        if (typeof game.validateShot !== "function" ||
            typeof game.resolveShot !== "function") {
            return;
        }

        const botId = game.currentUserId;
        if (!botId || !ctx.isHouseBot(botId)) {
            pending.delete(matchId);
            return;
        }

        const clock = ctx.getClock(matchId);
        if (!clock || !clock.started || clock.stopped || clock.settling) {
            return;
        }
        if (ctx.shotClockRefusal(matchId)) {
            return;
        }

        const kind = rules.ballInHand ? "place" : "shot";
        const key = `${kind}:${game.shotSequence || 0}:${botId}`;

        let entry = pending.get(matchId);
        if (!entry || entry.key !== key) {

            // ---- AFTER THE BALLS HAVE STOPPED (2027-01-01) ----
            //
            // The server has its verdict in a moment, but the other
            // player watches the shot for as long as it was
            // simulated, up to ten seconds and more. That time is in
            // the turn's own deadline: the thirty seconds start when
            // the balls stop. The pause used to be counted from the
            // verdict. In 26 of 36 turns of seven recorded matches
            // the computer shot while the last shot was still
            // rolling on the player's screen - which shows one shot
            // at a time, so the computer's was never seen.
            const stopped = Number.isFinite(clock.deadline) &&
                Number.isFinite(clock.shotClockMs)
                ? clock.deadline - clock.shotClockMs : 0;

            entry = {
                key,
                kind,
                botId,
                // A visible pause before the bot acts, like a player
                // lining up the shot.
                dueAt: Math.max(now(), stopped) + delayFor(kind)
            };
            pending.set(matchId, entry);
            return;
        }

        if (now() < entry.dueAt) {
            return;
        }

        pending.delete(matchId);

        if (kind === "place") {
            placeCueBall(matchId, game, botId);
        } else {
            playShot(matchId, game, botId);
        }
    }

    function tick() {
        if (ticking) return;
        ticking = true;

        try {
            const matches = ctx.listMatches() || [];
            const live = new Set();

            for (const [matchId, game] of matches) {
                live.add(matchId);
                try {
                    stepMatch(matchId, game);
                } catch (error) {
                    console.error(
                        `[house-bot] turn step failed match=${matchId}:`,
                        error);
                }
            }

            for (const matchId of pending.keys()) {
                if (!live.has(matchId)) {
                    pending.delete(matchId);
                }
            }
        } finally {
            ticking = false;
        }
    }

    function stop() {
        pending.clear();
    }

    return {
        tick,
        stop,
        pendingCount: () => pending.size
    };
}
