// ============================================================
// TOURNAMENT BRACKET - pure engine
// ============================================================
//
// Single-elimination bracket generation and advancement.
//
// ---- PURE ----
// No database, no network, no clock, no randomness. Every
// function takes data and returns data, so the same registration
// list always produces the same bracket - which is what makes a
// tournament auditable and this file testable without a server.
//
// The SERVER owns the bracket. This module is imported by the
// server to build and advance it, and by the client only to
// render a bracket it was given. A client calling advance()
// changes a local object and nothing else: no endpoint accepts a
// bracket, a winner or a slot.
//
// ---- IMMUTABLE ----
// advance() returns a NEW bracket. Nothing mutates in place, so
// a failed advancement cannot leave a half-updated bracket
// behind, and the caller can persist the result atomically or
// discard it.
//
// ---- NO MONEY ----
// Not one function here takes or returns an amount. Prize
// distribution is a separate concern and deliberately lives
// elsewhere - a bracket decides who plays whom and who won, and
// nothing else.

/** Bracket sizes the engine supports. */
export const SUPPORTED_SIZES = Object.freeze([4, 8, 16]);

/** Where a winner lands in the next match. */
export const SLOT = Object.freeze({ A: "A", B: "B" });

/**
 * Standard single-elimination seed order.
 *
 * Built by folding: a bracket of size n is the bracket of size
 * n/2 with each seed s paired against (n + 1 - s). That is the
 * classic construction and it guarantees the property that
 * matters - the top two seeds can only meet in the final, the
 * top four only in the semi-finals, and so on.
 *
 * Deterministic and closed-form: no shuffling, no randomness,
 * nothing a client could influence.
 *
 * @param {number} size
 * @returns {number[]} 1-based seed numbers in bracket order
 */
export function seedOrder(size) {

    assertSize(size);

    let order = [1, 2];

    while (order.length < size) {

        const next = [];
        const n = order.length * 2;

        for (const seed of order) {
            next.push(seed, n + 1 - seed);
        }

        order = next;

    }

    return order;

}

/**
 * Names a round for display.
 *
 * @param {number} round - 1-based
 * @param {number} rounds - total rounds
 */
export function roundName(round, rounds) {

    const fromEnd = rounds - round;

    if (fromEnd === 0) {
        return "FINAL";
    }

    if (fromEnd === 1) {
        return "SEMI-FINAL";
    }

    if (fromEnd === 2) {
        return "QUARTER-FINAL";
    }

    return `ROUND ${round}`;

}

function assertSize(size) {

    if (!SUPPORTED_SIZES.includes(size)) {

        throw new Error(
            `Unsupported bracket size ${size}. ` +
            `Supported: ${SUPPORTED_SIZES.join(", ")}.`
        );

    }

}

/** Deterministic id. No counter, no uuid, no clock. */
function matchId(round, index) {
    return `r${round}m${index}`;
}

/**
 * Builds a bracket from an ORDERED list of player ids.
 *
 * The order IS the seeding: index 0 is seed 1. The caller
 * decides what that order means - registration order for the
 * first implementation, rating later - and this module does not
 * care, which keeps the seeding policy in one place and out of
 * the bracket maths.
 *
 * @param {string[]} playerIds - exactly `size` unique ids
 * @param {object} [options]
 * @param {number} [options.size] - defaults to playerIds.length
 * @returns {object} a frozen bracket
 */
export function createBracket(playerIds, { size } = {}) {

    if (!Array.isArray(playerIds)) {
        throw new Error("createBracket requires an array of ids.");
    }

    const bracketSize = size || playerIds.length;

    assertSize(bracketSize);

    if (playerIds.length !== bracketSize) {

        throw new Error(
            `Bracket of ${bracketSize} needs exactly ` +
            `${bracketSize} players, received ${playerIds.length}.`
        );

    }

    // A duplicated player would occupy two slots and could meet
    // themselves. Rejected loudly rather than de-duplicated - a
    // caller that produced this has a bug worth surfacing.
    const unique = new Set(playerIds);

    if (unique.size !== playerIds.length) {
        throw new Error("A player cannot occupy two bracket slots.");
    }

    if (playerIds.some((id) => typeof id !== "string" || !id)) {
        throw new Error("Every bracket slot needs a player id.");
    }

    const rounds = Math.log2(bracketSize);
    const order = seedOrder(bracketSize);

    const matches = [];

    // ---- round 1: seeds into slots ----
    for (let i = 0; i < bracketSize / 2; i += 1) {

        const seedA = order[i * 2];
        const seedB = order[i * 2 + 1];

        matches.push({
            id: matchId(1, i),
            round: 1,
            index: i,
            seedA,
            seedB,
            playerA: playerIds[seedA - 1],
            playerB: playerIds[seedB - 1],
            winner: null,
            resolved: false,
            nextMatchId: rounds > 1 ? matchId(2, Math.floor(i / 2))
                : null,
            nextSlot: rounds > 1
                ? (i % 2 === 0 ? SLOT.A : SLOT.B)
                : null
        });

    }

    // ---- later rounds: empty, linked forward ----
    for (let round = 2; round <= rounds; round += 1) {

        const count = bracketSize / Math.pow(2, round);

        for (let i = 0; i < count; i += 1) {

            const isFinal = round === rounds;

            matches.push({
                id: matchId(round, i),
                round,
                index: i,
                seedA: null,
                seedB: null,
                playerA: null,
                playerB: null,
                winner: null,
                resolved: false,
                nextMatchId: isFinal
                    ? null
                    : matchId(round + 1, Math.floor(i / 2)),
                nextSlot: isFinal
                    ? null
                    : (i % 2 === 0 ? SLOT.A : SLOT.B)
            });

        }

    }

    return freeze({
        size: bracketSize,
        rounds,
        players: [...playerIds],
        matches,
        championId: null
    });

}

