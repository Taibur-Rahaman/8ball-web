// ============================================================
// ADAPTIVE BOTS (WS3, 2026-12-12) — plan §6 / §7 / §8b / §10
// ============================================================
//
//   A  personas differ at the same strength
//   B  generated identities: unique, never labelled "BOT" where a
//      player can see it
//   C  human-like shot time: varied, never instant
//   D  human-like misses: small, never a throw
//   E  hidden-point interface + rating/tier fallback, stake-scaled
//   F  mid-match adaptation: gradual, one step, bounded
//   G  win-ratio controller nudges the NEXT match only
//   H  learning bot: remembers how a player plays
//   I  bot chat: pre-set lines only, with cooldown
//   J  the adaptive bot plays a real shot through PracticeAI
//   K  the hidden point never reaches the browser (server-side
//      assignment only; the client bot takes a level, never a point)
//
// Run: node src/game3d/tests/BotPersonasTest.js

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { POCKETS, potCandidates, tuningFor } from "../practice/PracticeAI.js";
import { pocketPositions } from "../table/PoolTable.js";
import { ZONE } from "../game/BallInHandController.js";
import { PRACTICE_LEVEL } from "../practice/practiceLevels.js";
import {
    BOT_PERSONA, personaStyle, generateBotIdentity, generateBotPool,
    botShotDelayMs, applyHumanMiss, pickBotChat, BOT_CHAT_LINES,
    BOT_MIN_SHOT_DELAY_MS, seededRandom
} from "../bots/botPersonas.js";
import {
    aiLevelForHiddenPoint, baseLevelForHiddenPoint, hiddenPointBand,
    targetPlayerWinForStake
} from "../bots/hiddenPoint.js";
import { createWinRatioController } from "../bots/winRatioController.js";
import { createAdaptiveBot, createPlayerMemoryStore } from "../bots/adaptiveBot.js";

let passed = 0, failed = 0;
function check(label, ok, detail = "") {
    if (ok) { passed += 1; console.log("  PASS ", label); }
    else { failed += 1; console.log("  FAIL ", label, detail ? `- ${detail}` : ""); }
}

const angleBetween = (a, b) =>
    Math.abs(Math.atan2(a.x * b.z - a.z * b.x, a.x * b.x + a.z * b.z)) * 180 / Math.PI;

function table({ cue, balls, targets = null, eightOn = false, isBreak = false }) {
    return {
        cue, balls,
        targets: targets || balls.map((b) => b.number).filter((n) => n !== 8),
        group: "NONE", isBreak, eightOn, ballInHand: false, zone: ZONE.ANYWHERE
    };
}

/** Straight pot: ball 3 on the top-right corner diagonal, cue behind it. */
function straightTable() {
    const corner = POCKETS[5];
    const dir = { x: Math.SQRT1_2, z: Math.SQRT1_2 };
    const object = { number: 3, x: corner.mx - dir.x * 1.0, z: corner.mz - dir.z * 1.0 };
    const cue = { x: object.x - dir.x * 1.2, z: object.z - dir.z * 1.2 };
    return table({ cue, balls: [object] });
}

/**
 * A table with a genuinely hard pot (chance 0.05-0.44 at EASY's
 * 0.6-degree ranking sigma): ball 3 far from the top-right
 * corner, cue ball far behind it and offset sideways, so the cut
 * is thin and both runs are long. At HARD's 0.2-degree sigma the
 * same geometry still rates far higher — the engine's chance
 * model is generous at small sigma — so the Safe behaviour is
 * checked at EASY, where the base plan's own chance is 0.22:
 * below Safe's Wave 5 safetyChance of 0.25 (the previous
 * geometry rated 0.32, under the old 0.45 line; the fixture was
 * made harder on 2026-12-15 so A6/H4 keep testing a safety).
 */
function hardPotTable() {
    const corner = POCKETS[5];
    const dir = { x: Math.SQRT1_2, z: Math.SQRT1_2 };
    const object = { number: 3, x: corner.mx - dir.x * 3, z: corner.mz - dir.z * 3 };
    const px = -dir.z, pz = dir.x;
    const cue = { x: object.x - dir.x * 4 + 1.8 * px, z: object.z - dir.z * 4 + 1.8 * pz };
    const t = table({ cue, balls: [object] });
    const cands = potCandidates(t, cue.x, cue.z,
        { sigmaDeg: tuningFor(PRACTICE_LEVEL.EASY).rankSigmaDeg });
    const hard = cands.find((c) => c.chance > 0.05 && c.chance < 0.44);
    return hard ? { table: t, chance: hard.chance } : null;
}

