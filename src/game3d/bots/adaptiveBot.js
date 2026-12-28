// ============================================================
// ADAPTIVE BOT (WS3, 2026-12-12) — plan §7 / §8b / §10
// ============================================================
//
// Wraps Phase 0 PracticeAI (Monte Carlo + depth-2 Expectimax,
// src/game3d/practice/PracticeAI.js) — it does NOT rewrite it.
// The bot plays through planShot() / execute() / planPlacement()
// at its current level, then the persona shapes the shot and a
// human-like miss may be applied. PracticeAI.js is untouched by
// this workstream.
//
// Three behaviours live here:
//   1. Persona play — same strength, different feel (§10).
//   2. Mid-match adaptation — if the player is playing very well
//      the AI strengthens within the same match, if struggling it
//      eases — one level step at a time, at most one step away
//      from the level the match started at, with a cooldown, so
//      there is never a sudden jump that looks rigged.
//   3. Learning — a per-player memory (this module's store, kept
//      in memory; DB persistence is NOT done) remembers how a
//      specific player plays — e.g. leaves the cue ball near the
//      rail — and biases the bot's safety play next match.
//
// No network, no wallet, no DOM. Deterministic given `random`.

import {
    planShot, execute, planPlacement, potCandidates, contactShot, tuningFor, POCKETS
} from "../practice/PracticeAI.js";
import { PRACTICE_LEVEL } from "../practice/practiceLevels.js";
import { LEVEL_ORDER } from "./hiddenPoint.js";
import {
    BOT_PERSONA, personaStyle, botShotDelayMs, applyHumanMiss
} from "./botPersonas.js";

/** Player shots observed between adaptation checks. */
export const ADAPT_WINDOW_SHOTS = 4;
/** Shots kept in the rolling window for the pot-rate read. */
export const ADAPT_HISTORY_SHOTS = 8;
/** Strong / weak pot-rate thresholds over the window. */
export const ADAPT_STRONG_POT_RATE = 0.7;
export const ADAPT_WEAK_POT_RATE = 0.3;

/**
 * Per-player learning store (in-memory Map). Recorded per match:
 * how often the player left the cue ball near a rail, and how
 * their safeties went. `profileFor(playerId)` is what the bot
 * reads before the next match.
 */
export function createPlayerMemoryStore() {
    const byPlayer = new Map();
    return {
        recordMatch(playerId, { shots = 0, cueNearRailShots = 0, safetyAttempts = 0, safetySuccess = 0 } = {}) {
            if (!playerId) return null;
            const prev = byPlayer.get(playerId) || {
                matches: 0, shots: 0, cueNearRailShots: 0, safetyAttempts: 0, safetySuccess: 0
            };
            const next = {
                matches: prev.matches + 1,
                shots: prev.shots + shots,
                cueNearRailShots: prev.cueNearRailShots + cueNearRailShots,
                safetyAttempts: prev.safetyAttempts + safetyAttempts,
                safetySuccess: prev.safetySuccess + safetySuccess
            };
            byPlayer.set(playerId, next);
            return next;
        },
        profileFor(playerId) {
            const m = byPlayer.get(playerId);
            if (!m || m.matches === 0) return null;
            const cueNearRailRate = m.shots > 0 ? m.cueNearRailShots / m.shots : 0;
            const safetyRate = m.safetyAttempts > 0 ? m.safetySuccess / m.safetyAttempts : null;
            return {
                ...m,
                cueNearRailRate: Number(cueNearRailRate.toFixed(3)),
                safetyRate: safetyRate === null ? null : Number(safetyRate.toFixed(3)),
                // Tendencies the bot exploits (§10): a rail-hugger
                // gets safeties that leave the cue ball near a rail
                // or snookered; a player whose safeties fail gets
                // pressured with safety battles instead of open pots.
                tendency: cueNearRailRate > 0.5 ? "RAIL_HUGGER"
                    : safetyRate !== null && safetyRate < 0.4 ? "SAFETY_WEAK" : "BALANCED"
            };
        },
        /** How strongly the bot biases safety play vs this player (0..1). */
        safetyBiasFor(playerId) {
            const p = this.profileFor(playerId);
            if (!p) return 0;
            if (p.tendency === "RAIL_HUGGER") return 0.8;
            if (p.tendency === "SAFETY_WEAK") return 0.6;
            return 0.2;
        }
    };
}

/**
 * One bot for one match.
 *
 *   persona        one of BOT_PERSONA (default STEADY)
 *   level          starting AI level (from hiddenPoint.js)
 *   playerId       the human opponent, for learning memory
 *   memoryStore    createPlayerMemoryStore() (shared across matches)
 *   random         RNG (seeded in tests)
 *
 * Methods: plan(table) -> executed shot (+ delay + chat helpers),
 * observePlayerShot({potted}) per player shot, currentLevel(),
 * adaptationLog(), thinkDelayMs().
 */
