// ============================================================
// BOT PERSONAS (WS3, 2026-12-12) — plan §7 / §10
// ============================================================
//
// Four personas, SAME strength, different feel — so bots don't
// all play alike. Strength comes from the AI level (hiddenPoint.js
// / PracticeAI.js); a persona only changes HOW the bot plays at
// that strength: which shots it goes for, how much spin it uses,
// how long it thinks, how it misses.
//
// Every bot gets a generated unique identity — username, avatar,
// profile, trophy count, match history, rank/tier — and is NEVER
// labelled "BOT" anywhere the player can see. The word "bot" does
// not appear in any generated string this file produces (the test
// enforces it). Co-founder decision 9: AI is totally hidden;
// the identity is shown exactly like a human player's.
//
// Pure functions only: no network, no wallet, no DOM. Seeded RNG
// (mulberry32) so an identity / delay sequence is reproducible in
// tests and replays.

// ---- PERSONAS ----

export const BOT_PERSONA = Object.freeze({
    AGGRESSIVE: "AGGRESSIVE",
    SAFE: "SAFE",
    TRICKSTER: "TRICKSTER",
    STEADY: "STEADY"
});

export const BOT_PERSONAS = Object.freeze([
    BOT_PERSONA.AGGRESSIVE,
    BOT_PERSONA.SAFE,
    BOT_PERSONA.TRICKSTER,
    BOT_PERSONA.STEADY
]);

/**
 * What a persona does differently, at the same strength:
 *   minPotChance   Aggressive goes for a pot Safe would pass up.
 *   safetyChance   below this pot chance, Safe plays a safety.
 *   powerBoost     extra power on a pot (Aggressive hits harder).
 *   spin           |englishY| the persona plays with (Trickster).
 *   thinkMs        how long it looks at the table [low, high] ms.
 *   pauseChance / pauseMs  occasional human pause before a shot.
 *   missRate       how often a human-like miss is applied (per
 *                  shot, on top of the level's own error — PRO's
 *                  miss rate is the lowest, never zero: even the
 *                  best human mishits a thin cut sometimes).
 *   description    shown in internal tooling only, never to players.
 */