function freeze(bracket) {

    return Object.freeze({
        ...bracket,
        players: Object.freeze([...bracket.players]),
        matches: Object.freeze(
            bracket.matches.map((m) => Object.freeze({ ...m }))
        )
    });

}

/**
 * A match both of whose players are known and which has not been
 * decided. Only these can be played.
 *
 * @param {object} bracket
 * @returns {object[]}
 */
export function playableMatches(bracket) {

    return bracket.matches.filter(
        (m) => !m.resolved && m.playerA && m.playerB
    );

}

/**
 * The match a player should be playing right now, or null.
 *
 * Used by the server to answer "is there a match for me" - the
 * client is never allowed to infer this from the bracket's
 * appearance.
 */
export function currentMatchFor(bracket, playerId) {

    return playableMatches(bracket).find(
        (m) => m.playerA === playerId || m.playerB === playerId
    ) || null;

}

/**
 * True once the player has lost a resolved match.
 */
export function isEliminated(bracket, playerId) {

    return bracket.matches.some(
        (m) => m.resolved &&
            (m.playerA === playerId || m.playerB === playerId) &&
            m.winner !== playerId
    );

}

/**
 * Records a winner and carries them into the next match.
 *
 * Every refusal below is a guard the SERVER relies on. In
 * particular a resolved match cannot be resolved again, which is
 * the in-memory half of the exactly-once story - the durable
 * half is a database status guard, because a JavaScript check
 * alone is not a guarantee.
 *
 * @param {object} bracket
 * @param {string} id - match id
 * @param {string} winnerId
 * @returns {object} a NEW bracket
 */
export function advance(bracket, id, winnerId) {

    const match = bracket.matches.find((m) => m.id === id);

    if (!match) {
        throw new Error(`No such bracket match: ${id}`);
    }

    if (match.resolved) {

        throw new Error(
            `Match ${id} is already resolved; it cannot be ` +
            "resolved twice."
        );

    }

    if (!match.playerA || !match.playerB) {

        throw new Error(
            `Match ${id} is not ready - it is still waiting for a ` +
            "player from an earlier round."
        );

    }

    if (winnerId !== match.playerA && winnerId !== match.playerB) {

        throw new Error(
            `${winnerId} did not play in match ${id} and cannot ` +
            "win it."
        );

    }

    const matches = bracket.matches.map((m) => {

        if (m.id === id) {
            return { ...m, winner: winnerId, resolved: true };
        }

        // The winner lands in exactly one downstream slot.
        if (m.id === match.nextMatchId) {

            return match.nextSlot === SLOT.A
                ? { ...m, playerA: winnerId }
                : { ...m, playerB: winnerId };

        }

        return { ...m };

    });

    const championId = match.nextMatchId === null
        ? winnerId
        : bracket.championId;

    return freeze({
        ...bracket,
        matches,
        championId
    });

}

/**
 * Resolves a match with NO winner - both players forfeited
 * (or, deeper in the bracket, both feeders were voided and
 * the match can never be played). The match is finished,
 * nobody advances from it, and the downstream slot is left
 * empty on purpose: the opponent on the other side of the
 * next round takes a bye through resolveDeadBranches()
 * instead of inheriting a player who never earned the slot.
 *
 * @param {object} bracket
 * @param {string} id - match id
 * @returns {object} a NEW bracket
 */
export function voidMatch(bracket, id) {

    const match = bracket.matches.find((m) => m.id === id);

    if (!match) {
        throw new Error(`No such bracket match: ${id}`);
    }

    if (match.resolved) {

        throw new Error(
            `Match ${id} is already resolved; it cannot be ` +
            "resolved twice."
        );

    }

    const matches = bracket.matches.map((m) =>
        m.id === id
            ? { ...m, winner: null, resolved: true, voided: true }
            : { ...m });

    return freeze({ ...bracket, matches });

}

/**
 * The match feeding one slot of a later match, or null for
 * a round-1 match (which has no feeder - it is seeded).
 */
function feederFor(bracket, matchId, slot) {

    return bracket.matches.find((m) =>
        m.nextMatchId === matchId && m.nextSlot === slot) || null;

}