export function createAdaptiveBot({
    persona = BOT_PERSONA.STEADY,
    level = PRACTICE_LEVEL.MEDIUM,
    // Step459C: hard ceiling. BotMatch passes HARD so the
    // Human Model level (PRO) can never be reached by a
    // mid-match step-up in a match that does not disclose
    // it as Practice vs the computer.
    maxLevel = null,
    playerId = null,
    memoryStore = null,
    random = Math.random
} = {}) {
    const style = personaStyle(persona);
    // Step460C: normalise level spellings before the cap
    // read - a lowercase maxLevel ("hard") used to miss
    // LEVEL_ORDER and silently drop the ceiling entirely
    // (step-up could then reach Human Model), and a
    // "MODEL_HARD" start fell to the weakest rung.
    const canon = (value) => typeof value === "string"
        ? value.trim().toUpperCase().replace(/^MODEL_/, "")
        : value;
    const cap = canon(maxLevel);
    const maxIndex = cap && LEVEL_ORDER.includes(cap)
        ? LEVEL_ORDER.indexOf(cap)
        : LEVEL_ORDER.length - 1;
    const startIndex = Math.min(maxIndex,
        Math.max(0, LEVEL_ORDER.indexOf(canon(level))));
    let levelIndex = startIndex;
    const log = [];
    const playerShots = []; // booleans: did the player pot this shot?
    let shotsSinceAdapt = 0;

    function currentLevel() { return LEVEL_ORDER[levelIndex]; }

    function adapt() {
        const window = playerShots.slice(-ADAPT_HISTORY_SHOTS);
        if (window.length < ADAPT_WINDOW_SHOTS) return;
        const potRate = window.filter(Boolean).length / window.length;
        const from = currentLevel();
        let to = null;
        let reason = null;
        if (potRate >= ADAPT_STRONG_POT_RATE && levelIndex < Math.min(startIndex + 1, maxIndex)) {
            to = LEVEL_ORDER[levelIndex + 1];
            reason = `player pot rate ${potRate.toFixed(2)} over last ${window.length} shots — strengthening`;
        } else if (potRate <= ADAPT_WEAK_POT_RATE && levelIndex > Math.max(startIndex - 1, 0)) {
            to = LEVEL_ORDER[levelIndex - 1];
            reason = `player pot rate ${potRate.toFixed(2)} over last ${window.length} shots — easing`;
        }
        if (to && to !== from) {
            levelIndex = LEVEL_ORDER.indexOf(to);
            log.push({ atShot: playerShots.length, from, to, reason, potRate: Number(potRate.toFixed(2)) });
            shotsSinceAdapt = 0;
        }
    }

    /** Persona shaping of a base plan, before the hand plays it. */
    function shapePlan(table, base) {
        if (!base || base.kind === "BREAK") return base;
        const tuning = tuningFor(currentLevel());

        if (persona === BOT_PERSONA.AGGRESSIVE) {
            // Hardest pot it will still try, instead of the easy one.
            const cands = potCandidates(table, table.cue.x, table.cue.z,
                { sigmaDeg: tuning.rankSigmaDeg });
            const hard = cands
                .filter((c) => c.chance >= style.minPotChance && c.chance < 0.5)
                .sort((a, b) => a.chance - b.chance)[0];
            if (hard && base.kind === "POT") {
                return {
                    kind: "POT", number: hard.number, pocket: hard.pocket,
                    chance: hard.chance, direction: { ...hard.direction },
                    power: Math.min(1, hard.power * style.powerBoost),
                    englishX: 0, englishY: hard.englishY || 0, calledPocket: hard.pocket
                };
            }
            return { ...base, power: Math.min(1, base.power * style.powerBoost) };
        }

        if (persona === BOT_PERSONA.SAFE) {
            // A pot below the safety line becomes a soft safety.
            if (base.kind === "POT" && typeof base.chance === "number" && base.chance < style.safetyChance) {
                const safety = contactShot(table, table.cue.x, table.cue.z);
                if (safety) {
                    const bias = memoryStore && playerId ? memoryStore.safetyBiasFor(playerId) : 0;
                    // Learned bias: vs a rail-hugger / safety-weak
                    // player, safeties are played softer still, so
                    // the cue ball stays awkward for them.
                    const power = Math.min(safety.power, 0.3) * (1 - 0.3 * bias);
                    // A call is required on every shot: the pocket
                    // nearest the ball played at.
                    const hit = table.balls.find((b) => b.number === safety.number);
                    let calledPocket = 0;
                    if (hit) {
                        let best = POCKETS[0];
                        for (const p of POCKETS) {
                            if (Math.hypot(p.x - hit.x, p.z - hit.z) < Math.hypot(best.x - hit.x, best.z - hit.z)) best = p;
                        }
                        calledPocket = best.index;
                    }
                    return { ...safety, power, kind: "CONTACT", calledPocket, safetyPlay: true, safetyBias: Number(bias.toFixed(2)) };
                }
            }
            return base;
        }

        if (persona === BOT_PERSONA.TRICKSTER) {
            // Spin-heavy: side english on every pot, power up a touch.
            return {
                ...base,
                englishY: (random() < 0.5 ? -1 : 1) * style.spin,
                power: Math.min(1, base.power * style.powerBoost)
            };
        }

        return base; // STEADY: the plan as PracticeAI made it.
    }

    return {
        persona,
        playerId,
        currentLevel,
        startLevel: () => LEVEL_ORDER[startIndex],
        adaptationLog: () => [...log],
        thinkDelayMs: () => botShotDelayMs(persona, random),

        observePlayerShot({ potted = false } = {}) {
            playerShots.push(potted === true);
            shotsSinceAdapt += 1;
            if (shotsSinceAdapt >= ADAPT_WINDOW_SHOTS) adapt();
            return playerShots.length;
        },

        plan(table) {
            const base = planShot(table, { level: currentLevel(), random });
            const shaped = shapePlan(table, base);
            const executed = execute(shaped, { level: currentLevel(), random });
            // Human-like miss on the executed shot (never a throw).
            const shot = applyHumanMiss(executed, { persona, random });
            return { ...shot, botLevel: currentLevel(), botPersona: persona };
        },

        planPlacement(table, options = {}) {
            // Options (e.g. canPlace) pass through; the level and
            // RNG are always this bot's own, never the caller's.
            return planPlacement(table, { ...options, level: currentLevel(), random });
        }
    };
}