export const PERSONA_STYLE = Object.freeze({
    [BOT_PERSONA.AGGRESSIVE]: Object.freeze({
        description: "Goes for hard pots other players would pass up; hits firm.",
        // minPotChance 0.35 / missRate 0.08, retuned 2026-12-15
        // (Wave 5 persona balance sim). At minPotChance 0.15 the
        // hard-pot substitution in adaptiveBot picked a mean
        // 0.33-chance pot on 192 random layouts (potted 43%,
        // fouled 8.3%, vs Steady 82% / 2.1%), and Aggressive won
        // only 53/128 games vs Steady at MEDIUM with adaptation
        // (41%) and 23/64 without it (36%) — the Wave 4 n=12
        // signal that it won games was noise. 0.35 keeps it the
        // persona that goes for hard pots (window 0.35-0.50)
        // without substituting a coin-flip-or-worse for a
        // near-certain pot; missRate 0.08 stays above Steady's
        // 0.06. See wave5-persona-balance-summary.md.
        minPotChance: 0.35, safetyChance: 0.0, powerBoost: 1.08, spin: 0.15,
        thinkMs: Object.freeze([700, 1400]), pauseChance: 0.06, pauseMs: Object.freeze([1500, 3000]),
        missRate: 0.08
    }),
    [BOT_PERSONA.SAFE]: Object.freeze({
        description: "Plays safety, waits for the opponent's mistake; soft and patient.",
        // safetyChance 0.25 / missRate 0.06, retuned 2026-12-15
        // (Wave 5 persona balance sim). At safetyChance 0.45
        // Safe turned ~2.2 pots a game into soft-contact
        // safeties and won only 51/128 vs Steady at MEDIUM with
        // adaptation (40%) and 19/64 without it (30%), despite
        // near-Steady single-shot numbers on 192 layouts (78%
        // pots, fewest fouls): conceding the turn that often to
        // an opponent who pots ~80% of planned pots is a gift,
        // and passing up a 40% pot for a safety with no snooker
        // guarantee is poor 8-ball against a human too. 0.25
        // still safeties genuinely hard pots; missRate now
        // matches Steady (the safety, not the miss, is the
        // persona). See wave5-persona-balance-summary.md.
        minPotChance: 0.45, safetyChance: 0.25, powerBoost: 0.95, spin: 0.1,
        thinkMs: Object.freeze([1500, 2600]), pauseChance: 0.14, pauseMs: Object.freeze([2000, 4500]),
        missRate: 0.06
    }),
    [BOT_PERSONA.TRICKSTER]: Object.freeze({
        description: "Spin-heavy, fancy position play; likes a showy shot.",
        // spin 0.25, lowered from 0.65 on 2026-12-15 (Wave 4 bot
        // re-check). The P1 recalibration dropped planned shot
        // powers to a median of ~0.11, and at that pace a -0.65
        // draw kills the cue ball before contact or leaves no
        // rail after it: measured on 48 random layouts at MEDIUM,
        // spin 0.65 potted 40% with 17 fouls (every foul a draw
        // shot), 0.40 potted 48% / 14 fouls, 0.30 potted 60% / 6,
        // 0.25 potted 65% / 5, 0.20 potted 67% / 3. 0.25 keeps
        // Trickster the highest-spin persona without the persona
        // being a foul machine; bot-vs-bot it had won 1 of 12
        // against Steady at the same level.
        minPotChance: 0.25, safetyChance: 0.15, powerBoost: 1.05, spin: 0.25,
        thinkMs: Object.freeze([900, 1800]), pauseChance: 0.10, pauseMs: Object.freeze([1500, 3500]),
        missRate: 0.09
    }),
    [BOT_PERSONA.STEADY]: Object.freeze({
        description: "Never rushes; same routine every shot, waits for the right ball.",
        minPotChance: 0.30, safetyChance: 0.25, powerBoost: 1.0, spin: 0.2,
        thinkMs: Object.freeze([1800, 3200]), pauseChance: 0.08, pauseMs: Object.freeze([2500, 5000]),
        missRate: 0.06
    })
});

export function personaStyle(persona) {
    return PERSONA_STYLE[persona] || PERSONA_STYLE[BOT_PERSONA.STEADY];
}

// ---- SEEDED RNG (mulberry32) ----