console.log("\nADAPTIVE BOTS\n");

// ============================================================
console.log("  -- A. personas differ at the same strength --");
// ============================================================

{
    // PRO has zero execution error, so power/spin differences
    // below are the persona's own, not the hand's noise.
    const t = straightTable();
    const steady = createAdaptiveBot({ persona: BOT_PERSONA.STEADY, level: PRACTICE_LEVEL.PRO, random: seededRandom(11) });
    const aggressive = createAdaptiveBot({ persona: BOT_PERSONA.AGGRESSIVE, level: PRACTICE_LEVEL.PRO, random: seededRandom(11) });
    const trickster = createAdaptiveBot({ persona: BOT_PERSONA.TRICKSTER, level: PRACTICE_LEVEL.PRO, random: seededRandom(11) });
    const sShot = steady.plan(t);
    const aShot = aggressive.plan(t);
    const trShot = trickster.plan(t);

    check("A1 all four personas play the same straight pot at PRO level",
        sShot.kind === "POT" && aShot.kind === "POT" && trShot.kind === "POT" &&
        sShot.number === 3 && aShot.number === 3 && trShot.number === 3);

    check("A2 Aggressive hits the pot harder than Steady at the same strength",
        aShot.power > sShot.power,
        `aggressive ${aShot.power.toFixed(3)} vs steady ${sShot.power.toFixed(3)}`);

    // Re-baselined 2026-12-15: Trickster spin 0.65 -> 0.25 after
    // the Wave 4 bot re-check (at post-P1 planned powers ~0.11 a
    // -0.65 draw fouled on 17 of 48 measured layouts). The pin is
    // now "clearly more spin than plain ball, at the calibrated
    // magnitude" - raising it back toward 0.65 must fail here.
    check("A3 Trickster plays with spin, Steady plays plain ball",
        Math.abs(trShot.englishY) >= 0.2 &&
        Math.abs(trShot.englishY) <= 0.3 && sShot.englishY === 0,
        `trickster englishY ${trShot.englishY}, steady ${sShot.englishY}`);

    check("A4 every persona reports the same strength it was given",
        [sShot, aShot, trShot].every((s) => s.botLevel === PRACTICE_LEVEL.PRO));

    const hard = hardPotTable();
    check("A5 test fixture: a hard-pot table exists (chance 0.05-0.44)",
        hard !== null, hard ? `chance ${hard.chance.toFixed(2)}` : "none found");
    if (hard) {
        const safe = createAdaptiveBot({ persona: BOT_PERSONA.SAFE, level: PRACTICE_LEVEL.EASY, random: seededRandom(12) });
        const steadyHard = createAdaptiveBot({ persona: BOT_PERSONA.STEADY, level: PRACTICE_LEVEL.EASY, random: seededRandom(12) });
        const safeShot = safe.plan(hard.table);
        const steadyShot = steadyHard.plan(hard.table);
        check("A6 Safe turns a low-chance pot into a safety, Steady still goes for it",
            safeShot.safetyPlay === true && safeShot.kind === "CONTACT" && steadyShot.kind === "POT",
            `safe ${safeShot.kind} (chance table ${hard.chance.toFixed(2)}), steady ${steadyShot.kind}`);
        check("A7 the safety still names a pocket (every shot is called)",
            Number.isInteger(safeShot.calledPocket) && safeShot.calledPocket >= 0 && safeShot.calledPocket <= 5);
    }

    // Wave 5 persona balance (2026-12-15): at MEDIUM vs Steady,
    // Aggressive won 53/128 with adaptation (23/64 without) and
    // Safe 51/128 (19/64 without) — personas were not the same
    // strength. The calibrated magnitudes below are pinned so
    // drifting back to the pre-Wave-5 values (Aggressive
    // minPotChance 0.15 / missRate 0.10, Safe safetyChance
    // 0.45) fails here. Identity is preserved: Aggressive still
    // substitutes a hard pot, Safe still safeties hard pots,
    // both still miss at least as often as Steady.
    const aggStyle = personaStyle(BOT_PERSONA.AGGRESSIVE);
    const safeStyle = personaStyle(BOT_PERSONA.SAFE);
    const steadyStyle = personaStyle(BOT_PERSONA.STEADY);
    check("A8 Aggressive's hard-pot floor is calibrated, not suicidal (Wave 5)",
        aggStyle.minPotChance >= 0.3 && aggStyle.minPotChance < 0.5 &&
        aggStyle.missRate >= steadyStyle.missRate && aggStyle.missRate <= 0.08,
        `minPotChance ${aggStyle.minPotChance}, missRate ${aggStyle.missRate}`);
    check("A9 Safe safeties only genuinely hard pots (Wave 5)",
        safeStyle.safetyChance > 0 && safeStyle.safetyChance <= 0.3 &&
        safeStyle.missRate <= steadyStyle.missRate,
        `safetyChance ${safeStyle.safetyChance}, missRate ${safeStyle.missRate}`);
}