/**
 * Advances the sole known player of a match whose other
 * slot can never be filled - its feeder match was voided.
 * The player takes a bye: no table is played, no win is
 * earned, and no rating moves for it (the caller never
 * records a decided match for a bye). The winner lands in
 * the next match exactly as advance() would carry them.
 *
 * @param {object} bracket
 * @param {string} id - match id
 * @returns {object} a NEW bracket
 */
export function advanceBye(bracket, id) {

    const match = bracket.matches.find((m) => m.id === id);

    if (!match) {
        throw new Error(`No such bracket match: ${id}`);
    }

    if (match.resolved) {

        throw new Error(
            `Match ${id} is already resolved; it cannot be ` +
            "resolved twice."
        );

    }

    const known = match.playerA || match.playerB;
    const missingSlot = match.playerA ? SLOT.B : SLOT.A;

    if (!known || (match.playerA && match.playerB)) {

        throw new Error(
            `Match ${id} is not a bye - it needs exactly one ` +
            "known player."
        );

    }

    const feeder = feederFor(bracket, id, missingSlot);

    if (!feeder || !feeder.resolved || !feeder.voided) {

        throw new Error(
            `Match ${id} cannot be a bye - the missing slot's ` +
            "feeder match is not voided."
        );

    }

    const matches = bracket.matches.map((m) => {

        if (m.id === id) {
            return { ...m, winner: known, resolved: true, bye: true };
        }

        // The bye winner lands in exactly one downstream slot.
        if (m.id === match.nextMatchId) {

            return match.nextSlot === SLOT.A
                ? { ...m, playerA: known }
                : { ...m, playerB: known };

        }

        return { ...m };

    });

    const championId = match.nextMatchId === null
        ? known
        : bracket.championId;

    return freeze({
        ...bracket,
        matches,
        championId
    });

}

/**
 * Resolves every dead branch a void leaves behind, to a
 * fixpoint. Two rules, applied until nothing changes:
 *
 *   * one known player, other slot's feeder voided -> the
 *     player takes a bye (advanceBye);
 *   * no known player, BOTH feeders voided -> the match
 *     itself is void (voidMatch).
 *
 * A match with one known player whose other feeder is
 * still unresolved is left alone - the other player may
 * still arrive, and only then is the bye (or the table)
 * decided. A match with no known player and only one
 * voided feeder waits the same way.
 *
 * @param {object} bracket
 * @returns {object} a NEW bracket
 */
export function resolveDeadBranches(bracket) {

    let current = bracket;

    for (;;) {

        let changed = false;

        for (const m of current.matches) {

            if (m.resolved) continue;

            const known = (m.playerA ? 1 : 0) + (m.playerB ? 1 : 0);

            if (known === 2) continue;

            if (known === 1) {

                const missingSlot = m.playerA ? SLOT.B : SLOT.A;
                const feeder = feederFor(current, m.id, missingSlot);

                if (feeder && feeder.resolved && feeder.voided) {
                    current = advanceBye(current, m.id);
                    changed = true;
                    break;
                }

                continue;

            }

            // No player is known yet: the match is dead only
            // when BOTH feeders are voided.
            const feederA = feederFor(current, m.id, SLOT.A);
            const feederB = feederFor(current, m.id, SLOT.B);

            if (feederA && feederB &&
                feederA.resolved && feederA.voided &&
                feederB.resolved && feederB.voided) {
                current = voidMatch(current, m.id);
                changed = true;
                break;
            }

        }

        if (!changed) return current;

    }

}

/**
 * Final standings, best first.
 *
 * Placement is derived from how far a player got: the champion
 * first, then the runner-up, then everyone knocked out in the
 * semi-finals, and so on. Players eliminated in the same round
 * share a placement - there is no third-place play-off, so third
 * and fourth are genuinely tied and are reported that way rather
 * than being ordered arbitrarily.
 *
 * @param {object} bracket
 * @returns {Array<{playerId, placement, eliminatedInRound}>}
 */
export function standings(bracket) {

    const out = [];

    for (const playerId of bracket.players) {

        const lost = bracket.matches.find(
            (m) => m.resolved &&
                (m.playerA === playerId || m.playerB === playerId) &&
                m.winner !== playerId
        );

        out.push({
            playerId,
            eliminatedInRound: lost ? lost.round : null
        });

    }

    // Champion first, then by how late they were knocked out.
    out.sort((a, b) => {

        if (a.eliminatedInRound === null) {
            return -1;
        }

        if (b.eliminatedInRound === null) {
            return 1;
        }

        return b.eliminatedInRound - a.eliminatedInRound;

    });

    let placement = 0;
    let lastRound = Symbol("none");

    return out.map((entry, index) => {

        if (entry.eliminatedInRound !== lastRound) {
            placement = index + 1;
            lastRound = entry.eliminatedInRound;
        }

        return { ...entry, placement };

    });

}

/**
 * True when the final has been decided.
 */
export function isComplete(bracket) {
    return bracket.championId !== null;
}