/** Deterministic RNG from an integer seed — reproducible identities and delays. */
export function seededRandom(seed) {
    let a = (Number(seed) >>> 0) || 1;
    return function random() {
        a |= 0; a = (a + 0x6D2B79F5) | 0;
        let t = Math.imul(a ^ (a >>> 15), 1 | a);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

function pick(random, list) {
    return list[Math.floor(random() * list.length)];
}

// ---- GENERATED IDENTITY ----
//
// Names are assembled from ordinary player-style handles. No part
// of a generated identity contains "bot" (checked in tests).
// Avatar is a seed + style only — the UI renders it, this file
// fetches nothing.

const HANDLE_FIRST = Object.freeze([
    "Shadow", "Lucky", "Silent", "Rapid", "Golden", "Iron", "Mystic", "Velvet",
    "Crimson", "Storm", "Pixel", "Midnight", "Turbo", "Crystal", "Falcon", "Ember"
]);
const HANDLE_SECOND = Object.freeze([
    "Cue", "Shark", "Sniper", "King", "Ace", "Wizard", "Hunter", "Master",
    "Rider", "Viper", "Ghost", "Eagle", "Tiger", "Phoenix", "Wolf", "Star"
]);
const AVATAR_STYLES = Object.freeze(["sporty", "classic", "neon", "retro"]);
const BIOS = Object.freeze({
    [BOT_PERSONA.AGGRESSIVE]: [
        "Go big or go home. Every ball is makeable.",
        "I don't play safe. I play to win."
    ],
    [BOT_PERSONA.SAFE]: [
        "Patience wins matches. Wait for your chance.",
        "Slow and steady takes the table."
    ],
    [BOT_PERSONA.TRICKSTER]: [
        "Spin is everything. Watch the cue ball dance.",
        "Fancy shots, clean finishes."
    ],
    [BOT_PERSONA.STEADY]: [
        "One ball at a time. No rush, no mistakes.",
        "Calm cue, clear mind."
    ]
});
const TIER_TROPHIES = Object.freeze({
    BRONZE: [120, 480], SILVER: [500, 1400], GOLD: [1500, 3800], DIAMOND: [4000, 9000]
});

/**
 * Generate one bot's public identity. `seed` must differ per bot
 * (e.g. a counter + tier + persona) so no two bots share a name.
 * Returns { botId, persona, username, avatar {style, seed},
 * profile {bio, tier, rank}, trophies, wins, losses, matches,
 * winRate }. Nothing in it is labelled as a bot.
 */
export function generateBotIdentity(persona, tier = "BRONZE", seed = 1) {
    const random = seededRandom(seed * 2654435761 + persona.length * 97);
    const style = personaStyle(persona);
    const username = `${pick(random, HANDLE_FIRST)}${pick(random, HANDLE_SECOND)}${100 + Math.floor(random() * 900)}`;
    const [tLow, tHigh] = TIER_TROPHIES[tier?.toUpperCase()] || TIER_TROPHIES.BRONZE;
    const trophies = tLow + Math.floor(random() * (tHigh - tLow));
    const matches = 20 + Math.floor(random() * 180);
    const winRate = 0.45 + random() * 0.20;
    const wins = Math.round(matches * winRate);
    return {
        botId: `bot-${persona.toLowerCase()}-${tier.toLowerCase()}-${seed}`,
        persona,
        username,
        avatar: { style: pick(random, AVATAR_STYLES), seed: `${username.toLowerCase()}-${seed}` },
        profile: {
            bio: pick(random, BIOS[persona] || BIOS[BOT_PERSONA.STEADY]),
            tier: (tier || "BRONZE").toUpperCase(),
            rank: `${(tier || "BRONZE").toUpperCase()} ${1 + Math.floor(random() * 3)}`
        },
        trophies,
        wins,
        losses: matches - wins,
        matches,
        winRate: Number(winRate.toFixed(2)),
        styleDescription: style.description
    };
}

/** A pool of distinct identities for one tier (no repeated username). */
export function generateBotPool(tier = "BRONZE", count = 8, seedBase = 1000) {
    const pool = [];
    const seen = new Set();
    let seed = seedBase;
    while (pool.length < count) {
        seed += 1;
        const persona = BOT_PERSONAS[pool.length % BOT_PERSONAS.length];
        const identity = generateBotIdentity(persona, tier, seed);
        if (seen.has(identity.username)) continue;
        seen.add(identity.username);
        pool.push(identity);
    }
    return pool;
}

// ---- HUMAN-LIKE SHOT TIME ----

/** Minimum delay before any bot shot: bots are never instant. */
export const BOT_MIN_SHOT_DELAY_MS = 700;

/**
 * How long this bot waits before shooting, ms. Varied per shot,
 * per persona; an occasional longer pause reads as a human
 * thinking, not a timer firing.
 */
export function botShotDelayMs(persona, random = Math.random) {
    const style = personaStyle(persona);
    const [low, high] = style.thinkMs;
    let ms = low + random() * (high - low);
    if (random() < style.pauseChance) {
        const [pLow, pHigh] = style.pauseMs;
        ms += pLow + random() * (pHigh - pLow);
    }
    return Math.max(BOT_MIN_SHOT_DELAY_MS, Math.round(ms));
}

// ---- HUMAN-LIKE MISSES ----
//
// A miss must look like a human mishit, never a robot-perfect
// miss and never an obvious throw:
//   OVERHIT_LONG_POT — slightly too much power on a long pot, the
//     ball rattles / runs past (small angle error, power up).
//   THIN_CUT — misjudged a thin cut (small angle error either way,
//     power near normal).
// Angle error is capped at 1.5 degrees and power change at +18% /
// -3%, so a miss can cost the pot but can never look like the bot
// aimed at the wrong pocket or deliberately scratched. The miss
// rate is per shot and small; whether a miss happens is random,
// so no single match is thrown.

export const HUMAN_MISS_MAX_ANGLE_DEG = 1.5;
export const HUMAN_MISS_TYPES = Object.freeze(["OVERHIT_LONG_POT", "THIN_CUT"]);

function rotate(x, z, radians) {
    const c = Math.cos(radians), s = Math.sin(radians);
    return { x: x * c - z * s, z: x * s + z * c };
}

/**
 * Maybe apply a human-like miss to an already-executed shot.
 * Returns { ...shot, humanMiss: null | {type, angleDeg, powerFactor} }.
 * `missRate` overrides the persona default (tests force 0 or 1).
 */
export function applyHumanMiss(shot, { persona = BOT_PERSONA.STEADY, random = Math.random, missRate = null } = {}) {
    const rate = missRate === null ? personaStyle(persona).missRate : missRate;
    if (!shot || !shot.direction || random() >= rate) {
        return { ...shot, humanMiss: null };
    }
    const type = random() < 0.5 ? "OVERHIT_LONG_POT" : "THIN_CUT";
    const angleDeg = type === "OVERHIT_LONG_POT"
        ? 0.4 + random() * 0.6
        : 0.6 + random() * 0.9;
    const signed = (random() < 0.5 ? -1 : 1) * angleDeg * (Math.PI / 180);
    const dir = rotate(shot.direction.x, shot.direction.z, signed);
    const len = Math.hypot(dir.x, dir.z) || 1;
    const powerFactor = type === "OVERHIT_LONG_POT"
        ? 1.10 + random() * 0.08
        : 0.97 + random() * 0.06;
    return {
        ...shot,
        direction: { x: dir.x / len, z: dir.z / len },
        power: Math.min(1, Math.max(0.05, shot.power * powerFactor)),
        humanMiss: { type, angleDeg: Number(angleDeg.toFixed(2)), powerFactor: Number(powerFactor.toFixed(3)) }
    };
}

// ---- BOT CHAT ----
//
// Limited, safe, pre-set lines only — no free text, no abuse,
// nothing that reveals the opponent is a bot. One line per
// cooldown window at most.

export const BOT_CHAT_COOLDOWN_MS = 20000;

export const BOT_CHAT_LINES = Object.freeze({
    GREETING: Object.freeze(["Hey, good luck!", "Let's have a good game!", "Ready when you are!"]),
    NICE_SHOT: Object.freeze(["Nice shot!", "Well played!", "Great pot!"]),
    GOOD_GAME: Object.freeze(["Good game!", "Well played, GG!", "That was fun, GG!"]),
    UNLUCKY: Object.freeze(["Ouch, unlucky!", "So close!", "Tough break!"])
});

/**
 * Pick a chat line for an event, or null (cooldown, or unknown
 * event). `lastChatAtMs` is when this bot last spoke; `nowMs`
 * defaults to Date.now() so tests can pass fake clocks.
 */
export function pickBotChat({ event, random = Math.random, lastChatAtMs = null, nowMs = Date.now(), cooldownMs = BOT_CHAT_COOLDOWN_MS } = {}) {
    const lines = BOT_CHAT_LINES[event];
    if (!lines) return null;
    if (lastChatAtMs !== null && nowMs - lastChatAtMs < cooldownMs) return null;
    return lines[Math.floor(random() * lines.length)];
}