// ============================================================
console.log("  -- B. generated identities --");
// ============================================================

{
    const pool = generateBotPool("GOLD", 12, 5000);
    const usernames = pool.map((b) => b.username);
    check("B1 a pool of 12 bots has 12 distinct usernames",
        new Set(usernames).size === 12);

    const visible = (b) => [b.username, b.profile.bio, b.profile.tier, b.profile.rank, b.avatar.seed, b.avatar.style].join(" ");
    check("B2 no player-visible identity string is labelled 'BOT'",
        pool.every((b) => !/bot/i.test(visible(b))));

    check("B3 trophies sit in the tier band, wins+losses = matches",
        pool.every((b) => b.trophies >= 1500 && b.trophies <= 3800 &&
            b.wins + b.losses === b.matches && b.matches > 0));

    const a = generateBotIdentity(BOT_PERSONA.AGGRESSIVE, "SILVER", 7);
    const b = generateBotIdentity(BOT_PERSONA.AGGRESSIVE, "SILVER", 7);
    check("B4 the same seed reproduces the same identity (replays/debugging)",
        a.username === b.username && a.trophies === b.trophies && a.wins === b.wins);

    check("B5 all four personas have a style description",
        Object.values(BOT_PERSONA).every((p) => personaStyle(p).description.length > 10));
}

// ============================================================
console.log("  -- C. human-like shot time --");
// ============================================================

{
    const delays = {};
    for (const persona of Object.values(BOT_PERSONA)) {
        const random = seededRandom(persona.length * 31 + 5);
        delays[persona] = Array.from({ length: 60 }, () => botShotDelayMs(persona, random));
    }
    check("C1 no bot shot is ever instant (min delay 700ms)",
        Object.values(delays).flat().every((ms) => ms >= BOT_MIN_SHOT_DELAY_MS));

    check("C2 delays vary within a persona (not a fixed timer)",
        Object.values(delays).every((list) => new Set(list).size > 20));

    const mean = (list) => list.reduce((a, v) => a + v, 0) / list.length;
    check("C3 Steady thinks longer on average than Aggressive",
        mean(delays[BOT_PERSONA.STEADY]) > mean(delays[BOT_PERSONA.AGGRESSIVE]),
        `steady ${Math.round(mean(delays[BOT_PERSONA.STEADY]))}ms vs aggressive ${Math.round(mean(delays[BOT_PERSONA.AGGRESSIVE]))}ms`);

    const bot = createAdaptiveBot({ persona: BOT_PERSONA.STEADY, random: seededRandom(9) });
    check("C4 the bot's own think delay is never instant either",
        bot.thinkDelayMs() >= BOT_MIN_SHOT_DELAY_MS);
}

// ============================================================
console.log("  -- D. human-like misses --");
// ============================================================

{
    const base = { kind: "POT", direction: { x: 0, z: -1 }, power: 0.6, englishX: 0, englishY: 0 };
    const missed = [];
    const random = seededRandom(21);
    for (let i = 0; i < 50; i++) {
        missed.push(applyHumanMiss(base, { persona: BOT_PERSONA.AGGRESSIVE, random, missRate: 1 }));
    }
    check("D1 a forced miss is always a known human miss type",
        missed.every((m) => m.humanMiss && ["OVERHIT_LONG_POT", "THIN_CUT"].includes(m.humanMiss.type)));

    check("D2 a miss turns the aim by at most 1.5 degrees (never the wrong pocket)",
        missed.every((m) => angleBetween(m.direction, base.direction) <= 1.5 + 1e-9),
        `max ${Math.max(...missed.map((m) => angleBetween(m.direction, base.direction))).toFixed(2)} deg`);

    check("D3 a miss changes power by at most +18% / -3% (never a deliberate scratch or throw)",
        missed.every((m) => m.power >= base.power * 0.97 - 1e-9 && m.power <= base.power * 1.18 + 1e-9));

    const clean = applyHumanMiss(base, { persona: BOT_PERSONA.STEADY, random: seededRandom(3), missRate: 0 });
    check("D4 miss rate 0 means no miss: same aim, same power, flagged null",
        clean.humanMiss === null && clean.direction.x === base.direction.x && clean.power === base.power);

    const both = new Set(missed.map((m) => m.humanMiss.type));
    check("D5 both human miss types occur (overhit long pot and thin cut)",
        both.size === 2);
}

// ============================================================
console.log("  -- E. hidden-point interface + fallback --");
// ============================================================

{
    check("E1 a low hidden point assigns EASY, a top point PRO",
        baseLevelForHiddenPoint(850) === PRACTICE_LEVEL.EASY &&
        baseLevelForHiddenPoint(1000) === PRACTICE_LEVEL.MEDIUM &&
        baseLevelForHiddenPoint(1300) === PRACTICE_LEVEL.HARD &&
        baseLevelForHiddenPoint(1600) === PRACTICE_LEVEL.PRO);

    const real = aiLevelForHiddenPoint({ hiddenPoint: 1250, stakeUsdt: 0 });
    check("E2 a real hidden point is used and named as the source",
        real.level === PRACTICE_LEVEL.HARD && real.source === "hidden-point" &&
        real.band.id === "SILVER" && real.targetPlayerWin.min === 0.30);

    const byRating = aiLevelForHiddenPoint({ rating: 1000 });
    check("E3 no hidden point yet: rating fallback, same scale, source named",
        byRating.level === PRACTICE_LEVEL.MEDIUM && byRating.source === "rating-fallback");

    const byTier = aiLevelForHiddenPoint({ tier: "GOLD" });
    check("E4 no point or rating: tier fallback (Gold -> 1400 -> HARD)",
        byTier.level === PRACTICE_LEVEL.HARD && byTier.source === "tier-fallback");

    const high = aiLevelForHiddenPoint({ hiddenPoint: 1000, stakeUsdt: 50 });
    check("E5 higher stake bumps the level and lowers the player target (50 USDT)",
        high.level === PRACTICE_LEVEL.HARD && high.stakeBump === 1 &&
        high.targetPlayerWin.max === 0.25 && high.stakeBand === "GOLD",
        JSON.stringify(high));

    const extreme = aiLevelForHiddenPoint({ hiddenPoint: 1000, stakeUsdt: 150 });
    check("E6 extreme stake: player target 10-20%, AI win capped at 90%",
        extreme.targetPlayerWin.min === 0.10 && extreme.targetPlayerWin.max === 0.20 &&
        extreme.targetAiWin.max === 0.90);

    check("E7 stake targets are sane: normal 30-40%, bands ordered",
        targetPlayerWinForStake(0).max === 0.40 &&
        targetPlayerWinForStake(5).max === 0.40 &&
        targetPlayerWinForStake(20).max === 0.35 &&
        targetPlayerWinForStake(100).max === 0.25);

    const band = hiddenPointBand(900);
    check("E8 a Bronze band never lets the controller jump a beginner to PRO",
        band.floorLevel === PRACTICE_LEVEL.EASY && band.ceilingLevel === PRACTICE_LEVEL.MEDIUM);
}

// ============================================================
console.log("  -- F. mid-match adaptation --");
// ============================================================

{
    const strong = createAdaptiveBot({ level: PRACTICE_LEVEL.MEDIUM, random: seededRandom(31) });
    for (let i = 0; i < 8; i++) strong.observePlayerShot({ potted: true });
    check("F1 a player potting everything strengthens the AI one step (MEDIUM -> HARD)",
        strong.currentLevel() === PRACTICE_LEVEL.HARD,
        `now ${strong.currentLevel()}`);
    check("F2 the step is logged with a reason and a pot rate",
        strong.adaptationLog().length === 1 &&
        strong.adaptationLog()[0].from === PRACTICE_LEVEL.MEDIUM &&
        strong.adaptationLog()[0].to === PRACTICE_LEVEL.HARD &&
        strong.adaptationLog()[0].potRate === 1);

    for (let i = 0; i < 12; i++) strong.observePlayerShot({ potted: true });
    check("F3 adaptation is bounded: never more than one step above the start level",
        strong.currentLevel() === PRACTICE_LEVEL.HARD,
        `now ${strong.currentLevel()} after 20 potted shots`);

    const weak = createAdaptiveBot({ level: PRACTICE_LEVEL.MEDIUM, random: seededRandom(32) });
    for (let i = 0; i < 8; i++) weak.observePlayerShot({ potted: false });
    check("F4 a struggling player eases the AI one step (MEDIUM -> EASY)",
        weak.currentLevel() === PRACTICE_LEVEL.EASY);

    const mixed = createAdaptiveBot({ level: PRACTICE_LEVEL.MEDIUM, random: seededRandom(33) });
    for (let i = 0; i < 8; i++) mixed.observePlayerShot({ potted: i % 2 === 0 });
    check("F5 an average player (50% pots) leaves the level alone",
        mixed.currentLevel() === PRACTICE_LEVEL.MEDIUM && mixed.adaptationLog().length === 0);

    const fresh = createAdaptiveBot({ level: PRACTICE_LEVEL.MEDIUM, random: seededRandom(34) });
    for (let i = 0; i < 3; i++) fresh.observePlayerShot({ potted: true });
    check("F6 no adaptation before a full observation window (under 4 shots)",
        fresh.currentLevel() === PRACTICE_LEVEL.MEDIUM);
}

// ============================================================
console.log("  -- G. win-ratio controller --");
// ============================================================

{
    const fresh = createWinRatioController({ stakeUsdt: 0 });
    check("G1 no history: no nudge, no rate",
        fresh.nextMatchNudge() === 0 && fresh.rollingPlayerWinRate() === null);

    const hot = createWinRatioController({ stakeUsdt: 0 });
    for (let i = 0; i < 5; i++) hot.recordResult(true);
    check("G2 player won 5/5 (rate 1.0, above 0.40): next AI one step stronger",
        hot.nextMatchNudge() === 1 && hot.rollingPlayerWinRate() === 1);

    const cold = createWinRatioController({ stakeUsdt: 0 });
    for (let i = 0; i < 5; i++) cold.recordResult(false);
    check("G3 player lost 5/5 (rate 0.0, below 0.30): next AI one step easier",
        cold.nextMatchNudge() === -1);

    const band = createWinRatioController({ stakeUsdt: 0 });
    [true, true, false, false, false].forEach((w) => band.recordResult(w));
    check("G4 player at 2/5 (rate 0.40, inside 30-40%): no change",
        band.nextMatchNudge() === 0, `rate ${band.rollingPlayerWinRate()}`);

    const few = createWinRatioController({ stakeUsdt: 0 });
    for (let i = 0; i < 4; i++) few.recordResult(true);
    check("G5 under 5 matches: never nudged, however hot the streak",
        few.nextMatchNudge() === 0);

    const stake = createWinRatioController({ stakeUsdt: 50 });
    [false, false, false, false, true].forEach((w) => stake.recordResult(w));
    check("G6 stake-scaled: at 50 USDT a 20% rate is inside the 15-25% band, so no nudge",
        stake.nextMatchNudge() === 0, `rate ${stake.rollingPlayerWinRate()}`);

    const clamped = createWinRatioController({ stakeUsdt: 0 });
    for (let i = 0; i < 5; i++) clamped.recordResult(false);
    check("G7 a nudge never drops below the tier floor (EASY stays EASY)",
        clamped.applyNudge(PRACTICE_LEVEL.EASY, { floor: PRACTICE_LEVEL.EASY, ceiling: PRACTICE_LEVEL.HARD }).level === PRACTICE_LEVEL.EASY);
    const clampedUp = createWinRatioController({ stakeUsdt: 0 });
    for (let i = 0; i < 5; i++) clampedUp.recordResult(true);
    check("G8 a nudge never jumps above the ceiling (PRO stays PRO)",
        clampedUp.applyNudge(PRACTICE_LEVEL.PRO, { floor: PRACTICE_LEVEL.EASY, ceiling: PRACTICE_LEVEL.PRO }).level === PRACTICE_LEVEL.PRO);

    const applied = hot.applyNudge(PRACTICE_LEVEL.MEDIUM);
    check("G9 applyNudge moves exactly one step and reports the nudge",
        applied.level === PRACTICE_LEVEL.HARD && applied.nudge === 1 && applied.rate === 1);
}

// ============================================================
console.log("  -- H. learning bot --");
// ============================================================

{
    const store = createPlayerMemoryStore();
    check("H1 an unknown player has no profile and zero safety bias",
        store.profileFor("nobody") === null && store.safetyBiasFor("nobody") === 0);

    store.recordMatch("rail-hugger", { shots: 10, cueNearRailShots: 8, safetyAttempts: 2, safetySuccess: 1 });
    store.recordMatch("rail-hugger", { shots: 10, cueNearRailShots: 9, safetyAttempts: 2, safetySuccess: 0 });
    const profile = store.profileFor("rail-hugger");
    check("H2 two matches of rail-hugging are remembered as a RAIL_HUGGER tendency",
        profile && profile.matches === 2 && profile.tendency === "RAIL_HUGGER" &&
        profile.cueNearRailRate === 0.85, JSON.stringify(profile));
    check("H3 the tendency raises the safety bias for the next match",
        store.safetyBiasFor("rail-hugger") === 0.8);

    const hard = hardPotTable();
    if (hard) {
        const withMemory = createAdaptiveBot({
            persona: BOT_PERSONA.SAFE, level: PRACTICE_LEVEL.EASY,
            playerId: "rail-hugger", memoryStore: store, random: seededRandom(41)
        });
        const withoutMemory = createAdaptiveBot({
            persona: BOT_PERSONA.SAFE, level: PRACTICE_LEVEL.EASY,
            random: seededRandom(41)
        });
        const s1 = withMemory.plan(hard.table);
        const s2 = withoutMemory.plan(hard.table);
        check("H4 the learned bias makes the safety softer vs that player than vs a stranger",
            s1.safetyPlay === true && s2.safetyPlay === true && s1.power < s2.power,
            `learned ${s1.power.toFixed(3)} vs fresh ${s2.power.toFixed(3)}`);
    } else {
        check("H4 the learned bias makes the safety softer vs that player (no hard table)", false);
    }
}

// ============================================================
console.log("  -- I. bot chat --");
// ============================================================

{
    const line = pickBotChat({ event: "NICE_SHOT", random: seededRandom(51), lastChatAtMs: null, nowMs: 100000 });
    check("I1 a chat line comes from the pre-set list only",
        typeof line === "string" && BOT_CHAT_LINES.NICE_SHOT.includes(line));

    const second = pickBotChat({ event: "NICE_SHOT", random: seededRandom(52), lastChatAtMs: 100000, nowMs: 105000 });
    check("I2 a second line inside the 20s cooldown is blocked",
        second === null);

    const later = pickBotChat({ event: "GOOD_GAME", random: seededRandom(53), lastChatAtMs: 100000, nowMs: 125000 });
    check("I3 after the cooldown the bot may speak again",
        typeof later === "string" && BOT_CHAT_LINES.GOOD_GAME.includes(later));

    check("I4 an unknown event and free text are never spoken",
        pickBotChat({ event: "TRASH_TALK", random: seededRandom(54) }) === null &&
        pickBotChat({ event: "I am a bot, you are losing to code", random: seededRandom(54) }) === null);

    check("I5 no pre-set line reveals the opponent is a bot",
        Object.values(BOT_CHAT_LINES).flat().every((l) => !/bot|ai |artificial/i.test(l)));
}

// ============================================================
console.log("  -- J. the bot plays through PracticeAI --");
// ============================================================

{
    const bot = createAdaptiveBot({ persona: BOT_PERSONA.STEADY, level: PRACTICE_LEVEL.HARD, random: seededRandom(61) });
    const shot = bot.plan(straightTable());
    check("J1 the bot returns a real, aimed shot with a called pocket",
        shot.kind === "POT" && shot.number === 3 && Number.isInteger(shot.calledPocket) &&
        Math.hypot(shot.direction.x, shot.direction.z) > 0.99 &&
        Math.hypot(shot.direction.x, shot.direction.z) < 1.01 &&
        shot.power > 0 && shot.power <= 1,
        JSON.stringify({ kind: shot.kind, power: shot.power, pocket: shot.calledPocket }));

    check("J2 the shot is stamped with its bot level and persona (audit trail)",
        shot.botLevel === PRACTICE_LEVEL.HARD && shot.botPersona === BOT_PERSONA.STEADY);

    const spot = bot.planPlacement(straightTable());
    check("J3 ball-in-hand placement returns a spot on the table",
        spot && Number.isFinite(spot.x) && Number.isFinite(spot.z));

    const breakBot = createAdaptiveBot({ persona: BOT_PERSONA.AGGRESSIVE, level: PRACTICE_LEVEL.HARD, random: seededRandom(62) });
    const breakShot = breakBot.plan(table({
        cue: { x: 0, z: 1.5 },
        balls: [{ number: 1, x: 0, z: -0.5 }, { number: 2, x: 0.1, z: -0.6 }],
        isBreak: true
    }));
    check("J4 the break is still played (persona shaping skips the break)",
        breakShot.kind === "BREAK" && breakShot.power > 0);
}

// ============================================================
console.log("  -- K. the hidden point never reaches the browser --");
// ============================================================

{
    // SkillPointTest flags this explicitly: hiddenPoint.js takes
    // a point as a parameter, so this workstream owns the answer
    // to whether a real player's point is ever sent to the
    // browser. Answer, enforced here: never. The point is
    // consumed server-side only (server/bots/botAssignment.js);
    // the client bot is built with a LEVEL, never a point.
    const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
    const read = (p) => fs.readFileSync(p, "utf8");
    const walk = (dir, out = []) => {
        for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
            const full = path.join(dir, e.name);
            if (e.isDirectory()) { if (e.name !== "node_modules") walk(full, out); }
            else if (e.name.endsWith(".js")) out.push(full);
        }
        return out;
    };

    const clientCallers = walk(path.join(ROOT, "src"))
        .filter((f) => !f.includes(`${path.sep}tests${path.sep}`) && !f.endsWith("hiddenPoint.js"))
        .filter((f) => /aiLevelForHiddenPoint\s*\(/.test(read(f)));
    check("K1 no client file calls aiLevelForHiddenPoint at all (assignment is server-side)",
        clientCallers.length === 0, clientCallers.join(", "));

    const routeLeaks = walk(path.join(ROOT, "server", "routes"))
        .filter((f) => /hidden_point|hiddenPoint/.test(read(f)));
    check("K2 no route serves or names a hidden point",
        routeLeaks.length === 0, routeLeaks.join(", "));

    const adaptiveSrc = read(path.join(ROOT, "src", "game3d", "bots", "adaptiveBot.js"));
    check("K3 the client bot takes a level, never a point (imports LEVEL_ORDER only)",
        /LEVEL_ORDER/.test(adaptiveSrc) && !/aiLevelForHiddenPoint/.test(adaptiveSrc));

    const assignmentSrc = read(path.join(ROOT, "server", "bots", "botAssignment.js"));
    check("K4 the one server caller passes the point only from a matching-band skill row",
        /stake_band === band/.test(assignmentSrc) && /SKILL_FLOOR/.test(assignmentSrc));

    // K5 (2026-12-12, Worker C): the drills /feed route used to
    // serve the whole in-process feed - every player's drill
    // sub-scores (pot/control/safety/break, the hidden-point
    // feed's per-player sub-scores) - to any signed-in player.
    // H6's text scan could not see it: the route file never
    // names a forbidden key, it just returns feedRecords().
    // The route must serve only the caller's own records.
    const drillsRouteSrc = read(path.join(ROOT, "server", "routes", "drills.routes.js"));
    check("K5 the drills /feed route serves only the caller's own records, never the full feed",
        /feedRecordsFor\(req\.userId\)/.test(drillsRouteSrc) &&
        !/feed:\s*drills\.feedRecords\(\)/.test(drillsRouteSrc));
}

console.log(`\n  ${passed} passed, ${failed} failed\n`);

process.exit(failed === 0 ? 0 : 1);
